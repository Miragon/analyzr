/**
 * Gaps (M6 §4.6, S7) from the submission to „Offene Fragen“, against real
 * PostgreSQL over REST and MCP: an outcome per item while everything else
 * applies, the counts alone in the event, the replay, the questions in the
 * group of the agents (neither the badge nor the default export grows), a
 * follow-up that keeps what it does not name, a process and its pool as one
 * subject, and what ends a gap: new facts, a new procedure, the deletion of
 * its model, the revocation of its token (its own models are queued again),
 * a link. No-links coded `missing-info` with their pairs, and gaps on a
 * placement task.
 */
import type {
  AnalysisSubmission,
  AnswerOpenQuestionResult,
  ClaimedPlacementAnalysis,
  ClaimedRelationsAnalysis,
  CreatedAgentToken,
  OpenQuestion,
  OpenQuestionActionResult,
  OpenQuestionPage,
  SubmitAnalysisInput,
} from '@analyzr/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { libraryAnalysis } from '../../src/analysis.ts';
import { startTestApp, type TestApp } from '../support/app.ts';
import { createTestDatabase, type TestDatabase } from '../support/db.ts';
import { fakeBpmn } from '../support/fake-analysis.ts';
import { keptOf, keptQuestions } from '../support/kept-questions.ts';
import { mcpCaller } from '../support/mcp.ts';
import { N, NOTIZ } from '../support/open-questions-synthetic.ts';
import {
  RELATIONS_PROCEDURE,
  asAgent,
  claim,
  claimPlacement,
  item,
  placementSubmission,
  post,
  submission,
  submit,
  submitPlacement,
  submitRaw,
  type Caller,
} from '../support/pipeline.ts';
import { chain } from '../support/value-chain.ts';

const BESCHEID = 'amt/bescheid';
const ARCHIV = 'amt/archiv';
const P_BESCHEID = `${BESCHEID}#P_Bescheid`;
const P_ARCHIV = `${ARCHIV}#P_Archiv`;
const SENT = `${BESCHEID}#Event_Versandt`;
const TASK = `${BESCHEID}#Task_Pruefen`;
const RECEIVED = `${ARCHIV}#Start_Versandt`;
const PAIR = { type: 'message', from: SENT, to: RECEIVED } as const;

const bescheid = (doc: string | null = 'Erstellt Bescheide.') =>
  fakeBpmn({
    processes: [
      {
        id: 'P_Bescheid',
        name: 'Bescheid',
        ...(doc === null ? {} : { doc }),
        elements: [
          { kind: 'msg_throw', id: 'Event_Versandt', name: 'Bescheid versandt', ref: 'Bescheid' },
          { kind: 'task', id: 'Task_Pruefen', name: 'Antrag prüfen' },
        ],
      },
    ],
  });
const ARCHIV_XML = fakeBpmn({
  processes: [
    {
      id: 'P_Archiv',
      name: 'Archiv',
      doc: 'Legt Bescheide ab.',
      elements: [
        {
          kind: 'msg_catch',
          id: 'Start_Versandt',
          name: 'Bescheid eingegangen',
          ref: 'Bescheid',
          elementType: 'bpmn:StartEvent',
        },
      ],
    },
  ],
});

let database: TestDatabase;
let t: TestApp;

beforeAll(async () => {
  database = await createTestDatabase();
  t = startTestApp(database);
});

afterAll(async () => {
  await database.drop();
});

const owner: Caller = (path, init) => t.asOwner(path, init);
const gap = (subject: string, kind = 'other', text = 'Das fehlt.') => ({ subject, kind, text });

async function json<T>(res: Response, status = 200): Promise<T> {
  const text = await res.text();
  expect(res.status, text.slice(0, 800)).toBe(status);
  return JSON.parse(text) as T;
}

class Fixture {
  readonly key: string;
  readonly base: string;
  readonly token: CreatedAgentToken;
  readonly agent: Caller;
  constructor(key: string, token: CreatedAgentToken) {
    this.key = key;
    this.base = `/api/v1/projects/${key}`;
    this.token = token;
    this.agent = asAgent(t, token.secret);
  }

  static async create(key: string): Promise<Fixture> {
    await t.createProject(key);
    expect((await t.putModel(key, BESCHEID, bescheid())).status).toBe(201);
    expect((await t.putModel(key, ARCHIV, ARCHIV_XML)).status).toBe(201);
    return new Fixture(key, await t.createToken(key, ['analyzr:read', 'analyzr:propose']));
  }

