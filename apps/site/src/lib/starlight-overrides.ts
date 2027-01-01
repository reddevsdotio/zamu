// Two Starlight defaults that the site switches off and that have no option of their own: the sitemap, and the
// script that writes the sidebar state to sessionStorage.
import type { AstroIntegration } from 'astro';

/** Starlight adds @astrojs/sitemap unless an integration of that name is there, so this empty one stands in. */
export function noSitemap(): AstroIntegration {
  return { name: '@astrojs/sitemap', hooks: {} };
}

export const SIDEBAR_SCRIPT = /@astrojs\/starlight\/dist\/components-internals\/SidebarPersistState(\.js)?$/;

/**
 * Replaces the script that stores the sidebar's scroll position and open groups when a page is hidden. The site
 * writes nothing to the browser's storage until the reader clicks the theme toggle. Starlight loads the script
 * from Page.astro, which a component override can't reach.
 */
export function noSidebarStorage() {
  return {
    name: 'zamu-no-sidebar-storage',
    enforce: 'pre' as const,
    load(id: string) {
      return SIDEBAR_SCRIPT.test(id) ? 'export {};' : undefined;
    },
  };
}
