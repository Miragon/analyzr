// The ELK worker spike of M5 S2 (§4.9, §6.1): elkjs's elk-api with its worker
// (elk-worker.min.js of the pin) under the web UI's real CSP, in Playwright's bundled Chromium,
// headless and sandboxed. Not part of CI and not in the apps/web bundle; run it by hand:
//
//   pnpm --filter @analyzr/eval-tools spike:network-worker
//
// It serves this directory's page and elkjs's two files from 127.0.0.1 through the server's own
// `securityHeaders()` middleware (apps/server/src/http/security-headers.ts), then checks:
//
// 1. CSP: the page and the worker script carry WEB_UI_CSP, and no `securitypolicyviolation`,
//    console error or page error comes up while the worker loads and lays out.
// 2. edge.container: a compound graph whose edge ELK places in a child's coordinates comes back
//    from the browser's worker with the same absolute geometry as from Node's elk.bundled.js
//    (network-layout's `elkAbsolute`), every edge on its two boxes; without the container's
//    offset that edge would be off its boxes.
// 3. Layout time: the overview cap's synthetic landscapes and the event-253 fixture, wall time in
//    the page from call to answer, warm and with a fresh worker; the geometry equals Node's.
// 4. terminateWorker(): a dense layout is stopped mid-way, the worker closes, the page stays
//    responsive, and a fresh ELK lays out again.
//
// Exit code 0 when every check holds, 1 otherwise.
/* global window -- the page's, in the functions page.evaluate runs there */
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

import {
  NETWORK_ELK_OPTIONS,
  NETWORK_OVERVIEW_CAP,
  edgesOffTheirBoxes,
  elkAbsolute,
  elkGraph,
  networkGeometry,
  overviewGraph,
} from '@analyzr/contracts/network-layout';

import { securityHeaders, WEB_UI_CSP } from '../../../../apps/server/src/http/security-headers.ts';
import { ElkThread } from '../../src/network-elk.ts';
import { SYNTHETIC_GATED, fixtureInput, networkOf, syntheticInput } from '../../src/network.ts';

const here = (file) => new URL(file, import.meta.url);
const evalRequire = createRequire(import.meta.url);
const serverRequire = createRequire(here('../../../../apps/server/package.json'));
const webRequire = createRequire(here('../../../../apps/web/package.json'));
const { Hono } = serverRequire('hono');
const { serve } = serverRequire('@hono/node-server');
const { chromium } = webRequire('@playwright/test');

const failures = [];
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failures.push(what);
};
const ms = (n) => `${n.toFixed(0)} ms`;

// ------------------------------------------------------------------ server

const files = {
  '/assets/page.js': await readFile(here('page.js'), 'utf8'),
  '/assets/elk-api.js': await readFile(evalRequire.resolve('elkjs/lib/elk-api.js'), 'utf8'),
  '/assets/elk-worker.min.js': await readFile(evalRequire.resolve('elkjs/lib/elk-worker.min.js'), 'utf8'),
};
const app = new Hono();
app.use(securityHeaders());
app.get('/', async (c) => c.html(await readFile(here('index.html'), 'utf8')));
for (const [path, body] of Object.entries(files)) {
  app.get(path, (c) => c.body(body, 200, { 'content-type': 'text/javascript; charset=utf-8' }));
}
const server = await new Promise((resolve) => {
  const s = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 }, () => resolve(s));
});
const base = `http://127.0.0.1:${server.address().port}`;

// ------------------------------------------------------------------ graphs

/** A compound graph: ELK gives edge `ab` (declared at the root) in the coordinates of `group`. */
const PROBE = {
  id: 'root',
  layoutOptions: {
    ...NETWORK_ELK_OPTIONS,
    'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
  },
  children: [
    { id: 'c', width: 220, height: 52 },
    {
      id: 'group',
      layoutOptions: { 'elk.padding': '[top=40,left=40,bottom=40,right=40]' },
      children: [
        { id: 'a', width: 220, height: 52 },
        { id: 'b', width: 220, height: 52 },
      ],
    },
  ],
  edges: [
    { id: 'ca', sources: ['c'], targets: ['a'] },
    { id: 'ab', sources: ['a'], targets: ['b'] },
  ],
};

