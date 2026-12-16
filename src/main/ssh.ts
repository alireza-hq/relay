import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { HostKey, Settings, Target, TrustEvent } from '../shared/contracts';
import { createAskpass, createReadySignal, hostKeyAlias, openAskpass } from './askpass';
import { fingerprint, type PublicKey, type RelayDatabase } from './database';
import { RelayError } from './errors';
import { home, openssh, runFile } from './platform';
import { readSshLog, sshExit } from './ssh-errors';
import { SshConfig } from './ssh-config';

export const sshFile = join(openssh, 'ssh.exe');

function knownHostName(target: Pick<Target, 'host' | 'port'>) {
  return target.port === 22 ? target.host : '[' + target.host + ']:' + target.port;
}

export function unknownHostPrompt(prompt: string, hint: string, target: Pick<Target, 'host' | 'port'>) {
  // Windows OpenSSH 9.5 omits the hint. The credential-free caller still requires the exact native prompt.
  if (hint && hint !== 'confirm') return;
  const lines = prompt.trimEnd().split(/\r?\n/);
  const title = /^The authenticity of host '([^']+)' can't be established\.$/.exec(lines[0] ?? '');
  const endpoint = knownHostName(target).slice(0, 200);
  if (!title?.[1] || (title[1] !== endpoint && !title[1].startsWith(endpoint + ' ('))) return;
  const key = /^([A-Z0-9][A-Z0-9-]{0,40}) key fingerprint is (SHA256:[a-z\d+/]{43})\.$/i.exec(lines[1] ?? '');
  if (!key?.[1] || !key[2] || lines.at(-1) !== 'Are you sure you want to continue connecting (yes/no/[fingerprint])?') return;
  return { host: target.host, port: target.port, type: key[1], fingerprint: key[2] };
}

function readApprovedKey(contents: string, target: Target, approved: HostKey): PublicKey {
  const match = contents.trim().split(/\s+/);
  const [name, type, key] = match;
  if (name !== knownHostName(target) || !type || !key || match.length !== 3 || !/^[a-z\d@._+-]+$/i.test(type)
    || !/^[a-z\d+/]+={0,2}$/i.test(key) || fingerprint(key) !== approved.fingerprint) {
    throw new RelayError('host_key', 'SSH HOST KEY COULD NOT BE VERIFIED. OpenSSH did not save the approved host key.');
  }
  return { type, key };
}

function knownHostFiles(...paths: string[]) {
  return '  UserKnownHostsFile ' + paths.map(path => '"' + path.replaceAll('\\', '/').replaceAll('%', '%%') + '"').join(' ');
}

export class SshManager {
  private pending = new Map<string, (approved: boolean) => void>();
  private readonly config: SshConfig;

  constructor(private readonly db: RelayDatabase, private readonly directory: string,
    private readonly helper: string, private readonly trust: (event: TrustEvent) => void,
    private readonly userKnownHosts = join(home, '.ssh', 'known_hosts'), fixtureConfig?: string) {
    this.config = new SshConfig(sshFile, fixtureConfig);
  }

  decide(id: string, approved: boolean) {
    this.pending.get(id)?.(approved);
  }

  private confirm(key: HostKey, signal: AbortSignal): Promise<boolean> {
    return new Promise(resolve => {
      if (signal.aborted) { resolve(false); return; }
      const id = randomUUID();
      const abort = () => finish(false);
      const timer = setTimeout(abort, 120_000);
      const finish = (approved: boolean) => {
        clearTimeout(timer);
        this.pending.delete(id);
        signal.removeEventListener('abort', abort);
        this.trust({ type: 'dismiss', id });
        resolve(approved);
      };
      this.pending.set(id, finish);
      signal.addEventListener('abort', abort, { once: true });
      this.trust({ type: 'request', request: { id, ...key } });
    });
  }

