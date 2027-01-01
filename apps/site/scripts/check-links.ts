// Checks the links of the built site, so a renamed page, heading or image fails CI instead of reaching readers.
//
//   node apps/site/scripts/check-links.ts apps/site/dist
//
// It reads every .html and .md file and llms.txt in the folder, and fails on a link, an image or another `src`
// that points at a file the folder lacks, and on an anchor the target page has no element for. Addresses are
// looked up the way GitHub Pages serves them: /foo/ is foo/index.html, and /foo is foo, foo.html or a move to
// /foo/. Addresses that start with https://zamu.dev count as internal, because the Markdown copies use them.
// Every other address is skipped. The script never makes a request.
//
// It uses nothing outside Node, which runs it with type stripping. The build writes well-formed HTML, so a
// scan of the tags is enough and no HTML parser is needed.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { parseArgs } from 'node:util';

const ORIGIN = 'https://zamu.dev';

/** The attributes that hold one address, on any element. */
const ADDRESS_ATTRIBUTES = ['href', 'xlink:href', 'src', 'poster'];
/** The attributes that hold a list of addresses, each with a width or a density. */
const LIST_ATTRIBUTES = ['srcset', 'imagesrcset'];
/** The meta tags that hold an address. Others, such as og:description, hold text. */
const ADDRESS_META = /^(?:og:(?:url|image|image:url|image:secure_url)|twitter:image)$/;

const ATTRIBUTES = `(?:"[^"]*"|'[^']*'|[^'">])*`;
/** A comment, an element whose content is text, or the start tag of any other element. */
const TAG = new RegExp(
  `<!--[\\s\\S]*?-->|<(script|style|title|textarea)(?=[\\s>])(${ATTRIBUTES})>[\\s\\S]*?</\\1\\s*>|<([a-z][\\w:-]*)(${ATTRIBUTES})>`,
  'gi',
);
const ATTRIBUTE = /([^\s"'=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
const ENTITIES: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>' };

interface Page {
  links: string[];
  ids: Set<string>;
  /** Where a page with a meta refresh sends its visitors. */
  redirect?: string;
}

function fail(message: string): never {
  console.error(`check-links: ${message}`);
  process.exit(1);
}

function decodeEntities(text: string): string {
  return text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));/gi, (entity, hex, decimal, name) => {
    if (hex) return String.fromCodePoint(Number.parseInt(hex, 16));
    if (decimal) return String.fromCodePoint(Number(decimal));
    return ENTITIES[name] ?? entity;
  });
}

function readAttributes(text: string): Map<string, string> {
  const attributes = new Map<string, string>();
  for (const [, name = '', double, single, bare] of text.matchAll(ATTRIBUTE)) {
    attributes.set(name.toLowerCase(), decodeEntities(double ?? single ?? bare ?? '').trim());
  }
  return attributes;
}

/** The addresses of `a.webp 800w, b.webp 1600w`. A comma inside an address has no space after it. */
function readSrcset(value: string): string[] {
  return value
    .split(/,\s+/)
    .map((candidate) => candidate.trim().split(/\s+/)[0] ?? '')
    .filter(Boolean);
}

