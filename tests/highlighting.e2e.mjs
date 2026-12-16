import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { _electron as electron } from 'playwright';
import ssh2 from 'ssh2';

const root = resolve('.relay-test');
await mkdir(root, { recursive: true });
const directory = await mkdtemp(join(root, 'highlighting-'));
const knownHosts = join(directory, 'known_hosts');
await writeFile(knownHosts, '');
const { private: key } = ssh2.utils.generateKeyPairSync('ed25519');
const connections = new Set();
const channels = [];
const server = new ssh2.Server({ hostKeys: [key] }, client => {
  connections.add(client);
  client.on('close', () => connections.delete(client));
  client.on('error', () => {});
  client.on('authentication', context => {
    if (context.method === 'password' && context.password === 'highlight-fixture-password') context.accept();
    else context.reject(['password']);
  });
  client.on('ready', () => client.on('session', accept => {
    const session = accept();
    const record = { cols: 80, rows: 24 };
    session.on('pty', (reply, _reject, info) => { Object.assign(record, info); reply?.(); });
    session.on('window-change', (reply, _reject, info) => { Object.assign(record, info); reply?.(); });
    session.on('shell', reply => {
      record.channel = reply();
      record.channel.on('error', () => {});
      channels.push(record);
    });
  }));
});
await new Promise((done, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', done); });
const port = server.address().port;
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
  !['ELECTRON_RUN_AS_NODE', 'NO_COLOR'].includes(name.toUpperCase())));
const launch = () => electron.launch({ args: ['.', '--relay-data-dir=' + directory, '--relay-known-hosts=' + knownHosts], env });
async function until(check, label, timeout = 12000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check()) return;
    await sleep(65);
  }
  throw new Error(label);
}
const viewport = page => page.locator('.pane-tab:not(.pane-inactive) [data-pane-active="true"]');
const rows = page => viewport(page).locator('.xterm-rows');
const rendered = (page, text) => until(() => rows(page).textContent().then(value => value?.includes(text)), 'Missing text ' + text);
const expectColor = (page, text, color) => until(() => rows(page).evaluate((element, [text, color]) => [...element.children].some(row => {
  let segment = '';
  for (const span of row.querySelectorAll('span')) {
    segment = getComputedStyle(span).color === color ? segment + span.textContent : '';
    if (segment.includes(text)) return true;
  }
  return false;
}), [text, color]), 'Wrong color for ' + text + ' (' + color + ')');

