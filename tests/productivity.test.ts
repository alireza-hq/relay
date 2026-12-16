import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { decryptBackup, encryptBackup } from '../src/main/backup-format';
import { collectBackup, importBackup, previewBackup, validateBackup } from '../src/main/backup-data';
import { RelayDatabase } from '../src/main/database';
import { workspace } from '../src/main/schema';
import { blankTarget, defaults } from '../src/shared/defaults';
import { changeNode, layOut, panes, removePane } from '../src/shared/layout';
import { shortcutConflicts, shortcutFor, validShortcut } from '../src/shared/shortcuts';
import { cleanClipboard } from '../src/shared/terminal-input';
import type { BackupSections, Folder, ProfileInput, Workspace, WorkspacePane, WorkspaceSplit } from '../src/shared/contracts';

const codec = {
  encrypt: (secret: string) => Buffer.from('mock:' + secret),
  decrypt: (secret: Uint8Array) => Buffer.from(secret).toString().slice(5),
};
const flags: BackupSections = { connections: true, folders: true, favorites: true, snippets: true, settings: true,
  terminalProfiles: true, workspace: true, credentials: true };
const pw = 'fixture backup passphrase';
function connection(folderId: string | null, id = randomUUID()): ProfileInput {
  return { ...blankTarget, id, folderId, username: 'test', host: '127.0.0.1', name: 'Endpoint',
    favorite: true, notes: 'fixture', auth: 'password' };
}
function pane(title: string, request: WorkspacePane['request'] = { kind: 'local', shellId: 'cmd' }): WorkspacePane {
  return { kind: 'pane', id: randomUUID(), title, request };
}

test('nested pane geometry, divider resizing, and closing preserve independent leaf IDs', () => {
  const first = pane('First');
  const second = pane('Second');
  const third = pane('Third');
  const lower: WorkspaceSplit = { kind: 'split', id: randomUUID(), axis: 'horizontal', ratio: 0.6, first: second, second: third };
  const root: WorkspaceSplit = { kind: 'split', id: randomUUID(), axis: 'vertical', ratio: 0.3, first, second: lower };
  const geometry = layOut(root);
  assert.deepEqual(geometry.tiles.map(item => item.rect), [
    { left: 0, top: 0, width: 30, height: 100 }, { left: 30, top: 0, width: 70, height: 60 },
    { left: 30, top: 60, width: 70, height: 40 },
  ]);
  const resized = changeNode(root, lower.id, node => node.kind === 'split' ? { ...node, ratio: 0.4 } : node);
  assert.deepEqual(panes(resized), [first, second, third]);
  assert.deepEqual(panes(removePane(resized, second.id)!), [first, third]);
  assert.equal(removePane(first, first.id), null);
  const tabId = randomUUID();
  const valid = { tabs: [{ id: tabId, title: 'Tab', root, activePane: first.id }], activeTab: tabId };
  assert.equal(workspace.safeParse(valid).success, true);
  assert.equal(workspace.safeParse({ ...valid, tabs: [...valid.tabs, ...valid.tabs] }).success, false);
  assert.equal(workspace.safeParse({ ...valid, tabs: [{ ...valid.tabs[0], activePane: randomUUID() }] }).success, false);
  assert.equal(workspace.safeParse({ ...valid, tabs: [{ ...valid.tabs[0], root: { ...first, request: { kind: 'quick', secret: 'blocked' } } }] }).success, false);
});

test('clipboard cleanup and shortcut validation preserve terminal controls', () => {
  assert.equal(cleanClipboard('command\x1b[201~\u009b\n\tvalue\0'), 'command[201~\n\tvalue');
  assert.equal(validShortcut('Ctrl+C'), false);
  assert.equal(validShortcut('Ctrl+Shift+V'), false);
  assert.equal(validShortcut('Ctrl+Shift+D'), true);
  assert.equal(shortcutFor({ key: 'ArrowLeft', ctrlKey: true, shiftKey: true, altKey: false, metaKey: false }), 'Ctrl+Shift+Left');
  assert.deepEqual(shortcutConflicts({ ...defaults.shortcuts, closeTab: defaults.shortcuts.closePane }), [defaults.shortcuts.closePane]);
});

