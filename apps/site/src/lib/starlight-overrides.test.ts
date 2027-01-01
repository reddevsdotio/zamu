import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { noSidebarStorage, SIDEBAR_SCRIPT } from './starlight-overrides';

// A Starlight update that moves the script would bring the sessionStorage write back without an error.
it('matches the sidebar script of the installed Starlight', () => {
  const internals = fileURLToPath(
    new URL('components-internals/SidebarPersistState.js', import.meta.resolve('@astrojs/starlight')),
  );
  expect(existsSync(internals)).toBe(true);
  expect(internals).toMatch(SIDEBAR_SCRIPT);
  expect(noSidebarStorage().load(internals)).toBe('export {};');
  expect(noSidebarStorage().load('/src/lib/theme.ts')).toBeUndefined();
});
