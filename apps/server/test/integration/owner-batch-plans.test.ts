/**
 * The owner's writes over many items in multi-row statements (owner
 * decision 38's second choice) at function level on PostgreSQL, against the
 * per-row writes they replaced (`test/support/row-by-row.ts`): each variant
 * runs on one seeded project in a transaction that is rolled back
 * afterwards, so both start from the same rows, ids and seqs, and their
 * events, subjects, new assertions and answers compare as written (new ids
 * by first appearance, timestamps left out). Every write spans more than
 * one chunk of 1,000 rows and has `endpoint_changed` events between its
 * assertions' events: the rules' "apply" on changed endpoints (which the
 * use case blocks, the functions do not), and the revocation of every
 * acceptance falling back to proposals on other fingerprints. The
 * revocations hold subjects with two acceptances in force (rule A's, then
 * rule B's of another owner, on newer fingerprints), revoked twice in one
 * write on both sides of the chunk boundary: in the ledger's order (by the
 * decision's seq: the first revocation keeps rule B's acceptance, the
 * second ends it) and the later acceptance first (rule A's comes back, then
 * a proposal: both revocations may change the endpoint state, the second
 * starting from the first's).
 */
import {
  newId,
  type AutoAcceptRuleId,
  type CreatedAgentToken,
  type ProjectId,
  type Ref,
  type SaveAutoAcceptRuleResult,
} from '@analyzr/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Db } from '../../src/db/client.ts';
import { createStore } from '../../src/db/store.ts';
import type { Actor } from '../../src/domain/actor.ts';
import { toRuleRev } from '../../src/domain/auto-accept/apply.ts';
import type { AutoAcceptRuleRev } from '../../src/domain/auto-accept/evaluate.ts';
import {
  acceptPlacements,
  acceptRelations,
  revokePlacementAcceptances,
  revokeRelationAcceptances,
  type Cause,
} from '../../src/domain/auto-accept/record.ts';
import { headFingerprints } from '../../src/domain/fingerprints.ts';
import type { PlacementAssertionRecord, PlacementRecord, Tx } from '../../src/domain/ports.ts';
import { applyProposal, type ProposalContext } from '../../src/domain/proposals.ts';
import { byNaturalKey, byRelation, naturalKey } from '../../src/domain/relation-state.ts';
import { loadChainState } from '../../src/domain/value-chain/chain-state.ts';
import { byPlacement, placementKey } from '../../src/domain/value-chain/placement-state.ts';
import {
  applyPlacementProposal,
  type PlacementContext,
} from '../../src/domain/value-chain/placements.ts';
import { startTestApp, type TestApp } from '../support/app.ts';
import { createTestDatabase, type TestDatabase } from '../support/db.ts';
import { fakeBpmn } from '../support/fake-analysis.ts';
import {
  acceptPlacementsRowByRow,
  acceptRelationsRowByRow,
  revokePlacementAcceptancesRowByRow,
  revokeRelationAcceptancesRowByRow,
} from '../support/row-by-row.ts';
import { chain } from '../support/value-chain.ts';

/** Message pairs and processes: more than one chunk of 1,000 rows. */
const M = 1005;
const KEY = 'obw-plans';
const pad = (i: number) => String(i).padStart(4, '0');
const SEND = 'a/send';
const RECV = 'b/recv';
const PROCS = 'p/procs';
const from = (i: number) => `${SEND}#T_${pad(i)}` as Ref;
const to = (i: number) => `${RECV}#C_${pad(i)}` as Ref;
const proc = (i: number) => `${PROCS}#P_${pad(i)}` as Ref;
/** The index of a pair's or a process's ref. */
const indexOf = (ref: string) => Number(ref.slice(-4));
const INDICES = Array.from({ length: M }, (_, i) => i);
const STEPS = Array.from({ length: 10 }, (_, i) => ({ id: `step-${i}`, name: `Schritt ${i}` }));

