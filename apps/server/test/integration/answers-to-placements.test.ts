/**
 * Answers to open questions reach the agents that place processes on the
 * value chain (M6 S7, the release), against real PostgreSQL and over REST:
 * an answer about an open process, its elements or a pool it talks to queues
 * the chain's task in its own transaction, the claim shows it cut like a
 * note, and the process is judged once with it, also when the agent stays
 * unsure. The doubt a person answered stays listed until then, no ad-hoc
 * proposal settles such a process, no owner's rule accepts its placement but
 * one an agent made with a mere description of the process in view, a mark
 * taken back takes its work back, and an upload's dry run counts what an
 * answer that goes with its element has judged again. The relations' side is
 * in `answers-to-agents.test.ts`.
 */
import {
  CLAIM_PLACEMENT_NOTE_CHARS,
  LEASE_MINUTES,
  MAX_ATTEMPTS,
  type AnswerSheetResult,
  type ApplyAutoAcceptResult,
  type AutoAcceptPreview,
  type ClaimedPlacementAnalysis,
  type OpenQuestionActionResult,
  type PlacementPage,
  type PutModelDryRunResult,
  type SaveAutoAcceptRuleResult,
  type SubmitAnalysisInput,
  type UnplacedProcessPage,
  type ValueChainDetail,
} from '@analyzr/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { placementsProcedure, relationsProcedure } from '../../src/app.ts';
import { createStore } from '../../src/db/store.ts';
import type { Actor } from '../../src/domain/actor.ts';
import type { Store } from '../../src/domain/ports.ts';
import { openQuestionUseCases } from '../../src/domain/use-cases/open-questions.ts';
import { startTestApp, testClock, type TestApp } from '../support/app.ts';
import { createTestDatabase, type TestDatabase } from '../support/db.ts';
import {
  MESSAGE,
  PairFixture,
  RECEIVER,
  SENDER,
  SENDER_XML,
  TRIGGER,
  json,
  link,
  noLink,
  process,
  type Pair,
} from '../support/pair-fixture.ts';
import {
  claimPlacement,
  placementSubmission,
  post,
  submitPlacement,
  type Caller,
} from '../support/pipeline.ts';
import { chain, chainPath } from '../support/value-chain.ts';

const clock = testClock(new Date('2026-10-08T08:00:00.000Z'));

let database: TestDatabase;
let t: TestApp;

beforeAll(async () => {
  database = await createTestDatabase();
  t = startTestApp(database, { clock });
});

afterAll(async () => {
  await database.drop();
});

const P_SEND = `${SENDER}#Process_Send`;
const P_RECEIVE = `${RECEIVER}#Process_Receive`;
const STEPS = [
  { id: 'step-lager', name: 'Lager' },
  { id: 'step-vertrieb', name: 'Vertrieb' },
];
const DOUBT = 'Zwei Schritte passen gleich gut.';
const TASK = `${SENDER}#Task_Pack`;
/** The sender with a task, which no placement claim lists. */
const packing = (label: string) =>
  process('Process_Send', 'Versand', [
    { kind: 'msg_throw', id: 'Event_Sent', name: 'Ware versandt', ref: 'WareVersandt' },
    { kind: 'evt_end', id: 'End_Done', name: 'Auftrag erledigt' },
    { kind: 'task', id: 'Task_Pack', name: label },
  ]);

const place = (step: string, ref: string) => ({
  step,
  process: ref,
  confidence: 0.8,
  rationale: `Platzierung von ${ref}`,
});
const unsure = (reason = DOUBT, ref = P_SEND) => ({ unsure: [{ process: ref, reason }] });

/** A project with a chain, whose agent judged everything: the receiver placed, the sender unsure. */
class ChainFixture {
  readonly f: PairFixture;
  readonly agent: Caller;
  constructor(f: PairFixture, agent: Caller) {
    this.f = f;
    this.agent = agent;
  }

