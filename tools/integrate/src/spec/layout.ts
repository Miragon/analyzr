/**
 * The deterministic left-to-right layout of a rendered spec (M6 S3c §3.2),
 * started from a copy of `eval/tools/lib/layout.mjs` (M6 §3.9 allows it) and
 * cut to what `analyzr-spec/1` draws: no expanded or event subprocesses, no
 * boundary events.
 *
 * What it promises of the lines, since a line drawn wrongly shows a flow that
 * does not exist: two flows share a stretch only from one source on or into
 * one target, else they meet by crossing alone; no flow runs through a shape
 * that is not its own, nor a message flow through another pool; no line runs
 * through a label of the pool, and labels break between words
 * (`label.ts` names the one limit). Per process:
 *
 * 1. cycles are broken by a depth-first search in id order;
 * 2. layers follow the longest path from the starts (a node without an
 *    incoming flow starts at layer 0);
 * 3. long edges reserve dummy slots in the layers they cross (at most
 *    {@link MAX_SLOTS} per process, else the layout refuses);
 * 4. rows are assigned per lane: of the items wanting a row, the one on the
 *    longest remaining path to an end keeps it (so the main line stays
 *    straight), the others go below, ties to nodes before dummies, then to
 *    the smaller id, so nothing depends on list order;
 * 5. data stores take cells in rows of their own below their lane's, as near
 *    as possible to the column of their first user by id;
 * 6. the flows' ways are chosen in the grid, before any coordinate. A flow
 *    forward runs along the rows of its slots and changes rows in the gaps
 *    between columns. A split gateway's flows leave through its top or bottom
 *    and a join's enter there, straight along the column, when no shape and
 *    no other flow's leg is in the way. A flow back, to its own node or beside
 *    another one between the same nodes runs along the channel below or above
 *    its rows; a message flow runs to its pool's border and a data association
 *    to the channel above its store. Their ends run straight along the column
 *    too, else beside the shape through the gap, at a height of their own;
 * 7. rows are as high as their shapes with the labels beside them (events
 *    below, gateways above, on the other side where a line leaves there) and
 *    the labels over their lines, channels as their tracks need;
 * 8. columns are as wide as their shapes and labels, gaps as their tracks
 *    (`channel.ts`) and flow labels need. A flow's label stands over its line
 *    in the gap after its source, at the end of the gap that no other flow
 *    shares, or over its run along a channel, never on a track.
 *
 * Pools are stacked in list order (processes, then black-box participants)
 * with equal width, lanes tile the pool in list order, and nodes without a
 * lane (converter output only) sit in an unlaned band at the bottom of their
 * pool; no lane is invented. Message flows change their column in the strip
 * between two pools, on tracks as in a gap, a label on a track of its own;
 * those between pools that are not neighbours run outside, left of every
 * pool.
 * Coordinates are integers; the layout depends on nothing but its input, in
 * which nodes, flows and data stores come sorted by id.
 */

import { assignTracks, Places, type Net } from './channel.ts';
import { activityWidth, headHeight, textBox } from './label.ts';

export const L = {
  COL_GAP: 60,
  ROW_GAP: 50,
  MIN_ROW_H: 80,
  PAD_LEFT: 50,
  PAD_RIGHT: 50,
  PAD_TOP: 40,
  PAD_BOTTOM: 50,
  POOL_HEADER: 30,
  LANE_HEADER: 30,
  POOL_GAP: 60,
  BLACKBOX_H: 60,
  MIN_LANE_H: 120,
  MIN_POOL_W: 600,
  ORIGIN_X: 150,
  ORIGIN_Y: 80,
  LABEL_GAP: 7,
  LABEL_MARGIN: 6,
  /** Distance of a label from the line that passes it where its shape's both sides are taken. */
  LABEL_BESIDE: 8,
  /** Distance between lines that run side by side. */
  TRACK: 10,
  /** Distance of the first line in a gap, channel or strip from what borders it. */
  LEAD: 20,
  /** Distance between the ends of different kinds of flows on one side of a shape. */
  PORT: 10,
  /** Distance between the ends of message flows on a pool's border. */
  PLACE: 14,
  /** Distance between a flow's label and its line. */
  FLOW_LABEL_GAP: 4,
} as const;

export type ShapeKind = 'event' | 'activity' | 'gateway';

export const SIZE: Readonly<Record<ShapeKind | 'store', { w: number; h: number }>> = {
  event: { w: 36, h: 36 },
  activity: { w: 100, h: 80 },
  gateway: { w: 50, h: 50 },
  store: { w: 50, h: 50 },
};

export interface LayoutNode {
  id: string;
  kind: ShapeKind;
  /** Its text, beside it (events and gateways) or inside it (activities), or `null`. */
  label: string | null;
  /** The lane's id, or `null`. */
  lane: string | null;
  isStart: boolean;
}

export interface LayoutFlow {
  id: string;
  from: string;
  to: string;
  label: string | null;
}

export interface LayoutStore {
  id: string;
  label: string | null;
  /** Ids of the nodes that read or write it. */
  users: string[];
}

export interface LayoutAssociation {
  id: string;
  node: string;
  store: string;
  read: boolean;
}

export interface LayoutProcess {
  /** The pool's participant id and name (drawn only in a collaboration). */
  participant: string;
  label: string | null;
  /** Top to bottom. */
  lanes: { id: string; label: string | null }[];
  /** Sorted by id, as `flows` and `stores`. */
  nodes: LayoutNode[];
  flows: LayoutFlow[];
  stores: LayoutStore[];
  associations: LayoutAssociation[];
}

export interface LayoutMessageFlow {
  id: string;
  /** A node's or a participant's id. */
  from: string;
  to: string;
  fromPool: string;
  toPool: string;
  label: string | null;
}

export interface LayoutInput {
  collaboration: boolean;
  /** Pools top to bottom (one in a model without a collaboration). */
  processes: LayoutProcess[];
  /** Black-box participants' ids, below the processes. */
  blackBoxes: string[];
  messageFlows: LayoutMessageFlow[];
}

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface ShapeDi {
  bounds: Bounds;
  label?: Bounds;
  /** Participants and lanes. */
  horizontal?: true;
}

export interface EdgeDi {
  waypoints: Point[];
  label?: Bounds;
}

export interface LayoutResult {
  shapes: Map<string, ShapeDi>;
  edges: Map<string, EdgeDi>;
}

class Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;

  constructor(x: number, y: number, w: number, h: number) {
    this.x = x;
    this.y = y;
    this.w = w;
    this.h = h;
  }

  get cx(): number {
    return this.x + this.w / 2;
  }

  get cy(): number {
    return this.y + this.h / 2;
  }

  get right(): number {
    return this.x + this.w;
  }

  get bottom(): number {
    return this.y + this.h;
  }

  bounds(): Bounds {
    return { x: this.x, y: this.y, width: this.w, height: this.h };
  }
}

const even = (v: number): number => Math.ceil(v / 2) * 2;
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** `map.get(key)`, which the layout has always set before. */
function at<K, V>(map: ReadonlyMap<K, V>, key: K): V {
  const value = map.get(key);
  if (value === undefined) throw new Error('layout: missing entry');
  return value;
}

