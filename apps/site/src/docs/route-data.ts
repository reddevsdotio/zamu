// What the docs change in the data that Starlight prepares for a page. "On this page" loses the link to the top of
// the page, "Overview", because the design lists only headings. The 404 page loses its canonical address, because
// it stands for every address that does not exist.
import { defineRouteMiddleware } from '@astrojs/starlight/route-data';

export const onRequest = defineRouteMiddleware((context) => {
  const route = context.locals.starlightRoute;
  if (route.toc) route.toc.items = route.toc.items.filter((item) => item.slug !== '_top');
  if (route.entry.id === '404') {
    route.head = route.head.filter(({ attrs }) => attrs?.rel !== 'canonical' && attrs?.property !== 'og:url');
  }
});
