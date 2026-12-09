/**
 * Project-wide recomputation after an ingest or a delete (CONCEPT §2, §3):
 * run the rule tier over the head facts, apply the trust rule (M6 S2c,
 * `trust.ts`), record the rule's assertions, recompute every relation's
 * status and endpoint state, and replace the findings. Since M6 S2b (§3.5)
 * in two parts: the pure {@link planRecompute} over the head facts, the
 * models' trust, the relations and their histories, and
 * {@link writeRecompute}, which performs the plan inside the writing
 * transaction in the order the recompute always wrote. The import's dry run
 * plans over the would-be head facts and writes nothing.
 */
import { isDeepStrictEqual } from 'node:util';

import {
  DERIVED_CALLER_MATCH,
  newId,
  type AssertionId,
  type Finding,
  type PrincipalId,
  type ProjectFacts,
  type ProjectId,
  type RelationId,
  type RelationType,
} from '@analyzr/contracts';

import { headFingerprints } from './fingerprints.ts';
import { ascendingIds } from './ids.ts';
import type { AnalysisPort, AssertionRecord, RelationRecord, RuleOutput, Tx } from './ports.ts';
import {
  assertionEvent,
  assertionRecord,
  byRelation,
  derivedState,
  endpointChangedEvent,
  naturalKey,
  refreshPatch,
  type AssertionInput,
  type DerivedState,
} from './relation-state.ts';
import { currentStances, decisionsInForce, type AssertionView } from './status.ts';
import { applyTrust, trustByModel, type ModelTrust } from './trust.ts';

export interface RecomputeContext {
  tx: Tx;
  projectId: ProjectId;
  /** The system principal `analyzr-rules` that rule assertions are recorded under. */
  rulesPrincipalId: PrincipalId;
  analysis: Pick<AnalysisPort, 'runRules'>;
}

export interface RecomputeSummary {
  /** New rule assertions (proposals and decisions). */
  asserted: number;
  withdrawn: number;
  endpointChanges: number;
  findings: number;
}

interface DesiredAssertion {
  kind: 'proposal' | 'decision';
  verdict: 'accept' | null;
  tier: AssertionView['tier'];
  confidence: number | null;
  fromFp: string | null;
  toFp: string | null;
  /** The trust rule's rationale of a derived caller's call (M6 S2c); `null` otherwise. */
  rationale: string | null;
}

/**
 * An assertion of a recompute's history: what status reads, its rationale,
 * and its question (the dry run's auto-accept safeguards read it, M6 S2c-3).
 */
export type HistoryAssertion = AssertionView & {
  relationId: RelationId;
  rationale: string | null;
  question?: string | null;
};

function matches(stance: HistoryAssertion, desired: DesiredAssertion): boolean {
  return (
    stance.kind === desired.kind &&
    stance.verdict === desired.verdict &&
    stance.tier === desired.tier &&
    stance.confidence === desired.confidence &&
    stance.fromFp === desired.fromFp &&
    stance.toFp === desired.toFp &&
    (stance.rationale ?? null) === desired.rationale
  );
}

/** What a recompute reads: the head facts with the rule tier's result, the relations, their histories. */
export interface RecomputeInput {
  projectId: ProjectId;
  rulesPrincipalId: PrincipalId;
  projectFacts: ProjectFacts;
  /** The rule tier over `projectFacts` (`AnalysisPort.runRules`), before the trust rule. */
  rules: RuleOutput;
  /**
   * The trust of every live model of `projectFacts` by key (M6 S2c,
   * `trust.ts`): required, so every planner applies the trust rule.
   */
  trust: ReadonlyMap<string, ModelTrust>;
  relations: readonly RelationRecord[];
  /** Every assertion of the project's relations, in seq order. */
  history: readonly HistoryAssertion[];
}

type RelationTarget = Pick<RelationRecord, 'id' | 'type' | 'fromRef' | 'toRef'>;