  async claim(modelKey = BESCHEID, agent = this.agent): Promise<ClaimedRelationsAnalysis> {
    const [claimed] = await claim(agent, { projectId: this.key, modelKey });
    if (!claimed) throw new Error(`no task for ${modelKey}`);
    return claimed;
  }

  async submit(extra: Partial<SubmitAnalysisInput>, agent = this.agent, modelKey = BESCHEID) {
    const c = await this.claim(modelKey, agent);
    return submit(agent, c.taskId, submission(c, extra.relations ?? [], extra));
  }

  /** Another agent of the project. */
  async another(): Promise<Caller> {
    return asAgent(t, (await t.createToken(this.key, ['analyzr:read', 'analyzr:propose'])).secret);
  }

  /** A chain with one step, and its claimed placement task. */
  async placementTask(): Promise<ClaimedPlacementAnalysis> {
    const content = chain({ steps: [{ id: 'step-amt', name: 'Amt' }] });
    const created = await post(owner, `${this.base}/value-chains`, { key: 'main', content });
    expect(created.status, await created.text()).toBe(201);
    const [claimed] = await claimPlacement(this.agent, { projectId: this.key });
    if (!claimed) throw new Error('no placement task');
    return claimed;
  }

  async questions(query = '', app = t): Promise<OpenQuestionPage> {
    return json<OpenQuestionPage>(
      await app.asOwner(`${this.base}/open-questions?limit=200${query}`),
    );
  }

  async missing(app = t): Promise<OpenQuestion[]> {
    return (await this.questions('&kind=missing-info', app)).items;
  }

  /** `subject kind: text` of what is asked, sorted. */
  async asked(app = t): Promise<string[]> {
    return (await this.missing(app)).map((q) => `${q.subject.id}: ${q.detail}`).sort();
  }

  async done(taskId: string): Promise<Record<string, unknown>> {
    const { rows } = await database.db.execute(sql`
      SELECT payload FROM event WHERE type = 'analysis.done' AND payload->>'taskId' = ${taskId}`);
    return (rows[0] as { payload: Record<string, unknown> }).payload;
  }

  /** The reasons why `modelKey` was queued, oldest first. */
  async queuedBy(modelKey: string): Promise<string[]> {
    const { rows } = await database.db.execute(sql`
      SELECT e.payload->>'reason' AS reason FROM event e JOIN project p ON p.id = e.project_id
      WHERE p.key = ${this.key} AND e.type = 'analysis.queued' AND e.subject_ref = ${modelKey}
      ORDER BY e.seq`);
    return (rows as { reason: string }[]).map((r) => r.reason);
  }
}

