import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Settings, Target, TrustEvent, TrustRequest } from '../shared/contracts';
import { createAskpass, createReadySignal, hostKeyAlias } from './askpass';
import { fingerprint, type PublicKey, type RelayDatabase } from './database';
import { RelayError } from './errors';
import { openssh, runFile } from './platform';

const keyTypes = ['ssh-ed25519', 'ecdsa-sha2-nistp256', 'ecdsa-sha2-nistp384', 'ecdsa-sha2-nistp521', 'ssh-rsa'];
const keyScan = join(openssh, 'ssh-keyscan.exe');
export const sshFile = join(openssh, 'ssh.exe');

function keyChanged(target: Target, known: PublicKey, presented: PublicKey[]) {
  return new RelayError('host_key_changed', [
    'SSH HOST KEY CHANGED for ' + target.host + ' on port ' + target.port + '.',
    'Previously trusted ' + fingerprint(known.key),
    'Currently offered ' + presented.map(key => fingerprint(key.key)).join(', '),
    'Verify the change independently before removing the old key in Settings.',
  ].join('\n'));
}

async function scan(target: Target, timeout: number, types: string, signal: AbortSignal): Promise<PublicKey[]> {
  try {
    const { stdout } = await runFile(keyScan, ['-T', String(timeout), '-p', String(target.port),
      '-t', types, '--', target.host], {
      windowsHide: true, signal, timeout: (timeout + 2) * 1000, maxBuffer: 128 * 1024,
    });
    const keys = stdout.split(/\r?\n/).flatMap(line => {
      const [ , type, key] = line.trim().split(/\s+/);
      if (!type || !key || !keyTypes.includes(type) || !/^[\w+/]+={0,2}$/.test(key)) return [];
      const bytes = Buffer.from(key, 'base64');
      if (bytes.length < 4 + type.length || bytes.readUInt32BE(0) !== type.length
        || bytes.toString('ascii', 4, 4 + type.length) !== type) return [];
      return [{ type, key }];
    });
    if (keys.length) return keys.sort((a, b) => keyTypes.indexOf(a.type) - keyTypes.indexOf(b.type));
  } catch (error) { if (signal.aborted) throw error; }
  return [];
}

interface PendingTrust {
  request: TrustRequest;
  decision: (approved: boolean) => void;
}

export class SshManager {
  private pending = new Map<string, PendingTrust>();

  constructor(private readonly db: RelayDatabase, private readonly directory: string,
    private readonly helper: string, private readonly trust: (event: TrustEvent) => void) {}

  decide(id: string, approved: boolean) {
    this.pending.get(id)?.decision(approved);
  }

  private confirm(target: Target, key: PublicKey, signal: AbortSignal): Promise<boolean> {
    return new Promise(resolve => {
      if (signal.aborted) { resolve(false); return; }
      const id = randomUUID();
      const request = { id, host: target.host, port: target.port, type: key.type, fingerprint: fingerprint(key.key) };
      const abort = () => finish(false);
      const timer = setTimeout(abort, 120_000);
      const finish = (approved: boolean) => {
        clearTimeout(timer);
        this.pending.delete(id);
        signal.removeEventListener('abort', abort);
        this.trust({ type: 'dismiss', id });
        resolve(approved);
      };
      this.pending.set(id, { request, decision: finish });
      signal.addEventListener('abort', abort, { once: true });
      this.trust({ type: 'request', request });
    });
  }

