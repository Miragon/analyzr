import type { NetworkEdge, NetworkEdgeType, NetworkNode, ProcessNetwork } from '@analyzr/client';
import {
  OVERVIEW_MIN_SCALE,
  fitScale,
  overviewFits,
  type Box,
  type FocusLayout,
  type NetworkGeometry,
  type Point,
  type Viewport,
} from '@analyzr/contracts/network-layout';

import { drawnCount, drawnStatus, filtersOf, sortNodes, type NetworkFilters } from '@/lib/network';

import type { DrawnStatus } from '../edge-style';
import type { NetworkAnalysisMarks, NetworkMark, NetworkSelection } from '../network-canvas-types';
import { stripLayout, type FocusRule } from './layout';

/**
 * What the canvas draws (M5 §4.4) as plain data, from S2's geometry: the overview's ELK result
 * or the focus view's fixed layout, plus the strip „Ohne Verbindung im Netz“. And the state of
 * each drawn element under the filters, the selection and the search (hidden, dimmed, a hit, a
 * label kept below zoom 0.3, a process or an edge the selected process's analysis marks), so
 * filters, the selection and an analysis never lay out again. No DOM: the diagram (`diagram.ts`)
 * draws it.
 */

export interface DrawnNode {
  /** The diagram element's id (`node-<i>`): refs never become DOM ids. */
  readonly id: string;
  readonly ref: string;
  readonly box: Box;
  /** The name in at most two lines (`labels.ts`). */
  readonly lines: readonly string[];
  /** The full name, for the name on one line (zoom 0.3 to 0.85) and the label kept below 0.3. */
  readonly name: string;
  /** The process's open ends, „2 offen“ or the count tag (0 draws none). */
  readonly openEnds: number;
  /** A process of the strip „Ohne Verbindung im Netz“. */
  readonly strip: boolean;
}

export interface DrawnEdge {
  readonly id: string;
  readonly key: string;
  readonly type: NetworkEdgeType;
  readonly from: string;
  readonly to: string;
  readonly points: readonly Point[];
  /** The status its line tells without a filter: drawn with it, so never solid for a moment. */
  readonly status: DrawnStatus;
}

/** A text row of the drawing: a focus group's header, its „und n weitere“, the strip's header. */
export interface DrawnText {
  readonly id: string;
  readonly box: Box;
  readonly text: string;
  readonly tone: 'header' | 'more';
}

export interface Drawing {
  readonly kind: 'overview' | 'focus';
  readonly width: number;
  readonly height: number;
  readonly nodes: readonly DrawnNode[];
  readonly edges: readonly DrawnEdge[];
  readonly texts: readonly DrawnText[];
  /** For a focus view: which layout the canvas chose (`chooseFocusLayout`). */
  readonly rule: FocusRule | null;
}

/** How a name is wrapped (`wrapName` with the browser's measure). */
export type Wrap = (name: string) => readonly string[];

const nodeOf = (network: ProcessNetwork) => {
  const byRef = new Map(network.nodes.map((n) => [n.ref, n]));
  return (ref: string): NetworkNode | undefined => byRef.get(ref);
};

const edgeOf = (network: ProcessNetwork) => {
  const byKey = new Map(network.edges.map((e) => [e.key, e]));
  return (key: string): NetworkEdge | undefined => byKey.get(key);
};

/** The lines of a layout with their edges; one whose edge the answer does not hold is left out. */
function drawnEdges(
  network: ProcessNetwork,
  lines: readonly { readonly key: string; readonly points: readonly Point[] }[],
): DrawnEdge[] {
  const edge = edgeOf(network);
  return lines.flatMap(({ key, points }, i) => {
    const e = edge(key);
    if (!e) return [];
    const { type, from, to } = e;
    const status = drawnStatus(e, filtersOf({})) ?? 'proposed';
    return [{ id: `edge-${i}`, key, type, from, to, points, status }];
  });
}

/**
 * The overview: ELK's boxes and lines; with `unconnected` the processes without a live
 * connection as a strip below, by name in German order (`compareNames`).
 */
