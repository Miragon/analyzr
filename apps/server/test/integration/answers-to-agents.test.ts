/**
 * Answers to open questions reach the agents (M6 S7, the release), against
 * real PostgreSQL and over REST: a claim shows what people said about its
 * model's elements and its partners', a judgement whose claim did not show it
 * is outdated on exactly the pairs it touches, and the models that made it are
 * queued in the answer's own transaction, once per answer or sheet and with
 * one follow-up for an agent at work. A withdrawn mark takes back what only it
 * had queued. Notes on relations are in `answers-rejudged.test.ts`; that
 * claims change in nothing but `answers` is in `claim-golden.test.ts`.
 */
import {
  CLAIM_ANSWER_BYTES,
  MAX_ANSWER_CHARS,
  type AnswerOpenQuestionResult,
  type AnswerSheetResult,
  type ApplyAutoAcceptResult,
  type AutoAcceptPreview,
  type AutoAcceptRuleDetail,
  type ClaimInput,
  type DecisionResult,
  type OpenQuestionActionResult,
  type OpenQuestionPage,
  type PutModelDryRunResult,
  type Ref,
  type RequeueResult,
  type SaveAutoAcceptRuleResult,
} from '@analyzr/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startTestApp, type TestApp } from '../support/app.ts';
import { createTestDatabase, type TestDatabase } from '../support/db.ts';
import {
  LONELY,
  LONELY_EVENT,
  LONELY_XML,
  MESSAGE,
  PairFixture,
  RECEIVER,
  RECEIVER_XML,
  SENDER,
  SENDER_XML,
  TRIGGER,
  json,
  judgedOf,
  keyOf,
  link,
  noLink,
  process,
  type Pair,
} from '../support/pair-fixture.ts';
import { asAgent, claim, post, type Caller } from '../support/pipeline.ts';
import { chain, chainPath } from '../support/value-chain.ts';

let database: TestDatabase;
let t: TestApp;

beforeAll(async () => {
  database = await createTestDatabase();
  t = startTestApp(database);
});

afterAll(async () => {
  await database.drop();
});

const create = (key: string, receiver?: string) =>
  PairFixture.create({ t, database }, key, receiver);

const P_SEND = `${SENDER}#Process_Send`;
const P_RECEIVE = `${RECEIVER}#Process_Receive`;
const gap = (subject: string, kind = 'missing-partner', text = 'Wer beginnt danach?') => ({
  subject,
  kind,
  text,
});

const answersOf = (input: ClaimInput) =>
  (input.answers ?? []).map((a) => `${a.subject} ${a.outside ? 'außerhalb' : (a.text ?? '')}`);

/** The sender's agent judges both pairs and reports a gap at the trigger's end. */
async function judgedWithGap(f: PairFixture, agent: Caller, relations = [link(MESSAGE)]) {
  const c = await f.claim(agent, SENDER);
  const no = [MESSAGE, TRIGGER].filter((p) => !relations.some((r) => keyOf(r) === keyOf(p)));
  await f.submit(
    agent,
    c,
    relations,
    no.map((p) => noLink(p)),
    [gap(TRIGGER.from)],
  );
  await f.submit(agent, await f.claim(agent, RECEIVER), []);
  expect(await f.open()).toEqual({});
}

/** `analysis.cancelled` events: `model: reason`. */
async function cancelled(f: PairFixture): Promise<string[]> {
  const { rows } = await database.db.execute(sql`
    SELECT e.subject_ref AS key, e.payload->>'reason' AS reason FROM event e
    JOIN project p ON p.id = e.project_id
    WHERE p.key = ${f.key} AND e.type = 'analysis.cancelled' ORDER BY e.seq`);
  return (rows as { key: string; reason: string }[]).map((r) => `${r.key}: ${r.reason}`);
}

describe('an answer about an element', () => {
  it('has only the pairs at that element judged again, with the answer in both models’ claims', async () => {
    const f = await create('element');
    const agent = await f.agent();
    await judgedWithGap(f, agent);
    await f.answer('missing-info', TRIGGER.from, 'Das macht die Nachtschicht.');
    expect(await f.open()).toEqual({ [SENDER]: 'queued' });
    expect(await f.queuedBy()).toEqual([`${SENDER}: human note`]);
    expect(await f.pairsToJudge()).toBe(1);

    const again = await f.claim(agent, SENDER);
    expect(await f.assignment(again)).toEqual([keyOf(TRIGGER)]);
    expect(judgedOf(again.input)).toEqual([keyOf(MESSAGE)]);
    expect(again.input.answers).toEqual([
      {
        subject: TRIGGER.from,
        question: expect.stringContaining('Auftrag erledigt') as string,
        text: 'Das macht die Nachtschicht.',
        at: expect.any(String) as string,
      },
    ]);
    // The same verdict as before: a judgement on the new basis, which settles the pair.
    const result = await f.submit(agent, again, [], [noLink(TRIGGER)]);
    expect(result.noLinks?.items.map((i) => i.result)).toEqual(['stored']);
    expect(result).toMatchObject({ withdrawnNoLinks: 1, uncovered: { count: 0 } });
    expect(await f.open()).toEqual({});
    expect(await f.pairsToJudge()).toBe(0);

    // The partner's claim names the element and shows what was said about it.
    await json(
      await post(f.owner, `${f.base}/analyses/requeue`, { modelKeys: [SENDER, RECEIVER] }),
    );
    for (const key of [SENDER, RECEIVER]) {
      const c = await f.claim(agent, key);
      expect(await f.assignment(c), key).toEqual([]);
      expect(judgedOf(c.input), key).toEqual([keyOf(MESSAGE), keyOf(TRIGGER)].sort());
      expect(answersOf(c.input), key).toEqual([`${TRIGGER.from} Das macht die Nachtschicht.`]);
      const repeat = await f.submit(agent, c, [], [noLink(TRIGGER)]);
      expect(repeat.noLinks?.items.map((i) => i.result)).toEqual(['duplicate']);
    }
    expect(await f.open()).toEqual({});
  });

  it('ends with its element: a model that changes there is judged on its new facts', async () => {
    const f = await create('element-changed');
    const agent = await f.agent();
    await judgedWithGap(f, agent);
    await f.answer('missing-info', TRIGGER.from, 'Das macht die Nachtschicht.');
    const renamed = process('Process_Send', 'Versand', [
      { kind: 'msg_throw', id: 'Event_Sent', name: 'Ware versandt', ref: 'WareVersandt' },
      { kind: 'evt_end', id: 'End_Done', name: 'Ware ist weg' },
    ]);
    expect((await t.putModel(f.key, SENDER, renamed)).status).toBe(200);
    expect(answersOf((await f.claim(agent, SENDER)).input)).toEqual([]);
  });
});

describe('what is counted beforehand', () => {
  /** The pairs the dry run of an upload says its tasks will have, and the models queued. */
  async function dryRun(f: PairFixture, key: string, xml: string) {
    const { impact } = await json<PutModelDryRunResult>(
      await f.owner(`${f.base}/models/by-key/${encodeURIComponent(key)}?dryRun=true`, {
        method: 'PUT',
        headers: { 'content-type': 'application/xml' },
        body: xml,
      }),
    );
    return impact.relationsTasks;
  }
  /** What the claims of all open tasks are assigned, together. */
  async function assigned(f: PairFixture, agent: Caller): Promise<string[]> {
    const pairs = new Set<string>();
    for (const c of await claim(agent, { projectId: f.key, max: 5 })) {
      for (const p of await f.assignment(c)) pairs.add(p);
    }
    return [...pairs].sort();
  }

  it('an upload’s dry run, the summary and the claims name the same pairs, answers included', async () => {
    const f = await create('counted');
    const agent = await f.agent();
    await judgedWithGap(f, agent);
    // Nothing changes: nothing to do, until somebody says something about the trigger's end.
    expect(await dryRun(f, RECEIVER, RECEIVER_XML)).toMatchObject({ pairs: 0 });
    await f.answer('missing-info', TRIGGER.from, 'Das macht die Nachtschicht.');
    expect(await f.pairsToJudge()).toBe(1);

    // An upload that ends the answer with its element: the message is judged again as well.
    const renamed = process('Process_Send', 'Versand', [
      { kind: 'msg_throw', id: 'Event_Sent', name: 'Ware versandt', ref: 'WareVersandt' },
      { kind: 'evt_end', id: 'End_Done', name: 'Auftrag erledigt', doc: 'Nachts.' },
    ]);
    const tasks = await dryRun(f, SENDER, renamed);
    expect((await t.putModel(f.key, SENDER, renamed)).status).toBe(200);
    expect(await f.pairsToJudge()).toBe(tasks.pairs);
    const pairs = await assigned(f, agent);
    expect(pairs).toEqual([keyOf(MESSAGE), keyOf(TRIGGER)].sort());
    expect(tasks.pairs).toBe(pairs.length);
  });

  it('an upload that brings back what an answer was about counts the pairs it touches', async () => {
    const f = await create('reverted');
    const agent = await f.agent();
    await judgedWithGap(f, agent);
    await f.answer('missing-info', TRIGGER.from, 'Das macht die Nachtschicht.');
    // Another name: the answer is about an element that is gone, all pairs are judged on new facts.
    const other = SENDER_XML.replace('Auftrag erledigt', 'Ware ist weg');
    expect((await t.putModel(f.key, SENDER, other)).status).toBe(200);

    const back = await dryRun(f, SENDER, SENDER_XML);
    expect((await t.putModel(f.key, SENDER, SENDER_XML)).status).toBe(200);
    expect(await f.pairsToJudge()).toBe(back.pairs);
    const [task] = await claim(agent, { projectId: f.key, modelKey: SENDER });
    if (!task) throw new Error('the upload queued the sender');
    expect(answersOf(task.input)).toEqual([`${TRIGGER.from} Das macht die Nachtschicht.`]);
    // The message stays as judged before the detour; the trigger was judged without the answer.
    expect(await f.assignment(task)).toEqual([keyOf(TRIGGER)]);
    expect(back.pairs).toBe(1);
  });
});

