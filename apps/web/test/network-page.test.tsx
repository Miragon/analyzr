/**
 * The process network map in jsdom (M5 §6.4): the whole app with `stubApi` and the mocked canvas
 * of `test/support/render.tsx`. `validateSearch`; the data through the generated client with its
 * ETag; the panel's overview, process and edge views with their texts and link targets
 * (`?element=`, `from=network`); the search, the filters and the list with its paging; every
 * state of §4.9 (empty, above the cap, past `MAX_NETWORK_PROCESSES`, past a read bound, too wide,
 * a failed layout and the budget, `terminateWorker()` on unmount); the phone; viewers and the
 * demo see no write action and no id. S5: the impact and paths views render the REST answers
 * unchanged in content and order, never a stale one, and the drawing gets what they mark.
 */
import type {
  Health,
  NetworkEdge,
  NetworkImpact,
  NetworkNode,
  NetworkPaths,
  ProcessNetwork,
  Project,
} from '@analyzr/client';
import { NETWORK_LAYOUT_BUDGET_MS } from '@analyzr/contracts/network-layout';
import { QueryClient } from '@tanstack/react-query';
import { createMemoryHistory } from '@tanstack/react-router';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '../src/app';
import { mapStateOf, parseMapState, parseNetworkSearch } from '../src/lib/network-search';
import { networkQuery } from '../src/lib/network';
import { healthQuery, projectQuery, valueChainQuery } from '../src/lib/queries';
import { getToasts } from '../src/lib/toast';
import { createAppRouter } from '../src/router';
import {
  chainDetail,
  networkEdge,
  networkMember,
  networkNode,
  placement,
  processNetwork,
  provenance,
  relation,
  step,
} from './support/fixtures';
import { json, stubApi, type Call, type NetworkCanvasStub } from './support/render';

const net = vi.hoisted((): NetworkCanvasStub => ({ props: null, outcome: 'fits', calls: [] }));
vi.mock('@/components/network/canvas/network-canvas', async () =>
  (await import('./support/render')).networkCanvasModule(net),
);

const BASE = '/api/v1/projects/demo/network';
const LOCAL: Health = { status: 'ok', version: '0.1.0-test', db: 'ok' };
const DEMO: Health = { ...LOCAL, demo: 'readonly' };

const model = (key: string, name: string | null, stage: NetworkNode['model']['stage']) => ({
  id: `mdl_01${key.replace(/\W/g, '').toUpperCase()}`,
  key,
  name,
  stage,
});
const ORDER = networkNode({
  ref: 'vertrieb/order#P_Order',
  name: 'Order handling',
  model: model('vertrieb/order', 'Order handling', 'incorporated'),
  degree: { in: 3, out: 7 },
  openEnds: { total: 2, byKind: { 'dangling-throw': 2 } },
});
const KREDIT = networkNode({
  ref: 'finanzen/kreditpruefung#P_Kredit',
  name: 'Kreditprüfung',
  poolName: 'Nordwind Handel – Kreditmanagement',
  model: model('finanzen/kreditpruefung', 'Kreditprüfung', 'waiting_for_review'),
  degree: { in: 4, out: 3 },
});
const RECHNUNG = networkNode({
  ref: 'finanzen/rechnung#P_Rechnung',
  name: 'Rechnungsstellung',
  model: model('finanzen/rechnung', null, 'incorporated'),
  degree: { in: 5, out: 2 },
  openEnds: { total: 1, byKind: { 'endpoint-changed': 1 } },
});
const SHIP = networkNode({
  ref: 'logistik/versand#P_Ship',
  name: 'Parcel shipping',
  model: model('logistik/versand', 'Versand', 'incorporated'),
  degree: { in: 1, out: 2 },
});
const BESTELL = networkNode({
  ref: 'einkauf/bestellung#P_Bestell',
  name: 'Bestellanforderung',
  model: model('einkauf/bestellung', 'Einkauf', 'incorporated'),
  degree: { in: 3, out: 4 },
});
const ALT = networkNode({ ref: 'archiv/alt#P_Old', name: 'Altes Verfahren', connected: false });

const CALL = networkEdge({
  type: 'call',
  from: ORDER.ref,
  to: KREDIT.ref,
  keys: ['P_Kredit'],
  relations: [
    networkMember({
      id: 'rel_01CALL',
      status: 'accepted',
      tier: 'rule',
      confidence: 1,
      fromLabel: 'Kredit prüfen',
      toLabel: 'Kreditprüfung',
    }),
  ],
});
const SHIPPED = networkEdge({
  type: 'message',
  from: SHIP.ref,
  to: RECHNUNG.ref,
  keys: ['Shipment dispatched', 'Paket versendet'],
  relations: [
    networkMember({
      id: 'rel_01SHIP1',
      status: 'proposed',
      tier: 'key',
      confidence: 0.82,
      fromLabel: 'Shipment dispatched',
      toLabel: 'Lieferung versendet',
    }),
    networkMember({
      id: 'rel_01SHIP2',
      status: 'accepted',
      tier: 'lexical',
      confidence: 0.9,
      fromLabel: 'Paket versendet',
      toLabel: 'Versand gemeldet',
    }),
  ],
});
const GENERIC = networkEdge({
  type: 'message',
  from: ORDER.ref,
  to: RECHNUNG.ref,
  keys: ['Antwort erhalten'],
  relations: [
    networkMember({
      id: 'rel_01GEN',
      fromLabel: 'Antwort senden',
      toLabel: 'Antwort erhalten',
    }),
  ],
});
const SIGNAL = networkEdge({
  type: 'signal',
  from: RECHNUNG.ref,
  to: ORDER.ref,
  keys: ['Zahlung eingegangen'],
  relations: [
    networkMember({
      id: 'rel_01SIG',
      status: 'held',
      tier: 'semantic',
      fromLabel: 'Zahlung eingegangen',
      toLabel: 'Zahlung eingegangen',
    }),
  ],
});
const REJECTED = networkEdge({
  type: 'trigger',
  from: BESTELL.ref,
  to: ORDER.ref,
  relations: [networkMember({ id: 'rel_01REJ', status: 'rejected', fromLabel: 'Ende' })],
});
const MANUAL = networkEdge({
  type: 'manual',
  from: BESTELL.ref,
  to: KREDIT.ref,
  relations: [networkMember({ id: 'rel_01MAN', status: 'accepted', tier: 'manual' })],
});
const FLOW = networkEdge({ type: 'flow', from: ORDER.ref, to: SHIP.ref, keys: ['Versandauftrag'] });

const NODES = [ORDER, KREDIT, RECHNUNG, SHIP, BESTELL, ALT];
const EDGES = [CALL, SHIPPED, GENERIC, SIGNAL, REJECTED, MANUAL, FLOW];
const NETWORK = processNetwork(NODES, EDGES);

/** The `?focus=` answer of `ref` over `network`: the process, its neighbours and its edges. */
function focusOf(network: ProcessNetwork, ref: string): ProcessNetwork {
  const edges = network.edges.filter((e) => e.from === ref || e.to === ref);
  const refs = new Set([ref, ...edges.flatMap((e) => [e.from, e.to])]);
  return {
    ...network,
    nodes: network.nodes.filter((n) => refs.has(n.ref)),
    edges,
    focus: { process: ref },
  };
}

function project(role: Project['role']): Project {
  return {
    id: 'prj_01DEMO',
    key: 'demo',
    name: 'Demo',
    role,
    lastSeq: 7,
    createdAt: '2026-10-07T09:00:00.000Z',
  };
}

interface Setup {
  role?: Project['role'];
  health?: Health;
  network?: ProcessNetwork | { projectId: string; seq: number; tooLarge: object } | null;
  focus?: (ref: string) => ProcessNetwork | null;
  routes?: Record<string, (call: Call) => Response | Promise<Response>>;
  /** Fills the cache before the first render (stale at once: the tests' staleTime is 0). */
  seed?: (queryClient: QueryClient) => void;
}

