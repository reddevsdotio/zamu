// The route patterns usage analytics knows: the pages of the generated route tree, without layouts,
// redirects and the routes nobody signed in stays on. The route files themselves say which only redirect.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { UsageRoute } from '@zamu/contracts';
import { describe, expect, it } from 'vitest';
import { PAGE_ROUTES, pageRoutesOf, signedInRoutes } from './usage-routes';

/** The route file of an id, as the generated tree imports it: /_app/w/$workspace/inbox. */
function sourceOf(id: string): string {
  const tree = readFileSync(fileURLToPath(new URL('../routeTree.gen.ts', import.meta.url)), 'utf8');
  const name = tree.match(
    new RegExp(`id: '${id.replaceAll('$', '\\$')}'\\n.*\\n.*\\n +preLoaderRoute: typeof (\\w+)`),
  )?.[1];
  const file = tree.match(new RegExp(`import \\{ Route as ${name} \\} from '(.+)'`))?.[1];
  return readFileSync(fileURLToPath(new URL(`.${file}.tsx`, import.meta.url)), 'utf8');
}

describe('PAGE_ROUTES', () => {
  it('holds the pages, in the form the router reports', () => {
    for (const route of [
      '/welcome',
      '/w/$workspace/',
      '/w/$workspace/inbox',
      '/w/$workspace/settings/members',
      '/w/$workspace/p/$projectKey/',
      '/w/$workspace/p/$projectKey/$taskKey',
      '/w/$workspace/p/$projectKey/milestones/$milestoneId',
      '/w/$workspace/p/$projectKey/settings/labels',
    ]) {
      expect(PAGE_ROUTES, route).toContain(route);
    }
    // The recorder refuses a route that is not shaped like one.
    for (const route of PAGE_ROUTES) expect(UsageRoute.safeParse(route).success, route).toBe(true);
  });

  it('leaves out layouts, signed-out pages, the component page and the API', () => {
    for (const route of [
      '/w/$workspace',
      '/w/$workspace/settings',
      '/w/$workspace/p/$projectKey/settings',
      '/signin',
      '/setup',
      '/invite/$id',
      '/__ui',
      '/api/healthz',
      '/api/v1/$',
      '/w/acme/inbox',
      '/w/$workspace/settings/',
    ]) {
      expect(PAGE_ROUTES, route).not.toContain(route);
    }
  });

  it('leaves out exactly the routes that only redirect', () => {
    const routes = signedInRoutes();
    expect(routes.length).toBeGreaterThan(30);
    const paths = new Set(routes.map(({ fullPath }) => fullPath));
    const redirects = routes
      .filter(({ fullPath }) => !paths.has(`${fullPath}/`))
      .filter(({ id }) => !/\bcomponent:/.test(sourceOf(id)))
      .map(({ fullPath }) => fullPath);
    const leftOut = [...paths].filter((path) => !paths.has(`${path}/`) && !PAGE_ROUTES.has(path));
    expect(leftOut.sort()).toEqual(redirects.sort());
  });

  it('picks up a new screen from the generated tree', () => {
    const source = [
      "    '/_app/w/$workspace/reports': {",
      "      id: '/_app/w/$workspace/reports'",
      "      path: '/reports'",
      "      fullPath: '/w/$workspace/reports'",
    ].join('\n');
    expect([...pageRoutesOf(source)]).toEqual(['/w/$workspace/reports']);
  });
});
