// Open at login (off by default). macOS and Windows have a login item API; Linux desktops read
// ~/.config/autostart/*.desktop. The app starts hidden in the tray when the OS launches it at login
// (--hidden, or macOS's wasOpenedAtLogin). Inside Flatpak, XDG_CONFIG_HOME points into the sandbox, so
// the entry goes to the host's folder, the one the manifest's xdg-config/autostart grant exposes.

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

/**
 * ~/.config/autostart, or $XDG_CONFIG_HOME/autostart. Under Flatpak it is the host's folder:
 * $HOST_XDG_CONFIG_HOME when the host sets one, else ~/.config, which xdg-config/autostart mounts at the
 * same path inside the sandbox.
 */
export function autostartPath({ env, homeDir }: Pick<AutostartInput, 'env' | 'homeDir'>): string {
  const xdg = env.FLATPAK_ID ? env.HOST_XDG_CONFIG_HOME : env.XDG_CONFIG_HOME;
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

/** The command that starts this build: the AppImage file, the Flatpak, or the installed binary. */
export function launchCommand({ env, execPath }: Pick<AutostartInput, 'env' | 'execPath'>): string[] {
  if (env.FLATPAK_ID) return ['flatpak', 'run', env.FLATPAK_ID];
  if (env.APPIMAGE) return [env.APPIMAGE];
  return [execPath];
}

/** The icon the package installed: the app id under Flatpak, the executable name for .deb and AppImage. */
export function linuxIconName(env: AutostartInput['env']): string {
  return linuxPackaging(env) === 'flatpak' && env.FLATPAK_ID ? env.FLATPAK_ID : LINUX_ICON_NAME;
}

export function autostartEntry(input: Pick<AutostartInput, 'env' | 'execPath'>): string {
  const exec = [...launchCommand(input), HIDDEN_ARG].map((arg) => quoteExecArg(arg)).join(' ');
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=Zamu',
    'Comment=Start Zamu in the tray',
    `Exec=${desktopString(exec)}`,
    `Icon=${linuxIconName(input.env)}`,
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
