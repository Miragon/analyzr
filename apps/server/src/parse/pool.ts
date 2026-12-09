/**
 * A bounded pool of worker threads that parse untrusted BPMN (owner
 * decisions of 2026-12-07 and 2026-12-08, „Worker jetzt“, „CPU-Zeit 20 s“),
 * and a second one, of the same class, that runs candidate passes (owner
 * decision 36, „Budget + Worker“, {@link sharedCandidatePool}):
 * bpmn-moddle's reader can be made to spend minutes and gigabytes on a few
 * MiB, and it is synchronous, so it runs off the event loop, one task per
 * worker at a time. A task may take so much CPU time of its worker thread
 * (`worker.cpuUsage()`, so a busy machine that gives the thread less of the
 * CPU does not refuse it), plus a wall-clock backstop for a thread that
 * hardly runs at all; past either the worker is terminated and the next task
 * gets a new one. V8's heap limits (`resourceLimits`) end a worker out of
 * memory. A {@link ParseBudget} bounds the CPU time one request spends in
 * all: a task is charged its worker thread's CPU time however it ends,
 * `worker.cpuUsage()` read before the worker takes another task or is ended
 * (an answered task at least the time the worker measured, which leaves out
 * serialising the answer), else the wall time since it was handed over (for
 * an answered task until its answer came); a request with none left is
 * refused before a worker is taken. Pure
 * infrastructure: the domain gets the parser through `AnalysisPort`
 * (`src/analysis.ts`).
 */
import { availableParallelism } from 'node:os';
import { MessageChannel, Worker, receiveMessageOnPort } from 'node:worker_threads';
import type { MessagePort } from 'node:worker_threads';

import type { ParseBudget } from './budget.ts';
import type { ParseAnswer, ParseReply, ParseRequest, ParseTask, ParseWorkerData } from './tasks.ts';

export interface ParsePoolOptions {
  /** Worker threads at most. */
  size: number;
  /**
   * CPU time of one task on its worker thread, in ms (`worker.cpuUsage()`);
   * the worker is terminated past it.
   */
  taskCpuMs: number;
  /**
   * Wall-clock backstop of one task, in ms, from the moment it is handed to
   * its worker: past it the worker is terminated, whatever CPU time it had.
   */
  taskWallMs: number;
  /** V8's old-generation heap limit of a worker, in MB (`resourceLimits`). */
  maxOldGenerationSizeMb: number;
  /** V8's young-generation heap limit of a worker, in MB (`resourceLimits`). */
  maxYoungGenerationSizeMb: number;
  /** An idle worker ends after this many ms; the next task starts a new one. */
  idleTimeoutMs: number;
  /** The worker's module (tests point it elsewhere); default `./worker.ts`. */
  workerUrl?: URL;
  /**
   * Why a task past a limit was refused, in words (default: reading BPMN,
   * {@link parseLimitMessage}); the candidate pool names its pass.
   */
  describeLimit?: (limit: Exclude<ParseLimit, 'budget'>, value: number) => string;
}

/** {@link ParsePoolOptions.describeLimit} of the parse pool. */
export function parseLimitMessage(limit: Exclude<ParseLimit, 'budget'>, value: number): string {
  switch (limit) {
    case 'time':
      return `reading the BPMN took more than the ${value / 1000} s of CPU time one file may take`;
    case 'wall':
      return `the server was too busy to read the BPMN within the ${value / 1000} s of wall-clock time one file may take`;
    case 'memory':
      return `reading the BPMN needed more than the ${value} MB of memory one file may take`;
  }
}

/**
 * The limits the server parses with, calibrated in DEVELOPMENT.md "Facts" on
 * the MIWG exports scaled to the file limits: one task takes at most 1.3 s of
 * CPU time to extract, 2.3 s to read for amendments and 4.0 s to amend (IBM
 * Process Designer's shape, four workers on two cores), and needs at most
 * 118 MB of old-generation heap.
 */