/** Receivers and processes changed after X's proposals, before rule A accepts. */
const CHANGED_FIRST = (i: number) => i % 7 === 1;
/** Receivers and processes changed after rule A's acceptances. */
const CHANGED_LATER = (i: number) => i % 3 === 0;
/** Y proposes after the second change (on another anchor than rule A's acceptance: recorded). */
const BY_Y = (i: number) => i % 6 === 0;
/** Rule B (another owner's) accepts these a second time, on the head's fingerprints. */
const TWICE = (i: number) => i % 5 === 0;

let database: TestDatabase;
let t: TestApp;
let projectId: ProjectId;
let x: CreatedAgentToken;
let y: CreatedAgentToken;
let owner: Cause;
const rules = { a: '', b: '', placementA: '', placementB: '' };

const commit = <T>(fn: (tx: Tx) => Promise<T>) => createStore(database.db).write(fn);

function send(method: string, path: string, body: unknown) {
  return t.asOwner(path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function agentActor(token: CreatedAgentToken): Actor {
  return {
    principalId: token.principalId,
    kind: 'service',
    handle: `agent:${token.name}`,
    clientId: token.id,
    interactive: false,
    scopes: ['analyzr:read', 'analyzr:propose'],
    binding: null,
  };
}

/** The models after `changes` changes of receiver and process names (0, 1 or 2). */
function models(changes: 0 | 1 | 2) {
  const suffix = (i: number) =>
    (changes >= 1 && CHANGED_FIRST(i) ? ' neu' : '') +
    (changes >= 2 && CHANGED_LATER(i) ? ' neuer' : '');
  return {
    send: fakeBpmn({
      processes: [
        {
          id: 'Process_Send',
          name: 'Senden',
          elements: INDICES.map((i) => ({
            kind: 'msg_throw',
            id: `T_${pad(i)}`,
            name: `Senden ${i}`,
          })),
        },
      ],
    }),
    recv: fakeBpmn({
      processes: [
        {
          id: 'Process_Recv',
          name: 'Empfangen',
          elements: INDICES.map((i) => ({
            kind: 'msg_catch',
            id: `C_${pad(i)}`,
            name: `Empfangen ${i}${suffix(i)}`,
          })),
        },
      ],
    }),
    procs: fakeBpmn({
      processes: INDICES.map((i) => ({ id: `P_${pad(i)}`, name: `Prozess ${i}${suffix(i)}` })),
    }),
  };
}

async function putModels(changes: 0 | 1 | 2) {
  const m = models(changes);
  for (const [key, xml] of [
    [SEND, m.send],
    [RECV, m.recv],
    [PROCS, m.procs],
  ] as const) {
    if (changes > 0 && key === SEND) continue;
    expect((await t.putModel(KEY, key, xml)).status).toBeLessThan(300);
  }
}

/** An agent's ad-hoc proposals on the pairs and processes (process i on step i mod 10). */
async function propose(token: CreatedAgentToken, which: (i: number) => boolean) {
  await commit(async (tx) => {
    const fps = headFingerprints(await tx.facts.headProjectFacts(projectId));
    const ctx: ProposalContext = {
      tx,
      projectId,
      actor: agentActor(token),
      fps,
      relations: new Map(
        (await tx.relations.all(projectId)).map((r) => [naturalKey(r.type, r.fromRef, r.toRef), r]),
      ),
      histories: byRelation(await tx.assertions.listForProject(projectId)),
      declared: null,
      submissionId: null,
    };
    const [record] = await tx.valueChains.list(projectId);
    if (!record) throw new Error('no chain');
    const state = await loadChainState(tx, record);
    const placements = await tx.placements.forChain(projectId, record.id);
    const placementCtx: PlacementContext = {
      tx,
      projectId,
      actor: agentActor(token),
      valueChainId: record.id,
      endpoints: state.endpoints,
      placements: new Map(
        placements.map((p) => [
          placementKey(record.id, p.elementId, p.generation, p.processRef),
          p,
        ]),
      ),
      histories: byPlacement<PlacementAssertionRecord>(
        await tx.placementAssertions.listForChain(projectId, record.id),
      ),
      declared: null,
      submissionId: null,
    };
    for (const i of INDICES.filter(which)) {
      await applyProposal(ctx, {
        type: 'message',
        from: from(i),
        to: to(i),
        tier: 'semantic',
        confidence: 0.95,
        rationale: `Gleiche Nachricht ${i}`,
        evidence: [],
        question: null,
      });
      await applyPlacementProposal(placementCtx, {
        elementId: `step-${i % 10}`,
        generation: 1,
        processRef: proc(i),
        tier: 'semantic',
        confidence: 0.95,
        rationale: `Prozess ${i} gehört zu Schritt ${i % 10}`,
        evidence: [],
        question: null,
      });
    }
  });
}

// ------------------------------------------------------------------ inputs

async function ruleOf(tx: Tx, id: string): Promise<AutoAcceptRuleRev> {
  const found = await tx.autoAcceptRules.find(projectId, id as AutoAcceptRuleId);
  if (!found) throw new Error(`no rule ${id}`);
  return toRuleRev(found.head, found.head.ruleSeq, true);
}

/** X's live proposal in a history: the rules' trigger. */
function triggerOf<T extends { kind: string; principalId: string }>(history: readonly T[]): T {
  const trigger = history.find((a) => a.kind === 'proposal' && a.principalId === x.principalId);
  if (!trigger) throw new Error('no proposal of X');
  return trigger;
}

const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const byPlacementKey = (a: PlacementRecord, b: PlacementRecord) =>
  byCodeUnit(a.elementId, b.elementId) ||
  a.generation - b.generation ||
  byCodeUnit(a.processRef, b.processRef);

/** A rule's "apply" on the relations among `which`, in natural key order, caused by the owner. */
async function relationApply(tx: Tx, rule: string, which: (i: number) => boolean) {
  const records = await tx.relations.all(projectId);
  const histories = byRelation(await tx.assertions.listForProject(projectId));
  const open = records
    .filter((r) => which(indexOf(r.fromRef)))
    .sort(byNaturalKey)
    .map((relation) => ({
      relation,
      triggerId: triggerOf(histories.get(relation.id) ?? []).id,
    }));
  return { open, records, histories, rule: await ruleOf(tx, rule), by: owner };
}

/** A rule's "apply" on the placements among `which`, in natural key order. */
async function placementApply(tx: Tx, rule: string, which: (i: number) => boolean) {
  const [record] = await tx.valueChains.list(projectId);
  if (!record) throw new Error('no chain');
  const histories = byPlacement(await tx.placementAssertions.listForChain(projectId, record.id));
  const open = (await tx.placements.forChain(projectId, record.id))
    .filter((p) => which(indexOf(p.processRef)))
    .sort(byPlacementKey)
    .map((placement) => ({
      placement,
      triggerId: triggerOf(histories.get(placement.id) ?? []).id,
    }));
  return { chain: record, open, rule: await ruleOf(tx, rule), by: owner };
}

type Order = 'ledger' | 'later first';

/** The marked decisions by seq (the ledger's order), or reversed: rule B's before rule A's. */
function ordered<T extends { kind: string; autoAcceptRuleId?: string | null; seq: number }>(
  histories: Iterable<readonly T[]>,
  order: Order,
): T[] {
  const decisions = [...histories]
    .flat()
    .filter((a) => a.kind === 'decision' && a.autoAcceptRuleId)
    .sort((a, b) => a.seq - b.seq);
  return order === 'ledger' ? decisions : decisions.reverse();
}

async function relationRevocation(tx: Tx, order: Order) {
  const records = await tx.relations.all(projectId);
  const histories = byRelation(await tx.assertions.listForProject(projectId));
  return {
    items: ordered(histories.values(), order).map((d) => ({
      relationId: d.relationId,
      decision: d,
    })),
    records,
    histories,
    reason: 'Stichprobe',
    by: owner,
  };
}

async function placementRevocation(tx: Tx, order: Order) {
  const [record] = await tx.valueChains.list(projectId);
  if (!record) throw new Error('no chain');
  const histories = byPlacement(await tx.placementAssertions.listForChain(projectId, record.id));
  return {
    chain: record,
    items: ordered(histories.values(), order).map((d) => ({
      placementId: d.placementId,
      decision: d,
    })),
    reason: 'Stichprobe',
    by: owner,
  };
}

// ------------------------------------------------------------------ runs, rolled back

const ULID = /^[a-z]{3}_[0-9A-HJKMNP-TV-Z]{26}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const VOLATILE = /(^at$|_at$|At$)/;

/** Ids replaced by their first appearance, timestamps left out. */
function normalizer() {
  const ids = new Map<string, string>();
  const norm = (value: unknown): unknown => {
    if (typeof value === 'string') {
      if (!ULID.test(value) && !UUID.test(value)) return value;
      let id = ids.get(value);
      if (id === undefined) {
        id = `${value.slice(0, 3)}#${ids.size}`;
        ids.set(value, id);
      }
      return id;
    }
    if (Array.isArray(value)) return value.map(norm);
    if (value instanceof Date) return '<date>';
    if (value !== null && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value as Record<string, unknown>)
          .filter(([k]) => !VOLATILE.test(k))
          .sort(([a], [b]) => byCodeUnit(a, b))
          .map(([k, v]) => [k, norm(v)]),
      );
    }
    return value;
  };
  return norm;
}

