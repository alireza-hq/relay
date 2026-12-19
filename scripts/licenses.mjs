import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function writeThirdPartyNotices() {
  const { packages } = JSON.parse(await readFile('package-lock.json', 'utf8'));
  const bundled = new Set([
    'react', 'react-dom', 'scheduler', 'lucide-react', '@xterm/xterm',
    '@xterm/addon-fit', '@xterm/addon-search', 'tailwindcss', 'jsonc-parser',
    'zod', 're2js', 'electron-builder',
  ].map(name => `node_modules/${name}`));
  const notices = ['Relay third-party license notices',
    'Electron and Chromium notices accompany the executable.'];

  for (const [path, metadata] of Object.entries(packages)) {
    if (!path || (metadata.dev && !bundled.has(path))) continue;
    const files = await readdir(path);
    const license = files.find(file => /^licen[cs]e(?:\.(?:md|txt))?$/i.test(file));
    if (!license) throw new Error(`Missing license notice for ${path}`);
    notices.push(`${path} ${metadata.version} (${metadata.license})\n${await readFile(join(path, license), 'utf8')}`);
  }
  notices.push(`winpty\n${await readFile('node_modules/node-pty/deps/winpty/LICENSE', 'utf8')}`);
  for (const file of (await readdir('licenses')).sort()) {
    notices.push(`${file}\n${await readFile(join('licenses', file), 'utf8')}`);
  }
  await writeFile('dist/THIRD-PARTY-NOTICES.txt', notices.join('\n\n' + '='.repeat(72) + '\n\n'));
}
