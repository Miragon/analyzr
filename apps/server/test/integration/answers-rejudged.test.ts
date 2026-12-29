/**
 * Human notes have agents judge a pair again (M6 S5b, §4.5, owner decision
 * 17), against real PostgreSQL and over REST: a note on a relation outdates
 * exactly the agent judgements whose claim did not show it, queues their
 * origin models in the same transaction, and only that pair is judged again;
 * the same verdict is then a new judgement, no repetition, and nothing is
 * queued twice. Notes that arrive while an agent works, notes nobody has to
 * judge, answers to open questions as a sheet, revoked auto-acceptances and
 * the one-time step for notes written before S5b. The placement side is in
 * `placement-pipeline.test.ts`; claims without notes stay byte-identical
 * (`claim-golden.test.ts`).
 */
import type {
  AnswerSheetResult,
  AutoAcceptRevocationResult,
  ClaimedRelationsAnalysis,
  ClaimInput,
  DecisionResult,
  OpenQuestionPage,
  ProjectSummary,
  PutModelDryRunResult,
  Relation,
  RelationPage,
  SaveAutoAcceptRuleResult,
  SubmitAnalysisInput,
} from '@analyzr/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startTestApp, type TestApp } from '../support/app.ts';
import { createTestDatabase, type TestDatabase } from '../support/db.ts';
import { fakeBpmn, type FakeElement } from '../support/fake-analysis.ts';
import {
  asAgent,
  claim,
  item,
  post,
  submission,
  submit,
  type Caller,
} from '../support/pipeline.ts';

/**
 * `a/…` sorts before `b/…`: a queued partner with the earlier key judges a
 * shared pair. The rule tier proposes the message (the same event name), so
 * its relation exists before any agent judged it; the trigger's relation
 * lives on agents' proposals alone.
 */
const SENDER = 'a/sender';
const RECEIVER = 'b/receiver';
const MESSAGE = {
  type: 'message',
  from: `${SENDER}#Event_Sent`,
  to: `${RECEIVER}#Start_Received`,
} as const;
const TRIGGER = {
  type: 'trigger',
  from: `${SENDER}#End_Done`,
  to: `${RECEIVER}#Start_Manual`,
} as const;
type Pair = typeof MESSAGE | typeof TRIGGER;

const process = (id: string, name: string, elements: FakeElement[]) =>
  fakeBpmn({ processes: [{ id, name, elements }] });
const SENDER_XML = process('Process_Send', 'Versand', [
  { kind: 'msg_throw', id: 'Event_Sent', name: 'Ware versandt', ref: 'WareVersandt' },
  { kind: 'evt_end', id: 'End_Done', name: 'Auftrag erledigt' },
]);
const RECEIVER_XML = process('Process_Receive', 'Empfang', [
  {
    kind: 'msg_catch',
    id: 'Start_Received',
    name: 'Ware versandt',
    ref: 'WareVersandt',
    elementType: 'bpmn:StartEvent',
  },
  { kind: 'evt_start', id: 'Start_Manual', name: 'Auftrag erledigt' },
]);

let database: TestDatabase;
let t: TestApp;
const owner: Caller = (path, init) => t.asOwner(path, init);

beforeAll(async () => {
  database = await createTestDatabase();
  t = startTestApp(database);
});

afterAll(async () => {
  await database.drop();
});

const keyOf = (p: { type: string; from: string; to: string }) => `${p.type} ${p.from} ${p.to}`;
const noLink = (p: Pair, reason = 'no-evidence: nein') => ({ ...p, reason });
const link = (p: Pair, extra: Parameters<typeof item>[3] = {}) => item(p.type, p.from, p.to, extra);

async function json<T>(res: Response, status = 200): Promise<T> {
  const text = await res.text();
  expect(res.status, text.slice(0, 800)).toBe(status);
  return JSON.parse(text) as T;
}

/** A project with the sender and the receiver, both queued. */
class Fixture {
  readonly key: string;
  readonly base: string;
  constructor(key: string) {
    this.key = key;
    this.base = `/api/v1/projects/${key}`;
  }

  static async create(key: string, receiver = RECEIVER_XML): Promise<Fixture> {
    await t.createProject(key);
    expect((await t.putModel(key, SENDER, SENDER_XML)).status).toBe(201);
    expect((await t.putModel(key, RECEIVER, receiver)).status).toBe(201);
    return new Fixture(key);
  }

  async agent(): Promise<Caller> {
    const { secret } = await t.createToken(this.key, ['analyzr:read', 'analyzr:propose']);
    return asAgent(t, secret);
  }

  async claim(agent: Caller, modelKey: string): Promise<ClaimedRelationsAnalysis> {
    const [claimed] = await claim(agent, { projectId: this.key, modelKey });
    if (!claimed) throw new Error(`no task for ${modelKey}`);
    return claimed;
  }

  submit(
    agent: Caller,
    c: ClaimedRelationsAnalysis,
    relations: SubmitAnalysisInput['relations'],
    noLinks: ReturnType<typeof noLink>[] = [],
  ) {
    return submit(agent, c.taskId, submission(c, relations, { noLinks }));
  }

  async relation(pair: Pair): Promise<Relation | undefined> {
    const all: Relation[] = [];
    for (const query of ['', '&status=obsolete']) {
      all.push(
        ...(await json<RelationPage>(await owner(`${this.base}/relations?limit=200${query}`)))
          .items,
      );
    }
    return all.find((r) => r.type === pair.type && r.from === pair.from && r.to === pair.to);
  }

  async note(pair: Pair, text: string): Promise<void> {
    const relation = await this.relation(pair);
    if (!relation) throw new Error(`no relation ${keyOf(pair)}`);
    const res = await post(owner, `${this.base}/relations/${relation.id}/notes`, { text });
    expect(res.status, await res.clone().text()).toBe(201);
    const after = await this.relation(pair);
    // A note moves neither the status nor the version (a prepared bulk decision stays valid).
    expect([after?.status, after?.version]).toEqual([relation.status, relation.version]);
  }

