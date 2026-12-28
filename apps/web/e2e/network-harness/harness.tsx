/**
 * The process network canvas in a real browser (M5 §6.5), run by `e2e/network-harness.spec.ts`:
 * jsdom lacks the SVG geometry and the worker diagram-js and ELK need. It mounts the map's own
 * lazy canvas (`network-canvas.tsx`, its renderer, CSS and the ELK worker through elk-api) in an
 * area as large as the map page gives it, and reads back what the DOM draws: every box from its
 * `getBoundingClientRect()` and every line from its path, both mapped through the viewport's
 * screen matrix into the drawing's coordinates. Those are compared with the layout module's own
 * output (`layoutNetwork` with a fresh ELK, `chooseFocusLayout`) and checked with S2's G2 to G4
 * (`@analyzr/contracts/network-layout`). Exposes `window.netHarness`; the data is the
 * `nordwind-handel` event-253 fixture the spec computes in Node.
 */
import '@/theme/cd-tokens.generated.css';
import '@fontsource-variable/geist';

import type { ProcessNetwork } from '@analyzr/client';
import {
  distanceToBox,
  edgesOffTheirBoxes,
  edgesThroughForeignBoxes,
  fitScale,
  focusBoxes,
  layoutNetwork,
  overlappingPairs,
  overviewFits,
  type Box,
  type EdgeLine,
  type NodeBox,
  type Point,
} from '@analyzr/contracts/network-layout';
import ELK from 'elkjs/lib/elk-api';
import elkWorkerUrl from 'elkjs/lib/elk-worker.min.js?url';
import { createRoot } from 'react-dom/client';

import NetworkCanvas from '@/components/network/canvas/network-canvas';
import { chooseFocusLayout } from '@/components/network/canvas/layout';
import { fitArea, freeViewport } from '@/components/network/free-canvas';
import type {
  NetworkCanvasProps,
  NetworkLaidOut,
  NetworkViewportKind,
} from '@/components/network/network-canvas-types';
import { DEFAULT_STATUSES, EDGE_TYPE_ORDER } from '@/lib/network';

/** The canvas area the map page leaves (`network-page.tsx`): beside the panel, above the sheet. */
export interface Area {
  width: number;
  height: number;
  viewport: NetworkViewportKind;
}

/** What one drawn view gave, and how its DOM compares with the layout module's output. */
export interface ViewCheck {
  laidOut: NetworkLaidOut | null;
  failed: string | null;
  /** `data-rule` of the canvas: the focus view's layout. */
  rule: string | null;
  /** The viewport's scale after the canvas's fit. */
  scale: number | null;
  /** The drawing's boxes and lines as the module computed them. */
  expected: { nodes: number; edges: number; width: number; height: number };
  /** Boxes and lines found in the DOM. */
  drawn: { nodes: number; edges: number };
  /** Indexes whose DOM box or line differs from the module's by more than the tolerance. */
  boxMismatches: number[];
  lineMismatches: number[];
  /** The largest difference seen, in drawing px. */
  maxDelta: number;
  /**
   * G2 to G4 on the DOM's geometry: overlapping boxes; lines whose ink (the line and its glyphs)
   * does not reach both boxes within G3's tolerance; lines through a foreign box.
   */
  overlaps: [string, string][];
  offBoxes: string[];
  throughForeign: string[];
  /** Boxes drawn (partly) outside the area the fit leaves free (screen px). */
  outside: number;
  /** For the overview: `overviewFits` on the area less its chrome, as the module says. */
  fitsByModule: boolean | null;
}

interface Data {
  overview: ProcessNetwork;
  focus: Record<string, ProcessNetwork>;
}

const TOLERANCE = 0.05;
const log: ({ laidOut: NetworkLaidOut } | { failed: string })[] = [];
let data: Data | null = null;

const area = document.getElementById('area')!;

const baseProps = (view: NetworkCanvasProps['view'], viewport: NetworkViewportKind) =>
  ({
    view,
    filters: { statuses: new Set(DEFAULT_STATUSES), types: new Set(EDGE_TYPE_ORDER) },
    selection: null,
    hits: new Set<string>(),
    analysis: null,
    step: null,
    area: false,
    unconnected: false,
    viewport,
    label: 'Prozessnetz als Zeichnung; die Liste zeigt dasselbe',
    onSelect: () => undefined,
    onLaidOut: (laidOut) => log.push({ laidOut }),
    onLayoutFailed: (error) => log.push({ failed: String(error) }),
    onHidden: () => undefined,
  }) satisfies NetworkCanvasProps;

