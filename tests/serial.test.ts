import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { SerialPort, SerialPortMock } from 'serialport';
import { createSerialTerminal, listSerialPorts, serialOptions } from '../src/main/serial';
import { serial } from '../src/main/schema';
import type { SerialSettings } from '../src/shared/contracts';

const settings: SerialSettings = { path: 'COM81', baudRate: 9600, dataBits: 8, parity: 'none', stopBits: 1, flowControl: 'none' };

test('SerialPort adapter uses exclusive handles, passes flow settings, and forwards UTF-8/ANSI and control bytes', async () => {
  SerialPortMock.binding.createPort(settings.path, { record: true });
  let mock: SerialPortMock | undefined;
  const terminal = createSerialTerminal(settings, options => {
    mock = new SerialPortMock(options);
    // Both constructors use the same stream API. Only the binding differs in this fixture.
    return mock as unknown as SerialPort;
  });
  await terminal.open();
  const port = mock!;
  try {
    assert.equal(port.port?.openOptions.baudRate, 9600);
    const hardware = serialOptions({ ...settings, flowControl: 'hardware' });
    const software = serialOptions({ ...settings, flowControl: 'software' });
    assert.equal(hardware.lock, true);
    assert.deepEqual([hardware.rtscts, hardware.xon, hardware.xoff], [true, false, false]);
    assert.deepEqual([software.rtscts, software.xon, software.xoff], [false, true, true]);
    const occupied = createSerialTerminal(settings, options => new SerialPortMock(options) as unknown as SerialPort);
    await assert.rejects(occupied.open(), /Could not open COM81.*in use/);
    terminal.write('show\r\x03');
    await new Promise<void>((resolve, reject) => port.drain(error => error ? reject(error) : resolve()));
    assert.equal(port.port?.recording.toString(), 'show\r\x03');
    const data = new Promise<string>(resolve => terminal.onData(resolve));
    port.port?.emitData(Buffer.from('\x1b[32mλ\x1b[0m'));
    assert.equal(await data, '\x1b[32mλ\x1b[0m');
    const closed = once(port, 'close');
    terminal.kill();
    await closed;
    await occupied.open();
    occupied.kill();
  } finally { terminal.kill(); }
});

test('Serial validates COM configuration and reports an unavailable port using the native binding on Windows', async () => {
  assert.equal(serial.parse({ ...settings, path: ' com81 ' }).path, 'COM81');
  for (const changes of [{ path: '\\\\.\\other' }, { stopBits: 1.5 }, { baudRate: 0 }, { flowControl: 'other' }]) {
    assert.equal(serial.safeParse({ ...settings, ...changes }).success, false);
  }
  if (process.platform !== 'win32') return;
  const ports = await listSerialPorts();
  assert.ok(ports.every(path => /^COM\d+$/.test(path)));
  const path = Array.from({ length: 10 }, (_, index) => 'COM' + (9900 + index)).find(path => !ports.includes(path));
  assert.ok(path);
  const terminal = createSerialTerminal({ ...settings, path });
  await assert.rejects(terminal.open(), new RegExp('Could not open ' + path + '\\. The port is unavailable\\.'));
});