describe('a submission with gaps', () => {
  it('answers per item, applies the rest, and asks the stored ones for the agents only', async () => {
    const f = await Fixture.create('gap-submit');
    const before = await f.questions();
    const c = await f.claim();
    const gaps = [
      gap(TASK, 'ambiguous-name', 'Was geprüft wird, steht nirgends.'),
      gap(TASK, 'other', 'Noch eine.'),
      gap(TASK, 'was-anderes'),
      gap(RECEIVED),
      gap(`${BESCHEID}#Weg`),
      gap(BESCHEID),
      gap(P_BESCHEID, 'other', ''),
      gap(P_BESCHEID, 'unknown-trigger', 'x'.repeat(301)),
      gap(P_BESCHEID, 'unknown-trigger', 'Wer den Antrag stellt, fehlt.'),
    ];
    const body = submission(c, [item('message', SENT, RECEIVED)], { gaps });
    const result = await submit(f.agent, c.taskId, body);
    expect(result.items.map((i) => i.result)).toEqual(['applied']);
    expect(result.gaps).toEqual({
      items: [
        'stored',
        'duplicate',
        'invalid:kind-not-allowed',
        'invalid:outside-task-model',
        'invalid:unknown-ref',
        'invalid:malformed-ref',
        'invalid:text-required',
        'invalid:text-too-long',
        'stored',
      ].map((outcome, index) => ({ index, result: outcome })),
      counts: { stored: 2, duplicate: 1, invalid: 6 },
    });

    // The same submission again: the stored answer. The payload keeps the gaps as sent.
    const replayed = await submit(f.agent, c.taskId, body);
    expect(replayed).toEqual({ ...result, replayed: true });
    const stored = await json<AnalysisSubmission>(
      await owner(`${f.base}/analyses/${c.taskId}/submission`),
    );
    expect(stored.payload['gaps']).toEqual(gaps);
    // The event counts them and names none.
    const event = await f.done(c.taskId);
    expect(event['gaps']).toEqual({ stored: 2, duplicate: 1, invalid: 6 });
    expect(JSON.stringify(event)).not.toMatch(/geprüft wird|Antrag stellt/);

    const page = await f.questions();
    const items = page.items.filter((q) => q.kind === 'missing-info');
    expect(items.map((q) => [q.subject.id, q.text, q.detail, q.source, q.group]).sort()).toEqual([
      [P_BESCHEID, 'Was startet „Bescheid“?', 'Wer den Antrag stellt, fehlt.', 'gap', 'agent'],
      [
        TASK,
        'Was ist mit „Antrag prüfen“ gemeint?',
        'Was geprüft wird, steht nirgends.',
        'gap',
        'agent',
      ],
    ]);
    expect(page.totals.ask).toBe(before.totals.ask);
    expect(page.totals.agent).toBe(2);
    // The customer's sheet holds them on request only.
    const sheet = async (query: string) =>
      (await owner(`${f.base}/open-questions/export?format=csv${query}`)).text();
    expect(await sheet('')).not.toContain('geprüft wird');
    const asked = await sheet('&group=ask&group=agent');
    expect(asked).toContain('"Angabe fehlt"');
    expect(asked).toContain('Laut Agent: Was geprüft wird, steht nirgends.');
  });

  it('leaves result and event of a submission without gaps as they were', async () => {
    const f = await Fixture.create('gap-none');
    const c = await f.claim();
    const result = await submit(f.agent, c.taskId, submission(c, []));
    expect(result).not.toHaveProperty('gaps');
    expect(await f.done(c.taskId)).not.toHaveProperty('gaps');
    // An empty list was sent: it is answered.
    const other = await f.claim(ARCHIV);
    expect((await submit(f.agent, other.taskId, submission(other, [], { gaps: [] }))).gaps).toEqual(
      { items: [], counts: { stored: 0, duplicate: 0, invalid: 0 } },
    );
    expect(await f.asked()).toEqual([]);
  });

  it('refuses more than 20 as a whole', async () => {
    const f = await Fixture.create('gap-many');
    const c = await f.claim();
    const many = Array.from({ length: 21 }, () => gap(TASK));
    const res = await submitRaw(f.agent, c.taskId, submission(c, [], { gaps: many }));
    expect(res.status).toBe(422);
  });
});

