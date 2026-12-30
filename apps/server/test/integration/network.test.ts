/**
 * The process network over REST (M5 S3, §6.3) against PostgreSQL, on the event-253 fixture:
 * `nordwind-handel`'s corpus models with the fixture's relations and findings in place of their
 * own. `headTopology` reads what `networkTopology` reads from the whole head facts, and what the
 * fixture holds; every answer (the overview, every focus, impact and paths) equals the pure
 * core's over the same stored state; the ETag, the 304 after only the policy check and the
 * project row (`*` only for an answer that exists), the memo until the next event (an
 * `analysis.claimed` moves `seq`, not `graphKey`), an entry kept without its snapshot, one cold
 * read for requests at once; 404 and 422; no wait on a busy candidate pass; §3.2's consistency
 * pin with the chain's `reachedByCall`; and §2.3's fourth step on a collaboration whose message
 * flows end at embedded subprocesses; and over MCP (S7) `impact_of` and `trace_landscape_path`
 * with REST's answers. Dev landscape and synthetic models only.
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
import { impactOf, projectNetwork, tracePaths } from '@analyzr/relations';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { libraryAnalysis } from '../../src/analysis.ts';
import { placementsProcedure, relationsProcedure } from '../../src/app.ts';
import * as schema from '../../src/db/schema.ts';
import { createStore } from '../../src/db/store.ts';
import type { Actor } from '../../src/domain/actor.ts';
import type { AnalysisPort, Store } from '../../src/domain/ports.ts';
import {
  NETWORK_VERSION,
  NetworkMemo,
  networkUseCases,
  projectSnapshot,
} from '../../src/domain/use-cases/network.ts';
import { startTestApp, type TestApp } from '../support/app.ts';
import { corpusFiles, importAll } from '../support/corpus.ts';
import { createTestDatabase, type TestDatabase } from '../support/db.ts';
import { fakeAnalysis, fakeBpmn } from '../support/fake-analysis.ts';
import { mcpCaller } from '../support/mcp.ts';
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

/**
 * The store, counting the snapshots (each reads `headTopology` once) and the reads that ended;
 * `topology` runs before each `headTopology`, so a test can hold a snapshot or fail it.
 */
function countingStore(hooks: { topology?: () => Promise<void> } = {}) {
  const base = createStore(database.db);
  const stats = { snapshots: 0, reads: 0 };
  const store: Store = {
    read: async (fn) => {
      try {
        return await base.read((tx) =>
          fn({
            ...tx,
            facts: {
              ...tx.facts,
              headTopology: async (projectId, ends) => {
                stats.snapshots++;
                await hooks.topology?.();
                return tx.facts.headTopology(projectId, ends);
              },
            },
          }),
        );
      } finally {
        stats.reads++;
      }
    },
    write: (fn) => base.write(fn),
  };
  return { store, stats };
}

