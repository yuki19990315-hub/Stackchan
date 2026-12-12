// Copyright 2026 Sanny port contributors. SPDX-License-Identifier: Apache-2.0
// Charging indicator for the normal screen: a battery mark with a
// level fill, a lightning bolt, and 「充電中 NN%」, shown only while
// charging is inferred (see battery-status.ts — this board has no
// charge-status pin). The overlay owns the poll/pulse timers and
// adds/removes `effect` via robot.ui.addEffect/removeEffect, the
// same mechanism as the impact burst marker.
import { Outline } from 'commodetto/outline'
import { Container, Content, Label, Skin, Style } from 'piu/MC'
import type { Shape as PiuShape } from 'piu/shape'
import 'piu/shape'
import { uiFont } from 'ui-theme'

// Sized to sit inside the 240px round screen near the top: at
// top=22 the circle chord spans x 51..189, so a 130px pill centered
// at left=55 stays visible.
const PILL_LEFT = 55
const PILL_TOP = 22
const PILL_WIDTH = 130
const PILL_HEIGHT = 30
const BATTERY_LEFT = 4
const BATTERY_TOP = 5
const BATTERY_WIDTH = 40
const BATTERY_HEIGHT = 20
const FILL_MAX_WIDTH = BATTERY_WIDTH - 6
const FILL_COLOR = '#48d89c'
const FILL_PULSE_COLOR = '#ffd23f'
const BOLT_COLOR = '#ffd23f'

function boltOutline(width: number, height: number): Outline {
  // Classic lightning bolt polygon, scaled into width x height.
  const points: [number, number][] = [
    [0.58, 0],
    [0.18, 0.56],
    [0.42, 0.56],
    [0.34, 1],
    [0.82, 0.4],
    [0.56, 0.4],
    [0.72, 0],
  ]
  const path = new Outline.CanvasPath()
  points.forEach(([fx, fy], i) => {
    const x = fx * width
    const y = fy * height
    if (i === 0) path.moveTo(x, y)
    else path.lineTo(x, y)
  })
  path.closePath()
  return Outline.fill(path)
}

export function createBatteryIndicator() {
  const batteryBody = new Container(null, {
    left: BATTERY_LEFT,
    top: BATTERY_TOP,
    width: BATTERY_WIDTH,
    height: BATTERY_HEIGHT,
    clip: true,
    skin: new Skin({
      fill: '#222222',
      stroke: 'white',
      borders: { left: 2, right: 2, top: 2, bottom: 2 },
    }),
    contents: [
      new Content(null, {
        left: 3,
        top: 3,
        width: 0,
        height: BATTERY_HEIGHT - 6,
        skin: new Skin({ fill: FILL_COLOR }),
      }),
    ],
  })
  const fillContent = batteryBody.first as Content
  const nub = new Content(null, {
    left: BATTERY_LEFT + BATTERY_WIDTH + 1,
    top: BATTERY_TOP + 5,
    width: 4,
    height: BATTERY_HEIGHT - 10,
    skin: new Skin({ fill: 'white' }),
  })
  const bolt = new Shape(null, {
    left: BATTERY_LEFT + 13,
    top: BATTERY_TOP - 1,
    width: 14,
    height: BATTERY_HEIGHT + 2,
    skin: new Skin({ fill: BOLT_COLOR }),
  }) as PiuShape
  bolt.fillOutline = boltOutline(14, BATTERY_HEIGHT + 2)
  const label = new Label(null, {
    left: BATTERY_LEFT + BATTERY_WIDTH + 10,
    top: 0,
    width: PILL_WIDTH - BATTERY_WIDTH - 18,
    height: PILL_HEIGHT,
    string: '充電中 --%',
    style: new Style({ font: uiFont(), color: 'white', horizontal: 'left', vertical: 'middle' }),
  })
  const effect = new Container(null, {
    left: PILL_LEFT,
    top: PILL_TOP,
    width: PILL_WIDTH,
    height: PILL_HEIGHT,
    clip: true,
    skin: new Skin({ fill: '#000000' }),
    contents: [batteryBody, nub, bolt, label],
  })
  return {
    effect,
    update(level: number, pulseOn: boolean) {
      fillContent.width = Math.round((FILL_MAX_WIDTH * Math.max(0, Math.min(100, level))) / 100)
      fillContent.skin = new Skin({ fill: pulseOn ? FILL_PULSE_COLOR : FILL_COLOR })
      label.string = `充電中 ${level}%`
    },
  }
}
