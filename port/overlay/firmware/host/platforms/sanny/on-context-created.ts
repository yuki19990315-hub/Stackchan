// Copyright 2026 Sanny port contributors. SPDX-License-Identifier: Apache-2.0
import type { StackchanAppBehavior } from 'app-behavior'
import { onContextCreated as upstreamOnContextCreated } from 'app-default-behavior/on-context-created'
import config from 'mc/config'
import Timer from 'timer'
import Headers from 'headers'
import type HTTPClient from 'embedded:network/http/client'
import type { HTTPClientProvider } from 'embedded:network/http/client'
import runAudioProbe from 'sanny/audio-probe'
import { startMicCheck } from 'sanny/mic-meter'
import { setFaceTouchHandler } from 'app-controller'

declare const device: {
  network: {
    http: {
      client: HTTPClientProvider
    }
  }
}

// ---- sanny chat: conversation mode via the PC chat server ----
// The drawer button "会話モード" and a tap on the face both toggle a
// hands-free conversation loop (the face tap reaches here through the
// sanny patch's setFaceTouchHandler in app-controller.ts; upstream only
// traces the tap):
// record 5s chunks (silent chunks are skipped, and while the user is
// still speaking the recording is extended chunk by chunk, up to 15s)
// -> POST the WAV to the PC chat server
// (~/workspace/stackchan-chat-server/server.py, http://192.168.0.81:50022/chat)
// -> play the reply WAV with RMS-driven mouth animation, show the reply
// text in a balloon, then listen again. Two consecutive server failures
// turn the mode off by themselves. Same HTTP client pattern as
// tts-voicevox.ts; same mouth-timer shape as the android-usb-audio
// presentation.
const CHAT_SERVER_HOST = '192.168.0.81'
const CHAT_SERVER_PORT = 50022
const CHAT_RECORD_MS = 5000
const CHAT_MAX_CHUNKS = 3
const CHAT_MOUTH_WINDOW_MS = 100
const CHAT_SPEECH_LEVEL = 0.08
const CHAT_MAX_FAILURES = 2

type ChatResult = {
  status: number
  body: ArrayBuffer
  reply: string
  transcript: string
}

function mouthLevelsForWav(wav: ArrayBuffer): number[] | null {
  try {
    if (wav.byteLength <= 44) return null
    const view = new DataView(wav)
    const channels = view.getUint16(22, true)
    const sampleRate = view.getUint32(24, true)
    const bits = view.getUint16(34, true)
    if (bits !== 16 || channels !== 1 || sampleRate < 8000 || sampleRate > 48000) return null
    const pcm = new Int16Array(wav, 44, (wav.byteLength - 44) >> 1)
    const perWindow = Math.max(1, Math.floor((sampleRate * CHAT_MOUTH_WINDOW_MS) / 1000))
    const levels: number[] = []
    for (let i = 0; i < pcm.length; i += perWindow) {
      let sum = 0
      const end = Math.min(i + perWindow, pcm.length)
      for (let j = i; j < end; j++) {
        const s = pcm[j]
        sum += s * s
      }
      levels.push(Math.min(Math.sqrt(sum / (end - i)) / 6000, 1))
    }
    return levels
  } catch {
    return null
  }
}

function concatWavs(a: ArrayBuffer, b: ArrayBuffer): ArrayBuffer | null {
  try {
    if (a.byteLength <= 44 || b.byteLength <= 44) return null
    const va = new DataView(a)
    const vb = new DataView(b)
    // Both must be 16-bit PCM mono WAVs with the same sample rate.
    if (va.getUint16(20, true) !== 1 || vb.getUint16(20, true) !== 1) return null
    if (va.getUint16(22, true) !== vb.getUint16(22, true)) return null
    if (va.getUint32(24, true) !== vb.getUint32(24, true)) return null
    if (va.getUint16(34, true) !== 16 || vb.getUint16(34, true) !== 16) return null
    const dataA = a.byteLength - 44
    const dataB = b.byteLength - 44
    const out = new Uint8Array(44 + dataA + dataB)
    out.set(new Uint8Array(a, 0, 44), 0)
    out.set(new Uint8Array(a, 44, dataA), 44)
    out.set(new Uint8Array(b, 44, dataB), 44 + dataA)
    const view = new DataView(out.buffer)
    view.setUint32(4, 36 + dataA + dataB, true)
    view.setUint32(40, dataA + dataB, true)
    return out.buffer
  } catch {
    return null
  }
}

