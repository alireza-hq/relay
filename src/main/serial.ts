import { SerialPort } from 'serialport';
import type { SerialSettings } from '../shared/contracts';
import { RelayError } from './errors';

export async function listSerialPorts() {
  try {
    const ports = await SerialPort.list();
    return [...new Set(ports.map(port => port.path.toUpperCase()).filter(path => /^COM[1-9]\d*$/.test(path)))]
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  } catch {
    throw new RelayError('serial_list', 'Relay could not enumerate Windows COM ports.');
  }
}

export function serialOptions(options: SerialSettings) {
  const { path, baudRate, dataBits, parity, stopBits, flowControl } = options;
  return {
    path, baudRate, dataBits, parity, stopBits, autoOpen: false, lock: true,
    rtscts: flowControl === 'hardware', xon: flowControl === 'software', xoff: flowControl === 'software',
  } as const;
}

export function createSerialTerminal(options: SerialSettings, makePort = (settings: ReturnType<typeof serialOptions>) => new SerialPort(settings)) {
  const port = makePort(serialOptions(options));
  let stopping = false;
  let exited = false;
  let opening: Promise<void> | undefined;
  let closing: Promise<void> | undefined;
  const exitHandlers = new Set<(event: { exitCode: number; message?: string }) => void>();
  const close = () => closing ??= (opening ?? Promise.resolve()).catch(() => undefined).then(() => new Promise<void>(resolve => {
    if (port.isOpen && !port.closing) port.close(() => resolve());
    else resolve();
  }));
  const finish = (message?: string) => {
    if (exited || stopping) return;
    exited = true;
    void close();
    for (const handle of exitHandlers) handle({ exitCode: message ? 1 : 0, message });
    exitHandlers.clear();
  };
  port.setEncoding('utf8');
  port.on('error', () => finish('Communication with ' + options.path + ' failed.'));
  port.on('close', () => finish(options.path + ' disconnected.'));
  return {
    open: () => opening = new Promise<void>((resolve, reject) => port.open(error => {
      if (stopping) { resolve(); return; }
      if (!error) { resolve(); return; }
      const details = /access|permission|busy|lock|denied/i.test(error.message) ? 'It may be in use or access was denied.'
        : /not found|cannot find|does not exist|not exist/i.test(error.message) ? 'The port is unavailable.'
          : 'Check that the port is available and supports the selected serial settings.';
      reject(new RelayError('serial_open', 'Could not open ' + options.path + '. ' + details));
    })),
    onData: (handle: (data: string) => void) => port.on('data', handle),
    onExit: (handle: (event: { exitCode: number; message?: string }) => void) => exitHandlers.add(handle),
    write: (data: string) => {
      if (!port.isOpen || stopping || exited) return;
      if (port.writableLength + Buffer.byteLength(data) > 256 * 1024) {
        finish('Serial input exceeded its buffer because ' + options.path + ' could not keep up.');
        return;
      }
      port.write(data, error => { if (error) finish('Could not write to ' + options.path + '.'); });
    },
    pause: () => port.pause(),
    resume: () => port.resume(),
    resize: () => {},
    kill: () => { stopping = true; exitHandlers.clear(); return close(); },
  };
}
