/**
 * A claim and the projects whose candidates are not at hand (blind review
 * 14): it names a project in `deferred` only for tasks it could take (a
 * model narrows them), so a claim for a model with nothing to do is told so
 * rather than to come back for ever; and where its warm-up foresaw tasks
 * that other claims took first, it computes the passes of the projects it
 * deferred and claims again (the owner's „Server wartet, versucht neu“),
 * round after round until it is full, nothing is deferred or no pass comes
 * (blind review 15), so agents whose procedure stops at an empty claim get a
 * task; a later round takes only the room left, with leases from its own
 * start, and when it fails the tasks claimed before reach the caller. While
 * the passes' queue is full, a claim, over REST and MCP, waits for room
 * within that wait (the owner's „Server wartet auch dann“, blind review 18),
 * holding no transaction, and answers `deferred` only after it.
 */
import { LEASE_MINUTES, type ClaimResult } from '@analyzr/contracts';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { candidatePass } from '@analyzr/relations';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { CandidatePasses } from '../../src/candidate-passes.ts';
import type { AnalysisPort } from '../../src/domain/ports.ts';
import { DecodedPass, encodePass } from '../../src/parse/candidate-codec.ts';
import { startTestApp, testClock, type TestApp } from '../support/app.ts';
import { createTestDatabase, type TestDatabase } from '../support/db.ts';
import { fakeAnalysis, fakeBpmn, type FakeModelSpec } from '../support/fake-analysis.ts';
import { listen } from '../support/http.ts';
import { claimKinds, release } from '../support/pipeline.ts';
import { chain } from '../support/value-chain.ts';

function side(kind: 'msg_throw' | 'msg_catch', word: string): FakeModelSpec {
  return {
    processes: [
      {
        id: `Process_${word}`,
        elements: Array.from({ length: 5 }, (_, i) => ({
          kind,
          id: `${kind === 'msg_throw' ? 'Event' : 'Start'}_${i}`,
          name: `${word} ${i}`,
        })),
      },
    ],
  };
}

/** What a claim gave, compactly: its items' model keys and its deferred projects. */
const shown = (r: ClaimResult) => ({
  items: r.items.map((i) => (i.kind === 'relations' ? i.modelKey : i.kind)),
  ...(r.deferred ? { deferred: r.deferred.map((d) => `${d.projectKey}:${d.tasks}`) } : {}),
});

/** Like {@link shown}, with each item's project. */
const placed = (r: ClaimResult) => ({
  items: r.items.map((i) => (i.kind === 'relations' ? `${i.projectKey}:${i.modelKey}` : i.kind)),
  ...(r.deferred ? { deferred: r.deferred.map((d) => `${d.projectKey}:${d.tasks}`) } : {}),
});

/** A project of a sender and a receiver of `word`: two relations tasks, the sender's older. */
async function senderAndReceiver(t: TestApp, key: string, word: string): Promise<void> {
  await t.createProject(key);
  expect((await t.putModel(key, 'a/sender', fakeBpmn(side('msg_throw', word)))).status).toBe(201);
  expect((await t.putModel(key, 'b/receiver', fakeBpmn(side('msg_catch', word)))).status).toBe(201);
}

/**
 * An app whose passes say, per landscape (by the word of its project), what
 * `behave` says for that word's `call`-th computation (from 1): `busy` (the
 * server too busy, not kept), `too-complex` (kept) or the pass, after
 * `behave` resolves. Up to four passes compute at once, so a pass asked for
 * starts at once.
 */
type Behaviour = 'busy' | 'too-complex' | 'ok';
async function wordApp(
  words: readonly string[],
  behave: (word: string, call: number) => Behaviour | Promise<Behaviour>,
  options: Parameters<typeof startTestApp>[1] = {},
) {
  const database = await createTestDatabase();
  const calls = new Map<string, number>();
  const wordOf = (text: string) => words.find((w) => text.includes(w)) ?? '';
  const passes = new CandidatePasses(
    async (facts) => {
      const word = wordOf(JSON.stringify(facts));
      const call = (calls.get(word) ?? 0) + 1;
      calls.set(word, call);
      const behaviour = await behave(word, call);
      if (behaviour === 'busy') return { ok: false, reason: 'server-busy' };
      if (behaviour === 'too-complex') return { ok: false, reason: 'too-complex' };
      return { ok: true, pass: new DecodedPass(encodePass(candidatePass(facts))) };
    },
    { concurrency: 4 },
  );
  const analysis: AnalysisPort = {
    ...fakeAnalysis(),
    candidatePass: (request) => passes.get(request),
    cachedCandidatePass: (version) => passes.peek(version),
  };
  const t = startTestApp(database, { analysis, ...options });
  return { database, t, calls, analysis, passes };
}

