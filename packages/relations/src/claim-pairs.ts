// The pairs a claim names (owner decision 36, „Kappen, Rest als Befund“): of
// a model's candidates of an assigned basis, at most as many as fit in the
// claim's byte bound, shared out fairly over the model's endpoints, the best
// of each first; the rest is named by one finding `claim-bound` per model.
// The server's claim and its counts of pairs to judge read it, and so does
// eval:descriptive's claim estimate, each with the bytes its own rendering of
// the claim input gives.
import { parseRef, type Finding, type Ref } from '@analyzr/contracts';

import { compareStrings } from './order.ts';

/** What one more pair adds to a claim input ({@link claimPairQuota}). */
export interface PairCost {
  /** Its bytes: the candidate tuple, and the entries in `adds` the input does not list yet. */
  bytes: number;
  /**
   * The keys of the entries it adds the first time (a partner endpoint, its
   * process), which later pairs then add no more.
   */
  adds: readonly string[];
}

/** What {@link claimPairQuota} keeps and leaves out. */
export interface ClaimPairQuota<T> {
  /** The pairs within the bound, in the given order. */
  within: T[];
  /** The pairs beyond it, in the given order. */
  beyond: T[];
  /** What the pairs within take ({@link PairCost}). */
  bytes: number;
}

/** The endpoint of `modelKey` whose quota a pair takes: its end in the model, its `from` where both are. */
export function quotaEndpoint(pair: { from: string; to: string }, modelKey: string): string {
  return parseRef(pair.from).modelKey === modelKey ? pair.from : pair.to;
}

/**
 * The pairs of `modelKey` a claim names (owner decision 36, „Kappen, Rest als
 * Befund“): `candidates` (the model's pairs of an assigned basis, best first)
 * round by round, each endpoint of the model ({@link quotaEndpoint}, by ref)
 * taking its next best, as long as the bytes stay within `budget`; the first
 * pair that would exceed it ends the quota, so every endpoint keeps a prefix
 * of its own pairs and two endpoints' counts differ by at most one while
 * both have pairs left. `cost` gives a pair's bytes given the entries kept
 * pairs added already (`seen`); the quota adds a kept pair's `adds` to it.
 */
export function claimPairQuota<T extends { from: string; to: string }>(
  candidates: readonly T[],
  modelKey: string,
  cost: (pair: T, seen: ReadonlySet<string>) => PairCost,
  budget: number,
): ClaimPairQuota<T> {
  const byEndpoint = new Map<string, T[]>();
  for (const c of candidates) {
    const own = quotaEndpoint(c, modelKey);
    const list = byEndpoint.get(own);
    if (list === undefined) byEndpoint.set(own, [c]);
    else list.push(c);
  }
  let queues = [...byEndpoint].sort(([a], [b]) => compareStrings(a, b)).map(([, list]) => list);
  const seen = new Set<string>();
  const kept = new Set<T>();
  let bytes = 0;
  let full = false;
  for (let round = 0; queues.length > 0 && !full; round++) {
    for (const list of queues) {
      const next = list[round];
      if (next === undefined) continue;
      const { bytes: more, adds } = cost(next, seen);
      if (bytes + more > budget) {
        full = true;
        break;
      }
      bytes += more;
      for (const key of adds) seen.add(key);
      kept.add(next);
    }
    queues = queues.filter((list) => list.length > round + 1);
  }
  if (kept.size === candidates.length) return { within: [...candidates], beyond: [], bytes };
  const within: T[] = [];
  const beyond: T[] = [];
  for (const c of candidates) (kept.has(c) ? within : beyond).push(c);
  return { within, beyond, bytes };
}

/** A count in German notation, thousands grouped by „.“ (no ICU: the same text everywhere). */
function germanCount(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/**
 * The finding `claim-bound` of a model whose claim leaves pairs out
 * ({@link claimPairQuota}; `null` when it leaves none): refs the model's
 * endpoints with pairs beyond the bound ({@link quotaEndpoint}), sorted;
 * the German detail says how many of the model's pairs a claim names and
 * how many it leaves out.
 */
export function claimBoundFinding(
  quota: Pick<ClaimPairQuota<{ from: string; to: string }>, 'within' | 'beyond'>,
  modelKey: string,
  budget: number,
): Finding | null {
  if (quota.beyond.length === 0) return null;
  const refs = [...new Set(quota.beyond.map((p) => quotaEndpoint(p, modelKey)))].sort(
    compareStrings,
  ) as Ref[];
  const named = quota.within.length;
  const left = quota.beyond.length;
  return {
    kind: 'claim-bound',
    refs,
    detail:
      `Die Analyse dieses Modells nennt dem Agenten ${germanCount(named)} von ` +
      `${germanCount(named + left)} möglichen Paaren, so viele, wie in ${germanCount(budget)} Bytes ` +
      `passen, je Element die besten zuerst; ${germanCount(left)} ${left === 1 ? 'mögliches Paar' : 'mögliche Paare'} ` +
      `an ${germanCount(refs.length)} ${refs.length === 1 ? 'Element' : 'Elementen'} nennt sie nicht. ` +
      'Was davon auch die Analyse des anderen Modells nicht nennt, prüft kein Agent; welche ' +
      'zusammengehören, entscheidet ein Mensch.',
  };
}
