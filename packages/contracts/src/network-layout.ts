/**
 * The process network's layout (M5 §4.4, §6.1, §11): the ELK input of the overview, the ELK
 * result as absolute geometry, the focus view's fixed columns and the geometry checks of
 * `eval:network` (G2 to G6). Shared by the eval in Node (M5 S2) and the map's lazy canvas chunk
 * in the browser (S4), so it is zod-free and has no runtime import at all: ELK is passed in
 * ({@link ElkLayouter}; elkjs's `ELK` satisfies it), and the module imports no elkjs and no
 * `node:` module.
 *
 * The input is the network answer's `nodes` and `edges` ({@link LayoutNetwork}), which S1's
 * `ProcessNetworkBody` and S3's `ProcessNetwork` satisfy as they are: the overview lays out the
 * live edges and the processes they join; a process without a live edge stays out of ELK (the
 * strip „Ohne Verbindung im Netz“ below the drawing, M5 §4.4), and so does an edge whose
 * relations are all rejected (§2.2). Every order is by UTF-16 code units (decision 38); the
 * focus view orders its groups by name in German order without ICU ({@link compareNames}).
 */

// ---------------------------------------------------------------- input

/** A process of the network answer, as far as the layout reads it. */
export interface LayoutNode {
  /** `<modelKey>#<processId>`. */
  readonly ref: string;
  /** The process's name (never an id): the focus view orders its groups by it. */
  readonly name: string;
}

/** An edge of the network answer, as far as the layout reads it. */
export interface LayoutEdge {
  /** `type|from|to`. */
  readonly key: string;
  readonly type: string;
  readonly from: string;
  readonly to: string;
  /** `false` when every relation of the edge is rejected: never laid out (M5 §2.2). */
  readonly live: boolean;
}

/** The network answer's nodes and edges (the overview, or a `?focus=` answer). */
export interface LayoutNetwork {
  readonly nodes: readonly LayoutNode[];
  readonly edges: readonly LayoutEdge[];
}

// ---------------------------------------------------------------- constants

/** A node box (M5 §4.4): the name wraps to two lines. */
export const NETWORK_NODE_WIDTH = 220;
export const NETWORK_NODE_HEIGHT = 52;

/**
 * ELK's node placement (M5 §11 "Node placement", §9 "S2 as delivered"): Brandes–Köpf, ELK's
 * default. At the same fit it takes about 60 to 65 % of NETWORK_SIMPLEX's CPU time on the
 * landscapes and 35 to 52 % on the synthetic ones, with 11 to 22 % fewer bends, and grows gently
 * where NETWORK_SIMPLEX's time explodes (the stress variant).
 */
export const NETWORK_NODE_PLACEMENT = 'BRANDES_KOEPF';

/**
 * Version of the overview's geometry for a given layout input and elkjs version: the ELK options
 * ({@link NETWORK_ELK_OPTIONS}), the node size, the ELK input's order and ids ({@link elkGraph})
 * and the step to absolute geometry ({@link elkAbsolute}). The web caches a layout by `graphKey`
 * (what is laid out), the elkjs version and this version (how; M5 §2.8), so a change to any of
 * them bumps it. Tests pin it: the options and node size in contracts, the event-253 fixture's
 * geometry in eval-tools (`eval/tools/test/network.test.ts`).
 */
export const NETWORK_GEOMETRY_VERSION = 1;

/**
 * The overview's ELK options: the prototype's (M5 §11 "Layout"; layered, direction RIGHT,
 * orthogonal routing and its spacings), its node placement {@link NETWORK_NODE_PLACEMENT}, and
 * for a deterministic, stable result a fixed random seed and the input's order as a tie-breaker
 * (the input comes in UTF-16 code unit order, {@link elkGraph}).
 */
export const NETWORK_ELK_OPTIONS: Readonly<Record<string, string>> = {
  'elk.algorithm': 'layered',
  'elk.direction': 'RIGHT',
  'elk.edgeRouting': 'ORTHOGONAL',
  'elk.layered.nodePlacement.strategy': NETWORK_NODE_PLACEMENT,
  'elk.layered.spacing.nodeNodeBetweenLayers': '44',
  'elk.spacing.nodeNode': '18',
  'elk.spacing.edgeNode': '14',
  'elk.spacing.edgeEdge': '7',
  'elk.layered.spacing.edgeNodeBetweenLayers': '14',
  'elk.padding': '[top=24,left=24,bottom=24,right=24]',
  'elk.randomSeed': '1',
  'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
};