function simplify(points: readonly Point[]): Point[] {
  const pts = points.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }));
  const dedup = pts.filter((p, i) => {
    const prev = pts[i - 1];
    return prev === undefined || p.x !== prev.x || p.y !== prev.y;
  });
  return dedup.filter((p, i) => {
    const a = dedup[i - 1];
    const b = dedup[i + 1];
    if (a === undefined || b === undefined) return true;
    return !((a.x === p.x && p.x === b.x) || (a.y === p.y && p.y === b.y));
  });
}

// ------------------------------------------------------------------- grid

/** A flow node or a data store in its cell. */
interface Placed {
  id: string;
  kind: ShapeKind | 'store';
  label: string | null;
  lane: string | null;
}

interface Dummy {
  dummy: true;
  layer: number;
  lane: string | null;
  /** The flow whose slot it is. */
  key: string;
  /** Length of the remaining path: the rest of its edge plus its target's. */
  rest: number;
}

type Item = Placed | Dummy;

const isDummy = (it: Item): it is Dummy => 'dummy' in it;

interface Edge {
  flow: LayoutFlow;
  from: LayoutNode;
  to: LayoutNode;
}

interface Band {
  lane: string | null;
  y: number;
  height: number;
}

interface Grid {
  width: number;
  height: number;
  bands: Band[];
  pos: Map<string, Box>;
  /** Sequence flows and data associations. */
  routes: Map<string, Point[]>;
  /** The labels beside shapes and flows, by their id. */
  labels: Map<string, Bounds>;
  /** Message flows from their node to the height where they leave the pool, by {@link messageEnd}. */
  ends: Map<string, Point[]>;
}

type Side = 'left' | 'right' | 'top' | 'bottom';

/** Where a line meets a shape: a side and the distance from its middle. */
interface Attach {
  node: Placed;
  side: Side;
  d: number;
}

/** An end that may leave its shape straight up or down, else through the gap beside its column. */
interface End {
  node: Placed;
  /** Lines with one key may share this end. */
  key: string;
  /** Distances from the column's middle for the straight leg, by preference. */
  dxs: readonly number[];
  side: 'left' | 'right';
  /** Distance from the row's middle beside the shape. */
  dy: number;
}

/** A height or a position that is known once the grid's sizes are. */
type Later = () => number;

/** Part of a flow that runs up or down in a gap between two columns. */
interface Step {
  gap: number;
  id: string;
  /** The heights it joins: of a line from the left, to the right, or of a channel or border. */
  near?: Later;
  far?: Later;
  reach?: Later;
  /** The first stretch of the flows out of a node, the last of those into one. */
  out?: string;
  into?: string;
  net?: Net;
}

/** A coordinate of a flow's way: a height, a column's position or a track's. */
type Coord = Later | Step;

/** A flow's way from its source on: heights and positions in turns. */
interface Way {
  start: Attach;
  end: Attach;
  coords: Coord[];
}

/** The part of a way between a shape and a height; `half` counts columns and gaps. */
interface Leg {
  start: Attach;
  coords: Coord[];
  half: number;
}

/** A stretch along a channel between two rows. */
interface Run {
  id: string;
  /** The columns and gaps it covers. */
  lo: number;
  hi: number;
  /** Whether it serves the row below its channel. */
  up: boolean;
  /** Height of the label on it, or 0. */
  label: number;
  track: number;
  y: number;
}

/** The key of a message flow's end at a node: which way it runs and to which border. */
const messageEnd = (node: string, out: boolean, down: boolean): string =>
  `${node}|${out ? 'out' : 'into'}|${down ? 'down' : 'up'}`;

/** The height of a track with a label of this height on it. */
const slotHeight = (label: number): number => label + L.TRACK;

function sizeOf(n: Placed): { w: number; h: number } {
  const { w, h } = SIZE[n.kind];
  return { w: n.kind === 'activity' && n.label !== null ? activityWidth(n.label, w) : w, h };
}

/**
 * Most slots the flows of one process may reserve in the layers they skip (a
 * flow over n layers takes n − 1): the layout's work and size grow with them,
 * and a model needing more could be neither drawn nor read.
 */
export const MAX_SLOTS = 100_000;

/** Thrown when a process needs more than {@link MAX_SLOTS} slots. */
export class LayoutLimitError extends Error {
  readonly slots: number;

  constructor(slots: number) {
    super(
      `the layout needs ${slots} slots for flows that skip layers, at most ${MAX_SLOTS}: split the model`,
    );
    this.name = 'LayoutLimitError';
    this.slots = slots;
  }
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list === undefined) map.set(key, [value]);
  else list.push(value);
}

/**
 * Lays out one process in coordinates relative to its pool's content area.
 *
 * @throws {LayoutLimitError} when its long flows need more than {@link MAX_SLOTS} slots
 */
