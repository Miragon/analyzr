import { createRoute, lazyRouteComponent } from '@tanstack/react-router';

import { projectRoute } from './project';

/**
 * „Agent verbinden“. The page (`project-agents-page.tsx`) loads with the
 * route: few visits need it, so the entry does not carry its set-up texts.
 */
export const projectAgentsRoute = createRoute({
  getParentRoute: () => projectRoute,
  path: 'agents',
  component: lazyRouteComponent(() => import('./project-agents-page'), 'AgentsPage'),
});
