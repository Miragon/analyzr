/**
 * The owner's writes over many items in multi-row statements (owner
 * decision 38's second choice, „Später eigener PR“): the auto-accept rules'
 * "apply" (`acceptRelations`, `acceptPlacements`), the revocation of their
 * acceptances (`revokeRelationAcceptances`, `revokePlacementAcceptances`)
 * and a token revocation's withdrawals on the relation side
 * (`withdrawRelationProposalsOf`) write exactly what one statement per row
 * wrote (`test/support/row-by-row.ts`, the code they replaced): each pair
 * on memories of its own with the same content, compared by results, the
 * events in seq order with their payloads, every relation or placement with
 * its state and version, and every assertion with its seq; ids replaced by
 * natural keys and seqs. Covered: endpoint changes either way, a relation
 * with several stances, an endpoint missing, a subject written twice in one
 * write (two acceptances in force, revoked together; the later first, both
 * revocations changing its endpoint state), the store reading relations in
 * reverse, nothing to write. The pure planners
 * (`planRelationAssertions`, `planPlacementAssertions`) are pinned on their
 * own: order, a version move per step, the endpoint events, the rounds of a
 * subject written twice.
 */
import type {
  AssertionId,
  AutoAcceptRuleId,
  PrincipalId,
  ProjectFacts,
  Ref,
  RelationId,
  RelationType,
  SubmissionId,
  ValueChainId,
} from '@analyzr/contracts';
import { describe, expect, it, vi } from 'vitest';

import type { Actor } from '../../src/domain/actor.ts';
import type { AutoAcceptRuleRev } from '../../src/domain/auto-accept/evaluate.ts';
import {
  acceptPlacements,
  acceptRelations,
  relationAcceptance,
  relationRevocation,
  revokePlacementAcceptances,
  revokeRelationAcceptances,
  type MarkedDecision,
} from '../../src/domain/auto-accept/record.ts';
import { headFingerprints } from '../../src/domain/fingerprints.ts';
import { updateRounds } from '../../src/domain/ids.ts';
import type {
  AssertionRecord,
  EventInput,
  PlacementAssertionRecord,
  PlacementRecord,
  RelationPatch,
  RelationRecord,
  StoredAssertion,
  Tx,
  ValueChainRecord,
} from '../../src/domain/ports.ts';
import {
  byRelation,
  planRelationAssertions,
  writeRelationAssertions,
} from '../../src/domain/relation-state.ts';
import { withdrawRelationProposalsOf } from '../../src/domain/revocation.ts';
import { currentStances } from '../../src/domain/status.ts';
import { loadChainState } from '../../src/domain/value-chain/chain-state.ts';
import { byPlacement, placementKey } from '../../src/domain/value-chain/placement-state.ts';
import {
  applyPlacementProposal,
  type PlacementContext,
} from '../../src/domain/value-chain/placements.ts';
import { AT, PROJECT, RULES, assertion } from '../support/open-questions.ts';
import {
  CHAIN,
  HUMAN,
  normalized as normalizedPlacements,
  placementMemory,
  type MemoryEvent,
  type MemoryHead,
  type PlacementMemory,
} from '../support/placement-memory.ts';
import {
  acceptPlacementsRowByRow,
  acceptRelationsRowByRow,
  revokePlacementAcceptancesRowByRow,
  revokeRelationAcceptancesRowByRow,
  withdrawRelationProposalsOfRowByRow,
} from '../support/row-by-row.ts';

// The placement writes read the chain's endpoints through loadChainState: here the memory's head.
vi.mock(import('../../src/domain/value-chain/chain-state.ts'), async (importOriginal) => ({
  ...(await importOriginal()),
  loadChainState: vi.fn(),
}));

const OWNER = { principalId: HUMAN, clientId: 'analyzr-web' };
const agent = (name: string): Actor => ({
  principalId: `prn_${'0'.repeat(26 - name.length)}${name}` as PrincipalId,
  kind: 'service',
  handle: name.toLowerCase(),
  clientId: `agt_${name.toLowerCase()}`,
  interactive: false,
  scopes: [],
  binding: null,
});
const X = agent('AGENTX');
const Y = agent('AGENTY');
const SUBMISSION = `sub_${'0'.repeat(26)}` as SubmissionId;

function rule(name: string, n: number): AutoAcceptRuleRev {
  return {
    ruleId: `aar_${'0'.repeat(25)}${n}` as AutoAcceptRuleId,
    revision: 1,
    kind: 'relation',
    name,
    enabled: true,
    tier: 'semantic',
    minConfidence: 0.9,
    relationType: null,
    agentPrincipalId: null,
    llmModel: null,
    includeAdHoc: true,
    proposedBy: 'agent',
    derivedKind: null,
    converter: null,
    authorId: HUMAN,
    authorClientId: 'analyzr-web',
    authorIsOwner: true,
    order: n,
  };
}
const RULE_A = rule('Regel A', 1);
const RULE_B = rule('Regel B', 2);

// ------------------------------------------------------------------ relations

