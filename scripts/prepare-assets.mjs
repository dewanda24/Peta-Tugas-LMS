import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

const root = process.cwd();

// 1. Copy pdfjs worker locally for MV3 CSP compatibility
const workerSrc = path.join(root, 'node_modules', 'pdfjs-dist', 'build', 'pdf.worker.min.mjs');
const workerDestDir = path.join(root, 'public', 'pdfjs');
fs.mkdirSync(workerDestDir, { recursive: true });
if (fs.existsSync(workerSrc)) {
  fs.copyFileSync(workerSrc, path.join(workerDestDir, 'pdf.worker.min.mjs'));
  console.log('Copied pdf.worker.min.mjs');
} else {
  console.warn('Warning: pdf.worker.min.mjs not found at', workerSrc);
}

// 2. Copy content script CSS to public/content so Vite copies it directly to dist/content
const cssSrc = path.join(root, 'src', 'content', 'lmsBridge.css');
const cssDestDir = path.join(root, 'public', 'content');
fs.mkdirSync(cssDestDir, { recursive: true });
fs.copyFileSync(cssSrc, path.join(cssDestDir, 'lmsBridge.css'));
console.log('Copied lmsBridge.css');

// 3. Generate clean PNG icons (16, 48, 128) with zero native dependencies
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function makeIconPng(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const r = size * 0.22;

  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0; // filter none
    for (let x = 0; x < size; x++) {
      const px = rowStart + 1 + x * 4;
      // Rounded square mask
      const dx = Math.max(0, r - x, x - (size - 1 - r));
      const dy = Math.max(0, r - y, y - (size - 1 - r));
      const inside = dx * dx + dy * dy <= r * r;
      if (!inside) {
        raw[px] = 0;
        raw[px + 1] = 0;
        raw[px + 2] = 0;
        raw[px + 3] = 0;
        continue;
      }

      // Indigo -> Blue gradient background
      const t = (x + y) / (2 * size);
      let cr = Math.round(67 * (1 - t) + 37 * t);
      let cg = Math.round(56 * (1 - t) + 99 * t);
      let cb = Math.round(202 * (1 - t) + 235 * t);

      // Draw simple white graph nodes & edges symbolizing Materi -> LK map
      const nx = x / size;
      const ny = y / size;
      const dist = (ax, ay) => Math.hypot(nx - ax, ny - ay);
      const onLine = (x1, y1, x2, y2, th) => {
        const vx = x2 - x1;
        const vy = y2 - y1;
        const len2 = vx * vx + vy * vy;
        let p = ((nx - x1) * vx + (ny - y1) * vy) / len2;
        p = Math.max(0, Math.min(1, p));
        return Math.hypot(nx - (x1 + p * vx), ny - (y1 + p * vy)) < th;
      };

      const isEdge =
        onLine(0.3, 0.32, 0.7, 0.5, 0.032) ||
        onLine(0.3, 0.68, 0.7, 0.5, 0.032);
      const isNode =
        dist(0.3, 0.32) < 0.095 ||
        dist(0.3, 0.68) < 0.095 ||
        dist(0.7, 0.5) < 0.115;

      if (isEdge || isNode) {
        cr = 255;
        cg = 255;
        cb = 255;
      }

      raw[px] = cr;
      raw[px + 1] = cg;
      raw[px + 2] = cb;
      raw[px + 3] = 255;
    }
  }

  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const iconDir = path.join(root, 'public', 'icons');
fs.mkdirSync(iconDir, { recursive: true });
for (const s of [16, 48, 128]) {
  fs.writeFileSync(path.join(iconDir, `icon${s}.png`), makeIconPng(s));
}
console.log('Generated icons (16, 48, 128)');
