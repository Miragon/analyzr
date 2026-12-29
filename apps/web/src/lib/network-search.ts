import type { ImpactDirection, NetworkEdgeType, NetworkStatus, ProcessInfo } from '@analyzr/client';

import { MAX_IMPACT_DEPTH, MAX_PATH_HOPS } from './limits';
import { stripTrailingSlashes } from './refs';
import { parseShown } from './relation-filters';

/**
 * The process network map's URL state (M5 §3.4), without the page's code:
 * the route's `validateSearch` and the links into the map read it, so it
 * stays in the entry chunk while the page loads lazily.
 */

/**
 * The map's state, all of it in the URL (M5 §3.4: a view is a link). Filter
 * changes navigate with `replace: true`, but for `area` from the whole network
 * and back to it, which change what is drawn.
 */
export interface NetworkSearch {
  /**
   * „Netz | Liste“: `list` the table „Verbindungen“, `net` the drawing.
   * Without it a window from 1024 px draws and a phone lists (M5 §4.7).
   */
  view?: 'list' | 'net';
  /** The selected process (its ref). */
  process?: string;
  /** The selected edge (`type|from|to`). */
  edge?: string;
  /** „Prozess suchen …“. */
  q?: string;
  /** „Art“: a comma list in the order of `EDGE_TYPES`; without it every type. */
  types?: string;
  /** „Status“: a comma list; without it every status but Abgelehnt (Q1). */
  status?: string;
  /** „Prozesse ohne Verbindung zeigen“. */
  unconnected?: 1;
  /** The focus view of `process` („Nur Umfeld zeigen“). */
  focus?: 1;
  /** The list's rows after „Weitere anzeigen“, a multiple of `RELATION_PAGE`. */
  shown?: number;
  /**
   * An analysis of `process` (M5 §4.8), one at a time: „Was betrifft eine Änderung?“
   * (`dependents`) or „Wovon hängt der Prozess ab?“ (`dependencies`).
   */
  impact?: ImpactDirection;
  /** The impact's depth, 1 to 10; without it 3 (Q7, decision 49). */
  depth?: number;
  /** „Weg suchen“: the target's ref, a path from `process` to it. */
  to?: string;
  /** The path search's largest hop count, 1 to 10; without it 6. */
  maxHops?: number;
  /** „Nur über geltende Relationen“: the analysis over „gilt“ only; without it open ones too. */
  include?: 'accepted';
  /**
   * „Schritt“ (M5 §4.5, S6): the element id of a live step of the chain `main`; the map marks the
   * processes placed on it or on one of its sub-steps. The page drops it when the chain answers
   * 404 or the step is not live in it.
   */
  step?: string;
  /**
   * Opened from the step view („Im Prozessnetz zeigen“, M5 §4.2): the crumb leads back to the
   * step view of `step`. It belongs to `step` and goes with it.
   */
  from?: 'step';
  /**
   * „Bereich“ (M5 §4.5): a folder of the models' „Kurznamen“ (`finanzen/mahnwesen`), whose
   * processes the map draws with their direct neighbours. The page drops one no model lies in.
   */
  area?: string;
}

/** The analysis's parameters: they belong to `process` and go with it. */
export const ANALYSIS_KEYS = ['impact', 'depth', 'to', 'maxHops', 'include'] as const;

/** „Art“'s values: the relation types, then „Im Modell“. */
export const EDGE_TYPES: readonly NetworkEdgeType[] = [
  'call',
  'message',
  'signal',
  'trigger',
  'manual',
  'flow',
];
/** „Status“'s values. */
export const EDGE_STATUSES: readonly NetworkStatus[] = ['accepted', 'proposed', 'held', 'rejected'];

/** A comma list's known values in `order`, `undefined` when none is known. */
function list<T extends string>(value: unknown, order: readonly T[]): string | undefined {
  if (typeof value !== 'string') return undefined;
  const given = new Set(value.split(','));
  const known = order.filter((v) => given.has(v));
  return known.length > 0 ? known.join(',') : undefined;
}

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value : undefined;
const flag = (value: unknown): boolean => value === 1 || value === '1' || value === true;
/** An integer from 1 to `max` (a number, or its digits as the URL gives them), else `undefined`. */
function upTo(value: unknown, max: number): number | undefined {
  const n =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && /^\d+$/.test(value)
        ? Number(value)
        : Number.NaN;
  return Number.isInteger(n) && n >= 1 && n <= max ? n : undefined;
}

