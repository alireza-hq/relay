import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { spawn, type IPty } from 'node-pty';
import type { SessionEvent, SessionStart, State, Target } from '../shared/contracts';
import type { RelayDatabase } from './database';
import { asError, RelayError } from './errors';
import { home, type DetectedShell } from './platform';
import { sshFile, type SshManager } from './ssh';
import type { PtyGuard } from './pty-guard';

interface Session {
  id: string;
  request: SessionStart['request'];
  test: boolean;
  credentialProfileId?: string;
  cols: number;
  rows: number;
  state: State;
  lifecycle?: AbortController;
  retry?: ReturnType<typeof setTimeout>;
  terminal?: IPty;
  acknowledge?: (delivery: number) => void;
}

const outputWindow = 256 * 1024;
const outputLimit = 1024 * 1024;

async function readSshLog(path: string) {
  const file = await open(path, 'r');
  try {
    const size = (await file.stat()).size;
    const bytes = Buffer.alloc(Math.min(size, 32768));
    const { bytesRead } = await file.read(bytes, 0, bytes.length, size - bytes.length);
    return bytes.toString('utf8', 0, bytesRead);
  } finally { await file.close(); }
}

function sanitizeEnvironment(): Record<string, string> {
  const environment: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !/^(?:ELECTRON_|NODE_OPTIONS$|SSH_ASKPASS|RELAY_AUTH_)/i.test(key)) environment[key] = value;
  }
  return { ...environment, TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'Relay' };
}

function sshExit(log: string, exitCode: number, authenticated: boolean) {
  if (/REMOTE HOST IDENTIFICATION HAS CHANGED|Host key verification failed|no matching host key type found/i.test(log)) {
    const fingerprint = /SHA256:[a-z\d+/]{43}/i.exec(log)?.[0];
    return { message: 'SSH HOST KEY CHANGED OR COULD NOT BE VERIFIED. Verify the server’s fingerprint independently before retrying.'
      + (fingerprint ? '\nServer fingerprint ' + fingerprint : ''), network: false };
  }
  if (/UNPROTECTED PRIVATE KEY FILE|bad permissions/i.test(log)) {
    return { message: 'Windows OpenSSH refused this private key because its file permissions are too open. Select a key restricted to your Windows account.', network: false };
  }
  if (/Permission denied|Authentication failed|no more authentication methods/i.test(log)) {
    return { message: 'SSH authentication failed. Check the username, password, private-key passphrase or Windows SSH agent.', network: false };
  }
  if (/Connection timed out|Timeout, server .* not responding|Operation timed out/i.test(log)) {
    return { message: 'The SSH connection timed out.', network: true };
  }
  if (/Connection refused/i.test(log)) return { message: 'The SSH server refused the connection.', network: true };
  if (/Could not resolve hostname/i.test(log)) return { message: 'Windows could not resolve the SSH hostname.', network: true };
  if (/Connection (?:reset|closed)|closed by remote host|Broken pipe|Software caused connection abort|Network is unreachable|No route to host/i.test(log)) {
    return { message: 'The SSH connection was lost.', network: true };
  }
  if (/no matching|Unable to negotiate/i.test(log)) {
    return { message: 'The server and Windows OpenSSH could not negotiate compatible security algorithms.', network: false };
  }
  if (authenticated && (exitCode === -1 || exitCode === 0xffffffff || exitCode === 255)) {
    return { message: 'The SSH connection ended without a usable remote exit status.', network: true };
  }
  return { message: 'OpenSSH exited with status ' + exitCode + '.', network: false };
}

export class Sessions {
  private sessions = new Map<string, Session>();
  private nextDelivery = 0;

  constructor(private readonly db: RelayDatabase, private readonly ssh: SshManager, private readonly guard: PtyGuard,
    private readonly shell: (id: string) => DetectedShell | undefined, private readonly emit: (event: SessionEvent) => void) {}

  hasLive() {
    return [...this.sessions.values()].some(session => ['active', 'connecting', 'reconnecting'].includes(session.state));
  }

  private state(session: Session, state: State, message?: string) {
    session.state = state;
    this.emit({ id: session.id, type: 'state', state, message });
  }

  open(input: SessionStart) {
    if (this.sessions.has(input.id)) throw new RelayError('existing_session', 'This session already exists.');
    if (this.sessions.size >= 32) throw new RelayError('session_limit', 'Close a terminal tab before opening another session.');
    if (input.test && input.request.kind === 'local') throw new RelayError('invalid_session', 'Connection testing is available for SSH only.');
    const { id, request, cols, rows, test, credentialProfileId } = input;
    if (credentialProfileId && (!test || request.kind !== 'quick')) {
      throw new RelayError('invalid_session', 'Saved credentials can only be reused by an SSH connection test.');
    }
    const session: Session = { id, request, cols, rows, test, credentialProfileId, state: 'connecting' };
    this.sessions.set(id, session);
    void this.launch(session, 0, !input.restoring);
  }

