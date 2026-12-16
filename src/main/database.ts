import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { Folder, HostKey, Profile, ProfileInput, Settings, Snippet, TerminalProfile, Workspace } from '../shared/contracts';
import { defaults } from '../shared/defaults';
import type { CredentialService } from './credentials';
import { RelayError } from './errors';
import { settings as settingsSchema, workspace as workspaceSchema } from './schema';

export type PublicKey = { type: string; key: string };
export function fingerprint(key: string) {
  return 'SHA256:' + createHash('sha256').update(Buffer.from(key, 'base64')).digest('base64').replace(/=+$/, '');
}

const migrations = [`
  CREATE TABLE folders (id TEXT PRIMARY KEY, name TEXT NOT NULL, parent_id TEXT REFERENCES folders(id) ON DELETE SET NULL) STRICT;
  CREATE TABLE profiles (id TEXT PRIMARY KEY, folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
    data TEXT NOT NULL, secret BLOB) STRICT;
  CREATE TABLE settings (id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL) STRICT;
  CREATE TABLE host_keys (host TEXT, port INTEGER, type TEXT NOT NULL, key TEXT NOT NULL,
    PRIMARY KEY (host, port)) STRICT;
`, `
  CREATE TABLE snippets (id TEXT PRIMARY KEY, data TEXT NOT NULL) STRICT;
  CREATE TABLE terminal_profiles (id TEXT PRIMARY KEY, data TEXT NOT NULL) STRICT;
  CREATE TABLE workspace_state (key TEXT PRIMARY KEY, data TEXT NOT NULL) STRICT;
`, `
  UPDATE settings SET data=json_set(data,'$.rightClick','paste') WHERE json_extract(data,'$.rightClick')='menu';
`];

type ProfileRow = { id: string; folder_id: string | null; data: string; has_secret: number };
type KeyRow = { host: string; port: number } & PublicKey;

export class RelayDatabase {
  private db: DatabaseSync;
  private inTransaction = false;

  constructor(path: string, private readonly credentials: CredentialService) {
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
    const { user_version } = this.db.prepare('PRAGMA user_version').get() as { user_version: number };
    if (user_version > migrations.length) throw new RelayError('database_version', 'This Relay database requires a newer release.');
    for (const [index, migration] of migrations.entries()) {
      if (index >= user_version) this.transaction(() => {
        this.db.exec(migration);
        this.db.exec('PRAGMA user_version = ' + (index + 1));
      });
    }
  }

  close() { this.db.close(); }

  transaction<T>(callback: () => T): T {
    if (this.inTransaction) return callback();
    this.db.exec('BEGIN IMMEDIATE');
    this.inTransaction = true;
    try {
      const result = callback();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    } finally {
      this.inTransaction = false;
    }
  }

  private asProfile(row: ProfileRow): Profile {
    return { ...JSON.parse(row.data), id: row.id, folderId: row.folder_id, hasSecret: Boolean(row.has_secret) };
  }

  profiles(): Profile[] {
    return (this.db.prepare('SELECT id,folder_id,data,secret IS NOT NULL AS has_secret FROM profiles').all() as ProfileRow[])
      .map(row => this.asProfile(row)).sort((a, b) => a.name.localeCompare(b.name) || a.host.localeCompare(b.host));
  }

  profile(id: string): Profile {
    const row = this.db.prepare('SELECT id,folder_id,data,secret IS NOT NULL AS has_secret FROM profiles WHERE id=?').get(id) as ProfileRow | undefined;
    if (!row) throw new RelayError('missing_profile', 'This connection no longer exists.');
    return this.asProfile(row);
  }

  secret(id: string) {
    const row = this.db.prepare('SELECT secret FROM profiles WHERE id=?').get(id) as { secret: Uint8Array | null } | undefined;
    return row?.secret ? this.credentials.decrypt(row.secret) : undefined;
  }

