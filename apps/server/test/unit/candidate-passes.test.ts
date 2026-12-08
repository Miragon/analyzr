// One candidate pass per landscape version (owner decision 36, „Budget + Worker“):
// the encoding a worker hands over reads as the pass, the cache computes each
// version once however many wait, keeps within its bytes and answers a pass
// past its limits as unavailable; in a real worker a pass past its CPU time is
// `too-complex`, and the event loop stays free meanwhile.
import { candidatePass, type CandidatePass } from '@analyzr/relations';
import type { ProjectFacts } from '@analyzr/contracts';
import { afterAll, describe, expect, it } from 'vitest';

import { libraryAnalysis, workerPasses } from '../../src/analysis.ts';
import { CandidatePasses, type ComputedPass } from '../../src/candidate-passes.ts';
import { DecodedPass, encodePass } from '../../src/parse/candidate-codec.ts';
import { ParsePool, candidateLimitMessage } from '../../src/parse/pool.ts';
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
function stubbed(maxBytes: number) {
  const calls: string[] = [];
  const pending = new Map<string, (computed: ComputedPass) => void>();
  const passes = new CandidatePasses((facts) => {
    const name = facts.models[0]?.modelKey ?? '';
    calls.push(name);
    return new Promise<ComputedPass>((resolve) => pending.set(name, resolve));
  }, maxBytes);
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
    const a = passes.get(facts('a'), 'v-a');
    const b = passes.get(facts('a'), 'v-a');
    expect(passes.computing).toBe(1);
    pending.get('a')?.(sized(100));
    const [x, y] = await Promise.all([a, b]);
    expect(x.ok && y.ok).toBe(true);
    expect(await passes.get(facts('a'), 'v-a')).toEqual(x);
    expect(calls).toEqual(['a']);
    expect(passes.bytes).toBe(100);
  });

  it('keeps within its bytes, least recently used out first, and never one larger than all of them', async () => {
    const { calls, pending, passes, sized, facts } = stubbed(250);
    for (const name of ['a', 'b']) {
      const p = passes.get(facts(name), `v-${name}`);
      pending.get(name)?.(sized(100));
      await p;
    }
    // `a` read again: `b` is the least recently used.
    await passes.get(facts('a'), 'v-a');
    const c = passes.get(facts('c'), 'v-c');
    // While `c` computes, `a` and `b` stay; it is kept once it arrived, `b` out.
    expect(passes.bytes).toBe(200);
    pending.get('c')?.(sized(100));
    await c;
    expect(passes.bytes).toBe(200);
    await passes.get(facts('a'), 'v-a');
    const again = passes.get(facts('b'), 'v-b');
    expect(calls).toEqual(['a', 'b', 'c', 'b']);
    pending.get('b')?.(sized(100));
    await again;
    // Larger than the bound: handed to its waiters, not kept, nothing evicted for it.
    const big = passes.get(facts('d'), 'v-d');
    pending.get('d')?.(sized(300));
    expect((await big).ok).toBe(true);
    expect(passes.bytes).toBe(200);
    // A version unknown (`null`): computed for the call, never kept.
    const unknown = passes.get(facts('e'), null);
    pending.get('e')?.(sized(10));
    await unknown;
    expect(passes.bytes).toBe(200);
  });

  it('remembers a pass too complex, not one the server was too busy for', async () => {
    const { calls, pending, passes, facts } = stubbed(1000);
    const first = passes.get(facts('a'), 'v-a');
    pending.get('a')?.({ ok: false, reason: 'too-complex' });
    expect(await first).toEqual({ ok: false, reason: 'too-complex' });
    expect(await passes.get(facts('a'), 'v-a')).toEqual({ ok: false, reason: 'too-complex' });
    const busy = passes.get(facts('b'), 'v-b');
    pending.get('b')?.({ ok: false, reason: 'server-busy' });
    expect(await busy).toEqual({ ok: false, reason: 'server-busy' });
    void passes.get(facts('b'), 'v-b');
    expect(calls).toEqual(['a', 'b', 'b']);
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
    const outcome = await workerPasses(pool).get(facts, 'nordwind');
    if (!outcome.ok) throw new Error(outcome.reason);
    expect(outcome.pass.all()).toEqual(candidatePass(facts).candidates);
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
      const outcome = await workerPasses(tight).get(many, 'many');
      clearInterval(timer);
      expect(outcome).toEqual({ ok: false, reason: 'too-complex' });
      expect(ticks).toBeGreaterThan(0);
    } finally {
      await tight.close();
    }
  }, 60_000);
});
