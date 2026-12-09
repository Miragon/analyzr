// The pairs a claim names (owner decision 36, „Kappen, Rest als Befund“): a
// fair quota per endpoint of the model, the best of each first, within a byte
// bound that counts a partner the first time a kept pair names it.
import { describe, expect, it } from 'vitest';

import { claimBoundFinding, claimPairQuota, quotaEndpoint, type PairCost } from '../src/index.ts';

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

/** Best first, as `generateCandidates` orders them. */
const ranked = (list: Pair[]) => [...list].sort((a, b) => b.score - a.score);

describe('claimPairQuota', () => {
  it('keeps every pair within the bound, in their order', () => {
    const list = ranked([
      { from: 'm/a#A', to: 'p/x#C', score: 0.9 },
      { from: 'p/x#T', to: 'm/a#B', score: 0.5 },
    ]);
    expect(claimPairQuota(list, 'm/a', cost, 220)).toEqual({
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
    const quota = claimPairQuota(list, 'm/a', cost, 1000);
    expect(quota.within).toEqual(
      list.filter((p) => a.slice(0, 5).includes(p) || b.slice(0, 4).includes(p)),
    );
    expect(quota.beyond).toEqual(list.filter((p) => !quota.within.includes(p)));
    expect(quota.bytes).toBe(990);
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
    expect(claimPairQuota(list, 'm/a', cost, 600)).toMatchObject({ beyond: [], bytes: 600 });
    expect(claimPairQuota(list, 'm/a', cost, 599).beyond).toHaveLength(1);
  });

  it('gives a pair within the model to its `from`', () => {
    expect(quotaEndpoint({ from: 'm/a#T', to: 'm/a#C' }, 'm/a')).toBe('m/a#T');
    expect(quotaEndpoint({ from: 'p/x#T', to: 'm/a#C' }, 'm/a')).toBe('m/a#C');
  });
});

describe('claimBoundFinding', () => {
  it('names the model’s endpoints with pairs left out and counts the pairs, none when none is', () => {
    const within = [{ from: 'm/a#A', to: 'p/x#C' }];
    const beyond = [
      { from: 'm/a#B', to: 'p/x#C' },
      { from: 'q/y#T', to: 'm/a#A' },
      { from: 'm/a#B', to: 'p/x#D' },
    ];
    expect(claimBoundFinding({ within, beyond: [] }, 'm/a', 400_000)).toBeNull();
    expect(claimBoundFinding({ within, beyond }, 'm/a', 400_000)).toEqual({
      kind: 'claim-bound',
      refs: ['m/a#A', 'm/a#B'],
      detail:
        'Die Analyse dieses Modells nennt dem Agenten 1 von 4 möglichen Paaren, so viele, wie in ' +
        '400.000 Bytes passen, je Element die besten zuerst; 3 mögliche Paare an 2 Elementen ' +
        'nennt sie nicht. Was davon auch die Analyse des anderen Modells nicht nennt, prüft kein ' +
        'Agent; welche zusammengehören, entscheidet ein Mensch.',
    });
  });
});
