// Zamu for desktop's main process: one instance at a time, the zamu:// scheme, the app:// pages, and the
// wiring between the saved servers, the window, the Inbox poller, notifications, the tray, the menu,
// updates and open at login. The modules hold the rules; this file only connects them.

import { homedir } from 'node:os';
import { join } from 'node:path';
import type { DesktopPlatform } from '@zamu/contracts/desktop';
import { DESKTOP_URL_SCHEME } from '@zamu/contracts/desktop-links';
import {
  app,
  ipcMain,
  Menu,
  Notification,
  nativeTheme,
  protocol,
  type Session,
  session,
  shell,
} from 'electron';
import * as electronUpdater from 'electron-updater';
import { APP_PAGES, type AppSettings, type OfflineState } from '../shared/app-api';
import { DESKTOP_CHANNELS } from '../shared/channels';
import { APP_SCHEME, handleAppProtocol, RENDERER_DIR } from './app-protocol';
import { integrateAppImage } from './appimage';
import { type AutostartOutcome, flatpakCommand, requestAutostart } from './background-portal';
import { type IpcHandlers, registerIpc } from './ipc';
import { findLinkInArgv, LinkRouter } from './links';
import { HIDDEN_ARG, launchedAtLogin, linuxPackaging, setLinuxAutostart } from './login-items';
import { writeMarker } from './marker';
import { appMenuTemplate } from './menu';
import { Notifier, notificationPath } from './notify';
import { createInboxClient, InboxPoller, markRead, type PollTarget, type SessionFetch } from './poller';
import { saveResume, takeResume } from './resume';
import { checkServer } from './server-check';
import { partitionFor, type SavedServer, ServerStore } from './servers';
import { type SettingsPatch, SettingsStore } from './settings';
import { applyBadge, TrayController, trayIconDir } from './tray';
import { Updater, updateSupport } from './updates';
import { MainWindow } from './window';

export const APP_USER_MODEL_ID = 'io.reddevs.Zamu';
export const OFFLINE_RETRY_MS = 30_000;

const platform: DesktopPlatform =
  process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'win' : 'linux';

// Development builds keep their data apart from an installed app; tests point it at a temporary folder.
if (process.env.ZAMU_DESKTOP_USER_DATA) {
  app.setPath('userData', process.env.ZAMU_DESKTOP_USER_DATA);
} else if (!app.isPackaged) {
  app.setPath('userData', join(app.getPath('appData'), 'Zamu Dev'));
}

protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

const links: { router: LinkRouter | null; early: string[] } = { router: null, early: [] };
function receiveLink(url: string): void {
  if (links.router) links.router.handle(url);
  else links.early.push(url);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('open-url', (event, url) => {
    event.preventDefault();
    receiveLink(url);
  });
  const first = findLinkInArgv(process.argv);
  if (first) receiveLink(first);
  app.whenReady().then(start, (error: unknown) => {
    console.error('Zamu could not start:', error);
    app.exit(1);
  });
}

function lockDown(ses: Session): void {
  // Pages get no camera, microphone, location, notifications or the like; only the copy buttons'
  // clipboard writes go through.
  const allowed = new Set(['clipboard-sanitized-write']);
  ses.setPermissionRequestHandler((_contents, permission, callback) => callback(allowed.has(permission)));
  ses.setPermissionCheckHandler((_contents, permission) => allowed.has(permission));
}