export function parseNetworkSearch(search: Record<string, unknown>): NetworkSearch {
  const out: NetworkSearch = {};
  if (search['view'] === 'list' || search['view'] === 'net') out.view = search['view'];
  const process = text(search['process']);
  if (process !== undefined) out.process = process;
  const edge = text(search['edge']);
  if (edge !== undefined) out.edge = edge;
  const q = text(search['q']);
  if (q !== undefined) out.q = q;
  const types = list(search['types'], EDGE_TYPES);
  if (types !== undefined) out.types = types;
  const status = list(search['status'], EDGE_STATUSES);
  if (status !== undefined) out.status = status;
  if (flag(search['unconnected'])) out.unconnected = 1;
  // the focus view needs its process
  if (flag(search['focus']) && process !== undefined) out.focus = 1;
  const shown = parseShown(search['shown']);
  if (shown !== undefined) out.shown = shown;
  // the step view's way back belongs to the step
  const step = text(search['step']);
  if (step !== undefined) {
    out.step = step;
    if (search['from'] === 'step') out.from = 'step';
  }
  // as „Bereich“ shows it too, with its slash (`finanzen/`)
  const area = stripTrailingSlashes(text(search['area']) ?? '');
  if (area !== '') out.area = area;
  // the analysis belongs to the selected process: one at a time, impact before a path
  if (process === undefined) return out;
  const impact = search['impact'];
  const to = text(search['to']);
  if (impact === 'dependents' || impact === 'dependencies') {
    out.impact = impact;
    const depth = upTo(search['depth'], MAX_IMPACT_DEPTH);
    if (depth !== undefined) out.depth = depth;
  } else if (to !== undefined && to !== process) {
    out.to = to;
    const maxHops = upTo(search['maxHops'], MAX_PATH_HOPS);
    if (maxHops !== undefined) out.maxHops = maxHops;
  } else return out;
  if (search['include'] === 'accepted') out.include = 'accepted';
  return out;
}

/**
 * The map's state a screen opened from the map keeps for the way back (`from=network&map=…`,
 * M5 §4.2): every parameter of the map but `process`, which such a link carries itself. In the
 * URL it is one JSON parameter, as the router writes objects.
 */
export type MapState = Omit<NetworkSearch, 'process'>;

/** The map's state for a link out of the map; `undefined` when the map has none but `process`. */
export function mapStateOf(search: NetworkSearch): MapState | undefined {
  const { process: _, ...rest } = search;
  return Object.keys(rest).length > 0 ? rest : undefined;
}

/**
 * `map=` of a screen opened from the map, checked as the map checks its own URL; `process` is the
 * link's own (the focus view needs it). `undefined` for anything else.
 */
export function parseMapState(value: unknown, process: string | undefined): MapState | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const { process: _, ...state } = parseNetworkSearch({
    ...(value as Record<string, unknown>),
    process,
  });
  return Object.keys(state).length > 0 ? state : undefined;
}

/** The way back to the map: its state as it was, the link's process selected. */
export function backToMap(origin: { process?: string | undefined; map?: MapState | undefined }) {
  return {
    ...origin.map,
    ...(origin.process ? { process: origin.process } : {}),
  } satisfies NetworkSearch;
}

/**
 * What a link out of the map carries (M5 §4.2): `from=network`, the process the way back selects
 * and the rest of the map's state.
 */
export interface MapOrigin {
  from: 'network';
  process: string;
  map?: MapState;
}

/** Where „Im Prozessnetz zeigen“ leads (M5 §4.2): a process, or the search for a model's processes. */
export type NetworkTarget = { process: string } | { q: string };

/**
 * The map's target for a model (the model view, the review screen): the process `processId`
 * names, else the model's one process, else the search for its key („Kurzname“), which finds
 * every process of the model. `null` for a model without a process.
 */
export function networkTargetOf(
  modelKey: string,
  processes: readonly Pick<ProcessInfo, 'ref' | 'processId'>[] | undefined,
  processId?: string | null,
): NetworkTarget | null {
  const list = processes ?? [];
  const own = processId ? list.find((p) => p.processId === processId) : undefined;
  if (own) return { process: own.ref };
  const only = list.length === 1 ? list[0] : undefined;
  if (only) return { process: only.ref };
  return list.length > 1 ? { q: modelKey } : null;
}
