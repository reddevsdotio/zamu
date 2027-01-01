// Each docs page as plain Markdown, at its route with .md added, such as /docs/guide.md. The links are full addresses,
// so the text works outside the site.
import { getCollection } from 'astro:content';
import type { APIRoute } from 'astro';
import { DOCS_PAGES } from '../docs/pages';
import { rewriteLinks } from '../docs/rewrite-links';

export async function getStaticPaths() {
  const entries = new Map((await getCollection('docs')).map((entry) => [entry.id, entry]));
  return DOCS_PAGES.map(({ id, file }) => {
    const entry = entries.get(id);
    return {
      params: { page: id },
      props: { markdown: `# ${entry?.data.title}\n\n${rewriteLinks(entry?.body ?? '', file, 'absolute')}` },
    };
  });
}

export const GET: APIRoute<{ markdown: string }> = ({ props }) =>
  new Response(props.markdown, { headers: { 'content-type': 'text/markdown; charset=utf-8' } });
