/**
 * The recompute's multi-row writes on a real PostgreSQL (owner decision 35):
 * `events.appendMany`, `relations.insertMany`, `relations.updateMany` and
 * `assertions.insertMany` across chunk boundaries (3,500 rows, statements of
 * up to 1,000), each row as the one-row statement wrote it; `updateMany`
 * with patches of different fields in one call (one statement per group of
 * fields), and its refusals: an id twice, an id that is no relation of the
 * project, in a later chunk too, roll the whole transaction back.
 */
import { newId, type PrincipalId, type ProjectId, type RelationId } from '@analyzr/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createStore } from '../../src/db/store.ts';
import type { AssertionRecord, EventInput, RelationRecord, Tx } from '../../src/domain/ports.ts';
import { startTestApp, type TestApp } from '../support/app.ts';
import { createTestDatabase, type TestDatabase } from '../support/db.ts';

let database: TestDatabase;
let t: TestApp;
let projectId: ProjectId;
let otherProjectId: ProjectId;
let principalId: PrincipalId;

beforeAll(async () => {
  database = await createTestDatabase();
  t = startTestApp(database);
  projectId = (await t.createProject('batch')).id;
  otherProjectId = (await t.createProject('batch-other')).id;
  const [principal] = (
    await database.db.execute<{ id: PrincipalId }>(
      sql`SELECT id FROM principal ORDER BY id LIMIT 1`,
    )
  ).rows;
  if (!principal) throw new Error('a principal');
  principalId = principal.id;
});

afterAll(async () => {
  await database.drop();
});

/** Rows per test: four chunks of inserts, and each of `updateMany`'s three groups crosses one. */
const N = 3500;
const write = <T>(fn: (tx: Tx) => Promise<T>) => createStore(database.db).write(fn);

/** `n` new relations of the project, ids in ascending order, as a recompute inserts them. */
function relations(n: number, project: ProjectId, prefix: string) {
  const ids = Array.from({ length: n }, () => newId('relation')).sort();
  return ids.map((id, i): Omit<RelationRecord, 'createdAt' | 'updatedAt'> => ({
    id,
    projectId: project,
    type: 'message',
    fromRef: `${prefix}/send#T_${String(i).padStart(4, '0')}`,
    toRef: `${prefix}/receive#C_${String(i).padStart(4, '0')}`,
    status: 'proposed',
    endpointState: 'ok',
    tier: 'key',
    confidence: 1,
    version: 1,
    attrs: { messageName: `Nachricht ${i}`, umlaut: 'Größe „x“' },
    fromFp: `f${i}`,
    toFp: `t${i}`,
  }));
}

const event = (i: number, subjectRef: string): EventInput => ({
  type: 'relation.proposed',
  principalId,
  clientId: null,
  subjectRef,
  payload: { i },
});

async function rows<T extends Record<string, unknown>>(query: ReturnType<typeof sql>) {
  return (await database.db.execute<T>(query)).rows;
}