function postChatAudio(wav: ArrayBuffer): Promise<ChatResult> {
  return new Promise((resolve, reject) => {
    let client: HTTPClient | undefined
    let status = 0
    let reply = ''
    let transcript = ''
    let body: ArrayBuffer | undefined
    let offset = 0
    let uploadEnded = false
    let settled = false
    const fail = (error: unknown) => {
      if (settled) return
      settled = true
      client?.close()
      reject(error)
    }
    const succeed = () => {
      if (settled) return
      settled = true
      client?.close()
      resolve({ status, body: body ?? new ArrayBuffer(0), reply, transcript })
    }
    client = new device.network.http.client.io({
      ...device.network.http.client,
      host: CHAT_SERVER_HOST,
      port: CHAT_SERVER_PORT,
      onError(error) {
        fail(error ?? new Error('network error'))
      },
    })
    client.request({
      method: 'POST',
      path: '/chat',
      headers: new Headers([
        ['Content-Type', 'audio/wav'],
        ['content-length', String(wav.byteLength)],
      ]),
      onHeaders(s, headers) {
        status = s
        try {
          reply = decodeURIComponent(headers?.get('x-reply') ?? '')
        } catch {
          reply = ''
        }
        try {
          transcript = decodeURIComponent(headers?.get('x-transcript') ?? '')
        } catch {
          transcript = ''
        }
      },
      onWritable(count) {
        if (uploadEnded) return
        if (offset >= wav.byteLength) {
          uploadEnded = true
          this.write()
          return
        }
        const n = Math.min(count, wav.byteLength - offset)
        this.write(new Uint8Array(wav, offset, n))
        offset += n
      },
      onReadable(count) {
        if (count === 0) return
        const chunk = this.read(count)
        if (!chunk) return
        body = body ? body.concat(chunk) : chunk
      },
      onDone(error) {
        if (error) fail(error)
        else succeed()
      },
    })
  })
}