export function overviewDrawing(
  network: ProcessNetwork,
  geometry: NetworkGeometry,
  unconnected: boolean,
  wrap: Wrap,
): Drawing {
  const node = nodeOf(network);
  const nodes: DrawnNode[] = geometry.nodes.map((box, i) => {
    const n = node(box.ref);
    const name = n?.name ?? '';
    return {
      id: `node-${i}`,
      ref: box.ref,
      box,
      lines: wrap(name),
      name,
      openEnds: n?.openEnds.total ?? 0,
      strip: false,
    };
  });
  const edges = drawnEdges(network, geometry.edges);
  const texts: DrawnText[] = [];
  let width = geometry.width;
  let height = geometry.height;
  if (unconnected) {
    const laidOut = new Set(geometry.nodes.map((n) => n.ref));
    const alone = sortNodes(network.nodes.filter((n) => !n.connected && !laidOut.has(n.ref)));
    if (alone.length > 0) {
      const strip = stripLayout(geometry, alone.length);
      texts.push({
        id: 'strip',
        box: strip.header,
        text: 'Ohne Verbindung im Netz',
        tone: 'header',
      });
      alone.forEach((n, i) => {
        nodes.push({
          id: `node-${nodes.length}`,
          ref: n.ref,
          box: strip.boxes[i]!,
          lines: wrap(n.name),
          name: n.name,
          openEnds: n.openEnds.total,
          strip: true,
        });
      });
      width = strip.width;
      height = strip.bottom;
    }
  }
  return { kind: 'overview', width, height, nodes, edges, texts, rule: null };
}

/**
 * „Eingehend“ and „Ausgehend“, the focus groups' headers, without a number: a neighbour joined
 * both ways stands once, under „Eingehend“, while the panel's „Ausgehend (n)“ and „Eingehend (n)“
 * count the connections they list, so the same word would carry two numbers on one screen.
 * „und n weitere“ counts the processes the group does not draw.
 */
export const GROUP_TITLE = { incoming: 'Eingehend', outgoing: 'Ausgehend' } as const;

/** The focus view of S2's `focusLayout` over the `?focus=` answer. */
export function focusDrawing(
  network: ProcessNetwork,
  layout: FocusLayout,
  rule: FocusRule,
  wrap: Wrap,
): Drawing {
  const node = nodeOf(network);
  const boxes = [layout.process, ...layout.groups.flatMap((g) => g.nodes)];
  const nodes: DrawnNode[] = boxes.map((box, i) => {
    const n = node(box.ref);
    const name = n?.name ?? '';
    return {
      id: `node-${i}`,
      ref: box.ref,
      box,
      lines: wrap(name),
      name,
      openEnds: n?.openEnds.total ?? 0,
      strip: false,
    };
  });
  const texts: DrawnText[] = layout.groups.flatMap((g, i) => [
    {
      id: `group-${i}`,
      box: g.header,
      text: GROUP_TITLE[g.side],
      tone: 'header' as const,
    },
    ...(g.more
      ? [
          {
            id: `more-${i}`,
            box: g.more.box,
            text: `und ${g.more.count} weitere`,
            tone: 'more' as const,
          },
        ]
      : []),
  ]);
  const edges = drawnEdges(network, layout.edges);
  return {
    kind: 'focus',
    width: layout.width,
    height: layout.height,
    nodes,
    edges,
    texts,
    rule,
  };
}

/**
 * Whether a drawn overview is readable on the canvas (S2's `overviewFits` on the free canvas,
 * M5 §4.9): measured on ELK's drawing alone, so showing the strip never hides the overview.
 */
export function drawnOverviewFits(geometry: NetworkGeometry, free: Viewport): boolean {
  return overviewFits(geometry, free);
}

/**
 * The least zoom a drawing takes on the free canvas, by a fit of its whole and by hand: 0.3, where
 * every box still shows its name (decisions 47 and 48), or the fit of a focus view that needs less
 * in a small window.
 */
export const leastZoom = (drawing: Drawing, free: Viewport): number =>
  drawing.kind === 'overview'
    ? OVERVIEW_MIN_SCALE
    : Math.min(OVERVIEW_MIN_SCALE, fitScale(drawing, free));

// ---------------------------------------------------------------- state

