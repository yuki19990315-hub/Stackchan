// Copyright 2026 Sanny port contributors. SPDX-License-Identifier: Apache-2.0
// Aquarium mode (水族館): a full-screen tank on the round display.
// Species-drawn fish (clownfish, blue tang, angelfish, goldfish, a
// small school, background silhouettes) with shaded bodies, fins,
// wiggling tails, rising bubbles, light rays, coral, rocks and
// swaying seaweed. Toggled from the drawer; the overlay adds
// `effect` via robot.ui.addEffect and calls start()/stop() so the
// animation timer only runs while the tank is shown.
import { Outline } from 'commodetto/outline'
import { Container, Content, Skin } from 'piu/MC'
import type { Shape as PiuShape } from 'piu/shape'
import 'piu/shape'
import Timer from 'timer'

const SCREEN = 240
const TICK_MS = 50

type Species = 'clown' | 'tang' | 'angel' | 'goldfish' | 'school' | 'shadow'

type FishSpec = {
  species: Species
  width: number
  baseY: number
  speed: number // px per tick, sign = direction
  bobAmp: number
  bobPhase: number
  startX: number
}

const FISH: FishSpec[] = [
  { species: 'clown', width: 46, baseY: 78, speed: 1.0, bobAmp: 5, bobPhase: 0, startX: 40 },
  { species: 'tang', width: 52, baseY: 118, speed: -0.85, bobAmp: 6, bobPhase: 2, startX: 150 },
  { species: 'angel', width: 40, baseY: 92, speed: 0.6, bobAmp: 4, bobPhase: 4, startX: 90 },
  { species: 'goldfish', width: 44, baseY: 152, speed: -0.7, bobAmp: 5, bobPhase: 1, startX: 120 },
  { species: 'shadow', width: 36, baseY: 52, speed: 0.45, bobAmp: 3, bobPhase: 3, startX: 20 },
  { species: 'shadow', width: 28, baseY: 66, speed: -0.4, bobAmp: 3, bobPhase: 5, startX: 190 },
]
// A little school: same heading, formation offsets, synced bob.
for (let i = 0; i < 5; i++) {
  FISH.push({
    species: 'school',
    width: 20,
    baseY: 132 + (i % 3) * 11,
    speed: 1.5,
    bobAmp: 3,
    bobPhase: i * 0.7,
    startX: 30 + i * 17,
  })
}

const BUBBLE_COUNT = 10
const SNOW_COUNT = 10

// x in fish-local space: fx 0 = tail tip, 1 = nose; mirrored by dir.
function fx(width: number, dir: 1 | -1, f: number): number {
  return dir === 1 ? f * width : (1 - f) * width
}

function bodyOutline(width: number, height: number, dir: 1 | -1, tall: boolean): Outline {
  const path = new Outline.CanvasPath()
  const top = tall ? 0.0 : 0.06
  const bottom = tall ? 1.0 : 0.94
  path.moveTo(fx(width, dir, 0.26), height * 0.5)
  path.bezierCurveTo(
    fx(width, dir, 0.42), height * top,
    fx(width, dir, 0.82), height * (top + 0.04),
    fx(width, dir, 1), height * 0.5,
  )
  path.bezierCurveTo(
    fx(width, dir, 0.82), height * (bottom - 0.04),
    fx(width, dir, 0.42), height * bottom,
    fx(width, dir, 0.26), height * 0.5,
  )
  path.closePath()
  return Outline.fill(path)
}

function bellyOutline(width: number, height: number, dir: 1 | -1): Outline {
  const path = new Outline.CanvasPath()
  path.moveTo(fx(width, dir, 0.34), height * 0.62)
  path.bezierCurveTo(
    fx(width, dir, 0.55), height * 0.98,
    fx(width, dir, 0.85), height * 0.92,
    fx(width, dir, 0.97), height * 0.58,
  )
  path.bezierCurveTo(
    fx(width, dir, 0.8), height * 0.78,
    fx(width, dir, 0.5), height * 0.8,
    fx(width, dir, 0.34), height * 0.62,
  )
  path.closePath()
  return Outline.fill(path)
}

