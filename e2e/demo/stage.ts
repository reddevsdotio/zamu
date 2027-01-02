// The page the demo recording is taken from: the web app in a frame, as a browser window, above a terminal. The
// spec serves it from the app's own address, so the frame is same-origin and this page can scroll it and read
// its colours. Nothing here moves by itself: the spec sets each state and takes a picture of it.

/** Heights in pixels: the title bar of each window, and a line of the terminal. The app gets the rest. */
const BAR = 30;
const LINE = 20;
/** The terminal shows whole lines only, so a scrolled one is never cut in half. */
const LINES = 11;
const PADDING = 12;

/** The colours the stage takes from the app, so both themes come from tokens.css. */
const TOKENS = ['--bg', '--bg-lane', '--line', '--fg', '--fg-2', '--fg-3', '--ok'];

declare global {
  interface Window {
    /** Draws the terminal: every row, the last one with the cursor. */
    drawTerminal(rows: { command: boolean; text: string }[]): void;
    /** Loads the app's page again and resolves when it has. */
    reloadApp(): Promise<void>;
    /** Copies the app's colours and puts its content column at `top`. */
    settleApp(top: number): void;
    /** Where the content column would have to be for `element` to sit `gap` pixels under its top edge. */
    scrollTopFor(element: Element, gap: number): number;
  }
}

function stageScript(tokens: string[]): void {
  const frame = document.querySelector('iframe') as HTMLIFrameElement;
  const terminal = document.querySelector('#terminal') as HTMLElement;

  /** The part of the task page that scrolls: the first scrolling ancestor of its title. */
  const column = (): HTMLElement | null => {
    const view = frame.contentWindow;
    let element = frame.contentDocument?.querySelector('h1')?.parentElement ?? null;
    while (element && view && !/auto|scroll/.test(view.getComputedStyle(element).overflowY)) {
      element = element.parentElement;
    }
    return element;
  };

  window.drawTerminal = (rows) => {
    terminal.replaceChildren(
      ...rows.map((row, index) => {
        const line = document.createElement('div');
        line.textContent = row.text;
        if (row.command) line.className = 'command';
        if (index === rows.length - 1) line.append(document.createElement('b'));
        return line;
      }),
    );
    terminal.scrollTop = terminal.scrollHeight;
  };

  window.reloadApp = () =>
    new Promise((resolve) => {
      frame.addEventListener('load', () => resolve(), { once: true });
      frame.contentWindow?.location.reload();
    });

  window.settleApp = (top) => {
    const root = frame.contentDocument?.documentElement;
    if (!root || !frame.contentWindow) throw new Error('the app is not loaded');
    const style = frame.contentWindow.getComputedStyle(root);
    for (const token of tokens)
      document.documentElement.style.setProperty(token, style.getPropertyValue(token));
    const scrolling = column();
    if (scrolling) scrolling.scrollTop = top;
  };

  window.scrollTopFor = (element, gap) => {
    const scrolling = column();
    if (!scrolling) throw new Error('the task page does not scroll');
    const top =
      scrolling.scrollTop + element.getBoundingClientRect().top - scrolling.getBoundingClientRect().top - gap;
    return Math.max(0, Math.min(top, scrolling.scrollHeight - scrolling.clientHeight));
  };
}

/** The stage for the app page at `path`, with the texts of the two title bars. */
export function stageHtml(path: string, titles: { browser: string; terminal: string }): string {
  const inHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Zamu demo</title>
<style>
  :root { color-scheme: light dark; }
  html, body { height: 100%; margin: 0; overflow: hidden; }
  body {
    display: grid;
    grid-template-rows: ${BAR}px 1fr ${BAR}px ${LINES * LINE + 2 * PADDING}px;
    background: var(--bg);
    font: 12.5px/${LINE}px ui-monospace, 'SFMono-Regular', Menlo, 'DejaVu Sans Mono', monospace;
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 0 14px;
    border-bottom: 1px solid var(--line);
    background: var(--bg-lane);
    color: var(--fg-3);
    font-size: 12px;
  }
  .bar + iframe + .bar { border-top: 1px solid var(--line); }
  .bar i { width: 10px; height: 10px; border-radius: 50%; background: var(--line); }
  .bar span { margin-left: 8px; }
  iframe { width: 100%; height: 100%; border: 0; }
  #terminal {
    height: ${LINES * LINE}px;
    margin: ${PADDING}px 16px;
    overflow: hidden;
    color: var(--fg-2);
    white-space: pre-wrap;
    word-break: break-all;
  }
  #terminal .command { color: var(--fg); }
  #terminal .command::before { content: '$ '; color: var(--ok); }
  #terminal b {
    display: inline-block;
    width: 7px;
    height: 15px;
    background: var(--fg-2);
    vertical-align: text-bottom;
  }
</style>
</head>
<body>
<div class="bar"><i></i><i></i><i></i><span>${inHtml(titles.browser)}</span></div>
<iframe src="${inHtml(path)}" title="Zamu"></iframe>
<div class="bar"><i></i><i></i><i></i><span>${inHtml(titles.terminal)}</span></div>
<div id="terminal"></div>
<script>(${stageScript.toString()})(${JSON.stringify(TOKENS)});</script>
</body>
</html>`;
}
