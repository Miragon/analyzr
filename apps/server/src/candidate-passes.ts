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
 * waits at most {@link CandidatePassOptions.waitMs}, and never past its
 * request's budget for waiting ({@link candidateWait}: one budget for every
 * pass a request waits for, its retries included, blind review 14, started
 * at its first wait since blind review 15), its queue time included, and
 * then reads without candidates (`server-busy`); the pass goes on and is
 * kept for the next read. Projects with the same landscape
 * version share its pass: a queued pass is dropped only once every project
 * that asked for it has asked for a newer head (blind review 14), and a
 * head's facts are read only when its pass starts, from the first of its
 * readers' projects whose head still is that version (a pass whose heads
 * all moved meanwhile is not computed), so the queue holds no facts. Pure
 * infrastructure: the domain gets it through `AnalysisPort.candidatePass`.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

import type { ProjectFacts } from '@analyzr/contracts';
import type { MiddlewareHandler } from 'hono';

import type { CandidatePassOutcome, PassRequest } from './domain/ports.ts';
import type { DecodedPass } from './parse/candidate-codec.ts';
import { currentParseBudget } from './parse/budget.ts';
import { ParseAborted } from './parse/pool.ts';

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
 * How long a request waits for candidate passes at most, its queue time and
 * every pass it asks for included (blind review 12; one budget per request
 * since blind review 14, {@link candidateWait}), counted from its first wait
 * (blind review 15): then it reads without candidates (`server-busy`) and
 * the pass goes on for the next read. The costliest pass one import holds
 * takes 27 s of CPU time; a corpus landscape's, milliseconds.
 */
export const CANDIDATE_WAIT_MS = 30_000;

/** A request's budget for waiting for passes: its length, and its end once it started. */
interface WaitBudget {
  readonly ms: number;
  deadline: number | undefined;
}

const budgets = new AsyncLocalStorage<WaitBudget>();

/**
 * Runs `fn` with one budget of `ms` for every candidate pass it waits for
 * (blind review 14): it starts at the first wait, not before (blind review
 * 15: an upload's parse or a transaction before it spends none of it), and
 * every later wait ends by the same deadline, `ms` after that first wait. A
 * request's reads, its transactions that run again for a pass, a claim's
 * later rounds and an amendment's cost after its transaction share it.
 */
export function withCandidateBudget<T>(ms: number, fn: () => T): T {
  return budgets.run({ ms, deadline: undefined }, fn);
}

/**
 * Gives every request one budget of `waitMs` for all the candidate passes
 * it waits for ({@link withCandidateBudget}), from its first wait: a request
 * whose head moves while it waits, that waits for a pass in a transaction
 * and another after it, or a claim that waits round after round still ends
 * its waiting `waitMs` after it began, while its parse and its
 * transactions before that wait count nothing.
 */
export function candidateWait(waitMs: number): MiddlewareHandler {
  return (_c, next) => withCandidateBudget(waitMs, next);
}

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
  /**
   * The longest a read waits for its pass, in ms ({@link CANDIDATE_WAIT_MS});
   * finite, it also ends with the request's budget ({@link candidateWait}).
   * Infinite (the in-process port): no limit at all.
   */
  waitMs?: number;
}

interface Entry {
  outcome: CandidatePassOutcome;
  bytes: number;
}

