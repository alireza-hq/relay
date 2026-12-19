import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { spawn as spawnPty } from 'node-pty';
import { _electron as electron } from 'playwright';
import ssh2 from 'ssh2';

const { Server, utils } = ssh2;
const username = 'relay-test';
const password = 'relay-local-ñ-pass!';
const passphrase = 'relay-key-test-secret';
function fixtureKey(options) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const key = utils.generateKeyPairSync('ed25519', options);
    if (!(utils.parseKey(key.private, options?.passphrase) instanceof Error)) return key;
  }
  throw new Error('The SSH fixture could not generate a readable OpenSSH key.');
}
const hostKeys = [fixtureKey(), fixtureKey()];
const userKey = fixtureKey({ passphrase, cipher: 'aes256-ctr' });
const allowedKey = utils.parseKey(userKey.public);
const system = join(process.env.SystemRoot, 'System32');
const root = resolve('.relay-test');
await mkdir(root, { recursive: true });
const directory = await mkdtemp(join(root, 'run-'));
const knownHostsFile = join(directory, 'fixture_known_hosts');
await writeFile(knownHostsFile, '');
const keyFile = join(directory, 'protected private key');
await writeFile(keyFile, userKey.private);
const identity = execFileSync(join(system, 'whoami.exe'), ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8' });
const userSid = identity.match(/S-1-[\d-]+/)?.[0];
assert.ok(userSid, 'The fixture could not detect the current Windows user SID');
execFileSync(join(system, 'icacls.exe'), [keyFile, '/grant:r', '*' + userSid + ':F', '/inheritance:r'], { windowsHide: true });
const wsl = join(system, 'wsl.exe');
const cmd = join(system, 'cmd.exe');
let distro;
try {
  const installed = execFileSync(wsl, ['--list', '--quiet'], { timeout: 5000, windowsHide: true });
  distro = (installed.includes(0) ? installed.toString('utf16le') : installed.toString()).replace(/^\uFEFF/, '')
    .split(/\r?\n/).map(line => line.trim()).find(name => name && !name.startsWith('docker-'));
} catch { /* Optional WSL coverage. */ }

function fixture(privateKey, port = 0, equipment = false) {
  const metrics = { attempts: [], channels: 0, executions: 0, resizes: 0, interrupts: 0, pages: 0 };
  const methods = equipment ? ['password', 'keyboard-interactive'] : ['password', 'publickey'];
  const clients = new Set();
  const terminals = new Set();
  const stop = terminal => {
    if (!terminals.delete(terminal)) return;
    try { terminal.kill(); } catch { /* The fixture process already exited. */ }
  };
  const server = new Server({ hostKeys: [privateKey] }, client => {
    const clientTerminals = new Set();
    clients.add(client);
    client.on('close', () => {
      clients.delete(client);
      clientTerminals.forEach(stop);
    });
    client.on('error', () => {});
    client.on('authentication', context => {
      if (context.username !== username) { context.reject(methods); return; }
      if (context.method === 'password') {
        metrics.attempts.push('password');
        if (context.password === password) { context.accept(); return; }
      }
      if (equipment && context.method === 'keyboard-interactive') {
        metrics.attempts.push('keyboard-interactive');
        context.prompt([{ prompt: 'Equipment fixture passcode: ', echo: false }], answers => {
          if (answers[0] === 'fixture-passcode') context.accept();
          else context.reject(methods);
        });
        return;
      }
      if (context.method === 'publickey' && allowedKey.type === context.key.algo && allowedKey.getPublicSSH().equals(context.key.data)) {
        if (!context.signature || allowedKey.verify(context.blob, context.signature, context.hashAlgo) === true) {
          if (context.signature) metrics.attempts.push('publickey');
          context.accept(); return;
        }
      }
      context.reject(methods);
    });
    client.on('ready', () => client.on('session', accept => {
      const session = accept();
      let columns = 80;
      let rows = 24;
      let terminal;
      session.on('pty', (acceptPty, _reject, info) => {
        columns = info.cols; rows = info.rows; acceptPty?.();
      });
      session.on('window-change', (acceptChange, _reject, info) => {
        metrics.resizes++;
        if (info.cols && info.rows) terminal?.resize(info.cols, info.rows);
        acceptChange?.();
      });
      const open = (acceptChannel, command) => {
        const channel = acceptChannel();
        metrics.channels++;
        if (command) metrics.executions++;
        if (equipment) {
          let paging = false;
          let input = '';
          channel.write('\x1b[32mEQUIPMENT-CLI\x1b[0m\r\nrouter# ');
          channel.on('data', chunk => {
            for (const byte of chunk) {
              if (byte === 3) {
                metrics.interrupts++;
                input = '';
                paging = false;
                channel.write('^C\r\nrouter# ');
              } else if (paging && byte === 32) {
                paging = false;
                metrics.pages++;
                channel.write('\r\x1b[Kinterface Ethernet2 up\r\nrouter# ');
              } else if (byte === 13 || byte === 10) {
                if (input === 'show interfaces') {
                  paging = true;
                  channel.write('\r\ninterface Ethernet1 up\r\n--More--');
                }
                input = '';
              } else input += String.fromCharCode(byte);
            }
          });
          channel.on('error', () => {});
          return;
        }
        const args = distro ? ['--distribution', distro, '--exec', 'bash', '--noprofile', '--norc',
          ...(command ? ['-c', command] : ['-i'])] : [];
        terminal = spawnPty(distro ? wsl : cmd, args, {
          cols: columns, rows, useConpty: true, useConptyDll: true,
          env: { ...process.env, TERM: 'xterm-256color' },
        });
        const channelTerminal = terminal;
        terminals.add(channelTerminal);
        clientTerminals.add(channelTerminal);
        terminal.onData(data => { if (!channel.destroyed && channel.writable) channel.write(data); });
        terminal.onExit(({ exitCode }) => {
          terminals.delete(channelTerminal);
          clientTerminals.delete(channelTerminal);
          try { channel.exit(exitCode); channel.end(); } catch { /* The SSH client already disconnected. */ }
        });
        channel.on('data', data => terminal.write(data.toString()));
        channel.on('error', () => stop(channelTerminal));
        channel.on('close', () => stop(channelTerminal));
      };
      session.on('shell', acceptChannel => open(acceptChannel));
      session.on('exec', (acceptChannel, reject, info) => {
        if (equipment) { metrics.executions++; reject(); }
        else open(acceptChannel, info.command);
      });
    }));
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve({
      port: server.address().port, metrics,
      drop: () => { clients.forEach(client => client._sock.destroy()); },
      close: () => new Promise(done => {
        terminals.forEach(stop);
        clients.forEach(client => client._sock.destroy());
        server.close(done);
      }),
    }));
  });
}

