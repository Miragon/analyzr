/** Ids for rows a batch writes (owner decision 35's multi-row statements). */
import { newId, type IdKind } from '@analyzr/contracts';

/**
 * `n` new ids of one kind in ascending order. Ids made in the same
 * millisecond are random among themselves, and a batch makes many in one;
 * handed out in this order they sort as they were handed out, as the ids of
 * one statement per row did (rows listed by id, such as relations, keep the
 * plan's order).
 */
export function ascendingIds<K extends IdKind>(kind: K, n: number): ReturnType<typeof newId<K>>[] {
  return Array.from({ length: n }, () => newId(kind)).sort();
}
