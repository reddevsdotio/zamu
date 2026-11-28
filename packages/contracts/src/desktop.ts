// M9: the bridge between Zamu for desktop and the server's own pages. The desktop app's preload script
// exposes it as window.zamuDesktop on every page of the active server; the web app checks for it to show
// the server list in the person menu, the update card and the window's drag areas, and to hide "Open in
// desktop app". Only functions cross the bridge: the page never gets Node or Electron objects.

/** The operating system the desktop app runs on, also set as data-desktop on <html>. */
export type DesktopPlatform = 'mac' | 'win' | 'linux';

/** A server saved in the desktop app. */
export interface DesktopServer {
  id: string;
  /** Defaults to the host; the person can rename it. */
  name: string;
  /** The server's origin, e.g. https://projects.northwind.test or http://localhost:3000. */
  url: string;
  active: boolean;
  /** 1 to 9 for ⌘1 to ⌘9 (Ctrl elsewhere), in list order; null after the ninth. */
  shortcut: number | null;
}

export interface ZamuDesktopBridge {
  /** The desktop app's version, e.g. 0.14.0. */
  version: string;
  platform: DesktopPlatform;
  servers(): Promise<DesktopServer[]>;
  switchServer(id: string): void;
  /** Opens the app's own add-server page. */
  addServer(): void;
  /** Opens the app's own settings page. */
  openSettings(): void;
  /** The web app reports the workspace on screen, so the app polls that workspace's Inbox. */
  workspaceChanged(slug: string): void;
  /** Called with the new version once an update has downloaded; returns an unsubscribe function. */
  onUpdateReady(cb: (version: string) => void): () => void;
  restartToUpdate(): void;
}

declare global {
  interface Window {
    zamuDesktop?: ZamuDesktopBridge;
  }
}
