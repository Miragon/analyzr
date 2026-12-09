/**
 * The owner's writes over many items as they were written before owner
 * decision 38's second choice („Später eigener PR“), one statement per row:
 * the auto-accept rules' "apply" and revocation, for relations and
 * placements, and a token revocation's withdrawals on the relation side.
 * Copied from the code they replaced (`auto-accept/record.ts`,
 * `use-cases/auto-accept.ts`, `use-cases/agent-tokens.ts` and `proposals.ts`'s
 * `withdrawStance` at `ed501b2`), on the primitives that stay
 * (`prepareAssertion`, `refreshRelation`, `preparePlacementAssertion`,
 * `refreshPlacement`), behind the signatures of the multi-row writes that
 * replaced them, so a test can run either on the same input.
 */
import type { AssertionId, PlacementAssertionId, PrincipalId, ProjectId } from '@analyzr/contracts';

import type { Actor } from '../../src/domain/actor.ts';
import type { AutoAcceptRuleRev } from '../../src/domain/auto-accept/evaluate.ts';
import {
  revocationRationale,
  type Cause,
  type MarkedDecision,
} from '../../src/domain/auto-accept/record.ts';
import { headFingerprints } from '../../src/domain/fingerprints.ts';
import { modelOf } from '../../src/domain/judgements.ts';
import type {
  AssertionRecord,
  PlacementAssertionRecord,
  PlacementRecord,
  RelationRecord,
  Tx,
  ValueChainRecord,
} from '../../src/domain/ports.ts';
import { endpointFingerprints, type ProposalContext } from '../../src/domain/proposals.ts';
import {
  byNaturalKey,
  byRelation,
  naturalKey,
  prepareAssertion,
  refreshRelation,
} from '../../src/domain/relation-state.ts';
import { currentStances } from '../../src/domain/status.ts';
import { loadChainState } from '../../src/domain/value-chain/chain-state.ts';
import {
  byPlacement,
  endpointsOf,
  placementKey,
  preparePlacementAssertion,
  refreshPlacement,
} from '../../src/domain/value-chain/placement-state.ts';
import type { PlacementContext } from '../../src/domain/value-chain/placements.ts';

/** The writes' actor: only its principal and client were read, and only without `by`. */
function actorOf(by: Cause): Actor {
  return {
    principalId: by.principalId,
    kind: 'user',
    handle: 'owner',
    clientId: by.clientId,
    interactive: true,
    scopes: [],
    binding: null,
  };
}

function markerOf(d: MarkedDecision): { ruleId: string; revision: number } {
  if (!d.autoAcceptRuleId || d.autoAcceptRuleRevision == null) {
    throw new Error('not an auto-accept decision');
  }
  return { ruleId: d.autoAcceptRuleId, revision: d.autoAcceptRuleRevision };
}

// ------------------------------------------------ auto-accept/record.ts, one row each

async function recordRelationAutoAccept(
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
      fromFp: current.from ?? null,
      toFp: current.to ?? null,
      fromHash: null,
      toHash: null,
      autoAcceptRuleId: rule.ruleId,
      autoAcceptRuleRevision: rule.revision,
      autoAcceptTriggerId: triggerId,
    },
    cause,
  );
  return insertAndRefresh(ctx, relation, history, decision, cause);
}

async function revokeRelationAutoAccept(
  ctx: ProposalContext,
  relation: RelationRecord,
  decision: MarkedDecision,
  reason: string | null,
  by: Cause,
): Promise<RelationRecord> {
  const marker = markerOf(decision);
  const current = endpointFingerprints(ctx.fps, relation);
  const history = ctx.histories.get(relation.id) ?? [];
  const withdrawal = await prepareAssertion(
    ctx.tx,
    ctx.projectId,
    relation,
    {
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
      fromFp: current.from ?? null,
      toFp: current.to ?? null,
      fromHash: null,
      toHash: null,
      autoAcceptRuleId: marker.ruleId as AssertionRecord['autoAcceptRuleId'],
      autoAcceptRuleRevision: marker.revision,
      autoAcceptTriggerId: null,
    },
    by,
  );
  return insertAndRefresh(ctx, relation, history, withdrawal, by);
}

async function insertAndRefresh(
  ctx: ProposalContext,
  relation: RelationRecord,
  history: readonly AssertionRecord[],
  assertion: AssertionRecord,
  cause: Cause,
): Promise<RelationRecord> {
  await ctx.tx.assertions.insert(assertion);
  const next = [...history, assertion];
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

async function recordPlacementAutoAccept(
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
      stepFp: current.step ?? null,
      processFp: current.process ?? null,
      stepHash: null,
      processHash: null,
      autoAcceptRuleId: rule.ruleId,
      autoAcceptRuleRevision: rule.revision,
      autoAcceptTriggerId: triggerId,
    },
    cause,
  );
  return insertAndRefreshPlacement(ctx, placement, history, decision, cause);
}

