import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type Page,
  type Route,
} from '@playwright/test';

import { DEMO_SKIP, probeServer } from './server-mode';

/**
 * „Bereich“ on the process network map (M5 §4.5, decision 57) against a running server with the
 * built UI, on the project of `network.spec.ts` (`nordwind-handel` with its chain, worked by the
 * simulation agent; ANALYZR_E2E_NETWORK names another key). It reads and never writes.
 *
 * As the server answers it: „Bereich“ lists the folders of the models' „Kurznamen“ as an oracle
 * over the REST answer counts them; each folder draws its processes and their direct neighbours,
 * the neighbours at 0.65 with their names at 11 px or more and their open ends, every line that
 * touches the area and no other; its counts and „Liste“; „Zurück“ to the whole network, which stands where it stood; a
 * step under an area; a process on and off the area's drawing and the ways back; in windows as low
 * as a phone on its side, where the open sheet takes the drawing's room, „Bereich“ within reach.
 *
 * Then a landscape too big to draw, without a chain: the same answer copied four times under
 * `werk-01/` to `werk-04/`, its copies linked in a ring, in place of the server's (which takes
 * no request of its own from „Bereich“). At 1440 × 900, 1280 × 800 and 390 × 844: the card that
 * leads to „Bereich“, a site and a department drawn, „nur die Verbindungen innerhalb“ past the
 * cap, what is not drawn named, every screen within UX9's 60 controls and without a sideways
 * scroll; at 800 × 900 the card's dropdown by keyboard. ANALYZR_SCREENSHOTS_DIR=<dir> saves `areas-*.png` there. Skips itself when no server
 * answers, on the demo and without the project.
 */

const PROJECT = process.env['ANALYZR_E2E_NETWORK'] ?? 'nordwind-handel';
const SHOTS = process.env['ANALYZR_SCREENSHOTS_DIR'];
const MAP = `/projects/${PROJECT}/network`;
const API = `/api/v1/projects/${PROJECT}`;
/** `NETWORK_OVERVIEW_CAP`. */
const CAP = { processes: 48, edges: 60 };
/** `--cd-schwarz`, as the browser computes it. */
const SCHWARZ = 'rgb(29, 29, 29)';

interface Node {
  ref: string;
  name: string;
  model: { key: string };
  connected: boolean;
  openEnds: { total: number };
}
interface Edge {
  key: string;
  type: string;
  from: string;
  to: string;
  live: boolean;
}
interface Network {
  graphKey: string;
  nodes: Node[];
  edges: Edge[];
  size: { processes: number; edges: number; relations: number; flows: number };
}

let owner: APIRequestContext;
let net: Network;

const number = (n: number) => n.toLocaleString('de-DE');
const plural = (n: number, one: string, many: string) => `${number(n)} ${n === 1 ? one : many}`;
const processes = (n: number) => plural(n, 'Prozess', 'Prozesse');

/** The processes of every folder level, `(folder, processes)`. */
function foldersOf(of: Network): Map<string, number> {
  const count = new Map<string, number>();
  for (const { model } of of.nodes) {
    const parts = model.key.split('/').slice(0, -1);
    parts.forEach((_, i) => {
      const folder = parts.slice(0, i + 1).join('/');
      count.set(folder, (count.get(folder) ?? 0) + 1);
    });
  }
  return count;
}

/** What the map should show under `folder`: its processes, the lines touching it, the neighbours. */
function areaOf(of: Network, folder: string) {
  const inside = new Set(
    of.nodes.filter((n) => n.model.key.startsWith(`${folder}/`)).map((n) => n.ref),
  );
  const touching = of.edges.filter((e) => e.live && (inside.has(e.from) || inside.has(e.to)));
  const within = touching.filter((e) => inside.has(e.from) && inside.has(e.to));
  const drawn = new Set(touching.flatMap((e) => [e.from, e.to]));
  const past = drawn.size > CAP.processes || touching.length > CAP.edges;
  const lines = past ? within : touching;
  return {
    inside,
    touching,
    /** Only the lines inside fit the cap. */
    past,
    lines,
    boxes: new Set(lines.flatMap((e) => [e.from, e.to])),
  };
}

const canvas = (page: Page) => page.locator('[data-testid=network-canvas][data-drawn=true]');
const select = (page: Page) => page.getByRole('combobox', { name: 'Bereich' });
const note = (page: Page) => page.getByTestId('network-area-note');
const counts = (page: Page) => page.getByTestId('network-counts');

