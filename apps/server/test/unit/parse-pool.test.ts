/**
 * The parse pool (`src/parse/pool.ts`): every parse of untrusted BPMN in the
 * server runs in one of its workers, under a limit of CPU time, a
 * wall-clock backstop, a heap limit and the request's budget of CPU time
 * (owner decisions of 2026-12-08, „CPU-Zeit 20 s“). The stub worker
 * (`test/support/parse-worker-stub.ts`) spends CPU time, holds its thread
 * without it, stalls, runs out of memory, crashes or exits on demand; the
 * real one reads BPMN as the libraries do and refuses a document past a
 * limit as `too-complex`, `budget-exhausted` or `server-busy`. A request is
 * charged the CPU time its tasks took however they end. Nothing here
 * depends on an idle machine: the stub counts
 * CPU time, not the clock, and a test gets a minute of wall-clock time (the
 * real workers read the corpus or run into a limit, which on a busy machine
 * takes longer than vitest's default 5 s).
 */
import { readFile } from 'node:fs/promises';
import { BroadcastChannel, Worker } from 'node:worker_threads';

import type { Amendment } from '@analyzr/bpmn-facts';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { libraryAnalysis, poolAnalysis } from '../../src/analysis.ts';
import { ParseBudget, withParseBudget } from '../../src/parse/budget.ts';
import {
  ABORT_GRACE_MS,
  PARSE_LIMITS,
  ParseAborted,
  ParseLimitExceeded,
  ParsePool,
  ParseQueueFull,
  sharedParsePool,
  type ParsePoolOptions,
} from '../../src/parse/pool.ts';
import type { ParseReply, ParseTask } from '../../src/parse/tasks.ts';
import { corpusFiles } from '../support/corpus.ts';
import { STUB_SPUN } from '../support/parse-worker-stub.ts';

const STUB = new URL('../support/parse-worker-stub.ts', import.meta.url);

const pools: ParsePool[] = [];

function track(created: ParsePool): ParsePool {
  pools.push(created);
  return created;
}

/** A pool of stub workers. */
function pool(options: Partial<ParsePoolOptions> = {}): ParsePool {
  return track(
    new ParsePool({
      size: 2,
      taskCpuMs: 5_000,
      taskWallMs: 30_000,
      maxOldGenerationSizeMb: 128,
      maxYoungGenerationSizeMb: 16,
      idleTimeoutMs: 60_000,
      workerUrl: STUB,
      ...options,
    }),
  );
}

afterEach(async () => {
  await Promise.all(pools.splice(0).map((p) => p.close()));
  vi.restoreAllMocks();
});

/** A task for the stub: its model key says what it does, no bytes. */
const task = (what: string): Extract<ParseTask, { op: 'extract' }> => ({
  op: 'extract',
  xml: new Uint8Array(),
  modelKey: `t/${what}`,
});

/** Holds the main thread for `ms`, as a long synchronous computation would. */
function holdMainThread(ms: number): void {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    // nothing else runs meanwhile
  }
}

/**
 * Resolves once the stub's task `what` (`…/cpu-<ms>-then-<end>`) has spent
 * its CPU time and goes on to `<end>`: listen before the task is run.
 */
function spun(what: string): Promise<void> {
  const channel = new BroadcastChannel(STUB_SPUN);
  channel.unref();
  return new Promise<void>((resolve) => {
    channel.onmessage = (event) => {
      if (event.data !== task(what).modelKey) return;
      channel.close();
      resolve();
    };
  });
}

/**
 * Delays every look at a worker thread's CPU time since its task was handed
 * over (`worker.cpuUsage(prev)`: the looks at the limit and the final look
 * after an answer) by `delayMs`, or never answers it, as a held-up worker
 * thread would answer it late; `onLook` runs as each is asked. Restored
 * after each test.
 */
function delayLooks(delayMs: number | 'never', onLook: () => void = () => undefined): void {
  const original = Reflect.get<Worker, 'cpuUsage'>(Worker.prototype, 'cpuUsage');
  vi.spyOn(Worker.prototype, 'cpuUsage').mockImplementation(function (
    this: Worker,
    prev?: NodeJS.CpuUsage,
  ) {
    if (prev === undefined) return original.call(this);
    onLook();
    if (delayMs === 'never') return new Promise<NodeJS.CpuUsage>(() => undefined);
    return new Promise<NodeJS.CpuUsage>((resolve) =>
      setTimeout(() => resolve(original.call(this, prev)), delayMs),
    );
  });
}

/** What `budget` was charged. */
const charged = (budget: ParseBudget): number => budget.totalMs - budget.remainingMs;

