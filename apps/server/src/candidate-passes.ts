/**
 * One candidate pass per landscape version, shared by every read of it
 * (owner decision 36, „Budget + Worker“): the summary, the open questions,
 * a claim and a dry run of the same landscape version wait for the same
 * computation (single flight), and its result stays in a cache bounded by
 * bytes, the encoded passes' exact size ({@link DecodedPass.bytes}), least
 * recently used first out. A pass arrives whole before anything is evicted
 * for it, and one larger than the bound is handed to its waiters only, never
 * kept; while it computes, it lives in its worker under that worker's memory
 * limit, not in the cache. A pass past its limits is answered as unavailable
 * (`too-complex`, kept like a pass so the same version is not computed
 * again; `server-busy`, not kept). Pure infrastructure: the domain gets it
 * through `AnalysisPort.candidatePass`.
 */
import type { ProjectFacts } from '@analyzr/contracts';

import type { CandidatePassOutcome } from './domain/ports.ts';
import type { DecodedPass } from './parse/candidate-codec.ts';

/**
 * The bytes the cache keeps (128 MiB): the pass of a file at the element
 * limit encodes to about 15 MB, so the cache holds about eight of the
 * largest landscapes and thousands of corpus-sized ones.
 */
export const CANDIDATE_CACHE_BYTES = 128 * 1024 * 1024;

/** What computing a pass gives: the decoded pass, or why there is none. */
export type ComputedPass =
  { ok: true; pass: DecodedPass } | { ok: false; reason: 'too-complex' | 'server-busy' };

interface Entry {
  outcome: CandidatePassOutcome;
  bytes: number;
}

/** The bytes a remembered refusal counts. */
const REFUSAL_BYTES = 64;

export class CandidatePasses {
  private readonly entries = new Map<string, Entry>();
  private readonly running = new Map<string, Promise<CandidatePassOutcome>>();
  private held = 0;

  private readonly compute: (projectFacts: ProjectFacts) => Promise<ComputedPass>;
  private readonly maxBytes: number;

  constructor(
    compute: (projectFacts: ProjectFacts) => Promise<ComputedPass>,
    maxBytes = CANDIDATE_CACHE_BYTES,
  ) {
    this.compute = compute;
    this.maxBytes = maxBytes;
  }

  /** The bytes kept now. */
  get bytes(): number {
    return this.held;
  }

  /** Passes computing now. */
  get computing(): number {
    return this.running.size;
  }

  /**
   * The pass of `projectFacts`, whose version `version` names (the sorted
   * `modelKey=factsHash` of its models; `null`: none known, computed and not
   * kept).
   */
  get(projectFacts: ProjectFacts, version: string | null): Promise<CandidatePassOutcome> {
    if (version === null) return this.compute(projectFacts).then(outcomeOf);
    const hit = this.entries.get(version);
    if (hit !== undefined) {
      this.entries.delete(version);
      this.entries.set(version, hit);
      return Promise.resolve(hit.outcome);
    }
    const known = this.running.get(version);
    if (known !== undefined) return known;
    const started = this.compute(projectFacts).then(
      (computed) => {
        this.running.delete(version);
        const outcome = outcomeOf(computed);
        if (computed.ok) this.keep(version, outcome, computed.pass.bytes);
        else if (computed.reason === 'too-complex') this.keep(version, outcome, REFUSAL_BYTES);
        return outcome;
      },
      (err: unknown) => {
        this.running.delete(version);
        throw err;
      },
    );
    this.running.set(version, started);
    return started;
  }

  private keep(version: string, outcome: CandidatePassOutcome, bytes: number): void {
    if (bytes > this.maxBytes) return;
    while (this.held + bytes > this.maxBytes) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.held -= this.entries.get(oldest)?.bytes ?? 0;
      this.entries.delete(oldest);
    }
    this.entries.set(version, { outcome, bytes });
    this.held += bytes;
  }
}

function outcomeOf(computed: ComputedPass): CandidatePassOutcome {
  if (!computed.ok) return computed;
  const pass = computed.pass;
  return {
    ok: true,
    pass: {
      all: () => pass.all(),
      around: (modelKey) => pass.around(modelKey),
      own: (modelKey) => pass.own(modelKey),
      bounds: pass.bounds,
    },
  };
}
