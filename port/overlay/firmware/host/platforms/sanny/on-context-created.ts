// Copyright 2026 Sanny port contributors. SPDX-License-Identifier: Apache-2.0
import type { StackchanAppBehavior } from 'app-behavior'
import { onContextCreated as upstreamOnContextCreated } from 'app-default-behavior/on-context-created'
import config from 'mc/config'
import Timer from 'timer'
import Headers from 'headers'
import Resource from 'Resource'
import type HTTPClient from 'embedded:network/http/client'
import type { HTTPClientProvider } from 'embedded:network/http/client'
import { Emoticon } from 'effects/emoticon'
import { Emotion, setFaceDizzy, setFaceDroop } from 'face-state'
import type { Content as PiuContent } from 'piu/MC'
import { createDataTransfer } from 'sanny/data-transfer'
import { readBatteryState } from 'battery-status'
import { createBatteryIndicator } from 'sanny/battery-view'
import { createAquarium } from 'sanny/aquarium-view'
import { setFaceSwipeHandler, setFaceTouchHandler } from 'app-controller'

declare const device: {
  network: {
    http: {
      client: HTTPClientProvider
    }
  }
}

// ---- sanny chat: conversation mode via the PC chat server ----
// The drawer button "会話モード" toggles a hands-free conversation
// loop (it is the only conversation toggle — a face tap no longer
// switches modes; see the face-touch reaction below): listen in 1 s
// chunks; ~1 s of silence after speech sends the recording, and
// ~2 s of silence with no speech turns the mode off by itself.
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
// How long the face-touch heart reaction stays up. The same 5 s as
// upstream's touch-panel petting (TOUCH_PANEL_HAPPY_DURATION_MS in
// the default behavior).
const FACE_REACTION_DURATION_MS = 5000

// ---- sanny motion reactions: shake = dizzy eyes, tilt = droop ----
// How long the eyes keep spinning after a shake.
const DIZZY_DURATION_MS = 3000
// How far the whole face sinks (px) while the device lies tilted.
// The face behaviors ease toward the target over ~2.5 s.
const DROOP_OFFSET_PX = 20
// The tilt state is polled, not event-driven (see the IMU handler
// below), at this interval.
const POSTURE_POLL_MS = 250
// How long the upside-down SAD reaction stays up. The same 5 s as
// upstream's motion reactions (MOTION_DETECT_COLD_DURATION_MS in
// the default behavior) and the face-touch heart reaction.
const UPSIDE_DOWN_DURATION_MS = 5000
// How long the impact (knock) burst marker stays at the screen
// edge. The impact phrase keeps playing after it is gone; the
// marker is just the visual "bang".
const IMPACT_MARKER_MS = 1000
// Edge length (px) of the square impact burst marker.
const IMPACT_MARKER_SIZE = 56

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

// ---- sanny dizzy phrases: lines for the shake reaction only ----
// A dedicated set (see dizzy/README.md), separate from
// SANNY_PHRASES: a shake should be answered with a dizzy line,
// not a generic greeting. Same format (11025 Hz mono 16-bit WAVs
// in dizzy/, VOICEVOX speaker 1).
const SANNY_DIZZY_PHRASES: { file: string; text: string }[] = [
  { file: 'dizzy1.wav', text: '目が回る〜' },
  { file: 'dizzy2.wav', text: 'ふらふらする〜' },
  { file: 'dizzy3.wav', text: 'うぇ〜、気持ち悪い…' },
  { file: 'dizzy4.wav', text: '止めて〜、回ってる〜' },
  { file: 'dizzy5.wav', text: '星が見える…' },
  { file: 'dizzy6.wav', text: '世界が回ってる〜' },
]

// ---- sanny impact phrases: lines for the knock reaction only ----
// Played with the burst marker when the IMU layer reports an
// impact (see impact/README.md). Same format (11025 Hz mono
// 16-bit WAVs in impact/, VOICEVOX speaker 1).
const SANNY_IMPACT_PHRASES: { file: string; text: string }[] = [
  { file: 'impact1.wav', text: 'いてっ！' },
  { file: 'impact2.wav', text: 'いたたた…' },
  { file: 'impact3.wav', text: 'うわっ！' },
  { file: 'impact4.wav', text: 'ぶつけたぁ…' },
  { file: 'impact5.wav', text: 'いてっ！何するんだよォ' },
]

