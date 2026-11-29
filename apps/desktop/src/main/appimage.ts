// AppImage self-integration. An AppImage installs nothing, so on start the app writes its own desktop
// entry ($XDG_DATA_HOME/applications/io.reddevs.Zamu.desktop, ~/.local/share without it) and icon, and
// makes itself the zamu:// handler; that is what lets the browser and `zamu open` hand links to it. The
// entry points at the AppImage file, so it is rewritten only when that file moved. The .deb and Flatpak
// install their own entries and skip this.

import { execFile } from 'node:child_process';
import { copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { DESKTOP_URL_SCHEME } from '@zamu/contracts/desktop-links';
import {
  AUTOSTART_FILE_NAME,
  desktopString,
  LINUX_ICON_NAME,
  linuxPackaging,
  quoteExecArg,
} from './login-items';

/** The desktop file name Electron registers as the scheme handler (extraMetadata.desktopName). */
export const DESKTOP_FILE_NAME = AUTOSTART_FILE_NAME;
const ICON_SIZE = '512x512';

export interface AppImageInput {
  env: Readonly<Record<string, string | undefined>>;
  homeDir: string;
  /** process.resourcesPath: <AppDir>/resources inside the mounted AppImage. */
  resourcesPath: string;
}

/** Runs a command and resolves either way; a missing tool or a failure is not an error here. */
export type RunCommand = (file: string, args: string[], env: NodeJS.ProcessEnv) => Promise<void>;

export interface AppImagePaths {
  desktopFile: string;
  applicationsDir: string;
  icon: string;
  /** The icon inside the mounted AppImage. */
  sourceIcon: string;
}

export function appImagePaths({ env, homeDir, resourcesPath }: AppImageInput): AppImagePaths {
  const data =
    env.XDG_DATA_HOME && isAbsolute(env.XDG_DATA_HOME) ? env.XDG_DATA_HOME : join(homeDir, '.local', 'share');
  const appDir = env.APPDIR && isAbsolute(env.APPDIR) ? env.APPDIR : dirname(resourcesPath);
  const iconPath = join('icons', 'hicolor', ICON_SIZE, 'apps', `${LINUX_ICON_NAME}.png`);
  const applicationsDir = join(data, 'applications');
  return {
    applicationsDir,
    desktopFile: join(applicationsDir, DESKTOP_FILE_NAME),
    icon: join(data, iconPath),
    sourceIcon: join(appDir, 'usr', 'share', iconPath),
  };
}

export function appImageDesktopEntry(appImage: string): string {
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=Zamu',
    'Comment=Zamu for desktop',
    `Exec=${desktopString(`${quoteExecArg(appImage, true)} %U`)}`,
    `Icon=${LINUX_ICON_NAME}`,
    'Terminal=false',
    'Categories=Office;ProjectManagement;',
    'Keywords=zamu;tasks;projects;inbox;',
    `MimeType=x-scheme-handler/${DESKTOP_URL_SCHEME};`,
    `StartupWMClass=${DESKTOP_FILE_NAME.replace(/\.desktop$/, '')}`,
    '',
  ].join('\n');
}

const runQuietly: RunCommand = (file, args, env) =>
  new Promise((resolve) => {
    execFile(file, args, { env, timeout: 10_000 }, () => resolve());
  });

/**
 * Writes the desktop entry and icon when running from an AppImage and the entry is missing or names
 * another file. Resolves to whether it wrote anything; failures are logged and never stop the app.
 */
export async function integrateAppImage(
  input: AppImageInput,
  run: RunCommand = runQuietly,
): Promise<boolean> {
  const appImage = input.env.APPIMAGE;
  if (linuxPackaging(input.env) !== 'appimage' || !appImage) return false;
  const paths = appImagePaths(input);
  const entry = appImageDesktopEntry(appImage);
  try {
    const current = await readFile(paths.desktopFile, 'utf8').catch(() => null);
    if (current === entry) return false;

    try {
      await mkdir(dirname(paths.icon), { recursive: true });
      await copyFile(paths.sourceIcon, paths.icon);
    } catch (error) {
      console.error('AppImage icon not copied:', (error as Error).message);
    }

    await mkdir(paths.applicationsDir, { recursive: true });
    const temporary = `${paths.desktopFile}.${process.pid}.tmp`;
    await writeFile(temporary, entry, { mode: 0o644 });
    await rename(temporary, paths.desktopFile);
  } catch (error) {
    console.error('AppImage integration failed:', (error as Error).message);
    return false;
  }

  // Host tools, so not the AppImage's bundled libraries.
  const env = Object.fromEntries(Object.entries(input.env).filter(([name]) => name !== 'LD_LIBRARY_PATH'));
  await run('xdg-mime', ['default', DESKTOP_FILE_NAME, `x-scheme-handler/${DESKTOP_URL_SCHEME}`], env);
  await run('update-desktop-database', [paths.applicationsDir], env);
  return true;
}
