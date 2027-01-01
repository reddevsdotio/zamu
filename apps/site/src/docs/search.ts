// The search dialog of the docs in the browser. It loads the Pagefind index the first time the dialog opens, asks it
// while the reader types, and moves through the results with the arrow keys. The field, the search button and the
// slash key open it.
import { countLine, type FoundPage, type ResultGroup, resultGroups } from './search-results';

/** The part of Pagefind's browser API that the dialog uses. Pagefind writes the module after the build. */
interface Pagefind {
  init(): Promise<void>;
  /** Answers null when a newer search replaced this one. */
  debouncedSearch(
    query: string,
    options: object,
    wait: number,
  ): Promise<{ results: { data(): Promise<FoundPage> }[] } | null>;
}

const PAGEFIND = '/pagefind/pagefind.js';

export function startSearch(dialog: HTMLDialogElement): void {
  const input = part(dialog, 'input', HTMLInputElement);
  const status = part(dialog, '.d-res-h', HTMLElement);
  const list = part(dialog, '.d-res-list', HTMLElement);

  let pagefind: Promise<Pagefind> | undefined;
  let active = 0;

  const load = () => {
    pagefind ??= import(/* @vite-ignore */ PAGEFIND).then(async (module: Pagefind) => {
      await module.init();
      return module;
    });
    return pagefind;
  };

  const open = () => {
    if (dialog.open) return;
    dialog.showModal();
    input.select();
    load().catch(showFailure);
  };

  const options = () => [...list.querySelectorAll<HTMLAnchorElement>('a')];

  const activate = (index: number) => {
    const links = options();
    active = Math.max(0, Math.min(index, links.length - 1));
    for (const [position, link] of links.entries()) {
      link.setAttribute('aria-selected', String(position === active));
    }
    const link = links[active];
    if (link) input.setAttribute('aria-activedescendant', link.id);
    else input.removeAttribute('aria-activedescendant');
    return link;
  };

  const show = (groups: ResultGroup[], line: string) => {
    list.replaceChildren(...groups.map(groupElement));
    for (const [index, link] of options().entries()) link.id = `docs-search-result-${index}`;
    status.textContent = line;
    input.setAttribute('aria-expanded', String(groups.length > 0));
    list.scrollTop = 0;
    activate(0);
  };

  const showFailure = () => {
    pagefind = undefined;
    const reason = import.meta.env.DEV
      ? 'Search works in the built site only.'
      : 'The search index did not load.';
    show([], reason);
  };

  const search = async () => {
    const query = input.value.trim();
    if (!query) return show([], '');
    try {
      const found = await (await load()).debouncedSearch(query, {}, 120);
      if (!found) return;
      const pages = await Promise.all(found.results.map((result) => result.data()));
      if (input.value.trim() !== query) return;
      const groups = resultGroups(pages);
      show(groups, countLine(groups, query));
    } catch {
      showFailure();
    }
  };

  input.addEventListener('input', search);
  input.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      activate(active + (event.key === 'ArrowDown' ? 1 : -1))?.scrollIntoView({ block: 'nearest' });
    } else if (event.key === 'Enter') {
      event.preventDefault();
      options()[active]?.click();
    }
  });
  list.addEventListener('pointermove', (event) => {
    const link = event.target instanceof Element && event.target.closest('a');
    if (link && link.getAttribute('aria-selected') !== 'true') activate(options().indexOf(link));
  });

  dialog.addEventListener('click', (event) => {
    if (!(event.target instanceof Element)) return;
    // A click on the dialog element itself is a click beside the box. A result can be on this same page.
    if (event.target === dialog || event.target.closest('a, [data-close-search]')) dialog.close();
  });

  document.addEventListener('click', (event) => {
    if (event.target instanceof Element && event.target.closest('[data-open-search]')) open();
  });
  document.addEventListener('keydown', (event) => {
    const typing =
      event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]');
    const slash = event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey && !typing;
    const commandK = event.key === 'k' && (event.ctrlKey || event.metaKey);
    if (!slash && !commandK) return;
    event.preventDefault();
    open();
  });
}

function groupElement({ title, sections }: ResultGroup): HTMLElement {
  const group = document.createElement('div');
  group.role = 'group';
  group.ariaLabel = title;
  const heading = document.createElement('p');
  heading.className = 'd-res-p';
  heading.textContent = title;
  group.append(heading, ...sections.map(sectionElement));
  return group;
}

function sectionElement(section: ResultGroup['sections'][number]): HTMLElement {
  const link = document.createElement('a');
  link.className = 'd-res';
  link.role = 'option';
  link.tabIndex = -1;
  link.href = section.url;
  const title = document.createElement('b');
  title.textContent = section.title;
  const excerpt = document.createElement('span');
  // Pagefind escapes the text of the page and adds only <mark>.
  excerpt.innerHTML = section.excerpt;
  link.append(title, excerpt);
  return link;
}

function part<T extends Element>(parent: Element, selector: string, type: new () => T): T {
  const element = parent.querySelector(selector);
  if (!(element instanceof type)) throw new Error(`The search dialog has no ${selector}.`);
  return element;
}