  async decide(pair: Pair, body: Record<string, unknown>): Promise<Relation> {
    const relation = await this.relation(pair);
    return (
      await json<DecisionResult>(
        await post(owner, `${this.base}/relations/${relation?.id ?? ''}/decision`, body),
      )
    ).relation;
  }

  /** Open relations tasks by model: `queued`, `claimed`, `claimed requeue_after`. */
  async open(): Promise<Record<string, string>> {
    const { rows } = await database.db.execute(sql`
      SELECT m.key, t.state, t.requeue_after FROM analysis_task t
      JOIN model m ON m.id = t.model_id JOIN project p ON p.id = t.project_id
      WHERE p.key = ${this.key} AND t.state IN ('queued', 'claimed') ORDER BY m.key`);
    return Object.fromEntries(
      (rows as { key: string; state: string; requeue_after: boolean }[]).map((r) => [
        r.key,
        r.state + (r.requeue_after ? ' requeue_after' : ''),
      ]),
    );
  }

  /** The reasons of the tasks queued since the first two uploads, `model: reason`, in order. */
  async queuedBy(): Promise<string[]> {
    const { rows } = await database.db.execute(sql`
      SELECT e.subject_ref AS key, e.payload->>'reason' AS reason FROM event e
      JOIN project p ON p.id = e.project_id
      WHERE p.key = ${this.key} AND e.type = 'analysis.queued' ORDER BY e.seq OFFSET 2`);
    return (rows as { key: string; reason: string }[]).map((r) => `${r.key}: ${r.reason}`);
  }

  async assignment(c: ClaimedRelationsAnalysis): Promise<string[]> {
    const { rows } = await database.db.execute(
      sql`SELECT assignment FROM analysis_task WHERE id = ${c.taskId}`,
    );
    return (rows[0] as { assignment: Pair[] }).assignment.map(keyOf).sort();
  }

  async pairsToJudge(): Promise<number> {
    return (await json<ProjectSummary>(await owner(`${this.base}/summary`))).pairsToJudge;
  }

  /** The sender's analysis judges both pairs, the receiver's finds nothing left. */
  async judged(agent: Caller, relations: SubmitAnalysisInput['relations'], no: Pair[] = []) {
    const first = await this.claim(agent, SENDER);
    await this.submit(
      agent,
      first,
      relations,
      no.map((p) => noLink(p)),
    );
    const second = await this.claim(agent, RECEIVER);
    expect(await this.assignment(second)).toEqual([]);
    await this.submit(agent, second, []);
    expect(await this.open()).toEqual({});
    expect(await this.pairsToJudge()).toBe(0);
  }
}

/** The typed pairs of `judged`, link verdicts resolved through `relations`. */
const judgedOf = (input: ClaimInput): string[] =>
  (input.judged ?? [])
    .map((j) => {
      if (!('relation' in j)) return keyOf(j);
      const r = input.relations.find((x) => x.id === j.relation);
      if (!r) throw new Error(`judged relation ${j.relation} is not in relations`);
      return keyOf(r);
    })
    .sort();

const notesOf = (input: ClaimInput, pair: Pair): string[] | undefined =>
  input.relations.find((r) => keyOf(r) === keyOf(pair))?.notes?.map((n) => n.text);