async function rows(db: Db, table: string, where: string, order: string): Promise<unknown[]> {
  const result = await db.execute<{ r: unknown }>(
    sql`select row_to_json(x) as r from ${sql.raw(table)} x where x.project_id = ${projectId} ${sql.raw(where)} order by ${sql.raw(order)}`,
  );
  return result.rows.map((x) => x.r);
}

/** What a write left: the events and assertions after `base`, every relation and placement. */
async function dump(db: Db, base: number) {
  return {
    events: (await rows(db, 'event', `and x.seq > ${base}`, 'seq')) as {
      type: string;
      payload: Record<string, unknown>;
    }[],
    relations: await rows(db, 'relation', '', 'type, from_ref collate "C", to_ref collate "C"'),
    assertions: await rows(db, 'relation_assertion', `and x.seq > ${base}`, 'seq'),
    placements: await rows(
      db,
      'placement',
      '',
      'element_id collate "C", generation, process_ref collate "C"',
    ),
    placementAssertions: await rows(db, 'placement_assertion', `and x.seq > ${base}`, 'seq'),
  };
}

class Rollback extends Error {}

/** Runs `fn` under the project lock in a transaction that is rolled back; its result and what it left. */
async function once<T>(fn: (tx: Tx) => Promise<T>) {
  let out: { result: T; state: Awaited<ReturnType<typeof dump>> } | undefined;
  try {
    await database.db.transaction(async (outer) => {
      const db = outer as unknown as Db;
      const base = await db.execute<{ s: number }>(
        sql`select last_seq as s from project where id = ${projectId}`,
      );
      const result = await createStore(db).write(async (tx) => {
        await tx.projects.lockForWrite(projectId);
        return fn(tx);
      });
      out = { result, state: await dump(db, Number(base.rows[0]!.s)) };
      throw new Rollback();
    });
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
  }
  return out!;
}

