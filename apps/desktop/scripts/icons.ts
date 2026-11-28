// Renders the packaged icons from the SVG drawings in build/svg (taken from the M9 icon sheet): the app icon
// per OS (icon.icns for macOS, icon.ico for Windows, icons/<n>x<n>.png for Linux) and the tray icons
// (build/tray/<mac|win|linux>, shipped as resources/tray). 32 px and below use the 16 px grid drawing
// (*-small.svg); larger sizes use the 64 px one. The output is committed, so CI and the release need no
// extra step. Regenerate after changing a drawing:
//
//   pnpm --filter zamu-desktop icons
//
// resvg rasterises the SVGs; the .icns and .ico containers are written here (PNG entries in the .icns,
// BMP entries below 256 px and a PNG entry at 256 px in the .ico, which every Windows tool reads), so
// no macOS tools are needed.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';

const BUILD = resolve(dirname(fileURLToPath(import.meta.url)), '../build');
const SVG = join(BUILD, 'svg');

const cache = new Map<string, Buffer>();

/** The drawing at `size` px square, as PNG. */
function render(drawing: string, size: number): Buffer {
  const key = `${drawing}@${size}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const svg = readFileSync(join(SVG, `${drawing}.svg`), 'utf8');
  const png = new Resvg(svg, { fitTo: { mode: 'width', value: size }, background: 'rgba(0,0,0,0)' })
    .render()
    .asPng();
  cache.set(key, png);
  return png;
}

/** The app icon for an OS at `size` px, picking the 16 px grid drawing at 32 px and below. */
function appIcon(os: 'mac' | 'win' | 'linux', size: number): Buffer {
  return render(size <= 32 ? `app-${os}-small` : `app-${os}`, size);
}

function write(path: string, data: Buffer): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
  console.log(`wrote ${path.slice(BUILD.length + 1)} (${data.length} bytes)`);
}

// --- macOS .icns: a list of (type, length, PNG data) after an 'icns' header. ---------------------------
const ICNS_TYPES: [type: string, size: number][] = [
  ['icp4', 16],
  ['ic11', 32], // 16 pt @2x
  ['icp5', 32],
  ['ic12', 64], // 32 pt @2x
  ['icp6', 64],
  ['ic07', 128],
  ['ic13', 256], // 128 pt @2x
  ['ic08', 256],
  ['ic14', 512], // 256 pt @2x
  ['ic09', 512],
  ['ic10', 1024], // 512 pt @2x
];

function icns(): Buffer {
  const entries = ICNS_TYPES.map(([type, size]) => {
    const png = appIcon('mac', size);
    const header = Buffer.alloc(8);
    header.write(type, 0, 'ascii');
    header.writeUInt32BE(png.length + 8, 4);
    return Buffer.concat([header, png]);
  });
  const body = Buffer.concat(entries);
  const header = Buffer.alloc(8);
  header.write('icns', 0, 'ascii');
  header.writeUInt32BE(body.length + 8, 4);
  return Buffer.concat([header, body]);
}

// --- Windows .ico ------------------------------------------------------------------------------------
const ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256];

/** A 32-bit BMP entry (BITMAPINFOHEADER, bottom-up BGRA rows, then the 1-bit AND mask). */
function bmpEntry(size: number): Buffer {
  const svg = readFileSync(join(SVG, `${size <= 32 ? 'app-win-small' : 'app-win'}.svg`), 'utf8');
  // resvg's pixels are premultiplied RGBA; BMP icon entries are straight alpha.
  const pixels = new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().pixels;
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(size, 4);
  header.writeInt32LE(size * 2, 8); // XOR bitmap plus AND mask
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  header.writeUInt32LE(0, 16); // BI_RGB
  const xor = Buffer.alloc(size * size * 4);
  const maskRow = Math.ceil(size / 32) * 4;
  const mask = Buffer.alloc(maskRow * size);
  for (let y = 0; y < size; y++) {
    const row = size - 1 - y;
    for (let x = 0; x < size; x++) {
      const from = (y * size + x) * 4;
      const to = (row * size + x) * 4;
      const alpha = pixels[from + 3] ?? 0;
      const straight = (channel: number) =>
        alpha === 0 ? 0 : Math.min(255, Math.round(((pixels[from + channel] ?? 0) * 255) / alpha));
      xor[to] = straight(2);
      xor[to + 1] = straight(1);
      xor[to + 2] = straight(0);
      xor[to + 3] = alpha;
      if (alpha === 0) {
        const byte = row * maskRow + (x >> 3);
        mask[byte] = (mask[byte] ?? 0) | (0x80 >> (x & 7));
      }
    }
  }
  header.writeUInt32LE(xor.length + mask.length, 20);
  return Buffer.concat([header, xor, mask]);
}

function ico(): Buffer {
  const images = ICO_SIZES.map((size) => ({
    size,
    data: size >= 256 ? appIcon('win', size) : bmpEntry(size),
  }));
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // icon
  header.writeUInt16LE(images.length, 4);
  let offset = 6 + images.length * 16;
  const directory = images.map(({ size, data }) => {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = size >= 256 ? 0 : size;
    entry.writeUInt16LE(1, 4); // planes
    entry.writeUInt16LE(32, 6); // bits per pixel
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += data.length;
    return entry;
  });
  return Buffer.concat([header, ...directory, ...images.map(({ data }) => data)]);
}

// --- Tray --------------------------------------------------------------------------------------------
// macOS: template images (black and alpha; the menu bar inverts them), 16 pt with @2x.
// Windows and Linux: colour icons, 16 px with @1.5x and @2x (Linux picks the largest). The tray code
// loads one set per OS, so each OS gets the variant for its usual taskbar: Windows 11's light taskbar,
// and the dark top bar of GNOME.
function traySet(dir: string, base: string, drawing: string, scales: [suffix: string, size: number][]): void {
  for (const [suffix, size] of scales)
    write(join(BUILD, 'tray', dir, `${base}${suffix}.png`), render(drawing, size));
}

const MAC_SCALES: [string, number][] = [
  ['', 16],
  ['@2x', 32],
];
const COLOUR_SCALES: [string, number][] = [
  ['', 16],
  ['@1.5x', 24],
  ['@2x', 32],
];

rmSync(join(BUILD, 'tray'), { recursive: true, force: true });
rmSync(join(BUILD, 'icons'), { recursive: true, force: true });

write(join(BUILD, 'icon.icns'), icns());
write(join(BUILD, 'icon.ico'), ico());
for (const size of [16, 24, 32, 48, 64, 128, 256, 512, 1024]) {
  write(join(BUILD, 'icons', `${size}x${size}.png`), appIcon('linux', size));
}

traySet('mac', 'trayTemplate', 'tray-template', MAC_SCALES);
traySet('mac', 'trayUnreadTemplate', 'tray-template-unread', MAC_SCALES);
traySet('win', 'tray', 'tray-light-bar', COLOUR_SCALES);
traySet('win', 'tray-unread', 'tray-light-bar-unread', COLOUR_SCALES);
traySet('linux', 'tray', 'tray-dark-bar', COLOUR_SCALES);
traySet('linux', 'tray-unread', 'tray-dark-bar-unread', COLOUR_SCALES);
