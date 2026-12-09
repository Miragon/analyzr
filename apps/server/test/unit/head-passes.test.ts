/**
 * A transaction that needs candidate passes ({@link withPasses}, owner
 * decision 36): a pass not at hand ends the attempt, is computed outside it
 * and the body runs again, at most {@link PASS_ATTEMPTS} times; a pass still
 * not at hand on the last attempt reads `server-busy`, and a write that
 * rests on the open questions refuses with 503 then too, whether the server
 * answered it busy or the attempts ran out (blind review 15).
 */
import type { ProjectFacts } from '@analyzr/contracts';
import { describe, expect, it } from 'vitest';

import { DomainError } from '../../src/domain/errors.ts';
import type { CandidatePassOutcome, PassRequest, Tx } from '../../src/domain/ports.ts';
import type { UseCaseDeps } from '../../src/domain/use-cases/deps.ts';
import { PASS_ATTEMPTS, withPasses } from '../../src/domain/use-cases/head-passes.ts';

const EMPTY: ProjectFacts = { models: [] };
const OK: CandidatePassOutcome = {
  ok: true,
  pass: { all: () => [], around: () => [], own: () => [], bounds: { partnersPerEndpoint: 100 } },
} as unknown as CandidatePassOutcome;

/** Deps whose passes are computed at once and never kept: each version is at hand only once computed. */
function deps(): { deps: UseCaseDeps; asked: string[] } {
  const asked: string[] = [];
  const analysis = {
    candidatePass: (request: PassRequest) => {
      asked.push(request.version ?? '');
      return Promise.resolve(OK);
    },
    cachedCandidatePass: () => undefined,
  };
  return { deps: { analysis } as unknown as UseCaseDeps, asked };
}

const transaction = <T>(fn: (tx: Tx) => Promise<T>) => fn({} as Tx);

describe('a transaction that needs candidate passes', () => {
  it('runs again with each pass it needed, and reads server-busy for one still missing on its last attempt', async () => {
    const { deps: d, asked } = deps();
    let attempt = 0;
    // A head that moves on every attempt: each attempt needs a pass of another version.
    const seen = await withPasses(d, transaction, (_tx, passes) => {
      attempt++;
      return Promise.resolve(passes({ version: `v${attempt}`, facts: EMPTY }));
    });
    expect(attempt).toBe(PASS_ATTEMPTS);
    expect(asked).toEqual(['v1', 'v2', 'v3']);
    expect(seen).toEqual({ ok: false, reason: 'server-busy' });
  });

  it('refuses a write with 503 where a pass is still missing on its last attempt', async () => {
    const { deps: d } = deps();
    let attempt = 0;
    let wrote = false;
    const write = withPasses(
      d,
      transaction,
      (_tx, passes) => {
        attempt++;
        passes({ version: `v${attempt}`, facts: EMPTY });
        wrote = true;
        return Promise.resolve();
      },
      { busy: 'refuse' },
    );
    await expect(write).rejects.toSatisfy(
      (err) => err instanceof DomainError && err.code === 'server-busy',
    );
    expect(attempt).toBe(PASS_ATTEMPTS);
    expect(wrote).toBe(false);
  });
});
