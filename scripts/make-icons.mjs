// Genera le icone PNG della PWA senza dipendenze esterne.
// Usa solo zlib (incluso in Node) per scrivere il PNG a mano.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'assets', 'icons');
const SUPERSAMPLE = 3;

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let index = 0; index < buffer.length; index += 1) {
    crc ^= buffer[index];
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

function encodePNG(width, height, rgba) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // 8 bit per canale
  ihdr[9] = 6; // RGBA
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0; // nessun filtro
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function drawIcon(size) {
  const width = size * SUPERSAMPLE;
  const canvas = Buffer.alloc(width * width * 4);

  const setPixel = (x, y, r, g, b, a = 255) => {
    if (x < 0 || y < 0 || x >= width || y >= width) return;
    const index = (y * width + x) * 4;
    canvas[index] = r;
    canvas[index + 1] = g;
    canvas[index + 2] = b;
    canvas[index + 3] = a;
  };

  const fillCircle = (centerX, centerY, radius, r, g, b) => {
    const rSquared = radius * radius;
    const from = Math.max(0, Math.floor(centerY - radius));
    const to = Math.min(width - 1, Math.ceil(centerY + radius));
    for (let y = from; y <= to; y += 1) {
      const dy = y - centerY;
      const halfSpan = Math.sqrt(Math.max(0, rSquared - dy * dy));
      const startX = Math.max(0, Math.floor(centerX - halfSpan));
      const endX = Math.min(width - 1, Math.ceil(centerX + halfSpan));
      for (let x = startX; x <= endX; x += 1) {
        const dx = x - centerX;
        if (dx * dx + dy * dy <= rSquared) setPixel(x, y, r, g, b);
      }
    }
  };

  // Sfondo inchiostro
  for (let y = 0; y < width; y += 1) {
    for (let x = 0; x < width; x += 1) setPixel(x, y, 11, 12, 14);
  }

  // Fetta di anguria: buccia verde, pellicola bianca, polpa rossa, semi
  const centerX = width / 2;
  const centerY = width * 0.53;
  const radius = width * 0.335;
  fillCircle(centerX, centerY, radius, 43, 182, 115);
  fillCircle(centerX, centerY, radius * 0.9, 246, 243, 236);
  fillCircle(centerX, centerY, radius * 0.79, 214, 43, 43);

  const seeds = [
    [-0.3, -0.16],
    [0.02, -0.32],
    [0.33, -0.1],
    [-0.14, 0.1],
    [0.19, 0.22],
    [-0.36, 0.16],
  ];
  for (const [offsetX, offsetY] of seeds) {
    fillCircle(
      centerX + offsetX * radius,
      centerY + offsetY * radius,
      radius * 0.055,
      11,
      12,
      14,
    );
  }

  // Banda nera in basso: richiamo alla bandiera palestinese
  const bandTop = Math.round(width * 0.905);
  for (let y = bandTop; y < width; y += 1) {
    for (let x = 0; x < width; x += 1) setPixel(x, y, 0, 0, 0);
  }

  return canvas;
}

function downsample(canvas, size) {
  const width = size * SUPERSAMPLE;
  const out = Buffer.alloc(size * size * 4);
  const samples = SUPERSAMPLE * SUPERSAMPLE;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < SUPERSAMPLE; sy += 1) {
        for (let sx = 0; sx < SUPERSAMPLE; sx += 1) {
          const index = ((y * SUPERSAMPLE + sy) * width + (x * SUPERSAMPLE + sx)) * 4;
          r += canvas[index];
          g += canvas[index + 1];
          b += canvas[index + 2];
          a += canvas[index + 3];
        }
      }
      const offset = (y * size + x) * 4;
      out[offset] = Math.round(r / samples);
      out[offset + 1] = Math.round(g / samples);
      out[offset + 2] = Math.round(b / samples);
      out[offset + 3] = Math.round(a / samples);
    }
  }
  return out;
}

const targets = [
  ['icon-192.png', 192],
  ['icon-512.png', 512],
  ['apple-touch-icon.png', 180],
];

fs.mkdirSync(OUT_DIR, { recursive: true });
for (const [name, size] of targets) {
  const pixels = downsample(drawIcon(size), size);
  fs.writeFileSync(path.join(OUT_DIR, name), encodePNG(size, size, pixels));
  console.log(`icona scritta: assets/icons/${name} (${size}x${size})`);
}
