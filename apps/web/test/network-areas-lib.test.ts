/**
 * „Bereich“ (M5 §4.5, decision 57), pure: which folders of the models' „Kurznamen“ the map offers
 * (`areasOf`), what of the network a folder shows (`overviewPart`) and what the note under the
 * select says of it (`areaNote`).
 */
import type { NetworkNode, ProcessNetwork } from '@analyzr/client';
import { NETWORK_OVERVIEW_CAP } from '@analyzr/contracts/network-layout';
import { describe, expect, it } from 'vitest';

import { areaNote, areasOf, filtersOf, nothingFits, overviewPart } from '@/lib/network';
import { mapStateOf, parseMapState, parseNetworkSearch } from '@/lib/network-search';

import { networkEdge, networkMember, networkNode, processNetwork } from './support/fixtures';

const node = (key: string, overrides: Partial<NetworkNode> = {}) =>
  networkNode({ ref: `${key}#P`, name: key, ...overrides });
const keys = (...all: string[]) => all.map((key) => node(key));
let ids = 0;
const line = (
  from: string,
  to: string,
  status: 'accepted' | 'proposed' | 'rejected' = 'accepted',
) =>
  networkEdge({
    type: 'message',
    from: `${from}#P`,
    to: `${to}#P`,
    relations: [networkMember({ id: `rel_${++ids}`, status })],
  });
const refsOf = (net: ProcessNetwork) => net.nodes.map((n) => n.model.key);
/** The note under the filters as the map opens: every status but Abgelehnt, every type. */
const noteOf = (
  part: Parameters<typeof areaNote>[0],
  hits: ReadonlySet<string>,
  step: readonly string[],
  onDrawing: (ref: string) => boolean,
  filters: Parameters<typeof filtersOf>[0] = {},
) => areaNote(part, hits, step, onDrawing, filtersOf(filters));
const areaKeys = (...all: string[]) => areasOf(keys(...all)).map(([folder]) => folder);

describe('the areas „Bereich“ offers', () => {
  it('counts the processes of every folder level, a folder before its subfolders', () => {
    expect(
      areasOf([
        ...keys('vertrieb/order', 'vertrieb/innen/angebot', 'vertrieb-ost/order', 'start'),
        ...keys('einkauf/archiv/alt', 'einkauf/bestellung'),
        // two processes of one model lie in the same folder
        networkNode({ ref: 'einkauf/bestellung#P_2', name: 'Zweiter Pool' }),
      ]),
    ).toEqual([
      ['einkauf', 3],
      ['einkauf/archiv', 1],
      ['vertrieb', 2],
      ['vertrieb/innen', 1],
      ['vertrieb-ost', 1],
    ]);
  });

  it('sorts by the folders’ names, not by the slash: „vertrieb-ost“ after „vertrieb/innen“', () => {
    expect(areaKeys('a-b/x', 'a/b/x', 'a/x', 'a/c/x')).toEqual(['a', 'a/b', 'a/c', 'a-b']);
  });

  it('leaves out what divides nothing: a common root and a level holding what the one above holds', () => {
    expect(
      areaKeys(
        'landschaft/auftrag/src/main/order',
        'landschaft/auftrag/src/main/angebot',
        'landschaft/lager/src/main/versand',
      ),
    ).toEqual(['landschaft/auftrag', 'landschaft/lager']);
    // a model outside any folder: the one folder divides the processes
    expect(areaKeys('finanzen/a', 'finanzen/b', 'start')).toEqual(['finanzen']);
  });

  it('offers none without a folder, with one for all, and with one process in each', () => {
    expect(areaKeys('a', 'b')).toEqual([]);
    expect(areaKeys('finanzen/a', 'finanzen/b')).toEqual([]);
    expect(areaKeys('a/x', 'b/x', 'c/x')).toEqual([]);
    expect(areasOf([])).toEqual([]);
  });

  it('keeps the folder a link names, but only where a model lies in it', () => {
    const nodes = keys('finanzen/a', 'finanzen/b');
    expect(areasOf(nodes, 'finanzen')).toEqual([['finanzen', 2]]);
    expect(areasOf(nodes, 'finanz')).toEqual([]);
    expect(areasOf(nodes, '')).toEqual([]);
    expect(areasOf(keys('a/x', 'b/x'), 'a')).toEqual([
      ['a', 1],
      ['b', 1],
    ]);
  });
});

