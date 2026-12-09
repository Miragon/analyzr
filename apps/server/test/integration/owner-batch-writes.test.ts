/**
 * The owner's writes over many items in multi-row statements (owner
 * decision 38's second choice) against PostgreSQL, over REST: the
 * auto-accept rules' "apply" and revocation, for relations and placements,
 * and a token revocation, each run on two projects with the same content,
 * one with the multi-row writes, the other with the per-row writes they
 * replaced (`test/support/row-by-row.ts`, swapped in behind the same
 * functions). After every step the two projects' events, relations,
 * relation assertions, placements, placement assertions and tasks (ids by
 * first appearance, timestamps and token prefixes left out) and the
 * answers are identical. Covered: a rule accepting nothing, one item, more
 * than one chunk of 1,000 rows (1,010 relations, 1,010 placements), items
 * another write touched between the dry run and the write (a second stance,
 * a human's rejection: 409, then the write from the newer state),
 * relations with several stances (the rule tier's and two agents'), a
 * revoked token with proposals on 1,010 relations and 1,010 placements,
 * acceptances whose proposal is gone (obsolete, the models queued again).
 * Last, the project lock still serializes an "apply" with a human's
 * decision on one of its items.
 */
import type {
  ApplyAutoAcceptResult,
  AutoAcceptRevocationResult,
  CreatedAgentToken,
  Ref,
  SaveAutoAcceptRuleResult,
  SaveValueChainResult,
} from '@analyzr/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createStore } from '../../src/db/store.ts';
import type { Actor } from '../../src/domain/actor.ts';
import { headFingerprints } from '../../src/domain/fingerprints.ts';
import type { PlacementAssertionRecord, Tx } from '../../src/domain/ports.ts';
import { applyProposal, type ProposalContext } from '../../src/domain/proposals.ts';
import { byRelation, naturalKey } from '../../src/domain/relation-state.ts';
import { loadChainState } from '../../src/domain/value-chain/chain-state.ts';
import { byPlacement, placementKey } from '../../src/domain/value-chain/placement-state.ts';
import {
  applyPlacementProposal,
  type PlacementContext,
} from '../../src/domain/value-chain/placements.ts';
import { startTestApp, type TestApp } from '../support/app.ts';
import { createTestDatabase, type TestDatabase } from '../support/db.ts';
import { fakeBpmn } from '../support/fake-analysis.ts';
import { chain } from '../support/value-chain.ts';

/** Whether the next write takes the per-row writes (the reference project). */
const mode = vi.hoisted(() => ({ rowByRow: false }));

vi.mock(import('../../src/domain/auto-accept/record.ts'), async (importOriginal) => {
  const actual = await importOriginal();
  const reference = () => import('../support/row-by-row.ts');
  return {
    ...actual,
    acceptRelations: async (...args: Parameters<typeof actual.acceptRelations>) =>
      mode.rowByRow
        ? (await reference()).acceptRelationsRowByRow(...args)
        : actual.acceptRelations(...args),
    acceptPlacements: async (...args: Parameters<typeof actual.acceptPlacements>) =>
      mode.rowByRow
        ? (await reference()).acceptPlacementsRowByRow(...args)
        : actual.acceptPlacements(...args),
    revokeRelationAcceptances: async (
      ...args: Parameters<typeof actual.revokeRelationAcceptances>
    ) =>
      mode.rowByRow
        ? (await reference()).revokeRelationAcceptancesRowByRow(...args)
        : actual.revokeRelationAcceptances(...args),
    revokePlacementAcceptances: async (
      ...args: Parameters<typeof actual.revokePlacementAcceptances>
    ) =>
      mode.rowByRow
        ? (await reference()).revokePlacementAcceptancesRowByRow(...args)
        : actual.revokePlacementAcceptances(...args),
  };
});

vi.mock(import('../../src/domain/revocation.ts'), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    withdrawRelationProposalsOf: async (
      ...args: Parameters<typeof actual.withdrawRelationProposalsOf>
    ) =>
      mode.rowByRow
        ? (await import('../support/row-by-row.ts')).withdrawRelationProposalsOfRowByRow(...args)
        : actual.withdrawRelationProposalsOf(...args),
  };
});

