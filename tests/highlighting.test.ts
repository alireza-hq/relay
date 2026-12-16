import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { collectBackup, importBackup, validateBackup } from '../src/main/backup-data';
import { decryptBackup, encryptBackup } from '../src/main/backup-format';
import { RelayDatabase } from '../src/main/database';
import { highlightConfig, settings as settingsSchema } from '../src/main/schema';
import { blankTarget, defaults } from '../src/shared/defaults';
import { builtInHighlightProfile, compileHighlightProfile, compileHighlightRule, defaultHighlightConfig, matchHighlightLine,
  resolveHighlightProfile, type HighlightRule } from '../src/shared/highlighting';
import type { BackupSections, Folder, ProfileInput } from '../src/shared/contracts';

const codec = { encrypt: (secret: string) => Buffer.from('mock:' + secret), decrypt: (data: Uint8Array) => Buffer.from(data).toString().slice(5) };
const rule: HighlightRule = { id: 'literal', pattern: 'connected', enabled: true, mode: 'literal', wholeWord: true,
  foreground: '#9ece6a', caseSensitive: false, bold: true, background: '#263831' };
const endpoint = (): ProfileInput => ({
  ...blankTarget, id: randomUUID(), folderId: null, favorite: true, notes: '', host: 'fixture', username: 'test', auth: 'password',
  deviceType: 'switch',
});

test('Cisco status and brief output use columns and typed identifiers instead of arbitrary numbers', () => {
  const rules = compileHighlightProfile(builtInHighlightProfile('cisco'));
  const read = (line: string) => matchHighlightLine(line, rules).map(item => [line.slice(item.start, item.end), item.rule.foreground]);
  assert.deepEqual(read('Gi1/0/1  disconnected desk     connected    20  full 1000'),
    [['Gi1/0/1', '#7AA2F7'], ['connected', '#9ECE6A'], ['20', '#BB9AF7']]);
  assert.deepEqual(read('Fa0/4    uplink  trunk          notconnect   40  auto auto'),
    [['Fa0/4', '#7AA2F7'], ['trunk', '#BB9AF7'], ['notconnect', '#F7768E'], ['40', '#BB9AF7']]);
  assert.deepEqual(read('GigabitEthernet0/0 192.0.2.10 YES manual administratively down down'),
    [['GigabitEthernet0/0', '#7AA2F7'], ['192.0.2.10', '#7DCFFF'], ['administratively down', '#E0AF68'], ['down', '#F7768E']]);
  assert.deepEqual(read('Vlan20 unassigned YES unset up down'), [['Vlan20', '#BB9AF7'], ['up', '#9ECE6A'], ['down', '#F7768E']]);
  assert.deepEqual(read('Port-channel5 is up, line protocol is down'), [['Port-channel5', '#7AA2F7'], ['up', '#9ECE6A'], ['down', '#F7768E']]);
  assert.deepEqual(read('MAC aabb.ccdd.1234, IP 2001:db8::20, arbitrary 20 down 3255 and malformed 299.0.2.1'),
    [['aabb.ccdd.1234', '#7DCFFF'], ['2001:db8::20', '#7DCFFF']]);
  assert.deepEqual(read('Description: backup disconnected after 12 attempts'), []);
  assert.deepEqual(read('Gi1/0/200  disabled 20 desk connected 300 a-full a-1000'),
    [['Gi1/0/200', '#7AA2F7'], ['connected', '#9ECE6A'], ['300', '#BB9AF7']]);
  assert.deepEqual(read('Hu1/0/48   lobby disabled 127 auto auto'),
    [['Hu1/0/48', '#7AA2F7'], ['disabled', '#E0AF68'], ['127', '#BB9AF7']]);
});

test('older settings and encrypted backup schemas add Clear Terminal without replacing a custom shortcut', () => {
  const { clearTerminal, ...previous } = defaults.shortcuts;
  assert.equal(settingsSchema.parse({ ...defaults, shortcuts: previous }).shortcuts.clearTerminal, clearTerminal);
  const conflicting = settingsSchema.parse({ ...defaults, shortcuts: { ...previous, snippets: clearTerminal } }).shortcuts;
  assert.equal(conflicting.clearTerminal, '');
  assert.equal(conflicting.snippets, clearTerminal);
  assert.equal(settingsSchema.parse({ ...defaults, shortcuts: { ...previous, clearTerminal: 'Ctrl+Shift+Y' } }).shortcuts.clearTerminal,
    'Ctrl+Shift+Y');
});

test('literal quoting, case, whole words and explicit priority produce non-overlapping spans', () => {
  const profile = { id: randomUUID(), name: 'Test', enabled: true, preserveAnsi: true, rules: [
    { ...rule, id: 'red', pattern: 'disconnected', foreground: '#f7768e' }, rule,
    { ...rule, id: 'exact', pattern: 'A+B', caseSensitive: true },
    { ...rule, id: 'catchall', pattern: 'discon.*', mode: 'regex' as const },
  ] };
  const line = 'disconnected CONNECTED A+B a+b malconnected';
  const actual = matchHighlightLine(line, compileHighlightProfile(profile)).map(item => [line.slice(item.start, item.end), item.rule.id]);
  assert.deepEqual(actual, [['disconnected', 'red'], ['CONNECTED', 'literal'], ['A+B', 'exact']]);
  assert.equal(compileHighlightProfile({ ...profile, enabled: false }).length, 0);
  assert.equal(compileHighlightProfile({ ...profile, rules: [{ ...rule, enabled: false }] }).length, 0);
  assert.throws(() => compileHighlightRule({ ...rule, mode: 'regex', pattern: '(bad)\\1' }));
  assert.throws(() => compileHighlightRule({ ...rule, mode: 'regex', pattern: '^$' }));
  const expensive = '(a+)+b';
  const safe = compileHighlightProfile({ ...profile, rules: [{ ...rule, mode: 'regex', pattern: expensive }] });
  assert.deepEqual(matchHighlightLine('a'.repeat(100_000), safe), []);
  assert.equal(highlightConfig.safeParse({ ...defaultHighlightConfig,
    profiles: [...defaultHighlightConfig.profiles, { ...profile, rules: [{ ...rule, mode: 'regex', pattern: '(bad)\\1' }] }],
  }).success, false);
});

