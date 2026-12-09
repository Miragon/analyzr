/**
 * Token revocation on the relation side (CONCEPT §6 "revoking a token or
 * service withdraws its proposals"): every live relation proposal of the
 * revoked principal is withdrawn under that principal, caused by the
 * revoking owner; rule proposals, human decisions and other principals'
 * proposals stay. The value chain side is `value-chain/revocation.ts`.
 */
import type { PrincipalId, ProjectId } from '@analyzr/contracts';

import type { Actor } from './actor.ts';
import { headFingerprints } from './fingerprints.ts';
import { modelOf } from './judgements.ts';
import type { AssertionRecord, RelationRecord, Tx } from './ports.ts';
import {
  byNaturalKey,
  byRelation,
  naturalKey,
  planRelationAssertions,
  writeRelationAssertions,
} from './relation-state.ts';
import { currentStances } from './status.ts';

/**
 * Withdraws the live relation proposals of `principalId` (the caller holds
 * the project lock), in natural key order whatever order the store reads
 * the relations in (owner decision 38). Planned pure and written in
 * multi-row statements (`planRelationAssertions`, `writeRelationAssertions`;
 * owner decision 38's second choice), as one `withdrawStance` per relation
 * wrote them: a token may hold a live proposal on every relation of the
 * project, so they are not bounded by a request.
 *
 * @returns the number of withdrawals; the models of both ends of every
 *   withdrawn pipeline proposal (judged again, `requeueAfterLoss`); and the
 *   project's relations by natural key, as written, for the no-links' touch
 */
export async function withdrawRelationProposalsOf(
  tx: Tx,
  actor: Actor,
  projectId: ProjectId,
  principalId: PrincipalId,
  reason: string,
): Promise<{ withdrawn: number; lost: Set<string>; relations: Map<string, RelationRecord> }> {
  const histories = byRelation<AssertionRecord>(await tx.assertions.listForProject(projectId));
  const own = (history: readonly AssertionRecord[]) =>
    currentStances(history).find((a) => a.principalId === principalId && a.kind === 'proposal');
  const all = await tx.relations.all(projectId);
  const relations = new Map(all.map((r) => [naturalKey(r.type, r.fromRef, r.toRef), r]));
  const lost = new Set<string>();
  const by = { principalId: actor.principalId, clientId: actor.clientId };
  const steps = all
    .flatMap((relation) => {
      const stance = own(histories.get(relation.id) ?? []);
      return stance ? [{ relation, stance }] : [];
    })
    .sort((a, b) => byNaturalKey(a.relation, b.relation))
    .map(({ relation, stance }) => {
      if (stance.submissionId !== null) {
        lost.add(modelOf(relation.fromRef)).add(modelOf(relation.toRef));
      }
      return {
        relation,
        by,
        assertions: [
          {
            kind: 'withdrawal' as const,
            verdict: null,
            sourceKind: stance.sourceKind,
            principalId: stance.principalId,
            clientId: by.clientId,
            declared: null,
            submissionId: null,
            tier: null,
            confidence: null,
            rationale: reason,
            evidence: null,
            question: null,
            label: null,
            linkedRelationId: null,
            fromHash: null,
            toHash: null,
          },
        ],
      };
    });
  if (steps.length === 0) return { withdrawn: 0, lost, relations };
  const writes = planRelationAssertions({
    projectId,
    steps,
    fps: headFingerprints(await tx.facts.headProjectFacts(projectId)),
    histories,
  });
  await writeRelationAssertions(tx, projectId, writes);
  for (const { relation } of writes.written) {
    relations.set(naturalKey(relation.type, relation.fromRef, relation.toRef), relation);
  }
  return { withdrawn: writes.assertions.length, lost, relations };
}
