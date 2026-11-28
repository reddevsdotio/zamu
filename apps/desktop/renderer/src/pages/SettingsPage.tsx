// App settings (M9 frames 055–066, 093–096): a header with the way back to the server on screen (Esc),
// a nav with Servers and General, and the section. The servers list is loaded here, because the header
// names the active server and the Servers section changes the list.

import { Link } from 'react-aria-components';
import { Button } from '~/ui/Button';
import { cn } from '~/ui/cn';
import { APP_PAGES } from '../../../src/shared/app-api';
import { useApp, useLoad } from '../app-context';
import { usePageKeys, WindowBar } from '../parts';
import { GeneralSection } from './GeneralSection';
import { ServersSection } from './ServersSection';

const SECTIONS = [
  { label: 'Servers', href: APP_PAGES.servers },
  { label: 'General', href: APP_PAGES.settings },
] as const;

export function SettingsPage({ section }: { section: 'servers' | 'general' }) {
  const { api } = useApp();
  const servers = useLoad(() => api.listServers());
  const active = servers.data?.find((server) => server.active) ?? null;
  const back = active ? () => void api.activate(active.id) : null;
  usePageKeys({ onEscape: back });

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-bg text-fg">
      <WindowBar platform={api.platform} />
      <header
        data-view-header
        className="flex h-13 shrink-0 items-center gap-2 border-b border-line-soft pr-3.5 pl-6"
      >
        <h1 className="m-0 truncate font-serif text-xl font-medium text-fg">App settings</h1>
        <span className="flex-1" />
        {back && active ? (
          <Button variant="secondary" kbd="Esc" onPress={back}>
            Back to {active.name}
          </Button>
        ) : null}
      </header>
      <div className="grid min-h-0 flex-1 grid-cols-[220px_minmax(0,1fr)]">
        <nav
          aria-label="App settings"
          className="flex flex-col gap-0.5 overflow-y-auto border-r border-line-soft px-2.5 py-1.5"
        >
          {SECTIONS.map((item) => {
            const current = (item.href === APP_PAGES.servers) === (section === 'servers');
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={current ? 'page' : undefined}
                className={cn(
                  'flex h-7.5 items-center rounded-md px-2 text-sm font-medium outline-none focus-visible:focus-ring-inset',
                  current ? 'bg-bg-lane text-fg' : 'text-fg-2 hover:bg-bg-lane hover:text-fg',
                )}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
        <main className="min-h-0 overflow-y-auto px-12 pt-6 pb-12">
          <div className="flex max-w-180 flex-col gap-4.5">
            {section === 'servers' ? (
              <ServersSection servers={servers.data} failed={servers.error} reload={servers.reload} />
            ) : (
              <GeneralSection />
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
