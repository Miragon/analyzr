/**
 * The claim input's bound on `compatible` candidates (owner decision 36):
 * 60 throws and 60 catches with a name of their own each give every throw
 * one lexical partner (the catch with its number) and 30 compatible ones,
 * 1,800 `compatible` candidates around the sender; its claim lists the first
 * 1,000 of them and every lexical one.
 */
import type { ClaimInput } from '@analyzr/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { CLAIM_COMPATIBLE_CANDIDATES } from '../../src/domain/use-cases/analyses.ts';
import { startTestApp, type TestApp } from '../support/app.ts';
import { createTestDatabase, type TestDatabase } from '../support/db.ts';
import { fakeBpmn, type FakeModelSpec } from '../support/fake-analysis.ts';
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
  });
});
