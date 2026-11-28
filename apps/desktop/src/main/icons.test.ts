import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { ACCENT, dotPng, encodePng, INK, markPng } from './icons';

function decode(png: Buffer) {
  expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const idatLength = png.readUInt32BE(33);
  const raw = inflateSync(png.subarray(41, 41 + idatLength));
  const pixel = (x: number, y: number) => {
    const offset = y * (width * 4 + 1) + 1 + x * 4;
    return [...raw.subarray(offset, offset + 4)];
  };
  return { width, height, pixel };
}

describe('drawn icons', () => {
  it('encodes RGBA as a PNG', () => {
    const png = encodePng(2, 1, new Uint8Array([255, 0, 0, 255, 0, 0, 255, 128]));
    const image = decode(png);
    expect([image.width, image.height]).toEqual([2, 1]);
    expect(image.pixel(0, 0)).toEqual([255, 0, 0, 255]);
    expect(image.pixel(1, 0)).toEqual([0, 0, 255, 128]);
  });

  it('draws the mark with a gap between quarters and a dot when unread', () => {
    const read = decode(markPng(32, INK, false));
    expect(read.pixel(8, 8)).toEqual([...INK]);
    expect(read.pixel(16, 16)[3]).toBe(0);
    expect(read.pixel(0, 0)[3]).toBe(0);
    const unread = decode(markPng(32, INK, true, ACCENT));
    expect(unread.pixel(23, 8)).toEqual([...ACCENT]);
    expect(decode(dotPng(16, ACCENT)).pixel(8, 8)).toEqual([...ACCENT]);
  });
});
