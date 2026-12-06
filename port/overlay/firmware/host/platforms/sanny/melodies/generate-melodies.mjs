// Generate the melody WAVs (11025 Hz mono 16-bit) from note lists.
// Run: node generate-melodies.mjs   (writes *.wav next to this file)
// Melodies are WAVs, NOT robot.tone(): tone() renders at 24000 Hz,
// which the device plays fast and sharp, so a tone() tune sounds
// garbled. A 11025 Hz WAV played through playAudio sounds right
// (same rate as the built-in TTS and the phrase WAVs).
// Each note is a sine with a soft 2nd harmonic and a short fade,
// with a 50 ms gap between notes. Regenerate after editing a tune.
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const RATE = 11025
const GAP_MS = 50
const DIR = dirname(fileURLToPath(import.meta.url))

const NOTE = {
  C4: 262, D4: 294, E4: 330, F4: 349, FS4: 370, G4: 392, A4: 440, B4: 494,
  C5: 523, D5: 587, E5: 659, F5: 698, FS5: 740, G5: 784,
}

// [frequency, milliseconds] per note.
const MELODIES = {
  // きらきら星 (first two lines)
  twinkle: [
    [NOTE.C4, 300], [NOTE.C4, 300], [NOTE.G4, 300], [NOTE.G4, 300],
    [NOTE.A4, 300], [NOTE.A4, 300], [NOTE.G4, 600],
    [NOTE.F4, 300], [NOTE.F4, 300], [NOTE.E4, 300], [NOTE.E4, 300],
    [NOTE.D4, 300], [NOTE.D4, 300], [NOTE.C4, 600],
  ],
  // かえるの合唱 (two rounds)
  frog: [
    [NOTE.C4, 300], [NOTE.D4, 300], [NOTE.E4, 300], [NOTE.F4, 300],
    [NOTE.E4, 300], [NOTE.D4, 300], [NOTE.C4, 600],
    [NOTE.C4, 300], [NOTE.D4, 300], [NOTE.E4, 300], [NOTE.F4, 300],
    [NOTE.E4, 300], [NOTE.D4, 300], [NOTE.C4, 600],
  ],
  // アルペジオ (original)
  arpeggio: [
    [NOTE.C4, 250], [NOTE.E4, 250], [NOTE.G4, 250], [NOTE.C5, 250],
    [NOTE.E5, 250], [NOTE.G5, 250], [NOTE.E5, 250], [NOTE.C5, 250],
    [NOTE.G4, 250], [NOTE.E4, 250], [NOTE.C4, 600],
  ],
  // 赤田首里御殿 (Akata Shuri Dunchi, Okinawan folk song)
  // APPROXIMATE melody — the user said a rough version is fine
  // (だいたいでいい). Written in the Ryukyu scale (D E F# A B),
  // following the verse + chorus phrasing. Correct it if it sounds
  // wrong: verse 赤田首里殿内 / 黄金灯籠下ぎてぃ / うりが明がりば /
  // 弥勒うんけ, then the chorus しーやーぷー / 耳んめー / 肘んとう /
  // 魚ぬ目ー.
  akata: [
    // 赤田首里殿内
    [NOTE.D4, 250], [NOTE.E4, 250], [NOTE.FS4, 250], [NOTE.A4, 250],
    [NOTE.B4, 250], [NOTE.A4, 400],
    // 黄金灯籠下ぎてぃ
    [NOTE.FS4, 250], [NOTE.E4, 250], [NOTE.D4, 250], [NOTE.E4, 250],
    [NOTE.FS4, 400],
    // うりが明がりば
    [NOTE.A4, 250], [NOTE.B4, 250], [NOTE.A4, 250], [NOTE.FS4, 250],
    [NOTE.E4, 400],
    // 弥勒うんけ
    [NOTE.FS4, 250], [NOTE.E4, 250], [NOTE.D4, 400],
    // しーやーぷー
    [NOTE.B4, 250], [NOTE.A4, 250], [NOTE.FS4, 400],
    // 耳んめー
    [NOTE.B4, 250], [NOTE.A4, 250], [NOTE.FS4, 400],
    // 肘んとう
    [NOTE.A4, 250], [NOTE.FS4, 250], [NOTE.E4, 400],
    // 魚ぬ目ー
    [NOTE.A4, 250], [NOTE.FS4, 250], [NOTE.D4, 500],
  ],
}

function render(notes) {
  const gapSamples = Math.floor((RATE * GAP_MS) / 1000)
  const chunks = []
  let total = 0
  for (let n = 0; n < notes.length; n++) {
    const [hz, ms] = notes[n]
    const count = Math.floor((RATE * ms) / 1000)
    const data = new Int16Array(count)
    for (let i = 0; i < count; i++) {
      const t = i / RATE
      // Fade in/out so notes do not click.
      const env = Math.min(1, i / (RATE * 0.01), (count - i) / (RATE * 0.03))
      const v =
        Math.sin(2 * Math.PI * hz * t) * 0.8 +
        Math.sin(2 * Math.PI * hz * 2 * t) * 0.2
      data[i] = Math.round(v * 11000 * env)
    }
    chunks.push(data)
    total += count
    if (n < notes.length - 1) {
      chunks.push(new Int16Array(gapSamples))
      total += gapSamples
    }
  }
  const pcm = new Int16Array(total)
  let at = 0
  for (const c of chunks) {
    pcm.set(c, at)
    at += c.length
  }
  const buf = Buffer.alloc(44 + total * 2)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + total * 2, 4)
  buf.write('WAVE', 8)
  buf.write('fmt ', 12)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(RATE, 24)
  buf.writeUInt32LE(RATE * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(total * 2, 40)
  Buffer.from(pcm.buffer).copy(buf, 44)
  return buf
}

for (const [name, notes] of Object.entries(MELODIES)) {
  const buf = render(notes)
  writeFileSync(join(DIR, `${name}.wav`), buf)
  console.log(`${name}.wav`, `${(buf.length / 1024).toFixed(1)} KB`,
    `${notes.length} notes, ~${((buf.length - 44) / 2 / RATE).toFixed(1)} s`)
}
