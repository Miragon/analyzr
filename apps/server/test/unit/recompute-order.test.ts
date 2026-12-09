/**
 * The recompute plans the same steps whatever order the relations come in
 * (owner decision 38): `relations.all` used to read them in the database's
 * order, which statistics and tuple placement change at any time, and the
 * withdrawals and refreshes, so the seqs of `relation.withdrawn`,
 * `relation.endpoint_changed` and the withdrawals, followed it. The planner
 * sorts them by natural key (type, `from`, `to`; UTF-16 code units, never
 * the locale), so the plan depends on the relations alone, the dry run's
 * too.
 */
import type { PrincipalId, Ref, RelationType } from '@analyzr/contracts';
import { describe, expect, it } from 'vitest';

import type { RelationRecord } from '../../src/domain/ports.ts';
import { planRecompute, type RecomputeInput } from '../../src/domain/recompute.ts';
import {
  AT,
  PROJECT,
  RULES,
  assertion,
  assertionId,
  relationId,
} from '../support/open-questions.ts';

const HUMAN = `prn_${'0'.repeat(21)}HUMAN` as PrincipalId;

function relation(
  n: number,
  type: RelationType,
  fromRef: string,
  toRef: string,
  status: RelationRecord['status'] = 'proposed',
): RelationRecord {
  return {
    id: relationId(n),
    projectId: PROJECT,
    type,
    fromRef: fromRef as Ref,
    toRef: toRef as Ref,
    status,
    endpointState: 'ok',
    tier: 'key',
    confidence: 0.8,
    version: 1,
    attrs: {},
    fromFp: 'f',
    toFp: 't',
    createdAt: AT,
    updatedAt: AT,
  };
}

// Code units and the locale disagree: `B` before `a`, `x` before `ä`.
const relations = [
  relation(1, 'message', 'b/m#Throw_x', 'c/m#Catch_x'),
  relation(2, 'message', 'B/m#Throw_x', 'c/m#Catch_x'),
  relation(3, 'message', 'a/m#Throw_ä', 'c/m#Catch_x'),
  relation(4, 'message', 'a/m#Throw_x', 'c/m#Catch_x'),
  relation(5, 'call', 'a/m#Call_x', 'b/m#Process_x', 'accepted'),
  relation(6, 'signal', 'a/m#Throw_x', 'c/m#Catch_x'),
  relation(7, 'message', 'a/m#Throw_x', 'C/m#Catch_x'),
];

/**
 * A rule proposal on every relation but the call, a rule decision on the
 * call and a human's acceptance of one message: with the models gone, the
 * rules derive none of them, so each proposal is withdrawn, the rule's
 * acceptance stays with its endpoints missing, and every relation refreshes.
 */
const history = [
  ...relations.map((r, i) =>
    assertion({
      id: assertionId(i + 1),
      relationId: r.id,
      seq: i + 1,
      tier: 'key',
      confidence: 0.8,
      fromFp: 'f',
      toFp: 't',
      ...(r.type === 'call' ? { kind: 'decision', verdict: 'accept' } : {}),
    }),
  ),
  assertion({
    id: assertionId(8),
    relationId: relations[3]!.id,
    seq: 8,
    kind: 'decision',
    verdict: 'accept',
    sourceKind: 'human',
    principalId: HUMAN,
    fromFp: 'f',
    toFp: 't',
  }),
];

const input = (rs: readonly RelationRecord[]): RecomputeInput => ({
  projectId: PROJECT,
  rulesPrincipalId: RULES,
  projectFacts: { models: [] },
  rules: { relations: [], findings: [] },
  trust: new Map(),
  relations: rs,
  history,
});

/** The plan's steps, each with its relation's natural key; withdrawals with their planned seq. */
function steps(rs: readonly RelationRecord[]): string[] {
  const plan = planRecompute(input(rs));
  return plan.steps.map((s) => {
    if (s.kind === 'derive') return `derive ${s.target.type} ${s.target.fromRef}`;
    const r = s.relation;
    const key = `${r.type} ${r.fromRef} ${r.toRef}`;
    if (s.kind === 'refresh') return `refresh ${key}${s.endpointChanged ? ' endpoint' : ''}`;
    const seq = plan.histories.get(r.id)?.at(-1)?.seq;
    return `withdraw ${key} seq ${String(seq)}`;
  });
}

/** Every order of `xs`. */
function permutations<T>(xs: readonly T[]): T[][] {
  if (xs.length <= 1) return [[...xs]];
  return xs.flatMap((x, i) =>
    permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((rest) => [x, ...rest]),
  );
}

describe('planRecompute', () => {
  it('withdraws and refreshes in natural key order, in UTF-16 code units', () => {
    expect(steps(relations)).toEqual([
      'withdraw message B/m#Throw_x c/m#Catch_x seq 9',
      'withdraw message a/m#Throw_x C/m#Catch_x seq 10',
      'withdraw message a/m#Throw_x c/m#Catch_x seq 11',
      'withdraw message a/m#Throw_ä c/m#Catch_x seq 12',
      'withdraw message b/m#Throw_x c/m#Catch_x seq 13',
      'withdraw signal a/m#Throw_x c/m#Catch_x seq 14',
      'refresh call a/m#Call_x b/m#Process_x endpoint',
      'refresh message B/m#Throw_x c/m#Catch_x',
      'refresh message a/m#Throw_x C/m#Catch_x',
      'refresh message a/m#Throw_x c/m#Catch_x endpoint',
      'refresh message a/m#Throw_ä c/m#Catch_x',
      'refresh message b/m#Throw_x c/m#Catch_x',
      'refresh signal a/m#Throw_x c/m#Catch_x',
    ]);
  });

  it('plans the same steps whatever order the relations come in', () => {
    const expected = steps(relations);
    for (const order of permutations(relations)) expect(steps(order)).toEqual(expected);
  });
});
