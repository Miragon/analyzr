/**
 * The process network's layout (M5 S2, `@analyzr/contracts/network-layout`): the overview's ELK
 * input, ELK's result as absolute geometry through `edge.container`, the focus view's columns
 * and stacked column, and the geometry checks G2 to G6. ELK itself runs in eval-tools' tests
 * (eval/tools/test/network.test.ts); here every ELK result is canned.
 */
import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

import {
  FOCUS_GROUP_CAP,
  NETWORK_ELK_OPTIONS,
  NETWORK_GEOMETRY_VERSION,
  NETWORK_NODE_HEIGHT,
  NETWORK_NODE_WIDTH,
  NETWORK_OVERVIEW_CAP,
  NETWORK_VIEWPORTS,
  aboveOverviewCap,
  compareNames,
  edgeLength,
  edgesOffTheirBoxes,
  edgesThroughForeignBoxes,
  elkAbsolute,
  elkGraph,
  fitScale,
  focusBoxes,
  focusLayout,
  layoutNetwork,
  networkGeometry,
  overlappingPairs,
  overviewFits,
  overviewGraph,
  readableFocusViews,
  segmentCrossesBox,
  type ElkNodeLike,
  type FocusLayout,
  type LayoutEdge,
  type LayoutNetwork,
  type NodeBox,
} from '../src/network-layout.ts';

const ref = (i: number) => `m${String(i).padStart(2, '0')}.bpmn#P`;
const edge = (type: string, from: string, to: string, live = true): LayoutEdge => ({
  key: `${type}|${from}|${to}`,
  type,
  from,
  to,
  live,
});

/** G2 to G4 on a focus view: no overlap, every edge on its boxes, none through a foreign box. */
function expectClean(layout: FocusLayout) {
  const boxes = focusBoxes(layout);
  expect(overlappingPairs(boxes)).toEqual([]);
  expect(edgesOffTheirBoxes(layout.edges, boxes)).toEqual([]);
  expect(edgesThroughForeignBoxes(layout.edges, boxes)).toEqual([]);
}

