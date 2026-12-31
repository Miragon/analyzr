/**
 * The recompute under the trust rule (M6 S2c, decision 24.2), pure: plans of
 * `planRecompute` over the real rule tier, written by the real
 * `writeRecompute` into memory, so each plan runs over the state the
 * previous one left. A derived caller's unique call is a rule proposal with
 * its rationale; a rule decision on it ends when the caller turns derived;
 * human decisions stay; a modelled landscape plans exactly as before. The
 * dry run names the derived calls an owner's rule for derived calls would
 * accept in the write (M6 S2c-3), only the proposals the write records; a
 * trust review's dry run counts `ofProposed` among the calls accepted
 * before (M6 S2c-4); never one into a callee declared `reconstructed` or
 * `as-told` (owner decision 30 (2)). Such an acceptance settles its pair for the relations
 * tasks and makes both ends due for placement (S2b follow-up).
 */
import { extractFacts } from '@analyzr/bpmn-facts';
import {
  DERIVED_CALL_CONFIDENCE,
  MAX_IMPACT_ITEMS,
  type AutoAcceptRuleId,
  type Finding,
  type PrincipalId,
  type ProjectFacts,
  type RelationId,
} from '@analyzr/contracts';
import { generateCandidates, runRules } from '@analyzr/relations';
import { describe, expect, it } from 'vitest';

import type { AutoAcceptRuleRev } from '../../src/domain/auto-accept/evaluate.ts';
import { headFingerprints } from '../../src/domain/fingerprints.ts';
import { importImpact, relationImpact, relationsAfter } from '../../src/domain/import-impact.ts';
import type { AssertionRecord, RelationRecord, Tx } from '../../src/domain/ports.ts';
import { planRecompute, writeRecompute, type RecomputeInput } from '../../src/domain/recompute.ts';
import { naturalKey } from '../../src/domain/relation-state.ts';
import { FactsIndex } from '../../src/domain/facts-index.ts';
import { NO_ANSWERS, subjectVersion, type AnswerRow } from '../../src/domain/subject-answers.ts';
import { trustRationale, type ModelTrust } from '../../src/domain/trust.ts';
import { prepareRevision } from '../../src/domain/value-chain/document.ts';
import { headFactOrder } from '../../src/domain/fact-order.ts';
import { pipelineInputs } from '../../src/domain/value-chain/queue.ts';
import { OUTSIDE } from '../../src/domain/value-chain/steps.ts';
import { AUFTRAG_KEY, RECHNUNG_KEY, auftrag, rechnung } from '../support/amend-fixtures.ts';
import { AT, PROJECT, RULES, assertionId } from '../support/open-questions.ts';
import { NO_ENGINE, trustOfModels } from '../support/trust.ts';
import { chain } from '../support/value-chain.ts';
import { unboundedNamed } from '../support/named.ts';

const HUMAN = `prn_${'0'.repeat(21)}HUMAN` as PrincipalId;
const AGENT = `prn_${'0'.repeat(21)}AGENT` as PrincipalId;
const CALL = {
  type: 'call' as const,
  from: `${AUFTRAG_KEY}#Call_Rechnung`,
  to: `${RECHNUNG_KEY}#Process_Rechnung`,
};
const CALL_KEY = naturalKey(CALL.type, CALL.from, CALL.to);

async function landscape(
  engineless: boolean,
  callRechnung = 'Process_Rechnung',
): Promise<ProjectFacts> {
  return extracted([
    { key: AUFTRAG_KEY, xml: auftrag({ callRechnung, engineless }) },
    { key: RECHNUNG_KEY, xml: rechnung() },
  ]);
}

/** The head facts of the files, in key order. */
async function extracted(files: { key: string; xml: string }[]): Promise<ProjectFacts> {
  const models: ProjectFacts['models'] = [];
  for (const f of [...files].sort((a, b) => (a.key < b.key ? -1 : 1))) {
    const r = await extractFacts(f.xml, { modelKey: f.key });
    models.push({
      modelKey: f.key,
      factsVersion: r.factsVersion,
      processes: r.processes,
      facts: r.facts,
      messageFlows: r.messageFlows,
    });
  }
  return { models };
}