const claimAs =
  (t: TestApp) =>
  async (body: object): Promise<ClaimResult> => {
    const res = await t.asOwner('/api/v1/analyses/claim', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kinds: ['relations'], max: 1, ...body }),
    });
    expect(res.status).toBe(200);
    return (await res.json()) as ClaimResult;
  };

describe('a claim narrowed to a model (blind review 14)', () => {
  let database: TestDatabase;
  let t: TestApp;
  let computed = 0;
  beforeAll(async () => {
    database = await createTestDatabase();
    const passes = new CandidatePasses((facts) => {
      computed++;
      return Promise.resolve({ ok: true, pass: new DecodedPass(encodePass(candidatePass(facts))) });
    });
    const analysis: AnalysisPort = {
      ...fakeAnalysis(),
      candidatePass: (request) => passes.get(request),
      cachedCandidatePass: (version) => passes.peek(version),
    };
    t = startTestApp(database, { analysis });
    await t.createProject('p');
    expect((await t.putModel('p', 'a/sender', fakeBpmn(side('msg_throw', 'Auftrag')))).status).toBe(
      201,
    );
    expect(
      (await t.putModel('p', 'b/receiver', fakeBpmn(side('msg_catch', 'Auftrag')))).status,
    ).toBe(201);
  }, 120_000);
  afterAll(() => database.drop());

  const claim = async (body: object): Promise<ClaimResult> => {
    const res = await t.asOwner('/api/v1/analyses/claim', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kinds: ['relations'], max: 1, ...body }),
    });
    expect(res.status).toBe(200);
    return (await res.json()) as ClaimResult;
  };

  it('names the project in deferred only for the model’s own tasks', async () => {
    expect(shown(await claim({ projectId: 'p', modelKey: 'a/sender' }))).toEqual({
      items: ['a/sender'],
    });
    // A new head whose pass nobody computed; its task and the receiver's wait in `p`.
    expect((await t.putModel('p', 'c/other', fakeBpmn(side('msg_catch', 'Rechnung')))).status).toBe(
      201,
    );
    const before = computed;
    // The sender's task is claimed: nothing for this claim to wait for, so no `deferred`.
    expect(shown(await claim({ projectId: 'p', modelKey: 'a/sender' }))).toEqual({ items: [] });
    expect(shown(await claim({ projectId: 'p', modelKey: 'zz/none' }))).toEqual({ items: [] });
    expect(computed).toBe(before);
    // The receiver's task is the claim's own: its pass is computed and the task handed out.
    const [item] = (await claim({ projectId: 'p', modelKey: 'b/receiver' })).items;
    expect(item?.kind === 'relations' && item.modelKey).toBe('b/receiver');
    expect(computed).toBe(before + 1);
  });
});

describe('a claim narrowed to a model whose project’s pass is missing (blind review 15)', () => {
  it('counts the deferred project’s tasks under the claim’s own filter', async () => {
    const h = await wordApp(['Auftrag'], () => 'busy');
    try {
      await senderAndReceiver(h.t, 'p', 'Auftrag');
      const claim = claimAs(h.t);
      // The server is too busy for the head's pass every time: one task is the receiver's own.
      expect(shown(await claim({ projectId: 'p', modelKey: 'b/receiver' }))).toEqual({
        items: [],
        deferred: ['p:1'],
      });
      expect(shown(await claim({ projectId: 'p' }))).toEqual({ items: [], deferred: ['p:2'] });
    } finally {
      await h.database.drop();
    }
  }, 60_000);
});