async function until(callback, description, timeout = 15000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await callback()) return;
    await new Promise(resolve => setTimeout(resolve, 85));
  }
  throw new Error(description);
}

const screen = page => page.locator('.pane-tab:not(.pane-inactive) [data-pane-active="true"] .xterm-rows');
async function terminalText(page, text, timeout) {
  await until(async () => (await screen(page).textContent().catch(() => ''))?.includes(text), 'Terminal did not render ' + text, timeout);
}
async function terminalCommand(page, text) {
  await page.locator('.pane-tab:not(.pane-inactive) [data-pane-active="true"] .xterm-helper-textarea').focus();
  await page.keyboard.insertText(text);
  await page.keyboard.press('Enter');
}
async function state(page, text) {
  await page.locator('.status-bar').getByText(text, { exact: true }).waitFor({ timeout: 16000 }).catch(async error => {
    console.error('Expected state:', text, 'Actual:', await page.locator('.status-bar').textContent());
    console.error('Session banner:', await page.locator('.session-banner').allTextContents());
    throw error;
  });
}
async function openMenu(page, label) { await page.getByRole('menuitem', { name: label, exact: true }).click(); }
async function trust(page, decision = 'Trust and connect') {
  const dialog = page.getByRole('alertdialog', { name: 'Verify SSH host key' });
  await dialog.getByText(/^SHA256:/).waitFor({ timeout: 24000 }).catch(async error => {
    console.error('Host approval missing. Tabs:', await page.getByRole('tab').allTextContents());
    console.error('Host approval missing. Session banner:', await page.locator('.session-banner').allTextContents());
    console.error('Host approval missing. Open dialogs:', await page.locator('dialog[open]').allTextContents());
    console.error('Host approval missing. Status:', await page.locator('.status-bar').textContent());
    throw error;
  });
  await dialog.getByRole('button', { name: decision, exact: true }).click();
}

