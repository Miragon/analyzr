/**
 * Candidate passes before transactions (owner decision 36, blind review
 * 12): a pass not yet computed takes up to minutes in its worker and waits
 * there behind others, so no use case waits for one while it holds a
 * transaction, least of all a write's project lock. A transaction reads
 * the passes it needs through a {@link PassLookup}, which never computes
 * and never waits: a pass not at hand ends the transaction
 * ({@link withPasses} rolls it back), is computed outside it and the
 * transaction runs again with it.
 */
import type { ProjectFacts, ProjectId } from '@analyzr/contracts';

import { DomainError } from '../errors.ts';
import {
  headLandscapeVersion,
  landscapeVersion,
  type CandidatePassOutcome,
  type PassRequest,
  type Tx,
} from '../ports.ts';
import type { UseCaseDeps } from './deps.ts';

/** A landscape version's pass a transaction needs. */
export interface PassNeed {
  /** {@link passVersion}. */
  readonly version: string;
  /** A would-be landscape's facts, or a head's, read when its pass starts ({@link headFacts}). */
  readonly facts: PassRequest['facts'];
  /** The project's head as of its `lastSeq` (`AnalysisPort.candidatePass`); none for a would-be landscape. */
  readonly head?: { readonly project: ProjectId; readonly seq: number };
}

/** The pass of a landscape version, at hand in a transaction ({@link withPasses}). */
export type PassLookup = (need: PassNeed) => CandidatePassOutcome;

/** How often {@link withPasses} runs a transaction: a pass a head needs, a would-be one, a head moved. */
export const PASS_ATTEMPTS = 4;

const BUSY: CandidatePassOutcome = { ok: false, reason: 'server-busy' };

/** Thrown inside a transaction by a {@link PassLookup}: the pass is computed outside it. */
class PassNotReady extends Error {
  readonly need: PassNeed;
  constructor(need: PassNeed) {
    super(`the candidate pass of ${need.head?.project ?? 'a landscape'} is not at hand`);
    this.need = need;
  }
}

/**
 * Runs `body` in `transaction` (`deps.store.read` or `.write`) with a
 * {@link PassLookup}: a pass computed for an earlier attempt of this call,
 * or one the cache keeps; else the transaction ends, the pass is computed
 * outside it and `body` runs again, at most {@link PASS_ATTEMPTS} times, the
 * last one with `server-busy` for a pass still not at hand. Every pass it
 * computes waits within the request's one budget for waiting at most (the
 * HTTP layer's `candidateWait`, blind review 14, from the request's first
 * wait), so the attempts together wait no longer than one. `body` must be
 * safe to run again (a transaction it ran in was
 * rolled back). With `busy: 'refuse'` (a write that rests on the open
 * questions, the owner's „Zurückhalten, Schreiben ablehnen“ of blind review
 * 14) a pass the server is too busy for ends the call with 503
 * `server-busy` instead, and nothing is written; `too-complex` is final and
 * read as usual.
 *
 * @throws {DomainError} `server-busy` with `busy: 'refuse'`
 */
export async function withPasses<T>(
  deps: UseCaseDeps,
  transaction: (fn: (tx: Tx) => Promise<T>) => Promise<T>,
  body: (tx: Tx, passes: PassLookup) => Promise<T>,
  options: { busy?: 'read' | 'refuse' } = {},
): Promise<T> {
  const refuse = options.busy === 'refuse';
  const computed = new Map<string, CandidatePassOutcome>();
  for (let attempt = 1; ; attempt++) {
    const last = attempt === PASS_ATTEMPTS;
    const passes: PassLookup = (need) => {
      const known = computed.get(need.version) ?? deps.analysis.cachedCandidatePass(need.version);
      if (known !== undefined) {
        if (refuse && !known.ok && known.reason === 'server-busy') throw busyRefusal();
        return known;
      }
      if (last) {
        if (refuse) throw busyRefusal();
        return BUSY;
      }
      throw new PassNotReady(need);
    };
    try {
      return await transaction((tx) => body(tx, passes));
    } catch (err) {
      if (!(err instanceof PassNotReady)) throw err;
      const { version, facts, head } = err.need;
      computed.set(
        version,
        await deps.analysis.candidatePass({ version, facts, ...(head ? { head } : {}) }),
      );
    }
  }
}

