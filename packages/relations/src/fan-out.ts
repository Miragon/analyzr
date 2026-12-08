// The bound on pairs by a shared name (owner decision 35, „Grenze je Name,
// dann Befund“, 2026-12-08): the rule tier and the rule tier's placements
// pair every element of one name with every other, so one name used by n
// senders and m receivers gives n × m pairs. Above a bound per name they
// propose none of that name's pairs; the caller reports the name instead.
import { compareStrings } from './order.ts';

/**
 * The most pairs one name may give the rule tier (owner decision 35): a
 * message or signal name (by `nameKey`), a call target matched by a
 * duplicated process id, a file stem or a process name, a value chain step
 * name matched by process names. Above it the name gives no pair at all,
 * and the rule tier reports it once (`name-fan-out`; placements: the
 * processes and steps stay unplaced). Real landscapes stay far below: the
 * most message or signal pairs of one name are 3 in `nordwind-handel` and 2
 * in `_sample`, the holdout's are in single digits as well (2026-12-08).
 * Without it a 400 KB model of 2,000 throws and 2,000 catches of one
 * message gave 4,000,000 relations, and its PUT ran the server out of heap.
 */
export const KEY_PAIRS_PER_NAME = 100;

/**
 * The most pairs by shared names one landscape may give the rule tier
 * (owner decision 35's overall bound), counted apart for relations and for
 * placements. With {@link KEY_PAIRS_PER_NAME} alone a name of 10 senders
 * and 10 receivers gives 100 pairs from 20 elements, so a landscape gives
 * up to 5 pairs per message or signal endpoint: about 120,000 from one 5 MB
 * file at the 50,000-element limit, and more with every import. When the
 * names within the per-name bound would together give more, the names with
 * the most pairs give none, one at a time, until the rest fit
 * ({@link capNames}). Real landscapes give a few dozen message and signal
 * pairs at most (`nordwind-handel` 31, `_sample` 3, the holdout as few,
 * 2026-12-08).
 */
export const KEY_PAIRS_TOTAL = 10_000;

/** The two bounds of owner decision 35; tests pass smaller ones. */
export interface PairBounds {
  /** The most pairs of one name ({@link KEY_PAIRS_PER_NAME}). */
  readonly perName: number;
  /** The most pairs of all names together ({@link KEY_PAIRS_TOTAL}). */
  readonly total: number;
}

/** The bounds the server and the eval use. */
export const PAIR_BOUNDS: PairBounds = { perName: KEY_PAIRS_PER_NAME, total: KEY_PAIRS_TOTAL };

/** A name and the pairs it would give; `key` is unique among the names passed together. */
export interface NamePairs {
  readonly key: string;
  readonly pairs: number;
}

/**
 * Why a name gives no pairs: `name`, it alone has more than the bound per
 * name; `landscape`, the names within that bound together have more than
 * the landscape's, and it is one of those with the most pairs.
 */
export type CapReason = 'name' | 'landscape';

/**
 * The names that give no pairs (owner decision 35 as amended on 2026-12-08,
 * „Größte Namen zuerst“), each with its reason: every name above
 * `bounds.perName`; then, while the names within it would together give
 * more than `bounds.total`, the name with the most pairs among them, ties
 * in code point order of `key`, one name at a time until the sum fits.
 * The result depends only on the names and their counts, never on their
 * order or on an earlier run, and one more pair costs at most one name's
 * pairs (a single name of up to `bounds.perName`), never the landscape's.
 * Names without pairs are never capped. O(n log n) in the names.
 *
 * @throws when a key comes twice (callers make keys unique)
 */
export function capNames(
  names: readonly NamePairs[],
  bounds: PairBounds = PAIR_BOUNDS,
): Map<string, CapReason> {
  const capped = new Map<string, CapReason>();
  const keys = new Set<string>();
  const within: NamePairs[] = [];
  let sum = 0;
  for (const name of names) {
    if (keys.has(name.key)) throw new Error(`capNames: the key ${name.key} more than once`);
    keys.add(name.key);
    if (name.pairs > bounds.perName) capped.set(name.key, 'name');
    else if (name.pairs > 0) {
      within.push(name);
      sum += name.pairs;
    }
  }
  if (sum <= bounds.total) return capped;
  within.sort((a, b) => b.pairs - a.pairs || compareStrings(a.key, b.key));
  for (const name of within) {
    if (sum <= bounds.total) break;
    capped.set(name.key, 'landscape');
    sum -= name.pairs;
  }
  return capped;
}

/** A count in German notation, thousands grouped by „.“ (no ICU: the same text everywhere). */
export function germanCount(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** `1 Element`, `2 Elemente`: the count with the singular or the plural. */
export function counted(n: number, singular: string, plural: string): string {
  return `${germanCount(n)} ${n === 1 ? singular : plural}`;
}

/**
 * Why a name gives no pairs, in German, the second half of a finding's
 * detail: the bound per name, or the landscape's bound that the names with
 * the most pairs give way to ({@link capNames}).
 */
export function fanOutReason(reason: CapReason, bounds: PairBounds = PAIR_BOUNDS): string {
  const decides = 'welche zusammengehören, entscheidet ein Mensch.';
  return reason === 'name'
    ? `Die Regeln schlagen je Name höchstens ${germanCount(bounds.perName)} Paare vor, für diesen Namen darum keines; ${decides}`
    : `Mit allen Namen hätte die Landschaft mehr als ${germanCount(bounds.total)} solcher Paare; darum schlagen die Regeln für die Namen mit den meisten Paaren keine vor, für diesen Namen auch nicht; ${decides}`;
}
