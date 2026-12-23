import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { compareNames } from '@analyzr/contracts/network-layout';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import { probeBpmnColours, type Probe } from './bpmn-colours';
import { DEMO_SKIP, probeServer } from './server-mode';

/**
 * The process network map (M5 S4) against a running server with the built UI, on a project
 * seeded with `nordwind-handel` (`analyzr seed nordwind-handel --value-chains --issue-tokens`,
 * then the simulation agent: the event-253 state of the demo, M5 §2.10); ANALYZR_E2E_NETWORK
 * names another key. It reads and never writes. Checked at 1440 × 900: the overview laid out by
 * the ELK worker (same origin, no `securitypolicyviolation`, the worker included), the panel's
 * counts, work link and „Am stärksten verbunden“; search „zahl“ with its outlines and Enter; a
 * process selected on the canvas and in the panel; an edge with its relations, the agent's
 * questions and the links; the ways to the review screen and the model view and back to the map
 * as it was (`from=network&process=&map=`); „Liste“ with its paging and the filters in the URL;
 * the focus view; the boxes' names by the zoom (decisions 47 and 48): at the overview's fit, at
 * 1440 × 900 and 1280 × 800, and after each „Vergrößern“ below 0.85 every box's name on one line
 * cut to the room its count tag leaves, the tag inside the box's own rectangle (every box with
 * open ends, its number), no „2 offen“, no tag or „2×“ over a name, no text below 11 px on
 * screen; two lines and „2 offen“ from 0.85, below 0.3 only the hits' labels; the focus view's
 * mode at its fit and its text rows at 11 px on screen down to 0.3, on no box; bpmn-js' colours
 * on the review screen and in the model view unchanged after a visit to the map
 * (`probeBpmnColours`, M5 §5). At 390 × 844: „Liste“ first with the search on top, a process's
 * focus view in the stacked column without ELK, and „Ganzes Netz“ keeping that focus view with a
 * note where the overview fits only below 0.3. The last test prints the time from the network
 * request to the drawn overview. ANALYZR_SCREENSHOTS_DIR=<dir> saves `m5-*.png` there.
 * Skips itself when no server answers, on the demo and without the project.
 */

const PROJECT = process.env['ANALYZR_E2E_NETWORK'] ?? 'nordwind-handel';
const SHOTS = process.env['ANALYZR_SCREENSHOTS_DIR'];
const MAP = `/projects/${PROJECT}/network`;
const MOBILE = {
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 3,
  locale: 'de-DE',
} as const;
/** The drawing's accessible name (`CANVAS_LABEL`, M5 §4.6). */
const CANVAS_LABEL = 'Prozessnetz als Zeichnung; die Liste zeigt dasselbe';
/** `RELATION_PAGE`, the list's page. */
const PAGE = 40;

interface Node {
  ref: string;
  processId: string;
  name: string;
  poolName: string | null;
  model: { key: string };
  degree: { in: number; out: number };
  openEnds: { total: number };
}
interface Edge {
  key: string;
  type: string;
  from: string;
  to: string;
  counts: { accepted: number; proposed: number; held: number; rejected: number; modelled: number };
  relations: { id: string; status: string }[];
}
interface Network {
  graphKey: string;
  nodes: Node[];
  edges: Edge[];
  size: { processes: number; edges: number };
}

let owner: APIRequestContext;
let net: Network;
let base = '';

const byName = (name: string): Node => {
  const node = net.nodes.find((n) => n.name === name);
  expect(node, `the process „${name}“`).toBeDefined();
  return node!;
};
const title = (n: Node) =>
  n.poolName && n.poolName !== n.name ? `${n.name} · Pool „${n.poolName}“` : n.name;
/** An edge's relations under the default filters (every status but Abgelehnt). */
const shownTotal = (e: Edge) =>
  e.type === 'flow' ? e.counts.modelled : e.counts.accepted + e.counts.proposed + e.counts.held;
/** All its relations, as the edge's summary counts them (`edgeTotal`). */
const allTotal = (e: Edge) =>
  e.type === 'flow' ? e.counts.modelled : shownTotal(e) + e.counts.rejected;
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A URL of the map with `process=` (and nothing else), as a regular expression. */
const mapOf = (ref: string) =>
  new RegExp(`${escape(MAP)}\\?process=${escape(encodeURIComponent(ref))}$`);

/**
 * The map's state a link out of the map carries in `map=` (M5 §4.2): the page's parameters but
 * `process`, read as the router reads them (JSON where a value is JSON).
 */
function mapStateOf(url: string): Record<string, unknown> | undefined {
  const entries = [...new URL(url).searchParams]
    .filter(([k]) => k !== 'process')
    .map(([k, v]): [string, unknown] => {
      try {
        return [k, JSON.parse(v)];
      } catch {
        return [k, v];
      }
    });
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

/** A link's search with its `map=` read as JSON. */
function linkSearch(href: string): Record<string, unknown> {
  const { map, ...rest } = Object.fromEntries(new URL(href, base).searchParams);
  return { ...rest, ...(map === undefined ? {} : { map: JSON.parse(map) as unknown }) };
}

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `m5-${name}.png`) });
}

const canvas = (page: Page) => page.getByTestId('network-canvas');
const drawn = (page: Page) => page.locator('[data-testid=network-canvas][data-drawn=true]');
const panel = (page: Page) => page.getByTestId('network-panel');

async function openMap(page: Page, search = ''): Promise<void> {
  await page.goto(`${MAP}${search}`);
  await expect(page.getByTestId('network-page')).toBeVisible();
}

/** The drawing's zoom after its fit. */
const zoom = (page: Page) =>
  page.evaluate(
    () =>
      document.querySelector<SVGGraphicsElement>('.analyzr-net svg .viewport')?.getCTM()?.a ?? 0,
  );

/**
 * What the drawing shows (decisions 47 and 48), on screen: each box with the name it shows (its
 * two lines or its one line, and that text's rectangle); every overlay („2 offen“, „2×“, the
 * count tag, the labels kept below 0.3) with its visible text and the box it belongs to, a „2×“
 * with how far it stands from its own line; the text rows with their row's rectangle and their
 * letters' ink (Chromium's `measureText` in the row's font, from its baseline); points along
 * every shown line; and every text shown with its size on screen: an SVG text's font size times
 * its screen matrix, an overlay's times the scales diagram-js sets on it and on the overlays'
 * root (to the browser's own precision, a few 1e-7 px at 11 px; its rectangles are coarser). The
 * tag's „ offen“ for screen readers is no text shown.
 */
