// One candidate pass per landscape version (owner decision 36, „Budget + Worker“):
// the encoding a worker hands over reads as the pass, the cache computes each
// version once however many wait, keeps within its bytes and answers a pass
// past its limits as unavailable; in a real worker a pass past its CPU time is
// `too-complex`, and the event loop stays free meanwhile.
import { candidatePass, type CandidatePass } from '@analyzr/relations';
import type { ProjectFacts, ProjectId } from '@analyzr/contracts';
import { afterAll, describe, expect, it, vi } from 'vitest';

import { libraryAnalysis, workerPasses } from '../../src/analysis.ts';
import {
  CANDIDATE_WAIT_MS,
  CandidatePasses,
  withCandidateBudget,
  type CandidatePassOptions,
  type ComputedPass,
} from '../../src/candidate-passes.ts';
import {
  headLandscapeVersion,
  landscapeVersion,
  type CandidatePassOutcome,
} from '../../src/domain/ports.ts';
import { ParseBudget, withParseBudget } from '../../src/parse/budget.ts';
import { DecodedPass, encodePass } from '../../src/parse/candidate-codec.ts';
import { ParseAborted, ParsePool, candidateLimitMessage } from '../../src/parse/pool.ts';
import { corpusFiles } from '../support/corpus.ts';

async function corpusFacts(name: string): Promise<ProjectFacts> {
  const models = [];
  for (const f of await corpusFiles(name)) {
    const extracted = await libraryAnalysis.extract(f.bytes, f.key);
    if (!extracted.ok) throw new Error(f.key);
    const { factsVersion, processes, facts, messageFlows } = extracted.value;
    models.push({ modelKey: f.key, factsVersion, processes, facts, messageFlows });
  }
  return { models };
}

const nordwind = corpusFacts('nordwind-handel');

describe('the encoded pass', () => {
  it('reads as the pass: every candidate, each focus model’s of every basis and of the assigned ones', async () => {
    const facts = await nordwind;
    const pass: CandidatePass = candidatePass(facts);
    const decoded = new DecodedPass(encodePass(pass));
    expect(decoded.all()).toEqual(pass.candidates);
    expect(JSON.stringify(decoded.all())).toBe(JSON.stringify(pass.candidates));
    for (const { modelKey } of facts.models) {
      expect(decoded.around(modelKey), modelKey).toEqual(pass.around.get(modelKey) ?? []);
      expect(decoded.own(modelKey), modelKey).toEqual(pass.byFocus.get(modelKey) ?? []);
    }
    expect(decoded.around('unknown/model')).toEqual([]);
    expect(decoded.bounds).toEqual(pass.bounds);
    // A few bytes a candidate (35 of columns), not a few hundred as objects.
    expect(decoded.bytes).toBeLessThan(pass.candidates.length * 120);
  });
});

/** A cache over a stub computation: each version's pass resolves when the test says so. */
function stubbed(maxBytes: number, options: CandidatePassOptions = {}) {
  const calls: string[] = [];
  const pending = new Map<string, (computed: ComputedPass) => void>();
  const passes = new CandidatePasses(
    (facts) => {
      const name = facts.models[0]?.modelKey ?? '';
      calls.push(name);
      return new Promise<ComputedPass>((resolve) => pending.set(name, resolve));
    },
    { maxQueued: Number.POSITIVE_INFINITY, waitMs: Number.POSITIVE_INFINITY, ...options, maxBytes },
  );
  const sized = (bytes: number): ComputedPass => ({
    ok: true,
    pass: Object.assign(new DecodedPass(encodePass(candidatePass({ models: [] }))), { bytes }),
  });
  const facts = (name: string): ProjectFacts => ({
    models: [{ modelKey: name, factsVersion: 'v', processes: [], facts: [], messageFlows: [] }],
  });
  return { calls, pending, passes, sized, facts };
}