describe('the network’s part under an area', () => {
  const NET = processNetwork(
    [
      ...keys('einkauf/a', 'einkauf/b', 'einkauf-2/c', 'lager/d', 'lager/e', 'lager/f'),
      node('einkauf/allein', { connected: false }),
      node('lager/allein', { connected: false }),
    ],
    [
      line('einkauf/a', 'einkauf/b'),
      line('einkauf/a', 'lager/d'),
      line('lager/d', 'lager/e'),
      line('einkauf-2/c', 'lager/e'),
      line('einkauf/b', 'lager/f', 'rejected'),
      line('lager/e', 'lager/f'),
    ],
  );

  it('without an area is the network itself: the same object, so the same graphKey', () => {
    const part = overviewPart(NET, '');
    expect(part.network).toBe(NET);
    expect(part.touching).toBe(NET);
    expect(part.nodes).toBe(NET.nodes);
    expect(part.inside).toBeNull();
    expect([part.aboveCap, part.inner]).toEqual([false, false]);
  });

  it('holds the folder’s processes, their direct neighbours and what touches the folder', () => {
    const part = overviewPart(NET, 'einkauf');
    expect(part.nodes.map((n) => n.model.key)).toEqual([
      'einkauf/a',
      'einkauf/allein',
      'einkauf/b',
    ]);
    expect([...part.inside!]).toEqual(['einkauf/a#P', 'einkauf/allein#P', 'einkauf/b#P']);
    // „einkauf-2“ is another folder; „lager/f“ is behind a rejected relation only, which draws no
    // line; „lager/allein“ is no process of the area
    expect(refsOf(part.network)).toEqual(['einkauf/a', 'einkauf/allein', 'einkauf/b', 'lager/d']);
    expect(part.graph.nodes).toEqual(['einkauf/a#P', 'einkauf/b#P', 'lager/d#P']);
    // the rejected one is still counted and listed
    expect(part.touching.edges.map((e) => [e.from, e.to])).toEqual([
      ['einkauf/a#P', 'einkauf/b#P'],
      ['einkauf/a#P', 'lager/d#P'],
      ['einkauf/b#P', 'lager/f#P'],
    ]);
    expect(part.graph.edges).toHaveLength(2);
    expect([part.aboveCap, part.inner]).toEqual([false, false]);
  });

  it('has a graphKey of its own per folder and per kind of drawing', () => {
    const drawn = ['', 'einkauf', 'einkauf-2', 'lager'].map((f) => overviewPart(NET, f));
    expect(new Set(drawn.map((p) => p.network.graphKey)).size).toBe(4);
  });

  /** `n` processes in `gross/`, a ring of `inner` lines, and `outer` lines to `n` neighbours. */
  function gross(n: number, inner: number, outer: number, neighbours: number) {
    const name = (i: number) => `gross/p${String(i).padStart(2, '0')}`;
    const other = (i: number) => `rand/q${String(i).padStart(2, '0')}`;
    return processNetwork(
      [
        ...Array.from({ length: n }, (_, i) => node(name(i))),
        ...Array.from({ length: neighbours }, (_, i) => node(other(i))),
      ],
      [
        ...Array.from({ length: inner }, (_, i) =>
          line(name(i % n), name((i + 1 + Math.floor(i / n)) % n)),
        ),
        ...Array.from({ length: outer }, (_, i) =>
          line(name((i + Math.floor(i / neighbours)) % n), other(i % neighbours)),
        ),
      ],
    );
  }

  it('past 48 processes with the neighbours draws only the connections inside', () => {
    expect(NETWORK_OVERVIEW_CAP).toEqual({ processes: 48, edges: 60 });
    const fits = overviewPart(gross(40, 40, 8, 8), 'gross');
    expect([fits.graph.nodes.length, fits.graph.edges.length]).toEqual([48, 48]);
    expect([fits.inner, fits.aboveCap]).toEqual([false, false]);
    const past = overviewPart(gross(40, 40, 9, 9), 'gross');
    expect([past.graph.nodes.length, past.graph.edges.length]).toEqual([40, 40]);
    expect([past.inner, past.aboveCap]).toEqual([true, false]);
    // counted and listed are all of them
    expect(past.touching.edges).toHaveLength(49);
    expect(past.network.graphKey).not.toBe(fits.network.graphKey);
    expect(past.network.graphKey).not.toBe(past.touching.graphKey);
  });

  it('past 60 connections too, and names the processes the drawing then lacks', () => {
    const fits = overviewPart(gross(20, 40, 20, 5), 'gross');
    expect([fits.inner, fits.graph.edges.length]).toEqual([false, 60]);
    const past = overviewPart(gross(20, 40, 21, 5), 'gross');
    expect([past.inner, past.graph.edges.length]).toEqual([true, 40]);
    // two more whose connections all lead outside
    const net = gross(20, 40, 21, 5);
    const lacking = processNetwork(
      [...net.nodes, ...keys('gross/x', 'gross/y')],
      [...net.edges, line('gross/x', 'rand/q00'), line('gross/y', 'rand/q00')],
    );
    const part = overviewPart(lacking, 'gross');
    expect(part.inner).toBe(true);
    expect(noteOf(part, new Set(), [], () => true)).toBe(
      'Gezeichnet sind nur die Verbindungen innerhalb des Bereichs; mit allen wäre die Zeichnung zu groß. 2 Prozesse nur mit Verbindungen nach außen fehlen. „Liste“ zeigt alle.',
    );
  });

  it('is above the cap where even those are too many, or none lies inside', () => {
    const many = overviewPart(gross(49, 49, 5, 5), 'gross');
    expect([many.inner, many.aboveCap]).toEqual([false, true]);
    // 1 process, 61 neighbours, no connection inside: no drawing of it alone
    const star = overviewPart(gross(1, 0, 61, 61), 'gross');
    expect([star.inner, star.aboveCap]).toEqual([false, true]);
  });
});