const seeDrawing = (page: Page) =>
  page.evaluate(() => {
    const shows = (el: Element) => {
      const style = getComputedStyle(el);
      return (
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        el.getClientRects().length > 0 &&
        (el.textContent ?? '').trim() !== '' &&
        !el.classList.contains('analyzr-net-sr')
      );
    };
    const rect = (r: DOMRect) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
    // the inline transforms diagram-js sets, read through the typed object model: their text
    // keeps 6 digits (11 px would read 10.999995), their typed value what the browser keeps
    const htmlScale = (el: HTMLElement) => {
      let scale = 1;
      for (
        let a: HTMLElement | null = el;
        a && !a.classList.contains('djs-container');
        a = a.parentElement
      ) {
        const transform = a.attributeStyleMap.get('transform');
        if (transform instanceof CSSTransformValue) scale *= transform.toMatrix().a;
      }
      return scale;
    };
    const boxes = [
      ...document.querySelectorAll('.analyzr-net .djs-element[data-element-id^="node-"]'),
    ].map((g) => {
      const box = rect(g.querySelector('.analyzr-net-box')!.getBoundingClientRect());
      const lines = g.querySelector('.analyzr-net-name')!;
      const line = g.querySelector('.analyzr-net-line-name')!;
      const name = shows(lines) ? lines : shows(line) ? line : null;
      const r = name ? rect(name.getBoundingClientRect()) : null;
      return {
        id: g.getAttribute('data-element-id')!,
        box,
        dimmed: g.classList.contains('analyzr-net-dim'),
        lines: shows(lines) ? [...lines.querySelectorAll('tspan')].map((t) => t.textContent) : null,
        line: shows(line) ? line.textContent : null,
        name: r,
        inside: r !== null && r.left >= box.left && r.right <= box.right,
      };
    });
    const KINDS = {
      'analyzr-net-badge': 'badge',
      'analyzr-net-count': 'count',
      'analyzr-net-tag': 'tag',
      'analyzr-net-far-label': 'label',
    } as const;
    // each shown line as points on screen, about one px of the drawing apart
    const lines = new Map(
      [...document.querySelectorAll('.analyzr-net .djs-element[data-element-id^="edge-"]')]
        .filter((g) => getComputedStyle(g).display !== 'none')
        .map((g) => {
          const path = g.querySelector<SVGGeometryElement>('.analyzr-net-line')!;
          const ctm = path.getScreenCTM()!;
          const length = path.getTotalLength();
          const points = Array.from({ length: Math.ceil(length) + 1 }, (_, i) => {
            const p = path.getPointAtLength(Math.min(i, length));
            return new DOMPoint(p.x, p.y).matrixTransform(ctm);
          }).map((p) => ({ x: p.x, y: p.y }));
          return [g.getAttribute('data-element-id')!, points] as const;
        }),
    );
    const fromLine = (r: ReturnType<typeof rect>, points: readonly { x: number; y: number }[]) =>
      Math.min(
        ...points.map((p) =>
          Math.hypot(
            Math.max(0, r.left - p.x, p.x - r.right),
            Math.max(0, r.top - p.y, p.y - r.bottom),
          ),
        ),
      );
    const overlays = [...document.querySelectorAll<HTMLElement>('.analyzr-net .djs-overlay > span')]
      .filter(shows)
      .map((el) => {
        const owner = el.closest('.djs-overlays')?.getAttribute('data-container-id') ?? '';
        const r = rect(el.getBoundingClientRect());
        const line = lines.get(owner);
        return {
          kind: KINDS[el.className as keyof typeof KINDS] ?? el.className,
          text: el.firstChild?.textContent ?? '',
          owner,
          rect: r,
          fromLine: el.className === 'analyzr-net-count' && line ? fromLine(r, line) : null,
        };
      });
    const context = document.createElement('canvas').getContext('2d')!;
    const captions = [
      ...document.querySelectorAll<SVGTextElement>('.analyzr-net .analyzr-net-caption'),
    ]
      .filter(shows)
      .map((el) => {
        const style = getComputedStyle(el);
        context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        const m = context.measureText(el.textContent ?? '');
        const ctm = el.getScreenCTM()!;
        const at = new DOMPoint(el.x.baseVal[0]!.value, el.y.baseVal[0]!.value).matrixTransform(
          ctm,
        );
        const row = el.closest('.djs-element')!.querySelector('.djs-hit-all')!;
        return {
          text: el.textContent,
          rect: rect(el.getBoundingClientRect()),
          row: rect(row.getBoundingClientRect()),
          ink: {
            left: at.x - m.actualBoundingBoxLeft * ctm.a,
            right: at.x + m.actualBoundingBoxRight * ctm.a,
            top: at.y - m.actualBoundingBoxAscent * ctm.a,
            bottom: at.y + m.actualBoundingBoxDescent * ctm.a,
          },
        };
      });
    const texts = [
      ...document.querySelectorAll('.analyzr-net text, .analyzr-net .djs-overlay span'),
    ]
      .filter(shows)
      .map((el) => {
        const px = parseFloat(getComputedStyle(el).fontSize);
        if (el instanceof SVGGraphicsElement)
          return { text: el.textContent, px: px * (el.getScreenCTM()?.a ?? 1) };
        return { text: el.textContent, px: px * htmlScale(el as HTMLElement) };
      });
    const names = document.querySelector('.analyzr-net')?.getAttribute('data-names') ?? '';
    return { names, boxes, overlays, captions, texts, lines: [...lines] };
  });
type Seen = Awaited<ReturnType<typeof seeDrawing>>;

/**
 * No text of the drawing below 11 px on screen (decisions 47 and 48). Returns the smallest, with
 * its text.
 */
function expectNoSmallText(seen: Seen): { px: number; text: string } {
  const small = seen.texts.filter((t) => t.px < 11 - 1e-6).map((t) => `„${t.text}“ ${t.px} px`);
  expect(small, 'no text below 11 px on screen').toEqual([]);
  const least = seen.texts.reduce((a, b) => (b.px < a.px ? b : a));
  return { px: least.px, text: least.text ?? '' };
}

type ScreenRect = { left: number; top: number; right: number; bottom: number };
/** How far two rectangles on screen overlap, each way (px); 0 for either when they do not. */
const overlap = (a: ScreenRect, b: ScreenRect) => {
  const x = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return x > 0 && y > 0 ? { x, y } : { x: 0, y: 0 };
};
const one = (n: string) => n.trim().split(/\s+/).join(' ');

/**
 * The drawing as decision 48 shows it at its zoom. On one line (0.3 to 0.85): every box's name
 * on one line (the whole name or its start with „…“) inside its box; a box's open ends as its
 * count tag inside the box's own rectangle, after the name; no „2 offen“. On two lines (from
 * 0.85): the two lines and „2 offen“, no tag. Always: no text below 11 px on screen, no overlay
 * over a name (half a pixel for the rounding), no text row on a box. `open` (the overview: every
 * drawn box) is the drawn processes' open ends, which the tags or badges show, none left out.
 * Returns the counts and the narrowest room between a name and its tag.
 */