/** The drawing: the boxes with their names, opacity and text size, and the lines, on screen. */
const see = (page: Page) =>
  page.evaluate(() => {
    const elements = (prefix: string) =>
      [
        ...document.querySelectorAll<SVGGElement>(
          `.analyzr-net .djs-element[data-element-id^="${prefix}"]`,
        ),
      ].filter((g) => getComputedStyle(g).display !== 'none');
    return {
      zoom:
        document.querySelector<SVGGraphicsElement>('.analyzr-net svg .viewport')?.getCTM()?.a ?? 0,
      boxes: elements('node-').map((g) => {
        const name = [...g.querySelectorAll<SVGTextElement>('text')].find(
          (t) => getComputedStyle(t).display !== 'none' && (t.textContent ?? '') !== '',
        );
        const px = name ? parseFloat(getComputedStyle(name).fontSize) : 0;
        return {
          name: [...g.querySelectorAll('.analyzr-net-name tspan')]
            .map((t) => t.textContent ?? '')
            .join(' '),
          at: g.getAttribute('transform'),
          opacity: Number(getComputedStyle(g).opacity),
          px: px * (name?.getScreenCTM()?.a ?? 0),
        };
      }),
      lines: elements('edge-').map((g) => Number(getComputedStyle(g).opacity)),
      openEnds: [...document.querySelectorAll('.analyzr-net-tag, .analyzr-net-badge')].map(
        (el) => ({
          text: el.textContent ?? '',
          colour: getComputedStyle(el).color,
        }),
      ),
    };
  });
type Seen = Awaited<ReturnType<typeof see>>;

/** The boxes are `refs`, by name one to one (cut with „…“ where two lines do not hold it). */
function expectBoxes(of: Network, boxes: Seen['boxes'], refs: ReadonlySet<string>, at: string) {
  const left = boxes.map((b) => b.name);
  for (const { name } of of.nodes.filter((n) => refs.has(n.ref))) {
    const full = name.trim().split(/\s+/).join(' ');
    const i = left.findIndex(
      (shown) => shown === full || (shown.endsWith('…') && full.startsWith(shown.slice(0, -1))),
    );
    expect(i, `${at}: „${full}“ drawn`).toBeGreaterThanOrEqual(0);
    left.splice(i, 1);
  }
  expect(left, `${at}: no other box`).toEqual([]);
}

/** The area's drawing as the oracle has it: its processes lit, the neighbours readable, no text small. */
async function expectArea(page: Page, of: Network, folder: string): Promise<Seen> {
  const area = areaOf(of, folder);
  await expect(canvas(page)).toBeVisible({ timeout: 30_000 });
  await expect(canvas(page)).toHaveAttribute('data-area', '');
  await expect.poll(async () => (await see(page)).boxes.length).toBe(area.boxes.size);
  const seen = await see(page);
  expect(seen.lines, `${folder}: lines`).toHaveLength(area.lines.length);
  const lit = seen.boxes.filter((b) => b.opacity === 1);
  const pale = seen.boxes.filter((b) => b.opacity !== 1);
  const refs = (inside: boolean) =>
    new Set([...area.boxes].filter((ref) => area.inside.has(ref) === inside));
  expectBoxes(of, lit, refs(true), `${folder}, lit`);
  expectBoxes(of, pale, refs(false), `${folder}, pale`);
  expect([...new Set(pale.map((b) => b.opacity))], `${folder}: the neighbours`).toEqual(
    pale.length > 0 ? [0.65] : [],
  );
  // a neighbour's open ends show too, or it would read as having none
  const open = (inside: boolean) =>
    of.nodes
      .filter((n) => refs(inside).has(n.ref) && n.openEnds.total > 0)
      .map((n) => `${n.openEnds.total} offen`)
      .sort();
  const shown = (dark: boolean) =>
    seen.openEnds
      .filter((o) => (o.colour === SCHWARZ) === dark)
      .map((o) => o.text)
      .sort();
  expect([shown(true), shown(false)], `${folder}: open ends`).toEqual([open(true), open(false)]);
  // every line touches the area, so none is pale
  expect(new Set(seen.lines), `${folder}: every line lit`).toEqual(new Set([1]));
  expect(seen.zoom, `${folder}: names at the fit (decision 47)`).toBeGreaterThanOrEqual(0.3);
  expect(Math.min(...seen.boxes.map((b) => b.px)), `${folder}: names`).toBeGreaterThan(10.99);
  const missing = of.nodes.filter(
    (n) => area.inside.has(n.ref) && n.connected && !area.boxes.has(n.ref),
  ).length;
  await expect(note(page)).toHaveText(
    [
      ...(area.past
        ? [
            'Gezeichnet sind nur die Verbindungen innerhalb des Bereichs; mit allen wäre die Zeichnung zu groß.',
            ...(missing > 0
              ? [
                  `${processes(missing)} nur mit Verbindungen nach außen ${missing === 1 ? 'fehlt' : 'fehlen'}.`,
                ]
              : []),
            '„Liste“ zeigt alle.',
          ]
        : []),
      ...(pale.length > 0 ? [`Blass: ${processes(pale.length)} außerhalb, direkt verbunden.`] : []),
    ].join(' '),
  );
  await expect(counts(page)).toHaveText(
    `${processes(area.inside.size)}, ${plural(area.touching.length, 'Verbindung', 'Verbindungen')}`,
  );
  return seen;
}

