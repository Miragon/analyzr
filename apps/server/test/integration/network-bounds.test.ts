/**
 * The process network's bounds over REST (M5 S3, §2.7, §6.3) against PostgreSQL: a hub of 300
 * relations in and 300 out (past the overview's edge bound; focus, impact and paths still answer
 * as the pure core does), a model past the overview's process bound, a project at both read
 * bounds (every route answers, requests at once read once), and projects past each read bound,
 * which answer only the totals on every route and read no topology; `headTopology`'s rows grow
 * with the relations, the flows and the findings' refs, not with 50,000 more elements in a model
 * that has a flow to a black-box pool; and over MCP (S7) the hub's and the totals' answers are
 * REST's. Synthetic models only.
 */
import {
  MAX_IMPORT_FILES,
  NetworkReadTooLarge,
  ProcessNetwork,
  type NetworkImpact,
  type NetworkPaths,
  type Project,
  type PutModelResult,
  type Ref,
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
import { mcpCaller } from '../support/mcp.ts';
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

  it('answers over MCP as REST does, past the paths’ cap', async () => {
    const mcp = await mcpCaller(t, (await t.createToken(H, ['analyzr:read'])).secret);
    try {
      for (const direction of ['dependents', 'dependencies'] as const) {
        const process = ref('Hub');
        const answer = await mcp.call('impact_of', { projectId: H, process, direction, depth: 10 });
        expect(answer.isError, answer.text.slice(0, 500)).toBe(false);
        expect(answer.data, direction).toEqual(
          await json(
            await t.asOwner(
              `${API}/network/impact?process=${enc(process)}&direction=${direction}&depth=10`,
            ),
          ),
        );
      }
      const [from, to] = [ref('I000'), ref('O299')];
      const traced = await mcp.call('trace_landscape_path', {
        projectId: H,
        from,
        to,
        maxHops: 10,
      });
      expect(traced.data).toEqual(
        await json(
          await t.asOwner(`${API}/network/paths?from=${enc(from)}&to=${enc(to)}&maxHops=10`),
        ),
      );
    } finally {
      await mcp.close();
    }
  });

  it('reads topology rows by the relations, flows and findings’ refs, not by 50,000 more elements', async () => {
    const store = createStore(database.db);
    const project = await store.read(async (tx) => tx.projects.findByRef(H));
    if (!project) throw new Error('no project');
    const before = await store.read((tx) => tx.facts.headTopology(project.id, endsOf(pure.input)));
    // The relations' ends, one fact each; no pool and no flow here.
    expect(before.facts.length).toBeLessThanOrEqual(new Set(endsOf(pure.input)).size);
    expect(sortedTopology(before)).toEqual(sortedTopology(pure.input.topology));
    // 50,000 tasks in the hub's model, and a lane that lists them all and an embedded subprocess
    // (no fact of its own); a second process with a catch; two message flows: one to a black-box
    // pool, and one from the subprocess, which the fourth step places through the lane (§2.3,
    // S3 D13), to the second process.
    await database.db.execute(sql`
      insert into fact (revision_id, project_id, kind, element_id, process_id, scope, event_def,
        label, key_raw, key_norm, fingerprint, attrs)
      select m.head_revision_id, m.project_id, 'task', 'Task_' || i, 'Hub', 'process', null,
        'Aufgabe ' || i, 'Aufgabe ' || i, 'aufgabe ' || i, '000000000000',
        '{"elementType":"bpmn:Task"}'::jsonb
      from model m, generate_series(1, 50000) i
      where m.project_id = ${project.id} and m.key = 'hub/hub'`);
    await database.db.execute(sql`
      insert into fact (revision_id, project_id, kind, element_id, process_id, scope, event_def,
        label, key_raw, key_norm, fingerprint, attrs)
      select m.head_revision_id, m.project_id, 'lane', 'Lane_Hub', 'Hub', 'process', null,
        'Alle', 'Alle', 'alle', '000000000000',
        jsonb_build_object('elementType', 'bpmn:Lane', 'flowNodeRefs',
          (select jsonb_agg('Task_' || i) from generate_series(1, 50000) i) || '["Sub_Hub"]'::jsonb)
      from model m
      where m.project_id = ${project.id} and m.key = 'hub/hub'`);
    await database.db.execute(sql`
      insert into fact (revision_id, project_id, kind, element_id, process_id, scope, event_def,
        label, key_raw, key_norm, fingerprint, attrs)
      select m.head_revision_id, m.project_id, 'msg_catch', 'Catch_Hub2', 'Hub2', 'process',
        'message', 'Empfangen', 'Empfangen', 'empfangen', '000000000000',
        '{"elementType":"bpmn:IntermediateCatchEvent"}'::jsonb
      from model m
      where m.project_id = ${project.id} and m.key = 'hub/hub'`);
    const flows = [
      ['Flow_Box', 'Throw_Out000', 'Pool_Kunde'],
      ['Flow_Sub', 'Sub_Hub', 'Catch_Hub2'],
    ].map(([id, from, to]) => ({
      ref: `hub/hub#${id}`,
      elementId: id,
      name: null,
      from: `hub/hub#${from}`,
      to: `hub/hub#${to}`,
      messageName: null,
    }));
    const hub2 = {
      ref: 'hub/hub#Hub2',
      processId: 'Hub2',
      name: 'Hub2',
      participantName: null,
      isExecutable: true,
    };
    await database.db.execute(sql`
      update model_revision r set message_flows = ${JSON.stringify(flows)}::jsonb,
        processes = r.processes || ${JSON.stringify([hub2])}::jsonb
      from model m
      where m.project_id = ${project.id} and m.key = 'hub/hub' and r.id = m.head_revision_id`);
    // Stored findings with many refs (S1 D2): a name fan-out over 3,000 of the tasks and 200
    // dangling throws.
    const tasks = Array.from({ length: 3_000 }, (_, i) => `hub/hub#Task_${i + 1}` as Ref);
    await store.write((tx) =>
      tx.findings.replace(project.id, [
        { kind: 'name-fan-out', refs: tasks, detail: 'synthetic' },
        ...tasks.slice(0, 200).map((ref) => ({
          kind: 'dangling-throw' as const,
          refs: [ref],
          detail: 'synthetic',
        })),
      ]),
    );

    const now = await pureNetwork(database.db, H);
    const ends = endsOf(now.input);
    const findingRefs = now.input.findings.reduce((n, f) => n + f.refs.length, 0);
    expect(findingRefs).toBe(3_200);
    const after = await store.read((tx) => tx.facts.headTopology(project.id, ends));
    expect(sortedTopology(after)).toEqual(sortedTopology(now.input.topology));
    // §2.7's row pin: twice the relations and flows plus the findings' refs.
    const flowCount = after.messageFlows.length;
    expect(flowCount).toBe(2);
    expect(after.facts.length).toBeLessThanOrEqual(
      2 * (now.input.relations.length + flowCount) + findingRefs,
    );
    expect(after.elements).toEqual([
      { modelKey: 'hub/hub', elementId: 'Sub_Hub', processId: 'Hub' },
    ]);
    // The flow from the subprocess draws, the one to the black-box pool does not. (The rows
    // above were written without an event; a token's event moves `seq` past the kept entry.)
    await t.createToken(H, ['analyzr:read']);
    const network = await json<ProcessNetwork>(
      await t.asOwner(`${API}/network?focus=${enc(ref('Hub'))}`),
    );
    expect(network).toEqual(expectedNetwork(await pureNetwork(database.db, H), ref('Hub')));
    expect(network.edges.filter((e) => e.type === 'flow').map((e) => e.key)).toEqual([
      'flow|hub/hub#Hub|hub/hub#Hub2',
    ]);
    expect(network.size.flows).toBe(1);
    // The fourth step still reads the hub model's facts, the 50,000 tasks among them (a
    // black-box pool has no fact to look up), but expands only the lane: about 30 ms on the dev
    // VM with JIT off (S3 D13, D18), recorded, not pinned, since a wall-clock bound on a shared
    // database would only be flaky.
  });
});

