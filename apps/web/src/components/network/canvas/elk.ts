import ELK from 'elkjs/lib/elk-api';
// The worker as a same-origin asset (M5 §5): `new URL()` with a bare package specifier does not
// resolve in Vite, and `elk.bundled.js` must never run in a worker of analyzr's own (in any
// worker scope it installs `self.onmessage` itself).
import elkWorkerUrl from 'elkjs/lib/elk-worker.min.js?url';
import { version as ELKJS_VERSION } from 'elkjs/package.json';

import { createLayouter, type ElkWorker } from './layout';

/**
 * The overview's layouter of the page session (M5 §4.4, §4.9, §2.8): elk-api with the ELK
 * worker, started on the first overview (never for a focus view, so a phone that only looks a
 * process up loads no ELK), and the layout cache by `graphKey`, the elkjs version and
 * `NETWORK_GEOMETRY_VERSION`, in memory in this module of the lazy canvas chunk: it outlives a
 * canvas switched to „Liste“ and back, and a visit to another page, until the page reloads.
 * S2's worker spike proved this setup under the web UI's CSP (M5 §9 "S2 as delivered").
 */
export const networkLayouter = createLayouter((): ElkWorker => {
  const elk = new ELK({ workerUrl: elkWorkerUrl });
  return {
    layout: (graph) => elk.layout(graph as Parameters<typeof elk.layout>[0]),
    terminateWorker: () => elk.terminateWorker(),
  };
}, ELKJS_VERSION);

export { ELKJS_VERSION };
