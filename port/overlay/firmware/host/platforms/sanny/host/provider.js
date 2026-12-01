// Copyright 2026 Sanny port contributors. SPDX-License-Identifier: Apache-2.0
import Backlight from "backlight";
import Touch, {getTouchPanelSample} from "sanny/cst816";
import IMU from "sanny/qmi8658";

const device = {
  i2c: { default: { io: "I2C", data: 6, clock: 7, port: 0 } },
  pin: { displayDC: 8, displaySelect: 9, backlight: 2 },
  peripheral: {
    Backlight: class {
      constructor() {
        return new Backlight({io: device.io.PWM, pin: 2});
      }
    }
  },
  sensor: {
    TouchPanel: class {
      configure() {}
      sample() { return getTouchPanelSample(); }
      close() {}
    },
    Touch: class {
      constructor(options) {
        return new Touch({
          ...options,
          sensor: {...device.i2c.default, io: device.io.SMBus},
          reset: {io: device.io.Digital, pin: 13, mode: device.io.Digital.Output}
        });
      }
    },
    IMU: class {
      constructor() {
        return new IMU({sensor: {...device.i2c.default, io: device.io.SMBus}});
      }
    }
  }
};
export default device;
