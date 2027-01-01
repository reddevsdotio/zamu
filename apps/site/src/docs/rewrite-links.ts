// Rewrites the links of a docs file, which are written for GitHub, in the Markdown itself. The pages of the site and
// the Markdown copies both go through here, so a link leads to the same place in each. It replaces a plugin for the
// Markdown engine because the copies are never rendered. Code is left as it is.
import { posix } from 'node:path';
import { GITHUB_URL } from '../lib/links';
import { DOCS_PAGES } from './pages';

export const SITE_URL = 'https://zamu.dev';

/** `site` gives routes such as /docs/guide/. `absolute` gives full addresses, for a copy read somewhere else. */
export type LinkStyle = 'site' | 'absolute';

const idByFile = new Map(DOCS_PAGES.map(({ file, id }) => [file, id]));

// One alternative per part of a Markdown file: a fenced block, code in a line, an image, the address of a link and a
// link definition. The first two only keep the others out of code.
const PARTS = new RegExp(
  [
    /^[ \t]*(?<fence>`{3,}|~{3,})[^\n]*\n(?:[\s\S]*?\n)??[ \t]*\k<fence>[`~]*[ \t]*$/.source,
    /(?<!`)(?<ticks>`+)(?!`)(?:(?!\n\s*\n)[\s\S])*?(?<!`)\k<ticks>(?!`)/.source,
    /(?<imageStart>!\[[^\]]*\]\()(?<image>[^()\s]+)/.source,
    /(?<linkStart>\]\()(?<link>[^()\s]+)/.source,
    /^(?<definitionStart> {0,3}\[[^\]]+\]: +)(?<definition>\S+)/.source,
  ].join('|'),
  'gm',
);

export function rewriteLinks(markdown: string, file: string, style: LinkStyle): string {
  return markdown.replace(PARTS, (whole, ...rest) => {
    const part = rest.at(-1) as Record<string, string | undefined>;
    if (part.image) return part.imageStart + imageAddress(part.image, file, style);
    if (part.link) return part.linkStart + linkAddress(part.link, file, style);
    if (part.definition) return part.definitionStart + linkAddress(part.definition, file, style);
    return whole;
  });
}

/**
 * The files of the repository that a docs file links to and that are not pages of the site. Such a link becomes
 * an address on GitHub, which the link check of the built site never opens, so the loader looks for each file in
 * the checkout and a link to a missing or renamed file fails the build.
 */
export function linkedRepositoryFiles(markdown: string, file: string): string[] {
  const files = new Set<string>();
  for (const match of markdown.matchAll(PARTS)) {
    const target = match.groups?.link ?? match.groups?.definition;
    if (!target || isAbsolute(target)) continue;
    const [path = ''] = target.split('#', 1);
    if (!path) continue;
    const linked = repositoryPath(path, file);
    if (!idByFile.has(linked)) files.add(linked);
  }
  return [...files];
}

function linkAddress(target: string, file: string, style: LinkStyle): string {
  if (isAbsolute(target)) return target;
  const [path = '', anchor] = target.split('#', 2);
  const hash = anchor === undefined ? '' : `#${anchor}`;
  if (!path && style === 'site') return target;

  const linked = path ? repositoryPath(path, file) : file;
  const id = idByFile.get(linked);
  if (id === undefined) return `${GITHUB_URL}/blob/main/${linked}${hash}`;
  return `${style === 'absolute' ? SITE_URL : ''}/${id}/${hash}`;
}

/** On the site an image keeps its path from the file, which is how Astro finds and optimizes it. */
function imageAddress(target: string, file: string, style: LinkStyle): string {
  if (style === 'site' || isAbsolute(target)) return target;
  return `${GITHUB_URL}/raw/main/${repositoryPath(target, file)}`;
}

function isAbsolute(target: string): boolean {
  return /^([a-z][a-z\d+.-]*:|\/)/i.test(target);
}

function repositoryPath(target: string, file: string): string {
  return posix.join(posix.dirname(file), target);
}
