import { open } from 'node:fs/promises';

export async function readSshLog(path: string) {
  const file = await open(path, 'r');
  try {
    const size = (await file.stat()).size;
    const bytes = Buffer.alloc(Math.min(size, 32768));
    const { bytesRead } = await file.read(bytes, 0, bytes.length, size - bytes.length);
    return bytes.toString('utf8', 0, bytesRead);
  } finally { await file.close(); }
}

export function sshExit(log: string, exitCode: number, authenticated: boolean) {
  if (/REMOTE HOST IDENTIFICATION HAS CHANGED|REVOKED HOST KEY|Host key verification failed|you have requested strict checking/i.test(log)) {
    const fingerprint = /SHA256:[a-z\d+/]{43}/i.exec(log)?.[0];
    return { code: 'host_key', message: 'SSH HOST KEY CHANGED OR COULD NOT BE VERIFIED. Verify the server’s fingerprint independently before retrying.'
      + (fingerprint ? '\nServer fingerprint ' + fingerprint : ''), network: false };
  }
  if (/unsupported (?:KEX|key exchange) method|no matching key exchange method|kex_exchange_identification: (?:banner line|invalid)|key exchange failed/i.test(log)) {
    return { code: 'key_exchange', message: 'Windows OpenSSH could not complete SSH key exchange with this server.', network: false };
  }
  if (/no matching host key type found/i.test(log)) {
    return { code: 'host_key_algorithm', message: 'SSH HOST KEY ALGORITHM MISMATCH. Verify that the server still offers the trusted host key.', network: false };
  }
  if (/no matching|Unable to negotiate/i.test(log)) {
    return { code: 'negotiation', message: 'The server and Windows OpenSSH could not negotiate compatible security algorithms.', network: false };
  }
  if (/UNPROTECTED PRIVATE KEY FILE|bad permissions/i.test(log)) {
    return { code: 'private_key_permissions', message: 'Windows OpenSSH refused this private key because its file permissions are too open. Select a key restricted to your Windows account.', network: false };
  }
  if (/(?:^|\n)(?:[^\n]*: )?(?:Permission denied|Authentication failed|no more authentication methods)/i.test(log)) {
    return { code: 'authentication', message: 'SSH authentication failed. Check the username, password, private-key passphrase or Windows SSH agent.', network: false };
  }
  if (/Connection timed out|Timeout, server .* not responding|Operation timed out|Connection timeout/i.test(log)) {
    return { code: 'network', message: 'The SSH connection timed out.', network: true };
  }
  if (/Connection refused/i.test(log)) return { code: 'network', message: 'The SSH server refused the connection.', network: true };
  if (/Could not resolve hostname|getaddrinfo/i.test(log)) return { code: 'network', message: 'Windows could not resolve the SSH hostname.', network: true };
  if (/Connection (?:reset|closed)|closed by remote host|Broken pipe|Software caused connection abort|Network is unreachable|No route to host/i.test(log)) {
    return { code: 'network', message: 'The SSH connection was lost.', network: true };
  }
  if (authenticated && (exitCode === -1 || exitCode === 0xffffffff || exitCode === 255)) {
    return { code: 'network', message: 'The SSH connection ended without a usable remote exit status.', network: true };
  }
  return { code: 'ssh_exit', message: 'OpenSSH exited with status ' + exitCode + '.', network: false };
}
