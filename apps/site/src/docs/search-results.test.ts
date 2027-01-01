import { expect, it } from 'vitest';
import { countLine, type FoundSection, resultGroups } from './search-results';

const section = (title: string, matches: number, excerpt = ''): FoundSection => ({
  title,
  url: `/docs/x/#${title}`,
  excerpt,
  locations: Array.from({ length: matches }, (_, index) => index),
});

it('keeps the three sections with the most matches, in the order of the page', () => {
  const sub_results = [section('a', 1), section('b', 4), section('c', 2), section('d', 3)];
  const [group] = resultGroups([{ url: '/docs/x/', meta: { title: 'X' }, sub_results }]);
  expect(group?.title).toBe('X');
  expect(group?.sections.map(({ title }) => title)).toEqual(['b', 'c', 'd']);
});

it('leaves the heading out of an excerpt', () => {
  const excerpts = (title: string, excerpt: string) =>
    resultGroups([{ url: '/', meta: {}, sub_results: [section(title, 1, excerpt)] }])[0]?.sections[0]
      ?.excerpt;
  expect(excerpts('Upgrades', '<mark>Upgrades.</mark> Back up first.')).toBe('Back up first.');
  expect(excerpts('Upgrade with Helm', '<mark>Upgrade</mark> with Helm. Read')).toBe('Read');
  expect(excerpts('Ports', 'Every <mark>port</mark> is open.')).toBe('Every <mark>port</mark> is open.');
});

it('counts the sections', () => {
  const groups = resultGroups([{ url: '/', meta: {}, sub_results: [section('a', 1)] }]);
  expect(countLine(groups, 'port')).toBe('1 result for "port"');
  expect(countLine([], 'port')).toBe('No results for "port"');
});