/**
 * A project at both read bounds: 5,000 models of two processes and 50,000 relations, in a
 * database of its own whose model table has no statistics yet (as after a bulk import before
 * autovacuum analyzes it, or stale ones in a shared table): a join of the wanted refs with the
 * project's models, estimated at a row, then looped over the refs once per model (S3 D6). The
 * read also shows `headTopology` turning JIT off and back on around its queries (S3 D18).
 */
describe('at the read bounds', () => {
  const Q = 'nw-at-bounds';
  const API = `/api/v1/projects/${Q}`;
  let own: TestDatabase;
  let t: TestApp;
  let pure: PureNetwork;

  beforeAll(async () => {
    own = await createTestDatabase();
    await own.db.execute(sql`alter table model set (autovacuum_enabled = false)`);
    const db = drizzle({
      client: own.pool,
      schema,
      casing: 'snake_case',
      logger: { logQuery: (query) => logged.push(query) },
    });
    t = startTestApp({ ...own, db });
    const database = own;
    const project = await t.createProject(Q);
    const put = await t.putModel(Q, 'vorlage/modell', fakeBpmn({ processes: [{ id: 'P_V' }] }));
    const { model, revision } = (await put.json()) as PutModelResult;
    await t.asOwner(`${API}/models/${model.id}`, { method: 'DELETE' });
    const key = sql`'bulk/m' || lpad(i::text, 4, '0')`;
    await database.db.execute(sql`
      insert into model (id, project_id, key, name)
      select 'mdl_edge' || i, ${project.id}, ${key}, 'Modell ' || i
      from generate_series(1, ${MAX_NETWORK_MODELS}) i`);
    await database.db.execute(sql`
      insert into model_revision (id, project_id, model_id, rev, xml, content_hash, facts_hash,
        facts_version, engine, processes, message_flows, source, extract_warnings, principal_id,
        seq)
      select 'rev_edge' || i, r.project_id, 'mdl_edge' || i, 1, r.xml, r.content_hash,
        r.facts_hash, r.facts_version, r.engine,
        jsonb_build_array(
          jsonb_build_object('ref', ${key} || '#P0', 'processId', 'P0', 'name', 'Prozess ' || i,
            'participantName', null, 'isExecutable', true),
          jsonb_build_object('ref', ${key} || '#P1', 'processId', 'P1', 'name', null,
            'participantName', null, 'isExecutable', true)),
        '[]'::jsonb, r.source, '[]'::jsonb, r.principal_id, r.seq
      from model_revision r, generate_series(1, ${MAX_NETWORK_MODELS}) i
      where r.id = ${revision.id}`);
    await database.db.execute(sql`
      update model set head_revision_id = 'rev_edge' || substr(id, 9)
      where project_id = ${project.id} and id like 'mdl_edge%'`);
    // Ten relations per model, each from a throw of its first process to a start of the second
    // process of a model 1 to 10 on, on an edge of its own; a quarter proposed.
    const perModel = MAX_NETWORK_RELATIONS / MAX_NETWORK_MODELS;
    const target = sql`((m + j - 1) % ${MAX_NETWORK_MODELS}) + 1`;
    await database.db.execute(sql`
      insert into fact (revision_id, project_id, kind, element_id, process_id, scope, event_def,
        label, key_raw, key_norm, fingerprint, attrs)
      select 'rev_edge' || f.model, ${project.id}, f.kind, f.id, f.process, 'process', 'message',
        f.label, 'Nachricht ' || m || '.' || j, 'nachricht ' || m || '.' || j, '000000000000',
        jsonb_build_object('elementType', f.type, 'messageName', 'Nachricht ' || m || '.' || j)
      from generate_series(1, ${MAX_NETWORK_MODELS}) m, generate_series(1, ${perModel}) j,
        lateral (values
          (m, 'msg_throw', 'Throw_' || j, 'P0', 'Sende ' || j, 'bpmn:IntermediateThrowEvent'),
          (${target}, 'msg_catch', 'Start_' || m || '_' || j, 'P1', 'Empfange ' || j,
            'bpmn:StartEvent')
        ) as f(model, kind, id, process, label, type)`);
    await database.db.execute(sql`
      insert into relation (id, project_id, type, from_ref, to_ref, status, endpoint_state, tier,
        confidence, version, attrs)
      select 'rel_edge' || lpad(m::text, 4, '0') || lpad(j::text, 2, '0'), ${project.id},
        'message', 'bulk/m' || lpad(m::text, 4, '0') || '#Throw_' || j,
        'bulk/m' || lpad((${target})::text, 4, '0') || '#Start_' || m || '_' || j,
        case when (m + j) % 4 = 0 then 'proposed' else 'accepted' end, 'ok', 'key', 0.9, 1,
        '{}'::jsonb
      from generate_series(1, ${MAX_NETWORK_MODELS}) m, generate_series(1, ${perModel}) j`);
    pure = await pureNetwork(database.db, Q);
  }, 300_000);

  afterAll(async () => {
    await own?.drop();
  });

  it('answers every route, and requests at once read once', { timeout: 120_000 }, async () => {
    expect([pure.input.models.length, pure.input.relations.length]).toEqual([
      MAX_NETWORK_MODELS,
      MAX_NETWORK_RELATIONS,
    ]);
    const first = 'bulk/m0001#P0' as Ref;
    const last = 'bulk/m0011#P1' as Ref;
    logged = [];
    const answers = await Promise.all(
      Array.from({ length: 4 }, () => t.asOwner(`${API}/network`).then((r) => json<unknown>(r))),
    );
    // No entry this size fits the memo, so each request reads: those at once read one snapshot
    // (S3 D10), the wanted refs' facts in one query.
    expect(logged.filter((q) => q.includes('jsonb_array_elements_text'))).toHaveLength(1);
    // PostgreSQL's JIT is off for headTopology's reads and set back after them (S3 D18).
    const jit = logged.filter((q) => q.includes(`set_config('jit'`));
    const facts = logged.findIndex((q) => q.includes('jsonb_array_elements_text'));
    expect(jit).toHaveLength(2);
    expect(jit[0]).toContain(`set_config('jit', 'off', true)`);
    expect(logged.indexOf(jit[0]!)).toBeLessThan(facts);
    expect(logged.indexOf(jit[1]!)).toBeGreaterThan(facts);
    for (const answer of answers) expect(answer).toEqual(expectedNetwork(pure));
    const overview = answers[0] as ProcessNetwork;
    expect(overview.tooLarge).toEqual({
      models: MAX_NETWORK_MODELS,
      relations: MAX_NETWORK_RELATIONS,
      processes: 2 * MAX_NETWORK_MODELS,
      edges: MAX_NETWORK_RELATIONS,
    });
    expect(overview.nodes).toHaveLength(MAX_NETWORK_PROCESSES);
    expect(await json(await t.asOwner(`${API}/network?focus=${enc(first)}`))).toEqual(
      expectedNetwork(pure, first),
    );
    const query = { process: first, direction: 'dependents', depth: 3, include: 'open' } as const;
    expect(await json(await t.asOwner(`${API}/network/impact?process=${enc(first)}`))).toEqual(
      asJson({ seq: pure.seq, ...impactOf(pure.graph, query) }),
    );
    const paths = { from: first, to: last, maxHops: 6, include: 'open' } as const;
    const traced = await json<NetworkPaths>(
      await t.asOwner(`${API}/network/paths?from=${enc(first)}&to=${enc(last)}`),
    );
    expect(traced).toEqual(asJson({ seq: pure.seq, ...tracePaths(pure.graph, paths) }));
    expect(traced.pathCount).toBeGreaterThan(0);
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
    // Over MCP the same totals and nothing else (S7): the output schema allows them.
    const mcp = await mcpCaller(t, (await t.createToken(key, ['analyzr:read'])).secret);
    try {
      const nowhere = 'irgendwo/modell#Process_X';
      const { lastSeq } = await json<Project>(await t.asOwner(API));
      for (const [tool, args] of [
        ['impact_of', { process: nowhere }],
        ['trace_landscape_path', { from: nowhere, to: nowhere }],
      ] as const) {
        const answer = await mcp.call(tool, { projectId: key, ...args });
        expect(answer.isError, answer.text).toBe(false);
        expect(answer.data, tool).toEqual({
          projectId: project.id,
          seq: lastSeq,
          tooLarge: totals,
        });
      }
    } finally {
      await mcp.close();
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
