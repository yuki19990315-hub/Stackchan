import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {stripTypeScriptTypes} from 'node:module';

async function load(device) {
  const context = vm.createContext({trace() {}, device});
  const source = await readFile(new URL('./battery-status.ts', import.meta.url), 'utf8');
  const module = new vm.SourceTextModule(stripTypeScriptTypes(source), {context});
  await module.link(() => { throw Error('battery-status must not import'); });
  await module.evaluate();
  return module.namespace;
}

test('levelFromMillivolts follows the LiPo curve and clamps', async () => {
  const {levelFromMillivolts} = await load(undefined);
  assert.equal(levelFromMillivolts(4200), 100);
  assert.equal(levelFromMillivolts(4300), 100);
  assert.equal(levelFromMillivolts(3300), 0);
  assert.equal(levelFromMillivolts(3000), 0);
  assert.equal(levelFromMillivolts(3800), 45);
  assert.equal(levelFromMillivolts(3850), 53); // halfway 3800->3900
  assert.equal(levelFromMillivolts(4050), 83); // halfway 4000->4100
});

test('nextChargingState infers charging from a sustained rise', async () => {
  const {nextChargingState} = await load(undefined);
  const t0 = 1_000_000;
  const history = [
    {at: t0, millivolts: 3800},
    {at: t0 + 60_000, millivolts: 3815},
  ];
  // +30mV over 120s: charging.
  assert.equal(nextChargingState(false, history, t0 + 120_000, 3830), true);
  // Same rise but only 60s of history: not yet.
  assert.equal(nextChargingState(false, history.slice(1), t0 + 120_000, 3830), false);
  // Flat voltage: not charging.
  assert.equal(nextChargingState(false, history, t0 + 120_000, 3805), false);
});

test('nextChargingState infers charging at sustained float height', async () => {
  const {nextChargingState} = await load(undefined);
  const t0 = 1_000_000;
  const history = [
    {at: t0, millivolts: 4180},
    {at: t0 + 60_000, millivolts: 4190},
  ];
  assert.equal(nextChargingState(false, history, t0 + 120_000, 4185), true);
  // A single high reading with no history span is not enough.
  assert.equal(nextChargingState(false, [], t0, 4190), false);
});

test('nextChargingState turns off when voltage falls from peak', async () => {
  const {nextChargingState} = await load(undefined);
  const t0 = 1_000_000;
  const history = [
    {at: t0, millivolts: 4100},
    {at: t0 + 60_000, millivolts: 4150},
  ];
  // Still high and not falling: stays charging.
  assert.equal(nextChargingState(true, history, t0 + 120_000, 4145), true);
  // Fell 20mV from the 4150 peak: off.
  assert.equal(nextChargingState(true, history, t0 + 120_000, 4130), false);
});

test('readBatteryState converts ADC raw through divider and attenuation', async () => {
  // raw 2963/4095 * 1750mV * 3 = 3799mV -> level 45.
  const device = {io: {Analog: class { read() { return 2963; } close() {} }}};
  const api = await load(device);
  const state = api.readBatteryState();
  assert.equal(state.millivolts, 3799);
  assert.equal(state.level, 45);
  assert.equal(state.charging, false);
  assert.equal(api.default(), 45);
});

test('readBatteryState is undefined without a plausible battery', async () => {
  // raw 100 -> 128mV: no battery on the header.
  const device = {io: {Analog: class { read() { return 100; } close() {} }}};
  const api = await load(device);
  assert.equal(api.readBatteryState(), undefined);
  assert.equal(api.default(), undefined);
});

test('readBatteryState never throws when Analog is unavailable', async () => {
  const api = await load(undefined);
  assert.equal(api.readBatteryState(), undefined);
});