/** Relations, their assertions and the project's events in memory, as the writes read them. */
interface RelationMemory {
  tx: Tx;
  events: MemoryEvent[];
  relations: Map<RelationId, RelationRecord>;
  assertions: AssertionRecord[];
  statements: string[];
  histories(): Map<RelationId, StoredAssertion[]>;
}

/**
 * A memory of `seed`'s relations and assertions (the next seq after the
 * last), the head's facts by ref and fingerprint, and `relations.all`
 * reading in reverse (the store's order is not the writers').
 */
function relationMemory(seed: Seed): RelationMemory {
  let seq = Math.max(0, ...seed.assertions.map((a) => a.seq));
  const events: MemoryEvent[] = [];
  const relations = new Map(seed.relations.map((r) => [r.id, { ...r }]));
  const assertions: AssertionRecord[] = seed.assertions.map((a) => ({ ...a }));
  const statements: string[] = [];
  const append = (event: EventInput) => {
    events.push({ ...event, seq: ++seq });
    return seq;
  };
  const update = (id: RelationId, patch: RelationPatch) => {
    const before = relations.get(id);
    if (!before) throw new Error(`no relation ${id}`);
    const stored = { ...before, ...patch, version: before.version + 1 };
    relations.set(id, stored);
    return stored;
  };
  const bySeq = () => [...assertions].sort((a, b) => a.seq - b.seq);
  const stored = (a: AssertionRecord): StoredAssertion => ({ ...a, handle: 'h', createdAt: AT });
  const facts: ProjectFacts = {
    models: [
      {
        modelKey: 'all',
        factsVersion: 1,
        processes: [],
        messageFlows: [],
        facts: seed.facts.map(([ref, kind, fingerprint]) => ({ ref, kind, fingerprint })),
      },
    ],
  } as unknown as ProjectFacts;
  const tx = {
    events: {
      append: (_p: unknown, event: EventInput) => {
        statements.push('events.append');
        return Promise.resolve(append(event));
      },
      appendMany: (_p: unknown, list: readonly EventInput[]) => {
        if (list.length > 0) statements.push('events.appendMany');
        return Promise.resolve(list.map(append));
      },
    },
    facts: { headProjectFacts: () => Promise.resolve(facts) },
    relations: {
      all: () => Promise.resolve([...relations.values()].reverse()),
      update: (_p: unknown, id: RelationId, patch: RelationPatch) => {
        statements.push('relations.update');
        return Promise.resolve(update(id, patch));
      },
      updateMany: (_p: unknown, patches: readonly { id: RelationId; patch: RelationPatch }[]) => {
        if (patches.length > 0) statements.push('relations.updateMany');
        if (new Set(patches.map((p) => p.id)).size !== patches.length) {
          throw new Error('relations.updateMany: an id more than once');
        }
        for (const { id, patch } of patches) update(id, patch);
        return Promise.resolve();
      },
    },
    assertions: {
      insert: (a: AssertionRecord) => {
        statements.push('assertions.insert');
        assertions.push(a);
        return Promise.resolve();
      },
      insertMany: (rows: readonly AssertionRecord[]) => {
        if (rows.length > 0) statements.push('assertions.insertMany');
        assertions.push(...rows);
        return Promise.resolve();
      },
      listForProject: () => Promise.resolve(bySeq().map(stored)),
    },
  } as unknown as Tx;
  return {
    tx,
    events,
    relations,
    assertions,
    statements,
    histories: () => byRelation(bySeq().map(stored)),
  };
}

/** The memory with ids replaced by natural keys and seqs, so two runs compare as written. */
function normalized(m: RelationMemory) {
  const keyOf = new Map<string, string>();
  for (const r of m.relations.values()) keyOf.set(r.id, `${r.type} ${r.fromRef} ${r.toRef}`);
  for (const a of m.assertions) keyOf.set(a.id, `assertion ${a.seq}`);
  return replaceIds(keyOf, {
    events: m.events,
    relations: [...m.relations.values()]
      .map(({ createdAt: _c, updatedAt: _u, ...r }) => r)
      .sort((a, b) => ((keyOf.get(a.id) ?? '') < (keyOf.get(b.id) ?? '') ? -1 : 1)),
    assertions: [...m.assertions].sort((a, b) => a.seq - b.seq),
  });
}

function replaceIds(keyOf: ReadonlyMap<string, string>, value: unknown): unknown {
  if (typeof value === 'string') return keyOf.get(value) ?? value;
  if (Array.isArray(value)) return value.map((v) => replaceIds(keyOf, v));
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([k]) => k !== 'updatedAt')
        .map(([k, v]) => [k, replaceIds(keyOf, v)]),
    );
  }
  return value;
}

/** Each call is one of the multi-row writes; `updateMany` once per round. */
function multiRowOnly(statements: readonly string[], from: number, rounds = 1) {
  const calls = statements.slice(from);
  expect(calls.length).toBeGreaterThan(0);
  expect(calls.every((c) => c.endsWith('Many'))).toBe(true);
  expect(calls.filter((c) => c.endsWith('updateMany'))).toHaveLength(rounds);
}

interface Seed {
  relations: RelationRecord[];
  assertions: StoredAssertion[];
  facts: [ref: string, kind: string, fingerprint: string][];
}

