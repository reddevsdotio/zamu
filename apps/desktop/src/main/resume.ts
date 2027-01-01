// Keeps the person's place across Restart now: the update card says "Your place in the app is kept". The
// page on screen goes to resume.json before the installer runs, and the next launch opens it instead of the
// server's home. It is read once and only for an hour, so a launch long after a failed update starts at
// home as usual.

import { rmSync } from 'node:fs';
import { z } from 'zod';
import { readJsonFile, writeJsonFile } from './json-file';
import type { SavedServer } from './servers';

export const RESUME_MAX_AGE_MS = 60 * 60_000;

const ResumeFile = z.object({ serverId: z.string(), path: z.string(), savedAt: z.number() });

/** The path, query and hash of a page of this origin; null for any other page. */
export function pathOn(origin: string, url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url, origin);
  } catch {
    return null;
  }
  return parsed.origin === origin ? `${parsed.pathname}${parsed.search}${parsed.hash}` : null;
}

/** Remembers the page a server's view shows. A failure is logged and never stops the update. */
export function saveResume(file: string, server: SavedServer, url: string, now = Date.now()): void {
  const path = pathOn(server.url, url);
  if (path === null) return;
  try {
    writeJsonFile(file, { serverId: server.id, path, savedAt: now });
  } catch (error) {
    console.error(`Could not write ${file}:`, (error as Error).message);
  }
}

/** The page to open on this launch for the active server, if there is one. Forgets it either way. */
export function takeResume(
  file: string,
  active: SavedServer | undefined,
  now = Date.now(),
): string | undefined {
  const parsed = ResumeFile.safeParse(readJsonFile(file));
  rmSync(file, { force: true });
  if (!parsed.success || !active || parsed.data.serverId !== active.id) return undefined;
  const age = now - parsed.data.savedAt;
  if (age < 0 || age > RESUME_MAX_AGE_MS) return undefined;
  return pathOn(active.url, parsed.data.path) ?? undefined;
}