describe('the note under „Bereich“', () => {
  const net = processNetwork(keys('a/x', 'a/y', 'b/x', 'c/x'), [
    line('a/x', 'a/y'),
    line('a/x', 'b/x'),
    line('a/y', 'c/x'),
  ]);
  const part = overviewPart(net, 'a');
  const on = (...refs: string[]) => {
    const all = new Set(refs);
    return (ref: string) => all.has(ref);
  };
  const everywhere = () => true;
  const none = new Set<string>();

  it('counts what is pale: the neighbours, but no search hit among them', () => {
    expect(noteOf(part, none, [], everywhere)).toBe(
      'Blass: 2 Prozesse außerhalb, direkt verbunden.',
    );
    expect(noteOf(part, new Set(['b/x#P']), [], everywhere)).toBe(
      'Blass: 1 Prozess außerhalb, direkt verbunden.',
    );
    expect(noteOf(part, new Set(['b/x#P', 'c/x#P']), [], everywhere)).toBe('');
    const alone = processNetwork(keys('a/x', 'a/y', 'b/x', 'b/y'), [
      line('a/x', 'a/y'),
      line('b/x', 'b/y'),
    ]);
    expect(noteOf(overviewPart(alone, 'a'), none, [], everywhere)).toBe('');
  });

  it('counts the neighbours the filters leave without a line', () => {
    const mixed = overviewPart(
      processNetwork(keys('a/x', 'a/y', 'b/x', 'c/x'), [
        line('a/x', 'a/y'),
        line('a/x', 'b/x'),
        line('a/y', 'c/x', 'proposed'),
        // in the model, so without a status: b/x keeps it under every status
        networkEdge({ type: 'flow', from: 'a/y#P', to: 'b/x#P', keys: ['Auftrag'] }),
      ]),
      'a',
    );
    const under = (filters: Parameters<typeof filtersOf>[0], hits = none) =>
      noteOf(mixed, hits, [], everywhere, filters);
    expect(under({})).toBe('Blass: 2 Prozesse außerhalb, direkt verbunden.');
    expect(under({ status: 'accepted' })).toBe(
      'Blass: 2 Prozesse außerhalb, direkt verbunden, davon 1 nur über ausgeblendete Verbindungen.',
    );
    expect(under({ status: 'held', types: 'message' })).toBe(
      'Blass: 2 Prozesse außerhalb, direkt verbunden, davon 2 nur über ausgeblendete Verbindungen.',
    );
    // a hit is not pale, so it is not counted there either
    expect(under({ status: 'accepted' }, new Set(['c/x#P']))).toBe(
      'Blass: 1 Prozess außerhalb, direkt verbunden.',
    );
  });

  it('says how many of the step’s processes and of the hits the drawing holds', () => {
    // the step has a process there: it dims, not the area, so nothing is said of „Blass“
    expect(noteOf(part, none, ['a/x#P', 'd/x#P', 'd/y#P'], on('a/x#P'))).toBe(
      '1 von 3 Prozessen des Schritts steht in dieser Zeichnung.',
    );
    expect(noteOf(part, none, ['a/x#P', 'a/y#P', 'd/x#P'], on('a/x#P', 'a/y#P'))).toBe(
      '2 von 3 Prozessen des Schritts stehen in dieser Zeichnung.',
    );
    expect(noteOf(part, none, ['a/x#P'], everywhere)).toBe('');
    expect(noteOf(part, none, ['d/x#P'], on())).toBe(
      'Blass: 2 Prozesse außerhalb, direkt verbunden. Kein Prozess des Schritts steht in dieser Zeichnung.',
    );
    expect(noteOf(part, new Set(['a/x#P', 'd/x#P']), [], on('a/x#P'))).toBe(
      'Blass: 2 Prozesse außerhalb, direkt verbunden. 1 von 2 Treffern steht in dieser Zeichnung.',
    );
    expect(noteOf(part, new Set(['d/x#P']), [], on())).toBe(
      'Blass: 2 Prozesse außerhalb, direkt verbunden. Kein Treffer steht in dieser Zeichnung.',
    );
  });
});