describe('claims racing for the tasks their warm-up foresaw (blind review 14)', () => {
  let database: TestDatabase;
  let t: TestApp;
  /** Head pass requests per landscape (by its models), and the gate the first pass waits at. */
  const asked: string[] = [];
  let open = () => {};
  beforeAll(async () => {
    database = await createTestDatabase();
    const gate = new Promise<void>((resolve) => (open = resolve));
    const passes = new CandidatePasses(async (facts) => {
      await gate;
      return { ok: true, pass: new DecodedPass(encodePass(candidatePass(facts))) };
    });
    const analysis: AnalysisPort = {
      ...fakeAnalysis(),
      candidatePass: (request) => {
        asked.push(request.version ?? '');
        return passes.get(request);
      },
      cachedCandidatePass: (version) => passes.peek(version),
    };
    t = startTestApp(database, { analysis });
    for (const [key, word] of [
      ['first', 'Auftrag'],
      ['second', 'Rechnung'],
    ] as const) {
      await t.createProject(key);
      expect((await t.putModel(key, 'a/sender', fakeBpmn(side('msg_throw', word)))).status).toBe(
        201,
      );
      expect((await t.putModel(key, 'b/receiver', fakeBpmn(side('msg_catch', word)))).status).toBe(
        201,
      );
    }
  }, 120_000);
  afterAll(() => database.drop());

  it('gives each of three agents claiming one task at once a task', async () => {
    const one = async (): Promise<ClaimResult> => {
      const res = await t.asOwner('/api/v1/analyses/claim', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ max: 1, kinds: ['relations'] }),
      });
      expect(res.status).toBe(200);
      return (await res.json()) as ClaimResult;
    };
    const pending = [one(), one(), one()];
    // Each claim's warm-up foresees the oldest task, `first`'s, and asks for its pass; only then
    // the pass is computed, so the third claim finds `first`'s two tasks taken.
    await expect.poll(() => asked.length).toBe(3);
    expect(new Set(asked).size).toBe(1);
    open();
    const results = (await Promise.all(pending)).map(shown);
    expect(results.map((r) => r.deferred)).toEqual([undefined, undefined, undefined]);
    expect(results.flatMap((r) => r.items).sort()).toEqual(['a/sender', 'a/sender', 'b/receiver']);
  });
});

describe('five agents claiming one task each over three projects (blind review 15)', () => {
  let database: TestDatabase;
  let t: TestApp;
  const asked: string[] = [];
  let open1 = () => {};
  let open2 = () => {};
  beforeAll(async () => {
    database = await createTestDatabase();
    const gate1 = new Promise<void>((resolve) => (open1 = resolve));
    const gate2 = new Promise<void>((resolve) => (open2 = resolve));
    const passes = new CandidatePasses(async (facts) => {
      const text = JSON.stringify(facts);
      if (text.includes('Auftrag')) await gate1;
      if (text.includes('Rechnung')) await gate2;
      return { ok: true, pass: new DecodedPass(encodePass(candidatePass(facts))) };
    });
    const analysis: AnalysisPort = {
      ...fakeAnalysis(),
      candidatePass: (request) => {
        asked.push(request.version ?? '');
        return passes.get(request);
      },
      cachedCandidatePass: (version) => passes.peek(version),
    };
    t = startTestApp(database, { analysis });
    for (const [key, word] of [
      ['first', 'Auftrag'],
      ['second', 'Rechnung'],
      ['third', 'Lieferung'],
    ] as const) {
      await senderAndReceiver(t, key, word);
    }
  }, 120_000);
  afterAll(() => database.drop());

  it('gives each a task: a claim whose round found its tasks taken claims again', async () => {
    const claim = claimAs(t);
    const pending = Array.from({ length: 5 }, () => claim({}));
    // Each warm-up foresees `first`'s oldest task; then two claims take `first`'s tasks.
    await expect.poll(() => asked.length).toBe(5);
    expect(new Set(asked).size).toBe(1);
    const firstVersion = asked[0];
    open1();
    // The three left with room compute the pass of the oldest deferred project, `second`'s …
    await expect
      .poll(() => asked.filter((v) => v !== firstVersion).length, { timeout: 15_000 })
      .toBe(3);
    open2();
    // … two take its tasks, and the last one's next round computes `third`'s and takes one.
    const results = (await Promise.all(pending)).map(placed);
    expect(results.filter((r) => r.items.length !== 1 || r.deferred !== undefined)).toEqual([]);
    expect(results.flatMap((r) => r.items).sort()).toEqual([
      'first:a/sender',
      'first:b/receiver',
      'second:a/sender',
      'second:b/receiver',
      'third:a/sender',
    ]);
  }, 60_000);
});

