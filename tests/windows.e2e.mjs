import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { spawn as spawnPty } from 'node-pty';
import { _electron as electron } from 'playwright';
import ssh2 from 'ssh2';

const { Server, utils } = ssh2;
const username = 'relay-test';
const password = 'relay-local-ñ-pass!';
const passphrase = 'relay-key-test-secret';
const hostKeys = [utils.generateKeyPairSync('ed25519'), utils.generateKeyPairSync('ed25519')];
const userKey = utils.generateKeyPairSync('ed25519', { passphrase, cipher: 'aes256-ctr' });
const allowedKey = utils.parseKey(userKey.public);
const system = join(process.env.SystemRoot, 'System32');
const root = resolve('.relay-test');
await mkdir(root, { recursive: true });
const directory = await mkdtemp(join(root, 'run-'));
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

function fixture(privateKey, port = 0) {
  const metrics = { attempts: [], channels: 0, executions: 0, resizes: 0 };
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
      if (context.username !== username) { context.reject(['password', 'publickey']); return; }
      if (context.method === 'password') {
        metrics.attempts.push('password');
        if (context.password === password) { context.accept(); return; }
      }
      if (context.method === 'publickey' && allowedKey.type === context.key.algo && allowedKey.getPublicSSH().equals(context.key.data)) {
        if (!context.signature || allowedKey.verify(context.blob, context.signature, context.hashAlgo) === true) {
          if (context.signature) metrics.attempts.push('publickey');
          context.accept(); return;
        }
      }
      context.reject(['password', 'publickey']);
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
      session.on('exec', (acceptChannel, _reject, info) => open(acceptChannel, info.command));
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

const screen = page => page.locator('.terminal-view:not(.terminal-hidden) .xterm-rows');
async function terminalText(page, text, timeout) {
  await until(async () => (await screen(page).textContent().catch(() => ''))?.includes(text), 'Terminal did not render ' + text, timeout);
}
async function terminalCommand(page, text) {
  await page.locator('.terminal-view:not(.terminal-hidden) .xterm-helper-textarea').focus();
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

async function launch() {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    !['ELECTRON_RUN_AS_NODE', 'NO_COLOR'].includes(name.toUpperCase())));
  const app = await electron.launch({ args: ['.', '--relay-data-dir=' + directory], env, timeout: 30000 });
  const page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  await page.getByRole('heading', { name: 'Connections' }).waitFor();
  return { app, page };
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
try {
  remote = await fixture(hostKeys[0].private);
  ({ app: application } = await launch());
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
    await terminalCommand(page, "sleep 30; printf '\\x52EMOTE-CTRL-C\\n'");
    await page.keyboard.press('Control+c');
    await terminalCommand(page, "printf '\\x52EMOTE-AFTER-SIGNAL\\n'");
    await terminalText(page, 'REMOTE-AFTER-SIGNAL');
  }
  const channels = remote.metrics.channels;
  await page.getByRole('button', { name: /^Key host/ }).dblclick();
  await state(page, 'Connected');
  assert.ok(remote.metrics.attempts.includes('publickey'));
  assert.ok(remote.metrics.channels >= channels + 1);
  await page.getByRole('tab', { name: 'Key host', exact: true }).click({ button: 'right' });
  await openMenu(page, 'Rename tab');
  await page.getByLabel('Tab name').fill('Remote key');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('tab', { name: 'Remote key' }).waitFor();
  await page.getByRole('tab', { name: 'Remote key' }).dragTo(page.getByRole('tab', { name: 'Password host', exact: true }));
  const orderedTabs = await page.getByRole('tab').allTextContents();
  assert.ok(orderedTabs.indexOf('Remote key') < orderedTabs.indexOf('Password host'));
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1100, 720));
  await until(() => remote.metrics.resizes > 0, 'Remote PTY did not resize');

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

  await application.close();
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
  await page.screenshot({ path: join(directory, 'verified-window.png') });
} finally {
  try {
    if (application) await application.close();
  } finally {
    if (remote) await remote.close();
  }
}

await new Promise(resolve => process.stdout.write('Windows end-to-end checks passed.\n', resolve));
// Windows ConPTY workers can keep this standalone fixture runner alive after both processes close.
process.exit(0);