  static async create(key: string, sender = SENDER_XML): Promise<ChainFixture> {
    const f = await PairFixture.create({ t, database }, key);
    if (sender !== SENDER_XML) expect((await t.putModel(key, SENDER, sender)).status).toBe(200);
    const agent = await f.agent();
    const saved = await f.owner(chainPath(key, '/content'), {
      method: 'PUT',
      headers: { 'content-type': 'application/json', 'if-none-match': '*' },
      body: JSON.stringify(chain({ steps: STEPS })),
    });
    expect(saved.status).toBe(201);
    const c = new ChainFixture(f, agent);
    // The gap raises an open question about an element of the sender.
    const first = await f.claim(agent, SENDER);
    await f.submit(
      agent,
      first,
      [link(MESSAGE)],
      [noLink(TRIGGER)],
      [
        {
          subject: sender === SENDER_XML ? TRIGGER.from : TASK,
          kind: 'missing-partner',
          text: 'Wer beginnt danach?',
        },
      ],
    );
    await f.submit(agent, await f.claim(agent, RECEIVER), []);
    await c.submit(await c.claim(), [place('step-lager', P_RECEIVE)], unsure());
    expect(await c.detail()).toMatchObject({ due: 0, unsure: 1, task: { state: 'done' } });
    return c;
  }

  async claim(): Promise<ClaimedPlacementAnalysis> {
    const [claimed] = await claimPlacement(this.agent, { projectId: this.f.key });
    if (!claimed) throw new Error('no placement task');
    return claimed;
  }

  submit(
    c: ClaimedPlacementAnalysis,
    placements: NonNullable<SubmitAnalysisInput['placements']>,
    extra: Partial<SubmitAnalysisInput> = {},
  ) {
    return submitPlacement(this.agent, c.taskId, placementSubmission(c, placements, extra));
  }

  async detail(): Promise<ValueChainDetail['pipeline']> {
    return (await json<ValueChainDetail>(await this.f.owner(chainPath(this.f.key)))).pipeline;
  }

  async lastSeq(): Promise<number> {
    const { rows } = await database.db.execute(
      sql`SELECT last_seq::int AS seq FROM project WHERE key = ${this.f.key}`,
    );
    return (rows[0] as { seq: number }).seq;
  }

  /** The chain task's events after a seq: `queued human note (1)`, `cancelled …`. */
  async events(after: number): Promise<string[]> {
    const { rows } = await database.db.execute(sql`
      SELECT e.type, e.payload->>'reason' AS reason, e.payload->>'due' AS due FROM event e
      JOIN project p ON p.id = e.project_id
      WHERE p.key = ${this.f.key} AND e.payload->>'kind' = 'placement'
        AND e.type IN ('analysis.queued', 'analysis.cancelled') AND e.seq > ${after}
      ORDER BY e.seq`);
    return (rows as { type: string; reason: string; due: string | null }[]).map(
      (r) => `${r.type.replace('analysis.', '')} ${r.reason}${r.due === null ? '' : ` (${r.due})`}`,
    );
  }
}

/** What a claim lists: per process its answers, `subject text`. */
const answersOf = (c: ClaimedPlacementAnalysis) =>
  Object.fromEntries(
    c.input.processes.map((p) => [
      p.process,
      (p.answers ?? []).map((a) => `${a.subject} ${a.outside ? 'außerhalb' : (a.text ?? '')}`),
    ]),
  );

