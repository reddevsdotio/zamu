// Runs check-links.ts the way CI does, with node, on a small built site in a temporary directory. Each test
// starts from a site where every link works and breaks one thing.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), 'check-links.ts');

const GOOD: Record<string, string> = {
  'index.html': `<!doctype html><html><head><title>Zamu</title>
    <link rel="stylesheet" href="/_astro/site.css">
    <meta property="og:image" content="https://zamu.dev/_astro/shot.webp">
    </head><body id="page">
    <!-- <a href="/not/checked/"> -->
    <script>const html = '<a href="/not/checked/">';</script>
    <a href="/docs/guide/#inbox">Inbox</a> <a href='docs/guide/'>Guide</a> <a href=/docs/>Docs</a>
    <a href="#page">Up</a> <a href="#top">Top</a> <a href="#">Here</a> <a href="/docs/guide?from=home">Guide</a>
    <a href="https://example.com/missing">Out</a> <a href="http://localhost:3000/">Local</a>
    <a href="mailto:hi@example.com">Mail</a> <a href="/docs/guide/#caf%C3%A9" title="a > b">Café</a>
    <img src="/_astro/shot.webp" srcset="/_astro/shot.webp 800w, /_astro/shot%402x.webp 1600w" alt="">
    </body></html>`,
  '404.html': '<a href="/">Home</a>',
  'docs/index.html':
    '<!doctype html><title>Redirecting</title><meta http-equiv="refresh" content="0;url=/docs/guide/">',
  'docs/guide/index.html':
    '<h2 id="inbox">Inbox</h2><h2 id="café">Café</h2><a href="../../#page">Home</a><a href="#inbox">Inbox</a>',
  'docs/guide.md': `See [the Inbox](https://zamu.dev/docs/guide/#inbox) and <https://zamu.dev/>.

![Shot](https://zamu.dev/_astro/shot.webp)

Not links: \`[x](https://zamu.dev/inline/)\`, [out](https://example.com/missing).

\`\`\`md
[x](https://zamu.dev/fenced/)
\`\`\`
`,
  'llms.txt':
    '- [Guide](https://zamu.dev/docs/guide.md): how to use it. Read https://zamu.dev/docs/guide.md.\n',
  '_astro/site.css': '',
  '_astro/shot.webp': '',
  '_astro/shot@2x.webp': '',
};

let dist: string;

function write(files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dist, path)), { recursive: true });
    writeFileSync(join(dist, path), text);
  }
}

function check(...args: string[]) {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** Adds a page or file to the good site, and returns the problems the script lists. */
function problems(files: Record<string, string>): string[] {
  write(files);
  const { status, stderr } = check(dist);
  const lines = stderr.trim().split('\n');
  expect(status).toBe(1);
  expect(lines.pop()).toMatch(/^check-links: \d+ broken links? in /);
  return lines;
}

beforeEach(() => {
  dist = mkdtempSync(join(tmpdir(), 'zamu-check-links-'));
  write(GOOD);
});

afterEach(() => {
  rmSync(dist, { recursive: true, force: true });
});

describe('check-links.ts', () => {
  it('passes a site where every link has a target', () => {
    const result = check(dist);

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(
      /^check-links: every internal link has a target \(\d+ links in 6 files\)\n$/,
    );
  });

  it.each([
    ['a missing page', '<a href="/docs/gone/">x</a>', '"/docs/gone/" has no page or file'],
    ['a missing relative page', '<a href="../gone/">x</a>', '"../gone/" has no page or file'],
    [
      'a missing page at the full address',
      '<a href="https://zamu.dev/gone/">x</a>',
      '"https://zamu.dev/gone/" has no page or file',
    ],
    [
      'a file with a slash at the end',
      '<a href="/docs/guide.md/">x</a>',
      '"/docs/guide.md/" has no page or file',
    ],
    [
      'a missing anchor on another page',
      '<a href="/docs/guide/#outbox">x</a>',
      '"/docs/guide/#outbox" has no element with the id "outbox" in docs/guide/index.html',
    ],
    [
      'a missing anchor on the same page',
      '<a href="#here">x</a>',
      '"#here" has no element with the id "here" in docs/new/index.html',
    ],
    ['a missing image', '<img src="/_astro/gone.webp">', '"/_astro/gone.webp" has no page or file'],
    [
      'a missing image in a srcset',
      '<img src="/_astro/shot.webp" srcset="/_astro/shot.webp 1x, /_astro/gone.webp 2x">',
      '"/_astro/gone.webp" has no page or file',
    ],
    ['an image without an address', '<img src="">', '"" is an empty address'],
    ['a missing script', '<script src="/gone.js"></script>', '"/gone.js" has no page or file'],
    [
      'a missing preview image',
      '<meta property="og:image" content="https://zamu.dev/gone.png">',
      '"https://zamu.dev/gone.png" has no page or file',
    ],
    ['a malformed address', '<a href="/docs/%zz/">x</a>', '"/docs/%zz/" is not a valid address'],
  ])('fails on %s', (_name, html, problem) => {
    expect(problems({ 'docs/new/index.html': html })).toEqual([`docs/new/index.html: ${problem}`]);
  });

  it('fails on broken links in the Markdown copies and llms.txt', () => {
    expect(
      problems({
        'docs/new.md': 'See [x](https://zamu.dev/docs/guide/#outbox).\n\n[y]: https://zamu.dev/gone/\n',
        'llms.txt': '- [Gone](https://zamu.dev/docs/gone.md): gone\n',
      }),
    ).toEqual([
      'docs/new.md: "https://zamu.dev/docs/guide/#outbox" has no element with the id "outbox" in docs/guide/index.html',
      'docs/new.md: "https://zamu.dev/gone/" has no page or file',
      'llms.txt: "https://zamu.dev/docs/gone.md" has no page or file',
    ]);
  });

  it('follows a redirect page to its target', () => {
    const redirect = (to: string) => `<meta http-equiv="refresh" content="0;url=${to}">`;

    expect(
      problems({
        'old/index.html': redirect('/gone/'),
        'loop/index.html': redirect('/loop/'),
        'new/index.html': '<a href="/docs/">x</a><a href="/old/">x</a><a href="/docs/#inbox">x</a>',
      }),
    ).toEqual([
      'loop/index.html: "/loop/" redirects to /loop/, which is a redirect that never ends',
      'new/index.html: "/old/" redirects to /gone/, which has no page or file',
      'new/index.html: "/docs/#inbox" loses its anchor: docs/index.html redirects to /docs/guide/',
      'old/index.html: "/gone/" has no page or file',
    ]);
  });

  it('fails without a built site', () => {
    rmSync(join(dist, 'index.html'));

    expect(check(dist)).toMatchObject({ status: 1, stderr: expect.stringContaining('build the site first') });
    expect(check(join(dist, 'missing'))).toMatchObject({
      status: 1,
      stderr: expect.stringContaining('cannot read the folder'),
    });
    expect(check()).toMatchObject({ status: 1, stderr: expect.stringContaining('name the built folder') });
  });
});
