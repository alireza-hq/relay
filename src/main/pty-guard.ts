import { spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import { RelayError } from './errors';

interface Pending {
  timer: ReturnType<typeof setTimeout>;
  finish: (ok: boolean) => void;
}

export class PtyGuard {
  private child: ChildProcess;
  private pending = new Map<number, Pending>();
  private closed = false;

  constructor(file: string) {
    this.child = spawn(file, [String(process.pid)], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    const output = createInterface({ input: this.child.stdout! });
    output.on('line', line => {
      const match = /^(\d+) (ok|failed)$/.exec(line);
      if (match) this.pending.get(Number(match[1]))?.finish(match[2] === 'ok');
    });
    this.child.on('error', () => this.close());
    this.child.on('exit', () => this.close());
    this.child.stdin?.on('error', () => this.close());
  }

  attach(pid: number) {
    if (this.closed || !Number.isSafeInteger(pid) || pid <= 0 || !this.child.stdin?.writable || this.pending.has(pid)) {
      return Promise.reject(this.failure());
    }
    return new Promise<void>((resolve, reject) => {
      const finish = (ok: boolean) => {
        this.pending.delete(pid);
        clearTimeout(timer);
        if (ok) resolve(); else reject(this.failure());
      };
      const timer = setTimeout(() => finish(false), 3500);
      this.pending.set(pid, { finish, timer });
      this.child.stdin?.write('+ ' + pid + '\n');
    });
  }

  release(pid: number) {
    this.pending.get(pid)?.finish(false);
    if (!this.closed && this.child.stdin?.writable) this.child.stdin.write('- ' + pid + '\n');
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    for (const entry of this.pending.values()) entry.finish(false);
    this.child.stdin?.end();
  }

  private failure() {
    return new RelayError('pty_guard', 'Windows could not attach the terminal to Relay’s cleanup job. The terminal was stopped.');
  }
}
