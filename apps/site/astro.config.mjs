// zamu.dev: the landing page in src/pages and the docs, which Starlight renders under /docs.
import starlight from '@astrojs/starlight';
import { defineConfig } from 'astro/config';
import { sharedHead } from './src/lib/head.ts';
import { noSidebarStorage, noSitemap } from './src/lib/starlight-overrides.ts';

export default defineConfig({
  site: 'https://zamu.dev',
  integrations: [
    noSitemap(),
    starlight({
      title: 'Zamu',
      customCss: ['./src/styles/site.css', './src/styles/docs.css'],
      head: sharedHead,
      routeMiddleware: './src/lib/starlight-route-data.ts',
      components: {
        // Both layouts use the same theme script and the same toggle.
        ThemeProvider: './src/components/ThemeScript.astro',
        ThemeSelect: './src/components/ThemeToggle.astro',
      },
    }),
  ],
  vite: {
    plugins: [noSidebarStorage()],
  },
});