function setup(
  path: string,
  { role = 'owner', health = LOCAL, network = NETWORK, focus, routes = {}, seed }: Setup = {},
) {
  const calls = stubApi({
    'GET /api/v1/projects/demo': () => json(project(role)),
    'GET /api/v1/projects/demo/summary': () =>
      json({
        lastEventAt: '2026-01-01T00:00:00.000Z',
        reviewItems: 3,
        openPlacements: 0,
        ask: 0,
        pairsToJudge: 0,
      }),
    [`GET ${BASE}`]: (call) => {
      const ref = new URLSearchParams(call.search).get('focus');
      if (ref === null) return json(network);
      const body = focus
        ? focus(ref)
        : network && 'nodes' in network
          ? focusOf(network, ref)
          : null;
      return body && body.nodes.some((n) => n.ref === ref)
        ? json(body)
        : json(
            {
              type: 'urn:analyzr:problem:not-found',
              title: 'Not Found',
              status: 404,
              code: 'not-found',
            },
            404,
          );
    },
    'GET /api/v1/projects/demo/relations/rel_01SHIP1': () =>
      json(
        relation({
          id: 'rel_01SHIP1',
          from: 'logistik/versand#Send',
          to: 'finanzen/rechnung#Catch',
          provenance: provenance({ question: 'Meint „Shipment dispatched“ die Lieferung?' }),
        }),
      ),
    'GET /api/v1/projects/demo/relations/rel_01GEN': () =>
      json(relation({ id: 'rel_01GEN', from: 'vertrieb/order#S', to: 'finanzen/rechnung#C' })),
    ...routes,
  });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 0 } },
  });
  queryClient.setQueryData(healthQuery.queryKey, health);
  queryClient.setQueryData(projectQuery('demo').queryKey, project(role));
  seed?.(queryClient);
  const router = createAppRouter({
    queryClient,
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  const view = render(<App queryClient={queryClient} router={router} />);
  return { calls, queryClient, router, view, user: userEvent.setup() };
}

/** The first render loads the page's and the canvas' lazy chunks (see value-chain-page.test). */
const SLOW = { timeout: 15_000 };
const canvas = () => screen.findByTestId('network-canvas', {}, SLOW);
const panel = () => screen.findByRole('complementary', { name: 'Prozessnetz: Details' }, SLOW);
const networkCalls = (calls: readonly Call[]) => calls.filter((c) => c.path === BASE);
const searchOf = (href: string | null) =>
  Object.fromEntries(new URL(href ?? '', 'http://localhost').searchParams);
const pathOf = (href: string | null) => new URL(href ?? '', 'http://localhost').pathname;

// before each test, not after: the unmount after a test (test/setup.ts) still calls the handle
beforeEach(() => {
  net.props = null;
  net.outcome = 'fits';
  net.calls = [];
  delete net.size;
  delete net.views;
});
afterEach(() => {
  vi.useRealTimers();
});

describe('the map’s URL (validateSearch)', () => {
  it('keeps what validates and drops the rest', () => {
    expect(
      parseNetworkSearch({
        view: 'list',
        process: 'a/b#P',
        edge: 'call|a/b#P|c/d#Q',
        q: 'kredit',
        types: 'flow,bogus,call',
        status: 'rejected,accepted',
        unconnected: '1',
        focus: 1,
        shown: 80,
      }),
    ).toEqual({
      view: 'list',
      process: 'a/b#P',
      edge: 'call|a/b#P|c/d#Q',
      q: 'kredit',
      types: 'call,flow',
      status: 'accepted,rejected',
      unconnected: 1,
      focus: 1,
      shown: 80,
    });
    expect(
      parseNetworkSearch({
        view: 'grid',
        process: '',
        q: '  ',
        types: 'bogus',
        status: 'obsolete',
        unconnected: 'yes',
        focus: 1,
        shown: 50,
      }),
    ).toEqual({});
  });
});

describe('the map’s analysis in the URL (M5 §3.4, S5)', () => {
  const P = 'a/b#P';
  it('keeps an impact or a path of the selected process, one at a time, and drops junk', () => {
    expect(
      parseNetworkSearch({
        process: P,
        impact: 'dependencies',
        depth: '5',
        include: 'accepted',
        to: 'c/d#Q',
        maxHops: '4',
      }),
    ).toEqual({ process: P, impact: 'dependencies', depth: 5, include: 'accepted' });
    expect(
      parseNetworkSearch({ process: P, to: 'c/d#Q', maxHops: 10, include: 'accepted' }),
    ).toEqual({ process: P, to: 'c/d#Q', maxHops: 10, include: 'accepted' });
    expect(parseNetworkSearch({ process: P, impact: 'dependents', depth: 10 })).toEqual({
      process: P,
      impact: 'dependents',
      depth: 10,
    });
    // the analysis belongs to its process: none without one
    expect(
      parseNetworkSearch({ impact: 'dependents', depth: 2, to: 'c/d#Q', include: 'accepted' }),
    ).toEqual({});
    // junk: a bad direction drops its depth and include; depths and hops out of 1..10 or not whole
    for (const depth of [0, 11, '2.5', 'x', -1, '']) {
      expect(parseNetworkSearch({ process: P, impact: 'dependents', depth })).toEqual({
        process: P,
        impact: 'dependents',
      });
      expect(parseNetworkSearch({ process: P, to: 'c/d#Q', maxHops: depth })).toEqual({
        process: P,
        to: 'c/d#Q',
      });
    }
    expect(
      parseNetworkSearch({ process: P, impact: 'both', depth: 2, include: 'accepted' }),
    ).toEqual({
      process: P,
    });
    // a path to itself is none; `include=open` is the default and not written
    expect(parseNetworkSearch({ process: P, to: P, maxHops: 2 })).toEqual({ process: P });
    expect(parseNetworkSearch({ process: P, impact: 'dependents', include: 'open' })).toEqual({
      process: P,
      impact: 'dependents',
    });
    // depth and hops only with their own analysis
    expect(parseNetworkSearch({ process: P, depth: 2, maxHops: 3, include: 'accepted' })).toEqual({
      process: P,
    });
  });

  it('round-trips: what it keeps validates to itself, and a link out and back keeps it', () => {
    const inputs = [
      { process: P, impact: 'dependencies', depth: '7', include: 'accepted', q: 'x', focus: '1' },
      { process: P, to: 'c/d#Q', maxHops: '3', view: 'list' },
      { process: P, impact: 'dependents' },
    ];
    for (const input of inputs) {
      const once = parseNetworkSearch(input);
      expect(parseNetworkSearch({ ...once })).toEqual(once);
      // as the URL gives it back: every value a string
      const asUrl = Object.fromEntries(Object.entries(once).map(([k, v]) => [k, String(v)]));
      expect(parseNetworkSearch(asUrl)).toEqual(once);
      // `map=` of a screen opened from the map, and the way back (`from=network`)
      const map = mapStateOf(once);
      expect(parseMapState(JSON.parse(JSON.stringify(map)), P)).toEqual(map);
      expect({ ...parseMapState(map, P), process: P }).toEqual(once);
    }
  });
});

describe('the process network map', () => {
  it('draws the overview through the client and sums it up in the panel', async () => {
    const { calls } = setup('/projects/demo/network');
    const drawing = await canvas();
    expect(drawing.getAttribute('aria-label')).toBe(
      'Prozessnetz als Zeichnung; die Liste zeigt dasselbe',
    );
    expect(drawing.dataset['view']).toBe('overview');
    expect(drawing.dataset['viewport']).toBe('desktop');
    // Q1: every status but Abgelehnt; every type
    expect(drawing.dataset['statuses']).toBe('accepted,proposed,held');
    expect(drawing.dataset['types']).toBe('call,message,signal,trigger,manual,flow');
    expect(networkCalls(calls).map((c) => c.search)).toEqual(['']);

    const header = screen.getByTestId('network-header');
    expect(within(header).getByTestId('canvas-title').textContent).toBe('Prozessnetz');
    // one way back, the project, as on the chain's page: the map has a tab of its own (decision 56)
    expect(within(header).getByTestId('canvas-back').textContent).toBe('Demo');
    expect(within(header).getByTestId('canvas-back').getAttribute('href')).toBe('/projects/demo');
    expect(within(header).queryByRole('navigation', { name: 'Brotkrumen' })).toBeNull();
    // the default („Abgelehnt“ off, Q1) reads as no filter
    expect(within(header).getByTestId('network-status-chip').textContent).toBe('Status');
    expect(within(header).getByTestId('network-type-chip').textContent).toBe('Art');
    // „Netz | Liste“ as a toggle group: the active one is marked
    expect(within(header).getByTestId('network-view-net').getAttribute('aria-checked')).toBe(
      'true',
    );
    expect(within(header).getByTestId('network-view-list').getAttribute('aria-checked')).toBe(
      'false',
    );
    expect(within(header).getByRole('radiogroup', { name: 'Darstellung' }).textContent).toBe(
      'NetzListe',
    );

    const aside = await panel();
    // six are drawn: the seventh carries only a rejected relation
    expect(within(aside).getByTestId('network-counts').textContent).toBe(
      '6 Prozesse, 6 Verbindungen',
    );
    const work = within(aside).getByTestId('network-review-link');
    // the badge „Relationen“'s count, the project summary's (the edges hold 2 proposed and 1 held)
    expect(work.textContent).toBe('Vorschläge prüfen (3)');
    expect(work.getAttribute('href')).toBe('/projects/demo/review');
    // the top 5 by the relations shown, ties by name in German order (compareNames)
    expect(
      within(within(aside).getByTestId('network-top'))
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([
      'Order handling4',
      'Rechnungsstellung4',
      'Parcel shipping3',
      'Kreditprüfung · Pool „Nordwind Handel – Kreditmanagement“2',
      'Bestellanforderung1',
    ]);
    expect(
      within(within(aside).getByTestId('network-open-ends'))
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['Order handling2 offen', 'Rechnungsstellung1 offen']);
    const unconnected = within(aside).getByTestId('network-unconnected');
    expect(unconnected.textContent).toBe('Ohne Verbindung im Netz: 1Offene Fragen');
    const questions = within(unconnected).getByRole('link', { name: 'Offene Fragen' });
    expect(pathOf(questions.getAttribute('href'))).toBe('/projects/demo/open-questions');
    expect(searchOf(questions.getAttribute('href'))).toEqual({ kind: 'isolated-process' });
    // the legend, collapsed
    const legend = within(aside).getByTestId('network-legend-toggle');
    expect(legend.getAttribute('aria-expanded')).toBe('false');
    await userEvent.click(legend);
    expect(legend.getAttribute('aria-expanded')).toBe('true');
    // its body loads on the first „Legende“ (S6)
    await waitFor(() => expect(aside.textContent).toContain('Vorgeschlagengestrichelt'));
    // both ways a box shows its open ends: „2 offen“ from 0.85, the tag of 0.3 to 0.85
    expect(aside.textContent).toContain(
      '„2 offen“ oder eine Zahl rechts im Kasten: offene Enden eines Prozesses.',
    );
    expect(aside.textContent).toContain(
      'Kräftig blau: die Auswahl. Blau gestrichelt umrandet: ein Treffer der Suche',
    );
    // a project without a value chain has no „Schritt“, so the legend does not explain one
    expect(aside.textContent).toContain('„Ziel“ im Kasten des Ziels.');
    expect(aside.textContent).not.toContain('Schritt');
    // the zoom buttons work through the handle
    await userEvent.click(screen.getByRole('button', { name: 'Einpassen' }));
    expect(net.calls).toContain('fit');
    expect(screen.getByRole('button', { name: 'Auswahl einpassen' })).toHaveProperty(
      'disabled',
      true,
    );
  }, 30_000);

  it('asks again with the ETag and keeps the answer on a 304', async () => {
    let etag = 0;
    const { calls, queryClient } = setup('/projects/demo/network', {
      routes: {
        [`GET ${BASE}`]: (call) => {
          etag += 1;
          if (call.headers['if-none-match'] === '"s7-n1"')
            return new Response(null, { status: 304 });
          return new Response(JSON.stringify(NETWORK), {
            status: 200,
            headers: { 'content-type': 'application/json', etag: '"s7-n1"' },
          });
        },
      },
    });
    await canvas();
    await act(() => queryClient.invalidateQueries());
    await waitFor(() => expect(networkCalls(calls)).toHaveLength(2));
    expect(networkCalls(calls)[0]!.headers['if-none-match']).toBeUndefined();
    expect(networkCalls(calls)[1]!.headers['if-none-match']).toBe('"s7-n1"');
    expect(etag).toBe(2);
    expect((await panel()).textContent).toContain('6 Prozesse, 6 Verbindungen');
    expect(screen.getByTestId('network-canvas').dataset['view']).toBe('overview');
  }, 30_000);

  it('searches names, pools, models, keys and message names; Enter selects the first hit', async () => {
    const { router, user } = setup('/projects/demo/network');
    await canvas();
    const box = within(await panel()).getByRole('searchbox', { name: 'Prozess suchen' });
    expect(box.getAttribute('placeholder')).toBe('Prozess suchen …');
    // the pool's name, umlauts folded
    await user.type(box, 'kreditmanagement');
    expect((await screen.findByTestId('network-hit-count')).textContent).toBe('1 Treffer');
    // a message name finds both its processes and the edge, every word must match
    await user.clear(box);
    await user.type(box, 'shipment dispatched');
    await waitFor(() =>
      expect(screen.getByTestId('network-canvas').dataset['hits']!.split(',').sort()).toEqual(
        [SHIP.ref, RECHNUNG.ref, SHIPPED.key].sort(),
      ),
    );
    expect(screen.getByTestId('network-hit-count').textContent).toBe('2 Treffer');
    expect(router.state.location.search).toEqual({ q: 'shipment dispatched' });
    // the model's „Kurzname“; Enter takes the first by name in German order
    await user.clear(box);
    await user.type(box, 'finanzen{Enter}');
    await waitFor(() => expect(router.state.location.search['process']).toBe(KREDIT.ref));
    expect(await screen.findByTestId('network-process-name')).toHaveProperty(
      'textContent',
      'Kreditprüfung',
    );
    expect(screen.getByTestId('network-canvas').dataset['selection']).toBe(KREDIT.ref);
    // no hit
    await user.click(screen.getByRole('button', { name: 'Zur Übersicht' }));
    const again = within(await panel()).getByRole('searchbox', { name: 'Prozess suchen' });
    await user.clear(again);
    await user.type(again, 'zzz');
    const none = await screen.findByTestId('network-no-hit');
    // announced as the counter is
    expect(none.closest('[aria-live]')).not.toBeNull();
    expect(none.textContent).toContain('Kein Prozess passt');
    await user.click(within(none).getByRole('button', { name: 'Alle zeigen' }));
    await waitFor(() => expect(router.state.location.search['q']).toBeUndefined());
  }, 30_000);

  it('finds a process by its own name before all it has to do with, and says what else matched', async () => {
    // „Rechnung prüfen“ calls „Archiv“ and is what a message is called: by name alone the search
    // of the full name opened „Archiv“
    const [archive, check, paid] = [
      networkNode({ ref: 'a/archiv#P', name: 'Archiv' }),
      networkNode({ ref: 'r/pruefen#P', name: 'Rechnung prüfen' }),
      networkNode({
        ref: 'z/zahlung#P',
        name: 'Zahlung',
        model: model('z/zahlung', 'Rechnung prüfen und zahlen', 'incorporated'),
      }),
    ];
    const longer = networkNode({ ref: 'b/pruefen#P', name: 'Bald Rechnung prüfen' });
    const start = networkNode({ ref: 'r/pruefen-neu#P', name: 'Rechnung prüfen (neu)' });
    const { router, user } = setup('/projects/demo/network?q=rechnung+pruefen', {
      network: processNetwork(
        [archive, check, paid, longer, start],
        [
          networkEdge({
            type: 'message',
            from: archive.ref,
            to: longer.ref,
            keys: ['Rechnung prüfen'],
            relations: [networkMember({ id: 'rel_01A' })],
          }),
        ],
      ),
    });
    await canvas();
    const hits = await screen.findByTestId('network-hits');
    // the name itself, one that starts with it, one that holds it, then the others with why
    expect(
      within(hits)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([
      'Rechnung prüfen',
      'Rechnung prüfen (neu)',
      'Bald Rechnung prüfen',
      'ArchivNachricht „Rechnung prüfen“',
      'ZahlungModell „Rechnung prüfen und zahlen“',
    ]);
    await user.type(screen.getByRole('searchbox', { name: 'Prozess suchen' }), '{Enter}');
    await waitFor(() => expect(router.state.location.search['process']).toBe(check.ref));
  }, 30_000);

  it('says what matched only where the hit’s title does not: a pool stands there already', async () => {
    const { user } = setup('/projects/demo/network?q=kreditmanagement');
    await canvas();
    const listed = () => screen.getByTestId('network-hits').textContent;
    const title = 'Kreditprüfung · Pool „Nordwind Handel – Kreditmanagement“';
    await waitFor(() => expect(listed()).toBe(title));
    await user.type(screen.getByRole('searchbox', { name: 'Prozess suchen' }), ' finanzen');
    await waitFor(() => expect(listed()).toBe(`${title}Kurzname „finanzen/kreditpruefung“`));
  }, 30_000);

  it('does not repeat the „Kurzname“ a shared name already reads with', async () => {
    const { user } = setup('/projects/demo/network', {
      network: processNetwork(
        ['einkauf/freigabe', 'archiv/freigabe-2019'].map((key) =>
          networkNode({
            ref: `${key}#P`,
            name: 'Bestellfreigabe',
            model: model(key, 'Freigabe im Einkauf', 'incorporated'),
          }),
        ),
        [],
      ),
    });
    await user.type(await screen.findByRole('searchbox', { name: 'Prozess suchen' }), 'archiv');
    const listed = () => screen.queryByTestId('network-hits')?.textContent;
    await waitFor(() => expect(listed()).toBe('Bestellfreigabe · archiv/freigabe-2019'));
    // what the title does not hold is still said
    await user.type(screen.getByRole('searchbox', { name: 'Prozess suchen' }), ' im');
    await waitFor(() =>
      expect(listed()).toBe('Bestellfreigabe · archiv/freigabe-2019Modell „Freigabe im Einkauf“'),
    );
  }, 30_000);

  it('tells two processes of one name apart by their „Kurzname“, everywhere but on the drawing', async () => {
    const live = networkNode({
      ref: 'einkauf/freigabe#P',
      name: 'Bestellfreigabe',
    });
    const old = networkNode({
      ref: 'archiv/freigabe-2019#P',
      name: 'Bestellfreigabe',
      connected: false,
    });
    const link = networkEdge({
      type: 'call',
      from: ORDER.ref,
      to: live.ref,
      relations: [networkMember({ id: 'rel_01B' })],
    });
    const { router, user } = setup('/projects/demo/network?view=list&q=bestellfreigabe', {
      network: processNetwork([ORDER, live, old], [link]),
    });
    const list = await screen.findByTestId('network-list', {}, SLOW);
    // the shorter „Kurzname“ first, so Enter opens it: by ref the archive came first
    const names = ['Bestellfreigabe · einkauf/freigabe', 'Bestellfreigabe · archiv/freigabe-2019'];
    const texts = (root: HTMLElement) =>
      within(root)
        .getAllByRole('button')
        .map((b) => b.textContent);
    expect(texts(await screen.findByTestId('network-hits'))).toEqual(names);
    expect(within(list).getByTestId('network-row').textContent).toContain(names[0]);
    await user.click(within(list).getByTestId('network-list-unconnected-toggle'));
    expect(texts(within(list).getByTestId('network-list-unconnected'))).toContain(names[1]);
    // a name of its own stays as it is
    expect(within(list).getByTestId('network-row').textContent).toContain('Order handlingAufruf');
    // the process view and „Nach …“
    await user.type(screen.getByRole('searchbox', { name: 'Prozess suchen' }), '{Enter}');
    await waitFor(() => expect(router.state.location.search['process']).toBe(live.ref));
    await user.click(await screen.findByTestId('network-paths-open'));
    const options = await screen.findAllByRole('radio', { name: /^Bestellfreigabe/ });
    expect(options.map((o) => o.textContent)).toEqual([names[1]]);
  }, 30_000);

  it('„Liste“ beside the panel: three processes with open ends, the drawing ten, no legend', async () => {
    // so a full page of 40 rows stays within UX9's 60 controls (M5 §4.6)
    const nodes = Array.from({ length: 12 }, (_, i) =>
      networkNode({
        ref: `m/o${String(i).padStart(2, '0')}#P`,
        name: `Offen ${String(i).padStart(2, '0')}`,
        openEnds: { total: 12 - i, byKind: { 'dangling-throw': 12 - i } },
      }),
    );
    const edges = nodes.slice(1).map((node, i) =>
      networkEdge({
        type: 'message',
        from: nodes[i]!.ref,
        to: node.ref,
        relations: [networkMember({ id: `rel_01O${i}` })],
      }),
    );
    const { router, user } = setup('/projects/demo/network?view=list', {
      network: processNetwork(nodes, edges),
    });
    await screen.findByTestId('network-list', {}, SLOW);
    const aside = await panel();
    const listed = () =>
      within(within(aside).getByTestId('network-open-ends'))
        .getAllByRole('listitem')
        .map((li) => li.textContent);
    // three without a chain (two where „Schritt“ takes a control, S6)
    expect(listed()).toEqual(['Offen 0012 offen', 'Offen 0111 offen', 'Offen 0210 offen']);
    const more = within(aside).getByTestId('network-open-ends-more');
    expect(more.textContent).toBe('und 9 weitere Prozesse mit offenen Enden');
    expect(within(more).queryByRole('link')).toBeNull();
    // the legend explains the drawing's line ends and dashes: not beside „Liste“
    expect(within(aside).queryByTestId('network-legend-toggle')).toBeNull();
    await user.click(screen.getByTestId('network-view-net'));
    // a wide screen's default view: no parameter
    await waitFor(() => expect(router.state.location.search['view']).toBeUndefined());
    await canvas();
    expect(within(await panel()).getByTestId('network-legend-toggle')).toBeTruthy();
    expect(listed()).toHaveLength(10);
    const rest = within(aside).getByTestId('network-open-ends-more');
    expect(rest.textContent).toBe(
      'und 2 weitere Prozesse mit offenen Enden, alle in Offene Fragen',
    );
    expect(pathOf(within(rest).getByRole('link').getAttribute('href'))).toBe(
      '/projects/demo/open-questions',
    );
  }, 30_000);

  it('„Liste“ at its fullest stays within UX9’s 60 controls (M5 §4.6), „Schritt“ too (S6)', async () => {
    // 45 connections (a full page of 40), 30 processes without one, 12 with open ends, a search
    // with more than five hits, a chain of twelve steps: beside „Liste“ the panel lists five of
    // them in place of „Am stärksten verbunden“, two open ends, „Schritt“ is one button, and
    // „Prozesse ohne Verbindung“ stays closed until asked for
    const chained = Array.from({ length: 46 }, (_, i) =>
      networkNode({
        ref: `m/p${String(i).padStart(2, '0')}#P`,
        name: `Prozess ${String(i).padStart(2, '0')}`,
        degree: { in: i === 0 ? 0 : 1, out: i === 45 ? 0 : 1 },
        ...(i < 12 ? { openEnds: { total: 1, byKind: { 'dangling-throw': 1 } } } : {}),
      }),
    );
    const alone = Array.from({ length: 30 }, (_, i) =>
      networkNode({
        ref: `m/u${String(i).padStart(2, '0')}#P`,
        name: `Prozess allein ${i}`,
        connected: false,
      }),
    );
    const chain = chained.slice(1).map((n, i) =>
      networkEdge({
        type: 'message',
        from: chained[i]!.ref,
        to: n.ref,
        relations: [networkMember({ id: `rel_01F${i}` })],
      }),
    );
    // every chained process on one step, so its connections fill a page too
    const steps = Array.from({ length: 12 }, (_, i) =>
      step({ elementId: `s-${i}`, name: `Schritt ${String(i).padStart(2, '0')}`, rank: i }),
    );
    const many = chainDetail({
      steps,
      placements: chained.map((n, i) =>
        placement({ id: `plc_${i}`, elementId: 's-0', process: n.ref, status: 'proposed' }),
      ),
    });
    const { router, user } = setup('/projects/demo/network?view=list&q=Prozess', {
      network: processNetwork([...chained, ...alone], chain),
      routes: { [`GET ${CHAIN_URL}`]: () => json(many) },
    });
    const list = await screen.findByTestId('network-list', {}, SLOW);
    expect(within(list).getAllByTestId('network-row')).toHaveLength(40);
    await panel();
    expect((await screen.findByTestId('network-hit-count')).textContent).toBe(
      '76 Treffer; die Liste zeigt ihre Verbindungen',
    );
    const hitRows = () => screen.queryByTestId('network-hits')?.querySelectorAll('button').length;
    expect(hitRows()).toBe(5);
    expect(screen.getByTestId('network-hits').textContent).toContain(
      'und 71 weitere – such genauer',
    );
    const count = () =>
      [
        ...document.querySelectorAll(
          'button, a[href], input, select, textarea, [role=tab], [role=menuitem], [role=radio], [role=checkbox], [role=switch]',
        ),
      ].filter((el) => !el.closest('[hidden], [inert], [aria-hidden=true]')).length;
    // the five hits, as many as the top 5 they replace, two open ends and „Schritt“ are there, so
    // the count is the worst case
    const aside = await panel();
    const toggle = await within(aside).findByTestId('network-step-toggle', {}, SLOW);
    expect(within(aside).queryByTestId('network-top')).toBeNull();
    expect(
      within(within(aside).getByTestId('network-open-ends')).getAllByRole('button'),
    ).toHaveLength(2);
    // the shell's 8, the search, „Schritt“, the work link, the five hits, two open ends, 40 rows,
    // „Weitere … anzeigen“ and „Prozesse ohne Verbindung“
    expect(count()).toBeLessThanOrEqual(60);
    // the picker open, „Alle Schritte“ and all twelve top-level steps in it: the hits and the open
    // ends fold, and what is there besides the options keeps the room five of them had (M5 §9
    // "S6 as delivered" D18: the open picker is the one screen over the 60)
    await user.click(toggle);
    expect(screen.getAllByTestId('network-step-option')).toHaveLength(13);
    expect(screen.queryByTestId('network-step-options-shown')).toBeNull();
    expect(within(aside).queryByTestId('network-top')).toBeNull();
    expect(within(aside).queryByTestId('network-open-ends')).toBeNull();
    expect(hitRows()).toBeUndefined();
    expect(screen.getByTestId('network-hit-count')).toBeTruthy();
    expect(count() - 13).toBeLessThanOrEqual(60 - 5);
    // a step chosen: the hits are back and take the place of its processes, which the count tells
    await user.click(screen.getAllByTestId('network-step-option')[1]!);
    await waitFor(() => expect(router.state.location.search['step']).toBe('s-0'));
    expect(hitRows()).toBe(5);
    expect(screen.queryByTestId('network-step-processes')).toBeNull();
    expect(screen.queryByTestId('network-step-more')).toBeNull();
    expect(screen.getByTestId('network-step-count').textContent).toBe(
      '46 Prozesse auf diesem Schritt, 46 vorgeschlagen.',
    );
    // 46 on the step, 30 off it: „Liste“ shows the hits' connections there only
    expect(screen.getByTestId('network-hit-count').textContent).toBe(
      '76 Treffer; die Liste zeigt ihre Verbindungen auf dem Schritt',
    );
    expect(count()).toBeLessThanOrEqual(60);
    // without the search seven of its processes, then „und n weitere“; its rows fill the page again
    await user.clear(screen.getByTestId('network-search'));
    await waitFor(() =>
      expect(
        within(screen.getByTestId('network-step-processes')).getAllByRole('button'),
      ).toHaveLength(7),
    );
    expect(screen.getByTestId('network-step-more').textContent).toBe(
      'und 39 weitere; „Prozess suchen …“ findet jeden.',
    );
    expect(within(list).getAllByTestId('network-row')).toHaveLength(40);
    expect(within(list).getByTestId('network-list-more')).toBeTruthy();
    expect(count()).toBeLessThanOrEqual(60);
    // „Prozesse ohne Verbindung“ holds no process of the step: gone
    expect(within(list).queryByTestId('network-list-unconnected')).toBeNull();
    await user.click(screen.getByTestId('network-list-more'));
    await waitFor(() => expect(within(list).getAllByTestId('network-row')).toHaveLength(45));
    expect(router.state.location.search['shown']).toBe(80);
    await user.click(toggle);
    await user.click(screen.getAllByTestId('network-step-option')[0]!);
    await waitFor(() => expect(router.state.location.search['step']).toBeUndefined());
    // asked for, the section shows its first 20 and the link to „Offene Fragen“
    await user.click(within(list).getByTestId('network-list-unconnected-toggle'));
    const section = within(list).getByTestId('network-list-unconnected');
    expect(within(section).getAllByRole('listitem')).toHaveLength(20);
    expect(section.textContent).toContain('und 10 weitere; „Prozess suchen …“ findet jeden.');
    expect(
      searchOf(within(section).getByRole('link', { name: 'Offene Fragen' }).getAttribute('href')),
    ).toEqual({ kind: 'isolated-process' });
  }, 30_000);

  it('filters by „Status“ and „Art“, offering only the types present; Abgelehnt only in „Liste“', async () => {
    const { router, user } = setup('/projects/demo/network?view=list', {
      network: processNetwork([ORDER, KREDIT, RECHNUNG, BESTELL], [CALL, GENERIC, REJECTED]),
    });
    const list = await screen.findByTestId('network-list', {}, SLOW);
    const rowText = () =>
      within(list)
        .getAllByTestId('network-row')
        .map((r) => r.textContent);
    expect(rowText()).toHaveLength(2);
    await user.click(screen.getByTestId('network-type-chip'));
    const types = screen.getByTestId('network-type-chip-popover');
    expect(
      within(types)
        .getAllByRole('checkbox')
        .map((c) => c.closest('label')?.textContent),
    ).toEqual(['Aufruf', 'Nachricht', 'Auslöser']);
    await user.click(within(types).getByRole('checkbox', { name: 'Aufruf' }));
    await waitFor(() =>
      expect(router.state.location.search['types']).toBe('message,signal,trigger,manual,flow'),
    );
    expect(rowText()).toHaveLength(1);
    await user.keyboard('{Escape}');
    await user.click(screen.getByTestId('network-status-chip'));
    const statuses = screen.getByTestId('network-status-chip-popover');
    expect(statuses.textContent).toContain('Abgelehntnur in der Liste');
    await user.click(within(statuses).getByRole('checkbox', { name: /Abgelehnt/ }));
    await waitFor(() =>
      expect(router.state.location.search['status']).toBe('accepted,proposed,held,rejected'),
    );
    await user.keyboard('{Escape}');
    expect(screen.getByTestId('network-status-chip').textContent).toBe('Status (4)');
    expect(rowText()).toEqual([
      'BestellanforderungAuslöserOrder handlingAbgelehnt1Ende → –',
      'Order handlingNachrichtRechnungsstellungVorgeschlagen1Antwort senden → Antwort erhaltenAllgemeiner Name',
    ]);
  }, 30_000);

  it('says how many of the connections the filters show, and counts the top 5 by them', async () => {
    const { router } = setup('/projects/demo/network?status=accepted');
    await canvas();
    const aside = await panel();
    const counts = () => within(aside).getByTestId('network-counts').textContent;
    const top = () =>
      within(within(aside).getByTestId('network-top'))
        .getAllByRole('listitem')
        .map((li) => li.textContent);
    expect(counts()).toBe('6 Prozesse, 4 von 6 Verbindungen');
    expect(top()).toEqual([
      'Kreditprüfung · Pool „Nordwind Handel – Kreditmanagement“2',
      'Order handling2',
      'Parcel shipping2',
      'Bestellanforderung1',
      'Rechnungsstellung1',
    ]);
    await act(() => router.navigate({ to: '.', search: { types: 'call' } }));
    await waitFor(() => expect(counts()).toBe('6 Prozesse, 1 von 6 Verbindungen'));
    // „Liste“ also shows „Abgelehnt“, where it is chosen
    const status = 'accepted,proposed,held,rejected';
    await act(() => router.navigate({ to: '.', search: { view: 'list', status } }));
    await waitFor(() => expect(counts()).toBe('6 Prozesse, 7 Verbindungen'));
  }, 30_000);

  it('lists the connections in pages of 40 with their labels, then the processes without one', async () => {
    const many: NetworkNode[] = Array.from({ length: 46 }, (_, i) =>
      networkNode({
        ref: `m/p${String(i).padStart(2, '0')}#P`,
        name: `Prozess ${String(i).padStart(2, '0')}`,
      }),
    );
    const chain: NetworkEdge[] = many.slice(1).map((n, i) =>
      networkEdge({
        type: 'message',
        from: many[i]!.ref,
        to: n.ref,
        keys: [`Nachricht ${i}`],
        relations: [
          networkMember({
            id: `rel_01M${i}a`,
            fromLabel: `Senden ${i}`,
            toLabel: `Empfangen ${i}`,
          }),
          networkMember({ id: `rel_01M${i}b`, fromLabel: `Melden ${i}`, toLabel: `Hören ${i}` }),
          networkMember({ id: `rel_01M${i}c`, fromLabel: `Rufen ${i}`, toLabel: `Antworten ${i}` }),
        ],
      }),
    );
    const { router, user } = setup('/projects/demo/network?view=list', {
      network: processNetwork([...many, ALT], chain),
    });
    const list = await screen.findByTestId('network-list', {}, SLOW);
    expect(within(list).getByRole('table', { name: /^Verbindungen/ })).toBeTruthy();
    expect(
      within(list)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual(['Von', 'Art', 'Nach', 'Status', 'Anzahl']);
    const rows = within(list).getAllByTestId('network-row');
    expect(rows).toHaveLength(40);
    expect(rows[0]!.textContent).toBe(
      'Prozess 00NachrichtProzess 013 vorgeschlagen3Senden 0 → Empfangen 0 · Melden 0 → Hören 0 · +1',
    );
    const more = within(list).getByTestId('network-list-more');
    expect(more.textContent).toBe('Weitere 5 anzeigen (5 übrig)');
    await user.click(more);
    await waitFor(() => expect(router.state.location.search['shown']).toBe(80));
    expect(within(list).getAllByTestId('network-row')).toHaveLength(45);
    expect(within(list).queryByTestId('network-list-more')).toBeNull();
    // „Prozesse ohne Verbindung“: closed until asked for
    const alone = within(list).getByTestId('network-list-unconnected-toggle');
    expect(alone.textContent).toBe('Prozesse ohne Verbindung1');
    expect(alone.getAttribute('aria-expanded')).toBe('false');
    await user.click(alone);
    expect(within(list).getByTestId('network-list-unconnected').textContent).toContain(
      'Altes Verfahren',
    );
    // a row selects its edge
    await user.click(within(rows[2]!).getByRole('button'));
    await waitFor(() => expect(router.state.location.search['edge']).toBe(chain[2]!.key));
    expect(await screen.findByTestId('network-edge-summary')).toHaveProperty(
      'textContent',
      '3 Nachrichten von „Prozess 02“ an „Prozess 03“',
    );
  }, 30_000);

  it('a link out of the map carries its state, and the way back restores it (M5 §4.2)', async () => {
    const { router, user } = setup(
      `/projects/demo/network?view=list&status=accepted,proposed,held,rejected&q=ship&edge=${encodeURIComponent(SHIPPED.key)}`,
    );
    const view = await screen.findByTestId('network-edge', {}, SLOW);
    const [proposed] = within(view).getAllByTestId('network-member');
    const check = within(proposed!).getByTestId('network-member-review');
    // no process selected: the way back selects the edge's source, the edge stays selected
    expect(JSON.parse(searchOf(check.getAttribute('href'))['map']!)).toEqual({
      view: 'list',
      status: 'accepted,proposed,held,rejected',
      q: 'ship',
      edge: SHIPPED.key,
    });
    // the review screen's „Prozessnetz“ leads back to the map as it was
    await act(() =>
      router.navigate({ href: check.getAttribute('href')!.replace('http://localhost', '') }),
    );
    const back = await screen.findByTestId('review-back', {}, SLOW);
    expect(back.textContent).toBe('Prozessnetz');
    await user.click(back);
    await waitFor(() => expect(router.state.location.pathname).toBe('/projects/demo/network'));
    expect(router.state.location.search).toEqual({
      view: 'list',
      status: 'accepted,proposed,held,rejected',
      q: 'ship',
      edge: SHIPPED.key,
      process: SHIP.ref,
    });
    expect(await screen.findByTestId('network-edge', {}, SLOW)).toBeTruthy();
    expect(screen.getByTestId('network-list')).toBeTruthy();
  }, 30_000);

  it('shows a process with its model, pool, phase, neighbours by type and open ends', async () => {
    setup(`/projects/demo/network?process=${encodeURIComponent(ORDER.ref)}`);
    await canvas();
    const view = await screen.findByTestId('network-process');
    expect(within(view).getByTestId('network-process-name').textContent).toBe('Order handling');
    expect(view.textContent).toContain('Modell: Order handling');
    expect(view.textContent).toContain('Phase: Eingearbeitet');
    const open = within(view).getByTestId('network-open-model');
    expect(open.textContent).toBe('Im Modell öffnen');
    expect(pathOf(open.getAttribute('href'))).toBe('/projects/demo/models/vertrieb/order');
    expect(searchOf(open.getAttribute('href'))).toEqual({
      element: 'P_Order',
      from: 'network',
      process: ORDER.ref,
    });
    // what the drawing draws: live edges under the filters, no rejected-only edge
    expect(within(view).getByTestId('network-outgoing').textContent).toBe(
      'AufrufKreditprüfungAngenommenNachrichtRechnungsstellungVorgeschlagenIm ModellParcel shippingmodelliert',
    );
    expect(view.textContent).toContain('Ausgehend (3)');
    expect(within(view).getByTestId('network-incoming').textContent).toBe(
      'SignalRechnungsstellungVorgemerkt',
    );
    expect(view.textContent).toContain('Eingehend (1)');
    expect(within(view).getByTestId('network-process-open-ends').textContent).toBe(
      'Gesendet, nirgends empfangen2',
    );
    expect(within(view).getByTestId('network-focus').textContent).toBe('Nur Umfeld zeigen');
    // the legend beside the drawing here too: the focus view is the only drawing on a phone
    expect(within(view).getByTestId('network-legend-toggle')).toBeTruthy();
  }, 30_000);

  it('beside „Liste“ the process view shows Abgelehnt where it is chosen, as the table does', async () => {
    setup(
      `/projects/demo/network?view=list&status=accepted,proposed,held,rejected&process=${encodeURIComponent(ORDER.ref)}`,
    );
    const view = await screen.findByTestId('network-process', {}, SLOW);
    expect(within(view).getByTestId('network-incoming').textContent).toBe(
      'SignalRechnungsstellungVorgemerktAuslöserBestellanforderungAbgelehnt',
    );
    expect(view.textContent).toContain('Eingehend (2)');
    // „Liste“ names in words what the legend explains
    expect(within(view).queryByTestId('network-legend-toggle')).toBeNull();
  }, 30_000);

  it('counts only the relations the filters show in „Status“ and „Anzahl“', async () => {
    const mixed = networkEdge({
      type: 'call',
      from: ORDER.ref,
      to: KREDIT.ref,
      relations: [
        networkMember({
          id: 'rel_01MIXA',
          status: 'accepted',
          fromLabel: 'Bonität anfragen',
          toLabel: 'Bonitätsprüfung',
        }),
        networkMember({
          id: 'rel_01MIXR',
          status: 'rejected',
          fromLabel: 'Altprüfung starten',
          toLabel: 'Altprüfung',
        }),
      ],
    });
    const { user } = setup('/projects/demo/network?view=list', {
      network: processNetwork([ORDER, KREDIT], [mixed]),
    });
    const list = await screen.findByTestId('network-list', {}, SLOW);
    const row = () => within(list).getByTestId('network-row').textContent;
    // Abgelehnt off (Q1): the rejected relation is neither in „Status“ nor in „Anzahl“
    expect(row()).toBe(
      'Order handlingAufrufKreditprüfungAngenommen1Bonität anfragen → Bonitätsprüfung',
    );
    await user.click(screen.getByTestId('network-status-chip'));
    await user.click(
      within(screen.getByTestId('network-status-chip-popover')).getByRole('checkbox', {
        name: /Abgelehnt/,
      }),
    );
    await waitFor(() =>
      expect(row()).toBe(
        'Order handlingAufrufKreditprüfung1 angenommen · 1 abgelehnt2Bonität anfragen → Bonitätsprüfung · Altprüfung starten → Altprüfung',
      ),
    );
  }, 30_000);

  it('shows an edge with one row per relation, the agent’s question and „Allgemeiner Name“', async () => {
    const { user } = setup(
      `/projects/demo/network?process=${encodeURIComponent(SHIP.ref)}&edge=${encodeURIComponent(SHIPPED.key)}`,
    );
    await canvas();
    const view = await screen.findByTestId('network-edge');
    expect(within(view).getByTestId('network-edge-summary').textContent).toBe(
      '2 Nachrichten von „Parcel shipping“ an „Rechnungsstellung“',
    );
    const [proposed, accepted] = within(view).getAllByTestId('network-member');
    expect(proposed!.textContent).toContain('Shipment dispatched → Lieferung versendet');
    expect(proposed!.textContent).toContain('Grundlage: Gleicher Name · Konfidenz 82 %');
    const check = within(proposed!).getByTestId('network-member-review');
    expect(check.textContent).toBe('Prüfen');
    expect(pathOf(check.getAttribute('href'))).toBe('/projects/demo/review/rel_01SHIP1');
    // the way back: the map's process and the rest of its state (here the edge)
    const map = JSON.stringify({ edge: SHIPPED.key });
    expect(searchOf(check.getAttribute('href'))).toEqual({
      from: 'network',
      process: SHIP.ref,
      map,
    });
    expect(within(accepted!).getByTestId('network-member-review').textContent).toBe('Ansehen');
    const inModel = within(proposed!).getByTestId('network-member-model');
    expect(pathOf(inModel.getAttribute('href'))).toBe('/projects/demo/models/logistik/versand');
    expect(searchOf(inModel.getAttribute('href'))).toEqual({
      relation: 'rel_01SHIP1',
      from: 'network',
      process: SHIP.ref,
      map,
    });
    expect((await within(proposed!).findByTestId('network-question')).textContent).toBe(
      'Frage des Agenten: Meint „Shipment dispatched“ die Lieferung?',
    );
    expect(within(view).queryByTestId('network-generic')).toBeNull();
    expect(view.textContent).toContain('Entscheiden kannst du in der Prüfung; das Netz zeigt nur.');
    // back to the process, then the generic message
    await user.click(within(view).getByRole('button', { name: 'Zurück zu „Parcel shipping“' }));
    expect(await screen.findByTestId('network-process')).toBeTruthy();
  }, 30_000);

  it('says on a connection that the filters hide its line, not that the drawing never shows it', async () => {
    const said = () => screen.queryByTestId('network-edge-hidden')?.textContent;
    const { router, user } = setup(
      `/projects/demo/network?edge=${encodeURIComponent(GENERIC.key)}&status=accepted`,
    );
    await screen.findByTestId('network-edge', {}, SLOW);
    await waitFor(() =>
      expect(said()).toBe('In der Zeichnung blenden die Filter diese Verbindung aus.'),
    );
    const go = (search: object) =>
      act(() => router.navigate({ to: '.', search: (prev: object) => ({ ...prev, ...search }) }));
    await go({ status: undefined });
    await waitFor(() => expect(said()).toBeUndefined());
    // an in-model flow has no status: „Art“ hides it
    await go({ edge: FLOW.key, types: 'call' });
    await waitFor(() => expect(said()).toBeTruthy());
    // beside „Liste“ nothing is drawn
    await user.click(screen.getByTestId('network-view-list'));
    await screen.findByTestId('network-list');
    expect(said()).toBeUndefined();
    // only rejected relations: no filter shows such a line
    await go({ edge: REJECTED.key, view: undefined, types: undefined, status: 'rejected' });
    await canvas();
    expect(said()).toBeUndefined();
  }, 30_000);

  it('leads on from an edge to either process by its name: the heading of another, its own row back', async () => {
    const at = { process: SHIP.ref, edge: SHIPPED.key };
    const { router, user } = setup(`/projects/demo/network?${new URLSearchParams(at)}`);
    await canvas();
    const names = async () =>
      within(await screen.findByTestId('network-edge-summary')).getAllByRole('button');
    expect((await names()).map((b) => b.textContent)).toEqual([
      '„Parcel shipping“',
      '„Rechnungsstellung“',
    ]);
    (await names())[1]!.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(router.state.location.search).toEqual({ process: RECHNUNG.ref }));
    // on to the other process: its heading, not the row that leads straight back
    const name = await screen.findByTestId('network-process-name');
    expect(name.textContent).toBe('Rechnungsstellung');
    await waitFor(() => expect(document.activeElement).toBe(name));
    // back to the process the edge was opened from: the edge's row there
    await user.click(
      within(screen.getByTestId('network-incoming')).getByRole('button', {
        name: 'Parcel shipping',
      }),
    );
    (await names())[1]!.focus();
    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(document.activeElement?.getAttribute('data-focus-key')).toBe(SHIPPED.key),
    );
  }, 30_000);

  it('flags a member with a generic name, from the edge’s one message name and its labels', async () => {
    setup(`/projects/demo/network?edge=${encodeURIComponent(GENERIC.key)}`);
    const view = await screen.findByTestId('network-edge', {}, SLOW);
    expect(within(view).getByTestId('network-generic').textContent).toBe('Allgemeiner Name');
    expect(within(view).getByRole('button', { name: 'Zur Übersicht' })).toBeTruthy();
  }, 30_000);

  it('loads the members of an edge past MAX_NETWORK_MEMBERS through ?focus= of its source', async () => {
    const bare = { ...SHIPPED, relations: [] };
    const { calls } = setup(`/projects/demo/network?edge=${encodeURIComponent(SHIPPED.key)}`, {
      network: processNetwork(NODES, [CALL, bare, GENERIC, SIGNAL, MANUAL, FLOW]),
      focus: (ref) => focusOf(NETWORK, ref),
    });
    const view = await screen.findByTestId('network-edge', {}, SLOW);
    await waitFor(() => expect(within(view).getAllByTestId('network-member')).toHaveLength(2));
    expect(networkCalls(calls).map((c) => new URLSearchParams(c.search).get('focus'))).toEqual([
      null,
      SHIP.ref,
    ]);
  }, 30_000);

  it('shows the processes without a connection on request („Mehr“)', async () => {
    const { router, user } = setup('/projects/demo/network');
    expect((await canvas()).dataset['unconnected']).toBe('false');
    await user.click(screen.getByTestId('network-more'));
    const item = screen.getByRole('menuitemcheckbox', { name: 'Prozesse ohne Verbindung zeigen' });
    expect(item.getAttribute('aria-checked')).toBe('false');
    await user.click(item);
    await waitFor(() => expect(router.state.location.search).toEqual({ unconnected: 1 }));
    expect(screen.getByTestId('network-canvas').dataset['unconnected']).toBe('true');
    // beside „Liste“ the strip is not drawn: the menu offers only „Link kopieren“
    await user.click(screen.getByTestId('network-view-list'));
    await screen.findByTestId('network-list');
    await user.click(screen.getByTestId('network-more'));
    expect(screen.queryByTestId('network-show-unconnected')).toBeNull();
    expect(screen.getByTestId('network-copy-link')).toBeTruthy();
  }, 30_000);

  it('offers „Prozesse ohne Verbindung zeigen“ only where some process has none', async () => {
    const { user } = setup('/projects/demo/network', {
      network: processNetwork([ORDER, KREDIT], [CALL]),
    });
    await canvas();
    await user.click(screen.getByTestId('network-more'));
    expect(screen.getByTestId('network-copy-link')).toBeTruthy();
    expect(screen.queryByTestId('network-show-unconnected')).toBeNull();
  }, 30_000);

  it('opens the focus view on request and goes back to the whole network', async () => {
    const { calls, router, user } = setup(
      `/projects/demo/network?process=${encodeURIComponent(KREDIT.ref)}`,
    );
    await canvas();
    await user.click(await screen.findByTestId('network-focus'));
    await waitFor(() => expect(screen.getByTestId('network-canvas').dataset['view']).toBe('focus'));
    expect(screen.getByTestId('network-canvas').dataset['process']).toBe(KREDIT.ref);
    expect(networkCalls(calls).map((c) => new URLSearchParams(c.search).get('focus'))).toEqual([
      null,
      KREDIT.ref,
    ]);
    expect(router.state.location.search['focus']).toBe(1);
    // beside the panel's process view its „Ganzes Netz“ is the one: no floating button
    expect(screen.queryByTestId('network-whole-floating')).toBeNull();
    expect(screen.getByTestId('network-whole').textContent).toBe('Ganzes Netz');
    // with an edge in the panel the drawing offers it
    await user.click(within(screen.getByTestId('network-incoming')).getAllByRole('button')[0]!);
    await user.click(await screen.findByTestId('network-whole-floating'));
    await waitFor(() =>
      expect(screen.getByTestId('network-canvas').dataset['view']).toBe('overview'),
    );
  }, 30_000);

  it('keeps the keyboard in the panel: the new view’s heading, Esc back to the row it left', async () => {
    const { router, user } = setup('/projects/demo/network');
    await canvas();
    const aside = await panel();
    const order = within(within(aside).getByTestId('network-top')).getByRole('button', {
      name: 'Order handling',
    });
    order.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(router.state.location.search['process']).toBe(ORDER.ref));
    // the row went with the overview: the process view's heading has the focus
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByTestId('network-process-name')),
    );
    // an edge, its heading; back to the process, the edge's row
    const row = within(screen.getByTestId('network-outgoing')).getByRole('button', {
      name: 'Kreditprüfung',
    });
    row.focus();
    await user.keyboard('{Enter}');
    const edgeView = await screen.findByTestId('network-edge');
    await waitFor(() =>
      expect(document.activeElement).toBe(within(edgeView).getByRole('heading', { level: 2 })),
    );
    await user.keyboard('{Escape}');
    await waitFor(() => expect(router.state.location.search['edge']).toBeUndefined());
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(screen.getByTestId('network-outgoing')).getByRole('button', {
          name: 'Kreditprüfung',
        }),
      ),
    );
    // „Zur Übersicht“ (Esc) back to the overview, the process's row
    const back = within(screen.getByTestId('network-process')).getByTestId('network-back');
    expect(back.textContent).toBe('Zur ÜbersichtEsc');
    expect(back.getAttribute('aria-keyshortcuts')).toBe('Escape');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(router.state.location.search['process']).toBeUndefined());
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(within(aside).getByTestId('network-top')).getByRole('button', {
          name: 'Order handling',
        }),
      ),
    );
  }, 30_000);

  it('drops a process from the link that is gone, with a note', async () => {
    const { router } = setup('/projects/demo/network?process=gone%2Fmodel%23P');
    await canvas();
    await waitFor(() => expect(router.state.location.search['process']).toBeUndefined());
    expect(getToasts().map((t) => t.title)).toContain('1 Prozess aus dem Link gibt es nicht mehr.');
  }, 30_000);

  it.each([
    ['process', (neu: string) => ({ process: neu }), 'network-process'],
    ['edge', (_: string, key: string) => ({ edge: key }), 'network-edge'],
    ['path’s target', (neu: string) => ({ process: KREDIT.ref, to: neu }), 'network-paths-view'],
  ])(
    'a cached overview without the link’s %s waits for the fresh answer, which has it',
    async (_, search, view) => {
      // the tab cached the map before the process came elsewhere (S6's reviews, as for a step)
      const NEU = networkNode({ ref: 'neu/prozess#P_Neu', name: 'Neuer Prozess' });
      const LINK = networkEdge({ type: 'call', from: NEU.ref, to: ORDER.ref, keys: ['P_Order'] });
      const fresh = processNetwork([...NODES, NEU], [...EDGES, LINK]);
      const asked = search(NEU.ref, LINK.key);
      let answer: (response: Response) => void = () => undefined;
      const { router } = setup(`/projects/demo/network?${new URLSearchParams(asked).toString()}`, {
        seed: (client) =>
          client.setQueryData(networkQuery('demo', null).queryKey, {
            etag: null,
            answer: NETWORK,
          }),
        routes: {
          [`GET ${BASE}`]: (call) =>
            new URLSearchParams(call.search).has('focus')
              ? json(focusOf(fresh, new URLSearchParams(call.search).get('focus')!))
              : new Promise<Response>((resolve) => {
                  answer = resolve;
                }),
          [`GET ${PATHS_URL}`]: () =>
            json({ ...PATHS, from: { ref: KREDIT.ref, name: 'Kreditprüfung' }, to: NEU }),
        },
      });
      await canvas();
      const gone = [
        '1 Prozess aus dem Link gibt es nicht mehr.',
        '1 Verbindung aus dem Link gibt es nicht mehr.',
      ];
      expect(router.state.location.search).toMatchObject(asked);
      expect(getToasts().map((t) => t.title)).not.toEqual(expect.arrayContaining([gone[0]]));
      answer(json(fresh));
      expect(await screen.findByTestId(view, {}, SLOW)).toBeTruthy();
      expect(router.state.location.search).toMatchObject(asked);
      for (const text of gone) expect(getToasts().map((t) => t.title)).not.toContain(text);
    },
    30_000,
  );

  it.each([
    // JSON to the router: a number, a boolean, a list
    ['q=2019', {}],
    ['q=true&types=1&view=list', { view: 'list' }],
    [`status=${encodeURIComponent('["accepted"]')}&edge=5&shown=7`, {}],
    ['process=12&focus=1&bogus=1', {}],
    // a step (S6) is the element id of one, never a number, a list or an object; `from` goes along
    ['step=12&from=step', {}],
    [`step=${encodeURIComponent('["s-1"]')}&from=1&view=list`, { view: 'list' }],
    // a depth past the limit is the default, not a process that is gone
    [
      `process=${encodeURIComponent(KREDIT.ref)}&impact=dependents&depth=99`,
      { process: KREDIT.ref, impact: 'dependents' },
    ],
  ])(
    'a hand-edited link: ?%s shows the map without what it cannot read',
    async (query, kept) => {
      const { router, calls } = setup(`/projects/demo/network?${query}`, {
        routes: { [`GET ${IMPACT}`]: () => json(IMPACT_KREDIT) },
      });
      expect(await panel()).toBeTruthy();
      if ('impact' in kept)
        expect(await screen.findAllByTestId('network-impact-row')).toHaveLength(3);
      expect(router.state.location.search).toEqual(kept);
      expect(screen.getByTestId('network-page').dataset['view']).toBe(
        'view' in kept ? 'list' : 'net',
      );
      expect(getToasts()).toEqual([]);
      expect(calls.filter((c) => c.path === IMPACT).map((c) => queryOf(c)['depth'])).toEqual(
        'impact' in kept ? ['3'] : [],
      );
    },
    30_000,
  );

  it('copies the link: the view is its URL', async () => {
    // user-event's clipboard stands in for the browser's
    const { user } = setup('/projects/demo/network?q=kredit&view=list');
    await screen.findByTestId('network-list', {}, SLOW);
    await user.click(screen.getByTestId('network-more'));
    await user.click(screen.getByRole('menuitem', { name: 'Link kopieren' }));
    await waitFor(() => expect(getToasts().map((t) => t.title)).toContain('Link kopiert'));
    expect(await navigator.clipboard.readText()).toBe(
      `${window.location.origin}/projects/demo/network?q=kredit&view=list`,
    );
  }, 30_000);
});

