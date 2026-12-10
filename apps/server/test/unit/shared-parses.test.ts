/**
 * Blind review 17 of owner decision 39, the owner's answer of 2026-12-10 „Nur
 * echtes Parsen zählen“: parses shared between requests and kept a while
 * (`parse/shared.ts`), and only a request that starts one admitted
 * (`parse/outside.ts`).
 */
import { describe, expect, it } from 'vitest';

import { DomainError } from '../../src/domain/errors.ts';
import type { AnalysisPort } from '../../src/domain/ports.ts';
import { ParseBudget, currentParseBudget, withParseBudget } from '../../src/parse/budget.ts';
import {
  admitParses,
  parseShares,
  parsesOutsideTransactions,
  withRequestParses,
} from '../../src/parse/outside.ts';
import { ParseAborted } from '../../src/parse/pool.ts';
import { SHARED_PARSE_LIMITS, SharedParses } from '../../src/parse/shared.ts';
import { fakeAnalysis } from '../support/fake-analysis.ts';

/** A parse that answers once `release` is called. */
function deferred<T>(value: T) {
  let release!: () => void;
  const done = new Promise<void>((resolve) => (release = resolve));
  let calls = 0;
  return {
    start: async () => {
      calls++;
      await done;
      return value;
    },
    release,
    calls: () => calls,
  };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('parses shared between requests (owner decision 39, „Nur echtes Parsen zählen“)', () => {
  it('reads one input once for every request that asks at the same time, each getting its own copy', async () => {
    const shared = new SharedParses(() => true);
    const parse = deferred({ ok: true, value: { fields: [1, 2] } });
    const runs = Array.from({ length: 20 }, () => shared.run('k', 10, parse.start));
    await tick();
    parse.release();
    const answers = await Promise.all(runs);
    expect(parse.calls()).toBe(1);
    expect(shared.stats).toMatchObject({ started: 1, joined: 19, found: 0, kept: 1 });
    for (const a of answers) expect(a).toEqual({ ok: true, value: { fields: [1, 2] } });
    // nobody changes what another request reads
    expect(new Set(answers).size).toBe(20);
    for (const answer of answers) answer.value.fields.push(3);
    const found = await shared.run('k', 10, parse.start);
    expect(found).toEqual({ ok: true, value: { fields: [1, 2] } });
    // nor what is kept
    found.value.fields.push(4);
    expect(await shared.run('k', 10, parse.start)).toEqual({ ok: true, value: { fields: [1, 2] } });
    expect(shared.stats).toMatchObject({ started: 1, found: 2 });
  });

  it('admits only the request that starts a parse; one past its limit starts nothing', async () => {
    const shared = new SharedParses(() => true);
    const parse = deferred({ ok: true });
    const admitted: string[] = [];
    const refuse = () => {
      admitted.push('refused');
      throw new DomainError('too-many-requests', 'past the limit');
    };
    await expect(shared.run('a', 1, parse.start, refuse)).rejects.toMatchObject({
      code: 'too-many-requests',
    });
    expect(parse.calls()).toBe(0);
    const first = shared.run('a', 1, parse.start, () => {
      admitted.push('starts');
      return () => admitted.push('ended');
    });
    // waiting for the flight, or finding the kept parse, needs no admission
    const second = shared.run('a', 1, parse.start, refuse);
    await tick();
    parse.release();
    await expect(Promise.all([first, second])).resolves.toHaveLength(2);
    await expect(shared.run('a', 1, parse.start, refuse)).resolves.toEqual({ ok: true });
    expect(admitted).toEqual(['refused', 'starts', 'ended']);
    expect(parse.calls()).toBe(1);
  });

  it("tells its starter when a flight ends, which is after the starter's wait where its client went away and another request waits", async () => {
    const shared = new SharedParses(() => true);
    const parse = deferred({ ok: true });
    const events: string[] = [];
    const gone = new AbortController();
    const starter = withParseBudget(new ParseBudget(100, gone.signal), () =>
      shared.run('k', 1, parse.start, () => {
        events.push('admitted');
        return () => events.push('ended');
      }),
    );
    const waiter = shared.run('k', 1, parse.start, () => {
      events.push('waiter admitted');
      return undefined;
    });
    await tick();
    gone.abort();
    await expect(starter).rejects.toBeInstanceOf(ParseAborted);
    // the starter's request is answered; its parse goes on for the other one
    expect(events).toEqual(['admitted']);
    parse.release();
    await expect(waiter).resolves.toEqual({ ok: true });
    expect(events).toEqual(['admitted', 'ended']);
  });

  it('keeps the newest used parses within their count and bytes', async () => {
    const shared = new SharedParses(() => true, { maxEntries: 2, maxBytes: 100 });
    let calls = 0;
    const start = (v: string) => () => {
      calls++;
      return Promise.resolve(v);
    };
    await shared.run('a', 10, start('a'));
    await shared.run('b', 10, start('b'));
    // a used again: b is the least recently used
    await shared.run('a', 10, start('a'));
    await shared.run('c', 10, start('c'));
    expect(shared.stats).toMatchObject({ kept: 2, keptBytes: 20 });
    await shared.run('a', 10, start('a'));
    expect(calls).toBe(3);
    await shared.run('b', 10, start('b'));
    expect(calls).toBe(4);
    // past the bytes: the oldest go; one larger than all of them is not kept
    await shared.run('d', 95, start('d'));
    expect(shared.stats).toMatchObject({ kept: 1, keptBytes: 95 });
    await shared.run('e', 101, start('e'));
    expect(shared.stats).toMatchObject({ kept: 1, keptBytes: 95 });
    await shared.run('e', 101, start('e'));
    expect(calls).toBe(7);
    expect(SHARED_PARSE_LIMITS).toEqual({ maxEntries: 64, maxBytes: 8 * 1024 * 1024 });
  });

  it("neither keeps nor hands on an answer that is its starter's own, nor a failed flight", async () => {
    const shared = new SharedParses(parseShares);
    const spent = { ok: false, error: { code: 'budget-exhausted', message: 'spent' } };
    const parse = deferred(spent);
    const own = shared.run('k', 1, parse.start);
    const other = deferred({ ok: true, value: 'read' });
    const joined = shared.run('k', 1, other.start);
    await tick();
    parse.release();
    other.release();
    // the starter gets its refusal; who waited reads the BPMN itself
    expect(await own).toEqual(spent);
    expect(await joined).toEqual({ ok: true, value: 'read' });
    expect(other.calls()).toBe(1);
    let failing = 0;
    const fails = () => {
      failing++;
      return Promise.reject(new Error('a bug'));
    };
    const first = shared.run('f', 1, fails);
    const second = shared.run('f', 1, () => Promise.resolve('second'));
    await expect(first).rejects.toThrow('a bug');
    await expect(second).resolves.toBe('second');
    expect(failing).toBe(1);
    // what is kept: a document read, or refused for what it is
    expect(parseShares({ ok: true, value: {} })).toBe(true);
    expect(parseShares({ ok: false, error: { code: 'not-bpmn' } })).toBe(true);
    expect(parseShares({ ok: false, error: { code: 'too-complex' } })).toBe(true);
    expect(parseShares({ ok: false, error: { code: 'budget-exhausted' } })).toBe(false);
    expect(parseShares({ ok: false, error: { code: 'server-busy' } })).toBe(false);
  });

  it("ends a request's wait when its client goes away, and the flight only once nobody waits", async () => {
    const shared = new SharedParses(() => true);
    let flightSignal: AbortSignal | undefined;
    const parse = deferred({ ok: true });
    const start = () => {
      flightSignal = currentParseBudget()?.signal;
      currentParseBudget()?.charge(5);
      return parse.start();
    };
    const a = new AbortController();
    const b = new AbortController();
    const budgetA = new ParseBudget(100, a.signal);
    const runA = withParseBudget(budgetA, () => shared.run('k', 1, start));
    const runB = withParseBudget(new ParseBudget(100, b.signal), () => shared.run('k', 1, start));
    await tick();
    // the flight runs on its starter's budget, with a signal of its own
    expect(budgetA.remainingMs).toBe(95);
    expect(flightSignal).toBeDefined();
    expect(flightSignal).not.toBe(a.signal);
    a.abort();
    await expect(runA).rejects.toBeInstanceOf(ParseAborted);
    // B still waits: the flight goes on
    expect(flightSignal?.aborted).toBe(false);
    b.abort();
    await expect(runB).rejects.toBeInstanceOf(ParseAborted);
    expect(flightSignal?.aborted).toBe(true);
    // the next request starts a new flight
    const c = withParseBudget(new ParseBudget(100), () =>
      shared.run('k', 1, () => Promise.resolve({ ok: true, value: 'new' })),
    );
    await expect(c).resolves.toEqual({ ok: true, value: 'new' });
    parse.release();
    // a request whose client is gone already starts nothing
    const gone = new AbortController();
    gone.abort();
    await expect(
      withParseBudget(new ParseBudget(100, gone.signal), () =>
        shared.run('x', 1, () => Promise.resolve(1)),
      ),
    ).rejects.toBeInstanceOf(ParseAborted);
  });

  it('finds a kept parse only by its whole input: the operation, the key, the bytes, the amendments and the facts version', async () => {
    const base = fakeAnalysis();
    let version = 'v1';
    const reads: string[] = [];
    const analysis = parsesOutsideTransactions({
      ...base,
      get factsVersion() {
        return version;
      },
      readAmendable: (xml, modelKey) => {
        reads.push(`readAmendable ${modelKey} ${new TextDecoder().decode(xml)} ${version}`);
        return base.readAmendable(xml, modelKey);
      },
      amend: (xml, amendments, modelKey) => {
        reads.push(`amend ${modelKey} ${JSON.stringify(amendments)} ${version}`);
        return base.amend(xml, amendments, modelKey);
      },
    });
    const bytes = (text: string) => new TextEncoder().encode(text);
    const one = [{ elementId: 'End_1' }] as unknown as Parameters<AnalysisPort['amend']>[1];
    const two = [{ elementId: 'End_2' }] as unknown as Parameters<AnalysisPort['amend']>[1];
    const all = async () => {
      await analysis.readAmendable(bytes('<a/>'), 'm');
      await analysis.readAmendable(bytes('<a/>'), 'n');
      await analysis.readAmendable(bytes('<b/>'), 'm');
      await analysis.amend(bytes('<a/>'), one, 'm');
      await analysis.amend(bytes('<a/>'), two, 'm');
    };
    await withRequestParses(all);
    await withRequestParses(all);
    expect(reads).toHaveLength(5);
    // a new facts version (a new library) reads everything again
    version = 'v2';
    await withRequestParses(all);
    expect(reads).toHaveLength(10);
  });

  it('parses within a request through the shared parses, and admits only a parse of its own', async () => {
    const base = fakeAnalysis();
    let reads = 0;
    const analysis = parsesOutsideTransactions({
      ...base,
      readAmendable: (xml, modelKey) => {
        reads++;
        return base.readAmendable(xml, modelKey);
      },
    });
    const bytes = new TextEncoder().encode('<bpmn/>');
    const admitted: number[] = [];
    await withRequestParses(async () => {
      admitParses(() => {
        admitted.push(1);
        return undefined;
      });
      await analysis.readAmendable(bytes, 'm');
    });
    await withRequestParses(async () => {
      admitParses(() => {
        throw new DomainError('too-many-requests', 'past the limit');
      });
      // kept: no admission needed
      await analysis.readAmendable(bytes, 'm');
      await expect(analysis.readAmendable(new Uint8Array([1]), 'm')).rejects.toMatchObject({
        code: 'too-many-requests',
      });
    });
    expect(reads).toBe(1);
    expect(admitted).toEqual([1]);
  });
});
