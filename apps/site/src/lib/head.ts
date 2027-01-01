// Head tags that every page carries. The landing layout (layouts/Base.astro) and Starlight (astro.config.mjs)
// both read this list, so a tag is added or removed here once.

export interface HeadTag {
  tag: 'meta' | 'link';
  attrs: Record<string, string>;
}

/** Keeps the site out of search engines. Remove this entry to open the site to them. */
const noindex: HeadTag = { tag: 'meta', attrs: { name: 'robots', content: 'noindex' } };

export const sharedHead: HeadTag[] = [noindex];