function computeGrid(
  proc: LayoutProcess,
  messageEnds: readonly { node: string; out: boolean; down: boolean }[],
): Grid {
  const laned = proc.lanes.length > 0;
  const unlaned = laned && proc.nodes.some((n) => n.lane === null);
  const laneIds: (string | null)[] = laned
    ? [...proc.lanes.map((l) => l.id), ...(unlaned ? [null] : [])]
    : [null];
  const laneOf = (n: Placed): string | null => (laned ? n.lane : null);
  const nodes = proc.nodes;
  const byId = new Map(nodes.map((n) => [n.id, n]));

  const edges: Edge[] = proc.flows
    .filter((f) => f.from !== f.to)
    .map((flow) => ({ flow, from: at(byId, flow.from), to: at(byId, flow.to) }));
  const succ = new Map<LayoutNode, Edge[]>(nodes.map((n) => [n, []]));
  for (const e of edges) at(succ, e.from).push(e);

  // 1. cycle breaking: depth-first in id order, from the starts, then nodes without incoming flow
  const incoming = new Set(edges.map((e) => e.to));
  const state = new Map<LayoutNode, number>();
  const back = new Set<Edge>();
  const roots = [
    ...nodes.filter((n) => n.isStart),
    ...nodes.filter((n) => !n.isStart && !incoming.has(n)),
    ...nodes,
  ];
  for (const r of roots) {
    if (state.has(r)) continue;
    state.set(r, 1);
    const stack: [LayoutNode, number][] = [[r, 0]];
    for (let top = stack.at(-1); top !== undefined; top = stack.at(-1)) {
      const out = at(succ, top[0]);
      const e = out[top[1]];
      if (e !== undefined) {
        top[1]++;
        const s = state.get(e.to) ?? 0;
        if (s === 1) back.add(e);
        else if (s === 0) {
          state.set(e.to, 1);
          stack.push([e.to, 0]);
        }
      } else {
        state.set(top[0], 2);
        stack.pop();
      }
    }
  }
  // a second flow between the same nodes would lie on the first: it goes around like one back
  const twice = new Set<Edge>();
  const pairs = new Set<string>();
  for (const e of edges) {
    const pair = `${e.from.id}|${e.to.id}`;
    if (!back.has(e) && pairs.has(pair)) twice.add(e);
    pairs.add(pair);
  }
  const fwd = edges.filter((e) => !back.has(e) && !twice.has(e));
  const around: Edge[] = [
    ...[...back].sort((a, b) => compare(a.flow.id, b.flow.id)),
    ...twice,
    ...proc.flows
      .filter((f) => f.from === f.to)
      .map((flow) => ({ flow, from: at(byId, flow.from), to: at(byId, flow.to) })),
  ];

  // 2. longest-path layering
  const layer = new Map<Placed, number>(nodes.map((n) => [n, 0]));
  const indeg = new Map<LayoutNode, number>(nodes.map((n) => [n, 0]));
  for (const e of fwd) indeg.set(e.to, at(indeg, e.to) + 1);
  const order: LayoutNode[] = nodes.filter((n) => at(indeg, n) === 0);
  for (let i = 0; i < order.length; i++) {
    const n = order[i];
    if (n === undefined) continue;
    for (const e of at(succ, n)) {
      if (back.has(e) || twice.has(e)) continue;
      layer.set(e.to, Math.max(at(layer, e.to), at(layer, n) + 1));
      indeg.set(e.to, at(indeg, e.to) - 1);
      if (at(indeg, e.to) === 0) order.push(e.to);
    }
  }
  const maxLayer = Math.max(0, ...nodes.map((n) => at(layer, n)));
  // the longest remaining path (in flows) from each node to an end
  const rest = new Map<Placed, number>();
  for (const n of [...order].reverse()) {
    let best = 0;
    for (const e of at(succ, n)) if (!back.has(e)) best = Math.max(best, 1 + (rest.get(e.to) ?? 0));
    rest.set(n, best);
  }
  const restOf = (it: Item): number => (isDummy(it) ? it.rest : (rest.get(it) ?? 0));

  // 3. chains with dummy slots for long edges, counted first: their number bounds the work
  let slots = 0;
  for (const e of fwd) slots += at(layer, e.to) - at(layer, e.from) - 1;
  if (slots > MAX_SLOTS) throw new LayoutLimitError(slots);
  const chains = fwd.map((edge) => {
    const items: Item[] = [edge.from];
    for (let l = at(layer, edge.from) + 1; l < at(layer, edge.to); l++) {
      items.push({
        dummy: true,
        layer: l,
        lane: laneOf(edge.from),
        key: edge.flow.id,
        rest: 1 + (rest.get(edge.to) ?? 0),
      });
    }
    items.push(edge.to);
    return { edge, items };
  });
  const layerOf = (it: Item): number => (isDummy(it) ? it.layer : at(layer, it));
  const laneOfItem = (it: Item): string | null => (isDummy(it) ? it.lane : laneOf(it));
  const keyOf = (it: Item): string => (isDummy(it) ? it.key : it.id);
  const preds = new Map<Item, Item[]>();
  const items: Item[] = [...nodes];
  for (const c of chains) {
    c.items.forEach((it, k) => {
      if (isDummy(it)) items.push(it);
      const prev = c.items[k - 1];
      if (prev !== undefined) push(preds, it, prev);
    });
  }

  // 4. rows per (layer, lane)
  const row = new Map<Item, number>();
  const cell = new Map<string, Item[]>();
  for (const it of items) push(cell, `${layerOf(it)}|${laneOfItem(it)}`, it);
  for (let l = 0; l <= maxLayer; l++) {
    for (const lane of laneIds) {
      const list = cell.get(`${l}|${lane}`) ?? [];
      const desired = new Map<Item, number>();
      for (const it of list) {
        const ps = (preds.get(it) ?? []).filter((p) => laneOfItem(p) === lane && row.has(p));
        desired.set(it, ps.length > 0 ? Math.min(...ps.map((p) => at(row, p))) : 0);
      }
      list.sort(
        (a, b) =>
          at(desired, a) - at(desired, b) ||
          restOf(b) - restOf(a) ||
          Number(isDummy(a)) - Number(isDummy(b)) ||
          compare(keyOf(a), keyOf(b)),
      );
      let last = -1;
      for (const it of list) {
        const r = Math.max(at(desired, it), last + 1);
        row.set(it, r);
        last = r;
      }
    }
  }

  // 5. data stores: cells of their own below the rows of the lane of their first user by id, as
  // close to its column as one is free
  const rowsIn = new Map<string | null, number>(laneIds.map((id) => [id, 1]));
  for (const it of items) {
    const lane = laneOfItem(it);
    rowsIn.set(lane, Math.max(at(rowsIn, lane), at(row, it) + 1));
  }
  const flowRows = new Map(rowsIn);
  const storeNodes = new Map<string, Placed>();
  const taken = new Set<string>();
  const wanted = proc.stores.map((store) => {
    const first = [...store.users].sort(compare)[0];
    const user = first === undefined ? undefined : at(byId, first);
    const lane = laned ? (user === undefined ? (proc.lanes[0]?.id ?? null) : user.lane) : null;
    const node: Placed = { id: store.id, kind: 'store', label: store.label, lane };
    return { node, want: user === undefined ? 0 : at(layer, user) };
  });
  for (const { node, want } of wanted.sort(
    (a, b) => a.want - b.want || compare(a.node.id, b.node.id),
  )) {
    for (let r = at(flowRows, node.lane); !layer.has(node); r++) {
      for (let d = 0; d <= maxLayer && !layer.has(node); d++) {
        const l = [want + d, want - d].find(
          (c) => c >= 0 && c <= maxLayer && !taken.has(`${node.lane}|${r}|${c}`),
        );
        if (l === undefined) continue;
        taken.add(`${node.lane}|${r}|${l}`);
        layer.set(node, l);
        row.set(node, r);
        rowsIn.set(node.lane, Math.max(at(rowsIn, node.lane), r + 1));
      }
    }
    items.push(node);
    storeNodes.set(node.id, node);
  }

  // every row in one order, top to bottom
  const rows: { h: number; above: number; below: number }[] = [];
  const rowBase = new Map<string | null, number>();
  for (const lane of laneIds) {
    rowBase.set(lane, rows.length);
    for (let r = 0; r < at(rowsIn, lane); r++) {
      const h = r < at(flowRows, lane) ? L.MIN_ROW_H : SIZE.store.h;
      rows.push({ h, above: 0, below: 0 });
    }
  }
  /** An item's row in the order of all rows. */
  const g = (it: Item): number => at(rowBase, laneOfItem(it)) + at(row, it);
  /** The rows of each column's shapes, and the cells a long flow passes. */
  const shapeRows = Array.from({ length: maxLayer + 1 }, (): number[] => []);
  const lineAt = new Set<string>();
  for (const it of items) {
    if (isDummy(it)) lineAt.add(`${it.layer}|${g(it)}`);
    else shapeRows[layerOf(it)]?.push(g(it));
  }

  // 6. the flows' ways, still without coordinates. Row r lies at height 2r, the channel below it
  // at 2r + 1; column l lies at 2l + 1, the gap before it at 2l.
  // A straight leg along the middle of a column (or `dx` beside it) may pass empty cells and
  // cross lines, but neither pass a shape nor meet another flow's leg there.
  const legs = new Map<number, { dx: number; lo: number; hi: number; key: string }[]>();
  const legSpan = (r: number, to: number): [number, number] =>
    to > 2 * r ? [2 * r + 1, to] : [to, 2 * r - 1];
  const legFree = (l: number, dx: number, r: number, to: number, key: string): boolean => {
    const [lo, hi] = legSpan(r, to);
    if (shapeRows[l]?.some((other) => 2 * other >= lo && 2 * other <= hi)) return false;
    // where it ends on a row, it goes on along that row
    if (to % 2 === 0 && lineAt.has(`${l}|${to / 2}`)) return false;
    return !(legs.get(l) ?? []).some(
      (c) => c.key !== key && Math.abs(c.dx - dx) < 8 && c.lo <= hi && lo <= c.hi,
    );
  };
  /** The sides of a shape a leg uses: its label goes to the other one. */
  const legSides = new Map<string, Set<Side>>();
  const takeLeg = (n: Placed, dx: number, to: number, key: string): Side => {
    const [lo, hi] = legSpan(g(n), to);
    push(legs, at(layer, n), { dx, lo, hi, key });
    const side = to > 2 * g(n) ? 'bottom' : 'top';
    legSides.set(n.id, (legSides.get(n.id) ?? new Set()).add(side));
    return side;
  };

  const steps: Step[] = [];
  const addStep = (step: Step): Step => {
    steps.push(step);
    return step;
  };
  /** The middles of the rows and of the columns, once they are known (7. and 8.). */
  const middleY: number[] = [];
  const middleX: number[] = [];
  const rowY =
    (r: number, dy = 0): Later =>
    () =>
      (middleY[r] ?? 0) + dy;
  const columnX =
    (l: number, dx: number): Later =>
    () =>
      (middleX[l] ?? 0) + dx;
  /** How many flows run along a row's middle at the left and at the right end of a gap. */
  const uses = new Map<string, number>();
  const use = (gap: number, end: 'left' | 'right', r: number): void => {
    const key = `${gap}|${end}|${r}`;
    uses.set(key, (uses.get(key) ?? 0) + 1);
  };
  const ways = new Map<string, Way>();

  /** Leads from a shape to a height (a channel's or its pool's border): straight, or through a gap. */
  const leave = (end: End, to: number, reach: Later): Leg => {
    const l = at(layer, end.node);
    const r = g(end.node);
    const dx = end.dxs.find((d) => legFree(l, d, r, to, end.key));
    if (dx !== undefined) {
      const side = takeLeg(end.node, dx, to, end.key);
      return {
        start: { node: end.node, side, d: dx },
        coords: [columnX(l, dx)],
        half: 2 * l + 1,
      };
    }
    const right = end.side === 'right';
    const gap = right ? l + 1 : l;
    if (end.dy === 0) use(gap, right ? 'left' : 'right', r);
    const y = rowY(r, end.dy);
    const step = addStep({
      gap,
      id: end.key,
      ...(right ? { near: y, out: end.key } : { far: y, into: end.key }),
      reach,
    });
    return {
      start: { node: end.node, side: end.side, d: end.dy },
      coords: [y, step],
      half: 2 * gap,
    };
  };

  const channels = new Map<string, Run[]>();
  const laneOfRow = (r: number): number => laneIds.findLastIndex((id) => at(rowBase, id) <= r);
  /** The channel above a row (`up`) or below it, and its height in the count of rows. */
  const channelBy = (r: number, up: boolean): { key: string; height: number } => ({
    key: `${laneOfRow(r)}|${up ? r : r + 1}`,
    height: up ? 2 * r - 1 : 2 * r + 1,
  });
  /** Leads from one shape to another along a channel. */
  const connect = (id: string, a: End, b: End, r: number, up: boolean, label = 0): void => {
    const { key, height } = channelBy(r, up);
    const run: Run = { id, lo: 0, hi: 0, up, label, track: 0, y: 0 };
    const from = leave(a, height, () => run.y);
    const to = leave(b, height, () => run.y);
    run.lo = Math.min(from.half, to.half);
    run.hi = Math.max(from.half, to.half);
    push(channels, key, run);
    const along = (): number => run.y;
    ways.set(id, {
      start: from.start,
      end: to.start,
      coords: [...from.coords, along, ...[...to.coords].reverse()],
    });
  };

  // forward flows along the rows of their slots. A split leaves through its top or bottom and a
  // join is entered there, never both on one gateway: a join's exit would run along its own
  // entries.
  const outDegree = new Map<LayoutNode, number>();
  const inDegree = new Map<LayoutNode, number>();
  for (const e of edges) {
    outDegree.set(e.from, (outDegree.get(e.from) ?? 0) + 1);
    inDegree.set(e.to, (inDegree.get(e.to) ?? 0) + 1);
  }
  const isSplit = (n: LayoutNode): boolean =>
    n.kind === 'gateway' && (outDegree.get(n) ?? 0) > 1 && (inDegree.get(n) ?? 0) <= 1;
  const isJoin = (n: LayoutNode): boolean =>
    n.kind === 'gateway' && (inDegree.get(n) ?? 0) > 1 && (outDegree.get(n) ?? 0) <= 1;
  /** Labels in a gap: over the row they stand at, at its left or right end; or over their run. */
  const flowLabels: { id: string; text: string; gap: number; left?: number; right?: number }[] = [];
  for (const { edge, items: its } of chains) {
    const { from, to, flow } = edge;
    const out = `out ${from.id}`;
    const into = `into ${to.id}`;
    let r = g(from);
    let start: Attach = { node: from, side: 'right', d: 0 };
    let end: Attach = { node: to, side: 'left', d: 0 };
    const coords: Coord[] = [];
    const next = its[1];
    const first = next === undefined ? r : g(next);
    if (isSplit(from) && first !== r && legFree(at(layer, from), 0, r, 2 * first, out)) {
      start = { node: from, side: takeLeg(from, 0, 2 * first, out), d: 0 };
      coords.push(columnX(at(layer, from), 0));
      r = first;
    }
    coords.push(rowY(r));
    its.slice(1).forEach((it, k) => {
      const gap = layerOf(it);
      const left = r;
      const last = it === to;
      if (g(it) !== r) {
        if (last && isJoin(to) && legFree(gap, 0, g(to), 2 * r, into)) {
          end = { node: to, side: takeLeg(to, 0, 2 * r, into), d: 0 };
          coords.push(columnX(gap, 0));
        } else {
          const step = addStep({
            gap,
            id: flow.id,
            near: rowY(r),
            far: rowY(g(it)),
            ...(k === 0 && start.side === 'right' ? { out } : {}),
            ...(last ? { into } : {}),
          });
          r = g(it);
          coords.push(step, rowY(r));
        }
      }
      use(gap, 'left', left);
      use(gap, 'right', r);
      if (k === 0 && flow.label !== null) {
        flowLabels.push({ id: flow.id, text: flow.label, gap, left, right: r });
      }
    });
    ways.set(flow.id, { start, end, coords });
  }

  // flows back, to their own node, or beside another one between the same nodes: below the lower
  // or above the upper of their rows, on the side where more of their legs are straight
  for (const { flow, from, to } of around) {
    const self = from === to;
    const a: End = {
      node: from,
      key: `out ${from.id}`,
      dxs: self ? [] : [0],
      side: 'right',
      dy: 0,
    };
    const b: End = { node: to, key: `into ${to.id}`, dxs: [0], side: 'left', dy: 0 };
    const sides = [
      { r: Math.max(g(from), g(to)), up: false },
      { r: Math.min(g(from), g(to)), up: true },
    ].map((s) => {
      const { height } = channelBy(s.r, s.up);
      const straight = [a, b].filter((end) =>
        end.dxs.some((d) => legFree(at(layer, end.node), d, g(end.node), height, end.key)),
      );
      return { ...s, straight: straight.length };
    });
    if (self && from.kind === 'event') sides.reverse(); // its label stands below it
    const side = sides.reduce((best, s) => (s.straight > best.straight ? s : best));
    const height = flow.label === null ? 0 : textBox(flow.label).height;
    connect(flow.id, a, b, side.r, side.up, height);
    if (flow.label !== null) {
      const gap = Math.min(at(layer, from), at(layer, to)) + 1;
      flowLabels.push({ id: flow.id, text: flow.label, gap });
    }
  }

  // message flows up to the pool's border
  let poolHeight = 0;
  const ends = new Map<string, Leg>();
  for (const { node: id, out, down } of messageEnds) {
    const key = messageEnd(id, out, down);
    if (ends.has(key)) continue;
    const node = at(byId, id);
    const beside = out ? 20 : -20;
    const end: End = {
      node,
      key: `message ${out ? 'out' : 'into'} ${id}`,
      dxs: node.kind === 'activity' ? [0, beside, -beside] : [0],
      side: out ? 'right' : 'left',
      dy: L.PORT,
    };
    ends.set(
      key,
      leave(end, down ? 2 * rows.length - 1 : -1, () => (down ? poolHeight : 0)),
    );
  }

  // data associations: straight down to the store below, else along the channel above its row
  for (const a of proc.associations) {
    const node = at(byId, a.node);
    const store = at(storeNodes, a.store);
    const kind = a.read ? 'read' : 'write';
    const sign = a.read ? -1 : 1;
    const from: End = {
      node,
      key: `${kind} ${node.id}`,
      dxs: [10 * sign, 18 * sign, 30 * sign],
      side: 'right',
      dy: a.read ? 3 * L.PORT : 2 * L.PORT,
    };
    const to: End = {
      node: store,
      key: `${kind} ${store.id}`,
      dxs: [10 * sign, 18 * sign],
      side: 'left',
      dy: 8 * sign,
    };
    const l = at(layer, node);
    const above = 2 * g(store) - 1;
    const dx =
      l === at(layer, store) && g(node) < g(store)
        ? to.dxs.find((d) => legFree(l, d, g(node), above, from.key))
        : undefined;
    if (dx === undefined) {
      connect(a.id, from, to, g(store), true);
    } else {
      const side = takeLeg(node, dx, above, from.key);
      ways.set(a.id, {
        start: { node, side, d: dx },
        end: { node: store, side: 'top', d: dx },
        coords: [columnX(l, dx)],
      });
    }
  }

  // 7. heights: rows with the labels beside their shapes and over their lines, and the channels
  // between them with their tracks, each as high as the tallest label on it
  const shapeLabels = new Map<string, { side: 'top' | 'bottom'; beside: boolean }>();
  const shapes = [...nodes, ...storeNodes.values()];
  for (const n of shapes) {
    if (n.label === null || n.kind === 'activity') continue;
    const used = legSides.get(n.id) ?? new Set<Side>();
    const [usual, other] =
      n.kind === 'gateway' ? (['top', 'bottom'] as const) : (['bottom', 'top'] as const);
    const side = used.has(usual) && !used.has(other) ? other : usual;
    shapeLabels.set(n.id, { side, beside: used.has(side) });
    const entry = rows[g(n)];
    if (entry === undefined) continue;
    const over = L.LABEL_GAP + textBox(n.label).height - (entry.h - sizeOf(n).h) / 2;
    if (side === 'top') entry.above = Math.max(entry.above, over);
    else entry.below = Math.max(entry.below, over);
  }
  const zones = new Map<string, number>();
  const stacks = new Map<string, number>();
  const placed = flowLabels.map((f) => {
    const box = textBox(f.text);
    // over the end of its line that it shares with no other flow, the right one first
    const shared = (end: 'left' | 'right'): boolean =>
      (uses.get(`${f.gap}|${end}|${f[end] ?? 0}`) ?? 0) > 1;
    const end: 'left' | 'right' =
      f.right !== undefined && shared('right') && !shared('left') ? 'left' : 'right';
    zones.set(`${f.gap}|${end}`, Math.max(zones.get(`${f.gap}|${end}`) ?? 0, box.width));
    const r = f[end];
    let up = L.FLOW_LABEL_GAP + box.height;
    if (r !== undefined) {
      const key = `${f.gap}|${end}|${r}`;
      up += stacks.get(key) ?? 0;
      stacks.set(key, up - L.FLOW_LABEL_GAP + 2);
      const entry = rows[r];
      if (entry !== undefined)
        entry.above = Math.max(entry.above, up + L.LABEL_MARGIN - entry.h / 2);
    }
    return { ...f, ...box, end, r, up };
  });

  const trackHeights = new Map<string, number[]>();
  for (const [key, runs] of channels) {
    runs.sort(
      (a, b) =>
        Number(a.up) - Number(b.up) ||
        (a.hi - a.lo - (b.hi - b.lo)) * (a.up ? -1 : 1) ||
        compare(a.id, b.id),
    );
    const used: Run[][] = [];
    for (const run of runs) {
      let track = 0;
      while (used[track]?.some((o) => o.lo <= run.hi && run.lo <= o.hi)) track++;
      while (used.length <= track) used.push([]);
      used[track]?.push(run);
    }
    trackHeights.set(
      key,
      used.map((on) => slotHeight(Math.max(...on.map((run) => run.label)))),
    );
    used.forEach((on, track) => {
      for (const run of on) run.track = track;
    });
  }
  const bands: Band[] = [];
  let y = 0;
  laneIds.forEach((lane, index) => {
    const top = y;
    const base = at(rowBase, lane);
    const count = at(rowsIn, lane);
    for (let r = base; r <= base + count; r++) {
      const entry = r < base + count ? rows[r] : undefined;
      const over = r > base ? (rows[r - 1]?.below ?? 0) : 0;
      const under = entry?.above ?? 0;
      const key = `${index}|${r}`;
      const own = trackHeights.get(key) ?? [];
      const tracks = own.reduce((sum, h) => sum + h, 0);
      const need = over + under + (tracks === 0 ? L.LABEL_MARGIN : tracks + 2 * L.LEAD);
      const least = entry === undefined ? L.PAD_BOTTOM : r === base ? L.PAD_TOP : L.ROW_GAP;
      const space = Math.max(need, least);
      let line = y + over + L.LEAD + Math.round((space - need) / 2);
      const lines = own.map((h) => (line += h) - L.TRACK / 2);
      for (const run of channels.get(key) ?? []) run.y = lines[run.track] ?? line;
      y += space;
      if (entry === undefined) continue;
      middleY[r] = y + entry.h / 2;
      y += entry.h;
    }
    const name = proc.lanes[index]?.label ?? null;
    if (laned) y = Math.max(y, top + headHeight(name ?? '', L.MIN_LANE_H));
    bands.push({ lane, y: top, height: y - top });
  });
  poolHeight = even(Math.max(y, proc.label === null ? 0 : headHeight(proc.label, y)));
  const lastBand = bands.at(-1);
  if (lastBand !== undefined) lastBand.height += poolHeight - y; // the bands tile the pool body

  // 8. widths: columns with the labels beside their shapes, and the gaps between them with their
  // tracks and, on either side of those, the labels over the rows
  const byKey = new Map<string, Step[]>();
  for (const s of steps) {
    if (s.into !== undefined) push(byKey, `${s.gap}|${s.into}`, s);
  }
  const nets = new Map<string, Net>();
  const inGap = Array.from({ length: maxLayer + 2 }, (): Net[] => []);
  for (const s of steps) {
    // flows into one node share its last stretch, else those out of one node their first
    const joined = s.into !== undefined && (byKey.get(`${s.gap}|${s.into}`)?.length ?? 0) > 1;
    const id = joined ? s.into : (s.out ?? s.into ?? s.id);
    const key = `${s.gap}|${id ?? ''}`;
    let net = nets.get(key);
    if (net === undefined) {
      const reachWith = id === s.out ? 'far' : 'near';
      net = { id: key, near: [], far: [], reach: [], reachWith, track: 0 };
      nets.set(key, net);
      inGap[s.gap]?.push(net);
    }
    if (s.near !== undefined) net.near.push(s.near());
    if (s.far !== undefined) net.far.push(s.far());
    if (s.reach !== undefined) net.reach.push(s.reach());
    s.net = net;
  }
  const lines = [...middleY, ...[...channels.values()].flat().map((run) => run.y)];
  const columnW = Array.from({ length: maxLayer + 1 }, () => SIZE.event.w);
  for (const n of shapes) {
    const label = shapeLabels.get(n.id);
    const text = label === undefined ? 0 : textBox(n.label ?? '').width;
    const need = Math.max(sizeOf(n).w, label?.beside ? 2 * (text + L.LABEL_BESIDE) : text);
    columnW[at(layer, n)] = Math.max(columnW[at(layer, n)] ?? 0, even(need));
  }
  const trackX = new Map<Net, { near: number; far: number }>();
  const zoneAt = new Map<string, number>();
  let x = 0;
  inGap.forEach((own, gap) => {
    const count = assignTracks(own, lines);
    const zone = (end: 'left' | 'right'): number => zones.get(`${gap}|${end}`) ?? 0;
    const [wl, wr] = [zone('left'), zone('right')];
    const lead = count === 0 ? 0 : L.LEAD;
    const left = Math.max(lead, wl === 0 ? 0 : wl + 2 * L.LABEL_MARGIN);
    // the right end keeps clear of the arrowheads
    const right = Math.max(lead, wr === 0 ? 0 : wr + 3 * L.LABEL_MARGIN);
    const tracks = Math.max(0, count - 1) * L.TRACK;
    const least = gap === 0 ? L.PAD_LEFT : gap > maxLayer ? L.PAD_RIGHT : L.COL_GAP;
    const need = left + tracks + right;
    const width = even(Math.max(least, need));
    const first = x + left + Math.round((width - need) / 2);
    for (const net of own) {
      const near = first + net.track * L.TRACK;
      trackX.set(net, {
        near,
        far: net.jog === undefined ? near : first + net.jog.track * L.TRACK,
      });
    }
    zoneAt.set(`${gap}|left`, (x + first) / 2);
    zoneAt.set(`${gap}|right`, (first + tracks + x + width - L.LABEL_MARGIN) / 2);
    x += width;
    const w = columnW[gap];
    if (w === undefined) return;
    middleX[gap] = x + w / 2;
    x += w;
  });

  // 9. coordinates
  const pos = new Map<string, Box>();
  const labels = new Map<string, Bounds>();
  for (const n of shapes) {
    const s = sizeOf(n);
    const cx = middleX[at(layer, n)] ?? 0;
    const cy = middleY[g(n)] ?? 0;
    const box = new Box(cx - s.w / 2, cy - s.h / 2, s.w, s.h);
    pos.set(n.id, box);
    const label = shapeLabels.get(n.id);
    if (label === undefined) continue;
    const t = textBox(n.label ?? '');
    labels.set(n.id, {
      x: Math.round(label.beside ? cx + L.LABEL_BESIDE : cx - t.width / 2),
      y: label.side === 'top' ? box.y - L.LABEL_GAP - t.height : box.bottom + L.LABEL_GAP,
      width: t.width,
      height: t.height,
    });
  }
  const runOf = new Map([...channels.values()].flat().map((run) => [run.id, run]));
  for (const { id, gap, end, r, up, width, height: h } of placed) {
    const line = r === undefined ? (runOf.get(id)?.y ?? 0) : (middleY[r] ?? 0);
    labels.set(id, {
      x: Math.round((zoneAt.get(`${gap}|${end}`) ?? 0) - width / 2),
      y: Math.round(line - up),
      width,
      height: h,
    });
  }

  const attach = ({ node, side, d }: Attach): Point => {
    const b = at(pos, node.id);
    // a circle's or a diamond's border lies further in beside its middle
    const inner =
      node.kind === 'gateway'
        ? Math.abs(d)
        : node.kind === 'event'
          ? Math.round(b.w / 2 - Math.sqrt((b.w / 2) ** 2 - d ** 2))
          : 0;
    if (side === 'left') return { x: b.x + inner, y: b.cy + d };
    if (side === 'right') return { x: b.right - inner, y: b.cy + d };
    return { x: b.cx + d, y: side === 'top' ? b.y + inner : b.bottom - inner };
  };
  /** The corners of a way from its first coordinate on, which run along and up in turns. */
  const corners = (start: Attach, coords: readonly Coord[]): Point[] => {
    const values = coords.flatMap((c) => {
      if (typeof c === 'function') return [c()];
      const { net } = c;
      const tracks = net === undefined ? undefined : trackX.get(net);
      if (net === undefined || tracks === undefined) throw new Error('layout: missing track');
      return net.jog === undefined ? [tracks.near] : [tracks.near, net.jog.at, tracks.far];
    });
    const flat = start.side === 'left' || start.side === 'right';
    const out: Point[] = [];
    values.slice(1).forEach((v, i) => {
      const u = values[i] ?? v;
      out.push(flat === (i % 2 === 0) ? { x: v, y: u } : { x: u, y: v });
    });
    return out;
  };
  const routes = new Map<string, Point[]>();
  for (const [id, { start, end, coords }] of ways) {
    routes.set(id, simplify([attach(start), ...corners(start, coords), attach(end)]));
  }
  for (const a of proc.associations) if (a.read) at(routes, a.id).reverse();
  const legsOut = new Map<string, Point[]>();
  for (const [key, { start, coords }] of ends) {
    legsOut.set(key, [attach(start), ...corners(start, coords)]);
  }

  return { width: even(x), height: poolHeight, bands, pos, routes, labels, ends: legsOut };
}