describe('a note on a judged pair', () => {
  it('has exactly that pair judged again by its origin model; the same verdict settles it', async () => {
    const f = await Fixture.create('note-held');
    const agent = await f.agent();
    const verdict = link(MESSAGE, { question: 'Gilt das immer?' });
    await f.judged(agent, [verdict, link(TRIGGER)]);
    await f.decide(MESSAGE, {
      verdict: 'hold',
      note: 'Mit dem Fachbereich klären.',
      question: 'Gilt das immer?',
    });
    expect(await f.open()).toEqual({});

    await f.note(MESSAGE, 'Ja, immer.');
    expect(await f.open()).toEqual({ [SENDER]: 'queued' });
    expect(await f.queuedBy()).toEqual([`${SENDER}: human note`]);
    expect(await f.pairsToJudge()).toBe(1);

    const again = await f.claim(agent, SENDER);
    expect(await f.assignment(again)).toEqual([keyOf(MESSAGE)]);
    expect(judgedOf(again.input)).toEqual([keyOf(TRIGGER)]);
    expect(notesOf(again.input, MESSAGE)).toEqual(['Ja, immer.']);
    // Word for word the verdict from before the note: a judgement on the new basis.
    const result = await f.submit(agent, again, [verdict]);
    expect(result.items.map((i) => i.result)).toEqual(['applied']);
    expect(result).toMatchObject({ withdrawn: 0, uncovered: { count: 0 } });
    // The hold stays, nothing is queued again, and both sides find every pair judged.
    expect((await f.relation(MESSAGE))?.status).toBe('held');
    expect(await f.open()).toEqual({});
    expect(await f.pairsToJudge()).toBe(0);
    await json(await post(owner, `${f.base}/analyses/requeue`, { modelKeys: [SENDER, RECEIVER] }));
    for (const key of [SENDER, RECEIVER]) {
      const c = await f.claim(agent, key);
      expect(judgedOf(c.input)).toEqual([keyOf(MESSAGE), keyOf(TRIGGER)].sort());
      expect(await f.assignment(c)).toEqual([]);
      // Without a newer note the same verdict is a repetition, as before.
      const repeat = await f.submit(agent, c, [verdict]);
      expect(repeat.items.map((i) => i.result)).toEqual(['duplicate']);
    }
    expect(await f.open()).toEqual({});
  });

  it('counts for a no-link, too: it stays visible as an objection until the pair is judged again', async () => {
    const f = await Fixture.create('note-no-link');
    const agent = await f.agent();
    await f.judged(agent, [link(MESSAGE)], [TRIGGER]);
    await f.decide(MESSAGE, {
      verdict: 'hold',
      note: 'Mit dem Fachbereich klären.',
      question: 'Gilt das immer?',
    });
    // The same token changes its mind: the held relation keeps only a no-link.
    await json(await post(owner, `${f.base}/analyses/requeue`, { modelKeys: [SENDER] }));
    const changed = await f.claim(agent, SENDER);
    expect(await f.submit(agent, changed, [], [noLink(MESSAGE)])).toMatchObject({ withdrawn: 1 });

    await f.note(MESSAGE, 'Doch, seit 2024.');
    expect(await f.open()).toEqual({ [SENDER]: 'queued' });
    const [objection] = (await f.relation(MESSAGE))?.noLinks ?? [];
    expect(objection).toMatchObject({ origin: SENDER });

    const again = await f.claim(agent, SENDER);
    expect(await f.assignment(again)).toEqual([keyOf(MESSAGE)]);
    const result = await f.submit(agent, again, [], [noLink(MESSAGE)]);
    expect(result.noLinks?.items.map((i) => i.result)).toEqual(['stored']);
    expect(result.withdrawnNoLinks).toBe(1);
    const now = (await f.relation(MESSAGE))?.noLinks ?? [];
    expect(now).toHaveLength(1);
    expect(now[0]?.id).not.toBe(objection?.id);
    expect(await f.open()).toEqual({});
  });

  it('queues every origin of a disagreement', async () => {
    const f = await Fixture.create('note-two-origins');
    const a = await f.agent();
    const b = await f.agent();
    await f.submit(a, await f.claim(a, SENDER), [link(MESSAGE)], [noLink(TRIGGER)]);
    await f.submit(b, await f.claim(b, RECEIVER), [], [noLink(MESSAGE)]);
    expect(await f.open()).toEqual({});
    await f.note(MESSAGE, 'Bitte noch einmal ansehen.');
    expect(await f.open()).toEqual({ [SENDER]: 'queued', [RECEIVER]: 'queued' });
    // Judged by the first of them, the pair is nobody's any more: no second verdict is asked for.
    await f.submit(a, await f.claim(a, SENDER), [link(MESSAGE)]);
    const second = await f.claim(b, RECEIVER);
    expect(await f.assignment(second)).toEqual([]);
    await f.submit(b, second, []);
    expect(await f.open()).toEqual({});
  });

  it('withdraws what the note outdated when another model’s analysis judges the pair', async () => {
    const f = await Fixture.create('note-partner');
    const a = await f.agent();
    const b = await f.agent();
    // The receiver's analysis is the origin: the sender's left the pair out.
    await f.submit(a, await f.claim(a, SENDER), [], [noLink(MESSAGE)]);
    await f.submit(a, await f.claim(a, RECEIVER), [link(TRIGGER)]);
    await f.note(TRIGGER, 'Nein, das startet jemand von Hand.');
    expect(await f.open()).toEqual({ [RECEIVER]: 'queued' });
    await json(await post(owner, `${f.base}/analyses/requeue`, { modelKeys: [SENDER] }));
    const partner = await f.claim(b, SENDER);
    expect(await f.assignment(partner)).toEqual([keyOf(TRIGGER)]);
    const result = await f.submit(b, partner, [], [noLink(TRIGGER)]);
    // Else the origin, which finds the pair judged, would never take its outdated proposal back.
    expect(result.withdrawn).toBe(1);
    expect((await f.relation(TRIGGER))?.status).toBe('obsolete');
    const origin = await f.claim(a, RECEIVER);
    expect(judgedOf(origin.input)).toContain(keyOf(TRIGGER));
    expect(await f.assignment(origin)).toEqual([]);
  });

  it('withdraws another agent’s no-link that missed the note, but only by a verdict', async () => {
    const f = await Fixture.create('note-no-link-other');
    const [a, b] = [await f.agent(), await f.agent()];
    await f.judged(a, [link(TRIGGER)], [MESSAGE]);
    await f.note(MESSAGE, 'Doch, seit 2024.');
    expect(await f.submit(b, await f.claim(b, SENDER), [])).toMatchObject({ withdrawnNoLinks: 0 });
    await json(await post(owner, `${f.base}/analyses/requeue`, { modelKeys: [SENDER] }));
    const result = await f.submit(b, await f.claim(b, SENDER), [link(MESSAGE)]);
    expect(result).toMatchObject({ withdrawnNoLinks: 1 });
    expect(await f.pairsToJudge()).toBe(0);
  });

  it('queues again for a second note when the agent left the pair out after the first', async () => {
    const f = await Fixture.create('note-twice');
    const agent = await f.agent();
    await f.judged(agent, [link(MESSAGE)], [TRIGGER]);
    await f.note(MESSAGE, 'Vielleicht.');
    const result = await f.submit(agent, await f.claim(agent, SENDER), []);
    expect(result.uncovered).toEqual({ count: 1, pairs: [MESSAGE] });
    // As for any uncovered pair, nothing is queued by itself; the next note does.
    expect(await f.open()).toEqual({});
    await f.note(MESSAGE, 'Ja, sicher.');
    await f.note(MESSAGE, 'Seit 2024.');
    expect(await f.open()).toEqual({ [SENDER]: 'queued' });
    const again = await f.claim(agent, SENDER);
    expect(notesOf(again.input, MESSAGE)).toEqual(['Vielleicht.', 'Ja, sicher.', 'Seit 2024.']);
  });
});

