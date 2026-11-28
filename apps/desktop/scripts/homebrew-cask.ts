// Writes the Homebrew cask (Casks/zamu-desktop.rb in the reddevsdotio/homebrew-tap repository) from
// docker/homebrew/zamu-desktop.rb.template: the version and the sha256 of each dmg on the GitHub release.
// The cask builds the dmg addresses from the version (Zamu-<version>-arm64.dmg and Zamu-<version>-x64.dmg,
// electron-builder's artifactName), so the release workflow downloads those two files to hash them.
//
//   node apps/desktop/scripts/homebrew-cask.ts --version 0.14.0 --arm64-sha256 HEX --x64-sha256 HEX \
//     --out Casks/zamu-desktop.rb
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const TEMPLATE = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../docker/homebrew/zamu-desktop.rb.template',
);

function fail(message: string): never {
  console.error(`homebrew-cask: ${message}`);
  process.exit(1);
}

const { values } = parseArgs({
  options: {
    version: { type: 'string' },
    'arm64-sha256': { type: 'string' },
    'x64-sha256': { type: 'string' },
    out: { type: 'string' },
  },
});
const { version = '', 'arm64-sha256': arm64 = '', 'x64-sha256': x64 = '', out } = values;

// Release candidates never reach the cask.
if (!/^\d+\.\d+\.\d+$/.test(version)) fail(`--version needs X.Y.Z, got "${version}"`);
for (const [name, value] of [
  ['--arm64-sha256', arm64],
  ['--x64-sha256', x64],
] as const) {
  if (!/^[0-9a-f]{64}$/.test(value)) fail(`${name} needs 64 lowercase hex characters, got "${value}"`);
}
if (arm64 === x64) fail('the arm64 and x64 dmgs have the same sha256; one of them is the wrong file');
if (!out) fail('--out needs the path of the cask to write');

const cask = readFileSync(TEMPLATE, 'utf8')
  .replaceAll('@VERSION@', version)
  .replaceAll('@SHA256_ARM64@', arm64)
  .replaceAll('@SHA256_X64@', x64);
const leftover = cask.match(/@[A-Z0-9_]+@/);
if (leftover) fail(`the template has a placeholder this script does not fill: ${leftover[0]}`);

mkdirSync(dirname(resolve(out)), { recursive: true });
writeFileSync(out, cask);
console.log(`wrote ${out} for zamu-desktop ${version}`);
