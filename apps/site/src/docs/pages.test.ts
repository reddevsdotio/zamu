import { readdirSync } from 'node:fs';
import { expect, it } from 'vitest';
import { DOCS_PAGES } from './pages';

it('has a page for every file in docs/ and for CONTRIBUTING.md', () => {
  const docs = readdirSync(new URL('../../../../docs/', import.meta.url)).filter((name) =>
    name.endsWith('.md'),
  );
  expect(DOCS_PAGES.map(({ file }) => file).sort()).toEqual(
    ['CONTRIBUTING.md', ...docs.map((name) => `docs/${name}`)].sort(),
  );
});
