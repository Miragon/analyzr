// The pairs a claim names (owner decision 36, „Kappen, Rest als Befund“, and
// the owner's „Zusätzlich ~500 Paare“ of 2026-12-09): of a model's candidates
// of an assigned basis, at most as many as one submission can answer and as
// fit in the claim's byte bound, shared out fairly over the model's
// endpoints, the best of each first; the rest is named by one finding
// `claim-bound` per model.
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

/** The bounds of {@link claimPairQuota}: the pairs it keeps at most, and the bytes they may take. */
export interface ClaimPairBudget {
  /** Pairs at most (the server's `CLAIM_PAIRS`). */
  pairs: number;
  /** Bytes at most ({@link PairCost}; the server's `CLAIM_PAIR_BYTES`). */
  bytes: number;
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
 * round by round, each endpoint of the model ({@link quotaEndpoint}) taking
 * its next best, as long as the pairs and their bytes stay within `budget`;
 * the first pair that would exceed either ends the quota, so every endpoint
 * keeps a prefix of
 * its own pairs and two endpoints' counts differ by at most one while both
 * have pairs left. Within a round the endpoints take their turns in the
 * order of the pairs they take, as `candidates` ranks them (score
 * descending, then type, `from` and `to`), so a round the bound ends keeps
 * its best pairs, not those of the endpoints first by ref. `cost` gives a
 * pair's bytes given the entries kept pairs added already (`seen`); the
 * quota adds a kept pair's `adds` to it.
 */
export function claimPairQuota<T extends { from: string; to: string }>(
  candidates: readonly T[],
  modelKey: string,
  cost: (pair: T, seen: ReadonlySet<string>) => PairCost,
  budget: ClaimPairBudget,
): ClaimPairQuota<T> {
  // Each endpoint's pairs with their rank in `candidates`, best first.
  const byEndpoint = new Map<string, Array<{ pair: T; rank: number }>>();
  for (const [rank, pair] of candidates.entries()) {
    const own = quotaEndpoint(pair, modelKey);
    const list = byEndpoint.get(own);
    if (list === undefined) byEndpoint.set(own, [{ pair, rank }]);
    else list.push({ pair, rank });
  }
  let queues = [...byEndpoint.values()];
  const seen = new Set<string>();
  const kept = new Set<T>();
  let bytes = 0;
  let full = false;
  for (let round = 0; queues.length > 0 && !full; round++) {
    // Every queue has a pair this round; they take their turns by its rank.
    const turns = queues
      .map((list) => list[round] as { pair: T; rank: number })
      .sort((a, b) => a.rank - b.rank);
    for (const { pair } of turns) {
      if (kept.size === budget.pairs) {
        full = true;
        break;
      }
      const { bytes: more, adds } = cost(pair, seen);
      if (bytes + more > budget.bytes) {
        full = true;
        break;
      }
      bytes += more;
      for (const key of adds) seen.add(key);
      kept.add(pair);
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
 * the German detail says how many of the model's pairs a claim names, by
 * which bounds, and how many it leaves out.
 */
export function claimBoundFinding(
  quota: Pick<ClaimPairQuota<{ from: string; to: string }>, 'within' | 'beyond'>,
  modelKey: string,
  budget: ClaimPairBudget,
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
      `${germanCount(named + left)} möglichen Paaren, höchstens ${germanCount(budget.pairs)} und ` +
      `so viele, wie in ${germanCount(budget.bytes)} Bytes passen, je Element die besten zuerst; ${germanCount(left)} ${left === 1 ? 'mögliches Paar' : 'mögliche Paare'} ` +
      `an ${germanCount(refs.length)} ${refs.length === 1 ? 'Element' : 'Elementen'} nennt sie nicht. ` +
      'Was davon auch die Analyse des anderen Modells nicht nennt, prüft kein Agent; welche ' +
      'zusammengehören, entscheidet ein Mensch.',
  };
}