  saveProfile(input: ProfileInput): Profile {
    const { id, folderId, secret, ...data } = input;
    this.requireFolder(folderId);
    if (!data.name) data.name = data.host;
    const existing = this.db.prepare('SELECT data,secret FROM profiles WHERE id=?').get(id) as { data: string; secret: Uint8Array | null } | undefined;
    const previous = existing ? JSON.parse(existing.data) as Profile : undefined;
    const sameIdentity = previous?.auth === data.auth && previous.host === data.host && previous.port === data.port
      && previous.username === data.username && (data.auth !== 'key' || previous.keyPath === data.keyPath);
    const encrypted = data.auth === 'agent' ? null : secret !== undefined
      ? (secret ? this.credentials.encrypt(secret) : null)
      : sameIdentity ? (existing?.secret ?? null) : null;
    this.db.prepare(`INSERT INTO profiles (id,folder_id,data,secret) VALUES (?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET folder_id=excluded.folder_id,data=excluded.data,secret=excluded.secret`)
      .run(id, folderId, JSON.stringify(data), encrypted);
    return this.profile(id);
  }

  duplicateProfile(id: string) {
    const original = this.profile(id);
    const newId = randomUUID();
    const { hasSecret: _hasSecret, folderId: _folder, id: _id, ...data } = original;
    this.db.prepare('INSERT INTO profiles SELECT ?,folder_id,?,secret FROM profiles WHERE id=?')
      .run(newId, JSON.stringify({ ...data, name: original.name.slice(0, 113) + ' (copy)' }), id);
    return this.profile(newId);
  }

  deleteProfile(id: string) {
    this.transaction(() => {
      this.db.prepare('DELETE FROM profiles WHERE id=?').run(id);
      this.rehomeSnippets('server', id, { kind: 'global' });
    });
  }
  moveProfile(id: string, folderId: string | null) {
    this.requireFolder(folderId);
    this.db.prepare('UPDATE profiles SET folder_id=? WHERE id=?').run(folderId, id);
  }
  favorite(id: string, favorite: boolean) {
    this.db.prepare("UPDATE profiles SET data=json_set(data,'$.favorite',json(?)) WHERE id=?").run(String(favorite), id);
  }

  folders() {
    return this.db.prepare('SELECT id,name,parent_id AS parentId FROM folders ORDER BY name COLLATE NOCASE').all() as unknown as Folder[];
  }

  private requireFolder(id: string | null) {
    if (id && !this.db.prepare('SELECT 1 FROM folders WHERE id=?').get(id)) {
      throw new RelayError('missing_folder', 'The selected folder no longer exists.');
    }
  }

  saveFolder(folder: Folder): Folder {
    return this.transaction(() => {
      this.requireFolder(folder.parentId);
      const ancestry = this.db.prepare(`WITH RECURSIVE parents(id,parent_id) AS (
        SELECT id,parent_id FROM folders WHERE id=? UNION SELECT f.id,f.parent_id FROM folders f JOIN parents p ON f.id=p.parent_id
      ) SELECT 1 FROM parents WHERE id=?`);
      if (folder.parentId === folder.id || ancestry.get(folder.parentId, folder.id)) {
        throw new RelayError('folder_cycle', 'A folder cannot be moved inside itself or one of its subfolders.');
      }
      this.db.prepare(`INSERT INTO folders (id,name,parent_id) VALUES (?,?,?)
        ON CONFLICT(id) DO UPDATE SET name=excluded.name,parent_id=excluded.parent_id`)
        .run(folder.id, folder.name, folder.parentId);
      return folder;
    });
  }

  deleteFolder(id: string) {
    this.transaction(() => {
      const row = this.db.prepare('SELECT parent_id FROM folders WHERE id=?').get(id) as { parent_id: string | null } | undefined;
      if (!row) return;
      this.db.prepare('UPDATE folders SET parent_id=? WHERE parent_id=?').run(row.parent_id, id);
      this.db.prepare('UPDATE profiles SET folder_id=? WHERE folder_id=?').run(row.parent_id, id);
      this.rehomeSnippets('folder', id, row.parent_id ? { kind: 'folder', id: row.parent_id } : { kind: 'global' });
      this.db.prepare('DELETE FROM folders WHERE id=?').run(id);
    });
  }

