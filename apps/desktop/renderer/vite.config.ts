// Builds the desktop app's own pages (first launch, app settings, the link prompt, the offline page)
// into renderer/dist, which the main process serves at app://zamu. The pages use the web app's UI kit
// and styles through the `~` alias, so they look like Zamu without a second kit. The page's CSP allows
// scripts, styles, fonts and images from 'self' only, so everything ships in dist/ (fonts included).

import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const root = fileURLToPath(new URL('.', import.meta.url));
const webSrc = fileURLToPath(new URL('../../web/src', import.meta.url));

export default defineConfig({
  root,
  base: '/',
  resolve: {
    alias: { '~': webSrc },
    // The kit's files resolve react from apps/web; keep one copy.
    dedupe: ['react', 'react-dom', 'react-aria-components'],
  },
  plugins: [tailwindcss(), react()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // No inline <script>: the CSP allows scripts from 'self' only.
    modulePreload: { polyfill: false },
    // One local bundle (React, React Aria and the kit, about 510 kB) loaded from disk, not the network.
    chunkSizeWarningLimit: 700,
  },
});
