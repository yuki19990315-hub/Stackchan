import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import vm from 'node:vm';

async function load(file) {
  const context = vm.createContext({});
  const module = new vm.SourceTextModule(await readFile(new URL(file, import.meta.url), 'utf8'), {context});
  await module.link(async () => new vm.SyntheticModule(['default'], function () {
    this.setExport('default', {delay() {}});
  }, {context}));
  await module.evaluate();
  return module.namespace;
}
function fakeBus(id) {
  return class {
    static instances = [];
    writes = [];
    closed = false;
    constructor(options) { this.options = options; this.constructor.instances.push(this); }
    readUint8() { return id; }
    writeUint8(reg, value) { this.writes.push([reg, value]); }
    readBuffer(reg, data) { this.lastRead = reg; data.set(this.data); }
    close() { this.closed = true; }
  };
}
class Pin {
  static instances = [];
  constructor(options) { this.options = options; Pin.instances.push(this); }
  write(value) { this.value = value; }
  close() { this.closed = true; }
}
test('CST816 coordinates, contact/release and stale gesture register', async () => {
  const {decodeTouch} = await load('./cst816.js');
  assert.equal(decodeTouch(new Uint8Array([0, 2, 0, 0, 100, 0, 120])).length, 0);
  const p = decodeTouch(new Uint8Array([0, 2, 1, 0x80, 100, 0, 120]))[0];
  assert.equal(p.x, 100); assert.equal(p.y, 120); assert.equal(p.id, 0);
  assert.equal(decodeTouch(new Uint8Array([0, 2, 1, 0x40, 100, 0, 120])).length, 0);
  assert.equal(decodeTouch(new Uint8Array([0, 2, 1, 0, 240, 0, 120])).length, 0);
});
test('LCD coordinates adapt continuously to the official three-zone touch-panel input', async () => {
  const {toTouchPanel} = await load('./cst816.js');
  const position = (x) => {
    const [l,c,r] = toTouchPanel([{x}]);
    return (r-l) * 100 / (l+c+r);
  };
  assert.equal(position(0), -100);
  assert.equal(position(119.5), 0);
  assert.equal(position(239), 100);
  assert.ok(position(170) - position(40) > 60);
  assert.equal(toTouchPanel([]).every(x => x === 0), true);
});
test('CST816 polls live reports, survives transient reads, releases resources', async () => {
  const {default: Touch} = await load('./cst816.js');
  const Bus = fakeBus(0xB5);
  const touch = new Touch({sensor: {io: Bus, data: 6, clock: 7}, reset: {io: Pin, pin: 13}});
  const bus = Bus.instances[0];
  bus.data = [0, 0, 1, 0, 50, 0, 70];
  assert.equal(touch.sample()[0].x, 50);
  bus.data[2] = 0;
  assert.equal(touch.sample().length, 0);
  bus.readBuffer = () => {throw new Error('I2C busy');};
  assert.equal(touch.sample(), undefined);
  assert.equal(touch.configuration.interrupt, false);
  touch.close(); assert.equal(bus.closed, true);
  assert.equal(Pin.instances.at(-1).closed, true);
});
test('CST816 refuses wrong sensor and cleans up', async () => {
  const {default: Touch} = await load('./cst816.js');
  const Bus = fakeBus(0);
  assert.throws(() => new Touch({sensor: {io: Bus}, reset: {io: Pin}}), /ID mismatch/);
  assert.equal(Bus.instances[0].closed, true);
});
test('QMI8658 signed little-endian physical units and contiguous reads', async () => {
  const {default: IMU} = await load('./qmi8658.js');
  const Bus = fakeBus(5);
  const sensor = new IMU({sensor: {io: Bus}});
  const bus = Bus.instances[0];
  const data = new Uint8Array(12);
  const v = new DataView(data.buffer);
  [16384, -16384, 0, 640, -640, -32768].forEach((x,i) => v.setInt16(i*2,x,true));
  bus.data = data;
  const sample = sensor.sample();
  assert.equal(sample.accelerometer.x, 1);
  assert.equal(sample.accelerometer.y, -1);
  assert.equal(sample.gyroscope.x, 10);
  assert.equal(sample.gyroscope.y, -10);
  assert.equal(sample.gyroscope.z, -512);
  assert.equal(bus.lastRead, 0x35);
  sensor.close(); assert.equal(bus.closed, true);
});
test('QMI8658 wrong ID fails safely', async () => {
  const {default: IMU} = await load('./qmi8658.js');
  const Bus = fakeBus(0);
  assert.throws(() => new IMU({sensor: {io: Bus}}), /ID mismatch/);
  assert.equal(Bus.instances[0].closed, true);
});
test('audio construction cannot touch any IO', async () => {
  const {default: Audio} = await load('./disabled-audio.js');
  assert.throws(() => new Audio(), /audio is disabled/);
});