describe('gaps over time', () => {
  it('stay through a follow-up that does not name them; a newer one on a subject replaces', async () => {
    const f = await Fixture.create('gap-follow-up');
    await f.submit({
      relations: [item('message', SENT, RECEIVED)],
      gaps: [gap(TASK, 'other', 'Aufgabe.'), gap(P_BESCHEID, 'other', 'Prozess.')],
    });
    expect(await f.asked()).toEqual([`${P_BESCHEID}: Prozess.`, `${TASK}: Aufgabe.`]);
    const requeue = () => post(owner, `${f.base}/analyses/requeue`, { modelKeys: [BESCHEID] });
    expect((await requeue()).status).toBe(200);
    await f.submit({ gaps: [gap(TASK, 'ambiguous-name', 'Neu gefragt.')] });
    expect(await f.asked()).toEqual([`${P_BESCHEID}: Prozess.`, `${TASK}: Neu gefragt.`]);
    expect((await requeue()).status).toBe(200);
    await f.submit({});
    expect(await f.asked()).toEqual([`${P_BESCHEID}: Prozess.`, `${TASK}: Neu gefragt.`]);
  });

  it('end with new facts of their model, and with a new procedure', async () => {
    const f = await Fixture.create('gap-facts');
    await f.submit({ gaps: [gap(TASK)] });
    expect(await f.asked()).toHaveLength(1);
    for (const other of [{ version: '99.0.0' }, { id: 'eigenes-verfahren' }]) {
      const later = startTestApp(database, {
        expectedProcedure: () => ({ ...RELATIONS_PROCEDURE, ...other }),
      });
      expect(await f.asked(later)).toEqual([]);
    }
    // The partner's change is none of its business.
    expect((await t.putModel(f.key, ARCHIV, ARCHIV_XML.replace('Legt', 'Ordnet'))).status).toBe(
      200,
    );
    expect(await f.asked()).toHaveLength(1);
    expect((await t.putModel(f.key, BESCHEID, bescheid('Prüft und erstellt.'))).status).toBe(200);
    expect(await f.asked()).toEqual([]);
  });

  it('keep their question in a note given on the card they joined, and show it alone again', async () => {
    const f = await Fixture.create('gap-joined-note');
    const report = () => f.submit({ gaps: [gap(P_BESCHEID, 'missing-documentation')] });
    await report();
    // Documented, so nothing else asks it: the gap has an item, and the sheet its id.
    const [alone] = await f.missing();
    if (!alone) throw new Error('no item');
    const put = async (xml: string) =>
      expect((await t.putModel(f.key, BESCHEID, xml)).status).toBe(200);
    await put(bescheid(null));
    await report();
    expect(await f.missing()).toEqual([]);
    const answered = await json<AnswerOpenQuestionResult>(
      await post(owner, `${f.base}/open-questions/${alone.id}/answers`, { text: 'Bescheide.' }),
      201,
    );
    const card = answered.question;
    expect([card.kind, card.answers.map((a) => a.text)]).toEqual([
      'undocumented-process',
      ['Bescheide.'],
    ]);
    // Under the card's id, with the gap's question, not the card's.
    expect(await keptQuestions(database.db, f.key)).toEqual([
      { ...(await keptOf(database.db, f.key, alone)), question_id: card.id },
    ]);
    await put(bescheid());
    await report();
    const [again] = await f.missing();
    expect([again?.id, again?.answers.map((a) => a.text)]).toEqual([alone.id, ['Bescheide.']]);
  });

  it('end with the deletion of their model', async () => {
    const f = await Fixture.create('gap-deleted');
    await f.submit({ gaps: [gap(TASK)] });
    await f.submit({ gaps: [gap(P_ARCHIV)] }, f.agent, ARCHIV);
    expect(await f.asked()).toHaveLength(2);
    const { rows } = await database.db.execute(sql`
      SELECT m.id FROM model m JOIN project p ON p.id = m.project_id
      WHERE p.key = ${f.key} AND m.key = ${BESCHEID}`);
    const { id } = rows[0] as { id: string };
    expect((await owner(`${f.base}/models/${id}`, { method: 'DELETE' })).status).toBe(204);
    expect(await f.asked()).toEqual([`${P_ARCHIV}: Das fehlt.`]);
  });

  it('are one at a process and its pool: the newer replaces, whichever it names', async () => {
    const real = startTestApp(database, { analysis: libraryAnalysis });
    const key = 'gap-pool';
    await real.createProject(key);
    expect((await real.putModel(key, 'archiv/notiz', NOTIZ)).status).toBe(201);
    const { secret } = await real.createToken(key, ['analyzr:read', 'analyzr:propose']);
    const agent = asAgent(real, secret);
    const pool = 'archiv/notiz#Participant_Notiz';
    const sent = async (...gaps: ReturnType<typeof gap>[]) => {
      const [c] = await claim(agent, { projectId: key });
      if (!c) throw new Error('no task');
      return (await submit(agent, c.taskId, submission(c, [], { gaps }))).gaps;
    };
    const realOwner: Caller = (path, init) => real.asOwner(path, init);
    const asked = async () => {
      const page = await json<OpenQuestionPage>(
        await realOwner(`/api/v1/projects/${key}/open-questions?kind=missing-info`),
      );
      return page.items.map((q) => [q.subject.id, q.detail]);
    };
    const first = await sent(gap(pool, 'other', 'Am Pool.'), gap(N, 'other', 'Am Prozess.'));
    expect(first?.items.map((i) => i.result)).toEqual(['stored', 'duplicate']);
    expect(await asked()).toEqual([[N, 'Am Pool.']]);
    const requeue = `/api/v1/projects/${key}/analyses/requeue`;
    expect((await post(realOwner, requeue, { modelKeys: ['archiv/notiz'] })).status).toBe(200);
    await sent(gap(N, 'ambiguous-name', 'Neu, am Prozess.'));
    expect(await asked()).toEqual([[N, 'Neu, am Prozess.']]);
  });

  it('end with the revocation of their token, which queues their models', async () => {
    const f = await Fixture.create('gap-revoke');
    // Nothing but gaps: no judgement of the token would queue the model.
    await f.submit({ gaps: [gap(TASK, 'other', 'Vom ersten.')] });
    await f.submit({ gaps: [gap(P_ARCHIV, 'other', 'Bleibt.')] }, await f.another(), ARCHIV);
    expect(await f.queuedBy(BESCHEID)).toEqual(['new head']);
    const path = `${f.base}/agent-tokens/${f.token.id}`;
    expect((await owner(path, { method: 'DELETE' })).status).toBe(204);
    expect(await f.asked()).toEqual([`${P_ARCHIV}: Bleibt.`]);
    expect(await f.queuedBy(BESCHEID)).toEqual(['new head', 'judgement withdrawn']);
    // Another agent's gaps and their model are left alone.
    expect(await f.queuedBy(ARCHIV)).toEqual(['new head']);

    await f.submit({ gaps: [gap(TASK, 'other', 'Vom zweiten.')] }, await f.another());
    expect(await f.asked()).toEqual([`${P_ARCHIV}: Bleibt.`, `${TASK}: Vom zweiten.`]);
  });

  it('end with the link that answers a partner question', async () => {
    const f = await Fixture.create('gap-link');
    await f.submit({ gaps: [gap(TASK, 'missing-partner', 'Wer liefert die Akte?')] });
    const [q] = await f.missing();
    expect(q?.actions.map((a) => [a.type, a.primary])).toEqual([
      ['link', true],
      ['outside', false],
      ['note', false],
    ]);
    const acted = await json<OpenQuestionActionResult>(
      await post(owner, `${f.base}/open-questions/${q?.id ?? ''}/actions`, {
        type: 'link',
        targets: [P_ARCHIV],
      }),
      201,
    );
    expect(acted.relations).toMatchObject([
      { effect: 'manual', relation: { from: TASK, to: P_ARCHIV, status: 'accepted' } },
    ]);
    expect(await f.missing()).toEqual([]);
  });
});