let ids = 0;
const relationIdOf = (n: number): RelationId => `rel_${String(n).padStart(26, '0')}`;
const assertionIdOf = (): AssertionId => `asr_${String(++ids).padStart(26, '0')}`;

/**
 * Seven relations of three types (natural key order is neither their ids'
 * nor the store's): r1 with the rule tier's and X's proposals; r2 with X's
 * proposal on fingerprints the head no longer has (`changed`); r3 with X's
 * and Y's proposals; r4 whose end is not in the head (`missing`); r5 X's
 * pipeline proposal; r6 with an upper-case model key (before `a/` in code
 * units, after it in the locale); r7 only the rule tier's proposal.
 */
function seed(): Seed {
  ids = 0;
  const spec: [n: number, type: RelationType, from: string, to: string][] = [
    [1, 'message', 'a/send#T1', 'b/recv#C1'],
    [2, 'message', 'a/send#T2', 'b/recv#C2'],
    [3, 'message', 'a/send#T3', 'b/recv#C3'],
    [4, 'message', 'a/send#T4', 'b/recv#C4'],
    [5, 'signal', 'a/send#S5', 'b/recv#S5'],
    [6, 'message', 'Z/send#T6', 'b/recv#C6'],
    [7, 'message', 'a/send#T7', 'b/recv#C7'],
  ];
  const relations = spec.map(([n, type, from, to]): RelationRecord => ({
    id: relationIdOf(n),
    projectId: PROJECT,
    type,
    fromRef: from as Ref,
    toRef: to as Ref,
    status: 'proposed',
    endpointState: n === 2 ? 'changed' : n === 4 ? 'missing' : 'ok',
    tier: 'semantic',
    confidence: 0.95,
    version: 3,
    attrs: {},
    fromFp: n === 2 ? 'old-from' : `fp-${from}`,
    toFp: n === 2 ? 'old-to' : `fp-${to}`,
    createdAt: AT,
    updatedAt: AT,
  }));
  let seq = 0;
  const propose = (r: RelationRecord, by: Actor | 'rules', extra: Partial<StoredAssertion> = {}) =>
    assertion({
      id: assertionIdOf(),
      relationId: r.id,
      seq: ++seq,
      kind: 'proposal',
      sourceKind: by === 'rules' ? 'rule' : 'agent',
      principalId: by === 'rules' ? RULES : by.principalId,
      clientId: by === 'rules' ? null : by.clientId,
      tier: by === 'rules' ? 'key' : 'semantic',
      confidence: by === 'rules' ? 1 : 0.95,
      fromFp: r.fromFp,
      toFp: r.toFp,
      ...extra,
    });
  const [r1, r2, r3, r4, r5, r6, r7] = relations as [
    RelationRecord,
    RelationRecord,
    RelationRecord,
    RelationRecord,
    RelationRecord,
    RelationRecord,
    RelationRecord,
  ];
  const assertions = [
    propose(r1, 'rules'),
    propose(r1, X),
    propose(r2, X),
    propose(r3, X),
    propose(r3, Y),
    propose(r4, X),
    propose(r5, X, { submissionId: SUBMISSION }),
    propose(r6, X),
    propose(r7, 'rules'),
  ];
  const facts: Seed['facts'] = [];
  for (const r of relations) {
    const [fromKind, toKind] =
      r.type === 'signal' ? ['sig_throw', 'sig_catch'] : ['msg_throw', 'msg_catch'];
    facts.push([r.fromRef, fromKind, `fp-${r.fromRef}`]);
    if (r.id !== r4.id) facts.push([r.toRef, toKind, `fp-${r.toRef}`]);
  }
  return { relations, assertions, facts };
}

/** The open items of an "apply": every relation with X's live proposal, in natural key order. */
function openOf(m: RelationMemory, keys: readonly number[]) {
  const histories = m.histories();
  return keys.map((n) => {
    const relation = m.relations.get(relationIdOf(n))!;
    const trigger = (histories.get(relation.id) ?? []).find(
      (a) => a.kind === 'proposal' && a.principalId === X.principalId,
    )!;
    return { relation, triggerId: trigger.id };
  });
}

/** The in-force acceptances by seq, as the ledger lists them. */
function acceptancesOf(m: RelationMemory): { relationId: string; decision: MarkedDecision }[] {
  return [...m.assertions]
    .filter((a) => a.kind === 'decision' && a.autoAcceptRuleId)
    .sort((a, b) => a.seq - b.seq)
    .map((a) => ({ relationId: a.relationId, decision: a }));
}

const withoutUpdatedAt = <T extends { updatedAt: Date }>({ updatedAt: _u, ...r }: T) => r;

/** What a revocation's caller reads of each item's history: the assertions in order and the live stances. */
const readOf = (h: readonly AssertionRecord[]) => ({
  order: h.map((a) => `${a.kind} ${a.principalId} ${a.autoAcceptRuleId ?? '-'}`),
  live: currentStances(h).map((a) => `${a.kind} ${a.principalId}`),
});

const eventsOf = (m: RelationMemory, from: number) =>
  m.events.slice(from).map((e) => `${e.type} ${String(e.payload['from'])}`);

