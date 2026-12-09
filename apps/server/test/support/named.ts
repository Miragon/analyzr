/**
 * The pairs a claim names without a pair bound, for the pure tests of the
 * pairs to judge: a model's candidates of an assigned basis, then the
 * assigned relations touching it (`claimPairs` names these when nothing
 * reaches its bounds, relations first).
 */
import type { Candidate, TypedPair } from '@analyzr/contracts';

import {
  isAssigned,
  isAssignedRelation,
  modelOf,
  type RelationState,
} from '../../src/domain/judgements.ts';

/** `namedOf` of `pairsToJudge` (and `TaskInput.namedAfter`) over `candidatesOf`, unbounded. */
export function unboundedNamed(
  candidatesOf: (modelKey: string) => readonly Candidate[],
): (relations: Iterable<RelationState>) => (modelKey: string) => TypedPair[] {
  return (relations) => {
    const assigned: TypedPair[] = [];
    for (const r of relations) {
      if (r.type !== 'manual' && isAssignedRelation(r)) {
        assigned.push({ type: r.type, from: r.fromRef, to: r.toRef });
      }
    }
    return (modelKey) => [
      ...assigned.filter((p) => modelOf(p.from) === modelKey || modelOf(p.to) === modelKey),
      ...candidatesOf(modelKey)
        .filter(isAssigned)
        .map((c): TypedPair => ({ type: c.type, from: c.from, to: c.to })),
    ];
  };
}
