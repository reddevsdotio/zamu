import { describe, expect, it } from 'vitest';
import { linkedRepositoryFiles, rewriteLinks } from './rewrite-links';

const GITHUB = 'https://github.com/reddevsdotio/zamu';
const site = (markdown: string, file = 'docs/guide.md') => rewriteLinks(markdown, file, 'site');
const copy = (markdown: string, file = 'docs/guide.md') => rewriteLinks(markdown, file, 'absolute');

describe('on the site', () => {
  it('turns a link to another docs file into its route and keeps the anchor', () => {
    expect(site('See [Upgrades](self-hosting.md#upgrades).')).toBe(
      'See [Upgrades](/docs/self-hosting/#upgrades).',
    );
    expect(site('[the policy](privacy.md)')).toBe('[the policy](/privacy/)');
    expect(site('[Contributing](../CONTRIBUTING.md#set-up)')).toBe(
      '[Contributing](/docs/contributing/#set-up)',
    );
  });

  it('turns a link to a file outside docs/ into its address on GitHub', () => {
    expect(site('[the CLI](../apps/cli/README.md#install)')).toBe(
      `[the CLI](${GITHUB}/blob/main/apps/cli/README.md#install)`,
    );
  });

  it('reads the links of CONTRIBUTING.md from the root of the repository', () => {
    expect(site('[a](docs/architecture.md), [b](AGENTS.md)', 'CONTRIBUTING.md')).toBe(
      `[a](/docs/architecture/), [b](${GITHUB}/blob/main/AGENTS.md)`,
    );
  });

  it('leaves images, anchors and addresses as they are', () => {
    const markdown =
      '![A task](images/task.png) [up](#top) [x](https://example.com/a.md) [y](mailto:a@example.com)';
    expect(site(markdown)).toBe(markdown);
  });

  it('leaves code as it is', () => {
    const fenced = '```md\n[a](agents.md)\n```';
    const nested = '- item\n\n  ~~~\n  [a](agents.md)\n  ~~~';
    expect(site(`${fenced}\n\n${nested}\n\nWrite \`[a](agents.md)\`.`)).toBe(
      `${fenced}\n\n${nested}\n\nWrite \`[a](agents.md)\`.`,
    );
    expect(site('```sh\n```\n\n[a](agents.md)')).toBe('```sh\n```\n\n[a](/docs/agents/)');
  });

  it('rewrites a link with code in its text, a link over two lines and a definition', () => {
    expect(site('[`zamu`](agents.md) and [two\nlines](api.md)')).toBe(
      '[`zamu`](/docs/agents/) and [two\nlines](/docs/api/)',
    );
    expect(site('[agents]: agents.md#keys')).toBe('[agents]: /docs/agents/#keys');
  });
});

describe('in a Markdown copy', () => {
  it('writes full addresses for pages, anchors, files and images', () => {
    expect(copy('[a](agents.md#keys) [b](#inbox) [c](../AGENTS.md)')).toBe(
      `[a](https://zamu.dev/docs/agents/#keys) [b](https://zamu.dev/docs/guide/#inbox) [c](${GITHUB}/blob/main/AGENTS.md)`,
    );
    expect(copy('![A task](images/task.png)')).toBe(`![A task](${GITHUB}/raw/main/docs/images/task.png)`);
  });
});

describe('the files a docs file links to outside the site', () => {
  it('lists each file once, without its anchor, and leaves out pages, addresses, images and code', () => {
    const markdown = [
      '[the CLI](../apps/cli/README.md#install) and [again](../apps/cli/README.md)',
      '[a page](self-hosting.md#upgrades) [up](#top) [out](https://example.com/a.md)',
      '![A task](images/task.png)',
      '`[code](../gone.md)`',
      '[ref]: ../AGENTS.md',
    ].join('\n\n');
    expect(linkedRepositoryFiles(markdown, 'docs/guide.md')).toEqual(['apps/cli/README.md', 'AGENTS.md']);
  });

  it('names a docs file that is not a page, such as one that was renamed', () => {
    expect(linkedRepositoryFiles('[old](gone.md)', 'docs/guide.md')).toEqual(['docs/gone.md']);
  });
});
