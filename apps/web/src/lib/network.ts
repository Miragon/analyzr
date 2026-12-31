import {
  getNetworkImpact,
  getProcessNetwork,
  traceNetworkPaths,
  type ImpactDirection,
  type ImpactEntry,
  type NetworkEdge,
  type NetworkEdgeType,
  type NetworkImpact,
  type NetworkInclude,
  type NetworkMember,
  type NetworkNode,
  type NetworkPaths,
  type NetworkReadTooLarge,
  type NetworkStatus,
  type ProcessNetwork,
} from '@analyzr/client';
import {
  aboveOverviewCap,
  compareNames,
  overviewGraph,
  type OverviewGraph,
} from '@analyzr/contracts/network-layout';
import { queryOptions, type QueryClient } from '@tanstack/react-query';

import { api, unwrapWithResponse } from './api';
import {
  flagLine,
  genericFlags,
  isGenericName,
  matchesName,
  nameWords,
  type NameUsage,
} from './generic-names';
import { RELATION_STATUSES, RELATION_TYPES } from './labels';
import { EDGE_STATUSES, EDGE_TYPES } from './network-search';
import { keys } from './queries';

/**
 * The process network's page (M5 §4): its data, filters, search, list rows and texts, without
 * React and without the canvas. Loaded with the page's lazy chunk only. Orders of names follow
 * `compareNames` of `@analyzr/contracts/network-layout`, as the canvas orders its boxes (M5 §9
 * "S2 as delivered"), never `localeCompare`.
 */

/** What `GET …/network` answers: the network, or past a read bound only the totals. */
export type NetworkAnswer = ProcessNetwork | NetworkReadTooLarge;

/**
 * An answer of the network's routes and its ETag, which the next request sends as
 * `If-None-Match`.
 */
export interface Tagged<T> {
  etag: string | null;
  answer: T;
}
/** A network answer and its ETag. */
export type NetworkResult = Tagged<NetworkAnswer>;

/**
 * Past a read bound (5,000 models or 50,000 relations): every route of the network answers the
 * totals only, nothing projected (§2.7); an overview past an overview bound still has its nodes.
 */
export function isReadTooLarge<T extends object>(
  answer: T | NetworkReadTooLarge,
): answer is NetworkReadTooLarge {
  return 'tooLarge' in answer && !('nodes' in answer);
}

/** Past a read bound (§4.9): „Das Netz ist zu groß für diese Version: …“. */
export function readTooLargeText(totals: NetworkReadTooLarge['tooLarge']): string {
  return `Das Netz ist zu groß für diese Version: ${formatCount(totals.models)} Modelle, ${formatCount(totals.relations)} Relationen.`;
}

type Call<T> = Promise<{ data?: T; error?: unknown; response?: Response }>;

/**
 * A GET of the network's routes cached by its ETag (`"s<seq>-n<version>"`, §2.8): every refetch
 * sends the last tag, and a 304 keeps the answer the cache holds, so an unchanged project costs
 * the server only its policy check and the project row.
 */
async function byEtag<T>(
  client: QueryClient,
  queryKey: readonly unknown[],
  call: (headers: { 'if-none-match': string } | undefined) => Call<T>,
): Promise<Tagged<T>> {
  const cached = client.getQueryData<Tagged<T>>(queryKey);
  const pending = call(cached?.etag ? { 'if-none-match': cached.etag } : undefined);
  // a 304 is no answer of the generated client's: keep the cached one
  const peek = await pending.then(
    (result) => result,
    () => null,
  );
  if (peek?.response?.status === 304 && cached) return cached;
  const { data, response } = await unwrapWithResponse(pending);
  return { etag: response.headers.get('etag'), answer: data };
}

/**
 * The network (`focus` unset) or a process's neighbourhood (`?focus=`), cached by its ETag, under
 * the project's key, so every write's invalidation asks again.
 */
export const networkQuery = (project: string, focus: string | null) =>
  queryOptions({
    queryKey: [...keys.project(project), 'network', focus ?? ''] as const,
    queryFn: ({ client, queryKey, signal }): Promise<NetworkResult> =>
      byEtag(client, queryKey, (headers) =>
        getProcessNetwork({
          client: api,
          path: { project },
          ...(focus === null ? {} : { query: { focus } }),
          ...(headers ? { headers } : {}),
          signal,
        }),
      ),
  });

/** What impact is asked for (§3.2, §3.5): every parameter given, so the answer must repeat it. */
export interface ImpactQuery {
  process: string;
  direction: ImpactDirection;
  depth: number;
  include: NetworkInclude;
}

