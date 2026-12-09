/**
 * Auto-accept rules (owner decision 19): recording an acceptance and its
 * revocation, inside the caller's transaction (which holds the project lock).
 *
 * An acceptance is a human decision (`source_kind = 'human'`, verdict
 * `accept`) under the author of the rule revision in force, marked with the
 * rule, the revision and the triggering agent proposal; the database pins the
 * decider to that author (composite foreign key) and keeps "agents never
 * decide". It carries no tier, confidence or rationale, so what agents see of
 * it (a relation's provenance, a claim's `decision`) is a plain human
 * acceptance. The event names the causer (the agent whose proposal triggered
 * it, or the owner who applied the rule) and, in its payload, the decider and
 * the marker ids, never the rule's criteria.
 *
 * A revocation is a human withdrawal under the decision's principal with the
 * same marker (no trigger), caused by the revoking owner; `decisionsInForce`
 * ends the acceptance with it.
 *
 * The pipeline records the acceptance of a proposal it just recorded, one at
 * a time (bounded by the submission). An owner's "apply" and revocation
 * write over every item they select, so not bounded by a request: planned
 * pure and written in multi-row statements (owner decision 38's second
 * choice, „Später eigener PR“), each item as one statement per row wrote it.
 */
import type { AssertionId, PlacementAssertionId, PrincipalId, ProjectId } from '@analyzr/contracts';

import { headFingerprints } from '../fingerprints.ts';
import type {
  AssertionRecord,
  PlacementAssertionRecord,
  PlacementRecord,
  RelationRecord,
  Tx,
  ValueChainRecord,
} from '../ports.ts';
import { endpointFingerprints, type ProposalContext } from '../proposals.ts';
import {
  naturalKey,
  planRelationAssertions,
  prepareAssertion,
  refreshRelation,
  writeRelationAssertions,
  type AssertionInput,
} from '../relation-state.ts';
import { loadChainState } from '../value-chain/chain-state.ts';
import {
  byPlacement,
  endpointsOf,
  placementKey,
  preparePlacementAssertion,
  refreshPlacement,
  type PlacementAssertionInput,
} from '../value-chain/placement-state.ts';
import {
  planPlacementAssertions,
  writePlacementAssertions,
  type PlacementContext,
} from '../value-chain/placements.ts';
import type { AutoAcceptRuleRev } from './evaluate.ts';

/** Who caused a write (the event's principal), if not the context's actor. */
export interface Cause {
  principalId: PrincipalId;
  clientId: string | null;
}

/** The rationale of a revocation (German, like the review UI); never names the rule. */
export const REVOCATION_RATIONALE = 'Automatische Annahme widerrufen';

/** {@link REVOCATION_RATIONALE} with the owner's reason, if any. */
export function revocationRationale(reason: string | null): string {
  return reason ? `${REVOCATION_RATIONALE}: ${reason}` : REVOCATION_RATIONALE;
}

/** The acceptance a revocation ends. */
export interface MarkedDecision {
  principalId: PrincipalId;
  autoAcceptRuleId?: string | null;
  autoAcceptRuleRevision?: number | null;
}

function markerOf(d: MarkedDecision): { ruleId: string; revision: number } {
  if (!d.autoAcceptRuleId || d.autoAcceptRuleRevision == null) {
    throw new Error('not an auto-accept decision');
  }
  return { ruleId: d.autoAcceptRuleId, revision: d.autoAcceptRuleRevision };
}

/** A rule's acceptance of a relation, before its anchor: a human decision under the rule's author. */
export function relationAcceptance(
  rule: AutoAcceptRuleRev,
  triggerId: AssertionId,
): Omit<AssertionInput, 'fromFp' | 'toFp'> {
  return {
    kind: 'decision',
    verdict: 'accept',
    sourceKind: 'human',
    principalId: rule.authorId,
    clientId: rule.authorClientId,
    declared: null,
    submissionId: null,
    tier: null,
    confidence: null,
    rationale: null,
    evidence: null,
    question: null,
    label: null,
    linkedRelationId: null,
    fromHash: null,
    toHash: null,
    autoAcceptRuleId: rule.ruleId,
    autoAcceptRuleRevision: rule.revision,
    autoAcceptTriggerId: triggerId,
  };
}