async function revokePlacementAutoAccept(
  ctx: PlacementContext,
  placement: PlacementRecord,
  decision: MarkedDecision,
  reason: string | null,
  by: Cause,
): Promise<PlacementRecord> {
  const marker = markerOf(decision);
  const current = endpointsOf(ctx.endpoints, placement);
  const history = ctx.histories.get(placement.id) ?? [];
  const withdrawal = await preparePlacementAssertion(
    ctx.tx,
    ctx.projectId,
    placement,
    {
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
      stepFp: current.step ?? null,
      processFp: current.process ?? null,
      stepHash: null,
      processHash: null,
      autoAcceptRuleId: marker.ruleId as PlacementAssertionRecord['autoAcceptRuleId'],
      autoAcceptRuleRevision: marker.revision,
      autoAcceptTriggerId: null,
    },
    by,
  );
  return insertAndRefreshPlacement(ctx, placement, history, withdrawal, by);
}

async function insertAndRefreshPlacement(
  ctx: PlacementContext,
  placement: PlacementRecord,
  history: readonly PlacementAssertionRecord[],
  assertion: PlacementAssertionRecord,
  cause: Cause,
): Promise<PlacementRecord> {
  await ctx.tx.placementAssertions.insert(assertion);
  const next = [...history, assertion];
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

/** `proposals.ts`'s `withdrawStance`, as a token revocation called it. */
async function withdrawStance(
  ctx: ProposalContext,
  relation: RelationRecord,
  stance: Pick<AssertionRecord, 'principalId' | 'sourceKind' | 'clientId'>,
  rationale: string | null,
  by?: { principalId: Actor['principalId']; clientId: string | null },
): Promise<RelationRecord> {
  const current = endpointFingerprints(ctx.fps, relation);
  const history = ctx.histories.get(relation.id) ?? [];
  const withdrawal = await prepareAssertion(
    ctx.tx,
    ctx.projectId,
    relation,
    {
      kind: 'withdrawal',
      verdict: null,
      sourceKind: stance.sourceKind,
      principalId: stance.principalId,
      clientId: by ? by.clientId : stance.clientId,
      declared: null,
      submissionId: ctx.submissionId,
      tier: null,
      confidence: null,
      rationale,
      evidence: null,
      question: null,
      label: null,
      linkedRelationId: null,
      fromFp: current.from ?? null,
      toFp: current.to ?? null,
      fromHash: null,
      toHash: null,
    },
    by,
  );
  await ctx.tx.assertions.insert(withdrawal);
  const next = [...history, withdrawal];
  ctx.histories.set(relation.id, next);
  const { relation: stored } = await refreshRelation(
    ctx.tx,
    ctx.projectId,
    relation,
    next,
    current,
    {
      touched: true,
      principalId: by?.principalId ?? stance.principalId,
      clientId: by ? by.clientId : stance.clientId,
    },
  );
  ctx.relations.set(naturalKey(stored.type, stored.fromRef, stored.toRef), stored);
  return stored;
}

// --------------------------------------------- the use cases' loops, one row each

/** The write context of the relation side ("apply" and revocations). */
async function relationContext(
  tx: Tx,
  projectId: ProjectId,
  by: Cause,
  loaded: {
    records: readonly RelationRecord[];
    histories: ReadonlyMap<string, readonly AssertionRecord[]>;
  },
): Promise<ProposalContext> {
  return {
    tx,
    projectId,
    actor: actorOf(by),
    fps: headFingerprints(await tx.facts.headProjectFacts(projectId)),
    relations: new Map(loaded.records.map((r) => [naturalKey(r.type, r.fromRef, r.toRef), r])),
    histories: new Map(
      [...loaded.histories].map(([id, history]): [string, AssertionRecord[]] => [id, [...history]]),
    ),
    declared: null,
    submissionId: null,
  };
}

/** The write context of one chain's placements. */
async function chainContext(
  tx: Tx,
  projectId: ProjectId,
  by: Cause,
  chain: ValueChainRecord,
): Promise<PlacementContext> {
  const state = await loadChainState(tx, chain);
  const placements = await tx.placements.forChain(projectId, chain.id);
  return {
    tx,
    projectId,
    actor: actorOf(by),
    valueChainId: chain.id,
    endpoints: state.endpoints,
    placements: new Map(
      placements.map((p) => [placementKey(chain.id, p.elementId, p.generation, p.processRef), p]),
    ),
    histories: byPlacement<PlacementAssertionRecord>(
      await tx.placementAssertions.listForChain(projectId, chain.id),
    ),
    declared: null,
    submissionId: null,
  };
}

/** `acceptRelations`, one `recordRelationAutoAccept` per relation. */
export async function acceptRelationsRowByRow(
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
  const ctx = await relationContext(tx, projectId, input.by, input);
  const out: RelationRecord[] = [];
  for (const o of input.open) {
    const relation =
      ctx.relations.get(naturalKey(o.relation.type, o.relation.fromRef, o.relation.toRef)) ??
      (o.relation as RelationRecord);
    out.push(await recordRelationAutoAccept(ctx, relation, o.triggerId, input.rule, input.by));
  }
  return out;
}

/** `acceptPlacements`, one `recordPlacementAutoAccept` per placement. */
export async function acceptPlacementsRowByRow(
  tx: Tx,
  projectId: ProjectId,
  input: {
    chain: ValueChainRecord;
    open: readonly { placement: PlacementRecord; triggerId: PlacementAssertionId }[];
    rule: AutoAcceptRuleRev;
    by: Cause;
  },
): Promise<PlacementRecord[]> {
  const ctx = await chainContext(tx, projectId, input.by, input.chain);
  const out: PlacementRecord[] = [];
  for (const o of input.open) {
    const key = placementKey(
      input.chain.id,
      o.placement.elementId,
      o.placement.generation,
      o.placement.processRef,
    );
    const placement = ctx.placements.get(key) ?? o.placement;
    out.push(await recordPlacementAutoAccept(ctx, placement, o.triggerId, input.rule, input.by));
  }
  return out;
}

/** `revokeRelationAcceptances`, one revocation per relation. */
export async function revokeRelationAcceptancesRowByRow(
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
  const ctx = await relationContext(tx, projectId, input.by, input);
  const byId = new Map(input.records.map((r) => [r.id as string, r]));
  const out: ({ relation: RelationRecord; history: AssertionRecord[] } | null)[] = [];
  for (const item of input.items) {
    const record = byId.get(item.relationId);
    if (!record) {
      out.push(null);
      continue;
    }
    const relation =
      ctx.relations.get(naturalKey(record.type, record.fromRef, record.toRef)) ?? record;
    const stored = await revokeRelationAutoAccept(
      ctx,
      relation,
      item.decision,
      input.reason,
      input.by,
    );
    out.push({ relation: stored, history: ctx.histories.get(stored.id) ?? [] });
  }
  return out;
}

/** `revokePlacementAcceptances`, one revocation per placement. */
export async function revokePlacementAcceptancesRowByRow(
  tx: Tx,
  projectId: ProjectId,
  input: {
    chain: ValueChainRecord;
    items: readonly { placementId: string; decision: MarkedDecision }[];
    reason: string | null;
    by: Cause;
  },
): Promise<(PlacementRecord | null)[]> {
  const ctx = await chainContext(tx, projectId, input.by, input.chain);
  const byId = new Map([...ctx.placements.values()].map((p) => [p.id as string, p]));
  const out: (PlacementRecord | null)[] = [];
  for (const item of input.items) {
    const placement = byId.get(item.placementId);
    if (!placement) {
      out.push(null);
      continue;
    }
    const current =
      ctx.placements.get(
        placementKey(
          input.chain.id,
          placement.elementId,
          placement.generation,
          placement.processRef,
        ),
      ) ?? placement;
    out.push(await revokePlacementAutoAccept(ctx, current, item.decision, input.reason, input.by));
  }
  return out;
}

/** `withdrawRelationProposalsOf`, one `withdrawStance` per relation. */
export async function withdrawRelationProposalsOfRowByRow(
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
  const affected = all.filter((r) => own(histories.get(r.id) ?? [])).sort(byNaturalKey);
  const lost = new Set<string>();
  let withdrawn = 0;
  if (affected.length > 0) {
    const ctx: ProposalContext = {
      tx,
      projectId,
      actor,
      fps: headFingerprints(await tx.facts.headProjectFacts(projectId)),
      relations,
      histories,
      declared: null,
      submissionId: null,
    };
    for (const relation of affected) {
      const stance = own(ctx.histories.get(relation.id) ?? []);
      if (!stance) continue;
      await withdrawStance(ctx, relation, stance, reason, {
        principalId: actor.principalId,
        clientId: actor.clientId,
      });
      withdrawn++;
      if (stance.submissionId !== null) {
        lost.add(modelOf(relation.fromRef)).add(modelOf(relation.toRef));
      }
    }
  }
  return { withdrawn, lost, relations };
}