/**
 * The overview cap (M5 §4.9, §6.1): above either bound the map draws no overview and asks for a
 * process to focus on; the focus view and the list need no ELK. Counted on the overview's ELK
 * input ({@link overviewGraph}): the processes with a live edge and the live edges. Derived from
 * G5 and G1 on the synthetic landscapes of `eval:network` (M5 §11 "Overview cap"): the fit
 * follows the edges, and at 60 edges the median fit of 16 seeds stays at 0.3 or more for 12 to
 * 80 processes (lowest 0.302 at 24 processes; at 64 edges 36 and 40 processes fall below 0.3); 48
 * processes, half again the largest corpus landscape, keep the overview's boxes few. G1 stays far
 * below its budget at that size (each seed's fastest layout under 0.2 s). S2 set 56 edges; the
 * owner raised it to 60 (decision 46 (2), M5 §13 Q9: „Kappe auf 60 Kanten, Lesbarkeit
 * entscheidet“), so the event-253 fixture (32 processes, 56 edges) has four edges of headroom.
 * Single random landscapes within the cap can still fit below 0.3, so the map also checks the
 * drawing itself ({@link overviewFits}): readability decides, the cap keeps the layout cheap.
 */
export const NETWORK_OVERVIEW_CAP = { processes: 48, edges: 60 } as const;

/**
 * The browser's layout budget (M5 §4.9), wall time: past it the page calls elk-api's
 * `terminateWorker()` and shows the list. S2's worker spike measured at most 0.14 s warm and
 * 0.22 s with a fresh worker at the cap (M5 §9 "S2 as delivered").
 */
export const NETWORK_LAYOUT_BUDGET_MS = 10_000;

/** A canvas the checks fit a drawing into. */
export interface Viewport {
  readonly width: number;
  readonly height: number;
}

/**
 * The canvases of G5 and G6 (M5 §6.1): desktop 1018 × 668, §6.1's G6 canvas, which is the
 * prototype's canvas at 1440 × 900 beside its 360 px panel (the product's 440 px panel leaves
 * 1000 px there, where every fit S2 measured is about 2 % lower and no gate's outcome changes);
 * a phone's 390 × 700 below the header (the stacked column, §4.4). The map fits into its real
 * canvas ({@link overviewFits}).
 */
export const NETWORK_VIEWPORTS = {
  desktop: { width: 1018, height: 668 },
  phone: { width: 390, height: 700 },
} as const satisfies Record<string, Viewport>;

/** The margin a fitted drawing keeps on each side of its canvas, as the prototype's fit did. */
export const NETWORK_FIT_INSET = 16;

/** G5: the overview fits at this scale or more (M5 §6.1). */
export const OVERVIEW_MIN_SCALE = 0.3;
/** G6: a focus view fits at this scale or more, labels at 10 px or more (M5 §6.1). */
export const FOCUS_MIN_SCALE = 0.8;
/** G6: the share of processes whose focus view fits at {@link FOCUS_MIN_SCALE}. */
export const FOCUS_READABLE_SHARE = 0.95;
/** G3: an edge starts and ends within this distance of its own two boxes (px). */
export const EDGE_END_TOLERANCE = 3;

/**
 * The focus view's columns from this window width on, the stacked column below (M5 §4.4, §4.7).
 * Full groups (948 × 748 px) fit at {@link FOCUS_MIN_SCALE} only in a canvas of about 790 × 630
 * px, a window of about 1230 px beside the 440 px panel; M5 §9 "S2 as delivered" hands that to S4.
 */
export const FOCUS_COLUMNS_FROM_PX = 1024;

/**
 * The neighbours a focus view draws per group, „und n weitere“ counting the rest (M5 §4.4): the
 * largest numbers that keep every focus view at {@link FOCUS_MIN_SCALE} on its canvas (G6).
 */
export const FOCUS_GROUP_CAP = { desktop: 10, phone: 4 } as const;

/** The focus view's spacing (px). */
export const FOCUS_SPACING = {
  /** Around the drawing. */
  padding: 24,
  /** Between two boxes of a group, and between a group's rows. */
  gap: 12,
  /** A group's header row („Eingehend (n)“) and its „und n weitere“ row. */
  row: 24,
  /** Between two columns (desktop), where the edges run. */
  column: 120,
  /** Between a group and the process (phone). */
  section: 32,
} as const;

// ---------------------------------------------------------------- order

/** UTF-16 code unit order (decision 38), never `localeCompare`. */
function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** A name as DIN 5007-1 files it: decomposed, its diacritics dropped, lower case, ß as ss. */
const foldName = (s: string) =>
  s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('ß', 'ss');