let root: ReturnType<typeof createRoot> | null = null;

/** Draws `view` in an area of `a`, a fresh canvas each time; resolves with its report. */
async function draw(view: NetworkCanvasProps['view'], a: Area) {
  root?.unmount();
  area.replaceChildren();
  area.style.width = `${a.width}px`;
  area.style.height = `${a.height}px`;
  const before = log.length;
  root = createRoot(area);
  root.render(<NetworkCanvas {...baseProps(view, a.viewport)} />);
  const deadline = performance.now() + 30_000;
  while (log.length === before) {
    if (performance.now() > deadline) throw new Error('the canvas did not report');
    await new Promise((r) => setTimeout(r, 20));
  }
  await new Promise((r) => requestAnimationFrame(() => r(null)));
  return log[before]!;
}

const viewportLayer = () => area.querySelector<SVGGraphicsElement>('svg .viewport');

/** A point of `el`'s own coordinates in the drawing's (through the screen). */
function toDrawing(el: SVGGraphicsElement, inverse: DOMMatrix, p: { x: number; y: number }) {
  const screen = new DOMPoint(p.x, p.y).matrixTransform(el.getScreenCTM()!);
  const q = screen.matrixTransform(inverse);
  return { x: q.x, y: q.y };
}

/** The points of an SVG path of M and L commands (the renderer's `pathOf`). */
function pathPoints(d: string): Point[] {
  return [...d.matchAll(/[ML]\s*(-?[\d.]+)[ ,](-?[\d.]+)/g)].map((m) => ({
    x: Number(m[1]),
    y: Number(m[2]),
  }));
}

/** The boxes and lines the DOM shows, in the drawing's coordinates, by element index. */
function readDom(expectedNodes: readonly NodeBox[], expectedEdges: readonly EdgeLine[]) {
  const layer = viewportLayer();
  if (!layer) return null;
  const inverse = layer.getScreenCTM()!.inverse();
  const nodes: (NodeBox | null)[] = expectedNodes.map((n, i) => {
    const rect = area.querySelector<SVGGraphicsElement>(
      `.djs-element[data-element-id="node-${i}"] .analyzr-net-box`,
    );
    if (!rect) return null;
    const r = rect.getBoundingClientRect();
    const a = new DOMPoint(r.left, r.top).matrixTransform(inverse);
    const b = new DOMPoint(r.right, r.bottom).matrixTransform(inverse);
    return { ref: n.ref, x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y };
  });
  const edges = expectedEdges.map((e, i) => {
    const gfx = area.querySelector<SVGGraphicsElement>(`.djs-element[data-element-id="edge-${i}"]`);
    const line = gfx?.querySelector<SVGPathElement>('.analyzr-net-line');
    if (!gfx || !line) return null;
    const map = (el: SVGGraphicsElement, p: Point) => toDrawing(el, inverse, p);
    const visible = pathPoints(line.getAttribute('d') ?? '').map((p) => map(line, p));
    const glyphs = [...gfx.querySelectorAll<SVGGraphicsElement>('.analyzr-net-glyph')].map((g) => ({
      role: g.getAttribute('data-role'),
      points:
        g.tagName === 'circle' ? [] : pathPoints(g.getAttribute('d') ?? '').map((p) => map(g, p)),
      circle:
        g.tagName === 'circle'
          ? {
              c: map(g, {
                x: Number(g.getAttribute('cx')),
                y: Number(g.getAttribute('cy')),
              }),
              // the connection's own coordinates are the drawing's: no transform on its group
              r: Number(g.getAttribute('r')),
            }
          : null,
    }));
    return { key: e.key, from: e.from, to: e.to, visible, glyphs };
  });
  return { nodes, edges, layer };
}

/** The point of a glyph's ink nearest to a box: a vertex of its path, or on its circle. */
function inkPoint(
  g: { points: Point[]; circle: { c: Point; r: number } | null },
  box: Box,
): Point | undefined {
  if (g.circle) {
    const { c, r } = g.circle;
    const near = {
      x: Math.min(Math.max(c.x, box.x), box.x + box.width),
      y: Math.min(Math.max(c.y, box.y), box.y + box.height),
    };
    const d = Math.hypot(near.x - c.x, near.y - c.y);
    return d <= r ? near : { x: c.x + ((near.x - c.x) / d) * r, y: c.y + ((near.y - c.y) / d) * r };
  }
  let best: Point | undefined;
  for (const p of g.points)
    if (best === undefined || distanceToBox(p, box) < distanceToBox(best, box)) best = p;
  return best;
}

