// Preload of a server's pages: window.zamuDesktop (ZamuDesktopBridge in packages/contracts) and
// data-desktop="mac|win|linux" on <html>, which the web app's CSS uses for drag areas and button room.
// Both only on the server's own origin: during a sign-in round trip the identity provider's pages load
// in the same view and get neither. Only functions cross the bridge, never ipcRenderer.

import type { ZamuDesktopBridge } from '@zamu/contracts/desktop';
import { contextBridge, ipcRenderer } from 'electron';
import { DESKTOP_CHANNELS, SERVER_ORIGIN_ARG } from '../shared/channels';
import { argValue, platformFrom, versionFrom } from './args';

const platform = platformFrom(process.argv);
const serverOrigin = argValue(process.argv, SERVER_ORIGIN_ARG);

if (serverOrigin !== null && window.location.origin === serverOrigin) {
  // Hydration can replace <html>'s attributes, so the mark is put back whenever it goes missing.
  const mark = () => {
    const root = document.documentElement;
    if (root && root.getAttribute('data-desktop') !== platform) root.setAttribute('data-desktop', platform);
  };
  mark();
  const watch = () => {
    mark();
    new MutationObserver(mark).observe(document, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-desktop'],
    });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watch, { once: true });
  else watch();

  const bridge: ZamuDesktopBridge = {
    version: versionFrom(process.argv),
    platform,
    servers: () => ipcRenderer.invoke(DESKTOP_CHANNELS.servers),
    switchServer: (id) => ipcRenderer.send(DESKTOP_CHANNELS.switchServer, String(id)),
    addServer: () => ipcRenderer.send(DESKTOP_CHANNELS.addServer),
    openSettings: () => ipcRenderer.send(DESKTOP_CHANNELS.openSettings),
    workspaceChanged: (slug) => ipcRenderer.send(DESKTOP_CHANNELS.workspaceChanged, String(slug)),
    onUpdateReady: (cb) => {
      let active = true;
      const listener = (_event: unknown, version: unknown) => {
        if (active && typeof version === 'string') cb(version);
      };
      ipcRenderer.on(DESKTOP_CHANNELS.updateReady, listener);
      // An update that finished before the page subscribed is reported at once.
      void ipcRenderer.invoke(DESKTOP_CHANNELS.updateReadyVersion).then((version: unknown) => {
        if (active && typeof version === 'string') cb(version);
      });
      return () => {
        active = false;
        ipcRenderer.removeListener(DESKTOP_CHANNELS.updateReady, listener);
      };
    },
    restartToUpdate: () => ipcRenderer.send(DESKTOP_CHANNELS.restartToUpdate),
  };
  contextBridge.exposeInMainWorld('zamuDesktop', bridge);
}
