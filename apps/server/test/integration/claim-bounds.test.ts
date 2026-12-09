/**
 * The claim input's bound on `compatible` candidates (owner decision 36):
 * 60 throws and 60 catches with a name of their own each give every throw
 * one lexical partner (the catch with its number) and 30 compatible ones,
 * 1,800 `compatible` candidates around the sender; its claim lists 1,000 of
 * them, 16 or 17 of each throw's best, and every lexical one.
 */
import type {
  AmendModelResult,
  ClaimInput,
  ProjectSummary,
  PutModelDryRunResult,
  PutModelResult,
} from '@analyzr/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { CLAIM_COMPATIBLE_CANDIDATES } from '../../src/domain/use-cases/analyses.ts';
import { startTestApp, type TestApp } from '../support/app.ts';
import { createTestDatabase, type TestDatabase } from '../support/db.ts';
import { fakeAnalysis, fakeBpmn, type FakeModelSpec } from '../support/fake-analysis.ts';
import { claim, type Caller } from '../support/pipeline.ts';

const N = 60;

function side(kind: 'msg_throw' | 'msg_catch', word: string): FakeModelSpec {
  return {
    processes: [
      {
        id: `Process_${word}`,
        elements: Array.from({ length: N }, (_, i) => ({
          kind,
          id: `${kind === 'msg_throw' ? 'Event' : 'Start'}_${i}`,
          name: `${word} ${i}`,
        })),
      },
    ],
  };
}

let database: TestDatabase;
let t: TestApp;
const owner: Caller = (path, init) => t.asOwner(path, init);

beforeAll(async () => {
  database = await createTestDatabase();
  t = startTestApp(database);
  await t.createProject('bounds');
  expect(
    (await t.putModel('bounds', 'a/sender', fakeBpmn(side('msg_throw', 'Ausgang')))).status,
  ).toBe(201);
  expect(
    (await t.putModel('bounds', 'b/receiver', fakeBpmn(side('msg_catch', 'Eingang')))).status,
  ).toBe(201);
}, 120_000);

afterAll(async () => {
  await database.drop();
});

describe('the claim input’s compatible candidates', () => {
  it(`lists at most ${CLAIM_COMPATIBLE_CANDIDATES}, the highest-ranked, and every other one`, async () => {
    const [item] = await claim(owner, { projectId: 'bounds', modelKey: 'a/sender' });
    if (!item) throw new Error('no task for a/sender');
    const input: ClaimInput = item.input;
    const byBasis = (basis: string) => input.candidates.filter((c) => c[3] === basis);
    expect(byBasis('compatible')).toHaveLength(CLAIM_COMPATIBLE_CANDIDATES);
    expect(byBasis('lexical')).toHaveLength(N);
    for (let i = 0; i < N; i++) {
      expect(
        byBasis('lexical').some(
          (c) => c[1] === `a/sender#Event_${i}` && c[2] === `b/receiver#Start_${i}`,
        ),
      ).toBe(true);
    }
    // In rank order, so the ones kept are the highest-ranked.
    const scores = byBasis('compatible').map((c) => c[4]);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    // Shared out per throw (owner decision 36): 16 or 17 of each one's 30; the input says
    // how many it left out.
    const perThrow = new Map<string, number>();
    for (const c of byBasis('compatible')) perThrow.set(c[1], (perThrow.get(c[1]) ?? 0) + 1);
    expect(perThrow.size).toBe(N);
    expect(new Set(perThrow.values())).toEqual(new Set([16, 17]));
    expect(input.bounds).toEqual({ compatibleOmitted: N * 30 - CLAIM_COMPATIBLE_CANDIDATES });
  });
});