// ------------------------------------------------------------------- emit

/**
 * Lays out a whole model: absolute DI bounds and waypoints by element id.
 *
 * @throws {LayoutLimitError} when a process's long flows need more than {@link MAX_SLOTS} slots
 */
export function layoutSpec(input: LayoutInput): LayoutResult {
  const shapes = new Map<string, ShapeDi>();
  const edges = new Map<string, EdgeDi>();

  // Pools top to bottom: the processes, then the black boxes; strip i lies below pool i.
  const order = [...input.processes.map((p) => p.participant), ...input.blackBoxes];
  const indexOf = new Map(order.map((id, i) => [id, i]));
  const plans = input.messageFlows.map((mf) => {
    const from = at(indexOf, mf.fromPool);
    const to = at(indexOf, mf.toPool);
    return { mf, from, to, down: from < to, outside: Math.abs(from - to) > 1 };
  });
  const grids = input.processes.map((proc) => {
    const ends = plans.flatMap(({ mf, down }) => [
      ...(mf.fromPool === proc.participant && mf.from !== mf.fromPool
        ? [{ node: mf.from, out: true, down }]
        : []),
      ...(mf.toPool === proc.participant && mf.to !== mf.toPool
        ? [{ node: mf.to, out: false, down: !down }]
        : []),
    ]);
    return { proc, grid: computeGrid(proc, ends) };
  });

  // message flows between pools that are not neighbours run outside, left of every pool
  const outside = plans.filter((p) => p.outside).length;
  const originX = Math.max(L.ORIGIN_X, 2 * L.LEAD + L.TRACK * outside);
  const contentX = grids.map(({ proc }) =>
    input.collaboration
      ? originX + L.POOL_HEADER + (proc.lanes.length > 0 ? L.LANE_HEADER : 0)
      : originX,
  );
  // a message flow's end at a pool itself needs a free place on its border
  const poolEnds = order.map(() => 0);
  for (const { mf, from, to } of plans) {
    if (mf.from === mf.fromPool) poolEnds[from] = (poolEnds[from] ?? 0) + 1;
    if (mf.to === mf.toPool) poolEnds[to] = (poolEnds[to] ?? 0) + 1;
  }
  const poolW = even(
    Math.max(
      L.MIN_POOL_W,
      L.POOL_HEADER + 2 * L.LEAD + 2 * L.PLACE * Math.max(0, ...poolEnds),
      ...grids.map(({ grid }, i) => (contentX[i] ?? 0) - originX + grid.width),
    ),
  );

  // message flows in the strips: where they come down from the pool above and from the one below
  const strips = order.slice(1).map(() => ({ above: new Places(), below: new Places() }));
  const nets = order.slice(1).map((): Net[] => []);
  const straight = order.slice(1).map((): number[] => []);
  const legOf = (mf: LayoutMessageFlow, out: boolean, down: boolean): Point[] | null => {
    const id = out ? mf.from : mf.to;
    if (id === (out ? mf.fromPool : mf.toPool)) return null;
    const i = at(indexOf, out ? mf.fromPool : mf.toPool);
    const leg = grids[i]?.grid.ends.get(messageEnd(id, out, down)) ?? [];
    return leg.map((p) => ({ x: p.x + (contentX[i] ?? 0), y: p.y }));
  };
  const flows = plans.map((p) => {
    const source = legOf(p.mf, true, p.down);
    const target = legOf(p.mf, false, !p.down);
    const first = p.down ? p.from : p.from - 1;
    const last = p.down ? p.to - 1 : p.to;
    const [sourceSide, targetSide] = p.down
      ? (['above', 'below'] as const)
      : (['below', 'above'] as const);
    for (const [leg, strip, side] of [
      [source, first, sourceSide],
      [target, last, targetSide],
    ] as const) {
      const x = leg?.at(-1)?.x;
      if (x !== undefined) strips[strip]?.[side].add(x);
    }
    return { ...p, source, target, first, last, sourceSide, targetSide };
  });
  const leftmost = originX + L.POOL_HEADER + L.TRACK;
  /** A place on a pool's border, as close to `want` as no other flow ends there. */
  const place = (want: number, borders: (Places | undefined)[]): number => {
    for (let d = 0; d < poolW; d += L.PLACE) {
      for (const x of [want + d, want - d]) {
        const inside = x >= leftmost && x <= originX + poolW - L.TRACK;
        if (inside && borders.every((border) => border?.free(x))) return x;
      }
    }
    return want;
  };
  // First the flows between neighbours, whose ends at a pool lie straight above or below their
  // other end; then the others, from the outermost line in, so that they enclose each other.
  const legX = (f: (typeof flows)[number]): number => (f.source ?? f.target)?.at(-1)?.x ?? originX;
  const around = flows
    .filter((f) => f.outside)
    .sort((a, b) => legX(b) - legX(a) || compare(a.mf.id, b.mf.id));
  const outerX = originX - L.LEAD - L.TRACK * (outside - 1);
  const outX = new Map(around.map((f, i) => [f, outerX + L.TRACK * i]));
  const pairs = new Set<string>();
  const drawn = [...flows.filter((f) => !f.outside), ...around].map((f) => {
    const { mf, source, target, first, last, sourceSide, targetSide } = f;
    const [a, b] = [strips[first], strips[last]];
    let sx = source?.at(-1)?.x;
    let tx = target?.at(-1)?.x;
    if (f.outside) {
      sx ??= place(leftmost, [a?.[sourceSide]]);
      tx ??= place(leftmost, [b?.[targetSide]]);
    } else {
      sx ??= tx ?? place(Math.round(originX + poolW / 2), [a?.above, a?.below]);
      if (source === null && target !== null) sx = place(sx, [a?.[sourceSide]]);
      tx ??= source === null ? sx : place(sx, [a?.[targetSide]]);
    }
    if (source === null) a?.[sourceSide].add(sx);
    if (target === null) b?.[targetSide].add(tx);
    const box = mf.label === null ? null : textBox(mf.label);
    const net = (strip: number, stubs: Pick<Net, 'near' | 'far'>, reach: number[]): Net => {
      const made: Net = { id: mf.id, ...stubs, reach, reachWith: 'near', track: 0 };
      nets[strip]?.push(made);
      return made;
    };
    const stub = (side: 'above' | 'below', x: number): Pick<Net, 'near' | 'far'> =>
      side === 'above' ? { near: [x], far: [] } : { near: [], far: [x] };
    const out = outX.get(f);
    const pair = `${mf.from}|${mf.to}`;
    /** The net whose track holds the label, and the one in the target's strip of a flow outside. */
    let one: Net | undefined;
    let two: Net | undefined;
    if (out !== undefined) {
      one = net(first, stub(sourceSide, sx), [out]);
      two = net(last, stub(targetSide, tx), [out]);
    } else if (sx !== tx || pairs.has(pair)) {
      one = net(first, f.down ? { near: [sx], far: [tx] } : { near: [tx], far: [sx] }, []);
      one.split = sx === tx;
    } else {
      straight[first]?.push(sx);
      if (box !== null) one = net(first, { near: [], far: [] }, [sx]);
    }
    if (one !== undefined) one.alone = box !== null;
    pairs.add(pair);
    return { ...f, sx, tx, box, one, two, out };
  });

  // heights: the strips with their tracks, then the pools
  const labelOn = new Map<Net, number>();
  for (const { one, box } of drawn) if (one !== undefined) labelOn.set(one, box?.height ?? 0);
  const trackY = nets.map((own, i) => {
    const count = assignTracks(own, straight[i] ?? []);
    const heights = Array.from({ length: count }, () => slotHeight(0));
    for (const n of own) {
      heights[n.track] = Math.max(heights[n.track] ?? 0, slotHeight(labelOn.get(n) ?? 0));
    }
    const need = 2 * L.LEAD + heights.reduce((sum, h) => sum + h, 0);
    const height = even(Math.max(L.POOL_GAP, need));
    let y = L.LEAD + Math.round((height - need) / 2);
    return { height, lines: heights.map((h) => (y += h) - L.TRACK / 2) };
  });
  const poolTop: number[] = [];
  const poolH = [
    ...grids.map(({ grid }) => grid.height),
    ...input.blackBoxes.map(() => L.BLACKBOX_H),
  ];
  let y: number = L.ORIGIN_Y;
  poolH.forEach((h, i) => {
    poolTop[i] = y;
    y += h + (trackY[i]?.height ?? 0);
  });
  const bottom = (i: number): number => (poolTop[i] ?? 0) + (poolH[i] ?? 0);

  // shapes, flows and data associations
  grids.forEach(({ proc, grid }, i) => {
    const ox = contentX[i] ?? 0;
    const oy = poolTop[i] ?? 0;
    const moved = (b: Bounds): Bounds => ({ ...b, x: b.x + ox, y: b.y + oy });
    if (input.collaboration) {
      const bounds = { x: originX, y: oy, width: poolW, height: grid.height };
      shapes.set(proc.participant, { bounds, horizontal: true });
      if (proc.lanes.length > 0) {
        for (const band of grid.bands) {
          if (band.lane === null) continue;
          const lane = { x: L.POOL_HEADER - ox + originX, y: band.y, width: poolW - L.POOL_HEADER };
          shapes.set(band.lane, {
            bounds: moved({ ...lane, height: band.height }),
            horizontal: true,
          });
        }
      }
    }
    for (const [id, box] of grid.pos) {
      const label = grid.labels.get(id);
      const bounds = moved(box.bounds());
      shapes.set(id, label === undefined ? { bounds } : { bounds, label: moved(label) });
    }
    for (const [id, route] of grid.routes) {
      const waypoints = route.map((p) => ({ x: p.x + ox, y: p.y + oy }));
      const label = grid.labels.get(id);
      edges.set(id, label === undefined ? { waypoints } : { waypoints, label: moved(label) });
    }
  });
  input.blackBoxes.forEach((id, k) => {
    const oy = poolTop[grids.length + k] ?? 0;
    const bounds = { x: originX, y: oy, width: poolW, height: L.BLACKBOX_H };
    shapes.set(id, { bounds, horizontal: true });
  });

  // message flows, then their labels, which look for a place that none of them crosses
  const lineY = (strip: number, track: number): number =>
    bottom(strip) + (trackY[strip]?.lines[track] ?? 0);
  for (const { mf, source, target, from, to, down, first, last, sx, tx, one, two, out } of drawn) {
    const absolute = (leg: Point[] | null, pool: number, x: number, below: boolean): Point[] =>
      leg === null
        ? [{ x, y: below ? bottom(pool) : (poolTop[pool] ?? 0) }]
        : leg.map((p) => ({ x: p.x, y: p.y + (poolTop[pool] ?? 0) }));
    const middle: Point[] = [];
    if (out !== undefined && one !== undefined && two !== undefined) {
      const [y1, y2] = [lineY(first, one.track), lineY(last, two.track)];
      middle.push({ x: sx, y: y1 }, { x: out, y: y1 }, { x: out, y: y2 }, { x: tx, y: y2 });
    } else if (one !== undefined && one.near.length > 0) {
      const near = lineY(first, one.track);
      const far = one.jog === undefined ? near : lineY(first, one.jog.track);
      const [y1, y2] = down ? [near, far] : [far, near];
      const jog =
        one.jog === undefined
          ? []
          : [
              { x: one.jog.at, y: y1 },
              { x: one.jog.at, y: y2 },
            ];
      middle.push({ x: sx, y: y1 }, ...jog, { x: tx, y: y2 });
    }
    const waypoints = simplify([
      ...absolute(source, from, sx, down),
      ...middle,
      ...absolute(target, to, tx, !down).reverse(),
    ]);
    edges.set(mf.id, { waypoints });
  }
  const uprights = input.messageFlows.flatMap((mf) => {
    const { waypoints } = at(edges, mf.id);
    return waypoints.slice(1).flatMap((q, i) => {
      const p = waypoints[i];
      return p === undefined || p.x !== q.x
        ? []
        : [{ x: p.x, lo: Math.min(p.y, q.y), hi: Math.max(p.y, q.y) }];
    });
  });
  for (const { mf, box, one, first, sx, tx, out } of drawn) {
    if (box === null || one === undefined) continue;
    const top = lineY(first, one.track) - L.FLOW_LABEL_GAP - box.height;
    const near = uprights.filter((u) => u.lo < top + box.height && u.hi > top);
    const free = (x: number): boolean =>
      !near.some((u) => u.x > x - L.FLOW_LABEL_GAP && u.x < x + box.width + L.FLOW_LABEL_GAP);
    // over the middle of its run, or right of the flow where it runs straight
    const run = Math.abs((out ?? tx) - sx);
    const want =
      run > box.width + 2 * L.LABEL_MARGIN
        ? Math.round((sx + (out ?? tx) - box.width) / 2)
        : Math.max(sx, out ?? tx) + L.LABEL_MARGIN;
    let x = want;
    for (let d = 0; d < L.MIN_POOL_W; d += L.LABEL_MARGIN) {
      const found = [want + d, want - d].find(
        (v) => v >= originX && v + box.width <= originX + poolW && free(v),
      );
      if (found === undefined) continue;
      x = found;
      break;
    }
    edges.set(mf.id, { ...at(edges, mf.id), label: { x, y: top, ...box } });
  }
  return { shapes, edges };
}
