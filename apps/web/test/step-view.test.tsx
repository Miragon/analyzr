import type { ValueChainStepDetail } from '@analyzr/client';
import { QueryClient } from '@tanstack/react-query';
import { createMemoryHistory } from '@tanstack/react-router';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { App } from '../src/app';
import { healthQuery, landscapeQuery, modelsQuery, projectQuery } from '../src/lib/queries';
import { createAppRouter } from '../src/router';
import { chainDetail, placement, step } from './support/fixtures';
import { json, stubApi } from './support/render';

const BASE = '/api/v1/projects/demo/value-chains/main';

const detail: ValueChainStepDetail = {
  step: step({
    elementId: 's-auftrag',
    name: 'Auftragsabwicklung',
    parentId: 's-vertrieb',
    path: ['Vertrieb', 'Auftragsabwicklung'],
    childIds: ['s-pruefung'],
    owners: [{ elementId: 'o-vertrieb', name: 'Vertrieb Innendienst' }],
    link: 'https://wiki.example/auftrag',
    linkKind: 'url',
  }),
  breadcrumb: [{ elementId: 's-vertrieb', name: 'Vertrieb' }],
  children: [
    step({
      elementId: 's-pruefung',
      name: 'Prüfung',
      parentId: 's-auftrag',
      counts: { accepted: 2, proposed: 1, held: 0 },
    }),
  ],
  placements: {
    own: [
      placement({
        id: 'plc_own',
        elementId: 's-auftrag',
        process: 'vertrieb/order#Process_Order',
        processName: 'Order Handling',
        status: 'accepted',
      }),
    ],
    subtree: [
      placement({
        id: 'plc_sub',
        elementId: 's-pruefung',
        stepName: 'Prüfung',
        process: 'finanzen/kredit#Process_Kredit',
        processName: 'Kreditprüfung',
      }),
    ],
    reachedByCall: [
      {
        process: 'finanzen/zahlung#Process_Zahlung',
        name: 'Zahlung',
        via: [{ relationId: 'rel_01CALL', caller: 'vertrieb/order#Call_Zahlung' }],
      },
    ],
  },
};