function expectDrawing(seen: Seen, names: readonly string[], open?: readonly number[]) {
  const { boxes, overlays, captions } = seen;
  const shown = (kind: string) => overlays.filter((o) => o.kind === kind);
  if (seen.names === 'line')
    for (const b of boxes) {
      expect(b.lines, 'no two lines below 0.85').toBeNull();
      expect(b.line, 'a name on one line').not.toBeNull();
      const line = b.line!;
      if (line.endsWith('…')) {
        const start = line.slice(0, -1);
        expect(
          names.some((n) => one(n).startsWith(start) && one(n) !== start),
          `„${line}“ starts a name`,
        ).toBe(true);
      } else expect(names.map(one), `„${line}“ is a name`).toContain(line);
      expect(b.inside, `„${line}“ inside its box`).toBe(true);
    }
  if (seen.names === 'lines')
    for (const b of boxes) expect(b.lines?.length ?? 0, 'two lines from 0.85').toBeGreaterThan(0);
  const tags = shown('tag');
  const badges = shown('badge');
  if (seen.names === 'line') expect(badges, 'no „n offen“ on one line').toEqual([]);
  else expect(tags, 'no tag outside the one-line range').toEqual([]);
  // each tag inside its own box, after its name, one per box, never on a dimmed box
  let room = Infinity;
  for (const t of tags) {
    const b = boxes.find((x) => x.id === t.owner);
    expect(b, `the tag „${t.text}“ on a box`).toBeDefined();
    const { box } = b!;
    expect(
      t.rect.left >= box.left && t.rect.right <= box.right,
      `„${t.text}“ inside „${b!.line}“'s box across`,
    ).toBe(true);
    expect(
      t.rect.top >= box.top && t.rect.bottom <= box.bottom,
      `„${t.text}“ inside „${b!.line}“'s box down`,
    ).toBe(true);
    expect(b!.dimmed, 'no tag on a dimmed box').toBe(false);
    if (b!.name) room = Math.min(room, t.rect.left - b!.name.right);
  }
  if (tags.length > 0) expect(room, 'each name ends before its tag').toBeGreaterThanOrEqual(1);
  expect(new Set(tags.map((t) => t.owner)).size).toBe(tags.length);
  if (open !== undefined) {
    const counts = open
      .filter((n) => n > 0)
      .map(String)
      .sort();
    const marks =
      seen.names === 'line' ? tags.map((t) => t.text) : badges.map((t) => t.text.split(' ')[0]!);
    expect(marks.sort(), 'every box with open ends shows them').toEqual(counts);
  }
  const smallest = expectNoSmallText(seen);
  // no overlay over a name (its own box's included), no text row on a box
  const covered = overlays.flatMap((o) =>
    boxes
      .filter((b) => {
        if (b.name === null) return false;
        const o2 = overlap(o.rect, b.name);
        return o2.x > 0.5 && o2.y > 0.5;
      })
      .map((b) => `„${o.text}“ (${o.kind}) over „${b.line ?? b.lines?.join(' ')}“`),
  );
  expect(covered, 'no overlay over a name').toEqual([]);
  const onBox = captions.flatMap((c) =>
    boxes
      .filter((b) => {
        const o2 = overlap(c.rect, b.box);
        return o2.x > 0 && o2.y > 0;
      })
      .map((b) => `„${c.text}“ on „${b.line ?? b.lines?.join(' ')}“`),
  );
  expect(onBox, 'no text row on a box').toEqual([]);
  // a text row's letters inside its row (half a pixel for the rounding), on no line; shown at
  // 12 px of the drawing only where they would not fit at 11 px on screen (from 0.45, as before)
  for (const c of captions) {
    const { ink, row } = c;
    expect(
      ink.left >= row.left - 0.5 &&
        ink.right <= row.right + 0.5 &&
        ink.top >= row.top - 0.5 &&
        ink.bottom <= row.bottom + 0.5,
      `„${c.text}“ inside its row`,
    ).toBe(true);
    const crossing = seen.lines
      .filter(([, points]) =>
        points.some(
          (p) =>
            p.x > ink.left + 0.5 &&
            p.x < ink.right - 0.5 &&
            p.y > ink.top + 0.5 &&
            p.y < ink.bottom - 0.5,
        ),
      )
      .map(([id]) => id);
    expect(crossing, `„${c.text}“ on no line`).toEqual([]);
  }
  // „2×“ on its own line or 2 px beside it on screen, at every zoom (OVERLAY_GAP)
  for (const o of overlays.filter((x) => x.kind === 'count'))
    expect(o.fromLine, `„${o.text}“ of ${o.owner} beside its line`).toBeLessThanOrEqual(2.5);
  const touching = overlays.flatMap((a, i) =>
    overlays.slice(i + 1).flatMap((b) => {
      const o2 = overlap(a.rect, b.rect);
      return o2.x > 0 && o2.y > 0 ? [`„${a.text}“ and „${b.text}“ by ${o2.x.toFixed(1)} px`] : [];
    }),
  );
  const counts = overlays.filter((x) => x.kind === 'count');
  return {
    cut: boxes.filter((b) => b.line?.endsWith('…')).length,
    fromLine: counts.length > 0 ? Math.max(...counts.map((c) => c.fromLine ?? 0)) : null,
    smallest,
    texts: seen.texts.length,
    overlays: overlays.length,
    tags: tags.length,
    badges: badges.length,
    room,
    touching,
  };
}

/** One line of what `expectDrawing` found, for the log. */
const report = (at: string, s: ReturnType<typeof expectDrawing>) =>
  `${at}: ${s.cut} names cut with „…“, ${s.tags} tags, ${s.badges} „n offen“, ${s.overlays} ` +
  `overlays over no name, the smallest text „${s.smallest.text}“ ${s.smallest.px.toFixed(7)} px` +
  (s.tags > 0 ? `, the least room before a tag ${s.room.toFixed(1)} px` : '') +
  (s.fromLine === null ? '' : `, „2×“ at most ${s.fromLine.toFixed(2)} px from its line`) +
  `, touching: ${s.touching.join(', ') || 'none'}`;

/**
 * The texts of the overlays whose box (diagram-js' `.djs-overlay`, untransformed at its anchor,
 * beside a tag or a badge where the lines leave a box) would catch a pointer at its centre: none
 * may, so a click or a hover there reaches the line or the box below.
 */