describe('a note while an agent works', () => {
  it('gives the origin’s claimed task a follow-up', async () => {
    const f = await Fixture.create('lease-origin');
    const agent = await f.agent();
    await f.judged(agent, [link(MESSAGE)], [TRIGGER]);
    await json(await post(owner, `${f.base}/analyses/requeue`, { modelKeys: [SENDER] }));
    const running = await f.claim(agent, SENDER);
    await f.note(MESSAGE, 'Ja, immer.');
    expect(await f.open()).toEqual({ [SENDER]: 'claimed requeue_after' });
    await f.submit(agent, running, []);
    expect(await f.open()).toEqual({ [SENDER]: 'queued' });
    expect(await f.assignment(await f.claim(agent, SENDER))).toEqual([keyOf(MESSAGE)]);
  });

  it('has a pair judged for the first time without the note judged once more, then rests', async () => {
    const f = await Fixture.create('lease-first');
    const agent = await f.agent();
    const running = await f.claim(agent, SENDER);
    expect(await f.assignment(running)).toContain(keyOf(MESSAGE));
    await f.note(MESSAGE, 'Ja, immer.');
    // No judgement yet, so no origin to queue: the submission notices.
    expect(await f.open()).toEqual({ [SENDER]: 'claimed', [RECEIVER]: 'queued' });
    await f.submit(agent, running, [link(MESSAGE)], [noLink(TRIGGER)]);
    expect(await f.queuedBy()).toEqual([`${SENDER}: human note`]);
    const again = await f.claim(agent, SENDER);
    expect(await f.assignment(again)).toEqual([keyOf(MESSAGE)]);
    expect(notesOf(again.input, MESSAGE)).toEqual(['Ja, immer.']);
    await f.submit(agent, again, [link(MESSAGE)]);
    expect(await f.open()).toEqual({ [RECEIVER]: 'queued' });
  });

  it('has a first no-link without the note judged once more, too', async () => {
    const f = await Fixture.create('lease-first-no-link');
    const agent = await f.agent();
    const running = await f.claim(agent, SENDER);
    await f.note(MESSAGE, 'Ja, immer.');
    await f.submit(agent, running, [], [noLink(MESSAGE), noLink(TRIGGER)]);
    expect(await f.queuedBy()).toEqual([`${SENDER}: human note`]);
    expect(await f.assignment(await f.claim(agent, SENDER))).toEqual([keyOf(MESSAGE)]);
  });

  it('counts the same verdict without the note as a repetition, and queues only the origin', async () => {
    const f = await Fixture.create('lease-repeated');
    const agent = await f.agent();
    await f.judged(agent, [link(MESSAGE)], [TRIGGER]);
    const both = { modelKeys: [SENDER, RECEIVER] };
    await json(await post(owner, `${f.base}/analyses/requeue`, both));
    const [running, partner] = [await f.claim(agent, SENDER), await f.claim(agent, RECEIVER)];
    await f.note(MESSAGE, 'Ja, immer.');
    const repeated = await f.submit(agent, running, [link(MESSAGE)]);
    expect(repeated.items.map((i) => i.result)).toEqual(['duplicate']);
    // The receiver's analysis judged nothing: the noted pair is not its business.
    await f.submit(agent, partner, []);
    expect(await f.queuedBy()).toEqual([
      `${SENDER}: requeue`,
      `${RECEIVER}: requeue`,
      `${SENDER}: human note`,
    ]);
  });

  it('gives a pair whose judgement was outdated anyway its follow-up from the submission', async () => {
    const f = await Fixture.create('lease-stale');
    const agent = await f.agent();
    await f.judged(agent, [link(TRIGGER)], [MESSAGE]);
    const changed = SENDER_XML.replace('Versand', 'Warenausgang');
    expect((await t.putModel(f.key, SENDER, changed)).status).toBe(200);
    const running = await f.claim(agent, SENDER);
    await f.note(TRIGGER, 'Doch, das gehört zusammen.');
    // The new head already had the pair judged again: the note itself asks for nothing.
    expect(await f.open()).toEqual({ [SENDER]: 'claimed' });
    // The agent leaves the pair out, not knowing the note: once more, with it.
    await f.submit(agent, running, [], [noLink(MESSAGE)]);
    expect((await f.relation(TRIGGER))?.status).toBe('proposed');
    expect((await f.queuedBy()).at(-1)).toBe(`${SENDER}: human note`);
    const again = await f.claim(agent, SENDER);
    expect(notesOf(again.input, TRIGGER)).toEqual(['Doch, das gehört zusammen.']);
    // Left out again, now knowing it: that is the agent's answer, no further round.
    await f.submit(agent, again, []);
    expect(await f.open()).toEqual({});
  });

  it('needs no follow-up when another model’s analysis denied the pair with the note meanwhile', async () => {
    const f = await Fixture.create('lease-partner-no-link');
    const [a, b] = [await f.agent(), await f.agent()];
    const running = await f.claim(a, SENDER);
    await f.note(MESSAGE, 'Nein, das war früher so.');
    const partner = await f.claim(b, RECEIVER);
    expect(await f.assignment(partner)).toEqual([keyOf(MESSAGE)]);
    await f.submit(b, partner, [], [noLink(MESSAGE)]);
    await f.submit(a, running, [link(MESSAGE)], [noLink(TRIGGER)]);
    expect(await f.open()).toEqual({});
  });

  it('lets another model’s claim take the pair instead of leaving it to the claim that missed the note', async () => {
    const f = await Fixture.create('lease-partner');
    const a = await f.agent();
    const b = await f.agent();
    const running = await f.claim(a, SENDER);
    expect(await f.assignment(running)).toEqual([keyOf(MESSAGE), keyOf(TRIGGER)].sort());
    expect(await f.pairsToJudge()).toBe(0);
    await f.note(MESSAGE, 'Ja, immer.');
    // The summary counts what the claims then name.
    expect(await f.pairsToJudge()).toBe(1);
    const partner = await f.claim(b, RECEIVER);
    expect(await f.assignment(partner)).toEqual([keyOf(MESSAGE)]);
    expect(partner.input.skip).toEqual([{ ...TRIGGER, model: SENDER, reason: 'claimed' }]);
    await f.submit(b, partner, [link(MESSAGE)]);
    // The pair has a judgement that knows the note: the late one needs no follow-up.
    await f.submit(a, running, [link(MESSAGE)], [noLink(TRIGGER)]);
    expect(await f.open()).toEqual({});
  });

  it('keeps a relation whose note the verdict missed: the follow-up decides with the note', async () => {
    const f = await Fixture.create('lease-no-link');
    const agent = await f.agent();
    await f.judged(agent, [link(TRIGGER)], [MESSAGE]);
    await json(await post(owner, `${f.base}/analyses/requeue`, { modelKeys: [SENDER] }));
    const running = await f.claim(agent, SENDER);
    await f.note(TRIGGER, 'Doch, das gehört zusammen.');
    // Without the note the agent changes its mind. Taking its proposal back would drop the
    // relation, and the human's note with it, from every list.
    expect(await f.submit(agent, running, [], [noLink(TRIGGER)])).toMatchObject({ withdrawn: 0 });
    expect((await f.relation(TRIGGER))?.status).toBe('proposed');
    const again = await f.claim(agent, SENDER);
    expect(await f.assignment(again)).toEqual([keyOf(TRIGGER)]);
    expect(notesOf(again.input, TRIGGER)).toEqual(['Doch, das gehört zusammen.']);
    // With it, the same no-link counts: proposal and earlier no-link go.
    const result = await f.submit(agent, again, [], [noLink(TRIGGER)]);
    expect(result).toMatchObject({ withdrawn: 1, withdrawnNoLinks: 1 });
    expect((await f.relation(TRIGGER))?.status).toBe('obsolete');
    expect(await f.open()).toEqual({});
  });
});