let app;
let page;
async function closeApp() {
  if (!app) return;
  await page?.evaluate(() => window.relay.approveWindowClose()).catch(() => undefined);
  await app.close();
  app = undefined;
}
try {
  app = await launch();
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  await page.getByRole('heading', { name: 'Connections' }).waitFor();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await settings.getByRole('button', { name: 'Terminal Highlighting', exact: true }).click();
  await settings.getByRole('button', { name: 'New profile' }).click();
  await settings.getByLabel('Profile name').fill('Fixture custom rules');
  await settings.getByRole('button', { name: 'Add rule' }).click();
  await settings.getByLabel('Pattern for rule 1').fill('fragmented');
  const rule = settings.locator('.highlight-rule').first();
  await rule.getByLabel('Bold').check();
  await rule.getByLabel('Background').first().check();
  await rule.getByLabel('Foreground for rule 1').fill('#7dcfff');
  await settings.getByText('Edit sample output', { exact: true }).click();
  await settings.getByLabel('Sample output').fill('fragmented sample');
  await settings.getByLabel('Highlighting preview').getByText('fragmented', { exact: true }).waitFor();
  await settings.getByRole('button', { name: 'Add rule' }).click();
  await settings.getByLabel('Match type for rule 2').selectOption('regex');
  await settings.getByLabel('Pattern for rule 2').fill('(');
  await settings.locator('.highlight-rule .danger-text').waitFor();
  await settings.getByLabel('Pattern for rule 2').fill('HIGH-VOLUME-[0-9]+');
  await settings.getByRole('button', { name: 'Move rule 2 up' }).click();
  assert.equal(await settings.getByLabel('Pattern for rule 1').inputValue(), 'HIGH-VOLUME-[0-9]+');
  await settings.getByRole('button', { name: 'Duplicate', exact: true }).click();
  assert.equal(await settings.getByLabel('Profile name').inputValue(), 'Fixture custom rules copy');
  await settings.getByRole('button', { name: 'Delete profile', exact: true }).click();
  await settings.getByRole('button', { name: 'Save settings' }).click();
  await settings.waitFor({ state: 'hidden' });

  const folderId = randomUUID();
  const config = await page.evaluate(async folder => {
    const result = await window.relay.saveFolder({ id: folder, name: 'Fixture rack', parentId: null });
    if (!result.ok) throw Error(result.error.message);
    const { value: data } = await window.relay.snapshot();
    return data.highlighting.profiles.find(profile => profile.name === 'Fixture custom rules').id;
  }, folderId);
  // Create through the editor so the profile selector, security plumbing and sidebar use normal entry points.
  for (const [label, custom] of [['Cisco fixture', false], ['Custom fixture', true]]) {
    await page.getByRole('button', { name: 'New connection', exact: true }).click();
    const form = page.getByRole('dialog', { name: 'New connection' });
    await form.getByLabel('Display name').fill(label);
    await form.getByLabel('Host', { exact: true }).fill('127.0.0.1');
    await form.getByLabel('Port', { exact: true }).fill(String(port));
    await form.getByLabel('Username').fill('fixture');
    await form.getByLabel('Authentication').selectOption('password');
    await form.getByLabel('Password', { exact: true }).fill('highlight-fixture-password');
    await form.getByLabel('Device type').selectOption('switch');
    if (custom) await form.getByLabel('Terminal highlighting').selectOption(config);
    await form.getByRole('button', { name: 'Save connection' }).click();
    await form.waitFor({ state: 'hidden' });
  }
  await page.getByRole('button', { name: /^Cisco fixture/ }).dblclick();
  await page.getByRole('alertdialog', { name: 'Verify SSH host key' }).getByRole('button', { name: 'Trust and connect' }).click();
  await until(() => channels.length === 1, 'Cisco channel was not opened');
  const cisco = channels[0].channel;
  cisco.write('Port      Name             Status       Vlan   Duplex Speed\r\nGi1/0/1   uplink           connected    trunk  a-full a-1000\r\n');
  cisco.write('Gi1/0/2   user desk        dis');
  await sleep(100);
  cisco.write('connected  20     auto   auto\r\nVlAn20    192.0.2.20     YES manual administratively down down\r\n');
  cisco.write('Gi1/0/3                    \x1b[35mconnected\x1b[0m    trunk  a-full a-1000\r\n');
  await expectColor(page, 'Gi1/0/1', 'rgb(122, 162, 247)');
  await expectColor(page, 'connected', 'rgb(158, 206, 106)');
  await expectColor(page, 'disconnected', 'rgb(247, 118, 142)');
  await expectColor(page, '192.0.2.20', 'rgb(125, 207, 255)');
  await expectColor(page, 'administratively down', 'rgb(224, 175, 104)');
  await expectColor(page, 'connected', 'rgb(187, 154, 247)');

  await page.getByRole('button', { name: 'Split vertically', exact: true }).click();
  await page.getByRole('dialog', { name: 'Split vertically' }).getByRole('option', { name: /^Custom fixture/ }).click();
  await until(() => channels.length === 2, 'Custom split did not open');
  const custom = channels[1];
  await until(() => custom.cols < 100, 'Split width did not reach SSH');
  custom.channel.write('.'.repeat(custom.cols - 4) + 'frag');
  await sleep(100);
  custom.channel.write('mented\r\nCOPY CHECK\r\n');
  await rendered(page, 'COPY CHECK');
  await until(() => viewport(page).locator('.relay-keyword-bold').count().then(count => count >= 2), 'Wrapped bold hit was not rendered');
  await app.evaluate(({ clipboard }) => {
    let captured = '';
    clipboard.writeText = async text => { captured = text; };
    clipboard.readText = async () => captured;
  });
  await viewport(page).locator('.terminal-canvas').click({ button: 'right', modifiers: ['Shift'] });
  await page.getByRole('menuitem', { name: 'Select all' }).click();
  await page.keyboard.press('Control+c');
  await until(() => app.evaluate(async ({ clipboard }) => (await clipboard.readText()).includes('COPY CHECK')), 'Clipboard did not receive terminal selection');
  const copied = await app.evaluate(({ clipboard }) => clipboard.readText());
  assert.equal(copied.match(/fragmented/g)?.length, 1);
  assert.ok(copied.includes('.'.repeat(custom.cols - 4) + 'fragmented'));
  assert.ok(!copied.includes('\x1b'));
  await viewport(page).locator('.terminal-canvas').click();
  custom.channel.write('\x1b[36;45mfragmented\x1b[0m\r\n');
  await until(() => rows(page).evaluate(element => [...element.children].some(row => {
    let segment = '';
    for (const span of row.querySelectorAll('span')) {
      const style = getComputedStyle(span);
      segment = style.backgroundColor === 'rgb(187, 154, 247)' && style.color === 'rgb(125, 207, 255)' ? segment + span.textContent : '';
      if (segment.includes('fragmented')) return true;
    }
    return false;
  })), 'Custom highlighting did not preserve the native ANSI background').catch(async error => {
    console.error(await rows(page).evaluate(element => [...element.children].filter(row => row.textContent.includes('fragmented'))
      .map(row => [...row.querySelectorAll('span')].map(span => [span.textContent, span.className, getComputedStyle(span).color, getComputedStyle(span).backgroundColor]))));
    throw error;
  });

  const before = custom.cols;
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1030, 670));
  await until(() => custom.cols !== before, 'Split terminal did not resize');
  const started = performance.now();
  const total = 12000;
  for (let begin = 0; begin < total; begin += 160) {
    const block = Array.from({ length: Math.min(160, total - begin) }, (_, index) => 'HIGH-VOLUME-' + (begin + index)).join('\r\n') + '\r\n';
    if (!custom.channel.write(block)) await new Promise(done => custom.channel.once('drain', done));
  }
  custom.channel.write('HIGH-VOLUME-12000\r\nEND OF HIGHLIGHT FLOOD\r\n');
  await rendered(page, 'END OF HIGHLIGHT FLOOD');
  await expectColor(page, 'HIGH-VOLUME-12000', 'rgb(158, 206, 106)');
  const elapsed = Math.round(performance.now() - started);
  const scroll = viewport(page).locator('.xterm-viewport');
  await scroll.evaluate(element => { element.scrollTop -= element.clientHeight * 3; });
  await until(async () => !(await rows(page).textContent())?.includes('END OF HIGHLIGHT FLOOD'), 'Scrollback view did not move');
  await until(() => viewport(page).locator('.relay-keyword-decoration').count().then(count => count > 0), 'Scrollback was not highlighted');
  console.log('Cisco output, fragmented/wrapped matches, ANSI colors, split resizing, literal copy, and scrollback passed. Processed '
    + total + ' lines through the terminal to a visible highlighted marker in ' + elapsed + ' ms.');
  await page.screenshot({ path: join(directory, 'highlighting.png') });

  await closeApp();
  app = await launch();
  page = await app.firstWindow();
  await page.getByRole('heading', { name: 'Connections' }).waitFor();
  const saved = await page.evaluate(async () => (await window.relay.snapshot()).value);
  assert.equal(saved.highlighting.profiles.find(profile => profile.id === config).name, 'Fixture custom rules');
  assert.equal(saved.profiles.find(profile => profile.name === 'Custom fixture').highlight, config);
  assert.equal(saved.profiles.find(profile => profile.name === 'Cisco fixture').highlight, undefined);
  console.log('Highlight settings and per-connection overrides persisted after restarting.');
} finally {
  await closeApp();
  await new Promise(done => { connections.forEach(client => client._sock.destroy()); server.close(done); });
}
