import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { _electron as electron } from 'playwright';

const root = resolve('.relay-test');
await mkdir(root, { recursive: true });
const folder = await mkdtemp(join(root, 'shutdown-'));
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const launch = () => electron.launch({ args: ['.', '--relay-data-dir=' + folder], env, timeout: 30000 });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
function alive(pid) { try { process.kill(pid, 0); return true; } catch { return false; } }
function processDetails(mainPid, shellPid) {
  const ps = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return execFileSync(ps, ['-NoProfile', '-NonInteractive', '-Command',
    "Get-CimInstance Win32_Process -Filter 'ParentProcessId=" + mainPid + " OR ProcessId=" + shellPid + " OR ProcessId=" + mainPid +
    "' | Select-Object Name,ProcessId,ParentProcessId | ConvertTo-Json -Compress"], { encoding: 'utf8', windowsHide: true }).trim();
}

let app = await launch();
try {
  let page = await app.firstWindow();
  await page.locator('.status-bar').getByText('Running', { exact: true }).waitFor();
  await page.keyboard.insertText("Write-Output (('RELAY'+'-ABRUPT-PID=') + $PID)");
  await page.keyboard.press('Enter');
  const pidText = await page.locator('.xterm-rows').getByText(/^RELAY-ABRUPT-PID=\d+$/).textContent();
  const shellPid = Number(pidText.split('=').at(-1));
  assert.ok(alive(shellPid));
  await app.evaluate(({ BrowserWindow, screen }) => {
    const rect = screen.getPrimaryDisplay().workArea;
    BrowserWindow.getAllWindows()[0].setBounds({ x: rect.x + 30, y: rect.y + 35, width: 1060, height: 660 });
  });
  await sleep(350);
  const oldBounds = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds());
  const oldLayout = await page.evaluate(async () => (await window.relay.snapshot()).value.workspace);
  assert.ok(oldLayout.tabs.length);
  const mainPid = await app.evaluate(() => process.pid);
  if (process.env.RELAY_TRACE_SHUTDOWN) console.log('Before shutdown', processDetails(mainPid, shellPid));
  process.kill(mainPid, 'SIGKILL');
  app = undefined;
  const deadline = Date.now() + 7000;
  while ((alive(mainPid) || alive(shellPid)) && Date.now() < deadline) await sleep(100);
  assert.equal(alive(mainPid), false, 'The fixture must terminate Electron main');
  assert.equal(alive(shellPid), false, 'PowerShell must stop after abrupt Electron termination. ' + processDetails(mainPid, shellPid));

  const db = new DatabaseSync(join(folder, 'relay.sqlite'), { readOnly: true });
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  db.close();
  app = await launch();
  page = await app.firstWindow();
  await page.locator('.status-bar').getByText('Disconnected', { exact: true }).waitFor();
  assert.equal(await page.locator('.xterm').count(), 0);
  assert.deepEqual(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds()), oldBounds);
  assert.deepEqual(await page.evaluate(async () => (await window.relay.snapshot()).value.workspace), oldLayout);
  await page.getByRole('button', { name: 'Reconnect', exact: true }).click();
  await page.locator('.status-bar').getByText('Running', { exact: true }).waitFor();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  const prompt = page.getByRole('alertdialog', { name: 'Close Relay?' });
  await prompt.getByRole('button', { name: 'Cancel' }).click();
  await page.locator('.status-bar').getByText('Running', { exact: true }).waitFor();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  const closed = page.waitForEvent('close', { timeout: 10000 });
  await prompt.getByRole('button', { name: 'Close Relay', exact: true }).click().catch(error => {
    if (!page.isClosed()) throw error;
  });
  await closed;
  app = undefined;
  console.log('Abrupt shutdown, PTY teardown, SQLite integrity, geometry restoration, and close confirmation passed.');
} finally { if (app) await app.close(); }