export const PARSE_LIMITS = Object.freeze({
  /** One task's CPU time: 5 times the slowest real one (4.0 s). */
  taskCpuMs: 20_000,
  /**
   * One task's wall-clock backstop: 3 times its CPU time, for a thread that
   * hardly gets the CPU (four amends on two cores took 11.2 s for 4.0 s).
   */
  taskWallMs: 60_000,
  /** One worker's old-generation heap: 4.3 times the most a real task needs (118 MB). */
  maxOldGenerationSizeMb: 512,
  /** V8's young generation; 8 to 64 MB parse equally fast. */
  maxYoungGenerationSizeMb: 32,
  /**
   * The CPU time of one request's parse tasks: 6 tasks at their limit. An
   * import of 25 MiB of the costliest real shape, each file with live
   * amendments (extract, read for amendments, amend), took at most 49 s.
   */
  requestBudgetMs: 120_000,
  idleTimeoutMs: 60_000,
});

/** At most 4 workers, one CPU left to the event loop. */
export function defaultPoolSize(): number {
  return Math.max(1, Math.min(4, availableParallelism() - 1));
}

/**
 * Why a task was refused: its CPU time (`time`), its wall-clock backstop
 * (`wall`: the thread hardly got the CPU, the server is busy), its memory,
 * or the request's budget ran out.
 */
export type ParseLimit = 'time' | 'wall' | 'memory' | 'budget';

/** A task that exceeded a limit: the document is refused (422), the pool goes on. */
export class ParseLimitExceeded extends Error {
  override readonly name = 'ParseLimitExceeded';
  readonly limit: ParseLimit;
  /** The limit in ms (`time`, `wall`, `budget`) or MB (`memory`). */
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

/** The CPU time a running task may take: the task's own (`time`) or what is left of the request's (`budget`). */
interface CpuLimit {
  kind: 'time' | 'budget';
  ms: number;
}

interface Slot {
  worker: Worker;
  /** The worker's end of it answers here (`ParseWorkerData`). */
  port: MessagePort;
  /** Resolves once the worker has loaded its modules. */
  ready: Promise<void>;
  job: Job | undefined;
  /** The task is running: its worker has it. */
  running: boolean;
  /** The next look at the task's CPU time. */
  poll: NodeJS.Timeout | undefined;
  /** The task's wall-clock backstop. */
  wall: NodeJS.Timeout | undefined;
  idle: NodeJS.Timeout | undefined;
  cpu: CpuLimit;
  /** The worker thread's CPU time when the task was handed over, in µs. */
  cpuBase: NodeJS.CpuUsage | undefined;
  /** When the task was handed over (`performance.now()`). */
  handedAt: number;
  /** The task's CPU time at the last look, in ms. */
  cpuUsedMs: number;
  /** Its task answered and the CPU time it took is being read: the worker takes no other task yet. */
  settling: boolean;
  /** Ended or being ended: never handed another task. */
  gone: boolean;
}

const WORKER_URL = new URL('./worker.ts', import.meta.url);

/** The shortest wait between two looks at a task's CPU time, in ms. */
const MIN_POLL_MS = 10;

/**
 * How long the final look at a task's CPU time may take before the wall
 * time is charged instead, in ms (the look runs on the worker's thread at
 * its next interrupt check, a few ms).
 */
const FINAL_LOOK_MS = 1_000;

const ms = (usage: NodeJS.CpuUsage): number => (usage.user + usage.system) / 1000;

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

  private describe(limit: Exclude<ParseLimit, 'budget'>, value: number): string {
    return (this.options.describeLimit ?? parseLimitMessage)(limit, value);
  }

  /** Workers alive now (busy or idle). */
  get workers(): number {
    return this.slots.size;
  }

  /** Tasks waiting for a worker. */
  get waiting(): number {
    return this.queue.length;
  }

  /** Tasks their workers are running now. */
  get running(): number {
    return [...this.slots].filter((s) => s.running).length;
  }

  /**
   * Runs `task` on a worker within the task's limits and what is left of
   * `budget` (charged with the task's CPU time when it ends).
   *
   * @throws {ParseLimitExceeded} past a limit
   * @throws {Error} where the worker fails otherwise (a bug)
   */
  run(task: ParseTask, budget?: ParseBudget): Promise<ParseReply> {
    if (this.closed) return Promise.reject(new Error('the parse pool is closed'));
    // a request with nothing left waits for no worker
    if (spent(budget)) return Promise.reject(budgetSpent(budget));
    return new Promise<ParseReply>((resolve, reject) => {
      this.queue.push({ task, budget, resolve, reject });
      this.dispatch();
    });
  }

