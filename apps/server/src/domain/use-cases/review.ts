/**
 * Review (CONCEPT §3 "Review workflow", M2 items 4–5): human decisions
 * (accept, reject, hold, correct), bulk decisions, notes and the relation
 * timeline; ad-hoc proposals and their withdrawal. Deciding needs the
 * `review` permission: a user on an interactive client; agents get
 * `human-decision-required` with the review URL.
 */
import {
  newId,
  parseRef,
  type ProjectFacts,
  reviewPath,
  type BulkDecisionBody,
  type BulkDecisionResult,
  type DecisionBody,
  type DecisionResult,
  type NoteBody,
  type ProjectId,
  type ProposeRelationBody,
  type ProposeRelationResult,
  type Ref,
  type Relation,
  type RelationAssertion,
  type RelationAssertionList,
  type RelationId,
  type Verdict,
} from '@analyzr/contracts';

import { sourceKindOf, type Actor } from '../actor.ts';
import { autoAcceptRelations } from '../auto-accept/apply.ts';
import { DomainError } from '../errors.ts';
import { headFingerprints, type HeadFingerprints } from '../fingerprints.ts';
import { requeueAfterLoss } from '../ingest.ts';
import { JUDGED_TYPES, modelOf, settles } from '../judgements.ts';
import { requeueMarksBack, requeueNotedRelations, requeueUnsettled } from '../rejudge.ts';
import { policy, type ProjectAccess } from '../policy.ts';
import type { AssertionRecord, RelationRecord, StoredAssertion, Tx } from '../ports.ts';
import {
  applyProposal,
  endpointFingerprints,
  validateProposal,
  withdrawStance,
  type ProposalContext,
} from '../proposals.ts';
import {
  byRelation,
  derivedState,
  naturalKey,
  prepareAssertion,
  refreshRelation,
  relationViews,
} from '../relation-state.ts';
import { currentStances, sameFingerprints } from '../status.ts';
import { basisOf, toRelationAssertion } from '../views.ts';
import type { UseCaseDeps } from './deps.ts';

/**
 * `policy.require(…, 'review', …)`; an agent's attempt fails with
 * `human-decision-required` carrying `reviewUrl` (a path the HTTP and MCP
 * layers make absolute).
 */
async function requireReview(
  tx: Tx,
  actor: Actor,
  projectRef: string,
  relationId?: string,
): Promise<ProjectAccess> {
  try {
    return await policy.require(tx, actor, 'review', projectRef);
  } catch (err) {
    if (err instanceof DomainError && err.code === 'human-decision-required') {
      const project = await tx.projects.findByRef(projectRef);
      throw new DomainError(err.code, err.message, {
        reviewUrl: reviewPath(project?.key ?? projectRef, relationId),
      });
    }
    throw err;
  }
}

/** The fields of a human decision on a relation. */
export interface DecisionFields {
  verdict: Verdict;
  rationale: string | null;
  question: string | null;
  label: string | null;
  linkedRelationId: RelationId | null;
  /** `manual` for the acceptance of a manual relation; decisions carry no tier otherwise. */
  tier: 'manual' | null;
  confidence: number | null;
}

/**
 * Records a human note on a relation (an answer to a held question or to an
 * agent's question, a remark), in the caller's transaction: it never changes
 * the relation's status, tier or version, and the next claim of either
 * model shows it. Used by `addRelationNote` and by the answers to open
 * questions on a relation (M6 S5a); both queue what the note has judged
 * again (`requeueNotedRelations`, once per write).
 */
export async function recordRelationNote(
  tx: Tx,
  projectId: ProjectId,
  actor: Actor,
  relation: RelationRecord,
  text: string,
): Promise<AssertionRecord> {
  const note = await prepareAssertion(tx, projectId, relation, {
    kind: 'note',
    verdict: null,
    sourceKind: sourceKindOf(actor),
    principalId: actor.principalId,
    clientId: actor.clientId,
    declared: null,
    submissionId: null,
    tier: null,
    confidence: null,
    rationale: text,
    evidence: null,
    question: null,
    label: null,
    linkedRelationId: null,
    fromFp: relation.fromFp,
    toFp: relation.toFp,
    fromHash: null,
    toHash: null,
  });
  await tx.assertions.insert(note);
  return note;
}