/** The absolute geometry as plain JSON, and each edge as an EdgeLine with its boxes. */
function absolute(result) {
  const abs = elkAbsolute(result);
  const boxes = [...abs.nodes].map(([ref, box]) => ({ ref, ...box }));
  const lines = [...abs.edges].map(([key, e]) => ({ key, from: e.sources[0], to: e.targets[0], points: e.points }));
  return { json: JSON.stringify({ boxes, lines }), boxes, lines };
}

/** Each edge's container in the result, and the edges whose container is not the root. */
function containers(result) {
  const out = [];
  const walk = (node) => {
    for (const e of node.edges ?? []) out.push({ id: e.id, container: e.container ?? node.id });
    for (const child of node.children ?? []) walk(child);
  };
  walk(result);
  return out;
}

const overviewOf = (input) => overviewGraph(networkOf(input));
const timed = [
  ...SYNTHETIC_GATED.flatMap(({ processes, edges }) =>
    [1, 2, 3, 4, 5, 6, 7, 8].map((seed) => ({
      name: `synthetic ${processes}/${edges} seed ${seed}`,
      overview: overviewOf(syntheticInput(processes, edges, seed)),
    })),
  ),
  { name: 'event-253 fixture', overview: overviewOf(await fixtureInput()) },
];
const beyond = [
  { name: 'synthetic 100/175 (beyond the cap)', overview: overviewOf(syntheticInput(100, 175, 1)) },
  { name: 'synthetic 100/300 (beyond the cap)', overview: overviewOf(syntheticInput(100, 300, 1)) },
];
const dense = elkGraph(overviewOf(syntheticInput(32, 400, 1)));

// ------------------------------------------------------------------ browser

