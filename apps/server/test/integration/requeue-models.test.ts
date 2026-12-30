/**
 * Offering models to agents again (`requeueAfterLoss`: a revoked token, a
 * release, an answer), against real PostgreSQL: the multi-row statements leave
 * the tasks and events that one read and one write per model left, for models
 * in every state, and their number does not grow with the models.
 */
import type { ProjectId, PutModelResult } from '@analyzr/contracts';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createStore } from '../../src/db/store.ts';
import type { Actor } from '../../src/domain/actor.ts';
import { queueTask, requeueAfterLoss, type RelationsQueueReason } from '../../src/domain/ingest.ts';
import type { Tx } from '../../src/domain/ports.ts';
import { startTestApp, type TestApp } from '../support/app.ts';
import { createTestDatabase, type TestDatabase } from '../support/db.ts';
import { asAgent, claim, submission, submit } from '../support/pipeline.ts';
import { SENDER_XML } from '../support/pair-fixture.ts';

let database: TestDatabase;
let t: TestApp;
let projectId: ProjectId;
let actor: Actor;

const P = 'requeue';
const DONE = Array.from({ length: 12 }, (_, i) => `d/done-${String(i)}`);
const OPEN = ['a/claimed', 'b/queued'];
const GONE = 'c/deleted';

beforeAll(async () => {
  database = await createTestDatabase();
  t = startTestApp(database);
  projectId = (await t.createProject(P)).id;
  const ids = new Map<string, string>();
  for (const key of [...OPEN, GONE, ...DONE]) {
    const res = await t.putModel(P, key, SENDER_XML);
    expect(res.status).toBe(201);
    ids.set(key, ((await res.json()) as PutModelResult).model.id);
  }
  const agent = asAgent(t, (await t.createToken(P, ['analyzr:read', 'analyzr:propose'])).secret);
  for (const modelKey of [...DONE, 'a/claimed']) {
    const [c] = await claim(agent, { projectId: P, modelKey });
    if (!c) throw new Error(`no task for ${modelKey}`);
    if (modelKey !== 'a/claimed') await submit(agent, c.taskId, submission(c, []));
  }
  const gone = await t.asOwner(`/api/v1/projects/${P}/models/${ids.get(GONE) ?? ''}`, {
    method: 'DELETE',
  });
  expect(gone.status).toBe(204);
  const { rows } = await database.db.execute<{ id: string }>(
    sql`SELECT principal_id AS id FROM membership WHERE project_id = ${projectId} AND role = 'owner'`,
  );
  actor = { principalId: rows[0]?.id, clientId: 'analyzr-web' } as Actor;
});

afterAll(async () => {
  await database.drop();
});

/** As it was: every model read and written on its own. */
async function oneByOne(tx: Tx, keys: readonly string[], reason: RelationsQueueReason) {
  for (const key of [...new Set(keys)].sort()) {
    const model = await tx.models.findByKey(projectId, key);
    if (!model?.headRevisionId || model.deletedSeq !== null) continue;
    const open = await tx.tasks.latest(projectId, model.id, ['queued', 'claimed']);
    if (open?.state === 'claimed' || (open && reason === 'judgement withdrawn')) {
      await tx.tasks.setRequeueAfter(projectId, open.id);
    }
    if (open) continue;
    const head = await tx.revisions.findInProject(projectId, model.id, model.headRevisionId);
    if (head) await queueTask(tx, actor, projectId, model, head, reason);
  }
}

class Rollback extends Error {}

/** What a write leaves of tasks and events (task ids are random), and its statements; undone. */
async function leaves(write: (tx: Tx) => Promise<void>) {
  let left: { tasks: unknown[]; events: unknown[]; statements: number } | undefined;
  await database.db
    .transaction(async (conn) => {
      const spy = vi.spyOn(pg.Client.prototype, 'query');
      let statements: number;
      try {
        await createStore(conn).write(write);
        statements = spy.mock.calls.length;
      } finally {
        spy.mockRestore();
      }
      const tasks = await conn.execute(sql`
        SELECT m.key, t.state, t.requeue_after, t.seq::int, t.revision_id, t.facts_hash, t.kind,
          t.subject_kind, t.attempts, t.assignment, e.payload->>'taskId' = t.id AS named
        FROM analysis_task t JOIN model m ON m.id = t.model_id
        LEFT JOIN event e ON e.project_id = t.project_id AND e.seq = t.seq
        WHERE t.project_id = ${projectId} ORDER BY t.seq`);
      const events = await conn.execute(sql`
        SELECT seq::int, type, principal_id, client_id, subject_ref, payload - 'taskId' AS payload
        FROM event WHERE project_id = ${projectId} ORDER BY seq`);
      left = { tasks: tasks.rows, events: events.rows, statements };
      throw new Rollback();
    })
    .catch((err: unknown) => {
      if (!(err instanceof Rollback)) throw err;
    });
  if (!left) throw new Error('nothing was read');
  return left;
}

describe('requeueAfterLoss', () => {
  const keys = [...DONE].reverse().concat(OPEN, GONE, 'x/unknown', DONE.slice(0, 2));

  it.each<RelationsQueueReason>(['judgement withdrawn', 'human note', 'procedure release'])(
    'leaves what one write per model left (%s)',
    async (reason) => {
      const now = await leaves((tx) => requeueAfterLoss(tx, actor, projectId, keys, reason));
      const before = await leaves((tx) => oneByOne(tx, keys, reason));
      expect(now.tasks).toEqual(before.tasks);
      expect(now.events).toEqual(before.events);
      const queued = (now.tasks as { key: string; state: string; requeue_after: boolean }[])
        .filter((r) => r.state === 'queued' || r.state === 'claimed')
        .map((r) => `${r.key} ${r.state}${r.requeue_after ? ' requeue_after' : ''}`);
      expect(queued.sort()).toEqual(
        [
          'a/claimed claimed requeue_after',
          `b/queued queued${reason === 'judgement withdrawn' ? ' requeue_after' : ''}`,
          ...DONE.map((k) => `${k} queued`),
        ].sort(),
      );
      expect(now.statements).toBeLessThan(before.statements);
    },
  );

  it('needs no more statements for many models than for one', async () => {
    const reason = 'procedure release';
    const run = (of: readonly string[]) =>
      leaves((tx) => requeueAfterLoss(tx, actor, projectId, of, reason));
    const one = await run(DONE.slice(0, 1));
    expect((await run(DONE)).statements).toBe(one.statements);
    expect((await run([])).statements).toBeLessThan(one.statements);
  });
});
