/**
 * A bounded pool of worker threads that parse untrusted BPMN (owner
 * decisions of 2026-12-07 and 2026-12-08, „Worker jetzt“): bpmn-moddle's
 * reader can be made to spend minutes and gigabytes on a few MiB, and it is
 * synchronous, so it runs off the event loop, one task per worker at a time,
 * under a wall-clock limit (`worker.terminate()`, the next task gets a new
 * worker) and V8's heap limits (`resourceLimits`; a worker out of memory
 * ends, the next task gets a new one). A {@link ParseBudget} bounds what one
 * request spends in all. Pure infrastructure: the domain gets the parser
 * through `AnalysisPort` (`src/analysis.ts`).
 */
import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';

import type { ParseBudget } from './budget.ts';
import type { ParseReply, ParseRequest, ParseTask } from './tasks.ts';

export interface ParsePoolOptions {
  /** Worker threads at most. */
  size: number;
  /** Wall-clock limit of one task, in ms; the worker is terminated past it. */
  taskTimeoutMs: number;
  /** V8's old-generation heap limit of a worker, in MB (`resourceLimits`). */
  maxOldGenerationSizeMb: number;
  /** V8's young-generation heap limit of a worker, in MB (`resourceLimits`). */
  maxYoungGenerationSizeMb: number;
  /** An idle worker ends after this many ms; the next task starts a new one. */
  idleTimeoutMs: number;
  /** The worker's module (tests point it elsewhere); default `./worker.ts`. */
  workerUrl?: URL;
}

/**
 * The limits the server parses with, calibrated in DEVELOPMENT.md "Facts":
 * a model as a modeler exports it, as large as the file limits allow
 * (50,000 XML elements, 3.5 MB), takes 0.7 s to extract, 0.9 s to read for
 * amendments, 1.6 s to amend and 96 MB of heap; the MIWG suite and the
 * corpus at most 0.06 s and 29 MB.
 */
export const PARSE_LIMITS = Object.freeze({
  /** One task: 6 times the slowest real one (1.6 s), for a slower machine. */
  taskTimeoutMs: 10_000,
  /** One worker's heap: 5 times the largest real one (96 MB). */
  maxOldGenerationSizeMb: 512,
  /** V8's young generation; 8 to 64 MB parse equally fast. */
  maxYoungGenerationSizeMb: 32,
  /**
   * One request: 6 tasks at their limit. A PUT of the largest model with
   * live amendments parses for 3.3 s (extract, read, amend), an import of
   * 25 MiB of such models would for about 23 s.
   */
  requestBudgetMs: 60_000,
  idleTimeoutMs: 60_000,
});

/** At most 4 workers, one CPU left to the event loop. */
export function defaultPoolSize(): number {
  return Math.max(1, Math.min(4, availableParallelism() - 1));
}

/** Why a task was refused: its time, its memory, or the request's budget ran out. */
export type ParseLimit = 'time' | 'memory' | 'budget';

/** A task that exceeded a limit: the document is refused (422), the pool goes on. */
export class ParseLimitExceeded extends Error {
  override readonly name = 'ParseLimitExceeded';
  readonly limit: ParseLimit;
  /** The limit in ms (`time`, `budget`) or MB (`memory`). */
  readonly value: number;

  constructor(limit: ParseLimit, value: number, message: string) {
    super(message);
    this.limit = limit;
    this.value = value;
  }
}

interface Job {
  task: ParseTask;
  budget: ParseBudget | undefined;
  resolve: (reply: ParseReply) => void;
  reject: (err: unknown) => void;
}

interface Slot {
  worker: Worker;
  /** Resolves once the worker has loaded its modules. */
  ready: Promise<void>;
  job: Job | undefined;
  timer: NodeJS.Timeout | undefined;
  idle: NodeJS.Timeout | undefined;
  /** The task's own deadline (`time`) or the request's (`budget`). */
  limit: { kind: 'time' | 'budget'; ms: number };
  started: number;
  /** Ended or being ended: never handed another task. */
  gone: boolean;
}

const WORKER_URL = new URL('./worker.ts', import.meta.url);

export class ParsePool {
  readonly options: Readonly<ParsePoolOptions>;
  private readonly slots = new Set<Slot>();
  private readonly queue: Job[] = [];
  private nextId = 1;
  private closed = false;

  constructor(options: ParsePoolOptions) {
    if (!(options.size >= 1)) throw new TypeError('a parse pool needs at least one worker');
    this.options = Object.freeze({ ...options });
  }

  /** Workers alive now (busy or idle). */
  get workers(): number {
    return this.slots.size;
  }

  /** Tasks waiting for a worker. */
  get waiting(): number {
    return this.queue.length;
  }

  /**
   * Runs `task` on a worker within the task's limits and what is left of
   * `budget` (charged with the task's time when it ends).
   *
   * @throws {ParseLimitExceeded} past a limit
   * @throws {Error} where the worker fails otherwise (a bug)
   */
  run(task: ParseTask, budget?: ParseBudget): Promise<ParseReply> {
    if (this.closed) return Promise.reject(new Error('the parse pool is closed'));
    return new Promise<ParseReply>((resolve, reject) => {
      this.queue.push({ task, budget, resolve, reject });
      this.dispatch();
    });
  }

  /** Ends every worker; waiting and running tasks fail. */
  async close(): Promise<void> {
    this.closed = true;
    for (const job of this.queue.splice(0)) job.reject(new Error('the parse pool is closed'));
    await Promise.all(
      [...this.slots].map(async (slot) => {
        this.fail(slot, new Error('the parse pool is closed'));
        await slot.worker.terminate();
      }),
    );
  }

