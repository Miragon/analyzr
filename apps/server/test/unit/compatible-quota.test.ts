// The claim input's `compatible` candidates (owner decision 36, „Alle beheben“):
// at most 1,000, shared out over the model's endpoints, the best of each first.
import type { Candidate } from '@analyzr/contracts';
import { describe, expect, it } from 'vitest';

import {
  CLAIM_COMPATIBLE_CANDIDATES,
  boundCompatible,
} from '../../src/domain/use-cases/analyses.ts';

const candidate = (
  from: string,
  to: string,
  basis: Candidate['basis'],
  score: number,
): Candidate => ({
  type: 'message',
  from: from as Candidate['from'],
  to: to as Candidate['to'],
  basis,
  score,
  signals: {},
});

/** In rank order, as `generateCandidates` gives them: score descending. */
const ranked = (list: Candidate[]) => [...list].sort((a, b) => b.score - a.score);

describe('the compatible candidates of a claim', () => {
  it('keeps every one up to the bound, in their order', () => {
    const list = ranked(
      Array.from({ length: CLAIM_COMPATIBLE_CANDIDATES }, (_, i) =>
        candidate('m/a#T', `p${i}/x#C`, 'compatible', i / 10_000),
      ),
    );
    expect(boundCompatible(list, 'm/a')).toEqual({ candidates: list, omitted: 0 });
  });

  it('shares the bound out per endpoint: one with many partners does not crowd out the others', () => {
    // `m/a#A` has 1,500 compatible partners, all ranked above the 100 of `m/a#B`, and a
    // lexical one; first come first served would keep 1,000 of A and none of B.
    const a = Array.from({ length: 1500 }, (_, i) =>
      candidate('m/a#A', `pa${i}/x#C`, 'compatible', 0.5 + i / 10_000),
    );
    const b = Array.from({ length: 100 }, (_, i) =>
      candidate(`pb${i}/x#T`, 'm/a#B', 'compatible', 0.1 + i / 10_000),
    );
    const lexical = candidate('m/a#A', 'q/x#C', 'lexical', 0.9);
    const list = ranked([...a, ...b, lexical]);
    const { candidates, omitted } = boundCompatible(list, 'm/a');
    expect(omitted).toBe(600);
    const kept = (end: string) =>
      candidates.filter((c) => c.basis === 'compatible' && (c.from === end || c.to === end));
    expect(kept('m/a#B')).toHaveLength(100);
    // A's 900: its best, the highest-scoring 900 of its 1,500.
    expect(kept('m/a#A').map((c) => c.score)).toEqual(
      ranked(a)
        .slice(0, 900)
        .map((c) => c.score),
    );
    expect(candidates).toContain(lexical);
    // In their order.
    expect(candidates).toEqual(list.filter((c) => candidates.includes(c)));
  });

  it('gives each endpoint the same share, round by round, the endpoints by ref', () => {
    // 60 endpoints of 30 each: 16 rounds of 60 and then the first 40 by ref get a 17th.
    const list = ranked(
      Array.from({ length: 60 }, (_, e) =>
        Array.from({ length: 30 }, (_, i) =>
          candidate(`m/a#E${String(e).padStart(2, '0')}`, `p${e}-${i}/x#C`, 'compatible', i / 100),
        ),
      ).flat(),
    );
    const { candidates, omitted } = boundCompatible(list, 'm/a');
    expect(omitted).toBe(800);
    const counts = new Map<string, number>();
    for (const c of candidates) counts.set(c.from, (counts.get(c.from) ?? 0) + 1);
    const sorted = [...counts].sort(([x], [y]) => (x < y ? -1 : 1)).map(([, n]) => n);
    expect(sorted).toEqual([...Array<number>(40).fill(17), ...Array<number>(20).fill(16)]);
  });
});
