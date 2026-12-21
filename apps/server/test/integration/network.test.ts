/**
 * The process network over REST (M5 S3, §6.3) against PostgreSQL, on the event-253 fixture:
 * `nordwind-handel`'s corpus models with the fixture's relations and findings in place of their
 * own. `headTopology` reads what `networkTopology` reads from the whole head facts, and what the
 * fixture holds; every answer (the overview, every focus, impact and paths) equals the pure
 * core's over the same stored state; the ETag, the 304 after only the policy check and the
 * project row, the memo until the next event (an `analysis.claimed` moves `seq`, not `graphKey`);
 * 404 and 422; no wait on a busy candidate pass; and §3.2's consistency pin with the chain's
 * `reachedByCall`. Dev landscape and synthetic models only.
 */
import {
  NetworkImpact,
  NetworkPaths,
  ProcessNetwork,
  type Project,
  type PutModelResult,
  type Ref,
  type ValueChainStepDetail,
} from '@analyzr/contracts';
import { impactOf, tracePaths } from '@analyzr/relations';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { libraryAnalysis } from '../../src/analysis.ts';
import * as schema from '../../src/db/schema.ts';
import { createStore } from '../../src/db/store.ts';
import type { AnalysisPort } from '../../src/domain/ports.ts';
import { NETWORK_VERSION } from '../../src/domain/use-cases/network.ts';
import { startTestApp, type TestApp } from '../support/app.ts';
import { corpusFiles, importAll } from '../support/corpus.ts';
import { createTestDatabase, type TestDatabase } from '../support/db.ts';
import { fakeAnalysis, fakeBpmn } from '../support/fake-analysis.ts';
import {
  asJson,
  endsOf,
  expectedNetwork,
  loadNordwindDemo253,
  pureNetwork,
  replaceRelations,
  sortedTopology,
  type PureNetwork,
} from '../support/network.ts';
import { chain, chainPath } from '../support/value-chain.ts';

const P = 'nordwind-handel';
const API = `/api/v1/projects/${P}`;
const fixture = loadNordwindDemo253();

let database: TestDatabase;
let t: TestApp;
/** The same app over a database handle that logs every query. */
let counting: TestApp;
let logged: string[] = [];
let project: Project;

const enc = encodeURIComponent;

async function json<T>(res: Response, status = 200): Promise<T> {
  const text = await res.text();
  expect(res.status, text.slice(0, 500)).toBe(status);
  return JSON.parse(text) as T;
}

/** The queries a request makes, as the logging handle sees them. */
async function queriesOf(request: () => Promise<Response>, status = 200): Promise<string[]> {
  logged = [];
  const res = await request();
  expect(res.status).toBe(status);
  await res.arrayBuffer();
  return logged;
}

beforeAll(async () => {
  database = await createTestDatabase();
  t = startTestApp(database, { analysis: libraryAnalysis });
  const db = drizzle({
    client: database.pool,
    schema,
    casing: 'snake_case',
    logger: { logQuery: (query) => logged.push(query) },
  });
  counting = startTestApp({ ...database, db }, { analysis: libraryAnalysis });
  project = await t.createProject(P, 'Nordwind Handel');
  const outcomes = await importAll((p, init) => t.asOwner(p, init), P, await corpusFiles(P));
  expect(outcomes.every((o) => o.outcome === 'created')).toBe(true);
  await replaceRelations(database.db, project.id, fixture.relations, fixture.findings);
}, 120_000);

afterAll(async () => {
  await database?.drop();
});