describe('the cache of candidate passes', () => {
  it('computes a version once however many wait for it, then answers from the cache', async () => {
    const { calls, pending, passes, sized, facts } = stubbed(1000);
    const a = passes.get({ facts: facts('a'), version: 'v-a' });
    const b = passes.get({ facts: facts('a'), version: 'v-a' });
    expect(passes.computing).toBe(1);
    pending.get('a')?.(sized(100));
    const [x, y] = await Promise.all([a, b]);
    expect(x.ok && y.ok).toBe(true);
    expect(await passes.get({ facts: facts('a'), version: 'v-a' })).toEqual(x);
    expect(calls).toEqual(['a']);
    expect(passes.bytes).toBe(100);
  });

  it('keeps within its bytes, least recently used out first, and never one larger than all of them', async () => {
    const { calls, pending, passes, sized, facts } = stubbed(250);
    for (const name of ['a', 'b']) {
      const p = passes.get({ facts: facts(name), version: `v-${name}` });
      pending.get(name)?.(sized(100));
      await p;
    }
    // `a` read again: `b` is the least recently used.
    await passes.get({ facts: facts('a'), version: 'v-a' });
    const c = passes.get({ facts: facts('c'), version: 'v-c' });
    // While `c` computes, `a` and `b` stay; it is kept once it arrived, `b` out.
    expect(passes.bytes).toBe(200);
    pending.get('c')?.(sized(100));
    await c;
    expect(passes.bytes).toBe(200);
    await passes.get({ facts: facts('a'), version: 'v-a' });
    const again = passes.get({ facts: facts('b'), version: 'v-b' });
    expect(calls).toEqual(['a', 'b', 'c', 'b']);
    pending.get('b')?.(sized(100));
    await again;
    // Larger than the bound: handed to its waiters, not kept, nothing evicted for it.
    const big = passes.get({ facts: facts('d'), version: 'v-d' });
    pending.get('d')?.(sized(300));
    expect((await big).ok).toBe(true);
    expect(passes.bytes).toBe(200);
    // A version unknown (`null`): computed for the call, never kept.
    const unknown = passes.get({ facts: facts('e'), version: null });
    pending.get('e')?.(sized(10));
    await unknown;
    expect(passes.bytes).toBe(200);
  });

  it('remembers a pass too complex, not one the server was too busy for', async () => {
    const { calls, pending, passes, facts } = stubbed(1000);
    const first = passes.get({ facts: facts('a'), version: 'v-a' });
    pending.get('a')?.({ ok: false, reason: 'too-complex' });
    expect(await first).toEqual({ ok: false, reason: 'too-complex' });
    expect(await passes.get({ facts: facts('a'), version: 'v-a' })).toEqual({
      ok: false,
      reason: 'too-complex',
    });
    const busy = passes.get({ facts: facts('b'), version: 'v-b' });
    pending.get('b')?.({ ok: false, reason: 'server-busy' });
    expect(await busy).toEqual({ ok: false, reason: 'server-busy' });
    void passes.get({ facts: facts('b'), version: 'v-b' });
    expect(calls).toEqual(['a', 'b', 'b']);
  });

  it('peeks at a kept pass or refusal, never computing or waiting', async () => {
    const { calls, pending, passes, sized, facts } = stubbed(1000);
    expect(passes.peek('v-a')).toBeUndefined();
    const a = passes.get({ facts: facts('a'), version: 'v-a' });
    expect(passes.peek('v-a')).toBeUndefined();
    pending.get('a')?.(sized(10));
    expect(await a).toEqual(passes.peek('v-a'));
    const b = passes.get({ facts: facts('b'), version: 'v-b' });
    pending.get('b')?.({ ok: false, reason: 'server-busy' });
    await b;
    expect(passes.peek('v-b')).toBeUndefined();
    expect(calls).toEqual(['a', 'b']);
  });
});

describe('a landscape version', () => {
  it('names its models with their facts hashes whatever their order, and none where a hash is unknown', async () => {
    const hashes = new Map([
      ['vertrieb/b', 'h2'],
      ['einkauf/a', 'h1'],
      ['vertrieb/a', 'h3'],
    ]);
    const version = landscapeVersion(['vertrieb/b', 'einkauf/a', 'vertrieb/a'], hashes);
    expect(version).toBe('einkauf/a=h1\nvertrieb/a=h3\nvertrieb/b=h2');
    expect(landscapeVersion(['vertrieb/a', 'einkauf/a', 'vertrieb/b'], hashes)).toBe(version);
    // A head's version is the one of what its models hold.
    const revisions = { heldHashes: () => Promise.resolve(hashes) };
    expect(await headLandscapeVersion({ revisions }, 'prj_1')).toBe(version);
    expect(landscapeVersion(['einkauf/a', 'unbekannt/x'], hashes)).toBeNull();
  });
});

/** A pass the server had no room or time for (blind review 12). */
const BUSY = { ok: false, reason: 'server-busy' };

