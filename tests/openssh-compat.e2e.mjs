import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { _electron as electron } from 'playwright';
import ssh2 from 'ssh2';

// Use a disposable loopback OpenSSH 8.9p1 server with an ED25519 host key, test user and password.
const [portText, publicKeyFile, username] = process.argv.slice(2);
const port = Number(portText);
const password = process.env.RELAY_SSH_FIXTURE_PASSWORD;
assert.ok(Number.isInteger(port) && port > 1024 && port <= 65535 && publicKeyFile && username && password,
  'Usage: node tests/openssh-compat.e2e.mjs <loopback-port> <host-public-key-file> <test-user> with RELAY_SSH_FIXTURE_PASSWORD');
const openssh = join(process.env.SystemRoot, 'System32', 'OpenSSH');
const scan = spawnSync(join(openssh, 'ssh-keyscan.exe'), ['-T', '3', '-t', 'ed25519', '-p', portText, '127.0.0.1'],
  { encoding: 'utf8', windowsHide: true, timeout: 5000 });
assert.notEqual(scan.status, 0);
assert.match(scan.stderr, /OpenSSH_8\.9p1/);
assert.match(scan.stderr, /choose_kex: unsupported KEX method sntrup761x25519-sha512@openssh\.com/);
assert.equal(scan.stdout.trim(), '');
console.log('Reproduced the Windows keyscan KEX failure against OpenSSH 8.9p1.');

const [type, key] = (await readFile(publicKeyFile, 'utf8')).trim().split(/\s+/);
assert.equal(type, 'ssh-ed25519');
const expected = 'SHA256:' + createHash('sha256').update(Buffer.from(key, 'base64')).digest('base64').replace(/=+$/, '');
const root = resolve('.relay-test');
await mkdir(root, { recursive: true });
const folder = await mkdtemp(join(root, 'openssh-compat-'));
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
delete env.RELAY_SSH_FIXTURE_PASSWORD;
const salt = randomBytes(20);
const hash = createHmac('sha1', salt).update('[127.0.0.1]:' + port).digest('base64');
const hashedHost = '|1|' + salt.toString('base64') + '|' + hash;

async function fixture(label, contents) {
  const data = await mkdtemp(join(folder, label + '-'));
  const knownHosts = join(data, 'known_hosts');
  await writeFile(knownHosts, contents);
  const app = await electron.launch({
    args: ['.', '--relay-data-dir=' + data, '--relay-known-hosts=' + knownHosts], env, timeout: 30000,
  });
  const page = await app.firstWindow();
  try {
    await page.getByRole('button', { name: /^Quick connect/ }).click();
    const form = page.getByRole('dialog', { name: 'Quick connect' });
    await form.getByLabel('Host', { exact: true }).fill('127.0.0.1');
    await form.getByLabel('Port', { exact: true }).fill(portText);
    await form.getByLabel('Username', { exact: true }).fill(username);
    await form.getByLabel('Authentication').selectOption('password');
    await form.getByLabel('Password', { exact: true }).fill(password);
    await form.getByRole('button', { name: 'Test connection' }).click();
    const approval = page.getByRole('alertdialog', { name: 'Verify SSH host key' });
    if (label === 'unknown') {
      await approval.getByText(expected, { exact: true }).waitFor({ timeout: 15000 });
      await approval.getByRole('button', { name: 'Trust and connect' }).click();
    }
    await form.getByText(label === 'changed' ? /SSH HOST KEY CHANGED/ : 'SSH authentication succeeded.').waitFor({ timeout: 20000 });
    assert.equal(await approval.count(), 0);
    assert.equal(await readFile(knownHosts, 'utf8'), contents);
    const pins = await page.evaluate(async () => (await window.relay.snapshot()).value.hostKeys);
    assert.equal(pins.length, label === 'unknown' ? 1 : 0);
    if (label === 'unknown') assert.equal(pins[0].fingerprint, expected);
    console.log('OpenSSH 8.9p1:', label, 'host-key test passed.');
  } finally { await app.close(); }
}

await fixture('unknown', '');
await fixture('trusted', hashedHost + ' ' + type + ' ' + key + '\n');
const other = ssh2.utils.generateKeyPairSync('ed25519').public;
const [otherType, otherKey] = other.trim().split(/\s+/);
await fixture('changed', hashedHost + ' ' + otherType + ' ' + otherKey + '\n');