/** The revocation of a rule's acceptance of a relation, before its anchor. */
export function relationRevocation(
  decision: MarkedDecision,
  reason: string | null,
  by: Cause,
): Omit<AssertionInput, 'fromFp' | 'toFp'> {
  const marker = markerOf(decision);
  return {
    kind: 'withdrawal',
    verdict: null,
    sourceKind: 'human',
    principalId: decision.principalId,
    clientId: by.clientId,
    declared: null,
    submissionId: null,
    tier: null,
    confidence: null,
    rationale: revocationRationale(reason),
    evidence: null,
    question: null,
    label: null,
    linkedRelationId: null,
    fromHash: null,
    toHash: null,
    autoAcceptRuleId: marker.ruleId as AssertionRecord['autoAcceptRuleId'],
    autoAcceptRuleRevision: marker.revision,
    autoAcceptTriggerId: null,
  };
}

/** A rule's acceptance of a placement, before its anchor: a human decision under the rule's author. */
export function placementAcceptance(
  rule: AutoAcceptRuleRev,
  triggerId: PlacementAssertionId,
): Omit<PlacementAssertionInput, 'stepFp' | 'processFp'> {
  return {
    kind: 'decision',
    verdict: 'accept',
    sourceKind: 'human',
    principalId: rule.authorId,
    clientId: rule.authorClientId,
    declared: null,
    submissionId: null,
    tier: null,
    confidence: null,
    rationale: null,
    evidence: null,
    question: null,
    label: null,
    linkedPlacementId: null,
    stepHash: null,
    processHash: null,
    autoAcceptRuleId: rule.ruleId,
    autoAcceptRuleRevision: rule.revision,
    autoAcceptTriggerId: triggerId,
  };
}

/** The revocation of a rule's acceptance of a placement, before its anchor. */
export function placementRevocation(
  decision: MarkedDecision,
  reason: string | null,
  by: Cause,
): Omit<PlacementAssertionInput, 'stepFp' | 'processFp'> {
  const marker = markerOf(decision);
  return {
    kind: 'withdrawal',
    verdict: null,
    sourceKind: 'human',
    principalId: decision.principalId,
    clientId: by.clientId,
    declared: null,
    submissionId: null,
    tier: null,
    confidence: null,
    rationale: revocationRationale(reason),
    evidence: null,
    question: null,
    label: null,
    linkedPlacementId: null,
    stepHash: null,
    processHash: null,
    autoAcceptRuleId: marker.ruleId as PlacementAssertionRecord['autoAcceptRuleId'],
    autoAcceptRuleRevision: marker.revision,
    autoAcceptTriggerId: null,
  };
}

/**
 * Records a rule's acceptance of a relation and refreshes its derived state
 * (the pipeline's acceptance of a proposal it just recorded; "apply" writes
 * many at once, {@link acceptRelations}).
 *
 * @param by the causer; defaults to the context's actor (the proposing agent)
 */
export async function recordRelationAutoAccept(
  ctx: ProposalContext,
  relation: RelationRecord,
  triggerId: AssertionId,
  rule: AutoAcceptRuleRev,
  by?: Cause,
): Promise<RelationRecord> {
  const cause = by ?? { principalId: ctx.actor.principalId, clientId: ctx.actor.clientId };
  const current = endpointFingerprints(ctx.fps, relation);
  const history = ctx.histories.get(relation.id) ?? [];
  const decision = await prepareAssertion(
    ctx.tx,
    ctx.projectId,
    relation,
    {
      ...relationAcceptance(rule, triggerId),
      fromFp: current.from ?? null,
      toFp: current.to ?? null,
    },
    cause,
  );
  await ctx.tx.assertions.insert(decision);
  const next = [...history, decision];
  ctx.histories.set(relation.id, next);
  const { relation: stored } = await refreshRelation(
    ctx.tx,
    ctx.projectId,
    relation,
    next,
    endpointFingerprints(ctx.fps, relation),
    { touched: true, principalId: cause.principalId, clientId: cause.clientId },
  );
  ctx.relations.set(naturalKey(stored.type, stored.fromRef, stored.toRef), stored);
  return stored;
}

/**
 * Records a rule's acceptance of a placement and refreshes its derived
 * state (the pipeline's acceptance of a proposal it just recorded; "apply"
 * writes many at once, {@link acceptPlacements}). Humanity comes from the
 * rule revision (and the database's foreign key), not from the causer,
 * which is the proposing agent in the pipeline.
 *
 * @param by the causer; defaults to the context's actor
 */
