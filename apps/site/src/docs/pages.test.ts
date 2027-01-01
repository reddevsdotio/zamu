import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { DOCS_PAGES } from './pages';
import { parseDoc } from './parse-doc';
import { rewriteLinks } from './rewrite-links';

const root = new URL('../../../../', import.meta.url);

it('has a page for every file in docs/ and for CONTRIBUTING.md', () => {
  const docs = readdirSync(new URL('docs/', root)).filter((name) => name.endsWith('.md'));
  expect(DOCS_PAGES.map(({ file }) => file).sort()).toEqual(
    ['CONTRIBUTING.md', ...docs.map((name) => `docs/${name}`)].sort(),
  );
});

// On the site a page has a title and no file name, so a link that reads "guide.md" names something the reader
// never sees. A link to a file outside the docs may keep its name: it leads to GitHub, where the file is the point.
it('names a linked docs page by its title or a phrase, not by its file', () => {
  const sources = DOCS_PAGES.map(({ file }) => ({ file, source: readFileSync(new URL(file, root), 'utf8') }));
  // "Backlog.md" is the title of a page.
  const titles = new Set(sources.map(({ file, source }) => parseDoc(source, file).title));
  const named = sources.flatMap(({ file, source }) =>
    // After the rewrite, only a link to a docs page has an address that starts with a slash.
    [...rewriteLinks(source, file, 'site').matchAll(/\[([^\]]+)\]\(\/[^)]*\)/g)]
      .map((match) => match[1] ?? '')
      .filter((text) => /^`?[\w./-]+\.md`?$/.test(text) && !titles.has(text))
      .map((text) => `${file}: [${text}]`),
  );
  expect(named).toEqual([]);
});