describe('an answer about a process', () => {
  it('has all its judged pairs judged again, by every model that judged one', async () => {
    const f = await create('process');
    const a = await f.agent();
    const b = await f.agent();
    await f.submit(a, await f.claim(a, SENDER), [], [noLink(MESSAGE)]);
    await f.submit(b, await f.claim(b, RECEIVER), [link(TRIGGER)]);
    await f.answer('undocumented-process', P_SEND, 'Läuft nur im Lager Nord.');
    expect(await f.open()).toEqual({ [SENDER]: 'queued', [RECEIVER]: 'queued' });
    expect(await f.pairsToJudge()).toBe(2);
    const again = await f.claim(a, SENDER);
    expect(await f.assignment(again)).toEqual([keyOf(MESSAGE), keyOf(TRIGGER)].sort());
    await f.submit(a, again, [link(TRIGGER)], [noLink(MESSAGE)]);
    // The other agent finds both pairs judged with the answer: nothing is asked twice.
    const other = await f.claim(b, RECEIVER);
    expect(await f.assignment(other)).toEqual([]);
    expect(answersOf(other.input)).toEqual([`${P_SEND} Läuft nur im Lager Nord.`]);
    await f.submit(b, other, []);
    expect(await f.open()).toEqual({});
  });

  it('queues each model once for a whole sheet, and a dry run queues nothing', async () => {
    const f = await create('sheet');
    const agent = await f.agent();
    await f.judged(agent, [link(MESSAGE), link(TRIGGER)]);
    const rows = [
      { id: (await f.question('undocumented-process', P_SEND))?.id, text: 'Versandlager.' },
      { id: (await f.question('undocumented-process', P_RECEIVE))?.id, text: 'Wareneingang.' },
    ];
    await json(await post(f.owner, `${f.base}/open-questions/answers?dryRun=true`, { rows }));
    expect(await f.open()).toEqual({});
    const sent = await json<AnswerSheetResult>(
      await post(f.owner, `${f.base}/open-questions/answers`, { rows }),
    );
    expect(sent.counts.recorded).toBe(2);
    // The sender's analysis made both judgements; the receiver's made none.
    expect(await f.queuedBy()).toEqual([`${SENDER}: human note`]);
    // The identical sheet once more says nothing new.
    await f.submit(agent, await f.claim(agent, SENDER), [link(MESSAGE), link(TRIGGER)]);
    await json(await post(f.owner, `${f.base}/open-questions/answers`, { rows }));
    expect(await f.open()).toEqual({});
  });

  it('queues nothing for pairs nobody judged or a decision settles, until one is open again', async () => {
    const f = await create('settled');
    const agent = await f.agent();
    await f.judged(agent, [link(MESSAGE), link(TRIGGER)]);
    for (const pair of [MESSAGE, TRIGGER]) await f.decide(pair, { verdict: 'accept' });
    await f.answer('undocumented-process', P_SEND, 'Versandlager.');
    expect(await f.open()).toEqual({});
    await f.decide(TRIGGER, {
      verdict: 'hold',
      note: 'Mit dem Lager klären.',
      question: 'Startet das jemand?',
    });
    expect(await f.open()).toEqual({ [SENDER]: 'queued' });
    const c = await f.claim(agent, SENDER);
    expect(await f.assignment(c)).toEqual([keyOf(TRIGGER)]);
    // What was judged before the answer and settled since stays listed: nobody judges it again.
    expect(judgedOf(c.input)).toEqual([keyOf(MESSAGE)]);
  });
});

describe('an answer while an agent works', () => {
  it('brings one follow-up that shows it, then rests', async () => {
    const f = await create('lease');
    const agent = await f.agent();
    const c = await f.claim(agent, SENDER);
    expect(c.input).not.toHaveProperty('answers');
    await f.answer('undocumented-process', P_SEND, 'Versandlager.');
    // Nobody judged the pairs yet: nothing to outdate, the submission will tell.
    expect(await f.open()).toEqual({ [SENDER]: 'claimed', [RECEIVER]: 'queued' });
    await f.submit(agent, c, [link(MESSAGE)], [noLink(TRIGGER)]);
    expect(await f.open()).toEqual({ [SENDER]: 'queued', [RECEIVER]: 'queued' });
    const next = await f.claim(agent, SENDER);
    expect(answersOf(next.input)).toEqual([`${P_SEND} Versandlager.`]);
    expect(await f.assignment(next)).toEqual([keyOf(MESSAGE), keyOf(TRIGGER)].sort());
    await f.submit(agent, next, [link(MESSAGE)], [noLink(TRIGGER)]);
    expect(await f.open()).toEqual({ [RECEIVER]: 'queued' });
    expect(await f.assignment(await f.claim(agent, RECEIVER))).toEqual([]);
  });

  it('brings one for the pairs it touches that the agent leaves out, too', async () => {
    const f = await create('lease-left-out');
    const agent = await f.agent();
    const c = await f.claim(agent, SENDER);
    await f.submit(agent, await f.claim(agent, RECEIVER), []);
    await f.answer('undocumented-process', P_SEND, 'Versandlager.');
    expect(await f.open()).toEqual({ [SENDER]: 'claimed' });
    const left = await f.submit(agent, c, []);
    expect(left.uncovered?.count).toBe(2);
    expect(await f.open()).toEqual({ [SENDER]: 'queued' });
    expect(await f.queuedBy()).toEqual([`${SENDER}: human note`]);
    // Shown the answer and left out again, nothing is said that an agent has not read.
    const next = await f.claim(agent, SENDER);
    expect(answersOf(next.input)).toEqual([`${P_SEND} Versandlager.`]);
    expect(await f.assignment(next)).toEqual([keyOf(MESSAGE), keyOf(TRIGGER)].sort());
    await f.submit(agent, next, []);
    expect(await f.open()).toEqual({});
  });

  it('lets another model’s claim take the pairs, and then no follow-up is needed', async () => {
    const f = await create('lease-partner');
    const a = await f.agent();
    const b = await f.agent();
    const c = await f.claim(a, SENDER);
    await f.answer('undocumented-process', P_SEND, 'Versandlager.');
    const partner = await f.claim(b, RECEIVER);
    expect(await f.assignment(partner)).toEqual([keyOf(MESSAGE), keyOf(TRIGGER)].sort());
    await f.submit(b, partner, [link(MESSAGE)], [noLink(TRIGGER)]);
    // The agent that missed the answer withdraws nothing of what was judged with it.
    const late = await f.submit(a, c, [link(MESSAGE)], [noLink(TRIGGER)]);
    expect(late).toMatchObject({ withdrawn: 0, withdrawnNoLinks: 0 });
    expect(await f.open()).toEqual({});
  });

  it('keeps a relation it denies without the answer: the follow-up decides with it', async () => {
    const f = await create('lease-denied');
    const agent = await f.agent();
    await f.judged(agent, [link(MESSAGE), link(TRIGGER)]);
    await json(await post(f.owner, `${f.base}/analyses/requeue`, { modelKeys: [SENDER] }));
    const c = await f.claim(agent, SENDER);
    await f.answer('undocumented-process', P_SEND, 'Versandlager.');
    expect(await f.open()).toEqual({ [SENDER]: 'claimed requeue_after' });
    await f.submit(agent, c, [], [noLink(TRIGGER)]);
    expect((await f.relation(TRIGGER))?.status).toBe('proposed');
    // One follow-up, though the claim owed one already and its verdict missed the answer, too.
    expect(await f.queuedBy()).toEqual([`${SENDER}: requeue`, `${SENDER}: human note`]);
    const next = await f.claim(agent, SENDER);
    expect(await f.assignment(next)).toEqual([keyOf(MESSAGE), keyOf(TRIGGER)].sort());
    await f.submit(agent, next, [link(MESSAGE)], [noLink(TRIGGER)]);
    expect((await f.relation(TRIGGER))?.status).toBe('obsolete');
    expect(await f.open()).toEqual({});
  });

  it('shows the answers to every task of one call, and plans the later ones with it', async () => {
    const f = await create('one-call');
    const agent = await f.agent();
    await f.answer('undocumented-process', P_SEND, 'Versandlager.');
    const both = await claim(agent, { projectId: f.key, max: 5 });
    expect(both.map((c) => c.modelKey)).toEqual([SENDER, RECEIVER]);
    expect(both.map((c) => answersOf(c.input))).toEqual([
      [`${P_SEND} Versandlager.`],
      [`${P_SEND} Versandlager.`],
    ]);
    // The first claim holds both pairs with the answer; the second leaves them to it.
    const [first, second] = both;
    if (!first || !second) throw new Error('two tasks');
    expect(await f.assignment(first)).toHaveLength(2);
    expect(await f.assignment(second)).toEqual([]);
    expect(second.input.skip?.map((s) => s.reason)).toEqual(['claimed', 'claimed']);
  });
});