/**
 * Names in German order without ICU collation (decision 38: `localeCompare` depends on the
 * runtime's ICU data): folded as DIN 5007-1 files them (ä as a, é as e, ß as ss, case-blind, the
 * composed and the decomposed form alike), then UTF-16 code units, ties by the unfolded name.
 */
export function compareNames(a: string, b: string): number {
  return compareStrings(foldName(a), foldName(b)) || compareStrings(a, b);
}

// ---------------------------------------------------------------- ELK

/** A point of ELK's result. */
export interface Point {
  readonly x: number;
  readonly y: number;
}

/** An edge section of ELK's result. */
export interface ElkSectionLike {
  readonly id?: string;
  readonly startPoint: Point;
  readonly endPoint: Point;
  readonly bendPoints?: readonly Point[];
  readonly incomingSections?: readonly string[];
  readonly outgoingSections?: readonly string[];
}

/** An edge of ELK's JSON graph. */
export interface ElkEdgeLike {
  readonly id: string;
  readonly sources: readonly string[];
  readonly targets: readonly string[];
  /** The node whose coordinates the sections are relative to (set by ELK). */
  readonly container?: string;
  readonly sections?: readonly ElkSectionLike[];
}

/** A node of ELK's JSON graph, the root included; coordinates relative to its parent. */
export interface ElkNodeLike {
  readonly id: string;
  readonly x?: number;
  readonly y?: number;
  readonly width?: number;
  readonly height?: number;
  readonly layoutOptions?: Readonly<Record<string, string>>;
  readonly children?: readonly ElkNodeLike[];
  readonly edges?: readonly ElkEdgeLike[];
}

/** What the layout needs of ELK: elkjs's `ELK` (Node, or elk-api with its worker in the browser). */
export interface ElkLayouter {
  layout(graph: ElkNodeLike): Promise<ElkNodeLike>;
}

/** The overview's ELK input as refs and keys: what {@link elkGraph} numbers. */
export interface OverviewGraph {
  /** The processes with a live edge, in ref order. */
  readonly nodes: readonly string[];
  /** The live edges between two of them, in `(type, from, to)` order. */
  readonly edges: readonly { readonly key: string; readonly from: string; readonly to: string }[];
}

/**
 * What the overview lays out: the live edges between two processes of the answer, in `(type,
 * from, to)` order, and the processes they join, in ref order (both by UTF-16 code units, whatever
 * order the answer has). A process without a live edge stays out, and so does a self loop.
 */
export function overviewGraph(network: LayoutNetwork): OverviewGraph {
  const known = new Set(network.nodes.map((n) => n.ref));
  const edges = network.edges
    .filter((e) => e.live && e.from !== e.to && known.has(e.from) && known.has(e.to))
    .map((e) => ({ key: e.key, type: e.type, from: e.from, to: e.to }))
    .sort(
      (a, b) =>
        compareStrings(a.type, b.type) ||
        compareStrings(a.from, b.from) ||
        compareStrings(a.to, b.to) ||
        compareStrings(a.key, b.key),
    );
  const joined = new Set<string>();
  for (const e of edges) {
    joined.add(e.from);
    joined.add(e.to);
  }
  return {
    nodes: [...joined].sort(compareStrings),
    edges: edges.map((e) => ({ key: e.key, from: e.from, to: e.to })),
  };
}

/** Whether an overview is above {@link NETWORK_OVERVIEW_CAP}: then the map draws no overview. */
export function aboveOverviewCap(
  overview: OverviewGraph,
  cap: { readonly processes: number; readonly edges: number } = NETWORK_OVERVIEW_CAP,
): boolean {
  return overview.nodes.length > cap.processes || overview.edges.length > cap.edges;
}

/**
 * The ELK graph of the overview: nodes `n<i>` and edges `e<i>` in {@link overviewGraph}'s order
 * (the ids stay short whatever the refs hold), {@link NETWORK_NODE_WIDTH} ×
 * {@link NETWORK_NODE_HEIGHT}, {@link NETWORK_ELK_OPTIONS}; `layoutOptions` are laid over them
 * (the eval's comparison of node placements).
 */
export function elkGraph(
  overview: OverviewGraph,
  layoutOptions: Readonly<Record<string, string>> = {},
): ElkNodeLike {
  const index = new Map(overview.nodes.map((ref, i) => [ref, i]));
  return {
    id: 'root',
    layoutOptions: { ...NETWORK_ELK_OPTIONS, ...layoutOptions },
    children: overview.nodes.map((_, i) => ({
      id: `n${i}`,
      width: NETWORK_NODE_WIDTH,
      height: NETWORK_NODE_HEIGHT,
    })),
    edges: overview.edges.map((e, i) => ({
      id: `e${i}`,
      sources: [`n${index.get(e.from)}`],
      targets: [`n${index.get(e.to)}`],
    })),
  };
}

