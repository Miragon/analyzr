/**
 * The model view's marker „Befund“ (third review of 2026-12-08): an answer
 * lists at most 100 refs of a finding, so the landscape's `name-fan-out` of
 * another model's 600 ends and this model's one end lists only the other
 * model's. The view asks for its own findings (`GET …/findings?modelKey=`),
 * which list the model's refs first, and marks the selected element as a
 * finding, not as a mere selection. A failing request for them is a load
 * error, not a view without findings (targeted check of 2026-12-09).
 */
import type { Finding, Landscape, Model, Project } from '@analyzr/client';
import { QueryClient } from '@tanstack/react-query';
import { createMemoryHistory } from '@tanstack/react-router';
import { render, screen, waitFor } from '@testing-library/react';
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
}: { findings?: (c: Call) => Response } = {}) {
  const landscape: Landscape = {
    projectId: 'prj_01DEMO',
    seq: 3,
    models: [],
    relations: [],
    findings: [listed],
  };
  const calls = stubApi({
    'GET /api/v1/projects/demo/open-questions': () =>
      json({ items: [], nextCursor: null, totals: {}, askByModel: {} }),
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
          ? [fact({ modelKey: 'z/victim', elementId: 'V', kind: 'msg_throw', label: 'Bestellung' })]
          : [],
      messageFlows: [],
    });
    queryClient.setQueryData(contentQuery(ref).queryKey, { xml: `<xml model="${m.key}"/>` });
  }
  const router = createAppRouter({
    queryClient,
    history: createMemoryHistory({ initialEntries: ['/projects/demo/models/z/victim?element=V'] }),
  });
  render(<App queryClient={queryClient} router={router} />);
  return { calls };
}

describe('the model view marks its own ends of a capped finding', () => {
  it('asks for the findings of its model and marks the selected end „Befund“', async () => {
    const { calls } = setup();
    const canvas = await screen.findByTestId('canvas', {}, { timeout: 10_000 });
    await waitFor(() => expect(canvas.dataset['highlights']).toBe('Befund:V'));
    const asked = calls.filter((c) => c.path === '/api/v1/projects/demo/findings');
    expect(asked.map((c) => new URLSearchParams(c.search).get('modelKey'))).toEqual(['z/victim']);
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
});