describe('an outside mark', () => {
  it('counts like an answer; taken back before a claim showed it, it takes its work back', async () => {
    const f = await create('mark');
    const agent = await f.agent();
    await judgedWithGap(f, agent);
    const withdraw = await f.mark('missing-info', TRIGGER.from);
    expect(await f.open()).toEqual({ [SENDER]: 'queued' });
    expect(await f.pairsToJudge()).toBe(1);
    await withdraw();
    expect(await f.open()).toEqual({});
    expect(await cancelled(f)).toEqual([`${SENDER}: nothing left to judge`]);
    expect(await f.pairsToJudge()).toBe(0);
    // Set again it is said again.
    await f.mark('missing-info', TRIGGER.from);
    expect(await f.open()).toEqual({ [SENDER]: 'queued' });
    const c = await f.claim(agent, SENDER);
    expect(answersOf(c.input)).toEqual([`${TRIGGER.from} außerhalb`]);
    expect(c.input.answers?.[0]).not.toHaveProperty('text');
  });

  it('taken back after an agent judged with it has the pair judged once more', async () => {
    const f = await create('mark-shown');
    const agent = await f.agent();
    await judgedWithGap(f, agent);
    const withdraw = await f.mark('missing-info', TRIGGER.from, 'Macht DHL.');
    await f.submit(agent, await f.claim(agent, SENDER), [], [noLink(TRIGGER)], [gap(TRIGGER.from)]);
    expect(await f.open()).toEqual({});
    await withdraw();
    expect(await f.open()).toEqual({ [SENDER]: 'queued' });
    const c = await f.claim(agent, SENDER);
    expect(await f.assignment(c)).toEqual([keyOf(TRIGGER)]);
    expect(c.input).not.toHaveProperty('answers');
    const result = await f.submit(agent, c, [], [noLink(TRIGGER)]);
    expect(result.noLinks?.items.map((i) => i.result)).toEqual(['stored']);
    expect(await f.open()).toEqual({});
  });

  it('keeps queued work that has another reason', async () => {
    const f = await create('mark-other-work');
    const agent = await f.agent();
    await judgedWithGap(f, agent);
    const withdraw = await f.mark('missing-info', TRIGGER.from);
    await f.note(MESSAGE, 'Nur bei Paketversand.');
    await withdraw();
    expect(await f.open()).toEqual({ [SENDER]: 'queued' });
    expect(await f.assignment(await f.claim(agent, SENDER))).toEqual([keyOf(MESSAGE)]);
  });

  it('keeps a task the owner asked for, before the mark or while it waits for it', async () => {
    const requeue = async (f: PairFixture) =>
      (
        await json<RequeueResult>(
          await post(f.owner, `${f.base}/analyses/requeue`, { modelKeys: [SENDER] }),
        )
      ).items[0];
    const before = await create('mark-asked-before');
    await judgedWithGap(before, await before.agent());
    expect(await requeue(before)).toMatchObject({ outcome: 'queued' });
    await (
      await before.mark('missing-info', TRIGGER.from)
    )();
    expect(await before.open()).toHaveProperty([SENDER]);

    const f = await create('mark-asked-after');
    const agent = await f.agent();
    await judgedWithGap(f, agent);
    const withdraw = await f.mark('missing-info', TRIGGER.from);
    const asked = await requeue(f);
    expect(asked).toMatchObject({ outcome: 'open' });
    await withdraw();
    expect(await cancelled(f)).toEqual([]);
    // The task the owner was told about, which runs once and leaves nothing behind.
    const c = await f.claim(agent, SENDER);
    expect(c.taskId).toBe(asked?.taskId);
    expect(await f.assignment(c)).toEqual([]);
    await f.submit(agent, c, []);
    expect(await f.open()).toEqual({});
  });

  /** An agent claims the sender's task and gives it back. */
  const givenBack = async (f: PairFixture, agent: Caller) => {
    const { taskId, leaseToken } = await f.claim(agent, SENDER);
    await json(
      await post(agent, `/api/v1/analyses/${taskId}/release`, { leaseToken, reason: 'Pause.' }),
    );
  };

  it('keeps a task the owner asked for after an agent gave it back', async () => {
    const f = await create('mark-asked-released');
    const agent = await f.agent();
    await judgedWithGap(f, agent);
    const withdraw = await f.mark('missing-info', TRIGGER.from);
    await json(await post(f.owner, `${f.base}/analyses/requeue`, { modelKeys: [SENDER] }));
    await givenBack(f, agent);
    await withdraw();
    expect(await f.open()).toHaveProperty([SENDER]);
    expect(await cancelled(f)).toEqual([]);
  });

  it('keeps a task a revoked token’s gap needs as well, also after an agent gave it back', async () => {
    for (const [key, released] of [
      ['mark-revoked', null],
      ['mark-revoked-released', 'after'],
      ['mark-released-revoked', 'before'],
    ] as const) {
      const f = await create(key);
      const agent = await f.agent();
      await f.judged(agent, [link(MESSAGE)], [TRIGGER]);
      // Another agent adds a gap, the only thing its analysis leaves.
      const { id, secret } = await t.createToken(f.key, ['analyzr:read', 'analyzr:propose']);
      const other = asAgent(t, secret);
      await json(await post(f.owner, `${f.base}/analyses/requeue`, { modelKeys: [SENDER] }));
      await f.submit(other, await f.claim(other, SENDER), [], [], [gap(TRIGGER.from)]);
      const withdraw = await f.mark('missing-info', TRIGGER.from);
      const revoke = async () => {
        const res = await f.owner(`${f.base}/agent-tokens/${id}`, { method: 'DELETE' });
        expect(res.status, await res.clone().text()).toBe(204);
      };
      if (released === 'after') {
        // The token goes while the task is claimed.
        const { taskId, leaseToken } = await f.claim(agent, SENDER);
        await revoke();
        await json(
          await post(agent, `/api/v1/analyses/${taskId}/release`, { leaseToken, reason: 'Pause.' }),
        );
      } else {
        await revoke();
        if (released === 'before') await givenBack(f, agent);
      }
      await withdraw();
      expect(await f.open(), key).toHaveProperty([SENDER]);
      expect(await cancelled(f), key).toEqual([]);
    }
  });

  it('keeps the follow-up of a lease in which a token was revoked and a mark given', async () => {
    const f = await create('mark-revoked-in-lease');
    const agent = await f.agent();
    await judgedWithGap(f, agent);
    const { id, secret } = await t.createToken(f.key, ['analyzr:read', 'analyzr:propose']);
    const other = asAgent(t, secret);
    await json(await post(f.owner, `${f.base}/analyses/requeue`, { modelKeys: [SENDER] }));
    await f.submit(other, await f.claim(other, SENDER), [], [], [gap(MESSAGE.from)]);
    await json(await post(f.owner, `${f.base}/analyses/requeue`, { modelKeys: [SENDER] }));
    const c = await f.claim(agent, SENDER);
    const res = await f.owner(`${f.base}/agent-tokens/${id}`, { method: 'DELETE' });
    expect(res.status, await res.clone().text()).toBe(204);
    const withdraw = await f.mark('missing-info', TRIGGER.from);
    await f.submit(agent, c, [link(MESSAGE)], [noLink(TRIGGER)], [gap(TRIGGER.from)]);
    expect((await f.queuedBy()).at(-1)).toBe(`${SENDER}: human note`);
    await withdraw();
    // The mark is gone, the revoked token's gap is still nobody's.
    expect(await f.open()).toHaveProperty([SENDER]);
    expect(await cancelled(f)).toEqual([]);
  });

  it('keeps a task of a model without pairs while a note waits at its gap', async () => {
    const f = await create('mark-gap-noted');
    const agent = await f.agent();
    expect((await t.putModel(f.key, LONELY, LONELY_XML)).status).toBe(201);
    const c = await f.claim(agent, LONELY);
    expect(await f.assignment(c)).toEqual([]);
    await f.submit(agent, c, [], [], [gap(LONELY_EVENT)]);
    expect(await f.open()).not.toHaveProperty([LONELY]);
    await f.answer('message-partner-missing', LONELY_EVENT, 'Liest die Buchhaltung mit.');
    const withdraw = await f.mark('message-partner-missing', LONELY_EVENT);
    expect(await f.open()).toHaveProperty([LONELY], 'queued');
    await withdraw();
    expect(await f.open()).toHaveProperty([LONELY], 'queued');
    const next = await f.claim(agent, LONELY);
    expect(await f.assignment(next)).toEqual([]);
    expect(answersOf(next.input)).toEqual([`${LONELY_EVENT} Liest die Buchhaltung mit.`]);
  });

  it('withdraws what another agent proposed under it once the pair is denied without it', async () => {
    const f = await create('mark-other-agent');
    const a = await f.agent();
    const b = await f.agent();
    await judgedWithGap(f, a);
    const withdraw = await f.mark('missing-info', TRIGGER.from);
    // b's analysis links the end under the mark.
    await f.submit(b, await f.claim(b, SENDER), [link(TRIGGER)], [], [gap(TRIGGER.from)]);
    expect((await f.relation(TRIGGER))?.status).toBe('proposed');
    await withdraw();
    const c = await f.claim(a, SENDER);
    expect(await f.submit(a, c, [], [noLink(TRIGGER)])).toMatchObject({ withdrawn: 1 });
    expect((await f.relation(TRIGGER))?.status).toBe('obsolete');
  });

  const OTHER = { ...TRIGGER, to: `${RECEIVER}#Start_Other` } as unknown as Pair;
  const TWO_STARTS = process('Process_Receive', 'Empfang', [
    {
      kind: 'msg_catch',
      id: 'Start_Received',
      name: 'Ware versandt',
      ref: 'WareVersandt',
      elementType: 'bpmn:StartEvent',
    },
    { kind: 'evt_start', id: 'Start_Manual', name: 'Auftrag erledigt' },
    { kind: 'evt_start', id: 'Start_Other', name: 'Auftrag erledigt' },
  ]);

  it.each([
    ['', false],
    [', also beside a link a person drew since', true],
  ])('leaves no proposal its agent denied under it, once it is withdrawn%s', async (_, drawn) => {
    const f = await create(`mark-denied-${String(drawn)}`, TWO_STARTS);
    const agent = await f.agent();
    const first = await f.claim(agent, SENDER);
    const external = noLink(OTHER, 'collaboration: Das macht ein Dienstleister.');
    await f.submit(agent, first, [link(MESSAGE), link(TRIGGER)], [external]);
    await f.submit(agent, await f.claim(agent, RECEIVER), []);
    await json(await post(f.owner, `${f.base}/analyses/requeue`, { modelKeys: [SENDER] }));
    const c = await f.claim(agent, SENDER);
    const withdraw = await f.mark('external-partner', TRIGGER.from);
    // The mark came meanwhile: the proposal stays for the follow-up, which would judge with it.
    const denied = await f.submit(agent, c, [], [noLink(TRIGGER)]);
    expect(denied).toMatchObject({ withdrawn: 0, noLinks: { counts: { stored: 1 } } });
    await withdraw();
    expect(await f.open()).toHaveProperty([SENDER]);
    if (drawn) {
      const { from, to } = TRIGGER;
      const manual = { type: 'manual', from, to, confidence: 1, rationale: 'Doch.' };
      await json(await post(f.owner, `${f.base}/relations`, manual));
    }
    const again = await f.claim(agent, SENDER);
    expect(await f.assignment(again)).toEqual([]);
    expect(await f.submit(agent, again, [])).toMatchObject({ withdrawn: 1, withdrawnNoLinks: 0 });
    expect((await f.relation(TRIGGER))?.status).toBe('obsolete');
    expect((await f.relation(MESSAGE))?.status).toBe('proposed');
    expect(await f.open()).toEqual({});
    expect(await f.pairsToJudge()).toBe(0);
  });

  describe('whose partner is in the landscape after all', () => {
    /** Marked, then linked by a person: an agent judged without the mark, which speaks no more. */
    async function linked(key: string): Promise<{ f: PairFixture; agent: Caller }> {
      const f = await create(key, TWO_STARTS);
      const agent = await f.agent();
      const first = await f.claim(agent, SENDER);
      const gaps = [gap(TRIGGER.from)];
      await f.submit(agent, first, [link(MESSAGE), link(TRIGGER)], [noLink(OTHER)], gaps);
      await f.submit(agent, await f.claim(agent, RECEIVER), []);
      // The gap hides while the proposal waits; rejected, the question is there and gets the mark.
      await f.decide(TRIGGER, { verdict: 'reject', reason: 'Nein.' });
      await f.mark('missing-info', TRIGGER.from);
      expect(await f.open()).toEqual({ [SENDER]: 'queued' });
      expect((await f.decide(TRIGGER, { verdict: 'accept' })).status).toBe('accepted');
      const c = await f.claim(agent, SENDER);
      expect(c.input).not.toHaveProperty('answers');
      expect(await f.assignment(c)).toEqual([]);
      await f.submit(agent, c, []);
      expect(await f.open()).toEqual({});
      return { f, agent };
    }

    /** The mark speaks again: the element's other pair is judged once more, with it. */
    async function speaksAgain(f: PairFixture, agent: Caller, assigned: Pair[]) {
      expect(await f.open()).toEqual({ [SENDER]: 'queued' });
      const back = await f.claim(agent, SENDER);
      expect(answersOf(back.input)).toEqual([`${TRIGGER.from} außerhalb`]);
      expect(await f.assignment(back)).toEqual(assigned.map(keyOf).sort());
    }

    it('is silent, and counts again once a person rejects the link', async () => {
      const { f, agent } = await linked('mark-rejected');
      await f.decide(TRIGGER, { verdict: 'reject', reason: 'Doch nicht.' });
      await speaksAgain(f, agent, [OTHER]);
    });

    it('counts again when a person corrects the link to another element', async () => {
      const { f, agent } = await linked('mark-corrected');
      const elsewhere = { from: MESSAGE.from, to: TRIGGER.to };
      await f.decide(TRIGGER, { verdict: 'correct', ...elsewhere, note: 'Der Versand war es.' });
      await speaksAgain(f, agent, [OTHER]);
    });

    it('leaves a pair ruled out under a mark withdrawn before the link due with its agent', async () => {
      const f = await create('mark-before-link', TWO_STARTS);
      const agent = await f.agent();
      const first = await f.claim(agent, SENDER);
      const gaps = [gap(TRIGGER.from)];
      await f.submit(agent, first, [link(MESSAGE), link(TRIGGER)], [noLink(OTHER)], gaps);
      await f.submit(agent, await f.claim(agent, RECEIVER), []);
      await f.decide(TRIGGER, { verdict: 'reject', reason: 'Nein.' });
      const withdraw = await f.mark('missing-info', TRIGGER.from);
      const marked = await f.claim(agent, SENDER);
      expect(await f.assignment(marked)).toEqual([keyOf(OTHER)]);
      const outside = noLink(OTHER, 'other-context: Der Partner liegt außerhalb.');
      await f.submit(agent, marked, [], [outside]);
      await withdraw();
      expect(await f.open()).toEqual({ [SENDER]: 'queued' });
      // The link would silence a mark that stands, not what this one led to.
      await f.decide(TRIGGER, { verdict: 'accept' });
      const back = await f.claim(agent, SENDER);
      expect(await f.assignment(back)).toEqual([keyOf(OTHER)]);
      expect(judgedOf(back.input)).not.toContain(keyOf(OTHER));
    });

    it('counts again when a bulk decision takes the link back', async () => {
      const { f, agent } = await linked('mark-bulk');
      const relation = await f.relation(TRIGGER);
      await json(
        await post(f.owner, `${f.base}/decisions`, {
          verdict: 'reject',
          reason: 'Doch nicht.',
          items: [{ id: relation?.id, version: relation?.version }],
          expectedCount: 1,
        }),
      );
      await speaksAgain(f, agent, [OTHER]);
    });
  });
});

