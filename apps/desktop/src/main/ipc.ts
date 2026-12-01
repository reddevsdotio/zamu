// IPC handlers behind the two preloads. Every message is checked twice before it reaches the app:
// the sender must be the right kind of view showing the right origin in its top frame (app://zamu for
// window.zamuApp, the view's own server for window.zamuDesktop), and the arguments must match the
// channel's schema. Anything else is dropped, and invoke calls reject with a plain error.

import type { DesktopServer } from '@zamu/contracts/desktop';
import { z } from 'zod';
import type {
  AppSettings,
  CheckServerResult,
  OfflineState,
  PendingLink,
  UpdateStatus,
} from '../shared/app-api';
import { APP_ORIGIN } from '../shared/app-api';
import { APP_CHANNELS, DESKTOP_CHANNELS } from '../shared/channels';
import { ServerId, ServerName, WorkspaceSlugText } from './servers';
import { SettingsPatch } from './settings';
import { originOf } from './window';

const Address = z.string().max(2048);

/** The argument list each channel accepts. */
export const IPC_ARGS = {
  [APP_CHANNELS.checkServer]: z.tuple([Address]),
  [APP_CHANNELS.addServer]: z.tuple([z.strictObject({ url: Address, name: z.string().max(200).optional() })]),
  [APP_CHANNELS.listServers]: z.tuple([]),
  [APP_CHANNELS.renameServer]: z.tuple([ServerId, ServerName]),
  [APP_CHANNELS.removeServer]: z.tuple([ServerId]),
  [APP_CHANNELS.activate]: z.tuple([ServerId]),
  [APP_CHANNELS.getSettings]: z.tuple([]),
  [APP_CHANNELS.setSettings]: z.tuple([SettingsPatch]),
  [APP_CHANNELS.updateStatus]: z.tuple([]),
  [APP_CHANNELS.checkForUpdates]: z.tuple([]),
  [APP_CHANNELS.restartToUpdate]: z.tuple([]),
  [APP_CHANNELS.pendingLink]: z.tuple([]),
  [APP_CHANNELS.acceptLink]: z.tuple([]),
  [APP_CHANNELS.openLinkInBrowser]: z.tuple([]),
  [APP_CHANNELS.dismissLink]: z.tuple([]),
  [APP_CHANNELS.offlineState]: z.tuple([]),
  [APP_CHANNELS.retryNow]: z.tuple([]),
  [DESKTOP_CHANNELS.servers]: z.tuple([]),
  [DESKTOP_CHANNELS.switchServer]: z.tuple([ServerId]),
  [DESKTOP_CHANNELS.addServer]: z.tuple([]),
  [DESKTOP_CHANNELS.openSettings]: z.tuple([]),
  [DESKTOP_CHANNELS.workspaceChanged]: z.tuple([WorkspaceSlugText]),
  [DESKTOP_CHANNELS.updateReadyVersion]: z.tuple([]),
  [DESKTOP_CHANNELS.restartToUpdate]: z.tuple([]),
} as const;

export type IpcChannel = keyof typeof IPC_ARGS;
export type IpcArgs<C extends IpcChannel> = z.output<(typeof IPC_ARGS)[C]>;

/** Parses a channel's arguments; null when they don't fit. */
export function parseIpcArgs<C extends IpcChannel>(channel: C, args: readonly unknown[]): IpcArgs<C> | null {
  const schema = IPC_ARGS[channel] as unknown as z.ZodType<IpcArgs<C>>;
  const parsed = schema.safeParse(args);
  return parsed.success ? parsed.data : null;
}

/** What the main process does for each call. */
export interface IpcHandlers {
  checkServer(address: string): Promise<CheckServerResult>;
  addServer(input: { url: string; name?: string }): Promise<DesktopServer>;
  listServers(): DesktopServer[];
  renameServer(id: string, name: string): DesktopServer;
  removeServer(id: string): Promise<void>;
  activate(id: string): void;
  getSettings(): AppSettings;
  setSettings(patch: SettingsPatch): Promise<AppSettings>;
  updateStatus(): UpdateStatus;
  checkForUpdates(): Promise<UpdateStatus>;
  restartToUpdate(): void;
  pendingLink(): PendingLink | null;
  acceptLink(): Promise<CheckServerResult>;
  openLinkInBrowser(): void;
  dismissLink(): void;
  offlineState(): OfflineState | null;
  retryNow(): void;
  /** From a server's page. */
  switchServer(id: string): void;
  showAddServer(): void;
  showSettings(): void;
  workspaceChanged(serverId: string, slug: string): void;
  updateReadyVersion(): string | null;
}

/** The sender facts the checks need, read from Electron's IPC event. */
export interface SenderInfo {
  webContentsId: number;
  /** URL of the frame that sent the message; null when it is gone. */
  frameUrl: string | null;
  /** Whether that frame is the view's top frame. */
  isTopFrame: boolean;
}

export interface SenderChecks {
  isAppView(webContentsId: number): boolean;
  /** The saved server a view belongs to and its origin. */
  serverOfView(webContentsId: number): { id: string; origin: string } | null;
}

/** Whether an app:// page in the app view sent this. */
export function isTrustedAppSender(sender: SenderInfo, checks: SenderChecks): boolean {
  return (
    sender.isTopFrame && checks.isAppView(sender.webContentsId) && originOf(sender.frameUrl) === APP_ORIGIN
  );
}

