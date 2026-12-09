/**
 * A stand-in for `src/parse/worker.ts` in the parse pool's tests: the last
 * segment of a task's model key says what it does before (or instead of)
 * the real task (`src/parse/tasks.ts`): `stall` never answers and spins the
 * CPU, `oom` allocates until V8 ends the worker, `crash` throws, `cpu-<ms>`
 * spins until its thread has spent that much CPU time, `wait-<ms>` holds
 * its thread that long without the CPU (as a machine too busy to run it
 * would). `stall`, `cpu-<ms>` and `wait-<ms>` followed by `-on-<op>` do so
 * in that operation only (lowercase: `extract`, `amend`, `readamendable`).
 * `cpu-<ms>-then-<end>` spins first, says so on the broadcast channel
 * {@link STUB_SPUN} (its model key), then ends as `<end>` says: `wait-<ms>`,
 * `crash` (throws), `exit` (`process.exit`) or `oom`. `serialize-<ms>`
 * answers at once, and serialising its answer spins that long (a getter,
 * which `postMessage` reads after the task's own CPU time was measured).
 * A task with empty bytes is answered with its model key and the worker's
 * thread id instead of a result.
 */
import { BroadcastChannel, isMainThread, threadId, workerData } from 'node:worker_threads';

import {
  runParseTask,
  serveParseRequests,
  type ParseReply,
  type ParseWorkerData,
} from '../../src/parse/tasks.ts';

/**
 * The broadcast channel on which a `cpu-<ms>-then-<end>` task says that it
 * has spent its CPU time, with its model key: a test acts on a task in
 * exactly that state, however long a busy machine took to get there.
 */
export const STUB_SPUN = 'analyzr-parse-worker-stub-spun';

function cpuMs(): number {
  const { user, system } = process.threadCpuUsage();
  return (user + system) / 1000;
}

/** Spins until the thread has spent `ms` more CPU time: the parser is synchronous. */
function spin(ms: number): void {
  const end = cpuMs() + ms;
  while (cpuMs() < end) {
    // a task holds its thread
  }
}

if (!isMainThread) {
  const { port } = workerData as ParseWorkerData;
  const kept: number[][] = [];
  const held = new Int32Array(new SharedArrayBuffer(4));
  const spun = new BroadcastChannel(STUB_SPUN);
  spun.unref();
  serveParseRequests(port, async ({ id, task }) => {
    // A candidate pass is named by its first model's key.
    const key =
      task.op === 'candidates' ? (task.projectFacts.models[0]?.modelKey ?? '') : task.modelKey;
    const last = key.split('/').pop() ?? '';
    const then = /^cpu-(\d+)-then-(.+)$/.exec(last);
    if (then) {
      spin(Number(then[1]));
      spun.postMessage(key);
    }
    const what = then?.[2] ?? last;
    if (what === 'exit') process.exit(3);
    const delay = /^(stall|cpu-(\d+)|wait-(\d+))(?:-on-([a-z]+))?$/.exec(what);
    if (delay && (delay[4] === undefined || delay[4] === task.op.toLowerCase())) {
      if (delay[1] === 'stall') for (;;) spin(1000);
      if (delay[2] !== undefined) spin(Number(delay[2]));
      if (delay[3] !== undefined) Atomics.wait(held, 0, 0, Number(delay[3]));
    }
    if (what === 'oom') for (;;) kept.push(Array.from({ length: 1 << 20 }, (_, i) => i * 1.5));
    if (what === 'crash') throw new Error('a bug in the parser');
    if (task.op !== 'candidates' && task.xml.length === 0) {
      const serialize = /^serialize-(\d+)$/.exec(what);
      const value = { modelKey: task.modelKey, threadId };
      if (serialize) {
        Object.defineProperty(value, 'serialized', {
          enumerable: true,
          get: () => {
            spin(Number(serialize[1]));
            return true;
          },
        });
      }
      return { id, ok: true, op: task.op, value } as unknown as ParseReply;
    }
    return runParseTask(id, task);
  });
}
