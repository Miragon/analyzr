/**
 * Human notes that make agents judge a pair again (M6 S5b, §4.5, owner
 * decision 17): an answer to a question or a remark on a relation is part
 * of the basis of the pair's agent judgements (`judgements.ts`), so the
 * models whose analyses judged the pair without it are queued, in the
 * transaction that stores the note. Used by the note route, the answers to
 * open questions, the revocation of auto-acceptances and the one-time step
 * for notes written before S5b. The placement side is
 * `queueNotedPlacements` (`value-chain/queue.ts`).
 */
import type { DeclaredProcedure, ProjectId } from '@analyzr/contracts';

import type { Actor } from './actor.ts';
import { requeueAfterLoss, type RelationsQueueReason } from './ingest.ts';
import {
  isAssignedRelation,
  lastHumanNotes,
  linkJudgements,
  missingNote,
  noLinkJudgement,
  relationPair,
} from './judgements.ts';
import type { RelationRecord, StoredAssertion, Tx } from './ports.ts';
import { byRelation } from './relation-state.ts';

/**
 * Queues the origin model of every agent judgement on `relations` that a
 * human note outdated: one that is current on the facts and the procedure
 * ({@link missingNote}). Nothing for a pair no agent judged, for one a
 * decision settles or whose end is gone ({@link isAssignedRelation}: no
 * claim would be assigned it), nor for an obsolete or manual relation. A
 * model with a queued task keeps it, a claimed one gets a follow-up.
 */
export async function requeueNotedRelations(
  tx: Tx,
  actor: Actor,
  projectId: ProjectId,
  relations: readonly RelationRecord[],
  procedure: DeclaredProcedure,
  reason: Extract<RelationsQueueReason, 'human note' | 'server start'> = 'human note',
): Promise<void> {
  const open = relations.filter(isAssignedRelation);
  if (open.length === 0) return;
  const histories = byRelation<StoredAssertion>(
    await tx.assertions.listForRelations(
      projectId,
      open.map((r) => r.id),
    ),
  );
  const notes = lastHumanNotes(open, histories);
  if (notes.size === 0) return;
  const origins = await tx.submissions.origins(projectId);
  const heads = await tx.revisions.headHashes(projectId);
  const noLinks = await tx.noLinks.listLive(
    projectId,
    { pairs: open.map(relationPair) },
    procedure,
  );
  const outdated = missingNote(
    [
      ...linkJudgements(open, histories, origins, heads, procedure),
      ...noLinks.map((n) => noLinkJudgement(n, origins, notes)),
    ],
    heads,
    procedure,
  );
  await requeueAfterLoss(
    tx,
    actor,
    projectId,
    outdated.map((j) => j.origin),
    reason,
  );
}