describe('the map’s states (M5 §4.9)', () => {
  /** A chain of `n` processes with `n − 1` message edges. */
  function chainOf(n: number) {
    const nodes = Array.from({ length: n }, (_, i) =>
      networkNode({ ref: `m/q${String(i).padStart(3, '0')}#P`, name: `Ablauf ${i}` }),
    );
    const edges = nodes.slice(1).map((node, i) =>
      networkEdge({
        type: 'message',
        from: nodes[i]!.ref,
        to: node.ref,
        relations: [networkMember({ id: `rel_01Q${i}` })],
      }),
    );
    return { nodes, edges };
  }

  it('says „Netz wird angeordnet …“ from the request on', async () => {
    let answer: (r: Response) => void = () => undefined;
    setup('/projects/demo/network', {
      routes: { [`GET ${BASE}`]: () => new Promise<Response>((resolve) => (answer = resolve)) },
    });
    expect((await screen.findByTestId('network-loading', {}, SLOW)).textContent).toBe(
      'Netz wird angeordnet …',
    );
    answer(json(NETWORK));
    await canvas();
    await waitFor(() => expect(screen.queryByTestId('network-loading')).toBeNull());
  }, 30_000);

  it('says so when there is no connection yet', async () => {
    setup('/projects/demo/network', { network: processNetwork([ALT], []) });
    expect((await screen.findByTestId('network-empty', {}, SLOW)).textContent).toBe(
      'Noch keine Verbindungen zwischen Prozessen. Sobald Relationen gelten oder vorgeschlagen sind, siehst du sie hier.',
    );
    expect(screen.queryByTestId('network-canvas')).toBeNull();
    // its processes are still listed, searched and counted
    expect((await panel()).textContent).toContain('1 Prozess');
    expect(screen.queryByRole('link', { name: 'Modelle hochladen' })).toBeNull();
  }, 30_000);

  it.each([
    ['an owner', { role: 'owner' as const }, true],
    ['a viewer', { role: 'viewer' as const }, false],
  ])(
    'tells %s before the first process, without a panel or filters',
    async (_, who, uploads) => {
      setup('/projects/demo/network', { ...who, network: processNetwork([], []) });
      const card = await screen.findByTestId('network-empty', {}, SLOW);
      expect(within(card).getByText(/^Noch/).textContent).toBe(
        'Noch keine Prozesse. Sobald Modelle hochgeladen sind, siehst du hier, wie sie zusammenhängen.',
      );
      const upload = within(card).queryByRole('link', { name: 'Modelle hochladen' });
      expect(upload?.getAttribute('href') ?? null).toBe(uploads ? '/projects/demo/upload' : null);
      expect(screen.queryByTestId('network-panel')).toBeNull();
      const header = within(screen.getByTestId('network-header'));
      expect(header.getAllByRole('link').map((l) => l.textContent)).toEqual(['Demo']);
      expect(header.queryAllByRole('button')).toEqual([]);
    },
    30_000,
  );

  it('above the overview cap: no drawing, the focus view of a process found', async () => {
    const { nodes, edges } = chainOf(50);
    const { calls, user } = setup('/projects/demo/network', {
      network: processNetwork(nodes, edges),
    });
    expect((await screen.findByTestId('network-too-big', {}, SLOW)).textContent).toBe(
      'Das Netz ist zu groß für die Gesamtansicht. Such einen Prozess, dann zeigen wir sein Umfeld.',
    );
    expect(screen.queryByTestId('network-canvas')).toBeNull();
    expect(screen.queryByText('Die Suche sieht die ersten 2.000 Prozesse.')).toBeNull();
    const box = within(await panel()).getByRole('searchbox', { name: 'Prozess suchen' });
    await user.type(box, 'ablauf 42{Enter}');
    const drawing = await canvas();
    expect(drawing.dataset['view']).toBe('focus');
    expect(drawing.dataset['process']).toBe(nodes[42]!.ref);
    expect(networkCalls(calls).at(-1)!.search).toBe(`?focus=${encodeURIComponent(nodes[42]!.ref)}`);
    expect(screen.queryByTestId('network-too-big')).toBeNull();
    // the whole network cannot be drawn, so it is not offered
    expect(screen.queryByTestId('network-whole-floating')).toBeNull();
  }, 30_000);

  it('past MAX_NETWORK_PROCESSES: the same, and the search sees the first 2,000', async () => {
    const { nodes, edges } = chainOf(12);
    const first = processNetwork(nodes, [], {
      size: { ...processNetwork(nodes, edges).size, processes: 2400, edges: 3000 },
      tooLarge: { models: 1200, relations: 9000, processes: 2400, edges: 3000 },
    });
    const { user } = setup('/projects/demo/network', {
      network: first,
      focus: (ref) => focusOf(processNetwork(nodes, edges), ref),
    });
    await screen.findByTestId('network-too-big', {}, SLOW);
    const aside = await panel();
    expect(aside.textContent).toContain('Die Suche sieht die ersten 2.000 Prozesse.');
    expect(within(aside).getByTestId('network-counts').textContent).toBe(
      '2.400 Prozesse, 3.000 Verbindungen',
    );
    // the overview carries no edge here: the work link counts from the project summary
    expect((await within(aside).findByTestId('network-review-link')).textContent).toBe(
      'Vorschläge prüfen (3)',
    );
    await user.type(
      within(aside).getByRole('searchbox', { name: 'Prozess suchen' }),
      'ablauf 3{Enter}',
    );
    const drawing = await canvas();
    expect(drawing.dataset['view']).toBe('focus');
    expect(drawing.dataset['process']).toBe(nodes[3]!.ref);
    // the panel knows the focus answer's edges
    expect((await screen.findByTestId('network-process')).textContent).toContain('Ausgehend (1)');
    // „Art“: which types the whole network holds is unknown past the bound, so it offers each
    await user.click(screen.getByTestId('network-type-chip'));
    expect(
      within(screen.getByTestId('network-type-chip-popover'))
        .getAllByRole('checkbox')
        .map((c) => c.closest('label')?.textContent),
    ).toEqual(['Aufruf', 'Nachricht', 'Signal', 'Auslöser', 'Manuell', 'Im Modell']);
  }, 30_000);

  it('a ?focus= request that fails says so where the focus view would be', async () => {
    setup(`/projects/demo/network?process=${encodeURIComponent(ORDER.ref)}&focus=1`, {
      routes: {
        [`GET ${BASE}`]: (call) =>
          new URLSearchParams(call.search).has('focus')
            ? json({ title: 'Internal Server Error', status: 500, code: 'internal' }, 500)
            : json(NETWORK),
      },
    });
    const card = await screen.findByTestId('network-focus-error', {}, SLOW);
    expect(card.textContent).toContain('Umfeld konnte nicht geladen werden');
    expect(screen.queryByTestId('network-loading')).toBeNull();
    expect(screen.queryByTestId('network-canvas')).toBeNull();
    // the panel still shows the process
    expect((await screen.findByTestId('network-process-name')).textContent).toBe('Order handling');
  }, 30_000);

  it('past MAX_NETWORK_PROCESSES a link to no process ref (422) is dropped like a gone one', async () => {
    const { nodes, edges } = chainOf(12);
    const first = processNetwork(nodes, [], {
      size: { ...processNetwork(nodes, edges).size, processes: 2400, edges: 3000 },
      tooLarge: { models: 1200, relations: 9000, processes: 2400, edges: 3000 },
    });
    const { router } = setup('/projects/demo/network?process=not%20a%20ref', {
      network: first,
      routes: {
        [`GET ${BASE}`]: (call) =>
          new URLSearchParams(call.search).has('focus')
            ? json(
                {
                  type: 'urn:analyzr:problem:validation',
                  title: 'Unprocessable Content',
                  status: 422,
                  code: 'validation',
                },
                422,
              )
            : json(first),
      },
    });
    await waitFor(() => expect(router.state.location.search['process']).toBeUndefined(), SLOW);
    expect(getToasts().map((t) => t.title)).toContain('1 Prozess aus dem Link gibt es nicht mehr.');
    expect(await screen.findByTestId('network-too-big')).toBeTruthy();
  }, 30_000);

  it('past a read bound: the totals, no search and no focus view', async () => {
    setup('/projects/demo/network', {
      network: { projectId: 'prj_01DEMO', seq: 7, tooLarge: { models: 5200, relations: 61000 } },
    });
    const card = await screen.findByTestId('network-read-too-large', {}, SLOW);
    expect(card.textContent).toContain(
      'Das Netz ist zu groß für diese Version: 5.200 Modelle, 61.000 Relationen.',
    );
    expect(within(card).getByRole('link', { name: 'Übersicht' }).getAttribute('href')).toBe(
      '/projects/demo',
    );
    expect(within(card).getByRole('link', { name: 'Relationen' }).getAttribute('href')).toBe(
      '/projects/demo/relations',
    );
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.queryByTestId('network-panel')).toBeNull();
    expect(screen.queryByTestId('network-status-chip')).toBeNull();
  }, 30_000);

  it('an overview that fits only below 0.3: too wide for the window, with the way to „Liste“', async () => {
    net.outcome = 'too-wide';
    const { router, user } = setup('/projects/demo/network');
    const card = await screen.findByTestId('network-too-big', {}, SLOW);
    expect(card.querySelector('p')?.textContent).toBe(
      'Das ganze Netz passt nicht in dieses Fenster. Mach es größer, such einen Prozess, wähl einen Bereich oder nimm die Liste.',
    );
    await waitFor(() => expect(screen.queryByTestId('network-canvas')).toBeNull());
    await user.click(within(card).getByRole('button', { name: 'Liste zeigen' }));
    await waitFor(() => expect(router.state.location.search).toEqual({ view: 'list' }));
    expect(screen.getByTestId('network-page').dataset['view']).toBe('list');
    expect(screen.queryByTestId('network-too-big')).toBeNull();
  }, 30_000);

  /**
   * A resize observer the test drives for the drawing's area: `sized(area)` gives the area a size
   * read from `size` and returns `resize()`, which calls the area's observers.
   */
  function drivenResizes(size: { width: number; height: number }) {
    const observers: { cb: ResizeObserverCallback; el: Element | null }[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        private entry: { cb: ResizeObserverCallback; el: Element | null };
        constructor(cb: ResizeObserverCallback) {
          this.entry = { cb, el: null };
          observers.push(this.entry);
        }
        observe(el: Element) {
          this.entry.el = el;
        }
        unobserve() {}
        disconnect() {}
      },
    );
    return (area: HTMLElement) => {
      Object.defineProperty(area, 'clientWidth', { configurable: true, get: () => size.width });
      Object.defineProperty(area, 'clientHeight', { configurable: true, get: () => size.height });
      return () =>
        act(() => {
          for (const o of observers) if (o.el === area) o.cb([], {} as ResizeObserver);
        });
    };
  }

  it('decides the fit again on a resize: a widened window draws, a narrowed one shows the card', async () => {
    const size = { width: 700, height: 800 };
    const sized = drivenResizes(size);
    net.outcome = 'too-wide';
    setup('/projects/demo/network');
    expect(await screen.findByTestId('network-too-big', {}, SLOW)).toBeTruthy();
    const resize = sized(screen.getByTestId('network-area'));
    resize();
    // wider: the overview is tried again (from the layout cache) and fits there
    net.outcome = 'fits';
    size.width = 1400;
    resize();
    const drawing = await canvas();
    expect(drawing.dataset['view']).toBe('overview');
    await waitFor(() => expect(screen.queryByTestId('network-too-big')).toBeNull());
    // narrower again: the canvas reports that it fits only below 0.3, and the card returns
    act(() =>
      net.props!.onLaidOut({ kind: 'overview', width: 2264, height: 911, scale: 0.2, fits: false }),
    );
    expect(await screen.findByTestId('network-too-big')).toBeTruthy();
    expect(screen.queryByTestId('network-canvas')).toBeNull();
  }, 30_000);

  it('tries a too wide overview again when its area had grown before the page looked at it', async () => {
    // the sheet closed between the canvas' report and the first look: nothing grows after that
    const size = { width: 1400, height: 800 };
    const sized = drivenResizes(size);
    net.outcome = 'too-wide';
    setup('/projects/demo/network');
    expect(await screen.findByTestId('network-too-big', {}, SLOW)).toBeTruthy();
    net.outcome = 'fits';
    sized(screen.getByTestId('network-area'))();
    expect((await canvas()).dataset['view']).toBe('overview');
    await waitFor(() => expect(screen.queryByTestId('network-too-big')).toBeNull());
  }, 30_000);

  it('keeps a process’s focus view while a widened window is still too narrow for the overview', async () => {
    // the event-253 overview (2,264 × 911 px) fits at 0.3 only from a canvas about 760 px wide
    const size = { width: 520, height: 800 };
    const sized = drivenResizes(size);
    net.outcome = 'too-wide';
    net.size = { width: 2264, height: 911 };
    setup(`/projects/demo/network?process=${encodeURIComponent(KREDIT.ref)}`);
    await waitFor(
      () => expect(screen.getByTestId('network-canvas').dataset['view']).toBe('focus'),
      SLOW,
    );
    const resize = sized(screen.getByTestId('network-area'));
    resize();
    // wider, still too narrow: past the 200 ms the page checks the cached layout's size on the
    // new area and keeps the focus view, so the canvas is never handed the overview
    net.views = ['focus'];
    size.width = 700;
    resize();
    await act(() => new Promise((resolve) => setTimeout(resolve, 500)));
    expect(net.views).toEqual(['focus']);
    expect(screen.getByTestId('network-canvas').dataset['view']).toBe('focus');
    // wide enough: the overview from the layout cache, drawn
    net.outcome = 'fits';
    size.width = 900;
    resize();
    await waitFor(() =>
      expect(screen.getByTestId('network-canvas').dataset['view']).toBe('overview'),
    );
    expect(net.views).toEqual(['focus', 'overview']);
    expect(screen.getByTestId('network-canvas').dataset['selection']).toBe(KREDIT.ref);
  }, 30_000);

  it('a layout that fails: the danger toast and „Liste“', async () => {
    net.outcome = 'fails';
    setup('/projects/demo/network');
    const notice = await screen.findByTestId('network-failed', {}, SLOW);
    expect(notice.textContent).toBe(
      'Das Netz ließ sich nicht anordnen. Die Liste zeigt dieselben Verbindungen.',
    );
    expect(screen.getByTestId('network-page').dataset['view']).toBe('list');
    expect(
      getToasts()
        .filter((t) => t.tone === 'danger')
        .map((t) => t.title),
    ).toEqual(['Das Netz ließ sich nicht anordnen']);
    expect(screen.getByTestId('network-view-net')).toHaveProperty('disabled', true);
    expect(within(screen.getByTestId('network-list')).getAllByTestId('network-row')).toHaveLength(
      6,
    );
  }, 30_000);

  it('past the layout budget: terminateWorker(), the toast and „Liste“', async () => {
    net.outcome = 'hangs';
    // fake timers that still run with the clock, so the page's requests and waits go on
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
    setup('/projects/demo/network');
    await canvas();
    expect(screen.getByTestId('network-loading')).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(NETWORK_LAYOUT_BUDGET_MS - 1_000));
    expect(net.calls).toEqual([]);
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(net.calls).toEqual(['terminateWorker']);
    vi.useRealTimers();
    expect(await screen.findByTestId('network-failed')).toBeTruthy();
    expect(getToasts().find((t) => t.tone === 'danger')?.description).toBe(
      'Die Anordnung dauerte länger als 10 Sekunden und wurde abgebrochen. Die Liste zeigt dieselben Verbindungen.',
    );
  }, 30_000);

  it('stops the layout when the route unmounts', async () => {
    net.outcome = 'hangs';
    const { router } = setup('/projects/demo/network');
    await canvas();
    await act(() => router.navigate({ to: '/projects/$project', params: { project: 'demo' } }));
    await waitFor(() => expect(screen.queryByTestId('network-page')).toBeNull());
    expect(net.calls).toEqual(['terminateWorker']);
  }, 30_000);
});

describe('the map on a phone (M5 §4.7)', () => {
  const wide = Object.getOwnPropertyDescriptor(window, 'matchMedia')!;
  afterEach(() => {
    Object.defineProperty(window, 'matchMedia', wide);
  });
  const phone = () =>
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: (query: string) =>
        ({
          matches: false,
          media: query,
          addEventListener: () => undefined,
          removeEventListener: () => undefined,
        }) as unknown as MediaQueryList,
    });

  it('opens in „Liste“ with the search on top; a process opens its focus view, the sheet collapsed', async () => {
    phone();
    const { router, user } = setup('/projects/demo/network');
    const top = await screen.findByTestId('network-phone-search', {}, SLOW);
    expect(screen.getByTestId('network-page').dataset['view']).toBe('list');
    expect(screen.queryByTestId('network-canvas')).toBeNull();
    // stacked rows, not the table's five columns (P8): „Von → Nach“, then „Art · Status · n×“
    const list = screen.getByTestId('network-list');
    expect(within(list).queryByRole('table')).toBeNull();
    expect(within(list).getByRole('list', { name: /^Verbindungen/ })).toBeTruthy();
    const first = within(list).getAllByTestId('network-row')[0]!;
    expect(within(first).getAllByRole('button')).toHaveLength(1);
    expect(first.textContent).toBe(
      'Bestellanforderung → KreditprüfungManuell · Angenommen · 1×– → –',
    );
    // the header's one chip is „Netz | Liste“
    expect(
      within(screen.getByTestId('network-header')).queryByTestId('network-status-chip'),
    ).toBeNull();
    await user.type(
      within(top).getByRole('searchbox', { name: 'Prozess suchen' }),
      'kredit{Enter}',
    );
    const drawing = await canvas();
    expect(drawing.dataset['view']).toBe('focus');
    expect(drawing.dataset['viewport']).toBe('phone');
    expect(router.state.location.search).toEqual({ q: 'kredit', process: KREDIT.ref, focus: 1 });
    expect(screen.getByTestId('network-panel').dataset['sheet']).toBe('collapsed');
    expect(screen.getByTestId('panel-handle').textContent).toBe('Kreditprüfung');
    // „Ganzes Netz“ on request
    await user.click(screen.getByTestId('network-whole-floating'));
    await waitFor(() =>
      expect(screen.getByTestId('network-canvas').dataset['view']).toBe('overview'),
    );
    expect(router.state.location.search['view']).toBe('net');
  }, 30_000);

  it('before the first process it says so instead of an empty „Liste“, without a sheet', async () => {
    phone();
    setup('/projects/demo/network', { network: processNetwork([], []) });
    const card = await screen.findByTestId('network-empty', {}, SLOW);
    expect(card.textContent).toContain('Noch keine Prozesse.');
    expect(within(card).getByRole('link', { name: 'Modelle hochladen' })).toBeTruthy();
    expect(screen.queryByTestId('network-list')).toBeNull();
    expect(screen.queryByTestId('network-panel')).toBeNull();
  }, 30_000);

  it('lists the hits above „Liste“, folded while the sheet is expanded; the sheet says the counts', async () => {
    phone();
    const { router, user } = setup('/projects/demo/network?status=accepted');
    const top = await screen.findByTestId('network-phone-search', {}, SLOW);
    const handle = screen.getByTestId('panel-handle');
    expect(handle.textContent).toBe('6 Prozesse, 4 von 6 Verbindungen');
    await user.type(within(top).getByRole('searchbox', { name: 'Prozess suchen' }), 'finanzen');
    const hits = await within(top).findByTestId('network-hits');
    expect(
      within(hits)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([
      'Kreditprüfung · Pool „Nordwind Handel – Kreditmanagement“Kurzname „finanzen/kreditpruefung“',
      'RechnungsstellungKurzname „finanzen/rechnung“',
    ]);
    await user.click(handle);
    await waitFor(() => expect(within(top).queryByTestId('network-hits')).toBeNull());
    await user.click(handle);
    // every hit is one tap away, not only the first
    await user.click(
      within(await within(top).findByTestId('network-hits')).getByText('Rechnungsstellung'),
    );
    await waitFor(() => expect(router.state.location.search['process']).toBe(RECHNUNG.ref));
  }, 30_000);

  it('„Ganzes Netz“ where the overview fits only below 0.3: the focus view again, with a note', async () => {
    phone();
    net.outcome = 'too-wide';
    const { router, user } = setup('/projects/demo/network');
    const top = await screen.findByTestId('network-phone-search', {}, SLOW);
    await user.type(
      within(top).getByRole('searchbox', { name: 'Prozess suchen' }),
      'kredit{Enter}',
    );
    expect((await canvas()).dataset['view']).toBe('focus');
    await user.click(screen.getByTestId('network-whole-floating'));
    // ELK lays the overview out, which is too wide here: the process stays, its focus view again
    await waitFor(() =>
      expect(getToasts().map((t) => t.title)).toContain(
        'Das ganze Netz passt nicht auf diesen Bildschirm.',
      ),
    );
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ q: 'kredit', process: KREDIT.ref, focus: 1 }),
    );
    const drawing = await canvas();
    expect(drawing.dataset['view']).toBe('focus');
    expect(drawing.dataset['process']).toBe(KREDIT.ref);
    expect(screen.queryByTestId('network-too-big')).toBeNull();
    expect(screen.getByTestId('panel-handle').textContent).toBe('Kreditprüfung');
    // the whole network is no longer offered
    expect(screen.queryByTestId('network-whole-floating')).toBeNull();
  }, 30_000);

  it('the focus view on a phone marks the analysis as far as its processes reach (S5)', async () => {
    phone();
    setup(
      `/projects/demo/network?process=${encodeURIComponent(KREDIT.ref)}&focus=1&impact=dependents`,
      { routes: { [`GET ${BASE}/impact`]: () => json(IMPACT_KREDIT) } },
    );
    const drawing = await canvas();
    await waitFor(() => expect(drawing.dataset['analysis']).not.toBe(''), SLOW);
    expect(drawing.dataset['view']).toBe('focus');
    expect(drawing.dataset['viewport']).toBe('phone');
    // the canvas gets every process the panel lists; it draws those its focus view holds
    expect(drawing.dataset['analysis']).toBe(
      `impact:${ORDER.ref}=1holds,${SHIP.ref}=2holds,${RECHNUNG.ref}=2open|${CALL.key},${FLOW.key},${GENERIC.key}`,
    );
    expect(
      within(drawing)
        .getAllByRole('button')
        .map((b) => b.textContent)
        .sort(),
    ).toEqual(['Bestellanforderung', 'Kreditprüfung', 'Order handling']);
    // the panel lists them all
    expect(await screen.findAllByTestId('network-impact-row')).toHaveLength(3);
  }, 30_000);

  it('names „Liste“, where „Status“ and „Art“ are, when they take lines off the drawing', async () => {
    phone();
    const at = `process=${encodeURIComponent(KREDIT.ref)}&focus=1&status=proposed`;
    const { router } = setup(`/projects/demo/network?${at}&impact=dependents`, {
      routes: { [`GET ${IMPACT}`]: () => json(IMPACT_KREDIT) },
    });
    // the focus view of „Kreditprüfung“ holds one of the answer's three, the call
    expect((await screen.findByTestId('network-analysis-hidden', {}, SLOW)).textContent).toBe(
      'In der Zeichnung blenden die Filter der Ansicht „Liste“ 1 Verbindung dazu aus.',
    );
    expect(screen.queryByTestId('network-status-chip')).toBeNull();
    await act(() =>
      router.navigate({ to: '.', search: (prev: object) => ({ ...prev, edge: CALL.key }) }),
    );
    expect((await screen.findByTestId('network-edge-hidden')).textContent).toBe(
      'In der Zeichnung blenden die Filter der Ansicht „Liste“ diese Verbindung aus.',
    );
  }, 30_000);

  it('Esc in „Weg suchen“’s „Nach …“ closes the list, not the expanded sheet (S5, S6’s review)', async () => {
    phone();
    const { router, user } = setup(
      `/projects/demo/network?process=${encodeURIComponent(ORDER.ref)}&view=list`,
    );
    await screen.findByTestId('network-list', {}, SLOW);
    await user.click(screen.getByTestId('panel-handle'));
    const aside = screen.getByTestId('network-panel');
    expect(aside.dataset['sheet']).toBe('expanded');
    const open = await within(aside).findByTestId('network-paths-open');
    await user.click(open);
    await user.keyboard('{Escape}');
    expect(within(aside).queryByRole('radiogroup')).toBeNull();
    // the sheet stays open and the focus on „Weg suchen“, not inside inert content
    expect(aside.dataset['sheet']).toBe('expanded');
    expect(document.activeElement).toBe(open);
    expect(open.closest('[inert]')).toBeNull();
    expect(router.state.location.search['process']).toBe(ORDER.ref);
    // a second Esc, outside the list, still collapses the sheet
    await user.keyboard('{Escape}');
    expect(aside.dataset['sheet']).toBe('collapsed');
  }, 30_000);
});

