// Opens an address with the operating system's opener (M9, zamu open): `open` on macOS, `start`
// through cmd on Windows, `xdg-open` elsewhere. Run with execFile, never through a shell, so nothing in
// the address is read as a command.
import { execFile } from 'node:child_process';

export interface OpenCommand {
  file: string;
  args: string[];
  /** Windows only: cmd reads its own command line, so the arguments go through as written. */
  verbatim: boolean;
}

/**
 * The command that opens `url` on `platform`. On Windows, start takes the first quoted argument as
 * the window title, hence the empty "" before the address; the address is quoted so cmd keeps & and
 * ? in it. /d skips cmd's AutoRun commands. zamu only opens addresses it built, where URL encoding has
 * turned any " into %22.
 */
export function openCommand(url: string, platform: NodeJS.Platform = process.platform): OpenCommand {
  if (platform === 'darwin') return { file: 'open', args: [url], verbatim: false };
  if (platform === 'win32') {
    return { file: 'cmd', args: ['/d', '/c', 'start', '""', `"${url}"`], verbatim: true };
  }
  return { file: 'xdg-open', args: [url], verbatim: false };
}

/** Opens `url` and resolves once the opener has exited; rejects when it can't run or fails. */
export function systemOpenUrl(url: string, platform: NodeJS.Platform = process.platform): Promise<void> {
  const command = openCommand(url, platform);
  return new Promise((resolve, reject) => {
    execFile(
      command.file,
      command.args,
      { windowsVerbatimArguments: command.verbatim, windowsHide: true },
      (error) => (error ? reject(error) : resolve()),
    );
  });
}
