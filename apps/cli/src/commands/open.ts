// zamu open <TASK-KEY> (M9): opens a task's page in the desktop app when it is installed, else in the
// browser. The desktop app writes a marker file on each launch; when it is there, zamu opens the
// zamu:// link, which the app registered. --browser skips the app, and marks the address so that a web app
// set to hand task links to the desktop app leaves it in the browser. --print only prints the address.
// The Flatpak can't write the host's state folder, so its marker sits in its own folder under ~/.var/app.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  CLI_DESKTOP_MARKER_DIR,
  CLI_DESKTOP_MARKER_FILE_NAME,
  DESKTOP_APP_ID,
  DesktopMarkerFile,
  desktopLinkFromWebUrl,
  GetTaskInput,
  problem,
  stayInBrowser,
  taskWebPath,
} from '@zamu/contracts';
import { type CommandContext, emit } from '../context';
import { CliError, EXIT, usageError } from '../errors';
import { type FileIo, stateBase } from '../files';
import { parseInput, taskRef, withTaskRef } from './shared';

/** $XDG_STATE_HOME/zamu/desktop.json (~/.local/state/zamu/desktop.json), on every platform. */
export function desktopMarkerPath(io: FileIo): string {
  return join(stateBase(io), CLI_DESKTOP_MARKER_DIR, CLI_DESKTOP_MARKER_FILE_NAME);
}

/** Where the Flatpak writes it: its own XDG_STATE_HOME, ~/.var/app/io.reddevs.Zamu/.local/state. */
export function flatpakDesktopMarkerPath(io: FileIo): string {
  return join(
    io.homeDir,
    '.var',
    'app',
    DESKTOP_APP_ID,
    '.local',
    'state',
    CLI_DESKTOP_MARKER_DIR,
    CLI_DESKTOP_MARKER_FILE_NAME,
  );
}

async function readMarker(path: string): Promise<boolean> {
  try {
    return DesktopMarkerFile.safeParse(JSON.parse(await readFile(path, 'utf8'))).success;
  } catch {
    return false;
  }
}

/** True when the desktop app left a marker that reads as one. A missing or broken file means no app. */
export async function desktopAppInstalled(io: FileIo): Promise<boolean> {
  return (await readMarker(desktopMarkerPath(io))) || (await readMarker(flatpakDesktopMarkerPath(io)));
}

export async function openTask(
  context: CommandContext,
  key: string,
  options: { browser?: boolean; print?: boolean; project?: string },
): Promise<void> {
  if (options.browser && options.print) throw usageError('Pass --browser or --print, not both.');
  const ref = await taskRef(context, key, options.project);
  parseInput(GetTaskInput, ref);
  const client = await context.client();
  // The task first: it confirms the key and gives the app key and project of a Backlog.md id.
  const task = await withTaskRef(context, ref, (r) => client.tasks.get(parseInput(GetTaskInput, r)));
  // Read after the call: a stale clone match may have switched the login on the way.
  const slug = context.login?.workspace?.slug ?? (await client.me.get()).workspace.slug;
  const server = context.url ?? context.login?.url;
  if (!server) throw new Error('unreachable: the client sets the server URL');
  const webUrl = `${server}${taskWebPath(slug, task.project.key, task.key)}`;

  const app = !options.browser && !options.print && (await desktopAppInstalled(context.io));
  const url = app ? (desktopLinkFromWebUrl(webUrl) ?? webUrl) : webUrl;
  const opened = options.print ? 'printed' : app ? 'app' : 'browser';
  if (opened !== 'printed') {
    const open = context.io.openUrl;
    if (!open) throw openFailed(url, 'this zamu has no way to open addresses here');
    await open(options.browser ? stayInBrowser(webUrl) : url).catch((error: unknown) => {
      throw openFailed(url, error instanceof Error ? error.message : String(error));
    });
  }

  emit(context, 'open', { url, opened }, (data) => {
    if (data.opened === 'printed') return `${data.url}\n`;
    const where = data.opened === 'app' ? 'the desktop app' : 'the browser';
    return `Opened ${task.key} in ${where}: ${data.url}\n`;
  });
}

function openFailed(url: string, reason: string): CliError {
  return new CliError(problem('BAD_REQUEST', `Could not open ${url}: ${reason}`), EXIT.usage, [
    'zamu open KEY --print prints the address to open yourself.',
  ]);
}
