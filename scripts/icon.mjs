import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Resvg } from '@resvg/resvg-js';

const icoSizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256];

export async function exportRelayIcons(directory) {
  const [primary, small] = await Promise.all([
    readFile(new URL('../brand/relay.svg', import.meta.url)),
    readFile(new URL('../brand/relay-small.svg', import.meta.url)),
    mkdir(directory, { recursive: true }),
  ]);
  const render = (size, source = size <= 24 ? small : primary) =>
    new Resvg(source, { fitTo: { mode: 'width', value: size } }).render().asPng();
  const frames = icoSizes.map(size => ({ size, png: render(size) }));
  const ico = makeIco(frames);
  await Promise.all([
    writeFile(join(directory, 'relay.svg'), primary),
    writeFile(join(directory, 'relay-small.svg'), small),
    writeFile(join(directory, 'relay.ico'), ico),
    writeFile(join(directory, 'relay-512.png'), render(512)),
    ...frames.map(({ size, png }) => writeFile(join(directory, 'relay-' + size + '.png'), png)),
  ]);
}

function makeIco(frames) {
  const directory = Buffer.alloc(6 + frames.length * 16);
  directory.writeUInt16LE(1, 2);
  directory.writeUInt16LE(frames.length, 4);
  let offset = directory.length;
  for (const [index, { size, png }] of frames.entries()) {
    const entry = 6 + index * 16;
    directory[entry] = directory[entry + 1] = size === 256 ? 0 : size;
    directory.writeUInt16LE(1, entry + 4);
    directory.writeUInt16LE(32, entry + 6);
    directory.writeUInt32LE(png.length, entry + 8);
    directory.writeUInt32LE(offset, entry + 12);
    offset += png.length;
  }
  return Buffer.concat([directory, ...frames.map(frame => frame.png)]);
}
