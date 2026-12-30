/**
 * The one-time step `offer-release` (M6 S7, migration 0028) against real
 * PostgreSQL and over REST: a release brings new procedure versions, under
 * which no stored judgement is current and nothing is queued by itself. The
 * first start after it offers every live model and every chain with a due
 * process once, also those an agent holds or left behind, each project on
 * its own; a second start queues nothing. What the migration writes is in
 * `migration-release.test.ts`, the read-only demo in `demo-mode.test.ts`.
 */
import {
  MAX_ATTEMPTS,
  LEASE_MINUTES,
  type ApplyAutoAcceptResult,
  type DeclaredProcedure,
  type Placement,
  type PlacementPage,
  type SaveAutoAcceptRuleResult,
} from '@analyzr/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startTestApp, testClock, type TestApp } from '../support/app.ts';
import { createTestDatabase, type TestDatabase } from '../support/db.ts';
import {
  LONELY,
  LONELY_EVENT,
  LONELY_XML,
  MESSAGE,
  PairFixture,
  RECEIVER,
  SENDER,
  SENDER_XML,
  TRIGGER,
  json,
  keyOf,
  link,
  noLink,
  notesOf,
} from '../support/pair-fixture.ts';
import {
  PLACEMENTS_PROCEDURE,
  RELATIONS_PROCEDURE,
  asAgent,
  claim,
  claimPlacement,
  placementSubmission,
  post,
  submission,
  submit,
  submitPlacement,
  type Caller,
} from '../support/pipeline.ts';
import { chain, chainPath } from '../support/value-chain.ts';

const P_SEND = `${SENDER}#Process_Send`;
const P_RECEIVE = `${RECEIVER}#Process_Receive`;
const RELATIONS: DeclaredProcedure = { id: RELATIONS_PROCEDURE.id, version: '9.9.9' };
const PLACEMENTS: DeclaredProcedure = { id: PLACEMENTS_PROCEDURE.id, version: '9.9.9' };
const clock = testClock(new Date('2026-10-08T08:00:00.000Z'));

let database: TestDatabase;
/** The server before the update, and the one after it on the same database. */
let t: TestApp;
let updated: TestApp;

beforeAll(async () => {
  database = await createTestDatabase();
  t = startTestApp(database, { clock });
  updated = startTestApp(database, {
    clock,
    expectedProcedure: () => RELATIONS,
    expectedPlacementProcedure: () => PLACEMENTS,
  });
});

afterAll(async () => {
  await database.drop();
});

const place = (step: string, ref: string) => ({
  step,
  process: ref,
  confidence: 0.8,
  rationale: `Platzierung von ${ref}`,
});
const DOUBT = { process: P_SEND, reason: 'Zwei Schritte passen gleich gut.' };
const GAP = {
  subject: TRIGGER.from,
  kind: 'missing-partner',
  text: 'Wer beginnt danach?',
} as const;

/** A project whose agent judged everything before the update: nothing queued, nothing due. */
class ReleaseFixture {
  readonly f: PairFixture;
  /** The agent, whose server is the one before the update or the one after it. */
  readonly old: Caller;
  readonly agent: Caller;
  constructor(f: PairFixture, secret: string) {
    this.f = f;
    this.old = asAgent(t, secret);
    this.agent = asAgent(updated, secret);
  }

  static async create(key: string): Promise<ReleaseFixture> {
    const f = await PairFixture.create({ t, database }, key);
    const saved = await f.owner(chainPath(key, '/content'), {
      method: 'PUT',
      headers: { 'content-type': 'application/json', 'if-none-match': '*' },
      body: JSON.stringify(
        chain({
          steps: [
            { id: 'step-lager', name: 'Lager' },
            { id: 'step-vertrieb', name: 'Vertrieb' },
          ],
        }),
      ),
    });
    expect(saved.status).toBe(201);
    const { secret } = await t.createToken(key, ['analyzr:read', 'analyzr:propose']);
    const r = new ReleaseFixture(f, secret);
    await r.work(r.old, RELATIONS_PROCEDURE, PLACEMENTS_PROCEDURE);
    return r;
  }

