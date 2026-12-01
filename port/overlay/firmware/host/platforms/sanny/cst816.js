// Copyright 2026 Sanny port contributors. SPDX-License-Identifier: Apache-2.0
// Register protocol: Hynitron CST816S; independent implementation.
import Timer from "timer";
import Time from "time";

let latestPoints = [];
let latestTicks = -Infinity;

// Adapt the one-point LCD to the official three-zone touch-panel recognizer.
// Both consumers share Piu's sensor reports; no second I2C owner or reset.
export function toTouchPanel(points) {
  if (!points.length) return [0, 0, 0];
  const position = Math.max(-1, Math.min(1, (points[0].x - 119.5) / 119.5));
  return [Math.max(0, -position) * 100, (1 - Math.abs(position)) * 100, Math.max(0, position) * 100];
}
export function getTouchPanelSample() {
  return toTouchPanel(Time.ticks - latestTicks <= 150 ? latestPoints : []);
}

export function decodeTouch(data) {
  if ((data[2] & 15) === 0 || ((data[3] >> 6) & 3) === 1) return [];
  const x = ((data[3] & 15) << 8) | data[4];
  const y = ((data[5] & 15) << 8) | data[6];
  if (x >= 240 || y >= 240) return [];
  return [{id: 0, x, y}];
}

export default class CST816 {
  #io;
  #reset;
  #data = new Uint8Array(7);
  constructor({sensor, reset}) {
    try {
      this.#reset = new reset.io({...reset, initialValue: 0});
      Timer.delay(10);
      this.#reset.write(1);
      Timer.delay(150);
      this.#io = new sensor.io({...sensor, address: 0x15, hz: 100000});
      if (this.#io.readUint8(0xA7) !== 0xB5) throw new Error("CST816S ID mismatch");
      this.#io.writeUint8(0xFE, 1); // Disable automatic sleep; polling needs live coordinates.
    } catch (error) {
      this.close();
      throw error;
    }
  }
  get configuration() { return {interrupt: false}; }
  configure() {}
  sample() {
    try {
      this.#io.readBuffer(0, this.#data);
      latestPoints = decodeTouch(this.#data);
      latestTicks = Time.ticks;
      return latestPoints;
    } catch { return undefined; } // Keep last point on a transient I2C failure.
  }
  close() {
    latestPoints = [];
    latestTicks = -Infinity;
    this.#io?.close();
    this.#reset?.close();
    this.#io = this.#reset = undefined;
  }
}
