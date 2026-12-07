// Behavior tests for the pure helpers in data-transfer-util.ts:
// base64 decoding of upload payloads and music WAV validation.
// Run with: node --experimental-vm-modules --test data-transfer-util.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'

async function loadUtil() {
  const context = vm.createContext({})
  const source = await readFile(new URL('./data-transfer-util.ts', import.meta.url), 'utf8')
  const module = new vm.SourceTextModule(stripTypeScriptTypes(source), { context })
  await module.link(() => {
    throw new Error('data-transfer-util.ts must not import anything')
  })
  await module.evaluate()
  return module.namespace
}

const { decodeBase64, musicWavProblem, MUSIC_WAV_MAX_BYTES } = await loadUtil()

test('decodeBase64 decodes whole and padded groups', () => {
  assert.deepEqual([...new Uint8Array(decodeBase64('TWFu'))], [77, 97, 110])
  assert.deepEqual([...new Uint8Array(decodeBase64('TWE='))], [77, 97])
  assert.deepEqual([...new Uint8Array(decodeBase64('TQ=='))], [77])
  // Unpadded input is accepted too.
  assert.deepEqual([...new Uint8Array(decodeBase64('TWE'))], [77, 97])
  assert.deepEqual([...new Uint8Array(decodeBase64('TQ'))], [77])
})

test('decodeBase64 round-trips every byte value', () => {
  const bytes = new Uint8Array(256)
  for (let i = 0; i < 256; i++) bytes[i] = i
  const encoded = Buffer.from(bytes).toString('base64')
  assert.deepEqual(new Uint8Array(decodeBase64(encoded)), bytes)
})

test('decodeBase64 tolerates whitespace but rejects invalid input', () => {
  assert.deepEqual([...new Uint8Array(decodeBase64('TW\nFu '))], [77, 97, 110])
  assert.equal(decodeBase64(''), null)
  assert.equal(decodeBase64('A'), null)
  assert.equal(decodeBase64('T!Fu'), null)
  assert.equal(decodeBase64('TW=F'), null)
})

function makeWav({ format = 1, channels = 1, sampleRate = 11025, bits = 16, dataBytes = 22050 } = {}) {
  const buffer = new ArrayBuffer(44 + dataBytes)
  const view = new DataView(buffer)
  const writeTag = (offset, tag) => {
    for (let i = 0; i < tag.length; i++) view.setUint8(offset + i, tag.charCodeAt(i))
  }
  writeTag(0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  writeTag(8, 'WAVE')
  writeTag(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, format, true)
  view.setUint16(22, channels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * channels * (bits / 8), true)
  view.setUint16(32, channels * (bits / 8), true)
  view.setUint16(34, bits, true)
  writeTag(36, 'data')
  view.setUint32(40, dataBytes, true)
  return buffer
}

test('musicWavProblem accepts the device WAV format', () => {
  assert.equal(musicWavProblem(makeWav({})), null)
  assert.equal(musicWavProblem(makeWav({ dataBytes: 2 })), null)
})

test('musicWavProblem rejects anything that is not 11025 Hz mono 16-bit PCM', () => {
  assert.equal(musicWavProblem(makeWav({ sampleRate: 22050 })), 'bad-format')
  assert.equal(musicWavProblem(makeWav({ sampleRate: 44100 })), 'bad-format')
  assert.equal(musicWavProblem(makeWav({ channels: 2 })), 'bad-format')
  assert.equal(musicWavProblem(makeWav({ bits: 8 })), 'bad-format')
  assert.equal(musicWavProblem(makeWav({ format: 3 })), 'bad-format')
  // Header only, no samples.
  assert.equal(musicWavProblem(makeWav({ dataBytes: 0 })), 'bad-format')
  // Not a WAV at all.
  assert.equal(musicWavProblem(new ArrayBuffer(100)), 'bad-format')
})

test('musicWavProblem rejects oversize WAVs before inspecting the header', () => {
  const big = makeWav({ dataBytes: MUSIC_WAV_MAX_BYTES })
  assert.equal(big.byteLength > MUSIC_WAV_MAX_BYTES, true)
  assert.equal(musicWavProblem(big), 'too-large')
  // Even a non-WAV body reports too-large when it exceeds the cap.
  assert.equal(musicWavProblem(new ArrayBuffer(MUSIC_WAV_MAX_BYTES + 1)), 'too-large')
})