describe('an answer about where a process belongs', () => {
  it('queues the chain’s task alone, whose claim shows it cut like a note', async () => {
    const c = await ChainFixture.create('where');
    const before = await c.lastSeq();
    const text = `Gehört zum Vertrieb. ${'x'.repeat(400)}`;
    await c.f.answer('placement-unsure', P_SEND, text);
    expect(await c.events(before)).toEqual(['queued human note (1)']);
    expect(await c.detail()).toMatchObject({ due: 1, task: { state: 'queued' } });
    // It says nothing about the relations.
    expect(await c.f.open()).toEqual({});
    expect(await c.f.pairsToJudge()).toBe(0);

    const { input } = await c.claim();
    expect(input.processes.map((p) => p.process)).toEqual([P_SEND]);
    expect(input.processes[0]?.answers).toEqual([
      {
        subject: P_SEND,
        question: expect.stringContaining('Versand') as unknown,
        text: `${text.slice(0, 299)}…`,
        at: expect.any(String) as unknown,
      },
    ]);
    expect(input.processes[0]?.unsure?.reason).toBe(DOUBT);
  });

  it('keeps the doubt listed until an agent judged with it, and asks no second time', async () => {
    const c = await ChainFixture.create('doubt');
    const card = async () => {
      const q = await c.f.question('placement-unsure', P_SEND);
      return q && { id: q.id, answers: q.answers.map((a) => a.text), detail: q.detail };
    };
    const asked = await card();
    await c.f.answer('placement-unsure', P_SEND, 'Weiß nur der Vertrieb.');
    expect(await card()).toEqual({ ...asked, answers: ['Weiß nur der Vertrieb.'] });
    expect(await c.detail()).toMatchObject({ due: 1, unsure: 1 });
    // For an agent working without a task the process is not judged any more.
    const unplaced = await json<UnplacedProcessPage>(
      await c.f.owner(chainPath(c.f.key, '/unplaced-processes')),
    );
    expect(unplaced.items.map((p) => [p.process, p.judged])).toEqual([[P_SEND, undefined]]);

    const claimed = await c.claim();
    expect((await card())?.id).toBe(asked?.id);
    const result = await c.submit(claimed, [], unsure('Auch damit nicht zu entscheiden.'));
    expect(result.followUp).toBe(false);
    expect(await c.detail()).toMatchObject({ due: 0, unsure: 1, task: { state: 'done' } });
    expect((await card())?.detail).toContain('Auch damit nicht zu entscheiden.');
    expect(await claimPlacement(c.agent, { projectId: c.f.key })).toEqual([]);
  });

  it('starts nothing for a placed process, nor for others that wait for a reviewer', async () => {
    const c = await ChainFixture.create('homed');
    const question = await c.f.question('undocumented-process', P_RECEIVE);
    const manual = { kind: 'manual', step: 'step-lager', process: P_RECEIVE, rationale: 'Ja.' };
    await json(await post(c.f.owner, chainPath(c.f.key, '/placements'), manual));
    // The sender’s step is gone from its input: due, but a person’s change queues nothing.
    const other = { kind: 'manual', step: 'step-vertrieb', process: P_SEND, rationale: 'Ja.' };
    const { placement } = await json<{ placement: { id: string } }>(
      await post(c.f.owner, chainPath(c.f.key, '/placements'), other),
    );
    const reject = { verdict: 'reject', reason: 'Doch nicht.' };
    await json(
      await post(c.f.owner, chainPath(c.f.key, `/placements/${placement.id}/decision`), reject),
    );
    expect(await c.detail()).toMatchObject({ due: 1, task: { state: 'done' } });
    const before = await c.lastSeq();
    await json(
      await post(c.f.owner, `${c.f.base}/open-questions/${question?.id ?? ''}/answers`, {
        text: 'Wareneingang im Lager Nord.',
      }),
      201,
    );
    expect(await c.events(before)).toEqual([]);
  });

  it('queues the task once for a whole sheet', async () => {
    const c = await ChainFixture.create('sheet');
    const before = await c.lastSeq();
    const rows = [];
    for (const [kind, ref] of [
      ['placement-unsure', P_SEND],
      ['undocumented-process', P_SEND],
      ['undocumented-process', P_RECEIVE],
    ] as const) {
      rows.push({ id: (await c.f.question(kind, ref))?.id, text: `Zu ${ref}.` });
    }
    const sent = await json<AnswerSheetResult>(
      await post(c.f.owner, `${c.f.base}/open-questions/answers`, { rows }),
    );
    expect(sent.counts.recorded).toBe(3);
    // The receiver only has a proposal: it is open, so it is judged with its answer, too.
    expect(await c.events(before)).toEqual(['queued human note (2)']);
    expect(answersOf(await c.claim())).toEqual({
      [P_SEND]: [`${P_SEND} Zu ${P_SEND}.`, `${P_SEND} Zu ${P_SEND}.`],
      [P_RECEIVE]: [`${P_RECEIVE} Zu ${P_RECEIVE}.`],
    });
  });
});

