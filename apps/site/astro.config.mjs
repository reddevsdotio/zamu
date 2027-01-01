// zamu.dev: the landing page in src/pages and the docs, which Starlight renders under /docs.
import starlight from '@astrojs/starlight';
import { defineConfig } from 'astro/config';
import { docsSidebar } from './src/docs/pages.ts';
import { sharedHead } from './src/lib/head.ts';
import { noSidebarStorage, noSitemap } from './src/lib/starlight-overrides.ts';

export default defineConfig({
  site: 'https://zamu.dev',
  redirects: {
    '/docs': '/docs/guide/',
    '/docs/privacy': '/privacy/',
  },
  // Starlight turns this on. Off, a page loads only the scripts for the theme, copy and search.
  prefetch: false,
  markdown: {
    // The docs write flags such as --json and straight quotes, and the command card has one text colour.
    smartypants: false,
    syntaxHighlight: false,
  },
  integrations: [
    noSitemap(),
    starlight({
      title: 'Zamu',
      customCss: ['./src/styles/site.css', './src/styles/docs.css'],
      head: sharedHead,
      routeMiddleware: ['./src/lib/starlight-route-data.ts', './src/docs/route-data.ts'],
      sidebar: docsSidebar,
      tableOfContents: { minHeadingLevel: 2, maxHeadingLevel: 2 },
      // Starlight's links to headings reach only the files in the folders named here.
      markdown: { processedDirs: ['../..'] },
      // src/docs/code-cards.ts draws the code blocks.
      expressiveCode: false,
      // src/pages/404.astro is the page.
      disable404Route: true,
      components: {
        // Both layouts use the same theme script and the same toggle.
        ThemeProvider: './src/components/ThemeScript.astro',
        ThemeSelect: './src/components/ThemeToggle.astro',
        Header: './src/components/docs/Header.astro',
        Sidebar: './src/components/docs/Sidebar.astro',
        MobileMenuToggle: './src/components/docs/MenuToggle.astro',
        PageTitle: './src/components/docs/PageTitle.astro',
        Footer: './src/components/docs/PageFooter.astro',
      },
    }),
  ],
  vite: {
    plugins: [noSidebarStorage()],
  },
});