export interface DrawingState {
  /** Edges the filters hide (§4.5): never laid out again, only hidden. */
  readonly hidden: ReadonlySet<string>;
  /**
   * Elements dimmed: all but the selection and its neighbours, or with an analysis all but the
   * selection and what it marks, or without either all but the chosen step's processes and the
   * edges touching them (S6); else the processes the filters leave alone.
   */
  readonly dimmed: ReadonlySet<string>;
  /** Processes the search found: an outline. */
  readonly hits: ReadonlySet<string>;
  /** Processes whose label stays below zoom 0.3: the hits, the selection and its neighbours. */
  readonly labelled: ReadonlySet<string>;
  /** The selected element's id, if it is drawn. */
  readonly selected: string | null;
  /** Each edge's line status under the filters (a hidden one's own) and its „2×“ count there. */
  readonly status: ReadonlyMap<string, DrawnStatus>;
  readonly counts: ReadonlyMap<string, number>;
  /**
   * The selection and its neighbours, or with an analysis the selection and what it marks, for
   * „Auswahl einpassen“; without a selection the chosen step's processes and their edges (S6);
   * else empty.
   */
  readonly around: ReadonlySet<string>;
  /**
   * An analysis is shown (M5 §4.8): from 0.3 to 0.85 no box shows its count tag then, so no
   * number in a box reads two ways (§9 "S5 as delivered" D3).
   */
  readonly analysed: boolean;
  /** The drawn processes the analysis marks, by id: their distance, look and target (§4.8). */
  readonly marks: ReadonlyMap<string, NetworkMark>;
  /** The drawn edges the analysis goes over (its `via` edges, the paths' hops), by id. */
  readonly ways: ReadonlySet<string>;
  /** How many lines of the analysis, or the selected edge's, the filters hide (`onHidden`). */
  readonly lacking: number;
  /** What is dimmed stays readable, a „Bereich“'s neighbours: they keep their open ends. */
  readonly pale: boolean;
}

export interface StateInput {
  readonly filters: NetworkFilters;
  readonly selection: NetworkSelection;
  readonly hits: ReadonlySet<string>;
  /** The selected process's impact or paths (applied only with a process selected). */
  readonly analysis?: NetworkAnalysisMarks | null;
  /** The chosen step's processes (applied only without a selection, M5 §4.5, S6). */
  readonly step?: ReadonlySet<string> | null;
  /** `step` holds a „Bereich“'s processes (`NetworkCanvasProps.area`). */
  readonly area?: boolean;
}

