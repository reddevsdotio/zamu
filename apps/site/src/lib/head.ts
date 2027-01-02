// Head tags that every page carries. The landing layout (layouts/Base.astro) and Starlight (astro.config.mjs)
// both read this list, so a tag is added or removed here once.

// astro.config.mjs loads this file in Node, which finds the import only with its extension.
import { analyticsScript } from './analytics.ts';

export type HeadTag =
  | { tag: 'meta' | 'link'; attrs: Record<string, string> }
  /** An inline script, with its source as the content. */
  | { tag: 'script'; content: string };

/** Counts the visit and a few clicks without a cookie: see analytics.ts. A build without a key has no script. */
const analytics: HeadTag[] = analyticsScript ? [{ tag: 'script', content: analyticsScript }] : [];

export const sharedHead: HeadTag[] = [...analytics];
