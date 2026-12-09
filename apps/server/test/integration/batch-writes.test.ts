/**
 * The recompute's multi-row writes on a real PostgreSQL (owner decision 35):
 * `events.appendMany`, `relations.insertMany`, `relations.updateMany` and
 * `assertions.insertMany` across chunk boundaries (3,500 rows, statements of
 * up to 1,000), each row as the one-row statement wrote it; `updateMany`
 * with patches of different fields in one call (one statement per group of
 * fields), each row's version and `updated_at` moved as the one-row update
 * moves them, and its refusals: an id twice, an id that is no relation of the
 * project, in a later chunk too, roll the whole transaction back. The same
 * for the rule tier's placements (review of 2026-12-08, „Batchen, Grenze
 * bleibt“): `placements.insertMany`, `placements.updateMany` and
 * `placementAssertions.insertMany`.
 */
import {
  newId,
  type PlacementId,
  type PrincipalId,
  type ProjectId,
  type Ref,
  type RelationId,
  type ValueChainId,
} from '@analyzr/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createStore } from '../../src/db/store.ts';
import type {
  AssertionRecord,
  EventInput,
  PlacementAssertionRecord,
  PlacementPatch,
  PlacementRecord,
  RelationRecord,
  Tx,
} from '../../src/domain/ports.ts';
import { startTestApp, type TestApp } from '../support/app.ts';
import { createTestDatabase, type TestDatabase } from '../support/db.ts';
import { chainDoc } from '../support/value-chain.ts';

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

/** The latest `updated_at` of a table's rows of the project, to microseconds. */
async function lastUpdate(table: 'relation' | 'placement'): Promise<string> {
  const [row] = await rows<{ at: string }>(
    sql`SELECT max(updated_at)::text AS at FROM ${sql.raw(table)} WHERE project_id = ${projectId}`,
  );
  if (!row) throw new Error(`no ${table}`);
  return row.at;
}