  /** An agent's run: both models and the chain, whatever is queued of them. */
  async work(caller: Caller, relations: DeclaredProcedure, placements: DeclaredProcedure) {
    const [first] = await claim(caller, { projectId: this.f.key, modelKey: SENDER });
    if (!first) throw new Error('no task of the sender');
    const judged = submission(first, [link(MESSAGE)], {
      noLinks: [noLink(TRIGGER)],
      gaps: [GAP],
      procedure: relations,
    });
    await submit(caller, first.taskId, judged);
    const [second] = await claim(caller, { projectId: this.f.key, modelKey: RECEIVER });
    if (!second) throw new Error('no task of the receiver');
    await submit(caller, second.taskId, submission(second, [], { procedure: relations }));
    const [chained] = await claimPlacement(caller, { projectId: this.f.key });
    if (!chained) throw new Error('no placement task');
    const placed = placementSubmission(chained, [place('step-lager', P_RECEIVE)], {
      unsure: [DOUBT],
      procedure: placements,
    });
    expect((await submitPlacement(caller, chained.taskId, placed)).followUp).toBe(false);
    expect(await this.tasks()).toEqual([]);
  }

  /** The migration's row for the project. */
  async list(): Promise<void> {
    await database.db.execute(sql`
      INSERT INTO pending_start_step (project_id, step)
      SELECT id, 'offer-release' FROM project WHERE key = ${this.f.key}`);
  }

  async id(): Promise<string> {
    const { rows } = await database.db.execute<{ id: string }>(
      sql`SELECT id FROM project WHERE key = ${this.f.key}`,
    );
    return rows[0]?.id ?? '';
  }

  /** The open tasks, by model key or `main`: `queued`, `claimed`, `claimed requeue_after`. */
  async tasks(): Promise<string[]> {
    const { rows } = await database.db.execute<{ key: string; state: string; again: boolean }>(sql`
      SELECT coalesce(m.key, v.key) AS key, t.state, t.requeue_after AS again FROM analysis_task t
      JOIN project p ON p.id = t.project_id
      LEFT JOIN model m ON m.id = t.model_id LEFT JOIN value_chain v ON v.id = t.value_chain_id
      WHERE p.key = ${this.f.key} AND t.state IN ('queued', 'claimed') ORDER BY 1, t.seq`);
    return rows.map((r) => `${r.key}: ${r.state}${r.again ? ' requeue_after' : ''}`);
  }

  /** What the project's tasks went through since a seq: `queued a/sender procedure release`. */
  async events(after: number): Promise<string[]> {
    const { rows } = await database.db.execute<{ type: string; key: string; reason: string }>(sql`
      SELECT e.type, coalesce(e.payload->>'modelKey', 'main') AS key, e.payload->>'reason' AS reason
      FROM event e JOIN project p ON p.id = e.project_id
      WHERE p.key = ${this.f.key} AND e.seq > ${after}
        AND e.type IN ('analysis.queued', 'analysis.failed', 'analysis.cancelled') ORDER BY e.seq`);
    return rows.map((r) => `${r.type.replace('analysis.', '')} ${r.key} ${r.reason}`);
  }

  async lastSeq(): Promise<number> {
    const { rows } = await database.db.execute<{ seq: number }>(
      sql`SELECT last_seq::int AS seq FROM project WHERE key = ${this.f.key}`,
    );
    return rows[0]?.seq ?? 0;
  }

  /** The open questions agents' work raises, as a server lists them. */
  async questions(server: TestApp): Promise<string[]> {
    const page = await json<{ items: { source: string; subject: { id: string } }[] }>(
      await server.asOwner(`${this.f.base}/open-questions?limit=200`),
    );
    return page.items
      .filter((q) => q.source === 'gap' || q.source === 'unsure')
      .map((q) => `${q.source} ${q.subject.id}`)
      .sort();
  }
}

const OFFERED = [
  `queued ${SENDER} procedure release`,
  `queued ${RECEIVER} procedure release`,
  'queued main procedure release',
];