describe('roles and the demo (M5 §4.10)', () => {
  it.each([
    ['a viewer', 'viewer' as const, LOCAL],
    ['the demo', 'viewer' as const, DEMO],
    ['an owner in the demo', 'owner' as const, DEMO],
  ])(
    'shows %s the same map with „Ansehen“ only, no work link, no write and no id',
    async (_, role, health) => {
      const { calls } = setup(
        `/projects/demo/network?process=${encodeURIComponent(SHIP.ref)}&edge=${encodeURIComponent(SHIPPED.key)}`,
        { role, health },
      );
      await canvas();
      const view = await screen.findByTestId('network-edge');
      expect(
        within(view)
          .getAllByTestId('network-member-review')
          .map((l) => l.textContent),
      ).toEqual(['Ansehen', 'Ansehen']);
      expect(await screen.findByTestId('network-question')).toBeTruthy();
      await userEvent.click(screen.getByRole('button', { name: 'Zurück zu „Parcel shipping“' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Zur Übersicht' }));
      expect(await screen.findByTestId('network-overview')).toBeTruthy();
      expect(within(await panel()).queryByTestId('network-review-link')).toBeNull();
      expect(calls.filter((c) => c.method !== 'GET')).toEqual([]);
      expect(document.body.textContent).not.toMatch(/rel_|prj_|mdl_/);
    },
    30_000,
  );
});

// ---------------------------------------------------------------- S5: impact and paths (§4.8)

const problem = (status: number, code: string) =>
  json({ type: `urn:analyzr:problem:${code}`, title: code, status, code }, status);

/** „Ändert sich „Kreditprüfung“, betrifft das:“ as the server answers it, in its order. */
const IMPACT_KREDIT: NetworkImpact = {
  seq: 7,
  process: { ref: KREDIT.ref, name: 'Kreditprüfung' },
  direction: 'dependents',
  depth: 3,
  include: 'open',
  reached: [
    {
      ref: ORDER.ref,
      name: 'Order handling',
      distance: 1,
      certainty: 'holds',
      via: { from: KREDIT.ref, type: 'call', relationIds: ['rel_01CALL'] },
    },
    {
      ref: SHIP.ref,
      name: 'Parcel shipping',
      distance: 2,
      certainty: 'holds',
      via: { from: ORDER.ref, type: 'flow', relationIds: [] },
    },
    {
      ref: RECHNUNG.ref,
      name: 'Rechnungsstellung',
      distance: 2,
      certainty: 'open',
      via: { from: ORDER.ref, type: 'message', relationIds: ['rel_01GEN'] },
    },
  ],
  reachedCount: 3,
  openEnds: [
    { relationId: 'rel_01END1', type: 'message', status: 'accepted', atProcess: RECHNUNG.ref },
    { relationId: 'rel_01END2', type: 'call', status: 'proposed', atProcess: ORDER.ref },
  ],
  openEndCount: 2,
  withheldByReplyRule: 4,
  truncated: false,
};

/** „„Order handling“ hängt ab von:“: a call, a signal and a manual relation. */
const IMPACT_ORDER: NetworkImpact = {
  seq: 7,
  process: { ref: ORDER.ref, name: 'Order handling' },
  direction: 'dependencies',
  depth: 3,
  include: 'open',
  reached: [
    {
      ref: KREDIT.ref,
      name: 'Kreditprüfung',
      distance: 1,
      certainty: 'holds',
      via: { from: ORDER.ref, type: 'call', relationIds: ['rel_01CALL'] },
    },
    {
      ref: RECHNUNG.ref,
      name: 'Rechnungsstellung',
      distance: 1,
      certainty: 'open',
      via: { from: ORDER.ref, type: 'signal', relationIds: ['rel_01SIG'] },
    },
    {
      ref: BESTELL.ref,
      name: 'Bestellanforderung',
      distance: 2,
      certainty: 'holds',
      via: { from: KREDIT.ref, type: 'manual', relationIds: ['rel_01MAN'] },
    },
  ],
  reachedCount: 3,
  openEnds: [],
  openEndCount: 0,
  withheldByReplyRule: 0,
  truncated: false,
};

const hop = (
  from: NetworkNode,
  to: NetworkNode,
  type: NetworkHop['type'],
  strongestStatus: NetworkHop['strongestStatus'],
): NetworkHop => ({
  from: from.ref,
  to: to.ref,
  type,
  edgeKey: `${type}|${from.ref}|${to.ref}`,
  strongestStatus,
  relationIds: [],
  relationCount: 1,
});
type NetworkHop = NetworkPaths['paths'][number]['hops'][number];

/** „Von „Order handling“ nach „Rechnungsstellung““: two paths of five found, one needs open. */
const PATHS: NetworkPaths = {
  seq: 7,
  from: { ref: ORDER.ref, name: 'Order handling' },
  to: { ref: RECHNUNG.ref, name: 'Rechnungsstellung' },
  maxHops: 6,
  include: 'open',
  paths: [
    { hops: [hop(ORDER, RECHNUNG, 'message', 'proposed')], needsOpen: true },
    {
      hops: [hop(ORDER, SHIP, 'flow', 'modelled'), hop(SHIP, RECHNUNG, 'message', 'accepted')],
      needsOpen: false,
    },
  ],
  pathCount: 5,
  complete: true,
  hint: null,
};
const NO_PATH = (hint: NetworkPaths['hint'], include: NetworkPaths['include'] = 'open') => ({
  ...PATHS,
  include,
  paths: [],
  pathCount: 0,
  hint,
});

const IMPACT = `${BASE}/impact`;
const PATHS_URL = `${BASE}/paths`;
const queryOf = (call: Call) => Object.fromEntries(new URLSearchParams(call.search));
const texts = (root: HTMLElement, testId: string) =>
  within(root)
    .queryAllByTestId(testId)
    .map((el) => el.textContent);

describe('impact and paths on the map (M5 §4.8, S5)', () => {
  it('lists the dependents as the server answers them: groups, reasons, certainty, the lines', async () => {
    const { calls } = setup(
      `/projects/demo/network?process=${encodeURIComponent(KREDIT.ref)}&impact=dependents`,
      { routes: { [`GET ${IMPACT}`]: () => json(IMPACT_KREDIT) } },
    );
    const view = await screen.findByTestId('network-impact', {}, SLOW);
    await within(view).findAllByTestId('network-impact-row');
    expect(within(view).getByTestId('network-analysis-title').textContent).toBe(
      'Ändert sich „Kreditprüfung“, betrifft das:',
    );
    expect(within(view).getByTestId('network-impact-depth').textContent).toBe('Tiefe: bis 3');
    // grouped by distance in the answer's order, every row as the answer has it
    expect(
      within(view)
        .getAllByTestId('network-impact-group')
        .map((g) => g.closest('section')!.querySelector('h3')!.textContent),
    ).toEqual(['Direkt', 'Abstand 2']);
    const rows = within(view).getAllByTestId('network-impact-row');
    expect(rows.map((r) => within(r).getByRole('button').textContent)).toEqual(
      IMPACT_KREDIT.reached.map((e) => e.name),
    );
    expect(texts(view, 'network-impact-reason')).toEqual([
      'ruft „Kreditprüfung“ auf',
      'empfängt „Versandauftrag“ von „Order handling“ im Modell',
      // the label of its one relation's sending element, as the edge view shows it
      'empfängt „Antwort senden“ von „Order handling“',
    ]);
    // certainty as an icon plus text
    expect(texts(view, 'network-certainty')).toEqual([
      'gilt',
      'gilt',
      'nur über offene Relationen',
    ]);
    for (const c of within(view).getAllByTestId('network-certainty'))
      expect(c.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    // the generic name from the network answer the browser holds: „Antwort erhalten“ only
    expect(
      rows.map((r) => within(r).queryByTestId('network-impact-generic')?.textContent ?? null),
    ).toEqual([null, null, 'über einen allgemeinen Namen']);
    expect(within(view).getByTestId('network-impact-withheld').textContent).toBe(
      'Antworten an andere Anfragende zählen nicht weiter (4).',
    );
    expect(within(view).getByTestId('network-impact-open-ends').textContent).toContain(
      'Hier endet das Wissen: 2 Relationen ohne Endpunkt.',
    );
    expect(view.textContent).toContain(
      'Ein Aufruf wirkt auf den Aufrufer zurück; Nachrichten, Signale und Auslöser wirken auf den Empfänger.',
    );
    expect(within(view).queryByTestId('network-impact-more')).toBeNull();
    // asked through the client with every parameter
    const asked = calls.filter((c) => c.path === IMPACT);
    expect(asked.map(queryOf)).toEqual([
      { process: KREDIT.ref, direction: 'dependents', depth: '3', include: 'open' },
    ]);
    // the drawing marks what the panel lists: distance and certainty, and the `via` edges
    expect((await canvas()).dataset['analysis']).toBe(
      `impact:${ORDER.ref}=1holds,${SHIP.ref}=2holds,${RECHNUNG.ref}=2open|${CALL.key},${FLOW.key},${GENERIC.key}`,
    );
    expect(screen.getByTestId('network-canvas').dataset['selection']).toBe(KREDIT.ref);
    expect(document.body.textContent).not.toMatch(/rel_|prj_|mdl_/);
  }, 30_000);

  it('says how many of the answer’s connections the filters take off the drawing', async () => {
    const at = `/projects/demo/network?process=${encodeURIComponent(KREDIT.ref)}&impact=dependents`;
    const { router, user } = setup(at, {
      routes: {
        [`GET ${IMPACT}`]: () => json(IMPACT_KREDIT),
        [`GET ${PATHS_URL}`]: () => json(PATHS),
      },
    });
    const view = await screen.findByTestId('network-impact', {}, SLOW);
    expect(await within(view).findAllByTestId('network-impact-row')).toHaveLength(3);
    const said = () => screen.queryByTestId('network-analysis-hidden')?.textContent;
    expect(said()).toBeUndefined();
    const filter = (search: object) =>
      act(() => router.navigate({ to: '.', search: (prev: object) => ({ ...prev, ...search }) }));
    // the answer stays whole; „Order handling“ to „Rechnungsstellung“ is only proposed
    await filter({ status: 'accepted' });
    await waitFor(() =>
      expect(said()).toBe('In der Zeichnung blenden die Filter 1 Verbindung dazu aus.'),
    );
    expect(within(view).getAllByTestId('network-impact-row')).toHaveLength(3);
    // beside „Liste“ nothing is drawn
    await user.click(screen.getByTestId('network-view-list'));
    await screen.findByTestId('network-list');
    expect(said()).toBeUndefined();
    await user.click(screen.getByTestId('network-view-net'));
    // a path: neither its message, its in-model flow nor the message after it is a call
    await filter({ process: ORDER.ref, impact: undefined, to: RECHNUNG.ref, status: undefined });
    await screen.findAllByTestId('network-path');
    expect(said()).toBeUndefined();
    await filter({ types: 'call' });
    await waitFor(() =>
      expect(said()).toBe('In der Zeichnung blenden die Filter 3 Verbindungen dazu aus.'),
    );
  }, 30_000);

  it('lists the dependencies the other way: calls, signals and manual relations', async () => {
    const { calls } = setup(
      `/projects/demo/network?process=${encodeURIComponent(ORDER.ref)}&impact=dependencies&depth=5&include=accepted`,
      {
        routes: {
          [`GET ${IMPACT}`]: () => json({ ...IMPACT_ORDER, depth: 5, include: 'accepted' }),
        },
      },
    );
    const view = await screen.findByTestId('network-impact', {}, SLOW);
    await within(view).findAllByTestId('network-impact-row');
    expect(within(view).getByTestId('network-analysis-title').textContent).toBe(
      '„Order handling“ hängt ab von:',
    );
    expect(within(view).getByTestId('network-impact-depth').textContent).toBe('Tiefe: bis 5');
    expect(texts(view, 'network-impact-reason')).toEqual([
      'wird von „Order handling“ aufgerufen',
      'sendet das Signal „Zahlung eingegangen“',
      'über eine manuelle Relation',
    ]);
    // the separators stay with what follows them, so no line ends with „·“ (UX review)
    for (const dot of [...view.querySelectorAll('[aria-hidden]')].filter(
      (el) => el.textContent === '·',
    ))
      expect(dot.parentElement!.className).toContain('whitespace-nowrap');
    // a row's button is described by its reason and certainty
    const button = within(within(view).getAllByTestId('network-impact-row')[1]!).getByRole(
      'button',
    );
    expect(
      document.getElementById(button.getAttribute('aria-describedby')!)!.textContent,
    ).toContain('sendet das Signal „Zahlung eingegangen“');
    expect(texts(view, 'network-certainty')).toEqual([
      'gilt',
      'nur über offene Relationen',
      'gilt',
    ]);
    // no reply rule withheld, no open end: neither line
    expect(within(view).queryByTestId('network-impact-withheld')).toBeNull();
    expect(within(view).queryByTestId('network-impact-open-ends')).toBeNull();
    expect(within(view).getByTestId('network-include').dataset['state']).toBe('checked');
    expect(calls.filter((c) => c.path === IMPACT).map(queryOf)).toEqual([
      { process: ORDER.ref, direction: 'dependencies', depth: '5', include: 'accepted' },
    ]);
    expect((await canvas()).dataset['analysis']).toBe(
      `impact:${KREDIT.ref}=1holds,${RECHNUNG.ref}=1open,${BESTELL.ref}=2holds|${CALL.key},${SIGNAL.key},${MANUAL.key}`,
    );
  }, 30_000);

  it('caps the rows at 20 in the answer’s order and says „und n weitere“ of the total', async () => {
    const many: NetworkImpact = {
      ...IMPACT_KREDIT,
      reached: Array.from({ length: 23 }, (_, i) => ({
        ref: `far/p${String(i).padStart(2, '0')}#P`,
        name: `Prozess ${i + 1}`,
        distance: i < 2 ? 1 : i < 12 ? 2 : 3,
        certainty: i % 2 === 0 ? ('holds' as const) : ('open' as const),
        via: { from: KREDIT.ref, type: 'message' as const, relationIds: [] },
      })),
      reachedCount: 61,
    };
    setup(`/projects/demo/network?process=${encodeURIComponent(KREDIT.ref)}&impact=dependents`, {
      routes: { [`GET ${IMPACT}`]: () => json(many) },
    });
    const view = await screen.findByTestId('network-impact', {}, SLOW);
    await within(view).findAllByTestId('network-impact-row');
    const rows = within(view).getAllByTestId('network-impact-row');
    expect(rows.map((r) => within(r).getByRole('button').textContent)).toEqual(
      many.reached.slice(0, 20).map((e) => e.name),
    );
    expect(
      within(view)
        .getAllByTestId('network-impact-group')
        .map((g) => g.closest('section')!.querySelector('h3')!.textContent),
    ).toEqual(['Direkt', 'Abstand 2', 'Abstand 3']);
    expect(within(view).getByTestId('network-impact-more').textContent).toBe('und 41 weitere');
    // a sender the map does not know: the reason names it from the answer, no message name
    expect(texts(view, 'network-impact-reason')[0]).toBe(
      'empfängt eine Nachricht von „Kreditprüfung“',
    );
  }, 30_000);

  it('opens from the process view, selects a row’s process, and Esc goes back to its button', async () => {
    const { router, user } = setup(
      `/projects/demo/network?process=${encodeURIComponent(KREDIT.ref)}`,
      {
        routes: { [`GET ${IMPACT}`]: () => json(IMPACT_KREDIT) },
      },
    );
    const process = await screen.findByTestId('network-process', {}, SLOW);
    const actions = within(process).getByTestId('network-analysis-actions');
    expect(
      within(actions)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Was betrifft eine Änderung?', 'Wovon hängt der Prozess ab?', 'Weg suchen']);
    // below „Offene Enden“ (here: none) and the neighbours, above the legend
    const order = [...process.querySelectorAll('[data-testid]')].map((el) =>
      el.getAttribute('data-testid'),
    );
    expect(order.indexOf('network-analysis-actions')).toBeGreaterThan(
      order.indexOf('network-incoming'),
    );
    expect(order.indexOf('network-analysis-actions')).toBeLessThan(
      order.indexOf('network-legend-toggle'),
    );
    within(actions).getByTestId('network-dependents').focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(router.state.location.search['impact']).toBe('dependents'));
    const view = await screen.findByTestId('network-impact');
    await waitFor(() =>
      expect(document.activeElement).toBe(within(view).getByTestId('network-analysis-title')),
    );
    expect(within(view).getByTestId('network-back').textContent).toBe(
      'Zurück zu „Kreditprüfung“Esc',
    );
    await within(view).findAllByTestId('network-impact-row');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(router.state.location.search['impact']).toBeUndefined());
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByTestId('network-dependents')),
    );
    expect(router.state.location.search['process']).toBe(KREDIT.ref);
    expect(screen.getByTestId('network-canvas').dataset['analysis']).toBe('');
    // a row selects its process; the analysis goes with the process it belonged to
    await user.click(screen.getByTestId('network-dependents'));
    const again = await screen.findByTestId('network-impact');
    const [first] = await within(again).findAllByTestId('network-impact-row');
    await user.click(within(first!).getByRole('button', { name: 'Order handling' }));
    await waitFor(() => expect(router.state.location.search['process']).toBe(ORDER.ref));
    expect(router.state.location.search['impact']).toBeUndefined();
    expect(await screen.findByTestId('network-process')).toBeTruthy();
    expect(screen.getByTestId('network-canvas').dataset['analysis']).toBe('');
  }, 30_000);

  it('„Nur über geltende Relationen“ asks again with include=accepted, in place', async () => {
    const { calls, router, user } = setup(
      `/projects/demo/network?process=${encodeURIComponent(KREDIT.ref)}&impact=dependents`,
      {
        routes: {
          [`GET ${IMPACT}`]: (call) =>
            json(
              queryOf(call)['include'] === 'accepted'
                ? {
                    ...IMPACT_KREDIT,
                    include: 'accepted',
                    reached: IMPACT_KREDIT.reached.slice(0, 2),
                    reachedCount: 2,
                  }
                : IMPACT_KREDIT,
            ),
        },
      },
    );
    const view = await screen.findByTestId('network-impact', {}, SLOW);
    await within(view).findAllByTestId('network-impact-row');
    const before = router.history.length;
    await user.click(within(view).getByTestId('network-include'));
    await waitFor(() => expect(router.state.location.search['include']).toBe('accepted'));
    await waitFor(() => expect(within(view).getAllByTestId('network-impact-row')).toHaveLength(2));
    expect(router.history.length).toBe(before);
    expect(calls.filter((c) => c.path === IMPACT).map((c) => queryOf(c)['include'])).toEqual([
      'open',
      'accepted',
    ]);
  }, 30_000);

  it('never shows an answer to another process, direction or include, whatever arrives', async () => {
    // the server is slow for the first question and answers the wrong one for the second
    let release: (() => void) | null = null;
    const { router } = setup(
      `/projects/demo/network?process=${encodeURIComponent(KREDIT.ref)}&impact=dependents`,
      {
        routes: {
          [`GET ${IMPACT}`]: async (call) => {
            const q = queryOf(call);
            if (q['direction'] === 'dependents' && q['process'] === KREDIT.ref) {
              await new Promise<void>((r) => (release = r));
              return json(IMPACT_KREDIT);
            }
            // asked for ORDER's dependencies, answered with KREDIT's dependents
            return json(IMPACT_KREDIT);
          },
        },
      },
    );
    const view = await screen.findByTestId('network-impact', {}, SLOW);
    expect(within(view).getByTestId('network-analysis-pending').textContent).toBe(
      'Wird berechnet …',
    );
    await act(() =>
      router.navigate({
        to: '/projects/demo/network',
        params: { project: 'demo' },
        search: { process: ORDER.ref, impact: 'dependencies' },
      } as never),
    );
    await waitFor(() =>
      expect(screen.getByTestId('network-analysis-title').textContent).toBe(
        '„Order handling“ hängt ab von:',
      ),
    );
    act(() => {
      release?.();
    });
    // neither the late answer of the earlier question nor the wrong one shows, or marks
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryAllByTestId('network-impact-row')).toEqual([]);
    expect(screen.getByTestId('network-analysis-pending')).toBeTruthy();
    expect(screen.getByTestId('network-canvas').dataset['analysis']).toBe('');
  }, 30_000);

  it('says a failure, past a read bound the totals, and drops a gone process with a note', async () => {
    const failed = setup(
      `/projects/demo/network?process=${encodeURIComponent(KREDIT.ref)}&impact=dependents`,
      { routes: { [`GET ${IMPACT}`]: () => problem(500, 'internal') } },
    );
    expect((await screen.findByTestId('network-analysis-failed', {}, SLOW)).textContent).toContain(
      'Das Ergebnis konnte nicht geladen werden',
    );
    failed.view.unmount();
    const large = setup(
      `/projects/demo/network?process=${encodeURIComponent(KREDIT.ref)}&impact=dependents`,
      {
        routes: {
          [`GET ${IMPACT}`]: () =>
            json({ projectId: 'prj_01DEMO', seq: 7, tooLarge: { models: 5200, relations: 61000 } }),
        },
      },
    );
    expect((await screen.findByTestId('network-analysis-too-large', {}, SLOW)).textContent).toBe(
      'Das Netz ist zu groß für diese Version: 5.200 Modelle, 61.000 Relationen.',
    );
    large.view.unmount();
    const { router } = setup(
      `/projects/demo/network?process=${encodeURIComponent(KREDIT.ref)}&impact=dependents`,
      { routes: { [`GET ${IMPACT}`]: () => problem(404, 'not-found') } },
    );
    await waitFor(() => expect(router.state.location.search['process']).toBeUndefined(), SLOW);
    expect(router.state.location.search['impact']).toBeUndefined();
    expect(getToasts().map((t) => t.title)).toContain('1 Prozess aus dem Link gibt es nicht mehr.');
  }, 45_000);

  it('„Weg suchen“: „Nach …“ folds the search, then the paths as the server answers them', async () => {
    const { calls, router, user } = setup(
      `/projects/demo/network?process=${encodeURIComponent(ORDER.ref)}`,
      { routes: { [`GET ${PATHS_URL}`]: () => json(PATHS) } },
    );
    const process = await screen.findByTestId('network-process', {}, SLOW);
    await user.click(within(process).getByTestId('network-paths-open'));
    const search = within(process).getByRole('textbox', { name: 'Nach …' });
    expect(document.activeElement).toBe(search);
    // folded as „Prozess suchen …“: case and umlauts
    await user.type(search, 'RECHNUNGSSTELLUNG');
    // the picker's options as shown (the group mounts anew after a search without a match)
    const picker = () => within(process).getByRole('radiogroup', { name: 'Ziel des Wegs' });
    expect(
      within(picker())
        .getAllByRole('radio')
        .map((r) => r.textContent),
    ).toEqual(['Rechnungsstellung']);
    await user.clear(search);
    await user.type(search, 'kreditpruefung');
    expect(
      within(picker())
        .getAllByRole('radio')
        .map((r) => r.textContent),
    ).toEqual(['Kreditprüfung · Pool „Nordwind Handel – Kreditmanagement“']);
    await user.clear(search);
    await user.type(search, 'rechnung');
    // a pick asks nothing yet: „Wege zeigen“ does
    const go = within(process).getByTestId('network-paths-go');
    expect(go.textContent).toBe('Wege zeigen');
    expect(go).toHaveProperty('disabled', true);
    await user.click(within(picker()).getByRole('radio', { name: 'Rechnungsstellung' }));
    expect(router.state.location.search['to']).toBeUndefined();
    await user.click(go);
    await waitFor(() => expect(router.state.location.search['to']).toBe(RECHNUNG.ref));
    const view = await screen.findByTestId('network-paths-view');
    await within(view).findAllByTestId('network-path');
    expect(within(view).getByTestId('network-analysis-title').textContent).toBe(
      'Von „Order handling“ nach „Rechnungsstellung“',
    );
    expect(within(view).getByTestId('network-paths-found').textContent).toBe(
      '5 Wege, der kürzeste über 1 Verbindung',
    );
    // numbered chains of names with type icons, in the answer's order
    const paths = within(view).getAllByTestId('network-path');
    expect(view.querySelector('ol')).not.toBeNull();
    expect(paths.map((p) => p.firstElementChild!.textContent)).toEqual([
      'Order handlingRechnungsstellung',
      'Order handlingParcel shippingRechnungsstellung',
    ]);
    expect(
      paths.map((p) =>
        within(p)
          .getAllByRole('img')
          .map((i) => i.getAttribute('aria-label')),
      ),
    ).toEqual([['Nachricht'], ['Im Modell', 'Nachricht']]);
    expect(paths.map((p) => within(p).getByTestId('network-certainty').textContent)).toEqual([
      'nur über offene Relationen',
      'gilt',
    ]);
    expect(within(view).getByTestId('network-paths-more').textContent).toBe(
      'Mehr Wege als gezeigt.',
    );
    expect(calls.filter((c) => c.path === PATHS_URL).map(queryOf)).toEqual([
      { from: ORDER.ref, to: RECHNUNG.ref, maxHops: '6', include: 'open' },
    ]);
    // the target „Ziel“, „gilt“ as one path to it needs no open relation; „Parcel shipping“ on it
    expect((await canvas()).dataset['analysis']).toBe(
      `paths:${RECHNUNG.ref}=holds>,${SHIP.ref}=holds|${GENERIC.key},${FLOW.key},${SHIPPED.key}`,
    );
  }, 30_000);

  it.each([
    [
      'exists-with-open',
      'accepted',
      'Über geltende Relationen gibt es keinen Weg, über offene schon.',
    ],
    ['reverse-exists', 'open', 'In Gegenrichtung gibt es einen Weg.'],
    ['rejected-only', 'open', 'Nur über abgelehnte Relationen.'],
    [null, 'open', null],
  ] as const)(
    'no path, hint %s: „Kein Weg …“ and the hint',
    async (hint, include, text) => {
      setup(
        `/projects/demo/network?process=${encodeURIComponent(ORDER.ref)}&to=${encodeURIComponent(RECHNUNG.ref)}${include === 'accepted' ? '&include=accepted' : ''}`,
        { routes: { [`GET ${PATHS_URL}`]: () => json(NO_PATH(hint, include)) } },
      );
      const none = await screen.findByTestId('network-no-path', {}, SLOW);
      expect(none.firstElementChild!.textContent).toBe(
        'Kein Weg von „Order handling“ nach „Rechnungsstellung“.',
      );
      expect(within(none).queryByTestId('network-path-hint')?.textContent ?? null).toBe(text);
      expect(screen.queryByTestId('network-paths-more')).toBeNull();
      expect(screen.queryByTestId('network-paths-truncated')).toBeNull();
      // the asked-for target stays marked („Ziel“), no path to it (UX review)
      await waitFor(() =>
        expect(screen.getByTestId('network-canvas').dataset['analysis']).toBe(
          `paths:${RECHNUNG.ref}=>|`,
        ),
      );
    },
    30_000,
  );

  it('a path to a process the map does not know is dropped with a note', async () => {
    const { router } = setup(
      `/projects/demo/network?process=${encodeURIComponent(ORDER.ref)}&to=${encodeURIComponent('gone/x#P')}&maxHops=3`,
    );
    await waitFor(() => expect(router.state.location.search['to']).toBeUndefined(), SLOW);
    expect(router.state.location.search['maxHops']).toBeUndefined();
    expect(router.state.location.search['process']).toBe(ORDER.ref);
    expect(getToasts().map((t) => t.title)).toContain('1 Prozess aus dem Link gibt es nicht mehr.');
  }, 30_000);

  it('a reload restores the analysis, and a link out and back keeps it', async () => {
    const { router, user } = setup(
      `/projects/demo/network?process=${encodeURIComponent(KREDIT.ref)}&impact=dependents&depth=2`,
      { routes: { [`GET ${IMPACT}`]: () => json({ ...IMPACT_KREDIT, depth: 2 }) } },
    );
    const view = await screen.findByTestId('network-impact', {}, SLOW);
    await within(view).findAllByTestId('network-impact-row');
    expect(within(view).getByTestId('network-impact-depth').textContent).toBe('Tiefe: bis 2');
    // an edge picked on the drawing: its view, the analysis waits behind it
    act(() => net.props!.onSelect({ kind: 'edge', key: CALL.key }));
    const edgeView = await screen.findByTestId('network-edge');
    expect(screen.getByTestId('network-canvas').dataset['analysis']).toBe('');
    const review = within(edgeView).getAllByTestId('network-member-review')[0]!;
    expect(JSON.parse(searchOf(review.getAttribute('href'))['map']!)).toEqual({
      impact: 'dependents',
      depth: 2,
      edge: CALL.key,
    });
    await user.click(within(edgeView).getByTestId('network-back'));
    expect(await screen.findByTestId('network-impact')).toBeTruthy();
    expect(router.state.location.search).toEqual({
      process: KREDIT.ref,
      impact: 'dependents',
      depth: 2,
    });
  }, 30_000);

  it('beside „Liste“ at its fullest the process view, „Weg suchen“ and the impact stay within UX9’s 60 controls (D10)', async () => {
    // a full page of 40 rows, „Weitere anzeigen“ and „Prozesse ohne Verbindung“, and a process
    // joined to 14 others: 11 ways out (the chain's first among them), 3 in
    const chained = Array.from({ length: 46 }, (_, i) =>
      networkNode({
        ref: `m/p${String(i).padStart(2, '0')}#P`,
        name: `Prozess ${String(i).padStart(2, '0')}`,
      }),
    );
    const alone = Array.from({ length: 3 }, (_, i) =>
      networkNode({ ref: `m/u${i}#P`, name: `Prozess allein ${i}`, connected: false }),
    );
    const hub = chained[0]!;
    const chain = chained.slice(1).map((n, i) =>
      networkEdge({
        type: 'message',
        from: chained[i]!.ref,
        to: n.ref,
        relations: [networkMember({ id: `rel_01F${i}` })],
      }),
    );
    const spokes = chained.slice(10, 23).map((n, i) =>
      networkEdge({
        type: 'signal',
        from: i < 10 ? hub.ref : n.ref,
        to: i < 10 ? n.ref : hub.ref,
        relations: [networkMember({ id: `rel_01S${i}` })],
      }),
    );
    const many: NetworkImpact = {
      ...IMPACT_KREDIT,
      process: { ref: hub.ref, name: hub.name },
      reached: chained.slice(1, 24).map((n, i) => ({
        ref: n.ref,
        name: n.name,
        distance: i < 11 ? 1 : 2,
        certainty: 'holds' as const,
        via: { from: hub.ref, type: 'signal' as const, relationIds: [] },
      })),
      reachedCount: 23,
      openEnds: [],
      openEndCount: 0,
      withheldByReplyRule: 0,
    };
    const count = () =>
      [
        ...document.querySelectorAll(
          'button, a[href], input, select, textarea, [role=tab], [role=menuitem], [role=radio], [role=checkbox], [role=switch]',
        ),
      ].filter((el) => !el.closest('[hidden], [inert], [aria-hidden=true]')).length;
    const at = `/projects/demo/network?view=list&process=${encodeURIComponent(hub.ref)}`;
    const network = processNetwork([...chained, ...alone], [...chain, ...spokes]);
    const { user } = setup(at, {
      network,
      routes: { [`GET ${IMPACT}`]: () => json(many) },
    });
    const list = await screen.findByTestId('network-list', {}, SLOW);
    expect(within(list).getAllByTestId('network-row')).toHaveLength(40);
    expect(within(list).getByTestId('network-list-unconnected-toggle')).toBeDefined();
    // the process view: five neighbours, three of the 11 out and two of the three in
    const aside = await panel();
    await within(aside).findByTestId('network-process');
    const out = within(aside).getByTestId('network-outgoing');
    const into = within(aside).getByTestId('network-incoming');
    expect(within(out).getAllByRole('button')).toHaveLength(3);
    expect(within(into).getAllByRole('button')).toHaveLength(2);
    expect(within(aside).getByTestId('network-outgoing-more').textContent).toBe(
      'und 8 weitere in der Ansicht „Netz“',
    );
    expect(within(aside).getByTestId('network-incoming-more').textContent).toBe(
      'und 1 weitere in der Ansicht „Netz“',
    );
    expect(aside.textContent).toContain('Ausgehend (11)');
    expect(count()).toBeLessThanOrEqual(60);
    // „Weg suchen“: the lists fold, three options and „Wege zeigen“, the search narrows the rest
    await user.click(within(aside).getByTestId('network-paths-open'));
    expect(within(aside).getAllByTestId('network-path-target')).toHaveLength(3);
    expect(within(aside).getByTestId('network-paths-go')).toBeDefined();
    expect(within(aside).queryByTestId('network-outgoing')).toBeNull();
    expect(within(aside).queryByTestId('network-incoming')).toBeNull();
    expect(count()).toBeLessThanOrEqual(60);
    // closed again, the lists are back
    await user.click(within(aside).getByTestId('network-paths-open'));
    expect(within(aside).getByTestId('network-outgoing')).toBeDefined();
    // the impact: eight rows, then „und n weitere“ of the total
    await user.click(within(aside).getByTestId('network-dependents'));
    const view = await within(aside).findByTestId('network-impact', {}, SLOW);
    await within(view).findAllByTestId('network-impact-row');
    expect(
      within(view)
        .getAllByTestId('network-impact-row')
        .map((r) => within(r).getByRole('button').textContent),
    ).toEqual(many.reached.slice(0, 8).map((e) => e.name));
    // and where the rest is: 12 more beside the drawing, which lists 20
    expect(within(view).getByTestId('network-impact-more').textContent).toBe(
      'und 15 weitere, 12 davon in der Ansicht „Netz“',
    );
    expect(count()).toBeLessThanOrEqual(60);
  }, 30_000);

  it('beside the drawing the process view lists every neighbour, also while „Weg suchen“ is open (D10)', async () => {
    const { user } = setup(`/projects/demo/network?process=${encodeURIComponent(ORDER.ref)}`);
    const aside = await panel();
    await within(aside).findByTestId('network-process');
    const before = within(within(aside).getByTestId('network-outgoing')).getAllByRole('button');
    expect(within(aside).queryByTestId('network-outgoing-more')).toBeNull();
    // nothing above „Weg suchen“ folds, so the button stays where it was clicked (UX review)
    await user.click(within(aside).getByTestId('network-paths-open'));
    expect(within(aside).getAllByTestId('network-path-target').length).toBeGreaterThan(0);
    expect(
      within(within(aside).getByTestId('network-outgoing')).getAllByRole('button'),
    ).toHaveLength(before.length);
    expect(within(aside).getByTestId('network-process-open-ends')).toBeDefined();
  }, 30_000);
});