let database: TestDatabase;
let t: TestApp;

beforeAll(async () => {
  database = await createTestDatabase();
  t = startTestApp(database);
});

afterAll(async () => {
  await database.drop();
});

/** Relations and placements: more than one chunk of 1,000 rows, after one item drops out. */
const N = 1010;
const STEPS = Array.from({ length: 10 }, (_, i) => ({ id: `step-${i}`, name: `Schritt ${i}` }));
const pad = (i: number) => String(i).padStart(4, '0');
const SEND = 'a/send';
const RECV = 'b/recv';
const PROCS = 'p/procs';
const from = (i: number) => `${SEND}#T_${pad(i)}` as Ref;
const to = (i: number) => `${RECV}#C_${pad(i)}` as Ref;
const proc = (i: number) => `${PROCS}#P_${pad(i)}` as Ref;

async function json<T>(res: Response, status = 200): Promise<T> {
  const text = await res.text();
  expect(res.status, text.slice(0, 800)).toBe(status);
  return JSON.parse(text) as T;
}

function send(method: string, path: string, body: unknown) {
  return t.asOwner(path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/** One of the two projects, with its agents and rules. */
interface Side {
  key: string;
  id: string;
  rowByRow: boolean;
  x: CreatedAgentToken;
  y: CreatedAgentToken;
  rules: Record<'relation' | 'placement' | 'nothing', string>;
}

const write = <T>(fn: (tx: Tx) => Promise<T>) => createStore(database.db).write(fn);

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

/** An agent's ad-hoc relation proposals, through the write path the ad-hoc route takes. */
async function proposeRelations(side: Side, token: CreatedAgentToken, pairs: number[]) {
  await write(async (tx) => {
    const ctx: ProposalContext = {
      tx,
      projectId: side.id as never,
      actor: agentActor(token),
      fps: headFingerprints(await tx.facts.headProjectFacts(side.id as never)),
      relations: new Map(
        (await tx.relations.all(side.id as never)).map((r) => [
          naturalKey(r.type, r.fromRef, r.toRef),
          r,
        ]),
      ),
      histories: byRelation(await tx.assertions.listForProject(side.id as never)),
      declared: null,
      submissionId: null,
    };
    for (const i of pairs) {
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
    }
  });
}

/** An agent's ad-hoc placement proposals: process i on step i mod 10. */
async function proposePlacements(side: Side, token: CreatedAgentToken, processes: number[]) {
  await write(async (tx) => {
    const [record] = await tx.valueChains.list(side.id as never);
    if (!record) throw new Error('no chain');
    const state = await loadChainState(tx, record);
    const placements = await tx.placements.forChain(side.id as never, record.id);
    const ctx: PlacementContext = {
      tx,
      projectId: side.id as never,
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
        await tx.placementAssertions.listForChain(side.id as never, record.id),
      ),
      declared: null,
      submissionId: null,
    };
    for (const i of processes) {
      await applyPlacementProposal(ctx, {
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

/**
 * A project of N message pairs (the first three of the same name, so the
 * rule tier proposes them too), N processes and a chain of ten steps; X's
 * proposal on every pair and process, Y's on pairs 3 to 5 and process 3;
 * a relation rule, a placement rule and a rule that matches nothing.
 */
async function side(key: string, rowByRow: boolean): Promise<Side> {
  const project = await t.createProject(key);
  const name = (i: number, kind: 'send' | 'recv') =>
    i < 3 ? `Geteilt ${i}` : `${kind === 'send' ? 'Senden' : 'Empfangen'} ${i}`;
  const ids = Array.from({ length: N }, (_, i) => i);
  await t.putModel(
    key,
    SEND,
    fakeBpmn({
      processes: [
        {
          id: 'Process_Send',
          name: 'Senden',
          elements: ids.map((i) => ({
            kind: 'msg_throw',
            id: `T_${pad(i)}`,
            name: name(i, 'send'),
          })),
        },
      ],
    }),
  );
  await t.putModel(
    key,
    RECV,
    fakeBpmn({
      processes: [
        {
          id: 'Process_Recv',
          name: 'Empfangen',
          elements: ids.map((i) => ({
            kind: 'msg_catch',
            id: `C_${pad(i)}`,
            name: name(i, 'recv'),
          })),
        },
      ],
    }),
  );
  await t.putModel(
    key,
    PROCS,
    fakeBpmn({ processes: ids.map((i) => ({ id: `P_${pad(i)}`, name: `Prozess ${i}` })) }),
  );
  await json<SaveValueChainResult>(
    await send('POST', `/api/v1/projects/${key}/value-chains`, {
      key: 'main',
      content: chain({ steps: STEPS }),
    }),
    201,
  );
  const x = await t.createToken(key, ['analyzr:read', 'analyzr:propose']);
  const y = await t.createToken(key, ['analyzr:read', 'analyzr:propose']);
  const rule = async (draft: Record<string, unknown>) =>
    (
      await json<SaveAutoAcceptRuleResult>(
        await send('POST', `/api/v1/projects/${key}/auto-accept-rules`, {
          minConfidence: 0.9,
          enabled: true,
          includeAdHoc: true,
          ...draft,
        }),
        201,
      )
    ).rule.id;
  const s: Side = {
    key,
    id: project.id,
    rowByRow,
    x,
    y,
    rules: {
      relation: await rule({ name: 'Nachrichten', kind: 'relation', tier: 'semantic' }),
      placement: await rule({ name: 'Platzierungen', kind: 'placement', tier: 'semantic' }),
      nothing: await rule({ name: 'Lexikalisch', kind: 'relation', tier: 'lexical' }),
    },
  };
  await proposeRelations(s, x, ids);
  await proposeRelations(s, y, [3, 4, 5]);
  await proposePlacements(s, x, ids);
  await proposePlacements(s, y, [3]);
  return s;
}

// ------------------------------------------------------------------ the end state

const ULID = /^[a-z]{3}_[0-9A-HJKMNP-TV-Z]{26}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const VOLATILE = /(^at$|_at$|At$|^lease_token_hash$|^secret_hash$)/;

/** Ids replaced by their first appearance, timestamps dropped, the project key and the tokens' prefixes masked. */
function normalizer(masked: readonly string[]) {
  const ids = new Map<string, string>();
  const norm = (value: unknown): unknown => {
    if (typeof value === 'string') {
      if (ULID.test(value) || UUID.test(value)) {
        let id = ids.get(value);
        if (id === undefined) {
          id = `${value.slice(0, 3)}#${ids.size}`;
          ids.set(value, id);
        }
        return id;
      }
      return masked.reduce((s, p) => s.replaceAll(p, '<masked>'), value);
    }
    if (Array.isArray(value)) return value.map(norm);
    if (value !== null && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value as Record<string, unknown>)
          .filter(([k]) => !VOLATILE.test(k))
          .sort(([a], [b]) => (a < b ? -1 : 1))
          .map(([k, v]) => [k, norm(v)]),
      );
    }
    return value;
  };
  return norm;
}

async function table(projectId: string, name: string, order: string): Promise<unknown[]> {
  const rows = await database.db.execute<{ r: unknown }>(
    sql`select row_to_json(x) as r from ${sql.raw(name)} x where x.project_id = ${projectId} order by ${sql.raw(order)}`,
  );
  return rows.rows.map((x) => x.r);
}

/** The side's tables and an answer, normalized together (events first: they name every id). */
async function stateOf(s: Side, answer: unknown = null): Promise<string> {
  const norm = normalizer([s.key, s.x.prefix, s.y.prefix]);
  const state = {
    events: norm(await table(s.id, 'event', 'seq')),
    relations: norm(
      await table(s.id, 'relation', 'type, from_ref collate "C", to_ref collate "C"'),
    ),
    assertions: norm(await table(s.id, 'relation_assertion', 'seq')),
    placements: norm(
      await table(s.id, 'placement', 'element_id collate "C", generation, process_ref collate "C"'),
    ),
    placementAssertions: norm(await table(s.id, 'placement_assertion', 'seq')),
    tasks: norm(await table(s.id, 'analysis_task', 'seq')),
    answer: norm(answer),
  };
  return JSON.stringify(state, null, 1);
}

/** The first line where two states differ, with some context, else nothing. */
function firstDifference(a: string, b: string): string | null {
  if (a === b) return null;
  const x = a.split('\n');
  const y = b.split('\n');
  const i = x.findIndex((line, n) => line !== y[n]);
  const at = i === -1 ? Math.min(x.length, y.length) : i;
  return `line ${at}:\n${x.slice(Math.max(0, at - 8), at + 4).join('\n')}\n---\n${y
    .slice(Math.max(0, at - 8), at + 4)
    .join('\n')}`;
}

let batched: Side;
let reference: Side;

/**
 * Runs `step` on both sides (the reference with the per-row writes) and
 * compares the end states and answers.
 */
async function both<T>(step: (s: Side) => Promise<T>): Promise<T> {
  const answers: T[] = [];
  for (const s of [batched, reference]) {
    mode.rowByRow = s.rowByRow;
    try {
      answers.push(await step(s));
    } finally {
      mode.rowByRow = false;
    }
  }
  const [b, r] = [await stateOf(batched, answers[0]), await stateOf(reference, answers[1])];
  expect(firstDifference(b, r)).toBeNull();
  return answers[0]!;
}

const apply = (s: Side, rule: keyof Side['rules'], body: Record<string, unknown>, dryRun = false) =>
  send(
    'POST',
    `/api/v1/projects/${s.key}/auto-accept-rules/${s.rules[rule]}/apply${dryRun ? '?dryRun=true' : ''}`,
    body,
  );

const revoke = (s: Side, body: Record<string, unknown>, dryRun = false) =>
  send(
    'POST',
    `/api/v1/projects/${s.key}/auto-accept-revocations${dryRun ? '?dryRun=true' : ''}`,
    body,
  );

/** A rule's head revision and its dry run's count. */
async function dryRun(s: Side, rule: keyof Side['rules']): Promise<ApplyAutoAcceptResult> {
  return json<ApplyAutoAcceptResult>(await apply(s, rule, {}, true));
}

async function applied(s: Side, rule: keyof Side['rules']): Promise<ApplyAutoAcceptResult> {
  const dry = await dryRun(s, rule);
  return json<ApplyAutoAcceptResult>(
    await apply(s, rule, { revision: dry.revision, expectedCount: dry.count }),
  );
}

async function relationIdOf(s: Side, i: number): Promise<string> {
  const rows = await database.db.execute<{ id: string }>(
    sql`select id from relation where project_id = ${s.id} and from_ref = ${from(i)} and to_ref = ${to(i)}`,
  );
  const id = rows.rows[0]?.id;
  if (!id) throw new Error(`no relation ${i}`);
  return id;
}

/** A side's relations (by `from` and `to`) or placements (by step and process) as stored. */
async function stored(
  s: Side,
  kind: 'relation' | 'placement',
): Promise<Map<string, { id: string; status: string }>> {
  const rows = await database.db.execute<{ id: string; status: string; key: string }>(
    kind === 'relation'
      ? sql`select id, status, from_ref || ' ' || to_ref as key from relation where project_id = ${s.id}`
      : sql`select id, status, element_id || ' ' || process_ref as key from placement where project_id = ${s.id}`,
  );
  return new Map(rows.rows.map((r) => [r.key, { id: r.id, status: r.status }]));
}

/** Code unit order, as `byNaturalKey`. */
const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The placements' natural key order (step, then process; all in generation 1). */
const placementOrder = (indices: readonly number[]) =>
  indices
    .map((i) => ({ step: `step-${i % 10}`, process: proc(i) }))
    .sort((a, b) => byCodeUnit(a.step, b.step) || byCodeUnit(a.process, b.process));

async function count(query: ReturnType<typeof sql>): Promise<number> {
  const rows = await database.db.execute<{ n: number }>(query);
  return rows.rows[0]?.n ?? -1;
}

describe('the owner’s writes over many items, multi-row against per-row', () => {
  beforeAll(async () => {
    batched = await side('obw-multi', false);
    reference = await side('obw-rows', true);
    expect(firstDifference(await stateOf(batched), await stateOf(reference))).toBeNull();
  }, 300_000);

  it('applies a rule that accepts nothing', async () => {
    const result = await both((s) => applied(s, 'nothing'));
    expect(result).toMatchObject({ count: 0, items: [] });
  }, 120_000);

  it('applies the relation rule across chunks, from the state another write left after the dry run', async () => {
    const dry = await dryRun(batched, 'relation');
    expect(dry.count).toBe(N);
    // After the dry run: Y proposes on pair 7 too (a second stance; the count stays) and a
    // human rejects pair 8 (the count drops): 409, nothing written.
    const conflict = await both(async (s) => {
      await proposeRelations(s, s.y, [7]);
      const rejected = await send(
        'POST',
        `/api/v1/projects/${s.key}/relations/${await relationIdOf(s, 8)}/decision`,
        { verdict: 'reject', reason: 'Passt nicht.' },
      );
      expect(rejected.status).toBe(200);
      return json(
        await apply(s, 'relation', { revision: dry.revision, expectedCount: dry.count }),
        409,
      );
    });
    expect(conflict).toMatchObject({ code: 'conflict', count: N - 1 });
    const result = await both((s) => applied(s, 'relation'));
    expect(result.count).toBe(N - 1);
    expect(result.truncated).toBe(true);
    // The answer lists the first 1,000 in natural key order, each item its own relation as written.
    const rows = await stored(batched, 'relation');
    const listed = Array.from({ length: N }, (_, i) => i)
      .filter((i) => i !== 8)
      .slice(0, 1000);
    expect(result.items.map((i) => [i.id, i.from, i.to, i.status])).toEqual(
      listed.map((i) => [rows.get(`${from(i)} ${to(i)}`)?.id, from(i), to(i), 'accepted']),
    );
    expect(
      await count(
        sql`select count(*)::int as n from relation where project_id = ${batched.id} and status = 'accepted'`,
      ),
    ).toBe(N - 1);
  }, 180_000);

  it('applies the placement rule across chunks, a placement touched after the dry run', async () => {
    const dry = await dryRun(batched, 'placement');
    expect(dry.count).toBe(N);
    const result = await both(async (s) => {
      await proposePlacements(s, s.y, [9]);
      return json<ApplyAutoAcceptResult>(
        await apply(s, 'placement', { revision: dry.revision, expectedCount: dry.count }),
      );
    });
    expect(result.count).toBe(N);
    const rows = await stored(batched, 'placement');
    const listed = placementOrder(Array.from({ length: N }, (_, i) => i)).slice(0, 1000);
    expect(result.items.map((i) => [i.id, i.step, i.process, i.status])).toEqual(
      listed.map((p) => [rows.get(`${p.step} ${p.process}`)?.id, p.step, p.process, 'accepted']),
    );
  }, 180_000);

  it('revokes one acceptance by id', async () => {
    const id = await relationIdOf(batched, 4);
    const refId = await relationIdOf(reference, 4);
    const result = await both(async (s) => {
      const ids = [s === batched ? id : refId];
      const dry = await json<AutoAcceptRevocationResult>(await revoke(s, { ids }, true));
      return json<AutoAcceptRevocationResult>(
        await revoke(s, { ids, expectedCount: dry.count, reason: 'Stichprobe' }),
      );
    });
    expect(result).toMatchObject({ count: 1, toProposed: 1 });
  }, 120_000);

  it('withdraws a revoked token’s proposals on every relation and placement', async () => {
    await both(async (s) => {
      const res = await t.asOwner(`/api/v1/projects/${s.key}/agent-tokens/${s.x.id}`, {
        method: 'DELETE',
      });
      expect(res.status).toBe(204);
      return null;
    });
    // X's proposal is gone everywhere; acceptances, Y's and the rule tier's proposals stay.
    expect(
      await count(
        sql`select count(*)::int as n from relation_assertion where project_id = ${batched.id} and kind = 'withdrawal' and source_kind = 'agent'`,
      ),
    ).toBe(N);
    expect(
      await count(
        sql`select count(*)::int as n from relation where project_id = ${batched.id} and status = 'accepted'`,
      ),
    ).toBe(N - 2);
  }, 180_000);

  it('revokes every acceptance of a rule: the items turn obsolete and are judged again', async () => {
    for (const kind of ['relation', 'placement'] as const) {
      const result = await both(async (s) => {
        const dry = await json<AutoAcceptRevocationResult>(
          await revoke(s, { ruleId: s.rules[kind] }, true),
        );
        return json<AutoAcceptRevocationResult>(
          await revoke(s, { ruleId: s.rules[kind], expectedCount: dry.count }),
        );
      });
      expect(result.count).toBe(kind === 'relation' ? N - 2 : N);
      expect(result.toObsolete).toBeGreaterThan(N - 10);
      // In the ledger's order (the acceptances', natural key order), each item its own subject.
      const rows = await stored(batched, kind);
      const keys =
        kind === 'relation'
          ? Array.from({ length: N }, (_, i) => i)
              .filter((i) => i !== 4 && i !== 8)
              .map((i) => `${from(i)} ${to(i)}`)
          : placementOrder(Array.from({ length: N }, (_, i) => i)).map(
              (p) => `${p.step} ${p.process}`,
            );
      expect(result.items.map((i) => [i.id, i.status, i.outcome])).toEqual(
        keys.slice(0, 1000).map((key) => {
          const row = rows.get(key);
          return [row?.id, row?.status, row?.status === 'obsolete' ? 'obsolete' : 'proposed'];
        }),
      );
    }
    // Nothing in force: a revocation selects nothing and writes nothing but its event.
    const nothing = await both(async (s) => {
      const dry = await json<AutoAcceptRevocationResult>(
        await revoke(s, { ruleId: s.rules.nothing }, true),
      );
      return json<AutoAcceptRevocationResult>(
        await revoke(s, { ruleId: s.rules.nothing, expectedCount: dry.count }),
      );
    });
    expect(nothing.count).toBe(0);
  }, 180_000);
});

describe('the project lock', () => {
  it('serializes an "apply" with a human’s decision on one of its items', async () => {
    const s = await side('obw-lock', false);
    const dry = await dryRun(s, 'relation');
    const target = await relationIdOf(s, 20);
    const [applyRes, decided] = await Promise.all([
      apply(s, 'relation', { revision: dry.revision, expectedCount: dry.count }),
      send('POST', `/api/v1/projects/${s.key}/relations/${target}/decision`, {
        verdict: 'reject',
        reason: 'Gleichzeitig.',
      }),
    ]);
    expect(decided.status).toBe(200);
    const history = (
      await database.db.execute<{ kind: string; auto: string | null }>(
        sql`select kind, auto_accept_rule_id as auto from relation_assertion where relation_id = ${target} order by seq`,
      )
    ).rows.map((r) => `${r.kind}${r.auto ? ' by rule' : ''}`);
    const accepted = await count(
      sql`select count(*)::int as n from relation_assertion where project_id = ${s.id} and auto_accept_rule_id is not null`,
    );
    if (applyRes.status === 200) {
      // The apply came first: the rejection follows the rule's acceptance.
      expect(history.slice(-2)).toEqual(['decision by rule', 'decision']);
      expect(accepted).toBe(N);
    } else {
      // The rejection came first: the count changed, nothing accepted.
      expect(applyRes.status).toBe(409);
      expect(history.at(-1)).toBe('decision');
      expect(accepted).toBe(0);
    }
  }, 180_000);
});
