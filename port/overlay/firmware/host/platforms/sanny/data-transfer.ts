// Copyright 2026 Sanny port contributors. SPDX-License-Identifier: Apache-2.0
// Phone data transfer: a drawer toggle starts upstream's
// HttpServerService on port 8080 and the phone's browser uploads a
// face photo and a music WAV to it. The page (served by GET /)
// converts in the browser before uploading, because the device
// cannot: there is no 240x240 JPEG decoder on device (see
// photo-face-view.ts), and no MP3/AAC decoder at all. Payloads cross
// as base64 text because HttpServerService only exposes the request
// body as a UTF-8 string (Request.text()); the service itself
// buffers the whole body before dispatching, so handlers here read
// it in one text() call. Files land in the Moddable file system
// under config.file.root, next to the VOICEVOX query.json, using the
// same path pattern as modules/audio/tts-voicevox.ts.
import type { StackchanContext } from 'capabilities'
import WiFi from 'ecma-wifi'
import { File } from 'file'
import { HttpServerService, Response } from 'http-server-service'
import config from 'mc/config'
import Timer from 'timer'
import { decodeBase64, musicWavProblem } from 'sanny/data-transfer-util'
import { createPhotoFaceView, PHOTO_PIXEL_BYTES, photoPixelByteOrder } from 'sanny/photo-face-view'

const TRANSFER_PORT = 8080
// The request body is base64 text (4 chars per 3 payload bytes), so
// the service-level cap fits the largest payload — an 800 KB music
// WAV is ~1.07 MB of base64 — with slack.
const MAX_REQUEST_BODY_BYTES = 1_100_000
const FACE_PATH = `${config.file.root}face.rgb565`
const MUSIC_PATH = `${config.file.root}music.wav`
const FILE_IO_CHUNK_BYTES = 8192

// Minimal structural types for the untyped http-server-service JS
// module (the same approach as upstream's mcp-server.ts).
type HttpContextLike = {
  req: { text(): Promise<string | undefined> }
  text(body: string, status?: number): unknown
  json(value: unknown, status?: number): unknown
}
type HttpServerLike = {
  get(path: string, handler: (context: HttpContextLike) => unknown): void
  post(path: string, handler: (context: HttpContextLike) => unknown): void
  close(): void
}

function writeFileBytes(path: string, bytes: ArrayBuffer): void {
  try {
    File.delete(path)
  } catch {
    // Not there yet: creating below is enough.
  }
  const file = new File(path, true)
  try {
    const view = new Uint8Array(bytes)
    for (let offset = 0; offset < view.length; offset += FILE_IO_CHUNK_BYTES) {
      file.write(view.slice(offset, offset + FILE_IO_CHUNK_BYTES).buffer)
    }
  } finally {
    file.close()
  }
}

function readFileBytes(path: string): ArrayBuffer | null {
  let file: File | undefined
  try {
    file = new File(path)
    const length = file.length
    if (length <= 0) return null
    let body: ArrayBuffer | undefined
    let read = 0
    while (read < length) {
      const chunk = file.read(ArrayBuffer, Math.min(65536, length - read))
      if (!chunk || chunk.byteLength === 0) break
      body = body ? body.concat(chunk) : chunk
      read += chunk.byteLength
    }
    return body ?? null
  } catch {
    return null
  } finally {
    try {
      file?.close()
    } catch {
      // Already closed or never opened.
    }
  }
}

function fileSize(path: string): number | null {
  let file: File | undefined
  try {
    file = new File(path)
    return file.length
  } catch {
    return null
  } finally {
    try {
      file?.close()
    } catch {
      // Already closed or never opened.
    }
  }
}