/**
 * Records a human decision on a relation and refreshes its derived state, in
 * the caller's transaction (the project lock held). Used by the decision
 * routes and by the actions on open questions (M6 S5c-1).
 */
export async function recordDecision(
  tx: Tx,
  projectId: ProjectId,
  actor: Actor,
  relation: RelationRecord,
  history: readonly AssertionRecord[],
  fps: HeadFingerprints,
  d: DecisionFields,
): Promise<RelationRecord> {
  const current = endpointFingerprints(fps, relation);
  const assertion = await prepareAssertion(tx, projectId, relation, {
    kind: 'decision',
    verdict: d.verdict,
    sourceKind: sourceKindOf(actor),
    principalId: actor.principalId,
    clientId: actor.clientId,
    declared: null,
    submissionId: null,
    tier: d.tier,
    confidence: d.confidence,
    rationale: d.rationale,
    evidence: null,
    question: d.question,
    label: d.label,
    linkedRelationId: d.linkedRelationId,
    fromFp: current.from ?? null,
    toFp: current.to ?? null,
    fromHash: null,
    toHash: null,
  });
  await tx.assertions.insert(assertion);
  const { relation: stored } = await refreshRelation(
    tx,
    projectId,
    relation,
    [...history, assertion],
    current,
    { touched: true, principalId: actor.principalId, clientId: actor.clientId },
  );
  return stored;
}

/**
 * The accepted manual relation for `from → to` (created if new), linked to
 * `linked`, in the caller's transaction (the project lock held). Both refs
 * must be head facts in different processes. Used by `correct` (where no
 * typed relation stands for the pair, {@link knownForCorrection}), `POST
 * …/relations` (kind `manual`) and the `link` action on open questions (M6
 * S5c-1).
 */
export async function acceptManual(
  tx: Tx,
  projectId: ProjectId,
  actor: Actor,
  fps: HeadFingerprints,
  pair: { from: Ref; to: Ref; rationale: string; confidence: number | null },
  linked: RelationId | null,
): Promise<{ relation: RelationRecord; recorded: boolean }> {
  for (const ref of [pair.from, pair.to]) {
    if (fps.get('manual', 'from', ref) === undefined) {
      throw new DomainError('validation-failed', `${ref} is not an element of the head revisions`, {
        reason: 'unknown-ref',
      });
    }
  }
  const processOf = async (ref: Ref) => {
    const { modelKey, elementId } = parseRef(ref);
    const facts = await tx.facts.head(projectId, { modelKey });
    const fact = facts.find((f) => f.elementId === elementId);
    return fact?.processId ? `${modelKey}#${fact.processId}` : `${modelKey}#`;
  };
  if ((await processOf(pair.from)) === (await processOf(pair.to))) {
    throw new DomainError('validation-failed', 'both ends lie in the same process', {
      reason: 'same-process',
    });
  }
  const existing = await tx.relations.findByNaturalKey(projectId, 'manual', pair.from, pair.to);
  const history = existing ? await tx.assertions.listForRelations(projectId, [existing.id]) : [];
  const current = endpointFingerprints(fps, { type: 'manual', fromRef: pair.from, toRef: pair.to });
  const basis = basisOf(history);
  if (
    existing &&
    existing.status === 'accepted' &&
    basis?.sourceKind === 'human' &&
    sameFingerprints(basis, { fromFp: current.from ?? null, toFp: current.to ?? null })
  ) {
    return { relation: existing, recorded: false };
  }
  const fields: DecisionFields = {
    verdict: 'accept',
    rationale: pair.rationale,
    question: null,
    label: null,
    linkedRelationId: linked,
    tier: 'manual',
    confidence: pair.confidence,
  };
  if (existing) {
    return {
      relation: await recordDecision(tx, projectId, actor, existing, history, fps, fields),
      recorded: true,
    };
  }
  const target = {
    id: newId('relation'),
    type: 'manual' as const,
    fromRef: pair.from,
    toRef: pair.to,
  };
  const assertion = await prepareAssertion(tx, projectId, target, {
    kind: 'decision',
    verdict: 'accept',
    sourceKind: sourceKindOf(actor),
    principalId: actor.principalId,
    clientId: actor.clientId,
    declared: null,
    submissionId: null,
    tier: 'manual',
    confidence: pair.confidence,
    rationale: pair.rationale,
    evidence: null,
    question: null,
    label: null,
    linkedRelationId: linked,
    fromFp: current.from ?? null,
    toFp: current.to ?? null,
    fromHash: null,
    toHash: null,
  });
  const relation = await tx.relations.insert({
    ...target,
    projectId,
    ...derivedState({ tier: 'manual' }, [assertion], current),
    version: 1,
    attrs: {},
  });
  await tx.assertions.insert(assertion);
  return { relation, recorded: true };
}