/** The stub's answer: the model key and the thread that ran it. */
function ran(reply: ParseReply): { modelKey: string; threadId: number } {
  if (!reply.ok) throw new Error(`refused: ${reply.refusal.message}`);
  return reply.value as unknown as { modelKey: string; threadId: number };
}

/**
 * The answer to `what`, asked again where it was refused at the wall-clock deadline: the deadline
 * counts the worker's start (owner decision 39), which took 0.4 s on an idle machine and up to
 * 3.5 s under a load of 48 (DEVELOPMENT.md, "Timing assertions survive a loaded machine"), and a
 * worker still starting is kept for the next task. Not asked again where the refusal came
 * before the deadline: that is the pool's fault, not the start's.
 */
async function onceStarted(p: ParsePool, what: string): Promise<ReturnType<typeof ran>> {
  for (let tries = 1; ; tries++) {
    const at = performance.now();
    try {
      return ran(await p.run(task(what)));
    } catch (err) {
      const late =
        err instanceof ParseLimitExceeded &&
        err.limit === 'wall' &&
        performance.now() - at >= p.options.taskWallMs - 5;
      if (!late || tries === 10) throw err;
    }
  }
}

/** A pool of one stub worker (or as `options` say), which has started. */
async function warm(options: Partial<ParsePoolOptions> = {}): Promise<ParsePool> {
  const p = pool({ size: 1, ...options });
  await onceStarted(p, 'warm');
  return p;
}