/** „Was betrifft eine Änderung?“ and „Wovon hängt der Prozess ab?“: `GET …/network/impact`. */
export const impactQuery = (project: string, query: ImpactQuery) =>
  queryOptions({
    queryKey: [
      ...keys.project(project),
      'network-impact',
      query.process,
      query.direction,
      query.depth,
      query.include,
    ] as const,
    queryFn: ({ client, queryKey, signal }): Promise<Tagged<NetworkImpact | NetworkReadTooLarge>> =>
      byEtag(client, queryKey, (headers) =>
        getNetworkImpact({
          client: api,
          path: { project },
          query,
          ...(headers ? { headers } : {}),
          signal,
        }),
      ),
  });

/** What „Weg suchen“ asks for (§3.3, §3.5). */
export interface PathsQuery {
  from: string;
  to: string;
  maxHops: number;
  include: NetworkInclude;
}

/** „Weg suchen“: `GET …/network/paths`. */
export const pathsQuery = (project: string, query: PathsQuery) =>
  queryOptions({
    queryKey: [
      ...keys.project(project),
      'network-paths',
      query.from,
      query.to,
      query.maxHops,
      query.include,
    ] as const,
    queryFn: ({ client, queryKey, signal }): Promise<Tagged<NetworkPaths | NetworkReadTooLarge>> =>
      byEtag(client, queryKey, (headers) =>
        traceNetworkPaths({
          client: api,
          path: { project },
          query,
          ...(headers ? { headers } : {}),
          signal,
        }),
      ),
  });

/**
 * Whether an answer is the one asked for: the panel and the drawing show no answer of an earlier
 * process, direction, depth, target or include, whatever the cache holds.
 */
export function answers(answer: NetworkImpact | NetworkPaths, query: ImpactQuery | PathsQuery) {
  if ('process' in query)
    return (
      'reached' in answer &&
      answer.process.ref === query.process &&
      answer.direction === query.direction &&
      answer.depth === query.depth &&
      answer.include === query.include
    );
  return (
    'paths' in answer &&
    answer.from.ref === query.from &&
    answer.to.ref === query.to &&
    answer.maxHops === query.maxHops &&
    answer.include === query.include
  );
}

// ---------------------------------------------------------------- filters

/** „Status“ (§4.5): every relation status but obsolete; Abgelehnt applies in „Liste“ only. */
export const NETWORK_STATUS_ORDER = EDGE_STATUSES;
/** Q1 (decision 42 (1)): every status but Abgelehnt. */
export const DEFAULT_STATUSES: readonly NetworkStatus[] = ['accepted', 'proposed', 'held'];

/** „Art“ (§4.5): the relation types, then „Im Modell“. */
export const EDGE_TYPE_ORDER = EDGE_TYPES;

/** „Im Modell“: a message flow between two processes of one file, a fact without a status. */
export const FLOW_LABEL = 'Im Modell';

export function edgeTypeLabel(type: NetworkEdgeType): string {
  return type === 'flow' ? FLOW_LABEL : RELATION_TYPES[type].label;
}

/** A comma list of the URL (already validated by the route) as a set, `undefined` without one. */
function setOf<T extends string>(
  value: string | undefined,
  order: readonly T[],
): Set<T> | undefined {
  if (value === undefined) return undefined;
  const given = new Set(value.split(','));
  return new Set(order.filter((v) => given.has(v)));
}

export interface NetworkFilters {
  statuses: ReadonlySet<NetworkStatus>;
  types: ReadonlySet<NetworkEdgeType>;
}

/** The filters of the URL (`?status=`, `?types=`); without them Q1's default and every type. */
export function filtersOf(search: { status?: string; types?: string }): NetworkFilters {
  return {
    statuses: setOf(search.status, NETWORK_STATUS_ORDER) ?? new Set(DEFAULT_STATUSES),
    types: setOf(search.types, EDGE_TYPE_ORDER) ?? new Set(EDGE_TYPE_ORDER),
  };
}

/** The URL value of a filter: `undefined` for the default, so a plain link stays plain. */
export function listParam<T extends string>(
  values: ReadonlySet<T>,
  order: readonly T[],
  defaults: readonly T[],
): string | undefined {
  const list = order.filter((v) => values.has(v));
  const same = list.length === defaults.length && defaults.every((v) => values.has(v));
  return same || list.length === 0 ? undefined : list.join(',');
}

/** The types present in the data, in {@link EDGE_TYPE_ORDER}: „Art“ offers only these. */
export function presentTypes(edges: readonly NetworkEdge[]): NetworkEdgeType[] {
  const seen = new Set(edges.map((e) => e.type));
  return EDGE_TYPE_ORDER.filter((t) => seen.has(t));
}

