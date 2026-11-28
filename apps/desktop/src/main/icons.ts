// Placeholder tray and badge icons drawn in code, used until the packaged icons (build/, A-04) are
// there: the Zamu mark of four rounded quarters, with the top-right (agent) quarter turned into a dot
// when something is unread, and a dot for the Windows taskbar overlay. Encoded as PNG with zlib so
// Electron's nativeImage can read them at any scale.

import { deflateSync } from 'node:zlib';

export type Rgba = readonly [number, number, number, number];

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = (CRC_TABLE[(crc ^ byte) & 0xff] as number) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** Encodes RGBA pixels (row by row, 4 bytes each) as a PNG. */
export function encodePng(width: number, height: number, rgba: Uint8Array): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0; // no filter
    Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', new Uint8Array()),
  ]);
}

type Shape = (x: number, y: number) => boolean;

function roundedRect(x0: number, y0: number, x1: number, y1: number, r: number): Shape {
  return (x, y) => {
    if (x < x0 || x > x1 || y < y0 || y > y1) return false;
    const cx = Math.min(Math.max(x, x0 + r), x1 - r);
    const cy = Math.min(Math.max(y, y0 + r), y1 - r);
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
  };
}

function circle(cx: number, cy: number, r: number): Shape {
  return (x, y) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

/** Paints shapes on a transparent square, 4×4 samples per pixel for smooth edges. */
function paint(size: number, layers: { shape: Shape; colour: Rgba }[]): Uint8Array {
  const pixels = new Uint8Array(size * size * 4);
  const samples = 4;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const x = (px + (sx + 0.5) / samples) / size;
          const y = (py + (sy + 0.5) / samples) / size;
          for (let i = layers.length - 1; i >= 0; i--) {
            const layer = layers[i];
            if (layer?.shape(x, y)) {
              r += layer.colour[0];
              g += layer.colour[1];
              b += layer.colour[2];
              a += layer.colour[3];
              break;
            }
          }
        }
      }
      const n = samples * samples;
      const offset = (py * size + px) * 4;
      const alpha = a / n;
      pixels[offset] = alpha > 0 ? Math.round(r / (a / 255)) : 0;
      pixels[offset + 1] = alpha > 0 ? Math.round(g / (a / 255)) : 0;
      pixels[offset + 2] = alpha > 0 ? Math.round(b / (a / 255)) : 0;
      pixels[offset + 3] = Math.round(alpha);
    }
  }
  return pixels;
}

/** The mark in one colour; unread turns the top-right quarter into a dot in `dot` colour. */
export function markPng(size: number, colour: Rgba, unread: boolean, dot: Rgba = colour): Buffer {
  const gap = 0.12;
  const inset = 0.06;
  const half = 0.5 - gap / 2;
  const r = 0.09;
  const layers: { shape: Shape; colour: Rgba }[] = [
    { shape: roundedRect(inset, inset, half, half, r), colour },
    { shape: roundedRect(inset, 1 - half, half, 1 - inset, r), colour },
    { shape: roundedRect(1 - half, 1 - half, 1 - inset, 1 - inset, r), colour },
    unread
      ? {
          shape: circle((1 - half + 1 - inset) / 2, (inset + half) / 2, (half - inset) / 2 + 0.02),
          colour: dot,
        }
      : { shape: roundedRect(1 - half, inset, 1 - inset, half, r), colour },
  ];
  return encodePng(size, size, paint(size, layers));
}

/** A filled dot, the Windows taskbar overlay for unread items. */
export function dotPng(size: number, colour: Rgba): Buffer {
  return encodePng(size, size, paint(size, [{ shape: circle(0.5, 0.5, 0.42), colour }]));
}

export const INK: Rgba = [39, 32, 27, 255];
export const PAPER: Rgba = [236, 233, 228, 255];
export const ACCENT: Rgba = [49, 76, 126, 255];
export const BLACK: Rgba = [0, 0, 0, 255];
