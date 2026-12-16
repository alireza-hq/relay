import { mkdtemp, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { _electron as electron } from 'playwright';

const folder = resolve('.relay-test');
await mkdir(folder, { recursive: true });
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const runs = [];
for (let run = 0; run < 3; run++) {
  const directory = await mkdtemp(join(folder, 'benchmark-'));
  const started = performance.now();
  const app = await electron.launch({ args: ['.', '--relay-data-dir=' + directory], env, timeout: 30000 });
  try {
    const page = await app.firstWindow();
    await page.locator('.status-bar').getByText('Running', { exact: true }).waitFor();
    await page.locator('.xterm-helper-textarea').first().waitFor({ state: 'attached' });
    const startupMs = Math.round(performance.now() - started);
    const memory = () => app.evaluate(({ app }) => app.getAppMetrics()
      .filter(process => process.type === 'Tab').reduce((total, process) => total + process.memory.workingSetSize, 0));
    const idleKiB = await memory();
    const before = performance.now();
    await page.keyboard.insertText("1..12000 | ForEach-Object { 'Relay benchmark ' + $_ }; Write-Output ('BENCHMARK'+'-COMPLETE')");
    await page.keyboard.press('Enter');
    await page.locator('.xterm-rows').getByText('BENCHMARK-COMPLETE', { exact: true }).waitFor({ timeout: 40000 });
    const outputMs = Math.round(performance.now() - before);
    runs.push({ startupMs, idleKiB, outputMs, afterOutputKiB: await memory() });
  } finally { await app.close(); }
}
console.log(JSON.stringify(runs));