const pointerCatchers = (page: Page) =>
  page.evaluate(() => {
    const area = document.querySelector('.analyzr-net')!.getBoundingClientRect();
    return [...document.querySelectorAll<HTMLElement>('.analyzr-net .djs-overlay')]
      .map((el) => {
        const r = el.getBoundingClientRect();
        return { el, x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 };
      })
      .filter(({ x, y }) => x > area.left && x < area.right && y > area.top && y < area.bottom)
      .filter(({ x, y }) => document.elementFromPoint(x, y)?.closest('.djs-overlays') != null)
      .map(({ el }) => el.textContent ?? '');
  });

/** In-app navigation (no reload, so the session's stylesheets stay). */
async function spaNavigate(page: Page, path: string): Promise<void> {
  await page.evaluate((to) => {
    window.history.pushState({}, '', to);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
}

test.describe.configure({ mode: 'serial' });

const violations: string[] = [];
const workers: string[] = [];
test.beforeEach(async ({ page }) => {
  violations.length = 0;
  workers.length = 0;
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      console.error(`CSP violation: ${e.violatedDirective} ${e.blockedURI}`);
    });
  });
  page.on('console', (message) => {
    if (message.type() === 'error' && /Content Security Policy|CSP violation/i.test(message.text()))
      violations.push(message.text());
  });
  page.on('pageerror', (error) => violations.push(`page error: ${error.message}`));
  page.on('dialog', (dialog) => {
    violations.push(`dialog: ${dialog.message()}`);
    void dialog.dismiss();
  });
  page.on('worker', (worker) => {
    workers.push(worker.url());
    worker.on('close', () => undefined);
  });
  // Nothing on the map writes: any request but a read (the session aside) fails the test.
  page.on('request', (request) => {
    const method = request.method();
    const path = new URL(request.url()).pathname;
    if (method !== 'GET' && method !== 'HEAD' && !(method === 'POST' && path === '/api/v1/session'))
      violations.push(`write: ${method} ${path}`);
  });
});
test.afterEach(() => {
  expect(violations).toEqual([]);
});

test.beforeAll(async ({ playwright, baseURL }) => {
  base = baseURL ?? 'http://127.0.0.1:7400';
  const probe = await playwright.request.newContext({ baseURL: base });
  const mode = await probeServer(probe);
  await probe.dispose();
  test.skip(mode === 'down', 'no analyzr server at ANALYZR_E2E_URL; start one to run the map');
  test.skip(mode === 'demo', DEMO_SKIP);
  owner = await playwright.request.newContext({ baseURL: base });
  expect((await owner.post('/api/v1/session', { data: { client: 'analyzr-web' } })).ok()).toBe(
    true,
  );
  const response = await owner.get(`/api/v1/projects/${PROJECT}/network`);
  test.skip(
    response.status() === 404,
    `no project ${PROJECT}: seed it (analyzr seed nordwind-handel --value-chains --issue-tokens, then the simulation agent)`,
  );
  expect(response.ok()).toBe(true);
  net = (await response.json()) as Network;
  expect(net.nodes.length).toBeGreaterThan(0);
});

test.afterAll(async () => {
  await owner?.dispose();
});

test('the overview at 1440 × 900: laid out by the ELK worker, the panel’s counts and top 5', async ({
  page,
}) => {
  await openMap(page);
  await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
  await expect(canvas(page)).toHaveAttribute('data-view', 'overview');
  await expect(canvas(page)).toHaveAttribute('aria-label', CANVAS_LABEL);
  await expect(canvas(page)).toHaveAttribute('role', 'group');
  // ELK ran in a worker of the same origin, the pinned asset of the canvas chunk
  expect(workers).toHaveLength(1);
  expect(new URL(workers[0]!).origin).toBe(new URL(base).origin);
  expect(new URL(workers[0]!).pathname).toMatch(/^\/assets\/elk-worker\.min-[\w-]+\.js$/);
  const connected = net.nodes.filter((n) =>
    net.edges.some((e) => e.from === n.ref || e.to === n.ref),
  );
  await expect(page.locator('.djs-element[data-element-id^="node-"]')).toHaveCount(
    connected.length,
  );
  await expect(page.locator('.djs-element[data-element-id^="edge-"]')).toHaveCount(
    net.edges.filter((e) => e.from !== e.to).length,
  );
  const fit = await zoom(page);
  expect(fit).toBeGreaterThanOrEqual(0.3);
  // decisions 47 and 48: drawn below 0.85, every box shows its name on one line of 11 px on
  // screen and its open ends as a tag inside it
  expect(fit).toBeLessThan(0.85);
  await expect(canvas(page)).toHaveAttribute('data-names', 'line');
  const names = connected.map((n) => n.name);
  const open = connected.map((n) => n.openEnds.total);
  const atFit = expectDrawing(await seeDrawing(page), names, open);
  const atFitCut = atFit.cut;
  console.log(report(`at the fit ${fit.toFixed(3)} (1440 × 900)`, atFit));
  await expect(page.getByTestId('network-counts')).toHaveText(
    `${net.size.processes} Prozesse, ${net.size.edges} Verbindungen`,
  );
  // the badge „Relationen“'s count: the project summary's relations waiting for a decision
  const summary = (await (await owner.get(`/api/v1/projects/${PROJECT}/summary`)).json()) as {
    reviewItems: number;
  };
  const work = page.getByTestId('network-review-link');
  await expect(work).toHaveText(`Vorschläge prüfen (${summary.reviewItems})`);
  await expect(work).toHaveAttribute('href', `/projects/${PROJECT}/review`);
  const top = [...net.nodes]
    .filter((n) => n.degree.in + n.degree.out > 0)
    .sort(
      (a, b) =>
        b.degree.in + b.degree.out - (a.degree.in + a.degree.out) ||
        compareNames(a.name, b.name) ||
        (a.ref < b.ref ? -1 : 1),
    )
    .slice(0, 5);
  expect(await page.getByTestId('network-top').getByRole('listitem').allInnerTexts()).toEqual(
    top.map((n) => `${title(n)}\n${n.degree.in + n.degree.out}`),
  );
  // „Netz | Liste“, „Status“ and „Art“ in the header; the four tabs are not on this page
  await expect(page.getByTestId('network-status-chip')).toHaveText(/Status/);
  await expect(page.getByTestId('network-type-chip')).toHaveText(/Art/);
  await shot(page, '01-overview-1440');

  // „Vergrößern“ from the fit: still one line at 11 px (about 0.55, then 0.74), the names longer;
  // past 0.85 the two lines and „n offen“; „Verkleinern“ below 0.3: no name, the hits' labels
  const zoomIn = page.getByRole('button', { name: 'Vergrößern' });
  const zoomOut = page.getByRole('button', { name: 'Verkleinern' });
  await zoomIn.click();
  const once = await zoom(page);
  expect(once).toBeGreaterThan(fit);
  expect(once).toBeLessThan(0.85);
  await expect(canvas(page)).toHaveAttribute('data-names', 'line');
  const afterOne = expectDrawing(await seeDrawing(page), names, open);
  expect(afterOne.cut).toBeLessThan(atFitCut);
  console.log(report(`after one „Vergrößern“ at ${once.toFixed(3)}`, afterOne));
  await shot(page, '08-zoomed-0.6-1440');
  for (let i = 0; i < 6 && (await zoom(page)) < 0.85; i++) {
    await zoomIn.click();
    const z = await zoom(page);
    console.log(
      report(
        `after „Vergrößern“ at ${z.toFixed(3)}`,
        expectDrawing(await seeDrawing(page), names, open),
      ),
    );
  }
  expect(await zoom(page)).toBeGreaterThanOrEqual(0.85);
  await expect(canvas(page)).toHaveAttribute('data-names', 'lines');
  const near = await seeDrawing(page);
  expect(near.boxes.every((b) => b.lines !== null && b.line === null)).toBe(true);
  for (let i = 0; i < 12 && (await zoom(page)) >= 0.3; i++) await zoomOut.click();
  expect(await zoom(page)).toBeLessThan(0.3);
  await expect(canvas(page)).toHaveAttribute('data-names', 'far');
  const far = await seeDrawing(page);
  expect(far.boxes.every((b) => b.lines === null && b.line === null)).toBe(true);
  // below 0.3 no box shows its open ends, as none its name: „n offen“ fully above its box lay
  // over the box above (S1)
  expect(far.overlays.filter((o) => o.kind === 'tag')).toEqual([]);
  expect(far.overlays.filter((o) => o.kind === 'badge')).toEqual([]);
  await page.getByTestId('network-search').fill('zahl');
  const hits = await page.getByTestId('network-hits').getByRole('button').count();
  await expect(page.locator('.analyzr-net-far-label:visible')).toHaveCount(hits);
  expectNoSmallText(await seeDrawing(page));
});