// Tail in its own box (tailW x height); wiggle phase -1..1 bends it.
function tailOutline(tailW: number, height: number, dir: 1 | -1, bend: number, flowing: boolean): Outline {
  const path = new Outline.CanvasPath()
  const rootX = dir === 1 ? tailW : 0
  const tipX = dir === 1 ? 0 : tailW
  const spread = flowing ? 0.52 : 0.42
  const bendPx = bend * height * 0.16
  path.moveTo(rootX, height * 0.42)
  path.bezierCurveTo(
    (rootX + tipX) / 2, height * (0.5 - spread) + bendPx,
    tipX, height * (0.5 - spread) + bendPx * 1.6,
    tipX, height * (0.5 - spread * 0.55) + bendPx * 1.6,
  )
  path.bezierCurveTo(
    (rootX + tipX) / 2, height * 0.5 + bendPx,
    (rootX + tipX) / 2, height * 0.5 + bendPx,
    tipX, height * (0.5 + spread * 0.55) + bendPx * 1.6,
  )
  path.bezierCurveTo(
    tipX, height * (0.5 + spread) + bendPx * 1.6,
    (rootX + tipX) / 2, height * (0.5 + spread) + bendPx,
    rootX, height * 0.58,
  )
  path.closePath()
  return Outline.fill(path)
}

function finOutline(finW: number, finH: number, dir: 1 | -1): Outline {
  const path = new Outline.CanvasPath()
  const rootX = dir === 1 ? finW : 0
  const tipX = dir === 1 ? 0 : finW
  path.moveTo(rootX, 0)
  path.bezierCurveTo((rootX + tipX) / 2, finH * 0.15, tipX, finH * 0.55, tipX, finH)
  path.bezierCurveTo((rootX + tipX) / 2, finH * 0.8, rootX, finH * 0.55, rootX, 0)
  path.closePath()
  return Outline.fill(path)
}

function stripeOutline(width: number, height: number, dir: 1 | -1, center: number, halfW: number): Outline {
  // Vertical band following the body curve, clipped by the fish box.
  const path = new Outline.CanvasPath()
  path.moveTo(fx(width, dir, center - halfW), height * 0.02)
  path.bezierCurveTo(
    fx(width, dir, center - halfW + 0.05), height * 0.35,
    fx(width, dir, center - halfW + 0.05), height * 0.65,
    fx(width, dir, center - halfW), height * 0.98,
  )
  path.lineTo(fx(width, dir, center + halfW), height * 0.98)
  path.bezierCurveTo(
    fx(width, dir, center + halfW + 0.05), height * 0.65,
    fx(width, dir, center + halfW + 0.05), height * 0.35,
    fx(width, dir, center + halfW), height * 0.02,
  )
  path.closePath()
  return Outline.fill(path)
}

function circleOutline(radius: number, strokeWidth?: number): Outline {
  const path = new Outline.CanvasPath()
  path.arc(radius, radius, radius, 0, Math.PI * 2)
  path.closePath()
  return strokeWidth ? Outline.stroke(path, strokeWidth, Outline.LINECAP_ROUND) : Outline.fill(path)
}

function ellipseOutline(width: number, height: number): Outline {
  const path = new Outline.CanvasPath()
  path.moveTo(0, height / 2)
  path.bezierCurveTo(width * 0.2, 0, width * 0.8, 0, width, height / 2)
  path.bezierCurveTo(width * 0.8, height, width * 0.2, height, 0, height / 2)
  path.closePath()
  return Outline.fill(path)
}

function seaweedOutline(width: number, height: number, lean: number): Outline {
  const path = new Outline.CanvasPath()
  path.moveTo(0, height)
  path.bezierCurveTo(width * 0.2 + lean, height * 0.7, width * 0.8 - lean, height * 0.35, width * 0.5 + lean, 0)
  path.bezierCurveTo(width * 0.9 - lean, height * 0.35, width * 0.5 + lean, height * 0.7, width, height)
  path.closePath()
  return Outline.fill(path)
}