function start(): void {
  if (platform === 'win') app.setAppUserModelId(APP_USER_MODEL_ID);
  if (app.isPackaged && !app.isDefaultProtocolClient(DESKTOP_URL_SCHEME)) {
    app.setAsDefaultProtocolClient(DESKTOP_URL_SCHEME);
  }

  const userData = app.getPath('userData');
  const servers = new ServerStore({ path: join(userData, 'servers.json') });
  const settings = new SettingsStore(join(userData, 'settings.json'));
  const version = app.getVersion();
  let quitting = false;

  nativeTheme.themeSource = settings.get().theme;
  lockDown(session.defaultSession);

  const appSession = session.fromPartition('zamu-app');
  lockDown(appSession);
  handleAppProtocol(appSession.protocol, join(app.getAppPath(), RENDERER_DIR));

  const lockedDown = new WeakSet<Session>();
  const serverSession = (id: string): Session => {
    const ses = session.fromPartition(partitionFor(id));
    if (!lockedDown.has(ses)) {
      lockDown(ses);
      lockedDown.add(ses);
    }
    return ses;
  };
  const fetchFor =
    (id: string): SessionFetch =>
    (url, init) =>
      serverSession(id).fetch(url, init);

  // --- Offline -----------------------------------------------------------------------------------
  const offline: {
    serverId: string | null;
    url: string | null;
    nextRetryAt: number | null;
    timer: ReturnType<typeof setTimeout> | null;
  } = { serverId: null, url: null, nextRetryAt: null, timer: null };
  /** When each server last answered (a page load, a poll or a retry). */
  const lastOk = new Map<string, number>();

  const clearOffline = () => {
    if (offline.timer) clearTimeout(offline.timer);
    offline.serverId = null;
    offline.url = null;
    offline.nextRetryAt = null;
    offline.timer = null;
  };

  const scheduleRetry = () => {
    if (offline.timer) clearTimeout(offline.timer);
    offline.nextRetryAt = Date.now() + OFFLINE_RETRY_MS;
    offline.timer = setTimeout(() => void retry(), OFFLINE_RETRY_MS);
  };

  const retry = async () => {
    const id = offline.serverId;
    const server = id ? servers.get(id) : undefined;
    if (!id || !server) {
      clearOffline();
      return;
    }
    try {
      const response = await fetchFor(id)(`${server.url}/api/healthz`, {
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error(String(response.status));
    } catch {
      if (offline.serverId === id) scheduleRetry();
      return;
    }
    if (offline.serverId !== id) return;
    const url = offline.url;
    clearOffline();
    lastOk.set(id, Date.now());
    window.showServer(id, server.url);
    window.reloadServer(id, url ?? undefined);
    void poller.pollNow();
  };

  // --- Window ------------------------------------------------------------------------------------
  const window = new MainWindow({
    platform,
    version,
    preloadDir: join(__dirname, '..', 'preload'),
    appSession,
    serverSession,
    onLink: receiveLink,
    onServerUnreachable: (id, url) => {
      if (servers.active()?.id !== id) return;
      offline.serverId = id;
      offline.url = url;
      scheduleRetry();
      window.showAppPage(APP_PAGES.offline);
    },
    onServerLoaded: (id, url) => {
      lastOk.set(id, Date.now());
      const slug = /^\/w\/([^/?#]+)/.exec(new URL(url).pathname)?.[1];
      if (slug) workspaceChanged(id, decodeURIComponent(slug));
      else if (servers.active()?.id === id && poller.state().status !== 'ok') void poller.pollNow();
    },
    onClose: () => {
      if (quitting) return false;
      if (settings.get().keepRunning) return true;
      setImmediate(() => app.quit());
      return false;
    },
    onVisibilityChange: (visible) => poller.setVisible(visible),
  });

  // --- Tray -------------------------------------------------------------------------------------
  // Created before the poller: its first state change (setEnabled below) already refreshes the tray.
  const quit = () => {
    quitting = true;
    app.quit();
  };

  const openInbox = () => {
    const active = servers.active();
    if (active?.workspace) open(active.id, `/w/${encodeURIComponent(active.workspace)}/inbox`);
    else openZamu();
  };

  const openZamu = () => {
    if (!window.current()) showHome();
    window.show();
  };

  const tray = new TrayController(
    platform,
    trayIconDir(platform, app.isPackaged, process.resourcesPath, app.getAppPath()),
    {
      openItem: (item) => {
        const active = servers.active();
        if (active?.workspace) open(active.id, notificationPath({ kind: 'single', item }, active.workspace));
      },
      openInbox,
      openZamu,
      switchServer: (id) => activate(id),
      addServer: () => showAppPage(APP_PAGES.addServer),
      pause: () => poller.pause(),
      resume: () => poller.resume(),
      openSettings: () => showAppPage(APP_PAGES.settings),
      quit,
    },
    openZamu,
  );

  // --- Inbox poller, notifications ---------------------------------------------------------------
  const targetOf = (server: SavedServer | undefined): PollTarget | null =>
    server
      ? { serverId: server.id, serverName: server.name, url: server.url, workspace: server.workspace }
      : null;

  const open = (serverId: string, path: string) => {
    const server = servers.get(serverId);
    if (!server) return;
    if (servers.active()?.id !== serverId) servers.setActive(serverId);
    clearOffline();
    window.showServer(server.id, server.url, path);
    window.show();
    refresh();
  };

  const notifier = new Notifier({
    create: (options) => new Notification(options),
    isSupported: () => Notification.isSupported(),
    platform,
    open,
    markRead: (serverId, workspace, ids) => {
      const base = targetOf(servers.get(serverId));
      if (!base) return;
      markRead(fetchFor(serverId), { ...base, workspace }, ids).then(
        () => void poller.pollNow(),
        (error: unknown) =>
          console.error('Mark read failed:', error instanceof Error ? error.message : error),
      );
    },
  });

  const poller = new InboxPoller({
    client: createInboxClient(fetchFor),
    notify: (target, plans) => notifier.show(target, plans),
    onState: (state) => {
      if (state.target && state.lastOkAt !== null) lastOk.set(state.target.serverId, state.lastOkAt);
      refreshTray();
    },
  });
  poller.setEnabled(settings.get().notifications);

  const workspaceChanged = (serverId: string, slug: string) => {
    if (!servers.setWorkspace(serverId, slug)) return;
    if (servers.active()?.id === serverId) poller.setTarget(targetOf(servers.active()));
  };

  // --- Updates -----------------------------------------------------------------------------------
  const updater = new Updater({
    current: version,
    support: updateSupport({ platform: process.platform, env: process.env, isPackaged: app.isPackaged }),
    load: () => electronUpdater.autoUpdater,
    onReady: (newVersion) => window.broadcastToServers(DESKTOP_CHANNELS.updateReady, newVersion),
  });

  // --- Navigation between servers and pages ------------------------------------------------------
  const resumeFile = join(userData, 'resume.json');
  const showHome = (path?: string) => {
    const active = servers.active();
    if (active) window.showServer(active.id, active.url, path);
    else window.showAppPage(APP_PAGES.welcome);
  };

  const activate = (id: string, path?: string) => {
    const server = servers.setActive(id);
    clearOffline();
    window.showServer(server.id, server.url, path);
    window.show();
    poller.setTarget(targetOf(server));
    refresh();
  };

  const showAppPage = (page: string) => {
    window.showAppPage(page);
    window.show();
  };

  const removeServer = async (id: string) => {
    const wasActive = servers.active()?.id === id;
    const shown = window.current();
    const showingIt =
      (shown?.kind === 'server' && shown.id === id) ||
      (shown?.kind === 'app' && shown.page === APP_PAGES.offline && offline.serverId === id);
    servers.remove(id);
    lastOk.delete(id);
    window.destroyServerView(id);
    if (offline.serverId === id) clearOffline();
    if (showingIt) showHome();
    const ses = session.fromPartition(partitionFor(id));
    await ses.clearStorageData();
    await ses.clearCache();
    await ses.clearAuthCache();
    if (wasActive) poller.setTarget(targetOf(servers.active()));
    refresh();
  };

  // --- Links -------------------------------------------------------------------------------------
  const router = new LinkRouter({
    findByOrigin: (origin) => servers.findByOrigin(origin),
    openOnServer: (server, path) => activate(server.id, path),
    showPrompt: () => showAppPage(APP_PAGES.link),
    back: () => window.back(showHome),
    checkServer: (origin) => checkServer(origin, (url, init) => session.defaultSession.fetch(url, init)),
    addServer: (origin) => {
      const server = servers.add(origin);
      refresh();
      return server;
    },
    openExternal: (url) => void shell.openExternal(url),
  });
  links.router = router;

  // --- Menu, badges -------------------------------------------------------------------------------
  function refreshTray(): void {
    const state = poller.state();
    const active = servers.active();
    try {
      tray.update({
        platform,
        serverName: active?.name ?? null,
        servers: servers.toDesktopServers(),
        status: state.status,
        unread: state.unread,
        latest: state.latest,
        hasWorkspace: Boolean(active?.workspace),
        notificationsOn: settings.get().notifications,
        pausedUntil: state.pausedUntil,
        now: Date.now(),
      });
    } catch (error) {
      // A desktop without a tray (GNOME without AppIndicator) still has the window and the badges.
      console.error('Tray unavailable:', error instanceof Error ? error.message : error);
    }
    applyBadge(
      {
        platform,
        setBadgeCount: (count) => app.setBadgeCount(count),
        setOverlayIcon: (image, description) => window.setOverlayIcon(image, description),
      },
      state.unread,
    );
  }

  function refresh(): void {
    Menu.setApplicationMenu(
      Menu.buildFromTemplate(
        appMenuTemplate(
          { platform, servers: servers.toDesktopServers() },
          {
            switchServer: (id) => activate(id),
            addServer: () => showAppPage(APP_PAGES.addServer),
            openSettings: () => showAppPage(APP_PAGES.settings),
            openInbox,
            closeWindow: () => window.close(),
            quit,
          },
        ),
      ),
    );
    refreshTray();
  }

  // --- Settings ----------------------------------------------------------------------------------
  // Inside Flatpak the Background portal answers, and the desktop may ask the person first; `refused` is
  // its no. Elsewhere the OS call either works or throws.
  const flatpak = platform === 'linux' && linuxPackaging(process.env) === 'flatpak';
  const applyLoginItem = async (enabled: boolean): Promise<AutostartOutcome> => {
    if (!app.isPackaged) return 'granted';
    try {
      if (flatpak) {
        const command = await flatpakCommand();
        return await requestAutostart({ enabled, env: process.env, uid: process.getuid?.() ?? 0, command });
      }
      if (platform === 'linux') {
        await setLinuxAutostart(enabled, {
          env: process.env,
          homeDir: homedir(),
          execPath: process.execPath,
        });
      } else {
        app.setLoginItemSettings({
          openAtLogin: enabled,
          ...(platform === 'win' ? { args: [HIDDEN_ARG] } : {}),
        });
      }
      return 'granted';
    } catch (error) {
      console.error('Open at login failed:', error instanceof Error ? error.message : error);
      return 'failed';
    }
  };

  /** A change from the settings page. Open at login is saved only once the OS took it. */
  const changeSettings = async (patch: SettingsPatch): Promise<AppSettings> => {
    const previous = settings.get();
    if (patch.openAtLogin !== undefined && patch.openAtLogin !== previous.openAtLogin) {
      if ((await applyLoginItem(patch.openAtLogin)) !== 'granted') {
        patch = { ...patch, openAtLogin: previous.openAtLogin };
      }
    }
    return settings.set(patch);
  };

  settings.onChange((next: AppSettings, previous: AppSettings) => {
    if (next.theme !== previous.theme) nativeTheme.themeSource = next.theme;
    if (next.notifications !== previous.notifications) poller.setEnabled(next.notifications);
    refreshTray();
  });

  // --- IPC ---------------------------------------------------------------------------------------
  const offlineState = (): OfflineState | null => {
    const id = offline.serverId;
    if (!id || !servers.get(id)) return null;
    const okAt = lastOk.get(id);
    return {
      server: servers.toDesktopServer(id),
      lastOkAt: okAt ? new Date(okAt).toISOString() : null,
      nextRetryAt: offline.nextRetryAt ? new Date(offline.nextRetryAt).toISOString() : null,
    };
  };

  const handlers: IpcHandlers = {
    checkServer: (address) => checkServer(address, (url, init) => session.defaultSession.fetch(url, init)),
    addServer: async ({ url, name }) => {
      const server = servers.add(url, name);
      refresh();
      return servers.toDesktopServer(server.id);
    },
    listServers: () => servers.toDesktopServers(),
    renameServer: (id, name) => {
      servers.rename(id, name);
      poller.setTarget(targetOf(servers.active()));
      refresh();
      return servers.toDesktopServer(id);
    },
    removeServer,
    activate: (id) => activate(id),
    getSettings: () => settings.get(),
    setSettings: changeSettings,
    updateStatus: () => updater.status(),
    checkForUpdates: () => updater.check(),
    restartToUpdate: () => {
      const active = servers.active();
      const url = active ? window.serverPageUrl(active.id) : null;
      if (active && url && updater.readyVersion()) saveResume(resumeFile, active, url);
      quitting = true;
      updater.restart();
    },
    pendingLink: () => router.pendingLink(),
    acceptLink: () => router.accept(),
    openLinkInBrowser: () => router.openInBrowser(),
    dismissLink: () => router.dismiss(),
    offlineState,
    retryNow: () => void retry(),
    switchServer: (id) => {
      if (servers.get(id)) activate(id);
    },
    showAddServer: () => showAppPage(APP_PAGES.addServer),
    showSettings: () => showAppPage(APP_PAGES.settings),
    workspaceChanged,
    updateReadyVersion: () => updater.readyVersion(),
  };
  registerIpc(
    ipcMain,
    { isAppView: (id) => window.isAppView(id), serverOfView: (id) => window.serverOfView(id) },
    handlers,
  );

  // --- Lifecycle ---------------------------------------------------------------------------------
  app.on('second-instance', (_event, argv) => {
    const link = findLinkInArgv(argv);
    if (link) receiveLink(link);
    else openZamu();
  });
  app.on('activate', openZamu);
  app.on('before-quit', () => {
    quitting = true;
    poller.stop();
  });
  app.on('window-all-closed', () => {
    if (!settings.get().keepRunning) app.quit();
  });

  const hidden = launchedAtLogin(
    process.argv,
    platform === 'mac' && app.getLoginItemSettings().wasOpenedAtLogin === true,
  );
  window.ensure(!hidden);
  showHome(takeResume(resumeFile, servers.active()));
  poller.setTarget(targetOf(servers.active()));
  poller.setVisible(!hidden);
  poller.start();
  refresh();
  router.start();
  for (const link of links.early.splice(0)) router.handle(link);
  updater.start();
  void writeMarker({ env: process.env, homeDir: homedir(), version });
  if (platform === 'linux' && app.isPackaged) {
    void integrateAppImage({ env: process.env, homeDir: homedir(), resourcesPath: process.resourcesPath });
  }
  // Each launch states the setting again, so a moved AppImage or a reinstall keeps it. Inside Flatpak only
  // an "on" is repeated: asking the portal for "off" could make the desktop ask about background use. When
  // the desktop says no (permission taken back in its settings), the switch goes back off; a bus that
  // isn't up yet at login leaves it alone.
  const { openAtLogin } = settings.get();
  if (openAtLogin || !flatpak) {
    void applyLoginItem(openAtLogin).then((outcome) => {
      if (outcome === 'refused' && openAtLogin) settings.set({ openAtLogin: false });
    });
  }
}
