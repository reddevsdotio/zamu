// The app's own pages, picked by location.pathname (APP_PAGES): the main process loads app://zamu/<page>
// and every path serves this one index.html. Links between the settings sections change the path in the
// page. The theme follows the app setting from the first render on.

import { useEffect } from 'react';
import { APP_PAGES, type ZamuAppApi } from '../../src/shared/app-api';
import { AppProvider, useApp } from './app-context';
import { ConnectPage } from './pages/ConnectPage';
import { LinkPage } from './pages/LinkPage';
import { OfflinePage } from './pages/OfflinePage';
import { SettingsPage } from './pages/SettingsPage';
import { applyTheme } from './theme';

const TITLES: Record<string, string> = {
  [APP_PAGES.welcome]: 'Zamu',
  [APP_PAGES.addServer]: 'Add a server · Zamu',
  [APP_PAGES.settings]: 'App settings · Zamu',
  [APP_PAGES.servers]: 'App settings · Zamu',
  [APP_PAGES.link]: 'Open a link · Zamu',
  [APP_PAGES.offline]: 'Can’t reach the server · Zamu',
};

export interface AppProps {
  api: ZamuAppApi;
  now?: () => number;
  tickMs?: number;
}

export function App({ api, now, tickMs }: AppProps) {
  useEffect(() => {
    document.documentElement.dataset.desktop = api.platform;
    api.getSettings().then(
      (settings) => applyTheme(settings.theme),
      () => applyTheme('system'),
    );
  }, [api]);

  return (
    <AppProvider api={api} now={now} tickMs={tickMs}>
      <Page />
    </AppProvider>
  );
}

function Page() {
  const { path } = useApp();
  useEffect(() => {
    document.title = TITLES[path] ?? 'Zamu';
  }, [path]);

  switch (path) {
    case APP_PAGES.addServer:
      return <ConnectPage key="add" mode="add" />;
    case APP_PAGES.settings:
      return <SettingsPage section="general" />;
    case APP_PAGES.servers:
      return <SettingsPage section="servers" />;
    case APP_PAGES.link:
      return <LinkPage />;
    case APP_PAGES.offline:
      return <OfflinePage />;
    default:
      return <ConnectPage key="welcome" mode="welcome" />;
  }
}
