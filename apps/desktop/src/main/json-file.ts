// Small JSON files in the app's data folder (servers.json, settings.json). Reads never throw: a missing
// file reads as null, and a file that isn't JSON is moved aside (so the next write doesn't destroy what
// a person might recover) and reads as null too. Writes land through a temporary file renamed over the
// old one, so a crash mid-write never leaves half a file.

import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export function readJsonFile(path: string, now: () => Date = () => new Date()): unknown {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    console.error(`Could not read ${path}:`, (error as Error).message);
    return null;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    const aside = `${path}.unreadable-${now().toISOString().replace(/[:.]/g, '-')}`;
    try {
      renameSync(path, aside);
      console.error(`${path} is not valid JSON; moved it to ${aside}.`);
    } catch {
      // Leave it; the next write replaces it.
    }
    return null;
  }
}

export function writeJsonFile(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
    renameSync(temporary, path);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}