/**
 * Whether an edge passes the filters. „Im Modell“ edges have no status and follow „Art“ only.
 * In the drawing (`list` false) only live statuses count, so Abgelehnt applies in „Liste“ only
 * and an edge whose relations are all rejected never draws (§2.2).
 */
export function edgePasses(edge: NetworkEdge, filters: NetworkFilters, list: boolean): boolean {
  if (!filters.types.has(edge.type)) return false;
  if (edge.type === 'flow') return true;
  return NETWORK_STATUS_ORDER.some(
    (s) => filters.statuses.has(s) && edge.counts[s] > 0 && (list || s !== 'rejected'),
  );
}

/** The live statuses in the order a drawn line tells them: what holds first, then what is open. */
const DRAWN_ORDER = ['accepted', 'proposed', 'held'] as const;

/**
 * The status a drawn edge's line tells (§4.4) under the filters: of its live statuses that pass,
 * Angenommen before Vorgeschlagen before Vorgemerkt; „Im Modell“ always holds (§4.5). `null`
 * where the edge does not draw ({@link edgePasses} in the drawing).
 */
export function drawnStatus(
  edge: NetworkEdge,
  filters: NetworkFilters,
): (typeof DRAWN_ORDER)[number] | null {
  if (!edgePasses(edge, filters, false)) return null;
  if (edge.type === 'flow') return 'accepted';
  return DRAWN_ORDER.find((s) => filters.statuses.has(s) && edge.counts[s] > 0) ?? null;
}

/**
 * The statuses of an edge's relations that the filters show: in the drawing (`list` false) the
 * live ones chosen, in „Liste“ Abgelehnt too where it is chosen (§4.5).
 */
function shownStatuses(filters: NetworkFilters, list: boolean): NetworkStatus[] {
  return NETWORK_STATUS_ORDER.filter((s) => filters.statuses.has(s) && (list || s !== 'rejected'));
}

/**
 * The relations (or in-model flows) an edge carries under the filters: the drawing's „2×“ from two
 * on (`list` false), „Liste“'s „Anzahl“ (`list` true). 0 where the edge does not pass.
 */
export function shownCount(edge: NetworkEdge, filters: NetworkFilters, list: boolean): number {
  if (!edgePasses(edge, filters, list)) return 0;
  if (edge.type === 'flow') return edge.counts.modelled;
  return shownStatuses(filters, list).reduce((sum, s) => sum + edge.counts[s], 0);
}

/** The relations (or in-model flows) a drawn edge carries under the filters: „2×“ from two on. */
export function drawnCount(edge: NetworkEdge, filters: NetworkFilters): number {
  return shownCount(edge, filters, false);
}

// ---------------------------------------------------------------- names and search

/** The names several processes carry: „Bestellfreigabe“ and its archived version. */
export function sharedNames(nodes: Iterable<NetworkNode>): ReadonlySet<string> {
  const seen = new Set<string>();
  const shared = new Set<string>();
  for (const { name } of nodes) (seen.has(name) ? shared : seen).add(name);
  return shared;
}

/** The node's name; where another process has the same one, with its „Kurzname“ (the model key). */
export function nodeName(node: NetworkNode, shared: ReadonlySet<string>): string {
  return shared.has(node.name) ? `${node.name} · ${node.model.key}` : node.name;
}

/** {@link nodeName} with the pool where the model has more than one process. */
export function nodeTitle(node: NetworkNode, shared: ReadonlySet<string>): string {
  const pool = node.poolName && node.poolName !== node.name ? ` · Pool „${node.poolName}“` : '';
  return nodeName(node, shared) + pool;
}

/**
 * German name order; of one name the shorter „Kurzname“ first, as a filed or copied version carries
 * the longer one (`einkauf/archiv/bestellfreigabe-2019`), then by ref.
 */
const byName = (a: NetworkNode, b: NetworkNode) =>
  compareNames(a.name, b.name) ||
  a.model.key.length - b.model.key.length ||
  (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0);

/**
 * How a process's own name fits a search: 0 it is the name, 1 the name starts with it, 2 every
 * word occurs in the name, 3 only something else of the process matches. Folded as `matchesName`.
 */
function nameRank(name: string, query: string): number {
  const [own, asked] = [name, query].map((text) => nameWords(text).join(' ')) as [string, string];
  return own === asked ? 0 : own.startsWith(asked) ? 1 : matchesName(name, query) ? 2 : 3;
}

/**
 * Nodes in German name order ({@link byName}); with a `query` those first whose own name fits it
 * best ({@link nameRank}), so a process's full name finds that process.
 */