describe('parse pool', { timeout: 60_000 }, () => {
  it('runs a task in a worker thread and answers', async () => {
    const p = pool();
    const answer = ran(await p.run(task('a')));
    expect(answer.modelKey).toBe('t/a');
    expect(answer.threadId).toBeGreaterThan(0);
    expect(p.workers).toBe(1);
  });

  it('refuses a task past its CPU time, ends its worker and runs the next task in a new one', async () => {
    const p = pool({ size: 1, taskCpuMs: 300 });
    const first = ran(await p.run(task('a'))).threadId;
    await expect(p.run(task('stall'))).rejects.toMatchObject({
      name: 'ParseLimitExceeded',
      limit: 'time',
      value: 300,
      message: 'reading the BPMN took more than the 0.3 s of CPU time one file may take',
    });
    const next = ran(await p.run(task('b')));
    expect(next.modelKey).toBe('t/b');
    expect(next.threadId).not.toBe(first);
    expect(p.workers).toBe(1);
  });

  it('answers a task within its CPU time however long its thread waits for the CPU', async () => {
    // a busy machine gives the worker's thread less of the CPU: the clock
    // runs on, its CPU time does not
    const p = pool({ size: 1, taskCpuMs: 300 });
    expect(ran(await p.run(task('wait-1000'))).modelKey).toBe('t/wait-1000');
    expect(ran(await p.run(task('cpu-200'))).modelKey).toBe('t/cpu-200');
  });

  it('refuses a task past its wall-clock backstop, whatever its CPU time, and goes on', async () => {
    // the deadline counts from asking for a worker, its start included (owner decision 39)
    const p = pool({ size: 1, taskWallMs: 2_000 });
    const first = (await onceStarted(p, 'a')).threadId;
    await expect(p.run(task('wait-60000'))).rejects.toMatchObject({
      name: 'ParseLimitExceeded',
      limit: 'wall',
      value: 2_000,
      message:
        'the server was too busy to read the BPMN within the 2 s of wall-clock time one file may wait for a worker and take',
    });
    const next = await onceStarted(p, 'b');
    expect(next.threadId).not.toBe(first);
  });

  it('takes an answer that came before its limit, where the event loop looks only after the limit', async () => {
    // the task answers after 0.3 s; the main thread is held from before
    // that until after the backstop (1 s) and finds both due at once
    const p = await warm({ taskWallMs: 1_000 });
    const reply = p.run(task('wait-300'));
    await vi.waitFor(() => expect(p.running).toBe(1), { timeout: 10_000, interval: 5 });
    await new Promise<void>((resolve) =>
      setImmediate(() => {
        holdMainThread(2_500);
        resolve();
      }),
    );
    expect(ran(await reply).modelKey).toBe('t/wait-300');
    expect(p.workers).toBe(1);
  });

  it('refuses a task that runs out of memory (ERR_WORKER_OUT_OF_MEMORY) and goes on', async () => {
    const p = pool({ size: 1, maxOldGenerationSizeMb: 32 });
    const first = ran(await p.run(task('a'))).threadId;
    const refused = await p.run(task('oom')).catch((err: unknown) => err);
    expect(refused).toBeInstanceOf(ParseLimitExceeded);
    expect(refused).toMatchObject({
      limit: 'memory',
      value: 32,
      message: 'reading the BPMN needed more than the 32 MB of memory one file may take',
    });
    const next = ran(await p.run(task('b')));
    expect(next.threadId).not.toBe(first);
  });

  it('fails a task whose worker crashes as an error, not a refusal, and goes on', async () => {
    const p = pool({ size: 1 });
    const failed = await p.run(task('crash')).catch((err: unknown) => err);
    expect(failed).toBeInstanceOf(Error);
    expect(failed).not.toBeInstanceOf(ParseLimitExceeded);
    expect((failed as Error).message).toBe('a bug in the parser');
    expect(ran(await p.run(task('b'))).modelKey).toBe('t/b');
  });

  it('runs tasks concurrently in at most `size` workers and queues the rest', async () => {
    const p = pool({ size: 2 });
    const runs = ['cpu-200', 'cpu-200', 'a', 'b', 'c'].map((what) => p.run(task(what)));
    expect(p.workers).toBe(2);
    expect(p.waiting).toBe(3);
    const answers = (await Promise.all(runs)).map(ran);
    expect(answers.map((a) => a.modelKey)).toEqual(['t/cpu-200', 't/cpu-200', 't/a', 't/b', 't/c']);
    expect(new Set(answers.map((a) => a.threadId)).size).toBe(2);
    expect(p.waiting).toBe(0);
  });

  it('keeps serving other tasks while one stalls until its limit', async () => {
    const p = pool({ size: 2, taskCpuMs: 2_000 });
    // Both workers up first, so starting one does not race the stall on a busy machine.
    await Promise.all([p.run(task('warm-a')), p.run(task('warm-b'))]);
    const settled: string[] = [];
    const stalled = p.run(task('stall')).then(
      () => settled.push('stall answered'),
      (err: unknown) => settled.push(`stall ${(err as ParseLimitExceeded).limit}`),
    );
    const others = ['a', 'b', 'c'].map((what) =>
      p.run(task(what)).then((reply) => settled.push(ran(reply).modelKey)),
    );
    await Promise.all([stalled, ...others]);
    expect(settled).toEqual(['t/a', 't/b', 't/c', 'stall time']);
  });

  it("gives a task what is left of its request's budget of CPU time and charges what it took", async () => {
    const p = pool({ size: 1 });
    const budget = new ParseBudget(500);
    ran(await p.run(task('cpu-300'), budget));
    expect(budget.remainingMs).toBeLessThanOrEqual(200);
    expect(budget.remainingMs).toBeGreaterThan(100);
    // the next task may run only what is left, then the request's budget is spent
    await expect(p.run(task('cpu-1000'), budget)).rejects.toMatchObject({
      limit: 'budget',
      value: 500,
      message: 'this request has spent the 0.5 s of CPU time it may take to read BPMN',
    });
    expect(budget.remainingMs).toBeLessThanOrEqual(0);
    await expect(p.run(task('a'), budget)).rejects.toMatchObject({ limit: 'budget' });
    // another request has a budget of its own
    expect(ran(await p.run(task('a'), new ParseBudget(500))).modelKey).toBe('t/a');
  });

  it('charges a task refused at its wall-clock backstop the CPU time its thread took, read before the worker ends', async () => {
    // the CPU time is first looked at when the task's limit (5 s) could
    // have passed; the backstop (4 s) comes earlier
    const p = await warm({ taskWallMs: 4_000 });
    const budget = new ParseBudget(60_000);
    const refused = await p
      .run(task('cpu-200-then-wait-60000'), budget)
      .catch((err: unknown) => err);
    const charged = budget.totalMs - budget.remainingMs;
    expect(charged).toBeGreaterThanOrEqual(200);
    // its thread's CPU time, not the 4 s of wall clock
    expect(charged).toBeLessThan(2_000);
    expect(refused).toMatchObject({ limit: 'wall' });
  });

  it.each<[string, Partial<ParsePoolOptions>, object]>([
    ['crashes', {}, { message: 'a bug in the parser' }],
    ['exit', {}, { message: 'a parse worker ended (exit code 3)' }],
    ['oom', { maxOldGenerationSizeMb: 32 }, { limit: 'memory' }],
  ])(
    'charges a task whose worker thread ends by itself (cpu-200-then-%s) the wall time since it was handed over',
    async (end, options, refusal) => {
      // the thread is gone before its CPU time can be read: its wall time is at least as much
      const p = pool({ size: 1, ...options });
      const budget = new ParseBudget(60_000);
      const what = `cpu-200-then-${end === 'crashes' ? 'crash' : end}`;
      expect(await p.run(task(what), budget).catch((err: unknown) => err)).toMatchObject(refusal);
      expect(budget.totalMs - budget.remainingMs).toBeGreaterThanOrEqual(200);
      expect(ran(await p.run(task('b'))).modelKey).toBe('t/b');
    },
  );

  it("charges a task answered its thread's whole CPU time, serialising the answer included", async () => {
    // the worker measures its task before it serialises the answer (here 0.3 s of a getter)
    const p = pool({ size: 1 });
    const budget = new ParseBudget(60_000);
    const answer = ran(await p.run(task('serialize-300'), budget));
    expect(answer).toMatchObject({ modelKey: 't/serialize-300', serialized: true });
    expect(charged(budget)).toBeGreaterThanOrEqual(300);
    // and the worker takes its next task after the charge, in the same thread
    expect(ran(await p.run(task('a'))).threadId).toBe(answer.threadId);
  });

  it('charges a task refused at its CPU time at least that CPU time', async () => {
    const p = pool({ size: 1, taskCpuMs: 500 });
    const budget = new ParseBudget(60_000);
    await expect(p.run(task('cpu-1500'), budget)).rejects.toMatchObject({
      limit: 'time',
      value: 500,
    });
    expect(charged(budget)).toBeGreaterThanOrEqual(500);
  });

  it('charges a task open when the pool closes the CPU time its thread took', async () => {
    const p = pool({ size: 1 });
    const budget = new ParseBudget(60_000);
    const what = 'close/cpu-300-then-wait-60000';
    const ready = spun(what);
    const running = p.run(task(what), budget).catch((err: unknown) => err);
    await ready;
    await p.close();
    expect(await running).toMatchObject({ message: 'the parse pool is closed' });
    expect(charged(budget)).toBeGreaterThanOrEqual(300);
  });

  /**
   * Closes a pool once its task `what` (`…/cpu-300-then-wait-60000`) has
   * spent 300 ms of CPU time, and holds the main thread for `holdMs` right
   * after the pool asked for the final look at that CPU time; resolves to
   * what the request was charged. Closed from an immediate, so the event
   * loop's next round looks at its timers (the pool's wait for the look)
   * before it takes the look's answer.
   */
  async function chargedAtLateClose(what: string, holdMs: number): Promise<number> {
    const p = pool({ size: 1 });
    const budget = new ParseBudget(60_000);
    const ready = spun(what);
    const running = p.run(task(what), budget).catch((err: unknown) => err);
    await ready;
    let closing: Promise<void> | undefined;
    await new Promise<void>((resolve) =>
      setImmediate(() => {
        closing = p.close();
        holdMainThread(holdMs);
        resolve();
      }),
    );
    await closing;
    expect(await running).toMatchObject({ message: 'the parse pool is closed' });
    return charged(budget);
  }

  it('charges the CPU time its thread took where the event loop takes the final look late but within 1 s', async () => {
    const late = await chargedAtLateClose('late/cpu-300-then-wait-60000', 500);
    expect(late).toBeGreaterThanOrEqual(300);
    // not the wall time since the task was handed over: at least 0.3 s spun and 0.5 s held
    expect(late).toBeLessThan(500);
  });

  it('charges the wall time since the task was handed over where the final look takes longer than 1 s', async () => {
    expect(await chargedAtLateClose('slow/cpu-300-then-wait-60000', 1_500)).toBeGreaterThanOrEqual(
      1_800,
    );
  });

  it('charges an answered task whose final look takes longer than 1 s the wall time until its answer came, not the wait', async () => {
    const p = pool({ size: 1 });
    ran(await p.run(task('warm')));
    const budget = new ParseBudget(60_000);
    let askedAt = 0;
    // the worker's thread never answers the final look (it gets no CPU): only the 1 s wait
    // running out answers the task
    delayLooks('never', () => (askedAt = performance.now()));
    const runAt = performance.now();
    const answer = ran(await p.run(task('cpu-200'), budget));
    expect(answer.modelKey).toBe('t/cpu-200');
    // the look is asked as the answer comes: the task took no more wall time than until then,
    // not the 1 s it waited for the look on top (its CPU time, whose clock advances in kernel
    // ticks, may read a little more than that)
    expect(askedAt).toBeGreaterThan(0);
    expect(charged(budget)).toBeGreaterThanOrEqual(200);
    expect(charged(budget)).toBeLessThanOrEqual(askedAt - runAt + 10);
  });

  it('hands a task that comes while an answer is being charged the worker only after the charge', async () => {
    // A pool of one worker: the second task waits for the first's final look (0.3 s), then
    // runs. Taken before, it would still be running when the first's charge frees the worker.
    const p = pool({ size: 1 });
    ran(await p.run(task('warm')));
    const budget = new ParseBudget(60_000);
    let second: Promise<ParseReply> | undefined;
    let chargedWhenSecondCame = -1;
    delayLooks(300, () => {
      if (second !== undefined) return;
      setImmediate(() => {
        second = p.run(task('cpu-600'), budget);
        chargedWhenSecondCame = charged(budget);
      });
    });
    const first = ran(await p.run(task('serialize-50'), budget));
    expect(first.modelKey).toBe('t/serialize-50');
    // the second came while the first was being charged …
    expect(second).toBeDefined();
    expect(chargedWhenSecondCame).toBe(0);
    // … and is answered, in the same worker, not left behind on a worker taken under it
    const outcome = await Promise.race([
      second!.then(ran),
      new Promise<'hangs'>((resolve) => setTimeout(() => resolve('hangs'), 20_000)),
    ]);
    expect(outcome).toMatchObject({ modelKey: 't/cpu-600', threadId: first.threadId });
    expect(charged(budget)).toBeGreaterThanOrEqual(650);
  });

  it('answers a task whose final look is still out when the pool closes, after close() returns', async () => {
    const p = pool({ size: 1 });
    ran(await p.run(task('warm')));
    const budget = new ParseBudget(60_000);
    let closing: Promise<void> | undefined;
    let asked = false;
    delayLooks(300, () => {
      if (asked) return;
      asked = true;
      // once the answer is taken and its look asked, as a request ending the server would
      setImmediate(() => {
        closing = p.close();
      });
    });
    const order: string[] = [];
    const answered = p.run(task('serialize-50'), budget).then((reply) => {
      order.push('answered');
      return ran(reply);
    });
    await vi.waitFor(() => expect(closing).toBeDefined(), { timeout: 10_000, interval: 5 });
    await closing!.then(() => order.push('closed'));
    expect((await answered).modelKey).toBe('t/serialize-50');
    expect(order).toEqual(['closed', 'answered']);
    // the worker is gone, so the wall time is charged; the 50 ms it spun are CPU time, whose clock
    // advances in kernel ticks, and may take a tick or so less than 50 ms on the wall clock
    expect(charged(budget)).toBeGreaterThan(40);
  });

  it('refuses a task of a request with no budget left before it takes or starts a worker', async () => {
    const p = pool({ size: 1 });
    const budget = new ParseBudget(300);
    // the second waits behind the first, which spends the request's budget
    const first = p.run(task('stall'), budget).catch((err: unknown) => err);
    const second = p.run(task('a'), budget).catch((err: unknown) => err);
    expect(await first).toMatchObject({ limit: 'budget' });
    expect(await second).toMatchObject({ limit: 'budget', value: 300 });
    expect(p.workers).toBe(0);
    // and one that comes later is refused at once: it starts no worker
    await expect(p.run(task('b'), budget)).rejects.toMatchObject({ limit: 'budget' });
    expect(p.workers).toBe(0);
    expect(p.waiting).toBe(0);
  });

  it('charges a request the CPU time its tasks take, not the time they wait', async () => {
    const p = pool({ size: 1 });
    const budget = new ParseBudget(1_000);
    // another request's task holds the only worker first
    const other = p.run(task('cpu-500'));
    const mine = p.run(task('wait-800'), budget);
    await Promise.all([other, mine]);
    expect(budget.remainingMs).toBeGreaterThan(900);
  });

  it('ends an idle worker after its idle time; the next task starts a new one', async () => {
    const p = pool({ size: 1, idleTimeoutMs: 100 });
    ran(await p.run(task('a')));
    await vi.waitFor(() => expect(p.workers).toBe(0), { timeout: 3_000, interval: 20 });
    expect(ran(await p.run(task('b'))).modelKey).toBe('t/b');
  });

  it('fails running and waiting tasks when closed, and takes none after', async () => {
    const p = pool({ size: 1 });
    const running = p.run(task('stall')).catch((err: unknown) => err);
    const waiting = p.run(task('a')).catch((err: unknown) => err);
    await p.close();
    expect(await running).toMatchObject({ message: 'the parse pool is closed' });
    expect(await waiting).toMatchObject({ message: 'the parse pool is closed' });
    await expect(p.run(task('b'))).rejects.toThrow('the parse pool is closed');
    expect(p.workers).toBe(0);
  });
});