const elk = new ElkThread();
const browser = await chromium.launch({ headless: true, chromiumSandbox: true });
const errors = [];
try {
  const page = await browser.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') errors.push(`console ${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`page error: ${err.message}`));
  page.on('worker', (w) => {
    w.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warning') errors.push(`worker console ${m.type()}: ${m.text()}`);
    });
  });
  console.log(`Chromium ${browser.version()}, headless, sandboxed; elkjs ${evalRequire('elkjs/package.json').version}`);

  // 1. CSP on the page and the worker script.
  const response = await page.goto(`${base}/`);
  check(response?.headers()['content-security-policy'] === WEB_UI_CSP, 'the page carries WEB_UI_CSP');
  const worker = await fetch(`${base}/assets/elk-worker.min.js`);
  check(worker.headers.get('content-security-policy') === WEB_UI_CSP, 'the worker script carries WEB_UI_CSP');
  // page.js has set up window.spike once it marks the page ready.
  await page.locator('#status', { hasText: 'ready' }).waitFor({ timeout: 10_000 });

  // 2. edge.container, cold: this layout starts the worker.
  const cold = await page.evaluate((g) => window.spike.layout(g), PROBE);
  const node = await elk.run(PROBE);
  const inBrowser = absolute(cold.result);
  const inNode = absolute(node.result);
  const nested = containers(cold.result).filter((e) => e.container !== 'root');
  check(nested.some((e) => e.id === 'ab' && e.container === 'group'), `edge ab comes in group's coordinates (containers: ${JSON.stringify(containers(cold.result))})`);
  check(inBrowser.json === inNode.json, 'the absolute geometry from the browser equals Node’s');
  check(edgesOffTheirBoxes(inBrowser.lines, inBrowser.boxes).length === 0, 'every edge ends on its two boxes (absolute, through edge.container)');
  const naiveLines = containers(cold.result).map(({ id }) => {
    const raw = [cold.result, ...(cold.result.children ?? [])].flatMap((n) => n.edges ?? []).find((e) => e.id === id);
    const s = raw?.sections?.[0];
    return { key: id, from: raw.sources[0], to: raw.targets[0], points: [s.startPoint, ...(s.bendPoints ?? []), s.endPoint] };
  });
  check(edgesOffTheirBoxes(naiveLines, inBrowser.boxes).includes('ab'), 'without the container’s offset edge ab would be off its boxes (the probe bites)');
  console.log(`     first layout with a cold worker: ${ms(cold.wallMs)}`);

  // 3. Layout time at the cap, warm, and the geometry against Node's.
  const walls = [];
  let same = 0;
  for (const t of timed) {
    const graph = elkGraph(t.overview);
    const answer = await page.evaluate((g) => window.spike.layout(g), graph);
    const reference = await elk.run(graph);
    walls.push(answer.wallMs);
    if (JSON.stringify(networkGeometry(t.overview, answer.result)) === JSON.stringify(networkGeometry(t.overview, reference.result))) same++;
  }
  const sorted = [...walls].sort((a, b) => a - b);
  console.log(
    `     at the cap (${NETWORK_OVERVIEW_CAP.processes} processes, ${NETWORK_OVERVIEW_CAP.edges} edges; ${timed.length} graphs), warm: ` +
      `median ${ms(sorted[Math.floor(sorted.length / 2)])}, max ${ms(sorted.at(-1))}`,
  );
  check(same === timed.length, `the geometry from the browser equals Node’s on ${same} of ${timed.length} graphs`);
  const fresh = [];
  const largest = elkGraph(timed[timed.length - 2].overview);
  for (let i = 0; i < 3; i++) {
    await page.evaluate(() => window.spike.terminate());
    fresh.push((await page.evaluate((g) => window.spike.layout(g), largest)).wallMs);
  }
  console.log(`     at the cap with a fresh worker each time: ${fresh.map(ms).join(', ')}`);
  for (const b of beyond) {
    const answer = await page.evaluate((g) => window.spike.layout(g), elkGraph(b.overview));
    console.log(`     ${b.name}: ${ms(answer.wallMs)}`);
  }

  // 4. terminateWorker() mid-layout, on the worker this layout starts.
  await page.evaluate(() => window.spike.terminate());
  const created = page.waitForEvent('worker');
  await page.evaluate((g) => window.spike.start(g), dense);
  const denseWorker = await created;
  const denseClosed = new Promise((resolve) => denseWorker.once('close', () => resolve(true)));
  await page.waitForTimeout(1500);
  const running = await page.evaluate(() => window.spikeState);
  check(running === 'running' && page.workers().includes(denseWorker), `a dense layout (32 processes, 400 edges) still runs after 1.5 s (state ${running})`);
  const terminatedAt = Date.now();
  await page.evaluate(() => window.spike.terminate());
  const closedInTime = await Promise.race([denseClosed, page.waitForTimeout(5000).then(() => false)]);
  check(closedInTime, `terminateWorker() closes that worker (after ${ms(Date.now() - terminatedAt)})`);
  check(!page.workers().includes(denseWorker), `the page lists that worker no more (${page.workers().length} workers left)`);
  await page.waitForTimeout(1000);
  const asked = Date.now();
  const state = await page.evaluate(() => window.spikeState);
  check(Date.now() - asked < 500, 'the page stays responsive');
  check(state === 'running', `the stopped layout never settles (state ${state}); the map stops waiting on its own`);
  const again = await page.evaluate((g) => window.spike.layout(g), PROBE);
  check(absolute(again.result).json === inNode.json, 'a fresh ELK lays out again after terminateWorker()');

  const violations = await page.evaluate(() => window.spike.violations());
  check(violations.length === 0, `no securitypolicyviolation${violations.length > 0 ? `: ${violations.join('; ')}` : ''}`);
  check(errors.length === 0, `no console or page error${errors.length > 0 ? `: ${errors.join('; ')}` : ''}`);
} catch (err) {
  check(false, `the spike ran through: ${err instanceof Error ? err.message : String(err)}`);
  for (const e of errors) console.log(`     ${e}`);
} finally {
  await browser.close();
  await elk.close();
  server.close();
}
console.log(failures.length === 0 ? 'spike: pass' : `spike: FAIL (${failures.length})`);
process.exitCode = failures.length === 0 ? 0 : 1;
