import { defineConfig } from 'vitest/config';

// The tests cover the plain modules next to the components. They need neither Astro nor a browser.
export default defineConfig({
  test: {
    name: 'site',
    environment: 'node',
    include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
  },
});
