// ELK for eval:network (M5 §6.1): elkjs 0.12.2 in a worker thread
// (network-elk-worker.ts) behind the `ElkLayouter` interface of
// @analyzr/contracts/network-layout. ELK in Node runs in the thread that calls
// it, so a layout past its time limit can only be stopped by terminating its
// thread: `ElkThread` does that and starts a fresh thread for the next layout.
// The thread's stdout and stderr are read and dropped, never passed to the
// console: on a holdout landscape only its headline view may print (M5 §6.1).
import { Worker } from 'node:worker_threads';

import type { ElkLayouter, ElkNodeLike } from '@analyzr/contracts/network-layout';

import type { LayoutReply, LayoutRequest } from './network-elk-worker.ts';

const WORKER_URL = new URL('./network-elk-worker.ts', import.meta.url);

/** A layout that passed its time limit; its thread was terminated. */
export class LayoutTimeout extends Error {
  override readonly name = 'LayoutTimeout';
  readonly limitMs: number;
  constructor(limitMs: number) {
    super(`ELK layout past its time limit of ${limitMs} ms`);
    this.limitMs = limitMs;
  }
}

/** One layout: ELK's result and the CPU time its thread spent on it (ms). */
export interface ElkRun {
  result: ElkNodeLike;
  cpuMs: number;
}

interface Pending {
  resolve: (run: ElkRun) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout | undefined;
}

/** A small graph laid out first in every new thread, so the first measured layout is not a cold one. */
const WARM_UP: ElkNodeLike = {
  id: 'root',
  layoutOptions: { 'elk.algorithm': 'layered', 'elk.edgeRouting': 'ORTHOGONAL' },
  children: [0, 1, 2, 3].map((i) => ({ id: `n${i}`, width: 220, height: 52 })),
  edges: [
    { id: 'e0', sources: ['n0'], targets: ['n1'] },
    { id: 'e1', sources: ['n1'], targets: ['n2'] },
    { id: 'e2', sources: ['n2'], targets: ['n0'] },
    { id: 'e3', sources: ['n0'], targets: ['n3'] },
  ],
};

/**
 * ELK in a worker thread, one layout at a time. `run` measures the layout's CPU time on that
 * thread, after a warm-up layout in each new thread; past `limitMs` of wall time it terminates
 * the thread and rejects with {@link LayoutTimeout}, and the next `run` starts and warms a fresh
 * thread. Call {@link ElkThread.close} when done: it rejects a layout still running.
 */
export class ElkThread implements ElkLayouter {
  #worker: Worker | null = null;
  #next = 0;
  readonly #pending = new Map<number, Pending>();
  /** The current thread has laid out {@link WARM_UP}; false whenever there is no thread. */
  #warm = false;
  #threads = 0;
  #warmUps = 0;

  readonly limitMs: number;
  readonly #workerUrl: URL;

  /** `workerUrl` replaces the ELK thread's script in tests. */
  constructor(limitMs: number = Number.POSITIVE_INFINITY, workerUrl: URL = WORKER_URL) {
    this.limitMs = limitMs;
    this.#workerUrl = workerUrl;
  }

  /** Threads started so far (tests). */
  get threads(): number {
    return this.#threads;
  }

  /** Warm-up layouts run so far, one per thread that ran a layout (tests). */
  get warmUps(): number {
    return this.#warmUps;
  }

  #start(): Worker {
    if (this.#worker !== null) return this.#worker;
    const worker = new Worker(this.#workerUrl, { stdout: true, stderr: true });
    worker.stdout.resume();
    worker.stderr.resume();
    worker.on('message', (reply: LayoutReply) => {
      const pending = this.#pending.get(reply.id);
      if (pending === undefined) return;
      this.#pending.delete(reply.id);
      clearTimeout(pending.timer);
      if ('error' in reply) pending.reject(new Error(`ELK: ${reply.error}`));
      else pending.resolve({ result: reply.result as ElkNodeLike, cpuMs: reply.cpuMs });
    });
    // A thread terminated on purpose is no longer this.#worker; only the current one's end fails.
    worker.on('error', (err: Error) => {
      if (this.#worker === worker) this.#fail(err);
    });
    worker.on('exit', (code) => {
      if (this.#worker !== worker) return;
      this.#drop();
      this.#fail(new Error(`ELK thread exited with code ${code}`));
    });
    this.#worker = worker;
    this.#warm = false;
    this.#threads++;
    return worker;
  }

  /** Forgets the current thread: the next layout starts a fresh one and warms it up first. */
  #drop(): void {
    this.#worker = null;
    this.#warm = false;
  }

  #fail(err: Error): void {
    for (const [id, pending] of this.#pending) {
      clearTimeout(pending.timer);
      pending.reject(err);
      this.#pending.delete(id);
    }
  }

  #post(graph: ElkNodeLike, limitMs: number): Promise<ElkRun> {
    const worker = this.#start();
    const id = this.#next++;
    return new Promise<ElkRun>((resolve, reject) => {
      const timer = Number.isFinite(limitMs)
        ? setTimeout(() => {
            this.#pending.delete(id);
            this.#drop();
            reject(new LayoutTimeout(limitMs));
            void worker.terminate();
          }, limitMs)
        : undefined;
      this.#pending.set(id, { resolve, reject, timer });
      worker.postMessage({ id, graph } satisfies LayoutRequest);
    });
  }

  /** Lays `graph` out (a new thread is warmed up first) and measures the layout's CPU time. */
  async run(graph: ElkNodeLike, limitMs: number = this.limitMs): Promise<ElkRun> {
    if (!this.#warm || this.#worker === null) {
      await this.#post(WARM_UP, Number.POSITIVE_INFINITY);
      this.#warm = true;
      this.#warmUps++;
    }
    return this.#post(graph, limitMs);
  }

  async layout(graph: ElkNodeLike): Promise<ElkNodeLike> {
    return (await this.run(graph)).result;
  }

  /** Terminates the thread; a layout still running rejects. */
  async close(): Promise<void> {
    const worker = this.#worker;
    this.#drop();
    this.#fail(new Error('ELK thread closed'));
    if (worker !== null) await worker.terminate();
  }
}