describe('the module', () => {
  it('has no runtime import, so the web loads it in a lazy chunk without zod or elkjs', async () => {
    const source = await readFile(new URL('../src/network-layout.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/^import (?!type )/m);
    expect(source).not.toMatch(/\bfrom '(?:elkjs|node:)|\brequire\(|\.localeCompare\(/);
  });

  it('pins what makes the geometry: a change bumps NETWORK_GEOMETRY_VERSION (the web cache key)', () => {
    // The web caches a layout by graphKey, the elkjs version and NETWORK_GEOMETRY_VERSION (M5
    // §2.8). Change the options or the node size only together with the version, then pin both
    // here and the fixture's geometry in eval/tools/test/network.test.ts.
    expect({
      version: NETWORK_GEOMETRY_VERSION,
      options: NETWORK_ELK_OPTIONS,
      node: [NETWORK_NODE_WIDTH, NETWORK_NODE_HEIGHT],
    }).toEqual({
      version: 1,
      options: {
        'elk.algorithm': 'layered',
        'elk.direction': 'RIGHT',
        'elk.edgeRouting': 'ORTHOGONAL',
        'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
        'elk.layered.spacing.nodeNodeBetweenLayers': '44',
        'elk.spacing.nodeNode': '18',
        'elk.spacing.edgeNode': '14',
        'elk.spacing.edgeEdge': '7',
        'elk.layered.spacing.edgeNodeBetweenLayers': '14',
        'elk.padding': '[top=24,left=24,bottom=24,right=24]',
        'elk.randomSeed': '1',
        'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
      },
      node: [220, 52],
    });
  });
});

describe('compareNames', () => {
  it('orders German names with umlauts and ß as their base letters, case-blind, without ICU', () => {
    const names = [
      'Zahlung',
      'Übergabe',
      'apfel',
      'Ärger',
      'Abrechnung',
      'Öl',
      'Straße',
      'Strasse',
    ];
    expect([...names].sort(compareNames)).toEqual([
      'Abrechnung',
      'apfel',
      'Ärger',
      'Öl',
      'Strasse',
      'Straße',
      'Übergabe',
      'Zahlung',
    ]);
  });

  it('files the decomposed form as the composed one, and other diacritics as their base letters', () => {
    const decomposed = 'Mu\u0308ller';
    expect(compareNames(decomposed, 'Müller')).not.toBe(0);
    // Both before „Mulz“; between themselves by UTF-16 code units (u before ü).
    expect(['Mulz', 'Müller', decomposed].sort(compareNames)).toEqual([
      decomposed,
      'Müller',
      'Mulz',
    ]);
    expect(['Zeta', 'École', 'Eber', 'Ende'].sort(compareNames)).toEqual([
      'Eber',
      'École',
      'Ende',
      'Zeta',
    ]);
    expect(['STRASSE', 'Straße', 'STRAẞE'].sort(compareNames)).toEqual([
      'STRASSE',
      'STRAẞE',
      'Straße',
    ]);
  });
});

describe('overviewGraph', () => {
  const nodes = [3, 1, 2, 4, 5].map((i) => ({ ref: ref(i), name: `P${i}` }));
  const edges = [
    edge('message', ref(2), ref(1)),
    edge('call', ref(1), ref(2)),
    edge('call', ref(3), ref(1)),
    edge('signal', ref(4), ref(1), false),
    edge('call', ref(5), ref(5)),
    edge('call', ref(1), 'gone.bpmn#P'),
  ];

  it('lays out the live edges between two known processes and the processes they join', () => {
    expect(overviewGraph({ nodes, edges })).toEqual({
      nodes: [ref(1), ref(2), ref(3)],
      edges: [
        { key: `call|${ref(1)}|${ref(2)}`, from: ref(1), to: ref(2) },
        { key: `call|${ref(3)}|${ref(1)}`, from: ref(3), to: ref(1) },
        { key: `message|${ref(2)}|${ref(1)}`, from: ref(2), to: ref(1) },
      ],
    });
  });

  it('gives the same ELK input whatever order the answer has', () => {
    const one = JSON.stringify(elkGraph(overviewGraph({ nodes, edges })));
    const other = JSON.stringify(
      elkGraph(overviewGraph({ nodes: [...nodes].reverse(), edges: [...edges].reverse() })),
    );
    expect(other).toBe(one);
  });

  it('numbers nodes and edges for ELK, with the product options and overrides laid over them', () => {
    const graph = elkGraph(overviewGraph({ nodes, edges }), {
      'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
    });
    expect(graph.children).toEqual(
      [0, 1, 2].map((i) => ({
        id: `n${i}`,
        width: NETWORK_NODE_WIDTH,
        height: NETWORK_NODE_HEIGHT,
      })),
    );
    expect(graph.edges?.map((e) => [e.id, e.sources[0], e.targets[0]])).toEqual([
      ['e0', 'n0', 'n1'],
      ['e1', 'n2', 'n0'],
      ['e2', 'n1', 'n0'],
    ]);
    expect(graph.layoutOptions).toEqual({
      ...NETWORK_ELK_OPTIONS,
      'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
    });
    expect(NETWORK_ELK_OPTIONS['elk.randomSeed']).toBe('1');
    expect(NETWORK_ELK_OPTIONS['elk.layered.considerModelOrder.strategy']).toBe('NODES_AND_EDGES');
  });

  it('is above the cap past either bound, and at the cap not', () => {
    const chain = (processes: number, extra: number): LayoutNetwork => {
      const ns = Array.from({ length: processes }, (_, i) => ({ ref: ref(i), name: `P${i}` }));
      const es = ns.slice(1).map((n, i) => edge('call', ref(i), n.ref));
      for (let i = 0; i < extra; i++) es.push(edge('message', ref(i + 1), ref(i)));
      return { nodes: ns, edges: es };
    };
    const { processes, edges: cap } = NETWORK_OVERVIEW_CAP;
    expect(aboveOverviewCap(overviewGraph(chain(processes, cap - processes + 1)))).toBe(false);
    expect(aboveOverviewCap(overviewGraph(chain(processes + 1, 0)))).toBe(true);
    expect(aboveOverviewCap(overviewGraph(chain(processes, cap - processes + 2)))).toBe(true);
  });
});

describe('elkAbsolute', () => {
  // A compound result as ELK gives it: `b` and `a` inside `group`; edge `ab`, declared at the
  // root, comes in the coordinates of `group` (its container); `inner`, declared in `group` with
  // no container, in the declaring node's; `ca` in the root's, in two sections given backwards.
  const result: ElkNodeLike = {
    id: 'root',
    x: 0,
    y: 0,
    width: 900,
    height: 300,
    children: [
      { id: 'c', x: 12, y: 100, width: 220, height: 52 },
      {
        id: 'group',
        x: 300,
        y: 40,
        width: 560,
        height: 200,
        children: [
          { id: 'a', x: 40, y: 40, width: 220, height: 52 },
          { id: 'b', x: 300, y: 40, width: 220, height: 52 },
        ],
        edges: [
          {
            id: 'inner',
            sources: ['b'],
            targets: ['a'],
            sections: [
              {
                id: 's',
                startPoint: { x: 410, y: 92 },
                bendPoints: [
                  { x: 410, y: 120 },
                  { x: 150, y: 120 },
                ],
                endPoint: { x: 150, y: 92 },
              },
            ],
          },
        ],
      },
    ],
    edges: [
      {
        id: 'ab',
        sources: ['a'],
        targets: ['b'],
        container: 'group',
        sections: [{ id: 's0', startPoint: { x: 260, y: 66 }, endPoint: { x: 300, y: 66 } }],
      },
      {
        id: 'ca',
        sources: ['c'],
        targets: ['a'],
        container: 'root',
        sections: [
          {
            id: 's2',
            startPoint: { x: 280, y: 126 },
            bendPoints: [{ x: 280, y: 106 }],
            endPoint: { x: 340, y: 106 },
            incomingSections: ['s1'],
          },
          {
            id: 's1',
            startPoint: { x: 232, y: 126 },
            endPoint: { x: 280, y: 126 },
            outgoingSections: ['s2'],
          },
        ],
      },
    ],
  };

  it('adds each parent’s origin to its children and each container’s origin to its edges', () => {
    const abs = elkAbsolute(result);
    expect(abs.nodes.get('a')).toEqual({ x: 340, y: 80, width: 220, height: 52 });
    expect(abs.nodes.get('b')).toEqual({ x: 600, y: 80, width: 220, height: 52 });
    expect(abs.edges.get('ab')?.points).toEqual([
      { x: 560, y: 106 },
      { x: 600, y: 106 },
    ]);
    expect(abs.edges.get('inner')?.points).toEqual([
      { x: 710, y: 132 },
      { x: 710, y: 160 },
      { x: 450, y: 160 },
      { x: 450, y: 132 },
    ]);
    // Sections chained along outgoingSections, the shared point once.
    expect(abs.edges.get('ca')?.points).toEqual([
      { x: 232, y: 126 },
      { x: 280, y: 126 },
      { x: 280, y: 106 },
      { x: 340, y: 106 },
    ]);
  });

  it('puts every edge end on its boxes, which the container-blind reading would not', () => {
    const abs = elkAbsolute(result);
    const boxes: NodeBox[] = [...abs.nodes].map(([id, box]) => ({ ref: id, ...box }));
    const lines = [...abs.edges].map(([key, e]) => ({
      key,
      from: e.sources[0] ?? '',
      to: e.targets[0] ?? '',
      points: e.points,
    }));
    expect(edgesOffTheirBoxes(lines, boxes)).toEqual([]);
    const blind = lines.map((l) =>
      l.key === 'ab'
        ? {
            ...l,
            points: [
              { x: 260, y: 66 },
              { x: 300, y: 66 },
            ],
          }
        : l,
    );
    expect(edgesOffTheirBoxes(blind, boxes)).toEqual(['ab']);
  });

  it('maps the overview’s ELK ids back to refs and keys', async () => {
    const network: LayoutNetwork = {
      nodes: [
        { ref: ref(2), name: 'B' },
        { ref: ref(1), name: 'A' },
      ],
      edges: [edge('call', ref(1), ref(2))],
    };
    const elk = {
      layout: (graph: ElkNodeLike): Promise<ElkNodeLike> =>
        Promise.resolve({
          ...graph,
          width: 532,
          height: 100,
          children: [
            { id: 'n0', x: 24, y: 24, width: 220, height: 52 },
            { id: 'n1', x: 288, y: 24, width: 220, height: 52 },
          ],
          edges: [
            {
              id: 'e0',
              sources: ['n0'],
              targets: ['n1'],
              container: 'root',
              sections: [{ id: 's', startPoint: { x: 244, y: 50 }, endPoint: { x: 288, y: 50 } }],
            },
          ],
        }),
    };
    const geometry = await layoutNetwork(elk, network);
    expect(geometry).toEqual({
      width: 532,
      height: 100,
      nodes: [
        { ref: ref(1), x: 24, y: 24, width: 220, height: 52 },
        { ref: ref(2), x: 288, y: 24, width: 220, height: 52 },
      ],
      edges: [
        {
          key: `call|${ref(1)}|${ref(2)}`,
          from: ref(1),
          to: ref(2),
          points: [
            { x: 244, y: 50 },
            { x: 288, y: 50 },
          ],
        },
      ],
    });
    expect(
      networkGeometry(overviewGraph(network), await elk.layout(elkGraph(overviewGraph(network)))),
    ).toEqual(geometry);
  });
});

describe('fitScale', () => {
  it('fits a drawing into a canvas less 16 px on each side', () => {
    expect(fitScale({ width: 1972, height: 200 }, NETWORK_VIEWPORTS.desktop)).toBe(0.5);
    expect(fitScale({ width: 100, height: 1272 }, NETWORK_VIEWPORTS.desktop)).toBe(0.5);
    expect(fitScale({ width: 0, height: 0 }, NETWORK_VIEWPORTS.phone)).toBe(
      Number.POSITIVE_INFINITY,
    );
  });

  it('shows an overview only when it fits at 0.3 or more on its canvas (G5, M5 §4.9)', () => {
    // 1018 - 32 = 986 px wide: 3286 px fit at 0.3006, 3290 px at 0.2997.
    expect(overviewFits({ width: 3286, height: 600 })).toBe(true);
    expect(overviewFits({ width: 3290, height: 600 })).toBe(false);
    expect(overviewFits({ width: 600, height: 2120 })).toBe(true);
    expect(overviewFits({ width: 600, height: 2130 })).toBe(false);
    // The map's own canvas: 1440 × 900 beside the 440 px panel leaves 1000 px.
    expect(overviewFits({ width: 3286, height: 600 }, { width: 1000, height: 668 })).toBe(false);
    expect(overviewFits({ width: 0, height: 0 })).toBe(true);
  });
});

describe('focusLayout', () => {
  const focus = ref(0);
  const named = (i: number, name: string) => ({ ref: ref(i), name });

  it('is null for a process the answer does not hold', () => {
    expect(focusLayout({ nodes: [named(0, 'A')], edges: [] }, ref(9), 'desktop')).toBeNull();
  });

  it('draws a neighbour joined both ways once, under „Eingehend“, with both edges', () => {
    const network: LayoutNetwork = {
      nodes: [named(0, 'Auftrag'), named(1, 'Kreditprüfung'), named(2, 'Versand')],
      edges: [
        edge('call', focus, ref(1)),
        edge('message', ref(1), focus),
        edge('signal', focus, ref(2)),
        edge('call', ref(2), ref(1)),
        edge('message', focus, ref(2), false),
      ],
    };
    for (const viewport of ['desktop', 'phone'] as const) {
      const layout = focusLayout(network, focus, viewport)!;
      expect(layout.groups.map((g) => [g.side, g.nodes.map((n) => n.ref)])).toEqual([
        ['incoming', [ref(1)]],
        ['outgoing', [ref(2)]],
      ]);
      expect(layout.edges.map((e) => e.key)).toEqual([
        `call|${focus}|${ref(1)}`,
        `message|${ref(1)}|${focus}`,
        `signal|${focus}|${ref(2)}`,
      ]);
      expectClean(layout);
    }
  });

  it('orders each group by name in German order and caps it, counting the rest', () => {
    const names = ['Zoll', 'Übergabe', 'Abholung', 'Ärger', 'Mahnung', 'Öffnung', 'Buchung'];
    const network: LayoutNetwork = {
      nodes: [named(0, 'Auftrag'), ...names.map((n, i) => named(i + 1, n))],
      edges: names.map((_, i) => edge('call', focus, ref(i + 1))),
    };
    const phone = focusLayout(network, focus, 'phone')!;
    const out = phone.groups[0]!;
    expect(out.side).toBe('outgoing');
    expect(out.total).toBe(7);
    expect(out.nodes.map((n) => network.nodes.find((x) => x.ref === n.ref)?.name)).toEqual([
      'Abholung',
      'Ärger',
      'Buchung',
      'Mahnung',
    ]);
    expect(out.nodes).toHaveLength(FOCUS_GROUP_CAP.phone);
    expect(out.more?.count).toBe(3);
    expect(phone.edges).toHaveLength(4);
    expectClean(phone);
    const desktop = focusLayout(network, focus, 'desktop')!;
    expect(desktop.groups[0]?.nodes).toHaveLength(7);
    expect(desktop.groups[0]?.more).toBeNull();
  });

  // Groups full to the cap on both sides, one neighbour joined both ways with two edges each way.
  const full = (cap: number): LayoutNetwork => {
    const nodes = [named(0, 'Auftrag')];
    const edges: LayoutEdge[] = [];
    for (let i = 1; i <= cap + 2; i++) {
      nodes.push(named(i, `Eingang ${String(i).padStart(2, '0')}`));
      edges.push(edge('call', ref(i), focus));
    }
    edges.push(edge('message', focus, ref(1)), edge('signal', focus, ref(1)));
    for (let i = cap + 3; i <= 2 * cap + 5; i++) {
      nodes.push(named(i, `Ausgang ${String(i).padStart(2, '0')}`));
      edges.push(edge('message', focus, ref(i)));
    }
    return { nodes, edges };
  };

  it('stacks one column on a phone: „Eingehend“ above, the process, „Ausgehend“ below', () => {
    const layout = focusLayout(full(FOCUS_GROUP_CAP.phone), focus, 'phone')!;
    const [incoming, outgoing] = layout.groups;
    expect(layout.width).toBe(NETWORK_NODE_WIDTH + 48);
    for (const box of focusBoxes(layout)) expect(box.x).toBe(24);
    expect(incoming?.nodes).toHaveLength(FOCUS_GROUP_CAP.phone);
    expect(outgoing?.nodes).toHaveLength(FOCUS_GROUP_CAP.phone);
    expect(Math.max(...incoming!.nodes.map((n) => n.y + n.height))).toBeLessThan(layout.process.y);
    expect(Math.min(...outgoing!.nodes.map((n) => n.y))).toBeGreaterThan(layout.process.y + 52);
    expect(incoming?.more?.count).toBe(2);
    expect(outgoing?.more?.count).toBe(3);
    // Every edge runs in the padding beside the column: orthogonal, four points.
    for (const e of layout.edges) {
      expect(e.points).toHaveLength(4);
      expect(e.points[1]!.x < 24 || e.points[1]!.x > 244).toBe(true);
    }
    expect(layout.edges).toHaveLength(FOCUS_GROUP_CAP.phone * 2 + 2);
    expectClean(layout);
    expect(fitScale(layout, NETWORK_VIEWPORTS.phone)).toBeGreaterThanOrEqual(0.8);
  });

  it('draws three columns on a desktop, edges straight across the gaps', () => {
    const layout = focusLayout(full(FOCUS_GROUP_CAP.desktop), focus, 'desktop')!;
    const [incoming, outgoing] = layout.groups;
    expect(layout.width).toBe(948);
    for (const n of incoming!.nodes) expect(n.x).toBe(24);
    expect(layout.process.x).toBe(364);
    for (const n of outgoing!.nodes) expect(n.x).toBe(704);
    for (const e of layout.edges) expect(e.points).toHaveLength(2);
    expectClean(layout);
    expect(fitScale(layout, NETWORK_VIEWPORTS.desktop)).toBeGreaterThanOrEqual(0.8);
  });

  it('counts the readable focus views per canvas (G6)', () => {
    const network = full(FOCUS_GROUP_CAP.desktop);
    expect(readableFocusViews(network, 'desktop')).toEqual({
      readable: network.nodes.length,
      processes: network.nodes.length,
    });
    expect(readableFocusViews(network, 'phone')).toEqual({
      readable: network.nodes.length,
      processes: network.nodes.length,
    });
    // Above the cap the phone's view still fits: the rest is counted, not drawn.
    expect(readableFocusViews(full(40), 'phone').readable).toBe(2 * 40 + 6);
  });
});

describe('the geometry checks', () => {
  const box = (ref: string, x: number, y: number): NodeBox => ({
    ref,
    x,
    y,
    width: 100,
    height: 50,
  });

  it('G2 finds overlapping boxes, and a shared border is no overlap', () => {
    expect(overlappingPairs([box('a', 0, 0), box('b', 100, 0), box('c', 0, 50)])).toEqual([]);
    expect(overlappingPairs([box('a', 0, 0), box('b', 99, 49)])).toEqual([['a', 'b']]);
  });

  it('G3 finds an edge with an end more than 3 px off its box', () => {
    const boxes = [box('a', 0, 0), box('b', 200, 0)];
    const line = (to: number) => ({
      key: 'k',
      from: 'a',
      to: 'b',
      points: [
        { x: 100, y: 25 },
        { x: to, y: 25 },
      ],
    });
    expect(edgesOffTheirBoxes([line(197)], boxes)).toEqual([]);
    expect(edgesOffTheirBoxes([line(196)], boxes)).toEqual(['k']);
    expect(edgesOffTheirBoxes([{ ...line(200), points: [] }], boxes)).toEqual(['k']);
    // An end that is not a finite point is no end on its box.
    const nan = { x: Number.NaN, y: Number.NaN };
    expect(edgesOffTheirBoxes([{ ...line(200), points: [nan, nan] }], boxes)).toEqual(['k']);
    expect(edgesOffTheirBoxes([{ ...line(200), points: [{ x: 100, y: 25 }, nan] }], boxes)).toEqual(
      ['k'],
    );
  });

  it('G4 finds a segment through a foreign box, not along its border or through its own', () => {
    const boxes = [box('a', 0, 0), box('b', 400, 0), box('x', 200, 0)];
    const through = {
      key: 't',
      from: 'a',
      to: 'b',
      points: [
        { x: 100, y: 25 },
        { x: 400, y: 25 },
      ],
    };
    const along = {
      key: 'l',
      from: 'a',
      to: 'b',
      points: [
        { x: 100, y: 50 },
        { x: 400, y: 50 },
      ],
    };
    expect(edgesThroughForeignBoxes([through, along], boxes)).toEqual(['t']);
    expect(segmentCrossesBox({ x: 0, y: 0 }, { x: 10, y: 10 }, box('x', 20, 20))).toBe(false);
    expect(segmentCrossesBox({ x: 150, y: 100 }, { x: 150, y: -100 }, box('x', 100, 0))).toBe(true);
  });

  it('measures edge length and bends as the prototype did', () => {
    expect(
      edgeLength([
        {
          key: 'k',
          from: 'a',
          to: 'b',
          points: [
            { x: 0, y: 0 },
            { x: 30, y: 0 },
            { x: 30, y: 40 },
          ],
        },
        {
          key: 'l',
          from: 'a',
          to: 'b',
          points: [
            { x: 0, y: 0 },
            { x: 3, y: 4 },
          ],
        },
      ]),
    ).toEqual({ length: 75, bends: 1 });
  });
});
