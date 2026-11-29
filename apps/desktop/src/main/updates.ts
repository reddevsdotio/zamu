// Updates from the GitHub release through electron-updater, checked at launch and every 6 hours and
// downloaded in the background. When one has downloaded, the web page's sidebar card offers Restart
// now or On next launch (frames 094, 096) through the bridge. Builds a package manager updates (Flatpak,
// and .deb, which is Linux without APPIMAGE) and development builds never check.

import type { UpdateState, UpdateStatus } from '../shared/app-api';

export const CHECK_INTERVAL_MS = 6 * 60 * 60_000;

export type UpdateSupport = { enabled: true } | { enabled: false; reason: 'flatpak' | 'deb' | 'development' };

export interface SupportInput {
  platform: NodeJS.Platform;
  env: Readonly<Record<string, string | undefined>>;
  isPackaged: boolean;
}

/** Whether this build updates itself: macOS, Windows and AppImage builds that were packaged. */
export function updateSupport({ platform, env, isPackaged }: SupportInput): UpdateSupport {
  if (env.FLATPAK_ID) return { enabled: false, reason: 'flatpak' };
  if (platform === 'linux' && !env.APPIMAGE) return { enabled: false, reason: 'deb' };
  if (!isPackaged) return { enabled: false, reason: 'development' };
  return { enabled: true };
}

/** The part of electron-updater's AppUpdater the app uses. */
export interface AutoUpdaterLike {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  checkForUpdates(): Promise<unknown>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
  on(event: 'checking-for-update', listener: () => void): unknown;
  on(event: 'update-available', listener: (info: { version: string }) => void): unknown;
  on(event: 'update-not-available', listener: (info: { version: string }) => void): unknown;
  on(event: 'download-progress', listener: () => void): unknown;
  on(event: 'update-downloaded', listener: (info: { version: string }) => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
}

export interface UpdaterDeps {
  current: string;
  support: UpdateSupport;
  /** Loads electron-updater only when updates are on. */
  load: () => AutoUpdaterLike;
  now?: () => Date;
  setInterval?: (fn: () => void, ms: number) => unknown;
  /** An update finished downloading. */
  onReady: (version: string) => void;
}

export class Updater {
  private state: UpdateState;
  private version: string | undefined;
  private checkedAt: string | null = null;
  private updater: AutoUpdaterLike | null = null;
  private checking: Promise<UpdateStatus> | null = null;
  private readonly now: () => Date;

  constructor(private readonly deps: UpdaterDeps) {
    this.state = deps.support.enabled ? 'idle' : 'disabled';
    this.now = deps.now ?? (() => new Date());
  }

  status(): UpdateStatus {
    const { support, current } = this.deps;
    return {
      state: this.state,
      current,
      ...(this.version ? { version: this.version } : {}),
      ...(support.enabled ? {} : { disabledReason: support.reason }),
      checkedAt: this.checkedAt,
    };
  }

  /** The downloaded version, when one waits for a restart. */
  readyVersion(): string | null {
    return this.state === 'ready' && this.version ? this.version : null;
  }

  /** Checks now and every 6 hours after. Does nothing when updates are off. */
  start(): void {
    if (!this.deps.support.enabled) return;
    void this.check();
    const every = this.deps.setInterval ?? ((fn, ms) => setInterval(fn, ms).unref());
    every(() => void this.check(), CHECK_INTERVAL_MS);
  }

  check(): Promise<UpdateStatus> {
    if (!this.deps.support.enabled) return Promise.resolve(this.status());
    if (this.state === 'ready' || this.state === 'downloading') return Promise.resolve(this.status());
    if (this.checking) return this.checking;
    const updater = this.ensure();
    this.state = 'checking';
    this.checking = updater
      .checkForUpdates()
      .then(
        () => {
          // update-available / update-not-available have set the state by now.
          if (this.state === 'checking') this.state = 'up-to-date';
        },
        (error: unknown) => {
          console.error('Update check failed:', error instanceof Error ? error.message : error);
          this.state = 'error';
        },
      )
      .then(() => {
        this.checkedAt = this.now().toISOString();
        this.checking = null;
        return this.status();
      });
    return this.checking;
  }

  restart(): void {
    if (this.state === 'ready' && this.updater) this.updater.quitAndInstall(false, true);
  }

  private ensure(): AutoUpdaterLike {
    if (this.updater) return this.updater;
    const updater = this.deps.load();
    updater.autoDownload = true;
    updater.autoInstallOnAppQuit = true;
    updater.on('update-available', (info) => {
      this.version = info.version;
      this.state = 'downloading';
    });
    updater.on('update-not-available', () => {
      this.state = 'up-to-date';
    });
    updater.on('update-downloaded', (info) => {
      this.version = info.version;
      this.state = 'ready';
      this.deps.onReady(info.version);
    });
    updater.on('error', (error) => {
      console.error('Update failed:', error.message);
      if (this.state !== 'ready') this.state = 'error';
    });
    this.updater = updater;
    return updater;
  }
}