describe('a claim with room for several tasks (blind review 15)', () => {
  let h: Awaited<ReturnType<typeof wordApp>>;
  let open = () => {};
  beforeAll(async () => {
    const gate = new Promise<void>((resolve) => (open = resolve));
    // The warm-up's passes are refused; the next round's wait at the gate.
    h = await wordApp(['Auftrag', 'Rechnung'], async (_word, call) => {
      if (call === 1) return 'busy';
      await gate;
      return 'ok';
    });
    await senderAndReceiver(h.t, 'one', 'Auftrag');
    await senderAndReceiver(h.t, 'two', 'Rechnung');
  }, 120_000);
  afterAll(() => h.database.drop());

  it('computes the passes of every deferred project its room needs in one round', async () => {
    const pending = claimAs(h.t)({ max: 3 });
    // Both projects' passes are asked for again, together, before either is at hand.
    await expect
      .poll(() => [h.calls.get('Auftrag'), h.calls.get('Rechnung')], { timeout: 15_000 })
      .toEqual([2, 2]);
    open();
    expect(placed(await pending)).toEqual({
      items: ['one:a/sender', 'one:b/receiver', 'two:a/sender'],
    });
  }, 60_000);
});

describe('a claim’s later rounds (blind review 15)', () => {
  it('names no deferred project once the claim is full', async () => {
    const h = await wordApp(['Auftrag', 'Rechnung'], () => 'ok');
    try {
      await senderAndReceiver(h.t, 'kept', 'Auftrag');
      await senderAndReceiver(h.t, 'later', 'Rechnung');
      // The warm-up foresees `kept`'s task and takes it; `later`'s pass is not at hand.
      expect(placed(await claimAs(h.t)({ max: 1 }))).toEqual({ items: ['kept:a/sender'] });
      expect(h.calls.get('Rechnung')).toBeUndefined();
    } finally {
      await h.database.drop();
    }
  }, 60_000);

  it('takes only the room left, with leases from its own transaction', async () => {
    const clock = testClock(new Date('2026-12-09T10:00:00.000Z'));
    const h = await wordApp(
      ['Auftrag', 'Rechnung'],
      (word, call) => {
        if (word !== 'Rechnung') return 'ok';
        if (call === 1) return 'busy';
        // The later round's pass takes 20 s.
        clock.advance(20_000);
        return 'ok';
      },
      { clock },
    );
    try {
      await senderAndReceiver(h.t, 'kept', 'Auftrag');
      await senderAndReceiver(h.t, 'later', 'Rechnung');
      const claim = claimAs(h.t);
      // `kept` keeps one claimable task, its pass computed; `later` has two.
      expect(placed(await claim({ projectId: 'kept', modelKey: 'a/sender' }))).toEqual({
        items: ['kept:a/sender'],
      });
      const start = clock.now().getTime();
      const result = await claim({ max: 2 });
      // The first round takes `kept`'s task and defers `later`; the next one takes one of
      // `later`'s two, as much as the claim has room for, not `max`.
      expect(placed(result)).toEqual({ items: ['kept:b/receiver', 'later:a/sender'] });
      const minutes = LEASE_MINUTES * 60_000;
      expect(result.items.map((i) => i.leaseUntil)).toEqual([
        new Date(start + minutes).toISOString(),
        new Date(start + 20_000 + minutes).toISOString(),
      ]);
      expect(placed(await claim({ max: 5 }))).toEqual({ items: ['later:b/receiver'] });
    } finally {
      await h.database.drop();
    }
  }, 60_000);

  it('reads a pass kept by now over the warm-up’s refusal, in one claim transaction', async () => {
    const h = await wordApp(['Auftrag'], () => 'ok');
    try {
      await senderAndReceiver(h.t, 'p', 'Auftrag');
      // The warm-up's wait ends as the pass is kept (its reader refused at that moment).
      let refused = false;
      h.analysis.candidatePass = async (request) => {
        const outcome = await h.passes.get(request);
        if (refused) return outcome;
        refused = true;
        return { ok: false, reason: 'server-busy' };
      };
      const db = h.database.db as unknown as { transaction: (...args: unknown[]) => unknown };
      const transaction = db.transaction.bind(db);
      let writes = 0;
      db.transaction = (...args: unknown[]) => {
        if (args.length === 1) writes++;
        return transaction(...args);
      };
      expect(placed(await claimAs(h.t)({ max: 1 }))).toEqual({ items: ['p:a/sender'] });
      expect(refused).toBe(true);
      expect(writes).toBe(1);
    } finally {
      await h.database.drop();
    }
  }, 60_000);

  it('answers the tasks claimed before when a later round fails, and the projects deferred', async () => {
    let armed = false;
    const h = await wordApp(['Auftrag', 'Rechnung'], (word, call) => {
      if (word !== 'Rechnung') return 'ok';
      if (call === 1) return 'busy';
      // The next write transaction, the later round's claim, fails at its start.
      armed = true;
      return 'ok';
    });
    try {
      await senderAndReceiver(h.t, 'kept', 'Auftrag');
      await senderAndReceiver(h.t, 'later', 'Rechnung');
      const claim = claimAs(h.t);
      expect(placed(await claim({ projectId: 'kept', modelKey: 'a/sender' }))).toEqual({
        items: ['kept:a/sender'],
      });
      const db = h.database.db as unknown as { transaction: (...args: unknown[]) => unknown };
      const transaction = db.transaction.bind(db);
      db.transaction = (...args: unknown[]) => {
        if (armed && args.length === 1) {
          armed = false;
          return Promise.reject(new Error('injected: connection terminated unexpectedly'));
        }
        return transaction(...args);
      };
      const result = await claim({ max: 3 });
      expect(placed(result)).toEqual({ items: ['kept:b/receiver'], deferred: ['later:2'] });
      // The task answered is the caller's: nobody else gets it, and `later`'s two come next.
      expect(placed(await claim({ max: 5 }))).toEqual({
        items: ['later:a/sender', 'later:b/receiver'],
      });
    } finally {
      await h.database.drop();
    }
  }, 60_000);

  it('hands out a deferred project’s task once its pass came out too complex', async () => {
    const h = await wordApp(['Auftrag'], (_word, call) => (call === 1 ? 'busy' : 'too-complex'));
    try {
      await senderAndReceiver(h.t, 'p', 'Auftrag');
      const result = await claimAs(h.t)({ max: 1 });
      expect(placed(result)).toEqual({ items: ['p:a/sender'] });
      const [item] = result.items;
      expect(item?.kind === 'relations' && item.input.bounds?.candidates).toEqual({
        state: 'unavailable',
        reason: 'too-complex',
      });
    } finally {
      await h.database.drop();
    }
  }, 60_000);

  it('names no project deferred whose tasks other claims took while it waited', async () => {
    const h = await wordApp(['Auftrag'], (_word, call) => (call === 1 ? 'busy' : 'ok'));
    try {
      await senderAndReceiver(h.t, 'p', 'Auftrag');
      const db = h.database.db as unknown as { transaction: (...args: unknown[]) => unknown };
      const transaction = db.transaction.bind(db);
      // After the first claim's transaction, its next read (the next round's) waits until another
      // claim took the project's tasks.
      let stage: 'armed' | 'wrote' | 'held' = 'armed';
      let release = () => {};
      const released = new Promise<void>((resolve) => (release = resolve));
      let holding = () => {};
      const held = new Promise<void>((resolve) => (holding = resolve));
      db.transaction = (...args: unknown[]) => {
        if (stage === 'armed' && args.length === 1) stage = 'wrote';
        else if (stage === 'wrote' && args.length === 2) {
          stage = 'held';
          holding();
          return released.then(() => transaction(...args));
        }
        return transaction(...args);
      };
      const claim = claimAs(h.t);
      const first = claim({ max: 1 });
      await held;
      expect(placed(await claim({ max: 5 }))).toEqual({ items: ['p:a/sender', 'p:b/receiver'] });
      release();
      expect(placed(await first)).toEqual({ items: [] });
    } finally {
      await h.database.drop();
    }
  }, 60_000);

  it('foresees only relations tasks, so an older placement task queued meanwhile ends no round', async () => {
    let busy = false;
    const h = await wordApp(['Auftrag'], () => (busy ? 'busy' : 'ok'));
    try {
      await senderAndReceiver(h.t, 'p', 'Auftrag');
      // The chain's placement task, then both models changed (their processes kept): their
      // relations tasks queued again, after it.
      const created = await h.t.asOwner('/api/v1/projects/p/value-chains', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          key: 'main',
          content: chain({ steps: [{ id: 'step-vertrieb', name: 'Vertrieb' }] }),
        }),
      });
      expect(created.status).toBe(201);
      for (const [key, kind] of [
        ['a/sender', 'msg_throw'],
        ['b/receiver', 'msg_catch'],
      ] as const) {
        const changed = side(kind, 'Auftrag');
        const processes = changed.processes.map((p) => ({
          ...p,
          elements: (p.elements ?? []).map((e) => ({ ...e, name: `${e.name} neu` })),
        }));
        expect((await h.t.putModel('p', key, fakeBpmn({ processes }))).status).toBe(200);
      }
      const order = await h.database.db.execute<{ kind: string }>(
        sql`select kind from analysis_task where state = 'queued' order by created_at, seq`,
      );
      expect(order.rows.map((r) => r.kind)).toEqual(['placement', 'relations', 'relations']);
      // Another agent holds the placement task while this claim's first round finds the head's
      // pass refused, and gives it back before the next round looks ahead.
      const [placement] = await claimKinds((path, init) => h.t.asOwner(path, init), {
        projectId: 'p',
        kinds: ['placement'],
      });
      if (!placement) throw new Error('no placement task');
      const db = h.database.db as unknown as { transaction: (...args: unknown[]) => unknown };
      const transaction = db.transaction.bind(db);
      let stage: 'armed' | 'wrote' | 'held' = 'armed';
      db.transaction = (...args: unknown[]) => {
        if (stage === 'armed' && args.length === 1) stage = 'wrote';
        else if (stage === 'wrote' && args.length === 2) {
          stage = 'held';
          busy = false;
          return release(
            (path, init) => h.t.asOwner(path, init),
            placement.taskId,
            placement.leaseToken,
          ).then((res) => {
            expect(res.status).toBe(200);
            return transaction(...args);
          });
        }
        return transaction(...args);
      };
      busy = true;
      // The round looks ahead at the deferred project's relations tasks only: its pass comes, and
      // the claim takes the oldest task, the placement task given back.
      expect(
        shown(await claimAs(h.t)({ projectId: 'p', kinds: ['relations', 'placement'] })),
      ).toEqual({ items: ['placement'] });
      expect(stage).toBe('held');
    } finally {
      await h.database.drop();
    }
  }, 60_000);
});