function setup(
  path: string,
  routes: Parameters<typeof stubApi>[0] = {},
  { role = 'owner', demo = false }: { role?: 'owner' | 'viewer'; demo?: boolean } = {},
) {
  const calls = stubApi({
    [`GET ${BASE}/steps/s-auftrag`]: () => json(detail),
    ...routes,
  });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  if (demo)
    queryClient.setQueryData(healthQuery.queryKey, {
      status: 'ok',
      version: '0.1.0-test',
      db: 'ok',
      demo: 'readonly',
    });
  queryClient.setQueryData(projectQuery('demo').queryKey, {
    id: 'prj_01DEMO',
    key: 'demo',
    name: 'Demo',
    role,
    lastSeq: 1,
    createdAt: '2026-10-07T09:00:00.000Z',
  });
  queryClient.setQueryData(modelsQuery('demo').queryKey, []);
  queryClient.setQueryData(landscapeQuery('demo').queryKey, {
    projectId: 'prj_01DEMO',
    seq: 1,
    models: [],
    relations: [],
    findings: [],
  });
  const router = createAppRouter({
    queryClient,
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  render(<App queryClient={queryClient} router={router} />);
  return { calls, router };
}

describe('step view (drill-down)', () => {
  it('shows breadcrumb, sub-steps and the three groups of processes with their links', async () => {
    setup('/projects/demo/value-chain/steps/s-auftrag');
    const view = await screen.findByTestId('step-view');
    const crumbs = within(screen.getByTestId('step-breadcrumb'));
    expect(screen.getByTestId('step-breadcrumb').textContent).toBe(
      'WertschöpfungsketteVertriebAuftragsabwicklung',
    );
    expect(crumbs.getByRole('link', { name: 'Vertrieb' }).getAttribute('href')).toBe(
      '/projects/demo/value-chain/steps/s-vertrieb',
    );
    // the project tab stays active on the drill-down
    const tabs = within(screen.getByRole('navigation', { name: 'Projektbereiche' }));
    expect(tabs.getByRole('link', { name: /^Wertschöpfungskette/ }).dataset['status']).toBe(
      'active',
    );
    expect(within(view).getByText('Vertrieb Innendienst')).toBeTruthy();
    const external = within(view).getByRole('link', { name: 'https://wiki.example/auftrag' });
    expect(external.getAttribute('rel')).toBe('noopener noreferrer');

    const sub = screen.getByTestId('sub-step');
    expect(sub.getAttribute('href')).toBe('/projects/demo/value-chain/steps/s-pruefung');
    // counted like the canvas badges: accepted or held, and open items from the placements
    expect(sub.textContent).toContain('2 Prozesse · 1 offen');
    // one h1 on the page (the project layout's); the step and its groups below it
    expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual([
      'Demo',
    ]);
    expect(screen.getByRole('heading', { level: 2, name: 'Auftragsabwicklung' })).toBeTruthy();
    expect(
      screen.getByRole('heading', { level: 3, name: /Prozesse dieses Schritts/ }),
    ).toBeTruthy();

    const rows = screen.getAllByTestId('step-view-placement');
    expect(rows.map((r) => r.dataset['placementId'])).toEqual(['plc_own', 'plc_sub']);
    const own = within(rows[0]!);
    expect(own.getByRole('link', { name: /Im Modell/ }).getAttribute('href')).toBe(
      '/projects/demo/models/vertrieb/order?element=Process_Order',
    );
    // UX6: the row's name links to its card on the chain; no tier, no ref
    expect(own.getByTestId('step-view-card-link').getAttribute('href')).toBe(
      '/projects/demo/value-chain?placement=plc_own',
    );
    expect(rows[0]!.textContent).not.toContain('#Process_Order');
    expect(rows[1]!.textContent).toContain('auf Prüfung');

    const called = within(screen.getByTestId('reached-by-call'));
    expect(called.getByText('Zahlung')).toBeTruthy();
    expect(called.getByTestId('via-relation').getAttribute('href')).toBe(
      '/projects/demo/review/rel_01CALL',
    );
  }, 30_000);

  it('„Im Prozessnetz zeigen“ opens the map on the step, whose crumb leads back (M5 §4.2, S6)', async () => {
    const chain = chainDetail({
      steps: [
        step({ elementId: 's-vertrieb', name: 'Vertrieb', childIds: ['s-auftrag'] }),
        step({
          elementId: 's-auftrag',
          name: 'Auftragsabwicklung',
          parentId: 's-vertrieb',
          path: ['Vertrieb', 'Auftragsabwicklung'],
        }),
      ],
    });
    const { calls, router } = setup('/projects/demo/value-chain/steps/s-auftrag', {
      [`GET ${BASE}`]: () => json(chain),
    });
    const user = userEvent.setup();
    const link = await screen.findByTestId('step-view-network');
    expect(link.textContent).toBe('Im Prozessnetz zeigen');
    expect(link.getAttribute('href')).toBe('/projects/demo/network?step=s-auftrag&from=step');
    await user.click(link);
    // the map (here without its network: the stub answers 404) names the step in its crumb
    const header = await screen.findByTestId('network-header', {}, { timeout: 15_000 });
    await waitFor(() =>
      expect(within(header).getByTestId('canvas-back').textContent).toBe('Auftragsabwicklung'),
    );
    expect(router.state.location.search).toEqual({ step: 's-auftrag', from: 'step' });
    await user.click(within(header).getByTestId('canvas-back'));
    expect(await screen.findByTestId('step-view')).toBeTruthy();
    expect(router.state.location.pathname).toBe('/projects/demo/value-chain/steps/s-auftrag');
    expect(calls.filter((c) => c.method !== 'GET')).toEqual([]);
  }, 30_000);

  it.each([
    ['a viewer', { role: 'viewer' as const }],
    ['the demo', { role: 'viewer' as const, demo: true }],
  ])('offers „Im Prozessnetz zeigen“ to %s too', async (_, who) => {
    setup('/projects/demo/value-chain/steps/s-auftrag', {}, who);
    const link = await screen.findByTestId('step-view-network');
    expect(link.getAttribute('href')).toBe('/projects/demo/network?step=s-auftrag&from=step');
  });

  it('says so for a step that is not in the head', async () => {
    setup('/projects/demo/value-chain/steps/s-weg');
    const missing = await screen.findByTestId('step-not-found');
    expect(missing.textContent).toContain(
      'Den Schritt „s-weg“ gibt es in der aktuellen Revision nicht.',
    );
    expect(within(missing).getByRole('link').getAttribute('href')).toBe(
      '/projects/demo/value-chain',
    );
  });
});