  readSettings(): Settings {
    const row = this.db.prepare('SELECT data FROM settings WHERE id=1').get() as { data: string } | undefined;
    return row ? settingsSchema.parse({ ...defaults, ...JSON.parse(row.data) }) : defaults;
  }
  saveSettings(settings: Settings) {
    this.db.prepare('INSERT INTO settings (id,data) VALUES (1,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data')
      .run(JSON.stringify(settings));
    return settings;
  }

  snippets() { return this.records<Snippet>('snippets'); }
  terminalProfiles() { return this.records<TerminalProfile>('terminal_profiles'); }
  saveSnippet(snippet: Snippet) {
    if (snippet.scope.kind === 'folder') this.requireFolder(snippet.scope.id);
    if (snippet.scope.kind === 'server') this.profile(snippet.scope.id);
    return this.saveRecord('snippets', snippet);
  }
  saveTerminalProfile(profile: TerminalProfile) { return this.saveRecord('terminal_profiles', profile); }
  deleteSnippet(id: string) { this.db.prepare('DELETE FROM snippets WHERE id=?').run(id); }
  deleteTerminalProfile(id: string) { this.db.prepare('DELETE FROM terminal_profiles WHERE id=?').run(id); }
  private records<T>(table: 'snippets' | 'terminal_profiles'): T[] {
    return (this.db.prepare(`SELECT data FROM ${table} ORDER BY json_extract(data, '$.name') COLLATE NOCASE`).all() as { data: string }[])
      .map(row => JSON.parse(row.data));
  }
  private saveRecord<T extends { id: string }>(table: 'snippets' | 'terminal_profiles', entry: T): T {
    this.db.prepare(`INSERT INTO ${table} VALUES (?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data`)
      .run(entry.id, JSON.stringify(entry));
    return entry;
  }
  private rehomeSnippets(kind: 'folder' | 'server', id: string, scope: Snippet['scope']) {
    this.db.prepare(`UPDATE snippets SET data=json_set(data,'$.scope',json(?))
      WHERE json_extract(data,'$.scope.kind')=? AND json_extract(data,'$.scope.id')=?`).run(JSON.stringify(scope), kind, id);
  }

  getState(key: 'workspace' | 'window') {
    const row = this.db.prepare('SELECT data FROM workspace_state WHERE key=?').get(key) as { data: string } | undefined;
    return row ? JSON.parse(row.data) as unknown : null;
  }
  setState(key: 'workspace' | 'window', state: unknown) {
    this.db.prepare('INSERT INTO workspace_state VALUES (?,?) ON CONFLICT(key) DO UPDATE SET data=excluded.data')
      .run(key, JSON.stringify(state));
  }
  workspace(): Workspace | null { return workspaceSchema.safeParse(this.getState('workspace')).data ?? null; }
  clearForImport(table: 'folders' | 'snippets' | 'terminal_profiles') {
    this.db.exec(`DELETE FROM ${table}`);
    if (table === 'folders') {
      this.db.prepare(`UPDATE snippets SET data=json_set(data,'$.scope',json('{"kind":"global"}'))
        WHERE json_extract(data,'$.scope.kind')='folder'`).run();
    }
  }

  hostKey(host: string, port: number): PublicKey | undefined {
    return this.db.prepare('SELECT type,key FROM host_keys WHERE host=? AND port=?').get(host, port) as PublicKey | undefined;
  }
  rememberHost(host: string, port: number, value: PublicKey) {
    this.db.prepare('INSERT OR IGNORE INTO host_keys (host,port,type,key) VALUES (?,?,?,?)').run(host, port, value.type, value.key);
  }
  forgetHost(host: string, port: number) { this.db.prepare('DELETE FROM host_keys WHERE host=? AND port=?').run(host, port); }
  hostKeys(): HostKey[] {
    return (this.db.prepare('SELECT host,port,type,key FROM host_keys ORDER BY host,port').all() as KeyRow[])
      .map(({ host, port, type, key }) => ({ host, port, type, fingerprint: fingerprint(key) }));
  }
}
