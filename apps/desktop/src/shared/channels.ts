// IPC channel names shared by the two preloads and the main process. zamu-desktop:* serve the
// servers' pages (window.zamuDesktop), zamu-app:* the app's own pages (window.zamuApp). The main
// process accepts each group only from the views it belongs to.

export const DESKTOP_CHANNELS = {
  servers: 'zamu-desktop:servers',
  switchServer: 'zamu-desktop:switch-server',
  addServer: 'zamu-desktop:add-server',
  openSettings: 'zamu-desktop:open-settings',
  workspaceChanged: 'zamu-desktop:workspace-changed',
  updateReadyVersion: 'zamu-desktop:update-ready-version',
  restartToUpdate: 'zamu-desktop:restart-to-update',
  /** Main → page: an update finished downloading; the argument is its version. */
  updateReady: 'zamu-desktop:update-ready',
} as const;

export const APP_CHANNELS = {
  checkServer: 'zamu-app:check-server',
  addServer: 'zamu-app:add-server',
  listServers: 'zamu-app:list-servers',
  renameServer: 'zamu-app:rename-server',
  removeServer: 'zamu-app:remove-server',
  activate: 'zamu-app:activate',
  getSettings: 'zamu-app:get-settings',
  setSettings: 'zamu-app:set-settings',
  updateStatus: 'zamu-app:update-status',
  checkForUpdates: 'zamu-app:check-for-updates',
  restartToUpdate: 'zamu-app:restart-to-update',
  pendingLink: 'zamu-app:pending-link',
  acceptLink: 'zamu-app:accept-link',
  openLinkInBrowser: 'zamu-app:open-link-in-browser',
  dismissLink: 'zamu-app:dismiss-link',
  offlineState: 'zamu-app:offline-state',
  retryNow: 'zamu-app:retry-now',
} as const;

/** Passed to each preload in additionalArguments, read from process.argv. */
export const VERSION_ARG = '--zamu-version=';
export const PLATFORM_ARG = '--zamu-platform=';
/** The server preload's own origin, so it exposes nothing to other origins in the same view. */
export const SERVER_ORIGIN_ARG = '--zamu-server-origin=';
