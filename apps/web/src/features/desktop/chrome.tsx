// The window chrome inside Zamu for desktop (M9 frames 067–074). The operating system draws the window
// buttons; the page marks where the window can be dragged and keeps its own buttons clear of the OS ones.
// The preload sets data-desktop="mac|win|linux" on <html>, and every rule here is keyed on it, so a browser
// matches none of them:
//
//   mac    the traffic lights sit over the sidebar: its top grows to 40px and drags the window, and the
//          top 52px of the content area (the view header) drags it too
//   win    the title-bar overlay buttons sit over the right end of the view header: the header keeps 150px
//          free on the right, and the same top strip drags the window
//   linux  the native frame stays: nothing
//
// The drag areas are two empty elements of the kit (AppFrame's strip and the Sidebar's top), not the
// headers themselves, so every page gets them without marking its header. Chromium subtracts no-drag
// boxes that come later in the page from the drag area, so everything a person can press, type in or open
// (and every popover and modal) is no-drag. View headers carry data-view-header for the Windows padding.

/** The style element's key: React hoists it into <head> once, however many shells render it. */
export const DESKTOP_CHROME_STYLE_ID = 'zamu-desktop-chrome';

const FRAMELESS = `html:is([data-desktop='mac'], [data-desktop='win'])`;

const INTERACTIVE = [
  'a[href]',
  'button',
  'input',
  'select',
  'textarea',
  'summary',
  'label',
  '[contenteditable]',
  '[tabindex]',
  '[role="button"]',
  '[role="link"]',
  '[role="tab"]',
  '[role="menuitem"]',
  '[role="menuitemradio"]',
  '[role="menuitemcheckbox"]',
  '[role="option"]',
  '[role="checkbox"]',
  '[role="radio"]',
  '[role="switch"]',
  '[role="combobox"]',
  '[role="searchbox"]',
  '[role="textbox"]',
  '[role="slider"]',
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="menu"]',
  '[role="listbox"]',
  '[role="tooltip"]',
  // React Aria popovers and tooltips carry their placement; the kit's Modal marks its overlay.
  '[data-placement]',
  '[data-modal-overlay]',
].join(', ');

export const DESKTOP_CHROME_CSS = `
${FRAMELESS} [data-window-drag] { display: block; -webkit-app-region: drag; app-region: drag; }
${FRAMELESS} :is(${INTERACTIVE}) { -webkit-app-region: no-drag; app-region: no-drag; }
html[data-desktop='win'] [data-window-drag='sidebar'] { display: none; }
html[data-desktop='mac'] [data-window-drag='sidebar'] { flex: none; height: 40px; margin: -10px -8px 0; }
html[data-desktop='win'] [data-view-header] { padding-right: 150px; }
`;

/**
 * The drag areas and the room for the window buttons. The shell renders it while the desktop bridge is
 * there; its rules only match under html[data-desktop].
 */
export function DesktopChrome() {
  return (
    <style href={DESKTOP_CHROME_STYLE_ID} precedence="medium">
      {DESKTOP_CHROME_CSS}
    </style>
  );
}
