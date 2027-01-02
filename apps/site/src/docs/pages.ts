// Which file of the repository is which page of the site, in the order of the sidebar. The loader, the link
// rewriter, the sidebar, llms.txt and the Markdown copies all read this list. A test fails when docs/ holds a file
// that is not here.

export interface DocsPage {
  /** The path of the file from the root of the repository. */
  file: string;
  /** The route without slashes around it, which is also the id of the page in the docs collection. */
  id: string;
}

const doc = (name: string): DocsPage => ({ file: `docs/${name}.md`, id: `docs/${name}` });

export const DOCS_GROUPS: { label: string; pages: DocsPage[] }[] = [
  { label: 'Start', pages: [doc('guide'), doc('self-hosting')] },
  { label: 'Agents', pages: [doc('agents'), doc('api')] },
  { label: 'Repository', pages: [doc('repositories'), doc('backlog-md'), doc('from-backlog-md')] },
  { label: 'Desktop and keyboard', pages: [doc('desktop'), doc('keyboard')] },
  {
    label: 'Reference',
    pages: [doc('usage'), doc('architecture'), { file: 'docs/privacy.md', id: 'privacy' }],
  },
  { label: 'Contributing', pages: [{ file: 'CONTRIBUTING.md', id: 'docs/contributing' }] },
];

export const DOCS_PAGES: DocsPage[] = DOCS_GROUPS.flatMap((group) => group.pages);

/** The sidebar as Starlight wants it. It takes the label of each page from the page's title. */
export const docsSidebar = DOCS_GROUPS.map(({ label, pages }) => ({
  label,
  items: pages.map(({ id }) => ({ slug: id })),
}));
