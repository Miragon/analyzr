// What a drawing of a rendered spec must not show (M6 S3c §3.2, the live session's finding): a
// flow that does not exist, or a word cut in two. Read from the DI alone; of the layout's own
// reckoning only the widths of letters (spec-label.test.ts holds them against bpmn-js).
import { WORD_MAX_W, wrapLabel } from '../src/spec/label.ts';

import type { El } from './spec-checks.ts';

interface Point {
  x: number;
  y: number;
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Line {
  id: string;
  el: El;
  kind: 'sequence' | 'message' | 'data';
  from: El;
  to: El;
  points: Point[];
}

interface Shape {
  el: El;
  rect: Rect;
  /** The box of its label outside it. */
  label: Rect | undefined;
}

export interface Drawing {
  lines: Line[];
  /** Flow nodes and data stores. */
  shapes: Shape[];
  /** Participants. */
  pools: Shape[];
  /** The labels of flows, by the flow's id. */
  flowLabels: Map<string, Rect>;
}

const list = (el: El | undefined, key: string): El[] => (el?.[key] as El[] | undefined) ?? [];
const one = (el: El | undefined, key: string): El | undefined => el?.[key] as El | undefined;
const idOf = (el: El): string => el.id ?? '';

/** Reads the shapes and lines of a rendered model's only diagram. */
export function drawingOf(definitions: El): Drawing {
  const out: Drawing = { lines: [], shapes: [], pools: [], flowLabels: new Map() };
  for (const di of list(one(list(definitions, 'diagrams')[0], 'plane'), 'planeElement')) {
    const el = one(di, 'bpmnElement');
    if (el === undefined) continue;
    const label = one(one(di, 'label'), 'bounds') as unknown as Rect | undefined;
    if (di.$type === 'bpmndi:BPMNEdge') {
      const [kind, from, to]: [Line['kind'], El | undefined, El | undefined] =
        el.$type === 'bpmn:DataInputAssociation'
          ? ['data', list(el, 'sourceRef')[0], el.$parent]
          : el.$type === 'bpmn:DataOutputAssociation'
            ? ['data', el.$parent, one(el, 'targetRef')]
            : [
                el.$type === 'bpmn:MessageFlow' ? 'message' : 'sequence',
                one(el, 'sourceRef'),
                one(el, 'targetRef'),
              ];
      if (from === undefined || to === undefined) continue;
      const points = (list(di, 'waypoint') as unknown as Point[]).map(({ x, y }) => ({ x, y }));
      out.lines.push({ id: idOf(el), el, kind, from, to, points });
      if (label !== undefined) out.flowLabels.set(idOf(el), label);
      continue;
    }
    if (el.$type === 'bpmn:Lane') continue;
    const shape = { el, rect: one(di, 'bounds') as unknown as Rect, label };
    (el.$type === 'bpmn:Participant' ? out.pools : out.shapes).push(shape);
  }
  return out;
}

type Segment = [Point, Point];
const segments = (points: readonly Point[]): Segment[] =>
  points.slice(1).map((q, i) => [points[i] ?? q, q]);

/** Whether an axis-parallel segment runs inside a rectangle grown by `by` (negative: shrunk). */
function hits([a, b]: Segment, r: Rect, by: number): boolean {
  return (
    Math.max(a.x, b.x) > r.x - by &&
    Math.min(a.x, b.x) < r.x + r.width + by &&
    Math.max(a.y, b.y) > r.y - by &&
    Math.min(a.y, b.y) < r.y + r.height + by
  );
}

const between = (v: number, a: number, b: number): boolean =>
  v > Math.min(a, b) && v < Math.max(a, b);

/** Lines closer than this that run side by side count as one line. */
const NEAR = 4;

/**
 * Where two axis-parallel segments meet otherwise than by crossing each other in their middle: the
 * ends of the stretch they share, or the point where one ends on or turns at the other.
 */
function contact([a, b]: Segment, [c, d]: Segment): Point[] {
  const vertical = a.x === b.x;
  const flat = a.y === b.y;
  if ((vertical && c.x === d.x) || (flat && c.y === d.y)) {
    const [along, across] = vertical ? (['y', 'x'] as const) : (['x', 'y'] as const);
    if (Math.abs(a[across] - c[across]) >= NEAR) return [];
    const lo = Math.max(Math.min(a[along], b[along]), Math.min(c[along], d[along]));
    const hi = Math.min(Math.max(a[along], b[along]), Math.max(c[along], d[along]));
    if (lo > hi) return [];
    return [lo, hi].map((v) => (vertical ? { x: a.x, y: v } : { x: v, y: a.y }));
  }
  const at = vertical ? { x: a.x, y: c.y } : { x: c.x, y: a.y };
  const [v1, v2, h1, h2] = vertical ? [a, b, c, d] : [c, d, a, b];
  if (between(at.y, v1.y, v2.y) && between(at.x, h1.x, h2.x)) return [];
  const touches =
    at.y >= Math.min(v1.y, v2.y) &&
    at.y <= Math.max(v1.y, v2.y) &&
    at.x >= Math.min(h1.x, h2.x) &&
    at.x <= Math.max(h1.x, h2.x);
  return touches ? [at] : [];
}

/** The stretch two lines share from their first point on. */
function commonStart(a: readonly Point[], b: readonly Point[]): Segment[] {
  const out: Segment[] = [];
  let from = a[0];
  if (from === undefined || from.x !== b[0]?.x || from.y !== b[0].y) return out;
  for (let i = 1, j = 1; ;) {
    const p = a[i];
    const q = b[j];
    if (p === undefined || q === undefined) return out;
    const same =
      Math.sign(p.x - from.x) === Math.sign(q.x - from.x) &&
      Math.sign(p.y - from.y) === Math.sign(q.y - from.y);
    if (!same) return [...out, [from, from]];
    const lengthP = Math.abs(p.x - from.x) + Math.abs(p.y - from.y);
    const lengthQ = Math.abs(q.x - from.x) + Math.abs(q.y - from.y);
    const to: Point = lengthP <= lengthQ ? p : q;
    out.push([from, to]);
    if (lengthP <= lengthQ) i++;
    if (lengthQ <= lengthP) j++;
    from = to;
  }
}

const onSegment = (p: Point, [a, b]: Segment): boolean =>
  p.x >= Math.min(a.x, b.x) &&
  p.x <= Math.max(a.x, b.x) &&
  p.y >= Math.min(a.y, b.y) &&
  p.y <= Math.max(a.y, b.y);

/**
 * Pairs of flows that read as one: they share a stretch, or one turns or ends on the other. Two
 * flows of one kind may share their first stretch from the same source and their last into the
 * same target, never their whole way.
 */
export function mergedFlows({ lines }: Drawing): string[] {
  const out: string[] = [];
  const all = lines.map((line) => ({ line, parts: segments(line.points) }));
  all.forEach(({ line: f, parts: fs }, i) => {
    for (const { line: g, parts: gs } of all.slice(i + 1)) {
      const meets = fs.flatMap((s) => gs.flatMap((t) => contact(s, t)));
      if (meets.length === 0) continue;
      const shared = [
        ...(f.kind === g.kind && f.from === g.from ? commonStart(f.points, g.points) : []),
        ...(f.kind === g.kind && f.to === g.to
          ? commonStart([...f.points].reverse(), [...g.points].reverse())
          : []),
      ];
      const whole =
        f.points.length === g.points.length &&
        f.points.every((p, k) => p.x === g.points[k]?.x && p.y === g.points[k]?.y);
      const stray = meets.find((p) => !shared.some((s) => onSegment(p, s)));
      if (whole) out.push(`${f.id} lies on ${g.id}`);
      else if (stray !== undefined) out.push(`${f.id} meets ${g.id} at ${stray.x},${stray.y}`);
    }
  });
  return out;
}

/** Flows that run through a flow node, a data store or a pool that is not theirs. */
export function flowsThroughShapes({ lines, shapes, pools }: Drawing): string[] {
  const out: string[] = [];
  for (const { id, kind, from, to, points } of lines) {
    for (const { el, rect } of shapes) {
      // its own shapes it may enter as far as a circle or a diamond lies inside its box
      const own = el === from || el === to;
      if (segments(points).some((s) => hits(s, rect, own ? -11 : 1))) {
        out.push(`${id} runs through ${idOf(el)}`);
      }
    }
    if (kind !== 'message') continue;
    const mine = ({ el }: Shape): boolean =>
      [from, to].some((end) => end === el || end.$parent === one(el, 'processRef'));
    for (const pool of pools.filter((p) => !mine(p))) {
      if (segments(points).some((s) => hits(s, pool.rect, 0)))
        out.push(`${id} runs through ${idOf(pool.el)}`);
    }
  }
  return out;
}

/** Flows that run through a label. */
export function flowsThroughLabels({ lines, shapes, flowLabels }: Drawing): string[] {
  const labels = [
    ...shapes.flatMap(({ el, label }) => (label === undefined ? [] : [[idOf(el), label] as const])),
    ...flowLabels,
  ];
  return lines.flatMap(({ id, points }) =>
    labels
      .filter(([, rect]) => segments(points).some((s) => hits(s, rect, 0)))
      .map(([owner]) => `${id} runs through the label of ${owner}`),
  );
}

/** Labels that cover each other. */
export function labelsOnLabels({ shapes, flowLabels }: Drawing): string[] {
  const labels = [
    ...shapes.flatMap(({ el, label }) => (label === undefined ? [] : [[idOf(el), label] as const])),
    ...flowLabels,
  ];
  return labels.flatMap(([a, r], i) =>
    labels
      .slice(i + 1)
      .filter(
        ([, q]) =>
          r.x < q.x + q.width &&
          q.x < r.x + r.width &&
          r.y < q.y + q.height &&
          q.y < r.y + r.height,
      )
      .map(([b]) => `the labels of ${a} and ${b} cover each other`),
  );
}

/**
 * The labels bpmn-js has to cut a word of, wrapped as `label.ts` reckons at the widths drawn; those
 * with a word wider than the layout gives room for ({@link WORD_MAX_W}) count as `tooWide`.
 */
export function cutWords(definitions: El): { cut: string[]; tooWide: string[] } {
  const out = { cut: [] as string[], tooWide: [] as string[] };
  const check = (el: El, width: number, px: number): void => {
    const name = el['name'];
    if (typeof name !== 'string') return;
    if (!wrapLabel(name, width, px).cut) return;
    (wrapLabel(name, WORD_MAX_W - 14, px).cut ? out.tooWide : out.cut).push(name);
  };
  const { shapes, pools, lines, flowLabels } = drawingOf(definitions);
  for (const { el, rect, label } of shapes) {
    if (label !== undefined) check(el, label.width, 11);
    else check(el, rect.width - 14, 12);
  }
  // a pool's name runs up its head, a black box's along its middle
  for (const { el, rect } of pools) {
    check(el, one(el, 'processRef') === undefined ? rect.width : rect.height, 12);
  }
  for (const { id, el } of lines) check(el, flowLabels.get(id)?.width ?? 0, 11);
  for (const di of list(one(list(definitions, 'diagrams')[0], 'plane'), 'planeElement')) {
    const el = one(di, 'bpmnElement');
    const rect = one(di, 'bounds') as unknown as Rect | undefined;
    if (el?.$type === 'bpmn:Lane' && rect !== undefined) check(el, rect.height, 12);
  }
  return out;
}

/** Everything a drawing must not show, for one `toEqual([])`. */
export function drawingProblems(definitions: El): string[] {
  const drawing = drawingOf(definitions);
  return [
    ...mergedFlows(drawing),
    ...flowsThroughShapes(drawing),
    ...flowsThroughLabels(drawing),
    ...labelsOnLabels(drawing),
  ];
}
