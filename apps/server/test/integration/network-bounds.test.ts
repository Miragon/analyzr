/**
 * The process network's bounds over REST (M5 S3, §2.7, §6.3) against PostgreSQL: a hub of 300
 * relations in and 300 out (past the overview's edge bound; focus, impact and paths still answer
 * as the pure core does), a model past the overview's process bound, and projects past each read
 * bound, which answer only the totals on every route and read no topology; `headTopology`'s rows
 * stay with 50,000 more elements in a model. Synthetic models only.
 */
import {
  MAX_IMPORT_FILES,
  NetworkReadTooLarge,
  ProcessNetwork,
  type NetworkImpact,
  type NetworkPaths,
  type Project,
  type PutModelResult,
} from '@analyzr/contracts';
import {
  MAX_NETWORK_EDGES,
  MAX_NETWORK_MODELS,
  MAX_NETWORK_PROCESSES,
  MAX_NETWORK_RELATIONS,
  impactOf,
  tracePaths,
} from '@analyzr/relations';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import * as schema from '../../src/db/schema.ts';
import { createStore } from '../../src/db/store.ts';
import { NETWORK_VERSION } from '../../src/domain/use-cases/network.ts';
import { startTestApp, type TestApp } from '../support/app.ts';
import { importAll } from '../support/corpus.ts';
import { createTestDatabase, type TestDatabase } from '../support/db.ts';
import { fakeBpmn, type FakeElement } from '../support/fake-analysis.ts';
import {
  asJson,
  endsOf,
  expectedNetwork,
  pureNetwork,
  sortedTopology,
  type PureNetwork,
} from '../support/network.ts';

let database: TestDatabase;
let t: TestApp;
let logged: string[] = [];

const enc = encodeURIComponent;
const pad = (i: number) => String(i).padStart(3, '0');

async function json<T>(res: Response, status = 200): Promise<T> {
  const text = await res.text();
  expect(res.status, text.slice(0, 500)).toBe(status);
  return JSON.parse(text) as T;
}

beforeAll(async () => {
  database = await createTestDatabase();
  const db = drizzle({
    client: database.pool,
    schema,
    casing: 'snake_case',
    logger: { logQuery: (query) => logged.push(query) },
  });
  t = startTestApp({ ...database, db });
});

afterAll(async () => {
  await database?.drop();
});

/**
 * M5 §9 S1's hub: 300 askers send to the hub's start, 150 get a reply, and 300 outs signal back.
 */
function hubFiles() {
  const hub: FakeElement[] = [];
  const files: { key: string; xml: string }[] = [];
  for (let i = 0; i < 300; i++) {
    const elements: FakeElement[] = [{ kind: 'msg_throw', id: 'Throw_Ask', ref: `Ask${pad(i)}` }];
    hub.push({
      kind: 'msg_catch',
      id: `Start_Ask${pad(i)}`,
      ref: `Ask${pad(i)}`,
      elementType: 'bpmn:StartEvent',
    });
    if (i % 2 === 0) {
      hub.push({ kind: 'msg_throw', id: `Throw_Reply${pad(i)}`, ref: `Reply${pad(i)}` });
      elements.push({ kind: 'msg_catch', id: 'Catch_Reply', ref: `Reply${pad(i)}` });
    }
    elements.push({ kind: 'sig_catch', id: 'Catch_Back', ref: `Back${pad(i)}` });
    files.push({
      key: `hub/in-${pad(i)}`,
      xml: fakeBpmn({ processes: [{ id: `I${pad(i)}`, name: `I${pad(i)}`, elements }] }),
    });
    const message = i % 2 === 0;
    hub.push({
      kind: message ? 'msg_throw' : 'sig_throw',
      id: `Throw_Out${pad(i)}`,
      ref: `Out${pad(i)}`,
    });
    files.push({
      key: `hub/out-${pad(i)}`,
      xml: fakeBpmn({
        processes: [
          {
            id: `O${pad(i)}`,
            name: `O${pad(i)}`,
            elements: [
              {
                kind: message ? 'msg_catch' : 'sig_catch',
                id: 'Start_Out',
                ref: `Out${pad(i)}`,
                elementType: 'bpmn:StartEvent',
              },
              { kind: 'sig_throw', id: 'Throw_Back', ref: `Back${pad(i)}` },
            ],
          },
        ],
      }),
    });
  }
  files.push({
    key: 'hub/hub',
    xml: fakeBpmn({ processes: [{ id: 'Hub', name: 'Hub', elements: hub }] }),
  });
  return files.map((f) => ({
    path: `${f.key}.bpmn`,
    key: f.key,
    bytes: new TextEncoder().encode(f.xml),
  }));
}