/** The first line where two states differ, with some context, else nothing. */
function firstDifference(a: string, b: string): string | null {
  if (a === b) return null;
  const left = a.split('\n');
  const right = b.split('\n');
  const i = left.findIndex((line, n) => line !== right[n]);
  const at = i === -1 ? Math.min(left.length, right.length) : i;
  return `line ${at}:\n${left.slice(Math.max(0, at - 10), at + 4).join('\n')}\n---\n${right
    .slice(Math.max(0, at - 10), at + 4)
    .join('\n')}`;
}

/** Runs the multi-row and the per-row write on the same state; asserts they wrote and answered the same. */
async function same<T>(batched: (tx: Tx) => Promise<T>, reference: (tx: Tx) => Promise<T>) {
  const b = await once(batched);
  const r = await once(reference);
  const [nb, nr] = [normalizer(), normalizer()];
  expect(
    firstDifference(
      JSON.stringify({ state: nb(b.state), result: nb(b.result) }, null, 1),
      JSON.stringify({ state: nr(r.state), result: nr(r.result) }, null, 1),
    ),
  ).toBeNull();
  return b;
}

/** The answer of a relation revocation, its histories without their seqs (provisional when batched). */
function seqless(out: readonly ({ relation: unknown; history: { seq: number }[] } | null)[]) {
  return out.map((w) =>
    w === null ? null : { relation: w.relation, history: w.history.map(({ seq: _s, ...a }) => a) },
  );
}

