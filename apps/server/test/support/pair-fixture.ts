/**
 * Two models whose agents judge two pairs, for the tests of what people say
 * between two judgements (M6 S5b, S7): claims, submissions, notes, decisions
 * and the tasks they queue, over REST.
 */
import type {
  ClaimedRelationsAnalysis,
  ClaimInput,
  DecisionResult,
  OpenQuestion,
  OpenQuestionActionResult,
  OpenQuestionKind,
  OpenQuestionPage,
  ProjectSummary,
  Relation,
  RelationPage,
  SubmitAnalysisInput,
} from '@analyzr/contracts';
import { sql } from 'drizzle-orm';
import { expect } from 'vitest';

import type { TestApp } from './app.ts';
import type { TestDatabase } from './db.ts';
import { fakeBpmn, type FakeElement } from './fake-analysis.ts';
import { asAgent, claim, item, post, submission, submit, type Caller } from './pipeline.ts';

/**
 * `a/…` sorts before `b/…`: a queued partner with the earlier key judges a
 * shared pair. The rule tier proposes the message (the same event name), so
 * its relation exists before any agent judged it; the trigger's relation
 * lives on agents' proposals alone.
 */
export const SENDER = 'a/sender';
export const RECEIVER = 'b/receiver';
export const MESSAGE = {
  type: 'message',
  from: `${SENDER}#Event_Sent`,
  to: `${RECEIVER}#Start_Received`,
} as const;
export const TRIGGER = {
  type: 'trigger',
  from: `${SENDER}#End_Done`,
  to: `${RECEIVER}#Start_Manual`,
} as const;
export type Pair = typeof MESSAGE | typeof TRIGGER;

export const process = (id: string, name: string, elements: FakeElement[]) =>
  fakeBpmn({ processes: [{ id, name, elements }] });
export const SENDER_XML = process('Process_Send', 'Versand', [
  { kind: 'msg_throw', id: 'Event_Sent', name: 'Ware versandt', ref: 'WareVersandt' },
  { kind: 'evt_end', id: 'End_Done', name: 'Auftrag erledigt' },
]);
export const RECEIVER_XML = process('Process_Receive', 'Empfang', [
  {
    kind: 'msg_catch',
    id: 'Start_Received',
    name: 'Ware versandt',
    ref: 'WareVersandt',
    elementType: 'bpmn:StartEvent',
  },
  { kind: 'evt_start', id: 'Start_Manual', name: 'Auftrag erledigt' },
]);

/** A third model whose one message has no partner, so its analysis has no pair to judge. */
export const LONELY = 'c/lonely';
export const LONELY_EVENT = `${LONELY}#Event_Lost`;
export const LONELY_XML = process('Process_Cancel', 'Storno', [
  { kind: 'msg_throw', id: 'Event_Lost', name: 'Rechnung storniert', ref: 'Storno' },
]);

/** The app and database of a test file. */
export interface PairApp {
  t: TestApp;
  database: TestDatabase;
}

export const keyOf = (p: { type: string; from: string; to: string }) =>
  `${p.type} ${p.from} ${p.to}`;
export const noLink = (p: Pair, reason = 'no-evidence: nein') => ({ ...p, reason });
export const link = (p: Pair, extra: Parameters<typeof item>[3] = {}) =>
  item(p.type, p.from, p.to, extra);

export async function json<T>(res: Response, status = 200): Promise<T> {
  const text = await res.text();
  expect(res.status, text.slice(0, 800)).toBe(status);
  return JSON.parse(text) as T;
}

/** A project with the sender and the receiver, both queued. */
export class PairFixture {
  readonly key: string;
  readonly base: string;
  readonly owner: Caller;
  readonly t: TestApp;
  readonly database: TestDatabase;
  constructor(app: PairApp, key: string) {
    this.t = app.t;
    this.database = app.database;
    this.key = key;
    this.base = `/api/v1/projects/${key}`;
    this.owner = (path, init) => app.t.asOwner(path, init);
  }

  static async create(app: PairApp, key: string, receiver = RECEIVER_XML): Promise<PairFixture> {
    await app.t.createProject(key);
    expect((await app.t.putModel(key, SENDER, SENDER_XML)).status).toBe(201);
    expect((await app.t.putModel(key, RECEIVER, receiver)).status).toBe(201);
    return new PairFixture(app, key);
  }

  async agent(): Promise<Caller> {
    const { secret } = await this.t.createToken(this.key, ['analyzr:read', 'analyzr:propose']);
    return asAgent(this.t, secret);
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
    gaps?: SubmitAnalysisInput['gaps'],
  ) {
    return submit(
      agent,
      c.taskId,
      submission(c, relations, { noLinks, ...(gaps === undefined ? {} : { gaps }) }),
    );
  }