describe('a note on a relation that could leave the list', () => {
  /** The receiver with another fact: every judgement on it is stale. */
  const RECEIVER_CHANGED = RECEIVER_XML.replace('Empfang', 'Wareneingang');

  it('keeps it until the pair is judged with the note, also when the partner submits first', async () => {
    const f = await Fixture.create('partner-first');
    const agent = await f.agent();
    await f.judged(agent, [link(TRIGGER)], [MESSAGE]);
    await f.note(TRIGGER, 'Doch, das gehört zusammen.');
    expect((await t.putModel(f.key, RECEIVER, RECEIVER_CHANGED)).status).toBe(200);
    expect(await f.open()).toEqual({ [SENDER]: 'queued', [RECEIVER]: 'queued' });
    // The receiver leaves both pairs to the sender's queued task. Its submission withdraws the
    // outdated no-link, but not the proposal: obsolete, its note would reach no claim.
    const partner = await f.claim(agent, RECEIVER);
    expect(partner.input.skip?.map(keyOf).sort()).toEqual([keyOf(MESSAGE), keyOf(TRIGGER)]);
    const left = await f.submit(agent, partner, []);
    expect(left).toMatchObject({ withdrawn: 0, withdrawnNoLinks: 1 });
    expect((await f.relation(TRIGGER))?.status).toBe('proposed');
    expect(await f.open()).toEqual({ [SENDER]: 'queued' });
    // Whoever judges the pair with the note settles it, the other agent's old proposal included.
    const other = await f.agent();
    const origin = await f.claim(other, SENDER);
    expect(await f.assignment(origin)).toEqual([keyOf(MESSAGE), keyOf(TRIGGER)]);
    expect(notesOf(origin.input, TRIGGER)).toEqual(['Doch, das gehört zusammen.']);
    const result = await f.submit(other, origin, [link(MESSAGE)], [noLink(TRIGGER)]);
    expect(result.withdrawn).toBe(1);
    expect((await f.relation(TRIGGER))?.status).toBe('obsolete');
    expect(await f.open()).toEqual({});
  });

  it('keeps a link only an agent found, whose pair no other claim would be assigned', async () => {
    // Other names: the pair is only `compatible`, assigned as long as its relation lives.
    const other = RECEIVER_XML.replace('Auftrag erledigt', 'Fahrer ruft an');
    const f = await Fixture.create('partner-first-compatible', other);
    const agent = await f.agent();
    await f.judged(agent, [link(TRIGGER)], [MESSAGE]);
    await f.note(TRIGGER, 'Ja, der Fahrer ruft an.');
    const changed = other.replace('Empfang', 'Wareneingang');
    expect((await t.putModel(f.key, RECEIVER, changed)).status).toBe(200);
    await f.submit(agent, await f.claim(agent, RECEIVER), []);
    const origin = await f.claim(agent, SENDER);
    expect(await f.assignment(origin)).toContain(keyOf(TRIGGER));
    expect(notesOf(origin.input, TRIGGER)).toEqual(['Ja, der Fahrer ruft an.']);
    await f.submit(agent, origin, [link(MESSAGE), link(TRIGGER)]);
    expect((await f.relation(TRIGGER))?.status).toBe('proposed');
    expect(await f.open()).toEqual({});
    expect(await f.pairsToJudge()).toBe(0);
  });

  it('withdraws a kept proposal once another agent judges the pair, whatever side it was stale on', async () => {
    const f = await Fixture.create('kept-then-judged');
    const [a, b] = [await f.agent(), await f.agent()];
    await f.judged(a, [link(TRIGGER)], [MESSAGE]);
    await f.note(TRIGGER, 'Doch, das gehört zusammen.');
    await f.submit(a, await f.claim(a, SENDER), [link(TRIGGER)]);
    // a's proposal knows the note; only the receiver's side becomes stale.
    expect((await t.putModel(f.key, RECEIVER, RECEIVER_CHANGED)).status).toBe(200);
    await json(await post(owner, `${f.base}/analyses/requeue`, { modelKeys: [SENDER] }));
    expect(await f.submit(b, await f.claim(b, RECEIVER), [])).toMatchObject({ withdrawn: 0 });
    const next = await f.claim(b, SENDER);
    expect(notesOf(next.input, TRIGGER)).toEqual(['Doch, das gehört zusammen.']);
    const result = await f.submit(b, next, [link(MESSAGE)], [noLink(TRIGGER)]);
    expect(result).toMatchObject({ withdrawn: 1 });
    expect((await f.relation(TRIGGER))?.status).toBe('obsolete');
  });

  it('withdraws it, too, when the partner changed while the other agent judged', async () => {
    const f = await Fixture.create('kept-partner-changed');
    const [a, b] = [await f.agent(), await f.agent()];
    await f.judged(a, [link(TRIGGER)], [MESSAGE]);
    await f.note(TRIGGER, 'Doch, das gehört zusammen.');
    await f.submit(a, await f.claim(a, SENDER), [link(TRIGGER)]);
    const changed = SENDER_XML.replace('Versand', 'Warenausgang');
    expect((await t.putModel(f.key, SENDER, changed)).status).toBe(200);
    const running = await f.claim(b, SENDER);
    expect((await t.putModel(f.key, RECEIVER, RECEIVER_CHANGED)).status).toBe(200);
    // b's verdict is outdated on the receiver's side, but it replaces a's all the same.
    const result = await f.submit(b, running, [link(MESSAGE), link(TRIGGER)]);
    expect(result).toMatchObject({ withdrawn: 1 });
    expect((await f.relation(TRIGGER))?.status).toBe('proposed');
  });

  it('lets a relation go whose element is gone: no agent is assigned it any more', async () => {
    const f = await Fixture.create('element-gone');
    const agent = await f.agent();
    await f.judged(agent, [link(TRIGGER)], [MESSAGE]);
    await f.note(TRIGGER, 'Doch, das gehört zusammen.');
    const without = process('Process_Send', 'Versand', [
      { kind: 'msg_throw', id: 'Event_Sent', name: 'Ware versandt', ref: 'WareVersandt' },
    ]);
    expect((await t.putModel(f.key, SENDER, without)).status).toBe(200);
    const next = await f.claim(agent, SENDER);
    expect(await f.assignment(next)).toEqual([keyOf(MESSAGE)]);
    expect(await f.submit(agent, next, [], [noLink(MESSAGE)])).toMatchObject({ withdrawn: 1 });
    expect((await f.relation(TRIGGER))?.status).toBe('obsolete');
    expect(await f.open()).toEqual({});
  });

  it('has a relation that came back judged once more: the claim before it did not list it', async () => {
    const f = await Fixture.create('came-back');
    const agent = await f.agent();
    await f.judged(agent, [link(TRIGGER)], [MESSAGE]);
    await f.note(TRIGGER, 'Nein, das startet jemand von Hand.');
    const { id } = (await f.relation(TRIGGER)) ?? { id: '' };
    const gone = await agent(`${f.base}/relations/${id}/proposal`, { method: 'DELETE' });
    expect(gone.status, await gone.clone().text()).toBe(200);
    expect((await f.relation(TRIGGER))?.status).toBe('obsolete');
    const blind = await f.claim(agent, SENDER);
    expect(await f.assignment(blind)).toEqual([keyOf(TRIGGER)]);
    expect(blind.input.relations.map(keyOf)).toEqual([keyOf(MESSAGE)]);
    await f.submit(agent, blind, [link(TRIGGER)]);
    // Newer than the note, but made without it.
    expect((await f.queuedBy()).at(-1)).toBe(`${SENDER}: human note`);
    const again = await f.claim(agent, SENDER);
    expect(await f.assignment(again)).toEqual([keyOf(TRIGGER)]);
    expect(notesOf(again.input, TRIGGER)).toEqual(['Nein, das startet jemand von Hand.']);
    await f.submit(agent, again, [link(TRIGGER)]);
    await f.submit(agent, await f.claim(agent, RECEIVER), []);
    expect(await f.open()).toEqual({});
    expect(await f.pairsToJudge()).toBe(0);
  });

  it('has a pair judged with it that was noted while accepted and is held again', async () => {
    const f = await Fixture.create('held-again');
    const agent = await f.agent();
    await f.judged(agent, [link(TRIGGER)], [MESSAGE]);
    await f.decide(TRIGGER, { verdict: 'accept' });
    await f.note(TRIGGER, 'Laut Fachbereich nur in Ausnahmen.');
    expect(await f.open()).toEqual({});
    await f.decide(TRIGGER, { verdict: 'hold', note: 'Wann genau?' });
    expect(await f.open()).toEqual({ [SENDER]: 'queued' });
    expect(await f.pairsToJudge()).toBe(1);
    // Holding what a claim already showed needs no further judgement.
    await f.submit(agent, await f.claim(agent, SENDER), [link(TRIGGER)]);
    await f.decide(TRIGGER, { verdict: 'accept' });
    await f.decide(TRIGGER, { verdict: 'hold', note: 'Moment.' });
    expect(await f.open()).toEqual({});
  });

  it('queues no second judgement when an open pair is held while an agent has the note', async () => {
    const f = await Fixture.create('held-while-claimed');
    const agent = await f.agent();
    await f.judged(agent, [link(TRIGGER), link(MESSAGE)]);
    await f.note(TRIGGER, 'Laut Fachbereich nur in Ausnahmen.');
    const running = await f.claim(agent, SENDER);
    await f.decide(TRIGGER, { verdict: 'hold', note: 'Wann genau?' });
    const items = [];
    for (const pair of [TRIGGER, MESSAGE]) {
      const r = await f.relation(pair);
      items.push({ id: r?.id, version: r?.version });
    }
    const body = { verdict: 'hold', note: 'Alle später.', items, expectedCount: 2 };
    await json(await post(owner, `${f.base}/decisions`, body));
    expect(await f.open()).toEqual({ [SENDER]: 'claimed' });
    await f.submit(agent, running, [link(TRIGGER)]);
    expect(await f.open()).toEqual({});
  });

  it('does so for many at once', async () => {
    const f = await Fixture.create('held-again-bulk');
    const agent = await f.agent();
    await f.judged(agent, [link(TRIGGER), link(MESSAGE)]);
    await f.decide(TRIGGER, { verdict: 'accept' });
    await f.note(TRIGGER, 'Laut Fachbereich nur in Ausnahmen.');
    const items = [];
    for (const pair of [TRIGGER, MESSAGE]) {
      const r = await f.relation(pair);
      items.push({ id: r?.id, version: r?.version });
    }
    const body = { verdict: 'hold', note: 'Wann genau?', items, expectedCount: 2 };
    await json(await post(owner, `${f.base}/decisions`, body));
    expect(await f.queuedBy()).toEqual([`${SENDER}: human note`]);
    const again = await f.claim(agent, SENDER);
    expect(await f.assignment(again)).toEqual([keyOf(TRIGGER)]);
  });
});