test('the overview at 1280 × 800: names on one line beside their count tags (decision 48)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openMap(page);
  await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
  await expect(canvas(page)).toHaveAttribute('data-view', 'overview');
  const fit = await zoom(page);
  expect(fit).toBeGreaterThanOrEqual(0.3);
  expect(fit).toBeLessThan(0.85);
  await expect(canvas(page)).toHaveAttribute('data-names', 'line');
  const connected = net.nodes.filter((n) =>
    net.edges.some((e) => e.from === n.ref || e.to === n.ref),
  );
  const atFit = expectDrawing(
    await seeDrawing(page),
    connected.map((n) => n.name),
    connected.map((n) => n.openEnds.total),
  );
  // the tags inside their own boxes: none touches another (D34's two „1 offen“ did)
  expect(atFit.touching).toEqual([]);
  console.log(report(`at the fit ${fit.toFixed(3)} (1280 × 800)`, atFit));
  await shot(page, '07-overview-1280');
  // a click beside a count tag reaches the line leaving its box there: diagram-js' box around
  // the tag lets it through, as every overlay's does
  expect(await pointerCatchers(page), 'no overlay catches a pointer').toEqual([]);
  const beside = await page.evaluate(() => {
    for (const wrapper of document.querySelectorAll('.analyzr-net .djs-overlay')) {
      if (!wrapper.querySelector('.analyzr-net-tag')) continue;
      const r = wrapper.getBoundingClientRect();
      for (let x = Math.ceil(r.left); x < r.right; x++)
        for (let y = Math.ceil(r.top); y < r.bottom; y++) {
          const below = document.elementsFromPoint(x, y).find((e) => !e.closest('.djs-overlays'));
          const id = below?.classList.contains('djs-hit-stroke')
            ? below.closest('.djs-element')?.getAttribute('data-element-id')
            : null;
          if (id?.startsWith('edge-')) return { x, y, id };
        }
    }
    return null;
  });
  expect(beside, 'a line leaving a box beside its tag').not.toBeNull();
  console.log(`a click beside a tag at (${beside!.x}, ${beside!.y}) on ${beside!.id}`);
  await page.mouse.click(beside!.x, beside!.y);
  await expect(page).toHaveURL(/[?&]edge=/);
});

test('search „zahl“: the counter, the outlines and Enter on the first hit', async ({ page }) => {
  await openMap(page);
  await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('network-search').fill('zahl');
  await expect(page).toHaveURL(/[?&]q=zahl/);
  const hits = page.getByTestId('network-hits').getByRole('button');
  const names = await hits.allInnerTexts();
  expect(names).toEqual(expect.arrayContaining(['Zahlungseingang', 'Zahlungslauf Kreditoren']));
  // in German order, as Enter picks the first
  expect([...names].sort(compareNames)).toEqual(names);
  await expect(page.getByTestId('network-hit-count')).toHaveText(`${names.length} Treffer`);
  // the processes found are outlined (an edge found by a message name is drawn blue as well)
  await expect(page.locator('.djs-element.analyzr-net-hit[data-element-id^="node-"]')).toHaveCount(
    names.length,
  );
  // the outlines around the boxes, the tags inside them
  expectDrawing(
    await seeDrawing(page),
    net.nodes.map((n) => n.name),
  );
  await page.getByTestId('network-search').press('Enter');
  const first = net.nodes.find((n) => title(n) === names[0])!;
  await expect(page).toHaveURL(new RegExp(`[?&]process=${encodeURIComponent(first.ref)}`));
  await expect(page.getByTestId('network-process-name')).toHaveText(first.name);
  await expect(page.locator('.djs-element.selected')).toHaveCount(1);
  expect(await page.locator('.djs-element.analyzr-net-dim').count()).toBeGreaterThan(0);
});