export async function recordPlacementAutoAccept(
  ctx: PlacementContext,
  placement: PlacementRecord,
  triggerId: PlacementAssertionId,
  rule: AutoAcceptRuleRev,
  by?: Cause,
): Promise<PlacementRecord> {
  const cause = by ?? { principalId: ctx.actor.principalId, clientId: ctx.actor.clientId };
  const current = endpointsOf(ctx.endpoints, placement);
  const history = ctx.histories.get(placement.id) ?? [];
  const decision = await preparePlacementAssertion(
    ctx.tx,
    ctx.projectId,
    placement,
    {
      ...placementAcceptance(rule, triggerId),
      stepFp: current.step ?? null,
      processFp: current.process ?? null,
    },
    cause,
  );
  await ctx.tx.placementAssertions.insert(decision);
  const next = [...history, decision];
  ctx.histories.set(placement.id, next);
  const { placement: stored } = await refreshPlacement(
    ctx.tx,
    ctx.projectId,
    placement,
    next,
    endpointsOf(ctx.endpoints, placement),
    { touched: true, principalId: cause.principalId, clientId: cause.clientId },
  );
  ctx.placements.set(
    placementKey(stored.valueChainId, stored.elementId, stored.generation, stored.processRef),
    stored,
  );
  return stored;
}

// --------------------------------------------- an owner's writes over many items

/**
 * Records a rule's acceptance of each open relation ("apply"; the count the
 * owner confirmed in the dry run, so not bounded by a request), in the given
 * order (the preview's natural key order) and caused `by` the applying
 * owner, as one {@link recordRelationAutoAccept} per relation wrote them:
 * planned pure ({@link planRelationAssertions}) and written in multi-row
 * statements ({@link writeRelationAssertions}). The caller holds the project
 * lock.
 *
 * @param records every relation of the project as read under the lock (each open one's record)
 * @param histories their assertions, in seq order
 * @returns each relation as written, in the order of `open` (`updatedAt` as read)
 */
export async function acceptRelations(
  tx: Tx,
  projectId: ProjectId,
  input: {
    open: readonly {
      relation: Pick<RelationRecord, 'type' | 'fromRef' | 'toRef'>;
      triggerId: AssertionId;
    }[];
    records: readonly RelationRecord[];
    histories: ReadonlyMap<string, readonly AssertionRecord[]>;
    rule: AutoAcceptRuleRev;
    by: Cause;
  },
): Promise<RelationRecord[]> {
  const { open, records, histories, rule, by } = input;
  const byKey = new Map(records.map((r) => [naturalKey(r.type, r.fromRef, r.toRef), r]));
  const writes = planRelationAssertions({
    projectId,
    steps: open.map((o) => ({
      relation:
        byKey.get(naturalKey(o.relation.type, o.relation.fromRef, o.relation.toRef)) ??
        (o.relation as RelationRecord),
      assertions: [relationAcceptance(rule, o.triggerId)],
      by,
    })),
    fps: headFingerprints(await tx.facts.headProjectFacts(projectId)),
    histories,
  });
  await writeRelationAssertions(tx, projectId, writes);
  return writes.written.map((w) => w.relation);
}

/**
 * Revokes these acceptances of relations (each a human withdrawal under the
 * decision's principal with the decision's marker, caused `by` the revoking
 * owner), in the given order (the ledger's: by the decision's seq), as one
 * revocation per relation wrote them: planned pure
 * ({@link planRelationAssertions}) and written in multi-row statements
 * ({@link writeRelationAssertions}). An item whose relation is not among
 * `records` is skipped. The caller holds the project lock.
 *
 * @param records every relation of the project as read under the lock
 * @param histories their assertions, in seq order
 * @returns per item the relation as written (`updatedAt` as read) and its
 *   history after its revocation (provisional seqs, in order), `null` when skipped
 */
