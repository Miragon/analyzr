/**
 * A claim and the projects whose candidates are not at hand (blind review
 * 14): it names a project in `deferred` only for tasks it could take (a
 * model narrows them), so a claim for a model with nothing to do is told so
 * rather than to come back for ever; and where its warm-up foresaw tasks
 * that other claims took first, it computes the passes of the projects it
 * deferred and claims once more (the owner's „Server wartet, versucht
 * neu“), so agents whose procedure stops at an empty claim get a task.
 */
import type { ClaimResult } from '@analyzr/contracts';
import { candidatePass } from '@analyzr/relations';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { CandidatePasses } from '../../src/candidate-passes.ts';
import type { AnalysisPort } from '../../src/domain/ports.ts';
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

/** What a claim gave, compactly: its items' model keys and its deferred projects. */
const shown = (r: ClaimResult) => ({
  items: r.items.map((i) => (i.kind === 'relations' ? i.modelKey : i.kind)),
  ...(r.deferred ? { deferred: r.deferred.map((d) => `${d.projectKey}:${d.tasks}`) } : {}),
});

describe('a claim narrowed to a model (blind review 14)', () => {
  let database: TestDatabase;
  let t: TestApp;
  let computed = 0;
  beforeAll(async () => {
    database = await createTestDatabase();
    const passes = new CandidatePasses((facts) => {
      computed++;
      return Promise.resolve({ ok: true, pass: new DecodedPass(encodePass(candidatePass(facts))) });
    });
    const analysis: AnalysisPort = {
      ...fakeAnalysis(),
      candidatePass: (request) => passes.get(request),
      cachedCandidatePass: (version) => passes.peek(version),
    };
    t = startTestApp(database, { analysis });
    await t.createProject('p');
    expect((await t.putModel('p', 'a/sender', fakeBpmn(side('msg_throw', 'Auftrag')))).status).toBe(
      201,
    );
    expect(
      (await t.putModel('p', 'b/receiver', fakeBpmn(side('msg_catch', 'Auftrag')))).status,
    ).toBe(201);
  }, 120_000);
  afterAll(() => database.drop());

  const claim = async (body: object): Promise<ClaimResult> => {
    const res = await t.asOwner('/api/v1/analyses/claim', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kinds: ['relations'], max: 1, ...body }),
    });
    expect(res.status).toBe(200);
    return (await res.json()) as ClaimResult;
  };

  it('names the project in deferred only for the model’s own tasks', async () => {
    expect(shown(await claim({ projectId: 'p', modelKey: 'a/sender' }))).toEqual({
      items: ['a/sender'],
    });
    // A new head whose pass nobody computed; its task and the receiver's wait in `p`.
    expect((await t.putModel('p', 'c/other', fakeBpmn(side('msg_catch', 'Rechnung')))).status).toBe(
      201,
    );
    const before = computed;
    // The sender's task is claimed: nothing for this claim to wait for, so no `deferred`.
    expect(shown(await claim({ projectId: 'p', modelKey: 'a/sender' }))).toEqual({ items: [] });
    expect(shown(await claim({ projectId: 'p', modelKey: 'zz/none' }))).toEqual({ items: [] });
    expect(computed).toBe(before);
    // The receiver's task is the claim's own: its pass is computed and the task handed out.
    const [item] = (await claim({ projectId: 'p', modelKey: 'b/receiver' })).items;
    expect(item?.kind === 'relations' && item.modelKey).toBe('b/receiver');
    expect(computed).toBe(before + 1);
  });
});

describe('claims racing for the tasks their warm-up foresaw (blind review 14)', () => {
  let database: TestDatabase;
  let t: TestApp;
  /** Head pass requests per landscape (by its models), and the gate the first pass waits at. */
  const asked: string[] = [];
  let open = () => {};
  beforeAll(async () => {
    database = await createTestDatabase();
    const gate = new Promise<void>((resolve) => (open = resolve));
    const passes = new CandidatePasses(async (facts) => {
      await gate;
      return { ok: true, pass: new DecodedPass(encodePass(candidatePass(facts))) };
    });
    const analysis: AnalysisPort = {
      ...fakeAnalysis(),
      candidatePass: (request) => {
        asked.push(request.version ?? '');
        return passes.get(request);
      },
      cachedCandidatePass: (version) => passes.peek(version),
    };
    t = startTestApp(database, { analysis });
    for (const [key, word] of [
      ['first', 'Auftrag'],
      ['second', 'Rechnung'],
    ] as const) {
      await t.createProject(key);
      expect((await t.putModel(key, 'a/sender', fakeBpmn(side('msg_throw', word)))).status).toBe(
        201,
      );
      expect((await t.putModel(key, 'b/receiver', fakeBpmn(side('msg_catch', word)))).status).toBe(
        201,
      );
    }
  }, 120_000);
  afterAll(() => database.drop());

  it('gives each of three agents claiming one task at once a task', async () => {
    const one = async (): Promise<ClaimResult> => {
      const res = await t.asOwner('/api/v1/analyses/claim', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ max: 1, kinds: ['relations'] }),
      });
      expect(res.status).toBe(200);
      return (await res.json()) as ClaimResult;
    };
    const pending = [one(), one(), one()];
    // Each claim's warm-up foresees the oldest task, `first`'s, and asks for its pass; only then
    // the pass is computed, so the third claim finds `first`'s two tasks taken.
    await expect.poll(() => asked.length).toBe(3);
    expect(new Set(asked).size).toBe(1);
    open();
    const results = (await Promise.all(pending)).map(shown);
    expect(results.map((r) => r.deferred)).toEqual([undefined, undefined, undefined]);
    expect(results.flatMap((r) => r.items).sort()).toEqual(['a/sender', 'a/sender', 'b/receiver']);
  });
});