function coralOutline(width: number, height: number): Outline {
  // Branching coral silhouette.
  const path = new Outline.CanvasPath()
  const pts: [number, number][] = [
    [0.42, 1], [0.4, 0.72], [0.18, 0.58], [0.06, 0.34], [0.16, 0.3], [0.3, 0.48],
    [0.34, 0.22], [0.28, 0.04], [0.4, 0.02], [0.46, 0.2], [0.56, 0.06], [0.68, 0.1],
    [0.6, 0.34], [0.82, 0.26], [0.94, 0.4], [0.8, 0.56], [0.62, 0.66], [0.6, 1],
  ]
  pts.forEach(([px, py], i) => {
    if (i === 0) path.moveTo(px * width, py * height)
    else path.lineTo(px * width, py * height)
  })
  path.closePath()
  return Outline.fill(path)
}

type Palette = {
  body: string
  belly: string
  tail: string
  fin: string
  stripes?: { center: number; halfW: number; color: string }[]
  tall?: boolean
  flowingTail?: boolean
}

const PALETTES: Record<Species, Palette> = {
  clown: {
    body: '#ff7f11', belly: '#ffa040', tail: '#ff8c2a', fin: '#ffb066',
    stripes: [
      { center: 0.78, halfW: 0.075, color: '#ffffff' },
      { center: 0.52, halfW: 0.085, color: '#ffffff' },
      { center: 0.3, halfW: 0.05, color: '#ffffff' },
    ],
  },
  tang: {
    body: '#2456d6', belly: '#3f74e8', tail: '#ffd23f', fin: '#1a3f9e',
    stripes: [{ center: 0.55, halfW: 0.16, color: '#101c3a' }],
  },
  angel: {
    body: '#dfe6ee', belly: '#f4f8fc', tail: '#c8d4e2', fin: '#aebfd2', tall: true,
    stripes: [
      { center: 0.8, halfW: 0.06, color: '#1c2733' },
      { center: 0.52, halfW: 0.09, color: '#1c2733' },
      { center: 0.28, halfW: 0.06, color: '#1c2733' },
    ],
  },
  goldfish: {
    body: '#e83a1e', belly: '#ff7a4d', tail: '#ff9a5c', fin: '#ffb27a', flowingTail: true,
  },
  school: { body: '#9fc6dd', belly: '#d7ecf7', tail: '#7fb2cc', fin: '#b9d9ea' },
  shadow: { body: '#0d3d63', belly: '#0d3d63', tail: '#0d3d63', fin: '#0d3d63' },
}

type FishState = {
  spec: FishSpec
  height: number
  container: Container
  parts: { shape: PiuShape; outlines: [Outline, Outline] }[]
  tail: PiuShape
  tailOutlines: [Outline[], Outline[]] // [dir-1 phases, dir+1 phases]
  eye: PiuShape
  eyeGlint: PiuShape
  eyeRadius: number
  x: number
  dir: 1 | -1
}

type BubbleState = { shape: PiuShape; x: number; y: number; speed: number; wobblePhase: number }
type SnowState = { shape: PiuShape; x: number; y: number; speed: number; driftPhase: number }
type WeedState = { shape: PiuShape; outlines: [Outline, Outline]; phase: number }

function shapeAt(left: number, top: number, width: number, height: number, color: string, outline: Outline): PiuShape {
  const shape = new Shape(null, { left, top, width, height, skin: new Skin({ fill: color }) }) as PiuShape
  shape.fillOutline = outline
  return shape
}

