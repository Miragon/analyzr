import {
  getProcessNetwork,
  type NetworkEdge,
  type NetworkEdgeType,
  type NetworkMember,
  type NetworkNode,
  type NetworkReadTooLarge,
  type NetworkStatus,
  type ProcessNetwork,
} from '@analyzr/client';
import { compareNames } from '@analyzr/contracts/network-layout';
import { queryOptions } from '@tanstack/react-query';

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

/** A network answer and its ETag, which the next request sends as `If-None-Match`. */
export interface NetworkResult {
  etag: string | null;
  answer: NetworkAnswer;
}

/** Past a read bound (5,000 models or 50,000 relations): totals only, nothing projected (§2.7). */
export function isReadTooLarge(answer: NetworkAnswer): answer is NetworkReadTooLarge {
  return !('nodes' in answer);
}

/**
 * The network (`focus` unset) or a process's neighbourhood (`?focus=`), cached by its ETag
 * (`"s<seq>-n<version>"`, §2.8): every refetch sends the last tag, and a 304 keeps the answer
 * the cache holds, so an unchanged project costs the server only its policy check and the
 * project row. Under the project's key, so every write's invalidation asks again.
 */
export const networkQuery = (project: string, focus: string | null) =>
  queryOptions({
    queryKey: [...keys.project(project), 'network', focus ?? ''] as const,
    queryFn: async ({ client, queryKey, signal }): Promise<NetworkResult> => {
      const cached = client.getQueryData<NetworkResult>(queryKey);
      const call = getProcessNetwork({
        client: api,
        path: { project },
        ...(focus === null ? {} : { query: { focus } }),
        ...(cached?.etag ? { headers: { 'if-none-match': cached.etag } } : {}),
        signal,
      });
      // a 304 is no answer of the generated client's: keep the cached one
      const peek = await call.then(
        (result) => result,
        () => null,
      );
      if (peek?.response?.status === 304 && cached) return cached;
      const { data, response } = await unwrapWithResponse(call);
      return { etag: response.headers.get('etag'), answer: data };
    },
  });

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

/** The node's name with its pool where the model has more than one process. */
export function nodeTitle(node: Pick<NetworkNode, 'name' | 'poolName'>): string {
  return node.poolName && node.poolName !== node.name
    ? `${node.name} · Pool „${node.poolName}“`
    : node.name;
}

const byName = (a: NetworkNode, b: NetworkNode) =>
  compareNames(a.name, b.name) || (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0);

/** Nodes in German name order ({@link compareNames}), ties by ref. */
export function sortNodes(nodes: readonly NetworkNode[]): NetworkNode[] {
  return [...nodes].sort(byName);
}

export interface SearchHits {
  /** The processes found, in German name order: Enter selects the first. */
  processes: NetworkNode[];
  refs: ReadonlySet<string>;
  /** Edges whose message or signal names match: their ends count as hits too. */
  edges: ReadonlySet<string>;
}

/**
 * „Prozess suchen …“ (§4.5): every word of `query` occurs in the process name, the pool name,
 * the model name or the „Kurzname“ (the model key), umlauts and case folded (`matchesName`); a
 * message or signal name of an edge (its keys) finds the edge and both its processes.
 */
export function searchNetwork(
  nodes: readonly NetworkNode[],
  edges: readonly NetworkEdge[],
  query: string,
): SearchHits {
  if (nameWords(query).length === 0) return { processes: [], refs: new Set(), edges: new Set() };
  const matches = (text: string) => matchesName(text, query);
  const refs = new Set<string>();
  for (const n of nodes) {
    if (matches([n.name, n.poolName ?? '', n.model.name ?? '', n.model.key].join(' '))) {
      refs.add(n.ref);
    }
  }
  const edgeHits = new Set<string>();
  for (const e of edges) {
    if (e.type === 'call' || e.type === 'manual') continue;
    if (e.keys.some((k) => matches(k))) {
      edgeHits.add(e.key);
      refs.add(e.from);
      refs.add(e.to);
    }
  }
  const known = nodes.filter((n) => refs.has(n.ref));
  return { processes: sortNodes(known), refs: new Set(known.map((n) => n.ref)), edges: edgeHits };
}

/** „Am stärksten verbunden“ (§4.3): the top `n` by degree (in plus out), ties by name. */
export function mostConnected(nodes: readonly NetworkNode[], n = 5): NetworkNode[] {
  return [...nodes]
    .filter((node) => node.degree.in + node.degree.out > 0)
    .sort((a, b) => b.degree.in + b.degree.out - (a.degree.in + a.degree.out) || byName(a, b))
    .slice(0, n);
}

/** Processes with open ends, the most first, ties by name. */
export function openEndNodes(nodes: readonly NetworkNode[]): NetworkNode[] {
  return nodes
    .filter((n) => n.openEnds.total > 0)
    .sort((a, b) => b.openEnds.total - a.openEnds.total || byName(a, b));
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

/** „2 Nachrichten von „Parcel shipping“ an „Rechnungsstellung““ (§4.3). */
export function edgeSummary(edge: NetworkEdge, nameOf: (ref: string) => string): string {
  const n = edgeTotal(edge);
  const [one, many] = TYPE_NOUNS[edge.type];
  return `${n} ${n === 1 ? one : many} von „${nameOf(edge.from)}“ an „${nameOf(edge.to)}“`;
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
 * labels count, as the bulk accept falls back to the sending label). „in n Prozessen“ needs every
 * head fact's names (`nameUsage`), which the map does not load: it stays in the review.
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