export function sortNodes(nodes: readonly NetworkNode[], query = ''): NetworkNode[] {
  return nodes
    .map((node) => ({ node, rank: nameRank(node.name, query) }))
    .sort((a, b) => a.rank - b.rank || byName(a.node, b.node))
    .map(({ node }) => node);
}

export interface SearchHits {
  /** The processes found, the best fit first ({@link sortNodes}): Enter selects the first. */
  processes: NetworkNode[];
  refs: ReadonlySet<string>;
  /** Edges whose message or signal names match: their ends count as hits too. */
  edges: ReadonlySet<string>;
  /** By ref, what matched where the hit's title does not hold it: „Nachricht „Order placed““. */
  reasons: ReadonlyMap<string, string>;
}

/**
 * „Prozess suchen …“ (§4.5): every word of `query` occurs in the process name, the pool name,
 * the model name or the „Kurzname“ (the model key), umlauts and case folded (`matchesName`); a
 * message or signal name of an edge (its keys) finds the edge and both its processes. The own
 * names' matches come first; a hit whose title (`nodeTitle`: its name, its „Kurzname“ where the
 * name is one of `shared`, its pool) lacks a word says what matched.
 */
export function searchNetwork(
  nodes: readonly NetworkNode[],
  edges: readonly NetworkEdge[],
  query: string,
  shared = sharedNames(nodes),
): SearchHits {
  const words = nameWords(query);
  const refs = new Set<string>();
  const edgeHits = new Set<string>();
  const reasons = new Map<string, string>();
  if (words.length === 0) return { processes: [], refs, edges: edgeHits, reasons };
  for (const n of nodes) {
    // what the hit's title (`nodeTitle`) lacks: found in the model's name or its key
    const title = `${nodeName(n, shared)} ${n.poolName ?? ''}`;
    const rest = words.filter((w) => !matchesName(title, w));
    const others = [
      ['Modell', n.model.name],
      ['Kurzname', n.model.key],
    ] as const;
    if (!matchesName(others.map(([, text]) => text ?? '').join(' '), rest.join(' '))) continue;
    refs.add(n.ref);
    if (rest[0] === undefined) continue;
    const holding = (asked: string) => others.find(([, text]) => matchesName(text ?? '', asked));
    const [label, text] = holding(rest.join(' ')) ?? holding(rest[0])!;
    reasons.set(n.ref, `${label} „${text}“`);
  }
  for (const e of edges) {
    if (e.type === 'call' || e.type === 'manual') continue;
    const name = e.keys.find((k) => matchesName(k, query));
    if (name === undefined) continue;
    edgeHits.add(e.key);
    for (const ref of [e.from, e.to]) {
      if (!refs.has(ref)) reasons.set(ref, `${edgeTypeLabel(e.type)} „${name}“`);
      refs.add(ref);
    }
  }
  const known = nodes.filter((n) => refs.has(n.ref));
  return {
    processes: sortNodes(known, query),
    refs: new Set(known.map((n) => n.ref)),
    edges: edgeHits,
    reasons,
  };
}

/**
 * What the panel's overview counts (§4.3): the connections the filters show of all there are in
 * the view (Abgelehnt only in „Liste“ and where it is chosen), and each process's relations on
 * them, `degree` without a filter. Past an overview bound no edge is known: the answer's totals.
 */
export function shownNetwork(net: ProcessNetwork, filters: NetworkFilters, list: boolean) {
  const degrees = new Map<string, number>();
  if (net.tooLarge) {
    for (const n of net.nodes) degrees.set(n.ref, n.degree.in + n.degree.out);
    return { shown: net.size.edges, total: net.size.edges, degrees };
  }
  let shown = 0;
  for (const e of net.edges) {
    const n = shownCount(e, filters, list);
    if (n > 0) shown++;
    for (const ref of [e.from, e.to]) degrees.set(ref, (degrees.get(ref) ?? 0) + n);
  }
  const rejected = list && filters.statuses.has('rejected');
  return { shown, total: net.edges.filter((e) => e.live || rejected).length, degrees };
}
export type ShownNetwork = ReturnType<typeof shownNetwork>;

/** „1 Prozess“, „32 Prozesse“. */
export const processCount = (n: number) => `${formatCount(n)} ${n === 1 ? 'Prozess' : 'Prozesse'}`;

/** „32 Prozesse, 56 Verbindungen“, with a filter „32 Prozesse, 11 von 56 Verbindungen“ (§4.3). */
export function networkCounts(processes: number, { shown, total }: ShownNetwork): string {
  const of = shown < total ? `${formatCount(shown)} von ` : '';
  return `${processCount(processes)}, ${of}${formatCount(total)} ${total === 1 ? 'Verbindung' : 'Verbindungen'}`;
}

