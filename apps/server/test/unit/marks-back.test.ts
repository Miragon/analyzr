/**
 * Outside marks that count again when a decision takes their partner away
 * (M6 S7, `requeueMarksBack`): what it reads before it knows whether a mark is
 * near. Every decision that ends an acceptance asks, under the project's lock,
 * and a mark can only come back by a relation at an element of its own model.
 * What it queues then is in the integration test `answers-to-agents.test.ts`.
 */
import { expect, it } from 'vitest';

import type { Actor } from '../../src/domain/actor.ts';
import type { RelationRecord, Tx } from '../../src/domain/ports.ts';
import { requeueMarksBack } from '../../src/domain/rejudge.ts';
import { answerRows, factsOf, type TestAnswer } from '../support/subject-answers.ts';

const MARKED = 'a/m#E';

const relation = (fromRef: string, toRef: string, over: Partial<RelationRecord> = {}) =>
  ({
    id: `rel ${fromRef} ${toRef}`,
    type: 'message',
    fromRef,
    toRef,
    status: 'accepted',
    endpointState: 'ok',
    ...over,
  }) as RelationRecord;

/** What the end of these acceptances reads of a project with these answers, in order. */
async function reads(before: RelationRecord[], answers: TestAnswer[]): Promise<string[]> {
  const out: string[] = [];
  const read = <T>(name: string, value: T) => {
    out.push(name);
    return Promise.resolve(value);
  };
  const tx = {
    openQuestionAnswers: { list: () => read('answers', answerRows(answers)) },
    facts: { headProjectFacts: () => read('facts', factsOf(answers.map((a) => a.ref))) },
    // Accepted all the same afterwards: no mark comes back, so nothing is queued.
    relations: { all: () => read('relations', before) },
  } as unknown as Tx;
  const procedure = { id: 'analyzr-relations', version: '0.3.0' };
  await requeueMarksBack(
    tx,
    { analysis: { cachedCandidatePass: () => undefined } },
    {} as Actor,
    'prj_1',
    before,
    { relations: procedure, placements: procedure },
  );
  return out;
}

it('reads the landscape only where a live mark is in a model of the relation', async () => {
  const mark: TestAnswer = { id: 'oqa_1', ref: MARKED, outside: {} };
  const all = ['answers', 'facts', 'relations'];
  expect(await reads([relation(MARKED, 'b/n#E')], [mark])).toEqual(all);
  // Any element of the model: a mark on a process speaks for all of them.
  expect(await reads([relation('b/n#E', 'a/m#F')], [mark])).toEqual(all);
  expect(await reads([relation('c/o#E', 'c/o#F'), relation('b/n#E', MARKED)], [mark])).toEqual(all);

  expect(await reads([relation('b/n#E', 'c/o#E')], [mark])).toEqual(['answers']);
  // A model below it is another one.
  expect(await reads([relation('a/m/n#E', 'c/o#E')], [mark])).toEqual(['answers']);
  // A note, or a mark taken back, there says nothing.
  const near = [relation(MARKED, 'b/n#E')];
  expect(await reads(near, [{ id: 'oqa_2', ref: MARKED }])).toEqual(['answers']);
  const gone = { ...mark, outside: { withdrawn: 12 } };
  expect(await reads(near, [gone])).toEqual(['answers']);
  // The relation was not accepted: nothing comes back with it.
  expect(await reads([relation(MARKED, 'b/n#E', { status: 'proposed' })], [mark])).toEqual([]);
});