describe('an empty „Liste“ under an area', () => {
  it('names the area between the search and the step', () => {
    const by = { search: false, area: false, step: false, filters: false };
    expect(nothingFits({ ...by, area: true })).toBe('Keine Verbindung passt zum Bereich.');
    expect(nothingFits({ ...by, area: true, search: true })).toBe(
      'Keine Verbindung passt zur Suche und zum Bereich.',
    );
    expect(nothingFits({ search: true, area: true, step: true, filters: true })).toBe(
      'Keine Verbindung passt zur Suche, zum Bereich, zum Schritt und zu den Filtern.',
    );
    expect(nothingFits(by)).toBe('Keine Verbindung passt zu den Filtern.');
  });
});

describe('„Bereich“ in the map’s URL (M5 §3.4)', () => {
  it('keeps a folder, also with the slash „Bereich“ shows, and drops what is none', () => {
    expect(parseNetworkSearch({ area: 'einkauf/archiv' })).toEqual({ area: 'einkauf/archiv' });
    expect(parseNetworkSearch({ area: 'finanzen/' })).toEqual({ area: 'finanzen' });
    for (const area of ['', '  ', '/', '//', 42, null, ['finanzen']])
      expect(parseNetworkSearch({ area }), JSON.stringify(area)).toEqual({});
  });

  it('is part of the map’s state a link out carries and the way back restores', () => {
    const map = mapStateOf({ area: 'finanzen', view: 'list', process: 'finanzen/a#P' });
    expect(map).toEqual({ area: 'finanzen', view: 'list' });
    expect(parseMapState(map, 'finanzen/a#P')).toEqual(map);
  });
});
