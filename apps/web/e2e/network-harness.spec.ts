import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { expect, test, type Page } from '@playwright/test';
import react from '@vitejs/plugin-react';
import { createServer, type ViteDevServer } from 'vite';

import type { Area, ViewCheck } from './network-harness/harness';

/**
 * The process network's canvas in Chromium (M5 §6.5, S4): the map's own lazy canvas module with
 * its renderer, CSS and the ELK worker through elk-api, on a Vite-served harness page
 * (`e2e/network-harness`, like `value-chain-import.spec.ts`), so it needs no analyzr server. The
 * data is the event-253 fixture of `@analyzr/relations` (`nordwind-handel` only), projected in
 * Node with S1's `projectNetwork`: the overview and every process's `?focus=` answer.
 *
 * In an area as large as the map page leaves the canvas (beside the 440 px panel from 1024 px,
 * above the collapsed sheet below), the DOM's boxes and lines equal the layout module's output
 * (`layoutNetwork` with a fresh ELK for the overview, `chooseFocusLayout` for a focus view) and
 * pass S2's G2 to G4 at 1440 × 900 and 400 × 860, every box inside the area the fit leaves free.
 * At 400 × 860 the overview fits only below 0.3, so the canvas reports it as not fitting and
 * draws nothing, as `overviewFits` says. The last test prints the overview's layout time in this
 * browser and its fit on the map's real canvas at four window sizes.
 */

const WEB = resolve(import.meta.dirname, '..');
const REPO = resolve(WEB, '../..');
const RELATIONS = pathToFileURL(join(REPO, 'packages/relations/src/index.ts')).href;
const FIXTURE = join(REPO, 'packages/relations/test/fixtures/nordwind-demo-253.json');

/** The map's panel column from 1024 px (`right-[468px]` in `network-page.tsx`). */
const PANEL = 468;
/** The collapsed sheet's handle below 1024 px (`SHEET_HANDLE`, 3.25rem). */
const SHEET = 52;

/** The canvas area the map page leaves at a window of `width` × `height`. */
const areaOf = (width: number, height: number): Area =>
  width >= 1024
    ? { width: width - PANEL, height, viewport: 'desktop' }
    : { width, height: height - SHEET, viewport: 'phone' };

/**
 * The fixture's answers, as the server's use case builds them: S1's `projectNetwork` (overview
 * and focus) and `graphKey` as the SHA-256 of `networkLayoutInput`. Run by Node itself, which
 * loads the workspace's TypeScript as eval-tools does.
 */
const PROJECT = `
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
const { projectNetwork, networkGraph, networkLayoutInput } = await import(${JSON.stringify(RELATIONS)});
const input = JSON.parse(readFileSync(${JSON.stringify(FIXTURE)}, 'utf8'));
const graphKey = createHash('sha256').update(networkLayoutInput(networkGraph(input))).digest('hex');
const wire = (body) => ({ projectId: 'prj_harness', seq: input.seq, graphKey, ...body });
const overview = wire(projectNetwork(input));
const focus = {};
for (const n of overview.nodes) focus[n.ref] = wire(projectNetwork(input, { focus: n.ref }));
process.stdout.write(JSON.stringify({ overview, focus }));
`;

interface Data {
  overview: { nodes: { ref: string; name: string }[]; edges: unknown[] };
  focus: Record<string, unknown>;
}

let server: ViteDevServer;
let url = '';
let cacheDir = '';
let data: Data;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  test.setTimeout(120_000);
  data = JSON.parse(
    execFileSync(process.execPath, ['--input-type=module', '-e', PROJECT], {
      cwd: REPO,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    }),
  ) as Data;
  expect(data.overview.nodes).toHaveLength(32);
  expect(data.overview.edges).toHaveLength(56);
  cacheDir = mkdtempSync(join(tmpdir(), 'analyzr-net-harness-'));
  server = await createServer({
    root: join(WEB, 'e2e/network-harness'),
    configFile: false,
    cacheDir,
    logLevel: 'warn',
    clearScreen: false,
    plugins: [react()],
    resolve: { alias: { '@': join(WEB, 'src') } },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  url = server.resolvedUrls?.local[0] ?? '';
  expect(url).not.toBe('');
});

test.afterAll(async () => {
  await server?.close();
  if (cacheDir) rmSync(cacheDir, { recursive: true, force: true });
});

const errors: string[] = [];

async function open(page: Page, width: number, height: number): Promise<void> {
  errors.length = 0;
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') errors.push(message.text());
  });
  await page.setViewportSize({ width, height });
  await page.goto(url);
  await page.waitForFunction(() => window.netHarness?.ready === true, undefined, {
    timeout: 60_000,
  });
  await page.evaluate((d) => window.netHarness.load(d as never), data);
}

