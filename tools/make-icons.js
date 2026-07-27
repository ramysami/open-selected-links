// Generates the extension's link-glyph PNG icons (light + dark variants) with a
// tiny built-in PNG encoder — no external dependencies.
//
//   node tools/make-icons.js
//
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// --- PNG encoding ----------------------------------------------------------
const crcTable = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}
function encodePNG(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;   // bit depth
  ihdr[9] = 6;   // color type RGBA
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter: none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, y * stride + stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

// --- Link glyph (two overlapping stadium rings on a diagonal) --------------
function sdSeg(px, py, ax, ay, bx, by) {
  const pax = px - ax, pay = py - ay, bax = bx - ax, bay = by - ay;
  const h = Math.min(1, Math.max(0, (pax * bax + pay * bay) / (bax * bax + bay * bay)));
  const dx = pax - bax * h, dy = pay - bay * h;
  return Math.hypot(dx, dy);
}
function renderGlyph(size, color) {
  const SS = 4, W = size * SS;
  const d = [Math.SQRT1_2, -Math.SQRT1_2]; // up-right diagonal
  const C = [0.5, 0.5];
  const gap = 0.20, L = 0.165, R = 0.092, t = 0.044;
  const cA = [C[0] - d[0] * gap, C[1] - d[1] * gap];
  const cB = [C[0] + d[0] * gap, C[1] + d[1] * gap];
  const eA0 = [cA[0] - d[0] * L, cA[1] - d[1] * L], eA1 = [cA[0] + d[0] * L, cA[1] + d[1] * L];
  const eB0 = [cB[0] - d[0] * L, cB[1] - d[1] * L], eB1 = [cB[0] + d[0] * L, cB[1] + d[1] * L];
  const sdf = (px, py) => {
    const a = Math.abs(sdSeg(px, py, eA0[0], eA0[1], eA1[0], eA1[1]) - R) - t;
    const b = Math.abs(sdSeg(px, py, eB0[0], eB0[1], eB1[0], eB1[1]) - R) - t;
    return Math.min(a, b);
  };
  const out = Buffer.alloc(size * size * 4);
  for (let oy = 0; oy < size; oy++) {
    for (let ox = 0; ox < size; ox++) {
      let cov = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const px = (ox * SS + sx + 0.5) / W;
          const py = (oy * SS + sy + 0.5) / W;
          if (sdf(px, py) < 0) cov++;
        }
      }
      const i = (oy * size + ox) * 4;
      out[i] = color[0]; out[i + 1] = color[1]; out[i + 2] = color[2];
      out[i + 3] = Math.round((255 * cov) / (SS * SS));
    }
  }
  return out;
}

// Composite an RGBA glyph over a solid background — for preview only.
function overBackground(size, rgba, bg) {
  const out = Buffer.alloc(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const a = rgba[i * 4 + 3] / 255;
    for (let c = 0; c < 3; c++) {
      out[i * 4 + c] = Math.round(rgba[i * 4 + c] * a + bg[c] * (1 - a));
    }
    out[i * 4 + 3] = 255;
  }
  return out;
}

// --- Output ----------------------------------------------------------------
const LIGHT = [26, 115, 232];  // #1a73e8 — for light toolbars
const DARK = [138, 180, 248];  // #8ab4f8 — for dark toolbars
const SIZES = [16, 32, 48, 128];

const iconDir = path.join(__dirname, '..', 'icons');
fs.mkdirSync(iconDir, { recursive: true });

for (const size of SIZES) {
  fs.writeFileSync(path.join(iconDir, `link-${size}.png`), encodePNG(size, size, renderGlyph(size, LIGHT)));
  fs.writeFileSync(path.join(iconDir, `link-dark-${size}.png`), encodePNG(size, size, renderGlyph(size, DARK)));
}
console.log('Wrote icons to', iconDir);

// Previews (only written if a target dir is passed as argv[2]).
if (process.argv[2]) {
  const dir = process.argv[2];
  fs.writeFileSync(path.join(dir, 'preview-light.png'), encodePNG(128, 128, overBackground(128, renderGlyph(128, LIGHT), [255, 255, 255])));
  fs.writeFileSync(path.join(dir, 'preview-dark.png'), encodePNG(128, 128, overBackground(128, renderGlyph(128, DARK), [32, 33, 36])));
  console.log('Wrote previews to', dir);
}