describe('a gap somebody answered', () => {
  /** A gap at the process and an answer to it; the pairs are settled, so only the gap waits. */
  async function answered(key: string) {
    const f = await create(key);
    const a = await f.agent();
    const text = 'Wozu dient er?';
    await f.submit(
      a,
      await f.claim(a, SENDER),
      [link(MESSAGE), link(TRIGGER)],
      [],
      [gap(P_SEND, 'other', text)],
    );
    await f.submit(a, await f.claim(a, RECEIVER), []);
    for (const pair of [MESSAGE, TRIGGER]) await f.decide(pair, { verdict: 'accept' });
    await f.answer('missing-info', P_SEND, 'Er meldet den Versand.');
    return { f, a };
  }

  it('has its model analysed again without any pair, and ends when the agent names it no more', async () => {
    const { f, a } = await answered('gap-ends');
    expect(await f.open()).toEqual({ [SENDER]: 'queued' });
    expect(await f.pairsToJudge()).toBe(0);
    const c = await f.claim(a, SENDER);
    expect(await f.assignment(c)).toEqual([]);
    expect(answersOf(c.input)).toEqual([`${P_SEND} Er meldet den Versand.`]);
    // Still asked while the agent works, and for good if it says so again.
    expect((await f.question('missing-info', P_SEND))?.state).toBe('open');
    await f.submit(a, c, [], []);
    expect(await f.question('missing-info', P_SEND)).toBeUndefined();
    expect(await f.open()).toEqual({});
  });

  it('stays when the agent names it again, and rests until somebody says more', async () => {
    const { f, a } = await answered('gap-stays');
    const again = [gap(P_SEND, 'other', 'Und wer bekommt die Meldung?')];
    await f.submit(a, await f.claim(a, SENDER), [], [], again);
    expect(await f.question('missing-info', P_SEND)).toMatchObject({
      state: 'open',
      detail: 'Und wer bekommt die Meldung?',
    });
    expect(await f.open()).toEqual({});
    await f.answer('missing-info', P_SEND, 'Der Empfang.');
    expect(await f.open()).toEqual({ [SENDER]: 'queued' });
  });

  it('at a nameless start is answered on the card of its process, which it had joined', async () => {
    const receiver = process('Process_Receive', 'Empfang', [
      { kind: 'evt_start', id: 'Start_X', name: '' },
    ]);
    const f = await create('gap-nameless', receiver);
    const agent = await f.agent();
    await f.submit(agent, await f.claim(agent, SENDER), []);
    const c = await f.claim(agent, RECEIVER);
    const text = 'Nichts sagt, was ihn auslöst.';
    await f.submit(agent, c, [], [], [gap(`${RECEIVER}#Start_X`, 'unknown-trigger', text)]);
    const card = () => f.question('unlabelled-boundary', P_RECEIVE);
    expect((await card())?.detail).toContain(`Laut Agent: ${text}`);
    expect(await f.open()).toEqual({});

    await f.answer('unlabelled-boundary', P_RECEIVE, 'Der Fahrer klingelt.');
    expect(await f.open()).toEqual({ [RECEIVER]: 'queued' });
    const again = await f.claim(agent, RECEIVER);
    expect(answersOf(again.input)).toEqual([`${P_RECEIVE} Der Fahrer klingelt.`]);
    await f.submit(agent, again, []);
    // The start still has no name, so the card stays, without the agent's line.
    expect((await card())?.detail).not.toContain('Laut Agent');
    expect(await card()).toMatchObject({
      state: 'open',
      answers: [{ text: 'Der Fahrer klingelt.' }],
    });
    expect(await f.open()).toEqual({});
  });

  it('returns with the token that had ended it, and its model is analysed again', async () => {
    const { f } = await answered('gap-revoked');
    const { id, secret } = await t.createToken(f.key, ['analyzr:read', 'analyzr:propose']);
    const b = asAgent(t, secret);
    await f.submit(b, await f.claim(b, SENDER), []);
    expect(await f.question('missing-info', P_SEND)).toBeUndefined();
    const res = await f.owner(`${f.base}/agent-tokens/${id}`, { method: 'DELETE' });
    expect(res.status, await res.clone().text()).toBe(204);
    expect((await f.question('missing-info', P_SEND))?.state).toBe('open');
    expect(await f.open()).toEqual({ [SENDER]: 'queued' });
  });

  it('keeps the card of the mark that ended it, and returns when the mark is taken back', async () => {
    const f = await create('gap-marked');
    const agent = await f.agent();
    await judgedWithGap(f, agent);
    const withdraw = await f.mark('missing-info', TRIGGER.from);
    // The agent denies the pair as external: nobody is asked about that again.
    const extern = noLink(TRIGGER, 'collaboration: Der Partner liegt außerhalb.');
    await f.submit(agent, await f.claim(agent, SENDER), [], [extern]);
    expect(await f.question('external-partner', TRIGGER.from)).toBeUndefined();
    expect(await f.question('missing-info', TRIGGER.from)).toMatchObject({
      state: 'answered',
      detail: null,
    });
    await withdraw();
    expect(await f.question('external-partner', TRIGGER.from)).toMatchObject({ state: 'open' });
    expect(await f.open()).toEqual({ [SENDER]: 'queued' });
  });
});

