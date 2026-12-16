import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type Server, type Socket } from 'node:net';
import type { Target } from '../shared/contracts';

export const hostKeyAlias = 'relay-pinned-host';
const pipePrefix = '\\\\.\\pipe\\';

function listen(server: Server, name: string) {
  return new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(pipePrefix + name, resolve);
  });
}

export async function createReadySignal() {
  const name = 'RelayReady-' + randomBytes(24).toString('hex');
  const token = randomBytes(32).toString('hex');
  let markReady!: () => void;
  const ready = new Promise<void>(resolve => { markReady = resolve; });
  const sockets = new Set<Socket>();
  const server = createServer(socket => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => socket.destroy());
    socket.setTimeout(3000, () => socket.destroy());
    let message = '';
    socket.on('data', data => {
      message += data.toString('ascii');
      if (message.length > 100) { socket.destroy(); return; }
      if (message.includes('\n')) {
        if (message.trim() === token) markReady();
        socket.destroy();
      }
    });
  });
  const close = () => {
    sockets.forEach(socket => socket.destroy());
    if (server.listening) server.close();
  };
  await listen(server, name);
  // OpenSSH runs this fixed command locally only after authentication. It contains random ASCII and no profile data.
  return { command: 'echo ' + token + '>' + pipePrefix + name, ready, close };
}

export function acceptsPrompt(target: Target, prompt: string) {
  if (target.auth === 'password') {
    return [hostKeyAlias, target.host].some(host => prompt.trimEnd() === target.username + '@' + host + "'s password:");
  }
  if (target.auth !== 'key') return false;
  const normalized = target.keyPath.replaceAll('\\', '/').toLowerCase();
  const match = /^Enter passphrase for key '(.+)':\s*$/.exec(prompt);
  return match?.[1]?.replaceAll('\\', '/').toLowerCase() === normalized;
}

export async function createAskpass(target: Target, secret: string | undefined, helper: string) {
  let available = secret ? Buffer.from(secret, 'utf8') : undefined;
  const clear = () => { available?.fill(0); available = undefined; };
  return openAskpass(helper, (prompt, hint) => {
    if (!available || hint || !acceptsPrompt(target, prompt)) return;
    const reply = available;
    available = undefined;
    return reply;
  }, clear);
}

export async function openAskpass(helper: string,
  replyFor: (prompt: string, hint: string) => Buffer | undefined | Promise<Buffer | undefined>,
  clear = () => {}) {
  const pipe = 'Relay-' + randomBytes(24).toString('hex');
  const token = randomBytes(32).toString('hex');
  const tokenBytes = Buffer.from(token);
  const sockets = new Set<Socket>();
  const server = createServer(socket => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => socket.destroy());
    socket.setTimeout(3000, () => socket.destroy());
    let request = '';
    socket.on('data', chunk => {
      request += chunk.toString('ascii');
      if (request.length > 25000) { socket.destroy(); return; }
      const [provided, encoded, hint, end] = request.split('\n');
      if (end === undefined) return;
      socket.removeAllListeners('data');
      if (provided?.length !== token.length || !encoded || !/^(?:confirm|none)?$/.test(hint ?? '') || end !== ''
        || !timingSafeEqual(Buffer.from(provided, 'ascii'), tokenBytes)) {
        socket.end();
        return;
      }
      socket.setTimeout(0);
      void Promise.resolve().then(() => replyFor(Buffer.from(encoded, 'base64').toString('utf8'), hint ?? ''))
        .then(answer => {
          if (!answer) { socket.end(); return; }
          const reply = Buffer.concat([answer, Buffer.from('\n')]);
          answer.fill(0);
          if (socket.destroyed) { reply.fill(0); return; }
          socket.end(reply, () => reply.fill(0));
        }).catch(() => socket.destroy());
    });
  });
  const close = () => {
    clear();
    tokenBytes.fill(0);
    sockets.forEach(socket => socket.destroy());
    if (server.listening) server.close();
  };
  try {
    await listen(server, pipe);
  } catch (error) {
    close();
    throw error;
  }
  return {
    env: { SSH_ASKPASS: helper, SSH_ASKPASS_REQUIRE: 'force', RELAY_AUTH_PIPE: pipe, RELAY_AUTH_TOKEN: token },
    close,
  };
}
