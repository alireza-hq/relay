import { writeFile } from 'node:fs/promises';

const sizes = [16, 24, 32, 48, 64, 128, 256];

export async function makeIcon(path) {
  const directory = Buffer.alloc(6 + sizes.length * 16);
  directory.writeUInt16LE(1, 2);
  directory.writeUInt16LE(sizes.length, 4);
  const frames = [];
  let offset = directory.length;
  for (const [index, size] of sizes.entries()) {
    const frame = raster(size);
    const entry = 6 + index * 16;
    directory[entry] = directory[entry + 1] = size & 255;
    directory.writeUInt16LE(1, entry + 4);
    directory.writeUInt16LE(32, entry + 6);
    directory.writeUInt32LE(frame.length, entry + 8);
    directory.writeUInt32LE(offset, entry + 12);
    offset += frame.length;
    frames.push(frame);
  }
  await writeFile(path, Buffer.concat([directory, ...frames]));
}

function raster(size) {
  const frame = Buffer.alloc(40 + size * size * 4 + Math.ceil(size / 32) * 4 * size);
  frame.writeUInt32LE(40, 0);
  frame.writeInt32LE(size, 4);
  frame.writeInt32LE(size * 2, 8);
  frame.writeUInt16LE(1, 12);
  frame.writeUInt16LE(32, 14);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = (x + .5) / size;
      const py = 1 - (y + .5) / size;
      const edge = Math.hypot(Math.max(.23 - px, px - .77, 0), Math.max(.23 - py, py - .77, 0));
      const alpha = Math.min(1, Math.max(0, (.19 - edge) * size + .5));
      const distance = Math.min(segment(px, py, .29, .33, .47, .50), segment(px, py, .47, .50, .29, .67),
        segment(px, py, .54, .67, .72, .67));
      const stroke = Math.min(1, Math.max(0, (.043 - distance) * size + .5));
      const outline = edge > .158 ? .17 : 0;
      const base = [76 + outline * 70, 56 + outline * 70, 43 + outline * 70];
      const foreground = [255, 202, 169];
      const at = 40 + (y * size + x) * 4;
      for (let color = 0; color < 3; color++) frame[at + color] = Math.round(base[color] * (1 - stroke) + foreground[color] * stroke);
      frame[at + 3] = Math.round(alpha * 255);
    }
  }
  return frame;
}

function segment(x, y, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const fraction = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - x1 - fraction * dx, y - y1 - fraction * dy);
}
