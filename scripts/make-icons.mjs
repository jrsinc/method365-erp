// Generates the app icons in public/icons (no image tools needed). Run: node scripts/make-icons.mjs
// Design: navy tile with a white parcel (box with a tape band), anti-aliased by supersampling.
import fs from "node:fs";
import zlib from "node:zlib";

const NAVY = [15, 44, 74], WHITE = [255, 255, 255], BLUE = [29, 111, 191];

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (const b of buf) { c = (crc ^ b) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, colorAt) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const S = 4;
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
        const c = colorAt((x + (sx + 0.5) / S) / size, (y + (sy + 0.5) / S) / size);
        if (c) { r += c[0]; g += c[1]; b += c[2]; a += 255; }
      }
      const n = S * S, o = y * (size * 4 + 1) + 1 + x * 4;
      const al = a / n;
      raw[o] = al ? Math.round(r / (a / 255)) : 0; raw[o + 1] = al ? Math.round(g / (a / 255)) : 0; raw[o + 2] = al ? Math.round(b / (a / 255)) : 0; raw[o + 3] = Math.round(al);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const inRound = (u, v, x0, y0, x1, y1, r) => {
  if (u < x0 || u > x1 || v < y0 || v > y1) return false;
  const cx = Math.min(Math.max(u, x0 + r), x1 - r), cy = Math.min(Math.max(v, y0 + r), y1 - r);
  return (u - cx) ** 2 + (v - cy) ** 2 <= r * r;
};
// scale: how much of the tile the parcel uses (maskable icons need a safe zone).
const design = (rounded, scale) => (u, v) => {
  if (rounded && !inRound(u, v, 0, 0, 1, 1, 0.22)) return null;
  const k = (t) => 0.5 + (t - 0.5) / scale;
  const x = k(u), y = k(v);
  if (inRound(x, y, 0.2, 0.26, 0.8, 0.8, 0.06)) {
    if (x > 0.44 && x < 0.56) return BLUE;            // tape band
    if (y > 0.26 && y < 0.36) return [225, 232, 240]; // lid
    return WHITE;
  }
  return NAVY;
};
fs.mkdirSync("public/icons", { recursive: true });
fs.writeFileSync("public/icons/icon-192.png", png(192, design(true, 1)));
fs.writeFileSync("public/icons/icon-512.png", png(512, design(true, 1)));
fs.writeFileSync("public/icons/icon-maskable-512.png", png(512, design(false, 0.8)));
fs.writeFileSync("public/icons/apple-touch-icon.png", png(180, design(false, 1)));
console.log("icons written");