describe('an owner’s auto-accept rule', () => {
  const RULE = {
    name: 'Sichere Vorschläge',
    kind: 'relation',
    tier: 'key',
    minConfidence: 0.9,
    enabled: true,
  };

  const saved = async (f: PairFixture, extra: Record<string, unknown> = {}) =>
    (
      await json<SaveAutoAcceptRuleResult>(
        await post(f.owner, `${f.base}/auto-accept-rules`, { ...RULE, ...extra }),
        201,
      )
    ).rule;
  /** What the rule leaves and takes of what is open, as the preview and "apply" both say. */
  const open = async (f: PairFixture, { id, tier, includeAdHoc }: AutoAcceptRuleDetail) => {
    const preview = await json<AutoAcceptPreview>(
      await post(f.owner, `${f.base}/auto-accept-rules/preview`, { ...RULE, tier, includeAdHoc }),
    );
    const apply = await json<ApplyAutoAcceptResult>(
      await post(f.owner, `${f.base}/auto-accept-rules/${id}/apply?dryRun=true`, {}),
    );
    const { count, blocked } = preview.open;
    expect({ count: apply.count, blocked: apply.blocked }).toEqual({ count, blocked });
    return { count, blocked: blocked.map((b) => `${b.reason} ${b.count}`) };
  };
  const left = { count: 0, blocked: ['human-involved 1'] };
  const status = async (f: PairFixture, pair: Pair) => (await f.relation(pair))?.status;
  const sure = [link(MESSAGE, { confidence: 0.95 }), link(TRIGGER, { confidence: 0.5 })];

  it('accepts a pair whose process somebody described, once the claim showed it', async () => {
    const f = await create('rule');
    const agent = await f.agent();
    // At either end: the sender's claim shows what was said about its partner, too.
    await f.answer('undocumented-process', P_SEND, 'Versandlager.');
    // However long: a relations claim shows it whole.
    await f.answer('undocumented-process', P_RECEIVE, 'ä'.repeat(MAX_ANSWER_CHARS));
    await saved(f);
    const c = await f.claim(agent, SENDER);
    expect(c.input.answers).toHaveLength(2);
    await f.submit(agent, c, sure);
    expect(await status(f, MESSAGE)).toBe('accepted');
    expect(await status(f, TRIGGER)).toBe('proposed');
  });

  it('leaves the pair to a person until an agent judged it with the description', async () => {
    const f = await create('rule-later');
    const agent = await f.agent();
    await f.judged(agent, sure);
    const rule = await saved(f);
    expect(await open(f, rule)).toEqual({ count: 1, blocked: [] });
    await f.answer('undocumented-process', P_SEND, 'Versandlager.');
    expect(await open(f, rule)).toEqual(left);
    // Judged again in the same words: what was open stays on the person's list, and "apply" takes it.
    await f.submit(agent, await f.claim(agent, SENDER), sure);
    expect(await status(f, MESSAGE)).toBe('proposed');
    expect(await open(f, rule)).toEqual({ count: 1, blocked: [] });
    // One more word, and it waits again.
    await f.answer('undocumented-process', P_SEND, 'Und die Retouren.');
    expect(await open(f, rule)).toEqual(left);
    await f.submit(agent, await f.claim(agent, SENDER), sure);
    const body = { expectedCount: 1, revision: rule.revision };
    await json(await post(f.owner, `${f.base}/auto-accept-rules/${rule.id}/apply`, body));
    expect(await status(f, MESSAGE)).toBe('accepted');
  });

  it('leaves a pair whose claim did not show the description', async () => {
    const f = await create('rule-lease');
    const agent = await f.agent();
    const rule = await saved(f);
    const c = await f.claim(agent, SENDER);
    await f.answer('undocumented-process', P_SEND, 'Versandlager.');
    await f.submit(agent, c, sure);
    expect(await status(f, MESSAGE)).toBe('proposed');
    expect(await open(f, rule)).toEqual(left);
  });

  it('leaves a pair whose claim had to cut the description: nobody judged with the rest', async () => {
    const f = await create('rule-cut');
    const agent = await f.agent();
    const rule = await saved(f);
    // More than a claim's answers may take together, two bytes a character.
    const count = Math.ceil(CLAIM_ANSWER_BYTES / (2 * MAX_ANSWER_CHARS)) + 1;
    for (let i = 0; i < count; i++) {
      const text = `${i} `.padEnd(MAX_ANSWER_CHARS, 'ä');
      await f.answer('undocumented-process', P_SEND, text);
    }
    const c = await f.claim(agent, SENDER);
    expect(c.input.answers).toHaveLength(count);
    expect(c.input.answers?.[0]?.text).toMatch(/ä…$/);
    await f.submit(agent, c, sure);
    expect(await status(f, MESSAGE)).toBe('proposed');
    expect(await open(f, rule)).toEqual(left);
  });

  it('leaves an agent’s proposal without a claim: nothing tells what it was made with', async () => {
    const f = await create('rule-ad-hoc');
    const agent = await f.agent();
    const rule = await saved(f, { includeAdHoc: true });
    const propose = async () =>
      json(await post(agent, `${f.base}/relations`, link(MESSAGE, { confidence: 0.95 })));
    await f.answer('undocumented-process', P_SEND, 'Versandlager.');
    await propose();
    expect(await status(f, MESSAGE)).toBe('proposed');
    expect(await open(f, rule)).toEqual(left);
  });

  it('leaves a pair with an answer at its element or about more than what its process does', async () => {
    const f = await create(
      'rule-element',
      process('Process_Receive', 'Empfang', [
        {
          kind: 'msg_catch',
          id: 'Start_Received',
          name: 'Ware versandt',
          ref: 'WareVersandt',
          elementType: 'bpmn:StartEvent',
        },
        { kind: 'evt_start', id: 'Start_Manual', name: 'Auftrag erledigt' },
        { kind: 'evt_end', id: 'End_Unnamed', name: '' },
      ]),
    );
    const agent = await f.agent();
    await judgedWithGap(f, agent);
    await f.answer('missing-info', TRIGGER.from, 'Das macht die Nachtschicht.');
    // And what is asked about a process may have its partner for an answer.
    await f.answer('unlabelled-boundary', P_RECEIVE, 'Danach beginnt die Prüfung.');
    const rules = [await saved(f), await saved(f, { name: 'Gleicher Name', tier: 'lexical' })];
    const c = await f.claim(agent, SENDER);
    expect(c.input.answers).toHaveLength(2);
    await f.submit(agent, c, [
      link(TRIGGER, { confidence: 0.95 }),
      link(MESSAGE, { confidence: 0.95 }),
    ]);
    expect([await status(f, TRIGGER), await status(f, MESSAGE)]).toEqual(['proposed', 'proposed']);
    for (const rule of rules) expect(await open(f, rule), rule.tier).toEqual(left);
  });
});