/** UX9's controls (as `ui-load.spec.ts` counts them) and no sideways scroll. */
async function expectLight(page: Page, screen: string): Promise<void> {
  const m = await page.evaluate(() => ({
    controls: [
      ...document.querySelectorAll(
        'button, a[href], input, select, textarea, [role=tab], [role=menuitem], [role=radio], [role=checkbox], [role=switch]',
      ),
    ].filter((el) => el.getClientRects().length > 0 && !el.closest('[inert], [aria-hidden=true]'))
      .length,
    sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  }));
  expect(m.controls, `${screen}: controls`).toBeLessThanOrEqual(60);
  expect(m.sideways, `${screen}: no sideways scroll`).toBeLessThanOrEqual(0);
}

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `areas-${name}.png`), animations: 'disabled' });
}

test.describe.configure({ mode: 'serial' });

const violations: string[] = [];
/** The map's requests and the writes of every page of a test. */
let asked: string[] = [];
function watch(page: Page): void {
  page.on('console', (message) => {
    if (message.type() === 'error' && /Content Security Policy|CSP violation/i.test(message.text()))
      violations.push(message.text());
  });
  page.on('pageerror', (error) => violations.push(`page error: ${error.message}`));
  page.on('request', (request) => {
    const { pathname, search } = new URL(request.url());
    if (pathname === `${API}/network`) asked.push(search);
    if (request.method() !== 'GET' && pathname !== '/api/v1/session')
      violations.push(`write: ${request.method()} ${pathname}`);
  });
}
test.beforeEach(({ page }) => {
  violations.length = 0;
  asked = [];
  watch(page);
});
test.afterEach(() => {
  expect(violations).toEqual([]);
});

test.beforeAll(async ({ playwright, baseURL }) => {
  owner = await playwright.request.newContext({ baseURL: baseURL ?? 'http://127.0.0.1:7400' });
  const mode = await probeServer(owner);
  test.skip(mode === 'down', 'no analyzr server at ANALYZR_E2E_URL; start one to run the map');
  test.skip(mode === 'demo', DEMO_SKIP);
  expect((await owner.post('/api/v1/session', { data: { client: 'analyzr-web' } })).ok()).toBe(
    true,
  );
  const response = await owner.get(`${API}/network`);
  test.skip(
    response.status() === 404,
    `no project ${PROJECT}: seed it (analyzr seed nordwind-handel --value-chains --issue-tokens, then the simulation agent)`,
  );
  expect(response.ok()).toBe(true);
  net = (await response.json()) as Network;
});

test.afterAll(async () => {
  await owner?.dispose();
});

// ------------------------------------------------------------------ as the server answers it

