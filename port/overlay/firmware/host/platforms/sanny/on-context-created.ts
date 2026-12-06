// Copyright 2026 Sanny port contributors. SPDX-License-Identifier: Apache-2.0
import type { StackchanAppBehavior } from 'app-behavior'
import { onContextCreated as upstreamOnContextCreated } from 'app-default-behavior/on-context-created'
import config from 'mc/config'
import Timer from 'timer'
import Headers from 'headers'
import Resource from 'Resource'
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
// traces the tap): listen in 1 s chunks; ~1 s of silence after speech
// sends the recording, and ~2 s of silence with no speech turns the
// mode off by itself.
// -> POST the WAV to the PC chat server
// (~/workspace/stackchan-chat-server/server.py, http://192.168.0.81:50022/chat)
// -> play the reply WAV with RMS-driven mouth animation, show the reply
// text in a balloon, then listen again. Two consecutive server failures
// turn the mode off by themselves. Same HTTP client pattern as
// tts-voicevox.ts; same mouth-timer shape as the android-usb-audio
// presentation.
const CHAT_SERVER_HOST = '192.168.0.81'
const CHAT_SERVER_PORT = 50022
const CHAT_CHUNK_MS = 1000
const CHAT_MAX_CHUNKS = 8
const CHAT_SILENCE_TO_SEND = 1
const CHAT_SILENCE_TO_OFF = 2
const CHAT_MOUTH_WINDOW_MS = 100
const CHAT_SPEECH_LEVEL = 0.12
const CHAT_MAX_FAILURES = 2

// ---- sanny offline phrases: fixed lines spoken with no PC ----
// Each entry is a WAV resource (11025 Hz mono 16-bit, see
// phrases/README.md) played through robot.playAudio, the same path
// the conversation reply uses. The device plays 24 kHz fast
// (chipmunk), so phrase WAVs MUST be 11025 Hz. The files now in
// phrases/ are sine-tone placeholders; real VOICEVOX recordings
// (outputSamplingRate 11025) replace them when the PC is on.
const SANNY_PHRASES: { file: string; text: string }[] = [
  { file: 'hello.wav', text: 'こんにちは！スタックチャンだよ' },
  { file: 'morning.wav', text: 'おはよう！' },
  { file: 'genki.wav', text: '元気？' },
  { file: 'onaka.wav', text: 'おなかすいたなぁ' },
  { file: 'tenki.wav', text: '今日もいい天気だね' },
  { file: 'asobo.wav', text: 'あそぼ！' },
  { file: 'nemui.wav', text: 'ねむい…' },
  { file: 'ganbatte.wav', text: 'がんばってね' },
]