/** The network's use cases over `store` with `memo`, as the app builds them. */
function useCasesOver(store: Store, memo: NetworkMemo) {
  return networkUseCases(
    {
      store,
      analysis: t.analysis,
      clock: { now: () => new Date() },
      notifier: database.notifier,
      expectedProcedure: relationsProcedure,
      expectedPlacementProcedure: placementsProcedure,
    },
    memo,
  );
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
    // `*` matches an answer that exists (RFC 9110 §13.1.2): 304 after the read, 404 for an
    // unknown process.
    const any = { headers: { 'if-none-match': '*' } };
    const unknown = encodeURIComponent('vertrieb/order-handling#Process_Nope');
    for (const path of [`${API}/network`, `${API}/network/impact?process=${enc(ref)}`]) {
      const res = await t.asOwner(path, any);
      expect([res.status, res.headers.get('etag'), await res.text()], path).toEqual([
        304,
        etag,
        '',
      ]);
    }
    for (const path of [
      `${API}/network?focus=${unknown}`,
      `${API}/network/impact?process=${unknown}`,
      `${API}/network/paths?from=${enc(ref)}&to=${unknown}`,
    ]) {
      const res = await t.asOwner(path, any);
      expect(res.status, path).toBe(404);
      expect(res.headers.get('etag'), path).toBeNull();
    }
  });

  it('answers every route from an entry the memo keeps without its snapshot', async () => {
    // An entry one byte past the bound with its snapshot, and within it without: kept bare. Before
    // S3's fix, every overview after the first answered 500 from such an entry.
    const entry = projectSnapshot({
      project: { id: project.id, lastSeq: pure.seq },
      input: pure.input,
    });
    const memo = new NetworkMemo({ entryBytes: entry.bytes - entry.inputBytes });
    const { store, stats } = countingStore();
    const useCases = useCasesOver(store, memo);
    const actor: Actor = await t.useCases.localOwnerActor('analyzr-web');
    const ref = pure.graph.nodes.find((n) => n.name === 'Order handling')?.ref ?? ('' as Ref);
    const to = pure.graph.nodes.find((n) => n.name === 'Rechnungsstellung')?.ref ?? ('' as Ref);
    for (let i = 0; i < 2; i++) {
      expect(asJson(await useCases.getProcessNetwork(actor, P))).toEqual(expectedNetwork(pure));
      expect(stats.snapshots).toBe(1);
      expect(memo.size).toBe(1);
    }
    for (let i = 0; i < 2; i++) {
      const focus = await useCases.getProcessNetwork(actor, P, { focus: ref });
      expect(asJson(focus)).toEqual(expectedNetwork(pure, ref));
      // Without its snapshot the entry reads it again, and projects only the focus.
      expect(stats.snapshots).toBe(2 + i);
    }
    const query = { process: ref, direction: 'dependents', depth: 3, include: 'open' } as const;
    const paths = { from: ref, to, maxHops: 6, include: 'open' } as const;
    for (let i = 0; i < 2; i++) {
      expect(asJson(await useCases.getNetworkImpact(actor, P, query))).toEqual(
        asJson({ seq: pure.seq, ...impactOf(pure.graph, query) }),
      );
      expect(asJson(await useCases.traceNetworkPaths(actor, P, paths))).toEqual(
        asJson({ seq: pure.seq, ...tracePaths(pure.graph, paths) }),
      );
    }
    expect(stats.snapshots).toBe(3);
    expect(memo.get(project.id, `${pure.seq} ${NETWORK_VERSION}`)?.input).toBeNull();
  });

  it('reads once for requests at once that find no kept entry, and fails them together', async () => {
    let release: () => void = () => undefined;
    const hold = () => new Promise<void>((resolve) => (release = resolve));
    let held = hold();
    let fail = false;
    const { store, stats } = countingStore({
      topology: async () => {
        await held;
        if (fail) throw new Error('the snapshot failed');
      },
    });
    // A memo that keeps nothing: every request reads, as past the entry bound.
    const memo = new NetworkMemo({ entryBytes: 0 });
    const useCases = useCasesOver(store, memo);
    const actor: Actor = await t.useCases.localOwnerActor('analyzr-web');
    const ref = pure.graph.nodes[0]?.ref ?? ('' as Ref);
    const answers = Promise.all([
      ...Array.from({ length: 5 }, () => useCases.getProcessNetwork(actor, P)),
      useCases.getProcessNetwork(actor, P, { focus: ref }),
      useCases.getNetworkImpact(actor, P, {
        process: ref,
        direction: 'dependencies',
        depth: 3,
        include: 'open',
      }),
    ]);
    // The six that follow the first end their transactions and wait; then the first may read.
    while (stats.reads < 6) await new Promise((resolve) => setTimeout(resolve, 5));
    expect(stats.snapshots).toBe(1);
    release();
    const [first, ...rest] = await answers;
    expect(asJson(first)).toEqual(expectedNetwork(pure));
    for (const answer of rest.slice(0, 4)) expect(answer).toBe(first);
    expect(asJson(rest[4])).toEqual(expectedNetwork(pure, ref));
    expect(asJson(rest[5])).toEqual(
      asJson({
        seq: pure.seq,
        ...impactOf(pure.graph, { process: ref, direction: 'dependencies', include: 'open' }),
      }),
    );
    expect([stats.snapshots, memo.size]).toEqual([1, 0]);

    // A failed read fails the requests that waited for it, and the next request reads again.
    // It fails only once the other two wait for it: one that came later would read for itself.
    fail = true;
    held = hold();
    const before = stats.reads;
    const failing = Promise.allSettled(
      Array.from({ length: 3 }, () => useCases.getProcessNetwork(actor, P)),
    );
    while (stats.reads < before + 2) await new Promise((resolve) => setTimeout(resolve, 5));
    release();
    const failed = await failing;
    expect(failed.map((r) => r.status)).toEqual(['rejected', 'rejected', 'rejected']);
    expect(stats.snapshots).toBe(2);
    fail = false;
    expect(asJson(await useCases.getProcessNetwork(actor, P))).toEqual(expectedNetwork(pure));
    expect(stats.snapshots).toBe(3);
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
    const current = (await t.asOwner(`${API}/network`)).headers.get('etag') ?? '';
    const seq = Number(/^"s(\d+)-/.exec(current)?.[1]);
    for (const path of [
      `${API}/network`,
      `${API}/network/impact?process=${enc(ref)}`,
      `${API}/network/paths?from=${enc(ref)}&to=${enc(ref)}`,
    ]) {
      expect((await t.asToken(foreign.secret, path)).status, path).toBe(404);
      // The policy check comes before any tag: no 304 and no ETag for a foreign project, whatever
      // the caller names, and none for a project that does not exist.
      for (const tag of ['*', current, `"s0-n${NETWORK_VERSION}"`, `"s${seq - 1}-n1"`]) {
        const init = { headers: { 'if-none-match': tag } };
        const res = await t.asToken(foreign.secret, path, init);
        expect([res.status, res.headers.get('etag')], `${path} ${tag}`).toEqual([404, null]);
      }
      const nowhere = await t.asOwner(path.replace(API, '/api/v1/projects/nw-nirgends'), {
        headers: { 'if-none-match': '*' },
      });
      expect([nowhere.status, nowhere.headers.get('etag')], path).toEqual([404, null]);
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

  it('answers impact_of and trace_landscape_path over MCP as REST does (S7)', async () => {
    const mcp = await mcpCaller(t, (await t.createToken(P, ['analyzr:read'])).secret);
    try {
      /** The tool's answer, equal to REST's body as structured content and as text. */
      const same = async (tool: string, args: Record<string, string | number>, path: string) => {
        const rest = await json<Record<string, unknown>>(await t.asOwner(`${API}/network/${path}`));
        const answer = await mcp.call(tool, { projectId: P, ...args });
        expect(answer.isError, answer.text).toBe(false);
        expect(answer.data, path).toEqual(rest);
        expect(JSON.parse(answer.text), path).toEqual(rest);
        return rest;
      };
      const refs = pure.graph.nodes.map((n) => n.ref);
      let reached = 0;
      let paths = 0;
      const hints = new Set<unknown>();
      for (const [i, ref] of refs.entries()) {
        // The defaults are REST's: dependents, depth 3, open; 6 hops, open.
        const impact = await same(
          'impact_of',
          { process: ref },
          `impact?process=${enc(ref)}&direction=dependents&depth=3&include=open`,
        );
        expect(impact).toMatchObject({ direction: 'dependents', depth: 3, include: 'open' });
        reached += (impact as unknown as NetworkImpact).reachedCount;
        await same(
          'impact_of',
          { process: ref, direction: 'dependencies', depth: 10, include: 'accepted' },
          `impact?process=${enc(ref)}&direction=dependencies&depth=10&include=accepted`,
        );
        for (const to of [refs[(i + 1) % refs.length] ?? '', refs[(i + 7) % refs.length] ?? '']) {
          const open = await same(
            'trace_landscape_path',
            { from: ref, to },
            `paths?from=${enc(ref)}&to=${enc(to)}&maxHops=6&include=open`,
          );
          expect(open).toMatchObject({ maxHops: 6, include: 'open' });
          const accepted = await same(
            'trace_landscape_path',
            { from: ref, to, maxHops: 10, include: 'accepted' },
            `paths?from=${enc(ref)}&to=${enc(to)}&maxHops=10&include=accepted`,
          );
          paths += (open as unknown as NetworkPaths).pathCount;
          hints.add(open['hint']).add(accepted['hint']);
        }
      }
      expect(reached).toBeGreaterThan(0);
      expect(paths).toBeGreaterThan(0);
      expect([...hints]).toEqual(
        expect.arrayContaining([null, 'exists-with-open', 'reverse-exists']),
      );

      // An unknown process is REST's problem, as a tool error; a fact's ref is no process's.
      const [ref] = refs;
      for (const unknown of [
        'vertrieb/order-handling#Process_Nope',
        fixture.relations[0]?.fromRef,
      ]) {
        for (const [tool, args] of [
          ['impact_of', { process: unknown }],
          ['trace_landscape_path', { from: ref, to: unknown }],
          ['trace_landscape_path', { from: unknown, to: ref }],
        ] as const) {
          const answer = await mcp.call(tool, { projectId: P, ...args });
          expect(answer.isError, tool).toBe(true);
          expect(answer.data, tool).toBeUndefined();
          expect(JSON.parse(answer.text), tool).toMatchObject({ code: 'not-found', status: 404 });
        }
      }
    } finally {
      await mcp.close();
    }
  });

  it('pins §3.2: the chain’s reachedByCall equals a process’s dependencies at distance 1 over accepted calls, and a gone callee its open end', async () => {
    // An accepted call into a model that is deleted then: the chain still lists its callee (it
    // checks no endpoint), and the network shows it as an open end.
    const call = fixture.relations.find((r) => r.type === 'call' && r.status === 'accepted');
    if (call === undefined) throw new Error('the fixture has an accepted call');
    const alt = await t.putModel(
      P,
      'zz/alt',
      `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="t">
  <bpmn:process id="P_Alt" name="Alter Ablauf" isExecutable="false"/>
</bpmn:definitions>`,
    );
    expect(alt.status).toBe(201);
    const { model } = (await alt.json()) as PutModelResult;
    expect((await t.asOwner(`${API}/models/${model.id}`, { method: 'DELETE' })).status).toBe(204);
    // Written after the deletion, whose recompute would make a relation without assertions
    // obsolete; the chain's writes below move `seq`.
    const gone = {
      ...call,
      id: 'rel_01J9Z3N4X5Q6R7S8T9V0W1X2ZZ',
      toRef: 'zz/alt#P_Alt' as Ref,
      endpointState: 'missing' as const,
    };
    await replaceRelations(database.db, project.id, [...fixture.relations, gone], fixture.findings);
    const now = await pureNetwork(database.db, P);
    expect(now.input.relations.some((r) => r.id === gone.id)).toBe(true);

    const processes = now.graph.nodes.map((n) => n.ref);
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
    const toRef = new Map(now.input.relations.map((r) => [r.id, r.toRef]));
    let live = 0;
    let open = 0;
    for (const [i, process] of processes.entries()) {
      const step = await json<ValueChainStepDetail>(
        await t.asOwner(chainPath(P, `/steps/step-${i}`)),
      );
      const impact = await json<NetworkImpact>(
        await t.asOwner(
          `${API}/network/impact?process=${enc(process)}&direction=dependencies&depth=1`,
        ),
      );
      // The callees over accepted calls, straight from the graph (any accepted relation of the
      // edge, not just the three `via` names), each reached at distance 1 in either certainty.
      const callees = now.graph.edges
        .filter((e) => e.type === 'call' && e.from === i && e.liveStatuses.includes('accepted'))
        .map((e) => now.graph.nodes[e.to]?.ref ?? '');
      const reached = new Set<string>(
        impact.reached.filter((e) => e.distance === 1).map((e) => e.ref),
      );
      for (const callee of callees)
        expect(reached.has(callee), `${process} → ${callee}`).toBe(true);
      // The accepted calls whose callee is gone: the network's open ends at the process.
      const gones = impact.openEnds
        .filter((e) => e.type === 'call' && e.status === 'accepted' && e.atProcess === process)
        .map((e) => toRef.get(e.relationId) ?? '');
      expect(
        step.placements.reachedByCall.map((r) => r.process),
        process,
      ).toEqual([...new Set([...callees, ...gones])].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
      live += callees.length;
      open += gones.length;
    }
    // The fixture's 9 accepted calls, between distinct processes, and the call into zz/alt.
    expect(live).toBeGreaterThan(0);
    expect(open).toBe(1);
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

/**
 * A collaboration whose message flows end where bpmn-facts gives no endpoint (§2.3's fourth
 * step, S1 D17): an embedded subprocess with content, which has no fact; an empty one in a lane,
 * one that reads a data store and one a boundary event is attached to, which have one since M6
 * §3.12; a black-box pool; and the typed start of an event subprocess.
 */
const COLLABORATION = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="t">
  <bpmn:message id="Msg_Order" name="Bestellung"/>
  <bpmn:message id="Msg_Stock" name="Bestand"/>
  <bpmn:signal id="Sig_Stop" name="Lieferstopp"/>
  <bpmn:collaboration id="C">
    <bpmn:participant id="Pool_A" name="Vertrieb" processRef="Process_A"/>
    <bpmn:participant id="Pool_B" name="Lager" processRef="Process_B"/>
    <bpmn:participant id="Pool_X" name="Kunde"/>
    <bpmn:messageFlow id="F_Sub" sourceRef="Send_A" targetRef="Sub_B" messageRef="Msg_Order"/>
    <bpmn:messageFlow id="F_Back" sourceRef="Sub_B" targetRef="Task_A"/>
    <bpmn:messageFlow id="F_Lane" sourceRef="Task_A" targetRef="Sub_Lane"/>
    <bpmn:messageFlow id="F_Store" sourceRef="Sub_Store" targetRef="Pool_A"/>
    <bpmn:messageFlow id="F_Bound" sourceRef="Sub_Bound" targetRef="Task_A"/>
    <bpmn:messageFlow id="F_Evt" sourceRef="Send_Stock" targetRef="Start_Evt" messageRef="Msg_Stock"/>
    <bpmn:messageFlow id="F_Box" sourceRef="Pool_X" targetRef="Sub_B"/>
    <bpmn:messageFlow id="F_Box2" sourceRef="Send_A" targetRef="Pool_X"/>
  </bpmn:collaboration>
  <bpmn:process id="Process_A" name="Bestellung" isExecutable="false">
    <bpmn:sendTask id="Send_A" name="Bestellen" messageRef="Msg_Order"/>
    <bpmn:userTask id="Task_A" name="Bestätigung lesen"/>
    <bpmn:sendTask id="Send_Stock" name="Bestand melden" messageRef="Msg_Stock"/>
  </bpmn:process>
  <bpmn:process id="Process_B" name="Kommissionierung" isExecutable="false">
    <bpmn:laneSet id="LS">
      <bpmn:lane id="Lane_B" name="Lager">
        <bpmn:flowNodeRef>Sub_Lane</bpmn:flowNodeRef>
      </bpmn:lane>
    </bpmn:laneSet>
    <bpmn:dataStoreReference id="Store_B" name="Bestand" dataStoreRef="DS"/>
    <bpmn:subProcess id="Sub_B" name="Packen">
      <bpmn:startEvent id="Sub_Start"/>
      <bpmn:task id="Sub_Task" name="Packen"/>
    </bpmn:subProcess>
    <bpmn:subProcess id="Sub_Lane" name="Umlagern"/>
    <bpmn:subProcess id="Sub_Store" name="Bestand lesen">
      <bpmn:dataInputAssociation id="DIA"><bpmn:sourceRef>Store_B</bpmn:sourceRef></bpmn:dataInputAssociation>
    </bpmn:subProcess>
    <bpmn:subProcess id="Sub_Bound" name="Prüfen"/>
    <bpmn:boundaryEvent id="Bound_Stop" name="Abbruch" attachedToRef="Sub_Bound">
      <bpmn:signalEventDefinition signalRef="Sig_Stop"/>
    </bpmn:boundaryEvent>
    <bpmn:subProcess id="Evt_Sub" triggeredByEvent="true">
      <bpmn:startEvent id="Start_Evt" name="Bestand gemeldet">
        <bpmn:messageEventDefinition messageRef="Msg_Stock"/>
      </bpmn:startEvent>
    </bpmn:subProcess>
  </bpmn:process>
  <bpmn:dataStore id="DS" name="Lagerbestand"/>
</bpmn:definitions>`;

describe('§2.3’s fourth step on a collaboration', () => {
  const K = 'nw-kollaboration';
  const API_K = `/api/v1/projects/${K}`;
  const M = 'lager/kollaboration';
  let pure: PureNetwork;
  let kollaboration: Project;

  beforeAll(async () => {
    kollaboration = await t.createProject(K);
    expect((await t.putModel(K, M, COLLABORATION)).status).toBe(201);
    pure = await pureNetwork(database.db, K);
  });

  it('places the flows’ ends without a fact of their own as networkTopology does', async () => {
    const read = await createStore(database.db).read((tx) =>
      tx.facts.headTopology(kollaboration.id, endsOf(pure.input)),
    );
    expect(sortedTopology(read)).toEqual(sortedTopology(pure.input.topology));
    // Through the subprocess's content; the black-box pool has no element.
    expect(sortedTopology(read).elements).toEqual([
      { modelKey: M, elementId: 'Sub_B', processId: 'Process_B' },
    ]);
    // The empty ones by their facts, which are no start and carry no key.
    expect(
      sortedTopology(read)
        .facts.filter((f) => f.kind === 'subprocess')
        .map((f) => [f.elementId, f.processId, f.isStart, f.key]),
    ).toEqual([
      ['Sub_Bound', 'Process_B', false, null],
      ['Sub_Lane', 'Process_B', false, null],
      ['Sub_Store', 'Process_B', false, null],
    ]);
    // The typed start of an event subprocess is a start (the reply rule, §3.2).
    expect(read.facts.find((f) => f.elementId === 'Start_Evt')).toMatchObject({
      kind: 'msg_catch',
      isStart: true,
      key: 'Bestand',
    });
    expect(read.messageFlows).toHaveLength(8);
  });

  it('draws the flows between the two pools, and answers as the pure core does', async () => {
    const answer = await json<ProcessNetwork>(await t.asOwner(`${API_K}/network`));
    expect(answer).toEqual(expectedNetwork(pure));
    expect(answer.edges.map((e) => [e.key, e.counts.modelled, e.keys])).toEqual([
      [`flow|${M}#Process_A|${M}#Process_B`, 3, ['Bestand', 'Bestellung']],
      [`flow|${M}#Process_B|${M}#Process_A`, 3, []],
    ]);
    // The two flows to and from the black-box pool draw nothing.
    expect(answer.size.flows).toBe(6);
    const [a, b] = [`${M}#Process_A`, `${M}#Process_B`] as [Ref, Ref];
    expect(await json(await t.asOwner(`${API_K}/network?focus=${enc(b)}`))).toEqual(
      expectedNetwork(pure, b),
    );
    expect(asJson(projectNetwork(pure.input, { focus: a }))).toMatchObject({
      focus: { process: a },
    });
    for (const direction of ['dependents', 'dependencies'] as const) {
      const query = { process: a, direction, depth: 3, include: 'accepted' } as const;
      expect(
        await json(
          await t.asOwner(
            `${API_K}/network/impact?process=${enc(a)}&direction=${direction}&include=accepted`,
          ),
        ),
      ).toEqual(asJson({ seq: pure.seq, ...impactOf(pure.graph, query) }));
    }
    const paths = await json<NetworkPaths>(
      await t.asOwner(`${API_K}/network/paths?from=${enc(a)}&to=${enc(b)}`),
    );
    expect(paths).toEqual(
      asJson({
        seq: pure.seq,
        ...tracePaths(pure.graph, { from: a, to: b, maxHops: 6, include: 'open' }),
      }),
    );
    expect(paths.pathCount).toBe(1);
  });
});