test('every folder at 1440 × 900: its processes, their neighbours pale and readable, its counts', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto(MAP);
  await expect(canvas(page)).toBeVisible({ timeout: 30_000 });
  const whole = await see(page);
  expect(new Set(whole.boxes.map((b) => b.opacity))).toEqual(new Set([1]));
  await expect(canvas(page)).not.toHaveAttribute('data-area');
  await expect(note(page)).toHaveCount(0);
  const wholeCounts = await counts(page).textContent();

  // every level that divides what lies above it, a folder before its subfolders
  const folders = foldersOf(net);
  const offered = [...folders].filter(
    ([id, n]) => n !== (folders.get(id.slice(0, id.lastIndexOf('/'))) ?? net.nodes.length),
  );
  const options = await select(page).locator('option').allTextContents();
  expect(options[0]).toBe('Alle Bereiche');
  expect([...options].slice(1).sort()).toEqual(offered.map(([id, n]) => `${id}/ (${n})`).sort());
  const at = (id: string) => options.findIndex((o) => o.startsWith(`${id}/ (`));
  for (const [id] of offered)
    if (id.includes('/')) expect(at(id)).toBeGreaterThan(at(id.slice(0, id.lastIndexOf('/'))));

  const drawable = offered.filter(([id]) => areaOf(net, id).boxes.size > 0);
  expect(drawable.length).toBeGreaterThan(5);
  for (const [id, n] of drawable) {
    await select(page).selectOption(id);
    await expect(page).toHaveURL(new RegExp(`area=${encodeURIComponent(id)}$`));
    const seen = await expectArea(page, net, id);
    console.log(
      `„Bereich“ ${id}/ (${n}): ${seen.boxes.length} boxes, ${seen.lines.length} lines, zoom ${seen.zoom.toFixed(2)}`,
    );
  }
  await shot(page, '1440-nordwind');
  await expectLight(page, 'Prozessnetz › Bereich');

  // „Zurück“: the whole network, laid out as before; no folder took a request of its own
  await page.goBack();
  await expect(select(page)).toHaveValue('');
  await expect(counts(page)).toHaveText(wholeCounts!);
  await expect.poll(async () => (await see(page)).boxes.length).toBe(whole.boxes.length);
  expect((await see(page)).boxes).toEqual(whole.boxes);
  expect(asked).toEqual(['']);
});

test('„Liste“ under an area: every connection that touches it, and a reload keeps the area', async ({
  page,
}) => {
  const [folder] = [...foldersOf(net)].sort((a, b) => b[1] - a[1])[0]!;
  const area = areaOf(net, folder);
  await page.goto(`${MAP}?view=list&area=${encodeURIComponent(folder)}`);
  const rows = page.getByTestId('network-row');
  await expect(rows).toHaveCount(Math.min(40, area.touching.length));
  await expect(counts(page)).toHaveText(
    `${processes(area.inside.size)}, ${plural(area.touching.length, 'Verbindung', 'Verbindungen')}`,
  );
  await expect(note(page)).toHaveCount(0);
  await expectLight(page, 'Netz › Liste › Bereich');
  await page.reload();
  await expect(select(page)).toHaveValue(folder);
  await expect(rows).toHaveCount(Math.min(40, area.touching.length));
});