describe('an answer from before agents saw them', () => {
  it('stays with its question, and says so; only another text reaches agents', async () => {
    const f = await create('earlier');
    const agent = await f.agent();
    await f.judged(agent, [link(MESSAGE)], [TRIGGER]);
    await f.answer('undocumented-process', P_SEND, 'Versandlager.');
    // As migration 0026 left the rows: without the question they answer, and nothing queued.
    await database.db.transaction(async (tx) => {
      await tx.execute(sql`ALTER TABLE open_question_answer DISABLE TRIGGER USER`);
      await tx.execute(
        sql`UPDATE open_question_answer
            SET question_kind = NULL, question_text = NULL, subject_version = NULL
            WHERE project_id = (SELECT id FROM project WHERE key = ${f.key})`,
      );
      await tx.execute(sql`ALTER TABLE open_question_answer ENABLE TRIGGER USER`);
    });
    expect(await f.pairsToJudge()).toBe(0);
    for (const key of Object.keys(await f.open())) {
      const c = await f.claim(agent, key);
      expect(c.input).not.toHaveProperty('answers');
      await f.submit(agent, c, []);
    }

    const question = await f.question('undocumented-process', P_SEND);
    expect(question?.answers).toMatchObject([{ text: 'Versandlager.', beforeAgents: true }]);
    const path = `${f.base}/open-questions/${question?.id ?? ''}/answers`;
    const again = await json<AnswerOpenQuestionResult>(
      await post(f.owner, path, { text: 'Versandlager.' }),
    );
    expect(again).toMatchObject({ result: 'unchanged', answer: { beforeAgents: true } });
    expect(await f.open()).toEqual({});

    const reworded = await json<AnswerOpenQuestionResult>(
      await post(f.owner, path, { text: 'Das ist das Versandlager.' }),
      201,
    );
    expect(reworded.answer).not.toHaveProperty('beforeAgents');
    expect(await f.pairsToJudge()).toBe(2);
    expect((await f.claim(agent, SENDER)).input.answers).toHaveLength(1);
  });
});

describe('what an answer does not reach', () => {
  it('are the relations, when it says where the process belongs on the chain', async () => {
    const f = await create('chain-question');
    const agent = await f.agent();
    await f.judged(agent, [link(MESSAGE)], [TRIGGER]);
    const saved = await f.owner(chainPath(f.key, '/content'), {
      method: 'PUT',
      headers: { 'content-type': 'application/json', 'if-none-match': '*' },
      body: JSON.stringify(chain({ steps: [{ id: 'step-versand', name: 'Versand' }] })),
    });
    expect(saved.status).toBe(201);
    await f.answer('process-without-step', P_SEND, 'Gehört zum Versand.');
    expect(await f.pairsToJudge()).toBe(0);
    const { rows } = await database.db.execute(sql`
      SELECT 1 FROM analysis_task t JOIN project p ON p.id = t.project_id
      WHERE p.key = ${f.key} AND t.kind = 'relations' AND t.state = 'queued'`);
    expect(rows).toEqual([]);
    await json(await post(f.owner, `${f.base}/analyses/requeue`, { modelKeys: [SENDER] }));
    expect((await f.claim(agent, SENDER)).input).not.toHaveProperty('answers');
  });

  it('are the calls the same action decides', async () => {
    const f = await create('copies');
    const agent = await f.agent();
    await f.judged(agent, [link(MESSAGE), link(TRIGGER)]);
    const CALLER = 'c/caller';
    const copies = ['d/copy', 'e/copy'];
    const copy = process('Process_Copy', 'Freigabe', []);
    const caller = process('Process_Call', 'Einkauf', [
      { kind: 'call', id: 'Call_Copy', name: 'Freigabe', ref: 'Process_Copy' },
    ]);
    expect((await t.putModel(f.key, CALLER, caller)).status).toBe(201);
    for (const key of copies) expect((await t.putModel(f.key, key, copy)).status).toBe(201);
    const calls = copies.map((key) => ({
      type: 'call',
      from: `${CALLER}#Call_Copy`,
      to: `${key}#Process_Copy`,
    })) as unknown as Pair[];
    const [valid, old] = calls;
    if (!valid || !old) throw new Error('two copies');
    await f.submit(agent, await f.claim(agent, CALLER), [link(valid), link(old)]);
    for (const key of [...copies, SENDER, RECEIVER]) {
      if ((await f.open())[key]) await f.submit(agent, await f.claim(agent, key), []);
    }
    expect(await f.open()).toEqual({});

    const page = await json<OpenQuestionPage>(await f.owner(`${f.base}/open-questions?limit=200`));
    const question = page.items.find((q) => q.kind === 'duplicate-process-id');
    const decides = question?.actions[0]?.decides ?? [];
    expect(decides).toHaveLength(2);
    const done = await json<OpenQuestionActionResult>(
      await post(f.owner, `${f.base}/open-questions/${question?.id ?? ''}/actions`, {
        type: 'choose-copy',
        process: valid.to,
        items: decides.map((d) => ({ id: d.id, version: d.version })),
        placeOthersOutside: false,
        note: 'Die andere ist veraltet.',
      }),
      201,
    );
    expect(done.answer?.text).toBe('Die andere ist veraltet.');
    // The note speaks about both copies, whose only pairs a person just settled.
    expect(await f.open()).toEqual({});
  });
});

describe('a gap an agent reports while a person answers', () => {
  it('brings the follow-up that shows the answer', async () => {
    const f = await create('gap-lease');
    const agent = await f.agent();
    await judgedWithGap(f, agent, [link(MESSAGE), link(TRIGGER)]);
    await json(await post(f.owner, `${f.base}/analyses/requeue`, { modelKeys: [RECEIVER] }));
    const c = await f.claim(agent, RECEIVER);
    await f.answer('undocumented-process', P_RECEIVE, 'Wareneingang Halle 3.');
    await f.submit(agent, await f.claim(agent, SENDER), [link(MESSAGE), link(TRIGGER)]);
    expect(await f.open()).toEqual({ [RECEIVER]: 'claimed' });
    // The pairs are judged with the answer by now; the gap was written down without it.
    await f.submit(agent, c, [], [], [gap(P_RECEIVE, 'missing-documentation', 'Wozu dient er?')]);
    expect(await f.open()).toEqual({ [RECEIVER]: 'queued' });
    const next = await f.claim(agent, RECEIVER);
    expect(answersOf(next.input)).toEqual([`${P_RECEIVE} Wareneingang Halle 3.`]);
    await f.submit(agent, next, []);
    expect(await f.open()).toEqual({});
  });
});