/** A project in memory: the plans' writes land here, and the next plan reads them. */
function memory() {
  let seq = 0;
  let ids = 0;
  const relations = new Map<RelationId, RelationRecord>();
  const assertions: AssertionRecord[] = [];
  let findings: Finding[] = [];
  const insert = (r: Omit<RelationRecord, 'createdAt' | 'updatedAt'>) => {
    const stored = { ...r, createdAt: AT, updatedAt: AT };
    relations.set(r.id, stored);
    return stored;
  };
  const update = (id: RelationId, patch: Partial<RelationRecord>) => {
    const r = relations.get(id);
    if (!r) throw new Error(`no relation ${id}`);
    const stored = { ...r, ...patch, version: r.version + 1 };
    relations.set(id, stored);
    return stored;
  };
  const tx = {
    events: {
      append: () => Promise.resolve(++seq),
      appendMany: (_p: unknown, events: readonly unknown[]) =>
        Promise.resolve(events.map(() => ++seq)),
    },
    relations: {
      insert: (r: Omit<RelationRecord, 'createdAt' | 'updatedAt'>) => Promise.resolve(insert(r)),
      insertMany: (rows: readonly Omit<RelationRecord, 'createdAt' | 'updatedAt'>[]) => {
        for (const r of rows) insert(r);
        return Promise.resolve();
      },
      update: (_p: unknown, id: RelationId, patch: Partial<RelationRecord>) =>
        Promise.resolve(update(id, patch)),
      updateMany: (
        _p: unknown,
        patches: readonly { id: RelationId; patch: Partial<RelationRecord> }[],
      ) => {
        for (const { id, patch } of patches) update(id, patch);
        return Promise.resolve();
      },
    },
    assertions: {
      insert: (a: AssertionRecord) => {
        assertions.push(a);
        return Promise.resolve();
      },
      insertMany: (rows: readonly AssertionRecord[]) => {
        assertions.push(...rows);
        return Promise.resolve();
      },
    },
    findings: {
      replace: (_p: unknown, f: readonly Finding[]) => {
        findings = [...f];
        return Promise.resolve();
      },
    },
  } as unknown as Pick<Tx, 'events' | 'relations' | 'assertions' | 'findings'>;
  const input = (
    projectFacts: ProjectFacts,
    trust: ReadonlyMap<string, ModelTrust>,
  ): RecomputeInput => ({
    projectId: PROJECT,
    rulesPrincipalId: RULES,
    projectFacts,
    rules: runRules(projectFacts),
    trust,
    relations: [...relations.values()],
    history: [...assertions].sort((a, b) => a.seq - b.seq),
  });
  return {
    input,
    async run(projectFacts: ProjectFacts, trust: ReadonlyMap<string, ModelTrust>) {
      const plan = planRecompute(input(projectFacts, trust));
      const derivedProposals = await writeRecompute(tx, PROJECT, plan, RULES);
      return { plan, derivedProposals };
    },
    relation: () =>
      [...relations.values()].find((r) => naturalKey(r.type, r.fromRef, r.toRef) === CALL_KEY),
    ruleStance: () =>
      assertions
        .filter((a) => a.principalId === RULES && a.relationId === memoryCallId())
        .sort((a, b) => a.seq - b.seq)
        .at(-1),
    /** An agent's proposal on the call (a claim assigned it), anchored to the head's fingerprints. */
    propose(projectFacts: ProjectFacts) {
      const fps = headFingerprints(projectFacts);
      assertions.push({
        id: assertionId(++ids),
        projectId: PROJECT,
        relationId: memoryRelation().id,
        seq: ++seq,
        kind: 'proposal',
        verdict: null,
        sourceKind: 'agent',
        principalId: AGENT,
        clientId: null,
        declared: null,
        submissionId: null,
        tier: 'semantic',
        confidence: 0.8,
        rationale: 'Agent',
        evidence: null,
        question: null,
        label: null,
        linkedRelationId: null,
        fromFp: fps.get('call', 'from', CALL.from) ?? null,
        toFp: fps.get('call', 'to', CALL.to) ?? null,
        fromHash: null,
        toHash: null,
      });
    },
    /** A human decision on the call, anchored to the head's fingerprints. */
    decide(projectFacts: ProjectFacts, verdict: 'accept' | 'reject' | 'hold') {
      const r = memoryRelation();
      const fps = headFingerprints(projectFacts);
      assertions.push({
        id: assertionId(++ids),
        projectId: PROJECT,
        relationId: r.id,
        seq: ++seq,
        kind: 'decision',
        verdict,
        sourceKind: 'human',
        principalId: HUMAN,
        clientId: 'analyzr-web',
        declared: null,
        submissionId: null,
        tier: null,
        confidence: null,
        rationale: verdict === 'accept' ? null : 'Mensch',
        evidence: null,
        question: null,
        label: null,
        linkedRelationId: null,
        fromFp: fps.get('call', 'from', CALL.from) ?? null,
        toFp: fps.get('call', 'to', CALL.to) ?? null,
        fromHash: null,
        toHash: null,
      });
    },
    findings: () => findings,
  };
  function memoryRelation(): RelationRecord {
    const r = [...relations.values()].find(
      (x) => naturalKey(x.type, x.fromRef, x.toRef) === CALL_KEY,
    );
    if (!r) throw new Error('the call is not stored');
    return r;
  }
  function memoryCallId(): RelationId {
    return memoryRelation().id;
  }
}

