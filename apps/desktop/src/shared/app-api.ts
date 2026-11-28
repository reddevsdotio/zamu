// The API the desktop app's own pages (first launch, settings, link prompt, offline) get as
// window.zamuApp. Only pages served from app://zamu receive it, through their own preload; a server's
// pages get window.zamuDesktop instead (packages/contracts/src/desktop.ts). The renderer imports these
// types and the page paths; the main process implements them in src/main/ipc.ts.

import type { DesktopPlatform, DesktopServer } from '@zamu/contracts/desktop';

/** The origin of the app's own pages. */
export const APP_ORIGIN = 'app://zamu';

/**
 * The paths the main process opens the app's pages at. Every other path also serves the renderer's
 * index.html, so the renderer routes on location.pathname.
 */
export const APP_PAGES = {
  /** First launch: no server saved yet. */
  welcome: '/',
  /** Add another server (from the person menu or the servers list). */
  addServer: '/servers/add',
  /** App settings, General section. */
  settings: '/settings',
  /** App settings, Servers section. */
  servers: '/settings/servers',
  /** A zamu:// link to a server that isn't saved: read pendingLink(). */
  link: '/link',
  /** The active server can't be reached: read offlineState(). */
  offline: '/offline',
} as const;
export type AppPage = (typeof APP_PAGES)[keyof typeof APP_PAGES];

/**
 * The oldest server version the app works with: 0.13.0 added the Inbox, and 0.14.0 is the first whose
 * /api/healthz says which app and version it is.
 */
export const MIN_SERVER_VERSION = '0.14.0';

/** Why an address can't be added. */
export type CheckServerFailure = 'unreachable' | 'not-zamu' | 'too-old';

/**
 * The result of checking an address. url is the normalised origin to pass to addServer. version is
 * the server's own (0.0.0-dev for a local build). too-old carries no version when the server is older
 * than the version field itself.
 */
export type CheckServerResult =
  | { ok: true; url: string; version: string }
  | { ok: false; reason: CheckServerFailure; version?: string };

export type AppTheme = 'system' | 'light' | 'dark';

export interface AppSettings {
  /** Show OS notifications for new Inbox items. */
  notifications: boolean;
  /** Closing the window hides it and the tray keeps polling; off quits instead. */
  keepRunning: boolean;
  /** Start hidden in the tray at login. */
  openAtLogin: boolean;
  /** Applies to the app's pages and to the servers' pages (prefers-color-scheme). */
  theme: AppTheme;
}

export type UpdateState =
  /** This build updates through its package manager (Flatpak, .deb) or is a development build. */
  | 'disabled'
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'downloading'
  /** Downloaded; installs on restart or on the next launch. */
  | 'ready'
  | 'error';

export interface UpdateStatus {
  state: UpdateState;
  /** The running version. */
  current: string;
  /** The new version, while downloading or ready. */
  version?: string;
  /** Why updates are off; set with state 'disabled'. */
  disabledReason?: 'flatpak' | 'deb' | 'development';
  /** ISO time of the last finished check, null before the first. */
  checkedAt: string | null;
}

/** A zamu:// link to a server that isn't saved, waiting for the person's answer. */
export interface PendingLink {
  /** The link as received, e.g. zamu://zamu.side-projects.test/w/side/p/SP/SP-12. */
  url: string;
  /** The server's host with its port, e.g. zamu.side-projects.test. */
  host: string;
}

/** What the offline page shows about the active server. Times are ISO strings. */
export interface OfflineState {
  server: DesktopServer;
  /** The last time the server answered, null when it never has in this run. */
  lastOkAt: string | null;
  /** When the app tries again by itself. */
  nextRetryAt: string | null;
}

export interface ZamuAppApi {
  /** The app's version, e.g. 0.14.0. */
  version: string;
  platform: DesktopPlatform;

  /** Normalises an address and asks its /api/healthz whether it is a Zamu server the app supports. */
  checkServer(address: string): Promise<CheckServerResult>;
  /**
   * Saves a server (an address that passed checkServer). name defaults to the host. Saving an origin
   * that is already saved returns the saved one. Doesn't switch to it: call activate(id).
   */
  addServer(input: { url: string; name?: string }): Promise<DesktopServer>;
  listServers(): Promise<DesktopServer[]>;
  renameServer(id: string, name: string): Promise<DesktopServer>;
  /** Forgets the server and clears its cookies and storage. */
  removeServer(id: string): Promise<void>;
  /** Makes the server active and shows its pages in the window (its sign-in page when signed out). */
  activate(id: string): Promise<void>;

  getSettings(): Promise<AppSettings>;
  /** Changes some settings and returns all of them. */
  setSettings(partial: Partial<AppSettings>): Promise<AppSettings>;

  /** The update state without checking. */
  updateStatus(): Promise<UpdateStatus>;
  /** Checks now and returns the state once the check finishes. */
  checkForUpdates(): Promise<UpdateStatus>;
  /** Quits and installs a downloaded update. */
  restartToUpdate(): void;

  pendingLink(): Promise<PendingLink | null>;
  /** Checks the link's server, saves it, switches to it and opens the link. */
  acceptLink(): Promise<CheckServerResult>;
  /** Opens the link's https address in the default browser and drops it. */
  openLinkInBrowser(): Promise<void>;
  /** Drops the link and goes back to where the window was. */
  dismissLink(): Promise<void>;

  /** Null when the active server answers. */
  offlineState(): Promise<OfflineState | null>;
  /** Tries the active server now; the window switches back to it when it answers. */
  retryNow(): Promise<void>;
}

declare global {
  interface Window {
    zamuApp?: ZamuAppApi;
  }
}