/**
 * Whether a typed relation can stand for the pair a person links by hand:
 * accepted, or open for them to accept (proposed, held), with both ends in
 * the head. Not one a person rejected: that decision was about this pair.
 */
const standsForLink = (r: RelationRecord): boolean =>
  r.endpointState !== 'missing' &&
  (r.status === 'accepted' || r.status === 'proposed' || r.status === 'held');

/**
 * The live `call` from an empty subprocess to what a person links it to by
 * hand (M6 §3.12): it says the same, that the subprocess stands for the
 * process, so it is accepted instead of a second relation beside it, as the
 * `link` action on its question does. `undefined` without one that is
 * accepted, proposed or held with both ends live.
 */
async function subprocessCall(
  tx: Tx,
  projectId: ProjectId,
  projectFacts: ProjectFacts,
  pair: { from: Ref; to: Ref },
): Promise<RelationRecord | undefined> {
  const { modelKey } = parseRef(pair.from);
  const model = projectFacts.models.find((m) => m.modelKey === modelKey);
  if (!model?.facts.some((f) => f.ref === pair.from && f.kind === 'subprocess')) return undefined;
  const call = await tx.relations.findByNaturalKey(projectId, 'call', pair.from, pair.to);
  return call && standsForLink(call) ? call : undefined;
}

/**
 * The typed relations a correction to `pair` accepts instead of adding a
 * `manual` one beside them, which would leave the same connection to be
 * decided twice (owner decision 68, 2026-12-31); none where a person rejected
 * the pair or an end is gone ({@link standsForLink}). Of the corrected
 * relation's own type and in its direction: the person said which element is
 * wrong, not that the connection is of another kind. A corrected `manual`
 * relation has no type, so it goes by what „Verknüpfen mit …“ does with a
 * picked element (`linkSteps`): whatever type waits between the two is
 * accepted, else what is accepted there already stands. Only ever between
 * exactly these two: the process picker there also takes what ends inside the
 * process, but it offers no elements and names those proposals first; the
 * correction's dialog offers both and names none. In natural key order.
 */
async function knownForCorrection(
  tx: Tx,
  projectId: ProjectId,
  corrected: RelationRecord,
  pair: { from: Ref; to: Ref },
): Promise<RelationRecord[]> {
  const known: RelationRecord[] = [];
  for (const type of corrected.type === 'manual' ? JUDGED_TYPES : [corrected.type]) {
    const r = await tx.relations.findByNaturalKey(projectId, type, pair.from, pair.to);
    if (r && standsForLink(r)) known.push(r);
  }
  const waiting = known.filter((r) => r.status !== 'accepted');
  return waiting.length > 0 ? waiting : known;
}

