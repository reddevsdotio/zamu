/// <reference types="vite/client" />
// The route patterns of the app's pages, for usage analytics (M11): /w/$workspace/inbox, never the
// address of a real page. They come from the generated route tree, so a new screen counts without
// further work. The tree is read as text: importing it would pull every screen into the API server
// (and into the tests that run it), and the screens import the API client.
import routeTreeSource from '../routeTree.gen.ts?raw';

/**
 * Addresses that only redirect, so nobody ever stays on them: screens that are gone, the projects index
 * and the settings index, which opens the first section. usage-routes.test.ts checks the list against
 * the route files.
 */
const REDIRECTS: ReadonlySet<string> = new Set([
  '/w/$workspace/dashboard',
  '/w/$workspace/my-tasks',
  '/w/$workspace/projects/',
  '/w/$workspace/settings/',
]);

/**
 * Every route of the generated tree below a workspace (`/_app/w/$workspace/`), with its full path. The
 * signed-in pages outside one (/welcome) are left out: an event belongs to a workspace, so the browser
 * records nothing there, and a list that held them would report them as never opened.
 */
export function workspaceRoutes(source: string = routeTreeSource): { id: string; fullPath: string }[] {
  const entries = source.matchAll(
    /^ +id: '(\/_app\/w\/\$workspace\/[^']*)'\n +path: '[^']*'\n +fullPath: '([^']+)'/gm,
  );
  return [...entries].map(([, id = '', fullPath = '']) => ({ id, fullPath }));
}

/**
 * The patterns of the pages of a workspace, in the form the router reports as the full path of the
 * page's own match: an index page ends in a slash (/w/$workspace/). Left out: layouts
 * (/w/$workspace/settings, whose page is the index below it), redirects, every page outside a workspace,
 * /__ui and /api.
 */
export function pageRoutesOf(source?: string): ReadonlySet<string> {
  const paths = new Set(workspaceRoutes(source).map(({ fullPath }) => fullPath));
  return new Set([...paths].filter((path) => !paths.has(`${path}/`) && !REDIRECTS.has(path)));
}

export const PAGE_ROUTES: ReadonlySet<string> = pageRoutesOf();
