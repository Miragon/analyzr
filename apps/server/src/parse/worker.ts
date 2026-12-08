/**
 * The module a worker of {@link ParsePool} (`pool.ts`) runs: one task at a
 * time (`tasks.ts`), answered on the port the pool hands it. An error other
 * than a refusal of the input ends the worker, and the pool fails the task
 * with it (a bug, 500). The pool ends a worker that runs past its CPU time
 * or its wall-clock backstop, and V8 one that runs out of memory.
 */
import { isMainThread, workerData } from 'node:worker_threads';

import { runParseTask, serveParseRequests, type ParseWorkerData } from './tasks.ts';

if (!isMainThread) {
  const { port } = workerData as ParseWorkerData;
  serveParseRequests(port, (request) => runParseTask(request.id, request.task));
}
