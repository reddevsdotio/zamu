// What the search dialog shows for the pages that Pagefind found: each page with the sections that hold the words.

export interface FoundSection {
  title: string;
  url: string;
  /** HTML from Pagefind, with the words in <mark>. */
  excerpt: string;
  locations: number[];
}

/** The fields of a Pagefind result that the dialog uses. */
export interface FoundPage {
  url: string;
  meta: { title?: string };
  sub_results: FoundSection[];
}

export interface ResultGroup {
  title: string;
  sections: FoundSection[];
}

const SECTIONS_PER_PAGE = 3;

/** Keeps the sections with the most matches on a page, in the order of the page. */
export function resultGroups(pages: FoundPage[]): ResultGroup[] {
  return pages.map(({ meta, sub_results }) => {
    const best = [...sub_results]
      .sort((a, b) => b.locations.length - a.locations.length)
      .slice(0, SECTIONS_PER_PAGE);
    const sections = sub_results
      .filter((section) => best.includes(section))
      .map((section) => ({ ...section, excerpt: withoutTitle(section.excerpt, section.title) }));
    return { title: meta.title ?? '', sections };
  });
}

/** Pagefind starts an excerpt with the heading when it is near the match. The dialog shows the heading above it. */
function withoutTitle(excerpt: string, title: string): string {
  const words = title
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .split(/\s+/)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const gap = '(?:\\s|</?mark>)+';
  return excerpt.replace(new RegExp(`^(?:<mark>)?${words.join(gap)}[.]?(?:</mark>)?\\s*(?=\\S)`), '');
}

export function countLine(groups: ResultGroup[], query: string): string {
  const count = groups.reduce((total, { sections }) => total + sections.length, 0);
  if (count === 0) return `No results for "${query}"`;
  return `${count} ${count === 1 ? 'result' : 'results'} for "${query}"`;
}