/** A pass asked for: queued or computing, with the readers waiting for it. */
interface Flight {
  readonly version: string | null;
  /**
   * The requests of its readers, first first, of projects whose head it
   * still is: when it starts, their facts are read in turn until one gives
   * the landscape.
   */
  requests: PassRequest[];
  /** Per project that asked for it, the newest head seq it was asked for. */
  readonly heads: Map<string, number>;
  /** A reader asked without a head (a would-be landscape): never dropped. */
  headless: boolean;
  readonly done: Promise<CandidatePassOutcome>;
  settle: (outcome: CandidatePassOutcome) => void;
  fail: (err: unknown) => void;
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
   * asked for and no pass of its version is under way, or once the reader
   * waited {@link CandidatePassOptions.waitMs} or its request's budget for
   * waiting is spent.
   */
  get(request: PassRequest): Promise<CandidatePassOutcome> {
    const { version, head } = request;
    if (version !== null) {
      const hit = this.peek(version);
      if (hit !== undefined) return Promise.resolve(hit);
    }
    const known = version === null ? undefined : this.flights.get(version);
    if (head !== undefined) {
      const newest = this.heads.get(head.project);
      // An older head than one asked for: it reads a pass already under way, else none.
      if (newest !== undefined && head.seq < newest) {
        return known === undefined ? Promise.resolve(BUSY) : this.waitFor(known);
      }
      this.newestHead(head.project, head.seq, version);
    }
    if (known !== undefined) {
      this.join(known, request);
      return this.waitFor(known);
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
    const flight: Flight = {
      version,
      requests: [],
      heads: new Map(),
      headless: false,
      done,
      settle,
      fail,
    };
    this.join(flight, request);
    if (version !== null) this.flights.set(version, flight);
    this.queue.push(flight);
    this.dispatch();
    return this.waitFor(flight);
  }

  /** `request` reads `flight`: its facts are one more source, its head one more to supersede. */
  private join(flight: Flight, request: PassRequest): void {
    flight.requests.push(request);
    const { head } = request;
    if (head === undefined) {
      flight.headless = true;
      return;
    }
    const seq = flight.heads.get(head.project);
    if (seq === undefined || seq < head.seq) flight.heads.set(head.project, head.seq);
  }

  /**
   * Notes `seq` as the project's newest head; a queued pass of another
   * version that the project asked for with an older head no longer counts
   * it, and is dropped once no project it was asked for still has it as its
   * head (and no reader asked without one).
   */
  private newestHead(project: string, seq: number, version: string | null): void {
    const newest = this.heads.get(project);
    this.heads.delete(project);
    this.heads.set(project, seq);
    if (this.heads.size > HEADS_KEPT) {
      const oldest = this.heads.keys().next().value;
      if (oldest !== undefined) this.heads.delete(oldest);
    }
    if (newest === undefined || seq <= newest) return;
    for (const flight of [...this.queue]) {
      if (flight.version !== null && flight.version === version) continue;
      const asked = flight.heads.get(project);
      if (asked === undefined || asked >= seq) continue;
      flight.heads.delete(project);
      flight.requests = flight.requests.filter((r) => r.head?.project !== project);
      if (flight.heads.size === 0 && !flight.headless) this.drop(flight);
    }
  }

  /** A queued pass no longer current: its readers go without it. */
  private drop(flight: Flight): void {
    this.queue.splice(this.queue.indexOf(flight), 1);
    if (flight.version !== null) this.flights.delete(flight.version);
    flight.settle(BUSY);
  }

  /**
   * The flight's outcome, or `server-busy` once the reader waited
   * {@link waitMs} or its request's budget is spent ({@link candidateWait});
   * the request's first wait starts that budget. Where the request's client
   * goes away meanwhile (owner decision 39, its parse budget's `signal`),
   * the wait ends with {@link ParseAborted}; the pass goes on for the next
   * read.
   */
  private waitFor(flight: Flight): Promise<CandidatePassOutcome> {
    if (!Number.isFinite(this.waitMs)) return flight.done;
    const signal = currentParseBudget()?.signal;
    if (signal?.aborted === true) return Promise.reject(new ParseAborted());
    const budget = budgets.getStore();
    let ms = this.waitMs;
    if (budget !== undefined) {
      budget.deadline ??= Date.now() + budget.ms;
      ms = Math.min(ms, budget.deadline - Date.now());
    }
    if (ms <= 0) return Promise.resolve(BUSY);
    let timer: NodeJS.Timeout | undefined;
    let onAbort: (() => void) | undefined;
    const limit = new Promise<CandidatePassOutcome>((resolve, reject) => {
      timer = setTimeout(() => resolve(BUSY), ms);
      timer.unref();
      if (signal === undefined) return;
      onAbort = () => reject(new ParseAborted());
      signal.addEventListener('abort', onAbort, { once: true });
    });
    return Promise.race([flight.done, limit]).finally(() => {
      clearTimeout(timer);
      if (onAbort !== undefined) signal?.removeEventListener('abort', onAbort);
    });
  }

  private dispatch(): void {
    while (this.active < this.concurrency) {
      const flight = this.queue.shift();
      if (flight === undefined) return;
      this.active++;
      void this.run(flight);
    }
  }

  /**
   * The landscape of `flight`, from the first of its readers (from `from` on)
   * whose head still is its version; at hand at once where that reader gave
   * the facts themselves.
   */
  private factsOf(flight: Flight, from = 0): ProjectFacts | null | Promise<ProjectFacts | null> {
    const request = flight.requests[from];
    if (request === undefined) return null;
    const { facts } = request;
    if (typeof facts !== 'function') return facts;
    return facts().then((projectFacts) => projectFacts ?? this.factsOf(flight, from + 1));
  }

  private async run(flight: Flight): Promise<void> {
    try {
      const got = this.factsOf(flight);
      const projectFacts = got instanceof Promise ? await got : got;
      // Every head moved before its pass started: nobody reads this version any more.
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