describe('a note that queues nothing', () => {
  it('is one on a settled or a never judged pair', async () => {
    const f = await Fixture.create('note-nothing');
    const agent = await f.agent();
    await f.submit(agent, await f.claim(agent, SENDER), [link(TRIGGER)]);
    await f.submit(agent, await f.claim(agent, RECEIVER), []);
    // Only the rule tier proposed it, both analyses left it out: no judgement to outdate.
    await f.note(MESSAGE, 'Unklar.');
    // Accepted, then rejected: a decision settles the pair.
    await f.decide(TRIGGER, { verdict: 'accept' });
    await f.note(TRIGGER, 'Passt.');
    await f.decide(TRIGGER, { verdict: 'reject', reason: 'Doch nicht.' });
    await f.note(TRIGGER, 'Siehe Begründung.');
    expect(await f.open()).toEqual({});
    expect(await f.queuedBy()).toEqual([]);
  });

  it('is one on an obsolete relation, which no claim shows', async () => {
    const f = await Fixture.create('note-obsolete');
    const agent = await f.agent();
    await f.judged(agent, [link(TRIGGER)], [MESSAGE]);
    await json(await post(owner, `${f.base}/analyses/requeue`, { modelKeys: [SENDER] }));
    await f.submit(agent, await f.claim(agent, SENDER), [], [noLink(TRIGGER)]);
    expect((await f.relation(TRIGGER))?.status).toBe('obsolete');
    await f.note(TRIGGER, 'Schade.');
    expect(await f.open()).toEqual({});
    expect(await f.pairsToJudge()).toBe(0);
  });
});