  private async discover(target: Target, algorithms: string[], timeout: number, working: string, interactive: boolean, signal: AbortSignal) {
    const stop = new AbortController();
    const probeSignal = AbortSignal.any([signal, stop.signal, AbortSignal.timeout((timeout + 125) * 1000)]);
    const candidateFile = join(working, 'discovered_hosts');
    const configFile = join(working, 'discovery_config');
    const logFile = join(working, 'discovery.log');
    let shown = false;
    let approved: HostKey | undefined;
    let authenticated = false;
    const ready = await createReadySignal();
    let askpass: Awaited<ReturnType<typeof openAskpass>> | undefined;
    void ready.ready.then(() => { authenticated = true; stop.abort(); });
    try {
      // Only this credential-free OpenSSH probe may request approval. Its writable host file is private to this attempt.
      if (interactive) askpass = await openAskpass(this.helper, async (prompt, hint) => {
        const key = unknownHostPrompt(prompt, hint, target);
        if (!key || shown) return;
        shown = true;
        if (await this.confirm(key, probeSignal)) {
          approved = key;
          return Buffer.from(key.fingerprint);
        }
      });
      await writeFile(candidateFile, '', { flag: 'wx' });
      await writeFile(configFile, [
        'Host *',
        ...algorithms,
        knownHostFiles(candidateFile, this.userKnownHosts),
        '  GlobalKnownHostsFile none', '  StrictHostKeyChecking ' + (interactive ? 'ask' : 'yes'),
        '  FingerprintHash sha256', '  HashKnownHosts no', '  UpdateHostKeys no', '  CheckHostIP no', '  VerifyHostKeyDNS no',
        '  PubkeyAuthentication no', '  IdentityAgent none', '  IdentityFile none',
        '  PasswordAuthentication no', '  KbdInteractiveAuthentication no', '  GSSAPIAuthentication no',
        '  HostbasedAuthentication no', '  PreferredAuthentications none',
        '  ConnectTimeout ' + timeout, '  ConnectionAttempts 1', '  LogLevel VERBOSE',
        '  PermitLocalCommand yes', '  LocalCommand ' + ready.command,
      ].join('\n') + '\n', { flag: 'wx' });
      const env = Object.fromEntries(Object.entries(process.env)
        .filter(([name]) => !/^(?:SSH_ASKPASS|RELAY_AUTH_|COMSPEC$)/i.test(name)));
      const result = await runFile(sshFile, ['-F', configFile, '-E', logFile, '-N', '-p', String(target.port),
        '-l', target.username, '--', target.host], {
        windowsHide: true, signal: probeSignal, maxBuffer: 128 * 1024,
        env: { ...env, ComSpec: join(openssh, '..', 'cmd.exe'), ...askpass?.env },
      }).then(() => 0, (error: unknown) =>
        typeof error === 'object' && error && 'code' in error && typeof error.code === 'number' ? error.code : 255);
      signal.throwIfAborted();
      if (shown && !approved) throw new RelayError('trust_declined', 'The SSH host key was not approved.');
      const log = await readSshLog(logFile).catch(() => '');
      if (probeSignal.aborted && !authenticated) throw new RelayError('network', 'SSH host-key verification timed out.');
      const outcome = sshExit(log, result, false);
      if (!authenticated && outcome.code !== 'authentication') throw new RelayError(outcome.code, outcome.message);
      if (!approved) return undefined;
      const key = readApprovedKey(await readFile(candidateFile, 'utf8'), target, approved);
      this.db.rememberHost(target.host, target.port, key);
      const current = this.db.hostKey(target.host, target.port);
      if (!current || current.key !== key.key || current.type !== key.type) {
        throw new RelayError('host_key', 'SSH HOST KEY CHANGED while another connection was verifying this server. Verify its fingerprint before retrying.');
      }
      return current;
    } finally {
      stop.abort();
      askpass?.close();
      ready.close();
    }
  }