describe('an answer about an element of a process', () => {
  it('has its placement judged again beside the relations', async () => {
    const c = await ChainFixture.create('element');
    const before = await c.lastSeq();
    await c.f.answer('missing-info', TRIGGER.from, 'Der Vertrieb meldet ab.');
    expect(await c.f.open()).toEqual({ [SENDER]: 'queued' });
    expect(await c.events(before)).toEqual(['queued human note (1)']);
    expect(answersOf(await c.claim())).toEqual({
      [P_SEND]: [`${TRIGGER.from} Der Vertrieb meldet ab.`],
    });
  });

  it('goes with its element: the dry run of the upload counts the process, as the upload does', async () => {
    const c = await ChainFixture.create('goes', packing('Ware packen'));
    await c.f.answer('missing-info', TASK, 'Der Vertrieb packt selbst.');
    await c.submit(await c.claim(), [], unsure());
    expect(await c.detail()).toMatchObject({ due: 0 });
    const put = (query = '') =>
      c.f.owner(`${c.f.base}/models/by-key/${encodeURIComponent(SENDER)}${query}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/xml' },
        body: packing('Ware verpacken'),
      });
    // A claim does not list the task, so without the answer nothing would be due.
    const { impact } = await json<PutModelDryRunResult>(await put('?dryRun=true'));
    expect(impact.placementTask).toEqual({ outcome: 'queued', due: 1, newlyDue: 1, again: 1 });
    const before = await c.lastSeq();
    expect((await put()).status).toBe(200);
    expect(await c.events(before)).toEqual(['queued models changed (1)']);
    expect(answersOf(await c.claim())).toEqual({ [P_SEND]: [] });
  });
});

describe('an answer while an agent holds the task', () => {
  it('brings one follow-up that shows it, then rests', async () => {
    const c = await ChainFixture.create('lease');
    await c.f.answer('placement-unsure', P_SEND, 'Eher Vertrieb.');
    const held = await c.claim();
    const before = await c.lastSeq();
    await c.f.answer('undocumented-process', P_SEND, 'Schickt Ware an Kunden.');
    expect(await c.events(before)).toEqual([]);
    const result = await c.submit(held, [place('step-vertrieb', P_SEND)]);
    expect(result.followUp).toBe(true);
    expect(await c.events(before)).toEqual(['queued follow-up (1)']);
    const again = await c.claim();
    expect(answersOf(again)).toEqual({
      [P_SEND]: [`${P_SEND} Eher Vertrieb.`, `${P_SEND} Schickt Ware an Kunden.`],
    });
    expect(await c.submit(again, [place('step-vertrieb', P_SEND)])).toMatchObject({
      followUp: false,
    });
    expect(await c.detail()).toMatchObject({ due: 0, task: { state: 'done' } });
  });
});

describe('an ad-hoc proposal', () => {
  it('does not settle a process whose answer no claim has shown', async () => {
    const c = await ChainFixture.create('ad-hoc');
    await c.f.answer('placement-unsure', P_SEND, 'Eher Vertrieb.');
    const other = await c.f.agent();
    const propose = () =>
      post(other, chainPath(c.f.key, '/placements'), {
        kind: 'propose',
        placements: [place('step-lager', P_SEND)],
      });
    await json(await propose());
    expect(await c.detail()).toMatchObject({ due: 1, task: { state: 'queued' } });
    const claimed = await c.claim();
    expect(answersOf(claimed)).toEqual({ [P_SEND]: [`${P_SEND} Eher Vertrieb.`] });
    await c.submit(claimed, [place('step-vertrieb', P_SEND)]);
    // Judged with it, the process is settled, and a further proposal leaves it so.
    await json(await propose());
    expect(await c.detail()).toMatchObject({ due: 0 });
  });
});

describe('what an answer reads', () => {
  it('is the project’s facts and relations once, for the questions, the models and the chain', async () => {
    const c = await ChainFixture.create('reads');
    const reads = { facts: 0, relations: 0 };
    const base = createStore(database.db);
    const store: Store = {
      read: (fn) => base.read(fn),
      write: (fn) =>
        base.write((tx) =>
          fn({
            ...tx,
            facts: {
              ...tx.facts,
              head: (id, filter) => {
                // One kind of facts is no read of the whole project.
                if (filter === undefined) reads.facts++;
                return tx.facts.head(id, filter);
              },
              headProjectFacts: (id) => {
                reads.facts++;
                return tx.facts.headProjectFacts(id);
              },
            },
            relations: {
              ...tx.relations,
              all: (id) => {
                reads.relations++;
                return tx.relations.all(id);
              },
            },
          }),
        ),
    };
    const { analysis } = t;
    const counted = openQuestionUseCases({
      store,
      analysis,
      clock,
      notifier: database.notifier,
      expectedProcedure: relationsProcedure,
      expectedPlacementProcedure: placementsProcedure,
    });
    const { rows } = await database.db.execute(sql`
      SELECT m.principal_id AS id FROM membership m JOIN project p ON p.id = m.project_id
      WHERE p.key = 'reads' AND m.role = 'owner'`);
    const actor = {
      principalId: (rows[0] as { id: string }).id,
      kind: 'user',
      handle: 'owner',
      clientId: 'analyzr-web',
      interactive: true,
      scopes: ['analyzr:read', 'analyzr:review'],
      binding: null,
    } as Actor;
    const taken = async (write: () => Promise<unknown>) => {
      Object.assign(reads, { facts: 0, relations: 0 });
      await write();
      return { ...reads };
    };
    const once = { facts: 1, relations: 1 };

    // Reading the questions computes the candidate pass the writes then find kept.
    const doubt = await c.f.question('placement-unsure', P_SEND);
    const gap = await c.f.question('missing-info', TRIGGER.from);
    if (!doubt || !gap) throw new Error('a question is missing');
    const text = 'Eher Vertrieb.';
    expect(
      await taken(() => counted.answerOpenQuestion(actor, 'reads', doubt.id, { text })),
    ).toEqual(once);
    expect(await c.detail()).toMatchObject({ due: 1, task: { state: 'queued' } });

    let mark: OpenQuestionActionResult | undefined;
    expect(
      await taken(async () => {
        mark = await counted.actOnOpenQuestion(actor, 'reads', gap.id, { type: 'outside' });
      }),
    ).toEqual(once);
    expect(await c.f.open()).toEqual({ [SENDER]: 'queued' });
    const answer = mark?.answer;
    if (!answer) throw new Error('no mark');
    expect(
      await taken(() => counted.withdrawOpenQuestionAnswer(actor, 'reads', gap.id, answer.id)),
    ).toEqual(once);
    expect(await c.f.open()).toEqual({});
  });
});

describe('an owner’s auto-accept rule', () => {
  const RULE = {
    name: 'Sichere Platzierungen',
    kind: 'placement',
    tier: 'semantic',
    minConfidence: 0.7,
    enabled: true,
  };

  it('leaves a process somebody answered a question about to a person, now and when applied', async () => {
    const c = await ChainFixture.create('rule');
    await c.f.answer('placement-unsure', P_SEND, 'Eher Vertrieb.');
    const { rule } = await json<SaveAutoAcceptRuleResult>(
      await post(c.f.owner, `${c.f.base}/auto-accept-rules`, RULE),
      201,
    );
    // The agent proposes it with the answer: a person said something, so a person decides.
    await c.submit(await c.claim(), [place('step-vertrieb', P_SEND)]);
    const statuses = async () =>
      Object.fromEntries(
        (
          await json<PlacementPage>(await c.f.owner(chainPath(c.f.key, '/placements?limit=50')))
        ).items.map((p) => [p.process, p.status]),
      );
    expect(await statuses()).toEqual({ [P_SEND]: 'proposed', [P_RECEIVE]: 'proposed' });
    // The preview and "apply" say the same: only the process nobody answered about.
    const preview = await json<AutoAcceptPreview>(
      await post(c.f.owner, `${c.f.base}/auto-accept-rules/preview`, RULE),
    );
    expect(preview.open).toMatchObject({
      count: 1,
      blocked: [{ reason: 'human-involved', count: 1 }],
    });
    const apply = (query: string, body: object) =>
      post(c.f.owner, `${c.f.base}/auto-accept-rules/${rule.id}/apply${query}`, body);
    const { count } = await json<{ count: number }>(await apply('?dryRun=true', {}));
    expect(count).toBe(1);
    await json(await apply('', { expectedCount: count, revision: rule.revision }));
    expect(await statuses()).toEqual({ [P_SEND]: 'proposed', [P_RECEIVE]: 'accepted' });
  });

  it('accepts a process somebody described, once a claim showed it, also when repeated word for word', async () => {
    const c = await ChainFixture.create('rule-described');
    const status = async (ref: string) => {
      const res = await c.f.owner(chainPath(c.f.key, '/placements?limit=50'));
      return (await json<PlacementPage>(res)).items.find((p) => p.process === ref)?.status;
    };
    const { rule } = await json<SaveAutoAcceptRuleResult>(
      await post(c.f.owner, `${c.f.base}/auto-accept-rules`, RULE),
      201,
    );
    /** What the rule leaves and takes, as the preview and "apply" both say. */
    const open = async () => {
      const preview = await json<AutoAcceptPreview>(
        await post(c.f.owner, `${c.f.base}/auto-accept-rules/preview`, RULE),
      );
      const { count, blocked } = await json<ApplyAutoAcceptResult>(
        await post(c.f.owner, `${c.f.base}/auto-accept-rules/${rule.id}/apply?dryRun=true`, {}),
      );
      expect({ count, blocked }).toEqual({
        count: preview.open.count,
        blocked: preview.open.blocked,
      });
      return [count, ...blocked.map((b) => `${b.reason} ${b.count}`)];
    };
    // The receiver stood open before the rule: "apply" takes it.
    expect(await open()).toEqual([1]);

    await c.f.answer('undocumented-process', P_SEND, 'Versandlager.');
    await c.f.answer('undocumented-process', P_RECEIVE, 'Empfang im Lager Nord.');
    expect(await open()).toEqual([0, 'human-involved 1']);
    const claimed = await c.claim();
    expect(answersOf(claimed)).toEqual({
      [P_SEND]: [`${P_SEND} Versandlager.`],
      [P_RECEIVE]: [`${P_RECEIVE} Empfang im Lager Nord.`],
    });
    const { submissionId } = await c.submit(claimed, [
      place('step-vertrieb', P_SEND),
      place('step-lager', P_RECEIVE),
    ]);
    expect(submissionId).toBeDefined();
    // Nobody had proposed the sender yet; what stood open stays on the person's list, though
    // the agent has judged it with the description now.
    expect([await status(P_SEND), await status(P_RECEIVE)]).toEqual(['accepted', 'proposed']);
    expect(await open()).toEqual([1]);
    // A word given since counts again.
    await c.f.answer('undocumented-process', P_RECEIVE, 'Auch Retouren.');
    expect(await open()).toEqual([0, 'human-involved 1']);
    await c.submit(await c.claim(), [place('step-lager', P_RECEIVE)]);
    expect(await open()).toEqual([1]);
    const body = { expectedCount: 1, revision: rule.revision };
    await json(await post(c.f.owner, `${c.f.base}/auto-accept-rules/${rule.id}/apply`, body));
    expect(await status(P_RECEIVE)).toBe('accepted');
  });

  it('leaves a process whose description no claim showed', async () => {
    const c = await ChainFixture.create('rule-unshown');
    await json(
      await post(c.f.owner, `${c.f.base}/auto-accept-rules`, { ...RULE, includeAdHoc: true }),
      201,
    );
    const status = async () => {
      const res = await c.f.owner(chainPath(c.f.key, '/placements?limit=50'));
      return (await json<PlacementPage>(res)).items.find((p) => p.process === P_SEND)?.status;
    };
    await c.f.answer('undocumented-process', P_SEND, 'Versandlager.');
    const claimed = await c.claim();
    await c.f.answer('undocumented-process', P_SEND, 'Und die Retouren.');
    // Without a claim, and from one that showed only the first of the two.
    const other = await c.f.agent();
    await json(
      await post(other, chainPath(c.f.key, '/placements'), {
        kind: 'propose',
        placements: [place('step-vertrieb', P_SEND)],
      }),
    );
    expect(await status()).toBe('proposed');
    await c.submit(claimed, [place('step-vertrieb', P_SEND)]);
    expect(await status()).toBe('proposed');
  });

  it('leaves a process whose description the claim cut: nobody judged with the end of it', async () => {
    const c = await ChainFixture.create('rule-cut');
    const { rule } = await json<SaveAutoAcceptRuleResult>(
      await post(c.f.owner, `${c.f.base}/auto-accept-rules`, RULE),
      201,
    );
    const status = async () => {
      const res = await c.f.owner(chainPath(c.f.key, '/placements?limit=50'));
      return (await json<PlacementPage>(res)).items.find((p) => p.process === P_SEND)?.status;
    };
    // The decisive word at the end, one character past what a placement claim shows.
    const end = 'Bitte nicht dem Vertrieb zuordnen.';
    const long =
      'Packt und verlädt. '.repeat(20).slice(0, CLAIM_PLACEMENT_NOTE_CHARS + 1 - end.length) + end;
    expect(long).toHaveLength(CLAIM_PLACEMENT_NOTE_CHARS + 1);
    await c.f.answer('undocumented-process', P_SEND, long);
    const claimed = await c.claim();
    expect(answersOf(claimed)[P_SEND]?.[0]).not.toContain(end);
    await c.submit(claimed, [place('step-vertrieb', P_SEND)]);
    expect(await status()).toBe('proposed');
    // Of the two proposals "apply" and the preview take the one nobody answered about.
    const preview = await json<AutoAcceptPreview>(
      await post(c.f.owner, `${c.f.base}/auto-accept-rules/preview`, RULE),
    );
    const left = { count: 1, blocked: [{ reason: 'human-involved', count: 1 }] };
    expect(preview.open).toMatchObject(left);
    expect(
      await json<ApplyAutoAcceptResult>(
        await post(c.f.owner, `${c.f.base}/auto-accept-rules/${rule.id}/apply?dryRun=true`, {}),
      ),
    ).toMatchObject(left);
  });

  it('leaves what stood open to a person, judged again since a mark went or a neighbour was placed', async () => {
    const c = await ChainFixture.create('rule-neighbour');
    const placed = async (ref: string) => {
      const res = await c.f.owner(chainPath(c.f.key, '/placements?limit=50'));
      return (await json<PlacementPage>(res)).items.find((p) => p.process === ref);
    };
    const withdraw = await c.f.mark('missing-info', TRIGGER.from);
    await c.submit(await c.claim(), [place('step-vertrieb', P_SEND)]);
    await json(await post(c.f.owner, `${c.f.base}/auto-accept-rules`, RULE), 201);
    await withdraw();
    // The same chain and process: what stood open before the rule stays open.
    const sure = { ...place('step-vertrieb', P_SEND), confidence: 0.9 };
    await c.submit(await c.claim(), [sure]);
    expect((await placed(P_SEND))?.status).toBe('proposed');

    // The receiver’s step makes the sender due; its open proposal is still the person’s to take.
    await c.f.decide(MESSAGE, { verdict: 'accept' });
    const receiver = `/placements/${(await placed(P_RECEIVE))?.id}/decision`;
    await json(await post(c.f.owner, chainPath(c.f.key, receiver), { verdict: 'accept' }));
    expect(await c.detail()).toMatchObject({ due: 1 });
    // A decision starts no task; a new model does, and brings what is due along.
    const other = process('Process_Other', 'Inventur', [{ kind: 'evt_start', id: 'S', name: 'x' }]);
    expect((await t.putModel(c.f.key, 'c/other', other)).status).toBe(201);
    const again = await c.claim();
    expect(again.input.processes.map((p) => p.process)).toContain(P_SEND);
    await c.submit(again, [{ ...sure, confidence: 0.95 }]);
    expect((await placed(P_SEND))?.status).toBe('proposed');
    // The preview says the same: nothing the rule would have taken, one that "apply" takes.
    const preview = await json<AutoAcceptPreview>(
      await post(c.f.owner, `${c.f.base}/auto-accept-rules/preview`, RULE),
    );
    expect(preview.open.items.map((i) => JSON.stringify(i)).join()).toContain(P_SEND);
    const { autoUnreviewed, undecided } = preview.history;
    expect({ autoUnreviewed, undecided }).toEqual({ autoUnreviewed: 0, undecided: 0 });
  });
});

describe('an outside mark', () => {
  it('taken back before a claim showed it, takes the chain’s task back', async () => {
    const c = await ChainFixture.create('mark');
    const before = await c.lastSeq();
    const withdraw = await c.f.mark('missing-info', TRIGGER.from);
    expect(await c.detail()).toMatchObject({ due: 1, task: { state: 'queued' } });
    await withdraw();
    expect(await c.events(before)).toEqual([
      'queued human note (1)',
      'cancelled nothing left to judge',
    ]);
    expect(await c.detail()).toMatchObject({ due: 0, unsure: 1 });
  });

  it('taken back after an agent judged with it has the process judged once more', async () => {
    const c = await ChainFixture.create('mark-shown');
    const withdraw = await c.f.mark('missing-info', TRIGGER.from, 'Macht DHL.');
    const shown = await c.claim();
    expect(answersOf(shown)).toEqual({ [P_SEND]: [`${TRIGGER.from} außerhalb`] });
    await c.submit(shown, [], unsure());
    const before = await c.lastSeq();
    await withdraw();
    expect(await c.events(before)).toEqual(['queued human note (1)']);
    // The doubt was judged with the mark: it stays listed until it is judged without it.
    expect(await c.detail()).toMatchObject({ due: 1, unsure: 1 });
    const again = await c.claim();
    expect(again.input.processes[0]).not.toHaveProperty('answers');
    await c.submit(again, [], unsure());
    expect(await c.detail()).toMatchObject({ due: 0, unsure: 1 });
  });

  /** The agent judges the process with a mark that is gone by now: one follow-up without it. */
  async function judgedWithout(c: ChainFixture, held: ClaimedPlacementAnalysis, before: number) {
    expect((await c.submit(held, [], unsure())).followUp).toBe(true);
    expect(await c.events(before)).toEqual(['queued follow-up (1)']);
    // The doubt was judged with the mark: it stays listed until it is judged without it.
    expect(await c.detail()).toMatchObject({ due: 1, unsure: 1, task: { state: 'queued' } });
    const again = await c.claim();
    expect(again.input.processes[0]).not.toHaveProperty('answers');
    expect((await c.submit(again, [], unsure())).followUp).toBe(false);
    expect(await c.detail()).toMatchObject({ due: 0, unsure: 1, task: { state: 'done' } });
    expect(await claimPlacement(c.agent, { projectId: c.f.key })).toEqual([]);
  }

  it('taken back while an agent holds the claim that showed it brings one follow-up without it', async () => {
    const c = await ChainFixture.create('mark-lease');
    const withdraw = await c.f.mark('missing-info', TRIGGER.from);
    const held = await c.claim();
    expect(answersOf(held)).toEqual({ [P_SEND]: [`${TRIGGER.from} außerhalb`] });
    const before = await c.lastSeq();
    await withdraw();
    // The verdict from before the mark holds again, until the agent hands in the one with it.
    expect(await c.detail()).toMatchObject({ due: 0, unsure: 1 });
    expect(await c.events(before)).toEqual([]);
    await judgedWithout(c, held, before);
  });

  it('taken back after the lease ran out for good does so, too, when the agent submits late', async () => {
    const c = await ChainFixture.create('mark-late');
    const withdraw = await c.f.mark('missing-info', TRIGGER.from);
    let held = await c.claim();
    for (let attempt = 1; attempt < MAX_ATTEMPTS; attempt++) {
      clock.advance((LEASE_MINUTES + 1) * 60_000);
      held = await c.claim();
    }
    clock.advance((LEASE_MINUTES + 1) * 60_000);
    expect(await claimPlacement(c.agent, { projectId: c.f.key })).toEqual([]);
    expect(await c.detail()).toMatchObject({ due: 1, task: { state: 'failed' } });
    const before = await c.lastSeq();
    await withdraw();
    expect(await c.events(before)).toEqual([]);
    await judgedWithout(c, held, before);
  });

  it('that speaks again once its link is rejected has the process judged with it', async () => {
    const c = await ChainFixture.create('mark-back');
    await c.f.mark('missing-info', TRIGGER.from);
    // The partner is there after all: the mark is silent, and the agent judges without it.
    const manual = { type: 'manual', from: TRIGGER.from, to: TRIGGER.to };
    const made = await post(c.f.owner, `${c.f.base}/relations`, {
      ...manual,
      rationale: 'Gibt es doch.',
      confidence: 1,
    });
    expect(made.status, await made.clone().text()).toBeLessThan(300);
    const claimed = await c.claim();
    expect(answersOf(claimed)[P_SEND]).toEqual([]);
    const rest = claimed.input.processes.filter((p) => p.process !== P_SEND);
    await c.submit(
      claimed,
      rest.map((p) => place('step-lager', p.process)),
      unsure(),
    );
    expect(await c.detail()).toMatchObject({ due: 0 });
    const before = await c.lastSeq();
    await c.f.decide(manual as unknown as Pair, { verdict: 'reject', reason: 'Doch nicht.' });
    expect((await c.events(before)).map((e) => e.replace(/ \(\d\)$/, ''))).toEqual([
      'queued human note',
    ]);
    expect(answersOf(await c.claim())[P_SEND]).toEqual([`${TRIGGER.from} außerhalb`]);
  });
});