/** Each event of a subject as type and, for `endpoint_changed`, its endpoint states. */
function eventsOf(state: Awaited<ReturnType<typeof dump>>, key: string, ref: string) {
  return state.events
    .filter((e) => e.payload[key] === ref)
    .map((e) =>
      e.type.endsWith('endpoint_changed')
        ? `${e.type} ${String(e.payload['previous'])} → ${String(e.payload['endpointState'])}`
        : e.type,
    );
}

/** The positions of the `endpoint_changed` events among a write's events. */
const endpointPositions = (state: Awaited<ReturnType<typeof dump>>) =>
  state.events.flatMap((e, n) => (e.type.endsWith('endpoint_changed') ? [n] : []));

/** The subjects with two new assertions in the write, by index. */
function writtenTwice(state: Awaited<ReturnType<typeof dump>>, kind: 'relation' | 'placement') {
  const field = kind === 'relation' ? 'from' : 'process';
  const counts = new Map<number, number>();
  for (const e of state.events) {
    if (e.type !== `${kind}.withdrawn`) continue;
    const i = indexOf(String(e.payload[field]));
    counts.set(i, (counts.get(i) ?? 0) + 1);
  }
  return [...counts]
    .filter(([, n]) => n === 2)
    .map(([i]) => i)
    .sort((a, b) => a - b);
}

// ------------------------------------------------------------------ setup

/** A second owner of the project on the web (inserted directly, as R1 server mode would). */
async function otherOwner(): Promise<Actor> {
  const principalId = newId('principal');
  const handle = `user:owner-${principalId.slice(-6).toLowerCase()}`;
  await database.db.execute(
    sql`insert into principal (id, kind, iss, subject, handle) values (${principalId}, 'user', 'urn:analyzr:test', ${principalId}, ${handle})`,
  );
  await database.db.execute(
    sql`insert into membership (project_id, principal_id, role) values (${projectId}, ${principalId}, 'owner')`,
  );
  return {
    principalId,
    kind: 'user',
    handle,
    clientId: 'analyzr-web',
    interactive: true,
    scopes: ['analyzr:read', 'analyzr:propose', 'analyzr:write', 'analyzr:review'],
    binding: null,
  };
}

beforeAll(async () => {
  database = await createTestDatabase();
  t = startTestApp(database);
  projectId = (await t.createProject(KEY)).id;
  await putModels(0);
  expect(
    (
      await send('POST', `/api/v1/projects/${KEY}/value-chains`, {
        key: 'main',
        content: chain({ steps: STEPS }),
      })
    ).status,
  ).toBe(201);
  x = await t.createToken(KEY, ['analyzr:read', 'analyzr:propose']);
  y = await t.createToken(KEY, ['analyzr:read', 'analyzr:propose']);
  const rule = async (name: string, kind: 'relation' | 'placement') => {
    const res = await send('POST', `/api/v1/projects/${KEY}/auto-accept-rules`, {
      name,
      kind,
      tier: 'semantic',
      minConfidence: 0.9,
      enabled: true,
      includeAdHoc: true,
    });
    expect(res.status).toBe(201);
    const saved = (await res.json()) as SaveAutoAcceptRuleResult;
    owner = { principalId: saved.rule.author.principalId, clientId: 'analyzr-web' };
    return saved.rule.id;
  };
  rules.a = await rule('Regel A', 'relation');
  rules.placementA = await rule('Platzierung A', 'placement');
  // Rule B's author is another owner: one principal's later acceptance would replace its earlier
  // one, two principals' stay in force side by side.
  const other = await otherOwner();
  const otherRule = async (name: string, kind: 'relation' | 'placement') =>
    (
      await t.useCases.createAutoAcceptRule(other, KEY, {
        name,
        enabled: true,
        note: null,
        kind,
        tier: 'semantic',
        minConfidence: 0.9,
        relationType: null,
        agentPrincipalId: null,
        llmModel: null,
        includeAdHoc: true,
        proposedBy: 'agent',
        derivedKind: null,
        converter: null,
      })
    ).rule.id;
  rules.b = await otherRule('Regel B', 'relation');
  rules.placementB = await otherRule('Platzierung B', 'placement');
  await propose(x, () => true);
  await putModels(1);
}, 600_000);