/** „Am stärksten verbunden“ (§4.3): the top `n` by their relations shown, ties by name. */
export function mostConnected(
  nodes: readonly NetworkNode[],
  { degrees }: Pick<ShownNetwork, 'degrees'>,
  n = 5,
): NetworkNode[] {
  const degree = (node: NetworkNode) => degrees.get(node.ref) ?? 0;
  return nodes
    .filter((node) => degree(node) > 0)
    .sort((a, b) => degree(b) - degree(a) || byName(a, b))
    .slice(0, n);
}

/** Processes with open ends, the most first, ties by name. */
export function openEndNodes(nodes: readonly NetworkNode[]): NetworkNode[] {
  return nodes
    .filter((n) => n.openEnds.total > 0)
    .sort((a, b) => b.openEnds.total - a.openEnds.total || byName(a, b));
}

// ---------------------------------------------------------------- „Bereich“ (§4.5)

/**
 * The areas „Bereich“ offers, each with its number of processes: the folders of the models'
 * „Kurznamen“ at every level (`einkauf`, `einkauf/archiv`), a folder before its subfolders. One
 * that holds what the folder above it holds, or every process, divides nothing and is left out,
 * but for the one a link has `chosen`; where no folder holds two processes there is nothing to
 * group, so none.
 */
export function areasOf(
  nodes: readonly NetworkNode[],
  chosen?: string,
): (readonly [folder: string, processes: number])[] {
  // '' stands above every top folder: all processes
  const count = new Map([['', nodes.length]]);
  for (const { model } of nodes)
    for (let i = model.key.indexOf('/'); i > 0; i = model.key.indexOf('/', i + 1)) {
      const folder = model.key.slice(0, i);
      count.set(folder, (count.get(folder) ?? 0) + 1);
    }
  const above = (folder: string) => folder.slice(0, Math.max(0, folder.lastIndexOf('/')));
  const areas = [...count].filter(
    ([id, n]) => id !== '' && (id === chosen || n !== count.get(above(id))),
  );
  if (!areas.some(([id, n]) => n > 1 || id === chosen)) return [];
  const order = (folder: string) => folder.replaceAll('/', ' ');
  return areas.sort(([a], [b]) => compareNames(order(a), order(b)));
}

/** What the map's overview counts, lists and draws: the whole network, or an area's part of it. */
export interface OverviewPart {
  /** The area's processes, every process without one. */
  nodes: readonly NetworkNode[];
  /** Their refs; `null` without an area. */
  inside: ReadonlySet<string> | null;
  /** The connections counted and listed: every one that touches the area. */
  touching: ProcessNetwork;
  /** What is drawn: `touching`, or past the overview's cap only the connections inside. */
  network: ProcessNetwork;
  graph: OverviewGraph;
  aboveCap: boolean;
  /** Only the connections inside the area are drawn. */
  inner: boolean;
}

/**
 * The part of the network a folder shows („Bereich“; `''`: the network as it is): its processes,
 * their direct neighbours and every connection that touches it. Past the overview's cap only the
 * connections inside, where there is one; `aboveCap` says that even those are too many.
 */
export function overviewPart(net: ProcessNetwork, folder: string): OverviewPart {
  const drawn = (network: ProcessNetwork, inner: boolean) => {
    const graph = overviewGraph(network);
    return { network, graph, aboveCap: aboveOverviewCap(graph), inner };
  };
  if (folder === '') return { nodes: net.nodes, inside: null, touching: net, ...drawn(net, false) };
  const nodes = net.nodes.filter((n) => n.model.key.startsWith(`${folder}/`));
  const inside = new Set(nodes.map((n) => n.ref));
  const cut = (ends: 'some' | 'every'): ProcessNetwork => {
    const edges = net.edges.filter((e) => [e.from, e.to][ends]((ref) => inside.has(ref)));
    const refs = new Set(inside);
    // a connection without a live relation is no line: it brings no neighbour into the drawing
    for (const e of edges) if (e.live) refs.add(e.from).add(e.to);
    return {
      ...net,
      // the drawing's identity and its layout's key in the cache
      graphKey: `${net.graphKey}/${ends}/${folder}`,
      nodes: net.nodes.filter((n) => refs.has(n.ref)),
      edges,
    };
  };
  const touching = cut('some');
  const all = drawn(touching, false);
  const inner = all.aboveCap ? drawn(cut('every'), true) : all;
  const usable = !inner.aboveCap && inner.graph.edges.length > 0;
  return { nodes, inside, touching, ...(usable ? inner : all) };
}

