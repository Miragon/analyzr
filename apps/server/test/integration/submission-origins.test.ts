/**
 * What `submissions.origins` tells of the claims behind agents' judgements (M6
 * S7), against real PostgreSQL: the answers to open questions a claim showed
 * stand only at the submissions a live judgement rests on, a no-link or a
 * proposal, since every analysis ever made stores its list again. Which
 * proposals are live, `currentStances` (`domain/status.ts`) says; the query
 * must never leave out the list of one of them, else its judgement would read
 * as made without the answers.
 */
import type { ProjectId, SubmissionId } from '@analyzr/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { createStore } from '../../src/db/store.ts';
import { livePipelineProposals } from '../../src/domain/judgements.ts';
import { byRelation } from '../../src/domain/relation-state.ts';
import { startTestApp, type TestApp } from '../support/app.ts';
import { createTestDatabase, type TestDatabase } from '../support/db.ts';
import {
  MESSAGE,
  PairFixture,
  RECEIVER,
  SENDER,
  TRIGGER,
  json,
  link,
  noLink,
} from '../support/pair-fixture.ts';
import { claimPlacement, placementSubmission, post, submitPlacement } from '../support/pipeline.ts';
import { chain, chainPath } from '../support/value-chain.ts';

/** Which no-links are live does not depend on it. */
const PROCEDURE = { id: 'analyzr-relations', version: '0.0.0' };

let database: TestDatabase;
let t: TestApp;

beforeAll(async () => {
  database = await createTestDatabase();
  t = startTestApp(database);
});

afterAll(async () => {
  await database.drop();
});

/** Every submission in the order they came: its model, and how many answers its origin names. */
async function origins(f: PairFixture): Promise<string[]> {
  const { rows } = await database.db.execute(sql`
    SELECT s.id, s.project_id, t.shown_answers FROM analysis_submission s
    JOIN analysis_task t ON t.id = s.task_id JOIN project p ON p.id = s.project_id
    WHERE p.key = ${f.key} ORDER BY s.seq`);
  const stored = rows as { id: string; project_id: ProjectId; shown_answers: string[] | null }[];
  const project = stored[0]?.project_id;
  if (project === undefined) throw new Error('no submission');
  const { found, live } = await createStore(database.db).read(async (tx) => {
    const histories = byRelation(await tx.assertions.listForProject(project));
    const proposals = [...histories.values()].flatMap((h) => livePipelineProposals(h));
    const noLinks = await tx.noLinks.listLive(project, {}, PROCEDURE);
    return {
      found: new Map<string, { modelKey: string; shownAnswers: readonly string[] | null }>(
        await tx.submissions.origins(project),
      ),
      live: new Set([...proposals, ...noLinks].map((x) => x.submissionId as string)),
    };
  });
  return stored.map(({ id, shown_answers: shown }) => {
    const origin = found.get(id);
    // All of the list where a judgement is live, none of it elsewhere.
    expect(origin?.shownAnswers).toEqual(live.has(id) ? shown : null);
    return `${origin?.modelKey ?? '?'} ${origin?.shownAnswers?.length ?? '-'}`;
  });
}

it('name the answers a claim showed where a no-link or a proposal of it is live', async () => {
  const f = await PairFixture.create({ t, database }, 'origins');
  const agent = await f.agent();
  await f.answer('undocumented-process', `${SENDER}#Process_Send`, 'Versandlager.');
  await f.submit(agent, await f.claim(agent, SENDER), [], [noLink(TRIGGER)]);
  await f.submit(agent, await f.claim(agent, RECEIVER), [link(MESSAGE)]);
  expect(await origins(f)).toEqual([`${SENDER} 1`, `${RECEIVER} 1`]);

  // An analysis that finds everything judged leaves nothing that rests on its claim.
  const again = async () => {
    await json(await post(f.owner, `${f.base}/analyses/requeue`, { modelKeys: [SENDER] }));
    return f.claim(agent, SENDER);
  };
  await f.submit(agent, await again(), []);
  expect(await origins(f)).toEqual([`${SENDER} 1`, `${RECEIVER} 1`, `${SENDER} -`]);

  // Judged with one more answer: the judgements move on, and the old lists are no longer read.
  await f.answer('undocumented-process', `${SENDER}#Process_Send`, 'Und die Retouren.');
  await f.submit(agent, await f.claim(agent, SENDER), [link(MESSAGE)], [noLink(TRIGGER)]);
  if ((await f.open())[RECEIVER]) await f.submit(agent, await f.claim(agent, RECEIVER), []);
  expect((await origins(f)).slice(0, 4)).toEqual([
    `${SENDER} -`,
    `${RECEIVER} -`,
    `${SENDER} -`,
    `${SENDER} 2`,
  ]);
  expect(await f.pairsToJudge()).toBe(0);
});