describe('the relation side in multi-row writes', () => {
  it('applies, revokes and withdraws a revoked token’s proposals as one statement per row did', async () => {
    const batched = relationMemory(seed());
    const reference = relationMemory(seed());
    const by = OWNER;

    // "Apply": rule A accepts r6, r1, r2, r3 (natural key order: `Z/` before `a/`), then rule B
    // accepts r1 a second time, so two acceptances are in force there.
    const apply = async (
      m: RelationMemory,
      write: typeof acceptRelations,
      r: AutoAcceptRuleRev,
      keys: number[],
    ) =>
      (
        await write(m.tx, PROJECT, {
          open: openOf(m, keys),
          records: [...m.relations.values()],
          histories: m.histories(),
          rule: r,
          by,
        })
      ).map(withoutUpdatedAt);
    let from = { events: batched.events.length, statements: batched.statements.length };
    expect(await apply(batched, acceptRelations, RULE_A, [6, 1, 2, 3])).toEqual(
      await apply(reference, acceptRelationsRowByRow, RULE_A, [6, 1, 2, 3]),
    );
    expect(normalized(batched)).toEqual(normalized(reference));
    multiRowOnly(batched.statements, from.statements);
    expect(reference.statements.filter((s) => s.endsWith('Many'))).toEqual([]);
    expect(eventsOf(batched, from.events)).toEqual([
      'relation.decided Z/send#T6',
      'relation.decided a/send#T1',
      'relation.decided a/send#T2',
      // r2's acceptance anchors it on the head: its ends are `ok` again.
      'relation.endpoint_changed a/send#T2',
      'relation.decided a/send#T3',
    ]);
    expect(batched.events.slice(from.events).map((e) => [e.principalId, e.clientId])).toEqual(
      Array.from({ length: 5 }, () => [HUMAN, 'analyzr-web']),
    );
    expect(batched.relations.get(relationIdOf(1))).toMatchObject({
      status: 'accepted',
      version: 4,
    });
    expect(await apply(batched, acceptRelations, RULE_B, [1])).toEqual(
      await apply(reference, acceptRelationsRowByRow, RULE_B, [1]),
    );
    expect(normalized(batched)).toEqual(normalized(reference));

    // The revocation of every acceptance in force, by decision seq: r1 twice in one write.
    const revoke = async (m: RelationMemory, write: typeof revokeRelationAcceptances) =>
      (
        await write(m.tx, PROJECT, {
          items: [
            ...acceptancesOf(m),
            { relationId: relationIdOf(99), decision: acceptancesOf(m)[0]!.decision },
          ],
          records: [...m.relations.values()],
          histories: m.histories(),
          reason: 'Zu früh',
          by,
        })
      ).map((w) =>
        w ? { relation: withoutUpdatedAt(w.relation), read: readOf(w.history) } : null,
      );
    from = { events: batched.events.length, statements: batched.statements.length };
    const revoked = await revoke(batched, revokeRelationAcceptances);
    expect(revoked).toEqual(await revoke(reference, revokeRelationAcceptancesRowByRow));
    expect(normalized(batched)).toEqual(normalized(reference));
    multiRowOnly(batched.statements, from.statements, 2);
    expect(
      revoked.map((w) => w && `${w.relation.fromRef} ${w.relation.status} ${w.relation.version}`),
    ).toEqual([
      'Z/send#T6 proposed 5',
      // r1: still accepted under rule B's acceptance after the first, proposed after the second.
      'a/send#T1 accepted 6',
      'a/send#T2 proposed 5',
      'a/send#T3 proposed 5',
      'a/send#T1 proposed 7',
      null,
    ]);
    expect(eventsOf(batched, from.events)).toEqual([
      'relation.withdrawn Z/send#T6',
      'relation.withdrawn a/send#T1',
      'relation.withdrawn a/send#T2',
      // Back to X's proposal on the old fingerprints.
      'relation.endpoint_changed a/send#T2',
      'relation.withdrawn a/send#T3',
      'relation.withdrawn a/send#T1',
    ]);

    // X's token revoked: r6, r1, r2, r3, r4 and r5 in natural key order, whatever the store's.
    const withdraw = async (m: RelationMemory, write: typeof withdrawRelationProposalsOf) => {
      const out = await write(
        m.tx,
        { ...agent('OWNER'), ...OWNER, kind: 'user', interactive: true },
        PROJECT,
        X.principalId,
        'Token widerrufen',
      );
      return { ...out, relations: [...out.relations.values()].map(withoutUpdatedAt) };
    };
    from = { events: batched.events.length, statements: batched.statements.length };
    const withdrawn = await withdraw(batched, withdrawRelationProposalsOf);
    expect(withdrawn).toEqual(await withdraw(reference, withdrawRelationProposalsOfRowByRow));
    expect(normalized(batched)).toEqual(normalized(reference));
    multiRowOnly(batched.statements, from.statements);
    expect(withdrawn.withdrawn).toBe(6);
    expect([...withdrawn.lost]).toEqual(['a/send', 'b/recv']);
    expect(eventsOf(batched, from.events)).toEqual([
      'relation.withdrawn Z/send#T6',
      'relation.withdrawn a/send#T1',
      'relation.withdrawn a/send#T2',
      'relation.withdrawn a/send#T3',
      'relation.withdrawn a/send#T4',
      'relation.withdrawn a/send#S5',
    ]);
    const status = (n: number) => batched.relations.get(relationIdOf(n))?.status;
    // r1 keeps the rule tier's proposal and r3 Y's; the others turn obsolete, without endpoint events.
    expect([1, 2, 3, 4, 5, 6, 7].map(status)).toEqual([
      'proposed',
      'obsolete',
      'proposed',
      'obsolete',
      'obsolete',
      'obsolete',
      'proposed',
    ]);

    // Nothing left to write: no statement at all.
    const quiet = batched.statements.length;
    expect((await withdraw(batched, withdrawRelationProposalsOf)).withdrawn).toBe(0);
    expect(await apply(batched, acceptRelations, RULE_A, [])).toEqual([]);
    expect(batched.statements.length).toBe(quiet);
  });
});

