import { describe, expect, it } from 'vitest';
import { pickTheme, THEME_KEY, themeScript } from './theme';

describe('pickTheme', () => {
  it('follows the system without a stored choice', () => {
    expect(pickTheme(null, true)).toBe('dark');
    expect(pickTheme(null, false)).toBe('light');
  });

  it('keeps the stored choice whatever the system says', () => {
    expect(pickTheme('light', true)).toBe('light');
    expect(pickTheme('dark', false)).toBe('dark');
  });

  it('ignores a stored value that is not a theme', () => {
    expect(pickTheme('', true)).toBe('dark');
    expect(pickTheme('auto', false)).toBe('light');
  });
});

/** Runs the inline script the way a page does, on stand-ins for the few browser objects it uses. */
function runScript({ stored = null as string | null, systemIsDark = false, blocked = false } = {}) {
  class FakeElement {
    constructor(readonly isToggle: boolean) {}
    closest(selector: string) {
      return this.isToggle && selector === '[data-theme-toggle]' ? this : null;
    }
  }
  type Listener = (event: object) => void;
  const listeners: Record<string, Listener> = {};
  const listen = (type: string, listener: Listener) => {
    listeners[type] = listener;
  };
  const classes = new Set<string>();
  const root = {
    dataset: {} as { theme?: string },
    classList: { toggle: (name: string, on: boolean) => (on ? classes.add(name) : classes.delete(name)) },
  };
  const store = new Map<string, string>(stored === null ? [] : [[THEME_KEY, stored]]);
  const writes: string[] = [];
  const refuse = () => {
    if (blocked) throw new Error('SecurityError');
  };
  const localStorage = {
    getItem: (key: string) => {
      refuse();
      return store.get(key) ?? null;
    },
    setItem: (key: string, value: string) => {
      refuse();
      writes.push(`${key}=${value}`);
      store.set(key, value);
    },
  };
  const system = { matches: systemIsDark, addEventListener: listen };
  const globals = {
    document: { documentElement: root, addEventListener: listen },
    matchMedia: () => system,
    addEventListener: listen,
    localStorage,
    Element: FakeElement,
  };
  new Function(...Object.keys(globals), themeScript)(...Object.values(globals));

  return {
    writes,
    store,
    theme: () => ({ classes: [...classes], data: root.dataset.theme }),
    click: (isToggle = true) => listeners.click?.({ target: new FakeElement(isToggle) }),
    setSystem: (isDark: boolean) => {
      system.matches = isDark;
      listeners.change?.({});
    },
    comeBack: () => listeners.pageshow?.({ persisted: true }),
  };
}

describe('themeScript', () => {
  it('marks the page with the class and data-theme, and stores nothing', () => {
    const page = runScript({ systemIsDark: true });
    expect(page.theme()).toEqual({ classes: ['dark'], data: 'dark' });
    page.setSystem(false);
    page.click(false);
    expect(page.theme()).toEqual({ classes: ['light'], data: 'light' });
    expect(page.writes).toEqual([]);
  });

  it('stores the choice on a click and then stops following the system', () => {
    const page = runScript({ systemIsDark: true });
    page.click();
    expect(page.theme()).toEqual({ classes: ['light'], data: 'light' });
    expect(page.writes).toEqual([`${THEME_KEY}=light`]);
    page.setSystem(true);
    expect(page.theme().data).toBe('light');
  });

  it('starts from the stored choice', () => {
    expect(runScript({ stored: 'dark' }).theme()).toEqual({ classes: ['dark'], data: 'dark' });
  });

  it('reads the choice again on a page the back button restores', () => {
    const page = runScript();
    page.store.set(THEME_KEY, 'dark');
    page.comeBack();
    expect(page.theme().data).toBe('dark');
  });

  it('still switches when the browser blocks storage', () => {
    const page = runScript({ blocked: true });
    expect(page.theme().data).toBe('light');
    page.click();
    expect(page.theme().data).toBe('dark');
  });
});
