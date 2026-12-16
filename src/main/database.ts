import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { Folder, HostKey, Profile, ProfileInput, Settings, Snippet, TerminalProfile, TreeDrop, TreeItem, Workspace } from '../shared/contracts';
import { defaults } from '../shared/defaults';
import { defaultHighlightConfig, type HighlightConfig } from '../shared/highlighting';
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
`, `
  ALTER TABLE folders ADD COLUMN color TEXT NOT NULL DEFAULT 'default';
  ALTER TABLE folders ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE profiles ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
  WITH ranked AS (SELECT id,row_number() OVER (ORDER BY name COLLATE NOCASE,id) AS position FROM folders)
    UPDATE folders SET position=(SELECT position FROM ranked WHERE ranked.id=folders.id);
  WITH ranked AS (SELECT id,row_number() OVER (ORDER BY json_extract(data,'$.name') COLLATE NOCASE,id) AS position FROM profiles)
    UPDATE profiles SET position=(SELECT position FROM ranked WHERE ranked.id=profiles.id)+(SELECT count(*) FROM folders);
`, `
  ALTER TABLE folders ADD COLUMN highlight TEXT;
  CREATE TABLE highlighting (id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL) STRICT;
`];

type ProfileRow = { id: string; folder_id: string | null; position: number; data: string; has_secret: number };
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
    return { ...JSON.parse(row.data), id: row.id, folderId: row.folder_id, position: row.position, hasSecret: Boolean(row.has_secret) };
  }

  profiles(): Profile[] {
    return (this.db.prepare('SELECT id,folder_id,position,data,secret IS NOT NULL AS has_secret FROM profiles').all() as ProfileRow[])
      .map(row => this.asProfile(row)).sort((a, b) => a.name.localeCompare(b.name) || a.host.localeCompare(b.host));
  }

  profile(id: string): Profile {
    const row = this.db.prepare('SELECT id,folder_id,position,data,secret IS NOT NULL AS has_secret FROM profiles WHERE id=?').get(id) as ProfileRow | undefined;
    if (!row) throw new RelayError('missing_profile', 'This connection no longer exists.');
    return this.asProfile(row);
  }

  secret(id: string) {
    const row = this.db.prepare('SELECT secret FROM profiles WHERE id=?').get(id) as { secret: Uint8Array | null } | undefined;
    return row?.secret ? this.credentials.decrypt(row.secret) : undefined;
  }

  saveProfile(input: ProfileInput): Profile {
    const { id, folderId, secret, position, ...data } = input;
    this.requireFolder(folderId);
    if (!data.name) data.name = data.host;
    const existing = this.db.prepare('SELECT data,secret,position,folder_id FROM profiles WHERE id=?').get(id) as
      { data: string; secret: Uint8Array | null; position: number; folder_id: string | null } | undefined;
    const previous = existing ? JSON.parse(existing.data) as Profile : undefined;
    const sameIdentity = previous?.auth === data.auth && previous.host === data.host && previous.port === data.port
      && previous.username === data.username && (data.auth !== 'key' || previous.keyPath === data.keyPath);
    const encrypted = data.auth === 'agent' || data.auth === 'keyboard' ? null : secret !== undefined
      ? (secret ? this.credentials.encrypt(secret) : null)
      : sameIdentity ? (existing?.secret ?? null) : null;
    this.db.prepare(`INSERT INTO profiles (id,folder_id,data,secret,position) VALUES (?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET folder_id=excluded.folder_id,data=excluded.data,secret=excluded.secret,position=excluded.position`)
      .run(id, folderId, JSON.stringify(data), encrypted, existing?.folder_id === folderId ? existing.position : position ?? this.nextPosition());
    return this.profile(id);
  }

  duplicateProfile(id: string) {
    const original = this.profile(id);
    const newId = randomUUID();
    const { hasSecret: _hasSecret, folderId: _folder, id: _id, position: _position, ...data } = original;
    this.db.prepare('INSERT INTO profiles (id,folder_id,data,secret,position) SELECT ?,folder_id,?,secret,? FROM profiles WHERE id=?')
      .run(newId, JSON.stringify({ ...data, name: original.name.slice(0, 113) + ' (copy)' }), this.nextPosition(), id);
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
    this.db.prepare('UPDATE profiles SET folder_id=?,position=? WHERE id=? AND folder_id IS NOT ?').run(folderId, this.nextPosition(), id, folderId);
  }
  favorite(id: string, favorite: boolean) {
    this.db.prepare("UPDATE profiles SET data=json_set(data,'$.favorite',json(?)) WHERE id=?").run(String(favorite), id);
  }

  folders(): Folder[] {
    const rows = this.db.prepare('SELECT id,name,parent_id AS parentId,color,position,highlight FROM folders ORDER BY name COLLATE NOCASE')
      .all() as unknown as (Omit<Folder, 'highlight'> & { highlight: string | null })[];
    return rows.map(({ highlight, ...folder }) => highlight === null ? folder : { ...folder, highlight });
  }

  private nextPosition() {
    const row = this.db.prepare('SELECT max(coalesce((SELECT max(position) FROM folders),0),coalesce((SELECT max(position) FROM profiles),0)) AS position').get();
    return Number(row?.position ?? 0) + 1;
  }

  moveTreeItem(item: TreeItem, drop: TreeDrop) {
    this.transaction(() => {
      this.requireFolder(drop.parentId);
      if (item.kind === 'folder') {
        const folder = this.folders().find(folder => folder.id === item.id);
        if (!folder) throw new RelayError('missing_folder', 'The folder no longer exists.');
        this.saveFolder({ ...folder, parentId: drop.parentId, position: undefined });
      } else {
        this.profile(item.id);
        this.moveProfile(item.id, drop.parentId);
      }
      const siblings = this.db.prepare(`SELECT 'folder' AS kind,id,position FROM folders WHERE parent_id IS ?
        UNION ALL SELECT 'profile',id,position FROM profiles WHERE folder_id IS ? ORDER BY position,kind,id`)
        .all(drop.parentId, drop.parentId) as unknown as TreeItem[];
      const rest = siblings.filter(peer => peer.kind !== item.kind || peer.id !== item.id);
      const index = drop.anchor ? rest.findIndex(peer => peer.kind === drop.anchor?.kind && peer.id === drop.anchor.id) : rest.length;
      if (index < 0) throw new RelayError('missing_anchor', 'The drop target moved. Try again.');
      rest.splice(index + Number(drop.side === 'after'), 0, item);
      const folderPosition = this.db.prepare('UPDATE folders SET position=? WHERE id=?');
      const profilePosition = this.db.prepare('UPDATE profiles SET position=? WHERE id=?');
      rest.forEach((peer, index) => (peer.kind === 'folder' ? folderPosition : profilePosition).run(index + 1, peer.id));
    });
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
      const current = this.db.prepare('SELECT parent_id,position,color FROM folders WHERE id=?').get(folder.id);
      this.db.prepare(`INSERT INTO folders (id,name,parent_id,color,position,highlight) VALUES (?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET name=excluded.name,parent_id=excluded.parent_id,color=excluded.color,
          position=excluded.position,highlight=excluded.highlight`)
        .run(folder.id, folder.name, folder.parentId, folder.color ?? current?.color ?? 'default',
          current?.parent_id === folder.parentId ? current.position ?? 0 : folder.position ?? this.nextPosition(), folder.highlight ?? null);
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
  highlighting(): HighlightConfig {
    const row = this.db.prepare('SELECT data FROM highlighting WHERE id=1').get() as { data: string } | undefined;
    return row ? JSON.parse(row.data) as HighlightConfig : defaultHighlightConfig;
  }

  saveHighlighting(config: HighlightConfig) {
    this.transaction(() => {
      this.db.prepare('INSERT INTO highlighting (id,data) VALUES (1,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data')
        .run(JSON.stringify(config));
      const keep = JSON.stringify(['off', ...config.profiles.map(profile => profile.id)]);
      this.db.prepare('UPDATE folders SET highlight=NULL WHERE highlight NOT IN (SELECT value FROM json_each(?))').run(keep);
      this.db.prepare(`UPDATE profiles SET data=json_remove(data,'$.highlight')
        WHERE json_extract(data,'$.highlight') NOT IN (SELECT value FROM json_each(?))`).run(keep);
    });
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