/**
 * Owner decision 39 („Anfragegrenzen“): the queue is bounded, a task's
 * wall-clock deadline counts from its asking for a worker, and a task whose
 * request's client went away leaves the queue at once and is never started
 * (a running one is ended once it has run `ABORT_GRACE_MS`). Each test fails
 * on the pool before it: its queue had no bound, its backstop counted from
 * the handing over, and it knew no abort.
 */
describe('parse pool: the bounds of owner decision 39', { timeout: 60_000 }, () => {
  /** A budget whose request's client goes away on `abort()`. */
  function request(): { budget: ParseBudget; abort: () => void } {
    const controller = new AbortController();
    return {
      budget: new ParseBudget(60_000, controller.signal),
      abort: () => controller.abort(new Error('Client connection prematurely closed.')),
    };
  }

  it("bounds the server's queue at 2 tasks per worker", () => {
    // created lazily: no worker starts before a task asks for one
    const shared = sharedParsePool();
    expect(PARSE_LIMITS.queuedPerWorker).toBe(2);
    expect(shared.options.maxQueued).toBe(shared.options.size * 2);
  });

  it('refuses a task at once where maxQueued tasks already wait, and runs those that wait', async () => {
    const p = await warm({ maxQueued: 2 });
    const running = p.run(task('wait-400'));
    const queued = [p.run(task('q1')), p.run(task('q2'))];
    expect(p.waiting).toBe(2);
    const before = performance.now();
    await expect(p.run(task('q3'))).rejects.toBeInstanceOf(ParseQueueFull);
    await expect(p.run(task('q3'))).rejects.toMatchObject({
      maxQueued: 2,
      message: "the server's queue of BPMN to read is full (2 waiting)",
    });
    // refused without waiting for the running task
    expect(performance.now() - before).toBeLessThan(200);
    ran(await running);
    expect((await Promise.all(queued)).map((r) => ran(r).modelKey)).toEqual(['t/q1', 't/q2']);
    // room again once they ran
    ran(await p.run(task('q4')));
  });

  it('queues no task while a worker is free or may still be started, whatever maxQueued', async () => {
    const p = pool({ size: 2, maxQueued: 0 });
    const both = [p.run(task('wait-200')), p.run(task('wait-200'))];
    await expect(p.run(task('third'))).rejects.toBeInstanceOf(ParseQueueFull);
    expect((await Promise.all(both)).length).toBe(2);
  });

  it("counts a task's wall-clock deadline from its asking for a worker: its wait counts", async () => {
    const p = await warm({ taskWallMs: 1_500 });
    const started = p.started;
    const first = p.run(task('wait-1000'));
    // asked now: it waits about 1 s, then would hold its thread another second
    const second = p.run(task('wait-1000'));
    // asked now too: its deadline passes while it still waits
    const third = p.run(task('a'));
    const refusal = {
      name: 'ParseLimitExceeded',
      limit: 'wall',
      value: 1_500,
      message:
        'the server was too busy to read the BPMN within the 1.5 s of wall-clock time one file may wait for a worker and take',
    };
    const refused = [
      expect(second).rejects.toMatchObject(refusal),
      expect(third).rejects.toMatchObject(refusal),
    ];
    ran(await first);
    await Promise.all(refused);
    // the third never got a worker: the first two were handed over, it was not
    expect(p.started - started).toBe(2);
    // the pool goes on
    await onceStarted(p, 'b');
  });

  it('refuses a task still waiting at its deadline without handing it to a worker', async () => {
    const p = await warm({ taskWallMs: 800 });
    const started = p.started;
    const holding = p.run(task('wait-5000'));
    const waiting = p.run(task('never-started'));
    const at = performance.now();
    await Promise.all([
      expect(holding).rejects.toMatchObject({ limit: 'wall' }),
      expect(waiting).rejects.toMatchObject({ limit: 'wall' }),
    ]);
    // at its deadline, not once a worker was free for it
    expect(performance.now() - at).toBeLessThan(2_500);
    expect(p.started - started).toBe(1);
  });

  it('takes a task whose client went away out of the queue at once and never starts it', async () => {
    const p = await warm();
    const started = p.started;
    const holding = p.run(task('wait-800'));
    const gone = request();
    const queued = withParseBudget(gone.budget, () => p.run(task('queued'), gone.budget));
    expect(p.waiting).toBe(1);
    const at = performance.now();
    gone.abort();
    await expect(queued).rejects.toBeInstanceOf(ParseAborted);
    expect(performance.now() - at).toBeLessThan(200);
    expect(p.waiting).toBe(0);
    ran(await holding);
    // the queued task cost no parse
    expect(p.started - started).toBe(1);
    expect(charged(gone.budget)).toBe(0);
  });

  it('starts no task whose client is already gone and spawns no worker for it', async () => {
    const p = pool({ size: 1 });
    const gone = request();
    gone.abort();
    await expect(p.run(task('a'), gone.budget)).rejects.toMatchObject({
      name: 'ParseAborted',
      message: 'the request was aborted: its client went away before the BPMN was read',
    });
    expect(p.workers).toBe(0);
    expect(p.started).toBe(0);
  });

  it('drops the answer of a running task whose client went away and keeps its worker', async () => {
    const p = await warm();
    const thread = ran(await p.run(task('a'))).threadId;
    const gone = request();
    const running = p.run(task('wait-300'), gone.budget);
    await new Promise((resolve) => setTimeout(resolve, 100));
    gone.abort();
    await expect(running).rejects.toBeInstanceOf(ParseAborted);
    // answered within the grace: the worker stays
    expect(ran(await p.run(task('b'))).threadId).toBe(thread);
  });

  it(`ends a running task whose client went away once it has run ${ABORT_GRACE_MS} ms, and charges it`, async () => {
    const p = await warm({ taskCpuMs: 30_000 });
    const thread = ran(await p.run(task('a'))).threadId;
    const gone = request();
    const running = p.run(task('stall'), gone.budget);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const at = performance.now();
    gone.abort();
    await expect(running).rejects.toBeInstanceOf(ParseAborted);
    const took = performance.now() - at;
    // ended after the grace, not at its 30 s of CPU time
    expect(took).toBeGreaterThanOrEqual(ABORT_GRACE_MS - 150);
    expect(took).toBeLessThan(ABORT_GRACE_MS + 3_000);
    expect(charged(gone.budget)).toBeGreaterThan(0);
    expect(ran(await p.run(task('b'))).threadId).not.toBe(thread);
  });

  it('ends at once a running task whose client goes away after it has run its grace', async () => {
    const p = await warm({ taskCpuMs: 30_000 });
    const gone = request();
    const running = p.run(task(`cpu-${ABORT_GRACE_MS + 300}-then-wait-20000`), gone.budget);
    await spun(`cpu-${ABORT_GRACE_MS + 300}-then-wait-20000`);
    const at = performance.now();
    gone.abort();
    await expect(running).rejects.toBeInstanceOf(ParseAborted);
    expect(performance.now() - at).toBeLessThan(ABORT_GRACE_MS);
  });

  it('frees a worker still starting for the next task when its task leaves', async () => {
    const p = pool({ size: 1 });
    const gone = request();
    // the worker starts for this task; it leaves before the worker is ready
    const leaving = p.run(task('a'), gone.budget);
    gone.abort();
    await expect(leaving).rejects.toBeInstanceOf(ParseAborted);
    expect(ran(await p.run(task('b'))).modelKey).toBe('t/b');
    expect(p.started).toBe(1);
  });
});

