// The app's one window. It holds a view per opened server, each in that server's own session with the
// server preload, and one view for the app's own pages (app://zamu) with the app preload; only one is
// attached at a time. The chrome follows the OS: macOS hides the title bar and insets its buttons over
// the sidebar, Windows draws its buttons over the view header in the theme's colours, Linux keeps the
// native frame. The navigation guard keeps the active server's origin (and a sign-in round trip through
// its identity provider) in the window and sends every other link to the default browser.

import { join } from 'node:path';
import type { DesktopPlatform } from '@zamu/contracts/desktop';
import { DESKTOP_URL_SCHEME } from '@zamu/contracts/desktop-links';
import { BaseWindow, nativeTheme, type Session, shell, WebContentsView } from 'electron';
import { APP_ORIGIN } from '../shared/app-api';
import { PLATFORM_ARG, SERVER_ORIGIN_ARG, VERSION_ARG } from '../shared/channels';
import { showContextMenu } from './context-menu';

export const WINDOW_SIZE = { width: 1280, height: 800 };
export const WINDOW_MIN_SIZE = { width: 1024, height: 640 };
/** The web app's view header height (--header-h), the height of the Windows button overlay. */
export const HEADER_HEIGHT = 52;
/** Puts the macOS buttons in the sidebar's top row (frame 067). */
export const TRAFFIC_LIGHT_POSITION = { x: 16, y: 18 };

/** The page background and text colours of tokens.css (--bg, --fg-2), in sRGB for the OS. */
export const THEME_COLOURS = {
  light: { background: '#f9f6f2', symbols: '#5c534e' },
  dark: { background: '#1a1614', symbols: '#b4b1aa' },
} as const;

// ---------------------------------------------------------------------------
// Navigation guard
// ---------------------------------------------------------------------------

/**
 * What happens to a navigation of a view's main frame:
 * allow: it stays in the window · external: the default browser opens it · link: a zamu:// link the
 * app handles itself · block: nothing happens.
 */
export type NavigationDecision = 'allow' | 'external' | 'link' | 'block';

/** Server pages that may hand the window to an identity provider (SSO sign-in, setup, invitations). */
const SIGN_IN_PATHS = ['/signin', '/setup', '/invite', '/api/auth'];

const EXTERNAL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

