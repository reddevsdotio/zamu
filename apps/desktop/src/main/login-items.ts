// Open at login (off by default). macOS and Windows have a login item API; Linux desktops read
// ~/.config/autostart/*.desktop. The app starts hidden in the tray when the OS launches it at login
// (--hidden, or macOS's wasOpenedAtLogin). The .deb and the AppImage write the autostart entry here; a
// Flatpak can't reach that folder and asks the Background portal instead (background-portal.ts).

import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';

export const HIDDEN_ARG = '--hidden';
export const AUTOSTART_FILE_NAME = 'io.reddevs.Zamu.desktop';
/** The icon name the .deb and the AppImage install (linux.executableName in electron-builder.yml). */
export const LINUX_ICON_NAME = 'zamu-desktop';

export type LinuxPackaging = 'flatpak' | 'appimage' | 'deb';

export interface AutostartInput {
  env: Readonly<Record<string, string | undefined>>;
  homeDir: string;
  execPath: string;
}

/** How this Linux build was installed: Flatpak and the AppImage runtime set their variables. */
export function linuxPackaging(env: AutostartInput['env']): LinuxPackaging {
  if (env.FLATPAK_ID) return 'flatpak';
  if (env.APPIMAGE) return 'appimage';
  return 'deb';
}

/** ~/.config/autostart, or $XDG_CONFIG_HOME/autostart. */
export function autostartPath({ env, homeDir }: Pick<AutostartInput, 'env' | 'homeDir'>): string {
  const xdg = env.XDG_CONFIG_HOME;
  const config = xdg && isAbsolute(xdg) ? xdg : join(homeDir, '.config');
  return join(config, 'autostart', AUTOSTART_FILE_NAME);
}

/** Quotes an argument of a desktop entry's Exec key; `always` quotes plain paths too. */
export function quoteExecArg(arg: string, always = false): string {
  const escaped = arg.replace(/%/g, '%%');
  if (!always && /^[A-Za-z0-9_@+=:,./-]+$/.test(escaped)) return escaped;
  return `"${escaped.replace(/(["`$\\])/g, '\\$1')}"`;
}

/**
 * Escapes a desktop entry string value. The spec applies this before the Exec quoting rules, so a
 * backslash from quoteExecArg is written twice.
 */
export function desktopString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t');
}

/** The command that starts this build: the AppImage file or the installed binary. */
export function launchCommand({ env, execPath }: Pick<AutostartInput, 'env' | 'execPath'>): string[] {
  if (env.APPIMAGE) return [env.APPIMAGE];
  return [execPath];
}

export function autostartEntry(input: Pick<AutostartInput, 'env' | 'execPath'>): string {
  const exec = [...launchCommand(input), HIDDEN_ARG].map((arg) => quoteExecArg(arg)).join(' ');
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=Zamu',
    'Comment=Start Zamu in the tray',
    `Exec=${desktopString(exec)}`,
    `Icon=${LINUX_ICON_NAME}`,
    'Terminal=false',
    'X-GNOME-Autostart-enabled=true',
    '',
  ].join('\n');
}

export async function setLinuxAutostart(enabled: boolean, input: AutostartInput): Promise<void> {
  const path = autostartPath(input);
  if (!enabled) {
    await rm(path, { force: true });
    return;
  }
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, autostartEntry(input), { mode: 0o644 });
}

/** Whether the OS started this run at login, so the window stays hidden. */
export function launchedAtLogin(argv: readonly string[], macOpenedAtLogin: boolean): boolean {
  return macOpenedAtLogin || argv.includes(HIDDEN_ARG);
}