describe('planRelationAssertions', () => {
  const s = seed();
  const fps = headFingerprints({
    models: [{ facts: s.facts.map(([ref, kind, fingerprint]) => ({ ref, kind, fingerprint })) }],
  } as unknown as ProjectFacts);
  const histories = byRelation(s.assertions);
  const [r1, r2] = s.relations as [RelationRecord, RelationRecord];
  const trigger = (r: RelationRecord) =>
    histories.get(r.id)!.find((a) => a.principalId === X.principalId)!.id;

  it('writes each step once, its version moved, in the given order; a relation twice in rounds', () => {
    const writes = planRelationAssertions({
      projectId: PROJECT,
      steps: [
        { relation: r2, assertions: [relationAcceptance(RULE_A, trigger(r2))], by: OWNER },
        { relation: r1, assertions: [relationAcceptance(RULE_A, trigger(r1))], by: OWNER },
        {
          relation: r2,
          assertions: [
            relationRevocation(
              { principalId: HUMAN, autoAcceptRuleId: RULE_A.ruleId, autoAcceptRuleRevision: 1 },
              null,
              OWNER,
            ),
          ],
          by: OWNER,
        },
      ],
      fps,
      histories,
    });
    expect(writes.events.map((e) => `${e.type} ${String(e.payload['from'])}`)).toEqual([
      'relation.decided a/send#T2',
      'relation.endpoint_changed a/send#T2',
      'relation.decided a/send#T1',
      'relation.withdrawn a/send#T2',
      'relation.endpoint_changed a/send#T2',
    ]);
    expect(writes.assertions.map((a) => a.event)).toEqual([0, 2, 3]);
    expect(writes.assertions.map((a) => [a.assertion.fromFp, a.assertion.toFp])).toEqual([
      [`fp-${r2.fromRef}`, `fp-${r2.toRef}`],
      [`fp-${r1.fromRef}`, `fp-${r1.toRef}`],
      [`fp-${r2.fromRef}`, `fp-${r2.toRef}`],
    ]);
    expect(writes.updates.map((u) => [u.id, u.patch.status, u.patch.endpointState])).toEqual([
      [r2.id, 'accepted', 'ok'],
      [r1.id, 'accepted', 'ok'],
      [r2.id, 'proposed', 'changed'],
    ]);
    expect(writes.written.map((w) => w.relation.version)).toEqual([4, 4, 5]);
    // The second step of r2 continues from the first: its history holds both, in order.
    expect(writes.written[2]?.history.map((a) => a.kind)).toEqual([
      'proposal',
      'decision',
      'withdrawal',
    ]);
    expect(new Set(writes.assertions.map((a) => a.assertion.id)).size).toBe(3);
    expect(updateRounds(writes.updates).map((round) => round.map((u) => u.id))).toEqual([
      [r2.id, r1.id],
      [r2.id],
    ]);
  });

  it('writes nothing for no steps', async () => {
    const m = relationMemory(seed());
    const writes = planRelationAssertions({ projectId: PROJECT, steps: [], fps, histories });
    expect(writes).toEqual({ events: [], assertions: [], updates: [], written: [] });
    await writeRelationAssertions(m.tx, PROJECT, writes);
    expect(m.statements).toEqual([]);
  });
});

// ------------------------------------------------------------------ placements

const head: MemoryHead = {
  steps: [
    ['s1', 'Auftrag'],
    ['s2', 'Rechnung'],
    ['s3', 'Versand'],
  ],
  processes: [
    ['a/auftrag#P1', 'Auftrag'],
    ['a/auftrag#P2', 'Auftrag'],
    ['b/rechnung#P', 'Rechnung'],
    ['c/versand#P', 'Versand'],
  ],
};

/** The chain the writes take; the memory's tx lists it and reads its placements in reverse. */
const chainRecord = {
  id: CHAIN,
  projectId: PROJECT,
  key: 'main',
  name: 'Kette',
  headRevisionId: 'vcr_1',
  deletedSeq: null,
  createdAt: AT,
  updatedAt: AT,
} as unknown as ValueChainRecord;

function reversed(m: PlacementMemory): Tx {
  return {
    ...m.tx,
    placements: {
      ...m.tx.placements,
      forChain: async (projectId: never, valueChainId: ValueChainId) =>
        (await m.tx.placements.forChain(projectId, valueChainId)).reverse(),
    },
  };
}