describe('a pair that is only search space', () => {
  const START = {
    kind: 'msg_catch',
    id: 'Start_Received',
    name: 'Ware versandt',
    ref: 'WareVersandt',
    elementType: 'bpmn:StartEvent',
  } as const;
  const MANUAL = { kind: 'evt_start', id: 'Start_Manual', name: 'Auftrag erledigt' } as const;
  const receiver = process('Process_Receive', 'Empfang', [
    START,
    MANUAL,
    { kind: 'msg_catch', id: 'Catch_Other', name: 'Zoll hat freigegeben', ref: 'Freigabe' },
  ]);
  const CUSTOMS = `${RECEIVER}#Catch_Other`;
  const far = { type: 'message', from: MESSAGE.from, to: CUSTOMS } as unknown as Pair;
  const LACKS = 'missing-info: Wer den Zoll beauftragt, steht nirgends.';
  const byHand = async (f: PairFixture, ...modelKeys: string[]) =>
    json(await post(f.owner, `${f.base}/analyses/requeue`, { modelKeys }));
  const listed = (c: { input: ClaimInput }, pair: Pair) =>
    c.input.candidates.find(([, from, to]) => from === pair.from && to === pair.to);

  /** The sender's agent rules the pair out and links the others; the receiver's adds nothing. */
  async function ruledOut(
    key: string,
    reason?: string,
  ): Promise<{ f: PairFixture; agent: Caller }> {
    const f = await create(key, receiver);
    const agent = await f.agent();
    const c = await f.claim(agent, SENDER);
    expect(listed(c, far)?.[3]).toBe('compatible');
    await f.submit(agent, c, [link(MESSAGE), link(TRIGGER)], [noLink(far, reason)]);
    await f.submit(agent, await f.claim(agent, RECEIVER), []);
    expect(await f.open()).toEqual({});
    return { f, agent };
  }

  it('stays judged whatever is said about its ends', async () => {
    const { f, agent } = await ruledOut('compatible');
    await f.answer('undocumented-process', P_SEND, 'Versandlager.');
    const again = await f.claim(agent, SENDER);
    expect(await f.assignment(again)).toEqual([keyOf(MESSAGE), keyOf(TRIGGER)].sort());
    expect(judgedOf(again.input)).toEqual([keyOf(far)]);
    await f.submit(agent, again, [link(MESSAGE), link(TRIGGER)]);
    expect(await f.open()).toEqual({});
    // An answer that touches no other pair queues nothing.
    await f.answer('message-partner-missing', CUSTOMS, 'Der Zoll schickt eine Mail.');
    expect(await f.open()).toEqual({});
  });

  it('is judged again by its agent’s model once somebody answers what was missing', async () => {
    const { f, agent } = await ruledOut('compatible-lacks', LACKS);
    await f.decide(MESSAGE, { verdict: 'reject', reason: 'Nein.' });
    await f.answer('missing-info', MESSAGE.from, 'Den Zoll beauftragt der Versand.');
    expect(await f.open()).toEqual({ [SENDER]: 'queued' });
    expect(await f.pairsToJudge()).toBe(1);

    // The other model leaves it to that task, whatever its key.
    await byHand(f, RECEIVER);
    const other = await f.claim(agent, RECEIVER);
    expect(await f.assignment(other)).toEqual([]);
    expect(other.input).not.toHaveProperty('again');
    expect(other.input.skip).toEqual([{ ...far, model: SENDER, reason: 'queued' }]);
    await f.submit(agent, other, []);

    const c = await f.claim(agent, SENDER);
    expect(await f.assignment(c)).toEqual([keyOf(far)]);
    expect(judgedOf(c.input)).not.toContain(keyOf(far));
    expect(listed(c, far)?.[3]).toBe('compatible');
    expect(c.input.again).toEqual([{ ...far, reason: LACKS }]);
    expect(answersOf(c.input)).toEqual([`${MESSAGE.from} Den Zoll beauftragt der Versand.`]);
    await byHand(f, RECEIVER);
    const during = await f.claim(agent, RECEIVER);
    expect(during.input.skip).toEqual([{ ...far, model: SENDER, reason: 'claimed' }]);
    await f.submit(agent, during, []);
    // The same verdict with the answer: judged, and nothing comes back.
    const result = await f.submit(agent, c, [], [noLink(far, LACKS)]);
    expect(result).toMatchObject({ withdrawnNoLinks: 1, uncovered: { count: 0 } });
    expect(await f.open()).toEqual({});
    await byHand(f, SENDER, RECEIVER);
    for (const key of [SENDER, RECEIVER]) {
      const later = await f.claim(agent, key);
      expect(await f.assignment(later), key).toEqual([]);
      expect(judgedOf(later.input), key).toContain(keyOf(far));
      await f.submit(agent, later, []);
    }
  });

  it.each(['collaboration: Das macht ein Dienstleister.', 'call-target: Welcher Prozess?'])(
    'is judged again after an answer to the question it raised: %s',
    async (reason) => {
      const code = reason.split(':')[0] ?? '';
      const { f, agent } = await ruledOut(`compatible-${code}`, reason);
      await f.answer('message-partner-missing', CUSTOMS, 'Der Zoll schickt eine Mail.');
      expect(await f.open()).toEqual({ [SENDER]: 'queued' });
      const c = await f.claim(agent, SENDER);
      expect(await f.assignment(c)).toEqual([keyOf(far)]);
      expect(c.input.again).toEqual([{ ...far, reason }]);
    },
  );

  it('counts as left out when the agent does not judge it again', async () => {
    const { f, agent } = await ruledOut('compatible-left', LACKS);
    await f.answer('message-partner-missing', CUSTOMS, 'Der Zoll schickt eine Mail.');
    const c = await f.claim(agent, SENDER);
    const result = await f.submit(agent, c, []);
    expect(result.uncovered).toEqual({ count: 1, pairs: [far] });
    expect(await f.open()).toEqual({});
  });

  it('is judged again when its no-link was written while the answer came', async () => {
    const f = await create('compatible-late', receiver);
    const agent = await f.agent();
    const c = await f.claim(agent, SENDER);
    await f.answer('message-partner-missing', CUSTOMS, 'Der Zoll schickt eine Mail.');
    await f.submit(agent, c, [link(MESSAGE), link(TRIGGER)], [noLink(far, LACKS)]);
    expect(await f.open()).toHaveProperty([SENDER], 'queued');
    const again = await f.claim(agent, SENDER);
    expect(await f.assignment(again)).toEqual([keyOf(far)]);
    await f.submit(agent, again, [], [noLink(far)]);
    expect(await f.open()).toEqual({ [RECEIVER]: 'queued' });
  });

  it('gets a link back that an outside mark had ended, once the mark is withdrawn', async () => {
    const f = await create('compatible-undone', receiver);
    const agent = await f.agent();
    const first = await f.claim(agent, SENDER);
    const external = noLink(MESSAGE, 'collaboration: Das macht ein Dienstleister.');
    await f.submit(agent, first, [link(far), link(TRIGGER)], [external]);
    await f.submit(agent, await f.claim(agent, RECEIVER), []);
    expect((await f.relation(far))?.status).toBe('proposed');
    const withdraw = await f.mark('external-partner', MESSAGE.from);
    const marked = await f.claim(agent, SENDER);
    expect(await f.assignment(marked)).toEqual([keyOf(MESSAGE), keyOf(far)].sort());
    const outside = 'other-context: Der Partner liegt außerhalb.';
    await f.submit(agent, marked, [], [noLink(MESSAGE, outside), noLink(far, outside)]);
    expect((await f.relation(far))?.status).toBe('obsolete');
    expect(await f.open()).toEqual({});
    // A rule made since accepts what is new, not what had stood open before the mark.
    const rule = { kind: 'relation', tier: 'semantic', minConfidence: 0.5, enabled: true };
    await json(
      await post(f.owner, `${f.base}/auto-accept-rules`, { ...rule, name: 'Gleicher Sinn' }),
      201,
    );

    await withdraw();
    expect(await f.open()).toEqual({ [SENDER]: 'queued' });
    const back = await f.claim(agent, SENDER);
    expect(await f.assignment(back)).toEqual([keyOf(MESSAGE), keyOf(far)].sort());
    expect(back.input.again).toEqual([{ ...far, reason: outside }]);
    expect(judgedOf(back.input)).toEqual([keyOf(TRIGGER)]);
    await f.submit(agent, back, [link(far)], [noLink(MESSAGE)]);
    expect((await f.relation(far))?.status).toBe('proposed');
    expect(await f.open()).toEqual({});
    expect(await f.pairsToJudge()).toBe(0);
  });

  it('is judged again when the mark its claim showed is withdrawn before the no-link comes', async () => {
    const f = await create('compatible-undone-late', receiver);
    const agent = await f.agent();
    const withdraw = await f.mark('message-partner-missing', CUSTOMS);
    const c = await f.claim(agent, SENDER);
    expect(answersOf(c.input)).toEqual([`${CUSTOMS} außerhalb`]);
    await withdraw();
    const outside = noLink(far, 'other-context: Der Partner liegt außerhalb.');
    await f.submit(agent, c, [link(MESSAGE), link(TRIGGER)], [outside]);
    expect(await f.open()).toHaveProperty([SENDER], 'queued');
    expect(await f.assignment(await f.claim(agent, SENDER))).toEqual([keyOf(far)]);
  });

  it('keeps nothing of a mark that no agent judged with', async () => {
    const { f, agent } = await ruledOut('compatible-mistake', LACKS);
    const withdraw = await f.mark('message-partner-missing', CUSTOMS);
    expect(await f.open()).toEqual({ [SENDER]: 'queued' });
    await withdraw();
    expect(await f.open()).toEqual({});
    await byHand(f, SENDER);
    const c = await f.claim(agent, SENDER);
    expect(await f.assignment(c)).toEqual([]);
    expect(judgedOf(c.input)).toContain(keyOf(far));
  });

  const RENAMED = process('Process_Send', 'Versand', [
    { kind: 'msg_throw', id: 'Event_Sent', name: 'Ware ist versandt', ref: 'WareVersandt' },
    { kind: 'evt_end', id: 'End_Done', name: 'Auftrag erledigt' },
  ]);
  /** A person links the pair's two ends by hand; the returned function rejects that link again. */
  async function byPerson(f: PairFixture): Promise<() => Promise<unknown>> {
    const drawn = { type: 'manual', from: far.from, to: far.to };
    const extra = { confidence: 1, rationale: 'Der Versand meldet den Zoll an.' };
    await json(await post(f.owner, `${f.base}/relations`, { ...drawn, ...extra }));
    const refusal = { verdict: 'reject', reason: 'Doch nicht.' } as const;
    return () => f.decide(drawn as unknown as Pair, refusal);
  }

  it('answered while a person’s link settled it, is judged again once that link is taken back', async () => {
    const { f, agent } = await ruledOut('compatible-by-hand', LACKS);
    await f.answer('missing-info', MESSAGE.from, 'Den Zoll beauftragt der Versand.');
    const takeBack = await byPerson(f);
    const settled = await f.claim(agent, SENDER);
    expect(await f.assignment(settled)).toEqual([keyOf(MESSAGE)]);
    await f.submit(agent, settled, [link(MESSAGE)]);
    await takeBack();
    expect(await f.open()).toEqual({ [SENDER]: 'queued' });
    expect(await f.pairsToJudge()).toBe(1);
    const c = await f.claim(agent, SENDER);
    expect(await f.assignment(c)).toEqual([keyOf(far)]);
    expect(c.input.again).toEqual([{ ...far, reason: LACKS }]);
  });

  it('keeps an agent’s link through a new version while a person’s own settles it', async () => {
    const f = await create('compatible-kept', receiver);
    const agent = await f.agent();
    await f.submit(
      agent,
      await f.claim(agent, SENDER),
      [link(far)],
      [noLink(MESSAGE), noLink(TRIGGER)],
    );
    await f.submit(agent, await f.claim(agent, RECEIVER), []);
    const takeBack = await byPerson(f);
    expect((await t.putModel(f.key, SENDER, RENAMED)).status).toBe(200);
    const c = await f.claim(agent, SENDER);
    expect(await f.assignment(c)).not.toContain(keyOf(far));
    await f.submit(agent, c, [], [noLink(MESSAGE), noLink(TRIGGER)]);
    expect((await f.relation(far))?.status).toBe('proposed');
    await takeBack();
    expect(await f.open()).toEqual({ [SENDER]: 'queued' });
    expect(await f.assignment(await f.claim(agent, SENDER))).toEqual([keyOf(far)]);
  });

  it('keeps an agent’s link when a person’s own is taken back while a claim made beside it is out', async () => {
    const f = await create('compatible-lease', receiver);
    const agent = await f.agent();
    const no = [noLink(MESSAGE), noLink(TRIGGER)];
    await f.submit(agent, await f.claim(agent, SENDER), [link(far)], no);
    await f.submit(agent, await f.claim(agent, RECEIVER), []);
    const takeBack = await byPerson(f);
    expect((await t.putModel(f.key, SENDER, RENAMED)).status).toBe(200);
    const c = await f.claim(agent, SENDER);
    expect(await f.assignment(c)).not.toContain(keyOf(far));
    await takeBack();
    expect(await f.open()).toEqual({ [SENDER]: 'claimed requeue_after' });
    await f.submit(agent, c, [], no);
    expect((await f.relation(far))?.status).toBe('proposed');
    const next = await f.claim(agent, SENDER);
    expect(await f.assignment(next)).toEqual([keyOf(far)]);
    // Its own to judge now, and left out: the link of the version before goes.
    expect(await f.submit(agent, next, [])).toMatchObject({ withdrawn: 1 });
  });

  it('is in the claim that judges it again though it is no candidate', async () => {
    const f = await create(
      'compatible-beyond',
      process('Process_Receive', 'Empfang', [
        START,
        MANUAL,
        ...Array.from({ length: 40 }, (_, i) => ({
          kind: 'msg_catch' as const,
          id: `Catch_${i}`,
          name: `Freigabe ${i} liegt vor`,
          ref: `Freigabe${i}`,
        })),
      ]),
    );
    const agent = await f.agent();
    const c = await f.claim(agent, SENDER);
    const known = new Set(c.input.candidates.map(([, , to]) => to));
    const to = Array.from({ length: 40 }, (_, i) => `${RECEIVER}#Catch_${i}`).find(
      (ref) => !known.has(ref as Ref),
    );
    const found = { type: 'message', from: MESSAGE.from, to } as unknown as Pair;
    await f.submit(agent, c, [link(MESSAGE), link(TRIGGER)], [noLink(found, LACKS)]);
    await f.submit(agent, await f.claim(agent, RECEIVER), []);
    await f.answer('message-partner-missing', found.to, 'Der Versand holt sie ein.');
    const again = await f.claim(agent, SENDER);
    expect(await f.assignment(again)).toEqual([keyOf(found)]);
    expect(listed(again, found)).toEqual(['message', found.from, found.to, 'compatible', 0]);
    expect(again.input.partners).toHaveProperty([found.to]);
    expect(answersOf(again.input)).toEqual([`${found.to} Der Versand holt sie ein.`]);
  });
});