describe('impact and paths after the reviews (M5 §9 "S5 as delivered")', () => {
  it('names a message by the label the edge view shows, not the BPMN message’s name', async () => {
    const done = networkEdge({
      type: 'message',
      from: KREDIT.ref,
      to: BESTELL.ref,
      keys: ['KreditpruefungAbgeschlossen'],
      relations: [
        networkMember({
          id: 'rel_01DONE',
          fromLabel: 'Kreditprüfung abgeschlossen',
          toLabel: 'Await credit decision',
        }),
      ],
    });
    const answer: NetworkImpact = {
      ...IMPACT_KREDIT,
      reached: [
        {
          ref: BESTELL.ref,
          name: 'Bestellanforderung',
          distance: 1,
          certainty: 'open',
          via: { from: KREDIT.ref, type: 'message', relationIds: ['rel_01DONE'] },
        },
      ],
      reachedCount: 1,
    };
    setup(`/projects/demo/network?process=${encodeURIComponent(KREDIT.ref)}&impact=dependents`, {
      network: processNetwork(NODES, [...EDGES, done]),
      routes: { [`GET ${IMPACT}`]: () => json(answer) },
    });
    const view = await screen.findByTestId('network-impact', {}, SLOW);
    await within(view).findAllByTestId('network-impact-row');
    expect(texts(view, 'network-impact-reason')).toEqual([
      'empfängt „Kreditprüfung abgeschlossen“',
    ]);
  }, 30_000);

  it('„Nach …“: the arrow keys only move the choice, Enter or „Wege zeigen“ asks, Esc closes the list', async () => {
    const { router, user } = setup(
      `/projects/demo/network?process=${encodeURIComponent(ORDER.ref)}`,
      { routes: { [`GET ${PATHS_URL}`]: () => json(PATHS) } },
    );
    const process = await screen.findByTestId('network-process', {}, SLOW);
    const open = within(process).getByTestId('network-paths-open');
    await user.click(open);
    await user.tab();
    expect(document.activeElement?.getAttribute('role')).toBe('radio');
    // Radix checks the option an arrow key reaches (its focus moves in a timeout, while the key
    // is down): a choice, no question (adversarial review)
    const arrow = async () => {
      const from = document.activeElement;
      await user.keyboard('{ArrowDown>}');
      await waitFor(() => expect(document.activeElement).not.toBe(from));
      await waitFor(() =>
        expect(document.activeElement!.getAttribute('aria-checked')).toBe('true'),
      );
      await user.keyboard('{/ArrowDown}');
    };
    await arrow();
    await arrow();
    expect(router.state.location.search['to']).toBeUndefined();
    // Esc on an option closes the list, back to „Weg suchen“; the process stays
    await user.keyboard('{Escape}');
    expect(within(process).queryByRole('radiogroup')).toBeNull();
    expect(document.activeElement).toBe(open);
    expect(open.getAttribute('aria-expanded')).toBe('false');
    expect(router.state.location.search['process']).toBe(ORDER.ref);
    // and in its search field too
    await user.click(open);
    await user.keyboard('{Escape}');
    expect(within(process).queryByRole('radiogroup')).toBeNull();
    expect(router.state.location.search['process']).toBe(ORDER.ref);
    // and from „Weg suchen“ itself, which stands beside the list, not in it
    await user.click(open);
    act(() => open.focus());
    await user.keyboard('{Escape}');
    expect(within(process).queryByRole('radiogroup')).toBeNull();
    expect(document.activeElement).toBe(open);
    expect(router.state.location.search['process']).toBe(ORDER.ref);
    // Enter on an option asks for the paths to it
    await user.click(open);
    await user.tab();
    await arrow();
    expect(router.state.location.search['to']).toBeUndefined();
    const target = document.activeElement!.getAttribute('data-value');
    expect(target).toBeTruthy();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(router.state.location.search['to']).toBe(target));
  }, 30_000);

  it('another process starts the process view afresh: „Weg suchen“ closed, its search empty', async () => {
    const { router, user } = setup(
      `/projects/demo/network?process=${encodeURIComponent(ORDER.ref)}`,
    );
    const process = await screen.findByTestId('network-process', {}, SLOW);
    await user.click(within(process).getByTestId('network-paths-open'));
    await user.type(within(process).getByRole('textbox', { name: 'Nach …' }), 'kredit');
    await user.click(within(await canvas()).getByRole('button', { name: 'Kreditprüfung' }));
    await waitFor(() => expect(router.state.location.search['process']).toBe(KREDIT.ref));
    const next = await screen.findByTestId('network-process');
    expect(within(next).getByTestId('network-process-name').textContent).toBe('Kreditprüfung');
    expect(within(next).queryByRole('textbox', { name: 'Nach …' })).toBeNull();
    expect(within(next).getByTestId('network-paths-open').getAttribute('aria-expanded')).toBe(
      'false',
    );
    expect(within(next).getByTestId('network-incoming')).toBeDefined();
  }, 30_000);

  it('a click on the start keeps the analysis on the drawing; another process drops it', async () => {
    const { router } = setup(
      `/projects/demo/network?process=${encodeURIComponent(KREDIT.ref)}&impact=dependents`,
      { routes: { [`GET ${IMPACT}`]: () => json(IMPACT_KREDIT) } },
    );
    const view = await screen.findByTestId('network-impact', {}, SLOW);
    await within(view).findAllByTestId('network-impact-row');
    const drawing = await canvas();
    await waitFor(() => expect(drawing.dataset['analysis']).not.toBe(''));
    await userEvent.click(within(drawing).getByRole('button', { name: 'Kreditprüfung' }));
    expect(router.state.location.search).toEqual({ process: KREDIT.ref, impact: 'dependents' });
    expect(screen.getByTestId('network-impact')).toBeTruthy();
    expect(screen.getByTestId('network-canvas').dataset['analysis']).not.toBe('');
    await userEvent.click(within(drawing).getByRole('button', { name: 'Order handling' }));
    await waitFor(() => expect(router.state.location.search).toEqual({ process: ORDER.ref }));
    expect(await screen.findByTestId('network-process')).toBeTruthy();
    expect(screen.getByTestId('network-canvas').dataset['analysis']).toBe('');
  }, 30_000);

  it.each([
    ['impact', `impact=dependents`, IMPACT, IMPACT_KREDIT, 'network-impact-row'],
    ['paths', `to=${encodeURIComponent(RECHNUNG.ref)}`, PATHS_URL, PATHS, 'network-path'],
  ] as const)(
    '%s asks again with the ETag and keeps its answer on a 304',
    async (_, query, route, body, row) => {
      const process = route === IMPACT ? KREDIT.ref : ORDER.ref;
      const { calls, queryClient } = setup(
        `/projects/demo/network?process=${encodeURIComponent(process)}&${query}`,
        {
          routes: {
            [`GET ${route}`]: (call) =>
              call.headers['if-none-match'] === '"s7-n1"'
                ? new Response(null, { status: 304 })
                : new Response(JSON.stringify(body), {
                    status: 200,
                    headers: { 'content-type': 'application/json', etag: '"s7-n1"' },
                  }),
          },
        },
      );
      const rows = await screen.findAllByTestId(row, {}, SLOW);
      await act(() => queryClient.invalidateQueries());
      const asked = () => calls.filter((c) => c.path === route);
      await waitFor(() => expect(asked()).toHaveLength(2));
      expect(asked()[0]!.headers['if-none-match']).toBeUndefined();
      expect(asked()[1]!.headers['if-none-match']).toBe('"s7-n1"');
      await waitFor(() => expect(screen.getAllByTestId(row)).toHaveLength(rows.length));
      expect(screen.queryByTestId('network-analysis-pending')).toBeNull();
    },
    30_000,
  );

  it('asks for no impact of a process the map does not know: the map says it is gone, once', async () => {
    const { calls, router } = setup(
      `/projects/demo/network?process=${encodeURIComponent('gone/model#P')}&impact=dependents`,
      { routes: { [`GET ${IMPACT}`]: () => problem(404, 'not-found') } },
    );
    await canvas();
    await waitFor(() => expect(router.state.location.search['process']).toBeUndefined());
    expect(router.state.location.search['impact']).toBeUndefined();
    expect(calls.filter((c) => c.path === IMPACT)).toEqual([]);
    expect(
      getToasts().filter((t) => t.title === '1 Prozess aus dem Link gibt es nicht mehr.'),
    ).toHaveLength(1);
  }, 30_000);

  it('the focus view with an analysis keeps „Ganzes Netz“ on the drawing', async () => {
    const { user } = setup(
      `/projects/demo/network?process=${encodeURIComponent(KREDIT.ref)}&focus=1&impact=dependents`,
      { routes: { [`GET ${IMPACT}`]: () => json(IMPACT_KREDIT) } },
    );
    await screen.findByTestId('network-impact', {}, SLOW);
    await waitFor(() => expect(screen.getByTestId('network-canvas').dataset['view']).toBe('focus'));
    // the impact view has no „Ganzes Netz“ of its own (UX review)
    expect(screen.queryByTestId('network-whole')).toBeNull();
    await user.click(await screen.findByTestId('network-whole-floating'));
    await waitFor(() =>
      expect(screen.getByTestId('network-canvas').dataset['view']).toBe('overview'),
    );
  }, 30_000);

  it('says what a search cut short leaves open: more paths, or one at all', async () => {
    const short = setup(
      `/projects/demo/network?process=${encodeURIComponent(ORDER.ref)}&to=${encodeURIComponent(RECHNUNG.ref)}`,
      {
        routes: {
          [`GET ${PATHS_URL}`]: () => json({ ...PATHS, pathCount: 2, complete: false }),
        },
      },
    );
    await screen.findAllByTestId('network-path', {}, SLOW);
    expect(screen.getByTestId('network-paths-found').textContent).toBe(
      'Mindestens 2 Wege, der kürzeste über 1 Verbindung',
    );
    // all found are shown: never „Mehr Wege als gezeigt.“, but the search's end
    expect(screen.queryByTestId('network-paths-more')).toBeNull();
    expect(screen.getByTestId('network-paths-truncated').textContent).toBe(
      'Die Suche endete vorzeitig; es können mehr sein.',
    );
    short.view.unmount();
    setup(
      `/projects/demo/network?process=${encodeURIComponent(ORDER.ref)}&to=${encodeURIComponent(RECHNUNG.ref)}`,
      { routes: { [`GET ${PATHS_URL}`]: () => json({ ...NO_PATH(null), complete: false }) } },
    );
    const none = await screen.findByTestId('network-no-path', {}, SLOW);
    expect(within(none).getByTestId('network-paths-truncated').textContent).toBe(
      'Die Suche endete vorzeitig; es kann einen Weg geben.',
    );
  }, 30_000);
});

describe('impact and paths for viewers and the demo (M5 §4.10, S5)', () => {
  it.each([
    ['a viewer', 'viewer' as const, LOCAL],
    ['the demo', 'viewer' as const, DEMO],
  ])(
    '%s sees the same analysis and writes nothing',
    async (_, role, health) => {
      const { calls, user } = setup(
        `/projects/demo/network?process=${encodeURIComponent(ORDER.ref)}`,
        {
          role,
          health,
          routes: {
            [`GET ${IMPACT}`]: (call) =>
              json({ ...IMPACT_ORDER, include: queryOf(call)['include'] ?? 'open' }),
            [`GET ${PATHS_URL}`]: () => json(PATHS),
          },
        },
      );
      await user.click(await screen.findByTestId('network-dependencies', {}, SLOW));
      const view = await screen.findByTestId('network-impact');
      expect(await within(view).findAllByTestId('network-impact-row')).toHaveLength(3);
      await user.click(within(view).getByTestId('network-include'));
      await user.click(within(view).getByTestId('network-back'));
      await user.click(await screen.findByTestId('network-paths-open'));
      await user.click(await screen.findByRole('radio', { name: 'Rechnungsstellung' }));
      await user.click(screen.getByTestId('network-paths-go'));
      expect(await screen.findAllByTestId('network-path')).toHaveLength(2);
      expect(calls.filter((c) => c.method !== 'GET')).toEqual([]);
      expect(document.body.textContent).not.toMatch(/rel_|prj_|mdl_/);
    },
    30_000,
  );
});

// ---------------------------------------------------------------- „Schritt“ (M5 §4.5, S6)

const CHAIN_URL = '/api/v1/projects/demo/value-chains/main';
/** The chain `main`: Vertrieb with two sub-steps, Logistik, Personal (support), in no order. */
const STEPS = [
  step({ elementId: 's-personal', name: 'Personal', kind: 'support' }),
  step({
    elementId: 's-faktura',
    name: 'Fakturierung',
    parentId: 's-vertrieb',
    path: ['Vertrieb', 'Fakturierung'],
    rank: 1,
  }),
  step({ elementId: 's-logistik', name: 'Logistik', rank: 1 }),
  step({
    elementId: 's-auftrag',
    name: 'Auftragsabwicklung',
    parentId: 's-vertrieb',
    path: ['Vertrieb', 'Auftragsabwicklung'],
  }),
  step({ elementId: 's-vertrieb', name: 'Vertrieb', childIds: ['s-auftrag', 's-faktura'] }),
];
const placed = (
  id: string,
  elementId: string,
  process: string,
  status: 'accepted' | 'proposed' | 'held' | 'rejected' | 'obsolete',
  stepLive = true,
) => placement({ id, elementId, process, status, stepLive });
const CHAIN = chainDetail({
  steps: STEPS,
  placements: [
    placed('plc_01', 's-auftrag', ORDER.ref, 'accepted'),
    placed('plc_02', 's-auftrag', KREDIT.ref, 'proposed'),
    placed('plc_03', 's-faktura', RECHNUNG.ref, 'held'),
    // accepted on Auftragsabwicklung wins under Vertrieb
    placed('plc_04', 's-faktura', ORDER.ref, 'proposed'),
    placed('plc_05', 's-faktura', KREDIT.ref, 'rejected'),
    placed('plc_06', 's-logistik', SHIP.ref, 'proposed'),
    placed('plc_07', 's-logistik', ORDER.ref, 'proposed'),
    placed('plc_08', 's-logistik', ALT.ref, 'accepted'),
    placed('plc_09', 's-logistik', 'lager/weg#P_Weg', 'accepted'),
    placed('plc_10', 's-auftrag', BESTELL.ref, 'proposed', false),
    placed('plc_11', 's-personal', BESTELL.ref, 'obsolete'),
  ],
});
const WITH_CHAIN = { [`GET ${CHAIN_URL}`]: () => json(CHAIN) };
const toggleOf = async () => within(await panel()).findByTestId('network-step-toggle', {}, SLOW);
const optionTexts = () => screen.getAllByTestId('network-step-option').map((o) => o.textContent);
const option = (value: string) =>
  screen.getAllByTestId('network-step-option').find((o) => o.dataset['value'] === value)!;
const stepRows = () =>
  within(screen.getByTestId('network-step-processes'))
    .getAllByRole('listitem')
    .map((li) => li.textContent);
/** Radix checks the option an arrow key reaches, in a timeout while the key is down (S5). */
async function arrowDown(user: ReturnType<typeof userEvent.setup>) {
  const from = document.activeElement;
  await user.keyboard('{ArrowDown>}');
  await waitFor(() => expect(document.activeElement).not.toBe(from));
  await waitFor(() => expect(document.activeElement!.getAttribute('aria-checked')).toBe('true'));
  await user.keyboard('{/ArrowDown}');
}

describe('„Schritt“ in the map’s URL (M5 §4.5, S6)', () => {
  it('keeps a step and from=step with it, drops from=step alone, and keeps both on the way back', () => {
    expect(parseNetworkSearch({ step: 's-auftrag', from: 'step' })).toEqual({
      step: 's-auftrag',
      from: 'step',
    });
    expect(parseNetworkSearch({ from: 'step' })).toEqual({});
    expect(parseNetworkSearch({ step: '  ', from: 'step' })).toEqual({});
    expect(parseNetworkSearch({ step: 42 })).toEqual({});
    expect(parseNetworkSearch({ step: 's-auftrag', from: 'network' })).toEqual({
      step: 's-auftrag',
    });
    const map = mapStateOf({ step: 's-auftrag', from: 'step', view: 'list', process: ORDER.ref });
    expect(map).toEqual({ step: 's-auftrag', from: 'step', view: 'list' });
    expect(parseMapState(map, ORDER.ref)).toEqual(map);
    expect(parseMapState({ from: 'step', view: 'list' }, undefined)).toEqual({ view: 'list' });
  });
});