/**
 * Under „Bereich“ beside the area's drawing: what it leaves out and what is pale, `''` where there
 * is nothing to say. Of the pale neighbours it counts those the `filters` leave without a line. The
 * search's `hits` and the chosen step's processes (`step`, those on the map) are counted where not
 * all of them are on it (`onDrawing`). Hits stay lit, and with a process of the step there the step
 * dims, which „Schritt“ explains, so „Blass“ is not said then.
 */
export function areaNote(
  { nodes, inside, network, graph, inner }: OverviewPart,
  hits: ReadonlySet<string>,
  step: readonly string[],
  onDrawing: (ref: string) => boolean,
  filters: NetworkFilters,
): string {
  const outward = nodes.filter((n) => n.connected && !graph.nodes.includes(n.ref)).length;
  const pale = step.some(onDrawing)
    ? []
    : network.nodes.filter((n) => !inside?.has(n.ref) && !hits.has(n.ref));
  const bare = pale.filter(
    ({ ref }) =>
      !network.edges.some((e) => (e.from === ref || e.to === ref) && edgePasses(e, filters, false)),
  ).length;
  const share = (refs: readonly string[], one: string, many: string) => {
    const on = refs.filter(onDrawing).length;
    if (on === refs.length) return [];
    return on === 0
      ? [`Kein ${one} steht in dieser Zeichnung.`]
      : [
          `${formatCount(on)} von ${formatCount(refs.length)} ${many} ${on === 1 ? 'steht' : 'stehen'} in dieser Zeichnung.`,
        ];
  };
  return [
    ...(inner
      ? [
          'Gezeichnet sind nur die Verbindungen innerhalb des Bereichs; mit allen wäre die Zeichnung zu groß.',
          ...(outward > 0
            ? [
                `${processCount(outward)} nur mit Verbindungen nach außen ${outward === 1 ? 'fehlt' : 'fehlen'}.`,
              ]
            : []),
          '„Liste“ zeigt alle.',
        ]
      : []),
    ...(pale.length > 0
      ? [
          `Blass: ${processCount(pale.length)} außerhalb, direkt verbunden${bare > 0 ? `, davon ${formatCount(bare)} nur über ausgeblendete Verbindungen` : ''}.`,
        ]
      : []),
    ...share([...hits], 'Treffer', 'Treffern'),
    ...share(step, 'Prozess des Schritts', 'Prozessen des Schritts'),
  ].join(' ');
}

// ---------------------------------------------------------------- texts

const NUMBER = new Intl.NumberFormat('de-DE');

/** `5200` → „5.200“. */
export function formatCount(n: number): string {
  return NUMBER.format(n);
}

/** Singular and plural of an edge type, as the edge's summary line counts its relations. */
const TYPE_NOUNS: Record<NetworkEdgeType, [string, string]> = {
  call: ['Aufruf', 'Aufrufe'],
  message: ['Nachricht', 'Nachrichten'],
  signal: ['Signal', 'Signale'],
  trigger: ['Auslöser', 'Auslöser'],
  manual: ['manuelle Relation', 'manuelle Relationen'],
  flow: ['Nachrichtenfluss im Modell', 'Nachrichtenflüsse im Modell'],
};

/** Every relation of an edge, or its in-model flows. */
export function edgeTotal(edge: NetworkEdge): number {
  const c = edge.counts;
  return edge.type === 'flow' ? c.modelled : c.accepted + c.proposed + c.held + c.rejected;
}

/** „2 Nachrichten“: what an edge carries. */
export function edgeNoun(edge: NetworkEdge): string {
  const n = edgeTotal(edge);
  const [one, many] = TYPE_NOUNS[edge.type];
  return `${n} ${n === 1 ? one : many}`;
}

/** „2 Nachrichten von „Parcel shipping“ an „Rechnungsstellung““ (§4.3). */
export function edgeSummary(edge: NetworkEdge, nameOf: (ref: string) => string): string {
  return `${edgeNoun(edge)} von „${nameOf(edge.from)}“ an „${nameOf(edge.to)}“`;
}

/**
 * The status column (§4.6): „Vorgeschlagen“, or the counts „1 angenommen · 2 vorgeschlagen“; with
 * `shown` only the statuses the filters show there (so no rejected relation while Abgelehnt is
 * off), as „Anzahl“ ({@link shownCount}) counts them.
 */
export function edgeStatusText(
  edge: NetworkEdge,
  shown?: { filters: NetworkFilters; list: boolean },
): string {
  if (edge.type === 'flow') return 'modelliert';
  const statuses = shown ? shownStatuses(shown.filters, shown.list) : NETWORK_STATUS_ORDER;
  const present = statuses.filter((s) => edge.counts[s] > 0);
  const only = present[0];
  if (present.length === 1 && only && edge.counts[only] === 1) {
    return RELATION_STATUSES[only].label;
  }
  return present
    .map((s) => `${edge.counts[s]} ${RELATION_STATUSES[s].label.toLowerCase()}`)
    .join(' · ');
}

