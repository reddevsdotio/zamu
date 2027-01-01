// The colour theme of the site. themeScript runs inline in the head of every page, before the first paint. It
// marks <html> twice: with the class `light` or `dark`, which the tokens use, and with data-theme, which
// Starlight uses. It reads the stored choice, follows the system when there is none, and writes to storage only
// when the reader clicks a button that has the attribute data-theme-toggle.

export type Theme = 'light' | 'dark';

export const THEME_KEY = 'zamu-theme';

/** The stored choice wins. Without one, or with a value the site never writes, the system decides. */
export function pickTheme(stored: string | null, systemIsDark: boolean): Theme {
  if (stored === 'light' || stored === 'dark') return stored;
  return systemIsDark ? 'dark' : 'light';
}

// Both functions are written into the page as source text, so this one may use only its arguments and globals.
function start(key: string, pick: typeof pickTheme) {
  const root = document.documentElement;
  const system = matchMedia('(prefers-color-scheme: dark)');

  // A browser that blocks site data throws on every use of localStorage. The toggle then lasts for one page.
  const read = () => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  };
  const show = (theme: Theme) => {
    root.classList.toggle('light', theme === 'light');
    root.classList.toggle('dark', theme === 'dark');
    root.dataset.theme = theme;
  };
  const update = () => show(pick(read(), system.matches));

  update();
  system.addEventListener('change', update);
  // The back button can restore a page as it was before the reader switched the theme on another one.
  addEventListener('pageshow', (event) => {
    if (event.persisted) update();
  });
  document.addEventListener('click', (event) => {
    if (!(event.target instanceof Element) || !event.target.closest('[data-theme-toggle]')) return;
    const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
    show(next);
    try {
      localStorage.setItem(key, next);
    } catch {}
  });
}

export const themeScript = `(${start})(${JSON.stringify(THEME_KEY)}, ${pickTheme});`;
