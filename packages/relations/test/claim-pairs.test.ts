// The pairs a claim names (owner decision 36, „Kappen, Rest als Befund“): a
// fair quota per endpoint of the model, the best of each first, within a byte
// bound that counts a partner the first time a kept pair names it.
import { describe, expect, it } from 'vitest';

import {
  claimBoundFinding,
  claimPairItems,
  claimPairQuota,
  quotaEndpoint,
  type PairCost,
} from '../src/index.ts';

interface Pair {
  from: string;
  to: string;
  score: number;
}

/** Each pair 10 bytes, a partner (the end outside `m/a`) 100 the first time. */
function cost(pair: Pair, seen: ReadonlySet<string>): PairCost {
  const partner = pair.from.startsWith('m/a#') ? pair.to : pair.from;
  if (partner.startsWith('m/a#') || seen.has(partner)) return { bytes: 10, adds: [] };
  return { bytes: 110, adds: [partner] };
}

/** A byte bound alone. */
const bytes = (n: number) => ({ pairs: Number.POSITIVE_INFINITY, bytes: n });

/** Best first, as `generateCandidates` orders them. */
const ranked = (list: Pair[]) => [...list].sort((a, b) => b.score - a.score);

describe('claimPairQuota', () => {
  it('keeps every pair within the bound, in their order', () => {
    const list = ranked([
      { from: 'm/a#A', to: 'p/x#C', score: 0.9 },
      { from: 'p/x#T', to: 'm/a#B', score: 0.5 },
    ]);
    expect(claimPairQuota(list, 'm/a', cost, bytes(220))).toEqual({
      within: list,
      beyond: [],
      bytes: 220,
    });
  });

  it('shares the bound out round by round, the best of each endpoint first, and stops at the first pair past it', () => {
    // `m/a#A` has ten pairs ranked above every pair of `m/a#B`; first come first served would
    // keep A's alone.
    const a = Array.from({ length: 10 }, (_, i) => ({
      from: 'm/a#A',
      to: `p${i}/x#C`,
      score: 0.9 - i / 100,
    }));
    const b = Array.from({ length: 10 }, (_, i) => ({
      from: `q${i}/x#T`,
      to: 'm/a#B',
      score: 0.5 - i / 100,
    }));
    const list = ranked([...a, ...b]);
    // Four rounds of two new partners each (880 bytes), then A's fifth fits (990) and B's
    // fifth would not (1,100 > 1,000): it ends the quota, nothing after it is kept.
    const quota = claimPairQuota(list, 'm/a', cost, bytes(1000));
    expect(quota.within).toEqual(
      list.filter((p) => a.slice(0, 5).includes(p) || b.slice(0, 4).includes(p)),
    );
    expect(quota.beyond).toEqual(list.filter((p) => !quota.within.includes(p)));
    expect(quota.bytes).toBe(990);
  });

  it('ends a round the bound cuts with its best pairs, not those of the endpoints first by ref', () => {
    // 1,000 endpoints with one pair each, the score rising with the endpoint's ref (blind
    // review 12): the bound fits 100 pairs of the one round.
    const list = ranked(
      Array.from({ length: 1000 }, (_, i) => ({
        from: `m/a#E${String(i).padStart(3, '0')}`,
        to: `p/x#C${i}`,
        score: i / 1000,
      })),
    );
    const flat = () => ({ bytes: 100, adds: [] });
    const quota = claimPairQuota(list, 'm/a', flat, bytes(100 * 100));
    expect(quota.within).toEqual(list.slice(0, 100));
    expect(quota.within.map((p) => p.score)).toContain(0.999);
    expect(Math.min(...quota.within.map((p) => p.score))).toBe(0.9);
  });

  it('takes the turns of a later round by the rank of each endpoint’s next pair', () => {
    // A's second pair ranks below B's and C's second; C's first ranks first.
    const list = ranked([
      { from: 'm/a#A', to: 'p/x#1', score: 0.8 },
      { from: 'm/a#A', to: 'p/x#2', score: 0.1 },
      { from: 'm/a#B', to: 'p/x#3', score: 0.7 },
      { from: 'm/a#B', to: 'p/x#4', score: 0.6 },
      { from: 'm/a#C', to: 'p/x#5', score: 0.9 },
      { from: 'm/a#C', to: 'p/x#6', score: 0.5 },
    ]);
    const flat = () => ({ bytes: 10, adds: [] });
    // The first round takes C, A, B; the second B's 0.6, C's 0.5, A's 0.1 in this order, where
    // by ref A's 0.1 came first and took the last place.
    expect(claimPairQuota(list, 'm/a', flat, bytes(50)).within.map((p) => p.score)).toEqual([
      0.9, 0.8, 0.7, 0.6, 0.5,
    ]);
    expect(claimPairQuota(list, 'm/a', flat, bytes(40)).within.map((p) => p.score)).toEqual([
      0.9, 0.8, 0.7, 0.6,
    ]);
  });

  it('counts a partner once, so pairs sharing partners fit more', () => {
    const list = ranked(
      Array.from({ length: 30 }, (_, i) => ({
        from: `m/a#E${String(i).padStart(2, '0')}`,
        to: `p/x#C${i % 3}`,
        score: 1 - i / 100,
      })),
    );
    // Three partners (330 bytes) and 27 more pairs at 10 bytes each: 600 in all.
    expect(claimPairQuota(list, 'm/a', cost, bytes(600))).toMatchObject({ beyond: [], bytes: 600 });
    expect(claimPairQuota(list, 'm/a', cost, bytes(599)).beyond).toHaveLength(1);
  });

  it('names at most the bound of pairs, the best of each round first (owner, „Zusätzlich ~500 Paare“)', () => {
    // Three endpoints with four pairs each, all within the bytes: the count ends the quota.
    const list = ranked(
      ['A', 'B', 'C'].flatMap((e, k) =>
        Array.from({ length: 4 }, (_, i) => ({
          from: `m/a#${e}`,
          to: `p/x#${e}${i}`,
          score: 0.9 - i / 10 - k / 100,
        })),
      ),
    );
    const quota = claimPairQuota(list, 'm/a', cost, { pairs: 5, bytes: 1_000_000 });
    // Rounds of A, B, C, then A's and B's second.
    expect(quota.within.map((p) => p.to)).toEqual([
      'p/x#A0',
      'p/x#B0',
      'p/x#C0',
      'p/x#A1',
      'p/x#B1',
    ]);
    expect(quota.beyond).toHaveLength(7);
    // Whichever bound comes first ends it: the bytes before the count.
    expect(claimPairQuota(list, 'm/a', cost, { pairs: 5, bytes: 340 }).within).toHaveLength(3);
    expect(claimPairQuota(list, 'm/a', cost, { pairs: 12, bytes: 1_000_000 }).beyond).toEqual([]);
  });

  it('shares the bounds out over the first pairs before any other (blind review 14)', () => {
    // Relations of A ranked below every candidate of B: they still come first.
    const list = [
      ...ranked([
        { from: 'm/a#B', to: 'p/x#1', score: 0.9 },
        { from: 'm/a#B', to: 'p/x#2', score: 0.8 },
        { from: 'm/a#B', to: 'p/x#3', score: 0.7 },
      ]),
      { from: 'm/a#A', to: 'p/x#4', score: 0.2, relation: true },
      { from: 'm/a#A', to: 'p/x#5', score: 0.1, relation: true },
    ];
    const flat = () => ({ bytes: 10, adds: [] });
    const relation = (p: Pair & { relation?: boolean }) => (p.relation === true ? 0 : 1);
    const quota = claimPairQuota(list, 'm/a', flat, { pairs: 3, bytes: 1000 }, relation);
    expect(quota.within.map((p) => p.score)).toEqual([0.9, 0.2, 0.1]);
    expect(quota.beyond.map((p) => p.score)).toEqual([0.8, 0.7]);
    // A first pair past the bounds ends the quota: no other pair is kept.
    const one = claimPairQuota(list, 'm/a', flat, { pairs: 1, bytes: 1000 }, relation);
    expect(one.within.map((p) => p.score)).toEqual([0.2]);
    // Without tiers, one round robin over both endpoints.
    expect(
      claimPairQuota(list, 'm/a', flat, { pairs: 3, bytes: 1000 }).within.map((p) => p.score),
    ).toEqual([0.9, 0.8, 0.2]);
  });

  it('gives a pair within the model to its `from`', () => {
    expect(quotaEndpoint({ from: 'm/a#T', to: 'm/a#C' }, 'm/a')).toBe('m/a#T');
    expect(quotaEndpoint({ from: 'p/x#T', to: 'm/a#C' }, 'm/a')).toBe('m/a#C');
  });
});