test('a process picked on the canvas, then an edge from its panel with its relations and links', async ({
  page,
}) => {
  await openMap(page);
  await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
  // a click on a drawn process selects it
  const box = page.locator('.djs-element[data-element-id="node-0"]');
  await box.click();
  await expect(page.getByTestId('network-process')).toBeVisible();
  await expect(page.locator('.djs-element.selected')).toHaveAttribute('data-element-id', 'node-0');
  await expect(page).toHaveURL(/[?&]process=/);
  // a click on the empty canvas goes back to the overview
  const area = await canvas(page).boundingBox();
  await page.mouse.click(area!.x + 40, area!.y + area!.height - 40);
  await expect(page.getByTestId('network-overview')).toBeVisible();

  // „Parcel shipping“ through the search, then its message edge to „Rechnungsstellung“
  const parcel = byName('Parcel shipping');
  const billing = byName('Rechnungsstellung');
  const edge = net.edges.find(
    (e) => e.type === 'message' && e.from === parcel.ref && e.to === billing.ref,
  );
  expect(edge, 'a message edge „Parcel shipping“ → „Rechnungsstellung“').toBeDefined();
  await page.getByTestId('network-search').fill('Parcel shipping');
  await page.getByTestId('network-search').press('Enter');
  await expect(page.getByTestId('network-process-name')).toHaveText('Parcel shipping');
  // the selection dims all but its neighbours: every name stays, a tag only on a lit box
  const lit = await seeDrawing(page);
  expect(lit.boxes.filter((b) => b.dimmed).length).toBeGreaterThan(0);
  console.log(
    report(
      '„Parcel shipping“ selected',
      expectDrawing(
        lit,
        net.nodes.map((n) => n.name),
      ),
    ),
  );
  const outgoing = page.getByTestId('network-outgoing');
  await expect(page.getByText(/^Ausgehend \(\d+\)$/)).toBeVisible();
  const open = page.getByTestId('network-open-model');
  const target = new URL((await open.getAttribute('href'))!, base);
  expect(target.pathname).toBe(`/projects/${PROJECT}/models/${parcel.model.key}`);
  // the way back: the process and the rest of the map's state (the search here)
  const here = mapStateOf(page.url());
  expect(linkSearch(target.href)).toEqual({
    element: parcel.processId,
    from: 'network',
    process: parcel.ref,
    ...(here ? { map: here } : {}),
  });
  await shot(page, '02-process-1440');

  await outgoing
    .locator('div', { has: page.locator('p', { hasText: /^Nachricht$/ }) })
    .getByRole('button', { name: 'Rechnungsstellung' })
    .click();
  await expect(page).toHaveURL(new RegExp(`[?&]edge=${encodeURIComponent(edge!.key)}`));
  const total = allTotal(edge!);
  await expect(page.getByTestId('network-edge-summary')).toHaveText(
    `${total} ${total === 1 ? 'Nachricht' : 'Nachrichten'} von „Parcel shipping“ an „Rechnungsstellung“`,
  );
  await expect(page.locator('.djs-element.selected')).toHaveAttribute('data-element-id', /^edge-/);
  const members = page.getByTestId('network-member');
  await expect(members).toHaveCount(edge!.relations.length);
  let questions = 0;
  for (const [i, member] of edge!.relations.entries()) {
    const row = members.nth(i);
    const review = row.getByTestId('network-member-review');
    await expect(review).toHaveText(
      member.status === 'proposed' || member.status === 'held' ? 'Prüfen' : 'Ansehen',
    );
    const reviewUrl = new URL((await review.getAttribute('href'))!, base);
    expect(reviewUrl.pathname).toBe(`/projects/${PROJECT}/review/${member.id}`);
    const state = mapStateOf(page.url());
    expect(state?.['edge']).toBe(edge!.key);
    expect(linkSearch(reviewUrl.href)).toEqual({
      from: 'network',
      process: parcel.ref,
      map: state,
    });
    const modelUrl = new URL(
      (await row.getByTestId('network-member-model').getAttribute('href'))!,
      base,
    );
    expect(modelUrl.pathname).toBe(`/projects/${PROJECT}/models/${parcel.model.key}`);
    expect(linkSearch(modelUrl.href)).toEqual({
      relation: member.id,
      from: 'network',
      process: parcel.ref,
      map: state,
    });
    if (member.status === 'proposed') {
      const relation = (await (
        await owner.get(`/api/v1/projects/${PROJECT}/relations/${member.id}`)
      ).json()) as { provenance?: { question?: string | null } | null };
      const question = relation.provenance?.question?.trim();
      if (question) {
        questions += 1;
        await expect(row.getByTestId('network-question')).toContainText(question);
      }
    }
  }
  await expect(page.getByTestId('network-question')).toHaveCount(questions);
  await expect(page.getByTestId('network-edge')).toContainText(
    'Entscheiden kannst du in der Prüfung; das Netz zeigt nur.',
  );
  await shot(page, '03-edge-1440');
});

test('the review screen and the model view from the map, and back to the map as it was', async ({
  page,
}) => {
  const parcel = byName('Parcel shipping');
  const edge = net.edges.find((e) => e.from === parcel.ref && e.relations.length > 0)!;
  await openMap(
    page,
    `?view=list&process=${encodeURIComponent(parcel.ref)}&edge=${encodeURIComponent(edge.key)}`,
  );
  await expect(page.getByTestId('network-edge')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('network-member-review').first().click();
  await expect(page.getByTestId('review-screen')).toBeVisible();
  const back = page.getByTestId('review-back');
  await expect(back).toHaveText('Prozessnetz');
  await back.click();
  // „Liste“ and the edge again, its process selected
  await expect(page).toHaveURL(/[?&]view=list/);
  await expect(page).toHaveURL(new RegExp(`[?&]edge=${escape(encodeURIComponent(edge.key))}`));
  await expect(page).toHaveURL(new RegExp(`[?&]process=${escape(encodeURIComponent(parcel.ref))}`));
  await expect(page.getByTestId('network-list')).toBeVisible();
  await expect(page.getByTestId('network-edge')).toBeVisible();
  await openMap(page, `?process=${encodeURIComponent(parcel.ref)}`);
  await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('network-process-name')).toHaveText('Parcel shipping');

  await page.getByTestId('network-open-model').click();
  await expect(page.getByTestId('model-view')).toBeVisible();
  await expect(page.getByTestId('model-canvas').getByTestId('bpmn-canvas')).toHaveAttribute(
    'data-imported',
    'true',
  );
  const crumb = page.getByTestId('model-header').getByRole('link', { name: 'Prozessnetz' });
  await expect(crumb).toBeVisible();
  await crumb.click();
  await expect(page).toHaveURL(mapOf(parcel.ref));
  await expect(page.getByTestId('network-process-name')).toHaveText('Parcel shipping');

  // „Im Prozessnetz zeigen“ from the model view's „Mehr“ and from the review screen
  await page.goto(`/projects/${PROJECT}/models/${parcel.model.key}`);
  await expect(page.getByTestId('model-canvas').getByTestId('bpmn-canvas')).toHaveAttribute(
    'data-imported',
    'true',
  );
  await page.getByTestId('model-more').click();
  await page.getByTestId('menu-network').click();
  await expect(page).toHaveURL(mapOf(parcel.ref));
  await expect(page.getByTestId('network-process-name')).toHaveText('Parcel shipping');
  await page.goto(`/projects/${PROJECT}/review/${edge.relations[0]!.id}`);
  await expect(page.getByTestId('review-screen')).toBeVisible();
  await page.getByTestId('review-network').click();
  await expect(page).toHaveURL(new RegExp(`[?&]process=${encodeURIComponent(parcel.ref)}`));
  await expect(page.getByTestId('network-process-name')).toHaveText('Parcel shipping');
});

