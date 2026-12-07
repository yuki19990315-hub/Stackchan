// Copyright 2026 Sanny port contributors. SPDX-License-Identifier: Apache-2.0
// Pure helpers for the phone data transfer feature (data-transfer.ts).
// No imports on purpose: the upload page sends binary payloads as
// base64 text because upstream's HttpServerService only exposes the
// request body as a UTF-8 string (Request.text()), and arbitrary
// binary bytes do not survive a UTF-8 string round trip. These
// helpers decode that base64 and validate uploaded music WAVs; both
// are exercised by data-transfer-util.test.mjs.

// Largest accepted music WAV (decoded bytes). 11025 Hz mono 16-bit
// is 22050 bytes per second, so this is roughly 37 seconds; the
// upload page trims to 30 seconds before sending.
export const MUSIC_WAV_MAX_BYTES = 800 * 1024

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const BASE64_VALUES: Int16Array = (() => {
  const table = new Int16Array(128).fill(-1)
  for (let i = 0; i < BASE64_ALPHABET.length; i++) table[BASE64_ALPHABET.charCodeAt(i)] = i
  return table
})()

// Decode base64 text (whitespace tolerated, padding optional) into
// bytes. Returns null on any invalid character or impossible length
// instead of guessing.
export function decodeBase64(text: string): ArrayBuffer | null {
  const clean = text.replace(/\s+/g, '')
  if (clean.length === 0 || clean.length % 4 === 1) return null
  let padding = 0
  if (clean.endsWith('==')) padding = 2
  else if (clean.endsWith('=')) padding = 1
  const bodyLength = clean.length - padding
  const out = new Uint8Array((clean.length / 4) * 3 - padding)
  let written = 0
  for (let i = 0; i < bodyLength; i += 4) {
    const remaining = bodyLength - i
    const v0 = base64Value(clean.charCodeAt(i))
    const v1 = remaining > 1 ? base64Value(clean.charCodeAt(i + 1)) : 0
    const v2 = remaining > 2 ? base64Value(clean.charCodeAt(i + 2)) : 0
    const v3 = remaining > 3 ? base64Value(clean.charCodeAt(i + 3)) : 0
    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) return null
    const triple = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3
    if (written < out.length) out[written++] = (triple >> 16) & 0xff
    if (remaining > 2 && written < out.length) out[written++] = (triple >> 8) & 0xff
    if (remaining > 3 && written < out.length) out[written++] = triple & 0xff
  }
  return out.buffer
}

function base64Value(code: number): number {
  return code >= 0 && code < 128 ? BASE64_VALUES[code] : -1
}

// Why an uploaded music WAV cannot be used, or null when it is a
// playable one: the device plays 11025 Hz mono 16-bit PCM WAVs (the
// phrase/melody format), and the size cap keeps the playback buffer
// inside the chunk heap.
export function musicWavProblem(bytes: ArrayBuffer): 'too-large' | 'bad-format' | null {
  if (bytes.byteLength > MUSIC_WAV_MAX_BYTES) return 'too-large'
  if (bytes.byteLength <= 44) return 'bad-format'
  const view = new DataView(bytes)
  // 'RIFF' and 'WAVE' tags.
  if (view.getUint32(0, false) !== 0x52494646 || view.getUint32(8, false) !== 0x57415645) return 'bad-format'
  const audioFormat = view.getUint16(20, true)
  const channels = view.getUint16(22, true)
  const sampleRate = view.getUint32(24, true)
  const bitsPerSample = view.getUint16(34, true)
  if (audioFormat !== 1 || channels !== 1 || sampleRate !== 11025 || bitsPerSample !== 16) return 'bad-format'
  return null
}