test('a step under an area: the step’s processes on its drawing lit, „Schritt“ and „Bereich“ say the rest', async ({
  page,
}) => {
  const response = await owner.get(`${API}/value-chains/main`);
  test.skip(!response.ok(), `${PROJECT} has no chain: seed it with --value-chains`);
  const chain = (await response.json()) as {
    steps: { elementId: string; parentId: string | null; live?: boolean }[];
    placements: { elementId: string; process: string; status: string; stepLive?: boolean }[];
  };
  const known = new Set(net.nodes.map((n) => n.ref));
  /** A step's processes on the map, its sub-steps' included. */
  const onStep = (id: string): Set<string> => {
    const ids = new Set([id]);
    for (let size = 0; size !== ids.size;) {
      size = ids.size;
      for (const s of chain.steps)
        if (s.parentId !== null && ids.has(s.parentId)) ids.add(s.elementId);
    }
    return new Set(
      chain.placements
        .filter((p) => ids.has(p.elementId) && ['accepted', 'proposed', 'held'].includes(p.status))
        .map((p) => p.process)
        .filter((ref) => known.has(ref)),
    );
  };
  const drawnBy = (folder: string, step: string) =>
    [...onStep(step)].filter((ref) => areaOf(net, folder).boxes.has(ref)).length;
  const steps = chain.steps.filter((s) => s.parentId === null).map((s) => s.elementId);
  const pairs = [...foldersOf(net).keys()]
    .filter((folder) => areaOf(net, folder).boxes.size > 0)
    .flatMap((folder) => steps.map((s) => ({ folder, step: s, of: onStep(s).size })))
    .map((p) => ({ ...p, on: drawnBy(p.folder, p.step) }));
  const some = pairs.find((p) => p.on > 1 && p.on < p.of);
  const none = pairs.find((p) => p.on === 0 && p.of > 0);
  expect(some, 'an area with a part of a step').toBeDefined();
  expect(none, 'an area without a process of a step').toBeDefined();
  const url = (p: { folder: string; step: string }) =>
    `${MAP}?${new URLSearchParams({ area: p.folder, step: p.step })}`;

  await page.goto(url(some!));
  await expect(page.getByTestId('network-step')).toContainText('Blass ist');
  await expect(note(page)).toHaveText(
    `${some!.on} von ${some!.of} Prozessen des Schritts stehen in dieser Zeichnung.`,
  );
  await expect(canvas(page)).toBeVisible({ timeout: 30_000 });
  await expect(canvas(page)).not.toHaveAttribute('data-area');
  const seen = await see(page);
  expect(seen.boxes.filter((b) => b.opacity === 1)).toHaveLength(some!.on);
  expect(seen.boxes.filter((b) => b.opacity === 0.25)).toHaveLength(
    areaOf(net, some!.folder).boxes.size - some!.on,
  );
  await shot(page, '1440-area-step');

  await page.goto(url(none!));
  await expect(note(page)).toContainText('Kein Prozess des Schritts steht in dieser Zeichnung.');
  await expect(page.getByTestId('network-step')).not.toContainText('Blass ist');
  await expect(canvas(page)).toHaveAttribute('data-area', '');
  const lit = (await see(page)).boxes.filter((b) => b.opacity === 1);
  const area = areaOf(net, none!.folder);
  expectBoxes(net, lit, new Set([...area.boxes].filter((r) => area.inside.has(r))), 'the area lit');
  await expect(page.getByRole('button', { name: 'Schritt einpassen' })).toBeDisabled();
});

test('a process on the area’s drawing and one off it: selected in place, its „Umfeld“, the ways back', async ({
  page,
}) => {
  // an area whose drawing has a neighbour with a line it lacks, and a process it does not hold
  const folder = [...foldersOf(net).keys()].find((id) => {
    const { inside, boxes, past } = areaOf(net, id);
    return !past && [...boxes].some((ref) => !inside.has(ref) && lacks(id, ref));
  })!;
  function lacks(id: string, ref: string): boolean {
    const lines = new Set(areaOf(net, id).lines.map((e) => e.key));
    return net.edges.some((e) => e.live && (e.from === ref || e.to === ref) && !lines.has(e.key));
  }
  const { inside, boxes } = areaOf(net, folder);
  const node = (ref: string) => net.nodes.find((n) => n.ref === ref)!;
  const neighbour = node([...boxes].find((ref) => !inside.has(ref) && lacks(folder, ref))!);
  const off = net.nodes.find(
    (n) =>
      n.connected &&
      !boxes.has(n.ref) &&
      !inside.has(n.ref) &&
      net.nodes.filter((o) => o.name === n.name).length === 1,
  )!;
  const lack = page.getByTestId('network-area-lack');

  await page.goto(`${MAP}?${new URLSearchParams({ area: folder, process: neighbour.ref })}`);
  await expect(canvas(page)).toHaveAttribute('data-view', 'overview');
  await expect(lack).toHaveText('Nicht jede Verbindung steht in der Zeichnung des Bereichs.');
  await shot(page, '1440-process');
  await page.getByTestId('network-focus').click();
  await expect(canvas(page)).toHaveAttribute('data-view', 'focus');
  await expect(lack).toHaveCount(0);
  await page.getByRole('button', { name: 'Zum Bereich' }).click();
  await expect(canvas(page)).toHaveAttribute('data-view', 'overview');
  await page.getByRole('button', { name: /Zur Übersicht/ }).click();

  // found by the search, which is over the whole network
  await page.getByTestId('network-search').fill(off.name);
  await page.getByTestId('network-search').press('Enter');
  await expect(page.getByTestId('network-process-name')).toHaveText(off.name);
  await expect(canvas(page)).toHaveAttribute('data-view', 'focus');
  await expect(lack).toHaveText(
    'Der Prozess steht nicht in der Zeichnung des Bereichs; du siehst sein Umfeld.',
  );
  expect(new URL(page.url()).searchParams.has('focus')).toBe(false);
  await shot(page, '1440-process-off');
  await page.getByRole('button', { name: /Zur Übersicht/ }).click();
  await expect(canvas(page)).toHaveAttribute('data-view', 'overview');
  await expect(select(page)).toHaveValue(folder);
});

