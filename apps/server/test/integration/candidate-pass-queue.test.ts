/**
 * Candidate passes before transactions, in a bounded queue (blind review
 * 12): no read, write or claim holds a transaction while its pass computes
 * or waits; a claim computes only the passes of the projects whose tasks it
 * takes, each once, and leaves a relations task queued (saying so) while
 * its candidates are not at hand; a read the queue has no room or time for
 * answers without candidates and says why, and the summary keeps no such
 * answer.
 */
import type {
  AmendModelResult,
  ClaimResult,
  ProjectSummary,
  PutModelResult,
} from '@analyzr/contracts';
import { candidatePass } from '@analyzr/relations';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { CandidatePasses, type CandidatePassOptions } from '../../src/candidate-passes.ts';
import type { AnalysisPort } from '../../src/domain/ports.ts';
import { DecodedPass, encodePass } from '../../src/parse/candidate-codec.ts';
import { startTestApp } from '../support/app.ts';
import { createTestDatabase } from '../support/db.ts';
import { fakeAnalysis, fakeBpmn, type FakeModelSpec } from '../support/fake-analysis.ts';
import { claim, type Caller } from '../support/pipeline.ts';

function side(kind: 'msg_throw' | 'msg_catch', word: string): FakeModelSpec {
  return {
    processes: [
      {
        id: `Process_${word}`,
        elements: Array.from({ length: 5 }, (_, i) => ({
          kind,
          id: `${kind === 'msg_throw' ? 'Event' : 'Start'}_${i}`,
          name: `${word} ${i}`,
        })),
      },
    ],
  };
}

/** One compute of a pass: its models and the transactions open in the database meanwhile. */
interface Compute {
  models: string[];
  openTransactions: number;
}

/**
 * An app whose candidate passes go through a real {@link CandidatePasses}
 * over a computation the test holds at a gate: each compute notes the
 * transactions open in the app's database when it starts.
 */
async function gatedApp() {
  const database = await createTestDatabase();
  const computes: Compute[] = [];
  // Client backends only: an autovacuum worker on the fresh database's catalogs holds a
  // transaction of its own there at any time.
  const openTransactions = async (): Promise<number> => {
    const r = await database.db.execute<{ n: string }>(
      sql`SELECT count(*) AS n FROM pg_stat_activity
          WHERE datname = ${database.name} AND backend_type = 'client backend'
            AND xact_start IS NOT NULL AND pid <> pg_backend_pid()`,
    );
    return Number(r.rows[0]?.n);
  };
  let passes = new CandidatePasses(() => Promise.reject(new Error('reset first')));
  let started = Promise.resolve();
  let open = () => {};
  /** A fresh cache, its computes held until `release`; `started` once the first one began. */
  const reset = (options: CandidatePassOptions = {}) => {
    let begin = () => {};
    started = new Promise<void>((resolve) => (begin = resolve));
    const gate = new Promise<void>((resolve) => (open = resolve));
    passes = new CandidatePasses(async (facts) => {
      computes.push({
        models: facts.models.map((m) => m.modelKey),
        openTransactions: await openTransactions(),
      });
      begin();
      await gate;
      return { ok: true, pass: new DecodedPass(encodePass(candidatePass(facts))) };
    }, options);
    computes.length = 0;
  };
  const analysis: AnalysisPort = {
    ...fakeAnalysis(),
    candidatePass: (request) => passes.get(request),
    cachedCandidatePass: (version) => passes.peek(version),
  };
  const t = startTestApp(database, { analysis });
  const owner: Caller = (path, init) => t.asOwner(path, init);
  /** A project with two models whose endpoints pair: a relations task each. */
  const project = async (key: string, word: string) => {
    await t.createProject(key);
    expect((await t.putModel(key, 'a/sender', fakeBpmn(side('msg_throw', word)))).status).toBe(201);
    expect((await t.putModel(key, 'b/receiver', fakeBpmn(side('msg_catch', word)))).status).toBe(
      201,
    );
  };
  return {
    database,
    t,
    owner,
    computes,
    project,
    reset,
    started: () => started,
    release: () => open(),
    passes: () => passes,
    close: () => database.drop(),
  };
}

type Gated = Awaited<ReturnType<typeof gatedApp>>;

const claimBody = (body: object): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

