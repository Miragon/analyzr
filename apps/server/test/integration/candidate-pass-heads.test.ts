/**
 * A head's candidate pass while heads move (blind review 14): a queued pass
 * whose head moved before it started is computed from no other head's facts,
 * so a revert to that head reads its own pass; projects with the same
 * landscape version share one pass, which a newer head of one of them does
 * not take from the other; and a request waits for candidate passes until
 * its own deadline, not its reader's limit, counted from its first wait
 * (blind review 15), not from its start.
 */
import type { ProjectSummary, PutModelDryRunResult } from '@analyzr/contracts';
import { candidatePass } from '@analyzr/relations';
import { afterAll, describe, expect, it } from 'vitest';

import { CandidatePasses, type CandidatePassOptions } from '../../src/candidate-passes.ts';
import type { AnalysisPort, PassRequest } from '../../src/domain/ports.ts';
import { DecodedPass, encodePass } from '../../src/parse/candidate-codec.ts';
import { startTestApp, type TestApp } from '../support/app.ts';
import { createTestDatabase, type TestDatabase } from '../support/db.ts';
import { fakeAnalysis, fakeBpmn, type FakeModelSpec } from '../support/fake-analysis.ts';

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

/**
 * An app whose passes go through a {@link CandidatePasses} the test holds:
 * `block()` puts a pass of an empty landscape in the one worker until
 * `release()`, so the passes asked for meanwhile wait in the queue; every
 * computed pass's models are noted, and every request.
 */
async function heldApp(options: CandidatePassOptions, app: { candidateWaitMs?: number } = {}) {
  const database = await createTestDatabase();
  const computed: string[][] = [];
  const requests: PassRequest[] = [];
  let open = () => {};
  const gate = new Promise<void>((resolve) => (open = resolve));
  const passes = new CandidatePasses(async (facts) => {
    if (facts.models.length === 0) await gate;
    else computed.push(facts.models.map((m) => m.modelKey));
    return { ok: true, pass: new DecodedPass(encodePass(candidatePass(facts))) };
  }, options);
  const analysis: AnalysisPort = {
    ...fakeAnalysis(),
    candidatePass: (request) => {
      requests.push(request);
      return passes.get(request);
    },
    cachedCandidatePass: (version) => passes.peek(version),
  };
  const t = startTestApp(database, { analysis, ...app });
  const blocked = passes.get({ version: 'empty', facts: { models: [] } });
  return {
    database,
    t,
    passes,
    computed,
    requests,
    release: async () => {
      open();
      await blocked;
      await expect.poll(() => passes.computing + passes.waiting).toBe(0);
    },
  };
}

const summary = async (t: TestApp, key: string) => {
  const res = await t.asOwner(`/api/v1/projects/${key}/summary`);
  expect(res.status).toBe(200);
  return (await res.json()) as ProjectSummary;
};

describe('a pass whose head moved before it started (blind review 14)', () => {
  let database: TestDatabase;
  afterAll(() => database.drop());

  it('is computed from no other head’s facts, so a revert to that head reads its own pass', async () => {
    const h = await heldApp({ waitMs: 100 });
    database = h.database;
    const { t } = h;
    // The same landscape under other model keys: the summary a correct pass gives.
    await t.createProject('ref');
    await t.createProject('p');
    for (const [key, prefix] of [
      ['ref', 'x'],
      ['p', 'a'],
    ] as const) {
      expect(
        (await t.putModel(key, `${prefix}/sender`, fakeBpmn(side('msg_throw', 'Auftrag')))).status,
      ).toBe(201);
      expect(
        (await t.putModel(key, `${prefix}/receiver`, fakeBpmn(side('msg_catch', 'Auftrag'))))
          .status,
      ).toBe(201);
    }
    // `p`'s head pass waits behind the blocked one; the read goes without it.
    expect((await summary(t, 'p')).candidates).toEqual({
      state: 'unavailable',
      reason: 'server-busy',
    });
    const queued = h.requests.at(-1)?.version;
    expect(h.passes.peek(queued ?? '')).toBeUndefined();
    // The receiver changes while the pass waits; nobody asks for the new head's pass.
    expect(
      (await t.putModel('p', 'a/receiver', fakeBpmn(side('msg_catch', 'Rechnung')))).status,
    ).toBe(200);
    await h.release();
    // The queued pass found its head moved: computed from nothing, kept under no version.
    expect(h.computed).toEqual([]);
    expect(h.passes.peek(queued ?? '')).toBeUndefined();
    // The receiver goes back: the head is the queued version again, and reads its own pass.
    expect(
      (await t.putModel('p', 'a/receiver', fakeBpmn(side('msg_catch', 'Auftrag')))).status,
    ).toBe(200);
    const expected = await summary(t, 'ref');
    const reverted = await summary(t, 'p');
    expect(h.requests.at(-1)?.version).toBe(queued);
    expect(reverted.candidates).toEqual(expected.candidates);
    expect(reverted.pairsToJudge).toBe(expected.pairsToJudge);
    expect(expected.pairsToJudge).toBeGreaterThan(0);
  }, 60_000);
});