// ---------------------------------------------------------------- geometry

/** An axis-parallel box in absolute coordinates. */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** A process's box. */
export interface NodeBox extends Box {
  readonly ref: string;
}

/** An edge as a polyline from its `from` box to its `to` box, absolute coordinates. */
export interface EdgeLine {
  readonly key: string;
  readonly from: string;
  readonly to: string;
  readonly points: readonly Point[];
}

/** The overview's drawing: every box and line in absolute coordinates, in the input's order. */
export interface NetworkGeometry {
  readonly width: number;
  readonly height: number;
  readonly nodes: readonly NodeBox[];
  readonly edges: readonly EdgeLine[];
}

/** Every node of an ELK result (the root left out) and every edge, by id, in absolute coordinates. */
export interface ElkAbsolute {
  readonly width: number;
  readonly height: number;
  readonly nodes: ReadonlyMap<string, Box>;
  readonly edges: ReadonlyMap<
    string,
    {
      readonly sources: readonly string[];
      readonly targets: readonly string[];
      readonly points: readonly Point[];
    }
  >;
}

/**
 * An ELK result in absolute coordinates (M5 §11 "Pitfall"): ELK gives a child's position relative
 * to its parent, and an edge's points relative to the node named by `edge.container`, also for an
 * edge declared at the root, whatever node it is declared in (the declaring node when ELK names
 * none). The root sits at (0, 0). An edge's sections are chained along `outgoingSections`.
 */
export function elkAbsolute(result: ElkNodeLike): ElkAbsolute {
  const origins = new Map<string, Point>([[result.id, { x: 0, y: 0 }]]);
  const nodes = new Map<string, Box>();
  const declared: { edge: ElkEdgeLike; in: string }[] = [];
  const walk = (node: ElkNodeLike, origin: Point) => {
    for (const edge of node.edges ?? []) declared.push({ edge, in: node.id });
    for (const child of node.children ?? []) {
      const at = { x: origin.x + (child.x ?? 0), y: origin.y + (child.y ?? 0) };
      origins.set(child.id, at);
      nodes.set(child.id, { ...at, width: child.width ?? 0, height: child.height ?? 0 });
      walk(child, at);
    }
  };
  walk(result, { x: 0, y: 0 });
  const edges = new Map<string, { sources: string[]; targets: string[]; points: Point[] }>();
  for (const { edge, in: declaredIn } of declared) {
    const base = origins.get(edge.container ?? declaredIn) ?? { x: 0, y: 0 };
    const points: Point[] = [];
    for (const section of chained(edge.sections ?? [])) {
      for (const p of [section.startPoint, ...(section.bendPoints ?? []), section.endPoint]) {
        const q = { x: base.x + p.x, y: base.y + p.y };
        const last = points.at(-1);
        if (last === undefined || last.x !== q.x || last.y !== q.y) points.push(q);
      }
    }
    edges.set(edge.id, { sources: [...edge.sources], targets: [...edge.targets], points });
  }
  return { width: result.width ?? 0, height: result.height ?? 0, nodes, edges };
}

/** Sections from the one no other section leads into, along `outgoingSections`; the rest after. */
function chained(sections: readonly ElkSectionLike[]): ElkSectionLike[] {
  if (sections.length <= 1) return [...sections];
  const byId = new Map(sections.map((s) => [s.id, s]));
  const out: ElkSectionLike[] = [];
  const seen = new Set<ElkSectionLike>();
  let next = sections.find((s) => (s.incomingSections ?? []).length === 0);
  while (next !== undefined && !seen.has(next)) {
    out.push(next);
    seen.add(next);
    const id = next.outgoingSections?.[0];
    next = id === undefined ? undefined : byId.get(id);
  }
  for (const s of sections) if (!seen.has(s)) out.push(s);
  return out;
}

/** The overview's geometry from ELK's result on {@link elkGraph}`(overview)`, in the overview's order. */
export function networkGeometry(overview: OverviewGraph, result: ElkNodeLike): NetworkGeometry {
  const abs = elkAbsolute(result);
  return {
    width: abs.width,
    height: abs.height,
    nodes: overview.nodes.map((ref, i) => {
      const box = abs.nodes.get(`n${i}`);
      if (box === undefined) throw new Error(`ELK result without node n${i}`);
      return { ref, x: box.x, y: box.y, width: box.width, height: box.height };
    }),
    edges: overview.edges.map((e, i) => {
      const line = abs.edges.get(`e${i}`);
      if (line === undefined) throw new Error(`ELK result without edge e${i}`);
      return { key: e.key, from: e.from, to: e.to, points: line.points };
    }),
  };
}

