// The application menu and its keys: ⌘1 to ⌘9 switch to saved servers 1 to 9, ⌘, opens the app's
// settings, ⌘W closes the window and keeps the app running, ⌘Q quits (Ctrl on Windows and Linux, where
// the menu bar stays hidden and the keys still work). Edit and View carry the standard roles, so copy,
// paste, undo, zoom and reload work in every page.

import type { DesktopPlatform, DesktopServer } from '@zamu/contracts/desktop';
import type { MenuItemConstructorOptions } from 'electron';

export interface AppMenuState {
  platform: DesktopPlatform;
  servers: DesktopServer[];
}

export interface AppMenuActions {
  switchServer: (id: string) => void;
  addServer: () => void;
  openSettings: () => void;
  openInbox: () => void;
  closeWindow: () => void;
  quit: () => void;
}

export function appMenuTemplate(state: AppMenuState, actions: AppMenuActions): MenuItemConstructorOptions[] {
  const mac = state.platform === 'mac';
  const settings: MenuItemConstructorOptions = {
    label: 'Settings…',
    accelerator: 'CmdOrCtrl+,',
    click: actions.openSettings,
  };
  const quit: MenuItemConstructorOptions = {
    label: 'Quit Zamu',
    accelerator: 'CmdOrCtrl+Q',
    click: actions.quit,
  };
  const close: MenuItemConstructorOptions = {
    label: 'Close Window',
    accelerator: 'CmdOrCtrl+W',
    click: actions.closeWindow,
  };

  const serverItems: MenuItemConstructorOptions[] = state.servers.map((server) => ({
    label: server.name,
    type: 'radio',
    checked: server.active,
    ...(server.shortcut !== null ? { accelerator: `CmdOrCtrl+${server.shortcut}` } : {}),
    click: () => actions.switchServer(server.id),
  }));

  const template: MenuItemConstructorOptions[] = [];
  if (mac) {
    template.push({
      label: 'Zamu',
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        settings,
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        quit,
      ],
    });
  } else {
    template.push({ label: 'File', submenu: [settings, { type: 'separator' }, close, quit] });
  }
  template.push({
    label: 'Edit',
    submenu: [
      { role: 'undo' },
      { role: 'redo' },
      { type: 'separator' },
      { role: 'cut' },
      { role: 'copy' },
      { role: 'paste' },
      ...(mac ? ([{ role: 'pasteAndMatchStyle' }] as MenuItemConstructorOptions[]) : []),
      { role: 'selectAll' },
    ],
  });
  template.push({
    label: 'View',
    submenu: [
      { role: 'reload' },
      { role: 'toggleDevTools' },
      { type: 'separator' },
      { role: 'resetZoom' },
      { role: 'zoomIn' },
      { role: 'zoomOut' },
      { type: 'separator' },
      { role: 'togglefullscreen' },
    ],
  });
  template.push({
    label: 'Server',
    submenu: [
      ...serverItems,
      ...(serverItems.length > 0 ? ([{ type: 'separator' }] as MenuItemConstructorOptions[]) : []),
      { label: 'Add Server…', click: actions.addServer },
      { label: 'Open Inbox', click: actions.openInbox, enabled: state.servers.length > 0 },
    ],
  });
  template.push({
    label: 'Window',
    submenu: [
      { role: 'minimize' },
      ...(mac ? ([{ role: 'zoom' }] as MenuItemConstructorOptions[]) : []),
      close,
    ],
  });
  return template;
}
