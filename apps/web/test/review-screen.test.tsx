import type { Fact, Landscape, Model, Project, Relation, RelationAssertion } from '@analyzr/client';
import { QueryClient } from '@tanstack/react-query';
import { createMemoryHistory } from '@tanstack/react-router';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { App } from '../src/app';
import type { CanvasHighlight } from '../src/lib/bpmn-elements';
import {
  assertionsQuery,
  contentQuery,
  factsQuery,
  landscapeQuery,
  modelsQuery,
  projectQuery,
  relationQuery,
} from '../src/lib/queries';
import { createAppRouter } from '../src/router';
import { assertion, fact, model, relation } from './support/fixtures';
import { json, stubApi } from './support/render';

// bpmn-js needs a real browser: the canvas shows what it was asked to highlight and focus.
vi.mock('@/components/bpmn-canvas', () => ({
  default: ({ highlights, focus }: { highlights: CanvasHighlight[]; focus: string | null }) => (
    <div
      data-testid="canvas"
      data-highlights={highlights.map((h) => `${h.label}:${h.elementId}`).join(',')}
      data-focus={focus ?? ''}
    />
  ),
}));

const models: Model[] = [
  model({ key: 'a/one' }),
  model({ key: 'b/two' }),
  model({ key: 'c/three' }),
];
const facts: Fact[] = [
  fact({ modelKey: 'a/one', elementId: 'S', kind: 'msg_throw', label: 'Ware versandbereit' }),
  fact({ modelKey: 'a/one', elementId: 'T', kind: 'task', label: 'Ware verpacken' }),
  fact({ modelKey: 'b/two', elementId: 'C', kind: 'msg_catch', label: 'Ware angekommen' }),
  fact({ modelKey: 'b/two', elementId: 'U', kind: 'task', label: 'Rechnung prüfen' }),
  fact({ modelKey: 'c/three', elementId: 'Z', kind: 'task', label: 'Archivieren' }),
  fact({ modelKey: 'c/three', elementId: 'K', kind: 'msg_catch', label: 'Ware versandbereit' }),
];

const X = relation({
  id: 'rel_01X',
  from: 'a/one#S',
  to: 'b/two#C',
  tier: 'semantic',
  confidence: 0.8,
});
const M = relation({
  id: 'rel_01M',
  type: 'manual',
  from: 'a/one#S',
  to: 'c/three#Z',
  tier: 'manual',
  status: 'accepted',
});
const H = relation({
  id: 'rel_01H',
  from: 'a/one#S',
  to: 'b/two#U',
  status: 'held',
  tier: 'key',
});
const D = relation({
  id: 'rel_01D',
  from: 'a/one#S',
  to: 'gone/model#C',
  status: 'accepted',
  endpointState: 'missing',
});
const history: Record<string, RelationAssertion[]> = {
  rel_01X: [
    assertion({
      id: 'asr_1',
      evidence: ['a/one#T', 'b/two#U', 'c/three#Z', 'frei formuliert'],
      rationale: 'gleiche Ware',
    }),
  ],
  rel_01M: [],
  rel_01D: [],
  rel_01H: [],
};

