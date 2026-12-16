import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const { version, build } = JSON.parse(await readFile('package.json', 'utf8'));
const root = build.directories.output;
const installer = 'Relay Setup ' + version + '.exe';
const unpacked = 'win-unpacked';
const names = (await readdir(join(root, unpacked), { recursive: true, withFileTypes: true }))
  .filter(entry => entry.isFile())
  .map(entry => join(entry.parentPath, entry.name).slice(root.length + 1).replaceAll('\\', '/'))
  .sort();
if (!names.includes(unpacked + '/Relay.exe')) throw new Error('The unpacked Windows build is missing.');
const hashes = [];
for (const name of [installer, ...names]) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(join(root, name))) hash.update(chunk);
  hashes.push(hash.digest('hex') + '  ' + name);
}
await writeFile(join(root, 'SHA256SUMS.txt'), hashes.join('\n') + '\n');
console.log('Wrote SHA-256 checksums for ' + hashes.length + ' release files.');
