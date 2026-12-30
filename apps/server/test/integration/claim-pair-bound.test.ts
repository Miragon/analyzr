/**
 * The claim's pair bound (owner decision 36, „Kappen, Rest als Befund“) end
 * to end, on a generated fan-out: 300 throws and 300 catches in a band, each
 * with five lexical partners, every endpoint with long texts in a process of
 * its own, 1,500 pairs, far more than 400 KB of either side's claim. Each
 * claim names fewer than 300 of them; the dry run of a PUT, the summary's
 * pairs to judge and the claims read the same pairs; one finding
 * `claim-bound` per model names the rest in `GET …/findings`,
 * `GET …/landscape` and the claim; a submission that judges every pair its
 * claim names leaves nothing uncovered. The same band with short names fits
 * the bytes, and each claim names 500 pairs, as many as one submission
 * answers (the owner's „Zusätzlich ~500 Paare“).
 */
import {
  AmendModelResult,
  CLAIM_PAIR_BYTES,
  CLAIM_PAIRS,
  MAX_FINDING_REFS,
  type PutModelResult,
  type ClaimInput,
  type FindingList,
  type Landscape,
  type OpenQuestionPage,
  type ProjectSummary,
  type PutModelDryRunResult,
  type TypedPair,
} from '@analyzr/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startTestApp, type TestApp } from '../support/app.ts';
import { createTestDatabase, type TestDatabase } from '../support/db.ts';
import { fakeBpmn } from '../support/fake-analysis.ts';
import { bandFanOut, RECEIVER, SENDER } from '../support/fan-out.ts';
import { asAgent, claim, submission, submit, type Caller } from '../support/pipeline.ts';

const N = 300;
const P = 'fan';
const specs = bandFanOut(N, true);
/** The band with short names: its pairs fit the bytes, not the count. */
const SHORT = 'fan-short';
const shortSpecs = bandFanOut(N);

let database: TestDatabase;
let t: TestApp;
let agent: Caller;

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await t.asOwner(path, init);
  const text = await res.text();
  if (!res.ok) throw new Error(`${path}: ${res.status} ${text.slice(0, 400)}`);
  return JSON.parse(text) as T;
}

async function assignmentOf(taskId: string): Promise<TypedPair[]> {
  const r = await database.db.execute(
    sql`SELECT assignment FROM analysis_task WHERE id = ${taskId}`,
  );
  const [row] = r.rows as { assignment: TypedPair[] | null }[];
  return row?.assignment ?? [];
}

const keyOf = (p: { type: string; from: string; to: string }) => `${p.type} ${p.from} ${p.to}`;

/** The bytes the pairs to judge take in a claim input: their tuples, the partners and processes they name. */
function pairBytes(input: ClaimInput): number {
  const bytes = (v: unknown) => Buffer.byteLength(JSON.stringify(v), 'utf8');
  const assigned = input.candidates.filter((c) => c[3] !== 'compatible');
  const own = `${input.model.key}#`;
  const partners = new Set(assigned.flatMap((c) => [c[1], c[2]]).filter((r) => !r.startsWith(own)));
  const processes = new Set([...partners].map((r) => input.partners[r]?.process));
  let total = assigned.reduce((sum, c) => sum + bytes(c) + 1, 0);
  for (const r of partners) total += bytes(r) + 1 + bytes(input.partners[r]) + 1;
  for (const p of processes) {
    if (p !== undefined) total += bytes(p) + 1 + bytes(input.partnerProcesses?.[p]) + 1;
  }
  return total;
}

beforeAll(async () => {
  database = await createTestDatabase();
  t = startTestApp(database);
  for (const [project, all] of [
    [P, specs],
    [SHORT, shortSpecs],
  ] as const) {
    await t.createProject(project);
    for (const key of [SENDER, RECEIVER]) {
      const spec = all[key];
      if (!spec) throw new Error(key);
      expect((await t.putModel(project, key, fakeBpmn(spec))).status).toBe(201);
    }
  }
  agent = asAgent(t, (await t.createToken(P, ['analyzr:read', 'analyzr:propose'])).secret);
}, 120_000);

afterAll(async () => {
  await database.drop();
});

