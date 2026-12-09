/** Ids and update rounds for rows a batch writes (owner decision 35's multi-row statements). */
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

/**
 * Updates in write order split into rounds that name each id at most once
 * (`relations.updateMany` and `placements.updateMany` refuse an id twice):
 * the n-th update of a row goes into round n, so a row written twice moves
 * its version twice and keeps the later patch, as two one-row updates did.
 */
export function updateRounds<T extends { id: string }>(updates: readonly T[]): T[][] {
  const rounds: T[][] = [];
  const seen = new Map<string, number>();
  for (const update of updates) {
    const n = seen.get(update.id) ?? 0;
    seen.set(update.id, n + 1);
    (rounds[n] ??= []).push(update);
  }
  return rounds;
}