/** Compares the DOM of the drawn view with the module's boxes and lines, and runs G2 to G4. */
function check(
  report: { laidOut: NetworkLaidOut } | { failed: string },
  expectedNodes: readonly NodeBox[],
  expectedEdges: readonly EdgeLine[],
  size: { width: number; height: number },
  a: Area,
  fitsByModule: boolean | null,
): ViewCheck {
  const host = area.querySelector<HTMLElement>('[data-testid=network-canvas]');
  const base: ViewCheck = {
    laidOut: 'laidOut' in report ? report.laidOut : null,
    failed: 'failed' in report ? report.failed : null,
    rule: host?.dataset['rule'] ?? null,
    scale: null,
    expected: {
      nodes: expectedNodes.length,
      edges: expectedEdges.length,
      width: size.width,
      height: size.height,
    },
    drawn: {
      nodes: area.querySelectorAll('.djs-element[data-element-id^="node-"]').length,
      edges: area.querySelectorAll('.djs-element[data-element-id^="edge-"]').length,
    },
    boxMismatches: [],
    lineMismatches: [],
    maxDelta: 0,
    overlaps: [],
    offBoxes: [],
    throughForeign: [],
    outside: 0,
    fitsByModule,
  };
  if (base.drawn.nodes === 0) return base;
  const dom = readDom(expectedNodes, expectedEdges);
  if (!dom) return base;
  base.scale = dom.layer.getScreenCTM()!.a;
  let maxDelta = 0;
  const boxes: NodeBox[] = [];
  dom.nodes.forEach((n, i) => {
    const e = expectedNodes[i]!;
    if (!n) {
      base.boxMismatches.push(i);
      return;
    }
    const delta = Math.max(
      Math.abs(n.x - e.x),
      Math.abs(n.y - e.y),
      Math.abs(n.width - e.width),
      Math.abs(n.height - e.height),
    );
    maxDelta = Math.max(maxDelta, delta);
    if (!(delta <= TOLERANCE)) base.boxMismatches.push(i);
    boxes.push(n);
  });
  const lines: EdgeLine[] = [];
  const ink: EdgeLine[] = [];
  const byRef = new Map(boxes.map((b) => [b.ref, b]));
  dom.edges.forEach((d, i) => {
    const e = expectedEdges[i]!;
    if (!d || d.visible.length < 2) {
      base.lineMismatches.push(i);
      return;
    }
    // The visible line is the module's line, shortened at its start (a message's circle) and end
    // (a closed glyph) only: every inner point the same, both ends on its first and last segment.
    const inner = e.points.slice(1, -1);
    const drawnInner = d.visible.slice(1, -1);
    let delta = inner.length === drawnInner.length ? 0 : Infinity;
    inner.forEach((p, k) => {
      const q = drawnInner[k]!;
      delta = Math.max(delta, Math.abs(p.x - q.x), Math.abs(p.y - q.y));
    });
    const startShift = Math.hypot(
      d.visible[0]!.x - e.points[0]!.x,
      d.visible[0]!.y - e.points[0]!.y,
    );
    const endShift = Math.hypot(
      d.visible.at(-1)!.x - e.points.at(-1)!.x,
      d.visible.at(-1)!.y - e.points.at(-1)!.y,
    );
    // a message starts 7 px along (its circle), a closed glyph ends at most 11 px before the tip
    if (startShift > 7 + TOLERANCE || endShift > 11 + TOLERANCE) delta = Infinity;
    if (Number.isFinite(delta)) maxDelta = Math.max(maxDelta, delta);
    if (!(delta <= TOLERANCE)) base.lineMismatches.push(i);
    lines.push({ key: d.key, from: d.from, to: d.to, points: d.visible });
    // What the DOM draws reaches both boxes: the line or a message's circle at `from`, the end
    // glyph at `to` (G3 on the ink, since the line itself stops short of a closed glyph).
    const from = byRef.get(d.from);
    const to = byRef.get(d.to);
    const start = d.glyphs.find((g) => g.role === 'start');
    const end = d.glyphs.find((g) => g.role === 'end');
    const first = start && from ? inkPoint(start, from) : d.visible[0];
    const last = end && to ? inkPoint(end, to) : undefined;
    ink.push({
      key: d.key,
      from: d.from,
      to: d.to,
      points: [first ?? { x: NaN, y: NaN }, ...d.visible.slice(1, -1), last ?? { x: NaN, y: NaN }],
    });
  });
  base.maxDelta = maxDelta;
  base.overlaps = overlappingPairs(boxes);
  base.offBoxes = edgesOffTheirBoxes(ink, boxes);
  base.throughForeign = edgesThroughForeignBoxes(lines, boxes);
  // Every box inside the area the fit leaves free (the drawing is not cut off).
  const free = fitArea({ width: a.width, height: a.height }, a.viewport);
  const areaRect = area.getBoundingClientRect();
  for (const n of expectedNodes.keys()) {
    const rect = area
      .querySelector(`.djs-element[data-element-id="node-${n}"] .analyzr-net-box`)
      ?.getBoundingClientRect();
    if (!rect) continue;
    const slack = 1;
    if (
      rect.left < areaRect.left + free.x - slack ||
      rect.top < areaRect.top + free.y - slack ||
      rect.right > areaRect.left + free.x + free.width + slack ||
      rect.bottom > areaRect.top + free.y + free.height + slack
    )
      base.outside += 1;
  }
  return base;
}