/** Whether a click in the middle of „Bereich“ would reach it, and in which place it stands. */
const reach = (page: Page) =>
  select(page).evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return `${el.closest('aside') ? 'panel' : 'card'}, ${hit === el ? 'in reach' : 'covered'}`;
  });

for (const [width, height, screen] of [
  [960, 520, 'a laptop at 150 % zoom'],
  [844, 390, 'a phone on its side'],
] as const)
  test(`${width} × ${height}, ${screen}: „Bereich“ stays within reach in the open sheet`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    const drawable = [...foldersOf(net)]
      .filter(([id]) => !id.includes('/') && areaOf(net, id).boxes.size > 1)
      .sort((a, b) => b[1] - a[1])
      .map(([id]) => id);
    const [large, other] = [drawable[0]!, drawable[1]!];
    await page.goto(`${MAP}?view=net&area=${encodeURIComponent(large)}`);
    await expect(canvas(page)).toHaveAttribute('data-area', '', { timeout: 30_000 });
    const handle = page.getByTestId('panel-handle');
    const card = page.getByTestId('network-too-big');
    await handle.click();
    // the sheet leaves the drawing no room, and says that rather than „zu groß“
    await expect(card).toContainText('Hier ist gerade kein Platz für die Zeichnung.');
    await expect.poll(() => reach(page)).toBe('panel, in reach');
    await expect(page.getByRole('searchbox', { name: 'Prozess suchen' })).toHaveCount(1);
    await shot(page, `${width}-low-sheet`);
    await select(page).selectOption(other);
    await expect(page).toHaveURL(new RegExp(`area=${encodeURIComponent(other)}$`));
    await expect.poll(() => reach(page)).toBe('panel, in reach');
    // closed, the area chosen there is drawn
    await page.keyboard.press('Escape');
    await expect(handle).toHaveAttribute('aria-expanded', 'false');
    await expect(canvas(page)).toHaveAttribute('data-area', '');
    await expect(card).toHaveCount(0);
    expect((await see(page)).boxes).toHaveLength(areaOf(net, other).boxes.size);
    await handle.click();
    await select(page).selectOption('');
    await expect(page).toHaveURL(/view=net$/);
    await expect.poll(() => reach(page)).toBe('panel, in reach');
  });

// ------------------------------------------------------------------ too big to draw, no chain

/**
 * The server's answer four times, under `werk-01/` to `werk-04/`: refs, „Kurznamen“ and the edges'
 * keys renamed, each site's most connected process linked to the next site's.
 */
function landscape(): Network {
  const sites = ['werk-01', 'werk-02', 'werk-03', 'werk-04'];
  const busiest = net.nodes.reduce((a, b) => {
    const degree = (n: Node) => net.edges.filter((e) => e.from === n.ref || e.to === n.ref).length;
    return degree(b) > degree(a) ? b : a;
  });
  const template = net.edges.find((e) => e.type === 'message' && e.live)!;
  const edge = (e: Edge, from: string, to: string): Edge => ({
    ...e,
    from,
    to,
    key: `${e.type}|${from}|${to}`,
  });
  const nodes = sites.flatMap((site) =>
    net.nodes.map((n) => ({
      ...n,
      ref: `${site}/${n.ref}`,
      model: { ...n.model, key: `${site}/${n.model.key}` },
    })),
  );
  const edges = [
    ...sites.flatMap((site) =>
      net.edges.map((e) => edge(e, `${site}/${e.from}`, `${site}/${e.to}`)),
    ),
    ...sites.map((site, i) =>
      edge(template, `${site}/${busiest.ref}`, `${sites[(i + 1) % sites.length]!}/${busiest.ref}`),
    ),
  ];
  return {
    ...net,
    graphKey: `${'0'.repeat(63)}4`,
    nodes,
    edges,
    size: { ...net.size, processes: nodes.length, edges: edges.length },
  };
}

