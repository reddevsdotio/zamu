// Starlight links a sitemap from every page once `site` is set. The site has no sitemap, so the link goes.
import { defineRouteMiddleware } from '@astrojs/starlight/route-data';

export const onRequest = defineRouteMiddleware((context) => {
  const route = context.locals.starlightRoute;
  route.head = route.head.filter((entry) => entry.attrs?.rel !== 'sitemap');
});
