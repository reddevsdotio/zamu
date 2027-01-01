// The right-click menu of every view. Electron shows none by default, so without it text can't be cut,
// copied or pasted with the mouse. Links get Copy link and Open link in browser.

import { stayInBrowser } from '@zamu/contracts/desktop-links';
import { type ContextMenuParams, clipboard, Menu, type MenuItemConstructorOptions, shell } from 'electron';

const EXTERNAL = /^(https?|mailto):/i;

export function contextMenuTemplate(params: ContextMenuParams): MenuItemConstructorOptions[] {
  const items: MenuItemConstructorOptions[] = [];
  if (params.linkURL) {
    const url = params.linkURL;
    items.push({ label: 'Copy link', click: () => clipboard.writeText(url) });
    if (EXTERNAL.test(url))
      // stayInBrowser: the web app may be set to hand task addresses right back to this app.
      items.push({
        label: 'Open link in browser',
        click: () => void shell.openExternal(stayInBrowser(url)),
      });
    items.push({ type: 'separator' });
  }
  const { editFlags, isEditable, selectionText } = params;
  if (isEditable) {
    items.push(
      { role: 'undo', enabled: editFlags.canUndo },
      { role: 'redo', enabled: editFlags.canRedo },
      { type: 'separator' },
      { role: 'cut', enabled: editFlags.canCut },
      { role: 'copy', enabled: editFlags.canCopy },
      { role: 'paste', enabled: editFlags.canPaste },
      { role: 'selectAll', enabled: editFlags.canSelectAll },
    );
  } else if (selectionText.trim() !== '') {
    items.push({ role: 'copy' });
  }
  while (items.at(-1)?.type === 'separator') items.pop();
  return items;
}

export function showContextMenu(params: ContextMenuParams): void {
  const template = contextMenuTemplate(params);
  if (template.length > 0) Menu.buildFromTemplate(template).popup();
}
