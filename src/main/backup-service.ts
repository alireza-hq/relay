import { randomUUID } from 'node:crypto';
import { rename, rm, writeFile } from 'node:fs/promises';
import { dialog, type BrowserWindow } from 'electron';
import type { BackupSections } from '../shared/contracts';
import type { RelayDatabase } from './database';
import { collectBackup, importBackup, previewBackup, validateBackup } from './backup-data';
import { decryptBackup, encryptBackup, readBackup } from './backup-format';
import { RelayError } from './errors';

export class Backups {
  private pending?: { token: string; data: ReturnType<typeof validateBackup>; expiry: ReturnType<typeof setTimeout> };
  private busy = false;

  constructor(private readonly db: RelayDatabase) {}

  private async exclusive<T>(action: () => Promise<T>) {
    if (this.busy) throw new RelayError('backup_busy', 'A backup operation is already in progress.');
    this.busy = true;
    try { return await action(); } finally { this.busy = false; }
  }

  export(window: BrowserWindow, sections: BackupSections, password: string) {
    return this.exclusive(async () => {
      const file = await dialog.showSaveDialog(window, {
        title: 'Export encrypted Relay backup', defaultPath: 'Relay.relaybackup',
        filters: [{ name: 'Relay encrypted backup', extensions: ['relaybackup'] }],
      });
      if (file.canceled || !file.filePath) return false;
      const bytes = await encryptBackup(collectBackup(this.db, sections), password);
      const temporary = file.filePath + '.' + randomUUID() + '.tmp';
      try {
        await writeFile(temporary, bytes, { flag: 'wx', flush: true });
        await rename(temporary, file.filePath);
      } catch {
        await rm(temporary, { force: true }).catch(() => undefined);
        throw new RelayError('backup_write', 'Relay could not save the backup to the selected location.');
      }
      return true;
    });
  }

  preview(window: BrowserWindow, password: string) {
    return this.exclusive(async () => {
      this.cancel();
      const file = await dialog.showOpenDialog(window, {
        title: 'Open encrypted Relay backup', properties: ['openFile'],
        filters: [{ name: 'Relay encrypted backup', extensions: ['relaybackup'] }],
      });
      if (file.canceled || !file.filePaths[0]) return null;
      const data = validateBackup(await decryptBackup(await readBackup(file.filePaths[0]), password));
      const token = randomUUID();
      const summary = previewBackup(this.db, data, token);
      this.pending = { token, data, expiry: setTimeout(() => this.cancel(), 300_000) };
      this.pending.expiry.unref();
      return summary;
    });
  }

  apply(token: string, mode: 'merge' | 'replace') {
    const preview = this.pending;
    if (!preview || preview.token !== token) throw new RelayError('backup_preview', 'Open the backup again to create a fresh preview.');
    importBackup(this.db, preview.data, mode);
    this.cancel();
    return preview.data.sections;
  }

  cancel() {
    clearTimeout(this.pending?.expiry);
    this.pending = undefined;
  }
}
