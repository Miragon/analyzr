// The page of the ELK worker spike (M5 S2, run.mjs): elk-api from elkjs, its layout in a web
// worker loaded from this origin, as the map's lazy canvas chunk will run it (M5 §4.9). Served
// with the web UI's CSP, so no inline script: run.mjs drives this page through `window.spike`.
/* global ELK, document, window */

const violations = [];
document.addEventListener('securitypolicyviolation', (e) => {
  violations.push(`${e.effectiveDirective} ${e.blockedURI}`);
});

let elk = null;
const fresh = () => new ELK({ workerUrl: '/assets/elk-worker.min.js' });

window.spike = {
  /** Lays `graph` out in the worker; the result and the wall time from call to answer. */
  async layout(graph) {
    elk ??= fresh();
    const start = performance.now();
    const result = await elk.layout(graph);
    return { result, wallMs: performance.now() - start };
  },
  /** Starts a layout and records how it ends in `window.spikeState`, without awaiting it. */
  start(graph) {
    elk ??= fresh();
    window.spikeState = 'running';
    elk.layout(graph).then(
      () => (window.spikeState = 'resolved'),
      (err) => (window.spikeState = `rejected: ${String(err)}`),
    );
  },
  /** elk-api's `terminateWorker()`, as the map calls it on unmount and past the budget. */
  terminate() {
    elk?.terminateWorker();
    elk = null;
  },
  violations: () => [...violations],
};

document.getElementById('status').textContent = 'ready';