export async function revokeRelationAcceptances(
  tx: Tx,
  projectId: ProjectId,
  input: {
    items: readonly { relationId: string; decision: MarkedDecision }[];
    records: readonly RelationRecord[];
    histories: ReadonlyMap<string, readonly AssertionRecord[]>;
    reason: string | null;
    by: Cause;
  },
): Promise<({ relation: RelationRecord; history: AssertionRecord[] } | null)[]> {
  const { items, records, histories, reason, by } = input;
  const byId = new Map(records.map((r) => [r.id as string, r]));
  const steps = items.flatMap(({ relationId, decision }) => {
    const relation = byId.get(relationId);
    return relation
      ? [{ relation, assertions: [relationRevocation(decision, reason, by)], by }]
      : [];
  });
  const writes = planRelationAssertions({
    projectId,
    steps,
    fps: headFingerprints(await tx.facts.headProjectFacts(projectId)),
    histories,
  });
  await writeRelationAssertions(tx, projectId, writes);
  const written = writes.written.values();
  return items.map(({ relationId }) => (byId.has(relationId) ? written.next().value! : null));
}

/** What a chain's writes read under the lock, as the per-placement writes' context did. */
async function chainOf(tx: Tx, projectId: ProjectId, chain: ValueChainRecord) {
  const state = await loadChainState(tx, chain);
  const placements = await tx.placements.forChain(projectId, chain.id);
  const histories = byPlacement<PlacementAssertionRecord>(
    await tx.placementAssertions.listForChain(projectId, chain.id),
  );
  return { endpoints: state.endpoints, placements, histories };
}

/**
 * Records a rule's acceptance of each open placement of one chain
 * ("apply"), in the given order (the preview's natural key order) and
 * caused `by` the applying owner, as one {@link recordPlacementAutoAccept}
 * per placement wrote them: planned pure ({@link planPlacementAssertions})
 * and written in multi-row statements ({@link writePlacementAssertions}).
 * The caller holds the project lock.
 *
 * @returns each placement as written, in the order of `open` (`updatedAt` as read)
 */
export async function acceptPlacements(
  tx: Tx,
  projectId: ProjectId,
  input: {
    chain: ValueChainRecord;
    open: readonly { placement: PlacementRecord; triggerId: PlacementAssertionId }[];
    rule: AutoAcceptRuleRev;
    by: Cause;
  },
): Promise<PlacementRecord[]> {
  const { chain, open, rule, by } = input;
  const { endpoints, placements, histories } = await chainOf(tx, projectId, chain);
  const byKey = new Map(
    placements.map((p) => [placementKey(chain.id, p.elementId, p.generation, p.processRef), p]),
  );
  const writes = planPlacementAssertions({
    projectId,
    steps: open.map((o) => ({
      placement:
        byKey.get(
          placementKey(
            chain.id,
            o.placement.elementId,
            o.placement.generation,
            o.placement.processRef,
          ),
        ) ?? o.placement,
      assertions: [placementAcceptance(rule, o.triggerId)],
      by,
    })),
    endpoints,
    histories,
  });
  await writePlacementAssertions(tx, projectId, writes);
  return writes.written.map((w) => w.placement);
}

/**
 * Revokes these acceptances of placements of one chain (each a human
 * withdrawal under the decision's principal with the decision's marker,
 * caused `by` the revoking owner), in the given order (the ledger's), as
 * one revocation per placement wrote them: planned pure
 * ({@link planPlacementAssertions}) and written in multi-row statements
 * ({@link writePlacementAssertions}). An item whose placement is not on the
 * chain is skipped. The caller holds the project lock.
 *
 * @returns per item the placement as written (`updatedAt` as read), `null` when skipped
 */
export async function revokePlacementAcceptances(
  tx: Tx,
  projectId: ProjectId,
  input: {
    chain: ValueChainRecord;
    items: readonly { placementId: string; decision: MarkedDecision }[];
    reason: string | null;
    by: Cause;
  },
): Promise<(PlacementRecord | null)[]> {
  const { chain, items, reason, by } = input;
  const { endpoints, placements, histories } = await chainOf(tx, projectId, chain);
  const byId = new Map(placements.map((p) => [p.id as string, p]));
  const steps = items.flatMap(({ placementId, decision }) => {
    const placement = byId.get(placementId);
    return placement
      ? [{ placement, assertions: [placementRevocation(decision, reason, by)], by }]
      : [];
  });
  const writes = planPlacementAssertions({ projectId, steps, endpoints, histories });
  await writePlacementAssertions(tx, projectId, writes);
  const written = writes.written.values();
  return items.map(({ placementId }) =>
    byId.has(placementId) ? written.next().value!.placement : null,
  );
}