/** The overview of a network answer laid out by `elk` (the caller checks the cap first). */
export async function layoutNetwork(
  elk: ElkLayouter,
  network: LayoutNetwork,
  layoutOptions?: Readonly<Record<string, string>>,
): Promise<NetworkGeometry> {
  const overview = overviewGraph(network);
  return networkGeometry(overview, await elk.layout(elkGraph(overview, layoutOptions)));
}

/** The scale at which a drawing fits its canvas, {@link NETWORK_FIT_INSET} kept on each side. */
export function fitScale(
  size: { readonly width: number; readonly height: number },
  viewport: Viewport,
  inset: number = NETWORK_FIT_INSET,
): number {
  if (size.width <= 0 || size.height <= 0) return Number.POSITIVE_INFINITY;
  return Math.min(
    (viewport.width - 2 * inset) / size.width,
    (viewport.height - 2 * inset) / size.height,
  );
}

/**
 * Whether a drawn overview is readable on its canvas (G5): it fits at {@link OVERVIEW_MIN_SCALE}
 * or more. The map shows the overview only within {@link NETWORK_OVERVIEW_CAP} and when this
 * holds for its own canvas; else it asks for a process to focus on, as above the cap (M5 §4.9).
 * The cap keeps the layout cheap; this keeps every drawn overview readable, also for a landscape
 * within the cap that lays out wider than the synthetic ones the cap was derived from.
 */
export function overviewFits(
  size: { readonly width: number; readonly height: number },
  viewport: Viewport = NETWORK_VIEWPORTS.desktop,
): boolean {
  return fitScale(size, viewport) >= OVERVIEW_MIN_SCALE;
}

// ---------------------------------------------------------------- the focus view

export type FocusViewport = keyof typeof FOCUS_GROUP_CAP;

/** A group of the focus view: „Eingehend“ or „Ausgehend“. */
export interface FocusGroup {
  readonly side: 'incoming' | 'outgoing';
  /** Every neighbour of the group, drawn or not. */
  readonly total: number;
  /** The row of „Eingehend (n)“ or „Ausgehend (n)“. */
  readonly header: Box;
  /** The neighbours drawn, by name in German order ({@link compareNames}), then ref. */
  readonly nodes: readonly NodeBox[];
  /** „und n weitere“ with the neighbours left out (the panel lists them); `null` when none are. */
  readonly more: { readonly count: number; readonly box: Box } | null;
}

/** The focus view's fixed layout (M5 §4.4): no ELK. */
export interface FocusLayout {
  readonly viewport: FocusViewport;
  readonly width: number;
  readonly height: number;
  readonly process: NodeBox;
  /** „Eingehend“ first, then „Ausgehend“; a group without neighbours is left out. */
  readonly groups: readonly FocusGroup[];
  /** The live edges between the process and a drawn neighbour, in key order. */
  readonly edges: readonly EdgeLine[];
}

interface Neighbour {
  readonly ref: string;
  readonly name: string;
  readonly edges: LayoutEdge[];
}

/**
 * The focus view of `focus` (M5 §4.4) over a network answer (the `?focus=` answer, or the
 * overview: only the process's own live edges are read):
 * - `desktop`, from {@link FOCUS_COLUMNS_FROM_PX}: three columns, „Eingehend“ left, the process in
 *   the middle, „Ausgehend“ right, the edges straight across the gaps;
 * - `phone`: one stacked column, „Eingehend“ above, the process, „Ausgehend“ below, the edges
 *   along the column's sides, so none crosses a box.
 *
 * A neighbour joined both ways is drawn once, under „Eingehend“, with both arrows. Each group is
 * ordered by name in German order and drawn up to `cap` ({@link FOCUS_GROUP_CAP}); `more` counts
 * the rest. `null` when `focus` is not among the nodes.
 */