  private dispatch(): void {
    while (this.queue.length > 0) {
      let slot = [...this.slots].find((s) => s.job === undefined && !s.gone);
      if (slot === undefined) {
        if (this.slots.size >= this.options.size) return;
        slot = this.spawn();
      }
      const job = this.queue.shift();
      if (job === undefined) return;
      this.start(slot, job);
    }
  }

  private spawn(): Slot {
    const { maxOldGenerationSizeMb, maxYoungGenerationSizeMb } = this.options;
    const worker = new Worker(this.options.workerUrl ?? WORKER_URL, {
      resourceLimits: { maxOldGenerationSizeMb, maxYoungGenerationSizeMb },
    });
    let ready!: () => void;
    const slot: Slot = {
      worker,
      ready: new Promise<void>((resolve) => (ready = resolve)),
      job: undefined,
      timer: undefined,
      idle: undefined,
      limit: { kind: 'time', ms: this.options.taskTimeoutMs },
      started: 0,
      gone: false,
    };
    worker.on('message', (message: ParseReply | 'ready') => {
      if (message === 'ready') ready();
      else this.finish(slot, message);
    });
    worker.on('error', (err: Error & { code?: string }) => {
      this.fail(
        slot,
        err.code === 'ERR_WORKER_OUT_OF_MEMORY'
          ? new ParseLimitExceeded(
              'memory',
              maxOldGenerationSizeMb,
              `reading the BPMN needed more than the ${maxOldGenerationSizeMb} MB of memory one file may take`,
            )
          : err,
      );
    });
    worker.on('exit', (code) => {
      this.fail(slot, new Error(`a parse worker ended (exit code ${code})`));
    });
    this.slots.add(slot);
    return slot;
  }

  private start(slot: Slot, job: Job): void {
    if (slot.idle) clearTimeout(slot.idle);
    slot.idle = undefined;
    slot.job = job;
    slot.worker.ref();
    void slot.ready.then(() => {
      if (slot.job !== job || slot.gone) return;
      const remaining = job.budget?.remainingMs ?? Number.POSITIVE_INFINITY;
      if (remaining <= 0) {
        slot.job = undefined;
        job.reject(budgetSpent(job.budget));
        this.release(slot);
        return;
      }
      slot.limit =
        remaining < this.options.taskTimeoutMs
          ? { kind: 'budget', ms: remaining }
          : { kind: 'time', ms: this.options.taskTimeoutMs };
      slot.started = performance.now();
      slot.timer = setTimeout(() => this.timeout(slot), slot.limit.ms);
      const request: ParseRequest = { id: this.nextId++, task: job.task };
      slot.worker.postMessage(request);
    });
  }

  /** The worker answered: hand the reply over and take the next task. */
  private finish(slot: Slot, reply: ParseReply): void {
    const job = slot.job;
    if (job === undefined) return;
    this.settle(slot, job);
    job.resolve(reply);
    this.release(slot);
  }

  /** The task ran past its limit: end the worker; the next task gets a new one. */
  private timeout(slot: Slot): void {
    const { kind, ms } = slot.limit;
    // the task used its limit up, even where the timer fired a little early
    slot.started = Math.min(slot.started, performance.now() - ms);
    this.fail(
      slot,
      kind === 'budget'
        ? budgetSpent(slot.job?.budget)
        : new ParseLimitExceeded(
            'time',
            ms,
            `reading the BPMN took longer than the ${ms / 1000} s one file may take`,
          ),
    );
  }

  /** The worker is unusable (error, exit, timeout, close): fail its task and drop it. */
  private fail(slot: Slot, err: unknown): void {
    if (slot.gone) return;
    slot.gone = true;
    this.slots.delete(slot);
    if (slot.idle) clearTimeout(slot.idle);
    const job = slot.job;
    if (job !== undefined) {
      this.settle(slot, job);
      job.reject(err);
    }
    slot.job = undefined;
    void slot.worker.terminate();
    this.dispatch();
  }

  /** Stops the task's clock and charges its time to the request's budget. */
  private settle(slot: Slot, job: Job): void {
    if (slot.timer) clearTimeout(slot.timer);
    slot.timer = undefined;
    if (slot.started > 0) job.budget?.charge(performance.now() - slot.started);
    slot.started = 0;
  }

  private release(slot: Slot): void {
    slot.job = undefined;
    this.dispatch();
    if (slot.job !== undefined || slot.gone) return;
    // an idle worker does not keep the process alive, and ends after a while
    slot.worker.unref();
    slot.idle = setTimeout(() => {
      if (slot.job === undefined) this.fail(slot, undefined);
    }, this.options.idleTimeoutMs);
    slot.idle.unref();
  }
}

function budgetSpent(budget: ParseBudget | undefined): ParseLimitExceeded {
  const ms = budget?.totalMs ?? 0;
  return new ParseLimitExceeded(
    'budget',
    ms,
    `this request has spent the ${ms / 1000} s it may take to read BPMN`,
  );
}

let shared: ParsePool | undefined;

/** The process's pool with {@link PARSE_LIMITS}, started on first use. */
export function sharedParsePool(): ParsePool {
  shared ??= new ParsePool({
    size: defaultPoolSize(),
    taskTimeoutMs: PARSE_LIMITS.taskTimeoutMs,
    maxOldGenerationSizeMb: PARSE_LIMITS.maxOldGenerationSizeMb,
    maxYoungGenerationSizeMb: PARSE_LIMITS.maxYoungGenerationSizeMb,
    idleTimeoutMs: PARSE_LIMITS.idleTimeoutMs,
  });
  return shared;
}
