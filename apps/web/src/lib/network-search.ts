import type { NetworkEdgeType, NetworkStatus, ProcessInfo } from '@analyzr/client';

import { parseShown } from './relation-filters';

/**
 * The process network map's URL state (M5 §3.4), without the page's code:
 * the route's `validateSearch` and the links into the map read it, so it
 * stays in the entry chunk while the page loads lazily.
 */

/**
 * The map's state, all of it in the URL (M5 §3.4: a view is a link). Filter
 * changes navigate with `replace: true`.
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
}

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
  return out;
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
