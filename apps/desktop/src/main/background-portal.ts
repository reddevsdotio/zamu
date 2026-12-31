// Open at login inside Flatpak, through the Background portal (org.freedesktop.portal.Background). The
// sandbox can't write ~/.config/autostart without a filesystem grant Flathub won't give, so the app asks the
// portal, which writes the autostart entry itself (`flatpak run --command=<launcher> io.reddevs.Zamu
// --hidden`). The desktop may ask the person first; the answer comes back as a Response signal on a request
// object. https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.Background.html

import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import {
  DBusConnection,
  type DBusMessage,
  type DBusValue,
  MESSAGE_TYPE,
  socketPathFromAddress,
} from './dbus';
import { HIDDEN_ARG } from './login-items';

export const PORTAL_BUS_NAME = 'org.freedesktop.portal.Desktop';
export const PORTAL_PATH = '/org/freedesktop/portal/desktop';
export const BACKGROUND_INTERFACE = 'org.freedesktop.portal.Background';
export const REQUEST_INTERFACE = 'org.freedesktop.portal.Request';
/**
 * The command the autostart entry runs inside the sandbox: the manifest's own `command`, which
 * flatpak-builder copies to /app/manifest.json. electron-builder's bundle names it `electron-wrapper` (a
 * zypak launcher; /app/bin/zamu-desktop there is the bare Electron binary). Without the file, a Flathub
 * build's `zamu-desktop` launcher.
 */
export const FLATPAK_MANIFEST = '/app/manifest.json';
export const FLATPAK_COMMAND = 'zamu-desktop';

export async function flatpakCommand(
  read: (path: string) => Promise<string> = (path) => readFile(path, 'utf8'),
) {
  try {
    const { command } = JSON.parse(await read(FLATPAK_MANIFEST)) as { command?: unknown };
    if (typeof command === 'string' && /^[A-Za-z0-9._+-]+$/.test(command)) return command;
  } catch {
    // No manifest, or not one we can read: the default name.
  }
  return FLATPAK_COMMAND;
}
/** How long the person has to answer the desktop's question. */
export const RESPONSE_TIMEOUT_MS = 5 * 60_000;

export interface AutostartRequest {
  enabled: boolean;
  env: Readonly<Record<string, string | undefined>>;
  uid: number;
  /** The command in /app/bin that starts the app; flatpakCommand() finds it. */
  command: string;
  timeoutMs?: number;
}

/** The request object the portal will use: the caller's unique name without ':' and with '_' for '.'. */
export function requestPath(uniqueName: string, token: string): string {
  return `${PORTAL_PATH}/request/${uniqueName.replace(/^:/, '').replace(/\./g, '_')}/${token}`;
}

export function backgroundOptions(
  enabled: boolean,
  token: string,
  command: string,
): [string, { signature: string; value: DBusValue }][] {
  return [
    ['handle_token', { signature: 's', value: token }],
    ['reason', { signature: 's', value: 'Start Zamu in the tray when you log in' }],
    ['autostart', { signature: 'b', value: enabled }],
    ['commandline', { signature: 'as', value: [command, HIDDEN_ARG] }],
    ['dbus-activatable', { signature: 'b', value: false }],
  ];
}

/** Whether the Response grants what was asked: 0 is success, and `autostart` echoes the outcome. */
export function autostartGranted(enabled: boolean, response: DBusMessage): boolean {
  const [code, results] = response.body;
  if (code !== 0) return false;
  if (!enabled) return true;
  const entry = Array.isArray(results)
    ? (results as [DBusValue, { value: DBusValue }][]).find(([key]) => key === 'autostart')
    : undefined;
  return entry?.[1]?.value === true;
}

/**
 * What came of a request: `granted`, `refused` when the desktop or the person said no, or `failed` when the
 * bus or the portal couldn't be reached or didn't answer in time.
 */
export type AutostartOutcome = 'granted' | 'refused' | 'failed';

/** Asks the portal to turn open at login on or off. It never throws. */
export async function requestAutostart(request: AutostartRequest): Promise<AutostartOutcome> {
  const socketPath = socketPathFromAddress(request.env.DBUS_SESSION_BUS_ADDRESS ?? '');
  if (!socketPath) {
    console.error('Open at login: no D-Bus session bus address.');
    return 'failed';
  }
  let connection: DBusConnection | null = null;
  try {
    connection = await DBusConnection.open(socketPath, request.uid);
    const token = `zamu_${randomBytes(8).toString('hex')}`;
    let path = requestPath(connection.uniqueName, token);
    const responses: DBusMessage[] = [];
    let wake: (() => void) | null = null;
    connection.onMessage((message) => {
      if (
        message.type === MESSAGE_TYPE.signal &&
        message.interface === REQUEST_INTERFACE &&
        message.member === 'Response'
      ) {
        responses.push(message);
        wake?.();
      }
    });
    // Subscribe before the call so a quick answer can't be missed.
    await connection.call({
      destination: 'org.freedesktop.DBus',
      path: '/org/freedesktop/DBus',
      interface: 'org.freedesktop.DBus',
      member: 'AddMatch',
      signature: 's',
      body: [`type='signal',interface='${REQUEST_INTERFACE}',member='Response'`],
    });
    const reply = await connection.call({
      destination: PORTAL_BUS_NAME,
      path: PORTAL_PATH,
      interface: BACKGROUND_INTERFACE,
      member: 'RequestBackground',
      signature: 'sa{sv}',
      body: ['', backgroundOptions(request.enabled, token, request.command)],
    });
    // Old portals return a path of their own choosing.
    if (typeof reply.body[0] === 'string') path = reply.body[0];
    const response = await new Promise<DBusMessage | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), request.timeoutMs ?? RESPONSE_TIMEOUT_MS);
      const check = () => {
        const found = responses.find((message) => message.path === path);
        if (!found) return;
        clearTimeout(timer);
        resolve(found);
      };
      wake = check;
      check();
    });
    if (!response) {
      console.error('Open at login: the Background portal did not answer.');
      return 'failed';
    }
    return autostartGranted(request.enabled, response) ? 'granted' : 'refused';
  } catch (error) {
    console.error(
      'Open at login: the Background portal failed:',
      error instanceof Error ? error.message : error,
    );
    return 'failed';
  } finally {
    connection?.close();
  }
}
