// The pairs a claim names (owner decision 36, „Kappen, Rest als Befund“, and
// the owner's „Zusätzlich ~500 Paare“ of 2026-12-09): of a model's assigned
// relations and its candidates of an assigned basis, the relations first
// (blind review 14), at most as many as one submission can answer and as fit
// in the claim's byte bound, shared out fairly over the model's endpoints,
// the best of each first; the rest is named by one finding `claim-bound` per
// model, but for the pairs only the other model hints at (M6 §3.12), which
// that model's claim or finding names.
// The server's claim and its counts of pairs to judge read it, and so does
// eval:descriptive's claim estimate, each with the bytes its own rendering of
// the claim input gives.
import { parseRef, type Finding, type Ref } from '@analyzr/contracts';

import type { HintedPairs } from './endpoints.ts';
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

/** A typed pair of two endpoints, as a candidate or a relation names it. */
export interface TypedEnds {
  type: string;
  from: string;
  to: string;
}

/**
 * A pair a claim may name ({@link claimPairItems}): a candidate of an
 * assigned basis of the model, an assigned relation touching it, or both.
 */
export interface ClaimPair<T extends TypedEnds> {
  type: T['type'];
  from: T['from'];
  to: T['to'];
  /** Its candidate, `null` for a relation whose pair is no candidate given. */
  candidate: T | null;
  /** Whether an assigned relation has the pair. */
  relation: boolean;
}

const endsKey = (p: TypedEnds): string => `${p.type} ${p.from} ${p.to}`;

/**
 * The pairs a claim of a model may name, in the order {@link claimPairQuota}
 * takes them with {@link claimPairTier} (blind review 14): the assigned
 * relations touching the model first, by the rank of their pair among
 * `candidates`, those whose pair is no candidate after them by type, `from`
 * and `to`; then the candidates whose pair is no relation, in their order. A
 * relation is judged in every claim that lists it (the procedure's „your
 * pairs“: the relations in neither `judged` nor `skip`), so the bound counts
 * relations before candidates and the claim leaves none it names out.
 *
 * @param candidates the model's candidates of an assigned basis, best first
 * @param relations the pairs of the assigned relations touching the model, any order
 */
export function claimPairItems<T extends TypedEnds>(
  candidates: readonly T[],
  relations: readonly Pick<T, 'type' | 'from' | 'to'>[],
): ClaimPair<T>[] {
  const relationKeys = new Set(relations.map(endsKey));
  const first: ClaimPair<T>[] = [];
  const rest: ClaimPair<T>[] = [];
  const seen = new Set<string>();
  for (const c of candidates) {
    const key = endsKey(c);
    if (seen.has(key)) continue;
    seen.add(key);
    const relation = relationKeys.has(key);
    (relation ? first : rest).push({
      type: c.type,
      from: c.from,
      to: c.to,
      candidate: c,
      relation,
    });
  }
  const others = relations
    .filter((r) => !seen.has(endsKey(r)))
    .sort(
      (a, b) =>
        compareStrings(a.type, b.type) ||
        compareStrings(a.from, b.from) ||
        compareStrings(a.to, b.to),
    );
  for (const r of others) {
    const key = endsKey(r);
    if (seen.has(key)) continue;
    seen.add(key);
    first.push({ type: r.type, from: r.from, to: r.to, candidate: null, relation: true });
  }
  return [...first, ...rest];
}

/**
 * The order in which a claim's pairs share out its bounds
 * ({@link claimPairQuota}): the relations (blind review 14), then the
 * candidates of ends the models state, then those with an end a model only
 * hints at (`hintedPairs`), which so take no place of a stated end's pair.
 */
export const claimPairTier =
  (hinted: Pick<HintedPairs, 'has'>) =>
  (pair: ClaimPair<TypedEnds>): number =>
    pair.relation ? 0 : hinted.has(pair) ? 2 : 1;

/** The endpoint of `modelKey` whose quota a pair takes: its end in the model, its `from` where both are. */
export function quotaEndpoint(pair: { from: string; to: string }, modelKey: string): string {
  return parseRef(pair.from).modelKey === modelKey ? pair.from : pair.to;
}

/**
 * The pairs of `modelKey` a claim names (owner decision 36, „Kappen, Rest als
 * Befund“): `candidates` (the model's pairs to judge, best first) round by
 * round, each endpoint of the model ({@link quotaEndpoint}) taking its next
 * best, as long as the pairs and their bytes stay within `budget`; the first
 * pair that would exceed either ends the quota, so every endpoint keeps a
 * prefix of its own pairs and two endpoints' counts differ by at most one
 * while both have pairs left. Within a round the endpoints take their turns
 * in the order of the pairs they take, as `candidates` ranks them (score
 * descending, then type, `from` and `to`), so a round the bound ends keeps
 * its best pairs, not those of the endpoints first by ref. With `tier`
 * ({@link claimPairTier}), the pairs of the lowest are shared out so before
 * any other, and each further tier shares out what those before it left of
 * the bounds; a pair past them ends the quota in every tier. `cost` gives a
 * pair's bytes given the entries kept pairs added already (`seen`); the
 * quota adds a kept pair's `adds` to it.
 */
export function claimPairQuota<T extends { from: string; to: string }>(
  candidates: readonly T[],
  modelKey: string,
  cost: (pair: T, seen: ReadonlySet<string>) => PairCost,
  budget: ClaimPairBudget,
  tier: (pair: T) => number = () => 0,
): ClaimPairQuota<T> {
  const seen = new Set<string>();
  const kept = new Set<T>();
  let bytes = 0;
  let full = false;
  /** Shares the bounds left out over `pairs`, round by round; `full` once a pair is past them. */
  const share = (pairs: ReadonlyArray<{ pair: T; rank: number }>): void => {
    // Each endpoint's pairs with their rank in `candidates`, best first.
    const byEndpoint = new Map<string, Array<{ pair: T; rank: number }>>();
    for (const item of pairs) {
      const own = quotaEndpoint(item.pair, modelKey);
      const list = byEndpoint.get(own);
      if (list === undefined) byEndpoint.set(own, [item]);
      else list.push(item);
    }
    let queues = [...byEndpoint.values()];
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
  };
  const tiers = new Map<number, Array<{ pair: T; rank: number }>>();
  for (const [rank, pair] of candidates.entries()) {
    const of = tier(pair);
    const list = tiers.get(of);
    if (list === undefined) tiers.set(of, [{ pair, rank }]);
    else list.push({ pair, rank });
  }
  for (const [, pairs] of [...tiers].sort(([a], [b]) => a - b)) if (!full) share(pairs);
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
 * which bounds, and how many it leaves out. A pair another model hints at
 * (`hinted`, `hintedPairs`) counts as none left out: that model's claim ranks
 * it, and says so where it names it neither.
 */
export function claimBoundFinding(
  quota: Pick<ClaimPairQuota<ClaimPair<TypedEnds>>, 'within' | 'beyond'>,
  modelKey: string,
  budget: ClaimPairBudget,
  hinted: Pick<HintedPairs, 'others'>,
): Finding | null {
  const beyond = quota.beyond.filter((p) => p.relation || !hinted.others(p, modelKey));
  if (beyond.length === 0) return null;
  const refs = [...new Set(beyond.map((p) => quotaEndpoint(p, modelKey)))].sort(
    compareStrings,
  ) as Ref[];
  const named = quota.within.length;
  const left = beyond.length;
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