/**
 * An app whose candidate passes run in a real {@link CandidatePasses} with its
 * defaults (one computes, four wait, 30 s): the passes of five other
 * landscapes, `Blocka` to `Blocke`, are held at a gate; project `p` has a
 * sender and a receiver of `Auftrag`, two relations tasks.
 */
async function fullQueueApp(options: Parameters<typeof startTestApp>[1] = {}) {
  const database = await createTestDatabase();
  let open = () => {};
  const gate = new Promise<void>((resolve) => (open = resolve));
  const blockers = ['Blocka', 'Blockb', 'Blockc', 'Blockd', 'Blocke'];
  const passes = new CandidatePasses(async (facts) => {
    const text = JSON.stringify(facts);
    if (blockers.some((w) => text.includes(w))) await gate;
    return { ok: true, pass: new DecodedPass(encodePass(candidatePass(facts))) };
  });
  const analysis: AnalysisPort = {
    ...fakeAnalysis(),
    candidatePass: (request) => passes.get(request),
    cachedCandidatePass: (version) => passes.peek(version),
  };
  const t = startTestApp(database, { analysis, ...options });
  await senderAndReceiver(t, 'p', 'Auftrag');
  for (const w of blockers) {
    await t.createProject(w.toLowerCase());
    expect(
      (await t.putModel(w.toLowerCase(), 'x/one', fakeBpmn(side('msg_throw', w)))).status,
    ).toBe(201);
  }
  // Five other landscapes' reads (a summary each): one pass computes, four wait; the queue is full.
  const reads = blockers.map((w) => t.asOwner(`/api/v1/projects/${w.toLowerCase()}/summary`));
  await expect.poll(() => [passes.computing, passes.waiting]).toEqual([1, 4]);
  // Client backends only: an autovacuum worker on the fresh database's catalogs holds a
  // transaction of its own there at any time.
  const openTransactions = async (): Promise<number> => {
    const r = await database.db.execute<{ n: string }>(
      sql`SELECT count(*) AS n FROM pg_stat_activity
          WHERE datname = ${database.name} AND backend_type = 'client backend'
            AND xact_start IS NOT NULL AND pid <> pg_backend_pid()`,
    );
    return Number(r.rows[0]?.n);
  };
  return { database, t, passes, reads, openTransactions, release: () => open() };
}