describe("the server's parse worker", { timeout: 60_000 }, () => {
  /** A pool of the server's workers, with the server's limits unless `options` says otherwise. */
  const real = (options: Partial<Omit<ParsePoolOptions, 'workerUrl'>> = {}) =>
    track(
      new ParsePool({
        size: 2,
        taskCpuMs: PARSE_LIMITS.taskCpuMs,
        taskWallMs: PARSE_LIMITS.taskWallMs,
        maxOldGenerationSizeMb: PARSE_LIMITS.maxOldGenerationSizeMb,
        maxYoungGenerationSizeMb: PARSE_LIMITS.maxYoungGenerationSizeMb,
        idleTimeoutMs: PARSE_LIMITS.idleTimeoutMs,
        ...options,
      }),
    );
  const text = (s: string) => new TextEncoder().encode(s);

  /** 5 MiB of distinct attributes on one task: bpmn-moddle reads them one by one, for seconds. */
  function manyAttributes(): Uint8Array {
    const head =
      '<?xml version="1.0" encoding="UTF-8"?><definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" id="d"><process id="p"><task id="t"';
    const tail = '/></process></definitions>';
    const room = 5 * 1024 * 1024 - head.length - tail.length;
    const names: string[] = [];
    for (let k = 0, len = 0; ; k++) {
      const a = ` _${k.toString(36)}=""`;
      if (len + a.length > room) break;
      names.push(a);
      len += a.length;
    }
    return text(head + names.join('') + tail);
  }

  it('reads BPMN as the libraries do: facts, the amendable document and amendments', async () => {
    const analysis = poolAnalysis(real());
    const files = await corpusFiles('nordwind-handel');
    expect(files.length).toBeGreaterThan(20);
    for (const file of files) {
      expect(await analysis.extract(file.bytes, file.key)).toEqual(
        await libraryAnalysis.extract(file.bytes, file.key),
      );
      expect(await analysis.readAmendable(file.bytes, file.key)).toEqual(
        await libraryAnalysis.readAmendable(file.bytes, file.key),
      );
    }
    const modeler = new Uint8Array(
      await readFile(
        new URL(
          '../../../../packages/bpmn-facts/test/fixtures/amend/c7-modeler.bpmn',
          import.meta.url,
        ),
      ),
    );
    const amendments: Amendment[] = [
      { id: 'mam_1', elementId: 'Call_Rechnung', op: 'call-target', after: 'Process_Rechnung' },
      {
        id: 'mam_2',
        elementId: 'Event_Bestaetigung',
        op: 'message-name',
        after: 'Auftragsbestätigung',
      },
      { id: 'mam_3', elementId: 'Call_Fall', op: 'call-target', after: 'Process_X' },
    ];
    const amended = await analysis.amend(modeler, amendments, 'vertrieb/auftrag');
    expect(amended).toEqual(await libraryAnalysis.amend(modeler, amendments, 'vertrieb/auftrag'));
    expect(amended.ok && amended.value.outcomes.map((o) => o.status)).toEqual([
      'applied',
      'applied',
      'refused',
    ]);
  });

  it('answers a refusal of the input as the libraries do', async () => {
    const analysis = poolAnalysis(real());
    for (const xml of ['<a>', '<?xml version="1.0"?><!DOCTYPE x []><x/>', '<definitions/>']) {
      expect(await analysis.extract(text(xml), 'x/y')).toEqual(
        await libraryAnalysis.extract(text(xml), 'x/y'),
      );
    }
  });

  it('refuses a document past the CPU time of one file as too-complex, then reads the next', async () => {
    const analysis = poolAnalysis(real({ size: 1, taskCpuMs: 300 }));
    expect(await analysis.extract(manyAttributes(), 'x/y')).toEqual({
      ok: false,
      error: {
        code: 'too-complex',
        message: 'reading the BPMN took more than the 0.3 s of CPU time one file may take',
      },
    });
    const [file] = await corpusFiles('nordwind-handel');
    expect((await analysis.extract(file!.bytes, file!.key)).ok).toBe(true);
  });

  it('refuses a document past the memory limit as too-complex, then reads the next', async () => {
    const analysis = poolAnalysis(real({ size: 1, maxOldGenerationSizeMb: 48 }));
    const tasks = Array.from(
      { length: 40_000 },
      (_, i) => `<task id="t${i}" name="Auftrag ${i} prüfen und freigeben"/>`,
    ).join('');
    const big = text(
      `<?xml version="1.0" encoding="UTF-8"?><definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" id="d"><process id="p">${tasks}</process></definitions>`,
    );
    expect(await analysis.extract(big, 'x/y')).toEqual({
      ok: false,
      error: {
        code: 'too-complex',
        message: 'reading the BPMN needed more than the 48 MB of memory one file may take',
      },
    });
    const [file] = await corpusFiles('nordwind-handel');
    expect((await analysis.extract(file!.bytes, file!.key)).ok).toBe(true);
  });

  it('refuses a document past the wall-clock backstop as server-busy, then reads the next', async () => {
    // the file is not to blame: its thread did not get the CPU in time. A
    // backstop of 1 s, which the attributes' seconds of CPU time pass on any
    // machine and a task of one element does not come near even under load
    // (0.3 s and a corpus model did not hold there)
    const analysis = poolAnalysis(real({ size: 1, taskWallMs: 1_000 }));
    expect(await analysis.extract(manyAttributes(), 'x/y')).toEqual({
      ok: false,
      error: {
        code: 'server-busy',
        message:
          'the server was too busy to read the BPMN within the 1 s of wall-clock time one file may wait for a worker and take',
      },
    });
    const small = text(
      '<?xml version="1.0" encoding="UTF-8"?><definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" id="d"><process id="p"><task id="t" name="Prüfen"/></process></definitions>',
    );
    // asked again while the next worker starts, which the backstop counts (`onceStarted`)
    let next = await analysis.extract(small, 'x/y');
    for (let tries = 1; !next.ok && next.error.code === 'server-busy' && tries < 10; tries++)
      next = await analysis.extract(small, 'x/y');
    expect(next.ok).toBe(true);
  });

  it("refuses a parse past the request's budget as budget-exhausted", async () => {
    const analysis = poolAnalysis(real({ size: 1 }));
    const outcome = await withParseBudget(new ParseBudget(300), () =>
      analysis.extract(manyAttributes(), 'x/y'),
    );
    expect(outcome).toEqual({
      ok: false,
      error: {
        code: 'budget-exhausted',
        message: 'this request has spent the 0.3 s of CPU time it may take to read BPMN',
      },
    });
  });
});