/** One write of a recompute, in the order {@link writeRecompute} performs them. */
export type RecomputeStep =
  /**
   * A relation the rules derive: its rule assertion when the stance changes,
   * the row of a new relation (its state with that assertion), or the
   * relation's changed attributes.
   */
  | {
      kind: 'derive';
      target: RelationTarget;
      assertion: AssertionInput | null;
      insert: { state: DerivedState; attrs: RelationRecord['attrs'] } | null;
      attrs: RelationRecord['attrs'] | null;
      /** The relation before the run; `null` for a new one. */
      before: RelationRecord | null;
      /** A unique call from a derived model, proposed by the trust rule (M6 S2c). */
      derivedCaller: boolean;
    }
  /**
   * A rule stance the rules no longer derive, withdrawn; `attrs` without the
   * trust rule's marker when it was a derived caller's proposal (M6 S2c).
   */
  | {
      kind: 'withdraw';
      relation: RelationRecord;
      assertion: AssertionInput;
      attrs: RelationRecord['attrs'] | null;
    }
  /** A relation's derived state, written because it changed or got a new assertion. */
  | { kind: 'refresh'; relation: RelationRecord; patch: DerivedState; endpointChanged: boolean };

export interface RecomputePlan {
  steps: RecomputeStep[];
  findings: Finding[];
  summary: RecomputeSummary;
  /** Natural keys of the unique calls from derived models the rules propose (M6 S2c). */
  derivedCalls: ReadonlySet<string>;
  /**
   * Every relation's history after the plan, by relation id (a new relation
   * by its placeholder id), the planned assertions with provisional ids and
   * seqs: what the dry run's auto-accept evaluation reads (M6 S2c-3).
   */
  histories: ReadonlyMap<string, readonly HistoryAssertion[]>;
}

/**
 * Rule assertions follow the rules: on every run the rule tier re-derives its
 * relations. For each derived relation the rule principal holds exactly one
 * live stance, re-asserted when tier, confidence, endpoint fingerprints or
 * rationale change:
 * - an unambiguous `call` from a modelled caller is a rule decision `accept`
 *   (decision 9 as amended by 24.2 and 25.2: the only decision the rule tier
 *   may make), unless a human has decided the relation; then the rule only
 *   proposes, so a human rejection stays until the endpoints change;
 * - an unambiguous `call` from a derived caller (the trust rule, applied
 *   here first) is a rule proposal, tier `key`, 0.9, with its rationale; a
 *   rule decision on it from before ends, since a later rule proposal ends
 *   the rule's decision;
 * - everything else (key-tier messages and signals, ambiguous calls) is a
 *   rule proposal.
 * A rule stance the rules no longer derive is withdrawn, except an
 * acceptance whose endpoint is missing (deleted model or element): it stays
 * accepted with `endpoint_state = missing`, an open item.
 *
 * Pure: the new assertions get provisional seqs after every stored one, in
 * the order they will be written, so the states computed here are the ones
 * the writer stores (status reads only the order of a relation's history).
 * A new relation has a placeholder id (`rel_planned…`) until the writer
 * inserts it. The withdrawals and refreshes come in natural key order
 * (type, `from`, `to`; UTF-16 code units), whatever order `relations` comes
 * in (owner decision 38): the store's order changes with its statistics and
 * the rows' placement, and the events and seqs must not.
 */