async function launch(agentPath) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    !['ELECTRON_RUN_AS_NODE', 'NO_COLOR'].includes(name.toUpperCase())));
  if (agentPath) env.SSH_AUTH_SOCK = agentPath;
  const app = await electron.launch({
    args: ['.', '--relay-data-dir=' + directory, '--relay-known-hosts=' + knownHostsFile], env, timeout: 30000,
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  await page.getByRole('heading', { name: 'Connections' }).waitFor();
  assert.equal(await page.evaluate(() => location.origin), 'relay://app');
  return { app, page };
}

async function closeApplication(app) {
  const [page] = app.windows();
  await page?.evaluate(() => window.relay.approveWindowClose()).catch(() => undefined);
  await app.close();
}

async function isolatedAgent() {
  const path = '\\\\.\\pipe\\Relay-test-agent-' + randomUUID();
  const key = utils.parseKey(userKey.private, passphrase);
  const sockets = new Set();
  function uint(value) {
    const bytes = Buffer.alloc(4);
    bytes.writeUInt32BE(value);
    return bytes;
  }
  const field = data => Buffer.concat([uint(data.length), data]);
  function reply(request) {
    if (request[0] === 11) return Buffer.concat([Buffer.from([12]), uint(1), field(key.getPublicSSH()), uint(0)]);
    if (request[0] === 13 && request.length >= 13) {
      const keyLength = request.readUInt32BE(1);
      const offset = 5 + keyLength;
      if (offset + 8 <= request.length && key.getPublicSSH().equals(request.subarray(5, offset))) {
        const end = offset + 4 + request.readUInt32BE(offset);
        if (end + 4 === request.length) {
          const signature = key.sign(request.subarray(offset + 4, end));
          return Buffer.concat([Buffer.from([14]), field(Buffer.concat([field(Buffer.from(key.type)), field(signature)]))]);
        }
      }
    }
    return Buffer.from([request[0] === 27 ? 28 : 5]);
  }
  const server = createServer(socket => {
    sockets.add(socket);
    socket.on('error', () => socket.destroy());
    socket.on('close', () => sockets.delete(socket));
    let pending = Buffer.alloc(0);
    socket.on('data', chunk => {
      pending = Buffer.concat([pending, chunk]);
      if (pending.length > 65536) { socket.destroy(); return; }
      while (pending.length >= 5 && pending.length >= 4 + pending.readUInt32BE(0)) {
        const length = pending.readUInt32BE(0);
        if (!length) { socket.destroy(); return; }
        socket.write(field(reply(pending.subarray(4, 4 + length))));
        pending = pending.subarray(4 + length);
      }
    });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(path, resolve); });
  return { path, close: () => new Promise(resolve => {
    sockets.forEach(socket => socket.destroy());
    server.close(resolve);
  }) };
}

async function verifyAgentAndKnownHosts(page, remote) {
  const salt = randomBytes(20);
  const hostHash = createHmac('sha1', salt).update('[127.0.0.1]:' + remote.port).digest('base64');
  const entry = '|1|' + salt.toString('base64') + '|' + hostHash + ' ' + hostKeys[0].public.trim() + '\n';
  await writeFile(knownHostsFile, entry);
  await page.getByRole('button', { name: /^Quick connect/ }).click();
  const form = page.getByRole('dialog', { name: 'Quick connect' });
  await form.getByLabel('Host', { exact: true }).fill('127.0.0.1');
  await form.getByLabel('Port', { exact: true }).fill(String(remote.port));
  await form.getByLabel('Username', { exact: true }).fill(username);
  await form.getByRole('button', { name: 'Test connection' }).click();
  await form.getByText('SSH authentication succeeded.').waitFor();
  assert.ok(remote.metrics.attempts.includes('publickey'));
  assert.equal(await page.getByRole('alertdialog', { name: 'Verify SSH host key' }).count(), 0);
  assert.equal(await readFile(knownHostsFile, 'utf8'), entry);
  assert.deepEqual(await page.evaluate(async () => (await window.relay.snapshot()).value.hostKeys), []);
  await form.getByRole('button', { name: 'Cancel' }).click();
  await writeFile(knownHostsFile, '');
  remote.metrics.attempts.length = 0;
  console.log('Isolated agent authentication and native hashed known_hosts verification passed.');
}

async function selectedPane(page) {
  return page.locator('.pane-tab:not(.pane-inactive) [data-pane-active="true"]').getAttribute('data-pane-id');
}

async function paletteItem(page, name) {
  await page.keyboard.press('Control+k');
  await page.getByRole('option', { name, exact: true }).click();
}

async function createSnippet(page, name, command, scope) {
  await page.getByRole('button', { name: 'New snippet', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'New snippet', exact: true });
  await form.getByLabel('Name', { exact: true }).fill(name);
  if (scope) await form.getByLabel('Scope', { exact: true }).selectOption({ label: scope });
  await form.getByLabel('Commands', { exact: true }).fill(command);
  await form.getByRole('button', { name: 'Save snippet', exact: true }).click();
  await form.waitFor({ state: 'hidden' });
}

async function verifyProductivity(page, app, remote) {
  const originalTab = page.getByRole('tab', { name: 'Remote key', exact: true });
  await originalTab.click();
  const source = await selectedPane(page);
  await page.keyboard.press('Control+Shift+d');
  const vertical = page.getByRole('dialog', { name: 'Split vertically' });
  await vertical.getByRole('option', { name: /^PowerShell 7/ }).click();
  await state(page, 'Running');
  const local = await selectedPane(page);
  assert.notEqual(local, source);
  await terminalCommand(page, "$RelayPaneProof = ('SPLIT-'+'LOCAL-MARKER'); Write-Output $RelayPaneProof");
  await terminalText(page, 'SPLIT-LOCAL-MARKER');

  await page.getByRole('button', { name: 'Snippets', exact: true }).click();
  const manager = page.getByRole('dialog', { name: 'Command snippets' });
  await createSnippet(page, 'Insert proof', "Write-Output ('RELAY_SNIPPET_' + 'INSERT')");
  await createSnippet(page, 'Multiline proof', "Write-Output ('RELAY_SNIPPET_' + 'LINE1')\nWrite-Output ('RELAY_SNIPPET_' + 'LINE2')");
  await createSnippet(page, 'Server script', 'echo isolated', 'Password host');
  await createSnippet(page, 'Folder script', 'echo folder', 'Testing / SSH targets');
  await manager.getByRole('button', { name: 'Favorite Insert proof' }).click();
  await manager.getByRole('button', { name: 'Show favorite snippets' }).click();
  await manager.getByText('Insert proof', { exact: true }).waitFor();
  assert.equal(await manager.getByText('Multiline proof', { exact: true }).count(), 0);
  await manager.getByRole('button', { name: 'Show favorite snippets' }).click();
  await manager.getByRole('button', { name: 'Duplicate Insert proof' }).click();
  await manager.getByRole('button', { name: 'Edit Insert proof (copy)', exact: true }).click();
  const edit = page.getByRole('dialog', { name: 'Edit snippet', exact: true });
  await edit.getByLabel('Description').fill('Edited in the manager');
  await edit.getByRole('button', { name: 'Save snippet' }).click();
  await manager.getByText('Edited in the manager').waitFor();
  await manager.getByRole('button', { name: 'Delete Insert proof (copy)', exact: true }).click();
  await page.getByRole('alertdialog', { name: 'Delete snippet?' }).getByRole('button', { name: 'Delete snippet' }).click();
  await manager.getByRole('button', { name: 'Close dialog', exact: true }).click();

  await paletteItem(page, /^Insert Insert proof/);
  await terminalText(page, 'RELAY_SNIPPET_');
  assert.ok(!(await screen(page).textContent()).includes('RELAY_SNIPPET_INSERT'));
  await until(() => page.evaluate(() => document.activeElement?.classList.contains('xterm-helper-textarea')), 'Inserting a snippet did not return focus to the terminal.');
  await page.keyboard.press('Enter');
  await terminalText(page, 'RELAY_SNIPPET_INSERT').catch(async reason => {
    console.error('Snippet terminal contents', await screen(page).textContent());
    throw reason;
  });
  await paletteItem(page, /^Execute Multiline proof/);
  const confirmation = page.getByRole('alertdialog', { name: 'Execute multiline snippet?' });
  assert.ok(!(await screen(page).textContent()).includes('RELAY_SNIPPET_LINE2'));
  await confirmation.getByRole('button', { name: 'Execute snippet' }).click();
  await terminalText(page, 'RELAY_SNIPPET_LINE2');

  await page.keyboard.press('Control+Shift+h');
  const horizontal = page.getByRole('dialog', { name: 'Split horizontally' });
  await horizontal.getByRole('option', { name: /^Password host/ }).click();
  await state(page, 'Connected');
  const remotePane = await selectedPane(page);
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await palette.getByRole('option', { name: /^Insert Server script/ }).waitFor();
  await palette.getByRole('option', { name: /^Insert Folder script/ }).waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.pane-tab:not(.pane-inactive) .terminal-pane:not(.pane-inactive)').count(), 3);
  const divider = page.getByRole('separator', { name: 'Resize split' }).filter({ visible: true }).first();
  const initialRatio = await divider.getAttribute('aria-valuenow');
  const bar = await divider.boundingBox();
  const verticalDivider = await divider.getAttribute('aria-orientation') === 'vertical';
  const x = bar.x + bar.width / 2;
  const y = bar.y + bar.height * (verticalDivider ? 0.25 : 0.5);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + (verticalDivider ? 82 : 0), y + (verticalDivider ? 0 : 70), { steps: 8 });
  await page.mouse.up();
  await until(async () => await divider.getAttribute('aria-valuenow') !== initialRatio, 'Divider did not resize the panes.');
  await page.keyboard.press('Control+Shift+m');
  const visiblePanes = page.locator('.pane-tab:not(.pane-inactive) .terminal-pane:not(.pane-inactive)');
  await until(async () => await visiblePanes.count() === 1, 'Maximizing did not hide the other panes.');
  await page.keyboard.press('Control+Shift+m');
  await until(async () => await visiblePanes.count() === 3, 'Restoring did not reveal the other panes.');
  await page.keyboard.press('Control+Shift+ArrowLeft');
  assert.equal(await selectedPane(page), local);
  await terminalCommand(page, 'Write-Output $RelayPaneProof');
  await terminalText(page, 'SPLIT-LOCAL-MARKER');
  await page.keyboard.press('Control+Shift+ArrowRight');
  assert.equal(await selectedPane(page), remotePane);
  await page.keyboard.press('Control+Shift+d');
  await page.getByRole('dialog', { name: 'Split vertically' }).getByRole('option', { name: /^Command Prompt/ }).click();
  await state(page, 'Running');
  assert.equal(await page.locator('.pane-tab:not(.pane-inactive) .terminal-pane:not(.pane-inactive)').count(), 4);
  await page.keyboard.press('Control+Shift+q');
  await page.getByRole('alertdialog', { name: 'Close this pane?' }).getByRole('button', { name: 'Close pane', exact: true }).click();
  assert.equal(await page.locator('.pane-tab:not(.pane-inactive) .terminal-pane:not(.pane-inactive)').count(), 3);
  await page.getByRole('region', { name: 'Password host pane', exact: true }).locator('.pane-toolbar').click();
  assert.equal(await selectedPane(page), remotePane);
  await page.screenshot({ path: join(directory, 'split-workspace.png') });

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  await settings.getByRole('button', { name: 'Shortcuts', exact: true }).click();
  const binding = settings.getByRole('button', { name: 'Set shortcut for Next pane', exact: true });
  await binding.click();
  await page.keyboard.press('Control+Shift+ArrowLeft');
  await settings.getByText(/Conflicting shortcuts/).waitFor();
  assert.equal(await settings.getByRole('button', { name: 'Save settings' }).isDisabled(), true);
  await binding.click();
  await page.keyboard.press('Control+Shift+F8');
  await settings.getByRole('button', { name: 'Save settings' }).click();
  await settings.waitFor({ state: 'hidden' });
  await page.keyboard.press('Control+Shift+F8');
  await until(async () => await selectedPane(page) === source, 'The saved custom shortcut did not select the next pane.');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1130, 720));
  const expectedLayout = await page.evaluate(async () => (await window.relay.snapshot()).value.workspace);
  assert.equal(expectedLayout.activeTab.length > 0, true);

  const archive = join(directory, 'verified.relaybackup');
  const tampered = join(directory, 'tampered.relaybackup');
  const backupPass = 'controlled backup passphrase';
  await app.evaluate(({ dialog }, path) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: path }); }, archive);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settings.getByRole('button', { name: 'Backups', exact: true }).click();
  await settings.getByRole('button', { name: 'Export encrypted backup' }).click();
  const exporter = page.getByRole('dialog', { name: 'Export encrypted backup' });
  await exporter.getByLabel('Saved credentials').check();
  await exporter.getByLabel('Backup password', { exact: true }).fill(backupPass);
  await exporter.getByLabel('Repeat password').fill(backupPass);
  await exporter.getByRole('button', { name: 'Save backup' }).click();
  await exporter.waitFor({ state: 'hidden' });
  const bytes = await readFile(archive);
  assert.equal(bytes.includes(Buffer.from(password)), false);
  assert.equal(bytes.includes(Buffer.from('Multiline proof')), false);
  bytes[bytes.length - 1] ^= 0x80;
  await writeFile(tampered, bytes);
  await settings.getByRole('button', { name: 'Import encrypted backup' }).click();
  const importer = page.getByRole('dialog', { name: 'Import encrypted backup' });
  async function pick(path, suppliedPassword) {
    await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, path);
    await importer.getByLabel('Backup password', { exact: true }).fill(suppliedPassword);
    await importer.getByRole('button', { name: 'Choose backup' }).click();
  }
  await pick(archive, 'incorrect backup password');
  await importer.getByText(/password is incorrect or the backup is damaged/i).waitFor();
  await pick(tampered, backupPass);
  await importer.getByText(/password is incorrect or the backup is damaged/i).waitFor();
  await pick(archive, backupPass);
  await importer.getByText(/duplicates/).first().waitFor();
  const before = remote.metrics.channels;
  const executions = remote.metrics.executions;
  await importer.getByRole('button', { name: 'Replace', exact: true }).click();
  await page.getByRole('alertdialog', { name: 'Replace configuration?' }).getByRole('button', { name: 'Replace included sections' }).click();
  await importer.waitFor({ state: 'hidden' });
  await state(page, 'Disconnected');
  assert.equal(remote.metrics.channels, before);
  assert.deepEqual(await page.evaluate(async () => (await window.relay.snapshot()).value.workspace), expectedLayout);
  assert.equal(await originalTab.getAttribute('aria-selected'), 'true');
  await paletteItem(page, 'Reconnect all saved sessions');
  await state(page, 'Connected');
  await until(() => remote.metrics.channels > before + 1, 'Saved panes were not explicitly reconnected');
  assert.equal(remote.metrics.executions, executions);
  console.log('Nested splits, divider dragging, focus navigation, pane zoom, snippets, shortcut conflicts, encrypted backups, tamper rejection and explicit restore reconnect passed');
}