describe('a landscape whose candidate pass is unavailable or bounded (owner decision 36)', () => {
  it('answers the summary, a claim and a dry run without candidates, and says why', async () => {
    const analysis = fakeAnalysis();
    const busy = startTestApp(database, {
      analysis: {
        ...analysis,
        candidatePass: () => Promise.resolve({ ok: false, reason: 'too-complex' }),
        cachedCandidatePass: () => undefined,
      },
    });
    await busy.createProject('unavailable');
    const put = await busy.putModel(
      'unavailable',
      'a/sender',
      fakeBpmn(side('msg_throw', 'Ausgang')),
    );
    expect(put.status).toBe(201);
    const senderId = ((await put.json()) as PutModelResult).model.id;
    expect(
      (await busy.putModel('unavailable', 'b/receiver', fakeBpmn(side('msg_catch', 'Eingang'))))
        .status,
    ).toBe(201);
    const summary = (await (
      await busy.asOwner('/api/v1/projects/unavailable/summary')
    ).json()) as ProjectSummary;
    expect(summary.candidates).toEqual({ state: 'unavailable', reason: 'too-complex' });
    // The write that set the pass off stood; a dry run says its pairs miss the candidates.
    const dry = await busy.asOwner(
      '/api/v1/projects/unavailable/models/by-key/a%2Fsender?dryRun=true',
      {
        method: 'PUT',
        headers: { 'content-type': 'application/xml' },
        body: fakeBpmn(side('msg_throw', 'Ausfahrt')),
      },
    );
    expect(dry.status).toBe(200);
    const { relationsTasks } = ((await dry.json()) as PutModelDryRunResult).impact;
    expect(relationsTasks.candidatesUnavailable).toBe('too-complex');
    // So does an amendment's cost (blind review 12).
    const sender = (await (
      await busy.asOwner(`/api/v1/projects/unavailable/models/${senderId}`)
    ).json()) as { headRev: number };
    const amended = await busy.asOwner(
      `/api/v1/projects/unavailable/models/${senderId}/amendments?dryRun=true`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'if-match': `"r${sender.headRev}"` },
        body: JSON.stringify({
          items: [{ elementId: 'Process_Ausgang', op: 'process-documentation', after: 'Neu' }],
        }),
      },
    );
    expect(amended.status, await amended.clone().text()).toBe(200);
    expect(((await amended.json()) as AmendModelResult).cost).toEqual({
      factsChange: true,
      pairsToRejudge: 0,
      taskClaimed: false,
      candidatesUnavailable: 'too-complex',
    });
    const [item] = await claim((path, init) => busy.asOwner(path, init), {
      projectId: 'unavailable',
      modelKey: 'a/sender',
    });
    if (!item) throw new Error('no task for a/sender');
    expect(item.input.candidates).toEqual([]);
    expect(item.input.bounds).toEqual({
      candidates: { state: 'unavailable', reason: 'too-complex' },
    });
  });

  it('says in the summary and the claim how much the partner bound left out', async () => {
    // One throw and 110 catches of one process elsewhere, all sharing its word: 110 compatible
    // partners, the 100 most similar ranked.
    await t.createProject('bounded');
    const catches: FakeModelSpec = {
      processes: [
        {
          id: 'Process_Eingang',
          elements: Array.from({ length: 110 }, (_, i) => ({
            kind: 'msg_catch' as const,
            id: `Start_${i}`,
            name: `Ausgang ${i}`,
          })),
        },
      ],
    };
    const sender: FakeModelSpec = {
      processes: [
        {
          id: 'Process_Ausgang',
          elements: [{ kind: 'msg_throw', id: 'Event_0', name: 'Ausgang' }],
        },
      ],
    };
    expect((await t.putModel('bounded', 'a/sender', fakeBpmn(sender))).status).toBe(201);
    expect((await t.putModel('bounded', 'b/receiver', fakeBpmn(catches))).status).toBe(201);
    const summary = (await (
      await t.asOwner('/api/v1/projects/bounded/summary')
    ).json()) as ProjectSummary;
    expect(summary.candidates).toEqual({
      state: 'bounded',
      partnersPerEndpoint: 100,
      endpoints: 1,
      models: 1,
      partners: 10,
    });
    const [item] = await claim(owner, { projectId: 'bounded', modelKey: 'a/sender' });
    expect(item?.input.bounds?.candidates).toEqual({
      state: 'bounded',
      partnersPerEndpoint: 100,
      endpoints: 1,
      models: 1,
      partners: 10,
    });
  });
});