describe('a hub of 300 relations in and 300 out', () => {
  const H = 'nw-hub';
  const API = `/api/v1/projects/${H}`;
  let pure: PureNetwork;
  const ref = (name: string) =>
    (name === 'Hub'
      ? 'hub/hub#Hub'
      : `hub/${name.startsWith('I') ? 'in' : 'out'}-${name.slice(1)}#${name}`) as `${string}#${string}`;

  beforeAll(async () => {
    await t.createProject(H);
    const files = hubFiles();
    expect(files.length).toBeGreaterThan(MAX_IMPORT_FILES);
    const outcomes = await importAll((p, init) => t.asOwner(p, init), H, files);
    expect(outcomes.every((o) => o.outcome === 'created')).toBe(true);
    pure = await pureNetwork(database.db, H);
  }, 300_000);

  it('answers the overview past the edge bound as the pure core does: the nodes, no edge', async () => {
    expect(pure.input.relations).toHaveLength(1_050);
    const answer = await json<ProcessNetwork>(await t.asOwner(`${API}/network`));
    expect(answer).toEqual(expectedNetwork(pure));
    expect(answer.tooLarge).toEqual({
      models: 601,
      relations: 1_050,
      processes: 601,
      edges: 1_050,
    });
    expect(1_050).toBeGreaterThan(MAX_NETWORK_EDGES);
    expect(answer.nodes).toHaveLength(601);
    expect(answer.edges).toEqual([]);
    expect(ProcessNetwork.parse(answer)).toEqual(answer);
  });

  it('answers the hub’s focus, impact and paths as the pure core does', async () => {
    const focus = await json<ProcessNetwork>(
      await t.asOwner(`${API}/network?focus=${enc(ref('Hub'))}`),
    );
    expect(focus).toEqual(expectedNetwork(pure, ref('Hub')));
    expect(focus.edges).toHaveLength(750);
    expect(focus.tooLarge).toBeUndefined();
    for (const name of ['Hub', 'I000', 'I001', 'O000']) {
      for (const direction of ['dependents', 'dependencies'] as const) {
        const answer = await json<NetworkImpact>(
          await t.asOwner(
            `${API}/network/impact?process=${enc(ref(name))}&direction=${direction}&depth=10`,
          ),
        );
        const query = { process: ref(name), direction, depth: 10, include: 'open' as const };
        expect(answer, `${name} ${direction}`).toEqual(
          asJson({ seq: pure.seq, ...impactOf(pure.graph, query) }),
        );
        expect(answer.truncated).toBe(false);
      }
    }
    for (const [from, to] of [
      ['I000', 'O299'],
      ['I001', 'I002'],
      ['O000', 'O001'],
      ['I000', 'I002'],
    ] as const) {
      const answer = await json<NetworkPaths>(
        await t.asOwner(
          `${API}/network/paths?from=${enc(ref(from))}&to=${enc(ref(to))}&maxHops=10`,
        ),
      );
      const query = { from: ref(from), to: ref(to), maxHops: 10, include: 'open' as const };
      expect(answer, `${from} → ${to}`).toEqual(
        asJson({ seq: pure.seq, ...tracePaths(pure.graph, query) }),
      );
    }
  });

  it('reads as many topology rows with 50,000 more elements in the hub’s model', async () => {
    const store = createStore(database.db);
    const project = await store.read(async (tx) => tx.projects.findByRef(H));
    if (!project) throw new Error('no project');
    const ends = endsOf(pure.input);
    const before = await store.read((tx) => tx.facts.headTopology(project.id, ends));
    // The relations' ends and the findings' refs, one fact each; no pool and no flow here.
    expect(before.facts.length).toBeLessThanOrEqual(new Set(ends).size);
    expect(sortedTopology(before)).toEqual(sortedTopology(pure.input.topology));
    await database.db.execute(sql`
      insert into fact (revision_id, project_id, kind, element_id, process_id, scope, event_def,
        label, key_raw, key_norm, fingerprint, attrs)
      select m.head_revision_id, m.project_id, 'task', 'Task_' || i, 'Hub', 'process', null,
        'Aufgabe ' || i, 'Aufgabe ' || i, 'aufgabe ' || i, '000000000000',
        '{"elementType":"bpmn:Task"}'::jsonb
      from model m, generate_series(1, 50000) i
      where m.project_id = ${project.id} and m.key = 'hub/hub'`);
    const after = await store.read((tx) => tx.facts.headTopology(project.id, ends));
    expect(sortedTopology(after)).toEqual(sortedTopology(before));
  });
});