// ---- sanny melodies: short tunes on robot.tone() ----
// Note frequencies in Hz (C major, A4 = 440). A tune is a list of
// [frequency, milliseconds]; the player adds a short gap between
// notes. robot.tone() renders at 24000 Hz, which the device plays
// a little sharp (same quirk as the 24 kHz chipmunk reply), so
// these are beeps rather than concert pitch.
// ---- sanny melodies: short tunes as 11025 Hz WAVs ----
// Melodies are WAVs (see melodies/README.md), played through
// playAudio like the phrases. robot.tone() is NOT used for tunes:
// it renders at 24000 Hz, which the device plays fast and sharp,
// so a tone() melody sounds garbled (confirmed on the real device).
// A single beep is fine, but a tune needs the right speed, so it
// is a WAV. The note lists live in melodies/generate-melodies.mjs;
// the Akata melody there is approximate (user approved).
const SANNY_MELODIES: { file: string; text: string }[] = [
  { file: 'twinkle.wav', text: 'きらきら星' },
  // Temporarily twinkle-only (user request 2026-12-11); the other
  // WAVs stay embedded, uncomment to bring them back.
  // { file: 'frog.wav', text: 'かえるの合唱' },
  // { file: 'arpeggio.wav', text: 'アルペジオ' },
  // { file: 'akata.wav', text: '赤田首里御殿' },
]

// ---- sanny offline conversation: response phrases ----
// Short conversational acknowledgments for the offline conversation
// mode (ギリギリ会話). Unlike SANNY_PHRASES (greetings), these are
// replies: the device hears the user speak and answers with one of
// these at random. Same format (11025 Hz mono 16-bit WAV in
// responses/, see responses/README.md); the files there now are
// sine-tone placeholders, real VOICEVOX recordings replace them.
const SANNY_RESPONSES: { file: string; text: string }[] = [
  { file: 'sounanda.wav', text: 'そうなんだ！' },
  { file: 'hee.wav', text: 'へぇ〜' },
  { file: 'wakaru.wav', text: 'わかる！' },
  { file: 'sorede.wav', text: 'それで？' },
  { file: 'unun.wav', text: 'うんうん' },
  { file: 'sugoi.wav', text: 'すごいね' },
  { file: 'honto.wav', text: 'ほんと？' },
  { file: 'naruhodo.wav', text: 'なるほど〜' },
  { file: 'ahaha.wav', text: 'あはは' },
  { file: 'fuun.wav', text: 'ふーん' },
]

// A request to sing, from the Whisper transcript of what the user
// said (X-Transcript header). "うた" is deliberately broad — it also
// matches うたたね and the like — so a song plays whenever the word
// for song shows up.
function isSingRequest(text: string): boolean {
  return text.includes('歌って') || text.includes('うたって') || text.includes('うた')
}

// ---- sanny offline clap trigger: two sharp claps -> a song ----
// A clap is a very short, very loud transient: a few 10 ms slices at
// near full scale, with quiet around it. Sustained speech stays loud
// for much longer, so it does not look like a clap. The peak
// threshold is deliberately high so ordinary speech does not
// false-trigger: speech peaks near the mic are typically a few
// thousand, while a hand clap at ~30 cm peaks near full scale.
// Returns the offset (ms) of each clap inside the WAV.
const CLAP_PEAK = 16000
const CLAP_SLICE_MS = 10
const CLAP_MAX_DURATION_MS = 30
const CLAP_MIN_GAP_MS = 50
const CLAP_MAX_GAP_MS = 500