/** The DOM equals the module's drawing and passes G2 to G4, nothing outside the free area. */
function expectSame(check: ViewCheck, what: string): void {
  expect(check.failed, what).toBeNull();
  expect(check.drawn, what).toEqual({ nodes: check.expected.nodes, edges: check.expected.edges });
  expect(check.boxMismatches, `${what}: boxes`).toEqual([]);
  expect(check.lineMismatches, `${what}: lines`).toEqual([]);
  expect(check.maxDelta, what).toBeLessThanOrEqual(0.05);
  expect(check.overlaps, `${what}: G2`).toEqual([]);
  expect(check.offBoxes, `${what}: G3`).toEqual([]);
  expect(check.throughForeign, `${what}: G4`).toEqual([]);
  expect(check.outside, `${what}: boxes outside the free area`).toBe(0);
}

for (const [width, height] of [
  [1440, 900],
  [400, 860],
] as const) {
  const area = areaOf(width, height);

  test(`${width} × ${height}: the overview as the layout module lays it out, or not drawn below 0.3`, async ({
    page,
  }) => {
    await open(page, width, height);
    const check = await page.evaluate((a) => window.netHarness.overview(a), area);
    expect(check.laidOut?.kind).toBe('overview');
    expect(check.expected).toMatchObject({ nodes: 32, edges: 56 });
    // the canvas decides „too wide“ as S2's `overviewFits` on its free area does
    expect(check.laidOut?.fits).toBe(check.fitsByModule);
    console.log(
      `${width} × ${height}: overview ${check.expected.width} × ${check.expected.height} px, ` +
        `fit ${check.laidOut?.scale.toFixed(3)}, ${check.laidOut?.fits ? `drawn at ${check.scale?.toFixed(3)}` : 'not drawn'}, ` +
        `largest difference ${check.maxDelta.toFixed(4)} px`,
    );
    if (area.viewport === 'desktop') {
      expect(check.laidOut?.fits).toBe(true);
      expectSame(check, 'overview');
    } else {
      expect(check.laidOut?.fits).toBe(false);
      expect(check.drawn).toEqual({ nodes: 0, edges: 0 });
    }
    expect(errors).toEqual([]);
  });

  test(`${width} × ${height}: every focus view as the layout module places it, G2 to G4`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await open(page, width, height);
    const rules: Record<string, number> = {};
    let maxDelta = 0;
    for (const node of data.overview.nodes) {
      const check = await page.evaluate(([ref, a]) => window.netHarness.focus(ref, a), [
        node.ref,
        area,
      ] as const);
      expect(check.laidOut?.kind, node.name).toBe('focus');
      expect(check.rule, node.name).not.toContain('≠');
      expectSame(check, `focus „${node.name}“`);
      rules[check.rule ?? '–'] = (rules[check.rule ?? '–'] ?? 0) + 1;
      maxDelta = Math.max(maxDelta, check.maxDelta);
    }
    console.log(
      `${width} × ${height}: 32 focus views, ${JSON.stringify(rules)}, largest difference ${maxDelta.toFixed(4)} px`,
    );
    if (area.viewport === 'phone') expect(rules).toEqual({ 'stacked-capped': 32 });
    expect(errors).toEqual([]);
  });
}

test('the overview’s layout time in Chromium and its fit on the map’s canvas (printed)', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await open(page, 1440, 900);
  const runs = 9;
  const t = await page.evaluate((n) => window.netHarness.timing(n), runs);
  const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
  console.log(
    `layout of the overview (32 / 56), ${runs} runs: a new worker each median ${median(t.cold).toFixed(1)} ms ` +
      `(${Math.min(...t.cold).toFixed(1)} to ${Math.max(...t.cold).toFixed(1)}), one warm worker median ` +
      `${median(t.warm).toFixed(1)} ms (${Math.min(...t.warm).toFixed(1)} to ${Math.max(...t.warm).toFixed(1)})`,
  );
  // far within the page's budget (NETWORK_LAYOUT_BUDGET_MS, 10 s)
  expect(Math.max(...t.cold)).toBeLessThan(10_000);
  for (const [width, height] of [
    [1440, 900],
    [1280, 800],
    [1024, 768],
    [390, 844],
  ] as const) {
    const fit = await page.evaluate((a) => window.netHarness.fitOn(a), areaOf(width, height));
    console.log(
      `fit of the overview on the map's canvas at ${width} × ${height}: ${fit.scale.toFixed(3)} (${fit.fits ? 'drawn' : 'too wide: the card'})`,
    );
  }
  expect(errors).toEqual([]);
});