describe('the claim’s pair bound on a fan-out', () => {
  it('lists one finding claim-bound per model in the findings and the landscape', async () => {
    const bound = (items: Landscape['findings']) =>
      items
        .filter((f) => f.kind === 'claim-bound')
        .map((f) => [
          new Set(f.refs.map((r) => r.split('#')[0])),
          f.refs.length,
          f.refCount ?? f.refs.length,
        ]);
    const { items } = await json<FindingList>(`/api/v1/projects/${P}/findings`);
    // Every endpoint of each side has pairs left out: the answer lists the first
    // MAX_FINDING_REFS of them and counts all (owner decision 35, „Kappen mit Anzahl“).
    expect(bound(items)).toEqual([
      [new Set([SENDER]), MAX_FINDING_REFS, N],
      [new Set([RECEIVER]), MAX_FINDING_REFS, N],
    ]);
    const landscape = await json<Landscape>(`/api/v1/projects/${P}/landscape`);
    expect(landscape.findings.filter((f) => f.kind === 'claim-bound')).toEqual(
      items.filter((f) => f.kind === 'claim-bound'),
    );
    // The model's own findings list every ref of the model, so the model view marks all N.
    const own = await json<FindingList>(
      `/api/v1/projects/${P}/findings?modelKey=${encodeURIComponent(SENDER)}`,
    );
    expect(bound(own.items)).toEqual([[new Set([SENDER]), N, N]]);
    expect(own.items.find((f) => f.kind === 'claim-bound')).not.toHaveProperty('refCount');
  });

  it('names the same pairs in the dry run, the summary and the claims, within the bound', async () => {
    // A dry run of the sender with one documentation changed (new facts, its task queued again):
    // its pairs to judge are those its claim will name.
    const changed = structuredClone(specs[SENDER]);
    const first = changed?.processes[0];
    if (!changed || !first) throw new Error('no sender');
    first.doc = 'Geändert';
    const dry = await json<PutModelDryRunResult>(
      `/api/v1/projects/${P}/models/by-key/${encodeURIComponent(SENDER)}?dryRun=true`,
      {
        method: 'PUT',
        headers: { 'content-type': 'application/xml' },
        body: fakeBpmn(changed),
      },
    );
    expect(dry.impact.relationsTasks.queued.items).toEqual([SENDER]);

    const summary = await json<ProjectSummary>(`/api/v1/projects/${P}/summary`);
    expect(summary.pairsToJudge).toBeGreaterThan(0);
    // Far fewer than the fan-out's 1,500: neither side's claim names all of its pairs.
    expect(summary.pairsToJudge).toBeLessThan(2 * 300);

    const [a] = await claim(agent, { projectId: P, modelKey: SENDER });
    if (!a) throw new Error('no task for the sender');
    const lexical = a.input.candidates.filter((c) => c[3] === 'lexical');
    expect(lexical.length).toBeGreaterThan(0);
    expect(lexical.length).toBeLessThan(N);
    expect(pairBytes(a.input)).toBeLessThanOrEqual(CLAIM_PAIR_BYTES);
    expect(a.input.bounds?.pairsOmitted).toBe(5 * N - lexical.length);
    // At most MAX_FINDING_REFS of its N endpoints, the first in order, all counted (blind review 12).
    const finding = a.input.findings?.find((f) => f.kind === 'claim-bound');
    const { items } = await json<FindingList>(`/api/v1/projects/${P}/findings`);
    const listed = items.find(
      (f) => f.kind === 'claim-bound' && f.refs.every((r) => r.startsWith(`${SENDER}#`)),
    );
    expect(finding?.refs).toEqual(listed?.refs.slice(0, MAX_FINDING_REFS));
    expect(finding?.refCount).toBe(N);
    expect(finding?.detail).toContain(`nennt dem Agenten ${lexical.length} von 1.500`);
    // Nothing else waits on the sender's pairs: its claim is assigned every one it names, the
    // count the dry run gave.
    const assignedA = await assignmentOf(a.taskId);
    expect(assignedA.map(keyOf).sort()).toEqual(
      lexical.map(([type, from, to]) => keyOf({ type, from, to })).sort(),
    );
    expect(dry.impact.relationsTasks.pairs).toBe(assignedA.length);

    const [b] = await claim(agent, { projectId: P, modelKey: RECEIVER });
    if (!b) throw new Error('no task for the receiver');
    expect(pairBytes(b.input)).toBeLessThanOrEqual(CLAIM_PAIR_BYTES);
    expect(b.input.bounds?.pairsOmitted).toBeGreaterThan(0);
    const union = new Set([...assignedA, ...(await assignmentOf(b.taskId))].map(keyOf));
    expect(union.size).toBe(summary.pairsToJudge);

    // A submission that judges every pair the claim named leaves nothing uncovered.
    const result = await submit(agent, a.taskId, {
      ...submission(a, []),
      noLinks: assignedA.map((p) => ({ ...p, reason: 'no-evidence: nicht verbunden' })),
    });
    expect(result.noLinks?.counts.stored).toBe(assignedA.length);
    expect(result.uncovered).toEqual({ count: 0, pairs: [] });
  });
});