export function createAquarium() {
  const contents: Content[] = []

  // Water gradient bands.
  const bands = ['#1d74b8', '#1967a5', '#155a91', '#114e7d', '#0d4269', '#093556']
  const bandHeight = Math.ceil(SCREEN / bands.length)
  bands.forEach((color, i) => {
    contents.push(new Content(null, {
      left: 0, top: i * bandHeight, width: SCREEN, height: bandHeight + 1,
      skin: new Skin({ fill: color }),
    }))
  })

  // Light rays from the surface (low-contrast polygons).
  const rays: [number, number][] = [[36, 26], [96, 34], [162, 24]]
  for (const [left, width] of rays) {
    const path = new Outline.CanvasPath()
    path.moveTo(left, 0)
    path.lineTo(left + width, 0)
    path.lineTo(left + width + 42, SCREEN - 40)
    path.lineTo(left + 30, SCREEN - 40)
    path.closePath()
    const ray = new Shape(null, {
      left: 0, top: 0, width: SCREEN, height: SCREEN - 40,
      skin: new Skin({ fill: '#2a7fb8' }),
    }) as PiuShape
    ray.fillOutline = Outline.fill(path)
    contents.push(ray as unknown as Content)
  }

  // Sandy floor with a darker back edge.
  contents.push(new Content(null, {
    left: 0, top: SCREEN - 30, width: SCREEN, height: 30,
    skin: new Skin({ fill: '#a8894e' }),
  }))
  contents.push(new Content(null, {
    left: 0, top: SCREEN - 22, width: SCREEN, height: 22,
    skin: new Skin({ fill: '#c8a862' }),
  }))
  // Caustic light patches on the sand (shifted in step()).
  const caustics: PiuShape[] = []
  for (let i = 0; i < 6; i++) {
    const w = 26 + (i % 3) * 12
    const patch = shapeAt(14 + i * 38, SCREEN - 20 + (i % 2) * 7, w, 7, '#e3c98a', ellipseOutline(w, 7))
    caustics.push(patch)
    contents.push(patch as unknown as Content)
  }

  // Rocks.
  const rocks: [number, number, number][] = [[8, 54, 22], [168, 64, 26], [96, 40, 16]]
  for (const [left, w, h] of rocks) {
    const rock = shapeAt(left, SCREEN - 16 - h, w, h, '#5d6b74', ellipseOutline(w, h))
    contents.push(rock as unknown as Content)
    const rockTop = shapeAt(left + 6, SCREEN - 16 - h, w - 14, Math.round(h * 0.55), '#75858f', ellipseOutline(w - 14, Math.round(h * 0.55)))
    contents.push(rockTop as unknown as Content)
  }

  // Coral.
  const coral1 = shapeAt(178, SCREEN - 74, 44, 58, '#ff6b8a', coralOutline(44, 58))
  contents.push(coral1 as unknown as Content)
  const coral2 = shapeAt(16, SCREEN - 58, 34, 42, '#ff9e57', coralOutline(34, 42))
  contents.push(coral2 as unknown as Content)

  // Seaweed (sways between two lean outlines).
  const weeds: WeedState[] = []
  const weedSpecs: [number, number, string][] = [
    [58, 64, '#2e9e5b'], [74, 46, '#37b56a'], [150, 56, '#2e9e5b'],
    [162, 40, '#26854d'], [112, 36, '#37b56a'],
  ]
  weedSpecs.forEach(([left, height, color], i) => {
    const outlines: [Outline, Outline] = [seaweedOutline(14, height, -4), seaweedOutline(14, height, 4)]
    const shape = shapeAt(left, SCREEN - 16 - height, 14, height, color, outlines[0])
    weeds.push({ shape, outlines, phase: i * 1.7 })
    contents.push(shape as unknown as Content)
  })

  // Fish.
  const fishes: FishState[] = FISH.map((spec) => {
    const palette = PALETTES[spec.species]
    const height = Math.round(spec.width * (palette.tall ? 0.95 : 0.55))
    const dir: 1 | -1 = spec.speed >= 0 ? 1 : -1
    const tailW = Math.round(spec.width * (palette.flowingTail ? 0.42 : 0.3))
    const parts: FishState['parts'] = []
    const fishContents: Content[] = []

    const addPart = (shape: PiuShape, outlines: [Outline, Outline]) => {
      parts.push({ shape, outlines })
      fishContents.push(shape as unknown as Content)
    }

    // Tail (behind body), 5 wiggle phases per direction.
    const tailPhases = (d: 1 | -1) =>
      [-1, -0.5, 0, 0.5, 1].map((bend) => tailOutline(tailW, height, d, bend, !!palette.flowingTail))
    const tailOutlines: [Outline[], Outline[]] = [tailPhases(-1), tailPhases(1)]
    const tail = shapeAt(dir === 1 ? 0 : spec.width - tailW, 0, tailW, height, palette.tail, tailOutlines[dir === 1 ? 1 : 0][2])
    fishContents.push(tail as unknown as Content)

    // Dorsal fin.
    const dorsalW = Math.round(spec.width * 0.34)
    const dorsalH = Math.round(height * 0.34)
    const dorsal = shapeAt(
      Math.round(spec.width * 0.36), 0, dorsalW, dorsalH, palette.fin,
      finOutline(dorsalW, dorsalH, dir),
    )
    addPart(dorsal, [finOutline(dorsalW, dorsalH, -1), finOutline(dorsalW, dorsalH, 1)])

    // Body + belly shading.
    const body = shapeAt(0, 0, spec.width, height, palette.body, bodyOutline(spec.width, height, dir, !!palette.tall))
    addPart(body, [bodyOutline(spec.width, height, -1, !!palette.tall), bodyOutline(spec.width, height, 1, !!palette.tall)])
    if (spec.species !== 'shadow') {
      const belly = shapeAt(0, 0, spec.width, height, palette.belly, bellyOutline(spec.width, height, dir))
      addPart(belly, [bellyOutline(spec.width, height, -1), bellyOutline(spec.width, height, 1)])
    }
    // Species markings.
    for (const stripe of palette.stripes ?? []) {
      const s = shapeAt(0, 0, spec.width, height, stripe.color, stripeOutline(spec.width, height, dir, stripe.center, stripe.halfW))
      addPart(s, [
        stripeOutline(spec.width, height, -1, stripe.center, stripe.halfW),
        stripeOutline(spec.width, height, 1, stripe.center, stripe.halfW),
      ])
    }
    // Pectoral fin.
    const pecW = Math.round(spec.width * 0.22)
    const pecH = Math.round(height * 0.4)
    const pec = shapeAt(
      dir === 1 ? Math.round(spec.width * 0.58) : Math.round(spec.width * 0.2),
      Math.round(height * 0.52), pecW, pecH, palette.fin, finOutline(pecW, pecH, dir),
    )
    addPart(pec, [finOutline(pecW, pecH, -1), finOutline(pecW, pecH, 1)])

    // Eye + glint.
    const eyeRadius = Math.max(2, Math.round(spec.width * 0.065))
    const eye = shapeAt(
      dir === 1 ? spec.width - eyeRadius * 3 : eyeRadius,
      Math.round(height * 0.3), eyeRadius * 2, eyeRadius * 2,
      spec.species === 'shadow' ? '#0d3d63' : '#10181f', circleOutline(eyeRadius),
    )
    fishContents.push(eye as unknown as Content)
    const glintR = Math.max(1, Math.round(eyeRadius * 0.45))
    const eyeGlint = shapeAt(
      (dir === 1 ? spec.width - eyeRadius * 3 : eyeRadius) + eyeRadius - glintR,
      Math.round(height * 0.3) + 1, glintR * 2, glintR * 2, '#ffffff', circleOutline(glintR),
    )
    fishContents.push(eyeGlint as unknown as Content)

    const container = new Container(null, {
      left: spec.startX, top: spec.baseY, width: spec.width, height,
      clip: false, contents: fishContents,
    })
    contents.push(container)
    return { spec, height, container, parts, tail, tailOutlines, eye, eyeGlint, eyeRadius, x: spec.startX, dir }
  })

  // Marine snow (drifting particles).
  const snows: SnowState[] = []
  for (let i = 0; i < SNOW_COUNT; i++) {
    const r = 1 + (i % 2)
    const shape = shapeAt(0, 0, r * 2, r * 2, '#cfe9f7', circleOutline(r))
    const snow: SnowState = {
      shape, x: (i * 47) % SCREEN, y: (i * 61) % SCREEN,
      speed: 0.25 + (i % 3) * 0.15, driftPhase: i * 0.9,
    }
    shape.coordinates = { ...shape.coordinates, left: snow.x, top: snow.y }
    snows.push(snow)
    contents.push(shape as unknown as Content)
  }

  // Bubbles.
  const bubbles: BubbleState[] = []
  for (let i = 0; i < BUBBLE_COUNT; i++) {
    const radius = 2 + (i % 3)
    const shape = new Shape(null, {
      left: 0, top: 0, width: radius * 2, height: radius * 2,
      skin: new Skin({ fill: '#dff4ff' }),
    }) as PiuShape
    shape.strokeOutline = circleOutline(radius, 1)
    const bubble: BubbleState = {
      shape, x: 20 + ((i * 53) % 200), y: (i * 37) % SCREEN,
      speed: 0.8 + (i % 4) * 0.35, wobblePhase: i * 1.3,
    }
    shape.coordinates = { ...shape.coordinates, left: bubble.x, top: bubble.y }
    bubbles.push(bubble)
    contents.push(shape as unknown as Content)
  }

  const effect = new Container(null, {
    left: 0, top: 0, width: SCREEN, height: SCREEN, clip: true, contents,
  })

  let tick = 0
  let timer: ReturnType<typeof Timer.repeat> | undefined

  const flip = (fish: FishState) => {
    const idx = fish.dir === 1 ? 1 : 0
    for (const part of fish.parts) part.shape.fillOutline = part.outlines[idx]
    const tailW = Math.round(fish.spec.width * (PALETTES[fish.spec.species].flowingTail ? 0.42 : 0.3))
    fish.tail.coordinates = {
      ...fish.tail.coordinates,
      left: fish.dir === 1 ? 0 : fish.spec.width - tailW,
    }
    const eyeLeft = fish.dir === 1 ? fish.spec.width - fish.eyeRadius * 3 : fish.eyeRadius
    fish.eye.coordinates = { ...fish.eye.coordinates, left: eyeLeft }
    const glintR = Math.max(1, Math.round(fish.eyeRadius * 0.45))
    fish.eyeGlint.coordinates = { ...fish.eyeGlint.coordinates, left: eyeLeft + fish.eyeRadius - glintR }
  }

  const step = () => {
    tick++
    if (tick === 1) trace('[SannyAquarium] tick1\n')
    for (const fish of fishes) {
      fish.x += fish.spec.speed
      if (fish.x > SCREEN - fish.spec.width - 4 && fish.dir === 1) {
        fish.dir = -1
        fish.spec.speed = -Math.abs(fish.spec.speed)
        flip(fish)
      } else if (fish.x < 4 && fish.dir === -1) {
        fish.dir = 1
        fish.spec.speed = Math.abs(fish.spec.speed)
        flip(fish)
      }
      fish.container.coordinates = {
        ...fish.container.coordinates,
        left: Math.round(fish.x),
        top: Math.round(fish.spec.baseY + Math.sin(tick / 9 + fish.spec.bobPhase) * fish.spec.bobAmp),
      }
      // Tail beat: faster for faster fish.
      const beat = Math.sin(tick * (0.55 + Math.abs(fish.spec.speed) * 0.35) + fish.spec.bobPhase * 3)
      const phase = Math.max(0, Math.min(4, Math.round((beat + 1) * 2)))
      fish.tail.fillOutline = fish.tailOutlines[fish.dir === 1 ? 1 : 0][phase]
    }
    for (const bubble of bubbles) {
      bubble.y -= bubble.speed
      if (bubble.y < -8) {
        bubble.y = SCREEN - 24
        bubble.x = 20 + Math.random() * 200
      }
      bubble.shape.coordinates = {
        ...bubble.shape.coordinates,
        left: Math.round(bubble.x + Math.sin(tick / 7 + bubble.wobblePhase) * 2),
        top: Math.round(bubble.y),
      }
    }
    for (const snow of snows) {
      snow.y += snow.speed
      if (snow.y > SCREEN - 18) {
        snow.y = -4
        snow.x = Math.random() * SCREEN
      }
      snow.shape.coordinates = {
        ...snow.shape.coordinates,
        left: Math.round(snow.x + Math.sin(tick / 16 + snow.driftPhase) * 4),
        top: Math.round(snow.y),
      }
    }
    for (const weed of weeds) {
      const lean = Math.sin(tick / 14 + weed.phase) > 0 ? 1 : 0
      weed.shape.fillOutline = weed.outlines[lean]
    }
    caustics.forEach((patch, i) => {
      patch.coordinates = {
        ...patch.coordinates,
        left: 14 + i * 38 + Math.round(Math.sin(tick / 11 + i * 2.1) * 5),
      }
    })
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