/** X's and Y's proposals: X on every process (s1 twice), Y on s3's too. */
async function placementScenario(): Promise<PlacementMemory> {
  const m = placementMemory();
  const propose = async (actor: Actor, items: [string, string][]) => {
    const placements = [...m.placements.values()];
    const ctx: PlacementContext = {
      tx: m.tx,
      projectId: PROJECT,
      actor,
      valueChainId: CHAIN,
      endpoints: m.state(head).endpoints,
      placements: new Map(
        placements.map((p) => [placementKey(CHAIN, p.elementId, p.generation, p.processRef), p]),
      ),
      histories: byPlacement<PlacementAssertionRecord>(
        [...m.assertions].sort((a, b) => a.seq - b.seq),
      ),
      declared: null,
      submissionId: null,
    };
    for (const [elementId, processRef] of items) {
      await applyPlacementProposal(ctx, {
        elementId,
        generation: 1,
        processRef: processRef as Ref,
        tier: 'semantic',
        confidence: 0.95,
        rationale: `${actor.handle}: ${elementId}`,
        evidence: [processRef],
        question: null,
      });
    }
  };
  await propose(X, [
    ['s3', 'c/versand#P'],
    ['s1', 'a/auftrag#P2'],
    ['s2', 'b/rechnung#P'],
    ['s1', 'a/auftrag#P1'],
  ]);
  await propose(Y, [['s3', 'c/versand#P']]);
  return m;
}

/** Placement and assertion ids replaced by natural keys and seqs, as `normalized` replaces them. */
function placementIds(m: PlacementMemory, value: unknown): unknown {
  const keyOf = new Map<string, string>();
  for (const p of m.placements.values()) {
    keyOf.set(p.id, `placement ${p.elementId}/${p.generation} ${p.processRef}`);
  }
  for (const a of m.assertions) keyOf.set(a.id, `assertion ${a.seq}`);
  return replaceIds(keyOf, value);
}

const placementEvents = (m: PlacementMemory, from: number) =>
  m.events
    .slice(from)
    .map((e) => `${e.type} ${String(e.payload['elementId'])} ${String(e.payload['process'])}`);

describe('the placement side in multi-row writes', () => {
  it('applies and revokes as one statement per row did', async () => {
    const batched = await placementScenario();
    const reference = await placementScenario();
    expect(normalizedPlacements(batched)).toEqual(normalizedPlacements(reference));
    // c/versand#P is gone from the head: its acceptance stays open with its process `missing`.
    const changed: MemoryHead = {
      ...head,
      processes: head.processes.filter(([ref]) => ref !== 'c/versand#P'),
    };
    vi.mocked(loadChainState).mockImplementation(() => Promise.resolve(batched.state(changed)));
    const open = (m: PlacementMemory) =>
      [
        ['s1', 'a/auftrag#P1'],
        ['s1', 'a/auftrag#P2'],
        ['s2', 'b/rechnung#P'],
        ['s3', 'c/versand#P'],
      ].map(([elementId, processRef]) => {
        const placement = m.placement(elementId!, processRef!);
        const trigger = m
          .history(placement.id)
          .find((a) => a.principalId === X.principalId && a.kind === 'proposal')!;
        return { placement, triggerId: trigger.id };
      });
    const apply = async (
      m: PlacementMemory,
      write: typeof acceptPlacements,
      r: AutoAcceptRuleRev,
      keys?: number[],
    ) =>
      (
        await write(reversed(m), PROJECT, {
          chain: chainRecord,
          open: open(m).filter((_, i) => keys === undefined || keys.includes(i)),
          rule: { ...r, kind: 'placement' },
          by: OWNER,
        })
      ).map((p) => placementIds(m, withoutUpdatedAt(p)));

    let from = { events: batched.events.length, statements: batched.statements.length };
    expect(await apply(batched, acceptPlacements, RULE_A)).toEqual(
      await apply(reference, acceptPlacementsRowByRow, RULE_A),
    );
    expect(normalizedPlacements(batched)).toEqual(normalizedPlacements(reference));
    multiRowOnly(batched.statements, from.statements);
    expect(placementEvents(batched, from.events)).toEqual([
      'placement.decided s1 a/auftrag#P1',
      'placement.decided s1 a/auftrag#P2',
      'placement.decided s2 b/rechnung#P',
      'placement.decided s3 c/versand#P',
      'placement.endpoint_changed s3 c/versand#P',
    ]);
    // Rule B accepts s2's placement a second time: two acceptances in force there.
    expect(await apply(batched, acceptPlacements, RULE_B, [2])).toEqual(
      await apply(reference, acceptPlacementsRowByRow, RULE_B, [2]),
    );

    const revoke = async (m: PlacementMemory, write: typeof revokePlacementAcceptances) => {
      const items = [...m.assertions]
        .filter((a) => a.kind === 'decision' && a.autoAcceptRuleId)
        .sort((a, b) => a.seq - b.seq)
        .map((a) => ({ placementId: a.placementId, decision: a }));
      return (
        await write(reversed(m), PROJECT, {
          chain: chainRecord,
          items: [{ placementId: 'pla_gone', decision: items[0]!.decision }, ...items],
          reason: null,
          by: OWNER,
        })
      ).map(
        (p) => p && (placementIds(m, withoutUpdatedAt(p)) as Omit<PlacementRecord, 'updatedAt'>),
      );
    };
    from = { events: batched.events.length, statements: batched.statements.length };
    const revoked = await revoke(batched, revokePlacementAcceptances);
    expect(revoked).toEqual(await revoke(reference, revokePlacementAcceptancesRowByRow));
    expect(normalizedPlacements(batched)).toEqual(normalizedPlacements(reference));
    multiRowOnly(batched.statements, from.statements, 2);
    expect(
      revoked.map((p) => p && `${p.elementId} ${p.processRef} ${p.status} ${p.version}`),
    ).toEqual([
      null,
      's1 a/auftrag#P1 proposed 3',
      's1 a/auftrag#P2 proposed 3',
      's2 b/rechnung#P accepted 4',
      's3 c/versand#P proposed 4',
      's2 b/rechnung#P proposed 5',
    ]);
    expect(placementEvents(batched, from.events)).toEqual([
      'placement.withdrawn s1 a/auftrag#P1',
      'placement.withdrawn s1 a/auftrag#P2',
      'placement.withdrawn s2 b/rechnung#P',
      'placement.withdrawn s3 c/versand#P',
      'placement.withdrawn s2 b/rechnung#P',
    ]);

    // Nothing to write: no statement.
    const quiet = batched.statements.length;
    expect(await apply(batched, acceptPlacements, RULE_A, [])).toEqual([]);
    expect(batched.statements.length).toBe(quiet);
  });
});

