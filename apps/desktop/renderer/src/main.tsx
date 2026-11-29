// Entry of the app's own pages. window.zamuApp comes from the app pages' preload; without it (the page
// opened outside the desktop app) there is nothing to drive. `pnpm dev:renderer` runs the pages in a
// browser against the fake API with sample data.

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import type { ZamuAppApi } from '../../src/shared/app-api';
import { App } from './App';
import './styles.css';

async function start() {
  const root = document.getElementById('root');
  if (!root) return;
  let api: ZamuAppApi | undefined = window.zamuApp;
  if (!api && import.meta.env.DEV) {
    const { sampleApp } = await import('./testing/fake-app');
    api = sampleApp(new URLSearchParams(window.location.search));
  }
  createRoot(root).render(
    <StrictMode>
      {api ? (
        <App api={api} />
      ) : (
        <main className="grid h-dvh place-items-center p-6 text-fg-2">
          These pages belong to Zamu for desktop. Open the app to use them.
        </main>
      )}
    </StrictMode>,
  );
}

void start();