describe('projects with the same landscape version (blind review 14)', () => {
  let database: TestDatabase;
  afterAll(() => database.drop());

  it('share its pass, and one project’s newer head does not take it from the other', async () => {
    const h = await heldApp({ waitMs: 20_000 });
    database = h.database;
    const { t } = h;
    for (const key of ['one', 'two']) {
      await t.createProject(key);
      expect(
        (await t.putModel(key, 'a/sender', fakeBpmn(side('msg_throw', 'Auftrag')))).status,
      ).toBe(201);
      expect(
        (await t.putModel(key, 'b/receiver', fakeBpmn(side('msg_catch', 'Auftrag')))).status,
      ).toBe(201);
    }
    const first = summary(t, 'one');
    await expect.poll(() => h.passes.waiting).toBe(1);
    const second = summary(t, 'two');
    await expect.poll(() => h.requests.length).toBe(2);
    expect(h.requests[1]?.version).toBe(h.requests[0]?.version);
    // `one` moves on and asks for its new head's pass; `two` still reads the shared version.
    expect((await t.putModel('one', 'c/other', fakeBpmn(side('msg_throw', 'Rest')))).status).toBe(
      201,
    );
    const newer = summary(t, 'one');
    await expect.poll(() => h.passes.waiting).toBe(2);
    await h.release();
    expect((await second).candidates).toEqual({ state: 'complete', partnersPerEndpoint: 100 });
    expect((await newer).candidates).toEqual({ state: 'complete', partnersPerEndpoint: 100 });
    await first;
  }, 60_000);
});

describe('a request’s wait for candidate passes (blind review 14)', () => {
  let database: TestDatabase;
  afterAll(() => database.drop());

  it('ends at the request’s deadline, not at its reader’s limit', async () => {
    // Each reader may wait a minute; the request, 300 ms.
    const h = await heldApp({ waitMs: 60_000 }, { candidateWaitMs: 300 });
    database = h.database;
    await h.t.createProject('late');
    expect(
      (await h.t.putModel('late', 'a/sender', fakeBpmn(side('msg_throw', 'Auftrag')))).status,
    ).toBe(201);
    expect((await summary(h.t, 'late')).candidates).toEqual({
      state: 'unavailable',
      reason: 'server-busy',
    });
    await h.release();
  }, 20_000);
});

describe('a request’s budget for waiting, from its first wait (blind review 15)', () => {
  let database: TestDatabase;
  afterAll(() => database.drop());

  it('leaves a dry run whose parse took longer than the budget its pass of milliseconds', async () => {
    database = await createTestDatabase();
    let parseMs = 0;
    const passes = new CandidatePasses(async (facts) => {
      // A pass of milliseconds, computed after the parse.
      await new Promise((resolve) => setTimeout(resolve, 20));
      return { ok: true, pass: new DecodedPass(encodePass(candidatePass(facts))) };
    });
    const base = fakeAnalysis();
    const analysis: AnalysisPort = {
      ...base,
      extract: async (xml, key) => {
        if (parseMs > 0) await new Promise((resolve) => setTimeout(resolve, parseMs));
        return base.extract(xml, key);
      },
      candidatePass: (request) => passes.get(request),
      cachedCandidatePass: (version) => passes.peek(version),
    };
    // The request may wait 500 ms for passes; its parse takes 800 ms.
    const t = startTestApp(database, { analysis, candidateWaitMs: 500 });
    await t.createProject('slow');
    for (const [key, kind] of [
      ['a/sender', 'msg_throw'],
      ['b/receiver', 'msg_catch'],
    ] as const) {
      expect((await t.putModel('slow', key, fakeBpmn(side(kind, 'Auftrag')))).status).toBe(201);
    }
    parseMs = 800;
    const res = await t.asOwner(`/api/v1/projects/slow/models/by-key/a%2Fsender?dryRun=true`, {
      method: 'PUT',
      headers: { 'content-type': 'application/xml' },
      body: fakeBpmn(side('msg_throw', 'Rechnung')),
    });
    parseMs = 0;
    expect(res.status).toBe(200);
    const dry = (await res.json()) as PutModelDryRunResult;
    expect(dry.impact.relationsTasks.candidatesUnavailable).toBeUndefined();
  }, 20_000);
});