// ------------------------------------------------------------------ one subject revoked twice

/** A second owner: two acceptances of one subject stay in force only under two principals. */
const OTHER_OWNER = `prn_${'0'.repeat(20)}OWNER2` as PrincipalId;
const RULE_C: AutoAcceptRuleRev = { ...rule('Regel C', 3), authorId: OTHER_OWNER };

/** Each event's type with the endpoint states an `endpoint_changed` names. */
const endpointEvents = (events: readonly MemoryEvent[]) =>
  events.map((e) => [e.type, e.payload['previous'] ?? null, e.payload['endpointState'] ?? null]);

describe('two acceptances of one subject revoked in one write, the later first', () => {
  // The use case revokes in the ledger's order (by the decision's seq), in which revoking the
  // earlier acceptance changes nothing while the later one is in force. The writes take the
  // items in any order: revoking the later first falls back to the earlier acceptance on old
  // fingerprints (`changed`), then revoking that one to a proposal on the head's (`ok`). The
  // second step starts from the first's state, so its `endpoint_changed` names `changed` as
  // `previous`, as two writes one row each named it.

  it('relations', async () => {
    ids = 0;
    const fromRef = 'a/send#T8' as Ref;
    const toRef = 'b/recv#C8' as Ref;
    const old = { fromFp: 'old-from', toFp: 'old-to' };
    const current = { fromFp: `fp-${fromRef}`, toFp: `fp-${toRef}` };
    // Accepted under C's acceptance, on the head's fingerprints: `ok`.
    const r: RelationRecord = {
      id: relationIdOf(8),
      projectId: PROJECT,
      type: 'message',
      fromRef,
      toRef,
      status: 'accepted',
      endpointState: 'ok',
      tier: 'semantic',
      confidence: 0.95,
      version: 5,
      attrs: {},
      ...current,
      createdAt: AT,
      updatedAt: AT,
    };
    const proposal = (seq: number, by: Actor, fps: typeof old) =>
      assertion({
        id: assertionIdOf(),
        relationId: r.id,
        seq,
        kind: 'proposal',
        sourceKind: 'agent',
        principalId: by.principalId,
        clientId: by.clientId,
        tier: 'semantic',
        confidence: 0.95,
        ...fps,
      });
    const acceptance = (
      seq: number,
      by: AutoAcceptRuleRev,
      trigger: AssertionId,
      fps: typeof old,
    ) =>
      assertion({
        ...relationAcceptance(by, trigger),
        id: assertionIdOf(),
        relationId: r.id,
        seq,
        ...fps,
      });
    // X's proposal and rule A's acceptance on old fingerprints, Y's proposal and rule C's
    // acceptance (another owner's) after the endpoints changed.
    const x = proposal(1, X, old);
    const a = acceptance(2, RULE_A, x.id, old);
    const y = proposal(3, Y, current);
    const c = acceptance(4, RULE_C, y.id, current);
    const s: Seed = {
      relations: [r],
      assertions: [x, a, y, c],
      facts: [
        [fromRef, 'msg_throw', current.fromFp],
        [toRef, 'msg_catch', current.toFp],
      ],
    };
    const batched = relationMemory(s);
    const reference = relationMemory(s);
    const revoke = async (m: RelationMemory, write: typeof revokeRelationAcceptances) =>
      (
        await write(m.tx, PROJECT, {
          items: [
            { relationId: r.id, decision: c },
            { relationId: r.id, decision: a },
          ],
          records: [...m.relations.values()],
          histories: m.histories(),
          reason: null,
          by: OWNER,
        })
      ).map((w) =>
        w ? { relation: withoutUpdatedAt(w.relation), read: readOf(w.history) } : null,
      );
    const revoked = await revoke(batched, revokeRelationAcceptances);
    expect(revoked).toEqual(await revoke(reference, revokeRelationAcceptancesRowByRow));
    expect(normalized(batched)).toEqual(normalized(reference));
    multiRowOnly(batched.statements, 0, 2);
    expect(
      revoked.map(
        (w) => w && `${w.relation.status} ${w.relation.endpointState} ${w.relation.version}`,
      ),
    ).toEqual(['accepted changed 6', 'proposed ok 7']);
    expect(endpointEvents(batched.events)).toEqual([
      ['relation.withdrawn', null, null],
      ['relation.endpoint_changed', 'ok', 'changed'],
      ['relation.withdrawn', null, null],
      ['relation.endpoint_changed', 'changed', 'ok'],
    ]);
  });

  it('placements', async () => {
    const renamed: MemoryHead = {
      ...head,
      fingerprints: new Map([['b/rechnung#P', 'fp-renamed']]),
    };
    const propose = async (m: PlacementMemory, actor: Actor, at: MemoryHead) => {
      const placements = [...m.placements.values()];
      await applyPlacementProposal(
        {
          tx: m.tx,
          projectId: PROJECT,
          actor,
          valueChainId: CHAIN,
          endpoints: m.state(at).endpoints,
          placements: new Map(
            placements.map((p) => [
              placementKey(CHAIN, p.elementId, p.generation, p.processRef),
              p,
            ]),
          ),
          histories: byPlacement<PlacementAssertionRecord>(
            [...m.assertions].sort((p, q) => p.seq - q.seq),
          ),
          declared: null,
          submissionId: null,
        },
        {
          elementId: 's2',
          generation: 1,
          processRef: 'b/rechnung#P',
          tier: 'semantic',
          confidence: 0.95,
          rationale: `${actor.handle}: s2`,
          evidence: [],
          question: null,
        },
      );
    };
    const accept = async (m: PlacementMemory, r: AutoAcceptRuleRev, by: Actor, at: MemoryHead) => {
      vi.mocked(loadChainState).mockImplementation(() => Promise.resolve(m.state(at)));
      const placement = m.placement('s2', 'b/rechnung#P');
      const trigger = m
        .history(placement.id)
        .findLast((p) => p.kind === 'proposal' && p.principalId === by.principalId)!;
      await acceptPlacements(m.tx, PROJECT, {
        chain: chainRecord,
        open: [{ placement, triggerId: trigger.id }],
        rule: { ...r, kind: 'placement' },
        by: OWNER,
      });
    };
    // X's proposal and rule A's acceptance; the process changes; Y's proposal and rule C's
    // acceptance (another owner's): accepted under C, `ok`.
    const scenario = async () => {
      const m = placementMemory();
      await propose(m, X, head);
      await accept(m, RULE_A, X, head);
      await propose(m, Y, renamed);
      await accept(m, RULE_C, Y, renamed);
      return m;
    };
    const batched = await scenario();
    const reference = await scenario();
    expect(normalizedPlacements(batched)).toEqual(normalizedPlacements(reference));
    expect(batched.placement('s2', 'b/rechnung#P')).toMatchObject({
      status: 'accepted',
      endpointState: 'ok',
    });
    vi.mocked(loadChainState).mockImplementation(() => Promise.resolve(batched.state(renamed)));
    const revoke = async (m: PlacementMemory, write: typeof revokePlacementAcceptances) => {
      const [a, c] = [...m.assertions]
        .filter((p) => p.kind === 'decision' && p.autoAcceptRuleId)
        .sort((p, q) => p.seq - q.seq);
      return (
        await write(reversed(m), PROJECT, {
          chain: chainRecord,
          items: [
            { placementId: c!.placementId, decision: c! },
            { placementId: a!.placementId, decision: a! },
          ],
          reason: null,
          by: OWNER,
        })
      ).map((p) => p && placementIds(m, withoutUpdatedAt(p)));
    };
    const from = { events: batched.events.length, statements: batched.statements.length };
    const revoked = await revoke(batched, revokePlacementAcceptances);
    expect(revoked).toEqual(await revoke(reference, revokePlacementAcceptancesRowByRow));
    expect(normalizedPlacements(batched)).toEqual(normalizedPlacements(reference));
    multiRowOnly(batched.statements, from.statements, 2);
    expect(
      revoked.map((p) => {
        const placement = p as Omit<PlacementRecord, 'updatedAt'> | null;
        return placement && `${placement.status} ${placement.endpointState}`;
      }),
    ).toEqual(['accepted changed', 'proposed ok']);
    expect(endpointEvents(batched.events.slice(from.events))).toEqual([
      ['placement.withdrawn', null, null],
      ['placement.endpoint_changed', 'ok', 'changed'],
      ['placement.withdrawn', null, null],
      ['placement.endpoint_changed', 'changed', 'ok'],
    ]);
  });
});