describe('the first start after the release', () => {
  it('offers every live model and the chain once, and a later start nothing', async () => {
    const r = await ReleaseFixture.create('idle');
    // A deleted model has nothing to judge.
    expect((await t.putModel('idle', 'c/gone', SENDER_XML)).status).toBe(201);
    const { items } = await json<{ items: { id: string; key: string }[] }>(
      await r.f.owner(`${r.f.base}/models`),
    );
    const gone = items.find((m) => m.key === 'c/gone')?.id ?? '';
    expect((await r.f.owner(`${r.f.base}/models/${gone}`, { method: 'DELETE' })).status).toBe(204);
    for (const left of await claimPlacement(r.old, { projectId: 'idle' })) {
      await submitPlacement(r.old, left.taskId, placementSubmission(left, []));
    }
    const before = await r.lastSeq();

    // The procedures alone queue nothing, and what agents asked leaves the list with them.
    const asked = [`gap ${TRIGGER.from}`, `unsure ${P_SEND}`];
    expect(await r.questions(t)).toEqual(asked);
    expect(await r.questions(updated)).toEqual([]);
    expect(await updated.useCases.offerRelease()).toEqual({ done: 0, failed: [] });
    expect(await r.events(before)).toEqual([]);

    await r.list();
    expect(await updated.useCases.offerRelease()).toEqual({ done: 1, failed: [] });
    expect(await r.events(before)).toEqual(OFFERED);
    expect(await updated.useCases.offerRelease()).toEqual({ done: 0, failed: [] });
    expect(await r.events(before)).toEqual(OFFERED);

    // The agents' run judges everything once, and their questions are back.
    await r.work(r.agent, RELATIONS, PLACEMENTS);
    expect(await r.questions(updated)).toEqual(asked);
    expect(await updated.useCases.offerRelease()).toEqual({ done: 0, failed: [] });
    expect(await r.events(before)).toEqual(OFFERED);
  });

  it('keeps a queued task, and has a claimed one submitted under its version, with one follow-up', async () => {
    const r = await ReleaseFixture.create('claimed');
    const requeued = async (body: Record<string, unknown>) =>
      json(
        await r.f.owner(`${r.f.base}/analyses/requeue`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
      );
    await requeued({ modelKeys: [SENDER, RECEIVER] });
    const [first] = await claim(r.old, { projectId: 'claimed', modelKey: SENDER });
    // A changed step is due again, before the update as well.
    const saved = await r.f.owner(chainPath('claimed', '/content'), {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        'if-match': '"r1"',
      },
      body: JSON.stringify(
        chain({
          steps: [
            { id: 'step-lager', name: 'Lager und Versand' },
            { id: 'step-vertrieb', name: 'Vertrieb' },
          ],
        }),
      ),
    });
    expect(saved.status, await saved.clone().text()).toBe(200);
    const [chained] = await claimPlacement(r.old, { projectId: 'claimed' });
    if (!first || !chained) throw new Error('nothing claimed');
    expect([first.procedure, chained.procedure]).toEqual([
      RELATIONS_PROCEDURE,
      PLACEMENTS_PROCEDURE,
    ]);

    const before = await r.lastSeq();
    await r.list();
    expect(await updated.useCases.offerRelease()).toEqual({ done: 1, failed: [] });
    expect(await r.events(before)).toEqual([]);
    expect(await r.tasks()).toEqual([
      `${SENDER}: claimed requeue_after`,
      `${RECEIVER}: queued`,
      'main: claimed requeue_after',
    ]);

    // Their agents hand in what they judged under the version their claim named.
    await submit(
      r.agent,
      first.taskId,
      submission(first, [link(MESSAGE)], { noLinks: [noLink(TRIGGER)] }),
    );
    const placed = placementSubmission(chained, [place('step-lager', P_RECEIVE)], {
      unsure: [DOUBT],
    });
    expect((await submitPlacement(r.agent, chained.taskId, placed)).followUp).toBe(true);
    expect(await r.events(before)).toEqual([
      `queued ${SENDER} procedure release`,
      'queued main follow-up',
    ]);
    // The follow-up's claim is assigned both pairs again, and brings no further one.
    const [again] = await claim(r.agent, { projectId: 'claimed', modelKey: SENDER });
    if (!again) throw new Error('no follow-up');
    expect(again.procedure).toEqual(RELATIONS);
    expect(await r.f.assignment(again)).toEqual([keyOf(MESSAGE), keyOf(TRIGGER)].sort());
    await submit(
      r.agent,
      again.taskId,
      submission(again, [link(MESSAGE)], { noLinks: [noLink(TRIGGER)], procedure: RELATIONS }),
    );
    const [chainedAgain] = await claimPlacement(r.agent, { projectId: 'claimed' });
    if (!chainedAgain) throw new Error('no follow-up of the chain');
    const done = placementSubmission(chainedAgain, [place('step-lager', P_RECEIVE)], {
      unsure: [DOUBT],
      procedure: PLACEMENTS,
    });
    expect((await submitPlacement(r.agent, chainedAgain.taskId, done)).followUp).toBe(false);
    expect(await r.tasks()).toEqual([`${RECEIVER}: queued`]);
  });

  it('keeps what a claim from before it confirms word for word, with the notes on it', async () => {
    const r = await ReleaseFixture.create('confirmed');
    const requeued = async (modelKeys: string[]) =>
      json(await post(r.f.owner, `${r.f.base}/analyses/requeue`, { modelKeys }));
    const claimed = async (caller: Caller) => {
      const [task] = await claim(caller, { projectId: 'confirmed', modelKey: SENDER });
      if (!task) throw new Error('no task of the sender');
      return task;
    };
    const confirm = async (caller: Caller, procedure = RELATIONS_PROCEDURE) => {
      const c = await claimed(caller);
      return submit(caller, c.taskId, submission(c, [link(TRIGGER)], { procedure }));
    };
    const placements = async () =>
      (
        await json<{ items: Placement[] }>(
          await r.f.owner(chainPath('confirmed', '/placements?limit=200')),
        )
      ).items.map((p) => `${p.elementId} ${p.status}`);

    // An agent's link and its placement, each with a person's note.
    await requeued([SENDER]);
    await confirm(r.old);
    await r.f.note(TRIGGER, 'Nur bei Paketversand.');
    await confirm(r.old);
    const [placed] = (
      await json<{ items: Placement[] }>(
        await r.f.owner(chainPath('confirmed', '/placements?limit=200')),
      )
    ).items;
    await json(
      await post(r.f.owner, chainPath('confirmed', `/placements/${placed?.id ?? ''}/notes`), {
        text: 'Bitte prüfen.',
      }),
      201,
    );
    await requeued([SENDER]);
    const held = await claimed(r.old);
    const [chained] = await claimPlacement(r.old, { projectId: 'confirmed' });
    if (!chained) throw new Error('no placement task');
    await r.list();
    expect(await updated.useCases.offerRelease()).toEqual({ done: 1, failed: [] });

    // The same items once more, after the update: nothing new, and nothing goes.
    const linked = await submit(r.agent, held.taskId, submission(held, [link(TRIGGER)]));
    expect(linked.items).toMatchObject([{ result: 'duplicate', status: 'proposed' }]);
    expect(linked.withdrawn).toBe(0);
    const body = placementSubmission(chained, [place('step-lager', P_RECEIVE)]);
    expect(await submitPlacement(r.agent, chained.taskId, body)).toMatchObject({
      placements: { items: [{ result: 'duplicate', status: 'proposed' }] },
      withdrawn: 0,
      followUp: true,
    });

    // The follow-ups judge both again, with the notes, and nothing is left due.
    const again = await claimed(r.agent);
    expect(notesOf(again.input, TRIGGER)).toEqual(['Nur bei Paketversand.']);
    expect(await r.f.assignment(again)).toEqual([keyOf(MESSAGE), keyOf(TRIGGER)].sort());
    const both = submission(again, [link(MESSAGE), link(TRIGGER)], { procedure: RELATIONS });
    expect(await submit(r.agent, again.taskId, both)).toMatchObject({
      counts: { applied: 2 },
      uncovered: { count: 0 },
    });
    const [chainedAgain] = await claimPlacement(r.agent, { projectId: 'confirmed' });
    if (!chainedAgain) throw new Error('no follow-up of the chain');
    const process = chainedAgain.input.processes.find((p) => p.process === P_RECEIVE);
    expect(process?.proposals).toHaveLength(1);
    expect(JSON.stringify(process)).toContain('Bitte prüfen.');
    const last = placementSubmission(chainedAgain, [place('step-lager', P_RECEIVE)], {
      unsure: [DOUBT],
      procedure: PLACEMENTS,
    });
    expect(await submitPlacement(r.agent, chainedAgain.taskId, last)).toMatchObject({
      followUp: false,
    });
    expect(await placements()).toEqual(['step-lager proposed']);
    expect(await r.tasks()).toEqual([`${RECEIVER}: queued`]);
    const chainNow = await json<{ pipeline?: { due: number } }>(
      await updated.asOwner(chainPath('confirmed')),
    );
    expect(chainNow.pipeline?.due ?? 0).toBe(0);
  });

  it('leaves a model its one offer when the mark that had queued it is taken back', async () => {
    const r = await ReleaseFixture.create('marked');
    expect((await t.putModel('marked', LONELY, LONELY_XML)).status).toBe(201);
    const [first] = await claim(r.old, { projectId: 'marked', modelKey: LONELY });
    if (!first) throw new Error('no task of the third model');
    expect(await r.f.assignment(first)).toEqual([]);
    const lost = { ...GAP, subject: LONELY_EVENT };
    await submit(r.old, first.taskId, submission(first, [], { gaps: [lost] }));
    // The mark has its gap analysed again, and the update finds that task waiting.
    const withdraw = await r.f.mark('message-partner-missing', LONELY_EVENT);
    const waiting = `${LONELY}: queued`;
    expect(await r.tasks()).toContain(waiting);
    await r.list();
    expect(await updated.useCases.offerRelease()).toEqual({ done: 1, failed: [] });
    // Nothing is left to judge, but nobody has analysed the model under the new procedure.
    await withdraw((path, init) => updated.asOwner(path, init));
    expect(await r.tasks()).toContain(waiting);
  });

  it('offers a task whose last lease ran out, which nobody could claim again', async () => {
    const r = await ReleaseFixture.create('expired');
    expect((await t.putModel('expired', 'c/other', SENDER_XML)).status).toBe(201);
    // The upload made the chain due, too: judged, so nothing below claims in the project.
    for (const left of await claimPlacement(r.old, { projectId: 'expired' })) {
      await submitPlacement(r.old, left.taskId, placementSubmission(left, []));
    }
    const body = { projectId: 'expired', modelKey: 'c/other' };
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      expect(await claim(r.old, body)).toHaveLength(1);
      clock.advance((LEASE_MINUTES + 1) * 60_000);
    }
    const before = await r.lastSeq();
    await r.list();
    expect(await updated.useCases.offerRelease()).toEqual({ done: 1, failed: [] });
    expect((await r.events(before)).filter((e) => e.includes('c/other'))).toEqual([
      `failed c/other lease expired ${MAX_ATTEMPTS} times`,
      'queued c/other procedure release',
    ]);
    expect(await claim(r.agent, body)).toHaveLength(1);
  });

  it('keeps a failing project on the list, for the next start, and does the others', async () => {
    const broken = await ReleaseFixture.create('broken');
    const next = await ReleaseFixture.create('next');
    await broken.list();
    await next.list();
    const brokenId = await broken.id();
    expect(brokenId < (await next.id())).toBe(true);
    const before = { broken: await broken.lastSeq(), next: await next.lastSeq() };
    // The chain's task, the last thing the step writes: the models' tasks go with it.
    await database.db.execute(
      sql.raw(`
        CREATE FUNCTION test_break_offer() RETURNS trigger LANGUAGE plpgsql AS
          $$ BEGIN RAISE EXCEPTION 'broken'; END $$;
        CREATE TRIGGER test_break_offer BEFORE INSERT ON analysis_task FOR EACH ROW
          WHEN (NEW.project_id = '${brokenId}' AND NEW.kind = 'placement')
          EXECUTE FUNCTION test_break_offer();`),
    );
    try {
      expect(await updated.useCases.offerRelease()).toMatchObject({
        done: 1,
        failed: [{ projectId: brokenId }],
      });
    } finally {
      await database.db.execute(sql`DROP FUNCTION test_break_offer CASCADE`);
    }
    expect(await next.events(before.next)).toEqual(OFFERED);
    expect(await broken.events(before.broken)).toEqual([]);
    expect(await updated.useCases.offerRelease()).toEqual({ done: 1, failed: [] });
    expect(await broken.events(before.broken)).toEqual(OFFERED);
  });
});

