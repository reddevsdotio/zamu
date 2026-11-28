// Preload of the app's own pages (app://zamu): window.zamuApp (ZamuAppApi in src/shared/app-api.ts).
// Only functions cross the bridge, never ipcRenderer; the main process checks every call again.

import { contextBridge, ipcRenderer } from 'electron';
import { APP_ORIGIN, type ZamuAppApi } from '../shared/app-api';
import { APP_CHANNELS } from '../shared/channels';
import { platformFrom, versionFrom } from './args';

if (window.location.origin === APP_ORIGIN) {
  const invoke = (channel: string, ...args: unknown[]) => ipcRenderer.invoke(channel, ...args);
  const api: ZamuAppApi = {
    version: versionFrom(process.argv),
    platform: platformFrom(process.argv),
    checkServer: (address) => invoke(APP_CHANNELS.checkServer, address),
    addServer: (input) => invoke(APP_CHANNELS.addServer, input),
    listServers: () => invoke(APP_CHANNELS.listServers),
    renameServer: (id, name) => invoke(APP_CHANNELS.renameServer, id, name),
    removeServer: (id) => invoke(APP_CHANNELS.removeServer, id),
    activate: (id) => invoke(APP_CHANNELS.activate, id),
    getSettings: () => invoke(APP_CHANNELS.getSettings),
    setSettings: (partial) => invoke(APP_CHANNELS.setSettings, partial),
    updateStatus: () => invoke(APP_CHANNELS.updateStatus),
    checkForUpdates: () => invoke(APP_CHANNELS.checkForUpdates),
    restartToUpdate: () => ipcRenderer.send(APP_CHANNELS.restartToUpdate),
    pendingLink: () => invoke(APP_CHANNELS.pendingLink),
    acceptLink: () => invoke(APP_CHANNELS.acceptLink),
    openLinkInBrowser: () => invoke(APP_CHANNELS.openLinkInBrowser),
    dismissLink: () => invoke(APP_CHANNELS.dismissLink),
    offlineState: () => invoke(APP_CHANNELS.offlineState),
    retryNow: () => invoke(APP_CHANNELS.retryNow),
  };
  contextBridge.exposeInMainWorld('zamuApp', api);
}