test('migrates v1.0.1 library records, preserving credentials and workspace while persisting mixed sibling order and colors', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'relay-v101-order-'));
  const path = join(directory, 'relay.sqlite');
  const parent = randomUUID();
  const child = randomUUID();
  const original = connection(parent);
  const added = connection(parent);
  const root = connection(null);
  const firstPane = pane('Legacy', { kind: 'saved', profileId: original.id });
  const firstTab = randomUUID();
  const oldWorkspace = { tabs: [{ id: firstTab, title: 'Legacy', activePane: firstPane.id, root: firstPane }], activeTab: firstTab };
  try {
    const seed = new RelayDatabase(path, codec);
    seed.saveFolder({ id: parent, name: 'Root', parentId: null });
    seed.saveFolder({ id: child, name: 'Nested', parentId: parent });
    seed.saveProfile({ ...original, secret: 'saved credential' });
    seed.setState('workspace', oldWorkspace);
    seed.saveSettings({ ...defaults, fontSize: 17 });
    seed.close();
    const previous = new DatabaseSync(path);
    previous.exec('DROP TABLE highlighting; ALTER TABLE folders DROP COLUMN highlight; ALTER TABLE folders DROP COLUMN position; ALTER TABLE profiles DROP COLUMN position; ALTER TABLE folders DROP COLUMN color; PRAGMA user_version=3;');
    previous.close();

    const db = new RelayDatabase(path, codec);
    try {
      assert.equal(db.secret(original.id), 'saved credential');
      assert.deepEqual(db.getState('workspace'), oldWorkspace);
      assert.equal(db.readSettings().fontSize, 17);
      assert.equal(db.folders().find(folder => folder.id === child)?.color, 'default');
      db.saveFolder({ id: child, parentId: parent, name: 'Nested', color: 'purple' });
      db.saveProfile({ ...added, name: 'Switch console', auth: 'agent', deviceType: 'switch',
        serial: { path: 'COM21', baudRate: 19200, dataBits: 8, parity: 'none', stopBits: 1, flowControl: 'hardware' } });
      db.saveProfile({ ...root, name: 'A device' });
      db.moveTreeItem({ kind: 'profile', id: added.id }, { parentId: parent, anchor: { kind: 'folder', id: child }, side: 'before' });
      db.moveTreeItem({ kind: 'profile', id: original.id }, { parentId: parent, anchor: { kind: 'profile', id: added.id }, side: 'before' });
      db.moveTreeItem({ kind: 'folder', id: child }, { parentId: null, anchor: { kind: 'profile', id: root.id }, side: 'after' });
      db.moveTreeItem({ kind: 'folder', id: child }, { parentId: parent });
      assert.throws(() => db.moveTreeItem({ kind: 'folder', id: parent }, { parentId: child }), /inside itself/);
      assert.throws(() => db.moveTreeItem({ kind: 'profile', id: root.id }, { parentId: parent,
        anchor: { kind: 'profile', id: randomUUID() }, side: 'after' }), /drop target moved/);
      assert.equal(db.profile(root.id).folderId, null);
      db.saveSettings({ ...db.readSettings(), connectionSort: 'alphabetical' });
      const backup = validateBackup(collectBackup(db, flags));
      const restore = new RelayDatabase(':memory:', codec);
      try {
        importBackup(restore, backup, 'replace');
        assert.deepEqual(restore.profile(added.id), db.profile(added.id));
        assert.deepEqual(restore.folders(), db.folders());
      } finally { restore.close(); }
    } finally { db.close(); }
    const reopened = new RelayDatabase(path, codec);
    try {
      const nested = reopened.folders().find(folder => folder.id === child);
      assert.equal(nested?.color, 'purple');
      assert.equal(nested?.parentId, parent);
      assert.deepEqual([reopened.profile(original.id).position, reopened.profile(added.id).position, nested?.position], [1, 2, 3]);
      assert.equal(reopened.readSettings().connectionSort, 'alphabetical');
      assert.equal(reopened.profile(added.id).serial?.path, 'COM21');
      assert.equal(reopened.profile(added.id).deviceType, 'switch');
    } finally { reopened.close(); }
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('authenticated backups use fresh salt and nonce, reject incorrect passwords, tampering and versions', async () => {
  const source = new RelayDatabase(':memory:', codec);
  try {
    source.saveProfile({ ...connection(null), secret: 'fixture-passphrase' });
    const data = collectBackup(source, flags);
    const first = await encryptBackup(data, pw);
    const second = await encryptBackup(data, pw);
    assert.notDeepEqual(first.subarray(5, 33), second.subarray(5, 33));
    assert.equal(first.includes(Buffer.from('fixture-passphrase')), false);
    await assert.rejects(decryptBackup(first, 'incorrect passphrase'), /incorrect or/);
    const tampered = Buffer.from(first);
    tampered[tampered.length - 1]! ^= 0x80;
    await assert.rejects(decryptBackup(tampered, pw), /incorrect or/);
    const wrongVersion = Buffer.from(first); wrongVersion[4] = 2;
    await assert.rejects(decryptBackup(wrongVersion, pw), /version/);
    assert.equal(validateBackup(await decryptBackup(first, pw)).connections?.[0]?.secret, 'fixture-passphrase');
    assert.equal(collectBackup(source, { ...flags, credentials: false }).connections?.[0]?.secret, undefined);
  } finally { source.close(); }
});

test('merge remaps scopes and workspace references and fills missing credentials', () => {
  const source = new RelayDatabase(':memory:', codec);
  const destination = new RelayDatabase(':memory:', codec);
  try {
    const folder: Folder = { id: randomUUID(), name: 'Tools', parentId: null };
    source.saveFolder(folder);
    const id = source.saveProfile({ ...connection(folder.id), secret: 'protected at destination' }).id;
    source.saveSnippet({ id: randomUUID(), name: 'Status', command: 'status\nexit', scope: { kind: 'server', id }, description: '', favorite: true });
    const first = pane('Remote', { kind: 'saved', profileId: id });
    const tabId = randomUUID();
    source.setState('workspace', { tabs: [{ id: tabId, title: 'Remote', activePane: first.id, root: first }], activeTab: tabId });
    const localFolder = destination.saveFolder({ ...folder, id: randomUUID() });
    const local = destination.saveProfile(connection(localFolder.id));
    const data = collectBackup(source, flags);
    assert.equal(previewBackup(destination, data, 'test').duplicates.connections, 1);
    importBackup(destination, data, 'merge');
    assert.equal(destination.profiles().length, 1);
    assert.equal(destination.secret(local.id), 'protected at destination');
    assert.deepEqual(destination.snippets()[0]?.scope, { kind: 'server', id: local.id });
    assert.deepEqual((destination.workspace()?.tabs[0]?.root as WorkspacePane).request, { kind: 'saved', profileId: local.id });
  } finally { source.close(); destination.close(); }
});

test('replace rolls back all writes when destination credential protection fails', () => {
  const source = new RelayDatabase(':memory:', codec);
  const destination = new RelayDatabase(':memory:', { ...codec, encrypt: () => { throw new Error('test DPAPI failure'); } });
  try {
    const local = destination.saveProfile(connection(null));
    destination.saveSettings({ ...defaults, fontSize: 20 });
    const folder = source.saveFolder({ id: randomUUID(), name: 'Tools', parentId: null });
    source.saveProfile({ ...connection(folder.id), secret: 'fixture' });
    const data = collectBackup(source, flags);
    assert.throws(() => importBackup(destination, data, 'replace'), /DPAPI failure/);
    assert.deepEqual(destination.profiles(), [local]);
    assert.deepEqual(destination.folders(), []);
    assert.equal(destination.readSettings().fontSize, 20);
  } finally { source.close(); destination.close(); }
});

test('backup validation rejects cycles, unsafe imported key paths and unselected credential fields', () => {
  const id = randomUUID();
  assert.throws(() => validateBackup({ sections: { ...flags, connections: false, credentials: false,
    snippets: false, workspace: false, terminalProfiles: false, settings: false },
    folders: [{ id, name: 'Loop', parentId: id }] }), /cyclic/);
  const base = { ...flags, folders: false, snippets: false, workspace: false, terminalProfiles: false, settings: false, credentials: false };
  assert.throws(() => validateBackup({ sections: base, connections: [{ ...connection(null), secret: 'unexpected' }] }), /inconsistent/);
  assert.throws(() => validateBackup({ sections: base, connections: [{ ...connection(null), auth: 'key',
    keyPath: '\\\\files.example\\share\\id_ed25519' }] }), /local drive/);
});

test('legacy Phase 1 database opens with existing settings, host pins and protected credentials', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'relay-migration-'));
  const path = join(directory, 'relay.sqlite');
  const legacy = new DatabaseSync(path);
  const input = connection(null);
  try {
    legacy.exec(`
      CREATE TABLE folders(id TEXT PRIMARY KEY, name TEXT NOT NULL, parent_id TEXT REFERENCES folders(id) ON DELETE SET NULL) STRICT;
      CREATE TABLE profiles(id TEXT PRIMARY KEY, folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL, data TEXT NOT NULL, secret BLOB) STRICT;
      CREATE TABLE settings(id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL) STRICT;
      CREATE TABLE host_keys(host TEXT, port INTEGER, type TEXT NOT NULL, key TEXT NOT NULL, PRIMARY KEY(host,port)) STRICT;
      PRAGMA user_version=1;
    `);
    const { id, folderId, ...metadata } = input;
    legacy.prepare('INSERT INTO profiles VALUES (?,?,?,?)').run(id, folderId, JSON.stringify(metadata), codec.encrypt('phase one'));
    const { shortcuts: _shortcuts, confirmMultiline: _confirmation, ...settings } = defaults;
    legacy.prepare('INSERT INTO settings VALUES (1,?)').run(JSON.stringify({ ...settings, sidebarCollapsed: true, rightClick: 'menu' }));
    legacy.prepare('INSERT INTO host_keys VALUES (?,?,?,?)').run('127.0.0.1', 22, 'ssh-ed25519', 'AAAA');
  } finally { legacy.close(); }
  const upgraded = new RelayDatabase(path, codec);
  try {
    assert.equal(upgraded.secret(input.id), 'phase one');
    assert.equal(upgraded.hostKeys().length, 1);
    assert.equal(upgraded.readSettings().sidebarCollapsed, true);
    assert.equal(upgraded.readSettings().rightClick, 'paste');
    assert.equal(upgraded.readSettings().confirmMultiline, true);
    assert.equal(upgraded.workspace(), null);
    assert.deepEqual(upgraded.snippets(), []);
  } finally { upgraded.close(); await rm(directory, { recursive: true, force: true }); }
});