async function recordProfile(page, port, name, auth, initial = false) {
  await page.getByRole('button', { name: 'New connection', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'New connection' });
  await form.getByLabel('Display name').fill(name);
  await form.getByLabel('Host', { exact: true }).fill('127.0.0.1');
  await form.getByLabel('Port', { exact: true }).fill(String(port));
  await form.getByLabel('Username').fill(username);
  await form.getByLabel('Authentication').selectOption(auth);
  if (auth === 'password') await form.getByLabel('Password', { exact: true }).fill(password);
  else {
    await form.getByLabel('Private-key file').fill(keyFile);
    await form.getByLabel('Key passphrase').fill(passphrase);
  }
  if (initial) {
    await form.getByText('Advanced options').click();
    await form.getByLabel('Initial working directory').fill('/tmp');
    await form.getByLabel('Initial command').fill("printf 'REMOTE-INITIAL\\n'");
  }
  await form.getByRole('button', { name: 'Save connection' }).click();
  await form.waitFor({ state: 'hidden' });
}

let application;
let remote;
let agent;
let equipment;
try {
  remote = await fixture(hostKeys[0].private);
  agent = await isolatedAgent();
  ({ app: application } = await launch(agent.path));
  let page = await application.firstWindow();
  page.on('pageerror', error => console.error('Renderer error:', error.message));
  await state(page, 'Running');
  const glyphFont = await page.evaluate(async () => (await document.fonts.load('14px "Relay Nerd Symbols"', '\ue0b0'))[0]?.status);
  assert.equal(glyphFont, 'loaded');
  const opened = await page.getByRole('tab', { selected: true }).textContent();
  assert.equal(opened.trim(), 'PowerShell 7');
  await terminalCommand(page, "Write-Output ('RELAY-PS-'+'OK'); if ($env:POSH_SESSION_ID -or $env:POSH_THEME) { Write-Output ('RELAY-POSH-'+'LOADED') }; Write-Output(('RELAY-PID=' + $PID))");
  await terminalText(page, 'RELAY-PS-OK');
  await until(async () => /RELAY-PID=\d+/.test(await screen(page).textContent()), 'PowerShell did not report its process ID');
  const localRows = await screen(page).textContent();
  const psPid = Number(/RELAY-PID=(\d+)/.exec(localRows)?.[1]);
  assert.ok(psPid > 0);
  const posh = localRows.includes('RELAY-POSH-LOADED');
  if (process.env.RELAY_EXPECT_OMP === '1') assert.ok(posh, 'PowerShell did not load the expected Oh My Posh configuration');
  console.log('PowerShell profile:', posh ? 'Oh My Posh environment detected' : 'Oh My Posh marker unavailable');
  await page.screenshot({ path: join(directory, 'powershell-window.png') });

  await page.getByRole('button', { name: 'Choose shell' }).click();
  await openMenu(page, 'Windows PowerShell');
  await terminalCommand(page, "Write-Output ('RELAY-WINPS-'+'OK')");
  await terminalText(page, 'RELAY-WINPS-OK');

  await page.getByRole('button', { name: 'Choose shell' }).click();
  await openMenu(page, 'Command Prompt');
  await state(page, 'Running');
  await terminalCommand(page, 'set _RELAY_MARK=RELAY-CMD');
  await terminalCommand(page, 'echo %_RELAY_MARK%-OK');
  await terminalText(page, 'RELAY-CMD-OK');
  const cmdPane = page.locator('.pane-tab:not(.pane-inactive) [data-pane-active="true"] .terminal-canvas');
  await application.evaluate(({ clipboard }) => {
    let fixtureClipboard = 'echo %_RELAY_MARK%-PASTED';
    clipboard.readText = async () => fixtureClipboard;
    clipboard.writeText = async text => { fixtureClipboard = text; };
  });
  await cmdPane.click({ button: 'right' });
  await page.keyboard.press('Enter');
  await terminalText(page, 'RELAY-CMD-PASTED');
  await cmdPane.click({ button: 'right', modifiers: ['Shift'] });
  await openMenu(page, 'Select all');
  await page.keyboard.press('Control+c');
  await until(() => application.evaluate(async ({ clipboard }) => (await clipboard.readText()).includes('RELAY-CMD-PASTED')),
    'Ctrl+C did not copy the selected terminal text');
  console.log('Right-click paste and Ctrl+C selection copy passed.');
  await page.getByRole('button', { name: 'Find in terminal' }).click();
  await page.getByRole('textbox', { name: 'Find in terminal' }).fill('RELAY-CMD-OK');
  await page.getByText('1 / 1').waitFor();
  await page.getByRole('button', { name: 'Close terminal search' }).click();
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1000, 660));
  let before = await page.locator('.terminal-size').textContent();
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 920));
  await until(async () => (await page.locator('.terminal-size').textContent()) !== before, 'Terminal dimensions did not update');
  if (distro) {
    await page.getByRole('button', { name: 'Choose shell' }).click();
    await openMenu(page, distro);
    await terminalCommand(page, "printf '\\x52ELAY-WSL-OK\\n'");
    await terminalText(page, 'RELAY-WSL-OK');
    await terminalCommand(page, 'nano');
    await terminalText(page, 'GNU nano');
    await page.keyboard.press('Control+x');
    await terminalCommand(page, "printf '\\x52ELAY-NANO-EXIT\\n'");
    await terminalText(page, 'RELAY-NANO-EXIT');
    console.log('Local WSL and interactive nano passed');
  }
  await page.getByRole('tab', { name: opened.trim(), exact: true }).click();
  await terminalText(page, 'RELAY-PS-OK');
  await page.getByRole('button', { name: 'Close ' + opened.trim(), exact: true }).click();
  await page.getByRole('alertdialog', { name: 'Close this session?' }).getByRole('button', { name: 'Close session' }).click();
  await until(async () => {
    try { process.kill(psPid, 0); return false; } catch { return true; }
  }, 'Closed PowerShell process was still alive');
  console.log('PowerShell 7/Windows PowerShell/CMD, independent tabs, search, resize, and PTY teardown passed');

  await page.getByRole('button', { name: 'New folder', exact: true }).click();
  await page.getByLabel('Folder name').fill('Testing');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: 'Options for folder Testing' }).click();
  await openMenu(page, 'New subfolder');
  await page.getByLabel('Folder name').fill('Nested');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: 'Options for folder Nested' }).click();
  await openMenu(page, 'Edit folder');
  await page.getByLabel('Folder name').fill('SSH targets');
  await page.getByRole('button', { name: 'Save', exact: true }).click();

  await recordProfile(page, remote.port, 'Password host', 'password', Boolean(distro));
  await recordProfile(page, remote.port, 'Key host', 'key');
  const passwordRow = page.getByRole('button', { name: /^Password host/ });
  await passwordRow.dragTo(page.getByRole('button', { name: 'SSH targets', exact: true }));
  await page.getByRole('button', { name: 'SSH targets', exact: true }).click();
  assert.equal(await passwordRow.count(), 0);
  await page.getByRole('button', { name: 'SSH targets', exact: true }).click();
  await passwordRow.waitFor();
  await page.getByRole('button', { name: 'Options for Password host' }).click();
  await openMenu(page, 'Add to favorites');
  await page.getByRole('button', { name: 'Favorites', exact: true }).click();
  await passwordRow.waitFor();
  assert.equal(await page.getByRole('button', { name: /^Key host/ }).count(), 0);
  await page.getByRole('button', { name: 'Hosts', exact: true }).click();

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await settings.getByRole('button', { name: 'Read Windows Terminal settings' }).click();
  await until(async () => settings.getByLabel('Windows Terminal profile').isVisible()
    .then(async exists => exists || (await settings.getByText(/No Windows Terminal settings file/).isVisible())), 'Windows Terminal inspection did not finish');
  if (await settings.getByLabel('Windows Terminal profile').count()) {
    await settings.getByRole('button', { name: 'Import', exact: true }).click();
    await settings.getByText('Profile imported into this draft.').waitFor();
    console.log('Windows Terminal profile inspected and imported');
  }
  await settings.getByRole('button', { name: 'Connections', exact: true }).click();
  await settings.getByLabel('Automatic reconnect attempts').fill('2');
  await settings.getByRole('button', { name: 'Save settings' }).click();
  await settings.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Choose shell' }).click();
  await openMenu(page, 'PowerShell 7');
  await terminalCommand(page, "Write-Output ('RELAY-IMPORT-'+'OK')");
  await terminalText(page, 'RELAY-IMPORT-OK');
  await page.screenshot({ path: join(directory, 'imported-terminal.png') });

  await verifyAgentAndKnownHosts(page, remote);
  await passwordRow.dblclick();
  await trust(page, 'Reject');
  await state(page, 'Failed');
  assert.equal(remote.metrics.attempts.length, 0);
  await page.getByRole('button', { name: 'Close Password host', exact: true }).click();
  await passwordRow.dblclick();
  await trust(page);
  await state(page, 'Connected');
  assert.ok(remote.metrics.attempts.includes('password'));
  if (distro) {
    await terminalText(page, 'REMOTE-INITIAL');
    await terminalCommand(page, 'pwd');
    await terminalText(page, '/tmp');
    await terminalCommand(page, "printf '\\x52EMOTE-INTERACTIVE\\n'");
    await terminalText(page, 'REMOTE-INTERACTIVE');
    await terminalCommand(page, "printf '\\x52EMOTE-WAITING\\n'; sleep 30");
    await terminalText(page, 'REMOTE-WAITING');
    await page.keyboard.press('Control+c');
    await until(async () => (await screen(page).textContent())?.includes('^C'), 'Remote PTY did not echo Ctrl+C');
    await terminalCommand(page, "printf '\\x52EMOTE-AFTER-SIGNAL\\n'");
    await terminalText(page, 'REMOTE-AFTER-SIGNAL');
  }
  const channels = remote.metrics.channels;
  await page.getByRole('button', { name: /^Key host/ }).dblclick();
  await state(page, 'Connected');
  assert.ok(remote.metrics.attempts.includes('publickey'));
  await until(() => remote.metrics.channels >= channels + 1, 'Authenticated SSH session did not open a shell channel');
  await page.getByRole('tab', { name: 'Key host', exact: true }).click({ button: 'right' });
  await openMenu(page, 'Rename tab');
  await page.getByLabel('Tab name').fill('Remote key');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('tab', { name: 'Remote key' }).waitFor();
  await page.getByRole('tab', { name: 'Remote key' }).dragTo(page.getByRole('tab', { name: 'Password host', exact: true }));
  const orderedTabs = await page.getByRole('tab').allTextContents();
  assert.ok(orderedTabs.indexOf('Remote key') < orderedTabs.indexOf('Password host'));
  await page.getByRole('tab', { name: 'Remote key', exact: true }).click();
  await state(page, 'Connected');
  const remoteSize = await page.locator('.terminal-size').textContent();
  const remoteResizes = remote.metrics.resizes;
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1100, 720));
  await until(async () => (await page.locator('.terminal-size').textContent()) !== remoteSize, 'Remote xterm grid did not resize');
  await until(() => remote.metrics.resizes > remoteResizes, 'Remote PTY did not resize');

  await page.getByRole('button', { name: 'Options for Password host' }).click();
  await openMenu(page, 'Edit connection');
  const edit = page.getByRole('dialog', { name: 'Edit connection' });
  await edit.getByRole('button', { name: 'Test connection' }).click();
  await edit.getByText('SSH authentication succeeded.').waitFor();
  await edit.getByRole('button', { name: 'Cancel' }).click();
  const baseline = remote.metrics.channels;
  const originalExecutions = remote.metrics.executions;
  remote.drop();
  await until(() => remote.metrics.channels >= baseline + 2, 'Automatic reconnect did not restore both SSH sessions', 22000).catch(async error => {
    console.error('Reconnect fixture metrics:', remote.metrics);
    console.error('Reconnect tabs:', await page.locator('.tab-select').evaluateAll(tabs => tabs.map(tab => ({
      name: tab.textContent, state: tab.querySelector('.status-dot')?.className,
    }))));
    console.error('Reconnect banner:', await page.locator('.session-banner').allTextContents());
    throw error;
  });
  assert.equal(remote.metrics.executions, originalExecutions);

  await page.getByRole('button', { name: 'Disconnect session' }).click();
  await state(page, 'Disconnected');
  await page.getByRole('button', { name: 'Reconnect session' }).click();
  await state(page, 'Connected');
  await page.keyboard.press('Control+k');
  await page.getByRole('option', { name: 'Quick connect', exact: true }).click();
  const quick = page.getByRole('dialog', { name: 'Quick connect' });
  await quick.getByLabel('Host', { exact: true }).fill('127.0.0.1');
  await quick.getByLabel('Port', { exact: true }).fill(String(remote.port));
  await quick.getByLabel('Username').fill(username);
  await quick.getByLabel('Authentication').selectOption('password');
  await quick.getByLabel('Password', { exact: true }).fill(password);
  await quick.getByRole('button', { name: 'Connect', exact: true }).click();
  await state(page, 'Connected');
  await page.getByRole('button', { name: 'Close 127.0.0.1', exact: true }).click();
  await page.getByRole('alertdialog', { name: 'Close this session?' }).getByRole('button', { name: 'Close session' }).click();
  console.log('Host approval/rejection, saved Unicode password, encrypted private key, connection testing, concurrent SSH, remote resize, manual and bounded auto reconnect passed');

  await verifyProductivity(page, application, remote);
  await closeApplication(application);
  application = undefined;
  const database = new DatabaseSync(join(directory, 'relay.sqlite'), { readOnly: true });
  try {
    const rows = database.prepare('SELECT data, secret FROM profiles').all();
    assert.equal(rows.length, 2);
    for (const row of rows) {
      assert.ok(row.secret.length > 8);
      assert.equal(Buffer.from(row.secret).includes(Buffer.from(password)), false);
      assert.equal(Buffer.from(row.secret).includes(Buffer.from(passphrase)), false);
      assert.equal(row.data.includes(password) || row.data.includes(passphrase), false);
    }
    const saved = database.prepare('SELECT data FROM settings').get();
    assert.equal(JSON.parse(saved.data).reconnect, 2);
  } finally { database.close(); }

  const originalPort = remote.port;
  await remote.close();
  remote = await fixture(hostKeys[1].private, originalPort);
  ({ app: application, page } = await launch());
  await state(page, 'Disconnected');
  assert.equal(remote.metrics.attempts.length, 0);
  assert.equal(await page.locator('.pane-tab:not(.pane-inactive) .terminal-pane:not(.pane-inactive)').count(), 3);
  await page.getByRole('button', { name: 'SSH targets', exact: true }).waitFor();
  await page.getByRole('button', { name: /^Password host/ }).dblclick();
  await page.getByRole('alert').getByText(/SSH HOST KEY CHANGED/).waitFor();
  assert.equal(remote.metrics.attempts.length, 0);

  await page.getByRole('button', { name: 'Options for folder Testing' }).click();
  await openMenu(page, 'Delete folder');
  await page.getByRole('alertdialog', { name: 'Delete folder?' }).getByRole('button', { name: 'Delete folder' }).click();
  await page.getByRole('button', { name: 'SSH targets', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Options for Key host' }).click();
  await openMenu(page, 'Delete connection');
  await page.getByRole('alertdialog', { name: 'Delete connection?' }).getByRole('button', { name: 'Delete connection' }).click();
  await page.getByRole('button', { name: /^Key host/ }).waitFor({ state: 'hidden' });
  console.log('Nested folders, drag-and-drop, favorites, restart persistence, DPAPI ciphertext, changed-key blocking, and deletion passed');

  equipment = await fixture(hostKeys[0].private, 0, true);
  for (const [label, auth, device] of [['Test router', 'keyboard', 'router'], ['Test switch', 'password', 'switch']]) {
    await page.getByRole('button', { name: 'New connection', exact: true }).click();
    const form = page.getByRole('dialog', { name: 'New connection' });
    await form.getByLabel('Display name').fill(label);
    await form.getByLabel('Device type').selectOption(device);
    await form.getByLabel('Host', { exact: true }).fill('127.0.0.1');
    await form.getByLabel('Port', { exact: true }).fill(String(equipment.port));
    await form.getByLabel('Username').fill(username);
    await form.getByLabel('Authentication').selectOption(auth);
    if (auth === 'password') await form.getByLabel('Password', { exact: true }).fill(password);
    await form.getByRole('button', { name: 'Save connection' }).click();
    await form.waitFor({ state: 'hidden' });
    const connection = page.getByRole('button', { name: new RegExp('^' + label) });
    await connection.locator('svg[data-device="' + device + '"]').waitFor();
    await connection.dblclick();
    if (auth === 'keyboard') {
      await trust(page);
      await terminalText(page, 'Equipment fixture passcode:');
      await terminalCommand(page, 'fixture-passcode');
    }
    await state(page, 'Connected');
    await terminalText(page, 'EQUIPMENT-CLI');
    await terminalText(page, 'router#');
    await terminalCommand(page, 'show interfaces');
    await terminalText(page, '--More--');
    await page.keyboard.press('Space');
    await terminalText(page, 'Ethernet2 up');
    await page.keyboard.press('Control+c');
    await until(() => equipment.metrics.interrupts === (auth === 'keyboard' ? 1 : 2), 'CLI did not receive Ctrl+C');
    await application.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setSize(width, 770), auth === 'keyboard' ? 1040 : 1350);
    await until(() => equipment.metrics.resizes >= (auth === 'keyboard' ? 1 : 2), 'No SSH window-change request received');
  }
  assert.deepEqual(equipment.metrics.attempts, ['keyboard-interactive', 'password']);
  assert.equal(equipment.metrics.pages, 2);
  assert.equal(equipment.metrics.executions, 0);
  console.log('Controlled non-POSIX SSH CLI: native keyboard-interactive and password authentication, ANSI, prompts, pagination, Ctrl+C and resizing passed');

  const folderButton = name => page.getByRole('button', { name, exact: true });
  for (const [name, color] of [['Bench', 'blue'], ['Lab', 'default']]) {
    await page.getByRole('button', { name: 'New folder', exact: true }).click();
    await page.getByLabel('Folder name').fill(name);
    await page.getByLabel('Color').selectOption(color);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await folderButton(name).waitFor();
  }
  await folderButton('Options for folder Lab').click();
  await openMenu(page, 'Folder color…');
  await page.getByRole('dialog', { name: 'Folder color' }).getByLabel('Color').selectOption('purple');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await folderButton('Lab').locator('svg[style*="187, 154, 247"]').waitFor();

  async function drag(source, target, zone, { expand = false, blocked = false } = {}) {
    await source.scrollIntoViewIfNeeded();
    await target.scrollIntoViewIfNeeded();
    const from = await source.boundingBox();
    const to = await target.boundingBox();
    assert.ok(from && to);
    const x = to.x + to.width / 2;
    const y = to.y + to.height * (zone === 'before' ? 0.1 : zone === 'after' ? 0.9 : 0.5);
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    try {
      await page.mouse.move(x, y, { steps: 8 });
      await page.mouse.move(x, y);
      if (blocked) {
        await page.waitForTimeout(650);
        assert.equal(await target.locator('..').getAttribute('data-drop'), null);
      } else {
        await until(() => target.locator('..').getAttribute('data-drop').then(value => value === zone), 'Missing ' + zone + ' insertion indicator');
      }
      if (expand) await until(() => target.getAttribute('aria-expanded').then(value => value === 'true'), 'Folder did not expand while dragging');
    } finally { await page.mouse.up(); }
  }
  const row = label => page.getByRole('button', { name: new RegExp('^' + label) });
  const libraryOrder = () => page.locator('.host-tree .host-name, .host-tree .folder-main > span').evaluateAll(elements =>
    elements.map(element => element.firstChild?.textContent));
  const comesBefore = (order, a, b) => order.indexOf(a) >= 0 && order.indexOf(a) < order.indexOf(b);
  await drag(folderButton('Lab'), folderButton('Bench'), 'before');
  await until(() => libraryOrder().then(order => comesBefore(order, 'Lab', 'Bench')), 'Root folder order did not save');
  await folderButton('Bench').click();
  await drag(folderButton('Lab'), folderButton('Bench'), 'inside', { expand: true });
  await until(() => page.evaluate(async () => {
    const snapshot = (await window.relay.snapshot()).value;
    return snapshot.folders.find(folder => folder.name === 'Lab')?.parentId === snapshot.folders.find(folder => folder.name === 'Bench')?.id;
  }), 'Folder nesting did not save');
  await drag(row('Test router'), folderButton('Lab'), 'inside');
  await drag(row('Test switch'), folderButton('Lab'), 'inside');
  await drag(row('Test switch'), row('Test router'), 'before');
  await until(() => libraryOrder().then(order => comesBefore(order, 'Test switch', 'Test router')), 'Server reorder did not save');
  await drag(folderButton('Bench'), folderButton('Lab'), 'inside', { blocked: true });
  await page.getByRole('button', { name: 'Connection order: manual' }).click();
  await openMenu(page, 'Alphabetical order');
  await until(() => libraryOrder().then(order => comesBefore(order, 'Test router', 'Test switch')), 'Alphabetical ordering was not applied');
  await page.getByRole('button', { name: 'Connection order: alphabetical' }).click();
  await openMenu(page, 'Manual order');
  await until(() => libraryOrder().then(order => comesBefore(order, 'Test switch', 'Test router')), 'Manual ordering was not restored');

  const serialPort = process.env.RELAY_SERIAL_TEST_PORT;
  await page.getByRole('button', { name: 'New connection', exact: true }).click();
  const serialForm = page.getByRole('dialog', { name: 'New connection' });
  await serialForm.getByLabel('Display name').fill('Test serial console');
  await serialForm.getByLabel('Connection type').selectOption('serial');
  assert.equal(await serialForm.getByLabel('Baud rate').inputValue(), '9600');
  assert.equal(await serialForm.getByLabel('Data bits').inputValue(), '8');
  if (serialPort) await serialForm.locator('#relay-com-ports option[value="' + serialPort + '"]').waitFor({ state: 'attached' });
  await serialForm.getByLabel('COM port').fill(serialPort ?? 'COM9900');
  await serialForm.getByRole('button', { name: 'Save connection' }).click();
  await serialForm.waitFor({ state: 'hidden' });
  await row('Test serial console').dblclick();
  await state(page, serialPort ? 'Connected' : 'Failed');
  if (serialPort) {
    await page.getByRole('button', { name: 'Disconnect session', exact: true }).click();
    await state(page, 'Disconnected');
  } else {
    await page.getByRole('alert').getByText(/COM9900.*unavailable/).waitFor();
  }
  await page.getByRole('button', { name: 'Split vertically', exact: true }).click();
  const split = page.getByRole('dialog', { name: 'Split vertically' });
  await split.getByRole('option', { name: /^Test serial console/ }).click();
  await state(page, serialPort ? 'Connected' : 'Failed');
  assert.equal(await page.locator('.pane-tab:not(.pane-inactive) .terminal-pane:not(.pane-inactive)').count(), 2);
  console.log(serialPort ? 'Native Windows COM port enumerated, opened, disconnected, and reopened in a split; no bytes sent.'
    : 'Native Windows COM enumeration, saved serial profile and unavailable-port errors in tabs and splits passed.');
  await page.screenshot({ path: join(directory, 'verified-window.png') });
  await closeApplication(application);
  application = undefined;
  ({ app: application, page } = await launch());
  await state(page, 'Disconnected');
  assert.ok(comesBefore(await libraryOrder(), 'Test switch', 'Test router'));
  await folderButton('Lab').locator('svg[style*="187, 154, 247"]').waitFor();
  await row('Test serial console').waitFor();
  console.log('Insertion, root ordering, nesting, drag-hover expansion, folder colors, sort modes, and serial layout persistence passed.');
} finally {
  try {
    if (application) await closeApplication(application);
  } finally {
    try { if (equipment) await equipment.close(); if (remote) await remote.close(); }
    finally { if (agent) await agent.close(); }
  }
}

await new Promise(resolve => process.stdout.write('Windows end-to-end checks passed.\n', resolve));
// Windows ConPTY workers can keep this standalone fixture runner alive after both processes close.
process.exit(0);