describe('the claim’s pair count on a fan-out of short names', () => {
  it('names 500 pairs per claim, the same in the dry run, the summary and the submission', async () => {
    const short = asAgent(
      t,
      (await t.createToken(SHORT, ['analyzr:read', 'analyzr:propose'])).secret,
    );
    const changed = structuredClone(shortSpecs[SENDER]);
    const first = changed?.processes[0];
    if (!changed || !first) throw new Error('no sender');
    first.doc = 'Geändert';
    const dry = await json<PutModelDryRunResult>(
      `/api/v1/projects/${SHORT}/models/by-key/${encodeURIComponent(SENDER)}?dryRun=true`,
      {
        method: 'PUT',
        headers: { 'content-type': 'application/xml' },
        body: fakeBpmn(changed),
      },
    );
    const summary = await json<ProjectSummary>(`/api/v1/projects/${SHORT}/summary`);
    const [a] = await claim(short, { projectId: SHORT, modelKey: SENDER });
    if (!a) throw new Error('no task for the sender');
    const lexical = a.input.candidates.filter((c) => c[3] === 'lexical');
    // The bytes would allow all 1,500: the count ends the quota.
    expect(lexical).toHaveLength(CLAIM_PAIRS);
    expect(pairBytes(a.input)).toBeLessThan(CLAIM_PAIR_BYTES / 2);
    expect(a.input.bounds?.pairsOmitted).toBe(5 * N - CLAIM_PAIRS);
    expect(a.input.findings?.find((f) => f.kind === 'claim-bound')?.detail).toContain(
      'nennt dem Agenten 500 von 1.500 möglichen Paaren, höchstens 500 und',
    );
    const assignedA = await assignmentOf(a.taskId);
    expect(assignedA).toHaveLength(CLAIM_PAIRS);
    expect(dry.impact.relationsTasks.pairs).toBe(CLAIM_PAIRS);
    const [b] = await claim(short, { projectId: SHORT, modelKey: RECEIVER });
    if (!b) throw new Error('no task for the receiver');
    const union = new Set([...assignedA, ...(await assignmentOf(b.taskId))].map(keyOf));
    expect(union.size).toBe(summary.pairsToJudge);
    // One submission answers the whole assignment: nothing uncovered.
    const result = await submit(short, a.taskId, {
      ...submission(a, []),
      noLinks: assignedA.map((p) => ({ ...p, reason: 'no-evidence: nicht verbunden' })),
    });
    expect(result.noLinks?.counts.stored).toBe(CLAIM_PAIRS);
    expect(result.uncovered).toEqual({ count: 0, pairs: [] });
  });
});