function setup(
  path: string,
  {
    role,
    relations = [X, M, D, H],
    routes = {},
    landscapeModels = [],
    processOf = {},
  }: {
    role?: Project['role'];
    relations?: Relation[];
    routes?: Parameters<typeof stubApi>[0];
    /** The landscape's models with their processes. */
    landscapeModels?: Landscape['models'];
    /** `processId` of facts by ref. */
    processOf?: Record<string, string>;
  } = {},
) {
  stubApi({
    'GET /api/v1/projects/demo/open-questions': () =>
      json({ items: [], nextCursor: null, totals: {}, askByModel: {} }),
    ...routes,
  });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  const landscape: Landscape = {
    projectId: 'prj_01DEMO',
    seq: 1,
    models: landscapeModels,
    relations,
    findings: [],
  };
  queryClient.setQueryData(landscapeQuery('demo').queryKey, landscape);
  if (role)
    queryClient.setQueryData(projectQuery('demo').queryKey, {
      id: 'prj_01DEMO',
      key: 'demo',
      name: 'Demo',
      role,
      lastSeq: 1,
      createdAt: '2026-10-07T09:00:00.000Z',
    });
  queryClient.setQueryData(modelsQuery('demo').queryKey, models);
  for (const r of relations) {
    queryClient.setQueryData(relationQuery('demo', r.id).queryKey, r);
    queryClient.setQueryData(assertionsQuery('demo', r.id).queryKey, history[r.id] ?? []);
  }
  for (const m of models) {
    const ref = { project: 'demo', modelId: m.id, revisionId: m.headRevisionId };
    queryClient.setQueryData(factsQuery(ref).queryKey, {
      modelKey: m.key,
      revisionId: m.headRevisionId,
      factsVersion: '1',
      processes: [],
      facts: facts
        .filter((f) => f.modelKey === m.key)
        .map((f) => (processOf[f.ref] ? { ...f, processId: processOf[f.ref]! } : f)),
      messageFlows: [],
      emptyBoxes: [],
    });
    queryClient.setQueryData(contentQuery(ref).queryKey, { xml: `<xml model="${m.key}"/>` });
  }
  const router = createAppRouter({
    queryClient,
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  render(<App queryClient={queryClient} router={router} />);
  return { router, user: userEvent.setup() };
}

const canvases = () =>
  screen.queryAllByTestId('canvas').map((c) => ({
    highlights: c.dataset['highlights'],
    focus: c.dataset['focus'],
  }));

describe('review screen', () => {
  it('shows a cited element in its pane, switching panes if needed, and forgets it on another relation', async () => {
    // one pane at a time (a phone, or chosen): from 1024 px both show, stacked or side by side
    const { router, user } = setup('/projects/demo/review/rel_01X?pane=from');
    await waitFor(() => expect(canvases()).toEqual([{ highlights: 'Von:S', focus: 'S' }]));
    const refs = await screen.findAllByTestId('evidence-ref');
    expect(refs.map((r) => r.textContent)).toEqual([
      expect.stringContaining('Ware verpacken'),
      expect.stringContaining('Rechnung prüfen'),
    ]);
    // A ref into a model without a pane opens the model view at that element.
    const link = screen.getByTestId('evidence-link');
    expect(link.getAttribute('href')).toBe('/projects/demo/models/c/three?element=Z');

    // Narrow screen, only "Von" shown: a ref into the "Nach" model switches the pane …
    await user.click(refs[1]!);
    await waitFor(() => expect(canvases()).toEqual([{ highlights: 'Nach:C,Beleg:U', focus: 'U' }]));
    expect(router.state.location.search).toMatchObject({ pane: 'to' });
    // … and one into the "Von" model switches back.
    await user.click(refs[0]!);
    await waitFor(() => expect(canvases()).toEqual([{ highlights: 'Von:S,Beleg:T', focus: 'T' }]));
    expect(router.state.location.search).toMatchObject({ pane: 'from' });

    // Another relation by link or history, with a pane on the same model: nothing of X.
    await act(() =>
      router.navigate({
        to: '/projects/$project/review/$relation',
        params: { project: 'demo', relation: 'rel_01M' },
        search: { pane: 'from' },
      }),
    );
    await waitFor(() => expect(canvases()).toEqual([{ highlights: 'Von:S', focus: 'S' }]));
    // Back on the first relation, its own cited element is still marked.
    await act(async () => {
      router.history.back();
      await Promise.resolve();
    });
    await waitFor(() => expect(canvases()).toEqual([{ highlights: 'Von:S,Beleg:T', focus: 'T' }]));
  }, 30_000);

  it('says so when an endpoint’s model was deleted, instead of loading forever', async () => {
    setup('/projects/demo/review/rel_01D?pane=to');
    const missing = await screen.findByTestId('pane-missing-model');
    expect(missing.textContent).toContain('Modell „gone/model“ gibt es nicht mehr');
    const pane = screen.getByTestId('review-pane');
    expect(pane.getAttribute('aria-label')).toBe('Nach: gone/model');
    expect(within(pane).queryByRole('status')).toBeNull();
  });
});

describe('the review screen since UX5', () => {
  const phone = () =>
    ((query: string) =>
      ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        addListener: () => undefined,
        removeListener: () => undefined,
        dispatchEvent: () => false,
      }) as MediaQueryList) as typeof window.matchMedia;

  it('shows both panes from 1024 px, stacked below 1280', async () => {
    setup('/projects/demo/review/rel_01X');
    await waitFor(() => expect(canvases()).toHaveLength(2));
    expect(screen.getByTestId('review-canvas').className).toContain('flex-col');
    expect(screen.getAllByTestId('pane-chip').map((c) => c.textContent)).toEqual([
      expect.stringMatching(/^Von/),
      expect.stringMatching(/^Nach/),
    ]);
  });

  it('on a phone: a sheet with „Von → Nach“ and the confidence, the decisions one tap away', async () => {
    const wide = Object.getOwnPropertyDescriptor(window, 'matchMedia')!;
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: phone() });
    try {
      const { user } = setup('/projects/demo/review/rel_01X', { role: 'owner' });
      const panel = await screen.findByRole('complementary', { name: 'Prüfung' });
      const handle = within(panel).getByTestId('panel-handle');
      expect(handle.textContent).toBe('Process_1 → Process_1 · 80 %');
      expect(handle.getAttribute('aria-expanded')).toBe('false');
      // the header stays above it: back, position, ‹ ›, and one pane at a time
      const header = screen.getByTestId('review-header');
      expect(within(header).getByTestId('review-back').textContent).toBe('Zu prüfen');
      expect(within(header).queryByRole('radio', { name: 'Nebeneinander' })).toBeNull();
      expect(canvases()).toHaveLength(1);
      // a decision's form opens the sheet (R while collapsed)
      await user.keyboard('r');
      await waitFor(() => expect(handle.getAttribute('aria-expanded')).toBe('true'));
      expect(within(panel).getByLabelText('Grund der Ablehnung')).toBeTruthy();
    } finally {
      Object.defineProperty(window, 'matchMedia', wide);
    }
  });

  it('leads back to „Offene Fragen“ when opened from there', async () => {
    setup('/projects/demo/review/rel_01H?view=held&from=open-questions', { role: 'owner' });
    const back = await screen.findByTestId('review-back');
    expect(back.textContent).toBe('Offene Fragen');
    expect(back.getAttribute('href')).toBe('/projects/demo/open-questions');
  });

  it('leads back to „Prozessnetz“ when opened from the map, and shows the relation there (M5 §4.2)', async () => {
    const ref = encodeURIComponent('a/one#P_One');
    setup(`/projects/demo/review/rel_01X?from=network&process=${ref}`, { role: 'owner' });
    const back = await screen.findByTestId('review-back');
    expect(back.textContent).toBe('Prozessnetz');
    const url = new URL(back.getAttribute('href')!, 'http://localhost');
    expect(url.pathname).toBe('/projects/demo/network');
    expect(url.searchParams.get('process')).toBe('a/one#P_One');
    const show = await screen.findByTestId('review-network');
    expect(show.textContent).toBe('Im Prozessnetz zeigen');
    expect(
      new URL(show.getAttribute('href')!, 'http://localhost').searchParams.get('process'),
    ).toBe('a/one#P_One');
  });

  it('leads back to the map as it was: its state checked as the map checks its own URL', async () => {
    const ref = encodeURIComponent('a/one#P_One');
    const map = encodeURIComponent(
      JSON.stringify({ view: 'list', focus: 1, types: 'call,nonsense', shown: 80, x: 'y' }),
    );
    setup(`/projects/demo/review/rel_01X?from=network&process=${ref}&map=${map}`, {
      role: 'owner',
    });
    const back = await screen.findByTestId('review-back');
    const url = new URL(back.getAttribute('href')!, 'http://localhost');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      view: 'list',
      focus: '1',
      types: 'call',
      shown: '80',
      process: 'a/one#P_One',
    });
  });

  it('leads back to the map where a hand-edited link names no process it can read', async () => {
    const { router } = setup(
      '/projects/demo/review/rel_01X?from=network&process=2019&map=7&pane=1',
      {
        role: 'owner',
      },
    );
    const back = await screen.findByTestId('review-back');
    expect(back.textContent).toBe('Prozessnetz');
    expect(back.getAttribute('href')).toBe('/projects/demo/network');
    expect(router.state.location.search).toEqual({ from: 'network' });
  });

  it('shows the source’s process in the map, found from its fact', async () => {
    setup('/projects/demo/review/rel_01X', {
      role: 'owner',
      landscapeModels: [
        {
          id: models[0]!.id,
          key: 'a/one',
          name: null,
          stage: 'incorporated',
          processes: [
            {
              ref: 'a/one#P_One',
              processId: 'P_One',
              name: 'Eins',
              participantName: null,
              isExecutable: true,
            },
            {
              ref: 'a/one#P_Two',
              processId: 'P_Two',
              name: 'Zwei',
              participantName: null,
              isExecutable: true,
            },
          ],
        },
      ],
      processOf: { 'a/one#S': 'P_Two' },
    });
    const show = await screen.findByTestId('review-network');
    expect(
      new URL(show.getAttribute('href')!, 'http://localhost').searchParams.get('process'),
    ).toBe('a/one#P_Two');
    expect((await screen.findByTestId('review-back')).textContent).toBe('Zu prüfen');
  });

  it('answers a held relation from the decision bar instead of „Vormerken“', async () => {
    setup('/projects/demo/review/rel_01H?view=held', { role: 'owner' });
    const panel = await screen.findByTestId('decision-panel');
    expect(await within(panel).findByTestId('hold-answer')).toBeTruthy();
    expect(within(panel).queryByRole('button', { name: /Vormerken/ })).toBeNull();
    expect(within(panel).getByRole('button', { name: /Annehmen/ })).toBeTruthy();
  });
});

