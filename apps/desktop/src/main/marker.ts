// Tells the zamu CLI that the desktop app is installed: on each launch the app writes
// $XDG_STATE_HOME/zamu/desktop.json (~/.local/state/zamu/desktop.json without it, on every OS) with its
// version and the zamu:// scheme, and `zamu open` then opens zamu:// links instead of the browser. The
// folder rule is the CLI's (apps/cli/src/files.ts). Inside Flatpak, XDG_STATE_HOME is the app's own
// ~/.var/app/io.reddevs.Zamu/.local/state, which the sandbox may write without extra permissions; the CLI
// looks there as well.

import { mkdir, rename, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import {
  CLI_DESKTOP_MARKER_DIR,
  CLI_DESKTOP_MARKER_FILE_NAME,
  type DesktopMarkerFile,
} from '@zamu/contracts/cli';
import { DESKTOP_URL_SCHEME } from '@zamu/contracts/desktop-links';

export interface MarkerEnv {
  env: Readonly<Record<string, string | undefined>>;
  homeDir: string;
}

/** The folder the CLI reads state from, as the CLI computes it. */
export function stateBase({ env, homeDir }: MarkerEnv): string {
  const xdg = env.XDG_STATE_HOME;
  return xdg && isAbsolute(xdg) ? xdg : join(homeDir, '.local', 'state');
}

export function markerPath(input: MarkerEnv): string {
  return join(stateBase(input), CLI_DESKTOP_MARKER_DIR, CLI_DESKTOP_MARKER_FILE_NAME);
}

export function markerContents(version: string): DesktopMarkerFile {
  return { version, scheme: DESKTOP_URL_SCHEME as 'zamu' };
}

/** Writes the marker; a failure is logged and never stops the app. */
export async function writeMarker(input: MarkerEnv & { version: string }): Promise<string | null> {
  const path = markerPath(input);
  try {
    await mkdir(join(stateBase(input), CLI_DESKTOP_MARKER_DIR), { recursive: true, mode: 0o700 });
    const temporary = `${path}.${process.pid}.tmp`;
    await writeFile(temporary, `${JSON.stringify(markerContents(input.version), null, 2)}\n`, {
      mode: 0o644,
    });
    await rename(temporary, path);
    return path;
  } catch (error) {
    console.error(`Could not write ${path}:`, (error as Error).message);
    return null;
  }
}