export const onContextCreated: NonNullable<StackchanAppBehavior['onContextCreated']> = async (robot, options) => {
  await upstreamOnContextCreated(robot, options)
  // Preserve the upstream behavior; remove actions for absent physical devices.
  for (const key of ['servoTest', 'cameraPreview', 'toggleLED']) robot.drawer.removeDrawerButton(key)
  if (config.sannyAudioDisabled) {
    for (const key of ['speakStackchan', 'playTone', 'recordPlayback']) robot.drawer.removeDrawerButton(key)
  }
  if (!config.sannyAudioDisabled) {
    // Prime both audio paths once shortly after boot. The first recording
    // after power-on used to come back with a harsh burst: the output path
    // (shared I2S clocks / amplifier) only settles after it has run once,
    // and the first capture start is unsettled as well. A silent tone plus
    // a short throwaway recording move both first-use effects to boot
    // time, where nobody is listening yet.
    Timer.set(() => {
      void (async () => {
        try {
          await robot.tone(880, 60, 0)
          await robot.record(250)
          trace('[SannyAudioPrime] done\n')
        } catch (error) {
          trace(`[SannyAudioPrime] error ${String(error)}\n`)
        }
      })()
    }, 1500)
    // Conversation mode (B route): the drawer button toggles a loop.
    // ON: listen -> send speech -> play the reply -> listen again.
    // OFF: the loop stops after the step it is in; a reply that is
    // already playing is allowed to finish.
    let chatModeOn = false
    let chatLoopRunning = false
    const runChatLoop = async () => {
      if (chatLoopRunning) return
      chatLoopRunning = true
      let failures = 0
      try {
        while (chatModeOn) {
          robot.showBalloon('聞いてるよ…')
          // robot.record returns an OwnedAudioBuffer (a branded
          // ArrayBuffer); the joined buffer is a plain ArrayBuffer,
          // so hold the working recording as ArrayBuffer.
          let wav: ArrayBuffer = await robot.record(CHAT_RECORD_MS)
          if (!chatModeOn) break
          if (wav.byteLength <= 44) continue
          // While the user is still speaking at the end of a chunk,
          // keep recording and append, up to CHAT_MAX_CHUNKS chunks.
          let chunks = 1
          while (chunks < CHAT_MAX_CHUNKS) {
            const levels = mouthLevelsForWav(wav)
            if (!levels || levels.length < 10) break
            if (!levels.slice(-10).some(v => v >= CHAT_SPEECH_LEVEL)) break
            const next = await robot.record(CHAT_RECORD_MS)
            if (!chatModeOn) break
            const joined = concatWavs(wav, next)
            if (!joined) break
            wav = joined
            chunks += 1
          }
          if (!chatModeOn) break
          // Skip chunks that contain no speech at all.
          const levels = mouthLevelsForWav(wav)
          if (!levels || !levels.some(v => v >= CHAT_SPEECH_LEVEL)) continue
          trace(`[SannyChat] recorded bytes=${wav.byteLength} chunks=${chunks}\n`)
          robot.showBalloon('考えてる…')
          let result: ChatResult
          try {
            result = await postChatAudio(wav)
          } catch (error) {
            trace(`[SannyChat] error ${String(error)}\n`)
            failures += 1
            robot.showBalloon('サーバにつながらない')
            if (failures >= CHAT_MAX_FAILURES) {
              chatModeOn = false
              Timer.set(() => robot.hideBalloon(), 4000)
              break
            }
            continue
          }
          if (!chatModeOn) break
          trace(`[SannyChat] status=${result.status} heard=${result.transcript} reply=${result.reply}\n`)
          if (result.status !== 200 || result.body.byteLength <= 44) {
            let reason = 'サーバにつながらない'
            if (result.body.byteLength > 0) {
              try {
                const obj = JSON.parse(String.fromArrayBuffer(result.body))
                if (typeof obj?.error === 'string' && obj.error) reason = obj.error
              } catch {
                // Not JSON: keep the default reason.
              }
            }
            failures += 1
            robot.showBalloon(reason)
            if (failures >= CHAT_MAX_FAILURES) {
              chatModeOn = false
              Timer.set(() => robot.hideBalloon(), 4000)
              break
            }
            continue
          }
          failures = 0
          robot.showBalloon(result.reply || '…')
          const replyLevels = mouthLevelsForWav(result.body)
          let step = 0
          let shown = -1
          let mouthTimer: ReturnType<typeof Timer.repeat> | undefined
          if (replyLevels && replyLevels.length > 0) {
            mouthTimer = Timer.repeat(() => {
              if (step >= replyLevels.length) return
              const v = replyLevels[step++]
              if (v !== shown) {
                shown = v
                robot.face.setMouthOpen(v)
              }
            }, CHAT_MOUTH_WINDOW_MS)
          }
          try {
            await robot.playAudio(result.body)
          } finally {
            if (mouthTimer) Timer.clear(mouthTimer)
            robot.face.setMouthOpen(0)
          }
        }
      } finally {
        chatLoopRunning = false
      }
    }
    const toggleChatMode = () => {
      if (chatModeOn) {
        chatModeOn = false
        robot.ui.closeDrawer()
        robot.showBalloon('会話モードOFF')
        Timer.set(() => robot.hideBalloon(), 2000)
        return
      }
      chatModeOn = true
      robot.ui.closeDrawer()
      void runChatLoop()
    }
    robot.drawer.addDrawerButton({
      key: 'sannyChat',
      label: '会話モード',
      icon: 'microphone',
      callback: toggleChatMode,
    })
    // A tap on the face toggles the same mode, so the drawer does not
    // have to be opened first.
    setFaceTouchHandler(toggleChatMode)
  }
  if (config.sannyAudioProbe) {
    let busy = false
    let testLevel = 4096
    let dismissMeter: (() => void) | undefined
    const probe = (level: number) => {
      if (busy) return
      dismissMeter?.()
      busy = true
      robot.ui.closeDrawer()
      try {
        const result = runAudioProbe(level)
        trace(`[SannyAudioProbe] ${JSON.stringify(result)}\n`)
        robot.showBalloon(result.ok ? `入力 ${Math.max(result.peakLeft, result.peakRight)}` : '音声テスト失敗')
        Timer.set(() => robot.hideBalloon(), 2500)
      } catch (error) {
        trace(`[SannyAudioProbe] error ${String(error)}\n`)
      } finally { busy = false }
    }
    robot.drawer.addDrawerButton({key:'sannyAudioProbe',label:'音声テスト',icon:'play',callback:()=>probe(testLevel)})
    robot.drawer.addDrawerButton({key:'sannyMicProbe',label:'マイク確認',icon:'microphone',callback:()=>{
      if(busy) return
      dismissMeter?.()
      busy=true
      try {dismissMeter=startMicCheck(robot,()=>{busy=false})}
      catch(error){busy=false;trace(`[SannyMicMeter] setup error ${String(error)}\n`);robot.showBalloon('マイク確認失敗')}
    }})
    robot.drawer.addDrawerButton({
      key:'sannyProbeLevel',label:'テスト音量',kind:'choice',value:String(testLevel),
      options:[{value:'1024',label:'小さめ'},{value:'2048',label:'中'},{value:'4096',label:'大きめ'}],
      callback:(_target,value)=>{const next=Number(value);if([1024,2048,4096].includes(next)) testLevel=next},
    })
    const preview = () => {
      if(busy) return
      dismissMeter?.()
      robot.ui.closeDrawer()
      robot.showBalloon('文字を確認\nしています')
      Timer.set(()=>robot.hideBalloon(),6000)
    }
    robot.drawer.addDrawerButton({key:'sannyBalloonPreview',label:'吹き出し確認',callback:preview})
    if (config.sannyAudioProbeOnBoot) Timer.set(()=>probe(testLevel), 5000)
    if (config.sannyBalloonPreviewOnBoot) Timer.set(preview,2500)
  }
}