// The upload page. Dependency-free; all conversion happens here in
// the phone's browser. __BE__ is replaced with the RGB565 byte order
// the device display needs (photo-face-view.ts). The storage line is
// fed by GET /status and refreshed after every successful upload;
// the File API exposes no free-space figure, so the page honestly
// labels the number as the total of the files this feature saved.
const UPLOAD_PAGE = `<!doctype html>
<meta charset=utf-8>
<meta name=viewport content="width=device-width,initial-scale=1">
<title>スタックチャン データ転送</title>
<h1>データ転送</h1>
<div id=storage>保存済みファイル: 読込中…</div>
<h2>顔の画像</h2>
<input id=face type=file accept="image/*">
<div id=faceStatus></div>
<h2>音楽</h2>
<input id=music type=file accept="audio/*">
<div id=musicStatus></div>
<script>
var BE = __BE__;
function kb(b) { return (b / 1024).toFixed(1) + ' KB'; }
function refreshStorage() {
  fetch('/status').then(function (r) { return r.json(); }).then(function (s) {
    document.getElementById('storage').textContent =
      '顔の画像: ' + (s.face.exists ? 'あり (' + kb(s.face.bytes) + ')' : 'なし') +
      ' / 音楽: ' + (s.music.exists ? 'あり (' + kb(s.music.bytes) + ')' : 'なし') +
      ' / 保存済みファイル合計: ' + kb(s.usedBytes);
  }).catch(function () {
    document.getElementById('storage').textContent = '保存済みファイル: 取得失敗';
  });
}
function b64(buf) {
  var u = new Uint8Array(buf), s = '', i;
  for (i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768));
  return btoa(s);
}
function post(path, text, statusEl) {
  statusEl.textContent = '送信中…';
  return fetch(path, { method: 'POST', body: text }).then(function (r) {
    if (!r.ok) throw new Error(r.status);
    statusEl.textContent = '完了！';
    refreshStorage();
  }).catch(function (e) { statusEl.textContent = '失敗 (' + e.message + ')'; });
}
document.getElementById('face').addEventListener('change', function (ev) {
  var st = document.getElementById('faceStatus');
  var f = ev.target.files[0];
  if (!f) return;
  st.textContent = '変換中…';
  var img = new Image();
  img.onload = function () {
    var c = document.createElement('canvas');
    c.width = 240; c.height = 240;
    var x = c.getContext('2d');
    var scale = Math.max(240 / img.width, 240 / img.height);
    var w = img.width * scale, h = img.height * scale;
    x.drawImage(img, (240 - w) / 2, (240 - h) / 2, w, h);
    var d = x.getImageData(0, 0, 240, 240).data;
    var out = new Uint8Array(240 * 240 * 2);
    for (var i = 0; i < 240 * 240; i++) {
      var v = ((d[i * 4] >> 3) << 11) | ((d[i * 4 + 1] >> 2) << 5) | (d[i * 4 + 2] >> 3);
      if (BE) { out[i * 2] = v >> 8; out[i * 2 + 1] = v & 255; }
      else { out[i * 2] = v & 255; out[i * 2 + 1] = v >> 8; }
    }
    URL.revokeObjectURL(img.src);
    post('/face', b64(out.buffer), st);
  };
  img.onerror = function () { st.textContent = '画像を読めない'; };
  img.src = URL.createObjectURL(f);
});
document.getElementById('music').addEventListener('change', function (ev) {
  var st = document.getElementById('musicStatus');
  var f = ev.target.files[0];
  if (!f) return;
  st.textContent = '変換中…';
  f.arrayBuffer().then(function (buf) {
    var ac = new (window.AudioContext || window.webkitAudioContext)();
    return ac.decodeAudioData(buf).then(function (decoded) { ac.close(); return decoded; });
  }).then(function (decoded) {
    var dur = Math.min(decoded.duration, 30);
    var off = new OfflineAudioContext(1, Math.ceil(dur * 11025), 11025);
    var src = off.createBufferSource();
    src.buffer = decoded;
    src.connect(off.destination);
    src.start();
    return off.startRendering();
  }).then(function (rendered) {
    var data = rendered.getChannelData(0);
    var n = data.length;
    var buf = new ArrayBuffer(44 + n * 2);
    var v = new DataView(buf);
    function ws(o, s) { for (var i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); }
    ws(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); ws(8, 'WAVEfmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, 11025, true); v.setUint32(28, 22050, true);
    v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    ws(36, 'data'); v.setUint32(40, n * 2, true);
    for (var i = 0; i < n; i++) {
      var s = Math.max(-1, Math.min(1, data[i]));
      v.setInt16(44 + i * 2, s < 0 ? s * 32768 : s * 32767, true);
    }
    return post('/music', b64(buf), st);
  }).catch(function (e) { st.textContent = '変換失敗 (' + e.message + ')'; });
});
refreshStorage();
</script>
`