/** The server whose own page, in its own view, sent this; null for anyone else. */
export function trustedServerSender(sender: SenderInfo, checks: SenderChecks): string | null {
  if (!sender.isTopFrame) return null;
  const server = checks.serverOfView(sender.webContentsId);
  if (!server) return null;
  return originOf(sender.frameUrl) === server.origin ? server.id : null;
}

/** The subset of ipcMain the registration uses. */
export interface IpcMainLike {
  handle(
    channel: string,
    listener: (event: Electron.IpcMainInvokeEvent, ...args: unknown[]) => unknown,
  ): void;
  on(channel: string, listener: (event: Electron.IpcMainEvent, ...args: unknown[]) => void): unknown;
}

export function senderInfo(event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): SenderInfo {
  const frame = event.senderFrame;
  return {
    webContentsId: event.sender.id,
    frameUrl: frame && !frame.isDestroyed() ? frame.url : null,
    isTopFrame: Boolean(frame && !frame.isDestroyed() && frame.parent === null),
  };
}

class RefusedError extends Error {
  constructor() {
    super('Refused.');
    this.name = 'RefusedError';
  }
}

export function registerIpc(
  ipcMain: IpcMainLike,
  checks: SenderChecks,
  handlers: IpcHandlers,
  getSender: (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) => SenderInfo = senderInfo,
): void {
  const app = <C extends IpcChannel>(channel: C, run: (args: IpcArgs<C>) => unknown) => {
    ipcMain.handle(channel, (event, ...raw) => {
      if (!isTrustedAppSender(getSender(event), checks)) throw new RefusedError();
      const args = parseIpcArgs(channel, raw);
      if (!args) throw new Error(`Invalid arguments for ${channel}.`);
      return run(args);
    });
  };
  const appSend = <C extends IpcChannel>(channel: C, run: (args: IpcArgs<C>) => void) => {
    ipcMain.on(channel, (event, ...raw) => {
      if (!isTrustedAppSender(getSender(event), checks)) return;
      const args = parseIpcArgs(channel, raw);
      if (args) run(args);
    });
  };
  const serverInvoke = <C extends IpcChannel>(
    channel: C,
    run: (serverId: string, args: IpcArgs<C>) => unknown,
  ) => {
    ipcMain.handle(channel, (event, ...raw) => {
      const serverId = trustedServerSender(getSender(event), checks);
      if (!serverId) throw new RefusedError();
      const args = parseIpcArgs(channel, raw);
      if (!args) throw new Error(`Invalid arguments for ${channel}.`);
      return run(serverId, args);
    });
  };
  const serverSend = <C extends IpcChannel>(
    channel: C,
    run: (serverId: string, args: IpcArgs<C>) => void,
  ) => {
    ipcMain.on(channel, (event, ...raw) => {
      const serverId = trustedServerSender(getSender(event), checks);
      if (!serverId) return;
      const args = parseIpcArgs(channel, raw);
      if (args) run(serverId, args);
    });
  };

  app(APP_CHANNELS.checkServer, ([address]) => handlers.checkServer(address));
  app(APP_CHANNELS.addServer, ([input]) =>
    handlers.addServer(input.name === undefined ? { url: input.url } : { url: input.url, name: input.name }),
  );
  app(APP_CHANNELS.listServers, () => handlers.listServers());
  app(APP_CHANNELS.renameServer, ([id, name]) => handlers.renameServer(id, name));
  app(APP_CHANNELS.removeServer, ([id]) => handlers.removeServer(id));
  app(APP_CHANNELS.activate, ([id]) => handlers.activate(id));
  app(APP_CHANNELS.getSettings, () => handlers.getSettings());
  app(APP_CHANNELS.setSettings, ([patch]) => handlers.setSettings(patch));
  app(APP_CHANNELS.updateStatus, () => handlers.updateStatus());
  app(APP_CHANNELS.checkForUpdates, () => handlers.checkForUpdates());
  appSend(APP_CHANNELS.restartToUpdate, () => handlers.restartToUpdate());
  app(APP_CHANNELS.pendingLink, () => handlers.pendingLink());
  app(APP_CHANNELS.acceptLink, () => handlers.acceptLink());
  app(APP_CHANNELS.openLinkInBrowser, () => handlers.openLinkInBrowser());
  app(APP_CHANNELS.dismissLink, () => handlers.dismissLink());
  app(APP_CHANNELS.offlineState, () => handlers.offlineState());
  app(APP_CHANNELS.retryNow, () => handlers.retryNow());

  serverInvoke(DESKTOP_CHANNELS.servers, () => handlers.listServers());
  serverSend(DESKTOP_CHANNELS.switchServer, (_serverId, [id]) => handlers.switchServer(id));
  serverSend(DESKTOP_CHANNELS.addServer, () => handlers.showAddServer());
  serverSend(DESKTOP_CHANNELS.openSettings, () => handlers.showSettings());
  serverSend(DESKTOP_CHANNELS.workspaceChanged, (serverId, [slug]) =>
    handlers.workspaceChanged(serverId, slug),
  );
  serverInvoke(DESKTOP_CHANNELS.updateReadyVersion, () => handlers.updateReadyVersion());
  serverSend(DESKTOP_CHANNELS.restartToUpdate, () => handlers.restartToUpdate());
}
