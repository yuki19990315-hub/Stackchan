// Copyright 2026 Sanny port contributors. SPDX-License-Identifier: Apache-2.0
// Aquarium mode (水族館): a full-screen tank on the round display —
// fish swim back and forth with a gentle bob, bubbles rise, seaweed
// sways at the bottom. Toggled from the drawer; the overlay adds
// `effect` via robot.ui.addEffect and calls start()/stop() so the
// animation timer only runs while the tank is shown.
import { Outline } from 'commodetto/outline'
import { Container, Content, Skin } from 'piu/MC'
import type { Shape as PiuShape } from 'piu/shape'
import 'piu/shape'
import Timer from 'timer'

const SCREEN = 240
const TICK_MS = 50

type FishSpec = {
  width: number
  color: string
  baseY: number
  speed: number // px per tick, sign = direction
  bobAmp: number
  bobPhase: number
  startX: number
}

const FISH: FishSpec[] = [
  { width: 44, color: '#ff8c1a', baseY: 70, speed: 1.1, bobAmp: 6, bobPhase: 0, startX: 30 },
  { width: 34, color: '#ff6b9d', baseY: 110, speed: -0.9, bobAmp: 8, bobPhase: 2, startX: 160 },
  { width: 28, color: '#ffd23f', baseY: 145, speed: 1.4, bobAmp: 5, bobPhase: 4, startX: 80 },
  { width: 38, color: '#4dd8ff', baseY: 95, speed: -0.7, bobAmp: 7, bobPhase: 1, startX: 60 },
  { width: 24, color: '#b388ff', baseY: 165, speed: 1.7, bobAmp: 4, bobPhase: 3, startX: 180 },
  { width: 30, color: '#7dff8a', baseY: 130, speed: -1.2, bobAmp: 6, bobPhase: 5, startX: 120 },
]

const BUBBLE_COUNT = 14

function fishOutline(width: number, height: number, facingRight: boolean): Outline {
  // Body (bezier ellipse) + tail triangle, drawn facing right in a
  // width x height box; mirrored by swapping x when facing left.
  const x = (fx: number) => (facingRight ? fx * width : (1 - fx) * width)
  const path = new Outline.CanvasPath()
  // tail
  path.moveTo(x(0), height * 0.12)
  path.lineTo(x(0.3), height * 0.5)
  path.lineTo(x(0), height * 0.88)
  path.closePath()
  // body
  path.moveTo(x(0.24), height * 0.5)
  path.bezierCurveTo(x(0.45), height * 0.02, x(0.85), height * 0.05, x(1), height * 0.5)
  path.bezierCurveTo(x(0.85), height * 0.95, x(0.45), height * 0.98, x(0.24), height * 0.5)
  path.closePath()
  return Outline.fill(path)
}

function circleOutline(radius: number, strokeWidth?: number): Outline {
  const path = new Outline.CanvasPath()
  path.arc(radius, radius, radius, 0, Math.PI * 2)
  path.closePath()
  return strokeWidth ? Outline.stroke(path, strokeWidth, Outline.LINECAP_ROUND) : Outline.fill(path)
}

function seaweedOutline(width: number, height: number, lean: number): Outline {
  const path = new Outline.CanvasPath()
  path.moveTo(0, height)
  path.bezierCurveTo(width * 0.2 + lean, height * 0.7, width * 0.8 - lean, height * 0.35, width * 0.5 + lean, 0)
  path.bezierCurveTo(width * 0.9 - lean, height * 0.35, width * 0.5 + lean, height * 0.7, width, height)
  path.closePath()
  return Outline.fill(path)
}

type FishState = {
  spec: FishSpec
  height: number
  container: Container
  body: PiuShape
  eye: PiuShape
  outlines: [Outline, Outline] // [facingLeft, facingRight]
  x: number
  dir: 1 | -1
}

type BubbleState = {
  shape: PiuShape
  x: number
  y: number
  speed: number
  wobblePhase: number
}