describe('what counts the noted pair', () => {
  const dryPut = async (f: Fixture, xml: string) => {
    const path = `${f.base}/models/by-key/${encodeURIComponent(RECEIVER)}?dryRun=true`;
    const headers = { 'content-type': 'application/xml' };
    const res = await owner(path, { method: 'PUT', headers, body: xml });
    const { relationsTasks } = (await json<PutModelDryRunResult>(res)).impact;
    return { pairs: relationsTasks.pairs, rejudged: relationsTasks.rejudged.items.map(keyOf) };
  };

  it('is a dry run: what waits for a judgement anyway is not lost by the upload', async () => {
    const f = await Fixture.create('dry-run-noted');
    const agent = await f.agent();
    await f.judged(agent, [link(TRIGGER)], [MESSAGE]);
    const changed = RECEIVER_XML.replace('Empfang', 'Wareneingang');
    const both = [keyOf(MESSAGE), keyOf(TRIGGER)];
    expect(await dryPut(f, changed)).toEqual({ pairs: 2, rejudged: both });
    await f.note(TRIGGER, 'Doch, das gehört zusammen.');
    await f.note(MESSAGE, 'Nein.');
    expect(await dryPut(f, changed)).toEqual({ pairs: 2, rejudged: [] });
    // Judged with the notes, link and no-link count again.
    await f.submit(agent, await f.claim(agent, SENDER), [link(TRIGGER)], [noLink(MESSAGE)]);
    expect(await dryPut(f, changed)).toEqual({ pairs: 2, rejudged: both });
    // Uploaded, then noted: going back makes the judgements current on the facts, not the noted one.
    expect((await t.putModel(f.key, RECEIVER, changed)).status).toBe(200);
    expect(await dryPut(f, RECEIVER_XML)).toEqual({ pairs: 0, rejudged: [] });
    await f.note(TRIGGER, 'Ganz sicher.');
    expect(await dryPut(f, RECEIVER_XML)).toEqual({ pairs: 1, rejudged: [] });
  });

  it('are not the open questions: it was judged and waits for its next judgement', async () => {
    const f = await Fixture.create('questions-noted');
    const agent = await f.agent();
    const first = await f.claim(agent, SENDER);
    // The pair left out here is judged by the receiver's analysis.
    await f.submit(agent, first, [link(TRIGGER)]);
    const unjudged = async () =>
      (
        await json<OpenQuestionPage>(await owner(`${f.base}/open-questions?limit=200`))
      ).items.filter((q) => q.kind === 'unjudged').length;
    expect(await unjudged()).toBe(1);
    await f.submit(agent, await f.claim(agent, RECEIVER), [link(MESSAGE)]);
    expect(await unjudged()).toBe(0);
    await f.note(MESSAGE, 'Ja, immer.');
    expect(await f.pairsToJudge()).toBe(1);
    expect(await unjudged()).toBe(0);
  });
});

describe('answers to open questions', () => {
  it('queue as notes do, once per sheet, and a dry run queues nothing', async () => {
    const f = await Fixture.create('sheet');
    const agent = await f.agent();
    await f.judged(agent, [
      link(MESSAGE, { question: 'Gilt das immer?' }),
      link(TRIGGER, { question: 'Startet das von selbst?' }),
    ]);
    const { items } = await json<OpenQuestionPage>(
      await owner(`${f.base}/open-questions?kind=agent-question`),
    );
    const rows = items.map((q) => ({ id: q.id, text: `Ja (${q.subjectLabel}).`, kind: '' }));
    expect(rows).toHaveLength(2);
    const preview = await json<AnswerSheetResult>(
      await post(owner, `${f.base}/open-questions/answers?dryRun=true`, { rows }),
    );
    expect(preview.dryRun).toBe(true);
    expect(await f.open()).toEqual({});
    await json(await post(owner, `${f.base}/open-questions/answers`, { rows }));
    expect(await f.queuedBy()).toEqual([`${SENDER}: human note`]);
    // The questions stay on the list until an agent or a human settles them.
    const after = await json<OpenQuestionPage>(
      await owner(`${f.base}/open-questions?kind=agent-question`),
    );
    expect(after.items.map((q) => q.id).sort()).toEqual(rows.map((r) => r.id).sort());
    expect(await f.assignment(await f.claim(agent, SENDER))).toEqual(
      [keyOf(MESSAGE), keyOf(TRIGGER)].sort(),
    );
  });

  it('queue for a single answer in the same transaction', async () => {
    const f = await Fixture.create('single-answer');
    const agent = await f.agent();
    await f.judged(agent, [link(MESSAGE, { question: 'Gilt das immer?' })], [TRIGGER]);
    const { items } = await json<OpenQuestionPage>(
      await owner(`${f.base}/open-questions?kind=agent-question`),
    );
    const path = `${f.base}/open-questions/${items[0]?.id ?? ''}/answers`;
    await json(await post(owner, path, { text: 'Ja.' }), 201);
    expect(await f.open()).toEqual({ [SENDER]: 'queued' });
    const again = await f.claim(agent, SENDER);
    await f.submit(agent, again, [link(MESSAGE)]);
    // The identical answer once more is no new note, so nothing is asked again.
    expect(await f.open()).toEqual({});
  });
});

