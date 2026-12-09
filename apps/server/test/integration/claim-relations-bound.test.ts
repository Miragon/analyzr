/**
 * The claim's pair bound counts the assigned relations, first (blind review
 * 14): 30 message names, each thrown five times in `a/hub` and caught five
 * times in `b/rx`, give 750 key-tier proposals around each model, more than
 * one claim names ({@link CLAIM_PAIRS}). Each claim is assigned at most 500
 * pairs and lists no relation it leaves out; `bounds.pairsOmitted`, the
 * finding `claim-bound`, the dry run of a PUT, the summary's pairs to judge
 * and a submission's `uncovered` agree with it. A relation beyond one
 * model's bound that another model's claim judged is listed all the same,
 * as its judgement names it (blind review 15).
 */
import {
  CLAIM_PAIRS,
  type FindingList,
  type ProjectSummary,
  type PutModelDryRunResult,
  type TypedPair,
} from '@analyzr/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startTestApp, type TestApp } from '../support/app.ts';
import { createTestDatabase, type TestDatabase } from '../support/db.ts';
import { fakeBpmn, type FakeModelSpec } from '../support/fake-analysis.ts';
import { claim, item, submission, submit, type Caller } from '../support/pipeline.ts';

const NAMES = 30;
const PER = 5;
const HUB = 'a/hub';
const RX = 'b/rx';

function model(kind: 'msg_throw' | 'msg_catch', id: string, doc?: string): FakeModelSpec {
  const elements = [];
  for (let n = 0; n < NAMES; n++) {
    for (let i = 0; i < PER; i++) {
      const prefix = kind === 'msg_throw' ? 'T' : 'C';
      elements.push({ kind, id: `${prefix}_${n}_${i}`, name: `Nachricht ${n}` });
    }
  }
  return { processes: [{ id, elements, ...(doc === undefined ? {} : { doc }) }] };
}

const keyOf = (p: { type: string; from: string; to: string }) => `${p.type} ${p.from} ${p.to}`;

/** The pairs a claimed task was assigned. */
async function assignmentIn(database: TestDatabase, taskId: string): Promise<TypedPair[]> {
  const r = await database.db.execute(
    sql`SELECT assignment FROM analysis_task WHERE id = ${taskId}`,
  );
  const [row] = r.rows as { assignment: TypedPair[] | null }[];
  return row?.assignment ?? [];
}

describe('a claim’s pair bound with more relations than it names (blind review 14)', () => {
  let database: TestDatabase;
  let t: TestApp;
  let owner: Caller;
  beforeAll(async () => {
    database = await createTestDatabase();
    t = startTestApp(database);
    owner = (path, init) => t.asOwner(path, init);
    await t.createProject('rel');
    expect((await t.putModel('rel', HUB, fakeBpmn(model('msg_throw', 'Process_hub')))).status).toBe(
      201,
    );
    expect((await t.putModel('rel', RX, fakeBpmn(model('msg_catch', 'Process_rx')))).status).toBe(
      201,
    );
  }, 120_000);
  afterAll(() => database.drop());

  const json = async <T>(path: string, init?: RequestInit): Promise<T> => {
    const res = await owner(path, init);
    const text = await res.text();
    if (!res.ok) throw new Error(`${path}: ${res.status} ${text.slice(0, 400)}`);
    return JSON.parse(text) as T;
  };
  const assignmentOf = (taskId: string) => assignmentIn(database, taskId);

  it('assigns and lists at most the bound, and the counts agree with it', async () => {
    const summary = await json<ProjectSummary>('/api/v1/projects/rel/summary');
    // A dry run of the hub with new facts queues its task again: its claim's pairs.
    const dry = await json<PutModelDryRunResult>(
      `/api/v1/projects/rel/models/by-key/${encodeURIComponent(HUB)}?dryRun=true`,
      {
        method: 'PUT',
        headers: { 'content-type': 'application/xml' },
        body: fakeBpmn(model('msg_throw', 'Process_hub', 'Geändert')),
      },
    );
    expect(dry.impact.relationsTasks.queued.items).toEqual([HUB]);

    const [hub] = await claim(owner, {
      projectId: 'rel',
      modelKey: HUB,
      max: 1,
    });
    if (!hub) throw new Error('no claim of the hub');
    const { input } = hub;
    const proposed = input.relations.filter((r) => r.status === 'proposed');
    // The 750 proposals take the bound first: 500 assigned, 250 left out and not listed.
    const assigned = await assignmentOf(hub.taskId);
    expect(assigned).toHaveLength(CLAIM_PAIRS);
    expect(proposed).toHaveLength(CLAIM_PAIRS);
    expect(new Set(proposed.map(keyOf))).toEqual(new Set(assigned.map(keyOf)));
    expect(input.bounds?.pairsOmitted).toBe(NAMES * PER * PER - CLAIM_PAIRS);
    const bound = input.findings?.find((f) => f.kind === 'claim-bound');
    expect(bound?.detail).toContain('nennt dem Agenten 500 von 750 möglichen Paaren');
    // As `GET …/findings` lists it.
    const listed = await json<FindingList>(
      `/api/v1/projects/rel/findings?modelKey=${encodeURIComponent(HUB)}`,
    );
    expect(listed.items.find((f) => f.kind === 'claim-bound')?.detail).toBe(bound?.detail);
    // The dry run counted the hub's claim, as it came.
    expect(dry.impact.relationsTasks.pairs).toBe(CLAIM_PAIRS);

    // One submission answers the claim: an empty one leaves its 500 uncovered, no more.
    const result = await submit(owner, hub.taskId, submission(hub, []));
    expect(result.uncovered?.count).toBe(CLAIM_PAIRS);

    // The receiver's claim skips what the hub's holds; together they are the summary's pairs.
    const [rx] = await claim(owner, {
      projectId: 'rel',
      modelKey: RX,
      max: 1,
    });
    if (!rx) throw new Error('no claim of the receiver');
    const rxAssigned = await assignmentOf(rx.taskId);
    expect(rxAssigned.length).toBeLessThanOrEqual(CLAIM_PAIRS);
    expect(new Set([...assigned, ...rxAssigned].map(keyOf)).size).toBe(summary.pairsToJudge);
    expect(rx.input.relations.filter((r) => r.status === 'proposed').length).toBeLessThanOrEqual(
      CLAIM_PAIRS,
    );
  });
});

