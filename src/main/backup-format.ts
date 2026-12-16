import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto';
import { open } from 'node:fs/promises';
import { RelayError } from './errors';

const magic = Buffer.from('RLYB');
const version = 1;
const headerLength = magic.length + 1 + 16 + 12;
const tagLength = 16;
export const maxBackupBytes = 8 * 1024 * 1024 + headerLength + tagLength;

function keyFor(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 32, { N: 2 ** 17, r: 8, p: 1, maxmem: 192 * 1024 * 1024 },
      (error, key) => { if (error) reject(error); else resolve(key); });
  });
}

export async function encryptBackup(payload: unknown, password: string) {
  const clear = Buffer.from(JSON.stringify(payload), 'utf8');
  try {
    if (clear.length + headerLength + tagLength > maxBackupBytes) {
      throw new RelayError('backup_size', 'This configuration exceeds the 8 MiB backup limit.');
    }
    const salt = randomBytes(16);
    const nonce = randomBytes(12);
    const header = Buffer.concat([magic, Buffer.from([version]), salt, nonce]);
    const key = await keyFor(password, salt);
    try {
      const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: tagLength });
      cipher.setAAD(header);
      const encrypted = Buffer.concat([cipher.update(clear), cipher.final()]);
      return Buffer.concat([header, cipher.getAuthTag(), encrypted]);
    } finally { key.fill(0); }
  } finally { clear.fill(0); }
}

export async function decryptBackup(bytes: Buffer, password: string): Promise<unknown> {
  if (bytes.length <= headerLength + tagLength || bytes.length > maxBackupBytes || !bytes.subarray(0, 4).equals(magic)) {
    throw new RelayError('backup_format', 'This file is not a valid Relay backup.');
  }
  if (bytes[4] !== version) throw new RelayError('backup_version', 'This backup format version is unsupported.');
  const key = await keyFor(password, bytes.subarray(5, 21));
  let clear: Buffer | undefined;
  let remainder: Buffer | undefined;
  try {
    const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(21, headerLength), { authTagLength: tagLength });
    cipher.setAAD(bytes.subarray(0, headerLength));
    cipher.setAuthTag(bytes.subarray(headerLength, headerLength + tagLength));
    clear = cipher.update(bytes.subarray(headerLength + tagLength));
    remainder = cipher.final();
    if (remainder.length > 0) throw new Error('Unexpected GCM final block.');
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(clear)) as unknown;
  } catch {
    throw new RelayError('backup_auth', 'The password is incorrect or the backup is damaged.');
  } finally {
    clear?.fill(0);
    remainder?.fill(0);
    key.fill(0);
  }
}

export async function readBackup(path: string) {
  const file = await open(path, 'r');
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > maxBackupBytes) throw new RelayError('backup_size', 'Choose a Relay backup file up to 8 MiB.');
    const data = Buffer.alloc(info.size + 1);
    let offset = 0;
    while (offset < data.length) {
      const { bytesRead } = await file.read(data, offset, data.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== info.size) throw new RelayError('backup_changed', 'The backup file changed while Relay was reading it.');
    return data.subarray(0, offset);
  } finally { await file.close(); }
}