/** A fresh ELK with the worker, as the canvas makes one (`elk.ts`). */
const freshElk = () => new ELK({ workerUrl: elkWorkerUrl });

async function overview(a: Area): Promise<ViewCheck> {
  if (!data) throw new Error('load() first');
  const elk = freshElk();
  const expected = await layoutNetwork(
    { layout: (g) => elk.layout(g as Parameters<typeof elk.layout>[0]) },
    data.overview,
  );
  elk.terminateWorker();
  const free = freeViewport({ width: a.width, height: a.height }, a.viewport);
  const report = await draw({ kind: 'overview', network: data.overview }, a);
  return check(report, expected.nodes, expected.edges, expected, a, overviewFits(expected, free));
}

async function focus(ref: string, a: Area): Promise<ViewCheck> {
  if (!data) throw new Error('load() first');
  const network = data.focus[ref];
  if (!network) throw new Error('no focus answer');
  const free = freeViewport({ width: a.width, height: a.height }, a.viewport);
  const chosen = chooseFocusLayout(network, ref, a.viewport, free);
  if (!chosen) throw new Error('no focus layout');
  const report = await draw({ kind: 'focus', network, process: ref }, a);
  const result = check(
    report,
    focusBoxes(chosen.layout),
    chosen.layout.edges,
    chosen.layout,
    a,
    null,
  );
  return {
    ...result,
    rule: result.rule === chosen.rule ? result.rule : `${result.rule} ≠ ${chosen.rule}`,
  };
}

/**
 * The overview's layout time in this browser (ms of wall time, `layoutNetwork` with the worker):
 * `cold` with a new worker each (its start and the script's parse included), `warm` on one
 * worker after a first layout.
 */
async function timing(runs: number): Promise<{ cold: number[]; warm: number[] }> {
  if (!data) throw new Error('load() first');
  const net = data.overview;
  const cold: number[] = [];
  for (let i = 0; i < runs; i++) {
    const elk = freshElk();
    const t = performance.now();
    await layoutNetwork({ layout: (g) => elk.layout(g as Parameters<typeof elk.layout>[0]) }, net);
    cold.push(performance.now() - t);
    elk.terminateWorker();
  }
  const elk = freshElk();
  const layouter = { layout: (g: unknown) => elk.layout(g as Parameters<typeof elk.layout>[0]) };
  await layoutNetwork(layouter, net);
  const warm: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t = performance.now();
    await layoutNetwork(layouter, net);
    warm.push(performance.now() - t);
  }
  elk.terminateWorker();
  return { cold, warm };
}

/** `fitScale` of the overview on an area, as the canvas computes it (with its chrome). */
async function fitOn(
  a: Area,
): Promise<{ scale: number; fits: boolean; width: number; height: number }> {
  if (!data) throw new Error('load() first');
  const elk = freshElk();
  const g = await layoutNetwork(
    { layout: (x) => elk.layout(x as Parameters<typeof elk.layout>[0]) },
    data.overview,
  );
  elk.terminateWorker();
  const free = freeViewport({ width: a.width, height: a.height }, a.viewport);
  return {
    scale: fitScale(g, free),
    fits: overviewFits(g, free),
    width: g.width,
    height: g.height,
  };
}

declare global {
  interface Window {
    netHarness: {
      ready: boolean;
      load: (d: Data) => void;
      overview: typeof overview;
      focus: typeof focus;
      timing: typeof timing;
      fitOn: typeof fitOn;
    };
  }
}

window.netHarness = {
  ready: true,
  load: (d) => {
    data = d;
  },
  overview,
  focus,
  timing,
  fitOn,
};