afterAll(async () => {
  await database?.drop();
});

// ------------------------------------------------------------------ the writes

describe('the owner’s writes over many items on PostgreSQL, multi-row against per-row', () => {
  it('applies a rule on changed endpoints across chunks: `endpoint_changed` between the decisions', async () => {
    const relations = await same(
      async (tx) => {
        const written = await acceptRelations(
          tx,
          projectId,
          await relationApply(tx, rules.a, () => true),
        );
        // The answer is each relation as written, `updatedAt` as read.
        const stored = new Map((await tx.relations.all(projectId)).map((r) => [r.id, r]));
        expect(written.map(({ updatedAt: _u, ...r }) => r)).toEqual(
          written.map((r) => {
            const { updatedAt: _u, ...row } = stored.get(r.id)!;
            return row;
          }),
        );
        return written;
      },
      async (tx) =>
        acceptRelationsRowByRow(tx, projectId, await relationApply(tx, rules.a, () => true)),
    );
    expect(relations.result).toHaveLength(M);
    // Each changed relation's acceptance anchors it on the head: `ok` again, across the chunks.
    expect(endpointPositions(relations.state)).toHaveLength(INDICES.filter(CHANGED_FIRST).length);
    expect(endpointPositions(relations.state).at(-1)).toBeGreaterThan(1000);
    expect(eventsOf(relations.state, 'from', from(1))).toEqual([
      'relation.decided',
      'relation.endpoint_changed changed → ok',
    ]);

    const placements = await same(
      async (tx) =>
        acceptPlacements(tx, projectId, await placementApply(tx, rules.placementA, () => true)),
      async (tx) =>
        acceptPlacementsRowByRow(
          tx,
          projectId,
          await placementApply(tx, rules.placementA, () => true),
        ),
    );
    expect(placements.result).toHaveLength(M);
    expect(endpointPositions(placements.state)).toHaveLength(INDICES.filter(CHANGED_FIRST).length);
    expect(endpointPositions(placements.state).at(-1)).toBeGreaterThan(1000);
  }, 300_000);

  describe('two acceptances in force on every fifth subject', () => {
    beforeAll(async () => {
      // Rule A accepts everything; receivers and processes change; Y proposes on some of them;
      // rule B (another owner's) accepts every fifth subject again, on the head's fingerprints.
      await commit(async (tx) => {
        await tx.projects.lockForWrite(projectId);
        await acceptRelations(tx, projectId, await relationApply(tx, rules.a, () => true));
        await acceptPlacements(
          tx,
          projectId,
          await placementApply(tx, rules.placementA, () => true),
        );
      });
      await putModels(2);
      await propose(y, BY_Y);
      await commit(async (tx) => {
        await tx.projects.lockForWrite(projectId);
        await acceptRelations(tx, projectId, await relationApply(tx, rules.b, TWICE));
        await acceptPlacements(tx, projectId, await placementApply(tx, rules.placementB, TWICE));
      });
    }, 600_000);

    const twice = INDICES.filter(TWICE);

    it('revokes every relation acceptance in the ledger’s order', async () => {
      const run = await same(
        async (tx) =>
          seqless(
            await revokeRelationAcceptances(tx, projectId, await relationRevocation(tx, 'ledger')),
          ),
        async (tx) =>
          seqless(
            await revokeRelationAcceptancesRowByRow(
              tx,
              projectId,
              await relationRevocation(tx, 'ledger'),
            ),
          ),
      );
      expect(run.result).toHaveLength(M + twice.length);
      // Written twice on both sides of the first round's chunk boundary (rule A's acceptances in
      // natural key order): the first revocation keeps rule B's, the second ends it.
      expect(writtenTwice(run.state, 'relation')).toEqual(twice);
      expect(eventsOf(run.state, 'from', from(1000))).toEqual([
        'relation.withdrawn',
        'relation.withdrawn',
      ]);
      expect(endpointPositions(run.state).length).toBeGreaterThan(0);
      expect(endpointPositions(run.state).at(-1)).toBeGreaterThan(1000);
      // Rule A's acceptance on old fingerprints falls back to Y's proposal on the head's.
      expect(eventsOf(run.state, 'from', from(6))).toEqual([
        'relation.withdrawn',
        'relation.endpoint_changed changed → ok',
      ]);
      // Rule B's acceptance on the head's falls back to X's proposal on old fingerprints.
      expect(eventsOf(run.state, 'from', from(15))).toEqual([
        'relation.withdrawn',
        'relation.withdrawn',
        'relation.endpoint_changed ok → changed',
      ]);
    }, 300_000);

    it('revokes every relation acceptance, the later first', async () => {
      const run = await same(
        async (tx) =>
          seqless(
            await revokeRelationAcceptances(
              tx,
              projectId,
              await relationRevocation(tx, 'later first'),
            ),
          ),
        async (tx) =>
          seqless(
            await revokeRelationAcceptancesRowByRow(
              tx,
              projectId,
              await relationRevocation(tx, 'later first'),
            ),
          ),
      );
      expect(writtenTwice(run.state, 'relation')).toEqual(twice);
      // Rule B's revocation leaves rule A's acceptance on older fingerprints in force; rule A's
      // then leaves Y's proposal on the head's (the second step starts from the first's state)
      // or X's on the oldest (no change after the first step).
      expect(eventsOf(run.state, 'from', from(30))).toEqual([
        'relation.withdrawn',
        'relation.endpoint_changed ok → changed',
        'relation.withdrawn',
        'relation.endpoint_changed changed → ok',
      ]);
      expect(eventsOf(run.state, 'from', from(15))).toEqual([
        'relation.withdrawn',
        'relation.endpoint_changed ok → changed',
        'relation.withdrawn',
      ]);
    }, 300_000);

    for (const order of ['ledger', 'later first'] as const) {
      it(`revokes every placement acceptance${order === 'ledger' ? ' in the ledger’s order' : ', the later first'}`, async () => {
        const run = await same(
          async (tx) =>
            revokePlacementAcceptances(tx, projectId, await placementRevocation(tx, order)),
          async (tx) =>
            revokePlacementAcceptancesRowByRow(tx, projectId, await placementRevocation(tx, order)),
        );
        expect(run.result).toHaveLength(M + twice.length);
        expect(writtenTwice(run.state, 'placement')).toEqual(twice);
        expect(endpointPositions(run.state).length).toBeGreaterThan(0);
        expect(eventsOf(run.state, 'process', proc(15))).toEqual(
          order === 'ledger'
            ? [
                'placement.withdrawn',
                'placement.withdrawn',
                'placement.endpoint_changed ok → changed',
              ]
            : [
                'placement.withdrawn',
                'placement.endpoint_changed ok → changed',
                'placement.withdrawn',
              ],
        );
        expect(eventsOf(run.state, 'process', proc(30))).toEqual(
          order === 'ledger'
            ? ['placement.withdrawn', 'placement.withdrawn']
            : [
                'placement.withdrawn',
                'placement.endpoint_changed ok → changed',
                'placement.withdrawn',
                'placement.endpoint_changed changed → ok',
              ],
        );
      }, 300_000);
    }
  });
});
