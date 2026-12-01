import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';
import {test} from 'node:test';

test('SDK provider composition finishes before lockdown without initializing peripherals', async () => {
  const sdk = process.env.MODDABLE;
  assert.ok(sdk, 'Set MODDABLE to SDK 10.1.0');
  const base = path.dirname(fileURLToPath(import.meta.url));
  const modules = new Map();
  const constructed = [];
  const context = vm.createContext({trace() {}, Native() {return class {};}});
  // XS Object.freeze accepts an extra recursive argument; Node ignores it.
  const files = {
    'embedded:provider/builtin': path.join(base, 'host/provider.js'),
    'sanny/cst816': path.join(base, 'cst816.js'),
    'sanny/qmi8658': path.join(base, 'qmi8658.js'),
    'sanny/lockdown-network': path.join(base, 'lockdown-network.js'),
    'sdk-lockdown/device': path.join(base, 'sdk-lockdowndevice.js'),
    'lockdown/device': path.join(base, 'lockdown-hardware.js'),
  };
  const configs = {
    dns: 'network/dns/resolver/config.js', socket: 'io/socket/config.js',
    system: 'system/config.js', serial: 'io/serial/config.js', ntp: 'network/ntp/client/config.js',
    httpclient: 'network/http/client/config.js', tls: 'io/socket/tcp/tls/config.js',
    httpsclient: 'network/https/client/config.js', wsclient: 'network/ws/client/config.js',
    wssclient: 'network/wss/client/config.js', dnssd: 'network/dnssd/config.js',
    httpserver: 'network/http/server/config.js', digital: 'io/digital/config.js',
    i2c: 'io/i2c/config.js', 'i2c-async': 'io/i2c/i2c_async.js',
    'smbus-async': 'io/i2c/smbus_async.js', pwm: 'io/pwm/config.js',
    analog: 'io/analog/config.js', pulsewidth: 'io/pulsewidth/config.js',
    pulsecount: 'io/pulsecount/config.js', spi: 'io/spi/config.js',
  };
  for (const [name, file] of Object.entries(configs)) files[`config/${name}`] = path.join(sdk, 'modules/embedded', file);
  function get(name) {
    if (modules.has(name)) return modules.get(name);
    const pending = (async () => {
    let module;
    if (files[name]) {
      module = new vm.SourceTextModule(await readFile(files[name], 'utf8'), {context, identifier: name});
    } else {
      class IO {
        static Output = 1;
        static Input = 0;
        constructor(options) { constructed.push({name, options}); }
      }
      const value = name === 'timer' ? {delay() {}} : name === 'time' ? {ticks: 0} : IO;
      module = new vm.SyntheticModule(['default'], function () { this.setExport('default', value); }, {context});
    }
    return module;
    })();
    modules.set(name, pending);
    return pending;
  }
  const root = await get('lockdown/device');
  await root.link(get);
  await root.evaluate();
  assert.equal(constructed.length, 0);
  const device = context.device;
  assert.equal(Object.isFrozen(device), true);
  assert.equal(device.i2c.default.io, device.io.I2C);
  assert.equal(typeof device.io.SMBus, 'function');
  assert.equal(typeof device.sensor.Touch, 'function');
  assert.equal(typeof device.sensor.IMU, 'function');
  assert.equal(device.network.ntp.client.socket.io, device.io.UDP);
  assert.equal(new device.sensor.TouchPanel().sample().every(x => x === 0), true);
  assert.equal(constructed.length, 0);
});