/** The 503 of a write that rests on a pass the server is too busy for ({@link withPasses}). */
function busyRefusal(): DomainError {
  return new DomainError(
    'server-busy',
    "the server is too busy for the head's candidate pass, which the open questions rest on; " +
      'nothing was written, try again later',
  );
}

/**
 * {@link landscapeVersion} of `projectFacts` with its models' facts hashes;
 * a model whose hash `hashes` lacks is hashed here, so every landscape has
 * a version.
 */
export function passVersion(
  deps: UseCaseDeps,
  projectFacts: ProjectFacts,
  hashes: ReadonlyMap<string, string>,
): string {
  const keys = projectFacts.models.map((m) => m.modelKey);
  const known = landscapeVersion(keys, hashes);
  if (known !== null) return known;
  const all = new Map(hashes);
  for (const m of projectFacts.models) {
    if (!all.has(m.modelKey)) all.set(m.modelKey, deps.analysis.factsHash(m.facts));
  }
  return landscapeVersion(keys, all) ?? '';
}

/**
 * The head pass of a project in a transaction, by its version alone
 * (`hashes`: every live model's head facts hash): ask for it before reading
 * the head's facts, so a transaction that runs again for it has not read
 * them for nothing.
 */
export async function headPass(
  tx: Tx,
  deps: UseCaseDeps,
  passes: PassLookup,
  projectId: ProjectId,
  hashes: ReadonlyMap<string, string>,
): Promise<CandidatePassOutcome> {
  const version = headLandscapeVersion(hashes);
  const seq = (await tx.projects.findByRef(projectId))?.lastSeq ?? 0;
  return passes({
    version,
    facts: headFacts(deps, projectId, version),
    head: { project: projectId, seq },
  });
}

/**
 * The facts of a project's head, read in a short snapshot of their own when
 * its pass starts; `null` when the head is no longer `version` (nobody reads
 * that version any more, and its pass is not computed).
 */
function headFacts(
  deps: UseCaseDeps,
  projectId: ProjectId,
  version: string,
): () => Promise<ProjectFacts | null> {
  return () =>
    deps.store.read(async (tx) => {
      const now = headLandscapeVersion(await tx.revisions.headHashes(projectId));
      return now === version ? tx.facts.headProjectFacts(projectId) : null;
    });
}

/**
 * Computes the pass of a project's head outside a transaction (a claim
 * does, for the projects of the tasks it will take): a short read names the
 * head's version; its facts are read only when its pass starts, and not at
 * all when the cache keeps it. Where the passes' queue is full, it waits for
 * room within the request's wait for passes (the owner's „Server wartet auch
 * dann“, blind review 18), holding no connection, transaction or lock.
 * Gives the version and its outcome.
 */
export async function warmHeadPass(
  deps: UseCaseDeps,
  projectId: ProjectId,
): Promise<{ version: string; outcome: CandidatePassOutcome }> {
  const head = await deps.store.read(async (tx) => ({
    seq: (await tx.projects.findByRef(projectId))?.lastSeq ?? 0,
    version: headLandscapeVersion(await tx.revisions.headHashes(projectId)),
  }));
  const kept = deps.analysis.cachedCandidatePass(head.version);
  if (kept !== undefined) return { version: head.version, outcome: kept };
  const outcome = await deps.analysis.candidatePass({
    version: head.version,
    head: { project: projectId, seq: head.seq },
    facts: headFacts(deps, projectId, head.version),
    whenFull: 'wait',
  });
  return { version: head.version, outcome };
}
