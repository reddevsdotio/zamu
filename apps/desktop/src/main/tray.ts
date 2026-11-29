// The tray (menu bar on macOS, notification area on Windows, AppIndicator on Linux) and the badges.
// The menu (frames 083–086) shows "<server> · N unread", the latest three unread items, Open Inbox,
// Open Zamu, the server switcher, Pause notifications for 1 hour, Settings… and Quit. The icon switches
// between its read and unread variants (frames 097–098); the macOS dock shows the count and Windows
// puts a dot on the taskbar button. Icons come from the package (tray/ in the resources, A-04) and fall
// back to ones drawn in code.

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { DesktopPlatform, DesktopServer } from '@zamu/contracts/desktop';
import { Menu, type MenuItemConstructorOptions, type NativeImage, nativeImage, Tray } from 'electron';
import { ACCENT, BLACK, dotPng, INK, markPng } from './icons';
import { notificationText } from './notify';
import type { InboxItem, PollStatus } from './poller';

export interface TrayMenuState {
  platform: DesktopPlatform;
  /** The active server's name, null without servers. */
  serverName: string | null;
  servers: DesktopServer[];
  status: PollStatus;
  unread: number | null;
  latest: InboxItem[];
  /** Whether a workspace is known, so the Inbox can open. */
  hasWorkspace: boolean;
  notificationsOn: boolean;
  pausedUntil: number | null;
  now: number;
}

export interface TrayActions {
  openItem: (item: InboxItem) => void;
  openInbox: () => void;
  openZamu: () => void;
  switchServer: (id: string) => void;
  addServer: () => void;
  pause: () => void;
  resume: () => void;
  openSettings: () => void;
  quit: () => void;
}

export function clockTime(at: number): string {
  const date = new Date(at);
  return `${date.getHours()}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export function headerText(state: Pick<TrayMenuState, 'serverName' | 'status' | 'unread'>): string {
  if (!state.serverName) return 'Zamu';
  if (state.status === 'signed-out') return `${state.serverName} · not signed in`;
  if (state.status === 'failing') return `${state.serverName} · can't reach the server`;
  if (state.unread === null) return state.serverName;
  return `${state.serverName} · ${state.unread === 0 ? 'nothing unread' : `${state.unread} unread`}`;
}

/** Two lines on macOS ("Tomás Ferrer mentioned you" over "PAY-142 Retry failed payouts · 9:41"), one elsewhere. */
export function trayItemText(item: InboxItem, mac: boolean): { label: string; sublabel?: string } {
  const { title } = notificationText(item);
  const time = clockTime(Date.parse(item.createdAt));
  if (!mac) return { label: `${title} · ${time}` };
  return { label: title, sublabel: `${item.task.key} ${item.task.title} · ${time}` };
}

export function trayMenuTemplate(state: TrayMenuState, actions: TrayActions): MenuItemConstructorOptions[] {
  const mac = state.platform === 'mac';
  const key = (onMac: string, elsewhere: string) => (mac ? onMac : elsewhere);
  const items: MenuItemConstructorOptions[] = [{ label: headerText(state), enabled: false }];
  for (const item of state.latest.slice(0, 3)) {
    items.push({ ...trayItemText(item, mac), click: () => actions.openItem(item) });
  }
  if (state.hasWorkspace) {
    items.push({
      label: 'Open Inbox',
      accelerator: key('Command+I', 'Ctrl+I'),
      registerAccelerator: false,
      click: actions.openInbox,
    });
  }
  items.push({ type: 'separator' });
  items.push({
    label: 'Open Zamu',
    accelerator: key('Command+O', 'Ctrl+O'),
    registerAccelerator: false,
    click: actions.openZamu,
  });
  if (state.serverName) {
    items.push({
      label: `Server: ${state.serverName}`,
      submenu: [
        ...state.servers.map(
          (server): MenuItemConstructorOptions => ({
            label: server.name,
            type: 'radio',
            checked: server.active,
            click: () => actions.switchServer(server.id),
          }),
        ),
        { type: 'separator' },
        { label: 'Add server…', click: actions.addServer },
      ],
    });
  } else {
    items.push({ label: 'Add server…', click: actions.addServer });
  }
  const paused = state.pausedUntil !== null && state.pausedUntil > state.now;
  if (paused && state.pausedUntil !== null) {
    items.push({
      label: 'Resume notifications',
      sublabel: `Paused until ${clockTime(state.pausedUntil)}`,
      click: actions.resume,
    });
  } else {
    items.push({
      label: 'Pause notifications for 1 hour',
      enabled: state.notificationsOn,
      click: actions.pause,
    });
  }
  items.push({
    label: 'Settings…',
    accelerator: key('Command+,', 'Ctrl+,'),
    registerAccelerator: false,
    click: actions.openSettings,
  });
  items.push({ type: 'separator' });
  items.push({
    label: 'Quit Zamu',
    accelerator: key('Command+Q', 'Ctrl+Q'),
    registerAccelerator: false,
    click: actions.quit,
  });
  return items;
}

