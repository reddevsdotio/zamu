// What every page of the app needs: the main process's API (window.zamuApp), the clock, and in-page
// navigation between the pages. The clock and the API come in as props, so tests pass a fake API and a
// fixed time instead of reading window.zamuApp and Date.now().

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { RouterProvider } from 'react-aria-components';
import type { ZamuAppApi } from '../../src/shared/app-api';

export interface AppContextValue {
  api: ZamuAppApi;
  /** The current time in ms. */
  now: () => number;
  /** The page's path (APP_PAGES). */
  path: string;
  /** Shows another page without reloading. */
  navigate: (path: string) => void;
  /** Delay of the offline page's refresh, in ms. */
  tickMs: number;
}

const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const value = useContext(AppContext);
  if (!value) throw new Error('useApp() outside <AppProvider>.');
  return value;
}

export interface AppProviderProps {
  api: ZamuAppApi;
  now?: () => number;
  tickMs?: number;
  children: ReactNode;
}

export function AppProvider({ api, now = Date.now, tickMs = 1000, children }: AppProviderProps) {
  const [path, setPath] = useState(() => window.location.pathname);

  useEffect(() => {
    const onPop = () => setPath(window.location.pathname);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = useCallback((next: string) => {
    if (next !== window.location.pathname) window.history.pushState(null, '', next);
    setPath(next);
  }, []);

  const value = useMemo(() => ({ api, now, path, navigate, tickMs }), [api, now, path, navigate, tickMs]);
  return (
    <AppContext.Provider value={value}>
      {/* React Aria links (the settings nav) navigate in the page instead of loading it again. */}
      <RouterProvider navigate={navigate}>{children}</RouterProvider>
    </AppContext.Provider>
  );
}

/** Loads a value once and on reload(); keeps the last value while reloading. */
export function useLoad<T>(load: () => Promise<T>): {
  data: T | undefined;
  error: boolean;
  reload: () => Promise<void>;
  set: (value: T) => void;
} {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState(false);
  const latest = useRef(load);
  latest.current = load;
  const reload = useCallback(async () => {
    try {
      setData(await latest.current());
      setError(false);
    } catch {
      setError(true);
    }
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { data, error, reload, set: setData };
}
