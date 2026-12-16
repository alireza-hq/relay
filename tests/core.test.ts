import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { RelayDatabase } from '../src/main/database';
import { blankTarget, defaults } from '../src/shared/defaults';
import { acceptsPrompt } from '../src/main/askpass';
import { initialCommand, unknownHostPrompt } from '../src/main/ssh';
import { sshExit } from '../src/main/ssh-errors';
import { algorithmOverrides, readEffectiveConfig } from '../src/main/ssh-config';
import { terminalFontStack } from '../src/shared/terminal-font';
import { parseTerminalProfiles } from '../src/main/platform';
import * as schema from '../src/main/schema';

function database() {
  return new RelayDatabase(':memory:', {
    encrypt: text => Buffer.from('cipher:' + text),
    decrypt: text => Buffer.from(text).toString().slice('cipher:'.length),
  });
}

test('deleting a folder rehomes its direct children and profile records', () => {
  const db = database();
  try {
    const parent = db.saveFolder({ id: randomUUID(), name: 'Parent', parentId: null });
    const child = db.saveFolder({ id: randomUUID(), name: 'Child', parentId: parent.id });
    const leaf = db.saveFolder({ id: randomUUID(), name: 'Leaf', parentId: child.id });
    assert.throws(() => db.saveFolder({ ...parent, parentId: leaf.id }), /cannot be moved/);
    const profile = db.saveProfile({ ...blankTarget, id: randomUUID(), host: '127.0.0.1', username: 'test',
      folderId: child.id, favorite: false, notes: 'Sample' });
    db.deleteFolder(child.id);
    assert.equal(db.profile(profile.id).folderId, parent.id);
    assert.equal(db.folders().find(folder => folder.id === leaf.id)?.parentId, parent.id);
    assert.equal(db.profile(profile.id).name, '127.0.0.1');
  } finally { db.close(); }
});

test('profile credentials persist only within the same connection identity', () => {
  const db = database();
  try {
    const profile = db.saveProfile({ ...blankTarget, id: randomUUID(), host: '127.0.0.1', username: 'test',
      folderId: null, favorite: false, notes: '', auth: 'password', secret: 'example' });
    assert.equal(profile.hasSecret, true);
    assert.equal('secret' in profile, false);
    const duplicate = db.duplicateProfile(profile.id);
    assert.equal(db.secret(duplicate.id), 'example');
    const { hasSecret: _, ...input } = profile;
    db.saveProfile({ ...input, name: 'Another name' });
    assert.equal(db.secret(profile.id), 'example');
    db.saveProfile({ ...input, host: 'different.example' });
    assert.equal(db.secret(profile.id), undefined);
    db.saveProfile({ ...input, secret: '' });
    assert.equal(db.profile(profile.id).hasSecret, false);
  } finally { db.close(); }
});

test('host pins are scoped to a port and cannot be overwritten by a concurrent approval', () => {
  const db = database();
  try {
    db.rememberHost('127.0.0.1', 22, { type: 'ssh-ed25519', key: 'YWJj' });
    db.rememberHost('127.0.0.1', 22, { type: 'ssh-ed25519', key: 'ZGVm' });
    db.rememberHost('127.0.0.1', 2222, { type: 'ssh-ed25519', key: 'ZGVm' });
    assert.equal(db.hostKey('127.0.0.1', 22)?.key, 'YWJj');
    assert.equal(db.hostKey('127.0.0.1', 2222)?.key, 'ZGVm');
    assert.match(db.hostKeys()[0]?.fingerprint ?? '', /^SHA256:/);
    db.forgetHost('127.0.0.1', 22);
    assert.equal(db.hostKey('127.0.0.1', 22), undefined);
  } finally { db.close(); }
});

test('askpass accepts only the expected local prompt and authentication method', () => {
  const target = { ...blankTarget, host: '127.0.0.1', username: 'tester', auth: 'password' as const };
  assert.equal(acceptsPrompt(target, "tester@127.0.0.1's password: "), true);
  assert.equal(acceptsPrompt(target, "tester@relay-pinned-host's password: "), true);
  assert.equal(acceptsPrompt(target, "other@127.0.0.1's password: "), false);
  assert.equal(acceptsPrompt(target, 'Password: '), false);
  const key = { ...target, auth: 'key' as const, keyPath: 'C:\\User Files\\id_ed25519' };
  assert.equal(acceptsPrompt(key, "Enter passphrase for key 'C:/User Files/id_ed25519': "), true);
  assert.equal(acceptsPrompt(key, "Enter passphrase for key 'C:/different': "), false);
});

test('input validation blocks options in host or user and invalid PTY sizes', () => {
  for (const host of ['-oProxyCommand=foo', 'example.com new', 'https://example.com', 'foo%example.com']) {
    assert.equal(schema.host.safeParse(host).success, false);
  }
  assert.equal(schema.host.parse('FAKE.example.'), 'fake.example.');
  assert.equal(schema.host.parse('2001:db8::1'), '2001:db8::1');
  assert.equal(schema.cols.safeParse(1001).success, false);
  assert.equal(schema.rows.safeParse(0).success, false);
  assert.equal(schema.settings.parse(defaults).scheme.colors.length, 16);
});