/**
 * Accepts a relation {@link knownForCorrection} found as the human's
 * decision, linked to the corrected one. One a person accepted already stays
 * as it is, unless an end changed since (it would stay an open item). What only
 * a rule accepted says less than the person does now, as for a placement: a
 * revocation would take an owner's rule's acceptance back, and a second
 * process with the called id the rule tier's.
 */
async function acceptKnown(
  tx: Tx,
  projectId: ProjectId,
  actor: Actor,
  fps: HeadFingerprints,
  known: RelationRecord,
  note: string,
  linked: RelationId,
): Promise<RelationRecord> {
  const history = await tx.assertions.listForRelations(projectId, [known.id]);
  const basis = basisOf(history);
  if (
    known.status === 'accepted' &&
    known.endpointState === 'ok' &&
    basis?.sourceKind === 'human' &&
    (basis.autoAcceptRuleId ?? null) === null
  ) {
    return known;
  }
  return recordDecision(tx, projectId, actor, known, history, fps, {
    ...decisionFields({ verdict: 'accept', note }),
    linkedRelationId: linked,
  });
}

function decisionFields(body: Exclude<DecisionBody, { verdict: 'correct' }>): DecisionFields {
  const base = { linkedRelationId: null, tier: null, confidence: null } as const;
  switch (body.verdict) {
    case 'accept':
      return {
        ...base,
        verdict: 'accept',
        rationale: body.note || null,
        question: null,
        label: null,
      };
    case 'reject':
      return { ...base, verdict: 'reject', rationale: body.reason, question: null, label: null };
    case 'hold':
      return {
        ...base,
        verdict: 'hold',
        rationale: body.note,
        question: body.question ?? null,
        label: body.label ?? null,
      };
  }
}

