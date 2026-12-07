// Copyright 2026 Sanny port contributors. SPDX-License-Identifier: Apache-2.0
// Full-screen photo face for the phone data transfer feature: the
// uploaded 240x240 RGB565 image, shown as the face via ui.setMain
// (robot.ui.showFace() restores the normal face). The rendering path
// mirrors the upstream camera preview on device
// (modules/camera/device/camera-preview.ts): a RuntimeBitmapPort
// blits a commodetto Bitmap, with a sampled mosaic as the fallback
// when bitmap drawing is unavailable. AppBar/Drawer stay active on
// top of a MainContent, so the drawer toggle still turns it off.
//
// The pixels arrive as raw RGB565, NOT as a JPEG: the only JPEG
// decoder in the tree (modules/image/jpeg-scaled-decoder) is a
// two-Worker streaming pipeline hard-capped at 64x64 output for
// podcast artwork, so it cannot produce a 240x240 photo. The upload
// page converts the image in the phone browser instead, and this
// module owns the byte order it must pack.
import Bitmap from 'commodetto/Bitmap'
import { type CameraFrame, type MosaicBlock, sampleRgb565Mosaic, toPiuColorString } from 'camera-preview-utils'
import type { MainContent } from 'common-view'
import config from 'mc/config'
import { Behavior, Container, type Port as PiuPort, Skin } from 'piu/MC'
import RuntimeBitmapPort from 'runtime-bitmap-port'

export const PHOTO_WIDTH = 240
export const PHOTO_HEIGHT = 240
export const PHOTO_PIXEL_BYTES = PHOTO_WIDTH * PHOTO_HEIGHT * 2

// Same display-format lookup as the upstream camera preview: the
// Poco pixel format named by config.format, RGB565LE when unset.
const PHOTO_BITMAP_FORMAT =
  (Bitmap as unknown as Record<string, number>)[String((config as { format?: string }).format ?? '')] ?? Bitmap.RGB565LE

// Byte order the upload page must pack RGB565 pixels in.
export function photoPixelByteOrder(): 'be' | 'le' {
  return PHOTO_BITMAP_FORMAT === Bitmap.RGB565BE ? 'be' : 'le'
}

type BitmapPort = PiuPort & {
  drawBitmap?: (bitmap: Bitmap, x: number, y: number, sx?: number, sy?: number, sw?: number, sh?: number) => void
  clearBitmap?: () => void
}

export function createPhotoFaceView(pixels: ArrayBuffer): MainContent {
  const frame: CameraFrame = {
    width: PHOTO_WIDTH,
    height: PHOTO_HEIGHT,
    imageType: photoPixelByteOrder() === 'be' ? 'rgb565be' : 'rgb565le',
    buffer: pixels,
  }
  const blocks: MosaicBlock[] = sampleRgb565Mosaic(frame, {
    width: PHOTO_WIDTH,
    height: PHOTO_HEIGHT,
    blockSize: 48,
  })
  let bitmap: Bitmap | null = null
  if (pixels.byteLength >= PHOTO_PIXEL_BYTES) {
    try {
      bitmap = new Bitmap(PHOTO_WIDTH, PHOTO_HEIGHT, PHOTO_BITMAP_FORMAT, pixels, 0)
    } catch {
      bitmap = null
    }
  }
  const port = new RuntimeBitmapPort(
    { bitmap, blocks },
    {
      left: 0,
      top: 0,
      width: PHOTO_WIDTH,
      height: PHOTO_HEIGHT,
      Behavior: class extends Behavior {
        bitmap: Bitmap | null = null
        blocks: MosaicBlock[] = []

        onCreate(_port: PiuPort, data: { bitmap: Bitmap | null; blocks: MosaicBlock[] }) {
          this.bitmap = data.bitmap
          this.blocks = data.blocks
        }

        onDisplaying(port: PiuPort) {
          port.invalidate()
        }

        onUndisplaying(port: PiuPort) {
          ;(port as BitmapPort).clearBitmap?.()
          this.bitmap = null
          this.blocks = []
        }

        onDraw(port: PiuPort) {
          port.fillColor('#000000', 0, 0, PHOTO_WIDTH, PHOTO_HEIGHT)
          const bitmapPort = port as BitmapPort
          if (this.bitmap && bitmapPort.drawBitmap) {
            bitmapPort.drawBitmap(this.bitmap, 0, 0, 0, 0, PHOTO_WIDTH, PHOTO_HEIGHT)
            return
          }
          for (const block of this.blocks) {
            port.fillColor(toPiuColorString(block.color), block.x, block.y, block.width, block.height)
          }
        }
      },
    },
  )
  return new Container(null, {
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    skin: new Skin({ fill: '#000000' }),
    contents: [port],
    Behavior: class extends Behavior {
      // MainContentBehavior hook: repaint the photo when shown.
      onShow(container: { first?: { invalidate?: () => void } }) {
        container.first?.invalidate?.()
      }
    },
  }) as MainContent
}