/** Answers the map's requests with `large` (`?focus=` as the server cuts it) and no chain. */
async function stub(page: Page, large: Network): Promise<void> {
  const json = (route: Route, body: unknown, status = 200) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route(
    (url) => url.pathname === `${API}/network`,
    (route) => {
      const focus = new URL(route.request().url()).searchParams.get('focus');
      if (focus === null) return json(route, large);
      const edges = large.edges.filter((e) => e.from === focus || e.to === focus);
      const refs = new Set([focus, ...edges.flatMap((e) => [e.from, e.to])]);
      return json(route, {
        ...large,
        nodes: large.nodes.filter((n) => refs.has(n.ref)),
        edges,
        focus: { process: focus },
      });
    },
  );
  await page.route(
    (url) => url.pathname === `${API}/value-chains/main`,
    (route) => json(route, { title: 'Not Found', status: 404, code: 'not-found' }, 404),
  );
}

for (const [width, height] of [
  [1440, 900],
  [1280, 800],
] as const)
  test(`a landscape too big to draw at ${width} × ${height}: „Bereich“ draws a site and its departments`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const large = landscape();
    await stub(page, large);
    await page.setViewportSize({ width, height });
    await page.goto(MAP);
    const card = page.getByTestId('network-too-big');
    await expect(card).toHaveText(
      'Das Netz ist zu groß für die Gesamtansicht. Wähl einen Bereich oder such einen Prozess, dann zeigen wir sein Umfeld.',
    );
    await expect(select(page)).toHaveCount(1);
    await expect(page.getByTestId('network-step')).toHaveCount(0);
    await expectLight(page, 'zu groß');
    await shot(page, `${width}-large-card`);

    const site = areaOf(large, 'werk-01');
    await select(page).selectOption('werk-01');
    await expectArea(page, large, 'werk-01');
    expect(site.past, 'a site fits with its neighbours').toBe(false);
    await shot(page, `${width}-large-site`);
    await expectLight(page, 'Bereich › Werk');

    // the largest department of the site
    const [department] = [...foldersOf(large)]
      .filter(([id]) => id.startsWith('werk-02/'))
      .sort((a, b) => b[1] - a[1])[0]!;
    await select(page).selectOption(department);
    await expectArea(page, large, department);
    await shot(page, `${width}-large-department`);
    // from one area to another „Zurück“ leads past both, to the card
    await page.goBack();
    await expect(card).toBeVisible();
    await page.goForward();
    await expect(select(page)).toHaveValue(department);
    expect(asked).toEqual(['']);

    // „Liste“: a full page beside the panel
    await page.goto(`${MAP}?view=list&area=werk-01`);
    await expect(page.getByTestId('network-row')).toHaveCount(40);
    await page.getByTestId('network-search').fill('e');
    await expect(page.getByTestId('network-hits').getByRole('button')).toHaveCount(5);
    await expectLight(page, 'Netz › Liste › Bereich › Suche');
  });

test('past the cap only the connections inside are drawn, and the note names what is missing', async ({
  page,
}) => {
  // seven more lines from the next site, and one process of the first with that line only
  const large = landscape();
  const template = large.edges[0]!;
  const ref = (site: string, i: number) =>
    large.nodes.filter((n) => n.model.key.startsWith(`${site}/`))[i]!.ref;
  const lone: Node = {
    ...large.nodes[0]!,
    ref: 'werk-01/aussen/meldung#P',
    name: 'Meldung nach außen',
    model: { ...large.nodes[0]!.model, key: 'werk-01/aussen/meldung' },
    connected: true,
  };
  const line = (from: string, to: string): Edge => ({
    ...template,
    type: 'message',
    live: true,
    from,
    to,
    key: `message|${from}|${to}`,
  });
  const crowded: Network = {
    ...large,
    graphKey: `${'0'.repeat(63)}5`,
    nodes: [...large.nodes, lone],
    edges: [
      ...large.edges,
      ...Array.from({ length: 16 }, (_, i) => line(ref('werk-01', i), ref('werk-03', i))),
      line(lone.ref, ref('werk-03', 0)),
    ],
  };
  await stub(page, crowded);
  await page.goto(`${MAP}?area=werk-01`);
  const area = areaOf(crowded, 'werk-01');
  expect([area.past, area.boxes.has(lone.ref)]).toEqual([true, false]);
  await expectArea(page, crowded, 'werk-01');
  await expect(note(page)).toContainText('nur mit Verbindungen nach außen fehl');
  await shot(page, '1440-inner-only');
  await expectLight(page, 'Bereich, nur innen');
});

