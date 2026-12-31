// Tests for eval:network (src/network.ts, M5 §6.1): elkjs in its worker thread (determinism, the
// fixture's pinned geometry, the edge.container probe, the time limit and the warm-up of a fresh
// thread, close, a thread's console output kept off the console), the variants' inputs, a gated
// variant above the overview cap, the dev path that leaves holdout-split landscapes out before
// any model, loadLandscapeMeta, and the console of a dev landscape. The holdout's view:
// holdout.test.ts.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

import {
  EDGE_END_TOLERANCE,
  NETWORK_ELK_OPTIONS,
  NETWORK_GEOMETRY_VERSION,
  NETWORK_OVERVIEW_CAP,
  edgesOffTheirBoxes,
  elkAbsolute,
  elkGraph,
  layoutNetwork,
  overviewGraph,
  type ElkNodeLike,
} from '@analyzr/contracts/network-layout';

import { CORPUS_DIR, loadModels } from '../src/corpus.ts';
import { extractLandscapeFacts, loadLandscape, loadLandscapeMeta } from '../src/landscape.ts';
import { ElkThread, LayoutTimeout } from '../src/network-elk.ts';
import {
  GATED_LIMIT_MS,
  consoleLines,
  evaluateNetwork,
  evaluateVariant,
  fixtureInput,
  networkOf,
  rulesInput,
  runNetwork,
  stressInput,
  syntheticInput,
} from '../src/network.ts';

const NAME = 'nordwind-handel';
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let tmp = '';
let elk: ElkThread;

before(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), 'analyzr-network-'));
  elk = new ElkThread(GATED_LIMIT_MS);
});

after(async () => {
  await elk.close();
  await rm(tmp, { recursive: true, force: true });
});

test('loadLandscapeMeta reads landscape.yaml only, where loadLandscape needs expected.yaml', async () => {
  const dir = path.join(tmp, 'meta-only');
  await mkdir(dir);
  await copyFile(path.join(CORPUS_DIR, NAME, 'landscape.yaml'), path.join(dir, 'landscape.yaml'));
  const meta = await loadLandscapeMeta(dir);
  assert.equal(meta.name, NAME);
  assert.equal(meta.split, 'dev');
  await assert.rejects(loadLandscape(dir));
});

test('syntheticInput: seeded, no self loop, no two relations of one (type, from, to)', () => {
  const one = syntheticInput(24, 56, 3);
  assert.deepEqual(syntheticInput(24, 56, 3), one);
  assert.notDeepEqual(syntheticInput(24, 56, 4), one);
  assert.equal(one.relations.length, 56);
  assert.ok(one.relations.every((r) => r.fromRef !== r.toRef));
  assert.equal(new Set(one.relations.map((r) => `${r.type}|${r.fromRef}|${r.toRef}`)).size, 56);
  assert.throws(() => syntheticInput(2, 7, 1), RangeError);
});

test('ELK in its thread: the event-253 fixture twice byte-identical, G1 to G6 hold', async () => {
  const network = networkOf(await fixtureInput());
  const v = await evaluateVariant(elk, 'fixture', network, {
    gated: true,
    limitMs: GATED_LIMIT_MS,
  });
  assert.deepEqual(v.overview, { processes: 32, edges: 56 });
  assert.equal(v.aboveCap, false);
  assert.ok(v.drawing !== null && v.drawing.deterministic && v.drawing.cpuMs.length >= 2);
  assert.deepEqual(
    v.checks.filter((c) => !c.pass).map((c) => c.id),
    [],
  );
  assert.ok(v.pass);
});