/**
 * Folder of the tray icons. A package has this OS's set in resources/tray (extraResources in
 * electron-builder.yml copies build/tray/<os> there); development reads build/tray/<os> directly.
 */
export function trayIconDir(
  platform: DesktopPlatform,
  isPackaged: boolean,
  resourcesPath: string,
  appPath: string,
): string {
  return isPackaged ? join(resourcesPath, 'tray') : join(appPath, 'build', 'tray', platform);
}

/** File names A-04's build/tray provides; macOS ones are template images (with @2x beside them). */
export function trayIconFile(platform: DesktopPlatform, unread: boolean): string {
  if (platform === 'mac') return unread ? 'trayUnreadTemplate.png' : 'trayTemplate.png';
  return unread ? 'tray-unread.png' : 'tray.png';
}

function drawnTrayIcon(platform: DesktopPlatform, unread: boolean): NativeImage {
  const mac = platform === 'mac';
  const colour = mac ? BLACK : INK;
  const image = nativeImage.createFromBuffer(markPng(16, colour, unread, mac ? BLACK : ACCENT), {
    scaleFactor: 1,
  });
  image.addRepresentation({ scaleFactor: 2, buffer: markPng(32, colour, unread, mac ? BLACK : ACCENT) });
  if (mac) image.setTemplateImage(true);
  return image;
}

export function trayIcon(platform: DesktopPlatform, unread: boolean, dir: string): NativeImage {
  const file = join(dir, trayIconFile(platform, unread));
  if (existsSync(file)) {
    const image = nativeImage.createFromPath(file);
    if (!image.isEmpty()) {
      if (platform === 'mac') image.setTemplateImage(true);
      return image;
    }
  }
  return drawnTrayIcon(platform, unread);
}

export interface BadgeTarget {
  platform: DesktopPlatform;
  setBadgeCount: (count: number) => void;
  /** Windows taskbar overlay; null clears it. */
  setOverlayIcon: (image: NativeImage | null, description: string) => void;
}

export function applyBadge(target: BadgeTarget, unread: number | null): void {
  const count = unread ?? 0;
  if (target.platform === 'win') {
    target.setOverlayIcon(
      count > 0 ? nativeImage.createFromBuffer(dotPng(16, ACCENT)) : null,
      count > 0 ? `${count} unread` : '',
    );
    return;
  }
  target.setBadgeCount(count);
}

/** The tray icon and its menu, rebuilt whenever the state changes. */
export class TrayController {
  private tray: Tray | null = null;
  private unreadIcon: boolean | null = null;

  constructor(
    private readonly platform: DesktopPlatform,
    private readonly iconDir: string,
    private readonly actions: TrayActions,
    private readonly onClick: () => void,
  ) {}

  update(state: TrayMenuState): void {
    const unread = (state.unread ?? 0) > 0;
    if (!this.tray) {
      this.tray = new Tray(trayIcon(this.platform, unread, this.iconDir));
      this.unreadIcon = unread;
      // Windows opens the window on a click and the menu on a right-click; elsewhere a click opens the menu.
      if (this.platform === 'win') this.tray.on('click', this.onClick);
    } else if (this.unreadIcon !== unread) {
      this.tray.setImage(trayIcon(this.platform, unread, this.iconDir));
      this.unreadIcon = unread;
    }
    this.tray.setToolTip(headerText(state));
    this.tray.setContextMenu(Menu.buildFromTemplate(trayMenuTemplate(state, this.actions)));
  }

  destroy(): void {
    this.tray?.destroy();
    this.tray = null;
  }
}