test('800 × 900: the card’s select by keyboard hands the focus to the sheet’s handle', async ({
  page,
}) => {
  await stub(page, landscape());
  await page.setViewportSize({ width: 800, height: 900 });
  await page.goto(`${MAP}?view=net`);
  const card = page.getByTestId('network-too-big');
  const handle = page.getByTestId('panel-handle');
  await card.getByRole('combobox', { name: 'Bereich' }).focus();
  await page.keyboard.press('ArrowDown');
  await expect(page).toHaveURL(/area=werk-01$/);
  await expect(canvas(page)).toBeVisible({ timeout: 30_000 });
  await expect(handle).toBeFocused();
  await expect(handle).toContainText('Bereich „werk-01“');
  // from there the arrow keys go through the areas in the sheet, also where it leaves no room
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('network-panel')).toHaveAttribute('data-sheet', 'expanded');
  await select(page).focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  const third = await select(page).locator('option').nth(3).getAttribute('value');
  await expect(select(page)).toHaveValue(third!);
  await expect(select(page)).toBeFocused();
});

async function phone(browser: Browser): Promise<Page> {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 3,
    locale: 'de-DE',
  });
  const page = await context.newPage();
  watch(page);
  return page;
}

test('390 × 844: „Liste“ of an area with the sheet naming it, the card with its one select, a department drawn', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const large = landscape();
  const page = await phone(browser);
  try {
    await stub(page, large);
    await page.goto(MAP);
    const handle = page.getByTestId('panel-handle');
    await expect(page.getByTestId('network-row')).toHaveCount(40);
    await handle.click();
    await expect(page.getByTestId('network-panel')).toHaveAttribute('data-sheet', 'expanded');
    await select(page).selectOption('werk-01');
    await expect(select(page)).toHaveValue('werk-01');
    await page.waitForTimeout(400); // the sheet's slide, for the screenshot
    await shot(page, '390-sheet');
    await expectLight(page, 'Liste › Blatt');
    await handle.click();
    const site = areaOf(large, 'werk-01');
    await expect(handle).toHaveText(`Bereich „werk-01“: ${processes(site.inside.size)}`);
    await page.waitForTimeout(400);
    await shot(page, '390-list');
    await expectLight(page, 'Liste › Bereich');

    // „Netz“: the site needs less than 0.3 here, so the card, with the one select above its search
    await page.goto(`${MAP}?view=net&area=werk-01`);
    const card = page.getByTestId('network-too-big');
    await expect(card).toContainText(
      'Dieser Bereich passt nicht auf diesen Bildschirm. Such einen Prozess, wähl einen kleineren Bereich oder nimm die Liste.',
      { timeout: 30_000 },
    );
    await expect(select(page)).toHaveCount(1);
    await expect(card.getByRole('combobox', { name: 'Bereich' })).toBeVisible();
    await shot(page, '390-card');
    await expectLight(page, 'Karte');
    // the open sheet has it, not the card behind it
    await handle.click();
    await expect.poll(() => reach(page)).toBe('panel, in reach');
    await expect(card).toHaveText(/^Hier ist gerade kein Platz für die Zeichnung\./);
    await expectLight(page, 'Karte › Blatt');
    await handle.click();
    await expect.poll(() => reach(page)).toBe('card, in reach');

    // the first department that this screen holds
    const departments = [...foldersOf(large)]
      .filter(([id]) => id.startsWith('werk-01/') && areaOf(large, id).boxes.size > 1)
      .sort((a, b) => a[1] - b[1]);
    await select(page).selectOption(departments[0]![0]);
    await expectArea390(page, large, departments[0]![0]);
    await shot(page, '390-department');
    await expectLight(page, 'Bereich gezeichnet');
  } finally {
    await page.context().close();
  }
});

/** The area's drawing on a phone, where the note lies in the collapsed sheet. */
async function expectArea390(page: Page, of: Network, folder: string): Promise<void> {
  const { inside, boxes } = areaOf(of, folder);
  await expect(canvas(page)).toBeVisible({ timeout: 30_000 });
  await expect(canvas(page)).toHaveAttribute('data-area', '');
  const seen = await see(page);
  expect(seen.boxes).toHaveLength(boxes.size);
  expect(seen.boxes.filter((b) => b.opacity === 0.65)).toHaveLength(
    [...boxes].filter((ref) => !inside.has(ref)).length,
  );
  expect(seen.zoom).toBeGreaterThanOrEqual(0.3);
  await expect(page.getByTestId('panel-handle')).toHaveText(
    `Bereich „${folder}“: ${processes(inside.size)}`,
  );
}