describe('an auto-acceptance and its revocation', () => {
  const RULE = {
    name: 'Sichere Vorschläge',
    kind: 'relation',
    tier: 'key',
    minConfidence: 0.9,
    enabled: true,
  };

  it('keeps the proposal it rests on when an agent repeats it after a note: that records nothing', async () => {
    const f = await Fixture.create('auto-repeated');
    const agent = await f.agent();
    await json(await post(owner, `${f.base}/auto-accept-rules`, RULE), 201);
    const sure = link(MESSAGE, { confidence: 0.95 });
    await f.judged(agent, [sure], [TRIGGER]);
    await f.note(MESSAGE, 'Nur bei Paketversand.');
    await json(await post(owner, `${f.base}/analyses/requeue`, { modelKeys: [SENDER] }));
    const result = await f.submit(agent, await f.claim(agent, SENDER), [sure]);
    expect(result.items.map((i) => i.result)).toEqual(['suppressed']);
    expect(result).toMatchObject({ withdrawn: 0, withdrawnNoLinks: 0 });
    expect((await f.relation(MESSAGE))?.status).toBe('accepted');
  });

  it('has the pair judged again when a human noted it meanwhile', async () => {
    const f = await Fixture.create('revoked');
    const agent = await f.agent();
    await json<SaveAutoAcceptRuleResult>(
      await post(owner, `${f.base}/auto-accept-rules`, RULE),
      201,
    );
    await f.judged(agent, [link(MESSAGE, { confidence: 0.95 })], [TRIGGER]);
    expect((await f.relation(MESSAGE))?.status).toBe('accepted');
    await f.note(MESSAGE, 'Nur bei Paketversand.');
    expect(await f.open()).toEqual({});
    const selection = { ids: [(await f.relation(MESSAGE))?.id] };
    const dry = await json<AutoAcceptRevocationResult>(
      await post(owner, `${f.base}/auto-accept-revocations?dryRun=true`, selection),
    );
    await json(
      await post(owner, `${f.base}/auto-accept-revocations`, {
        ...selection,
        expectedCount: dry.count,
      }),
    );
    expect((await f.relation(MESSAGE))?.status).toBe('proposed');
    expect(await f.open()).toEqual({ [SENDER]: 'queued' });
  });
});

describe('the one-time step for notes written before S5b', () => {
  /** A note on a judged pair as a server before S5b stored it: without a task. */
  const noteFromBefore = async (f: Fixture) => {
    await f.judged(await f.agent(), [link(MESSAGE)], [TRIGGER]);
    await f.note(MESSAGE, 'Von früher.');
    await database.db.execute(sql`
      UPDATE analysis_task SET state = 'cancelled' WHERE state = 'queued'
        AND project_id = (SELECT id FROM project WHERE key = ${f.key})`);
  };

  it('queues the origin models once, whatever is on the list, and never at a later start', async () => {
    const f = await Fixture.create('before-s5b');
    const quiet = await Fixture.create('before-s5b-quiet');
    await noteFromBefore(f);
    await quiet.judged(await quiet.agent(), [link(MESSAGE)], [TRIGGER]);
    expect(await t.useCases.requeueNotedPairs()).toEqual({ done: 0, failed: [] });
    expect(await f.open()).toEqual({});
    await database.db.execute(sql`
      INSERT INTO pending_start_step (project_id, step)
      SELECT id, 'requeue-noted-pairs' FROM project WHERE key IN (${f.key}, ${quiet.key})`);
    expect(await t.useCases.requeueNotedPairs()).toEqual({ done: 2, failed: [] });
    expect(await f.open()).toEqual({ [SENDER]: 'queued' });
    expect((await f.queuedBy()).at(-1)).toBe(`${SENDER}: server start`);
    expect(await quiet.open()).toEqual({});
    expect(await t.useCases.requeueNotedPairs()).toEqual({ done: 0, failed: [] });
  });

  it('keeps a failing project on the list, for the next start, and does the others', async () => {
    const broken = await Fixture.create('before-s5b-broken');
    const next = await Fixture.create('before-s5b-next');
    await noteFromBefore(broken);
    await noteFromBefore(next);
    const ids = await database.db.execute<{ id: string; key: string }>(sql`
      SELECT id, key FROM project WHERE key IN (${broken.key}, ${next.key})`);
    const brokenId = ids.rows.find((r) => r.key === broken.key)?.id ?? '';
    await database.db.execute(
      sql.raw(`
        INSERT INTO pending_start_step (project_id, step)
          SELECT id, 'requeue-noted-pairs' FROM project
          WHERE key IN ('${broken.key}', '${next.key}');
        CREATE FUNCTION test_break_step() RETURNS trigger LANGUAGE plpgsql AS
          $$ BEGIN RAISE EXCEPTION 'broken'; END $$;
        CREATE TRIGGER test_break_step BEFORE INSERT ON analysis_task FOR EACH ROW
          WHEN (NEW.project_id = '${brokenId}') EXECUTE FUNCTION test_break_step();`),
    );
    try {
      expect(brokenId < (ids.rows.find((r) => r.key === next.key)?.id ?? '')).toBe(true);
      expect(await t.useCases.requeueNotedPairs()).toMatchObject({
        done: 1,
        failed: [{ projectId: brokenId }],
      });
    } finally {
      await database.db.execute(sql`DROP FUNCTION test_break_step CASCADE`);
    }
    expect(await next.open()).toEqual({ [SENDER]: 'queued' });
    expect(await broken.open()).toEqual({});
    // It failed after its row was taken off the list: both or neither.
    expect(await t.useCases.requeueNotedPairs()).toEqual({ done: 1, failed: [] });
    expect(await broken.open()).toEqual({ [SENDER]: 'queued' });
  });
});