describe('the event-253 fixture (nordwind-handel with the fixture’s relations)', () => {
  let pure: PureNetwork;
  beforeAll(async () => {
    pure = await pureNetwork(database.db, P);
  });

  it('reads with headTopology what networkTopology reads from the whole head facts, as the fixture holds it', async () => {
    const read = await createStore(database.db).read((tx) =>
      tx.facts.headTopology(project.id, endsOf(pure.input)),
    );
    expect(sortedTopology(read)).toEqual(sortedTopology(pure.input.topology));
    expect(sortedTopology(read)).toEqual(sortedTopology(fixture.topology));
    // The same models and processes as the demo's at event 253.
    expect(pure.input.models.map((m) => [m.key, m.processes])).toEqual(
      fixture.models.map((m) => [m.key, m.processes]),
    );
  });

  it('answers the overview as the pure core does: 32 nodes, 54 relation and 2 flow edges (§2.10)', async () => {
    const res = await t.asOwner(`${API}/network`);
    const answer = await json<ProcessNetwork>(res);
    expect(answer).toEqual(expectedNetwork(pure));
    expect(ProcessNetwork.parse(answer)).toEqual(answer);
    expect(answer.nodes).toHaveLength(32);
    expect(answer.edges.filter((e) => e.type !== 'flow')).toHaveLength(54);
    expect(answer.edges.filter((e) => e.type === 'flow')).toHaveLength(2);
    expect(answer.tooLarge).toBeUndefined();
    expect(res.headers.get('etag')).toBe(`"s${answer.seq}-n${NETWORK_VERSION}"`);
    expect(res.headers.get('cache-control')).toBe('no-cache');
  });

  it('answers every focus, impact and path search as the pure core does', async () => {
    const refs = pure.graph.nodes.map((n) => n.ref);
    for (const ref of refs) {
      const focus = await json<ProcessNetwork>(await t.asOwner(`${API}/network?focus=${enc(ref)}`));
      expect(focus, ref).toEqual(expectedNetwork(pure, ref));
      for (const direction of ['dependents', 'dependencies'] as const) {
        for (const include of ['open', 'accepted'] as const) {
          const res = await t.asOwner(
            `${API}/network/impact?process=${enc(ref)}&direction=${direction}&include=${include}`,
          );
          const answer = await json<NetworkImpact>(res);
          const query = { process: ref, direction, include, depth: 3 };
          expect(answer, `${ref} ${direction} ${include}`).toEqual(
            asJson({ seq: pure.seq, ...impactOf(pure.graph, query) }),
          );
          expect(NetworkImpact.parse(answer)).toEqual(answer);
        }
      }
    }
    let found = 0;
    for (const from of refs) {
      for (const to of refs) {
        if (from === to) continue;
        const answer = await json<NetworkPaths>(
          await t.asOwner(`${API}/network/paths?from=${enc(from)}&to=${enc(to)}`),
        );
        const query = { from, to, maxHops: 6, include: 'open' as const };
        expect(answer, `${from} → ${to}`).toEqual(
          asJson({ seq: pure.seq, ...tracePaths(pure.graph, query) }),
        );
        found += answer.pathCount;
      }
    }
    expect(found).toBeGreaterThan(0);
    const [from, to] = [refs[0] ?? '', refs[1] ?? ''] as [Ref, Ref];
    const accepted = await json<NetworkPaths>(
      await t.asOwner(
        `${API}/network/paths?from=${enc(from)}&to=${enc(to)}&maxHops=10&include=accepted`,
      ),
    );
    expect(NetworkPaths.parse(accepted)).toEqual(
      asJson({
        seq: pure.seq,
        ...tracePaths(pure.graph, { from, to, maxHops: 10, include: 'accepted' }),
      }),
    );
  });

  it('answers 304 to an unchanged ETag after only the policy check and the project row', async () => {
    const res = await counting.asOwner(`${API}/network`);
    const etag = res.headers.get('etag') ?? '';
    await res.arrayBuffer();
    const baseline = await queriesOf(() => counting.asOwner(API));
    // The project read: the transaction, the project row and the membership.
    expect(baseline.filter((q) => /from "(project|membership)"/.test(q))).toHaveLength(2);
    expect(baseline.some((q) => /"(model|relation|fact|finding)"/.test(q))).toBe(false);
    const ref = pure.graph.nodes[0]?.ref ?? '';
    for (const path of [
      `${API}/network`,
      `${API}/network?focus=${enc(ref)}`,
      `${API}/network/impact?process=${enc(ref)}`,
      `${API}/network/paths?from=${enc(ref)}&to=${enc(ref)}`,
    ]) {
      const init = { headers: { 'if-none-match': etag } };
      expect(await queriesOf(() => counting.asOwner(path, init), 304), path).toEqual(baseline);
      const notModified = await counting.asOwner(path, init);
      expect(notModified.headers.get('etag')).toBe(etag);
      expect(notModified.headers.get('cache-control')).toBe('no-cache');
      expect(await notModified.text()).toBe('');
    }
    // A stale or foreign tag reads the network.
    const stale = await counting.asOwner(`${API}/network`, {
      headers: { 'if-none-match': `"s1-n${NETWORK_VERSION}"` },
    });
    expect(stale.status).toBe(200);
  });

  it('keeps the network until the next event: a claim moves seq, not graphKey', async () => {
    // A new seq (creating a token appends an event): the next read misses and reads the facts.
    await t.createToken(P, ['analyzr:read']);
    const miss = await queriesOf(() => counting.asOwner(`${API}/network`));
    expect(miss.filter((q) => / from "fact" /.test(q)).length).toBeGreaterThan(0);
    const first = await json<ProcessNetwork>(await counting.asOwner(`${API}/network`));
    // A hit reads what the project read reads: the policy check and the project row.
    const baseline = await queriesOf(() => counting.asOwner(API));
    expect(await queriesOf(() => counting.asOwner(`${API}/network`))).toEqual(baseline);
    const ref = first.nodes[0]?.ref ?? '';
    expect(
      await queriesOf(() => counting.asOwner(`${API}/network/impact?process=${enc(ref)}`)),
    ).toEqual(baseline);

    const agent = await t.createToken(P, ['analyzr:read', 'analyzr:propose']);
    const claim = await t.asToken(agent.secret, '/api/v1/analyses/claim', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ projectId: P }),
    });
    expect((await json<{ items: unknown[] }>(claim)).items).toHaveLength(1);
    const read = await counting.asOwner(`${API}/network`, {
      headers: { 'if-none-match': `"s${first.seq}-n${NETWORK_VERSION}"` },
    });
    const after = await json<ProcessNetwork>(read);
    expect(after.seq).toBeGreaterThan(first.seq);
    expect(after.graphKey).toBe(first.graphKey);
    expect(read.headers.get('etag')).toBe(`"s${after.seq}-n${NETWORK_VERSION}"`);
    // The edges stay; the claimed model's stage moves to „agent_working“.
    expect(after.edges).toEqual(first.edges);
    const moved = after.nodes.filter(
      (n, i) => JSON.stringify(n) !== JSON.stringify(first.nodes[i]),
    );
    expect(moved.map((n) => n.model.stage)).toEqual(moved.map(() => 'agent_working'));
    expect(moved.length).toBeGreaterThan(0);
  });

  it('answers an agent token with analyzr:read as it answers the owner', async () => {
    const reader = await t.createToken(P, ['analyzr:read']);
    const ref = pure.graph.nodes[0]?.ref ?? '';
    for (const path of [
      `${API}/network`,
      `${API}/network?focus=${enc(ref)}`,
      `${API}/network/impact?process=${enc(ref)}`,
      `${API}/network/paths?from=${enc(ref)}&to=${enc(pure.graph.nodes[1]?.ref ?? '')}`,
    ]) {
      const asAgent = await json<unknown>(await t.asToken(reader.secret, path));
      expect(asAgent, path).toEqual(await json<unknown>(await t.asOwner(path)));
    }
  });

  it('answers 404 for a foreign project and an unknown process, 422 for a malformed query', async () => {
    await t.createProject('nw-other');
    const foreign = await t.createToken('nw-other', ['analyzr:read']);
    const ref = pure.graph.nodes[0]?.ref ?? '';
    const unknown = enc('vertrieb/order-handling#Process_Nope');
    for (const path of [
      `${API}/network`,
      `${API}/network/impact?process=${enc(ref)}`,
      `${API}/network/paths?from=${enc(ref)}&to=${enc(ref)}`,
    ]) {
      expect((await t.asToken(foreign.secret, path)).status, path).toBe(404);
    }
    for (const path of [
      `${API}/network?focus=${unknown}`,
      `${API}/network/impact?process=${unknown}`,
      `${API}/network/paths?from=${unknown}&to=${enc(ref)}`,
      `${API}/network/paths?from=${enc(ref)}&to=${unknown}`,
      // A fact's ref is no process's.
      `${API}/network?focus=${enc(fixture.relations[0]?.fromRef ?? '')}`,
    ]) {
      const res = await t.asOwner(path);
      expect(res.status, path).toBe(404);
      expect(((await res.json()) as { code: string }).code).toBe('not-found');
    }
    for (const query of [
      'network?focus=nohash',
      'network/impact',
      `network/impact?process=${enc(ref)}&depth=0`,
      `network/impact?process=${enc(ref)}&depth=11`,
      `network/impact?process=${enc(ref)}&depth=2.5`,
      `network/impact?process=${enc(ref)}&direction=up`,
      `network/impact?process=${enc(ref)}&include=all`,
      `network/paths?from=${enc(ref)}`,
      `network/paths?from=${enc(ref)}&to=${enc(ref)}&maxHops=0`,
      `network/paths?from=${enc(ref)}&to=${enc(ref)}&maxHops=11`,
    ]) {
      const res = await t.asOwner(`${API}/${query}`);
      expect(res.status, query).toBe(422);
      expect(((await res.json()) as { code: string }).code).toBe('validation-failed');
    }
  });

  it('pins §3.2: the chain’s reachedByCall equals a process’s dependencies at distance 1 over accepted calls', async () => {
    const processes = pure.graph.nodes.map((n) => n.ref);
    const steps = processes.map((_, i) => ({ id: `step-${i}`, name: `Schritt ${i}` }));
    const saved = await t.asOwner(chainPath(P, '/content'), {
      method: 'PUT',
      headers: { 'content-type': 'application/json', 'if-none-match': '*' },
      body: JSON.stringify(chain({ name: 'Netz', steps })),
    });
    expect(saved.status).toBe(201);
    for (const [i, process] of processes.entries()) {
      await json(
        await t.asOwner(chainPath(P, '/placements'), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            kind: 'manual',
            step: `step-${i}`,
            process,
            rationale: 'Ein Schritt je Prozess.',
          }),
        }),
      );
    }
    const accepted = new Set(
      pure.input.relations
        .filter((r) => r.type === 'call' && r.status === 'accepted')
        .map((r) => r.id),
    );
    let pinned = 0;
    for (const [i, process] of processes.entries()) {
      const step = await json<ValueChainStepDetail>(
        await t.asOwner(chainPath(P, `/steps/step-${i}`)),
      );
      const impact = await json<NetworkImpact>(
        await t.asOwner(
          `${API}/network/impact?process=${enc(process)}&direction=dependencies&depth=1`,
        ),
      );
      const byCall = impact.reached
        .filter((e) => e.via.type === 'call' && e.via.relationIds.some((id) => accepted.has(id)))
        .map((e) => e.ref);
      expect(
        step.placements.reachedByCall.map((r) => r.process),
        process,
      ).toEqual(byCall);
      pinned += byCall.length;
    }
    // The fixture's 9 accepted calls, between distinct processes.
    expect(pinned).toBeGreaterThan(0);
  });
});