describe('the queue of candidate passes (blind review 12)', () => {
  it('computes as many at once as it has workers; beyond its room a new version is server-busy at once', async () => {
    const { calls, pending, passes, sized, facts } = stubbed(1000, { maxQueued: 2 });
    const a = passes.get({ facts: facts('a'), version: 'v-a' });
    const b = passes.get({ facts: facts('b'), version: 'v-b' });
    const c = passes.get({ facts: facts('c'), version: 'v-c' });
    expect([passes.computing, passes.waiting]).toEqual([1, 2]);
    expect(await passes.get({ facts: facts('d'), version: 'v-d' })).toEqual(BUSY);
    // A version already waiting is joined, room or not.
    const again = passes.get({ facts: facts('b'), version: 'v-b' });
    expect(calls).toEqual(['a']);
    pending.get('a')?.(sized(10));
    expect((await a).ok).toBe(true);
    expect(calls).toEqual(['a', 'b']);
    pending.get('b')?.(sized(10));
    expect((await b).ok && (await again).ok).toBe(true);
    pending.get('c')?.(sized(10));
    expect((await c).ok).toBe(true);
    // `d` was never queued: asked again with room, it is computed.
    const d = passes.get({ facts: facts('d'), version: 'v-d' });
    pending.get('d')?.(sized(10));
    expect((await d).ok).toBe(true);
    expect(calls).toEqual(['a', 'b', 'c', 'd']);
  });

  it('lets a reader wait its limit, then server-busy; the pass goes on and is kept', async () => {
    const { pending, passes, sized, facts } = stubbed(1000, { waitMs: CANDIDATE_WAIT_MS });
    vi.useFakeTimers();
    try {
      const a = passes.get({ facts: facts('a'), version: 'v-a' });
      // Queued behind `a`, `b` waits from its request, its queue time included.
      const b = passes.get({ facts: facts('b'), version: 'v-b' });
      vi.advanceTimersByTime(CANDIDATE_WAIT_MS);
      expect(await a).toEqual(BUSY);
      expect(await b).toEqual(BUSY);
      pending.get('a')?.(sized(10));
      await vi.waitFor(() => expect(passes.peek('v-a')?.ok).toBe(true));
      // `b` still computes for the next read, which joins it.
      expect(passes.computing).toBe(1);
      const next = passes.get({ facts: facts('b'), version: 'v-b' });
      pending.get('b')?.(sized(10));
      expect((await next).ok).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops a queued pass of a head once a newer head of its project is asked for', async () => {
    const { calls, pending, passes, sized, facts } = stubbed(1000);
    const project = 'prj_01J0000000000000000000000A' as const;
    const x = passes.get({ facts: facts('x'), version: 'v-x' });
    const old = passes.get({ facts: facts('p1'), version: 'p@1', head: { project, seq: 1 } });
    expect(passes.waiting).toBe(1);
    const fresh = passes.get({ facts: facts('p2'), version: 'p@2', head: { project, seq: 2 } });
    expect(await old).toEqual(BUSY);
    expect(passes.waiting).toBe(1);
    // A reader of an older snapshot gets no pass of an older head computed.
    expect(
      await passes.get({ facts: facts('p0'), version: 'p@0', head: { project, seq: 1 } }),
    ).toEqual(BUSY);
    // The same version under a newer seq is the same pass.
    const same = passes.get({ facts: facts('p2'), version: 'p@2', head: { project, seq: 3 } });
    pending.get('x')?.(sized(10));
    await x;
    pending.get('p2')?.(sized(10));
    expect((await fresh).ok && (await same).ok).toBe(true);
    expect(calls).toEqual(['x', 'p2']);
  });

  it('reads a head’s facts only when its pass starts, and computes none whose head moved', async () => {
    const { calls, pending, passes, sized, facts } = stubbed(1000);
    const x = passes.get({ facts: facts('x'), version: 'v-x' });
    let reads = 0;
    const moved = passes.get({
      version: 'p@1',
      facts: () => {
        reads++;
        return Promise.resolve(null);
      },
    });
    const kept = passes.get({
      version: 'q@1',
      facts: () => {
        reads++;
        return Promise.resolve(facts('q'));
      },
    });
    expect(reads).toBe(0);
    pending.get('x')?.(sized(10));
    await x;
    expect(await moved).toEqual(BUSY);
    await vi.waitFor(() => expect(calls).toEqual(['x', 'q']));
    pending.get('q')?.(sized(10));
    expect((await kept).ok).toBe(true);
    expect(reads).toBe(2);
    expect(passes.peek('p@1')).toBeUndefined();
  });
});

/** Whether `promise` has settled once the microtasks queued so far ran: its value, else `pending`. */
async function settledYet<T>(promise: Promise<T>): Promise<T | 'pending'> {
  return Promise.race([promise, Promise.resolve().then(() => 'pending' as const)]);
}

describe('passes projects share and a request’s deadline (blind review 14)', () => {
  const p1 = 'prj_01J0000000000000000000000A' as ProjectId;
  const p2 = 'prj_01J0000000000000000000000B' as ProjectId;

  it('keeps a queued pass two projects share until both asked for a newer head, reading the facts of one whose head it still is', async () => {
    const { calls, pending, passes, sized, facts } = stubbed(1000);
    const x = passes.get({ facts: facts('x'), version: 'v-x' });
    // Both projects hold landscape version V (identical files); P1 asks first.
    let movedReads = 0;
    const one = passes.get({
      version: 'V',
      head: { project: p1, seq: 3 },
      facts: () => {
        movedReads++;
        return Promise.resolve(null);
      },
    });
    const two = passes.get({
      version: 'V',
      head: { project: p2, seq: 9 },
      facts: () => Promise.resolve(facts('v')),
    });
    // P1's head moves on: P2 still reads V, so its pass stays queued.
    const w = passes.get({ facts: facts('w'), version: 'W', head: { project: p1, seq: 4 } });
    expect(await settledYet(two)).toBe('pending');
    expect(passes.waiting).toBe(2);
    pending.get('x')?.(sized(10));
    await x;
    // Computed from P2's head, the one still at V; P1's facts are not read any more.
    await vi.waitFor(() => expect(calls).toEqual(['x', 'v']));
    expect(movedReads).toBe(0);
    pending.get('v')?.(sized(10));
    expect((await two).ok && (await one).ok).toBe(true);
    pending.get('w')?.(sized(10));
    expect((await w).ok).toBe(true);

    // Only once every project that asked for a queued pass asked for a newer head is it dropped.
    const y = passes.get({ facts: facts('y'), version: 'v-y' });
    const shared = passes.get({ facts: facts('u'), version: 'U', head: { project: p1, seq: 5 } });
    void passes.get({ facts: facts('u'), version: 'U', head: { project: p2, seq: 10 } });
    void passes.get({ facts: facts('n1'), version: 'N1', head: { project: p1, seq: 6 } });
    expect(await settledYet(shared)).toBe('pending');
    void passes.get({ facts: facts('n2'), version: 'N2', head: { project: p2, seq: 11 } });
    expect(await shared).toEqual(BUSY);
    pending.get('y')?.(sized(10));
    await y;
    await vi.waitFor(() => expect(calls).toEqual(['x', 'v', 'w', 'y', 'n1']));
  });

  it('computes a version it dropped once a head asks for it again', async () => {
    const { calls, pending, passes, sized, facts } = stubbed(1000);
    const x = passes.get({ facts: facts('x'), version: 'v-x' });
    const old = passes.get({ facts: facts('p1'), version: 'p@1', head: { project: p1, seq: 1 } });
    void passes.get({ facts: facts('p2'), version: 'p@2', head: { project: p1, seq: 2 } });
    expect(await old).toEqual(BUSY);
    // The model is reverted: the head is version p@1 again, under a newer seq.
    const back = passes.get({ facts: facts('p1'), version: 'p@1', head: { project: p1, seq: 3 } });
    pending.get('x')?.(sized(10));
    await x;
    await vi.waitFor(() => expect(calls).toEqual(['x', 'p1']));
    pending.get('p1')?.(sized(10));
    expect((await back).ok).toBe(true);
  });

  it('ends every wait of one request at its deadline, however many passes it asks for', async () => {
    const { passes, facts } = stubbed(1000, { waitMs: CANDIDATE_WAIT_MS });
    vi.useFakeTimers();
    try {
      await withCandidateBudget(1000, async () => {
        const a = passes.get({ facts: facts('a'), version: 'v-a' });
        vi.advanceTimersByTime(600);
        expect(await settledYet(a)).toBe('pending');
        // The rest of the request's 1,000 ms, not the reader's whole limit.
        vi.advanceTimersByTime(400);
        expect(await a).toEqual(BUSY);
        // A second pass of the same request (its head moved, or a write's cost after its
        // transaction): the deadline has passed, so it waits no more.
        const b: Promise<CandidatePassOutcome> = passes.get({ facts: facts('b'), version: 'v-b' });
        expect(await settledYet(b)).toEqual(BUSY);
      });
      // Another request has a deadline of its own.
      const c = withCandidateBudget(1000, () => passes.get({ facts: facts('b'), version: 'v-b' }));
      expect(await settledYet(c)).toBe('pending');
      vi.advanceTimersByTime(1000);
      expect(await c).toEqual(BUSY);
    } finally {
      vi.useRealTimers();
    }
  });

  it('ends the wait of a request whose client went away, and computes the pass for the next read (owner decision 39)', async () => {
    const { passes, pending, sized, facts } = stubbed(1000, { waitMs: CANDIDATE_WAIT_MS });
    const controller = new AbortController();
    const budget = new ParseBudget(60_000, controller.signal);
    const waiting = withParseBudget(budget, () =>
      withCandidateBudget(10_000, () => passes.get({ facts: facts('a'), version: 'v-a' })),
    );
    expect(await settledYet(waiting)).toBe('pending');
    controller.abort();
    await expect(waiting).rejects.toBeInstanceOf(ParseAborted);
    // a request whose client is already gone waits for nothing
    await expect(
      withParseBudget(budget, () => passes.get({ facts: facts('a'), version: 'v-a' })),
    ).rejects.toBeInstanceOf(ParseAborted);
    // the pass goes on and the next read takes it
    const next = passes.get({ facts: facts('a'), version: 'v-a' });
    pending.get('a')?.(sized(10));
    expect((await next).ok).toBe(true);
  });

  it('starts a request’s budget at its first wait, not at its start (blind review 15)', async () => {
    const { passes, pending, sized, facts } = stubbed(1000, { waitMs: CANDIDATE_WAIT_MS });
    vi.useFakeTimers();
    try {
      await withCandidateBudget(1000, async () => {
        // An upload's parse and a transaction before the first wait spend none of the budget.
        vi.advanceTimersByTime(5000);
        const kept = passes.get({ facts: facts('k'), version: 'v-k' });
        pending.get('k')?.(sized(10));
        expect((await kept).ok).toBe(true);
        // The first wait started the budget: 400 ms more of the request's time between waits …
        vi.advanceTimersByTime(400);
        const a = passes.get({ facts: facts('a'), version: 'v-a' });
        vi.advanceTimersByTime(500);
        expect(await settledYet(a)).toBe('pending');
        // … and the second wait ends 1,000 ms after the first began.
        vi.advanceTimersByTime(100);
        expect(await a).toEqual(BUSY);
        // A pass kept meanwhile is still read at once.
        expect((await passes.get({ facts: facts('k'), version: 'v-k' })).ok).toBe(true);
      });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('readers of older heads and readers without one (blind review 15)', () => {
  const p1 = 'prj_01J0000000000000000000000A' as ProjectId;
  const p2 = 'prj_01J0000000000000000000000B' as ProjectId;

  it('keeps a queued pass a reader without a head waits for, after the project moved on', async () => {
    const { calls, pending, passes, sized, facts } = stubbed(1000);
    const x = passes.get({ facts: facts('x'), version: 'v-x' });
    // A head of P1 at V, and a dry run's would-be landscape that is the same version.
    const head = passes.get({ facts: facts('v'), version: 'V', head: { project: p1, seq: 1 } });
    const dryRun = passes.get({ facts: facts('v'), version: 'V' });
    // P1 moves on: its reader goes without V, the dry run still waits for it.
    void passes.get({ facts: facts('w'), version: 'W', head: { project: p1, seq: 2 } });
    expect(await settledYet(dryRun)).toBe('pending');
    expect(passes.waiting).toBe(2);
    pending.get('x')?.(sized(10));
    await x;
    await vi.waitFor(() => expect(calls).toEqual(['x', 'v']));
    pending.get('v')?.(sized(10));
    expect((await dryRun).ok).toBe(true);
    expect((await head).ok).toBe(true);
  });

  it('lets a reader of an older head arriving late read a pass of its version under way', async () => {
    const { calls, pending, passes, sized, facts } = stubbed(1000);
    const x = passes.get({ facts: facts('x'), version: 'v-x' });
    // P2 asks for V; P1 asks for W at seq 7, then a slow request of P1's seq 6 (V) arrives.
    const two = passes.get({ facts: facts('v'), version: 'V', head: { project: p2, seq: 5 } });
    void passes.get({ facts: facts('w'), version: 'W', head: { project: p1, seq: 7 } });
    const late = passes.get({ facts: facts('v'), version: 'V', head: { project: p1, seq: 6 } });
    pending.get('x')?.(sized(10));
    await x;
    await vi.waitFor(() => expect(calls).toEqual(['x', 'v']));
    pending.get('v')?.(sized(10));
    expect((await two).ok).toBe(true);
    // It read P2's pass, not `server-busy`, and started no pass of its own.
    expect((await late).ok).toBe(true);
    await vi.waitFor(() => expect(calls).toEqual(['x', 'v', 'w']));
    pending.get('w')?.(sized(10));
    // An older head with no pass of its version under way reads none.
    expect(
      await passes.get({ facts: facts('u'), version: 'U', head: { project: p1, seq: 6 } }),
    ).toEqual(BUSY);
  });

  it('computes again for the newest head after the server was too busy for its pass', async () => {
    const { calls, pending, passes, facts, sized } = stubbed(1000);
    const first = passes.get({ facts: facts('v'), version: 'V', head: { project: p1, seq: 3 } });
    pending.get('v')?.(BUSY as ComputedPass);
    expect(await first).toEqual(BUSY);
    // The next read of the same head is no older head: it computes the pass again.
    const again = passes.get({ facts: facts('v'), version: 'V', head: { project: p1, seq: 3 } });
    await vi.waitFor(() => expect(calls).toEqual(['v', 'v']));
    pending.get('v')?.(sized(10));
    expect((await again).ok).toBe(true);
  });

  it('keeps the newest head a project asked a pass for, so a late older head drops none it still reads', async () => {
    const { pending, passes, sized, facts } = stubbed(1000);
    const x = passes.get({ facts: facts('x'), version: 'v-x' });
    // P1 asks for V at seq 7 and again at seq 10 (an event that changed no model).
    void passes.get({ facts: facts('v'), version: 'V', head: { project: p1, seq: 7 } });
    const current = passes.get({
      facts: facts('v'),
      version: 'V',
      head: { project: p1, seq: 10 },
    });
    // The queue forgets P1's newest head once 4,096 other projects asked after it …
    for (let i = 0; i < 4096; i++) {
      void passes.get({
        facts: facts('o'),
        version: 'O',
        head: { project: `prj_other_${i}` as ProjectId, seq: 1 },
      });
    }
    // … then two slow requests of P1 arrive, of seq 5 and seq 8: neither is P1's head of seq 10,
    // which still reads V.
    void passes.get({ facts: facts('u'), version: 'U', head: { project: p1, seq: 5 } });
    void passes.get({ facts: facts('t'), version: 'T', head: { project: p1, seq: 8 } });
    expect(await settledYet(current)).toBe('pending');
    pending.get('x')?.(sized(10));
    await x;
    await vi.waitFor(() => expect(pending.has('v')).toBe(true));
    pending.get('v')?.(sized(10));
    expect((await current).ok).toBe(true);
  });
});

describe('a claim’s read while the queue is full (blind review 18: „Server wartet auch dann“)', () => {
  const p1 = 'prj_01J0000000000000000000000A' as ProjectId;

  it('waits for room, first come first in, while any other read is server-busy at once', async () => {
    const { calls, pending, passes, sized, facts } = stubbed(1000, { maxQueued: 1 });
    const a = passes.get({ facts: facts('a'), version: 'v-a' });
    const b = passes.get({ facts: facts('b'), version: 'v-b' });
    expect([passes.computing, passes.waiting]).toEqual([1, 1]);
    // A read, a dry run or a write on the open questions: no room, `server-busy` at once.
    expect(await passes.get({ facts: facts('c'), version: 'v-c' })).toEqual(BUSY);
    // Claims wait for room in the order they came; the second of `c` waits as no pass of it
    // is under way yet.
    const c = passes.get({ facts: facts('c'), version: 'v-c', whenFull: 'wait' });
    const d = passes.get({ facts: facts('d'), version: 'v-d', whenFull: 'wait' });
    const c2 = passes.get({ facts: facts('c'), version: 'v-c', whenFull: 'wait' });
    const e = passes.get({ facts: facts('e'), version: 'v-e', whenFull: 'wait' });
    expect(passes.waitingForRoom).toBe(4);
    expect(await settledYet(c)).toBe('pending');
    expect(passes.waiting).toBe(1);
    // `a` done, `b` starts: the room goes to `c`, the first to come, whose second read joins
    // it; `d` and `e` wait on.
    pending.get('a')?.(sized(10));
    await a;
    await vi.waitFor(() => expect(calls).toEqual(['a', 'b']));
    expect([passes.waiting, passes.waitingForRoom]).toEqual([1, 2]);
    // `b` done, `c` starts: the room goes to `d`, which came before `e`.
    pending.get('b')?.(sized(10));
    await b;
    await vi.waitFor(() => expect(calls).toEqual(['a', 'b', 'c']));
    expect([passes.waiting, passes.waitingForRoom]).toEqual([1, 1]);
    pending.get('c')?.(sized(10));
    expect((await c).ok && (await c2).ok).toBe(true);
    await vi.waitFor(() => expect(calls).toEqual(['a', 'b', 'c', 'd']));
    expect([passes.waiting, passes.waitingForRoom]).toEqual([1, 0]);
    pending.get('d')?.(sized(10));
    expect((await d).ok).toBe(true);
    await vi.waitFor(() => expect(calls).toEqual(['a', 'b', 'c', 'd', 'e']));
    pending.get('e')?.(sized(10));
    expect((await e).ok).toBe(true);
  });

  it('joins a pass of its version under way without room, also one that came under way while it waited', async () => {
    const { calls, pending, passes, sized, facts } = stubbed(1000, { maxQueued: 0 });
    const a = passes.get({ facts: facts('a'), version: 'v-a' });
    const joined = passes.get({ facts: facts('a'), version: 'v-a', whenFull: 'wait' });
    expect(passes.waitingForRoom).toBe(0);
    const b = passes.get({ facts: facts('b'), version: 'v-b', whenFull: 'wait' });
    const c = passes.get({ facts: facts('c'), version: 'v-c', whenFull: 'wait' });
    const b2 = passes.get({ facts: facts('b'), version: 'v-b', whenFull: 'wait' });
    expect(passes.waitingForRoom).toBe(3);
    pending.get('a')?.(sized(10));
    expect((await a).ok && (await joined).ok).toBe(true);
    // The room goes to `b`; the second read of `b` joins it, ahead of `c`, which waits on.
    await vi.waitFor(() => expect(calls).toEqual(['a', 'b']));
    expect(passes.waitingForRoom).toBe(1);
    pending.get('b')?.(sized(10));
    expect((await b).ok && (await b2).ok).toBe(true);
    await vi.waitFor(() => expect(calls).toEqual(['a', 'b', 'c']));
    pending.get('c')?.(sized(10));
    expect((await c).ok).toBe(true);
  });

  it('ends its wait for room at its request’s budget, which the wait for the pass then shares, and takes no room after', async () => {
    const { calls, pending, passes, sized, facts } = stubbed(1000, {
      maxQueued: 1,
      waitMs: CANDIDATE_WAIT_MS,
    });
    vi.useFakeTimers();
    try {
      const a = passes.get({ facts: facts('a'), version: 'v-a' });
      const b = passes.get({ facts: facts('b'), version: 'v-b' });
      const late = withCandidateBudget(1000, () =>
        passes.get({ facts: facts('c'), version: 'v-c', whenFull: 'wait' }),
      );
      vi.advanceTimersByTime(999);
      expect(await settledYet(late)).toBe('pending');
      vi.advanceTimersByTime(1);
      expect(await late).toEqual(BUSY);
      expect(passes.waitingForRoom).toBe(0);
      // A claim admitted after 600 ms waits for its pass only the 400 ms left.
      const claim = withCandidateBudget(1000, () =>
        passes.get({ facts: facts('d'), version: 'v-d', whenFull: 'wait' }),
      );
      vi.advanceTimersByTime(600);
      pending.get('a')?.(sized(10));
      await vi.waitFor(() => expect(calls).toEqual(['a', 'b']));
      expect([passes.waiting, passes.waitingForRoom]).toEqual([1, 0]);
      vi.advanceTimersByTime(399);
      expect(await settledYet(claim)).toBe('pending');
      vi.advanceTimersByTime(1);
      expect(await claim).toEqual(BUSY);
      // `c`, which gave up, was never queued: `d`'s pass goes on for the next read.
      pending.get('b')?.(sized(10));
      await vi.waitFor(() => expect(calls).toEqual(['a', 'b', 'd']));
      pending.get('d')?.(sized(10));
      await vi.waitFor(() => expect(passes.peek('v-d')?.ok).toBe(true));
      expect(passes.peek('v-c')).toBeUndefined();
      expect((await a).ok && (await b).ok).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('ends its wait for room when its client went away (owner decision 39), and takes no room after', async () => {
    const { calls, pending, passes, sized, facts } = stubbed(1000, {
      maxQueued: 0,
      waitMs: CANDIDATE_WAIT_MS,
    });
    const a = passes.get({ facts: facts('a'), version: 'v-a' });
    const controller = new AbortController();
    const budget = new ParseBudget(60_000, controller.signal);
    const waiting = withParseBudget(budget, () =>
      withCandidateBudget(10_000, () =>
        passes.get({ facts: facts('b'), version: 'v-b', whenFull: 'wait' }),
      ),
    );
    expect(passes.waitingForRoom).toBe(1);
    controller.abort();
    await expect(waiting).rejects.toBeInstanceOf(ParseAborted);
    expect(passes.waitingForRoom).toBe(0);
    // a request whose client is already gone does not wait
    await expect(
      withParseBudget(budget, () =>
        passes.get({ facts: facts('b'), version: 'v-b', whenFull: 'wait' }),
      ),
    ).rejects.toBeInstanceOf(ParseAborted);
    expect(passes.waitingForRoom).toBe(0);
    pending.get('a')?.(sized(10));
    expect((await a).ok).toBe(true);
    expect(passes.computing).toBe(0);
    expect(calls).toEqual(['a']);
  });

  it('gives up a read of an older head once a newer head of its project is asked for', async () => {
    const { calls, pending, passes, sized, facts } = stubbed(1000, { maxQueued: 0 });
    const x = passes.get({ facts: facts('x'), version: 'v-x' });
    const old = passes.get({
      facts: facts('p1'),
      version: 'p@1',
      head: { project: p1, seq: 1 },
      whenFull: 'wait',
    });
    // A claim of the project at the same version under a newer seq: both wait on.
    const same = passes.get({
      facts: facts('p1'),
      version: 'p@1',
      head: { project: p1, seq: 2 },
      whenFull: 'wait',
    });
    expect(passes.waitingForRoom).toBe(2);
    expect(await settledYet(old)).toBe('pending');
    // A read of a newer head of another version: neither reads a pass of its own any more.
    expect(
      await passes.get({ facts: facts('p3'), version: 'p@3', head: { project: p1, seq: 3 } }),
    ).toEqual(BUSY);
    expect([await old, await same]).toEqual([BUSY, BUSY]);
    expect(passes.waitingForRoom).toBe(0);
    pending.get('x')?.(sized(10));
    await x;
    expect(passes.computing).toBe(0);
    expect(calls).toEqual(['x']);
  });

  it('hands the room a dropped pass leaves to the reads waiting for it first', async () => {
    const { calls, pending, passes, sized, facts } = stubbed(1000, { maxQueued: 1 });
    const x = passes.get({ facts: facts('x'), version: 'v-x' });
    const queued = passes.get({
      facts: facts('p1'),
      version: 'p@1',
      head: { project: p1, seq: 1 },
    });
    const claim = passes.get({ facts: facts('w'), version: 'v-w', whenFull: 'wait' });
    expect([passes.waiting, passes.waitingForRoom]).toEqual([1, 1]);
    // A newer head of the project drops its queued pass: the claim that waited takes the room,
    // and the newer head's read, which came later, finds none.
    const newer = passes.get({ facts: facts('p2'), version: 'p@2', head: { project: p1, seq: 2 } });
    expect([passes.waiting, passes.waitingForRoom]).toEqual([1, 0]);
    expect(await newer).toEqual(BUSY);
    expect(await queued).toEqual(BUSY);
    pending.get('x')?.(sized(10));
    await x;
    await vi.waitFor(() => expect(calls).toEqual(['x', 'w']));
    pending.get('w')?.(sized(10));
    expect((await claim).ok).toBe(true);
  });
});

describe('a candidate pass in a worker', () => {
  const pool = new ParsePool({
    size: 1,
    taskCpuMs: 30_000,
    taskWallMs: 90_000,
    maxOldGenerationSizeMb: 512,
    maxYoungGenerationSizeMb: 32,
    idleTimeoutMs: 1_000,
    describeLimit: candidateLimitMessage,
  });
  afterAll(() => pool.close());

  it('gives the library’s pass, its buffers moved', async () => {
    const facts = await nordwind;
    const outcome = await workerPasses(pool).get({ facts, version: 'nordwind' });
    if (!outcome.ok) throw new Error(outcome.reason);
    expect(outcome.pass.all()).toEqual(candidatePass(facts).candidates);
  }, 60_000);

  it('answers a pass past its wall-clock backstop as server-busy, not too complex', async () => {
    const backstop = new ParsePool({
      ...pool.options,
      taskWallMs: 50,
      describeLimit: candidateLimitMessage,
    });
    try {
      // Two hundred copies of the landscape take far longer than 50 ms, within their CPU time.
      const facts = await nordwind;
      const many: ProjectFacts = {
        models: Array.from({ length: 200 }, (_, i) =>
          facts.models.map((m) => ({ ...m, modelKey: `w${i}/${m.modelKey}` })),
        ).flat(),
      };
      const outcome = await workerPasses(backstop).get({ facts: many, version: 'many' });
      expect(outcome).toEqual({ ok: false, reason: 'server-busy' });
    } finally {
      await backstop.close();
    }
  }, 60_000);

  it('answers a pass past its CPU time as too complex, the event loop free meanwhile', async () => {
    const tight = new ParsePool({
      ...pool.options,
      taskCpuMs: 50,
      describeLimit: candidateLimitMessage,
    });
    try {
      // Two hundred copies of the landscape: far more than 50 ms of CPU time.
      const facts = await nordwind;
      const many: ProjectFacts = {
        models: Array.from({ length: 200 }, (_, i) =>
          facts.models.map((m) => ({ ...m, modelKey: `c${i}/${m.modelKey}` })),
        ).flat(),
      };
      let ticks = 0;
      const timer = setInterval(() => ticks++, 10);
      const outcome = await workerPasses(tight).get({ facts: many, version: 'many' });
      clearInterval(timer);
      expect(outcome).toEqual({ ok: false, reason: 'too-complex' });
      expect(ticks).toBeGreaterThan(0);
    } finally {
      await tight.close();
    }
  }, 60_000);
});