describe('candidate passes outside transactions (blind review 12)', () => {
  let g: Gated;
  beforeAll(async () => {
    g = await gatedApp();
    await g.project('reads', 'Auftrag');
  }, 120_000);
  afterAll(() => g.close());

  it('computes no pass while a read holds a transaction: summary, open questions, findings, landscape', async () => {
    for (const path of ['summary', 'open-questions', 'findings', 'landscape']) {
      g.reset();
      const pending = g.owner(`/api/v1/projects/reads/${path}`);
      await g.started();
      expect(g.computes, path).toEqual([
        { models: ['a/sender', 'b/receiver'], openTransactions: 0 },
      ]);
      g.release();
      expect((await pending).status, path).toBe(200);
    }
  });

  it('computes no pass in a claim’s transaction, and a write is not held up meanwhile', async () => {
    g.reset();
    const pending = g.owner('/api/v1/analyses/claim', claimBody({ projectId: 'reads', max: 1 }));
    await g.started();
    expect(g.computes).toEqual([{ models: ['a/sender', 'b/receiver'], openTransactions: 0 }]);
    // The claim holds no lock while its pass computes: another model of the project lands.
    expect(
      (await g.t.putModel('reads', 'c/other', fakeBpmn(side('msg_throw', 'Rest')))).status,
    ).toBe(201);
    g.release();
    const res = await pending;
    expect(res.status).toBe(200);
    // The head moved meanwhile, so its tasks stayed queued in the claim's transaction; the claim
    // then computed the new head's pass, again outside any transaction, and took the task in its
    // second try (the owner's „Server wartet, versucht neu“, blind review 14).
    const { items, deferred } = (await res.json()) as ClaimResult;
    expect(deferred).toBeUndefined();
    expect(items).toHaveLength(1);
    const [item] = items;
    expect(item?.kind === 'relations' && item.input.candidates.length).toBeGreaterThan(0);
    expect(g.computes).toEqual([
      { models: ['a/sender', 'b/receiver'], openTransactions: 0 },
      { models: ['a/sender', 'b/receiver', 'c/other'], openTransactions: 0 },
    ]);
  });
  it('computes no pass in an amendment’s transaction: its dry run and its write finish the cost after it', async () => {
    const put = await g.t.putModel('reads', 'd/amend', fakeBpmn(side('msg_catch', 'Rest')));
    expect(put.status).toBe(201);
    const modelId = ((await put.json()) as PutModelResult).model.id;
    const amend = async (dryRun: boolean) => {
      const model = (await (await g.owner(`/api/v1/projects/reads/models/${modelId}`)).json()) as {
        headRev: number;
      };
      return g.owner(
        `/api/v1/projects/reads/models/${modelId}/amendments${dryRun ? '?dryRun=true' : ''}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'if-match': `"r${model.headRev}"` },
          body: JSON.stringify({
            items: [{ elementId: 'Process_Rest', op: 'process-documentation', after: 'Neu' }],
          }),
        },
      );
    };
    for (const dryRun of [true, false]) {
      g.reset();
      g.release();
      const res = await amend(dryRun);
      expect(res.status, await res.clone().text()).toBe(dryRun ? 200 : 201);
      const { cost } = (await res.json()) as AmendModelResult;
      expect(cost.factsChange).toBe(true);
      expect(cost.candidatesUnavailable).toBeUndefined();
      // The head's pass and the new head's, each outside any transaction.
      expect(g.computes.map((c) => c.openTransactions)).toEqual([0, 0]);
    }
  });
});

describe('a claim’s candidate passes (blind review 12)', () => {
  let g: Gated;
  beforeAll(async () => {
    g = await gatedApp();
    await g.project('first', 'Auftrag');
    await g.project('second', 'Rechnung');
    await g.project('third', 'Lieferung');
  }, 120_000);
  afterAll(() => g.close());

  it('computes only the passes of the projects whose tasks it takes, each once', async () => {
    g.reset();
    const pending = claim(g.owner, { max: 1 });
    await g.started();
    g.release();
    const [item] = await pending;
    expect(item?.projectKey).toBe('first');
    expect(item?.input.candidates.length).toBeGreaterThan(0);
    expect(g.computes).toEqual([{ models: ['a/sender', 'b/receiver'], openTransactions: 0 }]);
    // Two tasks of `first` and one of `second`: two passes, `first`'s kept.
    g.reset();
    g.release();
    const items = await claim(g.owner, { max: 2 });
    expect(items.map((i) => i.projectKey)).toEqual(['first', 'second']);
    expect(g.computes).toHaveLength(2);
    // Both with their pass: `second`'s candidates, and `first`'s the earlier claim assigned.
    expect(items.map((i) => i.input.bounds?.candidates)).toEqual([undefined, undefined]);
    expect(items[1]?.input.candidates.length).toBeGreaterThan(0);
  });

  it('leaves a relations task queued while its candidates are not at hand, says so, and hands it out once they are', async () => {
    g.reset({ waitMs: 50 });
    const res = await g.owner('/api/v1/analyses/claim', claimBody({ projectId: 'third', max: 1 }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      items: [],
      deferred: [
        {
          projectId: expect.any(String) as unknown,
          projectKey: 'third',
          tasks: 2,
          reason: 'server-busy',
        },
      ],
    });
    // The pass goes on and is kept; the task, never handed out, keeps its attempts.
    g.release();
    await expect.poll(() => g.passes().computing).toBe(0);
    const [item] = await claim(g.owner, { projectId: 'third', max: 1 });
    expect(item?.attempt).toBe(1);
    expect(item?.input.candidates.length).toBeGreaterThan(0);
    expect(item?.input.bounds?.candidates).toBeUndefined();
  });
});

describe('reads the queue has no room or time for (blind review 12)', () => {
  let g: Gated;
  beforeAll(async () => {
    g = await gatedApp();
    await g.project('busy', 'Auftrag');
    await g.project('other', 'Rechnung');
    await g.project('more', 'Lieferung');
  }, 120_000);
  afterAll(() => g.close());

  const summary = async (key: string) =>
    (await (await g.owner(`/api/v1/projects/${key}/summary`)).json()) as ProjectSummary;

  it('answers without candidates and says why, and the summary keeps no such answer', async () => {
    g.reset({ waitMs: 50 });
    expect((await summary('busy')).candidates).toEqual({
      state: 'unavailable',
      reason: 'server-busy',
    });
    g.release();
    await expect.poll(() => g.passes().computing).toBe(0);
    expect((await summary('busy')).candidates).toEqual({
      state: 'complete',
      partnersPerEndpoint: 100,
    });
  });

  it('answers a read at once when the queue is full', async () => {
    g.reset({ maxQueued: 0 });
    const first = summary('other');
    await g.started();
    // One computes, none may wait: another landscape's read is answered at once.
    expect((await summary('more')).candidates).toEqual({
      state: 'unavailable',
      reason: 'server-busy',
    });
    g.release();
    expect((await first).candidates).toMatchObject({ state: 'complete' });
  });
});