describe('„Schritt“ on the map (M5 §4.5, S6)', () => {
  it('„Alle Schritte“ by default, above „Am stärksten verbunden“; the chain is asked once', async () => {
    const { calls } = setup('/projects/demo/network', { routes: WITH_CHAIN });
    const toggle = await toggleOf();
    expect(toggle.textContent).toBe('Alle Schritte');
    expect(toggle.getAttribute('aria-label')).toBe('Schritt: Alle Schritte');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    const aside = await panel();
    const top = within(aside).getByTestId('network-top');
    const counts = within(aside).getByTestId('network-counts');
    expect(toggle.compareDocumentPosition(counts) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(toggle.compareDocumentPosition(top) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect((await canvas()).dataset['step']).toBeUndefined();
    expect(within(aside).queryByTestId('network-step-count')).toBeNull();
    expect(calls.filter((c) => c.path === CHAIN_URL)).toHaveLength(1);
  }, 30_000);

  it('lists every top-level step, a chosen one’s sub-steps under it; the arrow keys only move, Enter chooses, Esc closes', async () => {
    const { router, user } = setup('/projects/demo/network', { routes: WITH_CHAIN });
    const toggle = await toggleOf();
    await user.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('radiogroup', { name: 'Schritt wählen' })).toBeTruthy();
    // counts as text: the processes on the map each step selects, its sub-steps' included
    expect(optionTexts()).toEqual([
      'Alle Schritte',
      'Vertrieb3 Prozesse',
      'Logistik3 Prozesse',
      'Personal0 Prozesse',
    ]);
    // two of the five are sub-steps, which the search finds
    const line = () => screen.queryByTestId('network-step-options-shown')?.textContent;
    expect(line()).toBe('3 von 5 gezeigt; die Suche findet auch die Unterschritte.');
    expect(option('@all').getAttribute('aria-checked')).toBe('true');
    // the search box has the focus; Tab reaches the checked option
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Schritt suchen' }));
    await user.tab();
    expect(document.activeElement).toBe(option('@all'));
    await arrowDown(user);
    await arrowDown(user);
    expect(router.state.location.search['step']).toBeUndefined();
    expect(toggle.textContent).toBe('Alle Schritte');
    // Esc closes the list, back on the button; nothing chosen
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('radiogroup', { name: 'Schritt wählen' })).toBeNull();
    expect(document.activeElement).toBe(toggle);
    expect(router.state.location.search['step']).toBeUndefined();
    // Enter on an option chooses it and closes the list
    await user.click(toggle);
    await user.tab();
    await arrowDown(user);
    expect(document.activeElement).toBe(option('s-vertrieb'));
    await user.keyboard('{Enter}');
    await waitFor(() => expect(router.state.location.search['step']).toBe('s-vertrieb'));
    expect(screen.queryByRole('radiogroup', { name: 'Schritt wählen' })).toBeNull();
    expect(document.activeElement).toBe(toggle);
    expect(toggle.textContent).toBe('Vertrieb');
    // under the chosen step its sub-steps, so every step is there: no line
    await user.click(toggle);
    expect(optionTexts()).toEqual([
      'Alle Schritte',
      'Vertrieb3 Prozesse',
      'Vertrieb › Auftragsabwicklung2 Prozesse',
      'Vertrieb › Fakturierung2 Prozesse',
      'Logistik3 Prozesse',
      'Personal0 Prozesse',
    ]);
    expect(option('s-vertrieb').getAttribute('aria-checked')).toBe('true');
    expect(line()).toBeUndefined();
    // the search narrows the list
    await user.type(screen.getByRole('textbox', { name: 'Schritt suchen' }), 'faktur');
    expect(optionTexts()).toEqual(['Vertrieb › Fakturierung2 Prozesse']);
    expect(line()).toBeUndefined();
  }, 30_000);

  it('a click on an option or „Schritt zeigen“ chooses; „Alle Schritte“ drops the step', async () => {
    const { router, user } = setup('/projects/demo/network', { routes: WITH_CHAIN });
    const toggle = await toggleOf();
    // a sub-step by the search, or under its step once that is chosen
    await user.click(toggle);
    await user.type(screen.getByRole('textbox', { name: 'Schritt suchen' }), 'auftrag');
    await user.click(option('s-auftrag'));
    await waitFor(() => expect(router.state.location.search['step']).toBe('s-auftrag'));
    expect(toggle.textContent).toBe('Vertrieb › Auftragsabwicklung');
    // a path too long for the button is cut in the steps above, before the step's own name, and
    // whole in its tooltip
    expect([...toggle.querySelector('span')!.children].map((el) => el.textContent)).toEqual([
      'Vertrieb',
      ' › Auftragsabwicklung',
    ]);
    expect(toggle.getAttribute('title')).toBe('Vertrieb › Auftragsabwicklung');
    // „Schritt zeigen“ takes the option the arrow keys checked (a screen reader's way)
    await user.click(toggle);
    await user.tab();
    await arrowDown(user);
    expect(router.state.location.search['step']).toBe('s-auftrag');
    await user.click(screen.getByTestId('network-step-go'));
    await waitFor(() => expect(router.state.location.search['step']).toBe('s-faktura'));
    await user.click(toggle);
    await user.click(option('@all'));
    await waitFor(() => expect(router.state.location.search['step']).toBeUndefined());
    expect(toggle.textContent).toBe('Alle Schritte');
    expect(screen.queryByTestId('network-step-count')).toBeNull();
  }, 30_000);

  it('a search that hides the checked step checks its first match: „Schritt zeigen“ and Enter take it', async () => {
    const { router, user } = setup('/projects/demo/network?step=s-logistik', {
      routes: WITH_CHAIN,
    });
    const toggle = await toggleOf();
    await waitFor(() => expect(toggle.textContent).toBe('Logistik'));
    await user.click(toggle);
    const box = screen.getByRole('textbox', { name: 'Schritt suchen' });
    expect(option('s-logistik').getAttribute('aria-checked')).toBe('true');
    // „Logistik“ hidden by the search: the one match is checked, and „Schritt zeigen“ takes it
    // (S6's reviews: it chose the hidden „Logistik“)
    await user.type(box, 'faktur');
    expect(optionTexts()).toEqual(['Vertrieb › Fakturierung2 Prozesse']);
    expect(option('s-faktura').getAttribute('aria-checked')).toBe('true');
    await user.click(screen.getByTestId('network-step-go'));
    await waitFor(() => expect(router.state.location.search['step']).toBe('s-faktura'));
    expect(toggle.textContent).toBe('Vertrieb › Fakturierung');
    // a search the checked step still matches keeps it
    await user.click(toggle);
    await user.type(screen.getByRole('textbox', { name: 'Schritt suchen' }), 'vertrieb');
    expect(option('s-faktura').getAttribute('aria-checked')).toBe('true');
    // Enter in the search box chooses the checked match, the first one after typing
    await user.clear(screen.getByRole('textbox', { name: 'Schritt suchen' }));
    await user.type(screen.getByRole('textbox', { name: 'Schritt suchen' }), 'auftrag{Enter}');
    await waitFor(() => expect(router.state.location.search['step']).toBe('s-auftrag'));
    expect(screen.queryByRole('radiogroup', { name: 'Schritt wählen' })).toBeNull();
    expect(document.activeElement).toBe(toggle);
    // nothing matches: nothing to choose, Enter does nothing
    await user.click(toggle);
    await user.type(screen.getByRole('textbox', { name: 'Schritt suchen' }), 'zzz');
    expect(screen.getByText('Nichts passt zur Suche.')).toBeTruthy();
    expect(screen.getByTestId('network-step-go').hasAttribute('disabled')).toBe(true);
    await user.keyboard('{Enter}');
    expect(screen.getByRole('textbox', { name: 'Schritt suchen' })).toBeTruthy();
    expect(router.state.location.search['step']).toBe('s-auftrag');
  }, 30_000);

  it('beside „Liste“ the picker lists the same steps, and „Schritt zeigen“ never takes one it does not show', async () => {
    const { router, user } = setup('/projects/demo/network?view=list&step=s-logistik', {
      routes: WITH_CHAIN,
    });
    const toggle = await toggleOf();
    await waitFor(() => expect(toggle.textContent).toBe('Logistik'));
    await user.click(toggle);
    const top = ['Alle Schritte', 'Vertrieb3 Prozesse', 'Logistik3 Prozesse', 'Personal0 Prozesse'];
    expect(optionTexts()).toEqual(top);
    // a sub-step the search found and checked is not listed once the search is cleared: the chosen
    // step takes its place
    const box = screen.getByRole('textbox', { name: 'Schritt suchen' });
    await user.type(box, 'faktur');
    expect(option('s-faktura').getAttribute('aria-checked')).toBe('true');
    await user.clear(box);
    expect(optionTexts()).toEqual(top);
    expect(option('s-logistik').getAttribute('aria-checked')).toBe('true');
    await user.click(screen.getByTestId('network-step-go'));
    expect(screen.queryByRole('radiogroup', { name: 'Schritt wählen' })).toBeNull();
    expect(router.state.location.search['step']).toBe('s-logistik');
  }, 30_000);

  it('the picker opens at the chosen step, which may stand below what its box shows at once', async () => {
    // jsdom lays nothing out: every option `height` px high, the list's box at 200
    const rowOf = (el: HTMLElement) =>
      el.getAttribute('role') === 'radio' ? [...el.parentElement!.children].indexOf(el) : null;
    let height = 37;
    const spies = [
      vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (
        this: HTMLElement,
      ) {
        return 200 + (rowOf(this) ?? 0) * height;
      }),
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
        this: HTMLElement,
      ) {
        return rowOf(this) === null ? 256 : height;
      }),
    ];
    try {
      const { user } = setup('/projects/demo/network?step=s-personal', { routes: WITH_CHAIN });
      const toggle = await toggleOf();
      await waitFor(() => expect(toggle.textContent).toBe('Personal'));
      const list = () => screen.getByRole('radiogroup', { name: 'Schritt wählen' });
      await user.click(toggle);
      // „Personal“ is the fourth of the four: the box starts at the one above it
      expect(list().scrollTop).toBe(2 * 37);
      // options so high (a long path wraps) that the box does not hold two: the chosen one still
      // stands one line below the box's top, so it shows to its end, where its own name is
      await user.click(toggle);
      height = 137;
      await user.click(toggle);
      expect(list().scrollTop).toBe(3 * 137 - 37);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  }, 30_000);

  it('opened on a sub-step, the picker shows the way down to it, checked; the line stays true', async () => {
    const { user } = setup('/projects/demo/network?view=list&step=s-tief', {
      routes: {
        [`GET ${CHAIN_URL}`]: () =>
          json({
            ...CHAIN,
            steps: [
              ...STEPS.map((s) =>
                s.elementId === 's-auftrag'
                  ? { ...s, childIds: ['s-tief'] }
                  : s.elementId === 's-personal'
                    ? { ...s, childIds: Array.from({ length: 30 }, (_, i) => `s-p${i}`) }
                    : s,
              ),
              step({
                elementId: 's-tief',
                name: 'Bonität',
                parentId: 's-auftrag',
                path: ['Vertrieb', 'Auftragsabwicklung', 'Bonität'],
              }),
              ...Array.from({ length: 30 }, (_, i) =>
                step({
                  elementId: `s-p${i}`,
                  name: `Stelle ${i}`,
                  parentId: 's-personal',
                  path: ['Personal', `Stelle ${i}`],
                  rank: i,
                }),
              ),
            ],
          }),
      },
    });
    const toggle = await toggleOf();
    await waitFor(() => expect(toggle.textContent).toContain('Bonität'));
    await user.click(toggle);
    expect(optionTexts()).toEqual([
      'Alle Schritte',
      'Vertrieb3 Prozesse',
      'Vertrieb › Auftragsabwicklung2 Prozesse',
      'Vertrieb › Auftragsabwicklung › Bonität0 Prozesse',
      'Vertrieb › Fakturierung2 Prozesse',
      'Logistik3 Prozesse',
      'Personal0 Prozesse',
    ]);
    expect(option('s-tief').getAttribute('aria-checked')).toBe('true');
    const line = () => screen.getByTestId('network-step-options-shown').textContent;
    expect(line()).toBe('6 von 36 gezeigt; die Suche findet auch die Unterschritte.');
    // a search with more matches than it lists says how many there are
    await user.type(screen.getByRole('textbox', { name: 'Schritt suchen' }), 'stelle');
    expect(optionTexts()).toHaveLength(12);
    expect(line()).toBe('12 von 30 gezeigt; die Suche grenzt weiter ein.');
  }, 30_000);

  it('a step with sub-steps: its processes and theirs, marked „vorgeschlagen“ or „vorgemerkt“', async () => {
    const { router, user } = setup('/projects/demo/network?step=s-vertrieb', {
      routes: WITH_CHAIN,
    });
    expect((await toggleOf()).textContent).toBe('Vertrieb');
    expect((await screen.findByTestId('network-step-count')).textContent).toBe(
      '3 Prozesse auf diesem Schritt, 1 vorgeschlagen, 1 vorgemerkt.',
    );
    // accepted on Auftragsabwicklung, proposed on Fakturierung: Order handling is accepted here
    expect(stepRows()).toEqual([
      'Kreditprüfung · Pool „Nordwind Handel – Kreditmanagement“vorgeschlagen',
      'Order handling',
      'Rechnungsstellungvorgemerkt',
    ]);
    const list = screen.getByTestId('network-step-processes');
    expect(
      within(list)
        .getByRole('button', { name: /^Rechnungsstellung/ })
        .getAttribute('aria-label'),
    ).toBe('Rechnungsstellung, vorgemerkt');
    expect(screen.getByTestId('network-step').textContent).toContain(
      'Blass ist, was nicht auf dem Schritt liegt und kein Treffer der Suche ist, solange nichts gewählt ist.',
    );
    // the mark beside a name is said once, by the button's name
    expect(
      within(list)
        .getAllByText('vorgemerkt')
        .every((el) => el.getAttribute('aria-hidden') === 'true'),
    ).toBe(true);
    const drawing = await canvas();
    expect(drawing.dataset['step']).toBe([KREDIT.ref, ORDER.ref, RECHNUNG.ref].sort().join(','));
    // a process of the step: the process view says where it lies; the drawing its neighbourhood
    await user.click(within(list).getByRole('button', { name: /^Kreditprüfung/ }));
    await waitFor(() => expect(router.state.location.search['process']).toBe(KREDIT.ref));
    expect((await screen.findByTestId('network-step-note')).textContent).toBe(
      'Auf dem Schritt „Vertrieb“, vorgeschlagen. Solange etwas gewählt ist, zeigt die Zeichnung den Schritt nicht.',
    );
    expect(drawing.dataset['selection']).toBe(KREDIT.ref);
    expect(router.state.location.search['step']).toBe('s-vertrieb');
    // back to the overview, the step still chosen
    await user.click(screen.getByRole('button', { name: /Zur Übersicht/ }));
    expect(await screen.findByTestId('network-step-count')).toBeTruthy();
    // a process off the step
    await user.click(within(drawing).getByRole('button', { name: 'Parcel shipping' }));
    expect((await screen.findByTestId('network-step-note')).textContent).toBe(
      'Nicht auf dem Schritt „Vertrieb“. Solange etwas gewählt ist, zeigt die Zeichnung den Schritt nicht.',
    );
  }, 30_000);

  it('a process on several steps is under each; one off the map is counted, an empty step says so', async () => {
    const { user } = setup('/projects/demo/network?step=s-logistik', { routes: WITH_CHAIN });
    expect((await screen.findByTestId('network-step-count', {}, SLOW)).textContent).toBe(
      // „Altes Verfahren“ is on the step, and on the drawing only with „Prozesse ohne Verbindung
      // zeigen“
      '3 Prozesse auf diesem Schritt, 2 vorgeschlagen, 1 ohne Verbindung; 1 Prozess nicht im Netz.',
    );
    expect(stepRows()).toEqual([
      'Altes Verfahren',
      'Order handlingvorgeschlagen',
      'Parcel shippingvorgeschlagen',
    ]);
    const toggle = await toggleOf();
    await user.click(toggle);
    await user.type(screen.getByRole('textbox', { name: 'Schritt suchen' }), 'auftrag');
    await user.click(option('s-auftrag'));
    await waitFor(() =>
      expect(stepRows()).toEqual([
        'Kreditprüfung · Pool „Nordwind Handel – Kreditmanagement“vorgeschlagen',
        'Order handling',
      ]),
    );
    await user.click(toggle);
    await user.click(option('s-personal'));
    await waitFor(() =>
      expect(screen.getByTestId('network-step-count').textContent).toBe(
        'Auf diesem Schritt liegt kein Prozess im Netz.',
      ),
    );
    expect(screen.queryByTestId('network-step-processes')).toBeNull();
    // the drawing dims every process then
    expect((await canvas()).dataset['step']).toBe('');
  }, 30_000);

  it('without a chain (404) „Schritt“ is not there, and ?step= with from=step goes with a note', async () => {
    const { router } = setup('/projects/demo/network?step=s-auftrag&from=step');
    await canvas();
    await waitFor(() => expect(router.state.location.search['step']).toBeUndefined());
    expect(router.state.location.search['from']).toBeUndefined();
    expect(getToasts().map((t) => t.title)).toContain('1 Schritt aus dem Link gibt es nicht mehr.');
    const aside = await panel();
    expect(within(aside).queryByTestId('network-step')).toBeNull();
    expect(within(aside).queryByTestId('network-step-error')).toBeNull();
    expect(
      within(screen.getByTestId('network-header')).getByTestId('canvas-back').textContent,
    ).toBe('Demo');
    expect((await canvas()).dataset['step']).toBeUndefined();
  }, 30_000);

  it('a step that is no longer live goes with a note; „Schritt“ stays', async () => {
    const { router } = setup('/projects/demo/network?step=s-weg&from=step', {
      routes: WITH_CHAIN,
    });
    await waitFor(() => expect(router.state.location.search['step']).toBeUndefined());
    expect(router.state.location.search['from']).toBeUndefined();
    expect(getToasts().map((t) => t.title)).toContain('1 Schritt aus dem Link gibt es nicht mehr.');
    expect((await toggleOf()).textContent).toBe('Alle Schritte');
  }, 30_000);

  it('a cached chain without the link’s step waits for the fresh answer, which has it', async () => {
    // the tab cached the chain before the step was added elsewhere (S6's reviews: the link's
    // step went with „1 Schritt … gibt es nicht mehr.“ before the refetch answered)
    const added = step({
      elementId: 's-neu',
      name: 'Neuer Schritt',
      parentId: 's-vertrieb',
      path: ['Vertrieb', 'Neuer Schritt'],
      rank: 2,
    });
    let answer: (response: Response) => void = () => undefined;
    const { router } = setup('/projects/demo/network?step=s-neu&from=step', {
      seed: (client) => client.setQueryData(valueChainQuery('demo').queryKey, CHAIN),
      routes: {
        [`GET ${CHAIN_URL}`]: () =>
          new Promise<Response>((resolve) => {
            answer = resolve;
          }),
      },
    });
    await canvas();
    await toggleOf();
    expect(router.state.location.search['step']).toBe('s-neu');
    expect(getToasts().map((t) => t.title)).not.toContain(
      '1 Schritt aus dem Link gibt es nicht mehr.',
    );
    const steps = CHAIN.steps.map((s) =>
      s.elementId === 's-vertrieb' ? { ...s, childIds: [...s.childIds, 's-neu'] } : s,
    );
    answer(json({ ...CHAIN, steps: [...steps, added] }));
    const toggle = await toggleOf();
    await waitFor(() => expect(toggle.textContent).toBe('Vertrieb › Neuer Schritt'));
    expect(router.state.location.search).toEqual({ step: 's-neu', from: 'step' });
    expect(getToasts().map((t) => t.title)).not.toContain(
      '1 Schritt aus dem Link gibt es nicht mehr.',
    );
    expect(
      within(screen.getByTestId('network-header')).getByTestId('canvas-back').textContent,
    ).toBe('Neuer Schritt');
  }, 30_000);

  it('known to have no chain, a failed refetch brings no error for a „Schritt“ that is not there', async () => {
    const routes = {
      [`GET ${CHAIN_URL}`]: () => json({ title: 'Kaputt', status: 500, code: 'internal' }, 500),
    };
    const { queryClient } = setup('/projects/demo/network', {
      routes,
      seed: (client) => client.setQueryData(valueChainQuery('demo').queryKey, null),
    });
    const aside = await panel();
    await waitFor(() =>
      expect(queryClient.getQueryState(valueChainQuery('demo').queryKey)?.status).toBe('error'),
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(within(aside).queryByTestId('network-step-error')).toBeNull();
  }, 30_000);

  it('explains in „Legende“ what a step dims, in every view of the panel', async () => {
    const { router, user } = setup('/projects/demo/network', {
      routes: { ...WITH_CHAIN, [`GET ${BASE}/impact`]: () => json(IMPACT_KREDIT) },
    });
    await toggleOf();
    for (const search of [
      {},
      { process: KREDIT.ref },
      { process: KREDIT.ref, impact: 'dependents' as const },
    ]) {
      await act(() =>
        router.navigate({ to: '/projects/$project/network', params: { project: 'demo' }, search }),
      );
      const aside = await panel();
      const view =
        'process' in search
          ? 'impact' in search
            ? 'network-impact'
            : 'network-process'
          : 'network-overview';
      const body = await within(aside).findByTestId(view);
      await user.click(within(body).getByTestId('network-legend-toggle'));
      await waitFor(() => expect(body.textContent).toContain('Mit einem „Schritt“ ist blass'));
    }
  }, 30_000);

  it('a chain that fails to load: „Schritt“ says why, ?step= stays and marks nothing', async () => {
    const { router } = setup('/projects/demo/network?step=s-auftrag', {
      routes: {
        [`GET ${CHAIN_URL}`]: () =>
          json({ title: 'Internal Server Error', status: 500, code: 'internal' }, 500),
      },
    });
    const error = await within(await panel()).findByTestId('network-step-error', {}, SLOW);
    expect(error.textContent).not.toBe('');
    expect(router.state.location.search['step']).toBe('s-auftrag');
    expect((await canvas()).dataset['step']).toBeUndefined();
    expect(getToasts().map((t) => t.title)).not.toContain(
      '1 Schritt aus dem Link gibt es nicht mehr.',
    );
  }, 30_000);

  it('opened from the step view: the crumb leads back to it, the links out keep the step', async () => {
    const { router, user } = setup('/projects/demo/network?step=s-auftrag&from=step', {
      routes: WITH_CHAIN,
    });
    const header = await screen.findByTestId('network-header', {}, SLOW);
    await waitFor(() =>
      expect(within(header).getByTestId('canvas-back').textContent).toBe('Auftragsabwicklung'),
    );
    expect(within(header).getByTestId('canvas-back').getAttribute('href')).toBe(
      '/projects/demo/value-chain/steps/s-auftrag',
    );
    // a screen reader hears that the crumb names a step, not a process
    expect(within(header).getByTestId('canvas-back').getAttribute('aria-label')).toBe(
      'Schritt „Auftragsabwicklung“',
    );
    // „Im Modell öffnen“ carries the map's state, the step and its way back with it
    await user.click(within(await canvas()).getByRole('button', { name: 'Order handling' }));
    const open = await screen.findByTestId('network-open-model');
    expect(JSON.parse(searchOf(open.getAttribute('href'))['map']!)).toEqual({
      step: 's-auftrag',
      from: 'step',
    });
    await user.click(screen.getByRole('button', { name: /Zur Übersicht/ }));
    // another step: the crumb no longer names where the map was opened from
    await user.click(await toggleOf());
    await user.click(option('s-logistik'));
    await waitFor(() => expect(router.state.location.search['step']).toBe('s-logistik'));
    expect(router.state.location.search['from']).toBeUndefined();
    expect(within(header).getByTestId('canvas-back').textContent).toBe('Demo');
  }, 30_000);

  it('„Liste“: only the connections touching the step’s processes, with their marks; paging starts over', async () => {
    const { router, user } = setup('/projects/demo/network?view=list&shown=80', {
      routes: WITH_CHAIN,
    });
    const list = await screen.findByTestId('network-list', {}, SLOW);
    const labels = () =>
      within(list)
        .getAllByTestId('network-row')
        .map((r) => within(r).getAllByRole('button')[0]!.getAttribute('aria-label'));
    const all = labels();
    expect(within(list).getByTestId('network-list-unconnected')).toBeTruthy();
    await user.click(await toggleOf());
    await user.type(screen.getByRole('textbox', { name: 'Schritt suchen' }), 'auftrag');
    await user.click(option('s-auftrag'));
    await waitFor(() => expect(router.state.location.search['step']).toBe('s-auftrag'));
    expect(router.state.location.search['shown']).toBeUndefined();
    // the rows that touch Order handling or Kreditprüfung, in the order they had
    expect(labels()).toEqual(all.filter((l) => /Order handling|Kreditprüfung/.test(l ?? '')));
    expect(labels().length).toBeLessThan(all.length);
    const call = within(list)
      .getAllByTestId('network-row')
      .find((r) => r.textContent?.startsWith('Order handlingAufruf'))!;
    expect(call.textContent).toContain('Auf dem Schritt: Kreditprüfung vorgeschlagen');
    // Altes Verfahren is not on Auftragsabwicklung: no section „Prozesse ohne Verbindung“
    expect(within(list).queryByTestId('network-list-unconnected')).toBeNull();
    // beside „Liste“ the top 5 and the open ends fold, the step's processes take their place
    const aside = await panel();
    expect(within(aside).queryByTestId('network-top')).toBeNull();
    expect(within(aside).queryByTestId('network-open-ends')).toBeNull();
    expect(screen.getByTestId('network-step').textContent).toContain(
      '„Liste“ zeigt nur ihre Verbindungen.',
    );
    // Logistik holds Altes Verfahren
    await user.click(await toggleOf());
    await user.click(option('s-logistik'));
    await waitFor(() =>
      expect(within(list).getByTestId('network-list-unconnected').textContent).toContain(
        'Prozesse ohne Verbindung1',
      ),
    );
  }, 30_000);

  it('„Schritt einpassen“ fits the step’s processes while nothing is selected, none when it has none drawn', async () => {
    const { router, user } = setup('/projects/demo/network?step=s-auftrag', {
      routes: WITH_CHAIN,
    });
    await screen.findByTestId('network-step-count', {}, SLOW);
    await canvas();
    const fit = await screen.findByRole('button', { name: 'Schritt einpassen' });
    expect(fit.getAttribute('title')).toBe('Schritt einpassen');
    await waitFor(() => expect(fit.hasAttribute('disabled')).toBe(false));
    await user.click(fit);
    expect(net.calls).toContain('fitSelection');
    // a selected process: the selection again
    await user.click(within(await canvas()).getByRole('button', { name: 'Order handling' }));
    await waitFor(() => expect(fit.getAttribute('aria-label')).toBe('Auswahl einpassen'));
    expect(fit.hasAttribute('disabled')).toBe(false);
    await user.click(screen.getByRole('button', { name: /Zur Übersicht/ }));
    // a step with no process on the map: nothing to fit (it fitted the whole drawing)
    await user.click(await toggleOf());
    await user.click(option('s-personal'));
    await waitFor(() => expect(router.state.location.search['step']).toBe('s-personal'));
    expect(fit.getAttribute('aria-label')).toBe('Schritt einpassen');
    expect(fit.hasAttribute('disabled')).toBe(true);
    // Logistik's „Altes Verfahren“ has no connection: on the drawing only with the strip, the
    // rest of the step is drawn anyway
    await user.click(await toggleOf());
    await user.click(option('s-logistik'));
    await waitFor(() => expect(fit.hasAttribute('disabled')).toBe(false));
    await user.click(await toggleOf());
    await user.click(option('@all'));
    await waitFor(() => expect(fit.hasAttribute('disabled')).toBe(true));
    expect(fit.getAttribute('aria-label')).toBe('Auswahl einpassen');
  }, 30_000);

  it('„Schritt einpassen“ for a step whose only process has no connection: with the strip only', async () => {
    const lone = chainDetail({
      steps: STEPS,
      placements: [placed('plc_01', 's-personal', ALT.ref, 'accepted')],
    });
    const { router, user } = setup('/projects/demo/network?step=s-personal', {
      routes: { [`GET ${CHAIN_URL}`]: () => json(lone) },
    });
    await screen.findByTestId('network-step-count', {}, SLOW);
    await canvas();
    const fit = await screen.findByRole('button', { name: 'Schritt einpassen' });
    expect(fit.hasAttribute('disabled')).toBe(true);
    // „Mehr › Prozesse ohne Verbindung zeigen“ draws the strip, and „Altes Verfahren“ on it
    await user.click(screen.getByTestId('network-more'));
    await user.click(
      screen.getByRole('menuitemcheckbox', { name: 'Prozesse ohne Verbindung zeigen' }),
    );
    await waitFor(() => expect(router.state.location.search['unconnected']).toBe(1));
    await waitFor(() => expect(fit.hasAttribute('disabled')).toBe(false));
  }, 30_000);

  it('with the search, the filters, an analysis and the focus view the drawing gets each, the step too', async () => {
    const { router, user } = setup(
      `/projects/demo/network?step=s-logistik&q=kredit&status=accepted`,
      {
        routes: {
          ...WITH_CHAIN,
          [`GET ${IMPACT}`]: (call) =>
            json({ ...IMPACT_ORDER, include: queryOf(call)['include'] ?? 'open' }),
        },
      },
    );
    await screen.findByTestId('network-step-count', {}, SLOW);
    const drawing = await canvas();
    // the search outlines its hit, the filters hide by status; the step dims the rest (a process
    // the map lacks goes along, the drawing leaves it out)
    const logistik = [ALT.ref, 'lager/weg#P_Weg', ORDER.ref, SHIP.ref].sort().join(',');
    expect(drawing.dataset['hits']).toContain(KREDIT.ref);
    expect(drawing.dataset['statuses']).toBe('accepted');
    expect(drawing.dataset['step']).toBe(logistik);
    // the analysis of a process: the drawing gets both, and dims by the analysis (drawingState)
    await user.click(within(drawing).getByRole('button', { name: 'Order handling' }));
    await user.click(await screen.findByTestId('network-dependencies'));
    await screen.findByTestId('network-impact');
    await waitFor(() => expect(drawing.dataset['analysis']).not.toBe(''));
    expect(drawing.dataset['step']).toBe(logistik);
    // the focus view of the process: its note says where it lies
    await user.click(screen.getByTestId('network-back'));
    await user.click(await screen.findByTestId('network-focus'));
    await waitFor(() => expect(router.state.location.search['focus']).toBe(1));
    await waitFor(() => expect(screen.getByTestId('network-canvas').dataset['view']).toBe('focus'));
    expect(screen.getByTestId('network-step-note').textContent).toBe(
      'Auf dem Schritt „Logistik“, vorgeschlagen. Solange etwas gewählt ist, zeigt die Zeichnung den Schritt nicht.',
    );
    expect(router.state.location.search['step']).toBe('s-logistik');
  }, 30_000);

  it('the impact, paths and edge views say where they lie on the step and that the drawing does not show it', async () => {
    // S5's hand-over: a step's dimming and an analysis's marks never meet unexplained
    const { router, user } = setup(
      `/projects/demo/network?step=s-auftrag&process=${encodeURIComponent(ORDER.ref)}&impact=dependencies`,
      {
        routes: {
          ...WITH_CHAIN,
          [`GET ${IMPACT}`]: () => json(IMPACT_ORDER),
          [`GET ${PATHS_URL}`]: () => json(PATHS),
        },
      },
    );
    const impact = await screen.findByTestId('network-impact', {}, SLOW);
    expect((await within(impact).findByTestId('network-step-note', {}, SLOW)).textContent).toBe(
      'Auf dem Schritt „Auftragsabwicklung“. Solange etwas gewählt ist, zeigt die Zeichnung den Schritt nicht.',
    );
    // the paths view of a process off the step
    await act(() =>
      router.navigate({
        to: '/projects/demo/network',
        params: { project: 'demo' },
        search: { step: 's-auftrag', process: ORDER.ref, to: RECHNUNG.ref },
      } as never),
    );
    const paths = await screen.findByTestId('network-paths-view', {}, SLOW);
    expect((await within(paths).findByTestId('network-step-note')).textContent).toBe(
      'Auf dem Schritt „Auftragsabwicklung“. Solange etwas gewählt ist, zeigt die Zeichnung den Schritt nicht.',
    );
    // an edge: the ends that lie on the step, with their marks
    await act(() =>
      router.navigate({
        to: '/projects/demo/network',
        params: { project: 'demo' },
        search: { step: 's-auftrag', edge: CALL.key },
      } as never),
    );
    const edge = await screen.findByTestId('network-edge', {}, SLOW);
    expect(within(edge).getByTestId('network-step-note').textContent).toBe(
      'Auf dem Schritt „Auftragsabwicklung“: Order handling, Kreditprüfung vorgeschlagen. Solange etwas gewählt ist, zeigt die Zeichnung den Schritt nicht.',
    );
    // an edge with no end on the step
    await act(() =>
      router.navigate({
        to: '/projects/demo/network',
        params: { project: 'demo' },
        search: { step: 's-auftrag', edge: SHIPPED.key },
      } as never),
    );
    await waitFor(() =>
      expect(screen.getByTestId('network-step-note').textContent).toBe(
        'Nicht auf dem Schritt „Auftragsabwicklung“. Solange etwas gewählt ist, zeigt die Zeichnung den Schritt nicht.',
      ),
    );
    // „Alle Schritte“: no note
    await user.click(screen.getByRole('button', { name: /Zur Übersicht|Zurück/ }));
    await user.click(await toggleOf());
    await user.click(option('@all'));
    await waitFor(() => expect(router.state.location.search['step']).toBeUndefined());
    await act(() =>
      router.navigate({
        to: '/projects/demo/network',
        params: { project: 'demo' },
        search: { edge: CALL.key },
      } as never),
    );
    await screen.findByTestId('network-edge');
    expect(screen.queryByTestId('network-step-note')).toBeNull();
  }, 30_000);

  it('with a filter that hides the selected edge’s line both notes hold, and the step waits for no selection', async () => {
    // „Status“ and „Art“ hide, a step dims: „Angenommen“ alone takes the proposed message off the
    // drawing, so neither it nor the step is what the drawing shows
    const { router, user } = setup(
      `/projects/demo/network?step=s-auftrag&status=accepted&edge=${encodeURIComponent(GENERIC.key)}`,
      { routes: WITH_CHAIN },
    );
    const edge = await screen.findByTestId('network-edge', {}, SLOW);
    expect((await within(edge).findByTestId('network-edge-hidden', {}, SLOW)).textContent).toBe(
      'In der Zeichnung blenden die Filter diese Verbindung aus.',
    );
    expect((await within(edge).findByTestId('network-step-note', {}, SLOW)).textContent).toBe(
      'Auf dem Schritt „Auftragsabwicklung“: Order handling. Solange etwas gewählt ist, zeigt die Zeichnung den Schritt nicht.',
    );
    expect(screen.getByRole('button', { name: 'Auswahl einpassen' })).toBeTruthy();
    // back: the counts follow the filters, the step's do not, and the drawing dims by the step
    await user.click(screen.getByTestId('network-back'));
    expect((await screen.findByTestId('network-step-count')).textContent).toBe(
      '2 Prozesse auf diesem Schritt, 1 vorgeschlagen.',
    );
    expect(screen.getByTestId('network-counts').textContent).toBe(
      '6 Prozesse, 4 von 6 Verbindungen',
    );
    expect(screen.getByRole('button', { name: 'Schritt einpassen' })).toBeTruthy();
    expect(router.state.location.search).toEqual({ step: 's-auftrag', status: 'accepted' });
  }, 30_000);

  it('names two processes of one name with their „Kurzname“ on the step, in its list and its notes', async () => {
    const twin = networkNode({
      ref: 'archiv/kredit-2019#P_Kredit',
      name: 'Kreditprüfung',
      model: model('archiv/kredit-2019', 'Kreditprüfung', 'incorporated'),
    });
    const link = networkEdge({ type: 'call', from: KREDIT.ref, to: twin.ref, keys: ['P'] });
    const { router } = setup('/projects/demo/network?step=s-logistik', {
      network: processNetwork([...NODES, twin], [...EDGES, link]),
      routes: {
        [`GET ${CHAIN_URL}`]: () =>
          json(
            chainDetail({
              steps: STEPS,
              placements: [
                placed('plc_01', 's-logistik', KREDIT.ref, 'accepted'),
                placed('plc_02', 's-logistik', twin.ref, 'held'),
              ],
            }),
          ),
      },
    });
    await screen.findByTestId('network-step-count', {}, SLOW);
    expect(stepRows()).toEqual([
      'Kreditprüfung · archiv/kredit-2019vorgemerkt',
      'Kreditprüfung · finanzen/kreditpruefung · Pool „Nordwind Handel – Kreditmanagement“',
    ]);
    await act(() =>
      router.navigate({ to: '.', search: (prev: object) => ({ ...prev, edge: link.key }) }),
    );
    expect((await screen.findByTestId('network-step-note')).textContent).toContain(
      'Auf dem Schritt „Logistik“: Kreditprüfung · finanzen/kreditpruefung, Kreditprüfung · archiv/kredit-2019 vorgemerkt.',
    );
  }, 30_000);

  it('a link whose process and step are both gone loses both, each with its note', async () => {
    const { router } = setup('/projects/demo/network?step=s-weg&from=step&process=a/b%23P', {
      routes: WITH_CHAIN,
    });
    await waitFor(() => expect(router.state.location.search).toEqual({}), SLOW);
    expect(getToasts().map((t) => t.title)).toEqual(
      expect.arrayContaining([
        '1 Prozess aus dem Link gibt es nicht mehr.',
        '1 Schritt aus dem Link gibt es nicht mehr.',
      ]),
    );
    expect((await toggleOf()).textContent).toBe('Alle Schritte');
  }, 30_000);

  it('where the window cannot show the overview „Schritt“ and its notes speak of no drawing', async () => {
    // a phone, or a window below about 1,230 px: the overview fits only below 0.3, so the drawing
    // never shows the step, only the focus view of a process
    net.outcome = 'too-wide';
    const { router, user } = setup('/projects/demo/network?step=s-vertrieb', {
      routes: WITH_CHAIN,
    });
    await screen.findByTestId('network-too-big', {}, SLOW);
    await screen.findByTestId('network-step-count', {}, SLOW);
    const filter = screen.getByTestId('network-step');
    expect(filter.textContent).not.toContain('Blass ist');
    expect(filter.textContent).toMatch(/„Liste“ zeigt nur ihre Verbindungen\.$/);
    // a process of the step gets its focus view, and the note is true of it
    net.outcome = 'fits';
    await user.click(
      within(screen.getByTestId('network-step-processes')).getByRole('button', {
        name: /^Kreditprüfung/,
      }),
    );
    await waitFor(() => expect(screen.getByTestId('network-canvas').dataset['view']).toBe('focus'));
    expect(screen.getByTestId('network-step-note').textContent).toBe(
      'Auf dem Schritt „Vertrieb“, vorgeschlagen. Solange etwas gewählt ist, zeigt die Zeichnung den Schritt nicht.',
    );
    // back: the card, and nothing the drawing would show
    await user.click(screen.getByRole('button', { name: /Zur Übersicht/ }));
    await screen.findByTestId('network-too-big');
    expect(screen.getByTestId('network-step').textContent).not.toContain('Blass ist');
    // a connection chosen in „Liste“, then „Netz“: its view stands beside the card
    await act(() =>
      router.navigate({
        to: '/projects/demo/network',
        params: { project: 'demo' },
        search: { step: 's-vertrieb', edge: CALL.key },
      } as never),
    );
    const edge = await screen.findByTestId('network-edge');
    expect(screen.getByTestId('network-too-big')).toBeTruthy();
    expect(within(edge).getByTestId('network-step-note').textContent).toBe(
      'Auf dem Schritt „Vertrieb“: Order handling, Kreditprüfung vorgeschlagen.',
    );
  }, 30_000);

  it('beside „Liste“ the notes leave out the drawing, which is not there', async () => {
    const { router } = setup(
      `/projects/demo/network?view=list&step=s-auftrag&process=${encodeURIComponent(KREDIT.ref)}`,
      { routes: { ...WITH_CHAIN, [`GET ${IMPACT}`]: () => json(IMPACT_ORDER) } },
    );
    expect((await screen.findByTestId('network-step-note', {}, SLOW)).textContent).toBe(
      'Auf dem Schritt „Auftragsabwicklung“, vorgeschlagen.',
    );
    await act(() =>
      router.navigate({
        to: '/projects/demo/network',
        params: { project: 'demo' },
        search: { view: 'list', step: 's-auftrag', process: ORDER.ref, impact: 'dependencies' },
      } as never),
    );
    const impact = await screen.findByTestId('network-impact', {}, SLOW);
    expect((await within(impact).findByTestId('network-step-note')).textContent).toBe(
      'Auf dem Schritt „Auftragsabwicklung“.',
    );
    await act(() =>
      router.navigate({
        to: '/projects/demo/network',
        params: { project: 'demo' },
        search: { view: 'list', step: 's-auftrag', edge: CALL.key },
      } as never),
    );
    const edge = await screen.findByTestId('network-edge', {}, SLOW);
    expect(within(edge).getByTestId('network-step-note').textContent).toBe(
      'Auf dem Schritt „Auftragsabwicklung“: Order handling, Kreditprüfung vorgeschlagen.',
    );
  }, 30_000);

  it.each([
    // the search finds „Order handling“; the step, not the search, leaves no row
    ['?step=s-personal&q=Order', 'zur Suche und zum Schritt'],
    ['?step=s-personal', 'zum Schritt'],
    // „Order handling“ and „Kreditprüfung“ are connected, by no trigger
    ['?step=s-auftrag&q=kredit&types=signal', 'zur Suche, zum Schritt und zu den Filtern'],
    ['?step=s-logistik&status=rejected&types=call', 'zum Schritt und zu den Filtern'],
    ['?q=kredit&types=signal', 'zur Suche und zu den Filtern'],
    // „Abgelehnt“, off by default, is a filter too
    ['?q=bestellanforderung&types=trigger', 'zur Suche und zu den Filtern'],
    ['?q=zzz', 'zur Suche'],
    ['?status=rejected&types=call', 'zu den Filtern'],
  ])(
    'an empty „Liste“ names what leaves no connection: %s',
    async (search, by) => {
      setup(`/projects/demo/network${search}&view=list`, { routes: WITH_CHAIN });
      await screen.findByTestId('network-list', {}, SLOW);
      if (search.includes('step=')) await screen.findByTestId('network-step-count', {}, SLOW);
      await waitFor(() =>
        expect(screen.getByTestId('network-list-empty').textContent).toBe(
          `Keine Verbindung passt ${by}.`,
        ),
      );
    },
    30_000,
  );

  it('on a phone „Liste“ keeps the step’s connections, each with its marks in a line of its own', async () => {
    const wide = Object.getOwnPropertyDescriptor(window, 'matchMedia')!;
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: (query: string) =>
        ({
          matches: false,
          media: query,
          addEventListener: () => undefined,
          removeEventListener: () => undefined,
        }) as unknown as MediaQueryList,
    });
    try {
      setup('/projects/demo/network?step=s-auftrag', { routes: WITH_CHAIN });
      const list = await screen.findByTestId('network-list', {}, SLOW);
      expect(screen.queryByTestId('network-canvas')).toBeNull();
      await screen.findByTestId('network-step-count', {}, SLOW);
      const rows = within(list).getAllByTestId('network-row');
      expect(rows.every((r) => /Order handling|Kreditprüfung/.test(r.textContent ?? ''))).toBe(
        true,
      );
      const call = rows.find((r) => r.textContent?.startsWith('Order handling → Kreditprüfung'))!;
      expect(
        within(call)
          .getAllByRole('paragraph')
          .map((p) => p.textContent),
      ).toContain('Auf dem Schritt: Kreditprüfung vorgeschlagen');
      // the collapsed sheet names the step that narrows „Liste“ (stage 2's defect: it read the
      // whole network's counts, so the step showed only with the sheet open)
      const handle = screen.getByTestId('panel-handle');
      expect(screen.getByTestId('network-panel').dataset['sheet']).toBe('collapsed');
      expect(handle.textContent).toBe('Schritt „Auftragsabwicklung“: 2 Prozesse');
    } finally {
      Object.defineProperty(window, 'matchMedia', wide);
    }
  }, 30_000);

  it('on a phone the sheet counts the step’s processes on the map, and Esc in the picker keeps it open', async () => {
    const wide = Object.getOwnPropertyDescriptor(window, 'matchMedia')!;
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: (query: string) =>
        ({
          matches: false,
          media: query,
          addEventListener: () => undefined,
          removeEventListener: () => undefined,
        }) as unknown as MediaQueryList,
    });
    try {
      const { router, user } = setup('/projects/demo/network?step=s-logistik', {
        routes: WITH_CHAIN,
      });
      await screen.findByTestId('network-list', {}, SLOW);
      await screen.findByTestId('network-step-count', {}, SLOW);
      // Logistik holds four processes, one of them („lager/weg“) not in the network
      const handle = screen.getByTestId('panel-handle');
      expect(handle.textContent).toBe('Schritt „Logistik“: 3 Prozesse');
      // Esc in the open picker closes the list, not the sheet (S6's reviews: it collapsed the
      // sheet and left the focus in its inert content)
      await user.click(handle);
      const aside = screen.getByTestId('network-panel');
      expect(aside.dataset['sheet']).toBe('expanded');
      const toggle = within(aside).getByTestId('network-step-toggle');
      await user.click(toggle);
      expect(screen.getByRole('radiogroup', { name: 'Schritt wählen' })).toBeTruthy();
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('radiogroup', { name: 'Schritt wählen' })).toBeNull();
      expect(aside.dataset['sheet']).toBe('expanded');
      expect(document.activeElement).toBe(toggle);
      expect(toggle.closest('[inert]')).toBeNull();
      expect(router.state.location.search['step']).toBe('s-logistik');
      // a second Esc collapses the sheet as before
      await user.keyboard('{Escape}');
      expect(aside.dataset['sheet']).toBe('collapsed');
    } finally {
      Object.defineProperty(window, 'matchMedia', wide);
    }
  }, 30_000);

  it.each([
    ['a viewer', 'viewer' as const, LOCAL],
    ['the demo', 'viewer' as const, DEMO],
  ])(
    '%s chooses a step and its processes the same way and writes nothing',
    async (_, role, health) => {
      const { calls, router, user } = setup('/projects/demo/network', {
        role,
        health,
        routes: WITH_CHAIN,
      });
      await user.click(await toggleOf());
      await user.click(option('s-vertrieb'));
      await waitFor(() => expect(router.state.location.search['step']).toBe('s-vertrieb'));
      await user.click(
        within(screen.getByTestId('network-step-processes')).getByRole('button', {
          name: /^Rechnungsstellung/,
        }),
      );
      expect((await screen.findByTestId('network-step-note')).textContent).toContain('vorgemerkt');
      expect(calls.filter((c) => c.method !== 'GET')).toEqual([]);
      expect(document.body.textContent).not.toMatch(/rel_|prj_|mdl_|plc_|vch_/);
    },
    30_000,
  );
});