test('„Liste“: the table under the filters, „Weitere anzeigen“ with ?shown=, the filters in the URL', async ({
  page,
}) => {
  await openMap(page);
  await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('network-view-list').click();
  await expect(page).toHaveURL(/[?&]view=list/);
  const live = net.edges.filter((e) => shownTotal(e) > 0);
  await expect(page.getByRole('heading', { name: /^Verbindungen/ })).toHaveText(
    `Verbindungen${live.length}`,
  );
  const rows = page.getByTestId('network-row');
  await expect(rows).toHaveCount(Math.min(PAGE, live.length));
  if (live.length > PAGE) {
    const more = page.getByTestId('network-list-more');
    await expect(more).toHaveText(
      `Weitere ${Math.min(PAGE, live.length - PAGE)} anzeigen (${live.length - PAGE} übrig)`,
    );
    await more.click();
    await expect(page).toHaveURL(new RegExp(`[?&]shown=${2 * PAGE}`));
    await expect(rows).toHaveCount(Math.min(2 * PAGE, live.length));
  }
  // a row selects its edge
  await rows.first().getByRole('button').click();
  await expect(page).toHaveURL(/[?&]edge=/);
  await expect(page.getByTestId('network-edge')).toBeVisible();
  // „Art“: only „Aufruf“
  await page.getByTestId('network-type-chip').click();
  const types = page.getByTestId('network-type-chip-popover');
  for (const label of await types.locator('label').all()) {
    const box = label.getByRole('checkbox');
    if ((await label.innerText()).trim() !== 'Aufruf' && (await box.isChecked())) await box.click();
  }
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/[?&]types=call/);
  const calls = live.filter((e) => e.type === 'call');
  await expect(rows).toHaveCount(Math.min(calls.length, 2 * PAGE));
  for (const text of await rows.locator('td:nth-child(2)').allInnerTexts())
    expect(text.trim()).toBe('Aufruf');
});

