// The bound on pairs by a shared name (owner decision 35, „Grenze je Name,
// dann Befund“, 2026-12-08): the rule tier and the rule tier's placements
// pair every element of one name with every other, so one name used by n
// senders and m receivers gives n × m pairs. Above a bound per name they
// propose none of that name's pairs; the caller reports the name instead.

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
 * names within the per-name bound would together give more, the bound per
 * name is lowered for the whole landscape ({@link pairLimit}). Real
 * landscapes give a few dozen message and signal pairs at most
 * (`nordwind-handel` 31, `_sample` 3, the holdout as few, 2026-12-08).
 */
export const KEY_PAIRS_TOTAL = 10_000;

/**
 * The bound per name in force for a landscape whose names give these pair
 * counts: {@link KEY_PAIRS_PER_NAME}, unless the names within it would
 * together give more than `total` pairs; then the largest count `c` such
 * that the names with at most `c` pairs give at most `total`, or 0 when even
 * the names with the fewest pairs give more. A name with more pairs than
 * the bound gives none. Names with an equal count fare alike, and a name
 * never loses its pairs while one with more keeps them. Linear after
 * sorting.
 */
export function pairLimit(
  counts: readonly number[],
  perName: number = KEY_PAIRS_PER_NAME,
  total: number = KEY_PAIRS_TOTAL,
): number {
  const within = counts.filter((c) => c > 0 && c <= perName).sort((a, b) => a - b);
  let sum = 0;
  let previous = 0;
  for (let i = 0; i < within.length;) {
    const count = within[i] as number;
    let same = 0;
    while (within[i] === count) {
      same += count;
      i++;
    }
    if (sum + same > total) return previous;
    sum += same;
    previous = count;
  }
  return perName;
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
 * detail: the bound per name, or the landscape's bound that lowered it.
 *
 * @param limit the bound in force ({@link pairLimit})
 */
export function fanOutReason(limit: number): string {
  const decides = 'welche zusammengehören, entscheidet ein Mensch.';
  if (limit >= KEY_PAIRS_PER_NAME) {
    return `Die Regeln schlagen je Name höchstens ${germanCount(KEY_PAIRS_PER_NAME)} Paare vor, für diesen Namen darum keines; ${decides}`;
  }
  const landscape = `Mit allen Namen hätte die Landschaft mehr als ${germanCount(KEY_PAIRS_TOTAL)} solcher Paare`;
  return limit === 0
    ? `${landscape}; darum schlagen die Regeln für keinen Namen Paare vor; ${decides}`
    : `${landscape}; darum schlagen die Regeln je Name höchstens ${counted(limit, 'Paar', 'Paare')} vor, für diesen Namen keines; ${decides}`;
}
