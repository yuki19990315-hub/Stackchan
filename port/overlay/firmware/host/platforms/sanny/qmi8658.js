// Copyright 2026 Sanny port contributors. SPDX-License-Identifier: Apache-2.0
// QST register protocol; little endian, +/-2g and +/-512 degrees/s.
export function decodeIMU(data) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return {
    accelerometer: {x: view.getInt16(0, true) / 16384, y: view.getInt16(2, true) / 16384, z: view.getInt16(4, true) / 16384},
    gyroscope: {x: view.getInt16(6, true) / 64, y: view.getInt16(8, true) / 64, z: view.getInt16(10, true) / 64}
  };
}
export default class QMI8658 {
  #io;
  #data = new Uint8Array(12);
  constructor({sensor}) {
    this.#io = new sensor.io({...sensor, address: 0x6B, hz: 100000});
    try {
      if (this.#io.readUint8(0) !== 5) throw new Error("QMI8658 ID mismatch");
      this.#io.writeUint8(0x08, 0);
      this.#io.writeUint8(0x02, 0x40);
      this.#io.writeUint8(0x03, 0x07);
      this.#io.writeUint8(0x04, 0x57);
      this.#io.writeUint8(0x08, 0x03);
    } catch (error) { this.close(); throw error; }
  }
  configure() {} // Keep the physical board axes; calibrate orientation on hardware.
  sample() {
    this.#io.readBuffer(0x35, this.#data);
    return decodeIMU(this.#data);
  }
  close() { this.#io?.close(); this.#io = undefined; }
}
