import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Two projects: the main process and preloads (*.test.ts under src/) run in Node with Electron mocked;
// the app's own pages (*.test.tsx under renderer/) run in jsdom with Testing Library, with `~` pointing
// at the web app's source for the UI kit, as in renderer/vite.config.ts.
const webSrc = fileURLToPath(new URL('../web/src', import.meta.url));

export default defineConfig({
  test: {
    name: 'zamu-desktop',
    passWithNoTests: true,
    projects: [
      {
        extends: true,
        test: {
          name: 'zamu-desktop',
          environment: 'node',
          include: ['src/**/*.test.ts'],
        },
      },
      {
        extends: true,
        plugins: [react()],
        resolve: {
          alias: { '~': webSrc },
          dedupe: ['react', 'react-dom', 'react-aria-components'],
        },
        test: {
          name: 'zamu-desktop-renderer',
          environment: 'jsdom',
          include: ['renderer/src/**/*.test.tsx'],
          setupFiles: ['./renderer/vitest.setup.ts'],
        },
      },
    ],
  },
});