describe('a pair a person linked by hand', () => {
  /** Rejects the link again. */
  const takeBack = async (f: PairFixture, id: string) =>
    json(
      await post(f.owner, `${f.base}/relations/${id}/decision`, {
        verdict: 'reject',
        reason: 'Doch nicht.',
      }),
    );
  /** „Verknüpfen“ on a question the rule tier raised about the trigger's end: a manual relation. */
  async function linkedByHand(f: PairFixture): Promise<string> {
    const created = await json<DecisionResult>(
      await post(f.owner, `${f.base}/relations/${(await f.relation(MESSAGE))?.id ?? ''}/decision`, {
        verdict: 'correct',
        from: TRIGGER.from,
        to: TRIGGER.to,
        note: 'Der Auftrag stößt den Empfang an.',
      }),
    );
    expect(created.corrected).toMatchObject({ type: 'manual', status: 'accepted' });
    return created.corrected?.id ?? '';
  }

  it('is no agent’s to judge, and theirs again once the link is taken back', async () => {
    const f = await create('by-hand');
    const agent = await f.agent();
    const id = await linkedByHand(f);
    const c = await f.claim(agent, SENDER);
    expect(await f.assignment(c)).toEqual([]);
    expect(c.input.relations.map((r) => [r.type, r.status])).toContainEqual(['manual', 'accepted']);
    expect(await f.submit(agent, c, [])).toMatchObject({ uncovered: { count: 0 } });
    await f.submit(agent, await f.claim(agent, RECEIVER), []);
    expect(await f.open()).toEqual({});

    await takeBack(f, id);
    expect(await f.open()).toEqual({ [SENDER]: 'queued' });
    expect(await f.pairsToJudge()).toBe(1);
    const back = await f.claim(agent, SENDER);
    expect(await f.assignment(back)).toEqual([keyOf(TRIGGER)]);
    await f.submit(agent, back, [link(TRIGGER)]);
    expect(await f.open()).toEqual({});
  });

  it('queues nothing for a note while the link stands, and agents see the note afterwards', async () => {
    const f = await create('by-hand-noted');
    const agent = await f.agent();
    await f.submit(agent, await f.claim(agent, SENDER), [link(MESSAGE), link(TRIGGER)]);
    await f.submit(agent, await f.claim(agent, RECEIVER), []);
    const id = await linkedByHand(f);
    await f.note(TRIGGER, 'Nur bei Eilaufträgen.');
    expect(await f.open()).toEqual({});
    await takeBack(f, id);
    expect(await f.open()).toEqual({ [SENDER]: 'queued' });
    expect(await f.assignment(await f.claim(agent, SENDER))).toEqual([keyOf(TRIGGER)]);
  });

  it('is theirs, too, when a person holds what was accepted before any agent saw it', async () => {
    const f = await create('held-unseen');
    const agent = await f.agent();
    expect((await f.decide(MESSAGE, { verdict: 'accept' })).status).toBe('accepted');
    const c = await f.claim(agent, SENDER);
    expect(await f.assignment(c)).toEqual([keyOf(TRIGGER)]);
    await f.submit(agent, c, [link(TRIGGER)]);
    await f.submit(agent, await f.claim(agent, RECEIVER), []);
    // Rejected it stays settled; held it waits for an answer, and agents judge it.
    await f.decide(MESSAGE, { verdict: 'reject', reason: 'Nein.' });
    expect(await f.open()).toEqual({});
    await f.decide(MESSAGE, { verdict: 'hold', note: 'Klären.' });
    expect(await f.open()).toEqual({ [SENDER]: 'queued' });
    expect(await f.assignment(await f.claim(agent, SENDER))).toEqual([keyOf(MESSAGE)]);
  });

  it('queues nothing when an agent had judged it before', async () => {
    const f = await create('by-hand-judged');
    const agent = await f.agent();
    await f.judged(agent, [link(MESSAGE)], [TRIGGER]);
    const id = await linkedByHand(f);
    await json(
      await post(f.owner, `${f.base}/relations/${id}/decision`, {
        verdict: 'reject',
        reason: 'Doch nicht.',
      }),
    );
    expect(await f.open()).toEqual({});
  });
});