  async prepare(profile: Target, secret: () => string | undefined, settings: Settings,
    options: { test: boolean; initial: boolean; interactiveTrust: boolean; signal: AbortSignal }) {
    if (!existsSync(sshFile)) {
      throw new RelayError('openssh_missing', 'Install the Windows OpenSSH Client optional feature.');
    }
    const { target, algorithms } = await this.config.resolve(profile, options.signal);
    const timeout = target.timeout ?? settings.timeout;
    if (target.auth === 'key' && !existsSync(target.keyPath)) {
      throw new RelayError('private_key_missing', 'The selected private-key file could not be found.');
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
      const key = this.db.hostKey(target.host, target.port)
        ?? await this.discover(target, algorithms, timeout, working, options.interactiveTrust, options.signal)
        ?? this.db.hostKey(target.host, target.port);
      options.signal.throwIfAborted();
      const keyboard = target.auth === 'keyboard';
      const credential = target.auth === 'password' || target.auth === 'key' ? secret() : undefined;
      if (target.auth === 'password' && !credential) {
        throw new RelayError('password_required', 'Enter a password for this connection.');
      }
      notification = await createReadySignal();
      if (key) await writeFile(knownFile, hostKeyAlias + ' ' + key.type + ' ' + key.key + '\n', { flag: 'wx' });
      const config = [
        'Host *',
        ...algorithms,
        ...(key ? ['  HostKeyAlias ' + hostKeyAlias, knownHostFiles(knownFile)] : [knownHostFiles(this.userKnownHosts)]),
        '  GlobalKnownHostsFile none',
        '  StrictHostKeyChecking yes',
        '  UpdateHostKeys no',
        '  CheckHostIP no', '  VerifyHostKeyDNS no',
        '  ForwardAgent no', '  ForwardX11 no', '  EscapeChar none',
        '  ConnectTimeout ' + timeout,
        '  ServerAliveInterval ' + (target.keepalive ?? settings.keepalive),
        '  ServerAliveCountMax ' + (target.keepaliveCount ?? settings.keepaliveCount),
        '  ConnectionAttempts 1', '  NumberOfPasswordPrompts 1',
        '  LogLevel VERBOSE',
        '  PermitLocalCommand yes', '  LocalCommand ' + notification.command,
        '  KbdInteractiveAuthentication ' + (keyboard ? 'yes' : 'no'),
        '  GSSAPIAuthentication no',
        '  PreferredAuthentications ' + (keyboard ? 'keyboard-interactive' : target.auth === 'password' ? 'password' : 'publickey'),
        '  PasswordAuthentication ' + (target.auth === 'password' ? 'yes' : 'no'),
        '  PubkeyAuthentication ' + (target.auth === 'key' || target.auth === 'agent' ? 'yes' : 'no'),
        '  IdentitiesOnly ' + (target.auth === 'key' ? 'yes' : 'no'),
      ];
      // Windows OpenSSH uses the built-in agent named pipe when IdentityAgent is omitted.
      if (target.auth === 'agent') config.push('  IdentityFile none', '  BatchMode yes');
      else config.push('  IdentityAgent none');
      if (target.auth === 'password' || keyboard) config.push('  IdentityFile none');
      await writeFile(configFile, config.join('\n') + '\n', { flag: 'wx' });
      if (target.auth === 'password' || target.auth === 'key') broker = await createAskpass(target, credential, this.helper);
      options.signal.throwIfAborted();
      const args = ['-F', configFile, '-E', log, '-p', String(target.port), '-l', target.username,
        ...(target.auth === 'key' ? ['-i', target.keyPath.replaceAll('%', '%%')] : []),
        options.test ? '-N' : '-tt', '--', target.host,
      ];
      const command = options.initial && !options.test && usesPosixStartup(target) ? initialCommand(target) : undefined;
      if (command) args.push(command);
      return {
        args, env: keyboard ? { SSH_ASKPASS_REQUIRE: 'never' } : broker?.env, log, timeout, cleanup, ready: notification.ready,
        authenticated: () => { broker?.close(); notification?.close(); },
      };
    } catch (error) {
      cleanup();
      throw error;
    }
  }
}

function quotePosix(text: string) { return "'" + text.replaceAll("'", "'\\''") + "'"; }

export function usesPosixStartup(target: Pick<Target, 'startupMode' | 'deviceType'>) {
  return target.startupMode === 'posix' || (target.startupMode !== 'none' && (!target.deviceType || target.deviceType === 'server'));
}

export function initialCommand(target: Pick<Target, 'initialCommand' | 'initialDirectory'>) {
  if (!target.initialDirectory && !target.initialCommand.trim()) return undefined;
  const directory = target.initialDirectory === '~' ? '"$HOME"'
    : target.initialDirectory.startsWith('~/') ? '"$HOME"/' + quotePosix(target.initialDirectory.slice(2))
    : quotePosix(target.initialDirectory);
  const changeDirectory = target.initialDirectory ? 'cd -- ' + directory + ' || exit $?\n' : '';
  const command = changeDirectory + target.initialCommand + '\nexec "${SHELL:-/bin/sh}" -i';
  return 'sh -c ' + quotePosix(command);
}
