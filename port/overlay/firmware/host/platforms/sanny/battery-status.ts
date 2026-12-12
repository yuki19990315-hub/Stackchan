// Copyright 2026 Sanny port contributors. SPDX-License-Identifier: Apache-2.0
// Battery level for the Waveshare ESP32-S3-Touch-LCD-1.28 (sanny).
//
// The board wires the battery to GPIO1 through a 200k/100k divider
// (the pin sees Vbat/3) and charges it with an onboard ETA6096.
// There is NO charge-status line wired to a GPIO, so "charging" is
// inferred from the voltage trend, never measured directly; the
// inference rules are in nextChargingState below.
//
// Registered as the 'battery-status' module (manifest_sanny.json),
// which upstream compose.ts picks up for the app-bar battery icon.
// The overlay drawer/indicator use readBatteryState instead.
//
// ADC semantics (Moddable SDK esp32 _analog.c, verified 2026-12-12):
// the constructor is device.io.Analog (device.Analog is the ECMA-419
// provider options object, NOT a constructor — confirmed on device
// 2026-12-12); calibration is on by default; read() returns
// 0..4095 where full scale equals the attenuation table Vmax
// (6 dB -> 1750 mV at the pin). The battery pin range is
// 1000..1400 mV (3.0..4.2 V / 3), so 6 dB attenuation keeps it
// well inside the calibrated range.
declare const device: {
  io: {
    Analog: new (options: { pin: number; attenuation?: number }) => {
      read(): number
      close(): void
    }
  }
}

const BATTERY_ADC_PIN = 1
const BATTERY_ATTENUATION_DB = 6
// Pin voltage at ADC full scale for 6 dB attenuation (SDK table).
const PIN_FULL_SCALE_MV = 1750
// 200k/100k divider: the pin sees one third of the battery voltage.
const DIVIDER_RATIO = 3
const ADC_FULL_SCALE = 4095
const SAMPLES_PER_READ = 8
// Outside this range there is no (sane) battery on the header.
const MIN_PLAUSIBLE_MV = 2800
const MAX_PLAUSIBLE_MV = 4400
const TRACE_INTERVAL_MS = 30_000

export type BatteryState = {
  level: number
  millivolts: number
  charging: boolean
}

// Piecewise LiPo discharge curve (resting voltage -> percent).
const LEVEL_CURVE: [number, number][] = [
  [3300, 0],
  [3400, 5],
  [3500, 10],
  [3600, 18],
  [3700, 30],
  [3800, 45],
  [3900, 60],
  [4000, 75],
  [4100, 90],
  [4200, 100],
]

export function levelFromMillivolts(millivolts: number): number {
  if (millivolts <= LEVEL_CURVE[0][0]) return 0
  for (let i = 1; i < LEVEL_CURVE.length; i++) {
    const [mv, level] = LEVEL_CURVE[i]
    if (millivolts <= mv) {
      const [prevMv, prevLevel] = LEVEL_CURVE[i - 1]
      const fraction = (millivolts - prevMv) / (mv - prevMv)
      return Math.round(prevLevel + fraction * (level - prevLevel))
    }
  }
  return 100
}

export type VoltageSample = { at: number; millivolts: number }

// Charging inference (no status pin on this board). Charging turns
// on when the voltage clearly rises over a couple of minutes, or
// sits at charger-float height sustained; it turns off when the
// voltage falls away from its recent peak. Otherwise the previous
// state sticks, so the indicator does not flicker. A freshly
// charged battery resting off USB can briefly look like charging;
// that is the known cost of inference.
const CHARGE_RISE_MV = 25
const CHARGE_RISE_WINDOW_MS = 120_000
const CHARGE_FLOAT_MV = 4170
const CHARGE_FLOAT_WINDOW_MS = 120_000
const CHARGE_FALL_MV = 15
const CHARGE_OFF_BELOW_MV = 4100

export function nextChargingState(
  previous: boolean,
  history: VoltageSample[],
  now: number,
  millivolts: number,
): boolean {
  const windowStart = now - Math.max(CHARGE_RISE_WINDOW_MS, CHARGE_FLOAT_WINDOW_MS)
  const window = history.filter((sample) => sample.at >= windowStart)
  if (window.length === 0) return previous
  const oldest = window[0]
  const peak = Math.max(...window.map((sample) => sample.millivolts), millivolts)
  if (!previous) {
    const spanMs = now - oldest.at
    if (spanMs >= CHARGE_RISE_WINDOW_MS && millivolts - oldest.millivolts >= CHARGE_RISE_MV) return true
    if (
      spanMs >= CHARGE_FLOAT_WINDOW_MS &&
      millivolts >= CHARGE_FLOAT_MV &&
      window.every((sample) => sample.millivolts >= CHARGE_FLOAT_MV - 20)
    ) {
      return true
    }
    return false
  }
  if (peak - millivolts >= CHARGE_FALL_MV) return false
  if (millivolts < CHARGE_OFF_BELOW_MV && millivolts <= oldest.millivolts) return false
  return true
}

let analog: { read(): number; close(): void } | undefined
let analogFailed = false
let history: VoltageSample[] = []
let charging = false
let lastTraceAt = 0

function readMillivolts(): { raw: number; millivolts: number } | undefined {
  if (analogFailed) return undefined
  try {
    if (!analog) analog = new device.io.Analog({ pin: BATTERY_ADC_PIN, attenuation: BATTERY_ATTENUATION_DB })
    let sum = 0
    for (let i = 0; i < SAMPLES_PER_READ; i++) sum += analog.read()
    const raw = sum / SAMPLES_PER_READ
    const millivolts = (raw / ADC_FULL_SCALE) * PIN_FULL_SCALE_MV * DIVIDER_RATIO
    return { raw, millivolts }
  } catch (error) {
    analogFailed = true
    trace(`[SannyBattery] analog unavailable: ${String(error)}\n`)
    return undefined
  }
}

export function readBatteryState(): BatteryState | undefined {
  const reading = readMillivolts()
  if (!reading) return undefined
  const millivolts = Math.round(reading.millivolts)
  const now = Date.now()
  if (millivolts < MIN_PLAUSIBLE_MV || millivolts > MAX_PLAUSIBLE_MV) {
    history = []
    charging = false
    if (now - lastTraceAt >= TRACE_INTERVAL_MS) {
      lastTraceAt = now
      trace(`[SannyBattery] implausible raw=${reading.raw.toFixed(0)} mv=${millivolts}\n`)
    }
    return undefined
  }
  charging = nextChargingState(charging, history, now, millivolts)
  history.push({ at: now, millivolts })
  const cutoff = now - 10 * 60_000
  while (history.length > 0 && history[0].at < cutoff) history.shift()
  const level = levelFromMillivolts(millivolts)
  if (now - lastTraceAt >= TRACE_INTERVAL_MS) {
    lastTraceAt = now
    trace(
      `[SannyBattery] raw=${reading.raw.toFixed(0)} mv=${millivolts} level=${level} charging=${charging}\n`,
    )
  }
  return { level, millivolts, charging }
}

/** BatteryLevelReader for the upstream app bar (compose.ts). */
export default function readBatteryLevel(): number | undefined {
  return readBatteryState()?.level
}