it('leave none out of what each claim showed, and which of it uncut, as an owner’s rule reads it', async () => {
  const f = await PairFixture.create({ t, database }, 'claim-views');
  const agent = await f.agent();
  await f.submit(agent, await f.claim(agent, SENDER), [link(MESSAGE)], [noLink(TRIGGER)]);
  await f.answer('undocumented-process', `${SENDER}#Process_Send`, 'Versandlager.');
  await f.submit(agent, await f.claim(agent, SENDER), [link(MESSAGE)], [noLink(TRIGGER)]);
  const saved = await f.owner(chainPath(f.key, '/content'), {
    method: 'PUT',
    headers: { 'content-type': 'application/json', 'if-none-match': '*' },
    body: JSON.stringify(chain({ steps: [{ id: 'step-versand', name: 'Versand' }] })),
  });
  expect(saved.status).toBe(201);
  await f.answer('undocumented-process', `${SENDER}#Process_Send`, 'Versandlager. '.repeat(40));
  const [placement] = await claimPlacement(agent, { projectId: f.key });
  if (!placement) throw new Error('no placement task');
  await submitPlacement(agent, placement.taskId, placementSubmission(placement, []));

  const { rows } = await database.db.execute(sql`
    SELECT s.id, s.project_id, t.kind, t.claimed_seq::int AS claimed FROM analysis_submission s
    JOIN analysis_task t ON t.id = s.task_id JOIN project p ON p.id = s.project_id
    WHERE p.key = ${f.key} ORDER BY s.seq`);
  const stored = rows as {
    id: SubmissionId;
    project_id: ProjectId;
    kind: string;
    claimed: number;
  }[];
  const project = stored[0]?.project_id;
  if (project === undefined) throw new Error('no submission');
  const views = await createStore(database.db).read((tx) =>
    tx.submissions.claimViews(
      project,
      stored.map((s) => s.id),
    ),
  );
  // The first claim had none to show.
  expect(
    stored.map((s) => {
      const view = views.get(s.id);
      const { shownAnswers, wholeAnswers, claimedSeq } = view ?? {};
      return [s.kind, shownAnswers?.length ?? null, wholeAnswers?.length ?? null, claimedSeq];
    }),
  ).toEqual([
    ['relations', null, null, stored[0]?.claimed],
    ['relations', 1, 1, stored[1]?.claimed],
    // A placement claim cuts the longer of the two.
    ['placement', 2, 1, stored[2]?.claimed],
  ]);
  const none = await createStore(database.db).read((tx) => tx.submissions.claimViews(project, []));
  expect(none.size).toBe(0);
});

it('read the end of a proposal as the statuses do: neither a note nor a revocation is one', async () => {
  const f = await PairFixture.create({ t, database }, 'origins-end');
  const agent = await f.agent();
  await f.answer('undocumented-process', `${SENDER}#Process_Send`, 'Versandlager.');
  await f.submit(agent, await f.claim(agent, SENDER), [link(MESSAGE), link(TRIGGER)]);
  /** One more assertion of the proposal's own principal on both relations, whatever the API allows. */
  const append = (kind: 'note' | 'withdrawal', rule: string | null) =>
    database.db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL session_replication_role = replica`);
      await tx.execute(sql`
        INSERT INTO relation_assertion
          (id, project_id, relation_id, seq, kind, source_kind, principal_id, rationale,
           auto_accept_rule_id, auto_accept_rule_revision)
        SELECT a.id || ${`-${kind}-${rule ?? ''}`}, a.project_id, a.relation_id, a.seq + 1000,
          ${kind}, 'human', a.principal_id, 'x', ${rule}, ${rule === null ? null : 1}::integer
        FROM relation_assertion a JOIN project p ON p.id = a.project_id
        WHERE p.key = ${f.key} AND a.kind = 'proposal' AND a.submission_id IS NOT NULL`);
    });
  await append('note', null);
  expect(await origins(f)).toEqual([`${SENDER} 1`]);
  await append('withdrawal', 'aar_1');
  expect(await origins(f)).toEqual([`${SENDER} 1`]);
  await append('withdrawal', null);
  expect(await origins(f)).toEqual([`${SENDER} -`]);
});