const derivedTrust = (facts: ProjectFacts) =>
  trustOfModels(facts, { [AUFTRAG_KEY]: { trust: NO_ENGINE } });

describe('the recompute under the trust rule', () => {
  it('inserts a derived caller’s unique call with a rule proposal that carries the rationale', async () => {
    const facts = await landscape(true);
    const m = memory();
    const { plan, derivedProposals } = await m.run(facts, derivedTrust(facts));
    expect(plan.derivedCalls).toEqual(new Set([CALL_KEY]));
    const step = plan.steps.find((s) => s.kind === 'derive' && s.target.fromRef === CALL.from);
    expect(step).toMatchObject({
      kind: 'derive',
      derivedCaller: true,
      assertion: {
        kind: 'proposal',
        verdict: null,
        sourceKind: 'rule',
        tier: 'key',
        confidence: DERIVED_CALL_CONFIDENCE,
        rationale: trustRationale(['no-engine']),
      },
    });
    expect(m.relation()).toMatchObject({
      status: 'proposed',
      tier: 'key',
      confidence: DERIVED_CALL_CONFIDENCE,
      attrs: { calledElement: 'Process_Rechnung', match: 'derived-caller' },
    });
    expect(derivedProposals).toEqual([
      { relationId: m.relation()?.id, assertionId: m.ruleStance()?.id },
    ]);
    // A second plan over the written state has nothing to do.
    const again = await m.run(facts, derivedTrust(facts));
    expect(again.plan.steps).toEqual([]);
    expect(again.derivedProposals).toEqual([]);
  });

  it('replaces the rule decision when the caller turns derived, and accepts again when it turns modelled', async () => {
    const facts = await landscape(true);
    const m = memory();
    await m.run(facts, trustOfModels(facts));
    expect(m.relation()).toMatchObject({ status: 'accepted', tier: 'rule' });
    const accepted = m.relation();

    // The dry run lists the call as proposed instead, with its acceptance until now.
    const impact = relationImpact(m.input(facts, derivedTrust(facts)), m.findings());
    expect(impact.callsProposed).toEqual({
      count: 1,
      items: [{ ...CALL, wasAccepted: true }],
      wasAccepted: 1,
      byReason: [{ reason: 'no-engine', count: 1 }],
    });
    expect(impact.proposalsAdded.count).toBe(0);
    expect(impact.acceptedCalls.count).toBe(0);

    const demoted = await m.run(facts, derivedTrust(facts));
    expect(demoted.derivedProposals).toHaveLength(1);
    expect(m.relation()).toMatchObject({ status: 'proposed', tier: 'key' });
    expect(m.relation()?.version).toBeGreaterThan(accepted?.version ?? 0);

    // Modelled again (a re-import): the proposal turns back into the rule's acceptance.
    const back = relationImpact(m.input(facts, trustOfModels(facts)), m.findings());
    expect(back.acceptedCalls).toEqual({ count: 1, items: [CALL] });
    expect(back.callsProposed.count).toBe(0);
    await m.run(facts, trustOfModels(facts));
    expect(m.relation()).toMatchObject({ status: 'accepted', tier: 'rule' });
    expect(m.ruleStance()).toMatchObject({ kind: 'decision', verdict: 'accept', rationale: null });
  });

  it('lists a new derived call as proposed, not as an added proposal', async () => {
    const facts = await landscape(true);
    const m = memory();
    const impact = relationImpact(m.input(facts, derivedTrust(facts)), []);
    expect(impact.callsProposed).toEqual({
      count: 1,
      items: [{ ...CALL, wasAccepted: false }],
      wasAccepted: 0,
      byReason: [{ reason: 'no-engine', count: 1 }],
    });
    expect(impact.proposalsAdded.items).not.toContainEqual(CALL);
  });

  it('keeps a human acceptance, the rule proposing behind it', async () => {
    const facts = await landscape(true);
    const m = memory();
    await m.run(facts, trustOfModels(facts));
    m.decide(facts, 'accept');
    await m.run(facts, derivedTrust(facts));
    expect(m.relation()?.status).toBe('accepted');
    expect(m.ruleStance()).toMatchObject({
      kind: 'proposal',
      tier: 'key',
      confidence: DERIVED_CALL_CONFIDENCE,
    });
  });

  it('keeps a human rejection with the same fingerprints, and a hold', async () => {
    for (const verdict of ['reject', 'hold'] as const) {
      const facts = await landscape(true);
      const m = memory();
      await m.run(facts, derivedTrust(facts));
      m.decide(facts, verdict);
      const { plan } = await m.run(facts, derivedTrust(facts));
      expect(m.relation()?.status).toBe(verdict === 'reject' ? 'rejected' : 'held');
      // The rule's proposal stands as it was: nothing to assert.
      expect(plan.steps.filter((s) => s.kind === 'derive' && s.assertion)).toEqual([]);
    }
  });

  it('drops the marker with the rule’s proposal when the rules no longer derive the call', async () => {
    const facts = await landscape(true);
    const m = memory();
    await m.run(facts, derivedTrust(facts));
    m.propose(facts);
    // The caller names another process now: the rule withdraws, the agent's proposal stays.
    const moved = await landscape(true, 'Process_Gibts_Nicht');
    const { plan } = await m.run(moved, derivedTrust(moved));
    expect(plan.steps.find((s) => s.kind === 'withdraw')).toMatchObject({ attrs: {} });
    expect(m.ruleStance()).toMatchObject({ kind: 'withdrawal' });
    expect(m.relation()).toMatchObject({ status: 'proposed', attrs: {} });
    expect(m.relation()?.attrs).not.toHaveProperty('match');
    expect(m.relation()?.attrs).not.toHaveProperty('calledElement');
    // Nothing left to do on the next run.
    expect((await m.run(moved, derivedTrust(moved))).plan.steps).toEqual([]);
  });

  it('drops the marker when the callee is deleted', async () => {
    const facts = await landscape(true);
    const m = memory();
    await m.run(facts, derivedTrust(facts));
    m.propose(facts);
    const callerOnly = { models: facts.models.filter((x) => x.modelKey === AUFTRAG_KEY) };
    await m.run(callerOnly, derivedTrust(callerOnly));
    expect(m.ruleStance()).toMatchObject({ kind: 'withdrawal' });
    expect(m.relation()?.status).toBe('proposed');
    expect(m.relation()?.attrs).not.toHaveProperty('match');
  });

  it('totals the calls only proposed past the cap, each under its caller’s first reason', async () => {
    /** A caller without the camunda namespace whose `n` call activities name the invoice process. */
    const caller = (process: string, n: number) =>
      `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" targetNamespace="http://example.org/bpmn" id="Defs_${process}">
  <bpmn:process id="${process}" isExecutable="false">
${Array.from({ length: n }, (_, i) => `    <bpmn:callActivity id="Call_${String(i)}" calledElement="Process_Rechnung" />`).join('\n')}
  </bpmn:process>
</bpmn:definitions>`;
    const facts = await extracted([
      { key: 'a/viele', xml: caller('Process_Viele', MAX_IMPACT_ITEMS + 1) },
      { key: 'b/token', xml: caller('Process_Token', 2) },
      { key: RECHNUNG_KEY, xml: rechnung() },
    ]);
    const m = memory();
    // Accepted while modelled, then both callers turn derived.
    await m.run(facts, trustOfModels(facts));
    const derived = trustOfModels(facts, {
      'a/viele': { trust: { class: 'derived', reasons: ['no-engine', 'agent-upload'] } },
      'b/token': { trust: { class: 'derived', reasons: ['agent-upload'] } },
    });
    const { callsProposed } = relationImpact(m.input(facts, derived), m.findings());
    expect(callsProposed.count).toBe(MAX_IMPACT_ITEMS + 3);
    expect(callsProposed.items).toHaveLength(MAX_IMPACT_ITEMS);
    expect(callsProposed.wasAccepted).toBe(MAX_IMPACT_ITEMS + 3);
    expect(callsProposed.byReason).toEqual([
      { reason: 'no-engine', count: MAX_IMPACT_ITEMS + 1 },
      { reason: 'agent-upload', count: 2 },
    ]);
  });

  it('plans a modelled landscape exactly as before the trust rule', async () => {
    const facts = await landscape(false);
    const m = memory();
    const legacy = new Map([...trustOfModels(facts)].map(([k, t]) => [k, { ...t, trust: null }]));
    const modelled = planRecompute(m.input(facts, trustOfModels(facts)));
    // The planned histories (M6 S2c-3) carry provisional assertion ids of their own.
    const { histories: _legacyHistories, ...legacyPlan } = planRecompute(m.input(facts, legacy));
    const { histories: _histories, ...modelledPlan } = modelled;
    expect(legacyPlan).toEqual(modelledPlan);
    expect(modelled.derivedCalls.size).toBe(0);
    const step = modelled.steps.find((s) => s.kind === 'derive' && s.target.fromRef === CALL.from);
    expect(step).toMatchObject({
      derivedCaller: false,
      assertion: {
        kind: 'decision',
        verdict: 'accept',
        tier: 'rule',
        confidence: 1,
        rationale: null,
      },
    });
  });
});

