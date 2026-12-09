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
 * again; `server-busy`, not kept).
 *
 * The passes wait for their worker in a bounded queue (blind review 12): at
 * most {@link CandidatePassOptions.concurrency} compute at once (the
 * worker pool's size), at most {@link CandidatePassOptions.maxQueued} wait,
 * and a version beyond them is answered `server-busy` at once. A reader
 * waits at most {@link CandidatePassOptions.waitMs} from its request, its
 * queue time included, and then reads without candidates (`server-busy`);
 * the pass goes on and is kept for the next read. A queued pass of a
 * project's head is dropped once a newer head of that project is asked for,
 * and a head's facts are read only when its pass starts (a pass whose head
 * moved meanwhile is not computed), so the queue holds no facts. Pure
 * infrastructure: the domain gets it through `AnalysisPort.candidatePass`.
 */
import type { ProjectFacts } from '@analyzr/contracts';

import type { CandidatePassOutcome, PassRequest } from './domain/ports.ts';
import type { DecodedPass } from './parse/candidate-codec.ts';

/**
 * The bytes the cache keeps (128 MiB). A pass emits at most 300,000
 * candidates besides the rule tier's pairs (the pass budget), about 51 bytes
 * each encoded with its places in the focus models' lists, so the largest
 * pass of any landscape takes about 16 MB and its refs (DEVELOPMENT.md
 * "Bounded candidate scoring"): the cache holds at least seven of the
 * largest and thousands of corpus-sized ones.
 */
export const CANDIDATE_CACHE_BYTES = 128 * 1024 * 1024;

/**
 * Passes waiting for their worker at most (blind review 12): beyond them a
 * new version is answered `server-busy` at once. Four passes of the costliest
 * landscape one import holds take about two minutes of the one worker.
 */
export const CANDIDATE_QUEUE = 4;

/**
 * How long a read waits for its pass at most, from its request, its queue
 * time included (blind review 12): then it reads without candidates
 * (`server-busy`) and the pass goes on for the next read. The costliest pass
 * one import holds takes 27 s of CPU time; a corpus landscape's, milliseconds.
 */
export const CANDIDATE_WAIT_MS = 30_000;

/** What computing a pass gives: the decoded pass, or why there is none. */
export type ComputedPass =
  { ok: true; pass: DecodedPass } | { ok: false; reason: 'too-complex' | 'server-busy' };

export interface CandidatePassOptions {
  /** The bytes the cache keeps ({@link CANDIDATE_CACHE_BYTES}). */
  maxBytes?: number;
  /** Passes computing at once (the worker pool's size; default 1). */
  concurrency?: number;
  /** Passes waiting at most ({@link CANDIDATE_QUEUE}). */
  maxQueued?: number;
  /** The longest a read waits for its pass, in ms ({@link CANDIDATE_WAIT_MS}). */
  waitMs?: number;
}

interface Entry {
  outcome: CandidatePassOutcome;
  bytes: number;
}

/** A pass asked for: queued or computing, with the readers waiting for it. */
interface Flight {
  readonly version: string | null;
  readonly request: PassRequest;
  readonly done: Promise<CandidatePassOutcome>;
  settle: (outcome: CandidatePassOutcome) => void;
  fail: (err: unknown) => void;
  queued: boolean;
}

/** The bytes a remembered refusal counts. */
const REFUSAL_BYTES = 64;

/** Projects whose newest head the queue remembers (least recently asked first out). */
const HEADS_KEPT = 4096;

const BUSY: CandidatePassOutcome = { ok: false, reason: 'server-busy' };

export class CandidatePasses {
  private readonly entries = new Map<string, Entry>();
  private readonly flights = new Map<string, Flight>();
  private readonly queue: Flight[] = [];
  /** Per project the newest head asked for, its event seq. */
  private readonly heads = new Map<string, number>();
  private active = 0;
  private held = 0;

  private readonly compute: (projectFacts: ProjectFacts) => Promise<ComputedPass>;
  private readonly maxBytes: number;
  private readonly concurrency: number;
  private readonly maxQueued: number;
  private readonly waitMs: number;

  constructor(
    compute: (projectFacts: ProjectFacts) => Promise<ComputedPass>,
    options: CandidatePassOptions = {},
  ) {
    this.compute = compute;
    this.maxBytes = options.maxBytes ?? CANDIDATE_CACHE_BYTES;
    this.concurrency = options.concurrency ?? 1;
    this.maxQueued = options.maxQueued ?? CANDIDATE_QUEUE;
    this.waitMs = options.waitMs ?? CANDIDATE_WAIT_MS;
  }

  /** The bytes kept now. */
  get bytes(): number {
    return this.held;
  }

  /** Passes computing now. */
  get computing(): number {
    return this.active;
  }