test('ELK in its thread: the event-253 fixture’s geometry, pinned with its version', async () => {
  // The web caches a layout by graphKey, the elkjs version and NETWORK_GEOMETRY_VERSION (M5
  // §2.8). When this hash moves and elkjs did not, bump NETWORK_GEOMETRY_VERSION
  // (packages/contracts/src/network-layout.ts) and pin the new hash; after an elkjs update the
  // version may stay, since the cache key holds elkjs's version.
  const geometry = await layoutNetwork(elk, networkOf(await fixtureInput()));
  const hash = createHash('sha256').update(JSON.stringify(geometry)).digest('hex');
  const elkjs = (createRequire(import.meta.url)('elkjs/package.json') as { version: string })
    .version;
  assert.equal(
    `geometry ${NETWORK_GEOMETRY_VERSION}, elkjs ${elkjs}: ${hash}`,
    'geometry 1, elkjs 0.12.2: eac2a44fedbda6426b826e0544e35e2acb1d7ccc3aaff768e594704a58e66b76',
  );
});

test('ELK in its thread: an edge declared at the root comes in its container’s coordinates', async () => {
  const probe: ElkNodeLike = {
    id: 'root',
    layoutOptions: { ...NETWORK_ELK_OPTIONS, 'elk.hierarchyHandling': 'INCLUDE_CHILDREN' },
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
  const { result } = await elk.run(probe);
  assert.equal(result.edges?.find((e) => e.id === 'ab')?.container, 'group');
  const abs = elkAbsolute(result);
  const boxes = [...abs.nodes].map(([ref, box]) => ({ ref, ...box }));
  const lines = [...abs.edges].map(([key, e]) => ({
    key,
    from: e.sources[0] ?? '',
    to: e.targets[0] ?? '',
    points: e.points,
  }));
  assert.deepEqual(edgesOffTheirBoxes(lines, boxes), []);
  // Read without the container's offset, edge ab misses its boxes by far more than G3 allows.
  const group = abs.nodes.get('group');
  assert.ok(group !== undefined && (group.x > EDGE_END_TOLERANCE || group.y > EDGE_END_TOLERANCE));
});

test('ELK in its thread: past its time limit a layout rejects; the next warms a fresh thread', async () => {
  // The dense graph takes tens of seconds of CPU, far past 300 ms whatever the machine's load.
  const limited = new ElkThread(300);
  try {
    const dense = elkGraph(overviewGraph(networkOf(syntheticInput(32, 400, 1))));
    await assert.rejects(limited.run(dense), LayoutTimeout);
    assert.deepEqual([limited.threads, limited.warmUps], [1, 1]);
    // A fresh thread, warmed up first, lays the small one out. Its limit is a generous one of its
    // own: on a busy CI runner even this one once took more than 300 ms.
    const small = overviewGraph(networkOf(syntheticInput(6, 8, 1)));
    const run = await limited.run(elkGraph(small), 60_000);
    assert.equal(run.result.children?.length, small.nodes.length);
    assert.deepEqual([limited.threads, limited.warmUps], [2, 2]);
    await limited.run(elkGraph(small), 60_000);
    assert.deepEqual([limited.threads, limited.warmUps], [2, 2]);
  } finally {
    await limited.close();
  }
});

test('ELK in its thread: close rejects a layout still running', async () => {
  const thread = new ElkThread();
  const dense = elkGraph(overviewGraph(networkOf(syntheticInput(32, 400, 1))));
  const pending = thread.run(dense).then(
    () => 'resolved',
    (err: Error) => err.message,
  );
  await sleep(300);
  await thread.close();
  const outcome = await Promise.race([pending, sleep(5_000).then(() => 'pending')]);
  assert.equal(outcome, 'ELK thread closed');
});

test('ELK in its thread: what the thread prints never reaches the console', async () => {
  // A stand-in for the ELK thread that prints on every channel before it answers.
  const noisy = path.join(tmp, 'noisy-elk-worker.mjs');
  await writeFile(
    noisy,
    [
      "import { parentPort } from 'node:worker_threads';",
      'parentPort.on("message", (request) => {',
      '  console.log("NOISY log");',
      '  console.error("NOISY error");',
      '  process.stdout.write("NOISY raw\\n");',
      '  parentPort.postMessage({ id: request.id, result: request.graph, cpuMs: 0 });',
      '});',
    ].join('\n'),
  );
  const elkModule = fileURLToPath(new URL('../src/network-elk.ts', import.meta.url));
  const script = [
    `import { ElkThread } from ${JSON.stringify(pathToFileURL(elkModule).href)};`,
    `const url = new URL(${JSON.stringify(pathToFileURL(noisy).href)});`,
    'const thread = new ElkThread(Infinity, url);',
    "const run = await thread.run({ id: 'probe' });",
    'await new Promise((resolve) => setTimeout(resolve, 300));',
    'await thread.close();',
    "console.log('answered', run.result.id);",
  ].join('\n');
  // A script file, not `-e`: a worker thread inherits the parent's `--input-type`.
  const main = path.join(tmp, 'noisy-elk-main.mjs');
  await writeFile(main, script);
  const { stdout, stderr } = await promisify(execFile)(process.execPath, [main]);
  assert.equal(stdout, 'answered probe\n');
  assert.equal(stderr, '');
});

test('a gated variant above the overview cap is not laid out: G1 to G5 hold, G6 is counted', async () => {
  const network = networkOf(
    syntheticInput(NETWORK_OVERVIEW_CAP.processes + 12, NETWORK_OVERVIEW_CAP.edges + 20, 1),
  );
  const v = await evaluateVariant(elk, 'synthetic', network, {
    gated: true,
    limitMs: GATED_LIMIT_MS,
  });
  assert.equal(v.aboveCap, true);
  assert.equal(v.drawing, null);
  assert.deepEqual(
    v.checks.filter((c) => c.id !== 'G6').map((c) => [c.id, c.pass]),
    ['G1', 'G2', 'G3', 'G4', 'G5', 'determinism'].map((id) => [id, true]),
  );
  assert.equal(v.focus.desktop.processes, network.nodes.length);
});

test('nordwind-handel: the rule tier passes, the stress variant holds every candidate pair', async () => {
  const { facts } = await extractLandscapeFacts(
    NAME,
    await loadModels(path.join(CORPUS_DIR, NAME)),
  );
  const rules = await evaluateVariant(elk, 'rules', networkOf(rulesInput(facts)), {
    gated: true,
    limitMs: GATED_LIMIT_MS,
  });
  assert.ok(rules.pass, JSON.stringify(rules.checks));
  assert.equal(rules.processes, 32);
  const stress = networkOf(stressInput(facts));
  assert.equal(stress.size.relations, 1806);
  const lines = consoleLines({ name: NAME, split: 'dev', variants: [rules], pass: true });
  assert.equal(lines[0], `${NAME} (dev): pass`);
  assert.match(
    lines[1] ?? '',
    /^ {2}rule tier: 32 processes, \d+ laid out with \d+ live edges; [\d,]+ × [\d,]+ px, fit /,
  );
  assert.ok(lines.some((l) => /^ {4}ok {3}G1 layout CPU time within the budget: \d+ ms/.test(l)));
});

test('--dev leaves a holdout-split landscape out before reading its models', async () => {
  const corpus = path.join(tmp, 'corpus');
  await mkdir(path.join(corpus, NAME), { recursive: true });
  const yaml = await readFile(path.join(CORPUS_DIR, NAME, 'landscape.yaml'), 'utf8');
  // No models at all: reading them would fail the run.
  await writeFile(
    path.join(corpus, NAME, 'landscape.yaml'),
    yaml.replace(/^split: dev$/m, 'split: holdout'),
  );
  const report = await evaluateNetwork([NAME], {
    corpusDir: corpus,
    dev: true,
    syntheticSizes: [],
  });
  assert.deepEqual(report.landscapes, []);
  assert.ok(report.pass);
});

test('runNetwork: a usage error exits 2', async () => {
  const err: string[] = [];
  const io = { stdout: () => undefined, stderr: (t: string) => void err.push(t) };
  assert.equal(await runNetwork(['--nope'], io), 2);
  assert.equal(await runNetwork(['--placement', 'RANDOM'], io), 2);
  assert.match(err.join(''), /usage: pnpm eval:network/);
});