  private async launch(session: Session, attempt = 0, initial = true) {
    const lifecycle = new AbortController();
    session.lifecycle = lifecycle;
    const { signal } = lifecycle;
    this.state(session, attempt ? 'reconnecting' : 'connecting', attempt ? 'Reconnect attempt ' + attempt : undefined);
    let secure: Awaited<ReturnType<SshManager['prepare']>> | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let outputTimer: ReturnType<typeof setTimeout> | undefined;
    let output = '';
    let outputInFlight = 0;
    let paused = false;
    const deliveries = new Map<number, number>();
    let authenticated = false;
    let connectedAt = 0;
    let lastLog = '';
    let timedOut = false;
    let managedPid: number | undefined;
    const flush = () => {
      clearTimeout(outputTimer);
      outputTimer = undefined;
      if (signal.aborted) { output = ''; return; }
      while (output && outputInFlight < outputWindow && !session.test) {
        let end = Math.min(output.length, outputWindow - outputInFlight, 65536);
        const last = output.charCodeAt(end - 1);
        if (end < output.length && last >= 0xd800 && last <= 0xdbff) end--;
        if (end === 0) break;
        const data = output.slice(0, end);
        output = output.slice(end);
        const delivery = ++this.nextDelivery;
        deliveries.set(delivery, data.length);
        outputInFlight += data.length;
        this.emit({ id: session.id, type: 'data', data, delivery });
      }
      if (outputInFlight >= outputWindow - 1 && session.terminal && !paused) {
        paused = true;
        session.terminal.pause();
      }
    };
    session.acknowledge = delivery => {
      const length = deliveries.get(delivery);
      if (length === undefined || signal.aborted) return;
      deliveries.delete(delivery);
      outputInFlight -= length;
      flush();
      if (paused && outputInFlight < outputWindow / 2 && session.terminal) {
        paused = false;
        session.terminal.resume();
      }
    };
    const cleanup = () => {
      clearTimeout(timeout);
      if (managedPid !== undefined) { this.guard.release(managedPid); managedPid = undefined; }
      secure?.cleanup();
    };
    const connectionEstablished = () => {
      if (authenticated || signal.aborted) return;
      authenticated = true;
      connectedAt = Date.now();
      clearTimeout(timeout);
      secure?.authenticated();
      if (session.test) {
        this.stop(session);
        this.state(session, 'closed', 'SSH authentication succeeded.');
        this.sessions.delete(session.id);
      } else {
        this.state(session, 'active');
      }
    };
    try {
      const settings = this.db.readSettings();
      const request = session.request;
      let file: string;
      let args: string[];
      if (request.kind === 'local') {
        const shell = this.shell(request.shellId);
        if (!shell) throw new RelayError('missing_shell', 'This local shell is no longer available.');
        file = shell.file;
        args = shell.args;
      } else {
        let target: Target;
        let secret: () => string | undefined;
        if (request.kind === 'saved') {
          target = this.db.profile(request.profileId);
          secret = () => this.credentialFor(target, request.profileId);
        } else {
          target = request.target;
          secret = () => {
            const value = request.secret;
            delete request.secret;
            if (value === undefined && session.credentialProfileId) {
              return this.credentialFor(target, session.credentialProfileId);
            }
            return value;
          };
        }
        secure = await this.ssh.prepare(target, secret, settings, {
          initial, test: session.test, interactiveTrust: !attempt, signal,
        });
        file = sshFile;
        args = secure.args;
      }
      signal.throwIfAborted();
      const terminal = spawn(file, args, {
        name: 'xterm-256color', cols: session.cols, rows: session.rows, cwd: home,
        env: { ...sanitizeEnvironment(), ...secure?.env, ...(secure ? {
          ComSpec: join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe'),
        } : {}) }, useConpty: true, useConptyDll: true,
      });
      session.terminal = terminal;
      managedPid = terminal.pid;
      signal.addEventListener('abort', () => {
        flush();
        cleanup();
        try { terminal.kill(); } catch { /* The process may already have exited. */ }
      }, { once: true });
      terminal.onData(data => {
        if (signal.aborted || session.test) return;
        if (output.length + data.length > outputLimit) {
          this.stop(session);
          this.state(session, 'failed', 'Terminal output exceeded its buffer because the pane could not keep up.');
          return;
        }
        output += data;
        if (output.length >= 65536) flush();
        else if (outputInFlight < outputWindow) outputTimer ??= setTimeout(flush, 8);
      });
      terminal.onExit(async ({ exitCode }) => {
        if (signal.aborted) return;
        session.terminal = undefined;
        clearTimeout(timeout);
        flush();
        if (secure) lastLog = await readSshLog(secure.log).catch(() => '');
        cleanup();
        if (signal.aborted) return;
        if (exitCode === 0 && (authenticated || !secure)) {
          this.state(session, 'closed', secure ? 'Disconnected' : 'Shell exited');
          return;
        }
        const failure = sshExit(lastLog, exitCode, authenticated);
        if (timedOut) failure.message = 'SSH authentication timed out.';
        const retryable = !session.test && request.kind === 'saved' && (authenticated ? failure.network : attempt > 0 && failure.network);
        const attemptsUsed = authenticated && Date.now() - connectedAt >= 30_000 ? 0 : attempt;
        if (retryable && attemptsUsed < settings.reconnect) {
          this.queueRetry(session, attemptsUsed + 1, failure.message);
        } else {
          this.state(session, 'failed', secure ? failure.message : 'Shell exited with status ' + exitCode + '.');
          if (session.test) this.sessions.delete(session.id);
        }
      });
      await this.guard.attach(terminal.pid);
      if (signal.aborted || session.terminal !== terminal) return;
      if (secure) {
        void secure.ready.then(connectionEstablished);
        timeout = setTimeout(() => {
          timedOut = true;
          try { terminal.kill(); } catch { /* The exit event may already be queued. */ }
        }, (secure.timeout + 10) * 1000);
      } else this.state(session, 'active');
    } catch (error) {
      if (!signal.aborted && session.terminal) {
        this.stop(session);
        const failure = asError(error);
        this.state(session, 'failed', failure.message);
        if (session.test) this.sessions.delete(session.id);
        return;
      }
      cleanup();
      if (signal.aborted) return;
      const failure = asError(error);
      if (attempt > 0 && failure.code === 'host_unreachable' && attempt < this.db.readSettings().reconnect) {
        this.queueRetry(session, attempt + 1, failure.message);
        return;
      }
      const message = failure.code === 'internal'
        ? 'Relay could not start the terminal process. Check that the selected shell is installed and Windows ConPTY is available.'
        : failure.message;
      this.state(session, 'failed', message);
      if (session.test) this.sessions.delete(session.id);
    }
  }