/** „Shipment dispatched → Lieferung versendet“: a member's element labels, never ids (P2). */
export function memberLine(member: Pick<NetworkMember, 'fromLabel' | 'toLabel'>): string {
  return `${member.fromLabel ?? '–'} → ${member.toLabel ?? '–'}`;
}

const NO_USAGE: NameUsage = new Map();

/**
 * A member's flag line, „Allgemeiner Name“ or `''` (§4.3, decision 26 (6)): `genericFlags` of
 * the bulk accept over the member's element labels and, where the edge has one message or signal
 * name, that name (with several the browser cannot tell which member carries which, so only the
 * labels count, as the bulk accept falls back to the sending label). „n senden, m empfangen“ needs
 * every head fact's names (`nameUsage`), which the map does not load: it stays in the review.
 */
export function memberFlagLine(
  edge: Pick<NetworkEdge, 'type' | 'keys' | 'keyCount'>,
  member: Pick<NetworkMember, 'fromLabel' | 'toLabel'>,
): string {
  if (edge.type === 'flow') return '';
  const name = edge.keyCount === 1 ? edge.keys[0] : undefined;
  const attrs =
    name === undefined
      ? {}
      : edge.type === 'message'
        ? { messageName: name }
        : edge.type === 'signal'
          ? { signalName: name }
          : {};
  const labels: Record<string, string | null> = { from: member.fromLabel, to: member.toLabel };
  return flagLine(
    genericFlags(
      { type: edge.type, from: 'from', to: 'to', attrs },
      (ref) => labels[ref] ?? null,
      NO_USAGE,
    ),
  );
}

/** An edge's flag: one of its listed members is flagged, or its in-model flow's one name. */
export function edgeIsGeneric(edge: NetworkEdge): boolean {
  if (edge.type === 'flow') return edge.keyCount === 1 && edge.keys.some((k) => isGenericName(k));
  return edge.relations.some((m) => memberFlagLine(edge, m) !== '');
}

export const GENERIC_FLAG = 'Allgemeiner Name';

/**
 * The list's second line (§4.6): the first members' labels, „+n“ for the rest; with `shown` only
 * the members whose status the filters show in „Liste“, as „Anzahl“ counts them.
 */
export function memberPreview(edge: NetworkEdge, shown?: NetworkFilters, first = 2): string {
  if (edge.type === 'flow') return edge.keys.join(', ');
  const statuses = new Set(shown ? shownStatuses(shown, true) : NETWORK_STATUS_ORDER);
  const members = edge.relations.filter((m) => statuses.has(m.status));
  const total = shown
    ? shownCount(edge, shown, true)
    : (edge.relationCount ?? edge.relations.length);
  const lines = members.slice(0, first).map(memberLine);
  const rest = total - lines.length;
  return [...lines, ...(rest > 0 ? [`+${rest}`] : [])].join(' · ');
}

// ---------------------------------------------------------------- the list

/**
 * The list's rows (§4.6) in German order of the „Von“ process, then type, then „Nach“: the
 * edges that pass the filters (Abgelehnt included when chosen), and when `touching` is given
 * only those with an end in it or a name the search found.
 */