export function planRecompute(input: RecomputeInput): RecomputePlan {
  const { projectId, rulesPrincipalId, projectFacts } = input;
  const rules = applyTrust(input.rules, input.trust);
  const derivedCalls = new Set<string>();
  const summary: RecomputeSummary = { asserted: 0, withdrawn: 0, endpointChanges: 0, findings: 0 };
  const steps: RecomputeStep[] = [];

  const fps = headFingerprints(projectFacts);
  /** Head fingerprints of both endpoints, by the fact kinds of the relation type. */
  const endpointsOf = (r: { type: RelationType; fromRef: string; toRef: string }) => ({
    from: fps.get(r.type, 'from', r.fromRef),
    to: fps.get(r.type, 'to', r.toRef),
  });

  const relations = new Map<string, RelationRecord>();
  for (const r of [...input.relations].sort(byNaturalKey)) {
    relations.set(naturalKey(r.type, r.fromRef, r.toRef), r);
  }
  const history = byRelation<HistoryAssertion>(input.history);
  let seq = input.history.reduce((m, a) => Math.max(m, a.seq), 0);
  let planCount = 0;
  /** The view of a planned assertion in its relation's history. */
  const planned = (relationId: RelationId, a: AssertionInput) =>
    ({
      ...a,
      id: newId('assertion'),
      projectId,
      relationId,
      seq: ++seq,
    }) satisfies AssertionRecord;
  /** Relations with a new assertion in this run (their version moves). */
  const touched = new Set<string>();

  const ruleInput = (
    a: Pick<
      AssertionRecord,
      'kind' | 'verdict' | 'tier' | 'confidence' | 'fromFp' | 'toFp' | 'rationale'
    >,
  ): AssertionInput => ({
    ...a,
    sourceKind: 'rule' as const,
    principalId: rulesPrincipalId,
    clientId: null,
    declared: null,
    submissionId: null,
    evidence: null,
    question: null,
    label: null,
    linkedRelationId: null,
    fromHash: null,
    toHash: null,
  });

  // 1. Derived relations: create, re-assert or leave as they are.
  const derived = new Set<string>();
  for (const d of rules.relations) {
    const key = naturalKey(d.type, d.from, d.to);
    if (derived.has(key)) continue;
    derived.add(key);
    if (d.derivedCaller) derivedCalls.add(key);

    const existing = relations.get(key);
    // A new relation's id comes from the writer, right before its event, as it always did:
    // ids of one millisecond do not sort by creation, and some readers list by id.
    const id = existing?.id ?? (`rel_planned${String(++planCount)}` as RelationId);
    const hist = history.get(id) ?? [];
    const stances = currentStances(hist);
    const ruleStance = stances.find((s) => s.principalId === rulesPrincipalId);
    const humanDecided = decisionsInForce(hist).some((s) => s.principalId !== rulesPrincipalId);
    // The policy limits rule decisions to `call` relations (CONCEPT §2).
    const decide = d.status === 'accepted' && d.type === 'call' && !humanDecided;
    const target = { id, type: d.type, fromRef: d.from, toRef: d.to };
    const current = endpointsOf(target);
    const desired: DesiredAssertion = {
      kind: decide ? 'decision' : 'proposal',
      verdict: decide ? 'accept' : null,
      tier: d.tier,
      confidence: d.confidence,
      fromFp: current.from ?? null,
      toFp: current.to ?? null,
      rationale: d.rationale,
    };

    const assertion = ruleStance && matches(ruleStance, desired) ? null : ruleInput(desired);
    if (assertion) {
      hist.push(planned(id, assertion));
      history.set(id, hist);
      touched.add(id);
      summary.asserted++;
    }

    let insert: { state: DerivedState; attrs: RelationRecord['attrs'] } | null = null;
    let attrs: RelationRecord['attrs'] | null = null;
    if (!existing) {
      const state = derivedState({ tier: d.tier }, hist, current);
      insert = { state, attrs: d.attrs };
      // Not in `relations`: steps 2 and 3 skip a new relation (its row holds the final state).
    } else if (!isDeepStrictEqual(existing.attrs, d.attrs)) {
      attrs = d.attrs;
      relations.set(key, { ...existing, attrs: d.attrs });
    }
    if (assertion || insert || attrs) {
      steps.push({
        kind: 'derive',
        target,
        assertion,
        insert,
        attrs,
        before: existing ?? null,
        derivedCaller: d.derivedCaller,
      });
    }
  }

  // 2. Rule stances the rules no longer derive.
  for (const [key, relation] of relations) {
    if (derived.has(key)) continue;
    const hist = history.get(relation.id) ?? [];
    const ruleStance = currentStances(hist).find((s) => s.principalId === rulesPrincipalId);
    if (!ruleStance) continue;
    const current = endpointsOf(relation);
    const missing = current.from === undefined || current.to === undefined;
    if (ruleStance.kind === 'decision' && missing) continue;
    const withdrawal = ruleInput({
      kind: 'withdrawal',
      verdict: null,
      tier: null,
      confidence: null,
      fromFp: current.from ?? null,
      toFp: current.to ?? null,
      rationale: null,
    });
    // The marker names the rule's proposal; it goes with it, so a relation that stays open
    // (an agent proposes it too) no longer reads as a unique call from a derived model.
    const attrs = withoutDerivedMarker(relation.attrs);
    if (attrs) relations.set(key, { ...relation, attrs });
    steps.push({ kind: 'withdraw', relation, assertion: withdrawal, attrs });
    hist.push(planned(relation.id, withdrawal));
    history.set(relation.id, hist);
    touched.add(relation.id);
    summary.withdrawn++;
  }

  // 3. Status, tier and endpoint state of every relation.
  for (const relation of relations.values()) {
    const { patch, changed, endpointChanged } = refreshPatch(
      relation,
      history.get(relation.id) ?? [],
      endpointsOf(relation),
    );
    if (!changed && !touched.has(relation.id)) continue;
    steps.push({ kind: 'refresh', relation, patch, endpointChanged });
    if (endpointChanged) summary.endpointChanges++;
  }

  summary.findings = rules.findings.length;
  return { steps, findings: rules.findings, summary, derivedCalls, histories: history };
}