function clapEventsInWav(wav: ArrayBuffer): number[] {
  try {
    if (wav.byteLength <= 44) return []
    const view = new DataView(wav)
    const channels = view.getUint16(22, true)
    const sampleRate = view.getUint32(24, true)
    const bits = view.getUint16(34, true)
    if (bits !== 16 || channels !== 1 || sampleRate < 8000 || sampleRate > 48000) return []
    const pcm = new Int16Array(wav, 44, (wav.byteLength - 44) >> 1)
    const sliceSamples = Math.max(1, Math.floor((sampleRate * CLAP_SLICE_MS) / 1000))
    const sliceCount = Math.floor(pcm.length / sliceSamples)
    // Peak of each 10 ms slice.
    const peaks: number[] = []
    for (let s = 0; s < sliceCount; s++) {
      let peak = 0
      const start = s * sliceSamples
      for (let i = start; i < start + sliceSamples; i++) {
        const v = pcm[i]
        const mag = v < 0 ? -v : v
        if (mag > peak) peak = mag
      }
      peaks.push(peak)
    }
    // A clap is a short run of loud slices (at most 30 ms). Longer
    // loud runs are sustained speech, not a clap.
    const events: number[] = []
    let s = 0
    while (s < sliceCount) {
      if (peaks[s] < CLAP_PEAK) {
        s++
        continue
      }
      let end = s
      while (end + 1 < sliceCount && peaks[end + 1] >= CLAP_PEAK) end++
      const durationMs = (end - s + 1) * CLAP_SLICE_MS
      if (durationMs <= CLAP_MAX_DURATION_MS) {
        events.push(s * CLAP_SLICE_MS)
      }
      s = end + 1
    }
    return events
  } catch {
    return []
  }
}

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
  // Speak / 音を再生 / 録音と再生 removed by user request (2026-12-13).
  for (const key of ['speakStackchan', 'playTone', 'recordPlayback']) robot.drawer.removeDrawerButton(key)
  // ---- sanny manner mode (マナーモード): silent mode ----
  // A drawer toggle (added below, next to the other mode toggles).
  // When ON, every audio output is suppressed but the visual side
  // still works: balloons show what would have been said or played,
  // the face keeps moving, and listening/recording still runs.
  // In-memory only — a reboot turns it off again. Declared here,
  // at function scope, so every audio path below can read it.
  let mannerModeOn = false
  if (!config.sannyAudioDisabled) {
    // TTS (robot.audio.say) is the one audio path the overlay does
    // not call itself: upstream's "Speak" drawer button calls it.
    // Wrap it once so manner mode silences TTS too, whatever calls
    // it. In manner mode the text goes to a balloon instead, and the
    // { success: false, reason } shape is the same one say()
    // returns when audio is busy, so upstream just traces it.
    // sing() is the same engine (a song is audio too), so it gets
    // the same treatment; nothing calls it today.
    const audioSay = robot.audio.say.bind(robot.audio)
    robot.audio.say = async (text: string, volume?: number) => {
      if (mannerModeOn) {
        robot.showBalloon(text)
        Timer.set(() => robot.hideBalloon(), 2000)
        return { success: false, reason: 'manner mode' }
      }
      return audioSay(text, volume)
    }
    const audioSing = robot.audio.sing.bind(robot.audio)
    robot.audio.sing = async (koe: string, volume?: number) => {
      if (mannerModeOn) {
        robot.showBalloon('♪')
        Timer.set(() => robot.hideBalloon(), 2000)
        return { success: false, reason: 'manner mode' }
      }
      return audioSing(koe, volume)
    }
    // Prime both audio paths once shortly after boot. The first recording
    // after power-on used to come back with a harsh burst: the output path
    // (shared I2S clocks / amplifier) only settles after it has run once,
    // and the first capture start is unsettled as well. A silent tone plus
    // a short throwaway recording move both first-use effects to boot
    // time, where nobody is listening yet.
    Timer.set(() => {
      void (async () => {
        try {
          // Manner mode: skip the beep; the throwaway recording
          // still runs (silent input, fixes the first-record noise).
          if (!mannerModeOn) await robot.tone(880, 60, 0)
          await robot.record(250)
          trace('[SannyAudioPrime] done\n')
        } catch (error) {
          trace(`[SannyAudioPrime] error ${String(error)}\n`)
        }
      })()
    }, 1500)
    // Shared helpers and mode flags, declared before the conversation
    // loop so the loop can use them (a sing request plays a melody)
    // without forward references.
    const sleep = (ms: number) =>
      new Promise<void>((resolve) => {
        Timer.set(() => resolve(), ms)
      })
    let chatModeOn = false
    let offlineChatModeOn = false
    let phraseBusy = false
    let melodyBusy = false
    // Play a WAV with RMS-driven mouth animation, the same shape as
    // the conversation reply path.
    const playWavWithMouth = async (wav: ArrayBuffer): Promise<void> => {
      // Manner mode: no sound, and no mouth animation for a sound
      // that is not played. The caller still shows the balloon, so
      // the user sees what would have been said or sung. This one
      // gate covers phrases, offline responses, and melodies.
      if (mannerModeOn) return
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
    // Load one WAV resource (a phrase, a response, or a melody).
    // The WAVs are declared under "data" in manifest_sanny.json,
    // NOT under "resources": resources converts WAV to .maud
    // (IMA ADPCM), so the resource would be named hello.maud and
    // the bytes would not be a WAV at all. "data" embeds the file
    // verbatim, so new Resource('hello.wav') returns the raw WAV.
    // A missing file is skipped silently (a placeholder not yet
    // replaced, or a typo in the list) instead of crashing.
    const loadWavResource = (file: string): ArrayBuffer | null => {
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
    // Play a random WAV from a list with mouth animation. Caller
    // owns the mode/busy guards; this only loads and plays. A load
    // failure shows a balloon instead of failing silently, so a
    // broken resource is visible instead of nothing happening.
    const playRandomWavFromList = async (
      list: { file: string; text: string }[],
    ): Promise<boolean> => {
      const entry = list[Math.floor(Math.random() * list.length)]
      const wav = loadWavResource(entry.file)
      if (!wav) {
        robot.showBalloon('読み込み失敗')
        return false
      }
      robot.showBalloon(entry.text)
      await playWavWithMouth(wav)
      Timer.set(() => robot.hideBalloon(), 2000)
      return true
    }
    // Play a random melody WAV with mouth animation (it looks like
    // singing). Caller owns the busy flag; prefix is the balloon
    // lead-in ('♪' or '歌うよ〜').
    const playRandomMelodyWav = async (prefix: string): Promise<boolean> => {
      const entry = SANNY_MELODIES[Math.floor(Math.random() * SANNY_MELODIES.length)]
      const wav = loadWavResource(entry.file)
      if (!wav) {
        robot.showBalloon('読み込み失敗')
        return false
      }
      robot.showBalloon(`${prefix} ${entry.text}`)
      await playWavWithMouth(wav)
      Timer.set(() => robot.hideBalloon(), 1000)
      return true
    }
    // Conversation mode (B route): the drawer button toggles a loop.
    // ON: listen -> send speech -> play the reply -> listen again.
    // OFF: the loop stops after the step it is in; a reply that is
    // already playing is allowed to finish.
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
          // "Sing": if the user asked for a song, play a random
          // melody instead of the LLM reply. The transcript is the
          // Whisper text from the X-Transcript header. The melody
          // plays here, inside conversation mode, so it takes the
          // melodyBusy flag itself; the drawer melody button refuses
          // to run while conversation mode is on, so nothing else
          // can be playing. Listen again afterwards.
          if (isSingRequest(result.transcript)) {
            if (!melodyBusy) {
              melodyBusy = true
              try {
                await playRandomMelodyWav('歌うよ〜')
              } catch (error) {
                trace(`[SannySing] error ${String(error)}\n`)
              } finally {
                melodyBusy = false
              }
            }
            continue
          }
          robot.showBalloon(result.reply || '…')
          // Manner mode: the reply shows in the balloon only — no
          // audio and no mouth animation — then the loop listens
          // again below.
          if (!mannerModeOn) {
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
        }
      } finally {
        chatLoopRunning = false
      }
    }
    const toggleChatMode = () => {
      if (offlineChatModeOn) {
        robot.ui.closeDrawer()
        robot.showBalloon('オフライン会話がONだよ')
        Timer.set(() => robot.hideBalloon(), 2000)
        return
      }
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
    // Face touch is communication, not a mode switch: conversation
    // mode is toggled only from the drawer button above. A tap on
    // the face and a swipe across it (petting) both get the heart
    // reaction — HAPPY with the heart emoticon for 5 s. This reuses
    // the building blocks of upstream's touch-panel petting
    // (setEmotion(HAPPY) plus the 'heart' Emoticon effect, which is
    // keyed 'emotion' so it replaces — and is replaced — cleanly,
    // and a 5 s restore) because upstream's petting itself is
    // driven by the head touch panel (Si12T), which this board does
    // not have, so it can never fire here. The sanny patch splits
    // the gesture in the face behaviors: a touch that stayed in
    // place reaches here through setFaceTouchHandler, a drag
    // through setFaceSwipeHandler, and a swipe never also fires the
    // tap. One gesture restarts the reaction and its restore timer,
    // so a tap fires it exactly once and repeated petting just
    // extends it. The restore goes to NEUTRAL, the resting emotion:
    // the runtime exposes no current-emotion getter to save.
    // The reaction is visual only — no audio — so manner mode
    // needs no gate here.
    let faceReactionTimer: ReturnType<typeof Timer.set> | undefined
    let faceReactionEffect: PiuContent | null = null
    const reactToFaceTouch = () => {
      robot.face.setEmotion(Emotion.HAPPY)
      if (faceReactionEffect) robot.ui.removeEffect(faceReactionEffect)
      faceReactionEffect = new Emoticon({ key: 'heart', name: 'emotion' })
      robot.ui.addEffect(faceReactionEffect)
      if (faceReactionTimer) Timer.clear(faceReactionTimer)
      faceReactionTimer = Timer.set(() => {
        faceReactionTimer = undefined
        if (faceReactionEffect) {
          robot.ui.removeEffect(faceReactionEffect)
          faceReactionEffect = null
        }
        robot.face.setEmotion(Emotion.NEUTRAL)
      }, FACE_REACTION_DURATION_MS)
    }
    setFaceTouchHandler(reactToFaceTouch)
    setFaceSwipeHandler(reactToFaceTouch)

    // ---- sanny offline fun: phrases, melodies, shake (no PC) ----
    // These run on the device alone. They never touch the chat server,
    // and they stay quiet while conversation mode (PC or offline) is
    // listening so the shared I2S bus is never fought over. The WAV
    // helpers (playWavWithMouth, loadWavResource,
    // playRandomWavFromList, playRandomMelodyWav) are shared with the
    // chat loop and live above it.
    const playRandomPhrase = async (): Promise<boolean> => {
      if (phraseBusy || chatModeOn || offlineChatModeOn) return false
      phraseBusy = true
      try {
        robot.ui.closeDrawer()
        return await playRandomWavFromList(SANNY_PHRASES)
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
    // Dizzy phrases: the shake reaction's dedicated lines (see
    // SANNY_DIZZY_PHRASES). Same busy/mode gates as
    // playRandomPhrase — it takes the same phraseBusy flag, so a
    // generic phrase and a dizzy line can never overlap — but no
    // drawer to close: a shake is not a drawer action.
    const playRandomDizzyPhrase = async (): Promise<boolean> => {
      if (phraseBusy || chatModeOn || offlineChatModeOn) return false
      phraseBusy = true
      try {
        return await playRandomWavFromList(SANNY_DIZZY_PHRASES)
      } catch (error) {
        trace(`[SannyDizzy] error ${String(error)}\n`)
        return false
      } finally {
        phraseBusy = false
      }
    }
    // Melodies: one random tune as a WAV (see melodies/README.md).
    const playRandomMelody = async (): Promise<void> => {
      if (melodyBusy || chatModeOn || offlineChatModeOn) return
      melodyBusy = true
      try {
        robot.ui.closeDrawer()
        await playRandomMelodyWav('♪')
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
    // Offline conversation mode (ギリギリ会話): no PC, no server,
    // no understanding. The device listens in the same 1 s chunks
    // as conversation mode; when the user speaks and then ~1 s of
    // silence follows, it answers with a random response phrase
    // (it does not know what was said — it only knows someone
    // spoke). ~2 s of silence with no speech turns the mode off
    // by itself. Two sharp claps in a row mean "sing": a random
    // melody plays instead of a response phrase.
    let offlineChatLoopRunning = false
    const runOfflineChatLoop = async () => {
      if (offlineChatLoopRunning) return
      offlineChatLoopRunning = true
      try {
        while (offlineChatModeOn) {
          robot.showBalloon('聞いてるよ…')
          let heardSpeech = false
          let silentChunks = 0
          let recordedChunks = 0
          let doubleClap = false
          let lastClapAtMs: number | null = null
          while (recordedChunks < CHAT_MAX_CHUNKS) {
            let piece: ArrayBuffer
            try {
              piece = await robot.record(CHAT_CHUNK_MS)
            } catch (error) {
              trace(`[SannyOfflineChat] record error ${String(error)}\n`)
              break
            }
            if (!offlineChatModeOn) break
            const chunkStartMs = recordedChunks * CHAT_CHUNK_MS
            recordedChunks += 1
            // Claps first: they also read as speech, so check them
            // before the speech test. Two claps within ~0.5 s pair
            // up across chunk boundaries via the running clock.
            for (const atMs of clapEventsInWav(piece)) {
              const when = chunkStartMs + atMs
              if (
                lastClapAtMs !== null &&
                when - lastClapAtMs >= CLAP_MIN_GAP_MS &&
                when - lastClapAtMs <= CLAP_MAX_GAP_MS
              ) {
                doubleClap = true
              }
              lastClapAtMs = when
            }
            const pieceLevels = mouthLevelsForWav(piece)
            const pieceHasSpeech = !!pieceLevels && pieceLevels.some(v => v >= CHAT_SPEECH_LEVEL)
            if (pieceHasSpeech) {
              heardSpeech = true
              silentChunks = 0
            } else if (heardSpeech) {
              silentChunks += 1
              if (silentChunks >= CHAT_SILENCE_TO_SEND) break
            } else {
              silentChunks += 1
              if (silentChunks >= CHAT_SILENCE_TO_OFF) {
                offlineChatModeOn = false
                robot.showBalloon('オフライン会話OFF')
                Timer.set(() => robot.hideBalloon(), 2000)
                break
              }
            }
          }
          if (!offlineChatModeOn) break
          if (!heardSpeech) continue
          // Answer: a song on a double clap, otherwise a random
          // response phrase. The loop itself owns the I2S bus while
          // it is on, so it plays directly instead of going through
          // the drawer-button guards. If a stray melody or phrase
          // is still playing from before the mode was turned on,
          // skip answering this round and listen again.
          if (melodyBusy || phraseBusy) continue
          if (doubleClap) {
            melodyBusy = true
            try {
              await playRandomMelodyWav('歌うよ〜')
            } catch (error) {
              trace(`[SannyOfflineChat] sing error ${String(error)}\n`)
            } finally {
              melodyBusy = false
            }
          } else {
            phraseBusy = true
            try {
              await playRandomWavFromList(SANNY_RESPONSES)
            } catch (error) {
              trace(`[SannyOfflineChat] error ${String(error)}\n`)
            } finally {
              phraseBusy = false
            }
          }
        }
      } finally {
        offlineChatLoopRunning = false
      }
    }
    const toggleOfflineChatMode = () => {
      if (chatModeOn) {
        robot.ui.closeDrawer()
        robot.showBalloon('会話モードがONだよ')
        Timer.set(() => robot.hideBalloon(), 2000)
        return
      }
      if (offlineChatModeOn) {
        offlineChatModeOn = false
        robot.ui.closeDrawer()
        robot.showBalloon('オフライン会話OFF')
        Timer.set(() => robot.hideBalloon(), 2000)
        return
      }
      offlineChatModeOn = true
      robot.ui.closeDrawer()
      void runOfflineChatLoop()
    }
    // オフライン会話 drawer button removed by user request
    // (2026-12-13); the loop code stays but nothing starts it.
    void toggleOfflineChatMode
    // Manner mode (マナーモード): a silent mode. ON suppresses every
    // audio output (TTS, phrases, melodies, replies, beeps) while the
    // visual side keeps working (balloons, face, listening). The
    // audio paths themselves check mannerModeOn; this button only
    // flips the flag. In-memory only — a reboot turns it off again.
    const toggleMannerMode = () => {
      mannerModeOn = !mannerModeOn
      robot.ui.closeDrawer()
      robot.showBalloon(mannerModeOn ? 'マナーモードON' : 'マナーモードOFF')
      Timer.set(() => robot.hideBalloon(), 2000)
    }
    robot.drawer.addDrawerButton({
      key: 'sannyMannerMode',
      label: 'マナーモード',
      callback: toggleMannerMode,
    })
    // ---- sanny phone data transfer (データ転送): face photo + music ----
    // The データ転送 toggle runs an HTTP upload server (see
    // data-transfer.ts); the phone's browser converts and uploads a
    // face photo and a music WAV, stored as files on the device.
    // 写真顔 shows the uploaded photo full-screen as the face, and
    // 音楽 plays the uploaded WAV through playWavWithMouth, so
    // manner mode silences it like every other sound.
    // データ転送 / 写真顔 / 音楽 drawer buttons removed by user
    // request (2026-12-13); the module stays in the tree.
    const dataTransfer = createDataTransfer(robot, playWavWithMouth)
    void dataTransfer
    // Motion reactions (see the constants at the top): the upstream
    // behavior maps shake to HOT (sweat) and the fallen* postures to
    // ANGRY, which is not what the user wants, so those events are
    // NOT forwarded to the upstream handler:
    // - shake: the eyes spin in a circle for DIZZY_DURATION_MS via
    //   the face-state dizzy override (the face behaviors animate
    //   the gaze and the chicks), plus the sound reaction: a random
    //   DIZZY phrase (its own set, not the generic phrases), or a
    //   short tone blip when no phrase loads.
    // - fallen*: no emotion at all. The whole face slowly droops
    //   while the device stays tilted instead (the poll below).
    // - upsideDown: SAD for UPSIDE_DOWN_DURATION_MS, handled here
    //   (upstream maps it to SAD too, with the same duration). It
    //   cannot be forwarded to the upstream handler: this behavior
    //   replaces the default behavior, so the handler that was on
    //   imu.onEvent before this section runs is not upstream's
    //   motion reaction.
    // A shake can also make the recognizer report a fallen posture
    // right after; because fallen* never reaches the upstream
    // handler, ANGRY cannot appear during or after a shake either.
    // The dizzy and droop reactions are visual only, so manner mode
    // needs no gate for them; the shake phrase keeps its own gates.
    // The reactions compose with the face-touch heart reaction:
    // that one owns the emotion and its restore timer, while dizzy
    // owns the gaze and droop owns the face position, so none of
    // them can clobber another's restore. The upside-down reaction
    // owns the emotion too while it runs; its restore yields when
    // a face-touch reaction has taken the emotion over in the
    // meantime (that reaction's own timer restores instead).
    let dizzyTimer: ReturnType<typeof Timer.set> | undefined
    let dizzyActive = false
    const startDizzy = () => {
      dizzyActive = true
      setFaceDizzy(true)
      if (dizzyTimer) Timer.clear(dizzyTimer)
      dizzyTimer = Timer.set(() => {
        dizzyTimer = undefined
        dizzyActive = false
        setFaceDizzy(false)
      }, DIZZY_DURATION_MS)
    }
    // Upside-down gets the SAD reaction upstream gives it, run
    // locally with the face-touch reaction's shape: set the
    // emotion, restore to NEUTRAL on a timer. The restore yields
    // to a face-touch reaction that started after it (see the
    // composition note above).
    let upsideDownTimer: ReturnType<typeof Timer.set> | undefined
    const showUpsideDownSad = () => {
      robot.face.setEmotion(Emotion.SAD)
      if (upsideDownTimer) Timer.clear(upsideDownTimer)
      upsideDownTimer = Timer.set(() => {
        upsideDownTimer = undefined
        if (faceReactionTimer) return
        robot.face.setEmotion(Emotion.NEUTRAL)
      }, UPSIDE_DOWN_DURATION_MS)
    }
    if (robot.imu != null) {
      const imu = robot.imu
      imu.onEvent = (event) => {
        if (event.motion === 'upsideDown') {
          showUpsideDownSad()
          return
        }
        if (event.motion !== 'shake') return
        startDizzy()
        void (async () => {
          if (chatModeOn || offlineChatModeOn || phraseBusy || melodyBusy) return
          const said = await playRandomDizzyPhrase()
          // Manner mode: no fallback beeps either (the phrase
          // balloon already showed, or the load failed and the
          // balloon says so).
          if (!said && !mannerModeOn) {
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
      // Impact (knock) reaction: the IMU layer detects the spike
      // and reports the direction (see imu.ts); here it becomes a
      // burst marker at that screen edge for IMPACT_MARKER_MS,
      // plus a random impact phrase. The marker is the 'burst'
      // Emoticon (a drawn star polygon — there is no burst
      // sprite), keyed 'impact' so it never replaces the
      // face-touch heart ('emotion'). The marker is visual only,
      // so manner mode does not gate it; the phrase goes through
      // the same busy/mode gates as the shake phrase, and its
      // balloon is the one playRandomWavFromList shows. 'front'
      // (a knock along the screen axis) gets the center-top spot,
      // like 'top'.
      let impactTimer: ReturnType<typeof Timer.set> | undefined
      let impactEffect: PiuContent | null = null
      const impactMarkerPosition = (direction: string): { left: number; top: number } => {
        const screen = config.uiScreenWidth ?? 240
        const center = Math.round((screen - IMPACT_MARKER_SIZE) / 2)
        const far = screen - IMPACT_MARKER_SIZE - 2
        switch (direction) {
          case 'left':
            return { left: 2, top: center }
          case 'right':
            return { left: far, top: center }
          case 'bottom':
            return { left: center, top: far }
          case 'front':
          case 'top':
          default:
            return { left: center, top: 2 }
        }
      }
      imu.onImpact = (direction) => {
        if (impactEffect) robot.ui.removeEffect(impactEffect)
        const position = impactMarkerPosition(direction)
        impactEffect = new Emoticon({
          key: 'burst',
          name: 'impact',
          left: position.left,
          top: position.top,
          width: IMPACT_MARKER_SIZE,
          height: IMPACT_MARKER_SIZE,
        })
        robot.ui.addEffect(impactEffect)
        if (impactTimer) Timer.clear(impactTimer)
        impactTimer = Timer.set(() => {
          impactTimer = undefined
          if (impactEffect) {
            robot.ui.removeEffect(impactEffect)
            impactEffect = null
          }
        }, IMPACT_MARKER_MS)
        void (async () => {
          if (chatModeOn || offlineChatModeOn || phraseBusy || melodyBusy) return
          phraseBusy = true
          try {
            await playRandomWavFromList(SANNY_IMPACT_PHRASES)
          } catch (error) {
            trace(`[SannyImpact] error ${String(error)}\n`)
          } finally {
            phraseBusy = false
          }
        })()
      }
      // The IMU samples only while started: start() runs the
      // timer that feeds the MotionRecognizer (see imu.ts), and
      // without it no motion event ever fires and the posture
      // below never changes. Upstream's default behavior is what
      // normally starts it; this behavior replaces that file, so
      // it starts the IMU itself. start() is double-start safe.
      imu.start()
      // Tilt (droop) is state-driven, not event-driven: posture
      // events fire only on transitions, and returning upright
      // fires none, so an event handler cannot know the device is
      // still tilted — or upright again. Poll the recognizer's
      // current posture (the sanny patch exposes it on the IMU) and
      // set the droop target; the face behaviors ease the face
      // down while a fallen posture lasts and back up when it ends.
      // While the dizzy reaction runs, the droop stays at rest so a
      // shake that ends in a tilt spins first and sinks after.
      Timer.repeat(() => {
        const posture = imu.posture
        const tilted =
          posture === 'fallenForward' ||
          posture === 'fallenBackward' ||
          posture === 'fallenLeft' ||
          posture === 'fallenRight'
        setFaceDroop(tilted && !dizzyActive ? DROOP_OFFSET_PX : 0)
      }, POSTURE_POLL_MS)
    }
  }
  // ---- sanny battery: drawer level + charging indicator ----
  // The board reads battery voltage on GPIO1 (see battery-status.ts;
  // charging is inferred from the voltage trend, there is no status
  // pin). The drawer button label carries the remaining level and
  // is refreshed by re-adding the same key (addDrawerButton
  // replaces in place). While charging is inferred, a battery mark
  // with the level fill shows on the normal screen (not the app
  // bar), pulsing gently; it hides when charging ends.
  {
    const BATTERY_POLL_MS = 30_000
    const BATTERY_PULSE_MS = 800
    const indicator = createBatteryIndicator()
    let indicatorShown = false
    let pulseOn = false
    let pulseTimer: ReturnType<typeof Timer.repeat> | undefined
    let lastLevel = 0
    const showBatteryBalloon = () => {
      const state = readBatteryState()
      robot.ui.closeDrawer()
      robot.showBalloon(
        state
          ? `バッテリー ${state.level}%${state.charging ? ' 充電中' : ''}\n${(state.millivolts / 1000).toFixed(2)}V`
          : 'バッテリーなし',
      )
      Timer.set(() => robot.hideBalloon(), 3000)
    }
    const refreshBattery = () => {
      const state = readBatteryState()
      robot.drawer.addDrawerButton({
        key: 'sannyBattery',
        label: !state
          ? 'バッテリーなし'
          : state.charging
            ? `バッテリー ${state.level}% 充電中`
            : `バッテリー ${state.level}%`,
        callback: showBatteryBalloon,
      })
      const charging = state?.charging ?? false
      if (state) lastLevel = state.level
      if (charging && !indicatorShown) {
        indicatorShown = true
        indicator.update(lastLevel, pulseOn)
        robot.ui.addEffect(indicator.effect as PiuContent)
        pulseTimer = Timer.repeat(() => {
          pulseOn = !pulseOn
          indicator.update(lastLevel, pulseOn)
        }, BATTERY_PULSE_MS)
      } else if (!charging && indicatorShown) {
        indicatorShown = false
        if (pulseTimer) Timer.clear(pulseTimer)
        pulseTimer = undefined
        robot.ui.removeEffect(indicator.effect as PiuContent)
      } else if (charging) {
        indicator.update(lastLevel, pulseOn)
      }
    }
    refreshBattery()
    Timer.repeat(refreshBattery, BATTERY_POLL_MS)
  }
  // ---- sanny aquarium (水族館): full-screen fish tank ----
  // Drawer toggle; the tank covers the face as an effect layer.
  // Open the drawer again (triple tap / swipe) and tap 水族館 to
  // return to the face.
  {
    // Lazy: build the tank on first tap, not at boot. Traces are
    // crash breadcrumbs (build46 reset silently on tap, 2026-12-14).
    let aquarium: ReturnType<typeof createAquarium> | undefined
    let aquariumOn = false
    robot.drawer.addDrawerButton({
      key: 'sannyAquarium',
      label: '水族館',
      callback: () => {
        aquariumOn = !aquariumOn
        trace(`[SannyAquarium] toggle ${aquariumOn ? 'on' : 'off'}\n`)
        robot.ui.closeDrawer()
        try {
          if (aquariumOn) {
            if (!aquarium) {
              aquarium = createAquarium()
              trace('[SannyAquarium] created\n')
            }
            robot.ui.addEffect(aquarium.effect as PiuContent)
            trace('[SannyAquarium] added\n')
            aquarium.start()
            trace('[SannyAquarium] started\n')
          } else if (aquarium) {
            aquarium.stop()
            robot.ui.removeEffect(aquarium.effect as PiuContent)
            trace('[SannyAquarium] removed\n')
          }
        } catch (error) {
          trace(`[SannyAquarium] error ${String(error)}\n`)
          aquariumOn = false
        }
      },
    })
  }
  if (config.sannyAudioProbe) {
    // Balloon preview only. The audio-probe (音声テスト) and
    // mic-check (マイク確認) drawer buttons were removed by user
    // request (2026-12-07), along with the probe-level choice and
    // the boot-time probe; the audio-probe and mic-meter modules
    // stay in the tree but nothing registers them anymore.
    const preview = () => {
      robot.ui.closeDrawer()
      robot.showBalloon('文字を確認\nしています')
      Timer.set(() => robot.hideBalloon(), 6000)
    }
    // 吹き出し確認 drawer button removed by user request (2026-12-13).
    if (config.sannyBalloonPreviewOnBoot) Timer.set(preview, 2500)
  }
}