  private credentialFor(target: Target, id: string) {
    const profile = this.db.profile(id);
    if (profile.host !== target.host || profile.port !== target.port || profile.username !== target.username
      || profile.auth !== target.auth || (target.auth === 'key' && profile.keyPath !== target.keyPath)) {
      throw new RelayError('credential_scope', 'The credential no longer matches this connection. Retry with the updated connection details.');
    }
    return this.db.secret(id);
  }

  private queueRetry(session: Session, nextAttempt: number, message: string) {
    const delay = Math.min(20, 2 ** nextAttempt);
    this.state(session, 'reconnecting', message + ' Retrying in ' + delay + 's.');
    session.retry = setTimeout(() => { session.retry = undefined; void this.launch(session, nextAttempt, false); }, delay * 1000);
  }

  private stop(session: Session) {
    clearTimeout(session.retry);
    session.retry = undefined;
    session.lifecycle?.abort();
    session.terminal = undefined;
    session.acknowledge = undefined;
  }

  input(id: string, data: string) {
    const session = this.sessions.get(id);
    if (session?.state === 'active') session.terminal?.write(data);
  }

  acknowledge(id: string, delivery: number) {
    this.sessions.get(id)?.acknowledge?.(delivery);
  }

  resize(id: string, cols: number, rows: number) {
    const session = this.sessions.get(id);
    if (!session) return;
    if (session.cols === cols && session.rows === rows) return;
    session.cols = cols;
    session.rows = rows;
    try { session.terminal?.resize(cols, rows); } catch { /* An exit can race a resize. */ }
  }

  reconnect(id: string) {
    const session = this.sessions.get(id);
    if (!session) throw new RelayError('missing_session', 'This session has been closed.');
    this.stop(session);
    void this.launch(session, 0, false);
  }

  disconnect(id: string) {
    const session = this.sessions.get(id);
    if (!session) return;
    this.stop(session);
    this.state(session, 'closed', 'Disconnected');
  }

  close(id: string) {
    const session = this.sessions.get(id);
    if (!session) return;
    this.stop(session);
    this.sessions.delete(id);
  }

  dispose() {
    for (const id of this.sessions.keys()) this.close(id);
  }
}