describe('the dry run’s acceptances by an owner’s rule for derived calls (M6 S2c-3)', () => {
  const RULE_ID = 'aar_01J9Z3N4X5Q6R7S8T9V0W1X2Y1' as AutoAcceptRuleId;
  const NAME = 'Aufrufe: Export ohne Engine';
  const rule = (extra: Partial<AutoAcceptRuleRev> = {}): AutoAcceptRuleRev => ({
    ruleId: RULE_ID,
    revision: 1,
    kind: 'relation',
    name: NAME,
    enabled: true,
    tier: 'key',
    minConfidence: DERIVED_CALL_CONFIDENCE,
    relationType: 'call',
    agentPrincipalId: null,
    llmModel: null,
    includeAdHoc: false,
    proposedBy: 'rule',
    derivedKind: 'export',
    converter: null,
    authorId: HUMAN,
    authorClientId: 'analyzr-web',
    authorIsOwner: true,
    order: 1,
    ...extra,
  });
  const exported = (facts: ProjectFacts, extra: Partial<ModelTrust> = {}) =>
    trustOfModels(facts, { [AUFTRAG_KEY]: { trust: NO_ENGINE, derivedKind: 'export', ...extra } });
  const none = new Map<string, number>();

  it('names the calls the rule would accept, by rule; nothing without the owner’s rules', async () => {
    const facts = await landscape(true);
    const m = memory();
    const impact = relationImpact(m.input(facts, exported(facts)), [], {
      rules: [rule()],
      liveNoLinks: none,
      answers: [],
    });
    expect(impact.callsProposed.count).toBe(1);
    expect(impact.autoAcceptedCalls).toEqual({
      count: 1,
      items: [{ ...CALL, ruleId: RULE_ID, ruleName: NAME }],
      ofProposed: 1,
      byRule: [{ ruleId: RULE_ID, ruleName: NAME, count: 1 }],
    });
    // Not an owner's dry run: absent.
    expect(relationImpact(m.input(facts, exported(facts)), []).autoAcceptedCalls).toBeUndefined();
    // An owner without such rules: none.
    expect(
      relationImpact(m.input(facts, exported(facts)), [], {
        rules: [],
        liveNoLinks: none,
        answers: [],
      }).autoAcceptedCalls,
    ).toEqual({ count: 0, items: [], ofProposed: 0, byRule: [] });
  });

  it('accepts nothing from another source, an agent upload, a conflicted target or with a no-link', async () => {
    const facts = await landscape(true);
    const m = memory();
    const cases: [ReadonlyMap<string, ModelTrust>, ReadonlyMap<string, number>][] = [
      [exported(facts, { derivedKind: 'converted', converter: 'normalize-bpmn@0.1.0' }), none],
      [
        exported(facts, { trust: { class: 'derived', reasons: ['no-engine', 'agent-upload'] } }),
        none,
      ],
      [exported(facts, { conflictedCalls: new Set(['Call_Rechnung']) }), none],
      [exported(facts), new Map([[CALL_KEY, 1]])],
      [trustOfModels(facts), none],
    ];
    for (const [trust, liveNoLinks] of cases) {
      expect(
        relationImpact(m.input(facts, trust), [], { rules: [rule()], liveNoLinks, answers: [] })
          .autoAcceptedCalls?.count,
      ).toBe(0);
    }
  });

  it('accepts no call into a callee declared reconstructed or as-told (owner decision 30 (2))', async () => {
    const facts = await landscape(true);
    const m = memory();
    const auto = { rules: [rule()], liveNoLinks: none, answers: [] };
    const callee = (derivedKind: ModelTrust['derivedKind']) =>
      trustOfModels(facts, {
        [AUFTRAG_KEY]: { trust: NO_ENGINE, derivedKind: 'export' },
        [RECHNUNG_KEY]: {
          trust: { class: 'derived', reasons: ['reconstructed'] },
          derivedKind,
        },
      });
    for (const kind of ['reconstructed', 'as-told'] as const) {
      const impact = relationImpact(m.input(facts, callee(kind)), [], auto);
      expect(impact.callsProposed.count, kind).toBe(1);
      expect(impact.autoAcceptedCalls, kind).toEqual({
        count: 0,
        items: [],
        ofProposed: 0,
        byRule: [],
      });
      // „Zurück in die Prüfung“'s dry run (M6 S2c-4) reads the same mirror.
      const reviewed = relationImpact(m.input(facts, callee(kind)), [], auto, 'was-accepted');
      expect(reviewed.autoAcceptedCalls?.count, kind).toBe(0);
    }
    // The control: the same call into an export callee.
    expect(
      relationImpact(m.input(facts, callee('export')), [], auto).autoAcceptedCalls?.count,
    ).toBe(1);
  });

  it('leaves a call to a person where somebody answered a question about it (M6 S7)', async () => {
    const facts = await landscape(true);
    const input = memory().input(facts, exported(facts));
    const answer = (subjectVersion: string | null): AnswerRow => ({
      id: 'oqa_1',
      subjectType: 'ref',
      subjectId: CALL.from,
      questionKind: 'call-target-unknown',
      questionText: 'Welchen Prozess ruft „Rechnung“ auf?',
      subjectVersion,
      kind: 'answer',
      answerText: 'Die Rechnungsstellung.',
      seq: 3,
      createdAt: new Date(0),
      withdrawal: null,
    });
    const accepted = (...answers: AnswerRow[]) =>
      relationImpact(input, [], { rules: [rule()], liveNoLinks: none, answers }).autoAcceptedCalls
        ?.count;
    // Read over the facts the import would write: an answer about the element as it will be.
    const now = subjectVersion(new FactsIndex(facts), {
      kind: 'call-target-unknown',
      subject: { type: 'ref', id: CALL.from },
    });
    expect(now).not.toBeNull();
    expect(accepted(answer(now))).toBe(0);
    expect(accepted(answer('f'.repeat(64)))).toBe(1);
    // Nor where somebody only described the process: no agent judged the rule tier's proposal.
    const whole = facts.models.flatMap((m) => m.processes).find((p) => p.ref === CALL.to);
    if (!whole) throw new Error('the called process is in the landscape');
    const subject = { type: 'process' as const, id: whole.ref };
    const described = subjectVersion(new FactsIndex(facts), {
      kind: 'undocumented-process',
      subject,
    });
    expect(described).not.toBeNull();
    expect(
      accepted({
        ...answer(described),
        subjectType: 'process',
        subjectId: whole.ref,
        questionKind: 'undocumented-process',
      }),
    ).toBe(0);
  });

  it('counts a proposal the rule tier asserts again apart from callsProposed (ofProposed)', async () => {
    const facts = await landscape(true);
    const m = memory();
    // First uploaded with an agent token: proposed, never accepted by a rule.
    await m.run(
      facts,
      exported(facts, { trust: { class: 'derived', reasons: ['no-engine', 'agent-upload'] } }),
    );
    expect(m.relation()).toMatchObject({ status: 'proposed', tier: 'key' });
    // A human uploads it again: the reasons change, so the proposal is asserted again.
    const impact = relationImpact(m.input(facts, exported(facts)), m.findings(), {
      rules: [rule()],
      liveNoLinks: none,
      answers: [],
    });
    expect(impact.callsProposed.count).toBe(0);
    expect(impact.autoAcceptedCalls).toMatchObject({ count: 1, ofProposed: 0 });
  });

  it('counts ofProposed among the calls accepted before for a trust review (M6 S2c-4)', async () => {
    const facts = await landscape(true);
    const auto = { rules: [rule()], liveNoLinks: none, answers: [] };
    // A new call: proposed, never accepted before.
    const fresh = memory();
    const imported = relationImpact(fresh.input(facts, exported(facts)), [], auto);
    expect(imported.autoAcceptedCalls).toMatchObject({ count: 1, ofProposed: 1 });
    const reviewed = relationImpact(fresh.input(facts, exported(facts)), [], auto, 'was-accepted');
    expect(reviewed.callsProposed.wasAccepted).toBe(0);
    expect(reviewed.autoAcceptedCalls).toMatchObject({ count: 1, ofProposed: 0 });
    // A call the rule tier accepted while its caller counted as modelled: among `toProposed`.
    const legacy = memory();
    await legacy.run(facts, trustOfModels(facts));
    expect(legacy.relation()).toMatchObject({ status: 'accepted', tier: 'rule' });
    const back = relationImpact(
      legacy.input(facts, exported(facts)),
      legacy.findings(),
      auto,
      'was-accepted',
    );
    expect(back.callsProposed.wasAccepted).toBe(1);
    expect(back.autoAcceptedCalls).toMatchObject({ count: 1, ofProposed: 1 });
  });

  it('settles the calls the rule accepts for the relations tasks: no pair to judge (S2b follow-up)', async () => {
    const facts = await landscape(true);
    const m = memory();
    const input = m.input(facts, exported(facts));
    // the derived call is a candidate the caller's claim is assigned (candidates know no trust
    // rule: its basis is `rule`, which the rule tier's acceptance normally settles)
    expect(
      generateCandidates(facts, AUFTRAG_KEY).find(
        (c) => naturalKey(c.type, c.from, c.to) === CALL_KEY,
      )?.basis,
    ).toBe('rule');
    const pairs = (auto?: {
      rules: AutoAcceptRuleRev[];
      liveNoLinks: Map<string, number>;
      answers: AnswerRow[];
    }) =>
      importImpact(
        input,
        [],
        [
          {
            modelKey: AUFTRAG_KEY,
            previousFactsHash: null,
            factsHash: 'h',
            previousProcesses: [],
            processes: [],
            trust: NO_ENGINE,
          },
        ],
        [],
        auto,
        {
          judgements: [],
          before: new Map(),
          answers: { before: NO_ANSWERS, after: () => NO_ANSWERS },
          procedure: { id: 'analyzr-relations', version: '0.2.0' },
          open: new Map(),
          doneFactsHash: () => null,
          namedAfter: unboundedNamed((key) => generateCandidates(facts, key)),
        },
      ).relationsTasks.pairs;
    // the rule accepts it in the write, so the claim after it leaves the pair alone
    expect(pairs()).toBe(pairs({ rules: [rule()], liveNoLinks: none, answers: [] }) + 1);
    expect(pairs({ rules: [], liveNoLinks: none, answers: [] })).toBe(pairs());
    // relationsAfter alone is the plan's: the call proposed
    expect(relationsAfter(input, planRecompute(input)).get(CALL_KEY)?.status).toBe('proposed');
  });

  it('makes both ends of a call the rule accepts due for placement (neighbours, S2b follow-up)', async () => {
    const facts = await landscape(true);
    const m = memory();
    const input = m.input(facts, exported(facts));
    const structure = prepareRevision(
      chain({ steps: [{ id: 'step-a', name: 'Vertrieb' }] }),
    ).structure;
    const live = new Map([
      ['step-a', 1],
      [OUTSIDE, 1],
    ]);
    const procedure = { id: 'analyzr-placements', version: '0.1.0' };
    // Every process judged on the head before (no relation yet): nothing due.
    const ordered = headFactOrder(facts);
    const before = pipelineInputs(
      { structure, live, processFacts: ordered.filter((f) => f.kind === 'process') },
      [],
      new Map(),
      ordered,
      [],
      new Map(),
      new Map(),
      procedure,
    );
    const chainInput = {
      valueChainId: 'vch_X' as const,
      structure,
      live,
      placements: [],
      histories: new Map(),
      rows: new Map(before.open.map((ref) => [ref, { inputHash: before.hashOf(ref) }])),
      openTask: null,
      claimed: new Map(),
      procedure,
      rulesPrincipalId: RULES,
      headFacts: facts,
      headChange: true,
      triggered: true,
    };
    const task = (auto?: {
      rules: AutoAcceptRuleRev[];
      liveNoLinks: Map<string, number>;
      answers: AnswerRow[];
    }) =>
      importImpact(
        input,
        [],
        [],
        [],
        auto,
        {
          judgements: [],
          before: new Map(),
          answers: { before: NO_ANSWERS, after: () => NO_ANSWERS },
          procedure: { id: 'analyzr-relations', version: '0.2.0' },
          open: new Map(),
          doneFactsHash: () => null,
          namedAfter: () => () => [],
        },
        chainInput,
      ).placementTask;
    // Only proposed without the owner's rules (a non-owner's preview): no neighbours.
    expect(task()).toEqual({ outcome: 'nothing-due', due: 0, newlyDue: 0, again: 0 });
    // The rule accepts it in the write: the caller's process and the callee are neighbours.
    expect(task({ rules: [rule()], liveNoLinks: none, answers: [] })).toEqual({
      outcome: 'queued',
      due: 2,
      newlyDue: 2,
      again: 2,
    });
  });

  it('is not retroactive: a proposal written before is not recorded again', async () => {
    const facts = await landscape(true);
    const m = memory();
    await m.run(facts, exported(facts));
    expect(m.relation()).toMatchObject({ status: 'proposed', tier: 'key' });
    expect(
      relationImpact(m.input(facts, exported(facts)), m.findings(), {
        rules: [rule()],
        liveNoLinks: none,
        answers: [],
      }).autoAcceptedCalls?.count,
    ).toBe(0);
  });
});
