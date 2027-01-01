// /llms.txt tells an agent what Zamu is and where the docs are as Markdown. The format is https://llmstxt.org.
import { getCollection } from 'astro:content';
import type { APIRoute } from 'astro';
import { DOCS_PAGES } from '../docs/pages';
import { SITE_URL } from '../docs/rewrite-links';

const INTRO = `# Zamu

> Zamu is a self-hosted, MIT-licensed project management tool for teams where AI coding agents work next to people.

Each page of the docs is listed here as Markdown. Inside a page the links go to the web pages. For the Markdown of one, replace the slash at the end of its address with .md.

## Docs
`;

export const GET: APIRoute = async () => {
  const entries = new Map((await getCollection('docs')).map(({ id, data }) => [id, data]));
  const list = DOCS_PAGES.map(({ id }) => {
    const data = entries.get(id);
    return `- [${data?.title}](${SITE_URL}/${id}.md): ${data?.description}`;
  });
  return new Response(`${INTRO}\n${list.join('\n')}\n`, {
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
};
