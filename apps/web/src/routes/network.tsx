import { createRoute, lazyRouteComponent } from '@tanstack/react-router';

import { parseNetworkSearch, type NetworkSearch } from '@/lib/network-search';

import { rootRoute } from './root';

/**
 * The process network map (M5 §4): the processes and their connections on a
 * full-viewport canvas, the panel, the search, the filters and the list. The
 * page (`network-page.tsx`) loads with the route and the canvas with the page,
 * so no other page carries their code (M5 §4.1).
 */
export const networkRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/projects/$project/network',
  // The router lays the answer over the raw search: a parameter it leaves out would reach the page
  // as the URL has it (`?q=2019` as a number), so every one that is dropped is given as undefined.
  validateSearch: (search: Record<string, unknown>): NetworkSearch => ({
    ...Object.fromEntries(Object.keys(search).map((key) => [key, undefined])),
    ...parseNetworkSearch(search),
  }),
  component: lazyRouteComponent(() => import('./network-page'), 'NetworkPage'),
});