describe('an amendment’s cost on a fan-out of short names (blind review 12)', () => {
  it('counts the pairs the model’s next claim judges again, within its 500, not every pair it has', async () => {
    const key = 'fan-cost';
    await t.createProject(key);
    let senderId = '';
    for (const modelKey of [SENDER, RECEIVER]) {
      const spec = shortSpecs[modelKey];
      if (!spec) throw new Error(modelKey);
      const res = await t.putModel(key, modelKey, fakeBpmn(spec));
      expect(res.status).toBe(201);
      if (modelKey === SENDER) senderId = ((await res.json()) as PutModelResult).model.id;
    }
    const caller = asAgent(
      t,
      (await t.createToken(key, ['analyzr:read', 'analyzr:propose'])).secret,
    );
    // Each side judges what its claim names: together more pairs than one claim names.
    const judged = new Set<string>();
    for (const modelKey of [RECEIVER, SENDER]) {
      const [task] = await claim(caller, { projectId: key, modelKey });
      if (!task) throw new Error(`no task for ${modelKey}`);
      const pairs = await assignmentOf(task.taskId);
      await submit(caller, task.taskId, {
        ...submission(task, []),
        noLinks: pairs.map((p) => ({ ...p, reason: 'no-evidence: nicht verbunden' })),
      });
      for (const p of pairs) judged.add(keyOf(p));
    }
    expect(judged.size).toBeGreaterThan(CLAIM_PAIRS);
    const amend = async (dryRun: boolean) => {
      const model = await json<{ headRev: number }>(`/api/v1/projects/${key}/models/${senderId}`);
      const res = await t.asOwner(
        `/api/v1/projects/${key}/models/${senderId}/amendments${dryRun ? '?dryRun=true' : ''}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'if-match': `"r${model.headRev}"` },
          body: JSON.stringify({
            items: [{ elementId: 'Process_Sender', op: 'process-documentation', after: 'Neu' }],
          }),
        },
      );
      const text = await res.text();
      expect(res.status, text.slice(0, 400)).toBe(dryRun ? 200 : 201);
      return AmendModelResult.parse(JSON.parse(text));
    };
    const dry = await amend(true);
    expect(dry.cost.factsChange).toBe(true);
    await amend(false);
    const [next] = await claim(caller, { projectId: key, modelKey: SENDER });
    if (!next) throw new Error('no task for the sender after the amendment');
    const again = (await assignmentOf(next.taskId)).filter((p) => judged.has(keyOf(p)));
    expect(again.length).toBeGreaterThan(0);
    expect(again.length).toBeLessThanOrEqual(CLAIM_PAIRS);
    expect(dry.cost.pairsToRejudge).toBe(again.length);
  });
});

describe('an answer about a process with more pairs than a claim names (M6 S7)', () => {
  it('brings each model one task that shows it, and what is left out brings no further one', async () => {
    const key = 'fan-answer';
    await t.createProject(key);
    for (const modelKey of [SENDER, RECEIVER]) {
      const spec = shortSpecs[modelKey];
      if (!spec) throw new Error(modelKey);
      expect((await t.putModel(key, modelKey, fakeBpmn(spec))).status).toBe(201);
    }
    const caller = asAgent(
      t,
      (await t.createToken(key, ['analyzr:read', 'analyzr:propose'])).secret,
    );
    const judged = new Set<string>();
    const judge = async (modelKey: string): Promise<ClaimInput> => {
      const [task] = await claim(caller, { projectId: key, modelKey });
      if (!task) throw new Error(`no task for ${modelKey}`);
      const pairs = await assignmentOf(task.taskId);
      expect(pairs.length).toBeGreaterThan(0);
      for (const p of pairs) judged.add(keyOf(p));
      await submit(caller, task.taskId, {
        ...submission(task, []),
        noLinks: pairs.map((p) => ({ ...p, reason: 'no-evidence: nicht verbunden' })),
      });
      return task.input;
    };
    const waiting = async () => {
      const r = await database.db.execute(sql`
        SELECT m.key FROM analysis_task x JOIN model m ON m.id = x.model_id
        JOIN project p ON p.id = x.project_id
        WHERE p.key = ${key} AND x.kind = 'relations' AND x.state IN ('queued', 'claimed')
        ORDER BY m.key`);
      return (r.rows as { key: string }[]).map((row) => row.key);
    };
    for (const modelKey of [SENDER, RECEIVER]) await judge(modelKey);
    expect(await waiting()).toEqual([]);
    expect(judged.size).toBeGreaterThan(CLAIM_PAIRS);

    // Every judged pair ends in the receiver's process: more than one claim takes.
    const process = `${RECEIVER}#${shortSpecs[RECEIVER]?.processes[0]?.id ?? ''}`;
    const { items } = await json<OpenQuestionPage>(
      `/api/v1/projects/${key}/open-questions?limit=200&modelKey=${encodeURIComponent(RECEIVER)}`,
    );
    const question = items.find(
      (q) => q.kind === 'undocumented-process' && q.subject.id === process,
    );
    const res = await t.asOwner(
      `/api/v1/projects/${key}/open-questions/${question?.id ?? ''}/answers`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: 'Nimmt an, was die andere Seite schickt.' }),
      },
    );
    expect(res.status, await res.text()).toBe(201);
    expect(await waiting()).toEqual([SENDER, RECEIVER]);
    for (const modelKey of [SENDER, RECEIVER]) {
      expect((await judge(modelKey)).answers?.map((a) => a.subject)).toEqual([process]);
    }
    // Pairs judged without the answer are left, as a finding: they come up with the next analysis.
    expect(await waiting()).toEqual([]);
  });
});
