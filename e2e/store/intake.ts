// Pushes the store screenshots to Capture Intake with its `intake` CLI, found on PATH. The CLI reads the
// server from CAPTURE_INTAKE_URL and its token from its own configuration; intake.config.json at the repository
// root names the project. A pass key is <version>/<platform>/store, as in 0.15.0/linux/store, and the pass must
// be open (intake pass open <key>) before anything is pushed. Each <slot>.png goes to the slot of that name in
// English.
//
// The spec calls these functions when INTAKE_PASS is set. On a host where the spec runs in a container without
// the CLI, push the folder it wrote afterwards:
//
//   node e2e/store/intake.ts <pass key> <folder>
//
// Only node: imports, so Node runs this file as it is.
import { execFileSync, spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { basename, join } from 'node:path';

/** The oldest CLI that knows project definitions and store passes for any platform the project names. */
export const MIN_INTAKE_VERSION = '0.9.0';

/** The Capture Intake platform slug of this OS, as the definitions name it. */
export function intakePlatform(platform: NodeJS.Platform = process.platform): 'linux' | 'macos' | 'windows' {
  if (platform === 'darwin') return 'macos';
  if (platform === 'win32') return 'windows';
  return 'linux';
}

/** -1, 0 or 1 as `a` is older than, the same as or newer than `b` (X.Y.Z, pre-release suffixes ignored). */
export function compareVersions(a: string, b: string): number {
  const parts = (version: string) =>
    version
      .split('-')[0]
      ?.split('.')
      .map((part) => Number(part) || 0) ?? [];
  const [left, right] = [parts(a), parts(b)];
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return Math.sign(difference);
  }
  return 0;
}

/**
 * Checks a pass key for this machine: a store pass of the platform the shots are taken on. A Linux run
 * pushed to a macOS pass would put one OS's window in another's listing.
 */
export function checkPassKey(key: string, platform = intakePlatform()): void {
  const match = /^([^/]+)\/([a-z0-9-]+)\/store$/.exec(key);
  if (!match) {
    throw new Error(`INTAKE_PASS must be a store pass key, <version>/<platform>/store (got "${key}")`);
  }
  if (match[2] !== platform) {
    throw new Error(
      `INTAKE_PASS names ${match[2]}, but the shots are taken on ${platform}: use */${platform}/store`,
    );
  }
}

/** Runs the intake CLI and returns what it printed; throws with its own message on a failure. */
function intake(args: string[]): string {
  const result = spawnSync('intake', args, { encoding: 'utf8', shell: process.platform === 'win32' });
  if (result.error && (result.error as NodeJS.ErrnoException).code === 'ENOENT') {
    throw new Error(
      `The Capture Intake CLI (intake) is not on PATH. Install version ${MIN_INTAKE_VERSION} or later, or unset INTAKE_PASS.`,
    );
  }
  if (result.status !== 0) {
    const output = `${result.stderr ?? ''}${result.stdout ?? ''}`.trim();
    throw new Error(`intake ${args.join(' ')} failed (exit ${result.status}): ${output}`);
  }
  return result.stdout;
}

/**
 * Before any shot is taken: the CLI is there and recent enough, the server is set, and the pass is open and
 * has every slot the spec fills.
 */
export function checkIntake(key: string, slots: readonly string[]): void {
  checkPassKey(key);
  const version = intake(['--version']).trim().replace(/^v/, '');
  if (!/^\d+\.\d+/.test(version) || compareVersions(version, MIN_INTAKE_VERSION) < 0) {
    throw new Error(
      `intake ${version} is too old: the store screenshots need ${MIN_INTAKE_VERSION} or later`,
    );
  }
  if (!process.env.CAPTURE_INTAKE_URL) {
    throw new Error('CAPTURE_INTAKE_URL is not set: export the address of your Capture Intake server');
  }
  const pass = JSON.parse(intake(['pass', 'show', key, '--json'])) as {
    state: string;
    definition: { slots: { slug: string }[] };
  };
  if (pass.state !== 'open') throw new Error(`The pass ${key} is ${pass.state}: open a new one first`);
  const known = new Set(pass.definition.slots.map((slot) => slot.slug));
  const missing = slots.filter((slot) => !known.has(slot));
  if (missing.length > 0) {
    throw new Error(
      `The pass ${key} has no slot ${missing.join(', ')}: run intake project sync, then open the pass again`,
    );
  }
}

/** Pushes one screenshot to its slot in English; returns the CLI's line about it. */
export function pushShot(key: string, slot: string, file: string): string {
  return intake(['push', key, '--language', 'en', '--slot', slot, file]).trim();
}

// node e2e/store/intake.ts <pass key> <folder>: pushes every <slot>.png of the folder.
if (process.argv[1] && basename(process.argv[1]) === 'intake.ts') {
  const [key, folder] = process.argv.slice(2);
  if (!key || !folder) {
    console.error('Usage: node e2e/store/intake.ts <version>/<platform>/store <folder of <slot>.png>');
    process.exit(2);
  }
  const files = readdirSync(folder).filter((name) => name.endsWith('.png'));
  const slots = files.map((name) => name.slice(0, -'.png'.length));
  checkIntake(key, slots);
  for (const [index, slot] of slots.entries())
    console.log(pushShot(key, slot, join(folder, files[index] ?? '')));
  execFileSync('intake', ['pass', 'show', key], { stdio: 'inherit', shell: process.platform === 'win32' });
}