  /**
   * Ends every worker: waiting and running tasks fail, a running one charged
   * as {@link fail} says. A task already answered whose final look at its CPU
   * time ({@link finish}) is still out does not fail: it resolves after
   * `close()` returns, with its answer, charged as {@link finalCpuMs} says
   * (the look asked before the worker ends still answers, else after at
   * most {@link FINAL_LOOK_MS} the wall time until the answer came, on a
   * timer that keeps no process alive).
   */
  async close(): Promise<void> {
    this.closed = true;
    for (const job of this.queue.splice(0)) job.reject(new Error('the parse pool is closed'));
    await Promise.all(
      [...this.slots].map(async (slot) => {
        await this.fail(slot, new Error('the parse pool is closed'), 'alive');
        await slot.worker.terminate();
      }),
    );
  }

  private dispatch(): void {
    while (this.queue.length > 0) {
      // a request that spent its budget meanwhile takes no worker
      const next = this.queue[0];
      if (next !== undefined && spent(next.budget)) {
        this.queue.shift();
        next.reject(budgetSpent(next.budget));
        continue;
      }
      let slot = [...this.slots].find((s) => s.job === undefined && !s.settling && !s.gone);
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
    const { port1: port, port2 } = new MessageChannel();
    const workerData: ParseWorkerData = { port: port2 };
    const worker = new Worker(this.options.workerUrl ?? WORKER_URL, {
      resourceLimits: { maxOldGenerationSizeMb, maxYoungGenerationSizeMb },
      workerData,
      transferList: [port2],
    });
    let ready!: () => void;
    const slot: Slot = {
      worker,
      port,
      ready: new Promise<void>((resolve) => (ready = resolve)),
      job: undefined,
      running: false,
      poll: undefined,
      wall: undefined,
      idle: undefined,
      cpu: { kind: 'time', ms: this.options.taskCpuMs },
      cpuBase: undefined,
      handedAt: 0,
      cpuUsedMs: 0,
      settling: false,
      gone: false,
    };
    port.on('message', (message: ParseAnswer | 'ready') => {
      if (message === 'ready') ready();
      else this.finish(slot, message);
    });
    // the port follows the worker: it keeps the process alive only while the worker does
    port.unref();
    // Node emits both once the worker's thread has ended: its CPU time can no longer be read
    worker.on('error', (err: Error & { code?: string }) => {
      void this.fail(
        slot,
        err.code === 'ERR_WORKER_OUT_OF_MEMORY'
          ? new ParseLimitExceeded(
              'memory',
              maxOldGenerationSizeMb,
              this.describe('memory', maxOldGenerationSizeMb),
            )
          : err,
        'ended',
      );
    });
    worker.on('exit', (code) => {
      void this.fail(slot, new Error(`a parse worker ended (exit code ${code})`), 'ended');
    });
    this.slots.add(slot);
    return slot;
  }

  private start(slot: Slot, job: Job): void {
    if (slot.idle) clearTimeout(slot.idle);
    slot.idle = undefined;
    slot.job = job;
    slot.worker.ref();
    void slot.ready
      .then(() => (slot.job === job && !slot.gone ? slot.worker.cpuUsage() : undefined))
      .then(
        (base) => {
          if (base === undefined || slot.job !== job || slot.gone) return;
          // another task of the request may have spent the rest while this worker started
          const remaining = job.budget?.remainingMs ?? Number.POSITIVE_INFINITY;
          if (remaining <= 0) {
            slot.job = undefined;
            job.reject(budgetSpent(job.budget));
            this.release(slot);
            return;
          }
          slot.cpu =
            remaining < this.options.taskCpuMs
              ? { kind: 'budget', ms: remaining }
              : { kind: 'time', ms: this.options.taskCpuMs };
          slot.cpuBase = base;
          slot.handedAt = performance.now();
          slot.cpuUsedMs = 0;
          slot.running = true;
          const request: ParseRequest = { id: this.nextId++, task: job.task };
          slot.port.postMessage(request);
          // a thread's CPU time grows no faster than the clock: the first look is due at the limit
          this.schedulePoll(slot, job, slot.cpu.ms);
          slot.wall = setTimeout(() => this.wallReached(slot, job), this.options.taskWallMs);
        },
        // the worker ended before the task started: its exit fails the task
        () => undefined,
      );
  }

  private schedulePoll(slot: Slot, job: Job, delayMs: number): void {
    slot.poll = setTimeout(() => {
      slot.poll = undefined;
      const base = slot.cpuBase;
      if (slot.job !== job || slot.gone || base === undefined) return;
      slot.worker.cpuUsage(base).then(
        (used) => {
          if (slot.job !== job || slot.gone) return;
          slot.cpuUsedMs = ms(used);
          const left = slot.cpu.ms - slot.cpuUsedMs;
          if (left > 0) this.schedulePoll(slot, job, Math.max(left, MIN_POLL_MS));
          else this.limitReached(slot, job, this.cpuExceeded(slot));
        },
        // the worker ended meanwhile: its exit fails the task
        () => undefined,
      );
    }, delayMs);
  }

  private cpuExceeded(slot: Slot): ParseLimitExceeded {
    const { kind, ms: limit } = slot.cpu;
    return kind === 'budget'
      ? budgetSpent(slot.job?.budget)
      : new ParseLimitExceeded('time', limit, this.describe('time', limit));
  }

  private wallReached(slot: Slot, job: Job): void {
    slot.wall = undefined;
    if (slot.job !== job || slot.gone) return;
    const limit = this.options.taskWallMs;
    this.limitReached(
      slot,
      job,
      new ParseLimitExceeded('wall', limit, this.describe('wall', limit)),
    );
  }

  /**
   * A limit of the running task was reached. Where its answer is already
   * waiting (the event loop was held up and looked late), it is taken;
   * otherwise the worker is ended and the task refused, charged with the CPU
   * time its thread took up to then.
   */
  private limitReached(slot: Slot, job: Job, err: ParseLimitExceeded): void {
    const waiting = receiveMessageOnPort(slot.port);
    const message = waiting?.message as ParseAnswer | 'ready' | undefined;
    if (message !== undefined && message !== 'ready') {
      this.finish(slot, message);
      return;
    }
    if (slot.job === job) void this.fail(slot, err, 'alive');
  }

  /**
   * The worker answered: charge the task its thread's CPU time, the larger
   * of what {@link finalCpuMs} reads (serialising the answer included, which
   * the worker's own measure leaves out) and what the worker measured, then
   * hand the reply over and let the worker take the next task, not before.
   */
  private finish(slot: Slot, answer: ParseAnswer): void {
    const job = slot.job;
    if (job === undefined || !slot.running || slot.gone) return;
    // past the wait for the look, the task took no more than the time until its answer came
    const used = this.finalCpuMs(slot, 'alive', performance.now());
    this.stopClocks(slot);
    // the answer stands whatever happens to the worker meanwhile
    slot.job = undefined;
    slot.settling = true;
    void used.then((ms) => {
      slot.settling = false;
      job.budget?.charge(Math.max(ms, answer.cpuMs));
      job.resolve(answer.reply);
      this.release(slot);
    });
  }

  /**
   * The worker is unusable (a limit, close, error, exit): drop it, charge
   * its task the CPU time it took ({@link finalCpuMs}), then fail the task,
   * end the worker and hand out the next task. Nothing waiting is handed out
   * before the charge, so a task of the same request sees what is left.
   */
  private fail(slot: Slot, err: unknown, thread: 'alive' | 'ended'): Promise<void> {
    if (slot.gone) return Promise.resolve();
    slot.gone = true;
    this.slots.delete(slot);
    if (slot.idle) clearTimeout(slot.idle);
    const job = slot.job;
    slot.job = undefined;
    const used = job !== undefined && slot.running ? this.finalCpuMs(slot, thread) : undefined;
    this.stopClocks(slot);
    slot.port.close();
    return (used ?? Promise.resolve(0)).then((ms) => {
      if (job !== undefined) {
        if (used !== undefined) job.budget?.charge(ms);
        job.reject(err);
      }
      void slot.worker.terminate();
      this.dispatch();
    });
  }

  /**
   * The CPU time a task took, in ms: read from its worker's thread while it
   * still runs (`worker.cpuUsage()`, before the worker takes another task or
   * is ended); where that is impossible (the thread ended: out of memory, a
   * crash, an exit) or takes longer than {@link FINAL_LOOK_MS} (the main
   * thread held up, or the worker's thread, which answers the look, getting
   * no CPU), the wall time since the task was handed over, which a thread's
   * CPU time never exceeds: until its answer came for a task that answered
   * (`answeredAt`; the wait for the look is not the task's), else until the
   * wall time is taken. Never less than the last look.
   */
  private finalCpuMs(slot: Slot, thread: 'alive' | 'ended', answeredAt?: number): Promise<number> {
    const { cpuBase: base, handedAt, cpuUsedMs: seen, worker } = slot;
    const elapsed = () => Math.max(seen, (answeredAt ?? performance.now()) - handedAt);
    if (thread === 'ended' || base === undefined) return Promise.resolve(elapsed());
    return new Promise<number>((resolve) => {
      const late = setTimeout(() => resolve(elapsed()), FINAL_LOOK_MS);
      late.unref();
      worker.cpuUsage(base).then(
        (usage) => {
          clearTimeout(late);
          resolve(Math.max(seen, ms(usage)));
        },
        () => {
          clearTimeout(late);
          resolve(elapsed());
        },
      );
    });
  }

  /** Stops the task's clocks: it is no longer running. */
  private stopClocks(slot: Slot): void {
    if (slot.poll) clearTimeout(slot.poll);
    if (slot.wall) clearTimeout(slot.wall);
    slot.poll = undefined;
    slot.wall = undefined;
    slot.running = false;
    slot.cpuBase = undefined;
    slot.cpuUsedMs = 0;
  }

  private release(slot: Slot): void {
    slot.job = undefined;
    this.dispatch();
    if (slot.job !== undefined || slot.gone) return;
    // an idle worker does not keep the process alive, and ends after a while
    slot.worker.unref();
    slot.idle = setTimeout(() => {
      if (slot.job === undefined) void this.fail(slot, undefined, 'alive');
    }, this.options.idleTimeoutMs);
    slot.idle.unref();
  }
}

/** The request has no CPU time for parsing left. */
function spent(budget: ParseBudget | undefined): boolean {
  return budget !== undefined && budget.remainingMs <= 0;
}

function budgetSpent(budget: ParseBudget | undefined): ParseLimitExceeded {
  const total = budget?.totalMs ?? 0;
  return new ParseLimitExceeded(
    'budget',
    total,
    `this request has spent the ${total / 1000} s of CPU time it may take to read BPMN`,
  );
}

/**
 * The limits of a candidate pass (owner decision 36, „Budget + Worker“),
 * calibrated in DEVELOPMENT.md "Bounded candidate scoring": the costliest
 * landscape one import holds, five files of 50,000 endpoints, took 27 s of
 * the worker's CPU time over HTTP (28 s and 1.4 GB in process, on a loaded
 * machine); one such file 16 to 18 s.
 */
export const CANDIDATE_LIMITS = Object.freeze({
  /** One worker: a pass may take gigabytes, and the cache shares one per landscape version. */
  size: 1,
  /** About four times the costliest landscape one import holds. */
  taskCpuMs: 120_000,
  /** 3 times its CPU time, for a thread that hardly gets the CPU. */
  taskWallMs: 360_000,
  maxOldGenerationSizeMb: 3_072,
  maxYoungGenerationSizeMb: 64,
  idleTimeoutMs: 60_000,
});

/** {@link ParsePoolOptions.describeLimit} of the candidate pool. */
export function candidateLimitMessage(limit: Exclude<ParseLimit, 'budget'>, value: number): string {
  switch (limit) {
    case 'time':
      return `the candidate pass took more than the ${value / 1000} s of CPU time one landscape may take`;
    case 'wall':
      return `the server was too busy to finish the candidate pass within ${value / 1000} s`;
    case 'memory':
      return `the candidate pass needed more than the ${value} MB of memory one landscape may take`;
  }
}

let sharedCandidates: ParsePool | undefined;

/** The process's pool of candidate passes with {@link CANDIDATE_LIMITS}, started on first use. */
export function sharedCandidatePool(): ParsePool {
  sharedCandidates ??= new ParsePool({ ...CANDIDATE_LIMITS, describeLimit: candidateLimitMessage });
  return sharedCandidates;
}

let shared: ParsePool | undefined;

/** The process's pool with {@link PARSE_LIMITS}, started on first use. */
export function sharedParsePool(): ParsePool {
  shared ??= new ParsePool({
    size: defaultPoolSize(),
    taskCpuMs: PARSE_LIMITS.taskCpuMs,
    taskWallMs: PARSE_LIMITS.taskWallMs,
    maxOldGenerationSizeMb: PARSE_LIMITS.maxOldGenerationSizeMb,
    maxYoungGenerationSizeMb: PARSE_LIMITS.maxYoungGenerationSizeMb,
    idleTimeoutMs: PARSE_LIMITS.idleTimeoutMs,
  });
  return shared;
}