const byCodePoint = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Natural key order (type, `from`, `to`), so the plan does not follow the store's order. */
function byNaturalKey(a: RelationTarget, b: RelationTarget): number {
  return (
    byCodePoint(a.type, b.type) ||
    byCodePoint(a.fromRef, b.fromRef) ||
    byCodePoint(a.toRef, b.toRef)
  );
}

/**
 * The attributes without the trust rule's marker (`match` `derived-caller`
 * and the `calledElement` it adds, `trust.ts`); `null` without a marker.
 */
function withoutDerivedMarker(attrs: RelationRecord['attrs']): RelationRecord['attrs'] | null {
  if (attrs['match'] !== DERIVED_CALLER_MATCH) return null;
  const { match: _match, calledElement: _calledElement, ...rest } = attrs;
  return rest;
}

/** A rule proposal of a unique call from a derived model that a recompute recorded (M6 S2c). */
export interface DerivedProposal {
  relationId: RelationId;
  assertionId: AssertionId;
}

/**
 * Performs a plan inside the writing transaction, in the recompute's order:
 * the derived relations (each assertion's event before its relation row,
 * the assertion after it), the withdrawals, the refreshes (each with its
 * `relation.endpoint_changed`), then the findings.
 *
 * Each run of consecutive steps of one kind is written in a few statements
 * (owner decision 35): its events in one `events.appendMany` (one seq
 * allocation, the seqs in the plan's order, so the states the plan computed
 * hold), its new relations, attribute and state updates and assertions in
 * multi-row statements of up to 1,000 rows. The rows, seqs and events are
 * those one statement per row wrote (`recompute-golden.test.ts`).
 *
 * @returns the rule proposals of unique calls from derived models it recorded
 */
export async function writeRecompute(
  tx: Pick<Tx, 'events' | 'relations' | 'assertions' | 'findings'>,
  projectId: ProjectId,
  plan: RecomputePlan,
  rulesPrincipalId: PrincipalId,
): Promise<DerivedProposal[]> {
  const derivedProposals: DerivedProposal[] = [];
  for (const run of runsOf(plan.steps)) {
    switch (run.kind) {
      case 'derive':
        derivedProposals.push(...(await writeDerived(tx, projectId, run.steps)));
        break;
      case 'withdraw':
        await writeWithdrawals(tx, projectId, run.steps);
        break;
      case 'refresh':
        await writeRefreshes(tx, projectId, run.steps, rulesPrincipalId);
        break;
    }
  }
  await tx.findings.replace(projectId, plan.findings);
  return derivedProposals;
}

type StepOf<K extends RecomputeStep['kind']> = Extract<RecomputeStep, { kind: K }>;

/** A run of consecutive steps of one kind. */
type StepRun = {
  [K in RecomputeStep['kind']]: { kind: K; steps: StepOf<K>[] };
}[RecomputeStep['kind']];

/** The plan's steps as runs of one kind, in order (a plan has one run of each kind). */
function runsOf(steps: readonly RecomputeStep[]): StepRun[] {
  const runs: { kind: RecomputeStep['kind']; steps: RecomputeStep[] }[] = [];
  for (const step of steps) {
    const last = runs.at(-1);
    if (last?.kind === step.kind) last.steps.push(step);
    else runs.push({ kind: step.kind, steps: [step] });
  }
  return runs as StepRun[];
}

/**
 * Derived relations: the assertions' events, the new relations' rows, the
 * changed attributes, then the assertions.
 */