export function focusLayout(
  network: LayoutNetwork,
  focus: string,
  viewport: FocusViewport,
  cap: number = FOCUS_GROUP_CAP[viewport],
): FocusLayout | null {
  const names = new Map(network.nodes.map((n) => [n.ref, n.name]));
  if (!names.has(focus)) return null;
  const neighbours = new Map<string, Neighbour>();
  const incoming = new Set<string>();
  const own = network.edges
    .filter((e) => e.live && e.from !== e.to && (e.from === focus || e.to === focus))
    .sort((a, b) => compareStrings(a.key, b.key));
  for (const edge of own) {
    const other = edge.from === focus ? edge.to : edge.from;
    const name = names.get(other);
    if (name === undefined) continue;
    let n = neighbours.get(other);
    if (n === undefined) {
      n = { ref: other, name, edges: [] };
      neighbours.set(other, n);
    }
    n.edges.push(edge);
    if (edge.to === focus) incoming.add(other);
  }
  const byName = (a: Neighbour, b: Neighbour) =>
    compareNames(a.name, b.name) || compareStrings(a.ref, b.ref);
  const all = [...neighbours.values()];
  const groups = [
    { side: 'incoming' as const, members: all.filter((n) => incoming.has(n.ref)).sort(byName) },
    { side: 'outgoing' as const, members: all.filter((n) => !incoming.has(n.ref)).sort(byName) },
  ].filter((g) => g.members.length > 0);
  return viewport === 'desktop' ? columns(focus, groups, cap) : stacked(focus, groups, cap);
}

interface GroupDraft {
  readonly side: 'incoming' | 'outgoing';
  readonly members: readonly Neighbour[];
}

const W = NETWORK_NODE_WIDTH;
const H = NETWORK_NODE_HEIGHT;
const S = FOCUS_SPACING;

/** A group's rows from `y` down at `x`: the header, the drawn boxes, „und n weitere“. */
function placeGroup(
  group: GroupDraft,
  cap: number,
  x: number,
  y: number,
): { group: FocusGroup; drawn: Neighbour[]; bottom: number } {
  const header = { x, y, width: W, height: S.row };
  let at = y + S.row + S.gap;
  const drawn = group.members.slice(0, Math.max(0, cap));
  const nodes = drawn.map((n, i) => {
    const box = { ref: n.ref, x, y: at, width: W, height: H };
    at += H + (i < drawn.length - 1 ? S.gap : 0);
    return box;
  });
  if (drawn.length === 0) at -= S.gap;
  const left = group.members.length - drawn.length;
  let more: FocusGroup['more'] = null;
  if (left > 0) {
    at += S.gap;
    more = { count: left, box: { x, y: at, width: W, height: S.row } };
    at += S.row;
  }
  return {
    group: { side: group.side, total: group.members.length, header, nodes, more },
    drawn,
    bottom: at,
  };
}

/** One edge to route: the process's end and the neighbour's end, `fromProcess` its direction. */
interface Leg {
  readonly edge: LayoutEdge;
  readonly box: NodeBox;
  readonly fromProcess: boolean;
}

/** Points along a side of `box`: the k-th of n, evenly spread. */
const spread = (box: Box, k: number, n: number) => box.y + (box.height * (k + 1)) / (n + 1);

/** Each leg's y on its neighbour's side, its edges spread there in key order. */
function neighbourYs(legs: readonly Leg[]): Map<Leg, number> {
  const per = new Map<string, Leg[]>();
  for (const leg of legs) {
    const list = per.get(leg.box.ref) ?? [];
    list.push(leg);
    per.set(leg.box.ref, list);
  }
  const ys = new Map<Leg, number>();
  for (const list of per.values())
    list.forEach((leg, k) => ys.set(leg, spread(leg.box, k, list.length)));
  return ys;
}

/** The line of a leg from its process end `points`, turned to run from the edge's `from`. */
function line(leg: Leg, points: Point[]): EdgeLine {
  const ordered = leg.fromProcess ? points : [...points].reverse();
  return { key: leg.edge.key, from: leg.edge.from, to: leg.edge.to, points: ordered };
}

/** Desktop: three columns, edges straight across the gaps, in the same order on both ends. */
function columns(focus: string, drafts: readonly GroupDraft[], cap: number): FocusLayout {
  const xLeft = S.padding;
  const xMiddle = xLeft + W + S.column;
  const xRight = xMiddle + W + S.column;
  const placed = drafts.map((g) =>
    placeGroup(g, cap, g.side === 'incoming' ? xLeft : xRight, S.padding),
  );
  const tallest = Math.max(H, ...placed.map((p) => p.bottom - S.padding));
  const height = tallest + 2 * S.padding;
  const process = { ref: focus, x: xMiddle, y: S.padding + (tallest - H) / 2, width: W, height: H };
  const edges: EdgeLine[] = [];
  for (const p of placed) {
    const legs: Leg[] = p.group.nodes.flatMap((box, i) =>
      (p.drawn[i]?.edges ?? []).map((edge) => ({ edge, box, fromProcess: edge.from === focus })),
    );
    const ys = neighbourYs(legs);
    // Ordered by the neighbour's end, top to bottom, and spread on the process's side in that
    // order: two straight lines between two parallel sides never cross.
    const order = [...legs].sort((a, b) => (ys.get(a) ?? 0) - (ys.get(b) ?? 0));
    const left = p.group.side === 'incoming';
    order.forEach((leg, k) => {
      const yProcess = spread(process, k, order.length);
      const atProcess = { x: left ? process.x : process.x + W, y: yProcess };
      const atNeighbour = { x: left ? leg.box.x + W : leg.box.x, y: ys.get(leg) ?? 0 };
      edges.push(line(leg, [atProcess, atNeighbour]));
    });
  }
  return {
    viewport: 'desktop',
    width: xRight + W + S.padding,
    height,
    process,
    groups: placed.map((p) => p.group),
    edges: edges.sort((a, b) => compareStrings(a.key, b.key)),
  };
}