function parse(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

/**
 * The origin of a URL, also for app://zamu: Node's URL calls the origin of a scheme it doesn't know
 * "null", where Chromium (which has app registered as standard) says app://zamu.
 */
export function originOf(url: URL | string | null): string | null {
  const parsed = typeof url === 'string' ? parse(url) : url;
  if (!parsed) return null;
  if (parsed.origin !== 'null') return parsed.origin;
  return parsed.host === '' ? null : `${parsed.protocol}//${parsed.host}`;
}

function isSignInPath(pathname: string): boolean {
  return SIGN_IN_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}

/** Whether the default browser may be asked to open this URL: http, https and mailto only. */
export function isExternalUrl(url: string): boolean {
  const parsed = parse(url);
  return parsed !== null && EXTERNAL_PROTOCOLS.has(parsed.protocol);
}

export interface NavigationInput {
  /** Where the frame wants to go. */
  target: string;
  /** The origin the view may show: a server's origin, or app://zamu for the app's pages. */
  allowedOrigin: string;
  /** Where the frame is now ('' or about:blank before the first load). */
  current: string;
}

/**
 * The guard for the main frame of a view. The allowed origin always stays in. A server's sign-in page
 * may go on to another http(s) origin, its identity provider, and the provider's pages may move on
 * among themselves until the flow comes back. Every other http, https and mailto URL opens in the
 * default browser; zamu:// links are the app's to handle; anything else is blocked.
 */
export function decideNavigation({ target, allowedOrigin, current }: NavigationInput): NavigationDecision {
  const url = parse(target);
  if (!url) return 'block';
  if (url.protocol === `${DESKTOP_URL_SCHEME}:`) return 'link';
  if (originOf(url) === allowedOrigin) return 'allow';
  if (allowedOrigin === APP_ORIGIN) return EXTERNAL_PROTOCOLS.has(url.protocol) ? 'external' : 'block';
  if (url.protocol === 'http:' || url.protocol === 'https:') {
    const now = parse(current);
    const onServer = now !== null && now.origin === allowedOrigin;
    const onProvider = now !== null && !onServer && (now.protocol === 'http:' || now.protocol === 'https:');
    if (onProvider) return 'allow';
    if (onServer && isSignInPath(now.pathname)) return 'allow';
    return 'external';
  }
  return url.protocol === 'mailto:' ? 'external' : 'block';
}

/**
 * window.open and target=_blank: a page of the allowed origin opens in the same view; other links go
 * to the browser or the link handler. The view never opens a second window.
 */
export function decideWindowOpen(target: string, allowedOrigin: string): NavigationDecision {
  const url = parse(target);
  if (!url) return 'block';
  if (url.protocol === `${DESKTOP_URL_SCHEME}:`) return 'link';
  if (originOf(url) === allowedOrigin) return 'allow';
  return EXTERNAL_PROTOCOLS.has(url.protocol) ? 'external' : 'block';
}

/** Loads a URL; a failure is handled by did-fail-load (the offline page), not as a rejection. */
function load(contents: Electron.WebContents, url: string): void {
  contents.loadURL(url).catch(() => undefined);
}

/** Chromium's ERR_ABORTED: a navigation replaced by another one, not a failure. */
const ERR_ABORTED = -3;

/** Load failures of the main frame that mean the server can't be reached. */
export function isOfflineFailure(errorCode: number): boolean {
  return errorCode !== ERR_ABORTED && errorCode < 0;
}

/** Gateway answers from a proxy in front of a server that is down. */
export function isOfflineStatus(status: number): boolean {
  return status === 502 || status === 503 || status === 504;
}

// ---------------------------------------------------------------------------
// The window
// ---------------------------------------------------------------------------

export interface WindowDeps {
  platform: DesktopPlatform;
  version: string;
  preloadDir: string;
  /** The session of the app's own pages, where app:// is served. */
  appSession: Session;
  serverSession: (id: string) => Session;
  /** A zamu:// link clicked inside a page. */
  onLink: (url: string) => void;
  /** The server view's main frame failed to load (offline). */
  onServerUnreachable: (serverId: string, url: string) => void;
  /** The server view's main frame loaded a page. */
  onServerLoaded: (serverId: string, url: string) => void;
  /** The window was closed by the person (not by quitting). Return true to keep running hidden. */
  onClose: () => boolean;
  /** The window was shown, hidden, minimised or restored. */
  onVisibilityChange: (visible: boolean) => void;
}

type Shown = { kind: 'server'; id: string } | { kind: 'app'; page: string } | null;

export class MainWindow {
  private window: BaseWindow | null = null;
  private readonly serverViews = new Map<string, { view: WebContentsView; origin: string }>();
  private appView: WebContentsView | null = null;
  private shown: Shown = null;
  private previous: Shown = null;

  constructor(private readonly deps: WindowDeps) {
    nativeTheme.on('updated', () => this.applyTheme());
  }

  /** Creates the window if needed. `show: false` keeps it hidden (launch at login). */
  ensure(show = true): BaseWindow {
    if (this.window && !this.window.isDestroyed()) {
      if (show) this.show();
      return this.window;
    }
    const { platform } = this.deps;
    const colours = this.colours();
    const window = new BaseWindow({
      ...WINDOW_SIZE,
      minWidth: WINDOW_MIN_SIZE.width,
      minHeight: WINDOW_MIN_SIZE.height,
      title: 'Zamu',
      show: false,
      backgroundColor: colours.background,
      ...(platform === 'mac'
        ? { titleBarStyle: 'hiddenInset', trafficLightPosition: TRAFFIC_LIGHT_POSITION }
        : {}),
      ...(platform === 'win'
        ? {
            titleBarStyle: 'hidden',
            titleBarOverlay: {
              color: colours.background,
              symbolColor: colours.symbols,
              height: HEADER_HEIGHT,
            },
          }
        : {}),
      ...(platform === 'linux' ? { autoHideMenuBar: true } : {}),
    });
    window.on('resize', () => this.layout());
    window.on('close', (event) => {
      if (this.deps.onClose()) {
        event.preventDefault();
        window.hide();
      }
    });
    window.on('closed', () => {
      this.window = null;
      this.shown = null;
      this.deps.onVisibilityChange(false);
    });
    const visibility = () => this.deps.onVisibilityChange(this.isVisible());
    for (const event of ['show', 'hide', 'minimize', 'restore'] as const)
      window.on(event as 'show', visibility);
    this.window = window;
    if (show) window.show();
    return window;
  }

  show(): void {
    const window = this.ensure(false);
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  }

  hide(): void {
    this.window?.hide();
  }

  /** Closes the window as its close button does: hidden while the app keeps running, else closed. */
  close(): void {
    if (this.window && !this.window.isDestroyed()) this.window.close();
  }

  /** The Windows taskbar overlay (the unread dot). */
  setOverlayIcon(image: Electron.NativeImage | null, description: string): void {
    if (this.window && !this.window.isDestroyed()) this.window.setOverlayIcon(image, description);
  }

  isVisible(): boolean {
    const window = this.window;
    return Boolean(window && !window.isDestroyed() && window.isVisible() && !window.isMinimized());
  }

  /** What the window shows now. */
  current(): Shown {
    return this.shown;
  }

  /** Shows a server's view, loading `path` (or its home when the view is new). */
  showServer(id: string, origin: string, path?: string): void {
    let entry = this.serverViews.get(id);
    if (entry && entry.origin !== origin) {
      this.destroyServerView(id);
      entry = undefined;
    }
    const fresh = !entry;
    if (!entry) {
      entry = { view: this.createServerView(id, origin), origin };
      this.serverViews.set(id, entry);
    }
    this.attach(entry.view, { kind: 'server', id });
    if (path !== undefined) load(entry.view.webContents, new URL(path, origin).toString());
    else if (fresh) load(entry.view.webContents, `${origin}/`);
  }

  /** The address a server's view is at, shown or not; null when it has no view or no page yet. */
  serverPageUrl(id: string): string | null {
    const contents = this.serverViews.get(id)?.view.webContents;
    return contents && !contents.isDestroyed() ? contents.getURL() || null : null;
  }

  /** Reloads a server's view at the page that failed, or its home. */
  reloadServer(id: string, url?: string): void {
    const entry = this.serverViews.get(id);
    if (!entry) return;
    load(entry.view.webContents, url ?? `${entry.origin}/`);
  }

  /** Shows one of the app's pages (APP_PAGES). */
  showAppPage(page: string): void {
    if (!this.appView || this.appView.webContents.isDestroyed()) this.appView = this.createAppView();
    this.attach(this.appView, { kind: 'app', page });
    load(this.appView.webContents, `${APP_ORIGIN}${page}`);
  }

  /** Goes back to what the window showed before the current app page. */
  back(fallback: () => void): void {
    const previous = this.previous;
    if (previous?.kind === 'server' && this.serverViews.has(previous.id)) {
      const entry = this.serverViews.get(previous.id);
      if (entry) this.attach(entry.view, previous);
      return;
    }
    fallback();
  }

  destroyServerView(id: string): void {
    const entry = this.serverViews.get(id);
    if (!entry) return;
    this.serverViews.delete(id);
    this.window?.contentView.removeChildView(entry.view);
    if (!entry.view.webContents.isDestroyed()) entry.view.webContents.close();
    if (this.shown?.kind === 'server' && this.shown.id === id) this.shown = null;
  }

  /** The server whose view sent an IPC message, when the sender is a server view. */
  serverOfView(webContentsId: number): { id: string; origin: string } | null {
    for (const [id, entry] of this.serverViews) {
      if (!entry.view.webContents.isDestroyed() && entry.view.webContents.id === webContentsId) {
        return { id, origin: entry.origin };
      }
    }
    return null;
  }

  isAppView(webContentsId: number): boolean {
    return Boolean(
      this.appView &&
        !this.appView.webContents.isDestroyed() &&
        this.appView.webContents.id === webContentsId,
    );
  }

  /** Sends a message to every server view (the update banner). */
  broadcastToServers(channel: string, ...args: unknown[]): void {
    for (const { view } of this.serverViews.values()) {
      if (!view.webContents.isDestroyed()) view.webContents.send(channel, ...args);
    }
  }

  private colours() {
    return nativeTheme.shouldUseDarkColors ? THEME_COLOURS.dark : THEME_COLOURS.light;
  }

  private applyTheme(): void {
    const window = this.window;
    if (!window || window.isDestroyed()) return;
    const colours = this.colours();
    window.setBackgroundColor(colours.background);
    if (this.deps.platform === 'win') {
      window.setTitleBarOverlay({
        color: colours.background,
        symbolColor: colours.symbols,
        height: HEADER_HEIGHT,
      });
    }
  }

  private attach(view: WebContentsView, shown: NonNullable<Shown>): void {
    const window = this.ensure(false);
    const same =
      this.shown !== null &&
      this.shown.kind === shown.kind &&
      (shown.kind === 'app' || (this.shown.kind === 'server' && this.shown.id === shown.id));
    if (!same) this.previous = this.shown;
    for (const child of window.contentView.children) {
      if (child !== view) window.contentView.removeChildView(child);
    }
    if (!window.contentView.children.includes(view)) window.contentView.addChildView(view);
    this.shown = shown;
    this.layout();
    const title = view.webContents.getTitle();
    window.setTitle(title && !title.startsWith(APP_ORIGIN) ? title : 'Zamu');
  }

  private layout(): void {
    const window = this.window;
    if (!window || window.isDestroyed()) return;
    const [width = 0, height = 0] = window.getContentSize();
    for (const child of window.contentView.children) child.setBounds({ x: 0, y: 0, width, height });
  }

  private baseArguments(): string[] {
    return [`${VERSION_ARG}${this.deps.version}`, `${PLATFORM_ARG}${this.deps.platform}`];
  }

  private createServerView(id: string, origin: string): WebContentsView {
    const view = new WebContentsView({
      webPreferences: {
        session: this.deps.serverSession(id),
        preload: join(this.deps.preloadDir, 'server.cjs'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webviewTag: false,
        spellcheck: true,
        additionalArguments: [...this.baseArguments(), `${SERVER_ORIGIN_ARG}${origin}`],
      },
    });
    view.setBackgroundColor(this.colours().background);
    const contents = view.webContents;
    this.guard(contents, origin);
    contents.on('did-fail-load', (_event, errorCode, _description, url, isMainFrame) => {
      if (isMainFrame && isOfflineFailure(errorCode)) this.deps.onServerUnreachable(id, url);
    });
    contents.on('did-navigate', (_event, url, status) => {
      if (isOfflineStatus(status)) this.deps.onServerUnreachable(id, url);
      else this.deps.onServerLoaded(id, url);
    });
    contents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (isMainFrame) this.deps.onServerLoaded(id, url);
    });
    contents.on('page-title-updated', (_event, title) => {
      if (this.shown?.kind === 'server' && this.shown.id === id) this.window?.setTitle(title);
    });
    return view;
  }

  private createAppView(): WebContentsView {
    const view = new WebContentsView({
      webPreferences: {
        session: this.deps.appSession,
        preload: join(this.deps.preloadDir, 'app.cjs'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webviewTag: false,
        additionalArguments: this.baseArguments(),
      },
    });
    view.setBackgroundColor(this.colours().background);
    this.guard(view.webContents, APP_ORIGIN);
    return view;
  }

  private guard(contents: Electron.WebContents, allowedOrigin: string): void {
    const act = (decision: NavigationDecision, url: string): boolean => {
      if (decision === 'external') void shell.openExternal(url);
      if (decision === 'link') this.deps.onLink(url);
      return decision === 'allow';
    };
    contents.on('will-navigate', (event) => {
      if (!event.isMainFrame) return;
      const decision = decideNavigation({ target: event.url, allowedOrigin, current: contents.getURL() });
      if (!act(decision, event.url)) event.preventDefault();
    });
    contents.on('will-redirect', (event) => {
      if (!event.isMainFrame) return;
      const decision = decideNavigation({ target: event.url, allowedOrigin, current: contents.getURL() });
      if (decision !== 'allow') {
        event.preventDefault();
        act(decision, event.url);
      }
    });
    contents.setWindowOpenHandler(({ url }) => {
      const decision = decideWindowOpen(url, allowedOrigin);
      if (decision === 'allow') load(contents, url);
      else act(decision, url);
      return { action: 'deny' };
    });
    contents.on('will-attach-webview', (event) => event.preventDefault());
    contents.on('context-menu', (_event, params) => {
      showContextMenu(params);
    });
  }
}