test('Windows Terminal import resolves JSONC defaults, profile overrides, and sizing', () => {
  const results = parseTerminalProfiles(`{
    // Cascadia is configured in Windows Terminal's point units.
    "defaultProfile": "main",
    "profiles": {
      "defaults": { "font": { "face": "CaskaydiaCove Nerd Font Mono", "size": 12 }, "cursorShape": "underscore", "opacity": 80 },
      "list": [{"guid":"other","name":"Other"}, {"guid":"main","name":"PowerShell","font":{"size":10.5},"background":"#1a1b26"}],
    },
  }`, 'Test');
  assert.equal(results[0]?.name, 'PowerShell · Test');
  assert.equal(results[0]?.settings.fontSize, 14);
  assert.equal(results[0]?.settings.fontFamily, defaults.fontFamily);
  assert.equal(results[0]?.settings.cursor, 'underline');
  assert.equal(results[0]?.settings.opacity, 80);
  assert.equal(results[0]?.settings.scheme?.background, '#1a1b26');
  assert.equal(results[1]?.settings.fontSize, 16);
});

test('initial SSH command preserves spaces and quotes in remote directories', () => {
  assert.equal(initialCommand(blankTarget), undefined);
  const command = initialCommand({ initialDirectory: "~/a'b", initialCommand: 'printf ok' });
  assert.match(command ?? '', /^sh -c '/);
  assert.match(command ?? '', /printf ok/);
  assert.match(command ?? '', /\$HOME/);
});

test('SSH compatibility uses opt-in native overrides and rejects injected config directives', () => {
  assert.deepEqual(algorithmOverrides(undefined), []);
  assert.deepEqual(algorithmOverrides({ mode: 'modern' }), []);
  assert.deepEqual(algorithmOverrides({ mode: 'cisco' }), [
    '-o', 'KexAlgorithms=+diffie-hellman-group14-sha1', '-o', 'HostKeyAlgorithms=+ssh-rsa', '-o', 'MACs=+hmac-sha1',
  ]);
  assert.deepEqual(algorithmOverrides({ mode: 'custom', mac: '-hmac-sha*' }), ['-o', 'MACs=-hmac-sha*']);
  const quick = {
    id: '36ab97af-c958-4630-b523-1499c68a7502', cols: 80, rows: 24, test: false,
    request: { kind: 'quick', target: { ...blankTarget, host: 'fixture', username: '', compatibility: { mode: 'custom', kex: '+diffie-hellman-group14-sha1' } } },
  };
  assert.ok(schema.start.safeParse(quick).success);
  quick.request.target.compatibility.kex += '\nStrictHostKeyChecking no';
  assert.equal(schema.start.safeParse(quick).success, false);
  const output = readEffectiveConfig('hostname fixture\r\nuser example\r\nmacs hmac-sha2-256,hmac-sha1\r\n');
  assert.equal(output.get('macs'), 'hmac-sha2-256,hmac-sha1');
});

test('Windows Terminal font faces remain individual ordered fallbacks', () => {
  const stack = terminalFontStack('Cascadia Mono NF, Cascadia Code NF');
  assert.ok(stack.startsWith('"Cascadia Mono NF", "Cascadia Code NF", "Relay Nerd Symbols"'));
  assert.equal(stack.match(/Cascadia Mono NF/g)?.length, 1);
  assert.ok(stack.endsWith('monospace'));
  assert.ok(terminalFontStack('Custom Font').startsWith('"Custom Font", '));
});

test('only a native new-host fingerprint prompt for the intended endpoint can be approved', () => {
  const target = { host: '127.0.0.1', port: 43210 };
  const fingerprint = 'SHA256:' + 'A'.repeat(43);
  const prompt = "The authenticity of host '[127.0.0.1]:43210 ([127.0.0.1]:43210)' can't be established.\n"
    + 'ED25519 key fingerprint is ' + fingerprint + '.\nThis key is not known by any other names.\n'
    + 'Are you sure you want to continue connecting (yes/no/[fingerprint])? ';
  assert.deepEqual(unknownHostPrompt(prompt, 'confirm', target), { ...target, type: 'ED25519', fingerprint });
  assert.deepEqual(unknownHostPrompt(prompt, '', target), { ...target, type: 'ED25519', fingerprint });
  assert.equal(unknownHostPrompt(prompt, 'none', target), undefined);
  assert.equal(unknownHostPrompt(prompt.replace('43210', '43211'), 'confirm', target), undefined);
  assert.equal(unknownHostPrompt(prompt.replace('established.', 'established\nbut keys of different type are already known for this host.'), 'confirm', target), undefined);
  assert.equal(unknownHostPrompt("test@127.0.0.1's password: ", '', target), undefined);
});

test('OpenSSH diagnostics distinguish the keyscan KEX error from host-key, network and auth failures', () => {
  const reported = '# 127.0.0.1:48239 SSH-2.0-OpenSSH_8.9p1 Ubuntu-3ubuntu0.18\n'
    + 'choose_kex: unsupported KEX method sntrup761x25519-sha512@openssh.com';
  assert.equal(sshExit(reported, 255, false).code, 'key_exchange');
  assert.equal(sshExit('Unable to negotiate: no matching key exchange method found', 255, false).code, 'key_exchange');
  assert.equal(sshExit('Unable to negotiate: no matching host key type found', 255, false).code, 'host_key_algorithm');
  assert.equal(sshExit('WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!\nHost key verification failed.', 255, false).code, 'host_key');
  assert.equal(sshExit('ssh: connect to host server port 22: Connection refused', 255, false).code, 'network');
  assert.equal(sshExit('user@127.0.0.1: Permission denied (publickey,password).', 255, false).code, 'authentication');
});
