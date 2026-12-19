import { build as bundle } from 'esbuild';
import { build as vite } from 'vite';
import { copyFile, mkdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { exportRelayIcons } from './icon.mjs';
import { writeThirdPartyNotices } from './licenses.mjs';

if (process.platform !== 'win32') throw new Error('Relay builds on Windows.');
await mkdir('dist/native', { recursive: true });
await writeThirdPartyNotices();
await exportRelayIcons('dist/brand');
await copyFile('dist/brand/relay.ico', 'dist/native/relay.ico');
const windows = process.env.SystemRoot ?? 'C:\\Windows';
const compiler = join(windows, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
for (const [source, executable] of [['AskPass.cs', 'relay-askpass.exe'], ['PtyGuard.cs', 'relay-pty-guard.exe']]) {
  execFileSync(compiler, [
    '/nologo', '/target:exe', '/optimize+', '/out:' + resolve('dist/native', executable), resolve('src/native', source),
  ], { stdio: 'inherit' });
}

await Promise.all([
  bundle({
    entryPoints: { index: 'src/main/index.ts', preload: 'src/preload/index.ts' },
    outdir: 'dist/main', outExtension: { '.js': '.cjs' }, bundle: true,
    platform: 'node', target: 'node22', format: 'cjs', mainFields: ['module', 'main'],
    external: ['electron', 'node-pty', 'serialport'],
  }),
  vite(),
]);
await Promise.all([
  copyFile('dist/brand/relay.ico', 'dist/renderer/assets/relay.ico'),
  copyFile('dist/brand/relay-small.svg', 'dist/renderer/assets/relay-small.svg'),
]);