describe('a judged relation beyond a claim’s bound (blind review 15)', () => {
  let database: TestDatabase;
  let t: TestApp;
  let owner: Caller;
  beforeAll(async () => {
    database = await createTestDatabase();
    t = startTestApp(database);
    owner = (path, init) => t.asOwner(path, init);
    await t.createProject('rel');
    expect((await t.putModel('rel', HUB, fakeBpmn(model('msg_throw', 'Process_hub')))).status).toBe(
      201,
    );
    expect((await t.putModel('rel', RX, fakeBpmn(model('msg_catch', 'Process_rx')))).status).toBe(
      201,
    );
  }, 120_000);
  afterAll(() => database.drop());

  it('is listed in the claim that judges it beyond its bound, as its judgement names it', async () => {
    // Each claim shares its 500 pairs round by round over its own model's 150 endpoints, each
    // one's first by ref: the hub's `T_0_4` keeps its pair with `C_0_0` (its first), while the
    // receiver's `C_0_0` keeps its first three or four partners, not `T_0_4` (its fifth).
    const from = `${HUB}#T_0_4`;
    const to = `${RX}#C_0_0`;
    const [hub] = await claim(owner, { projectId: 'rel', modelKey: HUB, max: 1 });
    if (!hub) throw new Error('no claim of the hub');
    const judgedPair = hub.input.relations.find((r) => r.from === from && r.to === to);
    if (!judgedPair) throw new Error('the hub’s claim does not name the pair');
    // The hub's agent proposes it: a current link verdict on the pair.
    await submit(owner, hub.taskId, submission(hub, [item(judgedPair.type, from, to)]));

    const [rx] = await claim(owner, { projectId: 'rel', modelKey: RX, max: 1 });
    if (!rx) throw new Error('no claim of the receiver');
    // Beyond the receiver's bound: no pair of its assignment …
    expect(rx.input.bounds?.pairsOmitted).toBe(NAMES * PER * PER - CLAIM_PAIRS);
    expect((await assignmentIn(database, rx.taskId)).map(keyOf)).not.toContain(
      keyOf({ type: judgedPair.type, from, to }),
    );
    // … but judged, so listed: every judged link's relation is in `relations`.
    const listed = new Set(rx.input.relations.map((r) => r.id));
    const links = (rx.input.judged ?? []).filter((j) => 'relation' in j);
    expect(links.map((j) => j.relation)).toContain(judgedPair.id);
    expect(links.filter((j) => !listed.has(j.relation))).toEqual([]);
  });
});