/**
 * Phone: one column; the edges run in the padding beside it, nested so that none crosses another:
 * „Eingehend“'s edges into the process on the left, the edges back to them and out to
 * „Ausgehend“ on the right; the farthest neighbour takes the outermost lane and the process's end
 * farthest from its group.
 */
function stacked(focus: string, drafts: readonly GroupDraft[], cap: number): FocusLayout {
  const x = S.padding;
  let y: number = S.padding;
  const inDraft = drafts.find((g) => g.side === 'incoming');
  const outDraft = drafts.find((g) => g.side === 'outgoing');
  const inPlaced = inDraft === undefined ? null : placeGroup(inDraft, cap, x, y);
  if (inPlaced !== null) y = inPlaced.bottom + S.section;
  const process = { ref: focus, x, y, width: W, height: H };
  y += H;
  const outPlaced = outDraft === undefined ? null : placeGroup(outDraft, cap, x, y + S.section);
  if (outPlaced !== null) y = outPlaced.bottom;
  const height = y + S.padding;
  const width = W + 2 * S.padding;

  const legsOf = (p: typeof inPlaced, fromProcess: (e: LayoutEdge) => boolean): Leg[] =>
    p === null
      ? []
      : p.group.nodes.flatMap((box, i) =>
          (p.drawn[i]?.edges ?? [])
            .filter((e) => fromProcess(e) === (e.from === focus))
            .map((edge) => ({ edge, box, fromProcess: edge.from === focus })),
        );
  const inLegs = legsOf(inPlaced, () => false);
  const backLegs = legsOf(inPlaced, () => true);
  const outLegs = legsOf(outPlaced, () => true);
  const edges: EdgeLine[] = [];

  // One side of the column: `legs` to neighbours above (`above`) or below the process, at the
  // process's side `side` within [top, bottom] of its box, in lanes between `inner` and `outer`.
  const route = (
    legs: readonly Leg[],
    above: boolean,
    sideX: number,
    outer: number,
    from: number,
    to: number,
  ) => {
    const ys = neighbourYs(legs);
    // Farthest first: the topmost above, the lowest below.
    const order = [...legs].sort((a, b) =>
      above ? (ys.get(a) ?? 0) - (ys.get(b) ?? 0) : (ys.get(b) ?? 0) - (ys.get(a) ?? 0),
    );
    const n = order.length;
    order.forEach((leg, k) => {
      const lane = outer + ((sideX - outer) * (k + 1)) / (n + 1);
      // The farthest neighbour's edge meets the process farthest from the group.
      const t = (above ? n - k : k + 1) / (n + 1);
      const yProcess = from + (to - from) * t;
      const yNeighbour = ys.get(leg) ?? 0;
      edges.push(
        line(leg, [
          { x: sideX, y: yProcess },
          { x: lane, y: yProcess },
          { x: lane, y: yNeighbour },
          { x: sideX, y: yNeighbour },
        ]),
      );
    });
  };
  const top = process.y;
  const middle = process.y + H / 2;
  const bottom = process.y + H;
  route(inLegs, true, x, 0, top, bottom);
  route(backLegs, true, x + W, width, top, outLegs.length > 0 ? middle : bottom);
  route(outLegs, false, x + W, width, backLegs.length > 0 ? middle : top, bottom);
  return {
    viewport: 'phone',
    width,
    height,
    process,
    groups: [inPlaced, outPlaced].flatMap((p) => (p === null ? [] : [p.group])),
    edges: edges.sort((a, b) => compareStrings(a.key, b.key)),
  };
}

/** The boxes of a focus view: the process and every drawn neighbour. */
export function focusBoxes(layout: FocusLayout): NodeBox[] {
  return [layout.process, ...layout.groups.flatMap((g) => g.nodes)];
}

// ---------------------------------------------------------------- checks (M5 §6.1)