describe('past the overview’s process bound', () => {
  it('lists the first 2,000 processes without edges, as the pure core does', async () => {
    const Q = 'nw-processes';
    await t.createProject(Q);
    const processes = Array.from({ length: MAX_NETWORK_PROCESSES + 1 }, (_, i) => ({
      id: `P${String(i).padStart(4, '0')}`,
      name: `Prozess ${i}`,
    }));
    expect((await t.putModel(Q, 'viele/prozesse', fakeBpmn({ processes }))).status).toBe(201);
    const pure = await pureNetwork(database.db, Q);
    const answer = await json<ProcessNetwork>(await t.asOwner(`/api/v1/projects/${Q}/network`));
    expect(answer).toEqual(expectedNetwork(pure));
    expect(answer.tooLarge).toEqual({
      models: 1,
      relations: 0,
      processes: MAX_NETWORK_PROCESSES + 1,
      edges: 0,
    });
    expect(answer.nodes).toHaveLength(MAX_NETWORK_PROCESSES);
  });
});

describe('past a read bound', () => {
  /** Every route answers the totals, with the ETag; no topology, finding or fact is read. */
  async function onlyTotals(key: string, totals: { models: number; relations: number }) {
    const API = `/api/v1/projects/${key}`;
    const project = await json<Project>(await t.asOwner(API));
    const unknown = enc('irgendwo/modell#Process_X');
    for (const path of [
      `${API}/network`,
      `${API}/network?focus=${unknown}`,
      `${API}/network/impact?process=${unknown}`,
      `${API}/network/paths?from=${unknown}&to=${unknown}`,
    ]) {
      logged = [];
      const res = await t.asOwner(path);
      const answer = await json<NetworkReadTooLarge>(res);
      expect(answer, path).toEqual({
        projectId: project.id,
        seq: project.lastSeq,
        tooLarge: totals,
      });
      expect(NetworkReadTooLarge.parse(answer)).toEqual(answer);
      expect(res.headers.get('etag')).toBe(`"s${project.lastSeq}-n${NETWORK_VERSION}"`);
      expect(
        logged.filter((q) => /"(fact|finding)"/.test(q)),
        path,
      ).toEqual([]);
    }
  }

  it(`answers only the totals past ${MAX_NETWORK_RELATIONS} relations`, async () => {
    const Q = 'nw-relations';
    const project = await t.createProject(Q);
    await database.db.execute(sql`
      insert into relation (id, project_id, type, from_ref, to_ref, status, endpoint_state, tier,
        confidence, version, attrs)
      select 'rel_' || lpad(i::text, 26, '0'), ${project.id}, 'manual', 'a/von#E' || i,
        'b/nach#F' || i, 'proposed', 'ok', 'manual', null, 1, '{}'::jsonb
      from generate_series(1, ${MAX_NETWORK_RELATIONS + 1}) i`);
    // An obsolete one more counts in neither.
    await database.db.execute(sql`
      insert into relation (id, project_id, type, from_ref, to_ref, status, endpoint_state, tier,
        confidence, version, attrs)
      values ('rel_obsolete', ${project.id}, 'manual', 'a/von#X', 'b/nach#Y', 'obsolete', 'ok',
        'manual', null, 1, '{}'::jsonb)`);
    await onlyTotals(Q, { models: 0, relations: MAX_NETWORK_RELATIONS + 1 });
  }, 120_000);

  it(`answers only the totals past ${MAX_NETWORK_MODELS} models`, async () => {
    const Q = 'nw-models';
    const project = await t.createProject(Q);
    const put = await t.putModel(Q, 'vorlage/modell', fakeBpmn({ processes: [{ id: 'P_V' }] }));
    const { revision } = (await put.json()) as PutModelResult;
    await database.db.execute(sql`
      insert into model (id, project_id, key, name)
      select 'mdl_bulk' || i, ${project.id}, 'bulk/m' || lpad(i::text, 5, '0'), null
      from generate_series(1, ${MAX_NETWORK_MODELS}) i`);
    await database.db.execute(sql`
      insert into model_revision (id, project_id, model_id, rev, xml, content_hash, facts_hash,
        facts_version, engine, processes, message_flows, source, extract_warnings, principal_id,
        seq)
      select 'rev_bulk' || i, r.project_id, 'mdl_bulk' || i, 1, r.xml, r.content_hash,
        r.facts_hash, r.facts_version, r.engine, '[]'::jsonb, '[]'::jsonb, r.source,
        '[]'::jsonb, r.principal_id, r.seq
      from model_revision r, generate_series(1, ${MAX_NETWORK_MODELS}) i
      where r.id = ${revision.id}`);
    await database.db.execute(sql`
      update model set head_revision_id = 'rev_bulk' || substr(id, 9)
      where project_id = ${project.id} and id like 'mdl_bulk%'`);
    await onlyTotals(Q, { models: MAX_NETWORK_MODELS + 1, relations: 0 });
  }, 120_000);
});
