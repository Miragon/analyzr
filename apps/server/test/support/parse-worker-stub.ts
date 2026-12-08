/**
 * A stand-in for `src/parse/worker.ts` in the parse pool's tests: the last
 * segment of a task's model key says what it does before (or instead of)
 * the real task (`src/parse/tasks.ts`): `stall` never answers, `oom`
 * allocates until V8 ends the worker, `crash` throws, `sleep-<ms>` blocks
 * the thread that long; `stall-on-<op>` stalls in that operation only
 * (lowercase: `extract`, `amend`, `readamendable`). A task with empty bytes
 * is answered with its model key and the worker's thread id instead of a
 * result.
 */
import { isMainThread, parentPort, threadId } from 'node:worker_threads';

import { runParseTask, type ParseRequest } from '../../src/parse/tasks.ts';

function block(ms: number): void {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    // the parser is synchronous: a task holds its thread
  }
}

if (!isMainThread && parentPort) {
  const port = parentPort;
  const kept: number[][] = [];
  port.on('message', ({ id, task }: ParseRequest) => {
    const what = task.modelKey.split('/').pop() ?? '';
    if (what === 'stall' || what === `stall-on-${task.op.toLowerCase()}`) for (;;) block(1000);
    if (what === 'oom') for (;;) kept.push(Array.from({ length: 1 << 20 }, (_, i) => i * 1.5));
    if (what === 'crash') throw new Error('a bug in the parser');
    if (what.startsWith('sleep-')) block(Number(what.slice('sleep-'.length)));
    if (task.xml.length === 0) {
      port.postMessage({ id, ok: true, op: task.op, value: { modelKey: task.modelKey, threadId } });
      return;
    }
    void runParseTask(id, task).then((reply) => port.postMessage(reply));
  });
  port.postMessage('ready');
}
