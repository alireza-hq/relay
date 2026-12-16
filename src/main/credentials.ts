import { safeStorage } from 'electron';
import { RelayError } from './errors';

export interface CredentialService {
  encrypt(secret: string): Buffer;
  decrypt(encrypted: Uint8Array): string;
}

export const credentials: CredentialService = {
  encrypt(secret) {
    checkAvailability();
    try { return safeStorage.encryptString(secret); } catch { throw unavailable(); }
  },
  decrypt(encrypted) {
    checkAvailability();
    try { return safeStorage.decryptString(Buffer.from(encrypted)); } catch {
      throw new RelayError('credential_unavailable', 'Windows could not decrypt this credential. Enter it again in the connection editor.');
    }
  },
};

function unavailable() {
  return new RelayError('credential_unavailable', 'Windows protected credential storage is unavailable.');
}

function checkAvailability() {
  if (process.platform !== 'win32' || !safeStorage.isEncryptionAvailable()) throw unavailable();
}