export function createAquarium() {
  const contents: Content[] = []

  // Water: horizontal bands, lighter at the surface, deep at the bottom.
  const bands = ['#1a6fb5', '#16639f', '#12568a', '#0e4975', '#0a3c60', '#072f4c']
  const bandHeight = Math.ceil(SCREEN / bands.length)
  bands.forEach((color, i) => {
    contents.push(
      new Content(null, {
        left: 0,
        top: i * bandHeight,
        width: SCREEN,
        height: bandHeight + 1,
        skin: new Skin({ fill: color }),
      }),
    )
  })
  // Sandy floor.
  contents.push(
    new Content(null, {
      left: 0,
      top: SCREEN - 26,
      width: SCREEN,
      height: 26,
      skin: new Skin({ fill: '#c2a15c' }),
    }),
  )
  // Seaweed along the floor.
  const weeds: [number, number, number][] = [
    [28, 52, 4],
    [52, 38, -3],
    [178, 58, -4],
    [202, 42, 3],
    [104, 30, 2],
  ]
  for (const [left, height, lean] of weeds) {
    const weed = new Shape(null, {
      left,
      top: SCREEN - 18 - height,
      width: 14,
      height,
      skin: new Skin({ fill: '#2e9e5b' }),
    }) as PiuShape
    weed.fillOutline = seaweedOutline(14, height, lean)
    contents.push(weed as unknown as Content)
  }

  // Fish.
  const fishes: FishState[] = FISH.map((spec) => {
    const height = Math.round(spec.width * 0.55)
    const outlines: [Outline, Outline] = [
      fishOutline(spec.width, height, false),
      fishOutline(spec.width, height, true),
    ]
    const dir: 1 | -1 = spec.speed >= 0 ? 1 : -1
    const body = new Shape(null, {
      left: 0,
      top: 0,
      width: spec.width,
      height,
      skin: new Skin({ fill: spec.color }),
    }) as PiuShape
    body.fillOutline = outlines[dir === 1 ? 1 : 0]
    const eyeRadius = Math.max(2, Math.round(spec.width * 0.07))
    const eye = new Shape(null, {
      left: dir === 1 ? spec.width - eyeRadius * 3 : eyeRadius,
      top: Math.round(height * 0.32),
      width: eyeRadius * 2,
      height: eyeRadius * 2,
      skin: new Skin({ fill: '#10202e' }),
    }) as PiuShape
    eye.fillOutline = circleOutline(eyeRadius)
    const container = new Container(null, {
      left: spec.startX,
      top: spec.baseY,
      width: spec.width,
      height,
      contents: [body as unknown as Content, eye as unknown as Content],
    })
    contents.push(container)
    return { spec, height, container, body, eye, outlines, x: spec.startX, dir }
  })

  // Bubbles.
  const bubbles: BubbleState[] = []
  for (let i = 0; i < BUBBLE_COUNT; i++) {
    const radius = 2 + (i % 3)
    const shape = new Shape(null, {
      left: 0,
      top: 0,
      width: radius * 2,
      height: radius * 2,
      skin: new Skin({ fill: '#bfe8ff' }),
    }) as PiuShape
    shape.strokeOutline = circleOutline(radius, 1)
    const bubble: BubbleState = {
      shape,
      x: 20 + ((i * 53) % 200),
      y: (i * 37) % SCREEN,
      speed: 0.8 + (i % 4) * 0.35,
      wobblePhase: i * 1.3,
    }
    shape.coordinates = { ...shape.coordinates, left: bubble.x, top: bubble.y }
    bubbles.push(bubble)
    contents.push(shape as unknown as Content)
  }

  const effect = new Container(null, {
    left: 0,
    top: 0,
    width: SCREEN,
    height: SCREEN,
    clip: true,
    contents,
  })

  let tick = 0
  let timer: ReturnType<typeof Timer.repeat> | undefined

  const step = () => {
    tick++
    for (const fish of fishes) {
      fish.x += fish.spec.speed
      // Wrap around the tank edges, flipping direction at the glass
      // instead so the fish stay visible on the round screen.
      if (fish.x > SCREEN - fish.spec.width - 6 && fish.dir === 1) {
        fish.dir = -1
        fish.spec.speed = -Math.abs(fish.spec.speed)
        fish.body.fillOutline = fish.outlines[0]
        fish.eye.coordinates = { ...fish.eye.coordinates, left: Math.max(2, Math.round(fish.spec.width * 0.07)) }
      } else if (fish.x < 6 && fish.dir === -1) {
        fish.dir = 1
        fish.spec.speed = Math.abs(fish.spec.speed)
        fish.body.fillOutline = fish.outlines[1]
        const eyeRadius = Math.max(2, Math.round(fish.spec.width * 0.07))
        fish.eye.coordinates = { ...fish.eye.coordinates, left: fish.spec.width - eyeRadius * 3 }
      }
      fish.container.coordinates = {
        ...fish.container.coordinates,
        left: Math.round(fish.x),
        top: Math.round(fish.spec.baseY + Math.sin(tick / 9 + fish.spec.bobPhase) * fish.spec.bobAmp),
      }
    }
    for (const bubble of bubbles) {
      bubble.y -= bubble.speed
      if (bubble.y < -8) {
        bubble.y = SCREEN - 20
        bubble.x = 20 + Math.random() * 200
      }
      bubble.shape.coordinates = {
        ...bubble.shape.coordinates,
        left: Math.round(bubble.x + Math.sin(tick / 7 + bubble.wobblePhase) * 2),
        top: Math.round(bubble.y),
      }
    }
  }

  return {
    effect,
    start() {
      if (!timer) timer = Timer.repeat(step, TICK_MS)
    },
    stop() {
      if (timer) Timer.clear(timer)
      timer = undefined
    },
  }
}
