/**
 * The module a worker of {@link ParsePool} (`pool.ts`) runs: one task at a
 * time (`tasks.ts`), answered by message. An error other than a refusal of
 * the input ends the worker, and the pool fails the task with it (a bug,
 * 500). The pool ends a worker that runs past its time, and V8 one that runs
 * out of memory.
 */
import { isMainThread, parentPort } from 'node:worker_threads';

import { runParseTask, type ParseRequest } from './tasks.ts';

if (!isMainThread && parentPort) {
  const port = parentPort;
  port.on('message', (request: ParseRequest) => {
    runParseTask(request.id, request.task).then(
      (reply) => port.postMessage(reply),
      (err: unknown) => {
        // not the input's fault: end the worker with it, the pool fails the task
        setImmediate(() => {
          throw err;
        });
      },
    );
  });
  port.postMessage('ready');
}
