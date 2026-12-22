// Draws LanStack's icon (three stacked bars on graphite) into PNGs, with no dependencies.
//   node tools/make-icons.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const out = fileURLToPath(new URL('../extension/icons/', import.meta.url));
mkdirSync(out, { recursive: true });

const BG = [17, 22, 32];
const BARS = [
  // [x0, y0, x1, y1] in a 0..1 square, colour
  { r: [0.42, 0.2, 0.8, 0.36], c: [255, 182, 72] },
  { r: [0.2, 0.42, 0.8, 0.58], c: [76, 201, 240] },
  { r: [0.2, 0.64, 0.8, 0.8], c: [92, 242, 192] },
];

function inRoundRect(x, y, [x0, y0, x1, y1], rad) {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.min(Math.max(x, x0 + rad), x1 - rad);
  const cy = Math.min(Math.max(y, y0 + rad), y1 - rad);
  return (x - cx) ** 2 + (y - cy) ** 2 <= rad * rad;
}

function render(size) {
  const ss = 4; // supersampling for smooth edges
  const px = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = (x + (sx + 0.5) / ss) / size;
          const v = (y + (sy + 0.5) / ss) / size;
          let col = null;
          let alpha = 0;
          if (inRoundRect(u, v, [0.02, 0.02, 0.98, 0.98], 0.2)) { col = BG; alpha = 1; }
          for (const bar of BARS) if (inRoundRect(u, v, bar.r, 0.05)) col = bar.c;
          if (col) { r += col[0]; g += col[1]; b += col[2]; a += alpha || 1; }
        }
      }
      const n = ss * ss;
      const i = (y * size + x) * 4;
      const cov = a / n;
      px[i] = cov ? r / a : 0;
      px[i + 1] = cov ? g / a : 0;
      px[i + 2] = cov ? b / a : 0;
      px[i + 3] = Math.round(cov * 255);
    }
  }
  return png(size, size, px);
}

function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function png(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

for (const size of [16, 32, 48, 128]) {
  writeFileSync(`${out}icon${size}.png`, render(size));
  console.log(`icons/icon${size}.png`);
}