test('selection follows connection, nearest folder, device and global defaults with disabled stops', () => {
  const parent: Folder = { id: randomUUID(), name: 'Lab', parentId: null, highlight: 'linux' };
  const child: Folder = { id: randomUUID(), name: 'Switches', parentId: parent.id };
  const folders = (node: Folder) => new Map([[parent.id, parent], [child.id, node]]);
  const profile = { ...endpoint(), folderId: child.id, hasSecret: false };
  assert.equal(resolveHighlightProfile(defaultHighlightConfig, profile, folders(child))?.id, 'linux');
  assert.equal(resolveHighlightProfile(defaultHighlightConfig, profile, folders({ ...child, highlight: 'docker' }))?.id, 'docker');
  assert.equal(resolveHighlightProfile(defaultHighlightConfig, { ...profile, highlight: 'cisco' }, folders(child))?.id, 'cisco');
  assert.equal(resolveHighlightProfile(defaultHighlightConfig, profile, folders({ ...child, highlight: 'off' })), undefined);
  assert.equal(resolveHighlightProfile(defaultHighlightConfig, { ...profile, folderId: null }, folders(child))?.id, 'cisco');
  assert.equal(resolveHighlightProfile(defaultHighlightConfig, undefined, folders(child)), undefined);
  assert.equal(resolveHighlightProfile({ ...defaultHighlightConfig, global: 'linux', devices: { switch: 'global' } },
    { ...profile, folderId: null }, folders(child))?.id, 'linux');
  assert.equal(resolveHighlightProfile({ ...defaultHighlightConfig, profiles: defaultHighlightConfig.profiles.map(item =>
    item.id === 'cisco' ? { ...item, enabled: false } : item) }, { ...profile, folderId: null }, folders(child)), undefined);
});

test('v1.1.1 migration, encrypted backup, assignment remapping and deletion preserve credentials and ordering', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'relay-highlights-'));
  const file = join(directory, 'relay.sqlite');
  const folder = { id: randomUUID(), name: 'Switches', parentId: null, color: 'cyan' as const };
  const connection = { ...endpoint(), folderId: folder.id };
  const custom = { id: randomUUID(), name: 'Network', enabled: true, preserveAnsi: true, rules: [rule] };
  const flags: BackupSections = { highlighting: true, connections: true, folders: true, favorites: true, credentials: true,
    snippets: false, settings: false, terminalProfiles: false, workspace: false };
  try {
    const seed = new RelayDatabase(file, codec);
    seed.saveFolder(folder);
    seed.saveProfile({ ...connection, secret: 'saved' });
    const position = seed.profile(connection.id).position;
    seed.close();
    const legacy = new DatabaseSync(file);
    legacy.exec('DROP TABLE highlighting; ALTER TABLE folders DROP COLUMN highlight; PRAGMA user_version=4;');
    legacy.close();
    const migrated = new RelayDatabase(file, codec);
    const config = { ...defaultHighlightConfig, global: custom.id, profiles: [...defaultHighlightConfig.profiles, custom] };
    try {
      assert.deepEqual(migrated.highlighting(), defaultHighlightConfig);
      assert.equal(migrated.secret(connection.id), 'saved');
      assert.equal(migrated.profile(connection.id).position, position);
      migrated.saveHighlighting(config);
      migrated.saveFolder({ ...folder, highlight: custom.id });
      migrated.saveProfile({ ...connection, highlight: custom.id });
      const password = 'controlled backup password';
      const encrypted = await encryptBackup(collectBackup(migrated, flags), password);
      const data = validateBackup(await decryptBackup(encrypted, password));
      const exported = new RelayDatabase(':memory:', codec);
      try {
        importBackup(exported, data, 'replace');
        assert.deepEqual(exported.highlighting(), migrated.highlighting());
        assert.equal(exported.profile(connection.id).highlight, custom.id);
        assert.equal(exported.folders()[0]?.highlight, custom.id);
        assert.equal(exported.secret(connection.id), 'saved');
      } finally { exported.close(); }
      const merged = new RelayDatabase(':memory:', codec);
      try {
        merged.saveHighlighting({ ...config, profiles: [...defaultHighlightConfig.profiles, { ...custom, name: 'Different local profile' }] });
        importBackup(merged, data, 'merge');
        const selected = merged.profile(connection.id).highlight;
        assert.notEqual(selected, custom.id);
        assert.equal(merged.highlighting().profiles.find(item => item.id === selected)?.name, custom.name);
      } finally { merged.close(); }
    } finally { migrated.close(); }

    const reopened = new RelayDatabase(file, codec);
    try {
      assert.equal(reopened.highlighting().global, custom.id);
      reopened.saveHighlighting(defaultHighlightConfig);
      assert.equal(reopened.profile(connection.id).highlight, undefined);
      assert.equal(reopened.folders()[0]?.highlight, undefined);
      assert.equal(reopened.secret(connection.id), 'saved');
      assert.equal(reopened.profile(connection.id).position, position);
    } finally { reopened.close(); }
  } finally { await rm(directory, { recursive: true, force: true }); }
});
