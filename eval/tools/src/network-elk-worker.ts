// The ELK thread of eval:network (M5 §6.1): lays out ELK graphs with elkjs's
// elk.bundled.js inside this worker thread and measures each layout's CPU
// time on this thread (process.threadCpuUsage, decision 37), so the main
// thread can stop a layout past its time limit by terminating the thread.
// Node defines neither `document` nor `self` in a worker thread, so
// elk.bundled.js does not take this thread for a web worker of its own.
import { createRequire } from 'node:module';
import { parentPort } from 'node:worker_threads';

interface Elk {
  layout(graph: unknown): Promise<unknown>;
}

const require = createRequire(import.meta.url);
const ELK = require('elkjs/lib/elk.bundled.js') as new () => Elk;
const elk = new ELK();

export interface LayoutRequest {
  id: number;
  graph: unknown;
}

export type LayoutReply =
  { id: number; result: unknown; cpuMs: number } | { id: number; error: string };

const port = parentPort;
if (port === null) throw new Error('network-elk-worker.ts runs as a worker thread only');
port.on('message', (request: LayoutRequest) => {
  const start = process.threadCpuUsage();
  elk.layout(request.graph).then(
    (result) => {
      const used = process.threadCpuUsage(start);
      port.postMessage({
        id: request.id,
        result,
        cpuMs: (used.user + used.system) / 1000,
      } satisfies LayoutReply);
    },
    (err: unknown) => {
      port.postMessage({
        id: request.id,
        error: err instanceof Error ? err.message : String(err),
      } satisfies LayoutReply);
    },
  );
});