describe('claimPairItems', () => {
  it('lists the relations first, by their candidate’s rank, those of no candidate by pair, then the other candidates', () => {
    const c = (from: string, to: string, score: number) => ({ type: 'message', from, to, score });
    const candidates = [
      c('m/a#A', 'p/x#1', 0.9),
      c('m/a#A', 'p/x#2', 0.8),
      c('m/a#B', 'p/x#3', 0.7),
      c('m/a#B', 'p/x#4', 0.6),
    ];
    const relations = [
      { type: 'message', from: 'm/a#B', to: 'p/x#4' },
      { type: 'call', from: 'm/a#Z', to: 'p/x#9' },
      { type: 'message', from: 'm/a#A', to: 'p/x#2' },
      { type: 'call', from: 'm/a#Y', to: 'p/x#9' },
    ];
    const items = claimPairItems(candidates, relations);
    expect(items.map((i) => [i.from, i.to, i.candidate?.score ?? null, i.relation])).toEqual([
      ['m/a#A', 'p/x#2', 0.8, true],
      ['m/a#B', 'p/x#4', 0.6, true],
      ['m/a#Y', 'p/x#9', null, true],
      ['m/a#Z', 'p/x#9', null, true],
      ['m/a#A', 'p/x#1', 0.9, false],
      ['m/a#B', 'p/x#3', 0.7, false],
    ]);
    // Without relations, the candidates in their order.
    expect(claimPairItems(candidates, []).map((i) => i.candidate)).toEqual(candidates);
  });
});

