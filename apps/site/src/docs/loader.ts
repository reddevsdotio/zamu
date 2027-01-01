// The loader of the docs collection. It reads docs/*.md and CONTRIBUTING.md where they are, so the same files serve
// GitHub and the site. They have no front matter: the title and the description come from the text.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Loader, LoaderContext } from 'astro/loaders';
import { GITHUB_URL } from '../lib/links';
import { codeCards } from './code-cards';
import { diagrams } from './diagrams';
import { DOCS_PAGES, type DocsPage } from './pages';
import { parseDoc } from './parse-doc';
import { linkedRepositoryFiles, rewriteLinks } from './rewrite-links';
import { tableLabels } from './table-labels';

export function repositoryDocsLoader(): Loader {
  return {
    name: 'zamu-repository-docs',
    async load(context) {
      const root = new URL('../../', context.config.root);
      // Twelve files render in well under a second, so each run starts again and no change goes unseen.
      context.store.clear();
      for (const page of DOCS_PAGES) await loadPage(page, root, context);

      const paths = new Map(DOCS_PAGES.map((page) => [fileURLToPath(new URL(page.file, root)), page]));
      context.watcher?.add([...paths.keys()]);
      context.watcher?.on('change', async (changed) => {
        const page = paths.get(changed);
        if (page) await loadPage(page, root, context);
      });
    },
  };
}

async function loadPage({ file, id }: DocsPage, root: URL, context: LoaderContext): Promise<void> {
  const fileURL = new URL(file, root);
  const filePath = fileURLToPath(fileURL);
  const { title, description, body } = parseDoc(await readFile(fileURL, 'utf8'), file);

  const missing = linkedRepositoryFiles(body, file).filter((linked) => !existsSync(new URL(linked, root)));
  if (missing.length > 0) {
    throw new Error(`${file} links to ${missing.join(', ')}, which the repository does not have.`);
  }

  const data = await context.parseData({
    id,
    data: { title, description, editUrl: `${GITHUB_URL}/blob/main/${file}` },
    filePath,
  });
  const rendered = await context.renderMarkdown(rewriteLinks(body, file, 'site'), { fileURL });
  // The diagrams come first: the code cards take every block that is left.
  rendered.html = tableLabels(codeCards(diagrams(rendered.html, file)));

  context.store.set({
    id,
    data,
    body,
    // Astro looks for the images of a page next to this path, which it wants relative to the site.
    filePath: relative(fileURLToPath(context.config.root), filePath).replaceAll('\\', '/'),
    rendered,
    assetImports: rendered.metadata?.imagePaths,
  });
}