/** G2: the pairs of boxes that overlap (a shared border is no overlap). */
export function overlappingPairs(boxes: readonly NodeBox[]): [string, string][] {
  const sorted = [...boxes].sort((a, b) => a.x - b.x || compareStrings(a.ref, b.ref));
  const pairs: [string, string][] = [];
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i]!;
    for (let j = i + 1; j < sorted.length; j++) {
      const b = sorted[j]!;
      if (b.x >= a.x + a.width) break;
      if (a.y < b.y + b.height && b.y < a.y + a.height) pairs.push([a.ref, b.ref]);
    }
  }
  return pairs;
}

/** The distance from a point to a box, 0 on or inside it. */
export function distanceToBox(p: Point, box: Box): number {
  const dx = Math.max(box.x - p.x, 0, p.x - (box.x + box.width));
  const dy = Math.max(box.y - p.y, 0, p.y - (box.y + box.height));
  return Math.hypot(dx, dy);
}

/**
 * G3: the edges whose first point is not within `tolerance` of the `from` box or whose last point
 * is not within it of the `to` box (an edge without points, or with an end that is not a finite
 * point, counts too).
 */
export function edgesOffTheirBoxes(
  edges: readonly EdgeLine[],
  boxes: readonly NodeBox[],
  tolerance: number = EDGE_END_TOLERANCE,
): string[] {
  const byRef = new Map(boxes.map((b) => [b.ref, b]));
  return edges
    .filter((e) => {
      const from = byRef.get(e.from);
      const to = byRef.get(e.to);
      const first = e.points[0];
      const last = e.points.at(-1);
      return (
        from === undefined ||
        to === undefined ||
        first === undefined ||
        last === undefined ||
        // Negated, so that a NaN distance (an end that is not a finite point) fails too.
        !(distanceToBox(first, from) <= tolerance) ||
        !(distanceToBox(last, to) <= tolerance)
      );
    })
    .map((e) => e.key);
}

/** How far a segment may run along or into a box's border without crossing it (px). */
const CROSS_EPSILON = 0.5;

/** Whether the segment a–b passes through the inside of `box` shrunk by {@link CROSS_EPSILON}. */
export function segmentCrossesBox(a: Point, b: Point, box: Box): boolean {
  const x1 = box.x + CROSS_EPSILON;
  const x2 = box.x + box.width - CROSS_EPSILON;
  const y1 = box.y + CROSS_EPSILON;
  const y2 = box.y + box.height - CROSS_EPSILON;
  if (x1 >= x2 || y1 >= y2) return false;
  // Liang–Barsky: clip the segment's parameter range [t0, t1] against the four sides.
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let t0 = 0;
  let t1 = 1;
  for (const [p, q] of [
    [-dx, a.x - x1],
    [dx, x2 - a.x],
    [-dy, a.y - y1],
    [dy, y2 - a.y],
  ] as const) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
  }
  return t0 <= t1;
}

/** G4: the edges with a segment through a box other than their own two. */
export function edgesThroughForeignBoxes(
  edges: readonly EdgeLine[],
  boxes: readonly NodeBox[],
): string[] {
  return edges
    .filter((e) =>
      e.points.some((p, i) => {
        const q = e.points[i + 1];
        if (q === undefined) return false;
        return boxes.some(
          (box) => box.ref !== e.from && box.ref !== e.to && segmentCrossesBox(p, q, box),
        );
      }),
    )
    .map((e) => e.key);
}

/** The edges' summed length (px) and bends, as the prototype measured them (M5 §11). */
export function edgeLength(edges: readonly EdgeLine[]): { length: number; bends: number } {
  let length = 0;
  let bends = 0;
  for (const e of edges) {
    bends += Math.max(0, e.points.length - 2);
    for (let i = 1; i < e.points.length; i++) {
      const a = e.points[i - 1]!;
      const b = e.points[i]!;
      length += Math.hypot(b.x - a.x, b.y - a.y);
    }
  }
  return { length, bends };
}

/**
 * G6's count for one canvas: the processes of the network whose focus view fits at
 * {@link FOCUS_MIN_SCALE} or more, of all its processes.
 */
export function readableFocusViews(
  network: LayoutNetwork,
  viewport: FocusViewport,
): { readable: number; processes: number } {
  let readable = 0;
  for (const node of network.nodes) {
    const layout = focusLayout(network, node.ref, viewport);
    if (layout !== null && fitScale(layout, NETWORK_VIEWPORTS[viewport]) >= FOCUS_MIN_SCALE) {
      readable++;
    }
  }
  return { readable, processes: network.nodes.length };
}
