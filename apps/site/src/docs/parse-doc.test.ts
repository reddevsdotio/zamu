import { expect, it } from 'vitest';
import { parseDoc } from './parse-doc';

it('takes the title from the heading and the description from the first paragraph', () => {
  const source =
    '# The `zamu` CLI\n\nThis page is for **people** who read\n[the guide](guide.md).\n\n## Install\n';
  expect(parseDoc(source, 'docs/cli.md')).toEqual({
    title: 'The zamu CLI',
    description: 'This page is for people who read the guide.',
    body: 'This page is for **people** who read\n[the guide](guide.md).\n\n## Install\n',
  });
});

it('describes the privacy policy with the paragraph after its date', () => {
  const source = '# Privacy policy\n\nLast updated: 31 December 2026.\n\nThis policy covers the server.\n';
  const { description, body } = parseDoc(source, 'docs/privacy.md');
  expect(description).toBe('This policy covers the server.');
  expect(body).toMatch(/^Last updated: 31 December 2026\./);
});

it('names a file that does not start with a heading', () => {
  expect(() => parseDoc('No title here.\n', 'docs/new.md')).toThrow('docs/new.md');
});