// ---- sanny melodies: short tunes on robot.tone() ----
// Note frequencies in Hz (C major, A4 = 440). A tune is a list of
// [frequency, milliseconds]; the player adds a short gap between
// notes. robot.tone() renders at 24000 Hz, which the device plays
// a little sharp (same quirk as the 24 kHz chipmunk reply), so
// these are beeps rather than concert pitch.
const NOTE = {
  C4: 262, D4: 294, E4: 330, F4: 349, G4: 392, A4: 440, B4: 494,
  C5: 523, D5: 587, E5: 659, F5: 698, G5: 784,
} as const
type MelodyNote = [number, number]
const SANNY_MELODIES: MelodyNote[][] = [
  // きらきら星 (first two lines)
  [
    [NOTE.C4, 300], [NOTE.C4, 300], [NOTE.G4, 300], [NOTE.G4, 300],
    [NOTE.A4, 300], [NOTE.A4, 300], [NOTE.G4, 600],
    [NOTE.F4, 300], [NOTE.F4, 300], [NOTE.E4, 300], [NOTE.E4, 300],
    [NOTE.D4, 300], [NOTE.D4, 300], [NOTE.C4, 600],
  ],
  // かえるの合唱 (two rounds)
  [
    [NOTE.C4, 300], [NOTE.D4, 300], [NOTE.E4, 300], [NOTE.F4, 300],
    [NOTE.E4, 300], [NOTE.D4, 300], [NOTE.C4, 600],
    [NOTE.C4, 300], [NOTE.D4, 300], [NOTE.E4, 300], [NOTE.F4, 300],
    [NOTE.E4, 300], [NOTE.D4, 300], [NOTE.C4, 600],
  ],
  // アルペジオ (original)
  [
    [NOTE.C4, 250], [NOTE.E4, 250], [NOTE.G4, 250], [NOTE.C5, 250],
    [NOTE.E5, 250], [NOTE.G5, 250], [NOTE.E5, 250], [NOTE.C5, 250],
    [NOTE.G4, 250], [NOTE.E4, 250], [NOTE.C4, 600],
  ],
]
const MELODY_NOTE_GAP_MS = 50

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
          // Listen in 1 s chunks. If speech is heard and then ~1 s of
          // silence follows, send what was recorded so far instead of
          // waiting out a fixed window. If nothing is said for ~2 s,
          // turn the mode off by itself.
          // robot.record returns an OwnedAudioBuffer (a branded
          // ArrayBuffer); the joined buffer is a plain ArrayBuffer,
          // so hold the working recording as ArrayBuffer.
          let wav: ArrayBuffer | null = null
          let heardSpeech = false
          let silentChunks = 0
          let recordedChunks = 0
          while (recordedChunks < CHAT_MAX_CHUNKS) {
            let piece: ArrayBuffer
            try {
              piece = await robot.record(CHAT_CHUNK_MS)
            } catch (error) {
              trace(`[SannyChat] record error ${String(error)}\n`)
              break
            }
            if (!chatModeOn) break
            recordedChunks += 1
            const pieceLevels = mouthLevelsForWav(piece)
            const pieceHasSpeech = !!pieceLevels && pieceLevels.some(v => v >= CHAT_SPEECH_LEVEL)
            if (pieceHasSpeech) {
              heardSpeech = true
              silentChunks = 0
              const joined = wav ? concatWavs(wav, piece) : piece
              if (!joined) break
              wav = joined
            } else if (heardSpeech) {
              silentChunks += 1
              if (silentChunks >= CHAT_SILENCE_TO_SEND) break
            } else {
              silentChunks += 1
              if (silentChunks >= CHAT_SILENCE_TO_OFF) {
                chatModeOn = false
                robot.showBalloon('会話モードOFF')
                Timer.set(() => robot.hideBalloon(), 2000)
                break
              }
            }
          }
          if (!chatModeOn) break
          if (!wav) continue
          trace(`[SannyChat] recorded bytes=${wav.byteLength} chunks=${recordedChunks}\n`)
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

    // ---- sanny offline fun: phrases, melodies, shake (no PC) ----
    // These run on the device alone. They never touch the chat server,
    // and they stay quiet while conversation mode is listening so the
    // shared I2S bus is never fought over.
    const sleep = (ms: number) =>
      new Promise<void>((resolve) => {
        Timer.set(() => resolve(), ms)
      })
    // Play a WAV with RMS-driven mouth animation, the same shape as
    // the conversation reply path.
    const playWavWithMouth = async (wav: ArrayBuffer): Promise<void> => {
      const levels = mouthLevelsForWav(wav)
      let step = 0
      let shown = -1
      let mouthTimer: ReturnType<typeof Timer.repeat> | undefined
      if (levels && levels.length > 0) {
        mouthTimer = Timer.repeat(() => {
          if (step >= levels.length) return
          const v = levels[step++]
          if (v !== shown) {
            shown = v
            robot.face.setMouthOpen(v)
          }
        }, CHAT_MOUTH_WINDOW_MS)
      }
      try {
        await robot.playAudio(wav)
      } finally {
        if (mouthTimer) Timer.clear(mouthTimer)
        robot.face.setMouthOpen(0)
      }
    }
    // Load one phrase WAV resource. A missing file is skipped
    // silently (a placeholder not yet replaced, or a typo in the
    // list) instead of crashing the behavior.
    const loadPhraseWav = (file: string): ArrayBuffer | null => {
      try {
        const resource = new Resource(file) as unknown as ArrayBuffer
        if (resource.byteLength <= 44) return null
        // Copy into a plain ArrayBuffer so playAudio always gets a
        // normal buffer, whatever Resource returns.
        return new Uint8Array(resource).slice().buffer
      } catch {
        return null
      }
    }
    let phraseBusy = false
    const playRandomPhrase = async (): Promise<boolean> => {
      if (phraseBusy || chatModeOn) return false
      phraseBusy = true
      try {
        const phrase = SANNY_PHRASES[Math.floor(Math.random() * SANNY_PHRASES.length)]
        const wav = loadPhraseWav(phrase.file)
        if (!wav) return false
        robot.ui.closeDrawer()
        robot.showBalloon(phrase.text)
        await playWavWithMouth(wav)
        Timer.set(() => robot.hideBalloon(), 2000)
        return true
      } catch (error) {
        trace(`[SannyChatty] error ${String(error)}\n`)
        return false
      } finally {
        phraseBusy = false
      }
    }
    robot.drawer.addDrawerButton({
      key: 'sannyChatty',
      label: 'おしゃべり',
      icon: 'volume',
      callback: () => {
        void playRandomPhrase()
      },
    })
    // Melodies: one random tune on robot.tone(), note by note.
    let melodyBusy = false
    const playRandomMelody = async (): Promise<void> => {
      if (melodyBusy || chatModeOn) return
      melodyBusy = true
      try {
        const tune = SANNY_MELODIES[Math.floor(Math.random() * SANNY_MELODIES.length)]
        robot.ui.closeDrawer()
        robot.showBalloon('♪')
        for (const [hz, ms] of tune) {
          await robot.tone(hz, ms)
          await sleep(MELODY_NOTE_GAP_MS)
        }
        Timer.set(() => robot.hideBalloon(), 1000)
      } catch (error) {
        trace(`[SannyMelody] error ${String(error)}\n`)
      } finally {
        melodyBusy = false
      }
    }
    robot.drawer.addDrawerButton({
      key: 'sannyMelody',
      label: 'メロディ',
      icon: 'play',
      callback: () => {
        void playRandomMelody()
      },
    })
    // Shake: the upstream behavior already starts robot.imu and maps
    // a shake to a surprised (HOT) face, so chain onto its handler
    // instead of replacing it. The sanny part only adds the sound:
    // a random phrase, or a short tone blip when no phrase loads.
    // The MotionRecognizer's own refractory period plus the busy
    // flags keep one shake to one reaction.
    if (robot.imu != null) {
      const upstreamImuHandler = robot.imu.onEvent
      robot.imu.onEvent = (event) => {
        upstreamImuHandler?.(event)
        if (event.motion !== 'shake') return
        void (async () => {
          if (chatModeOn || phraseBusy || melodyBusy) return
          const said = await playRandomPhrase()
          if (!said) {
            try {
              await robot.tone(880, 120)
              await sleep(60)
              await robot.tone(1320, 120)
            } catch (error) {
              trace(`[SannyShake] error ${String(error)}\n`)
            }
          }
        })()
      }
    }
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