describe('a deleted model and a busy candidate pass', () => {
  const Q = 'nw-busy';
  /** While set, every candidate pass waits for the test to let it go. */
  let busy = false;
  const waiting: (() => void)[] = [];
  let app: TestApp;
  beforeAll(async () => {
    const fake = fakeAnalysis();
    const analysis: AnalysisPort = {
      ...fake,
      candidatePass: (request) =>
        busy
          ? new Promise((resolve) => {
              waiting.push(() => resolve({ ok: false, reason: 'server-busy' }));
            })
          : fake.candidatePass(request),
      cachedCandidatePass: (version) => (busy ? undefined : fake.cachedCandidatePass(version)),
    };
    app = startTestApp(database, { analysis, candidateWaitMs: 2_000 });
    await app.createProject(Q);
    const caller = fakeBpmn({
      processes: [
        {
          id: 'P_A',
          name: 'Auftrag',
          elements: [{ kind: 'call', id: 'Call_B', name: 'Versand', ref: 'P_B' }],
        },
      ],
    });
    expect((await app.putModel(Q, 'a/auftrag', caller)).status).toBe(201);
    const callee = await app.putModel(
      Q,
      'b/versand',
      fakeBpmn({ processes: [{ id: 'P_B', name: 'Versand' }] }),
    );
    expect(callee.status).toBe(201);
    const gone = await app.putModel(
      Q,
      'c/alt',
      fakeBpmn({ processes: [{ id: 'P_C', name: 'Alt' }] }),
    );
    const { model } = (await gone.json()) as PutModelResult;
    expect(
      (await app.asOwner(`/api/v1/projects/${Q}/models/${model.id}`, { method: 'DELETE' })).status,
    ).toBe(204);
  });

  it('answers 404 for the process of a deleted model', async () => {
    const res = await app.asOwner(`/api/v1/projects/${Q}/network?focus=${enc('c/alt#P_C')}`);
    expect(res.status).toBe(404);
    const network = await json<ProcessNetwork>(await app.asOwner(`/api/v1/projects/${Q}/network`));
    expect(network.nodes.map((n) => n.ref)).toEqual(['a/auftrag#P_A', 'b/versand#P_B']);
  });

  it('answers at once while the candidate pass is held busy', async () => {
    // A change, so the landscape needs a new pass, which the held port then holds.
    expect(
      (await app.putModel(Q, 'd/neu', fakeBpmn({ processes: [{ id: 'P_D', name: 'Neu' }] })))
        .status,
    ).toBe(201);
    busy = true;
    const landscape = app.asOwner(`/api/v1/projects/${Q}/landscape`);
    while (waiting.length === 0) await new Promise((resolve) => setTimeout(resolve, 5));
    // The landscape's pass is held now; the network neither asks for one nor waits.
    const started = performance.now();
    const res = await app.asOwner(`/api/v1/projects/${Q}/network`);
    const network = await json<ProcessNetwork>(res);
    expect(res.headers.get('etag')).toBe(`"s${network.seq}-n${NETWORK_VERSION}"`);
    expect(res.headers.get('cache-control')).toBe('no-cache');
    expect(network).not.toHaveProperty('claimBoundUnavailable');
    const impact = await app.asOwner(
      `/api/v1/projects/${Q}/network/impact?process=${enc('a/auftrag#P_A')}`,
    );
    expect(impact.status).toBe(200);
    expect(performance.now() - started).toBeLessThan(1_000);
    expect(network.nodes).toHaveLength(3);
    expect(waiting).toHaveLength(1);
    busy = false;
    for (const release of waiting.splice(0)) release();
    const waited = await landscape;
    expect(waited.status).toBe(200);
    expect(waited.headers.get('cache-control')).toBe('no-store');
    await waited.arrayBuffer();
  });
});