/** The state of every drawn element (M5 §4.4, §4.5). */
export function drawingState(
  drawing: Drawing,
  network: ProcessNetwork,
  input: StateInput,
): DrawingState {
  const edge = edgeOf(network);
  const status = new Map<string, DrawnStatus>();
  const counts = new Map<string, number>();
  const hidden = new Set<string>();
  /** Visible edges per process ref. */
  const touching = new Map<string, DrawnEdge[]>();
  for (const d of drawing.edges) {
    const e = edge(d.key);
    const s = e ? drawnStatus(e, input.filters) : null;
    status.set(d.id, s ?? d.status);
    if (e === undefined || s === null) {
      hidden.add(d.id);
      continue;
    }
    counts.set(d.id, drawnCount(e, input.filters));
    for (const ref of [d.from, d.to]) touching.set(ref, [...(touching.get(ref) ?? []), d]);
  }
  const nodeIdOf = new Map(drawing.nodes.map((n) => [n.ref, n.id]));
  const nodeHits = drawing.nodes.filter((n) => input.hits.has(n.ref)).map((n) => n.id);
  // a drawn edge the search found by a message or signal name (§1.3), unless the filters hide it
  const edgeHits = drawing.edges
    .filter((d) => input.hits.has(d.key) && !hidden.has(d.id))
    .map((d) => d.id);
  const hits = new Set([...nodeHits, ...edgeHits]);

  // The selection and its neighbours over the visible edges.
  const around = new Set<string>();
  let selected: string | null = null;
  let lacking = 0;
  const sel = input.selection;
  if (sel?.kind === 'process') {
    const id = nodeIdOf.get(sel.ref);
    if (id !== undefined) {
      selected = id;
      around.add(id);
      for (const d of touching.get(sel.ref) ?? []) {
        around.add(d.id);
        const other = nodeIdOf.get(d.from === sel.ref ? d.to : d.from);
        if (other !== undefined) around.add(other);
      }
    }
  } else if (sel?.kind === 'edge') {
    const d = drawing.edges.find((x) => x.key === sel.key);
    if (d && hidden.has(d.id)) lacking = 1;
    else if (d) {
      selected = d.id;
      around.add(d.id);
      for (const ref of [d.from, d.to]) {
        const id = nodeIdOf.get(ref);
        if (id !== undefined) around.add(id);
      }
    }
  }

  // Below 0.3 the labels of the hits, the selection and its neighbours, an analysis or not
  // (decision 48); dimmed ones show none.
  const labelled = new Set([
    ...nodeHits,
    ...drawing.nodes.filter((n) => around.has(n.id)).map((n) => n.id),
  ]);

  // An analysis of the selected process (§4.8): what it marks takes the neighbours' place, as
  // far as the drawing's processes reach; an edge the filters hide stays hidden.
  const marks = new Map<string, NetworkMark>();
  const ways = new Set<string>();
  const start = sel?.kind === 'process' ? sel.ref : null;
  const analysis = start === null ? null : (input.analysis ?? null);
  if (analysis !== null) {
    around.clear();
    if (selected !== null) around.add(selected);
    for (const n of drawing.nodes) {
      const mark = analysis.nodes.get(n.ref);
      if (mark === undefined || n.ref === start) continue;
      marks.set(n.id, mark);
      around.add(n.id);
    }
    for (const d of drawing.edges) {
      if (!analysis.edges.has(d.key)) continue;
      if (hidden.has(d.id)) lacking += 1;
      else {
        ways.add(d.id);
        around.add(d.id);
      }
    }
  }

  // A step without a selection (S6), be it one the filters hide: its processes and the visible
  // edges touching them; the rest dims as a selection dims it, labels and overlays as before.
  const step = sel === null ? (input.step ?? null) : null;
  if (step !== null) {
    for (const n of drawing.nodes) if (step.has(n.ref)) around.add(n.id);
    for (const d of drawing.edges)
      if (!hidden.has(d.id) && (step.has(d.from) || step.has(d.to))) around.add(d.id);
  }

  const dimmed = new Set<string>();
  if (selected !== null || analysis !== null || step !== null) {
    for (const n of drawing.nodes) if (!around.has(n.id)) dimmed.add(n.id);
    for (const d of drawing.edges) if (!around.has(d.id) && !hidden.has(d.id)) dimmed.add(d.id);
    // under a step the search's hits stay lit, their ring would not show on a dimmed box; they
    // stay out of `around`, so „Schritt einpassen“ fits the step alone
    if (step !== null) for (const id of hits) dimmed.delete(id);
  } else if (drawing.kind === 'overview') {
    // A process of the overview whose edges the filters all hide.
    for (const n of drawing.nodes) if (!n.strip && !touching.has(n.ref)) dimmed.add(n.id);
  }
  return {
    hidden,
    dimmed,
    hits,
    labelled,
    selected,
    status,
    counts,
    around,
    analysed: analysis !== null,
    marks,
    ways,
    lacking,
    pale: input.area === true,
  };
}

/** The box around `ids` of the drawing (nodes and edges), `null` for none. */
export function boxAround(drawing: Drawing, ids: ReadonlySet<string>): Box | null {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const n of drawing.nodes) {
    if (!ids.has(n.id)) continue;
    xs.push(n.box.x, n.box.x + n.box.width);
    ys.push(n.box.y, n.box.y + n.box.height);
  }
  for (const e of drawing.edges) {
    if (!ids.has(e.id)) continue;
    for (const p of e.points) {
      xs.push(p.x);
      ys.push(p.y);
    }
  }
  if (xs.length === 0) return null;
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** The point an edge's „2×“ sits on: the middle of its longest segment. */
export function edgeLabelPoint(points: readonly Point[]): Point | null {
  let best: { a: Point; b: Point; length: number } | null = null;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (best === null || length > best.length) best = { a, b, length };
  }
  return best ? { x: (best.a.x + best.b.x) / 2, y: (best.a.y + best.b.y) / 2 } : null;
}