describe('a claim quota of many pairs', () => {
  it('is shared out in a time that grows with them', () => {
    const pairs = Array.from({ length: 100_000 }, (_, i) => ({
      from: `m/a#E${i % 20_000}`,
      to: `p/x#E${i}`,
    }));
    const began = performance.now();
    const { within, beyond } = claimPairQuota(
      pairs,
      'm/a',
      () => ({ bytes: 1, adds: [] }),
      { pairs: 500, bytes: 400_000 },
      () => 1,
    );
    expect([within.length, beyond.length]).toEqual([500, 99_500]);
    // Copying a tier for every pair took 40 s, this takes well below one.
    expect(performance.now() - began).toBeLessThan(5_000);
  });
});

describe('claimBoundFinding', () => {
  const budget = { pairs: 500, bytes: 400_000 };
  const none = { others: () => false };
  const pair = (from: string, to: string) => ({
    type: 'message',
    from,
    to,
    candidate: null,
    relation: false,
  });

  it('names the model’s endpoints with pairs left out and counts the pairs, none when none is', () => {
    const within = [pair('m/a#A', 'p/x#C')];
    const beyond = [pair('m/a#B', 'p/x#C'), pair('q/y#T', 'm/a#A'), pair('m/a#B', 'p/x#D')];
    expect(claimBoundFinding({ within, beyond: [] }, 'm/a', budget, none)).toBeNull();
    expect(claimBoundFinding({ within, beyond }, 'm/a', budget, none)).toEqual({
      kind: 'claim-bound',
      refs: ['m/a#A', 'm/a#B'],
      detail:
        'Die Analyse dieses Modells nennt dem Agenten 1 von 4 möglichen Paaren, höchstens 500 und ' +
        'so viele, wie in 400.000 Bytes passen, je Element die besten zuerst; 3 mögliche Paare an ' +
        '2 Elementen nennt sie nicht. Was davon auch die Analyse des anderen Modells nicht nennt, prüft kein ' +
        'Agent; welche zusammengehören, entscheidet ein Mensch.',
    });
  });

  it('leaves the pairs another model hints at to the claim of that model', () => {
    const hinted = { others: (p: { from: string }) => p.from.startsWith('h/') };
    const within = [pair('m/a#A', 'p/x#C')];
    const theirs = [pair('h/i#Task', 'm/a#A'), pair('h/i#Task', 'm/a#B')];
    expect(claimBoundFinding({ within, beyond: theirs }, 'm/a', budget, hinted)).toBeNull();
    const own = pair('q/y#T', 'm/a#B');
    const both = claimBoundFinding({ within, beyond: [...theirs, own] }, 'm/a', budget, hinted);
    expect(both?.refs).toEqual(['m/a#B']);
    expect(both?.detail).toContain('nennt dem Agenten 1 von 2 möglichen Paaren');
    // A relation is judged where a claim lists it, whoever hints at it.
    const relation = { ...pair('h/i#Task', 'm/a#A'), relation: true };
    expect(claimBoundFinding({ within, beyond: [relation] }, 'm/a', budget, hinted)?.refs).toEqual([
      'm/a#A',
    ]);
  });
});