describe('a no-link coded missing-info', () => {
  it('asks its pair, which „Paar verknüpfen …“ links', async () => {
    const f = await Fixture.create('gap-no-link');
    const reason = 'missing-info: Was der Bescheid enthält, steht in keinem Modell.';
    const { noLinks } = await f.submit({ noLinks: [{ ...PAIR, reason }] });
    expect(noLinks?.counts.stored).toBe(1);
    const [q, ...rest] = await f.missing();
    expect(rest).toEqual([]);
    expect(q).toMatchObject({
      source: 'no-link',
      group: 'agent',
      subject: { type: 'ref', id: SENT },
      text: 'Gehören „Bescheid versandt“ in „Bescheid“ und „Bescheid eingegangen“ in „Archiv“ zusammen?',
      detail: reason,
    });
    const link = q?.actions[0];
    expect(link).toMatchObject({ type: 'link', primary: true, pick: 'pair', pairs: [PAIR] });
    const acted = await json<OpenQuestionActionResult>(
      await post(owner, `${f.base}/open-questions/${q?.id ?? ''}/actions`, {
        type: 'link',
        pair: { from: PAIR.from, to: PAIR.to },
      }),
      201,
    );
    // The rule tier's proposal of the pair, accepted by the person.
    expect(acted.relations).toMatchObject([
      { effect: 'decision', relation: { type: 'message', status: 'accepted' } },
    ]);
    expect(await f.missing()).toEqual([]);
  });
});

describe('over MCP', () => {
  it('takes and answers gaps of a relations task, and refuses each on a placement task', async () => {
    const f = await Fixture.create('gap-mcp');
    const p = await f.placementTask();
    const mcp = await mcpCaller(t, f.token.secret);
    try {
      const c = await f.claim();
      const { leaseToken, ...body } = submission(c, [], { gaps: [gap(TASK), gap(RECEIVED)] });
      const answer = await mcp.call('submit_analysis', { taskId: c.taskId, leaseToken, ...body });
      expect(answer.isError, answer.text).toBe(false);
      expect(answer.data?.['gaps']).toEqual({
        items: [
          { index: 0, result: 'stored' },
          { index: 1, result: 'invalid:outside-task-model' },
        ],
        counts: { stored: 1, duplicate: 0, invalid: 1 },
      });
      expect(await f.asked()).toEqual([`${TASK}: Das fehlt.`]);

      const placed = await mcp.call('submit_analysis', {
        taskId: p.taskId,
        ...placementSubmission(p, [], {
          unsure: [{ process: P_ARCHIV, reason: 'Unklar.' }],
          gaps: [gap(P_BESCHEID)],
        }),
      });
      expect(placed.isError, placed.text).toBe(false);
      expect(placed.data).toMatchObject({
        kind: 'placement',
        unsure: { counts: { stored: 1 } },
        gaps: {
          items: [{ index: 0, result: 'invalid:wrong-task-kind' }],
          counts: { stored: 0, duplicate: 0, invalid: 1 },
        },
      });
      expect((await f.done(p.taskId))['gaps']).toEqual({ stored: 0, duplicate: 0, invalid: 1 });
      expect(await f.asked()).toEqual([`${TASK}: Das fehlt.`]);
    } finally {
      await mcp.close();
    }
  });

  it('leaves a placement result without gaps as it was', async () => {
    const f = await Fixture.create('gap-placement');
    const p = await f.placementTask();
    const result = await submitPlacement(f.agent, p.taskId, placementSubmission(p, []));
    expect(result).not.toHaveProperty('gaps');
    expect(await f.done(p.taskId)).not.toHaveProperty('gaps');
  });
});