function readHtml(html: string): Page {
  const page: Page = { links: [], ids: new Set() };
  for (const [, textElement, textAttributes, element, elementAttributes] of html.matchAll(TAG)) {
    const name = (textElement ?? element)?.toLowerCase();
    if (!name) continue;
    const attributes = readAttributes(textAttributes ?? elementAttributes ?? '');

    const id = attributes.get('id');
    if (id) page.ids.add(id);
    const anchor = name === 'a' ? attributes.get('name') : undefined;
    if (anchor) page.ids.add(anchor);

    for (const attribute of ADDRESS_ATTRIBUTES) {
      const value = attributes.get(attribute);
      if (value !== undefined) page.links.push(value);
    }
    for (const attribute of LIST_ATTRIBUTES) page.links.push(...readSrcset(attributes.get(attribute) ?? ''));

    if (name !== 'meta') continue;
    const content = attributes.get('content') ?? '';
    if (attributes.get('http-equiv')?.toLowerCase() === 'refresh') {
      const target = /^[\d.]*\s*[;,]\s*url\s*=\s*['"]?([^'"]+)/i.exec(content)?.[1];
      if (target) {
        page.redirect = target;
        page.links.push(target);
      }
    } else if (ADDRESS_META.test(attributes.get('property') ?? attributes.get('name') ?? '')) {
      page.links.push(content);
    }
  }
  return page;
}

/** The links and images of a Markdown file, and the addresses of this site in its text. Code is left out. */
function readMarkdown(markdown: string): Page {
  const text = markdown
    .replace(/^( *(?:> *)*)(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ *(?:> *)*\2[`~]*\s*$/gm, '')
    .replace(/(?<!`)(`+)(?!`)(?:(?!\n\s*\n)[\s\S])*?(?<!`)\1(?!`)/g, '');
  const inline = [...text.matchAll(/\]\(\s*<?([^)\s>]+)/g)];
  const definitions = [...text.matchAll(/^ {0,3}\[[^\]]+\]:\s*<?([^\s>]+)/gm)];
  const plain = [...text.matchAll(/(https:\/\/zamu\.dev(?![\w.-])[^\s<>()[\]"'`]*)/g)];
  const links = [...inline, ...definitions].map((match) => match[1] ?? '');
  // A sentence can end right after an address.
  links.push(...plain.map((match) => (match[1] ?? '').replace(/[.,;:!?]+$/, '')));
  return { links, ids: new Set() };
}

const { positionals } = parseArgs({ allowPositionals: true });
const [folder] = positionals;
if (!folder || positionals.length > 1)
  fail('name the built folder: node apps/site/scripts/check-links.ts <dist>');

let files: Set<string>;
try {
  files = new Set(
    readdirSync(folder, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => relative(folder, join(entry.parentPath, entry.name)).split(sep).join('/')),
  );
} catch (error) {
  fail(`cannot read the folder: ${(error as Error).message}`);
}

const pages = new Map<string, Page>();
for (const file of [...files].sort()) {
  const isHtml = file.endsWith('.html');
  if (!isHtml && !file.endsWith('.md') && file !== 'llms.txt') continue;
  const text = readFileSync(join(folder, file), 'utf8');
  pages.set(file, isHtml ? readHtml(text) : readMarkdown(text));
}
if (!files.has('index.html')) fail(`${folder} has no index.html; build the site first`);

/** The address a file is served at. Relative links start from it. */
const addressOf = (file: string) =>
  new URL(
    file
      .replace(/(^|\/)index\.html$/, '$1')
      .split('/')
      .map(encodeURIComponent)
      .join('/'),
    `${ORIGIN}/`,
  );

/** The file that answers a path, or undefined. */
function fileAt(path: string): string | undefined {
  const name = path.replace(/^\/+/, '');
  if (name === '' || name.endsWith('/')) {
    return files.has(`${name}index.html`) ? `${name}index.html` : undefined;
  }
  return [name, `${name}.html`, `${name}/index.html`].find((candidate) => files.has(candidate));
}

/** Says what is wrong with a link in a file, or returns undefined when it has a target. */
function problemWith(link: string, file: string, redirects: string[] = []): string | undefined {
  if (!link) return 'is an empty address';
  let path: string;
  let anchor: string;
  try {
    const url = new URL(link, addressOf(file));
    if (url.origin !== ORIGIN) return undefined;
    path = decodeURIComponent(url.pathname);
    // Browsers drop a text fragment (#:~:text=…) before they look for the element.
    anchor = decodeURIComponent(url.hash.slice(1).replace(/:~:.*$/, ''));
  } catch {
    return 'is not a valid address';
  }

  const target = fileAt(path);
  if (!target) return 'has no page or file';
  // #top is the top of any page, with or without an element of that id.
  if (anchor.toLowerCase() === 'top') anchor = '';

  const page = pages.get(target);
  if (page?.redirect) {
    if (redirects.includes(target)) return 'is a redirect that never ends';
    const problem = problemWith(page.redirect, target, [...redirects, target]);
    if (problem) return `redirects to ${page.redirect}, which ${problem}`;
    // A meta refresh opens its own address, so the reader lands at the top of the target.
    if (anchor) return `loses its anchor: ${target} redirects to ${page.redirect}`;
    return undefined;
  }
  if (!anchor || !target.endsWith('.html') || page?.ids.has(anchor)) return undefined;
  return `has no element with the id "${anchor}" in ${target}`;
}

const problems: string[] = [];
let checked = 0;
for (const [file, page] of pages) {
  for (const link of new Set(page.links)) {
    checked += 1;
    const problem = problemWith(link, file);
    if (problem) problems.push(`${file}: "${link}" ${problem}`);
  }
}

if (problems.length > 0) {
  for (const problem of problems) console.error(problem);
  fail(`${problems.length} broken ${problems.length === 1 ? 'link' : 'links'} in ${folder}`);
}
console.log(`check-links: every internal link has a target (${checked} links in ${pages.size} files)`);