/** How many of a table's rows of the project were not updated after `at`. */
async function notUpdatedSince(table: 'relation' | 'placement', at: string): Promise<number> {
  const [row] = await rows<{ n: number }>(
    sql`SELECT count(*)::int AS n FROM ${sql.raw(table)}
        WHERE project_id = ${projectId} AND updated_at <= ${at}::timestamptz`,
  );
  return row?.n ?? -1;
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
    const insertedAt = await lastUpdate('relation');
    await write((tx) => tx.relations.updateMany(projectId, patches));
    // Every row's updated_at moved, as relations.update moves it.
    expect(await notUpdatedSince('relation', insertedAt)).toBe(0);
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

describe('the rule tier’s placements in multi-row writes (3,500 rows)', () => {
  let chainId: ValueChainId;
  let placements: Omit<PlacementRecord, 'createdAt' | 'updatedAt'>[];

  beforeAll(async () => {
    // A placement needs its step generation (`placement_step_fk`): one step, 3,500 processes.
    const res = await t.asOwner('/api/v1/projects/batch/value-chains', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key: 'main', content: chainDoc('Kette', [['s1', 'Schritt']]) }),
    });
    expect(res.status, await res.clone().text()).toBe(201);
    const [chain] = await rows<{ id: ValueChainId }>(
      sql`SELECT id FROM value_chain WHERE project_id = ${projectId}`,
    );
    if (!chain) throw new Error('chain');
    chainId = chain.id;
    const ids = Array.from({ length: N }, () => newId('placement')).sort();
    placements = ids.map((id, i) => ({
      id,
      projectId,
      valueChainId: chainId,
      elementId: 's1',
      generation: 1,
      processRef: `p${String(i).padStart(4, '0')}/modell#P` as Ref,
      status: 'proposed',
      endpointState: 'ok',
      tier: 'key',
      confidence: 1,
      version: 1,
      stepFp: `s${i}`,
      processFp: `p${i}'`,
    }));
  });

  it('inserts placements and their assertions with the events’ seqs', async () => {
    const seqs = await write(async (tx) => {
      const seqs = await tx.events.appendMany(
        projectId,
        placements.map((p, i) => event(i, p.id)),
      );
      await tx.placements.insertMany(placements);
      const ids = Array.from({ length: N }, () => newId('placementAssertion')).sort();
      await tx.placementAssertions.insertMany(
        placements.map((p, i): PlacementAssertionRecord => ({
          id: ids[i]!,
          projectId,
          placementId: p.id,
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
          rationale: `Schlüsselregel ${i}: „x“`,
          evidence: [p.processRef, 'step:s1'],
          question: null,
          label: null,
          linkedPlacementId: null,
          stepFp: p.stepFp,
          processFp: p.processFp,
          stepHash: null,
          processHash: null,
        })),
      );
      return seqs;
    });
    const stored = await write((tx) => tx.placements.forChain(projectId, chainId));
    expect(stored).toHaveLength(N);
    const byId = new Map(stored.map((p) => [p.id, p]));
    for (const p of placements) expect(byId.get(p.id)).toMatchObject(p);
    const assertions = await write((tx) => tx.placementAssertions.listForChain(projectId, chainId));
    expect(assertions.map((a) => [a.placementId, a.seq, a.evidence])).toEqual(
      placements.map((p, i) => [p.id, seqs[i], [p.processRef, 'step:s1']]),
    );
  });

  it('updates in groups of the same fields across chunks, each row once, version + 1', async () => {
    // As the rule tier's refresh writes them: every field; and a group with one field.
    // 1,750 patches each, so both cross a chunk boundary.
    const patches = placements.map(({ id }, i): { id: PlacementId; patch: PlacementPatch } =>
      i % 2 === 0
        ? {
            id,
            patch: {
              status: 'obsolete',
              endpointState: 'changed',
              tier: 'lexical',
              confidence: null,
              stepFp: null,
              processFp: `neu ${i}'`,
            },
          }
        : { id, patch: { status: 'accepted', tier: undefined } },
    );
    const insertedAt = await lastUpdate('placement');
    await write((tx) => tx.placements.updateMany(projectId, patches));
    // Every row's updated_at moved, as placements.update moves it.
    expect(await notUpdatedSince('placement', insertedAt)).toBe(0);
    const byId = new Map(
      (await write((tx) => tx.placements.forChain(projectId, chainId))).map((p) => [p.id, p]),
    );
    placements.forEach((p, i) => {
      expect(byId.get(p.id)).toMatchObject(
        i % 2 === 0
          ? {
              version: 2,
              status: 'obsolete',
              endpointState: 'changed',
              tier: 'lexical',
              confidence: null,
              stepFp: null,
              processFp: `neu ${i}'`,
            }
          : { ...p, version: 2, status: 'accepted' },
      );
    });
  });

  it('refuses an id twice, and an id of no placement in a later chunk, rolling back', async () => {
    const versions = async () =>
      new Map(
        (await write((tx) => tx.placements.forChain(projectId, chainId))).map((p) => [
          p.id,
          p.version,
        ]),
      );
    const before = await versions();
    const [a, b] = placements;
    if (!a || !b) throw new Error('two placements');
    await expect(
      write((tx) =>
        tx.placements.updateMany(projectId, [
          { id: a.id, patch: { status: 'held' } },
          { id: b.id, patch: { status: 'held' } },
          { id: a.id, patch: { confidence: 0.5 } },
        ]),
      ),
    ).rejects.toThrow('placements.updateMany: an id more than once');
    const patches = [
      ...placements.slice(0, 1999).map(({ id }) => ({ id, patch: { status: 'held' as const } })),
      { id: newId('placement'), patch: { status: 'held' as const } },
    ];
    await expect(write((tx) => tx.placements.updateMany(projectId, patches))).rejects.toThrow(
      'placements.updateMany: 999 of 1000 placements found',
    );
    // Another project's id is no placement of this project either.
    await expect(
      write((tx) => tx.placements.updateMany(otherProjectId, [{ id: a.id, patch: {} }])),
    ).rejects.toThrow('placements.updateMany: 0 of 1 placements found');
    expect(await versions()).toEqual(before);
  });
});