// ---------------------------------------------------------------- „Bereich“ (M5 §4.5, decision 57)

describe('„Bereich“ on the map (M5 §4.5)', () => {
  const areaSelect = () =>
    screen.findByRole<HTMLSelectElement>('combobox', { name: 'Bereich' }, SLOW);
  const noteOf = () => screen.queryByTestId('network-area-note')?.textContent ?? null;
  const lackOf = () => screen.queryByTestId('network-area-lack')?.textContent ?? null;
  const statusOf = () => screen.getByTestId('network-area-status').textContent;
  const drawnNames = async () =>
    within(await canvas())
      .getAllByRole('button')
      .map((b) => b.textContent);
  const refs = (...nodes: NetworkNode[]) =>
    nodes
      .map((n) => n.ref)
      .sort()
      .join(',');
  const search = (path: Record<string, string>) =>
    `/projects/demo/network?${new URLSearchParams(path)}`;

  const process = (key: string, name: string) => networkNode({ ref: `${key}#P`, name });
  const message = (from: NetworkNode, to: NetworkNode) =>
    networkEdge({
      type: 'message',
      from: from.ref,
      to: to.ref,
      relations: [networkMember({ id: `rel_01${from.name}${to.name}`.replace(/\W/g, '') })],
    });
  /**
   * A landscape the overview cannot draw, without a chain. `werk-a`: twenty processes in a row, two
   * more linked only to `werk-b`, and 45 lines to it, so past 60 lines with the neighbours; its
   * folder `lager` alone is small. `werk-b`: 50 in a row, past 48 by itself.
   */
  const LARGE = (() => {
    const row = (folder: string, name: string, n: number) =>
      Array.from({ length: n }, (_, i) =>
        process(`${folder}/${name}${String(i).padStart(2, '0')}`, `${name} ${i}`),
      );
    const lager = row('werk-a/lager', 'lager', 5);
    const inside = [...lager, ...row('werk-a', 'ablauf', 15)];
    const outward = row('werk-a', 'aussen', 2);
    const other = row('werk-b', 'halle', 50);
    const chain = (nodes: NetworkNode[]) => nodes.slice(1).map((n, i) => message(nodes[i]!, n));
    return processNetwork(
      [...inside, ...outward, ...other],
      [
        ...chain(inside),
        ...chain(other),
        // „lager“ 0 to 4 have no line out of werk-a
        ...Array.from({ length: 45 }, (_, i) => message(inside[5 + (i % 15)]!, other[i]!)),
        ...outward.map((n) => message(n, other[0]!)),
      ],
    );
  })();

  const matchMedia = Object.getOwnPropertyDescriptor(window, 'matchMedia')!;
  afterEach(() => {
    Object.defineProperty(window, 'matchMedia', matchMedia);
  });
  const phone = () =>
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: (query: string) =>
        ({
          matches: false,
          media: query,
          addEventListener: () => undefined,
          removeEventListener: () => undefined,
        }) as unknown as MediaQueryList,
    });

  it('offers the folders with their processes, and draws the chosen one with its neighbours', async () => {
    const { calls, router, user } = setup('/projects/demo/network');
    const select = await areaSelect();
    expect([...select.options].map((o) => o.text)).toEqual([
      'Alle Bereiche',
      'archiv/ (1)',
      'einkauf/ (1)',
      'finanzen/ (2)',
      'logistik/ (1)',
      'vertrieb/ (1)',
    ]);
    expect(select.value).toBe('');
    // the whole network as without „Bereich“: no dimming, no note, the server's graphKey
    const whole = await canvas();
    expect(whole.dataset['step']).toBeUndefined();
    expect(whole.dataset['area']).toBeUndefined();
    expect(net.props!.view.network.graphKey).toBe(NETWORK.graphKey);
    expect(noteOf()).toBeNull();
    expect(statusOf()).toBe('');
    // between the search and the counts
    const box = within(await panel()).getByRole('searchbox', { name: 'Prozess suchen' });
    const counts = screen.getByTestId('network-counts');
    expect(box.compareDocumentPosition(select) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(select.compareDocumentPosition(counts) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(counts.textContent).toBe('6 Prozesse, 6 Verbindungen');

    await user.selectOptions(select, 'finanzen');
    await waitFor(() => expect(router.state.location.search).toEqual({ area: 'finanzen' }));
    expect(await drawnNames()).toEqual([
      'Bestellanforderung',
      'Kreditprüfung',
      'Rechnungsstellung',
      'Parcel shipping',
      'Order handling',
    ]);
    const drawing = await canvas();
    expect(drawing.dataset['view']).toBe('overview');
    expect(drawing.dataset['step']).toBe(refs(KREDIT, RECHNUNG));
    expect(drawing.dataset['area']).toBe('');
    expect(net.props!.view.network.graphKey).not.toBe(NETWORK.graphKey);
    expect(noteOf()).toBe('Blass: 3 Prozesse außerhalb, direkt verbunden.');
    expect(statusOf()).toBe(noteOf());
    // the counts and lists are the area's
    expect(counts.textContent).toBe('2 Prozesse, 5 Verbindungen');
    expect(
      within(screen.getByTestId('network-top'))
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toHaveLength(2);
    expect(
      within(screen.getByTestId('network-open-ends'))
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual([expect.stringContaining('Rechnungsstellung')]);
    expect(document.activeElement).toBe(select);
    expect((await panel()).textContent).toContain('Vorschläge prüfen (3)');
    // no request of its own
    expect(networkCalls(calls)).toHaveLength(1);
  }, 30_000);

  it('under a filter the note counts the neighbours left without a line', async () => {
    setup(search({ area: 'finanzen', status: 'proposed' }));
    await canvas();
    // „Order handling“ and „Parcel shipping“ have a proposed connection to the area,
    // „Bestellanforderung“ an accepted one only
    await waitFor(() =>
      expect(noteOf()).toBe(
        'Blass: 3 Prozesse außerhalb, direkt verbunden, davon 1 nur über ausgeblendete Verbindungen.',
      ),
    );
    expect(statusOf()).toBe(noteOf());
  }, 30_000);

  it('a neighbour behind a rejected relation only is no neighbour on the drawing', async () => {
    setup(search({ area: 'vertrieb' }));
    await areaSelect();
    expect(await drawnNames()).toEqual([
      'Kreditprüfung',
      'Rechnungsstellung',
      'Parcel shipping',
      'Order handling',
    ]);
    expect(net.props!.view.network.nodes.map((n) => n.ref)).not.toContain(BESTELL.ref);
    expect(noteOf()).toBe('Blass: 3 Prozesse außerhalb, direkt verbunden.');
  }, 30_000);

  it('is not there without a folder, with one process in each, or past the overview bound', async () => {
    const flat = [process('a', 'A'), process('b', 'B')];
    const { view } = setup('/projects/demo/network', {
      network: processNetwork(flat, [message(flat[0]!, flat[1]!)]),
    });
    await canvas();
    await panel();
    expect(screen.queryByRole('combobox', { name: 'Bereich' })).toBeNull();
    view.unmount();
    const each = [process('x/a', 'A'), process('y/b', 'B')];
    const second = setup('/projects/demo/network', {
      network: processNetwork(each, [message(each[0]!, each[1]!)]),
    });
    await canvas();
    expect(screen.queryByRole('combobox', { name: 'Bereich' })).toBeNull();
    second.view.unmount();
    // past the bound the answer has no connection to draw; the link keeps its area unused
    const { router } = setup(search({ area: 'finanzen' }), {
      network: processNetwork(NODES, [], {
        tooLarge: { models: 1200, relations: 9000, processes: 2400, edges: 3000 },
      }),
    });
    expect((await screen.findByTestId('network-too-big', {}, SLOW)).textContent).toBe(
      'Das Netz ist zu groß für die Gesamtansicht. Such einen Prozess, dann zeigen wir sein Umfeld.',
    );
    expect(screen.queryByRole('combobox', { name: 'Bereich' })).toBeNull();
    expect(router.state.location.search).toEqual({ area: 'finanzen' });
    expect(getToasts().map((t) => t.title)).not.toContain(
      '1 Bereich aus dem Link gibt es nicht mehr.',
    );
  }, 30_000);

  it('„Zurück“ leads from an area to the whole network and back; between areas it replaces', async () => {
    const { router, user } = setup('/projects/demo/network?q=e&shown=80');
    const select = await areaSelect();
    const { history } = router;
    const start = history.length;
    await user.selectOptions(select, 'einkauf');
    // the page of „Liste“ starts over, the rest of the view stays
    await waitFor(() => expect(router.state.location.search).toEqual({ q: 'e', area: 'einkauf' }));
    expect(history.length).toBe(start + 1);
    await user.selectOptions(select, 'finanzen');
    await user.selectOptions(select, 'logistik');
    await waitFor(() => expect(router.state.location.search['area']).toBe('logistik'));
    expect(history.length).toBe(start + 1);
    await user.selectOptions(select, 'Alle Bereiche');
    await waitFor(() => expect(router.state.location.search).toEqual({ q: 'e' }));
    expect(history.length).toBe(start + 2);
    act(() => history.back());
    await waitFor(() => expect(router.state.location.search['area']).toBe('logistik'));
    expect(select.value).toBe('logistik');
    act(() => history.back());
    await waitFor(() => expect(router.state.location.search).toEqual({ q: 'e', shown: 80 }));
    expect(select.value).toBe('');
  }, 30_000);

  it('a folder that is gone goes with a note, only once the fresh answer says so', async () => {
    let answer: (r: Response) => void = () => undefined;
    const without = processNetwork([ORDER, SHIP], [FLOW]);
    const { router } = setup(search({ area: 'finanzen' }), {
      seed: (client) => {
        client.setQueryData(networkQuery('demo', null).queryKey, {
          answer: without,
          etag: '"old"',
        });
      },
      routes: { [`GET ${BASE}`]: () => new Promise<Response>((resolve) => (answer = resolve)) },
    });
    // the cached answer does not have it yet: the whole network, the link untouched
    await canvas();
    expect(router.state.location.search).toEqual({ area: 'finanzen' });
    expect(getToasts().map((t) => t.title)).not.toContain(
      '1 Bereich aus dem Link gibt es nicht mehr.',
    );
    act(() => answer(json(NETWORK)));
    await waitFor(() =>
      expect(screen.getByTestId('network-canvas').dataset['step']).toBe(refs(KREDIT, RECHNUNG)),
    );
    expect(router.state.location.search).toEqual({ area: 'finanzen' });
  }, 30_000);

  it('a folder no model lies in is dropped from the link, the rest of the view stays', async () => {
    const { router } = setup(search({ area: 'personal', q: 'kredit' }));
    await waitFor(() => expect(router.state.location.search).toEqual({ q: 'kredit' }), SLOW);
    expect(getToasts().map((t) => t.title)).toContain('1 Bereich aus dem Link gibt es nicht mehr.');
    expect((await canvas()).dataset['area']).toBeUndefined();
    expect((await areaSelect()).value).toBe('');
  }, 30_000);

  it('a link spells the folder with its slash too, and a link out of the map carries it', async () => {
    const { router } = setup(
      `/projects/demo/network?area=finanzen/&process=${encodeURIComponent(KREDIT.ref)}`,
    );
    const open = await screen.findByRole('link', { name: 'Im Modell öffnen' }, SLOW);
    expect(searchOf(open.getAttribute('href'))['map']).toContain('finanzen');
    expect(router.state.location.search['area']).toBe('finanzen');
  }, 30_000);

  it('an area without a connection says so and still counts its processes', async () => {
    setup(search({ area: 'archiv' }));
    expect((await screen.findByTestId('network-empty', {}, SLOW)).textContent).toBe(
      'In diesem Bereich hat kein Prozess eine Verbindung.',
    );
    await waitFor(() =>
      expect(statusOf()).toBe('In diesem Bereich hat kein Prozess eine Verbindung.'),
    );
    expect(screen.queryByTestId('network-canvas')).toBeNull();
    expect(noteOf()).toBeNull();
    expect(screen.getByTestId('network-counts').textContent).toBe('1 Prozess, 0 Verbindungen');
    // „Altes Verfahren“, the area's one, is counted among those without a connection
    expect((await panel()).textContent).toContain('Ohne Verbindung im Netz: 1');
  }, 30_000);

  it('a selected process stays on the area’s drawing, which says what it leaves out', async () => {
    const { router, user } = setup(search({ area: 'finanzen' }));
    await user.click(within(await canvas()).getByRole('button', { name: 'Order handling' }));
    await screen.findByTestId('network-process');
    const drawing = screen.getByTestId('network-canvas');
    expect(drawing.dataset['view']).toBe('overview');
    // the selection dims as ever, not as an area, so a screen reader finds nothing of what is pale
    expect(drawing.dataset['area']).toBeUndefined();
    expect(statusOf()).toBe('');
    // „Order handling“ also hands over to „Parcel shipping“, both outside the area
    expect(lackOf()).toBe('Nicht jede Verbindung steht in der Zeichnung des Bereichs.');
    // one with every connection drawn says nothing
    await user.click(within(drawing).getByRole('button', { name: 'Kreditprüfung' }));
    await waitFor(() =>
      expect(screen.getByTestId('network-process-name').textContent).toBe('Kreditprüfung'),
    );
    expect(lackOf()).toBeNull();
    // its focus view, and back to the area
    await user.click(screen.getByTestId('network-focus'));
    await waitFor(() => expect(screen.getByTestId('network-canvas').dataset['view']).toBe('focus'));
    expect(lackOf()).toBeNull();
    const back = screen.getByTestId('network-whole');
    expect(back.textContent).toBe('Zum Bereich');
    await user.click(back);
    await waitFor(() =>
      expect(screen.getByTestId('network-canvas').dataset['view']).toBe('overview'),
    );
    expect(router.state.location.search['area']).toBe('finanzen');
    expect(net.props!.view.network.nodes).toHaveLength(5);
  }, 30_000);

  it('a process that is not on the drawing shows its „Umfeld“; „Zur Übersicht“ leads back', async () => {
    const { router, user } = setup(search({ area: 'logistik' }));
    const box = await screen.findByRole('searchbox', { name: 'Prozess suchen' }, SLOW);
    // the search is over the whole network
    await user.type(box, 'kreditpr{Enter}');
    await waitFor(() => expect(router.state.location.search['process']).toBe(KREDIT.ref));
    await waitFor(() => expect(screen.getByTestId('network-canvas').dataset['view']).toBe('focus'));
    expect(screen.getByTestId('network-canvas').dataset['process']).toBe(KREDIT.ref);
    // nothing of it in the URL, and no way back that the drawing would not hold
    expect(router.state.location.search).toEqual({
      area: 'logistik',
      q: 'kreditpr',
      process: KREDIT.ref,
    });
    expect(lackOf()).toBe(
      'Der Prozess steht nicht in der Zeichnung des Bereichs; du siehst sein Umfeld.',
    );
    expect(screen.queryByTestId('network-whole')).toBeNull();
    expect(screen.queryByTestId('network-whole-floating')).toBeNull();
    expect(screen.queryByTestId('network-focus')).toBeNull();
    await user.click(screen.getByRole('button', { name: /Zur Übersicht/ }));
    await waitFor(() =>
      expect(screen.getByTestId('network-canvas').dataset['view']).toBe('overview'),
    );
    expect(router.state.location.search).toEqual({ area: 'logistik', q: 'kreditpr' });
    // „Kreditprüfung“ is the one hit, and not drawn
    expect(noteOf()).toBe(
      'Blass: 2 Prozesse außerhalb, direkt verbunden. Kein Treffer steht in dieser Zeichnung.',
    );
    expect(statusOf()).toBe(noteOf());
  }, 30_000);

  it('its „Umfeld“ asked for offers no „Zum Bereich“: the area’s drawing would not hold it', async () => {
    setup(search({ area: 'logistik', process: KREDIT.ref, focus: '1' }));
    await screen.findByTestId('network-process', {}, SLOW);
    expect((await canvas()).dataset['view']).toBe('focus');
    expect(screen.queryByTestId('network-whole')).toBeNull();
    expect(screen.queryByTestId('network-whole-floating')).toBeNull();
    // asked for in the link, so nothing is said of the area's drawing
    expect(lackOf()).toBeNull();
  }, 30_000);

  it('beside „Liste“ a process off the drawing takes no request of its own', async () => {
    const { calls } = setup(search({ area: 'logistik', process: KREDIT.ref, view: 'list' }));
    await screen.findByTestId('network-process', {}, SLOW);
    await screen.findByTestId('network-list');
    expect(networkCalls(calls).map((c) => c.search)).toEqual(['']);
  }, 30_000);

  it('the area’s own process without a connection keeps the drawing, as it does without an area', async () => {
    const lone = networkNode({ ref: 'finanzen/neu#P', name: 'Neues Verfahren', connected: false });
    const { calls } = setup(search({ area: 'finanzen', process: lone.ref }), {
      network: processNetwork([...NODES, lone], EDGES),
    });
    await screen.findByTestId('network-process', {}, SLOW);
    expect((await canvas()).dataset['view']).toBe('overview');
    expect(lackOf()).toBeNull();
    expect(networkCalls(calls).map((c) => c.search)).toEqual(['']);
  }, 30_000);

  it('a connection, an impact and a path say when the area’s drawing lacks a part of them', async () => {
    const { router, user } = setup(search({ area: 'finanzen', edge: FLOW.key }), {
      routes: {
        [`GET ${IMPACT}`]: () => json(IMPACT_KREDIT),
        [`GET ${PATHS_URL}`]: () => json(PATHS),
      },
    });
    await screen.findByTestId('network-edge', {}, SLOW);
    await canvas();
    await waitFor(() =>
      expect(lackOf()).toBe('Diese Verbindung steht nicht in der Zeichnung des Bereichs.'),
    );
    // nothing of it to light there: the area keeps its look, its neighbours pale
    const drawing = screen.getByTestId('network-canvas');
    expect(drawing.dataset['selection']).toBe('');
    expect(drawing.dataset['step']).toBe(refs(KREDIT, RECHNUNG));
    expect(drawing.dataset['area']).toBe('');
    expect(statusOf()).toBe('');
    expect(screen.getByRole('button', { name: 'Auswahl einpassen' }).hasAttribute('disabled')).toBe(
      true,
    );
    // one that is drawn says nothing, and is lit
    act(() => void router.navigate({ to: '.', search: { area: 'finanzen', edge: CALL.key } }));
    await waitFor(() => expect(lackOf()).toBeNull());
    expect(drawing.dataset['selection']).toBe(CALL.key);
    expect(drawing.dataset['area']).toBeUndefined();
    // nor does a rejected one, which no drawing holds
    act(() => void router.navigate({ to: '.', search: { area: 'einkauf', edge: REJECTED.key } }));
    await waitFor(() =>
      expect(screen.getByTestId('network-edge').textContent).toContain('Abgelehnt'),
    );
    expect(lackOf()).toBeNull();
    expect(screen.getByTestId('network-canvas').dataset['area']).toBe('');
    // of a process off the drawing the connection view says nothing either, beside its „Umfeld“
    act(
      () =>
        void router.navigate({
          to: '.',
          search: { area: 'logistik', process: KREDIT.ref, edge: CALL.key },
        }),
    );
    await waitFor(() => expect(screen.getByTestId('network-canvas').dataset['view']).toBe('focus'));
    expect(screen.getByTestId('network-canvas').dataset['selection']).toBe(CALL.key);
    expect(lackOf()).toBeNull();
    // the impact of „Kreditprüfung“ runs over „Order handling → Parcel shipping“
    act(() => void router.navigate({ to: '.', search: { area: 'finanzen', process: KREDIT.ref } }));
    await user.click(await screen.findByTestId('network-dependents'));
    await screen.findByTestId('network-impact');
    await waitFor(() =>
      expect(lackOf()).toBe('Nicht alles davon steht in der Zeichnung des Bereichs.'),
    );
    act(
      () =>
        void router.navigate({
          to: '.',
          search: { area: 'finanzen', process: ORDER.ref, to: RECHNUNG.ref },
        }),
    );
    await screen.findByTestId('network-paths');
    await waitFor(() =>
      expect(lackOf()).toBe('Nicht alles davon steht in der Zeichnung des Bereichs.'),
    );
    // the whole network holds all of it
    act(
      () =>
        void router.navigate({
          to: '.',
          search: { process: ORDER.ref, to: RECHNUNG.ref },
        }),
    );
    await waitFor(() => expect(lackOf()).toBeNull());
  }, 30_000);

  it('„Kein Weg“ has no part that the drawing could lack', async () => {
    setup(search({ area: 'einkauf', process: BESTELL.ref, to: RECHNUNG.ref }), {
      routes: {
        [`GET ${PATHS_URL}`]: () =>
          json({
            ...NO_PATH(null),
            from: { ref: BESTELL.ref, name: 'Bestellanforderung' },
          }),
      },
    });
    const view = await screen.findByTestId('network-paths-view', {}, SLOW);
    await waitFor(() => expect(view.textContent).toContain('Kein Weg von „Bestellanforderung“'));
    // „Rechnungsstellung“ is not on the drawing, the marks are there
    await waitFor(() =>
      expect(screen.getByTestId('network-canvas').dataset['analysis']).toBe(
        `paths:${RECHNUNG.ref}=>|`,
      ),
    );
    expect(net.props!.view.network.nodes.map((n) => n.ref)).not.toContain(RECHNUNG.ref);
    expect(lackOf()).toBeNull();
  }, 30_000);

  it('an answer wholly on the area’s drawing says nothing, and beside „Liste“ none does', async () => {
    const near: NetworkImpact = {
      ...IMPACT_KREDIT,
      reached: IMPACT_KREDIT.reached.slice(0, 1),
      reachedCount: 1,
    };
    const { router } = setup(
      search({ area: 'finanzen', process: KREDIT.ref, impact: 'dependents' }),
      { routes: { [`GET ${IMPACT}`]: () => json(near) } },
    );
    await screen.findAllByTestId('network-impact-row', {}, SLOW);
    await waitFor(() =>
      expect(screen.getByTestId('network-canvas').dataset['analysis']).toContain('impact:'),
    );
    expect(lackOf()).toBeNull();
    act(
      () =>
        void router.navigate({
          to: '.',
          search: { area: 'finanzen', process: ORDER.ref, view: 'list' },
        }),
    );
    await screen.findByTestId('network-list');
    await screen.findByTestId('network-process');
    expect(lackOf()).toBeNull();
  }, 30_000);

  it('„Liste“ holds every connection touching the area, with the search, „Status“ and the step', async () => {
    const { router, user } = setup(search({ area: 'finanzen', view: 'list' }), {
      routes: WITH_CHAIN,
    });
    const list = await screen.findByTestId('network-list', {}, SLOW);
    const rows = () => within(list).queryAllByTestId('network-row').length;
    expect(rows()).toBe(5);
    expect(screen.getByTestId('network-counts').textContent).toBe('2 Prozesse, 5 Verbindungen');
    // beside „Liste“ there is no drawing to speak of
    expect(noteOf()).toBeNull();
    expect(statusOf()).toBe('');
    // „Altes Verfahren“ lies in archiv
    expect(within(list).queryByTestId('network-list-unconnected')).toBeNull();
    const box = await screen.findByRole('searchbox', { name: 'Prozess suchen' });
    await user.type(box, 'parcel');
    await waitFor(() => expect(rows()).toBe(1));
    expect(screen.getByTestId('network-hit-count').textContent).toContain(
      '; die Liste zeigt ihre Verbindungen im Bereich',
    );
    await user.click(await toggleOf());
    await user.click(option('s-logistik'));
    await waitFor(() =>
      expect(screen.getByTestId('network-hit-count').textContent).toContain(
        '; die Liste zeigt ihre Verbindungen im Bereich und auf dem Schritt',
      ),
    );
    await user.clear(box);
    // Logistik holds „Parcel shipping“ and „Order handling“: not „Bestellanforderung → …“
    await waitFor(() => expect(rows()).toBe(4));
    await user.selectOptions(await areaSelect(), 'archiv');
    await waitFor(() => expect(router.state.location.search['area']).toBe('archiv'));
    expect(within(list).getByTestId('network-list-empty').textContent).toContain(
      'Keine Verbindung passt zum Bereich und zum Schritt.',
    );
    await user.selectOptions(await areaSelect(), 'vertrieb');
    await user.click(await toggleOf());
    await user.click(option('@all'));
    // „Abgelehnt“ counts and lists only beside „Liste“
    await waitFor(() => expect(rows()).toBe(4));
    act(
      () =>
        void router.navigate({
          to: '.',
          search: { area: 'vertrieb', view: 'list', status: 'rejected' },
        }),
    );
    await waitFor(() =>
      expect(within(list).getAllByTestId('network-row')[0]!.textContent).toContain('Abgelehnt'),
    );
  }, 30_000);

  it('pages of „Liste“ start over with another area', async () => {
    const { router, user } = setup(search({ area: 'werk-b', view: 'list', shown: '80' }), {
      network: LARGE,
    });
    const list = await screen.findByTestId('network-list', {}, SLOW);
    expect(within(list).getAllByTestId('network-row')).toHaveLength(80);
    await user.selectOptions(await areaSelect(), 'werk-a');
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ area: 'werk-a', view: 'list' }),
    );
    expect(within(list).getAllByTestId('network-row')).toHaveLength(40);
  }, 30_000);

  it('where the network is too big: „Wähl einen Bereich“, a small one drawn, a large one only inside', async () => {
    const { calls, router, user } = setup('/projects/demo/network', { network: LARGE });
    const card = await screen.findByTestId('network-too-big', {}, SLOW);
    expect(card.textContent).toBe(
      'Das Netz ist zu groß für die Gesamtansicht. Wähl einen Bereich oder such einen Prozess, dann zeigen wir sein Umfeld.',
    );
    // the select stands in the panel, not in the card too
    expect(screen.getAllByRole('combobox', { name: 'Bereich' })).toHaveLength(1);
    expect(statusOf()).toBe(card.textContent);
    const select = await areaSelect();
    expect([...select.options].map((o) => o.text)).toEqual([
      'Alle Bereiche',
      'werk-a/ (22)',
      'werk-a/lager/ (5)',
      'werk-b/ (50)',
    ]);
    await user.selectOptions(select, 'werk-a/lager');
    expect(await drawnNames()).toEqual([
      'ablauf 0',
      'lager 0',
      'lager 1',
      'lager 2',
      'lager 3',
      'lager 4',
    ]);
    expect(noteOf()).toBe('Blass: 1 Prozess außerhalb, direkt verbunden.');

    await user.selectOptions(select, 'werk-a');
    const inner =
      'Gezeichnet sind nur die Verbindungen innerhalb des Bereichs; mit allen wäre die Zeichnung zu groß. 2 Prozesse nur mit Verbindungen nach außen fehlen. „Liste“ zeigt alle.';
    await waitFor(() => expect(noteOf()).toBe(inner));
    expect(statusOf()).toBe(inner);
    expect(await drawnNames()).toHaveLength(20);
    // counted are all that touch it: 19 inside, 45 and 2 to werk-b
    expect(screen.getByTestId('network-counts').textContent).toBe('22 Prozesse, 66 Verbindungen');

    await user.selectOptions(select, 'werk-b');
    await waitFor(() =>
      expect(screen.getByTestId('network-too-big').textContent).toBe(
        'Dieser Bereich ist mit seinen Verbindungen zu groß für eine Zeichnung. Wähl einen kleineren Bereich oder such einen Prozess, dann zeigen wir sein Umfeld.',
      ),
    );
    expect(statusOf()).toBe(screen.getByTestId('network-too-big').textContent);
    expect(noteOf()).toBeNull();
    expect(screen.queryByTestId('network-canvas')).toBeNull();
    // nothing asked again
    expect(networkCalls(calls)).toHaveLength(1);
    // a process of the area without a line on its drawing: its „Umfeld“
    await user.selectOptions(select, 'werk-a');
    await user.type(screen.getByRole('searchbox', { name: 'Prozess suchen' }), 'aussen 1{Enter}');
    await waitFor(() => expect(router.state.location.search['process']).toBe('werk-a/aussen01#P'));
    expect((await canvas()).dataset['view']).toBe('focus');
  }, 30_000);

  it('an area too wide for the window says so with its own words', async () => {
    net.outcome = 'too-wide';
    setup(search({ area: 'finanzen' }));
    const card = await screen.findByTestId('network-too-big', {}, SLOW);
    expect(card.querySelector('p')?.textContent).toBe(
      'Dieser Bereich passt nicht in dieses Fenster. Mach es größer, such einen Prozess, wähl einen kleineren Bereich oder nimm die Liste.',
    );
    expect(within(card).getByRole('button', { name: 'Liste zeigen' })).toBeTruthy();
    expect(noteOf()).toBeNull();
  }, 30_000);

  it('with a step the drawing lights the step’s processes, and both say what it lacks', async () => {
    const { router, user } = setup(search({ area: 'finanzen', step: 's-logistik' }), {
      routes: WITH_CHAIN,
    });
    await screen.findByTestId('network-step-count', {}, SLOW);
    const drawing = await canvas();
    // Logistik holds „Parcel shipping“, „Order handling“ (both neighbours here), „Altes Verfahren“
    // and one off the map: the step dims, as strongly as without an area
    await waitFor(() => expect(drawing.dataset['step']).toContain(SHIP.ref));
    expect(drawing.dataset['step']).not.toContain(KREDIT.ref);
    expect(drawing.dataset['area']).toBeUndefined();
    expect(noteOf()).toBe('2 von 3 Prozessen des Schritts stehen in dieser Zeichnung.');
    expect(screen.getByTestId('network-step').textContent).toContain('Blass ist');
    expect(screen.getByRole('button', { name: 'Schritt einpassen' }).hasAttribute('disabled')).toBe(
      false,
    );
    // a connection off the drawing: the step gives way to it, as the note says
    act(
      () =>
        void router.navigate({
          to: '.',
          search: { area: 'vertrieb', step: 's-logistik', edge: MANUAL.key },
        }),
    );
    await waitFor(() =>
      expect(lackOf()).toBe('Diese Verbindung steht nicht in der Zeichnung des Bereichs.'),
    );
    expect(screen.getByTestId('network-step-note').textContent).toContain(
      'zeigt die Zeichnung den Schritt nicht.',
    );
    expect(screen.getByTestId('network-canvas').dataset['selection']).toBe(MANUAL.key);
    act(() => void router.navigate({ to: '.', search: { area: 'finanzen', step: 's-logistik' } }));
    // the area without one of the step's processes: the area's look, and „Schritt“ says nothing
    // of what is pale
    await user.selectOptions(await areaSelect(), 'einkauf');
    await waitFor(() => expect(drawing.dataset['step']).toBe(refs(BESTELL)));
    expect(drawing.dataset['area']).toBe('');
    expect(noteOf()).toBe(
      'Blass: 1 Prozess außerhalb, direkt verbunden. Kein Prozess des Schritts steht in dieser Zeichnung.',
    );
    expect(screen.getByTestId('network-step').textContent).not.toContain('Blass ist');
    expect(screen.getByRole('button', { name: 'Schritt einpassen' }).hasAttribute('disabled')).toBe(
      true,
    );
    // „Alle Bereiche“: the step as ever
    await user.selectOptions(await areaSelect(), 'Alle Bereiche');
    await waitFor(() => expect(drawing.dataset['step']).toContain(ORDER.ref));
    expect(noteOf()).toBeNull();
    expect(screen.getByTestId('network-step').textContent).toContain('Blass ist');
  }, 30_000);

  it('„Schritt“’s picker scrolls into view when it opens: „Bereich“ above it takes room in a sheet', async () => {
    const { user } = setup('/projects/demo/network', { routes: WITH_CHAIN });
    const toggle = await toggleOf();
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
    await user.click(toggle);
    const at = scroll.mock.contexts.findIndex((el) => (el as Element).contains(toggle));
    expect(scroll.mock.calls[at]).toEqual([{ block: 'nearest' }]);
    scroll.mockClear();
    // closed again it moves nothing
    await user.click(toggle);
    expect(scroll).not.toHaveBeenCalled();
    scroll.mockRestore();
  }, 30_000);

  it('beside „Liste“ at its fullest the panel stays within UX9’s 60 controls with „Bereich“ too', async () => {
    const chained = Array.from({ length: 46 }, (_, i) =>
      networkNode({
        ref: `${i < 23 ? 'm' : 'n'}/p${String(i).padStart(2, '0')}#P`,
        name: `Prozess ${String(i).padStart(2, '0')}`,
        ...(i < 12 ? { openEnds: { total: 1, byKind: { 'dangling-throw': 1 } } } : {}),
      }),
    );
    const alone = Array.from({ length: 30 }, (_, i) =>
      networkNode({ ref: `m/u${i}#P`, name: `Prozess allein ${i}`, connected: false }),
    );
    setup('/projects/demo/network?view=list&q=Prozess', {
      network: processNetwork(
        [...chained, ...alone],
        chained.slice(1).map((n, i) => message(chained[i]!, n)),
      ),
      routes: WITH_CHAIN,
    });
    const list = await screen.findByTestId('network-list', {}, SLOW);
    expect(within(list).getAllByTestId('network-row')).toHaveLength(40);
    await areaSelect();
    await toggleOf();
    expect(within(screen.getByTestId('network-open-ends')).getAllByRole('button')).toHaveLength(1);
    const controls = [
      ...document.querySelectorAll(
        'button, a[href], input, select, textarea, [role=tab], [role=menuitem], [role=radio], [role=checkbox], [role=switch]',
      ),
    ].filter((el) => !el.closest('[hidden], [inert], [aria-hidden=true]'));
    expect(controls.length).toBeLessThanOrEqual(60);
  }, 30_000);

  it('on a phone the sheet has it, and collapsed it names the area, with a step both', async () => {
    phone();
    const { router, user } = setup('/projects/demo/network', { routes: WITH_CHAIN });
    const list = await screen.findByTestId('network-list', {}, SLOW);
    const handle = screen.getByTestId('panel-handle');
    expect(handle.textContent).toBe('6 Prozesse, 6 Verbindungen');
    await user.click(handle);
    await user.selectOptions(await areaSelect(), 'finanzen');
    await user.click(handle);
    expect(handle.textContent).toBe('Bereich „finanzen“: 2 Prozesse');
    expect(within(list).getAllByTestId('network-row')).toHaveLength(5);
    act(() => void router.navigate({ to: '.', search: { area: 'finanzen', step: 's-logistik' } }));
    await waitFor(() => expect(handle.textContent).toBe('Bereich „finanzen“, Schritt „Logistik“'));
  }, 30_000);

  /** The one select and the one search box in „Netz“, both in `place`. */
  const expectControlsIn = (place: HTMLElement) => {
    const selects = screen.getAllByRole('combobox', { name: 'Bereich', hidden: true });
    const boxes = screen.getAllByRole('searchbox', { name: 'Prozess suchen', hidden: true });
    expect([selects.length, boxes.length]).toEqual([1, 1]);
    expect([place.contains(selects[0]!), place.contains(boxes[0]!)]).toEqual([true, true]);
    return { select: selects[0] as HTMLSelectElement, box: boxes[0]! };
  };

  it('on a phone the card has the one select, above its search, the open sheet both', async () => {
    phone();
    const { user } = setup('/projects/demo/network?view=net', { network: LARGE });
    const card = await screen.findByTestId('network-too-big', {}, SLOW);
    const { select, box } = expectControlsIn(card);
    expect(select.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // the open sheet covers the card where the window is low
    const handle = screen.getByTestId('panel-handle');
    await user.click(handle);
    expectControlsIn(await panel());
    expect(screen.getByTestId('network-too-big')).toBe(card);
    await user.click(handle);
    // chosen in the card, the drawing takes its place and the sheet has the select
    await user.selectOptions(expectControlsIn(card).select, 'werk-a/lager');
    expect((await canvas()).dataset['area']).toBe('');
    expect(handle.textContent).toBe('Bereich „werk-a/lager“: 5 Prozesse');
  }, 30_000);

  it('a phone’s open sheet that leaves the drawing no room keeps „Bereich“, and says no more than that', async () => {
    phone();
    const { router, user } = setup(search({ area: 'finanzen', view: 'net' }));
    await canvas();
    const handle = screen.getByTestId('panel-handle');
    await user.click(handle);
    const { select } = expectControlsIn(await panel());
    // the canvas, shrunk to what the sheet leaves, reports that the drawing does not fit there
    const narrow = () =>
      act(() =>
        net.props!.onLaidOut({
          kind: 'overview',
          width: 900,
          height: 600,
          scale: 0.2,
          fits: false,
        }),
      );
    narrow();
    const card = await screen.findByTestId('network-too-big');
    expect(card.querySelector('p')?.textContent).toBe(
      'Hier ist gerade kein Platz für die Zeichnung.',
    );
    expect(expectControlsIn(await panel()).select).toBe(select);
    // the focus stays, so another area is a key away
    select.focus();
    await user.selectOptions(select, 'einkauf');
    await waitFor(() => expect(router.state.location.search['area']).toBe('einkauf'));
    expect(document.activeElement).toBe(select);
    expect((await canvas()).dataset['area']).toBe('');
    // the whole network's card is as it was
    await user.selectOptions(select, 'Alle Bereiche');
    await canvas();
    narrow();
    await waitFor(() =>
      expect(screen.getByTestId('network-too-big').querySelector('p')?.textContent).toBe(
        'Das ganze Netz passt nicht auf diesen Bildschirm. Such einen Prozess, wähl einen Bereich oder nimm die Liste.',
      ),
    );
    // closed, an area that is too wide by itself says so
    await user.selectOptions(select, 'finanzen');
    await user.click(handle);
    await waitFor(() =>
      expect(screen.getByTestId('network-too-big').querySelector('p')?.textContent).toBe(
        'Dieser Bereich passt nicht auf diesen Bildschirm. Such einen Prozess, wähl einen kleineren Bereich oder nimm die Liste.',
      ),
    );
    expectControlsIn(screen.getByTestId('network-too-big'));
  }, 30_000);

  it('the focus goes from the card’s select to the sheet’s handle, which names the area', async () => {
    phone();
    const { user, view } = setup('/projects/demo/network?view=net', { network: LARGE });
    const card = await screen.findByTestId('network-too-big', {}, SLOW);
    const handle = screen.getByTestId('panel-handle');
    const { select } = expectControlsIn(card);
    act(() => select.focus());
    // too big as well: the card stays, and the focus with it
    await user.selectOptions(select, 'werk-b');
    await waitFor(() => expect(card.textContent).toContain('Dieser Bereich'));
    expect(document.activeElement).toBe(select);
    await user.selectOptions(select, 'werk-a/lager');
    await canvas();
    await waitFor(() => expect(document.activeElement).toBe(handle));
    expect(handle.textContent).toBe('Bereich „werk-a/lager“: 5 Prozesse');
    view.unmount();
    // only „Bereich“ hands it over: a process found in the card's search does not
    const second = setup('/projects/demo/network?view=net', { network: LARGE });
    const { box } = expectControlsIn(await screen.findByTestId('network-too-big', {}, SLOW));
    await second.user.type(box, 'lager 1{Enter}');
    expect((await canvas()).dataset['view']).toBe('focus');
    expect(document.activeElement).not.toBe(screen.getByTestId('panel-handle'));
  }, 30_000);

  it('„Zum Bereich“ on a phone too small for it: the „Umfeld“ again, with a note', async () => {
    phone();
    net.outcome = 'too-wide';
    const { router, user } = setup(search({ area: 'finanzen', process: KREDIT.ref, focus: '1' }));
    expect((await canvas()).dataset['view']).toBe('focus');
    expect(screen.getByTestId('network-whole-floating').textContent).toBe('Zum Bereich');
    await user.click(screen.getByTestId('network-whole-floating'));
    await waitFor(() =>
      expect(getToasts().map((t) => t.title)).toContain(
        'Dieser Bereich passt nicht auf diesen Bildschirm.',
      ),
    );
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        area: 'finanzen',
        process: KREDIT.ref,
        focus: 1,
      }),
    );
  }, 30_000);

  it.each([
    ['a viewer', 'viewer' as const, LOCAL],
    ['the demo', 'viewer' as const, DEMO],
  ])(
    '%s chooses an area the same way and writes nothing',
    async (_, role, health) => {
      const { calls, user } = setup('/projects/demo/network', { role, health });
      await user.selectOptions(await areaSelect(), 'finanzen');
      await waitFor(() => expect(noteOf()).toBe('Blass: 3 Prozesse außerhalb, direkt verbunden.'));
      expect(calls.filter((c) => c.method !== 'GET')).toEqual([]);
      expect(document.body.textContent).not.toMatch(/rel_|prj_|mdl_/);
    },
    30_000,
  );
});