describe('multi-row writes across chunk boundaries (3,500 rows)', () => {
  const inserted = relations(N, '' as ProjectId, 'chunk');

  it('appends events with dense seqs in order, and inserts relations and assertions', async () => {
    const before = (
      await rows<{ last_seq: number }>(
        sql`SELECT last_seq::int AS last_seq FROM project WHERE id = ${projectId}`,
      )
    )[0]?.last_seq;
    if (before === undefined) throw new Error('project');
    const own = inserted.map((r) => ({ ...r, projectId }));
    const seqs = await write(async (tx) => {
      await tx.relations.insertMany(own);
      const seqs = await tx.events.appendMany(
        projectId,
        own.map((r, i) => event(i, r.id)),
      );
      const ids = Array.from({ length: N }, () => newId('assertion')).sort();
      await tx.assertions.insertMany(
        own.map((r, i): AssertionRecord => ({
          id: ids[i]!,
          projectId,
          relationId: r.id,
          seq: seqs[i]!,
          kind: 'proposal',
          verdict: null,
          sourceKind: 'rule',
          principalId,
          clientId: null,
          declared: null,
          submissionId: null,
          tier: 'key',
          confidence: 1,
          rationale: null,
          evidence: null,
          question: null,
          label: null,
          linkedRelationId: null,
          fromFp: r.fromFp,
          toFp: r.toFp,
          fromHash: null,
          toHash: null,
        })),
      );
      return seqs;
    });
    expect(seqs).toEqual(Array.from({ length: N }, (_, i) => before + 1 + i));
    expect(
      (
        await rows<{ last_seq: number }>(
          sql`SELECT last_seq::int AS last_seq FROM project WHERE id = ${projectId}`,
        )
      )[0]?.last_seq,
    ).toBe(before + N);
    const events = await rows<{ seq: number; subject_ref: string; payload: { i: number } }>(
      sql`SELECT seq::int AS seq, subject_ref, payload FROM event WHERE project_id = ${projectId} AND seq > ${before} ORDER BY seq`,
    );
    expect(events.map((e) => [e.seq, e.subject_ref, e.payload.i])).toEqual(
      own.map((r, i) => [before + 1 + i, r.id, i]),
    );

    const stored = await write((tx) => tx.relations.all(projectId));
    expect(stored).toHaveLength(N);
    const byId = new Map(stored.map((r) => [r.id, r]));
    for (const r of own) {
      expect(byId.get(r.id)).toMatchObject({ ...r, attrs: r.attrs });
    }
    const assertions = await write((tx) => tx.assertions.listForProject(projectId));
    expect(assertions.map((a) => [a.relationId, a.seq])).toEqual(
      own.map((r, i) => [r.id, before + 1 + i]),
    );
  });

  it('updates in groups of the same fields, each row once, version + 1', async () => {
    const own = inserted.map((r) => ({ ...r, projectId }));
    // Three groups of fields, interleaved, of 1,167, 1,167 and 1,166 patches: each group
    // crosses a chunk boundary (1,000) of its own; values with nulls, JSON and quotes.
    const patches = own.map((r, i) => {
      switch (i % 3) {
        case 0:
          return { id: r.id, patch: { status: 'obsolete' as const, confidence: null } };
        case 1:
          return { id: r.id, patch: { attrs: { messageName: `Neu ${i}`, quote: "it's „x“" } } };
        default:
          return {
            id: r.id,
            patch: {
              status: 'proposed' as const,
              endpointState: 'changed' as const,
              tier: 'lexical' as const,
              confidence: 0.25,
              fromFp: null,
              toFp: `t${i}'`,
              // An undefined field is no field: this patch is in the group above.
              attrs: undefined,
            },
          };
      }
    });
    // Each group is larger than one statement's chunk (`UPDATE_CHUNK`, 1,000 rows).
    for (const group of [0, 1, 2]) {
      expect(patches.filter((_, i) => i % 3 === group).length).toBeGreaterThan(1000);
    }
    await write((tx) => tx.relations.updateMany(projectId, patches));
    const byId = new Map((await write((tx) => tx.relations.all(projectId))).map((r) => [r.id, r]));
    own.forEach((r, i) => {
      const stored = byId.get(r.id);
      expect(stored?.version).toBe(2);
      if (i % 3 === 0) {
        expect(stored).toMatchObject({ status: 'obsolete', confidence: null, attrs: r.attrs });
      } else if (i % 3 === 1) {
        expect(stored).toMatchObject({
          status: 'proposed',
          confidence: 1,
          attrs: { messageName: `Neu ${i}`, quote: "it's „x“" },
        });
      } else {
        expect(stored).toMatchObject({
          status: 'proposed',
          endpointState: 'changed',
          tier: 'lexical',
          confidence: 0.25,
          fromFp: null,
          toFp: `t${i}'`,
          attrs: r.attrs,
        });
      }
    });
    // A patch without fields moves the version only; no patches write nothing.
    await write((tx) => tx.relations.updateMany(projectId, [{ id: own[0]!.id, patch: {} }]));
    await write((tx) => tx.relations.updateMany(projectId, []));
    const first = (await write((tx) => tx.relations.findInProject(projectId, own[0]!.id)))!;
    expect(first).toMatchObject({ version: 3, status: 'obsolete' });
  });

  it('refuses an id twice before writing anything', async () => {
    const [a, b] = inserted;
    if (!a || !b) throw new Error('two relations');
    await expect(
      write((tx) =>
        tx.relations.updateMany(projectId, [
          { id: a.id, patch: { status: 'held' } },
          { id: b.id, patch: { status: 'held' } },
          { id: a.id, patch: { confidence: 0.5 } },
        ]),
      ),
    ).rejects.toThrow('relations.updateMany: an id more than once');
    const stored = await write((tx) => tx.relations.findInProject(projectId, a.id));
    expect(stored?.status).not.toBe('held');
  });

  it('refuses an id of no relation of the project, also in a later chunk, and rolls back', async () => {
    const versions = async () =>
      new Map((await write((tx) => tx.relations.all(projectId))).map((r) => [r.id, r.version]));
    const before = await versions();
    const unknown = newId('relation');
    const foreign = relations(1, otherProjectId, 'foreign')[0]!;
    await write((tx) => tx.relations.insertMany([foreign]));
    for (const stray of [unknown, foreign.id] as RelationId[]) {
      // 1,999 good patches in two chunks first: the second chunk fails, the first rolls back.
      const patches = [
        ...inserted.slice(0, 1999).map((r) => ({ id: r.id, patch: { status: 'held' as const } })),
        { id: stray, patch: { status: 'held' as const } },
      ];
      await expect(write((tx) => tx.relations.updateMany(projectId, patches))).rejects.toThrow(
        'relations.updateMany: 999 of 1000 relations found',
      );
      expect(await versions()).toEqual(before);
    }
    expect(
      (await write((tx) => tx.relations.findInProject(otherProjectId, foreign.id)))?.version,
    ).toBe(1);
  });
});
