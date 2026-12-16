import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { _electron as electron } from 'playwright';
import ssh2 from 'ssh2';

const root = resolve('.relay-test');
await mkdir(root, { recursive: true });
const dir = await mkdtemp(join(root, 'legacy-cisco-'));
const knownHosts = join(dir, 'known_hosts');
const config = join(dir, 'ssh_config');
await writeFile(knownHosts, '');
const include = join(dir, 'legacy-options');
await writeFile(config, 'Include "' + include.replaceAll('\\', '/') + '"\n');
await writeFile(include, [
  'Host relay-cisco-fixture',
  '  HostName 127.0.0.1',
  '  User legacy-fixture',
  '  KexAlgorithms +diffie-hellman-group14-sha1',
  '  HostKeyAlgorithms +ssh-rsa',
  '  MACs +hmac-sha1',
  '  StrictHostKeyChecking no',
  '  UserKnownHostsFile none',
].join('\n') + '\n');
const system = join(process.env.SystemRoot, 'System32');
const identity = execFileSync(join(system, 'whoami.exe'), ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8' });
const userSid = identity.match(/S-1-[\d-]+/)?.[0];
assert.ok(userSid);
for (const path of [include, config]) {
  execFileSync(join(system, 'icacls.exe'), [path, '/grant:r', '*' + userSid + ':F', '/inheritance:r'], { windowsHide: true });
}

const password = 'legacy-local-fixture-pass';
const required = { kex: 'diffie-hellman-group14-sha1', serverHostKey: 'ssh-rsa', mac: 'hmac-sha1' };
async function fixture(port = 0) {
  const { private: key } = ssh2.utils.generateKeyPairSync('rsa', { bits: 2048 });
  const connections = new Set();
  const handshakes = [];
  let passwords = 0;
  const server = new ssh2.Server({
    hostKeys: [key], algorithms: { kex: [required.kex], serverHostKey: [required.serverHostKey], cipher: ['aes128-ctr'], hmac: [required.mac] },
  }, client => {
    connections.add(client);
    client.on('close', () => connections.delete(client));
    client.on('error', () => {});
    client.on('handshake', details => handshakes.push(details));
    client.on('authentication', context => {
      if (context.method === 'password') {
        passwords++;
        if (context.username === 'legacy-fixture' && context.password === password) { context.accept(); return; }
      }
      context.reject(['password']);
    });
    client.on('ready', () => client.on('session', accept => {
      const session = accept();
      session.on('pty', reply => reply?.());
      session.on('shell', reply => {
        const channel = reply();
        channel.write('Legacy fixture console\r\n');
        channel.on('error', () => {});
      });
    }));
  });
  await new Promise((done, fail) => { server.once('error', fail); server.listen(port, '127.0.0.1', done); });
  return {
    port: server.address().port, handshakes, passwords: () => passwords,
    close: () => new Promise(done => { connections.forEach(client => client._sock.destroy()); server.close(done); }),
  };
}

let server = await fixture();
let app;
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
  !['ELECTRON_RUN_AS_NODE', 'NO_COLOR'].includes(name.toUpperCase())));
const launch = () => electron.launch({ args: ['.', '--relay-data-dir=' + dir, '--relay-known-hosts=' + knownHosts, '--relay-ssh-config=' + config], env });
try {
  app = await launch();
  const page = await app.firstWindow();
  page.setDefaultTimeout(16000);
  const approvals = page.getByRole('alertdialog', { name: 'Verify SSH host key' });
  const banner = page.locator('.session-banner');
  const status = page.locator('.status-bar');
  const profile = name => page.getByRole('button', { name: new RegExp('^' + name + ' ') });
  const preset = [
    ['KEX algorithms', '+diffie-hellman-group14-sha1'],
    ['Host key algorithms', '+ssh-rsa'],
    ['MAC algorithms', '+hmac-sha1'],
  ];
  async function edit(name, hostname, mode) {
    await page.getByRole('button', { name: 'New connection', exact: true }).click();
    const form = page.getByRole('dialog', { name: 'New connection' });
    await form.getByLabel('Display name').fill(name);
    await form.getByLabel('Host', { exact: true }).fill(hostname);
    await form.getByLabel('Port', { exact: true }).fill(String(server.port));
    if (hostname === '127.0.0.1') await form.getByLabel('Username').fill('legacy-fixture');
    await form.getByLabel('Authentication').selectOption('password');
    await form.getByLabel('Password', { exact: true }).fill(password);
    if (mode) {
      await form.getByText('Advanced options').click();
      await form.getByLabel('SSH compatibility').selectOption(mode);
      if (mode === 'custom') for (const [label, value] of preset) await form.getByLabel(label).fill(value);
    }
    return form;
  }
  async function save(form) {
    await form.getByRole('button', { name: 'Save connection' }).click();
    await form.waitFor({ state: 'hidden' });
  }

  const inherited = await edit('Inherited config', 'relay-cisco-fixture');
  await inherited.getByRole('button', { name: 'Test connection' }).click();
  await approvals.getByText(/^SHA256:/).waitFor().catch(async error => {
    console.error(await inherited.locator('.form-feedback').allTextContents());
    throw error;
  });
  assert.equal(server.passwords(), 0);
  await approvals.getByRole('button', { name: 'Trust and connect' }).click();
  await inherited.getByText('SSH authentication succeeded.').waitFor();
  assert.equal(server.passwords(), 1);
  await save(inherited);
  await profile('Inherited config').dblclick();
  await status.getByText('Connected', { exact: true }).waitFor();
  await page.getByText('Legacy fixture console', { exact: true }).waitFor();

  for (const [name, hostname, mode] of [
    ['Unlisted endpoint', '127.0.0.1', undefined], ['Modern only', 'relay-cisco-fixture', 'modern'],
  ]) {
    await save(await edit(name, hostname, mode));
    await profile(name).dblclick();
    await banner.getByText(/key exchange|matching.*method/i).waitFor();
    assert.equal(server.passwords(), 2);
  }
  for (const [name, mode] of [['Cisco preset', 'cisco'], ['Separate custom', 'custom']]) {
    const form = await edit(name, '127.0.0.1', mode);
    await form.getByRole('button', { name: 'Test connection' }).click();
    await form.getByText('SSH authentication succeeded.').waitFor();
    await save(form);
    await profile(name).dblclick();
    await status.getByText('Connected', { exact: true }).waitFor();
  }
  assert.equal(server.passwords(), 6);
  assert.equal(server.handshakes.length, 7);
  for (const handshake of server.handshakes) {
    assert.equal(handshake.kex, required.kex);
    assert.equal(handshake.serverHostKey, required.serverHostKey);
    assert.equal(handshake.cs.mac, required.mac);
    assert.equal(handshake.sc.mac, required.mac);
  }
  const port = server.port;
  await app.close();
  app = undefined;
  await server.close();
  server = await fixture(port);
  app = await launch();
  const restarted = await app.firstWindow();
  await restarted.getByRole('button', { name: /^Cisco preset / }).dblclick();
  await restarted.locator('.session-banner').getByText(/SSH HOST KEY CHANGED/).waitFor();
  assert.equal(server.passwords(), 0);
  console.log('Legacy Cisco fixture negotiated group14-sha1, ssh-rsa and hmac-sha1. Native config Include/User/HostName, test and terminal parity, profile scope, explicit approval, and changed-key blocking passed.');
} finally {
  await app?.close();
  await server.close();
}