describe('auto-accept rules after the release', () => {
  /** Rules enabled after the agent proposed: what it left open waits for "apply". */
  async function withRules(r: ReleaseFixture): Promise<Record<string, string>> {
    const ids: Record<string, string> = {};
    for (const [kind, tier] of [
      ['relation', 'key'],
      ['relation', 'lexical'],
      ['placement', 'lexical'],
      ['placement', 'semantic'],
    ] as const) {
      const draft = { name: `${kind} ${tier}`, kind, tier, minConfidence: 0.5, enabled: true };
      const { rule } = await json<SaveAutoAcceptRuleResult>(
        await post(r.f.owner, `${r.f.base}/auto-accept-rules`, draft),
        201,
      );
      ids[draft.name] = rule.id;
    }
    return ids;
  }
  const placements = async (r: ReleaseFixture) => {
    const page = await json<PlacementPage>(
      await r.f.owner(chainPath(r.f.key, '/placements?limit=200')),
    );
    return page.items.map((p) => `${p.elementId} ${p.process} ${p.status}`).sort();
  };

  it.each([
    ['same', 0.8],
    ['other', 0.95],
  ])('leave what stood open to "apply", with the %s confidence', async (which, confidence) => {
    const r = await ReleaseFixture.create(`rules-${which}`);
    const rules = await withRules(r);
    await r.list();
    expect(await updated.useCases.offerRelease()).toEqual({ done: 1, failed: [] });

    // The open link once more, and one the agent finds only now.
    const [first] = await claim(r.agent, { projectId: r.f.key, modelKey: SENDER });
    if (!first) throw new Error('no task of the sender');
    const links = [link(MESSAGE, { confidence }), link(TRIGGER)];
    const linked = await submit(
      r.agent,
      first.taskId,
      submission(first, links, { procedure: RELATIONS }),
    );
    expect(linked.counts.applied).toBe(2);
    expect((await r.f.relation(MESSAGE))?.status).toBe('proposed');
    expect((await r.f.relation(TRIGGER))?.status).toBe('accepted');

    const [chained] = await claimPlacement(r.agent, { projectId: r.f.key });
    if (!chained) throw new Error('no placement task');
    const items = [
      { ...place('step-lager', P_RECEIVE), confidence },
      place('step-vertrieb', P_SEND),
    ];
    const placed = placementSubmission(chained, items, { procedure: PLACEMENTS });
    const outcome = await submitPlacement(r.agent, chained.taskId, placed);
    expect(outcome.placements.counts.applied).toBe(2);
    expect(await placements(r)).toEqual([
      `step-lager ${P_RECEIVE} proposed`,
      `step-vertrieb ${P_SEND} accepted`,
    ]);

    // "Apply" lists and accepts what the rules left.
    const waiting: string[] = [];
    for (const [name, id] of Object.entries(rules)) {
      const dry = await json<ApplyAutoAcceptResult>(
        await post(
          (path, init) => updated.asOwner(path, init),
          `${r.f.base}/auto-accept-rules/${id}/apply?dryRun=true`,
          {},
        ),
      );
      if (dry.count > 0) waiting.push(`${name}: ${dry.count}`);
    }
    expect(waiting).toEqual(['relation key: 1', expect.stringMatching(/^placement \w+: 1$/)]);
  });

  /** Offered, and the open link judged once more under the release: still open. */
  async function judgedAnew(key: string): Promise<ReleaseFixture> {
    const r = await ReleaseFixture.create(key);
    await withRules(r);
    await r.list();
    await updated.useCases.offerRelease();
    return r;
  }
  const relate = async (r: ReleaseFixture, agent: Caller, taskId: string, body: unknown) => {
    await submit(agent, taskId, body as Parameters<typeof submit>[2]);
    return (await r.f.relation(MESSAGE))?.status;
  };

  it('leave it open also when an agent that ran late judges it a second time', async () => {
    const r = await judgedAnew('rules-late');
    const { secret } = await t.createToken(r.f.key, ['analyzr:read', 'analyzr:propose']);
    const other = asAgent(updated, secret);
    const [late] = await claim(r.agent, { projectId: r.f.key, modelKey: SENDER });
    if (!late) throw new Error('no task of the sender');
    const [first] = await claim(other, { projectId: r.f.key, modelKey: RECEIVER });
    if (!first) throw new Error('no task of the receiver');
    const again = { procedure: RELATIONS };
    expect(await relate(r, other, first.taskId, submission(first, [link(MESSAGE)], again))).toBe(
      'proposed',
    );
    expect(await relate(r, r.agent, late.taskId, submission(late, [link(MESSAGE)], again))).toBe(
      'proposed',
    );
  });
});