test('the focus view at 1440 × 900: three columns, then „Ganzes Netz“', async ({ page }) => {
  const order = byName('Order handling');
  await openMap(page, `?process=${encodeURIComponent(order.ref)}`);
  await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('network-focus').click();
  await expect(page).toHaveURL(/[?&]focus=1/);
  await expect(canvas(page)).toHaveAttribute('data-view', 'focus');
  await expect(drawn(page)).toBeVisible();
  await expect(canvas(page)).toHaveAttribute('data-rule', 'columns');
  // the drawing's group captions carry no number; the panel's lists count the connections
  await expect(canvas(page).getByText('Eingehend', { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/^Eingehend \(\d+\)$/).first()).toBeVisible();
  // beside the panel's process view its „Ganzes Netz“ is the one
  await expect(page.getByTestId('network-whole-floating')).toHaveCount(0);
  // decision 48: it opens at its fit in the mode of that zoom; its text rows at 11 px or more
  const names = net.nodes.map((n) => n.name);
  const fit = await zoom(page);
  const mode = await canvas(page).getAttribute('data-names');
  expect(mode).toBe(fit >= 0.85 ? 'lines' : 'line');
  const atFit = await seeDrawing(page);
  const rows = atFit.captions.length;
  expect(rows).toBeGreaterThanOrEqual(2);
  console.log(
    report(
      `the focus view of „Order handling“ at its fit ${fit.toFixed(3)} (1440 × 900, ${mode})`,
      expectDrawing(atFit, names),
    ),
  );
  await shot(page, '04-focus-1440');
  expect(await pointerCatchers(page), 'no overlay catches a pointer').toEqual([]);
  // zoomed out: the rows at 11 px on screen where their letters fit their row, so from 0.45 at
  // least (where they showed before), inside it and on no box or line; below 0.3 they hide
  const zoomOut = page.getByRole('button', { name: 'Verkleinern' });
  for (let i = 0; i < 12 && (await zoom(page)) >= 0.3; i++) {
    await zoomOut.click();
    const z = await zoom(page);
    const seen = await seeDrawing(page);
    if (z < 0.3) {
      expect(seen.captions).toEqual([]);
      break;
    }
    if (z >= 0.45) expect(seen.captions, `the text rows at ${z.toFixed(3)}`).toHaveLength(rows);
    console.log(
      report(
        `the focus view at ${z.toFixed(3)}, ${seen.captions.length} of ${rows} text rows`,
        expectDrawing(seen, names),
      ),
    );
  }
  await page.getByTestId('network-whole').click();
  await expect(page).not.toHaveURL(/[?&]focus=1/);
  await expect(canvas(page)).toHaveAttribute('data-view', 'overview');
  await expect(drawn(page)).toBeVisible();
});

test('390 × 844: „Liste“ first, a process’s focus view without ELK, „Ganzes Netz“ keeps it', async ({
  browser,
}) => {
  const context = await browser.newContext({ ...MOBILE, baseURL: base });
  const page = await context.newPage();
  const phoneWorkers: string[] = [];
  page.on('worker', (w) => phoneWorkers.push(w.url()));
  page.on('pageerror', (error) => violations.push(`page error: ${error.message}`));
  page.on('console', (message) => {
    if (/Content Security Policy|CSP violation/i.test(message.text()))
      violations.push(message.text());
  });
  try {
    await openMap(page);
    await expect(page.getByTestId('network-page')).toHaveAttribute('data-view', 'list');
    await expect(page.getByTestId('network-search-top')).toBeVisible();
    await expect(canvas(page)).toHaveCount(0);
    await expect(page.getByTestId('network-row')).toHaveCount(
      Math.min(PAGE, net.edges.filter((e) => shownTotal(e) > 0).length),
    );
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await shot(page, '06-list-390');

    const order = byName('Order handling');
    await page.getByTestId('network-search-top').fill('Order handling');
    await page.getByTestId('network-search-top').press('Enter');
    await expect(page).toHaveURL(/[?&]focus=1/);
    await expect(canvas(page)).toHaveAttribute('data-view', 'focus');
    await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
    await expect(canvas(page)).toHaveAttribute('data-rule', 'stacked-capped');
    // decision 48: it opens at its fit in the mode of that zoom (printed)
    const fit = await zoom(page);
    const mode = await canvas(page).getAttribute('data-names');
    expect(mode).toBe(fit >= 0.85 ? 'lines' : 'line');
    const seen = await seeDrawing(page);
    expect(seen.captions.length).toBeGreaterThanOrEqual(2);
    console.log(
      report(
        `the focus view of „Order handling“ at its fit ${fit.toFixed(3)} (390 × 844, ${mode})`,
        expectDrawing(
          seen,
          net.nodes.map((n) => n.name),
        ),
      ),
    );
    // the sheet is collapsed to the process's name, the drawing fits the screen
    await expect(panel(page)).toContainText(order.name);
    const inside = await page.evaluate(() =>
      [...document.querySelectorAll('.analyzr-net .analyzr-net-box')].every((el) => {
        const r = el.getBoundingClientRect();
        return (
          r.left >= 0 &&
          r.right <= window.innerWidth &&
          r.top >= 0 &&
          r.bottom <= window.innerHeight
        );
      }),
    );
    expect(inside, 'every box on screen').toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    // no ELK for a focus view (M5 §4.7)
    expect(phoneWorkers).toEqual([]);
    await shot(page, '05-focus-390');
    // zoomed out, the stacked column: „und n weitere“ beside the lanes on its right, inside its
    // row and on no line wherever it shows, from 0.45 at least; below 0.3 the rows hide
    const rows = seen.captions.length;
    const zoomOut = page.getByRole('button', { name: 'Verkleinern' });
    for (let i = 0; i < 12 && (await zoom(page)) >= 0.3; i++) {
      await zoomOut.click();
      const z = await zoom(page);
      const out = await seeDrawing(page);
      if (z < 0.3) {
        expect(out.captions).toEqual([]);
        break;
      }
      if (z >= 0.45) expect(out.captions, `the text rows at ${z.toFixed(3)}`).toHaveLength(rows);
      console.log(
        report(
          `the phone's focus view at ${z.toFixed(3)}, ${out.captions.length} of ${rows} rows`,
          expectDrawing(
            out,
            net.nodes.map((n) => n.name),
          ),
        ),
      );
    }
    await page.getByRole('button', { name: 'Einpassen', exact: true }).click();

    // „Ganzes Netz“: ELK lays the overview out, which fits a phone only below 0.3
    await page.getByTestId('network-whole-floating').click();
    await expect(
      page
        .getByTestId('toast')
        .filter({ hasText: 'Das ganze Netz passt nicht auf diesen Bildschirm.' }),
    ).toBeVisible({ timeout: 30_000 });
    // the process stays, its focus view again; the button is gone
    await expect(page).toHaveURL(/[?&]focus=1/);
    await expect(page).toHaveURL(
      new RegExp(`[?&]process=${escape(encodeURIComponent(order.ref))}`),
    );
    await expect(canvas(page)).toHaveAttribute('data-view', 'focus');
    await expect(drawn(page)).toBeVisible();
    await expect(page.getByTestId('network-whole-floating')).toHaveCount(0);
    await expect(page.getByTestId('network-too-big')).toHaveCount(0);
    expect(phoneWorkers).toHaveLength(1);
  } finally {
    await context.close();
  }
});

/** Waits until the review screen's canvases are imported and the fonts loaded. */
async function reviewReady(page: Page): Promise<void> {
  await expect(page.getByTestId('review-details')).toBeVisible();
  const canvases = page.getByTestId('bpmn-canvas');
  await expect(canvases.first()).toBeVisible();
  for (let i = 0; i < (await canvases.count()); i += 1)
    await expect(canvases.nth(i)).toHaveAttribute('data-imported', 'true');
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(0, 0);
}

async function reviewColours(page: Page): Promise<Probe> {
  const pane = page.getByTestId('review-pane').first();
  const endpoint = pane.locator('.djs-element.analyzr-endpoint').first();
  await endpoint.click();
  await expect(endpoint).toHaveClass(/\bselected\b/);
  return probeBpmnColours(pane);
}

async function modelColours(page: Page): Promise<Probe> {
  const host = page.getByTestId('model-canvas');
  await expect(host.getByTestId('bpmn-canvas')).toHaveAttribute('data-imported', 'true');
  // a flow node of the process (no pool, lane or label)
  const task = host
    .locator(
      '.djs-shape:not([data-element-id^="Participant"]):not([data-element-id^="Lane"]):not([data-element-id$="_label"])',
    )
    .first();
  await task.dispatchEvent('click');
  await expect(task).toHaveClass(/\bselected\b/);
  await page.mouse.move(0, 0);
  return probeBpmnColours(host);
}

test('CSS check: bpmn-js keeps its colours on the review screen and in the model view after the map', async ({
  page,
}) => {
  const parcel = byName('Parcel shipping');
  const relation = net.edges.find((e) => e.from === parcel.ref && e.relations.length > 0)!
    .relations[0]!;
  const reviewPath = `/projects/${PROJECT}/review/${relation.id}`;
  const modelPath = `/projects/${PROJECT}/models/${parcel.model.key}`;
  await page.goto(reviewPath);
  await reviewReady(page);
  const reviewBefore = await reviewColours(page);
  expect(Object.keys(reviewBefore)).not.toContain('missing');
  await spaNavigate(page, modelPath);
  const modelBefore = await modelColours(page);
  expect(Object.keys(modelBefore)).not.toContain('missing');
  expect(modelBefore['selection outline stroke']).toBe('rgb(0, 119, 204)');

  // the map: diagram-js' stylesheet and the map's own load with its chunk
  await spaNavigate(page, MAP);
  await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
  await page.locator('.djs-element[data-element-id="node-0"]').click();
  await expect(page.getByTestId('network-process')).toBeVisible();

  await spaNavigate(page, reviewPath);
  await reviewReady(page);
  expect(await reviewColours(page)).toEqual(reviewBefore);
  await spaNavigate(page, modelPath);
  expect(await modelColours(page)).toEqual(modelBefore);
});

test('from the network request to the drawn overview (printed)', async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => {
    const w = window as unknown as { __drawnAt?: number };
    new MutationObserver(() => {
      if (
        w.__drawnAt === undefined &&
        document.querySelector('[data-testid=network-canvas][data-drawn=true]')
      )
        w.__drawnAt = performance.now();
    }).observe(document, { subtree: true, attributes: true, childList: true });
  });
  const rows: { request: number; drawn: number }[] = [];
  for (let i = 0; i < 7; i++) {
    await openMap(page);
    await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
    rows.push(
      await page.evaluate(() => {
        const request = (
          performance.getEntriesByType('resource') as PerformanceResourceTiming[]
        ).find((e) => /\/api\/v1\/projects\/[^/]+\/network$/.test(new URL(e.name).pathname))!;
        const at = (window as unknown as { __drawnAt: number }).__drawnAt;
        return { request: request.responseEnd - request.startTime, drawn: at - request.startTime };
      }),
    );
  }
  const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
  const drawnAt = rows.map((r) => r.drawn);
  console.log(
    `network request to the drawn overview, 7 loads (a new ELK worker each): median ` +
      `${median(drawnAt).toFixed(0)} ms (${Math.min(...drawnAt).toFixed(0)} to ` +
      `${Math.max(...drawnAt).toFixed(0)}); the request itself median ` +
      `${median(rows.map((r) => r.request)).toFixed(0)} ms`,
  );
});