async function writeDerived(
  tx: Pick<Tx, 'events' | 'relations' | 'assertions'>,
  projectId: ProjectId,
  steps: readonly StepOf<'derive'>[],
): Promise<DerivedProposal[]> {
  // A new relation's id comes from the writer, in the plan's order, as it always did.
  const ids = ascendingIds('relation', steps.filter((step) => !step.before).length);
  let next = 0;
  const targets = steps.map((step) =>
    step.before ? step.target : { ...step.target, id: ids[next++]! },
  );
  const asserted = steps.flatMap((step, i) =>
    step.assertion ? [{ step, target: targets[i]!, input: step.assertion }] : [],
  );
  const seqs = await tx.events.appendMany(
    projectId,
    asserted.map((a) => assertionEvent(a.target, a.input)),
  );
  const assertionIds = ascendingIds('assertion', asserted.length);
  const assertions = asserted.map((a, i) =>
    assertionRecord(projectId, a.target, a.input, seqs[i]!, assertionIds[i]),
  );
  await tx.relations.insertMany(
    steps.flatMap((step, i) =>
      step.insert
        ? [
            {
              ...targets[i]!,
              projectId,
              ...step.insert.state,
              version: 1,
              attrs: step.insert.attrs,
            },
          ]
        : [],
    ),
  );
  await tx.relations.updateMany(
    projectId,
    steps.flatMap((step, i) =>
      !step.insert && step.attrs ? [{ id: targets[i]!.id, patch: { attrs: step.attrs } }] : [],
    ),
  );
  await tx.assertions.insertMany(assertions);
  return asserted.flatMap((a, i) =>
    a.step.derivedCaller && a.input.kind === 'proposal'
      ? [{ relationId: a.target.id, assertionId: assertions[i]!.id }]
      : [],
  );
}

/** Withdrawals: their events, the attributes without the trust rule's marker, the assertions. */
async function writeWithdrawals(
  tx: Pick<Tx, 'events' | 'relations' | 'assertions'>,
  projectId: ProjectId,
  steps: readonly StepOf<'withdraw'>[],
): Promise<void> {
  const seqs = await tx.events.appendMany(
    projectId,
    steps.map((step) => assertionEvent(step.relation, step.assertion)),
  );
  await tx.relations.updateMany(
    projectId,
    steps.flatMap((step) =>
      step.attrs ? [{ id: step.relation.id, patch: { attrs: step.attrs } }] : [],
    ),
  );
  const assertionIds = ascendingIds('assertion', steps.length);
  await tx.assertions.insertMany(
    steps.map((step, i) =>
      assertionRecord(projectId, step.relation, step.assertion, seqs[i]!, assertionIds[i]),
    ),
  );
}

/** Refreshes: the derived states, then each changed endpoint state's event. */
async function writeRefreshes(
  tx: Pick<Tx, 'events' | 'relations'>,
  projectId: ProjectId,
  steps: readonly StepOf<'refresh'>[],
  rulesPrincipalId: PrincipalId,
): Promise<void> {
  await tx.relations.updateMany(
    projectId,
    steps.map((step) => ({ id: step.relation.id, patch: step.patch })),
  );
  await tx.events.appendMany(
    projectId,
    steps
      .filter((step) => step.endpointChanged)
      .map((step) =>
        endpointChangedEvent(step.relation, step.patch, {
          principalId: rulesPrincipalId,
          clientId: null,
        }),
      ),
  );
}

/**
 * {@link planRecompute} over the stored head and the models' trust, then
 * {@link writeRecompute}.
 */
export async function recomputeProject(
  ctx: RecomputeContext,
): Promise<{ summary: RecomputeSummary; derivedProposals: DerivedProposal[] }> {
  const { tx, projectId, rulesPrincipalId } = ctx;
  const projectFacts = await tx.facts.headProjectFacts(projectId);
  const plan = planRecompute({
    projectId,
    rulesPrincipalId,
    projectFacts,
    rules: ctx.analysis.runRules(projectFacts),
    trust: trustByModel(await tx.revisions.headTrustRows(projectId)),
    relations: await tx.relations.all(projectId),
    history: await tx.assertions.listForProject(projectId),
  });
  const derivedProposals = await writeRecompute(tx, projectId, plan, rulesPrincipalId);
  return { summary: plan.summary, derivedProposals };
}