export function reviewUseCases(deps: UseCaseDeps) {
  async function view(tx: Tx, projectId: ProjectId, r: RelationRecord): Promise<Relation> {
    const [v] = await relationViews(tx, projectId, [r], deps.expectedProcedure());
    if (!v) throw new Error('relation view missing');
    return v;
  }
  /** What the end of a decision has agents judge ({@link requeueMarksBack}, {@link requeueUnsettled}). */
  const decisionsEnded = async (
    tx: Tx,
    actor: Actor,
    id: ProjectId,
    before: readonly RelationRecord[],
  ): Promise<void> => {
    const relations = deps.expectedProcedure();
    await requeueUnsettled(tx, deps, actor, id, before, relations);
    await requeueMarksBack(tx, deps, actor, id, before, {
      relations,
      placements: deps.expectedPlacementProcedure(),
    });
  };

  return {
    /**
     * One human decision: accept, reject (reason), hold (note, optional
     * question and label) or correct: accept another pair, the typed
     * relation it has already ({@link knownForCorrection}) or else a `manual`
     * one, linked to this one, which is rejected.
     *
     * @param ifMatch the version from `If-Match` (412 on mismatch)
     * @throws {DomainError} `human-decision-required`, `conflict`, `precondition-failed`, `not-found`, `validation-failed`
     */
    async decideRelation(
      actor: Actor,
      projectRef: string,
      relationId: RelationId,
      body: DecisionBody,
      ifMatch?: number,
    ): Promise<DecisionResult> {
      return deps.store.write(async (tx) => {
        const { project } = await requireReview(tx, actor, projectRef, relationId);
        await tx.projects.lockForWrite(project.id);
        const relation = await tx.relations.findInProject(project.id, relationId);
        if (!relation) throw new DomainError('not-found', 'relation not found');
        if (ifMatch !== undefined && ifMatch !== relation.version) {
          throw new DomainError(
            'precondition-failed',
            `the relation is at version ${relation.version}`,
            {
              version: relation.version,
            },
          );
        }
        if (body.version !== undefined && body.version !== relation.version) {
          throw new DomainError('conflict', `the relation is at version ${relation.version}`, {
            version: relation.version,
          });
        }
        if (relation.status === 'obsolete') {
          throw new DomainError('conflict', 'an obsolete relation cannot be decided');
        }
        const fps = headFingerprints(await tx.facts.headProjectFacts(project.id));
        const history = await tx.assertions.listForRelations(project.id, [relation.id]);

        if (body.verdict !== 'correct') {
          const stored = await recordDecision(
            tx,
            project.id,
            actor,
            relation,
            history,
            fps,
            decisionFields(body),
          );
          // A note on a settled pair queued nothing; held again, agents judge the pair with it.
          if (settles(relation) && stored.status === 'held') {
            await requeueNotedRelations(tx, actor, project.id, [stored], deps.expectedProcedure());
          }
          await decisionsEnded(tx, actor, project.id, [relation]);
          return { relation: await view(tx, project.id, stored), corrected: null };
        }

        if (body.from === relation.fromRef && body.to === relation.toRef) {
          throw new DomainError('validation-failed', 'a correction names another pair');
        }
        const accepted: RelationRecord[] = [];
        for (const known of await knownForCorrection(tx, project.id, relation, body)) {
          accepted.push(
            await acceptKnown(tx, project.id, actor, fps, known, body.note, relation.id),
          );
        }
        const corrected =
          accepted[0] ??
          (
            await acceptManual(
              tx,
              project.id,
              actor,
              fps,
              { from: body.from, to: body.to, rationale: body.note, confidence: null },
              relation.id,
            )
          ).relation;
        const rejected = await recordDecision(tx, project.id, actor, relation, history, fps, {
          verdict: 'reject',
          rationale: body.note,
          question: null,
          label: null,
          linkedRelationId: corrected.id,
          tier: null,
          confidence: null,
        });
        await decisionsEnded(tx, actor, project.id, [relation]);
        return {
          relation: await view(tx, project.id, rejected),
          corrected: await view(tx, project.id, corrected),
        };
      });
    },

    /**
     * One verdict for many relations, all or nothing: the number of items
     * must equal `expectedCount`, and every relation must exist, have the
     * sent version, not be obsolete and have `tier` if given; otherwise 409
     * `conflict` with the mismatches and nothing changes.
     */
    async decideRelations(
      actor: Actor,
      projectRef: string,
      body: BulkDecisionBody,
    ): Promise<BulkDecisionResult> {
      return deps.store.write(async (tx) => {
        const { project } = await requireReview(tx, actor, projectRef);
        await tx.projects.lockForWrite(project.id);
        if (body.items.length !== body.expectedCount) {
          throw new DomainError(
            'conflict',
            `expected ${body.expectedCount} relations, got ${body.items.length}`,
            { expectedCount: body.expectedCount, received: body.items.length },
          );
        }
        const mismatches: { id: string; reason: string; version?: number }[] = [];
        const relations: RelationRecord[] = [];
        const seen = new Set<string>();
        for (const item of body.items) {
          if (seen.has(item.id)) {
            mismatches.push({ id: item.id, reason: 'duplicate' });
            continue;
          }
          seen.add(item.id);
          const r = await tx.relations.findInProject(project.id, item.id);
          if (!r) mismatches.push({ id: item.id, reason: 'not-found' });
          else if (r.version !== item.version)
            mismatches.push({ id: item.id, reason: 'version', version: r.version });
          else if (r.status === 'obsolete') mismatches.push({ id: item.id, reason: 'obsolete' });
          else if (body.tier !== undefined && r.tier !== body.tier)
            mismatches.push({ id: item.id, reason: 'tier' });
          else relations.push(r);
        }
        if (mismatches.length > 0) {
          throw new DomainError('conflict', 'the relations changed; reload and decide again', {
            mismatches,
          });
        }
        const fps = headFingerprints(await tx.facts.headProjectFacts(project.id));
        const histories = byRelation<StoredAssertion>(
          await tx.assertions.listForRelations(
            project.id,
            relations.map((r) => r.id),
          ),
        );
        const fields: DecisionFields = {
          verdict: body.verdict,
          rationale: body.verdict === 'reject' ? (body.reason ?? null) : (body.note ?? null),
          question: body.question ?? null,
          label: body.label ?? null,
          linkedRelationId: null,
          tier: null,
          confidence: null,
        };
        const decided: RelationRecord[] = [];
        const heldAgain: RelationRecord[] = [];
        for (const r of relations) {
          const stored = await recordDecision(
            tx,
            project.id,
            actor,
            r,
            histories.get(r.id) ?? [],
            fps,
            fields,
          );
          decided.push(stored);
          if (settles(r) && stored.status === 'held') heldAgain.push(stored);
        }
        // As for a single decision.
        await requeueNotedRelations(tx, actor, project.id, heldAgain, deps.expectedProcedure());
        await decisionsEnded(tx, actor, project.id, relations);
        return { items: await relationViews(tx, project.id, decided, deps.expectedProcedure()) };
      });
    },

    /**
     * A human note, e.g. the answer to a held question; it never changes the
     * status. An agent judgement on the pair that did not know it is judged
     * again: its origin model is queued with the note (M6 S5b).
     */
    async addRelationNote(
      actor: Actor,
      projectRef: string,
      relationId: RelationId,
      body: NoteBody,
    ): Promise<RelationAssertion> {
      return deps.store.write(async (tx) => {
        const { project } = await requireReview(tx, actor, projectRef, relationId);
        await tx.projects.lockForWrite(project.id);
        const relation = await tx.relations.findInProject(project.id, relationId);
        if (!relation) throw new DomainError('not-found', 'relation not found');
        const note = await recordRelationNote(tx, project.id, actor, relation, body.text);
        await requeueNotedRelations(tx, actor, project.id, [relation], deps.expectedProcedure());
        const stored = (await tx.assertions.listForRelations(project.id, [relation.id])).find(
          (a) => a.id === note.id,
        );
        if (!stored) throw new Error('note vanished inside its transaction');
        return toRelationAssertion(stored);
      });
    },

    /** The relation's history, oldest first. */
    async getRelationAssertions(
      actor: Actor,
      projectRef: string,
      relationId: RelationId,
    ): Promise<RelationAssertionList> {
      return deps.store.read(async (tx) => {
        const { project } = await policy.require(tx, actor, 'read', projectRef);
        const relation = await tx.relations.findInProject(project.id, relationId);
        if (!relation) throw new DomainError('not-found', 'relation not found');
        const history = await tx.assertions.listForRelations(project.id, [relation.id]);
        return { items: history.map(toRelationAssertion) };
      });
    },

    /**
     * `propose_relation` / `POST …/relations`: an ad-hoc proposal outside the
     * pipeline (never superseded by a submission), or, for humans, an
     * accepted `manual` relation; from an empty subprocess the `call` agents
     * propose for the same two is what a person links ({@link subprocessCall}).
     *
     * @throws {DomainError} `validation-failed` with `reason` for an invalid proposal; policy errors
     */
    async proposeRelation(
      actor: Actor,
      projectRef: string,
      body: ProposeRelationBody,
    ): Promise<ProposeRelationResult> {
      return deps.store.write(async (tx) => {
        if (body.type === 'manual') {
          const { project } = await requireReview(tx, actor, projectRef);
          await tx.projects.lockForWrite(project.id);
          if (body.rationale.trim() === '') {
            throw new DomainError('validation-failed', 'a manual relation needs a rationale', {
              reason: 'rationale-required',
            });
          }
          const projectFacts = await tx.facts.headProjectFacts(project.id);
          const fps = headFingerprints(projectFacts);
          const known = await subprocessCall(tx, project.id, projectFacts, body);
          if (known) {
            const relation =
              known.status === 'accepted'
                ? known
                : await recordDecision(
                    tx,
                    project.id,
                    actor,
                    known,
                    await tx.assertions.listForRelations(project.id, [known.id]),
                    fps,
                    decisionFields({ verdict: 'accept', note: body.rationale }),
                  );
            return {
              result: relation === known ? 'duplicate' : 'applied',
              relation: await view(tx, project.id, relation),
            };
          }
          const { relation, recorded } = await acceptManual(
            tx,
            project.id,
            actor,
            fps,
            {
              from: body.from,
              to: body.to,
              rationale: body.rationale,
              confidence: body.confidence,
            },
            null,
          );
          return {
            result: recorded ? 'applied' : 'duplicate',
            relation: await view(tx, project.id, relation),
          };
        }

        const { project } = await policy.require(tx, actor, 'propose', projectRef);
        await tx.projects.lockForWrite(project.id);
        const projectFacts = await tx.facts.headProjectFacts(project.id);
        const valid = validateProposal(
          {
            type: body.type,
            from: body.from,
            to: body.to,
            confidence: body.confidence,
            rationale: body.rationale,
            evidence: body.evidence,
            question: body.question,
          },
          deps.analysis.pairAssessor(projectFacts),
        );
        if (!valid.ok) {
          throw new DomainError('validation-failed', `invalid proposal: ${valid.reason}`, {
            reason: valid.reason,
          });
        }
        const existing = await tx.relations.findByNaturalKey(
          project.id,
          valid.value.type,
          valid.value.from,
          valid.value.to,
        );
        const ctx: ProposalContext = {
          tx,
          projectId: project.id,
          actor,
          fps: headFingerprints(projectFacts),
          relations: new Map(
            existing
              ? [[naturalKey(existing.type, existing.fromRef, existing.toRef), existing]]
              : [],
          ),
          histories: new Map(
            existing
              ? [[existing.id, await tx.assertions.listForRelations(project.id, [existing.id])]]
              : [],
          ),
          declared:
            body.procedure === null && body.llmModel === null
              ? null
              : { procedure: body.procedure, llmModel: body.llmModel },
          submissionId: null,
        };
        const { effect, relation, assertion } = await applyProposal(ctx, valid.value);
        // The response reports the state before the owner's auto-accept rules ran (owner decision 19).
        const response = { result: effect, relation: await view(tx, project.id, relation) };
        if (assertion) {
          await autoAcceptRelations(ctx, [{ relation, assertion }], {
            procedure: deps.expectedProcedure(),
          });
        }
        return response;
      });
    },

    /**
     * `withdraw_proposal`: ends the caller's own live proposal; other
     * principals' proposals and decisions stay. A pipeline proposal is an
     * agent judgement partner analyses may have skipped the pair for, so
     * both endpoint models judge it again (`requeueAfterLoss`).
     *
     * @throws {DomainError} `conflict` without a live proposal of the caller
     */
    async withdrawProposal(
      actor: Actor,
      projectRef: string,
      relationId: RelationId,
    ): Promise<Relation> {
      return deps.store.write(async (tx) => {
        const { project } = await policy.require(tx, actor, 'propose', projectRef);
        await tx.projects.lockForWrite(project.id);
        const relation = await tx.relations.findInProject(project.id, relationId);
        if (!relation) throw new DomainError('not-found', 'relation not found');
        const history = await tx.assertions.listForRelations(project.id, [relation.id]);
        const own = currentStances(history).find(
          (a) => a.principalId === actor.principalId && a.kind === 'proposal',
        );
        if (!own) {
          throw new DomainError('conflict', 'you have no live proposal on this relation');
        }
        const projectFacts = await tx.facts.headProjectFacts(project.id);
        const ctx: ProposalContext = {
          tx,
          projectId: project.id,
          actor,
          fps: headFingerprints(projectFacts),
          relations: new Map([
            [naturalKey(relation.type, relation.fromRef, relation.toRef), relation],
          ]),
          histories: new Map([[relation.id, history]]),
          declared: null,
          submissionId: null,
        };
        const stored = await withdrawStance(ctx, relation, own, null);
        if (own.submissionId !== null) {
          await requeueAfterLoss(tx, actor, project.id, [
            modelOf(relation.fromRef),
            modelOf(relation.toRef),
          ]);
        }
        return view(tx, project.id, stored);
      });
    },
  };
}
