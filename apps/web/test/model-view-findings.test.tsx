/**
 * The model view's marker „Befund“ (third review of 2026-12-08): an answer
 * lists at most 100 refs of a finding, so the landscape's `name-fan-out` of
 * another model's 600 ends and this model's one end lists only the other
 * model's. The view asks for its own findings (`GET …/findings?modelKey=`),
 * which list the model's refs first, and marks the selected element as a
 * finding, not as a mere selection; an element of the model whose id only
 * another model's end has stays a selection. A failing request for them is
 * a load error, not a view without findings (targeted check of 2026-12-09).
 * Where the server was too busy for the findings „Zu viele Paare für eine
 * Analyse“ or for the candidates („Prozess ohne Verbindung“ held back), the
 * view says so (blind review 15).
 */
import type { Finding, Landscape, Model, Project } from '@analyzr/client';
import { QueryClient } from '@tanstack/react-query';
import { createMemoryHistory } from '@tanstack/react-router';
import { act, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { App } from '../src/app';
import type { CanvasHighlight } from '../src/lib/bpmn-elements';
import {
  contentQuery,
  factsQuery,
  healthQuery,
  landscapeQuery,
  modelsQuery,
  projectQuery,
} from '../src/lib/queries';
import { createAppRouter } from '../src/router';
import { fact, model } from './support/fixtures';
import { json, stubApi, type Call } from './support/render';

// bpmn-js needs a real browser: the canvas shows what it was asked to highlight.
vi.mock('@/components/bpmn-canvas', () => ({
  default: ({ highlights }: { highlights: CanvasHighlight[] }) => (
    <div
      data-testid="canvas"
      data-highlights={highlights.map((h) => `${h.label}:${h.elementId}`).join(',')}
    />
  ),
}));

const PROJECT: Project = {
  id: 'prj_01DEMO',
  key: 'demo',
  name: 'Demo GmbH',
  role: 'owner',
  lastSeq: 3,
  createdAt: '2026-10-07T09:00:00.000Z',
};
const models: Model[] = [model({ key: 'h/hostile' }), model({ key: 'z/victim' })];
const hostileEnds = Array.from(
  { length: 600 },
  (_, i) => `h/hostile#E${String(i).padStart(3, '0')}` as const,
);
const DETAIL = 'Nachricht „Bestellung“ …';
/** As the landscape lists it: the first 100 of 601 ends in order, all of the other model. */
const listed: Finding = {
  kind: 'name-fan-out',
  refs: hostileEnds.slice(0, 100),
  refCount: 601,
  detail: DETAIL,
};
/** As `GET …/findings?modelKey=z/victim` lists it: the model's end first. */
const ownFirst: Finding = {
  kind: 'name-fan-out',
  refs: ['z/victim#V', ...hostileEnds.slice(0, 99)],
  refCount: 601,
  detail: DETAIL,
};

function setup({
  findings = (c: Call) =>
    json({
      items: new URLSearchParams(c.search).get('modelKey') === 'z/victim' ? [ownFirst] : [listed],
    }),
  questions = () => json({ items: [], nextCursor: null, totals: {}, askByModel: {} }),
}: { findings?: (c: Call) => Response; questions?: (c: Call) => Response } = {}) {
  const landscape: Landscape = {
    projectId: 'prj_01DEMO',
    seq: 3,
    models: [],
    relations: [],
    findings: [listed],
  };
  const calls = stubApi({
    'GET /api/v1/projects/demo/open-questions': questions,
    'GET /api/v1/projects/demo/findings': findings,
  });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  queryClient.setQueryData(healthQuery.queryKey, { status: 'ok', version: '0.1.0', db: 'ok' });
  queryClient.setQueryData(projectQuery('demo').queryKey, PROJECT);
  queryClient.setQueryData(landscapeQuery('demo').queryKey, landscape);
  queryClient.setQueryData(modelsQuery('demo').queryKey, models);
  for (const m of models) {
    const ref = { project: 'demo', modelId: m.id, revisionId: m.headRevisionId };
    queryClient.setQueryData(factsQuery(ref).queryKey, {
      modelKey: m.key,
      revisionId: m.headRevisionId,
      factsVersion: '1',
      processes: [],
      facts:
        m.key === 'z/victim'
          ? [
              fact({
                modelKey: 'z/victim',
                elementId: 'V',
                kind: 'msg_throw',
                label: 'Bestellung',
              }),
              // An element whose id an end of the other model has too.
              fact({ modelKey: 'z/victim', elementId: 'E000', kind: 'task', label: 'Prüfen' }),
            ]
          : [],
      messageFlows: [],
      emptyBoxes: [],
    });
    queryClient.setQueryData(contentQuery(ref).queryKey, { xml: `<xml model="${m.key}"/>` });
  }
  const router = createAppRouter({
    queryClient,
    history: createMemoryHistory({ initialEntries: ['/projects/demo/models/z/victim?element=V'] }),
  });
  render(<App queryClient={queryClient} router={router} />);
  return { calls, router };
}

describe('the model view marks its own ends of a capped finding', () => {
  it('asks for the findings of its model and marks the selected end „Befund“', async () => {
    const { calls } = setup();
    const canvas = await screen.findByTestId('canvas', {}, { timeout: 10_000 });
    await waitFor(() => expect(canvas.dataset['highlights']).toBe('Befund:V'));
    const asked = calls.filter((c) => c.path === '/api/v1/projects/demo/findings');
    expect(asked.map((c) => new URLSearchParams(c.search).get('modelKey'))).toEqual(['z/victim']);
  }, 30_000);

  it('marks an element whose id only an end of another model has as a selection', async () => {
    // The answer lists h/hostile#E000; z/victim's own E000 is no end of the finding. The
    // findings are there once V shows „Befund“ (before, every selection shows „Auswahl“).
    const { router } = setup();
    const canvas = await screen.findByTestId('canvas', {}, { timeout: 10_000 });
    await waitFor(() => expect(canvas.dataset['highlights']).toBe('Befund:V'));
    act(() => router.history.push('/projects/demo/models/z/victim?element=E000'));
    await waitFor(() => expect(canvas.dataset['highlights']).toMatch(/:E000$/));
    expect(canvas.dataset['highlights']).toBe('Auswahl:E000');
  }, 30_000);

  it('shows a failing request for the findings as a load error, not as no findings', async () => {
    setup({
      findings: () =>
        json({ title: 'Interner Fehler', status: 500, code: 'internal', detail: 'kaputt' }, 500),
    });
    const title = await screen.findByText(
      'Modell konnte nicht geladen werden',
      {},
      { timeout: 10_000 },
    );
    expect(title.closest('[role="alert"]')?.textContent).toContain('kaputt');
  }, 30_000);

  it('says when the server was too busy for the model’s „Zu viele Paare für eine Analyse“', async () => {
    setup({ findings: () => json({ items: [ownFirst], claimBoundUnavailable: 'server-busy' }) });
    const missing = await screen.findByTestId('model-claim-bound-missing', {}, { timeout: 10_000 });
    expect(missing.textContent).toContain('Ein Befund fehlt gerade');
    expect(missing.textContent).toContain('„Zu viele Paare für eine Analyse“');
    // The findings it has are marked all the same.
    const canvas = await screen.findByTestId('canvas');
    await waitFor(() => expect(canvas.dataset['highlights']).toBe('Befund:V'));
  }, 30_000);

  it('says nothing missing where the findings and the candidates are there', async () => {
    setup();
    const canvas = await screen.findByTestId('canvas', {}, { timeout: 10_000 });
    await waitFor(() => expect(canvas.dataset['highlights']).toBe('Befund:V'));
    await screen.findByTestId('model-open-questions', {}, { timeout: 10_000 });
    expect(screen.queryByTestId('model-claim-bound-missing')).toBeNull();
    expect(screen.queryByTestId('model-candidates-missing')).toBeNull();
  }, 30_000);

  it('says in „Fragen“ when „Prozess ohne Verbindung“ is held back for missing candidates', async () => {
    setup({
      questions: () =>
        json({
          items: [],
          nextCursor: null,
          totals: {},
          askByModel: {},
          candidatesUnavailable: 'server-busy',
        }),
    });
    const missing = await screen.findByTestId('model-candidates-missing', {}, { timeout: 10_000 });
    expect(missing.textContent).toContain('Mögliche Verbindungen fehlen gerade');
    expect(missing.textContent).toContain('Fragen nach Prozessen ohne Verbindung fehlen deshalb');
  }, 30_000);
});
