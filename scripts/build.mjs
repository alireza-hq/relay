import { build as bundle } from 'esbuild';
import { build as vite } from 'vite';
import { copyFile, mkdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { makeIcon } from './icon.mjs';

if (process.platform !== 'win32') throw new Error('Relay builds on Windows.');
await mkdir('dist/native', { recursive: true });
await makeIcon('dist/native/relay.ico');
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
await copyFile('dist/native/relay.ico', 'dist/renderer/assets/relay.ico');