describe('after a correction', () => {
  it('goes on past the proposal it accepted (owner decision 68)', async () => {
    const [wrong, right, other] = ['b/two#C', 'c/three#Z', 'c/three#Y'].map((to, i) =>
      relation({
        id: `rel_01N${i + 1}`,
        from: 'a/one#S',
        to,
        tier: 'semantic',
        confidence: 0.9 - i / 10,
      }),
    ) as [Relation, Relation, Relation];
    const { router, user } = setup(`/projects/demo/review/${wrong.id}`, {
      role: 'owner',
      relations: [wrong, right, other],
      routes: {
        [`POST /api/v1/projects/demo/relations/${wrong.id}/decision`]: () =>
          json({
            relation: { ...wrong, status: 'rejected', version: 2 },
            corrected: { ...right, status: 'accepted', version: 2 },
          }),
      },
      processOf: { 'a/one#S': 'P_One', 'b/two#C': 'P_Two', 'c/three#K': 'P_Three' },
    });
    const panel = await screen.findByTestId('decision-panel');
    expect(screen.getByTestId('queue-position').textContent).toBe('1 von 3');
    await user.click(within(panel).getByRole('button', { name: /Korrigieren/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Relation korrigieren' });
    await user.click(within(dialog).getAllByTestId('correction-candidate')[0]!);
    await user.type(within(dialog).getByLabelText('Begründung'), 'Diese.');
    await user.click(within(dialog).getByRole('button', { name: 'Korrigieren' }));
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/projects/demo/review/${other.id}`),
    );
  });
});

describe('the review screen from a result view of „Relationen“ (UX9)', () => {
  // „Alle“ › „Vorgeschlagen“: three proposals in the result view's order (by „Nach“)
  const proposals = ['b/two#C', 'b/two#U', 'c/three#Z'].map((to, i) =>
    relation({ id: `rel_01P${i + 1}`, from: 'a/one#S', to }),
  );

  it('opened from the map, a decision stays on the relation with the way back (M5 §4.2)', async () => {
    let relations = proposals;
    const landscape = (): Landscape => ({
      projectId: 'prj_01DEMO',
      seq: 2,
      models: [],
      relations,
      findings: [],
    });
    const map = encodeURIComponent(JSON.stringify({ view: 'list' }));
    const ref = encodeURIComponent('a/one#P_One');
    const { router, user } = setup(
      `/projects/demo/review/rel_01P1?from=network&process=${ref}&map=${map}`,
      {
        role: 'owner',
        relations,
        routes: {
          'POST /api/v1/projects/demo/relations/rel_01P1/decision': () => {
            relations = relations.map((r) =>
              r.id === 'rel_01P1' ? { ...r, status: 'accepted' as const, version: 2 } : r,
            );
            return json({ relation: relations[0], corrected: null });
          },
          'GET /api/v1/projects/demo/landscape': () => json(landscape()),
          'GET /api/v1/projects/demo/relations/rel_01P1': () => json(relations[0]),
          'GET /api/v1/projects/demo/relations/rel_01P1/assertions': () =>
            json({ items: [], nextCursor: null }),
          'GET /api/v1/projects/demo/models': () => json({ items: models, nextCursor: null }),
        },
      },
    );
    const panel = await screen.findByTestId('decision-panel');
    await user.click(within(panel).getByRole('button', { name: /Annehmen/ }));
    await waitFor(() => expect(relations[0]!.status).toBe('accepted'));
    // not on to the next proposal, not back to the map: the relation, and the way back to the map
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(router.state.location.pathname).toBe('/projects/demo/review/rel_01P1');
    expect(router.state.location.search).toEqual({
      from: 'network',
      process: 'a/one#P_One',
      map: { view: 'list' },
    });
    expect(screen.getByTestId('review-back').textContent).toBe('Prozessnetz');
  });

  it('goes on from the place of a relation a decision moved out of the view', async () => {
    let relations = proposals;
    const landscape = (): Landscape => ({
      projectId: 'prj_01DEMO',
      seq: 2,
      models: [],
      relations,
      findings: [],
    });
    const { router, user } = setup(
      '/projects/demo/review/rel_01P2?status=proposed&from=relations',
      {
        role: 'owner',
        relations,
        routes: {
          'POST /api/v1/projects/demo/relations/rel_01P2/decision': () => {
            relations = relations.map((r) =>
              r.id === 'rel_01P2' ? { ...r, status: 'accepted' as const, version: 2 } : r,
            );
            return json({ relation: relations[1], corrected: null });
          },
          'GET /api/v1/projects/demo/landscape': () => json(landscape()),
          'GET /api/v1/projects/demo/relations/rel_01P2': () => json(relations[1]),
          'GET /api/v1/projects/demo/relations/rel_01P2/assertions': () =>
            json({ items: [], nextCursor: null }),
          'GET /api/v1/projects/demo/models': () => json({ items: models, nextCursor: null }),
        },
      },
    );
    const position = () => screen.getByTestId('queue-position').textContent;
    await waitFor(() => expect(position()).toBe('2 von 3'));
    const panel = await screen.findByTestId('decision-panel');
    await user.click(within(panel).getByRole('button', { name: /Annehmen/ }));
    // accepted, it left „Vorgeschlagen“; the screen stays on it …
    await waitFor(() => expect(position()).toBe('nicht in der Liste'));
    expect(router.state.location.pathname).toBe('/projects/demo/review/rel_01P2');
    // … and K and J go on from its place, not from the top
    expect(screen.getByTestId('review-previous').hasAttribute('disabled')).toBe(false);
    expect(screen.getByTestId('review-next').hasAttribute('disabled')).toBe(false);
    await user.keyboard('j');
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/projects/demo/review/rel_01P3'),
    );
    expect(position()).toBe('2 von 2');
    expect(router.state.location.search).toEqual({ status: 'proposed', from: 'relations' });
  });
});