  /** The open question of a kind about a subject. */
  async question(kind: OpenQuestionKind, subject: string): Promise<OpenQuestion | undefined> {
    const page = await json<OpenQuestionPage>(
      await this.owner(`${this.base}/open-questions?limit=200`),
    );
    return page.items.find((q) => q.kind === kind && q.subject.id === subject);
  }

  private async asked(kind: OpenQuestionKind, subject: string): Promise<OpenQuestion> {
    const question = await this.question(kind, subject);
    if (!question) throw new Error(`no question ${kind} about ${subject}`);
    return question;
  }

  /** A note on an open question. */
  async answer(kind: OpenQuestionKind, subject: string, text: string): Promise<void> {
    const { id } = await this.asked(kind, subject);
    await json(await post(this.owner, `${this.base}/open-questions/${id}/answers`, { text }), 201);
  }

  /**
   * The mark „Liegt außerhalb der Landschaft“ on an open question; returns how to take it back
   * (`by` through another server on the same database).
   */
  async mark(
    kind: OpenQuestionKind,
    subject: string,
    note?: string,
  ): Promise<(by?: Caller) => Promise<void>> {
    const { id } = await this.asked(kind, subject);
    const path = `${this.base}/open-questions/${id}`;
    const { answer } = await json<OpenQuestionActionResult>(
      await post(this.owner, `${path}/actions`, {
        type: 'outside',
        ...(note === undefined ? {} : { note }),
      }),
      201,
    );
    if (answer === null) throw new Error(`no mark on ${kind} about ${subject}`);
    return async (by = this.owner) => {
      await json(await post(by, `${path}/answers/${answer.id}/withdrawal`, {}), 201);
    };
  }

  async relation(pair: Pair): Promise<Relation | undefined> {
    const all: Relation[] = [];
    for (const query of ['', '&status=obsolete']) {
      all.push(
        ...(await json<RelationPage>(await this.owner(`${this.base}/relations?limit=200${query}`)))
          .items,
      );
    }
    return all.find((r) => r.type === pair.type && r.from === pair.from && r.to === pair.to);
  }

  async note(pair: Pair, text: string): Promise<void> {
    const relation = await this.relation(pair);
    if (!relation) throw new Error(`no relation ${keyOf(pair)}`);
    const res = await post(this.owner, `${this.base}/relations/${relation.id}/notes`, { text });
    expect(res.status, await res.clone().text()).toBe(201);
    const after = await this.relation(pair);
    // A note moves neither the status nor the version (a prepared bulk decision stays valid).
    expect([after?.status, after?.version]).toEqual([relation.status, relation.version]);
  }

  async decide(pair: Pair, body: Record<string, unknown>): Promise<Relation> {
    const relation = await this.relation(pair);
    return (
      await json<DecisionResult>(
        await post(this.owner, `${this.base}/relations/${relation?.id ?? ''}/decision`, body),
      )
    ).relation;
  }

  /** Open relations tasks by model: `queued`, `claimed`, `claimed requeue_after`. */
  async open(): Promise<Record<string, string>> {
    const { rows } = await this.database.db.execute(sql`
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
    const { rows } = await this.database.db.execute(sql`
      SELECT e.subject_ref AS key, e.payload->>'reason' AS reason FROM event e
      JOIN project p ON p.id = e.project_id
      WHERE p.key = ${this.key} AND e.type = 'analysis.queued' ORDER BY e.seq OFFSET 2`);
    return (rows as { key: string; reason: string }[]).map((r) => `${r.key}: ${r.reason}`);
  }

  async assignment(c: ClaimedRelationsAnalysis): Promise<string[]> {
    const { rows } = await this.database.db.execute(
      sql`SELECT assignment FROM analysis_task WHERE id = ${c.taskId}`,
    );
    return (rows[0] as { assignment: Pair[] }).assignment.map(keyOf).sort();
  }

  async pairsToJudge(): Promise<number> {
    return (await json<ProjectSummary>(await this.owner(`${this.base}/summary`))).pairsToJudge;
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
export const judgedOf = (input: ClaimInput): string[] =>
  (input.judged ?? [])
    .map((j) => {
      if (!('relation' in j)) return keyOf(j);
      const r = input.relations.find((x) => x.id === j.relation);
      if (!r) throw new Error(`judged relation ${j.relation} is not in relations`);
      return keyOf(r);
    })
    .sort();

export const notesOf = (input: ClaimInput, pair: Pair): string[] | undefined =>
  input.relations.find((r) => keyOf(r) === keyOf(pair))?.notes?.map((n) => n.text);