  async prepare(target: Target, secret: () => string | undefined, settings: Settings,
    options: { test: boolean; initial: boolean; interactiveTrust: boolean; signal: AbortSignal }) {
    if (!existsSync(sshFile) || !existsSync(keyScan)) {
      throw new RelayError('openssh_missing', 'Install the Windows OpenSSH Client optional feature.');
    }
    const timeout = target.timeout ?? settings.timeout;
    let key = this.db.hostKey(target.host, target.port);
    if (!key) {
      // Probe the preferred key first. Older Windows keyscan waits on all requested algorithms.
      const offered = await scan(target, Math.min(3, timeout), 'ed25519', options.signal);
      key = offered[0] ?? (await scan(target, timeout, 'ecdsa,rsa', options.signal))[0];
      options.signal.throwIfAborted();
      if (!key) throw new RelayError('host_unreachable', 'No supported host key was received. Check the hostname, port, network and SSH service.');
      if (!options.interactiveTrust || !await this.confirm(target, key, options.signal)) {
        throw new RelayError('trust_declined', 'The SSH host key was not approved.');
      }
      options.signal.throwIfAborted();
      this.db.rememberHost(target.host, target.port, key);
      const current = this.db.hostKey(target.host, target.port);
      if (!current || current.key !== key.key || current.type !== key.type) {
        throw keyChanged(target, current ?? key, [key]);
      }
    }
    if (target.auth === 'key' && !existsSync(target.keyPath)) {
      throw new RelayError('private_key_missing', 'The selected private-key file could not be found.');
    }
    const credential = target.auth !== 'agent' ? secret() : undefined;
    if (target.auth === 'password' && !credential) {
      throw new RelayError('password_required', 'Enter a password for this connection.');
    }
    await mkdir(this.directory, { recursive: true });
    const working = await mkdtemp(join(this.directory, 'ssh-'));
    const log = join(working, 'connection.log');
    let broker: Awaited<ReturnType<typeof createAskpass>> | undefined;
    let notification: Awaited<ReturnType<typeof createReadySignal>> | undefined;
    const cleanup = () => {
      broker?.close();
      notification?.close();
      void rm(working, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
    };
    try {
      const knownFile = join(working, 'known_hosts');
      const configFile = join(working, 'ssh_config');
      notification = await createReadySignal();
      await writeFile(knownFile, hostKeyAlias + ' ' + key.type + ' ' + key.key + '\n', { flag: 'wx' });
      const config = [
        'Host *',
        '  HostKeyAlias ' + hostKeyAlias,
        '  UserKnownHostsFile "' + knownFile.replaceAll('\\', '/').replaceAll('%', '%%') + '"',
        '  GlobalKnownHostsFile none',
        '  StrictHostKeyChecking yes',
        '  UpdateHostKeys no',
        '  HostKeyAlgorithms ' + (key.type === 'ssh-rsa' ? 'rsa-sha2-512,rsa-sha2-256' : key.type),
        '  CheckHostIP no', '  VerifyHostKeyDNS no',
        '  ForwardAgent no', '  ForwardX11 no', '  EscapeChar none',
        '  ConnectTimeout ' + timeout,
        '  ServerAliveInterval ' + (target.keepalive ?? settings.keepalive),
        '  ServerAliveCountMax ' + (target.keepaliveCount ?? settings.keepaliveCount),
        '  ConnectionAttempts 1', '  NumberOfPasswordPrompts 1',
        '  LogLevel VERBOSE',
        '  PermitLocalCommand yes', '  LocalCommand ' + notification.command,
        '  KbdInteractiveAuthentication no',
        '  GSSAPIAuthentication no',
        '  PreferredAuthentications ' + (target.auth === 'password' ? 'password' : 'publickey'),
        '  PasswordAuthentication ' + (target.auth === 'password' ? 'yes' : 'no'),
        '  PubkeyAuthentication ' + (target.auth === 'password' ? 'no' : 'yes'),
        '  IdentitiesOnly ' + (target.auth === 'key' ? 'yes' : 'no'),
      ];
      // Windows OpenSSH uses the built-in agent named pipe when IdentityAgent is omitted.
      if (target.auth === 'agent') config.push('  IdentityFile none', '  BatchMode yes');
      else config.push('  IdentityAgent none');
      if (target.auth === 'password') config.push('  IdentityFile none');
      await writeFile(configFile, config.join('\n') + '\n', { flag: 'wx' });
      if (target.auth !== 'agent') {
        if (!existsSync(this.helper)) throw new RelayError('askpass_missing', 'Relay’s authentication helper is missing. Rebuild or reinstall Relay.');
        broker = await createAskpass(target, credential, this.helper);
      }
      options.signal.throwIfAborted();
      const args = ['-F', configFile, '-E', log, '-p', String(target.port), '-l', target.username,
        ...(target.auth === 'key' ? ['-i', target.keyPath.replaceAll('%', '%%')] : []),
        options.test ? '-N' : '-tt', '--', target.host,
      ];
      const command = options.initial && !options.test ? initialCommand(target) : undefined;
      if (command) args.push(command);
      return {
        args, env: broker?.env, log, timeout, cleanup, ready: notification.ready,
        authenticated: () => { broker?.close(); notification?.close(); },
      };
    } catch (error) {
      cleanup();
      throw error;
    }
  }
}

function quotePosix(text: string) { return "'" + text.replaceAll("'", "'\\''") + "'"; }

export function initialCommand(target: Pick<Target, 'initialCommand' | 'initialDirectory'>) {
  if (!target.initialDirectory && !target.initialCommand.trim()) return undefined;
  const directory = target.initialDirectory === '~' ? '"$HOME"'
    : target.initialDirectory.startsWith('~/') ? '"$HOME"/' + quotePosix(target.initialDirectory.slice(2))
    : quotePosix(target.initialDirectory);
  const changeDirectory = target.initialDirectory ? 'cd -- ' + directory + ' || exit $?\n' : '';
  const command = changeDirectory + target.initialCommand + '\nexec "${SHELL:-/bin/sh}" -i';
  return 'sh -c ' + quotePosix(command);
}
