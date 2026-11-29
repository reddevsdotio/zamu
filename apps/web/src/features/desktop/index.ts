// The web app's side of Zamu for desktop (M9 R2): the bridge hook, the window chrome, the update card's
// state and the workspace report. The person menu's server list lives in features/shell/menus.tsx.

export { desktopKey, getDesktopBridge, useDesktop } from './bridge';
export { DESKTOP_CHROME_CSS, DESKTOP_CHROME_STYLE_ID, DesktopChrome } from './chrome';
export { UPDATE_DISMISSED_KEY, type UpdateReady, useUpdateReady } from './updates';
export { useReportWorkspace } from './workspace';