export function listRows(
  edges: readonly NetworkEdge[],
  filters: NetworkFilters,
  nameOf: (ref: string) => string,
  touching?: { refs: ReadonlySet<string>; edges: ReadonlySet<string> },
): NetworkEdge[] {
  const typeRank = new Map(EDGE_TYPE_ORDER.map((t, i) => [t, i]));
  return edges
    .filter((e) => edgePasses(e, filters, true))
    .filter(
      (e) =>
        touching === undefined ||
        touching.edges.has(e.key) ||
        touching.refs.has(e.from) ||
        touching.refs.has(e.to),
    )
    .sort(
      (a, b) =>
        compareNames(nameOf(a.from), nameOf(b.from)) ||
        (typeRank.get(a.type) ?? 0) - (typeRank.get(b.type) ?? 0) ||
        compareNames(nameOf(a.to), nameOf(b.to)) ||
        (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
    );
}

/** Every status, Abgelehnt too, and every type. */
export const NO_FILTERS: NetworkFilters = {
  statuses: new Set(NETWORK_STATUS_ORDER),
  types: new Set(EDGE_TYPE_ORDER),
};

/**
 * Said for an empty „Liste“: „Keine Verbindung passt zur Suche, zum Bereich, zum Schritt und zu den
 * Filtern.“, each named only where it has a part in it, the filters where they took a row the
 * others leave.
 */
export function nothingFits(by: {
  search: boolean;
  area: boolean;
  step: boolean;
  filters: boolean;
}): string {
  const parts = [
    ...(by.search ? ['zur Suche'] : []),
    ...(by.area ? ['zum Bereich'] : []),
    ...(by.step ? ['zum Schritt'] : []),
    ...(by.filters || !(by.search || by.area || by.step) ? ['zu den Filtern'] : []),
  ];
  return `Keine Verbindung passt ${parts.join(', ').replace(/, (?!.*, )/, ' und ')}.`;
}

// ---------------------------------------------------------------- impact and paths (§4.8)

/**
 * Neighbours the process view lists beside „Liste“, both ways together, before „und n weitere“:
 * with the shell, a full page of 40 rows, „Weitere anzeigen“, „Prozesse ohne Verbindung“, the way
 * back, „Im Modell öffnen“ and the three questions of §4.8 it stays within UX9's 60 controls
 * (M5 §4.6, §9 "S5 as delivered" D10). Beside the drawing the lists are whole.
 */
export const NEIGHBOURS_SHOWN_LIST = 5;

/**
 * How many of `outgoing` and `incoming` neighbours the lists show within `cap`: each way keeps
 * its share while the other has rows (incoming half of `cap`, rounded down; outgoing the rest)
 * and leaves what it does not need to the other way.
 */
export function neighboursShown(
  outgoing: number,
  incoming: number,
  cap: number,
): { outgoing: number; incoming: number } {
  const out = Math.min(outgoing, cap - Math.min(incoming, Math.floor(cap / 2)));
  return { outgoing: out, incoming: Math.min(incoming, cap - out) };
}

/** The panel's key of an analysis of `ref`: its button in the process view takes the focus back. */
export const analysisKey = (kind: ImpactDirection | 'paths', ref: string) => `${kind}@${ref}`;

/** „gilt“ and „nur über offene Relationen“ (§3.2): never „geprüft“. */
export const CERTAINTY_LABEL = { holds: 'gilt', open: 'nur über offene Relationen' } as const;

/** The process view's questions and the frame of their answers (§4.3, §4.8). */
export const ANALYSIS_TEXTS = {
  dependents: 'Was betrifft eine Änderung?',
  dependencies: 'Wovon hängt der Prozess ab?',
  paths: 'Weg suchen',
  to: 'Nach …',
  /** „Weg suchen“'s commit: the arrow keys only move the choice in „Nach …“. */
  go: 'Wege zeigen',
  include: 'Nur über geltende Relationen',
  pending: 'Wird berechnet …',
  failed: 'Das Ergebnis konnte nicht geladen werden',
} as const;

/**
 * What „Status“ and „Art“ take off the drawing while the panel shows it: `lines` connections of an
 * impact or of paths, or the `edge` the panel is on. A phone has both only in „Liste“ (§4.7).
 */
export function hiddenText(lines: number, edge: boolean, wide: boolean): string {
  const filters = wide ? 'die Filter' : 'die Filter der Ansicht „Liste“';
  const what = edge
    ? 'diese Verbindung'
    : `${formatCount(lines)} ${lines === 1 ? 'Verbindung' : 'Verbindungen'} dazu`;
  return `In der Zeichnung blenden ${filters} ${what} aus.`;
}

/** The impact's heading (§4.8): „Ändert sich „Kreditprüfung“, betrifft das:“. */
export function impactTitle(direction: ImpactDirection, name: string): string {
  return direction === 'dependents'
    ? `Ändert sich „${name}“, betrifft das:`
    : `„${name}“ hängt ab von:`;
}

/** The paths' heading: „Von „Order handling“ nach „Rechnungsstellung““. */
export const pathsTitle = (from: string, to: string) => `Von „${from}“ nach „${to}“`;

/**
 * The edge of the network an impact entry was reached over (§3.2): `via.from` and the entry,
 * joined by `via.type` against its arrow for a call of `dependents` (callee ⇒ caller) and along
 * it for `dependencies`, the other way round for every other type. A lookup in the answer the
 * browser holds, for the row's name of the message or signal and its generic-name flag.
 */
export function viaEdgeKey(
  direction: ImpactDirection,
  entry: Pick<ImpactEntry, 'ref' | 'via'>,
): string {
  const against = (entry.via.type === 'call') === (direction === 'dependents');
  const [from, to] = against ? [entry.ref, entry.via.from] : [entry.via.from, entry.ref];
  return `${entry.via.type}|${from}|${to}`;
}