export function createDataTransfer(
  robot: StackchanContext,
  playWav: (wav: ArrayBuffer) => Promise<void>,
): {
  toggleServer: () => void
  togglePhotoFace: () => void
  playMusic: () => Promise<void>
} {
  let server: HttpServerLike | undefined
  let wifi: WiFi | undefined
  let photoFaceOn = false
  let musicBusy = false

  const balloon = (text: string, ms = 3000) => {
    robot.showBalloon(text)
    Timer.set(() => robot.hideBalloon(), ms)
  }

  // A passive WiFi observer: the firmware's own NetworkService reads
  // the address from its WiFi instance the same way
  // (modules/connectivity/network-service.ts). This instance never
  // connects or disconnects; it only reads connection/address.
  const deviceIp = (): string | null => {
    if (!wifi) wifi = new WiFi({})
    return wifi.connection >= 500 && wifi.address ? wifi.address : null
  }

  const showPhoto = (): boolean => {
    const pixels = readFileBytes(FACE_PATH)
    if (!pixels || pixels.byteLength !== PHOTO_PIXEL_BYTES) {
      if (pixels) trace(`[SannyDataTransfer] face file has ${pixels.byteLength} bytes, want ${PHOTO_PIXEL_BYTES}\n`)
      return false
    }
    robot.ui.setMain(createPhotoFaceView(pixels))
    return true
  }

  const startServer = (): HttpServerLike => {
    const service = new HttpServerService({
      port: TRANSFER_PORT,
      maxRequestBodyBytes: MAX_REQUEST_BODY_BYTES,
    }) as unknown as HttpServerLike
    service.get(
      '/',
      () =>
        new Response(UPLOAD_PAGE.replace('__BE__', photoPixelByteOrder() === 'be' ? 'true' : 'false'), {
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        }),
    )
    service.get('/status', (context) => {
      const faceBytes = fileSize(FACE_PATH)
      const musicBytes = fileSize(MUSIC_PATH)
      return context.json({
        face: { exists: faceBytes !== null, bytes: faceBytes ?? 0 },
        music: { exists: musicBytes !== null, bytes: musicBytes ?? 0 },
        usedBytes: (faceBytes ?? 0) + (musicBytes ?? 0),
      })
    })
    service.post('/face', async (context) => {
      const text = await context.req.text()
      if (!text) return context.text('empty', 400)
      const bytes = decodeBase64(text)
      if (!bytes || bytes.byteLength !== PHOTO_PIXEL_BYTES) return context.text('bad image', 400)
      try {
        writeFileBytes(FACE_PATH, bytes)
      } catch (error) {
        trace(`[SannyDataTransfer] face save error ${String(error)}\n`)
        return context.text('save failed', 500)
      }
      trace(`[SannyDataTransfer] face saved ${bytes.byteLength} bytes\n`)
      // A photo uploaded while the photo face is showing replaces it.
      if (photoFaceOn) showPhoto()
      return context.text('ok')
    })
    service.post('/music', async (context) => {
      const text = await context.req.text()
      if (!text) return context.text('empty', 400)
      const bytes = decodeBase64(text)
      if (!bytes) return context.text('bad data', 400)
      const problem = musicWavProblem(bytes)
      if (problem === 'too-large') return context.text('too large', 413)
      if (problem) return context.text('bad wav', 400)
      try {
        writeFileBytes(MUSIC_PATH, bytes)
      } catch (error) {
        trace(`[SannyDataTransfer] music save error ${String(error)}\n`)
        return context.text('save failed', 500)
      }
      trace(`[SannyDataTransfer] music saved ${bytes.byteLength} bytes\n`)
      return context.text('ok')
    })
    return service
  }

  const toggleServer = () => {
    robot.ui.closeDrawer()
    if (server) {
      server.close()
      server = undefined
      balloon('データ転送OFF', 2000)
      return
    }
    const ip = deviceIp()
    if (!ip) {
      balloon('Wi-Fiがない', 2000)
      return
    }
    try {
      server = startServer()
    } catch (error) {
      trace(`[SannyDataTransfer] server start error ${String(error)}\n`)
      balloon('サーバ起動失敗', 2000)
      return
    }
    trace(`[SannyDataTransfer] server on http://${ip}:${TRANSFER_PORT}\n`)
    balloon(`http://${ip}:${TRANSFER_PORT}`, 8000)
  }

  const togglePhotoFace = () => {
    robot.ui.closeDrawer()
    if (photoFaceOn) {
      photoFaceOn = false
      robot.ui.showFace()
      balloon('写真顔OFF', 2000)
      return
    }
    if (!showPhoto()) {
      balloon('写真がない', 2000)
      return
    }
    photoFaceOn = true
    balloon('写真顔ON', 2000)
  }

  const playMusic = async (): Promise<void> => {
    robot.ui.closeDrawer()
    if (musicBusy) return
    const wav = readFileBytes(MUSIC_PATH)
    if (!wav) {
      balloon('音楽がない', 2000)
      return
    }
    musicBusy = true
    try {
      balloon('♪', 2000)
      // playWav is the overlay's playWavWithMouth: manner mode gates
      // it, so music stays silent in manner mode like every phrase.
      await playWav(wav)
    } catch (error) {
      trace(`[SannyMusic] error ${String(error)}\n`)
    } finally {
      musicBusy = false
    }
  }

  return { toggleServer, togglePhotoFace, playMusic }
}