describe('a claim while the passes’ queue is full (blind review 18: „Server wartet auch dann“)', () => {
  it('waits for room, holding no transaction, and takes its task once a place frees', async () => {
    const h = await fullQueueApp();
    try {
      const pending = claimAs(h.t)({ projectId: 'p' });
      // The claim waits for room instead of answering `deferred` at once.
      await expect.poll(() => h.passes.waitingForRoom).toBe(1);
      expect(await h.openTransactions()).toBe(0);
      expect([h.passes.computing, h.passes.waiting]).toEqual([1, 4]);
      h.release();
      const result = await pending;
      expect(placed(result)).toEqual({ items: ['p:a/sender'] });
      const [item] = result.items;
      expect(item?.kind === 'relations' && item.input.candidates.length).toBeGreaterThan(0);
      expect((await Promise.all(h.reads)).map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    } finally {
      await h.database.drop();
    }
  }, 60_000);

  it('answers deferred only once its wait is spent, over REST and MCP, and takes no room', async () => {
    const waitMs = 1_500;
    const h = await fullQueueApp({ candidateWaitMs: waitMs });
    const server = await listen((req) => h.t.app.fetch(req));
    const client = new Client({ name: 'claim-deferred-test', version: '0' });
    try {
      let start = Date.now();
      expect(placed(await claimAs(h.t)({ projectId: 'p' }))).toEqual({
        items: [],
        deferred: ['p:2'],
      });
      // A lower bound only: a loaded machine makes it later, never earlier (before: 15 to 54 ms).
      expect(Date.now() - start).toBeGreaterThanOrEqual(waitMs - 10);
      expect([h.passes.waiting, h.passes.waitingForRoom]).toEqual([4, 0]);
      const token = (await h.t.createToken('p', ['analyzr:read', 'analyzr:propose'])).secret;
      await client.connect(
        new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`), {
          requestInit: { headers: { authorization: `Bearer ${token}` } },
        }),
      );
      start = Date.now();
      const mcp = await client.callTool({ name: 'claim_analysis', arguments: { max: 1 } });
      expect(Date.now() - start).toBeGreaterThanOrEqual(waitMs - 10);
      expect(mcp.structuredContent).toMatchObject({
        items: [],
        deferred: [{ projectKey: 'p', tasks: 2, reason: 'server-busy' }],
      });
      expect([h.passes.waiting, h.passes.waitingForRoom]).toEqual([4, 0]);
      // The tasks stayed queued with their attempts; once the queue drained, the next claim
      // takes one.
      h.release();
      await Promise.all(h.reads);
      const [item] = (await claimAs(h.t)({ projectId: 'p' })).items;
      expect(item?.kind === 'relations' && item.attempt).toBe(1);
    } finally {
      await client.close();
      await server.close();
      await h.database.drop();
    }
  }, 60_000);

  it('ends its wait when its client goes away', async () => {
    const h = await fullQueueApp();
    try {
      const client = new AbortController();
      const gone = h.t
        .asOwner('/api/v1/analyses/claim', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ projectId: 'p', kinds: ['relations'], max: 1 }),
          signal: client.signal,
        })
        .catch(() => 'aborted');
      await expect.poll(() => h.passes.waitingForRoom).toBe(1);
      client.abort();
      await expect.poll(() => h.passes.waitingForRoom).toBe(0);
      await gone;
      expect(h.passes.waiting).toBe(4);
      h.release();
      await Promise.all(h.reads);
      // Nothing was claimed for it: both tasks are still there.
      expect(placed(await claimAs(h.t)({ projectId: 'p', max: 2 }))).toEqual({
        items: ['p:a/sender', 'p:b/receiver'],
      });
    } finally {
      await h.database.drop();
    }
  }, 60_000);
});