  /** Passes waiting for their turn now. */
  get waiting(): number {
    return this.queue.length;
  }

  /** The kept pass of `version` (or its refusal `too-complex`); never computes, never waits. */
  peek(version: string): CandidatePassOutcome | undefined {
    const hit = this.entries.get(version);
    if (hit === undefined) return undefined;
    this.entries.delete(version);
    this.entries.set(version, hit);
    return hit.outcome;
  }

  /**
   * The pass of a landscape version ({@link PassRequest}): kept, or the one
   * computing or queued for it, or a new one if the queue has room;
   * `server-busy` where it has none, where a newer head of the project was
   * asked for, or once the reader waited {@link CandidatePassOptions.waitMs}.
   */
  get(request: PassRequest): Promise<CandidatePassOutcome> {
    const { version, head } = request;
    if (version !== null) {
      const hit = this.peek(version);
      if (hit !== undefined) return Promise.resolve(hit);
      const known = this.flights.get(version);
      if (known !== undefined) return this.waitFor(known);
    }
    if (head !== undefined && !this.newestHead(head.project, head.seq)) {
      return Promise.resolve(BUSY);
    }
    if (this.active >= this.concurrency && this.queue.length >= this.maxQueued) {
      return Promise.resolve(BUSY);
    }
    let settle!: (outcome: CandidatePassOutcome) => void;
    let fail!: (err: unknown) => void;
    const done = new Promise<CandidatePassOutcome>((resolve, reject) => {
      settle = resolve;
      fail = reject;
    });
    const flight: Flight = { version, request, done, settle, fail, queued: true };
    if (version !== null) this.flights.set(version, flight);
    this.queue.push(flight);
    this.dispatch();
    return this.waitFor(flight);
  }

  /**
   * Notes `seq` as the project's newest head and drops the queued passes of
   * older heads; `false` when a newer head of the project was asked for.
   */
  private newestHead(project: string, seq: number): boolean {
    const newest = this.heads.get(project);
    if (newest !== undefined && seq < newest) return false;
    this.heads.delete(project);
    this.heads.set(project, seq);
    if (this.heads.size > HEADS_KEPT) {
      const oldest = this.heads.keys().next().value;
      if (oldest !== undefined) this.heads.delete(oldest);
    }
    if (newest !== undefined && seq > newest) {
      for (const flight of [...this.queue]) {
        const h = flight.request.head;
        if (h?.project === project && h.seq < seq) this.drop(flight);
      }
    }
    return true;
  }

  /** A queued pass no longer current: its readers go without it. */
  private drop(flight: Flight): void {
    this.queue.splice(this.queue.indexOf(flight), 1);
    if (flight.version !== null) this.flights.delete(flight.version);
    flight.settle(BUSY);
  }

  /** The flight's outcome, or `server-busy` once the reader waited {@link waitMs}. */
  private waitFor(flight: Flight): Promise<CandidatePassOutcome> {
    if (!Number.isFinite(this.waitMs)) return flight.done;
    let timer: NodeJS.Timeout | undefined;
    const limit = new Promise<CandidatePassOutcome>((resolve) => {
      timer = setTimeout(() => resolve(BUSY), this.waitMs);
      timer.unref();
    });
    return Promise.race([flight.done, limit]).finally(() => clearTimeout(timer));
  }

  private dispatch(): void {
    while (this.active < this.concurrency) {
      const flight = this.queue.shift();
      if (flight === undefined) return;
      flight.queued = false;
      this.active++;
      void this.run(flight);
    }
  }

  private async run(flight: Flight): Promise<void> {
    try {
      const { facts } = flight.request;
      const projectFacts = typeof facts === 'function' ? await facts() : facts;
      // The head moved before its pass started: nobody reads this version any more.
      const computed: ComputedPass =
        projectFacts === null
          ? { ok: false, reason: 'server-busy' }
          : await this.compute(projectFacts);
      const outcome = outcomeOf(computed);
      if (flight.version !== null) {
        if (computed.ok) this.keep(flight.version, outcome, computed.pass.bytes);
        else if (computed.reason === 'too-complex') {
          this.keep(flight.version, outcome, REFUSAL_BYTES);
        }
      }
      flight.settle(outcome);
    } catch (err) {
      flight.fail(err);
    } finally {
      if (flight.version !== null && this.flights.get(flight.version) === flight) {
        this.flights.delete(flight.version);
      }
      this.active--;
      this.dispatch();
    }
  }

  private keep(version: string, outcome: CandidatePassOutcome, bytes: number): void {
    if (bytes > this.maxBytes) return;
    const known = this.entries.get(version);
    if (known !== undefined) {
      this.held -= known.bytes;
      this.entries.delete(version);
    }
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
