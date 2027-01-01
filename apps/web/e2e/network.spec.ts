import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { compareNames } from '@analyzr/contracts/network-layout';
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';

import { isGenericName, matchesName } from '../src/lib/generic-names';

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
 * note where the overview fits only below 0.3. Impact and paths (M5 S5, §3.2, §3.3, §4.8): „Was
 * betrifft eine Änderung?“ on „Kreditprüfung“ and „Order handling“ (§3.2's pins) and „Wovon hängt
 * der Prozess ab?“ on „Order handling“, each panel equal to the REST answer fetched here, in
 * content and order; „Weg suchen“ from „Order handling“ to „Rechnungsstellung“, „Mehr Wege als
 * gezeigt.“ and every „Kein Weg“ hint the landscape allows; a reload restoring each from the URL;
 * the marks on the drawing (the distance tag inside its own box, the outline or the tint, the
 * lines the analysis goes over) under decisions 47 and 48 at both fits, after „Vergrößern“, below
 * 0.3 and in the focus views at 1440 × 900 and 390 × 844; the hit's ring, the selection and the
 * marks told apart where they meet. After the look at the map (M5 §9 "The look at the map"), on
 * what shows and what a click reaches: the lines the filters hide, by hand and from the URL; every
 * line's width and dashes on screen; „n offen“ clear of the box above; „2×“ picking its own edge;
 * the phone's search card and its listed hits; long names in the edge view and „Liste“. „Schritt“
 * (M5 S6, §4.5, §9 "S6 as delivered"): a step with sub-steps and one with a single process lit as
 * an oracle over the chain's REST placements says, no box or line moved, decisions 47 and 48 at
 * both fits; „Liste“ with only the step's connections; a reload restoring `?step=`; the step beside
 * the filters, a selection, an impact, the search and the focus view, one dimming at a time; „Im
 * Prozessnetz zeigen“ from the step view and the crumb back; 390 × 844 with the sheet naming the
 * step; no word of a drawing where the window cannot show the overview; a sub-step under a long
 * name; a „Schritt“ that does not load. The last tests print the time from the network request to the drawn overview, from the
 * impact and paths requests to the panel and from choosing a step to the restyled drawing.
 * ANALYZR_SCREENSHOTS_DIR=<dir> saves `m5-*.png` there. Skips itself when no server answers, on
 * the demo and without the project.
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
  model: { key: string; name?: string | null };
  degree: { in: number; out: number };
  openEnds: { total: number };
  connected: boolean;
}
interface Edge {
  key: string;
  type: string;
  from: string;
  to: string;
  counts: { accepted: number; proposed: number; held: number; rejected: number; modelled: number };
  relations: { id: string; status: string; fromLabel?: string | null }[];
  relationCount?: number;
  keys: string[];
  keyCount: number;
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
/** A process as the panel and „Liste“ name it: with its „Kurzname“ where another has the name. */
const named = (n: Node) =>
  net.nodes.some((other) => other !== n && other.name === n.name)
    ? `${n.name} · ${n.model.key}`
    : n.name;
const title = (n: Node) =>
  n.poolName && n.poolName !== n.name ? `${named(n)} · Pool „${n.poolName}“` : named(n);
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

/**
 * Waits until `el` and what it holds run no CSS transition or animation (the phone's sheet slides
 * for a while after its handle's click), so a screenshot shows where it comes to rest.
 */
async function still(el: Locator): Promise<void> {
  await el.evaluate((node) =>
    Promise.all(node.getAnimations({ subtree: true }).map((a) => a.finished)).then(() => undefined),
  );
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
/** „Verkleinern“ until the zoom stays, `each` at every zoom on the way; answers where it stops. */
async function zoomOutAll(page: Page, each: (z: number) => Promise<void>): Promise<number> {
  for (let last = await zoom(page); ;) {
    await page.getByRole('button', { name: 'Verkleinern' }).click();
    const z = await zoom(page);
    if (z >= last) return last;
    await each(z);
    last = z;
  }
}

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
      const marked = (['holds', 'open'] as const).find((look) =>
        g.classList.contains(`analyzr-net-${look}`),
      );
      return {
        id: g.getAttribute('data-element-id')!,
        box,
        dimmed: g.classList.contains('analyzr-net-dim'),
        // an analysis's look (M5 S5), a search hit, the selection
        look: marked ?? null,
        hit: g.classList.contains('analyzr-net-hit'),
        selected: g.classList.contains('selected'),
        lines: shows(lines) ? [...lines.querySelectorAll('tspan')].map((t) => t.textContent) : null,
        // the name as its two lines hold it, shown or not: whole but past two lines
        full: [...lines.querySelectorAll('tspan')].map((t) => t.textContent ?? '').join(' '),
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
      'analyzr-net-mark': 'mark',
    } as const;
    // the text an overlay shows: its own text, not the screen reader's („ offen“, „Abstand “)
    const visibleText = (el: Element) =>
      [...el.childNodes]
        .filter((n) => !(n instanceof Element && n.classList.contains('analyzr-net-sr')))
        .map((n) => n.textContent ?? '')
        .join('');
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
          text: visibleText(el),
          look: el.dataset['look'] ?? null,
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
  // an analysis's distance tags (M5 S5): from 0.3 in place of the count tag, from 0.85 beside
  // „n offen“; none below 0.3, where no box shows its name
  const marks = shown('mark');
  if (seen.names === 'line') expect(badges, 'no „n offen“ on one line').toEqual([]);
  else expect(tags, 'no tag outside the one-line range').toEqual([]);
  if (seen.names === 'far') expect(marks, 'no distance below 0.3').toEqual([]);
  // each tag inside its own box, after its name, one per box, never on a dimmed box
  let room = Infinity;
  let roomAt = '';
  for (const t of [...tags, ...marks]) {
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
    if (b!.name && t.rect.left - b!.name.right < room) {
      room = t.rect.left - b!.name.right;
      roomAt = `${b!.line ?? b!.lines?.join(' ')} ${t.text}`;
    }
  }
  if (tags.length + marks.length > 0)
    expect(room, 'each name ends before its tag').toBeGreaterThanOrEqual(1);
  // one tag per box: a distance takes the count tag's place
  const owners = [...tags, ...marks].map((t) => t.owner);
  expect(new Set(owners).size, 'one tag per box').toBe(owners.length);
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
    marks: marks.length,
    badges: badges.length,
    room,
    roomAt,
    touching,
  };
}

/** One line of what `expectDrawing` found, for the log. */
const report = (at: string, s: ReturnType<typeof expectDrawing>) =>
  `${at}: ${s.cut} names cut with „…“, ${s.tags} tags, ` +
  (s.marks > 0 ? `${s.marks} distance tags, ` : '') +
  `${s.badges} „n offen“, ${s.overlays} ` +
  `overlays over no name, the smallest text „${s.smallest.text}“ ${s.smallest.px.toFixed(7)} px` +
  (s.tags + s.marks > 0
    ? `, the least room before a tag ${s.room.toFixed(1)} px („${s.roomAt}“)`
    : '') +
  (s.fromLine === null ? '' : `, „2×“ at most ${s.fromLine.toFixed(2)} px from its line`) +
  `, touching: ${s.touching.join(', ') || 'none'}`;

/**
 * Every line as it shows (B1, M2): whether it is drawn at all, its and its end's stroke on screen
 * (the computed width times the viewport's scale), and its dash and gap there, `null` for solid.
 */
const seeLines = (page: Page) =>
  page.evaluate(() => {
    const scale = document
      .querySelector<SVGGraphicsElement>('.analyzr-net svg .viewport')!
      .getCTM()!.a;
    return [
      ...document.querySelectorAll('.analyzr-net .djs-element[data-element-id^="edge-"]'),
    ].map((g) => {
      const line = g.querySelector<SVGElement>('.analyzr-net-line')!;
      const style = getComputedStyle(line);
      const dashes = style.strokeDasharray.split(/,\s*/).map((d) => parseFloat(d) * scale);
      return {
        id: g.getAttribute('data-element-id')!,
        shown: getComputedStyle(g).display !== 'none' && line.getClientRects().length > 0,
        status: line.dataset['status'],
        width: parseFloat(style.strokeWidth) * scale,
        ends: [...g.querySelectorAll('.analyzr-net-glyph')].map(
          (end) => parseFloat(getComputedStyle(end).strokeWidth) * scale,
        ),
        dashes: style.strokeDasharray === 'none' ? null : dashes,
      };
    });
  });
type Line = Awaited<ReturnType<typeof seeLines>>[number];
const shownIds = (lines: readonly Line[]) => lines.filter((l) => l.shown).map((l) => l.id);
/** How many of the network's edges pass „Status“ and „Art“, by the REST answer. */
const passing = (statuses: readonly ('accepted' | 'proposed' | 'held')[], types?: string) =>
  net.edges.filter(
    (e) =>
      (types === undefined || e.type === types) &&
      (e.type === 'flow' ? statuses.includes('accepted') : statuses.some((s) => e.counts[s] > 0)),
  ).length;

/**
 * What of `root` lies outside it or the window, its text included (which may leave its element,
 * but not one that cuts it), and what scrolls sideways or cuts its text.
 */
const outside = (root: Locator) =>
  root.evaluate((el) => {
    const frame = el.getBoundingClientRect();
    const [left, right] = [Math.max(0, frame.left), Math.min(window.innerWidth, frame.right)];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    const out: string[] = [];
    const wide: string[] = [];
    for (let node: globalThis.Node | null = el; node; node = walker.nextNode()) {
      const text = `${node.nodeName} ${(node.textContent ?? '').slice(0, 40)}`;
      const range = document.createRange();
      range.selectNodeContents(node);
      const cut =
        node.parentElement && getComputedStyle(node.parentElement).overflowX !== 'visible';
      const rects =
        node instanceof Element ? node.getClientRects() : cut ? [] : range.getClientRects();
      // 1.5 px: without font hinting a line broken inside a ligature („tt“) ends 1.3 px past its box
      if ([...rects].some((r) => r.width > 1 && (r.left < left - 0.5 || r.right > right + 1.5)))
        out.push(text);
      if (
        node instanceof Element &&
        node.clientWidth > 1 &&
        node.scrollWidth > node.clientWidth + 1 &&
        getComputedStyle(node).overflowX !== 'visible'
      )
        wide.push(text);
    }
    return { outside: out, wide };
  });

/**
 * The texts of the overlays whose box (diagram-js' `.djs-overlay`, untransformed at its anchor,
 * beside a tag or a badge where the lines leave a box) would catch a pointer at its centre: only
 * „2×“ may, which picks its own edge; elsewhere a click or a hover reaches the line or box below.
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
      .filter(({ x, y }) => {
        const top = document.elementFromPoint(x, y);
        return top?.closest('.djs-overlays') != null && !top.matches('.analyzr-net-count');
      })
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
    `${net.size.processes} Prozesse, ${passing(['accepted', 'proposed', 'held'])} Verbindungen`,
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
  // „Netz | Liste“, „Status“ and „Art“ in the header; the project's tabs are not on this page, the
  // project's name is the way back to them (owner decision 56)
  await expect(page.getByRole('navigation', { name: 'Projektbereiche' })).toHaveCount(0);
  await expect(page.getByTestId('canvas-back')).toHaveAttribute('href', `/projects/${PROJECT}`);
  await expect(page.getByTestId('network-status-chip')).toHaveText(/Status/);
  await expect(page.getByTestId('network-type-chip')).toHaveText(/Art/);
  await shot(page, '01-overview-1440');

  // „Vergrößern“ from the fit: still one line at 11 px (about 0.55, then 0.74), the names longer;
  // past 0.85 the two lines and „n offen“; „Verkleinern“ and the wheel stop at 0.3, where every
  // box still shows its name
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
  for (let i = 0; i < 12; i++) await zoomOut.click();
  expect(await zoom(page)).toBeCloseTo(0.3, 6);
  const middle = (await canvas(page).boundingBox())!;
  await page.mouse.move(middle.x + middle.width / 2, middle.y + middle.height / 2);
  await page.keyboard.down('Control');
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, 200);
  await page.keyboard.up('Control');
  expect(await zoom(page)).toBeCloseTo(0.3, 6);
  await expect(canvas(page)).toHaveAttribute('data-names', 'line');
  const least = expectDrawing(await seeDrawing(page), names, open);
  console.log(report('zoomed out as far as it goes, at 0.300', least));

  // a name cut with „…“ is its box's tooltip, from the element under the pointer up; a whole one
  // has none
  const tooltips = await page.evaluate(() =>
    [...document.querySelectorAll('.analyzr-net .djs-element[data-element-id^="node-"]')].map(
      (g) => {
        const r = g.querySelector('.analyzr-net-box')!.getBoundingClientRect();
        const at = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
        return {
          line: g.querySelector('.analyzr-net-line-name')!.textContent ?? '',
          reached: at?.closest('.djs-element') === g,
          title: g.querySelector(':scope > title')?.textContent ?? null,
        };
      },
    ),
  );
  expect(tooltips.filter((t) => t.line.endsWith('…')).length).toBe(least.cut);
  for (const t of tooltips)
    if (t.line.endsWith('…')) {
      expect(names, t.line).toContain(t.title);
      expect(t.reached, `the pointer over „${t.line}“ is on its box`).toBe(true);
    } else expect(t.title, t.line).toBe('');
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
  // those whose own name starts with it, then those that hold it, then the others, with why;
  // each in German order, as Enter picks the first
  const rank = (n: string) =>
    n.toLowerCase().startsWith('zahl') ? 0 : n.toLowerCase().includes('zahl') ? 1 : 2;
  expect([...names].sort((a, b) => rank(a) - rank(b) || compareNames(a, b))).toEqual(names);
  const rows = page.getByTestId('network-hits').getByRole('listitem');
  for (const [i, name] of names.entries())
    if (rank(name) === 2)
      await expect(rows.nth(i)).toHaveText(/(Modell|Kurzname|Nachricht|Signal|Auslöser) „.+“$/);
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

test('every process by its full name: the search’s first hit; two of one name with their „Kurzname“', async ({
  page,
}) => {
  await openMap(page);
  await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
  const hits = page.getByTestId('network-hits').getByRole('button');
  // of one name the shorter „Kurzname“ first: „einkauf/bestellfreigabe“ before its 2019 archive
  const ofName = (name: string) =>
    net.nodes
      .filter((n) => n.name === name)
      .sort((a, b) => a.model.key.length - b.model.key.length || (a.ref < b.ref ? -1 : 1));
  for (const node of net.nodes) {
    await page.getByTestId('network-search').fill(node.name);
    const twins = ofName(node.name).map(title);
    await expect
      .poll(async () => (await hits.allInnerTexts()).slice(0, twins.length), node.name)
      .toEqual(twins);
  }
  const pair = net.nodes.find((n) => named(n) !== n.name);
  expect(pair, 'two processes of one name').toBeDefined();
  const [first, second] = ofName(pair!.name) as [Node, Node];
  await page.getByTestId('network-search').fill(first.name);
  await page.getByTestId('network-search').press('Enter');
  await expect(page).toHaveURL(new RegExp(`process=${escape(encodeURIComponent(first.ref))}`));
  await page.getByTestId('network-back').click();
  // found by its „Kurzname“, which its title holds: not said again below it
  await page.getByTestId('network-search').fill(second.model.key);
  await expect(page.getByTestId('network-hits').getByRole('listitem')).toHaveText([title(second)]);
  await hits.getByText(title(second), { exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`process=${escape(encodeURIComponent(second.ref))}`));
});

test('a hand-edited link: the map without the parameters it cannot read', async ({ page }) => {
  const credit = encodeURIComponent(byName('Kreditprüfung').ref);
  for (const [link, kept] of [
    ['?q=2019&bogus=1', ''],
    ['?q=true&types=1&view=list', '?view=list'],
    [`?status=${encodeURIComponent('["accepted"]')}&unconnected=1`, '?unconnected=1'],
    // the default depth, not „1 Prozess aus dem Link gibt es nicht mehr.“
    [`?process=${credit}&impact=dependents&depth=99`, `?process=${credit}&impact=dependents`],
    // a step is an element id's text: no number, no list, not „1 Schritt aus dem Link …“
    ['?step=42&from=step', ''],
    [`?step=${encodeURIComponent('["step-vertrieb"]')}&view=list`, '?view=list'],
  ] as const) {
    await openMap(page, link);
    await expect(panel(page)).toBeVisible();
    expect(page.url(), link).toBe(`${base}${MAP}${kept}`);
    if (link.includes('depth'))
      await expect(page.getByTestId('network-impact-depth')).toHaveText('Tiefe: bis 3');
    await expect(page.getByTestId('toast')).toHaveCount(0);
  }
  // a step the chain does not have goes with one note, the rest of the link stays
  await openMap(page, '?step=gibt-es-nicht&from=step&view=list');
  await expect(page.getByTestId('toast')).toHaveText(/1 Schritt aus dem Link gibt es nicht mehr\./);
  await expect(page).toHaveURL(`${base}${MAP}?view=list`);
  await expect(page.getByTestId('network-step-toggle')).toHaveText('Alle Schritte');
});

test('„Status“ and „Art“ take their lines off the drawing: by hand, from the URL, after each redraw (B1)', async ({
  page,
}) => {
  await openMap(page);
  await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
  const all = await seeLines(page);
  const before = await seeDrawing(page);
  expect(all.every((l) => l.shown)).toBe(true);
  const proposed = passing(['proposed']) - net.edges.filter((e) => e.type === 'flow').length;
  expect(proposed, 'proposed relations to hide').toBeGreaterThan(0);
  const live = passing(['accepted', 'proposed', 'held']);
  const counts = page.getByTestId('network-counts');
  const accepted = passing(['accepted']);
  const some = `${net.size.processes} Prozesse, ${accepted} von ${live} Verbindungen`;

  // by hand: only „Angenommen“
  await page.getByTestId('network-status-chip').click();
  const popover = page.getByTestId('network-status-chip-popover');
  for (const status of ['Vorgeschlagen', 'Vorgemerkt'])
    await popover.getByRole('checkbox', { name: status }).click();
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/[?&]status=accepted(&|$)/);
  const byHand = await seeLines(page);
  const kept = shownIds(byHand);
  expect(kept).toHaveLength(accepted);
  expect(byHand.filter((l) => l.shown).every((l) => l.dashes === null)).toBe(true);
  // a hidden line is no target either: where it ran alone, a click reaches the empty canvas
  const gone = await page.evaluate(
    ({ lines, ids }) => {
      const hidden = lines.filter(([id]) => !ids.includes(id));
      const at = hidden.flatMap(([id, points]) =>
        points.map((p) => ({ id, ...p, on: document.elementFromPoint(p.x, p.y) })),
      );
      const caught = at.filter(
        ({ on }) =>
          on?.closest('.djs-element[data-element-id^="edge-"]') != null &&
          !ids.includes(on.closest('.djs-element')!.getAttribute('data-element-id')!),
      );
      const free = at.find(({ on }) => on?.matches('.analyzr-net svg') === true);
      return { caught: caught.length, free: free ? { x: free.x, y: free.y, id: free.id } : null };
    },
    { lines: before.lines, ids: kept },
  );
  expect(gone.caught, 'points of hidden lines a pointer still reaches').toBe(0);
  expect(gone.free, 'a hidden line’s point on the empty canvas').not.toBeNull();
  await page.mouse.click(gone.free!.x, gone.free!.y);
  await expect(page).not.toHaveURL(/[?&]edge=/);
  await expect(counts).toHaveText(some);
  await shot(page, '09-accepted-1440');

  // the same after a reload, the focus view and back, „Liste“ and back
  const same = async (at: string) => {
    await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
    await expect(canvas(page)).toHaveAttribute('data-view', 'overview');
    const seen = await seeLines(page);
    expect(shownIds(seen), at).toEqual(kept);
    expect(
      seen.map((l) => [l.id, l.status]),
      at,
    ).toEqual(byHand.map((l) => [l.id, l.status]));
  };
  await page.reload();
  await same('after a reload');
  await expect(counts).toHaveText(some);
  const order = byName('Order handling');
  await openMap(page, `?status=accepted&process=${encodeURIComponent(order.ref)}`);
  await page.getByTestId('network-focus').click();
  await expect(canvas(page)).toHaveAttribute('data-view', 'focus');
  await expect(drawn(page)).toBeVisible();
  const around = net.edges.filter(
    (e) =>
      (e.from === order.ref || e.to === order.ref) && (e.type === 'flow' || e.counts.accepted > 0),
  );
  expect(shownIds(await seeLines(page))).toHaveLength(around.length);
  await page.getByTestId('network-whole').click();
  await same('back from the focus view');
  await page.getByTestId('network-view-list').click();
  await expect(page.getByTestId('network-row')).toHaveCount(accepted);
  await page.getByTestId('network-view-net').click();
  await same('back from „Liste“');

  // the filter off again: every line as at first, its dashes too
  await page.getByTestId('network-status-chip').click();
  for (const status of ['Vorgeschlagen', 'Vorgemerkt'])
    await popover.getByRole('checkbox', { name: status }).click();
  await page.keyboard.press('Escape');
  await expect(page).not.toHaveURL(/[?&]status=/);
  const plain = (lines: readonly Line[]) =>
    lines.map(({ id, shown, status, dashes }) => ({ id, shown, status, dashed: dashes !== null }));
  expect(plain(await seeLines(page))).toEqual(plain(all));

  // „Art“ from the URL
  await openMap(page, '?types=call');
  await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
  const calls = passing(['accepted', 'proposed', 'held'], 'call');
  expect(calls).toBeGreaterThan(0);
  expect(shownIds(await seeLines(page))).toHaveLength(calls);
  await expect(counts).toHaveText(
    `${net.size.processes} Prozesse, ${calls} von ${live} Verbindungen`,
  );

  // on a connection whose line they take off, the panel says so
  const open = net.edges.find((e) => e.type === 'message' && e.counts.accepted === 0)!;
  await openMap(page, `?status=accepted&edge=${encodeURIComponent(open.key)}`);
  await expect(page.getByTestId('network-edge-hidden')).toHaveText(
    'In der Zeichnung blenden die Filter diese Verbindung aus.',
  );
  await shot(page, '19-hidden-edge-1440');
});

test('every line at least 1 px wide on screen, the hits’, the ways’ and the selected wider, dashes and dots open', async ({
  page,
}) => {
  // some proposed relations as „Vorgemerkt“: the landscape holds none, and dots close first
  await page.route(/\/api\/v1\/projects\/[^/]+\/network(\?|$)/, async (route) => {
    const response = await route.fetch();
    if (response.status() !== 200) return route.fulfill({ response });
    const answer = (await response.json()) as Network;
    const edges = answer.edges.map((e, i) =>
      i % 2 === 0 && e.counts.proposed > 0 && e.counts.accepted === 0
        ? { ...e, counts: { ...e.counts, held: e.counts.proposed, proposed: 0 } }
        : e,
    );
    await route.fulfill({ json: { ...answer, edges } });
  });
  const order = byName('Order handling');
  const LEAST = { hit: 1.5, way: 1.75, selected: 2 } as const;
  // a message's name finds its edge
  const message = net.edges.find((e) => e.type === 'message' && e.keys.length > 0)!.keys[0]!;
  const check = async (at: string) => {
    const lines = (await seeLines(page)).filter((l) => l.shown);
    const z = await zoom(page);
    expect(Math.min(...lines.map((l) => l.width)), at).toBeGreaterThanOrEqual(0.999);
    expect(Math.min(...lines.flatMap((l) => l.ends)), at).toBeGreaterThanOrEqual(0.999);
    for (const status of ['held', 'proposed'])
      expect(lines.filter((l) => l.status === status).length, `${at}: ${status}`).toBeGreaterThan(
        0,
      );
    for (const l of lines) {
      if (l.status === 'accepted') expect(l.dashes, `${at}: solid`).toBeNull();
      else {
        // the gap that stays open: a dot's round ends take its line's width off it
        const [dash, gap] = l.dashes!;
        const open = gap! - (l.status === 'held' ? l.width : 0);
        expect(open, `${at}: ${l.id}, ${l.status}, ${l.width} px wide`).toBeGreaterThanOrEqual(
          0.999,
        );
        expect(dash!, `${at}: ${l.id}`).toBeGreaterThanOrEqual(0.999);
      }
    }
    const widest = Math.max(...lines.map((l) => l.width));
    console.log(
      `${at} (zoom ${z.toFixed(3)}): lines ${Math.min(...lines.map((l) => l.width)).toFixed(2)} ` +
        `to ${widest.toFixed(2)} px on screen`,
    );
    return lines;
  };
  const classed = async (name: string) =>
    page
      .locator(`.analyzr-net .djs-element.${name}[data-element-id^="edge-"]`)
      .evaluateAll((all) => all.map((g) => g.getAttribute('data-element-id')!));
  for (const [width, height] of [
    [1440, 900],
    [1280, 800],
  ] as const) {
    await page.setViewportSize({ width, height });
    await openMap(page, `?q=${encodeURIComponent(message)}`);
    await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
    const at = `${width} × ${height}`;
    const lines = await check(at);
    const found = await classed('analyzr-net-hit');
    expect(found.length, 'a line the search found').toBeGreaterThan(0);
    for (const l of lines)
      if (found.includes(l.id)) expect(l.width, at).toBeGreaterThanOrEqual(LEAST.hit - 0.001);
    if (width === 1440) await shot(page, '10-held-1440');
    // selected, the widest: dotted lines first, whose gaps a wider line closed
    for (const status of ['held', 'proposed', 'accepted']) {
      const id = lines.find((l) => l.status === status)!.id;
      const on = await page.locator(`.djs-element[data-element-id="${id}"]`).evaluate((g) => {
        const path = g.querySelector<SVGGeometryElement>('.analyzr-net-line')!;
        const ctm = path.getScreenCTM()!;
        const length = path.getTotalLength();
        const reached: { x: number; y: number }[] = [];
        for (let i = 0; i <= length; i += 1) {
          const p = path.getPointAtLength(i);
          const s = new DOMPoint(p.x, p.y).matrixTransform(ctm);
          if (document.elementFromPoint(s.x, s.y)?.closest('.djs-element') === g)
            reached.push({ x: s.x, y: s.y });
        }
        return reached[Math.floor(reached.length / 2)] ?? null;
      });
      expect(on, `a point of ${id} a click reaches`).not.toBeNull();
      await page.mouse.click(on!.x, on!.y);
      await expect(page.locator('.djs-element.selected')).toHaveAttribute('data-element-id', id);
      const now = await check(`${at}, a ${status} line selected`);
      const selected = now.find((l) => l.id === id)!;
      expect(selected.width).toBeGreaterThanOrEqual(LEAST.selected - 0.001);
      expect(selected.width).toBe(Math.max(...now.map((l) => l.width)));
      if (width === 1440 && status === 'held') await shot(page, '11-held-selected-1440');
      await page.getByTestId('network-back').click();
    }
    await openMap(page, `?process=${encodeURIComponent(order.ref)}&impact=dependents`);
    await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.djs-element.analyzr-net-way').first()).toBeAttached();
    const ways = await classed('analyzr-net-way');
    for (const l of await check(`${at}, an impact`))
      if (ways.includes(l.id)) expect(l.width, at).toBeGreaterThanOrEqual(LEAST.way - 0.001);
  }
  const zoomOut = page.getByRole('button', { name: 'Verkleinern' });
  for (let i = 0; i < 3; i++) await zoomOut.click();
  await check('zoomed out as far as it goes');
  await openMap(page, `?process=${encodeURIComponent(order.ref)}&focus=1`);
  await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
  await check('the focus view');
  for (let i = 0; i < 12; i++) await zoomOut.click();
  expect(await zoom(page)).toBeCloseTo(0.3, 6);
  await check('the focus view zoomed out as far as it goes');
});

test('„n offen“ in the focus views: on its own box, clear of the box above and of every name', async ({
  page,
}) => {
  const zoomIn = page.getByRole('button', { name: 'Vergrößern' });
  let above = 0;
  for (const name of ['Order handling', 'Rechnungsstellung', 'Kreditprüfung']) {
    await openMap(page, `?process=${encodeURIComponent(byName(name).ref)}&focus=1`);
    await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
    for (let i = 0; i < 8 && (await zoom(page)) < 0.85; i++) await zoomIn.click();
    for (let i = 0; i < 3; i++) {
      const seen = await seeDrawing(page);
      const badges = seen.overlays.filter((o) => o.kind === 'badge');
      expect(badges.length, name).toBeGreaterThan(0);
      for (const b of badges) {
        const own = seen.boxes.find((x) => x.id === b.owner)!;
        const on = seen.boxes.filter((x) => {
          const o = overlap(b.rect, x.box);
          return x !== own && o.x > 0 && o.y > 0;
        });
        expect(
          on.map((x) => x.full),
          `„${b.text}“ of „${own.full}“ on another box`,
        ).toEqual([]);
        expect((b.rect.top + b.rect.bottom) / 2, 'on its box’s border').toBeCloseTo(own.box.top, 0);
        // boxes a gap apart above it, which „n offen“ used to reach into
        above += seen.boxes.filter(
          (x) =>
            x !== own &&
            Math.abs(x.box.left - own.box.left) < 1 &&
            own.box.top - x.box.bottom > 0 &&
            own.box.top - x.box.bottom < 20,
        ).length;
      }
      expectDrawing(
        seen,
        net.nodes.map((n) => n.name),
      );
      if (i === 0 && name === 'Order handling') await shot(page, '12-badges-focus-1440');
      await zoomIn.click();
    }
  }
  expect(above, 'an open-ends badge with a box right above it').toBeGreaterThan(0);
});

test('a click on „2×“ selects its own connection, a drag from it pans, at both fits (D42)', async ({
  page,
}) => {
  for (const [width, height] of [
    [1440, 900],
    [1280, 800],
  ] as const) {
    await page.setViewportSize({ width, height });
    await openMap(page);
    await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
    const counts = (await seeDrawing(page)).overlays.filter((o) => o.kind === 'count');
    expect(counts.length).toBe(net.edges.filter((e) => shownTotal(e) > 1).length);
    for (const c of counts) {
      await page.mouse.click((c.rect.left + c.rect.right) / 2, (c.rect.top + c.rect.bottom) / 2);
      await expect(page.locator('.djs-element.selected')).toHaveAttribute(
        'data-element-id',
        c.owner,
      );
      const key = new URL(page.url()).searchParams.get('edge');
      expect(`${shownTotal(net.edges.find((e) => e.key === key)!)}×`).toBe(c.text);
      await page.getByTestId('network-back').click();
      await expect(page.locator('.djs-element.selected')).toHaveCount(0);
    }
    // a drag that starts on one moves the drawing along and selects no edge and no text, which
    // the browser would drag instead from then on: the empty canvas still pans after it
    const at = async () => (await page.locator('.analyzr-net-count').first().boundingBox())!;
    const from = await at();
    const drag = async (x: number, y: number) => {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 60, y + 40, { steps: 6 });
      await page.mouse.up();
    };
    await drag(from.x + from.width / 2, from.y + from.height / 2);
    const area = (await canvas(page).boundingBox())!;
    await drag(area.x + area.width / 2, area.y + area.height - 60);
    const to = await at();
    expect([to.x - from.x, to.y - from.y].map(Math.round)).toEqual([120, 80]);
    expect(await page.evaluate(() => getSelection()?.toString())).toBe('');
    await expect(page.locator('.djs-element.selected')).toHaveCount(0);
    console.log(`${counts.length} „2×“ clicked at ${width} × ${height}, each its own edge`);
  }
});

test('a drag that ends over the panel or the header selects no text, and the next one pans', async ({
  page,
}) => {
  const at = () =>
    page.evaluate(() => {
      const m = document.querySelector<SVGGraphicsElement>('.analyzr-net svg .viewport')!.getCTM()!;
      return [Math.round(m.e), Math.round(m.f)] as const;
    });
  /** How far a drag moved the drawing, the pointer moved on after it: `[dx, dy]` when it pans. */
  const drag = async ([x, y]: readonly [number, number], [dx, dy]: readonly [number, number]) => {
    const before = await at();
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 12 });
    await page.mouse.up();
    // a drag the browser takes for one of selected text has no mouseup: the drawing follows then
    await page.mouse.move(x + dx - 30, y + dy + 30, { steps: 2 });
    const after = await at();
    return [after[0] - before[0], after[1] - before[1]];
  };
  const selected = () => page.evaluate(() => getSelection()?.toString().trim());
  const focus = `?focus=1&process=${encodeURIComponent(byName('Order handling').ref)}`;
  for (const [width, height] of [
    [1440, 900],
    [1280, 800],
  ] as const) {
    await page.setViewportSize({ width, height });
    for (const search of ['', focus])
      for (const [from, by] of [
        [[width - 718, height - 180] as const, [310, -20] as const],
        [[400, height - 250] as const, [-150, 330 - height] as const],
      ] as const) {
        const label = `${width} × ${height} ${search}: ${from.join()} by ${by.join()}`;
        await openMap(page, search);
        await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
        expect(await drag(from, by), label).toEqual(by);
        expect(await selected(), label).toBe('');
        expect(await drag([500, 500], [80, 40]), label).toEqual([80, 40]);
      }
  }
  // Ctrl+A takes none of the drawing's text; the panel's can still be selected
  await page.keyboard.press('Control+A');
  expect(await drag([500, 500], [80, 40])).toEqual([80, 40]);
  await page.getByTestId('network-process-name').click({ clickCount: 3 });
  expect(await selected()).toBe('Order handling');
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
  // the summary's names lead on to their processes
  await page
    .getByTestId('network-edge-summary')
    .getByRole('button', { name: 'Rechnungsstellung' })
    .click();
  await expect(page.getByTestId('network-process-name')).toHaveText('Rechnungsstellung');
  await expect(page.getByTestId('network-process-name')).toBeFocused();
  await expect(page).toHaveURL(new RegExp(`process=${escape(encodeURIComponent(billing.ref))}`));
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
  // least (where they showed before), inside it and on no box or line; it stops at 0.3, every
  // box with its name (N1)
  const least = await zoomOutAll(page, async (z) => {
    const seen = await seeDrawing(page);
    if (z >= 0.45) expect(seen.captions, `the text rows at ${z.toFixed(3)}`).toHaveLength(rows);
    console.log(
      report(
        `the focus view at ${z.toFixed(3)}, ${seen.captions.length} of ${rows} text rows`,
        expectDrawing(seen, names),
      ),
    );
  });
  expect(least).toBeCloseTo(0.3, 6);
  await expect(canvas(page)).toHaveAttribute('data-names', 'line');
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
    // row and on no line wherever it shows, from 0.45 at least; it stops at 0.3 too
    const rows = seen.captions.length;
    const least = await zoomOutAll(page, async (z) => {
      const out = await seeDrawing(page);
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
    });
    expect(least).toBeCloseTo(0.3, 6);
    // a small phone on its side needs less for the whole of it: its fit is the least there (N1),
    // below 0.3 without the text rows
    const whole = page.getByRole('button', { name: 'Einpassen', exact: true });
    await page.setViewportSize({ width: 800, height: 360 });
    await whole.click();
    const small = await zoom(page);
    expect(small).toBeGreaterThan(0.2);
    expect(small).toBeLessThan(0.3);
    expect((await seeDrawing(page)).captions).toEqual([]);
    await page.getByRole('button', { name: 'Vergrößern' }).click();
    expect(await zoom(page)).toBeGreaterThan(small);
    expect(await zoomOutAll(page, async () => {})).toBeCloseTo(small, 6);
    await page.setViewportSize(MOBILE.viewport);
    await whole.click();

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

test('390 × 844: every hit above „Liste“ is one tap away; the sheet’s handle counts what the filters show', async ({
  browser,
}) => {
  const context = await browser.newContext({ ...MOBILE, baseURL: base });
  const page = await context.newPage();
  page.on('pageerror', (error) => violations.push(`page error: ${error.message}`));
  try {
    await openMap(page);
    await page.getByTestId('network-search-top').fill('zahl');
    const hits = page.getByTestId('network-hits').getByRole('button');
    await expect(hits.nth(1)).toBeVisible();
    const names = await hits.allInnerTexts();
    expect(names.length).toBeLessThanOrEqual(5);
    expect(await outside(page.getByTestId('network-phone-search'))).toMatchObject({ outside: [] });
    await shot(page, '13-hits-390');
    // the second hit, which Enter never reached
    await hits.nth(1).tap();
    const second = net.nodes.find((n) => title(n) === names[1])!;
    await expect(page).toHaveURL(new RegExp(`process=${escape(encodeURIComponent(second.ref))}`));
    await expect(canvas(page)).toHaveAttribute('data-view', 'focus');
    await openMap(page, '?status=accepted');
    const live = passing(['accepted', 'proposed', 'held']);
    const accepted = passing(['accepted']);
    await expect(page.getByTestId('panel-handle')).toHaveText(
      `${net.size.processes} Prozesse, ${accepted} von ${live} Verbindungen`,
    );
  } finally {
    await context.close();
  }
});

test('390 × 844: the card of a net too big for the drawing stays on the screen, and its search leads on', async ({
  browser,
}) => {
  const context = await browser.newContext({ ...MOBILE, baseURL: base });
  const page = await context.newPage();
  page.on('pageerror', (error) => violations.push(`page error: ${error.message}`));
  try {
    // „Netz“ without a process: it does not fit, and the card with its search does
    await openMap(page, '?view=net');
    const card = page.getByTestId('network-too-big');
    await expect(card).toBeVisible({ timeout: 30_000 });
    await expect(card).toContainText('Das ganze Netz passt nicht auf diesen Bildschirm.');
    await expect(card.getByRole('button', { name: 'Liste zeigen' })).toBeVisible();
    // a hit with its pool, wider than the screen on one line, is cut inside the card, which it
    // pushed to 421 px
    const credit = byName('Kreditprüfung');
    await card.getByRole('searchbox').fill(credit.name);
    const hit = card.getByRole('button', { name: title(credit), exact: true });
    await expect(hit).toBeVisible();
    expect((await outside(card)).outside).toEqual([]);
    const box = (await card.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    await shot(page, '14-too-big-390');
    await card.getByRole('searchbox').fill('Order handling');
    await card.getByRole('button', { name: 'Order handling', exact: true }).tap();
    await expect(canvas(page)).toHaveAttribute('data-view', 'focus');
    await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
  } finally {
    await context.close();
  }
});

test('long names without a break wrap in the edge view, the way back and „Liste“', async ({
  page,
  browser,
}) => {
  const long = (name: string) => `${name.replace(/\s+/g, '')}${'Prozessschritt'.repeat(6)}`;
  const lengthen = (on: Page) =>
    on.route(/\/api\/v1\/projects\/[^/]+\/network(\?|$)/, async (route) => {
      const response = await route.fetch();
      if (response.status() !== 200) return route.fulfill({ response });
      const answer = (await response.json()) as Network;
      const nodes = answer.nodes.map((n) => ({ ...n, name: long(n.name) }));
      const edges = answer.edges.map((e) => ({
        ...e,
        relations: e.relations.map((r) => ({ ...r, fromLabel: long(r.fromLabel ?? 'Name') })),
      }));
      await route.fulfill({ json: { ...answer, nodes, edges } });
    });
  await lengthen(page);
  const parcel = byName('Parcel shipping');
  const edge = net.edges.find((e) => e.from === parcel.ref && e.relations.length > 0)!;
  const at = `process=${encodeURIComponent(parcel.ref)}&edge=${encodeURIComponent(edge.key)}`;
  const fine = { outside: [], wide: [] };
  await openMap(page, `?${at}`);
  await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('network-edge-summary')).toContainText(long('Parcel shipping'));
  expect(await outside(page.getByTestId('network-edge')), 'the edge view').toEqual(fine);
  const back = page.getByTestId('network-back');
  await expect(back).toContainText(long('Parcel shipping'));
  // the key's name beside it stays on one line, and a name's quotes on the name's lines
  expect((await back.locator('kbd').boundingBox())!.height).toBeLessThanOrEqual(24);
  const kbd = await back.locator('kbd').evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return range.getClientRects().length;
  });
  expect(kbd, 'lines of „Esc“').toBe(1);
  await expect(page.getByTestId('network-edge-summary').getByRole('button').first()).toHaveText(
    `„${long('Parcel shipping')}“`,
  );
  await shot(page, '15-long-edge-1440');
  for (const width of [1440, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await openMap(page, `?view=list&${at}`);
    await expect(page.getByTestId('network-row').first()).toBeVisible();
    expect(await outside(page.getByTestId('network-list')), `„Liste“ at ${width}`).toEqual(fine);
  }
  await shot(page, '16-long-list-1280');
  const context = await browser.newContext({ ...MOBILE, baseURL: base });
  try {
    const phone = await context.newPage();
    await lengthen(phone);
    await openMap(phone, `?${at}`);
    await expect(phone.getByTestId('network-row').first()).toBeVisible();
    expect(await outside(phone.getByTestId('network-list')), '„Liste“ at 390').toEqual(fine);
    if ((await panel(phone).getAttribute('data-sheet')) !== 'expanded')
      await phone.getByTestId('panel-handle').click();
    await still(panel(phone));
    expect(await outside(phone.getByTestId('network-edge')), 'the sheet').toEqual(fine);
    await shot(phone, '17-long-edge-390');
  } finally {
    await context.close();
  }
});

// ------------------------------------------------------------------ impact and paths (M5 S5)

type Direction = 'dependents' | 'dependencies';
type Certainty = 'holds' | 'open';
interface ImpactEntry {
  ref: string;
  name: string;
  distance: number;
  certainty: Certainty;
  via: { from: string; type: string; relationIds: string[] };
}
interface Impact {
  process: { ref: string; name: string };
  direction: Direction;
  depth: number;
  include: 'open' | 'accepted';
  reached: ImpactEntry[];
  reachedCount: number;
  openEnds: { relationId: string; type: string; status: string; atProcess: string }[];
  openEndCount: number;
  withheldByReplyRule: number;
  truncated: boolean;
}
interface Hop {
  from: string;
  to: string;
  type: string;
  edgeKey: string;
}
interface Paths {
  from: { ref: string; name: string };
  to: { ref: string; name: string };
  maxHops: number;
  include: 'open' | 'accepted';
  paths: { hops: Hop[]; needsOpen: boolean }[];
  pathCount: number;
  complete: boolean;
  hint: 'exists-with-open' | 'reverse-exists' | 'rejected-only' | null;
}

/** The panel's texts (M5 §4.8; `ANALYSIS_TEXTS`, `ANSWER_TEXTS`, `PATH_HINTS` in the web). */
const ANALYSIS = {
  dependents: 'Was betrifft eine Änderung?',
  dependencies: 'Wovon hängt der Prozess ab?',
  paths: 'Weg suchen',
  include: 'Nur über geltende Relationen',
  explain:
    'Ein Aufruf wirkt auf den Aufrufer zurück; Nachrichten, Signale und Auslöser wirken auf den Empfänger.',
  generic: 'über einen allgemeinen Namen',
  morePaths: 'Mehr Wege als gezeigt.',
  truncated: 'Die Suche endete vorzeitig; es können mehr sein.',
  noPathTruncated: 'Die Suche endete vorzeitig; es kann einen Weg geben.',
  go: 'Wege zeigen',
} as const;
const CERTAINTY: Record<Certainty, string> = { holds: 'gilt', open: 'nur über offene Relationen' };
const HINTS = {
  'exists-with-open': 'Über geltende Relationen gibt es keinen Weg, über offene schon.',
  'reverse-exists': 'In Gegenrichtung gibt es einen Weg.',
  'rejected-only': 'Nur über abgelehnte Relationen.',
} as const;
const TYPE_LABEL: Record<string, string> = {
  call: 'Aufruf',
  message: 'Nachricht',
  signal: 'Signal',
  trigger: 'Auslöser',
  manual: 'Manuell',
  flow: 'Im Modell',
};
/** Rows the impact view lists before „und n weitere“ (`IMPACT_ROWS_SHOWN`, §9 S5 D7). */
const IMPACT_ROWS = 20;

const NETWORK_API = `/api/v1/projects/${PROJECT}/network`;
async function restImpact(ref: string, direction: Direction, include = 'open'): Promise<Impact> {
  const response = await owner.get(
    `${NETWORK_API}/impact?process=${encodeURIComponent(ref)}&direction=${direction}&include=${include}`,
  );
  expect(response.ok(), `the impact of ${ref}`).toBe(true);
  return (await response.json()) as Impact;
}
async function restPaths(from: string, to: string, extra = ''): Promise<Paths> {
  const response = await owner.get(
    `${NETWORK_API}/paths?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}${extra}`,
  );
  expect(response.ok(), `the paths from ${from} to ${to}`).toBe(true);
  return (await response.json()) as Paths;
}

/**
 * The network edge an impact entry was reached over, by §3.2's table: a call against its arrow
 * for dependents (callee ⇒ caller) and along it for dependencies, every other type the other way.
 */
const viaKey = (direction: Direction, e: ImpactEntry) => {
  const against = (e.via.type === 'call') === (direction === 'dependents');
  const [from, to] = against ? [e.ref, e.via.from] : [e.via.from, e.ref];
  return `${e.via.type}|${from}|${to}`;
};

/**
 * A message's one name (§9 "S5 as delivered" D4): the label of the sending element its relations
 * share, as the edge view shows it, where all are listed; else its one key.
 */
function messageName(edge: Edge | undefined): string | undefined {
  if (edge === undefined) return undefined;
  const listed = edge.relations.length;
  const labels = new Set(edge.relations.map((r) => r.fromLabel?.trim() ?? ''));
  const [label] = labels;
  if (listed > 0 && (edge.relationCount ?? listed) === listed && labels.size === 1 && label)
    return label;
  return edge.keyCount === 1 ? edge.keys[0] : undefined;
}

/** §4.8's reason of a row, as §9 "S5 as delivered" D4 words it. */
function reasonOf(direction: Direction, e: ImpactEntry, edge: Edge | undefined): string {
  const nameOf = (ref: string) => net.nodes.find((n) => n.ref === ref)?.name ?? '';
  const other = `„${nameOf(e.via.from)}“`;
  const key = messageName(edge);
  const dependents = direction === 'dependents';
  const towards = `${dependents ? 'von' : 'an'} ${other}`;
  const named = (verb: string, what: string, unnamed: string) =>
    key === undefined
      ? `${verb} ${unnamed} ${towards}`
      : `${verb} ${what}„${key}“${e.distance > 1 ? ` ${towards}` : ''}`;
  switch (e.via.type) {
    case 'call':
      return dependents ? `ruft ${other} auf` : `wird von ${other} aufgerufen`;
    case 'message':
      return named(dependents ? 'empfängt' : 'sendet', '', 'eine Nachricht');
    case 'flow':
      return `${named(dependents ? 'empfängt' : 'sendet', '', 'eine Nachricht')} im Modell`;
    case 'signal':
      return named(dependents ? 'fängt' : 'sendet', 'das Signal ', 'ein Signal');
    case 'trigger':
      return dependents ? `startet, wenn ${other} endet` : `sein Ende startet ${other}`;
    default:
      return 'über eine manuelle Relation';
  }
}

/** An edge whose names are all known and all generic (§4.3, `isGenericName`). */
const genericOnly = (edge: Edge | undefined) =>
  edge !== undefined &&
  edge.keys.length > 0 &&
  edge.keyCount === edge.keys.length &&
  edge.keys.every((k) => isGenericName(k));

/** The impact view as the panel shows it, read from the DOM. */
const readImpact = (page: Page) =>
  page.getByTestId('network-impact').evaluate((root) => {
    const text = (sel: string) => root.querySelector(sel)?.textContent?.trim() ?? null;
    const groups = [...root.querySelectorAll('section')]
      .filter((s) => s.querySelector('[data-testid=network-impact-group]'))
      .map((s) => ({
        title: s.querySelector('h3')?.textContent?.trim() ?? '',
        rows: [...s.querySelectorAll('[data-testid=network-impact-row]')].map((r) => ({
          name: r.querySelector('button')?.textContent?.trim() ?? '',
          reason: r.querySelector('[data-testid=network-impact-reason]')?.textContent?.trim(),
          certainty: r.querySelector('[data-testid=network-certainty]')?.textContent?.trim(),
          generic: r.querySelector('[data-testid=network-impact-generic]') !== null,
        })),
      }));
    return {
      title: text('[data-testid=network-analysis-title]'),
      depth: text('[data-testid=network-impact-depth]'),
      none: text('[data-testid=network-impact-none]'),
      groups,
      more: text('[data-testid=network-impact-more]'),
      withheld: text('[data-testid=network-impact-withheld]'),
      openEnds: text('[data-testid=network-impact-open-ends] p'),
      explained: (root.textContent ?? '').includes(
        'Ein Aufruf wirkt auf den Aufrufer zurück; Nachrichten, Signale und Auslöser wirken auf den Empfänger.',
      ),
      include: root.querySelector('[data-testid=network-include]')?.getAttribute('aria-checked'),
    };
  });

/** What the panel must show for `answer` (§4.8, §9 S5 D4 and D7): its rows in its order. */
function impactPanelOf(answer: Impact) {
  const edges = new Map(net.edges.map((e) => [e.key, e]));
  const listed = answer.reached.slice(0, IMPACT_ROWS);
  const groups: { title: string; rows: ReturnType<typeof row>[] }[] = [];
  function row(e: ImpactEntry) {
    const edge = edges.get(viaKey(answer.direction, e));
    return {
      name: e.name,
      reason: reasonOf(answer.direction, e, edge),
      certainty: CERTAINTY[e.certainty],
      generic: genericOnly(edge),
    };
  }
  for (const e of listed) {
    const title = e.distance === 1 ? 'Direkt' : `Abstand ${e.distance}`;
    const last = groups.at(-1);
    if (last?.title === title) last.rows.push(row(e));
    else groups.push({ title, rows: [row(e)] });
  }
  const name = answer.process.name;
  return {
    title:
      answer.direction === 'dependents'
        ? `Ändert sich „${name}“, betrifft das:`
        : `„${name}“ hängt ab von:`,
    depth: `Tiefe: bis ${answer.depth}`,
    none:
      answer.reachedCount === 0
        ? answer.direction === 'dependents'
          ? `Eine Änderung betrifft bis Tiefe ${answer.depth} keinen anderen Prozess.`
          : `Der Prozess hängt bis Tiefe ${answer.depth} von keinem anderen ab.`
        : null,
    groups,
    more:
      answer.reachedCount > listed.length
        ? `und ${answer.reachedCount - listed.length} weitere`
        : null,
    withheld:
      answer.withheldByReplyRule > 0
        ? `Antworten an andere Anfragende zählen nicht weiter (${answer.withheldByReplyRule}).`
        : null,
    openEnds:
      answer.openEndCount > 0
        ? `Hier endet das Wissen: ${answer.openEndCount} ${answer.openEndCount === 1 ? 'Relation' : 'Relationen'} ohne Endpunkt.`
        : null,
    explained: true,
    include: answer.include === 'accepted' ? 'true' : 'false',
  };
}

/** The paths view as the panel shows it, read from the DOM. */
const readPaths = (page: Page) =>
  page.getByTestId('network-paths-view').evaluate((root) => {
    const text = (sel: string) => root.querySelector(sel)?.textContent?.trim() ?? null;
    return {
      title: text('[data-testid=network-analysis-title]'),
      hops: text('[data-testid=network-paths-hops]'),
      found: text('[data-testid=network-paths-found]'),
      paths: [...root.querySelectorAll('[data-testid=network-path]')].map((li) => ({
        // the chain's names and type icons in their order, then its certainty
        chain: [...li.querySelectorAll(':scope > span:first-child > *')].map((el) =>
          el.getAttribute('role') === 'img'
            ? `[${el.getAttribute('aria-label')}]`
            : (el.textContent?.trim() ?? ''),
        ),
        certainty: li.querySelector('[data-testid=network-certainty]')?.textContent?.trim(),
      })),
      more: text('[data-testid=network-paths-more]'),
      truncated: text('[data-testid=network-paths-truncated]'),
      none: text('[data-testid=network-no-path] p'),
      hint: text('[data-testid=network-path-hint]'),
      include: root.querySelector('[data-testid=network-include]')?.getAttribute('aria-checked'),
    };
  });

/** What the paths view must show for `answer` (§4.8, §9 S5 D7). */
function pathsPanelOf(answer: Paths) {
  const nameOf = (ref: string) =>
    ref === answer.from.ref
      ? answer.from.name
      : ref === answer.to.ref
        ? answer.to.name
        : (net.nodes.find((n) => n.ref === ref)?.name ?? '');
  const first = answer.paths[0];
  const links = (n: number) => `${n} ${n === 1 ? 'Verbindung' : 'Verbindungen'}`;
  const found =
    first === undefined
      ? null
      : (answer.complete ? '' : 'Mindestens ') +
        (answer.pathCount === 1
          ? `1 Weg über ${links(first.hops.length)}`
          : `${answer.pathCount} Wege, der kürzeste über ${links(first.hops.length)}`);
  return {
    title: `Von „${answer.from.name}“ nach „${answer.to.name}“`,
    hops: `Länge: bis ${links(answer.maxHops)}`,
    found,
    paths: answer.paths.map((p) => ({
      chain: [
        nameOf(p.hops[0]!.from),
        ...p.hops.flatMap((h) => [`[${TYPE_LABEL[h.type]}]`, nameOf(h.to)]),
      ],
      certainty: CERTAINTY[p.needsOpen ? 'open' : 'holds'],
    })),
    // „Mehr Wege als gezeigt.“ only where more were found than listed; a search cut short says so
    more: first !== undefined && answer.pathCount > answer.paths.length ? ANALYSIS.morePaths : null,
    truncated:
      answer.complete || (first !== undefined && answer.pathCount > answer.paths.length)
        ? null
        : first === undefined
          ? ANALYSIS.noPathTruncated
          : ANALYSIS.truncated,
    none:
      first === undefined ? `Kein Weg von „${answer.from.name}“ nach „${answer.to.name}“.` : null,
    hint: first === undefined && answer.hint ? HINTS[answer.hint] : null,
    include: answer.include === 'accepted' ? 'true' : 'false',
  };
}

/**
 * A box is `name`'s: the two lines it holds (shown or not, so at every zoom) are that name, whole
 * or cut with „…“ after the second line.
 */
function shows(box: Seen['boxes'][number], name: string): boolean {
  const squash = (s: string) => s.replace(/\s+/g, '');
  const shown = squash(box.full);
  return shown.endsWith('…') ? squash(name).startsWith(shown.slice(0, -1)) : squash(name) === shown;
}

/** A process the drawing marks for an analysis (§4.8, §9 S5 D2 and D3). */
interface Marked {
  name: string;
  distance: number | null;
  look: Certainty | null;
  target: boolean;
}

/**
 * The analysis on the drawing (§4.8, §9 S5 D2 and D3), boxes told apart by their names: every
 * drawn process the answer reaches has its look (`holds` or `open`; none for a paths' target no
 * path reaches), from 0.3 its tag inside its box with that look (an impact's distance, the
 * paths' „Ziel“), and is not dimmed; the start is selected and unmarked; every other process is
 * dimmed and unmarked; below 0.3, where no box shows a name, no tag. No box shows its count tag
 * while an analysis is shown (UX review: no number reads two ways). Returns the number of marked
 * boxes and of the boxes whose names match processes on both sides („Bestellfreigabe“ twice).
 */
function expectMarks(
  seen: Seen,
  start: string,
  reached: readonly Marked[],
): { marked: number; ambiguous: number } {
  expect(
    seen.overlays.filter((o) => o.kind === 'tag').map((o) => o.text),
    'no count tag beside an analysis',
  ).toEqual([]);
  let marked = 0;
  let ambiguous = 0;
  for (const b of seen.boxes) {
    if (b.selected) {
      expect(shows(b, start), `the selection is „${start}“`).toBe(true);
      expect(b.look, 'the start is never marked').toBeNull();
      continue;
    }
    const names = net.nodes.filter((n) => shows(b, n.name)).map((n) => n.name);
    const hits = reached.filter((r) => names.includes(r.name));
    if (hits.length > 0 && hits.length < names.length) {
      ambiguous += 1;
      continue;
    }
    const mark = seen.overlays.find((o) => o.kind === 'mark' && o.owner === b.id);
    const label = b.full;
    if (hits.length === 0) {
      expect(b.look, `„${label}“ unmarked`).toBeNull();
      expect(b.dimmed, `„${label}“ dimmed`).toBe(true);
      expect(mark, `no distance on „${label}“`).toBeUndefined();
      continue;
    }
    marked += 1;
    expect(b.dimmed, `„${label}“ not dimmed`).toBe(false);
    expect(
      hits.some((h) => h.look === b.look),
      `„${label}“ looks ${hits.map((h) => h.look).join(' or ')}`,
    ).toBe(true);
    const hit = hits.find((h) => h.look === b.look)!;
    const text = hit.distance !== null ? String(hit.distance) : hit.target ? 'Ziel' : null;
    if (text === null || seen.names === 'far') expect(mark, `no tag on „${label}“`).toBeUndefined();
    else {
      expect(mark?.text, `„${label}“'s tag`).toBe(text);
      expect(mark?.look, `„${label}“'s tag looks ${b.look ?? 'none'}`).toBe(b.look ?? 'none');
    }
  }
  return { marked, ambiguous };
}

/** The impact's reached processes as the drawing marks them. */
const impactMarksOf = (answer: Impact): Marked[] =>
  answer.reached.map((e) => ({
    name: e.name,
    distance: e.distance,
    look: e.certainty,
    target: false,
  }));
/**
 * The paths' processes after the start (§9 S5 D2): „gilt“ where a path through it needs no open
 * relation, else open; the target „Ziel“, also where no path reaches it (then without a look).
 */
const pathMarksOf = (answer: Paths): Marked[] => {
  const refs = answer.paths
    .flatMap((p) => p.hops.map((h) => h.to))
    .filter((ref, i, all) => ref !== answer.from.ref && all.indexOf(ref) === i);
  if (!refs.includes(answer.to.ref)) refs.push(answer.to.ref);
  return refs.map((ref) => {
    const through = answer.paths.filter((p) => p.hops.some((h) => h.to === ref));
    return {
      name: net.nodes.find((n) => n.ref === ref)!.name,
      distance: null,
      look: through.length === 0 ? null : through.some((p) => !p.needsOpen) ? 'holds' : 'open',
      target: ref === answer.to.ref,
    };
  });
};

/** The lines an analysis goes over: their count, and their stroke as drawn. */
const seeWays = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('.analyzr-net .djs-element.analyzr-net-way')].map((g) => {
      const line = getComputedStyle(g.querySelector('.analyzr-net-line')!);
      return {
        width: line.strokeWidth,
        dashed: line.strokeDasharray !== 'none',
        hit: g.classList.contains('analyzr-net-hit'),
        dimmed: g.classList.contains('analyzr-net-dim'),
      };
    }),
  );

/**
 * Where marks meet (§9 S5 D2): each box's look as painted, from its computed style: its border's
 * width and dashes, its fill, the border's width on screen (times the box's screen matrix), and
 * the search hit's ring outside it with the room on screen between the ring's stroke and the
 * border's.
 */
const seeLooks = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('.analyzr-net .djs-element[data-element-id^="node-"]')].map(
      (g) => {
        const box = g.querySelector<SVGGraphicsElement>('.analyzr-net-box')!;
        const ring = g.querySelector<SVGGraphicsElement>('.analyzr-net-ring')!;
        const b = getComputedStyle(box);
        const r = getComputedStyle(ring);
        const br = box.getBoundingClientRect();
        const rr = ring.getBoundingClientRect();
        const scale = box.getScreenCTM()!.a;
        const screen = parseFloat(b.strokeWidth) * scale;
        const ringScreen = parseFloat(r.strokeWidth) * ring.getScreenCTM()!.a;
        return {
          classes: ['selected', 'analyzr-net-hit', 'analyzr-net-holds', 'analyzr-net-open']
            .filter((c) => g.classList.contains(c))
            .join(' '),
          box: { width: b.strokeWidth, dashes: b.strokeDasharray, fill: b.fill, stroke: b.stroke },
          screen,
          ring: {
            visible: r.visibility === 'visible',
            dashes: r.strokeDasharray,
            outside: rr.left < br.left && rr.right > br.right && rr.top < br.top,
          },
          gap: br.left - screen / 2 - (rr.left + ringScreen / 2),
        };
      },
    ),
  );

/** The answer's way into the drawing: one line each for the impact's `via` edges. */
const viaKeys = (answer: Impact) => new Set(answer.reached.map((e) => viaKey(answer.direction, e)));

test('„Was betrifft eine Änderung?“ on „Kreditprüfung“ at 1440 × 900: the panel as answered, the marks by the zoom, a reload', async ({
  page,
}) => {
  const credit = byName('Kreditprüfung');
  const answer = await restImpact(credit.ref, 'dependents');
  // §3.2's pin: at distance 1 its askers „Dealer onboarding“ and „Order handling“, open, and
  // „Auskunftei-Schnittstelle“, which it asks, „gilt“ over the in-model flow
  expect(
    answer.reached
      .filter((e) => e.distance === 1)
      .map((e) => [e.name, e.certainty])
      .sort(),
  ).toEqual([
    ['Auskunftei-Schnittstelle', 'holds'],
    ['Dealer onboarding', 'open'],
    ['Order handling', 'open'],
  ]);
  await openMap(page, `?process=${encodeURIComponent(credit.ref)}`);
  await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
  const question = page.getByTestId('network-dependents');
  await expect(question).toHaveText(ANALYSIS.dependents);
  await question.click();
  await expect(page).toHaveURL(/[?&]impact=dependents(&|$)/);
  await expect(page.getByTestId('network-impact-row').first()).toBeVisible();
  // the heading takes the focus on the way in
  await expect(page.getByTestId('network-analysis-title')).toBeFocused();
  expect(await readImpact(page)).toEqual(impactPanelOf(answer));

  // the drawing: the reached processes marked, their distance inside their own box, the rest
  // dimmed; the lines the impact went over drawn darker (decisions 47 and 48 kept)
  const fit = await zoom(page);
  expect(fit).toBeGreaterThanOrEqual(0.3);
  expect(fit).toBeLessThan(0.85);
  const names = net.nodes.map((n) => n.name);
  const atFit = await seeDrawing(page);
  const marks = expectMarks(atFit, credit.name, impactMarksOf(answer));
  expect(marks.marked + marks.ambiguous).toBe(answer.reached.length);
  const s = expectDrawing(atFit, names);
  expect(s.marks).toBe(marks.marked);
  expect(s.touching).toEqual([]);
  console.log(report(`impact of „Kreditprüfung“ at the fit ${fit.toFixed(3)} (1440 × 900)`, s));
  const ways = await seeWays(page);
  expect(ways).toHaveLength(viaKeys(answer).size);
  // 2.5 px of the drawing, at least 1.75 px on screen
  for (const w of ways) {
    expect(parseFloat(w.width)).toBeCloseTo(Math.max(2.5, 1.75 / fit), 2);
    expect(w.dimmed).toBe(false);
  }
  expect(await pointerCatchers(page), 'no overlay catches a pointer').toEqual([]);
  await shot(page, 's5-01-impact-1440');

  // „Vergrößern“: one line with the distance before 0.85, then the two lines wrapped beside it
  const zoomIn = page.getByRole('button', { name: 'Vergrößern' });
  for (let i = 0; i < 7 && (await zoom(page)) < 1; i++) {
    await zoomIn.click();
    const z = await zoom(page);
    const seen = await seeDrawing(page);
    const m = expectMarks(seen, credit.name, impactMarksOf(answer));
    const r = expectDrawing(seen, names);
    expect(r.touching).toEqual([]);
    console.log(
      report(`after „Vergrößern“ at ${z.toFixed(3)} (${seen.names}, ${m.marked} marked)`, r),
    );
    if (i === 0) await shot(page, 's5-06-impact-zoomed-1440');
  }
  expect(await zoom(page)).toBeGreaterThanOrEqual(0.85);
  // a reload restores the analysis from the URL: the same panel, the same marks
  await page.reload();
  await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('network-impact-row').first()).toBeVisible();
  expect(await readImpact(page)).toEqual(impactPanelOf(answer));
  expectMarks(await seeDrawing(page), credit.name, impactMarksOf(answer));

  // Esc goes back to the process view, the focus on the question's button
  await page.getByTestId('network-analysis-title').press('Escape');
  await expect(page.getByTestId('network-process')).toBeVisible();
  await expect(page).not.toHaveURL(/[?&]impact=/);
  await expect(question).toBeFocused();
  // nothing marked any more: the selection and its neighbours as before, the count tags back
  const after = await seeDrawing(page);
  expect(after.overlays.filter((o) => o.kind === 'mark')).toEqual([]);
  if (after.names === 'line')
    expect(after.overlays.filter((o) => o.kind === 'tag').length).toBeGreaterThan(0);
});

test('„Was betrifft eine Änderung?“ and „Wovon hängt der Prozess ab?“ on „Order handling“: §3.2’s pins, „gilt“ only, a row', async ({
  page,
}) => {
  const order = byName('Order handling');
  // §3.2's pins: the dependents exclude „Dealer onboarding“ (only a reply of „Kreditprüfung“ to
  // another asker) and include „Auskunftei-Schnittstelle“ (which „Kreditprüfung“ asks)
  const dependents = await restImpact(order.ref, 'dependents');
  const reachedNames = dependents.reached.map((e) => e.name);
  expect(reachedNames).not.toContain('Dealer onboarding');
  expect(reachedNames).toContain('Auskunftei-Schnittstelle');
  expect(dependents.withheldByReplyRule).toBeGreaterThan(0);
  await openMap(page, `?process=${encodeURIComponent(order.ref)}`);
  await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('network-dependents').click();
  await expect(page.getByTestId('network-impact-row').first()).toBeVisible();
  expect(await readImpact(page)).toEqual(impactPanelOf(dependents));
  await expect(page.getByTestId('network-impact-withheld')).toBeVisible();
  const s1 = expectDrawing(
    await seeDrawing(page),
    net.nodes.map((n) => n.name),
  );
  console.log(report('dependents of „Order handling“ at the fit', s1));

  // „Nur über geltende Relationen“: asked again with include=accepted, replacing the URL
  await page.getByTestId('network-include').click();
  await expect(page).toHaveURL(/[?&]include=accepted(&|$)/);
  const accepted = await restImpact(order.ref, 'dependents', 'accepted');
  await expect(page.getByTestId('network-include')).toHaveAttribute('aria-checked', 'true');
  await expect.poll(async () => (await readImpact(page)).include).toBe('true');
  await expect(page.getByTestId('network-analysis-pending')).toHaveCount(0);
  expect(await readImpact(page)).toEqual(impactPanelOf(accepted));
  await page.getByTestId('network-include').click();
  await expect(page).not.toHaveURL(/[?&]include=/);

  // „Wovon hängt der Prozess ab?“: its callees „Kommissionierung und Verpackung“ and „Parcel
  // shipping“ at distance 1, „gilt“ (accepted calls, §1.1)
  await page.getByTestId('network-back').first().click();
  await expect(page.getByTestId('network-process')).toBeVisible();
  const dependencies = await restImpact(order.ref, 'dependencies');
  expect(
    dependencies.reached
      .filter((e) => e.distance === 1 && e.certainty === 'holds')
      .map((e) => e.name)
      .sort(compareNames),
  ).toEqual(['Kommissionierung und Verpackung', 'Parcel shipping']);
  await page.getByTestId('network-dependencies').click();
  await expect(page).toHaveURL(/[?&]impact=dependencies(&|$)/);
  await expect(page.getByTestId('network-impact-row').first()).toBeVisible();
  expect(await readImpact(page)).toEqual(impactPanelOf(dependencies));
  const seen = await seeDrawing(page);
  const marks = expectMarks(seen, order.name, impactMarksOf(dependencies));
  expect(marks.marked + marks.ambiguous).toBe(dependencies.reached.length);
  const s2 = expectDrawing(
    seen,
    net.nodes.map((n) => n.name),
  );
  expect(s2.touching).toEqual([]);
  console.log(report('dependencies of „Order handling“ at the fit', s2));
  expect(await seeWays(page)).toHaveLength(viaKeys(dependencies).size);
  await shot(page, 's5-02-dependencies-1440');

  // a row selects its process and leaves the analysis
  const first = dependencies.reached[0]!;
  await page.getByTestId('network-impact-row').first().getByRole('button').click();
  await expect(page).toHaveURL(mapOf(first.ref));
  await expect(page.getByTestId('network-process-name')).toHaveText(first.name);
});

test('the hit’s ring, the selection and the marks told apart where they meet (§9 S5 D2)', async ({
  page,
}) => {
  const credit = byName('Kreditprüfung');
  const answer = await restImpact(credit.ref, 'dependents');
  const px = (width: string) => parseFloat(width);
  // at 1440 × 900's fit and at 1280 × 800's (0.323), where the borders are thinnest on screen
  for (const size of [
    { width: 1440, height: 900 },
    { width: 1280, height: 800 },
  ]) {
    await page.setViewportSize(size);
    // „kredit“ finds the start; „order“ one reached open; „auskunft“ the one reached over „gilt“
    for (const q of ['kredit', 'order', 'auskunft']) {
      await openMap(page, `?process=${encodeURIComponent(credit.ref)}&impact=dependents&q=${q}`);
      await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('network-impact-row').first()).toBeVisible();
      const z = await zoom(page);
      const looks = await seeLooks(page);
      const selected = looks.find((l) => l.classes.includes('selected'))!;
      // the selection: 3 px of the drawing or 2 px on screen, whichever is more
      expect(px(selected.box.width)).toBeGreaterThanOrEqual(3);
      expect(selected.screen).toBeCloseTo(Math.max(3 * z, 2), 2);
      for (const l of looks.filter((x) => x.classes.includes('analyzr-net-hit'))) {
        // the hit's ring: dashed, outside the box and clear of its border, whatever the box shows
        expect(l.ring).toEqual({ visible: true, dashes: '5px, 3px', outside: true });
        expect(l.gap, `the ring clear of the border (${l.classes})`).toBeGreaterThan(0);
        expect(l.box.dashes, `the box of a hit (${l.classes}) is never dashed`).toBe('none');
      }
      const holds = looks.filter((x) => x.classes.includes('analyzr-net-holds'));
      const open = looks.filter((x) => x.classes.includes('analyzr-net-open'));
      expect(holds.length + open.length).toBeGreaterThan(0);
      // „gilt“: a solid outline on a white box, 2 px or 1 px on screen; open: a tinted box with a
      // 1 px border
      for (const l of holds) {
        expect(l.box.dashes).toBe('none');
        expect(l.screen).toBeCloseTo(Math.max(2 * z, 1), 2);
      }
      for (const l of open) expect(l.box).toMatchObject({ width: '1px', dashes: 'none' });
      for (const h of holds) for (const o of open) expect(h.box.fill).not.toBe(o.box.fill);
      // on screen the selection's border at least 1.5 times any mark's
      for (const l of [...holds, ...open])
        expect(selected.screen / l.screen).toBeGreaterThanOrEqual(1.5);
      const both = looks.filter(
        (x) =>
          x.classes.includes('analyzr-net-hit') &&
          (x.classes.includes('analyzr-net-holds') ||
            x.classes.includes('analyzr-net-open') ||
            x.classes.includes('selected')),
      );
      expect(both.length, `„${q}“ finds a marked or selected process`).toBeGreaterThan(0);
      console.log(
        `„${q}“ with the impact at ${size.width} × ${size.height} (zoom ${z.toFixed(3)}): ` +
          `selection ${selected.screen.toFixed(2)} px on screen, „gilt“ ` +
          `${holds.map((l) => l.screen.toFixed(2)).join('/')} px, the ring's room ` +
          `${looks
            .filter((l) => l.classes.includes('analyzr-net-hit'))
            .map((l) => l.gap.toFixed(2))
            .join('/')} px; ${both.map((b) => b.classes).join('; ')}`,
      );
      if (size.width === 1280 && q === 'kredit') await shot(page, 's5-07-told-apart-1280');
    }
  }
  expect(answer.reached.length).toBeGreaterThan(0);
});

test('long names without a break stay within the panel: rows, reasons and paths (adversarial review)', async ({
  page,
}) => {
  const credit = byName('Kreditprüfung');
  const order = byName('Order handling');
  const billing = byName('Rechnungsstellung');
  const long = (name: string) => `${name.replace(/\s+/g, '')}${'Prozessschritt'.repeat(6)}`;
  // the answers' names and the network's message labels and keys, each one word of 90 letters
  await page.route(/\/api\/v1\/projects\/[^/]+\/network\/impact\?/, async (route) => {
    const response = await route.fetch();
    if (response.status() !== 200) return route.fulfill({ response });
    const answer = (await response.json()) as Impact;
    await route.fulfill({
      json: { ...answer, reached: answer.reached.map((e) => ({ ...e, name: long(e.name) })) },
    });
  });
  await page.route(/\/api\/v1\/projects\/[^/]+\/network\/paths\?/, async (route) => {
    const response = await route.fetch();
    if (response.status() !== 200) return route.fulfill({ response });
    const answer = (await response.json()) as Paths;
    await route.fulfill({
      json: {
        ...answer,
        from: { ...answer.from, name: long(answer.from.name) },
        to: { ...answer.to, name: long(answer.to.name) },
      },
    });
  });
  await page.route(/\/api\/v1\/projects\/[^/]+\/network(\?|$)/, async (route) => {
    const response = await route.fetch();
    if (response.status() !== 200) return route.fulfill({ response });
    const answer = (await response.json()) as Network;
    await route.fulfill({
      json: {
        ...answer,
        edges: answer.edges.map((e) => ({
          ...e,
          keys: e.keys.map(long),
          relations: e.relations.map((r) => ({
            ...r,
            fromLabel: long(r.fromLabel ?? 'Nachricht'),
          })),
        })),
      },
    });
  });
  const overflow = (view: string) =>
    page.getByTestId('network-panel').evaluate((root, testid) => {
      const panel = root.getBoundingClientRect();
      const wide = [...root.querySelectorAll(`[data-testid=${testid}] *`)].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && (r.right > panel.right + 0.5 || r.left < panel.left - 0.5);
      });
      // what scrolls sideways (the panel's body did); a row's name cut with „…“ is meant
      const scrollers = [root, ...root.querySelectorAll('*')].filter(
        (el) =>
          el.scrollWidth > el.clientWidth + 1 &&
          ['auto', 'scroll'].includes(getComputedStyle(el).overflowX),
      );
      // the reasons and the chains' names wrap: none is cut
      const cut = [
        ...root.querySelectorAll(
          `[data-testid=${testid}] [data-testid=network-impact-reason], [data-testid=${testid}] [data-testid=network-path] span`,
        ),
      ].filter((el) => el.scrollWidth > el.clientWidth + 1);
      return {
        outside: wide.map((el) => (el.textContent ?? '').slice(0, 40)),
        scrolling: scrollers.map((el) => el.getAttribute('data-testid') ?? el.tagName),
        cut: cut.map((el) => (el.textContent ?? '').slice(0, 40)),
      };
    }, view);
  for (const [search, view, row] of [
    [
      `?process=${encodeURIComponent(credit.ref)}&impact=dependents`,
      'network-impact',
      'network-impact-row',
    ],
    [
      `?process=${encodeURIComponent(credit.ref)}&impact=dependencies`,
      'network-impact',
      'network-impact-row',
    ],
    [
      `?process=${encodeURIComponent(order.ref)}&to=${encodeURIComponent(billing.ref)}`,
      'network-paths-view',
      'network-path',
    ],
  ] as const) {
    await openMap(page, search);
    await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId(row).first()).toBeVisible();
    await expect(page.getByTestId(view)).toContainText('Prozessschritt'.repeat(6));
    expect(await overflow(view), search).toEqual({ outside: [], scrolling: [], cut: [] });
  }
  await shot(page, 's5-08-long-names-1440');
});

test('„Weg suchen“ from „Order handling“ to „Rechnungsstellung“: the paths as answered, „gilt“ only, a reload', async ({
  page,
}) => {
  const order = byName('Order handling');
  const billing = byName('Rechnungsstellung');
  const answer = await restPaths(order.ref, billing.ref);
  expect(answer.paths.length).toBeGreaterThan(0);
  await openMap(page, `?process=${encodeURIComponent(order.ref)}`);
  await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
  const open = page.getByTestId('network-paths-open');
  await expect(open).toHaveText(ANALYSIS.paths);
  await open.click();
  // „Nach …“: the other processes, the search folded as „Prozess suchen …“ folds it
  await expect(page.getByLabel('Nach …')).toBeFocused();
  await page.getByLabel('Nach …').fill('rechnungsst');
  const target = page.locator(
    `[data-testid=network-path-target][data-value=${JSON.stringify(billing.ref)}]`,
  );
  await expect(page.getByTestId('network-path-target')).toHaveCount(1);
  // a choice asks nothing yet; „Wege zeigen“ does (adversarial review)
  const go = page.getByTestId('network-paths-go');
  await expect(go).toHaveText(ANALYSIS.go);
  await expect(go).toBeDisabled();
  await target.click();
  await expect(target).toHaveAttribute('aria-checked', 'true');
  await expect(page).not.toHaveURL(/[?&]to=/);
  await go.click();
  await expect(page).toHaveURL(new RegExp(`[?&]to=${escape(encodeURIComponent(billing.ref))}`));
  await expect(page.getByTestId('network-path').first()).toBeVisible();
  expect(await readPaths(page)).toEqual(pathsPanelOf(answer));
  // the drawing: the processes on the paths marked by their look, „Ziel“ in the target's box, the
  // hops' lines darker, the rest dimmed
  const seen = await seeDrawing(page);
  const marks = expectMarks(seen, order.name, pathMarksOf(answer));
  expect(marks.marked + marks.ambiguous).toBe(pathMarksOf(answer).length);
  const s = expectDrawing(
    seen,
    net.nodes.map((n) => n.name),
  );
  expect(s.marks).toBe(seen.names === 'far' ? 0 : 1);
  console.log(report('paths „Order handling“ → „Rechnungsstellung“ at the fit', s));
  const hops = new Set(answer.paths.flatMap((p) => p.hops.map((h) => h.edgeKey)));
  expect(await seeWays(page)).toHaveLength(hops.size);
  await shot(page, 's5-03-path-1440');

  // a reload restores it
  await page.reload();
  await expect(page.getByTestId('network-path').first()).toBeVisible({ timeout: 30_000 });
  expect(await readPaths(page)).toEqual(pathsPanelOf(answer));

  // under a filter the panel keeps the whole answer and says what the drawing lacks of it
  const hiddenWays = page.getByTestId('network-analysis-hidden');
  await expect(hiddenWays).toHaveCount(0);
  await openMap(
    page,
    `?process=${encodeURIComponent(order.ref)}&to=${encodeURIComponent(billing.ref)}&status=accepted`,
  );
  await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('network-path').first()).toBeVisible();
  const off = [...hops].filter((key) => {
    const e = net.edges.find((x) => x.key === key)!;
    return e.type !== 'flow' && e.counts.accepted === 0;
  }).length;
  expect(off, 'an open connection on the paths').toBeGreaterThan(1);
  await expect(hiddenWays).toHaveText(
    `In der Zeichnung blenden die Filter ${off} Verbindungen dazu aus.`,
  );
  expect(await seeWays(page)).toHaveLength(hops.size - off);
  expect(await readPaths(page)).toEqual(pathsPanelOf(answer));
  await shot(page, '17-path-accepted-1440');
  await openMap(
    page,
    `?process=${encodeURIComponent(order.ref)}&to=${encodeURIComponent(billing.ref)}`,
  );
  await expect(page.getByTestId('network-path').first()).toBeVisible({ timeout: 30_000 });

  // „Nur über geltende Relationen“: no path over accepted relations, one over open ones
  await page.getByTestId('network-include').click();
  await expect(page).toHaveURL(/[?&]include=accepted(&|$)/);
  const accepted = await restPaths(order.ref, billing.ref, '&include=accepted');
  expect(accepted.hint).toBe('exists-with-open');
  await expect(page.getByTestId('network-path-hint')).toBeVisible();
  expect(await readPaths(page)).toEqual(pathsPanelOf(accepted));
  await expect(page.getByTestId('network-path-hint')).toHaveText(HINTS['exists-with-open']);
  // no path: the target keeps „Ziel“ (UX review), on the drawing laid out again after the reload
  await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
  const none = expectMarks(await seeDrawing(page), order.name, pathMarksOf(accepted));
  expect(none.marked + none.ambiguous).toBe(1);
  await shot(page, 's5-04-no-path-1440');
});

test('„Kein Weg“: each hint the landscape allows, and „Mehr Wege als gezeigt.“ (links with ?to= and ?maxHops=)', async ({
  page,
}) => {
  const reporting = byName('Management-Reporting');
  const closing = byName('Monatsabschluss');
  const credit = byName('Kreditprüfung');
  const dunning = byName('Mahnwesen');
  const cases: { from: Node; to: Node; extra: string; hint: Paths['hint'] | 'paths' }[] = [
    // only the other way round: „Monatsabschluss“ reaches „Management-Reporting“
    { from: reporting, to: closing, extra: '', hint: 'reverse-exists' },
    // no way either way: „Kein Weg …“ alone
    { from: reporting, to: credit, extra: '', hint: null },
    // more paths than the 10 listed, within 10 hops
    { from: closing, to: dunning, extra: '&maxHops=10', hint: 'paths' },
  ];
  for (const c of cases) {
    const answer = await restPaths(c.from.ref, c.to.ref, c.extra);
    if (c.hint === 'paths') {
      expect(answer.pathCount).toBeGreaterThan(answer.paths.length);
    } else {
      expect(answer.paths).toEqual([]);
      expect(answer.hint).toBe(c.hint);
    }
    await openMap(
      page,
      `?process=${encodeURIComponent(c.from.ref)}&to=${encodeURIComponent(c.to.ref)}${c.extra}`,
    );
    await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
    await expect(
      page.getByTestId(c.hint === 'paths' ? 'network-paths-more' : 'network-no-path'),
    ).toBeVisible();
    expect(await readPaths(page)).toEqual(pathsPanelOf(answer));
    console.log(
      `„${c.from.name}“ → „${c.to.name}“${c.extra}: ` +
        (c.hint === 'paths'
          ? `${answer.pathCount} paths, ${answer.paths.length} listed`
          : `no path, hint ${String(answer.hint)}`),
    );
  }
  // „Nur über abgelehnte Relationen.“ needs a rejected relation, which this landscape lacks
  const rejected = net.edges.reduce((n, e) => n + e.counts.rejected, 0);
  console.log(`rejected relations on ${PROJECT}: ${rejected} (the hint „rejected-only“ needs one)`);
  if (rejected === 0) return;
  test.info().annotations.push({ type: 'note', description: 'rejected relations present' });
});

test('390 × 844: the focus view with „Wovon hängt der Prozess ab?“, the marks, the sheet, a reload', async ({
  browser,
}) => {
  const context = await browser.newContext({ ...MOBILE, baseURL: base });
  const page = await context.newPage();
  page.on('pageerror', (error) => violations.push(`page error: ${error.message}`));
  page.on('console', (message) => {
    if (/Content Security Policy|CSP violation/i.test(message.text()))
      violations.push(message.text());
  });
  page.on('request', (request) => {
    const method = request.method();
    const path = new URL(request.url()).pathname;
    if (method !== 'GET' && method !== 'HEAD' && !(method === 'POST' && path === '/api/v1/session'))
      violations.push(`write: ${method} ${path}`);
  });
  try {
    const order = byName('Order handling');
    const answer = await restImpact(order.ref, 'dependencies');
    await openMap(page);
    await page.getByTestId('network-search-top').fill('Order handling');
    await page.getByTestId('network-search-top').press('Enter');
    await expect(page).toHaveURL(/[?&]focus=1/);
    await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
    await expect(canvas(page)).toHaveAttribute('data-rule', 'stacked-capped');
    await page.getByTestId('panel-handle').click();
    await expect(panel(page)).toHaveAttribute('data-sheet', 'expanded');
    await still(panel(page));
    await page.getByTestId('network-dependencies').click();
    await expect(page).toHaveURL(/[?&]impact=dependencies(&|$)/);
    await expect(page).toHaveURL(/[?&]focus=1/);
    await expect(page.getByTestId('network-impact-row').first()).toBeVisible();
    expect(await readImpact(page)).toEqual(impactPanelOf(answer));
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await still(panel(page));
    await shot(page, 's5-05b-focus-panel-390');
    // the drawing beside the collapsed sheet: the drawn neighbours it reaches marked
    await page.getByTestId('panel-handle').click();
    await expect(panel(page)).toHaveAttribute('data-sheet', 'collapsed');
    await still(panel(page));
    const fit = await zoom(page);
    const names = net.nodes.map((n) => n.name);
    const seen = await seeDrawing(page);
    const marks = expectMarks(seen, order.name, impactMarksOf(answer));
    expect(marks.marked).toBeGreaterThan(0);
    const s = expectDrawing(seen, names);
    expect(s.touching).toEqual([]);
    console.log(
      report(`the phone's focus view with the dependencies at its fit ${fit.toFixed(3)}`, s),
    );
    await shot(page, 's5-05-focus-390');
    await zoomOutAll(page, async (z) => {
      const out = await seeDrawing(page);
      expectMarks(out, order.name, impactMarksOf(answer));
      const r = expectDrawing(out, names);
      expect(r.touching).toEqual([]);
      console.log(report(`the phone's focus view with the dependencies at ${z.toFixed(3)}`, r));
    });
    // a reload restores the analysis and its focus view
    await page.reload();
    await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
    await expect(canvas(page)).toHaveAttribute('data-view', 'focus');
    expectMarks(await seeDrawing(page), order.name, impactMarksOf(answer));
    await page.getByTestId('panel-handle').click();
    await expect(page.getByTestId('network-impact-row').first()).toBeVisible();
    expect(await readImpact(page)).toEqual(impactPanelOf(answer));
    // under „Angenommen“ the panel says how many of the lines drawn went, not of those behind „und n
    // weitere“, and where „Status“ is: „Netz“ has no filters here
    const before = (await seeWays(page)).length;
    const via = viaKeys(answer);
    await openMap(page, `${new URL(page.url()).search}&status=accepted`);
    await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
    await page.getByTestId('panel-handle').click();
    const note = page.getByTestId('network-analysis-hidden');
    await expect(note).toBeVisible();
    const off = before - (await seeWays(page)).length;
    const all = net.edges.filter(
      (e) =>
        via.has(e.key) &&
        (e.from === order.ref || e.to === order.ref) &&
        e.type !== 'flow' &&
        e.counts.accepted === 0,
    ).length;
    expect(off, 'lines the filter hides').toBeGreaterThan(1);
    expect(all, 'and more behind „und n weitere“').toBeGreaterThan(off);
    await expect(note).toHaveText(
      `In der Zeichnung blenden die Filter der Ansicht „Liste“ ${off} Verbindungen dazu aus.`,
    );
    await still(panel(page));
    await shot(page, '18-hidden-390');
  } finally {
    await context.close();
  }
});

test('the focus view at 1440 × 900 with the dependencies of „Order handling“, by the zoom', async ({
  page,
}) => {
  const order = byName('Order handling');
  const answer = await restImpact(order.ref, 'dependencies');
  await openMap(page, `?process=${encodeURIComponent(order.ref)}&focus=1&impact=dependencies`);
  await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
  await expect(canvas(page)).toHaveAttribute('data-view', 'focus');
  await expect(page.getByTestId('network-impact-row').first()).toBeVisible();
  const names = net.nodes.map((n) => n.name);
  const check = async (z: number) => {
    const seen = await seeDrawing(page);
    const m = expectMarks(seen, order.name, impactMarksOf(answer));
    expect(m.marked).toBeGreaterThan(0);
    const r = expectDrawing(seen, names);
    expect(r.touching).toEqual([]);
    console.log(
      report(`the focus view with the dependencies at ${z.toFixed(3)} (${seen.names})`, r),
    );
  };
  await check(await zoom(page));
  await zoomOutAll(page, check);
});

test('the overview at 1280 × 800 with the dependencies of „Kreditprüfung“ (fit 0.323)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const credit = byName('Kreditprüfung');
  const answer = await restImpact(credit.ref, 'dependencies');
  await openMap(page, `?process=${encodeURIComponent(credit.ref)}&impact=dependencies`);
  await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
  await expect(canvas(page)).toHaveAttribute('data-view', 'overview');
  await expect(page.getByTestId('network-impact-row').first()).toBeVisible();
  expect(await readImpact(page)).toEqual(impactPanelOf(answer));
  const fit = await zoom(page);
  expect(fit).toBeGreaterThanOrEqual(0.3);
  const seen = await seeDrawing(page);
  const marks = expectMarks(seen, credit.name, impactMarksOf(answer));
  expect(marks.marked + marks.ambiguous).toBe(answer.reached.length);
  const s = expectDrawing(
    seen,
    net.nodes.map((n) => n.name),
  );
  expect(s.touching).toEqual([]);
  console.log(
    report(`dependencies of „Kreditprüfung“ at the fit ${fit.toFixed(3)} (1280 × 800)`, s),
  );
  expect(await pointerCatchers(page), 'no overlay catches a pointer').toEqual([]);
});

// ------------------------------------------------------------------ „Schritt“ (M5 S6)

interface ChainStep {
  elementId: string;
  name: string;
  depth: number;
  parentId: string | null;
  childIds: string[];
  path: string[];
}
interface ChainPlacement {
  elementId: string;
  stepLive: boolean;
  process: string;
  status: string;
}
interface Chain {
  steps: ChainStep[];
  placements: ChainPlacement[];
}

let chain: Chain | undefined;
/** The chain `main` as REST answers it (`GET …/value-chains/main`), read once. */
async function restChain(): Promise<Chain> {
  if (chain) return chain;
  const response = await owner.get(`/api/v1/projects/${PROJECT}/value-chains/main`);
  expect(response.ok(), 'the chain main').toBe(true);
  chain = (await response.json()) as Chain;
  return chain;
}
const stepNamed = (c: Chain, name: string): ChainStep => {
  const s = c.steps.find((x) => x.name === name);
  expect(s, `the step „${name}“`).toBeDefined();
  return s!;
};

/**
 * §4.5's rule, reckoned here from the REST answer: the processes with an accepted, proposed or
 * held placement on the step's live generation, on the step or one of its sub-steps, each with
 * its strongest placement there (accepted, then held, then proposed).
 */
function membersOf(c: Chain, elementId: string): Map<string, string> {
  const strength: Record<string, number> = { proposed: 1, held: 2, accepted: 3 };
  const below = new Set([elementId]);
  for (let grew = true; grew;) {
    grew = false;
    for (const s of c.steps)
      if (s.parentId !== null && below.has(s.parentId) && !below.has(s.elementId)) {
        below.add(s.elementId);
        grew = true;
      }
  }
  const out = new Map<string, string>();
  for (const p of c.placements) {
    if (!p.stepLive || !below.has(p.elementId) || strength[p.status] === undefined) continue;
    const before = out.get(p.process);
    if (before === undefined || strength[before]! < strength[p.status]!)
      out.set(p.process, p.status);
  }
  return out;
}
/** The step's processes on the map. */
const onMap = (members: ReadonlyMap<string, string>) => net.nodes.filter((n) => members.has(n.ref));
const MARK: Record<string, string | null> = {
  proposed: 'vorgeschlagen',
  held: 'vorgemerkt',
  accepted: null,
};
/** The drawn edges a step lights: those touching its processes, shown under the default filters. */
const litEdges = (members: ReadonlyMap<string, string>) =>
  net.edges.filter(
    (e) => e.from !== e.to && shownTotal(e) > 0 && (members.has(e.from) || members.has(e.to)),
  );
const plural = (n: number) => `${n} ${n === 1 ? 'Prozess' : 'Prozesse'}`;

/**
 * The drawing as a step leaves it: every box with its name as its two lines hold it (whole, or
 * cut with „…“ after them), whether it is dimmed, a search hit or selected, and where it stands
 * (diagram-js' transform of its group, in the drawing's coordinates); every edge shown, dimmed or
 * not; the zoom.
 */
const seeStepDrawing = (page: Page) =>
  page.evaluate(() => {
    const elements = (prefix: string) => [
      ...document.querySelectorAll<SVGGElement>(
        `.analyzr-net .djs-element[data-element-id^="${prefix}"]`,
      ),
    ];
    return {
      zoom:
        document.querySelector<SVGGraphicsElement>('.analyzr-net svg .viewport')?.getCTM()?.a ?? 0,
      boxes: elements('node-').map((g) => ({
        id: g.getAttribute('data-element-id')!,
        full: [...g.querySelectorAll('.analyzr-net-name tspan')]
          .map((t) => t.textContent ?? '')
          .join(' '),
        at: g.getAttribute('transform'),
        dimmed: g.classList.contains('analyzr-net-dim'),
        hit: g.classList.contains('analyzr-net-hit'),
        selected: g.classList.contains('selected'),
      })),
      edges: elements('edge-')
        .filter((g) => getComputedStyle(g).display !== 'none')
        .map((g) => ({
          id: g.getAttribute('data-element-id')!,
          d: g.querySelector('.analyzr-net-line')?.getAttribute('d') ?? '',
          dimmed: g.classList.contains('analyzr-net-dim'),
        })),
    };
  });
type StepDrawing = Awaited<ReturnType<typeof seeStepDrawing>>;

/** The ids of the drawn elements that are dimmed. */
const dimmedIds = (d: StepDrawing) =>
  [...d.boxes.filter((b) => b.dimmed), ...d.edges.filter((e) => e.dimmed)].map((x) => x.id).sort();

/**
 * The step's processes are the lit boxes, matched by name one to one (two processes may share a
 * name, „Bestellfreigabe“), every other box dimmed, and exactly the edges touching them lit.
 */
function expectStepLit(d: StepDrawing, members: ReadonlyMap<string, string>, at: string): void {
  expectLit(d, new Set(members.keys()), litEdges(members).length, at);
}

/** `refs` are the lit boxes, by name one to one, every other box dimmed; `edges` lines lit. */
function expectLit(d: StepDrawing, refs: ReadonlySet<string>, edges: number, at: string): void {
  const lit = d.boxes.filter((b) => !b.dimmed);
  const left = [...lit];
  const squash = (text: string) => text.replace(/\s+/g, '');
  const drawn = net.nodes.filter((n) => refs.has(n.ref));
  // whole names first, then names cut with „…“ after their two lines
  for (const n of drawn) {
    const whole = left.findIndex((b) => squash(b.full) === squash(n.name));
    const i =
      whole >= 0
        ? whole
        : left.findIndex(
            (b) => b.full.endsWith('…') && squash(n.name).startsWith(squash(b.full.slice(0, -1))),
          );
    expect(i, `${at}: „${n.name}“ lit`).toBeGreaterThanOrEqual(0);
    left.splice(i, 1);
  }
  expect(
    left.map((b) => b.full),
    `${at}: no other box lit`,
  ).toEqual([]);
  expect(d.boxes.filter((b) => b.dimmed)).toHaveLength(d.boxes.length - drawn.length);
  expect(
    d.edges.filter((e) => !e.dimmed),
    `${at}: the edges touching the step's processes lit`,
  ).toHaveLength(edges);
}

/** The search's hits as the page finds them (`searchNetwork`): processes and message edges. */
function searchHits(query: string): { refs: Set<string>; edges: Edge[] } {
  const refs = new Set<string>();
  for (const n of net.nodes)
    if (matchesName([n.name, n.poolName ?? '', n.model.name ?? '', n.model.key].join(' '), query))
      refs.add(n.ref);
  const edges = net.edges.filter(
    (e) => e.type !== 'call' && e.type !== 'manual' && e.keys.some((k) => matchesName(k, query)),
  );
  for (const e of edges) refs.add(e.from).add(e.to);
  return { refs, edges };
}

/** Every box and line where it stood: a step restyles and never lays out again (M5 §4.5). */
function expectUnmoved(before: StepDrawing, after: StepDrawing): void {
  const at = (d: StepDrawing): Record<string, string | null> =>
    Object.fromEntries([
      ...d.boxes.map((b): [string, string | null] => [b.id, b.at]),
      ...d.edges.map((e): [string, string] => [e.id, e.d]),
    ]);
  expect(after.boxes).toHaveLength(before.boxes.length);
  expect(at(after)).toEqual(at(before));
  expect(after.zoom).toBeCloseTo(before.zoom, 6);
}

/** The overlays shown, as owner and text: a step adds none (§9 S6 D3), dimmed boxes lose theirs. */
const overlayKeys = (seen: Seen) => seen.overlays.map((o) => `${o.owner} ${o.kind} ${o.text}`);

/** The panel's „Schritt“ as a chosen step shows it, from the REST answer (§9 S6). */
function stepPanelOf(members: ReadonlyMap<string, string>, shown = 10) {
  const nodes = onMap(members).sort(
    (a, b) => compareNames(a.name, b.name) || (a.ref < b.ref ? -1 : 1),
  );
  const marks = nodes.map((n) => MARK[members.get(n.ref)!] ?? null);
  const count = (m: string) => marks.filter((x) => x === m).length;
  const lone = nodes.filter((n) => !n.connected).length;
  const off = members.size - nodes.length;
  return {
    count:
      [
        nodes.length === 0
          ? 'Auf diesem Schritt liegt kein Prozess im Netz'
          : `${plural(nodes.length)} auf diesem Schritt`,
        ...['vorgeschlagen', 'vorgemerkt'].flatMap((m) =>
          count(m) > 0 ? [`${count(m)} ${m}`] : [],
        ),
        ...(lone > 0 ? [`${lone} ohne Verbindung`] : []),
      ].join(', ') +
      (off > 0 ? `; ${plural(off)} nicht im Netz` : '') +
      '.',
    rows: nodes.slice(0, shown).map((n, i) => ({
      name: title(n),
      mark: marks[i],
      label: marks[i] ? `${title(n)}, ${marks[i]}` : null,
    })),
  };
}
const readStepPanel = (page: Page) =>
  page.getByTestId('network-step').evaluate((root) => ({
    count: root.querySelector('[data-testid=network-step-count]')?.textContent?.trim() ?? null,
    rows: [...root.querySelectorAll('[data-testid=network-step-processes] li')].map((li) => {
      const button = li.querySelector('button')!;
      return {
        name: button.textContent?.trim() ?? '',
        mark: li.querySelector('span')?.textContent?.trim() ?? null,
        label: button.getAttribute('aria-label'),
      };
    }),
  }));

/**
 * The open picker without a search (§9 S6 D18): „Alle Schritte“, every top-level step, and under
 * the chosen one its sub-steps, each by its path with the number of the map's processes it
 * selects; the line says how many of the chain's steps that is.
 */
async function expectPicker(page: Page, c: Chain, chosen: string | null): Promise<void> {
  const options = page.getByTestId('network-step-option');
  await expect(options.first()).toHaveText('Alle Schritte');
  const listed = await options.evaluateAll((all) =>
    all.map((o) => ({ value: o.getAttribute('data-value')!, text: o.textContent ?? '' })),
  );
  const steps = listed.slice(1).map(({ value, text }) => {
    const s = c.steps.find((x) => x.elementId === value);
    expect(s, `the option ${value} is a live step`).toBeDefined();
    expect(text).toBe(`${s!.path.join(' › ')}${plural(onMap(membersOf(c, value)).length)}`);
    return s!;
  });
  const ids = (all: readonly ChainStep[]) => all.map((s) => s.elementId).sort();
  expect(ids(steps.filter((s) => s.parentId === null))).toEqual(
    ids(c.steps.filter((s) => s.parentId === null)),
  );
  const under = steps.filter((s) => s.parentId !== null);
  expect(ids(under)).toEqual(ids(c.steps.filter((s) => chosen !== null && s.parentId === chosen)));
  // right under it
  const at = steps.findIndex((s) => s.elementId === chosen);
  expect(steps.slice(at + 1, at + 1 + under.length)).toEqual(under);
  await expect(page.getByTestId('network-step-options-shown')).toHaveText(
    `${steps.length} von ${c.steps.length} gezeigt; die Suche findet auch die Unterschritte.`,
  );
}

/**
 * What the open picker's box shows of its options without scrolling: how many whole, whether it
 * cuts the next one (so the list reads as going on), and whether it shows them all.
 */
const seePickerBox = (page: Page) =>
  page.getByRole('radiogroup', { name: 'Schritt wählen' }).evaluate((box) => {
    const { top } = box.getBoundingClientRect();
    const rows = [...box.children].map((o) => o.getBoundingClientRect());
    const bottom = top + box.clientTop + box.clientHeight;
    const next = rows.find((r) => r.bottom > bottom + 1);
    return {
      whole: rows.filter((r) => r.top >= top && r.bottom <= bottom + 1).length,
      cut: next ? (bottom - next.top) / next.height : 0,
      all: box.scrollHeight <= box.clientHeight,
    };
  });

const stepToggle = (page: Page) => page.getByTestId('network-step-toggle');
const stepOption = (page: Page, elementId: string) =>
  page.locator(`[data-testid=network-step-option][data-value="${elementId}"]`);

/**
 * Chooses `s` in „Schritt“: the picker opened, its search narrowed by the step's name, then a
 * pointer's click on the option, or a click without a pointer (a screen reader's, which only
 * moves the choice, §9 S6 D2) and „Schritt zeigen“. The list closes, back on the button.
 */
async function chooseStep(page: Page, s: ChainStep, how: 'click' | 'go' = 'click') {
  const toggle = stepToggle(page);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await page.getByLabel('Schritt suchen').fill(s.name);
  const option = stepOption(page, s.elementId);
  if (how === 'click') await option.click();
  else {
    await option.dispatchEvent('click');
    await expect(option).toHaveAttribute('aria-checked', 'true');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await page.getByTestId('network-step-go').click();
  }
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle).toBeFocused();
  await expect(page).toHaveURL(new RegExp(`[?&]step=${escape(encodeURIComponent(s.elementId))}`));
  await expect(toggle).toHaveText(s.path.join(' › '));
}

test('„Schritt“ at 1440 × 900: a step with sub-steps and one with a single process, as the chain answers, no node moved', async ({
  page,
}) => {
  const c = await restChain();
  const sales = stepNamed(c, 'Vertrieb');
  const dunning = stepNamed(c, 'Mahnwesen');
  const salesMembers = membersOf(c, sales.elementId);
  const dunningMembers = membersOf(c, dunning.elementId);
  // the step with sub-steps holds no process itself: all of its come from its sub-steps
  expect(sales.childIds.length).toBeGreaterThan(0);
  expect(c.placements.filter((p) => p.elementId === sales.elementId)).toEqual([]);
  expect(onMap(salesMembers).length).toBeGreaterThan(1);
  expect(onMap(dunningMembers).map((n) => n.name)).toEqual(['Mahnwesen']);
  // every placement of the agent is a proposal (M5 §11): each process reads „vorgeschlagen“
  expect([...salesMembers.values()].every((s) => s === 'proposed')).toBe(true);

  await openMap(page);
  await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
  const toggle = stepToggle(page);
  await expect(toggle).toHaveText('Alle Schritte');
  await expect(toggle).toHaveAttribute('aria-label', 'Schritt: Alle Schritte');
  // above the counts and „Am stärksten verbunden“ (§4.3)
  const order = await page.getByTestId('network-overview').evaluate((root) => {
    const at = (id: string) =>
      [...root.querySelectorAll('[data-testid]')].findIndex(
        (el) => el.getAttribute('data-testid') === id,
      );
    return [at('network-step'), at('network-counts'), at('network-top')];
  });
  expect(order[0]).toBeGreaterThanOrEqual(0);
  expect(order).toEqual([...order].sort((a, b) => a - b));
  const before = await seeStepDrawing(page);
  expect(before.boxes.every((b) => !b.dimmed)).toBe(true);
  const plain = await seeDrawing(page);

  // the picker: „Alle Schritte“ and every top-level step; a sub-step by the search
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expectPicker(page, c, null);
  // every top-level step without scrolling, „Schritt zeigen“ below them
  expect(await seePickerBox(page)).toMatchObject({ all: true });
  await expect(page.getByTestId('network-step-go')).toBeInViewport({ ratio: 1 });
  await shot(page, 's6-01-step-picker-1440');
  await page.getByLabel('Schritt suchen').fill('mahn');
  await expect(stepOption(page, dunning.elementId)).toHaveText(
    `${dunning.path.join(' › ')}1 Prozess`,
  );
  // more matches than the list shows: how many there are
  await page.getByLabel('Schritt suchen').fill('e');
  const matching = c.steps.filter((s) => matchesName(s.path.join(' › '), 'e')).length;
  expect(matching).toBeGreaterThan(12);
  await expect(page.getByTestId('network-step-option')).toHaveCount(12);
  await expect(page.getByTestId('network-step-options-shown')).toHaveText(
    // „Alle Schritte“ matches too, and is no step
    `11 von ${matching} gezeigt; die Suche grenzt weiter ein.`,
  );
  // Esc closes the list without choosing
  await page.getByLabel('Schritt suchen').press('Escape');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page).not.toHaveURL(/[?&]step=/);

  // a step with sub-steps, chosen by a click on its option
  await chooseStep(page, sales);
  await expect(toggle).toHaveAttribute('aria-label', `Schritt: ${sales.path.join(' › ')}`);
  expect(await readStepPanel(page)).toEqual(stepPanelOf(salesMembers));
  await expect(page.getByTestId('network-step')).toContainText(
    'Blass ist, was nicht auf dem Schritt liegt und kein Treffer der Suche ist, solange nichts gewählt ist.',
  );
  const lit = await seeStepDrawing(page);
  expectStepLit(lit, salesMembers, '„Vertrieb“');
  expectUnmoved(before, lit);
  // decisions 47 and 48 at the fit: names on one line, the lit boxes' count tags inside them,
  // nothing below 11 px, no overlay over a name; the step adds no overlay, the dimmed lose theirs
  const fit = await zoom(page);
  expect(fit).toBeGreaterThanOrEqual(0.3);
  expect(fit).toBeLessThan(0.85);
  const withStep = await seeDrawing(page);
  const s = expectDrawing(
    withStep,
    net.nodes.map((n) => n.name),
    onMap(salesMembers).map((n) => n.openEnds.total),
  );
  expect(s.marks).toBe(0);
  expect(s.touching).toEqual([]);
  expect(overlayKeys(plain)).toEqual(expect.arrayContaining(overlayKeys(withStep)));
  expect(await pointerCatchers(page), 'no overlay catches a pointer').toEqual([]);
  console.log(report(`„Vertrieb“ at the fit ${fit.toFixed(3)} (1440 × 900)`, s));
  await shot(page, 's6-02-step-1440');

  // „Schritt einpassen“ fits the step's processes into the canvas
  await page.getByRole('button', { name: 'Schritt einpassen' }).click();
  await expect.poll(() => zoom(page)).toBeGreaterThan(fit);
  const fitted = await page.evaluate(() => {
    const area = document.querySelector('[data-testid=network-canvas]')!.getBoundingClientRect();
    return [...document.querySelectorAll('.analyzr-net .djs-element[data-element-id^="node-"]')]
      .filter((g) => !g.classList.contains('analyzr-net-dim'))
      .every((g) => {
        const r = g.querySelector('.analyzr-net-box')!.getBoundingClientRect();
        return (
          r.left >= area.left &&
          r.right <= area.right &&
          r.top >= area.top &&
          r.bottom <= area.bottom
        );
      });
  });
  expect(fitted, 'the step’s boxes inside the canvas').toBe(true);
  const z = await zoom(page);
  const near = expectDrawing(
    await seeDrawing(page),
    net.nodes.map((n) => n.name),
    onMap(salesMembers).map((n) => n.openEnds.total),
  );
  console.log(report(`„Vertrieb“ fitted at ${z.toFixed(3)}`, near));

  // a reload restores the step from the URL
  await page.reload();
  await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
  await expect(toggle).toHaveText(sales.path.join(' › '));
  await expect(page.getByTestId('network-step-count')).toBeVisible();
  const reloaded = await seeStepDrawing(page);
  expectStepLit(reloaded, salesMembers, '„Vertrieb“ after a reload');
  expectUnmoved(before, reloaded);
  expect(await readStepPanel(page)).toEqual(stepPanelOf(salesMembers));

  // under the chosen step its sub-steps
  await toggle.click();
  await expectPicker(page, c, sales.elementId);
  await expect(stepOption(page, sales.elementId)).toHaveAttribute('aria-checked', 'true');
  await shot(page, 's6-01b-step-picker-chosen-1440');
  await page.getByLabel('Schritt suchen').press('Escape');

  // a sub-step with a single process, chosen through „Schritt zeigen“
  await chooseStep(page, dunning, 'go');
  expect(await readStepPanel(page)).toEqual(stepPanelOf(dunningMembers));
  await expect(page.getByTestId('network-step-count')).toHaveText(
    '1 Prozess auf diesem Schritt, 1 vorgeschlagen.',
  );
  const single = await seeStepDrawing(page);
  expectStepLit(single, dunningMembers, '„Mahnwesen“');
  expectUnmoved(before, single);

  // „Alle Schritte“: nothing dimmed, every box where it was
  await toggle.click();
  await stepOption(page, '@all').click();
  await expect(page).not.toHaveURL(/[?&]step=/);
  await expect(toggle).toHaveText('Alle Schritte');
  const all = await seeStepDrawing(page);
  expect(all.boxes.every((b) => !b.dimmed)).toBe(true);
  expectUnmoved(before, all);
});

test('„Schritt“ at 1280 × 800 (fit 0.323): decisions 47 and 48 with a step', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const c = await restChain();
  const shipping = stepNamed(c, 'Versand');
  const members = membersOf(c, shipping.elementId);
  await openMap(page);
  await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
  const before = await seeStepDrawing(page);
  const plain = await seeDrawing(page);
  await chooseStep(page, shipping);
  const fit = await zoom(page);
  expect(fit).toBeGreaterThanOrEqual(0.3);
  expect(fit).toBeLessThan(0.394);
  const lit = await seeStepDrawing(page);
  expectStepLit(lit, members, '„Versand“');
  expectUnmoved(before, lit);
  const withStep = await seeDrawing(page);
  const s = expectDrawing(
    withStep,
    net.nodes.map((n) => n.name),
    onMap(members).map((n) => n.openEnds.total),
  );
  expect(s.touching).toEqual([]);
  expect(overlayKeys(plain)).toEqual(expect.arrayContaining(overlayKeys(withStep)));
  expect(await pointerCatchers(page), 'no overlay catches a pointer').toEqual([]);
  console.log(report(`„Versand“ at the fit ${fit.toFixed(3)} (1280 × 800)`, s));
  await shot(page, 's6-02b-step-1280');
  // the picker opens at the chosen step, also at the last of the top level, its sub-steps under it
  await stepToggle(page).click();
  const box = await seePickerBox(page);
  expect(box.whole).toBeGreaterThanOrEqual(10);
  expect(box.cut, 'the next option is cut').toBeGreaterThan(0.2);
  expect(box.cut).toBeLessThan(0.8);
  await expect(page.getByTestId('network-step-go')).toBeInViewport({ ratio: 1 });
  const last = (await page.getByTestId('network-step-option').last().getAttribute('data-value'))!;
  await expect(stepOption(page, last)).not.toBeInViewport();
  await openMap(page, `?step=${encodeURIComponent(last)}`);
  await expect(stepToggle(page)).not.toHaveText('Alle Schritte');
  await stepToggle(page).click();
  await expect(stepOption(page, last)).toBeInViewport({ ratio: 1 });
  await shot(page, 's6-01c-step-picker-last-1280');
});

test('„Liste“ under a step: only its connections, each proposed placement marked, paging anew', async ({
  page,
}) => {
  const c = await restChain();
  const sales = stepNamed(c, 'Vertrieb');
  const members = membersOf(c, sales.elementId);
  const nameOf = (ref: string) => named(net.nodes.find((n) => n.ref === ref)!);
  await openMap(page, '?view=list');
  const rows = page.getByTestId('network-row');
  await expect(rows).toHaveCount(PAGE);
  // the same steps as beside the drawing; the search's hits fold while the picker is open
  await page.getByTestId('network-search').fill('zahl');
  await expect(page.getByTestId('network-hits')).toBeVisible();
  await stepToggle(page).click();
  await expectPicker(page, c, null);
  await expect(page.getByTestId('network-hits')).toHaveCount(0);
  await expect(page.getByTestId('network-hit-count')).toBeVisible();
  await shot(page, 's6-03b-step-picker-list-1440');
  await page.getByLabel('Schritt suchen').press('Escape');
  await expect(page.getByTestId('network-hits')).toBeVisible();
  await page.getByTestId('network-search').fill('');
  await expect(rows).toHaveCount(PAGE);
  await page.getByTestId('network-list-more').click();
  await expect(page).toHaveURL(new RegExp(`[?&]shown=${2 * PAGE}`));
  await chooseStep(page, sales);
  // a step pages anew; „Am stärksten verbunden“ and „Offene Enden“ fold beside „Liste“ (§9 S6 D5)
  await expect(page).not.toHaveURL(/[?&]shown=/);
  await expect(page.getByTestId('network-top')).toHaveCount(0);
  await expect(page.getByTestId('network-step')).toContainText(
    '„Liste“ zeigt nur ihre Verbindungen.',
  );
  const expected = litEdges(members);
  expect(expected.length).toBeLessThanOrEqual(PAGE);
  await expect(page.getByRole('heading', { name: /^Verbindungen/ })).toHaveText(
    `Verbindungen${expected.length}`,
  );
  await expect(rows).toHaveCount(expected.length);
  const shownRows = await rows.evaluateAll((all) =>
    all.map((r) => ({
      label: r.querySelector('button')?.getAttribute('aria-label') ?? '',
      note: r.querySelector('td[colspan] span.block')?.textContent ?? null,
    })),
  );
  const labelOf = (e: Edge) => `${nameOf(e.from)} – ${TYPE_LABEL[e.type]} – ${nameOf(e.to)}`;
  expect(shownRows.map((r) => r.label).sort()).toEqual(expected.map(labelOf).sort());
  // each row names its ends that lie on the step proposed or held (§9 S6 „Liste“)
  const noteOf = (e: Edge) => {
    const marked = [...new Set([e.from, e.to])].flatMap((ref) => {
      const mark = MARK[members.get(ref) ?? 'accepted'];
      return mark ? [`${nameOf(ref)} ${mark}`] : [];
    });
    return marked.length > 0 ? `Auf dem Schritt: ${marked.join(', ')}` : null;
  };
  expect(shownRows.map((r) => `${r.label} | ${r.note}`).sort()).toEqual(
    expected.map((e) => `${labelOf(e)} | ${noteOf(e)}`).sort(),
  );
  // the shot from the list's top (it stays where „Weitere anzeigen“ was scrolled to)
  await page.getByTestId('network-list').evaluate((el) => {
    for (let a: Element | null = el; a; a = a.parentElement) a.scrollTop = 0;
  });
  await shot(page, 's6-03-step-list-1440');
  // with the filters: „Art“ only „Aufruf“ keeps the step's calls
  await page.getByTestId('network-type-chip').click();
  const types = page.getByTestId('network-type-chip-popover');
  for (const label of await types.locator('label').all()) {
    const box = label.getByRole('checkbox');
    if ((await label.innerText()).trim() !== 'Aufruf' && (await box.isChecked())) await box.click();
  }
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/[?&]types=call/);
  await expect(rows).toHaveCount(expected.filter((e) => e.type === 'call').length);
  await expect(page).toHaveURL(
    new RegExp(`[?&]step=${escape(encodeURIComponent(sales.elementId))}`),
  );
  // with the search: its hits take the place of the step's processes, and „Liste“ stays the step's
  await openMap(page, `?view=list&step=${encodeURIComponent(sales.elementId)}`);
  await expect(page.getByTestId('network-step-processes')).toBeVisible();
  await page.getByTestId('network-search').fill('zahl');
  const { refs, edges } = searchHits('zahl');
  await expect(page.getByTestId('network-hit-count')).toHaveText(
    `${refs.size} Treffer; die Liste zeigt ihre Verbindungen auf dem Schritt`,
  );
  await expect(page.getByTestId('network-step-processes')).toHaveCount(0);
  await expect(rows).toHaveCount(
    expected.filter((e) => refs.has(e.from) || refs.has(e.to) || edges.includes(e)).length,
  );
  await shot(page, 's6-03c-step-search-list-1440');
});

test('a step with „Status“ and „Art“: they hide, the step dims, and the panel tells each apart', async ({
  page,
}) => {
  const c = await restChain();
  const sales = stepNamed(c, 'Vertrieb');
  const members = membersOf(c, sales.elementId);
  const step = `step=${encodeURIComponent(sales.elementId)}`;
  const accepted = (e: Edge) => e.type === 'flow' || e.counts.accepted > 0;
  await openMap(page, `?status=accepted&${step}`);
  await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
  const seen = await seeStepDrawing(page);
  // the step's processes lit, also where the filter leaves them no line; the lines left as a
  // step dims them
  expectLit(seen, new Set(members.keys()), litEdges(members).filter(accepted).length, 'accepted');
  expect(seen.edges).toHaveLength(passing(['accepted']));
  // the counts follow the filters, the step's own line its processes
  await expect(page.getByTestId('network-counts')).toHaveText(
    `${net.size.processes} Prozesse, ${passing(['accepted'])} von ${passing(['accepted', 'proposed', 'held'])} Verbindungen`,
  );
  expect(await readStepPanel(page)).toEqual(stepPanelOf(members));
  await shot(page, 's6-08-step-accepted-1440');

  // a connection whose line the filter takes off, selected: the drawing shows neither it nor the
  // step, as without the step, and both notes say so
  const open = litEdges(members).find((e) => e.type === 'message' && e.counts.accepted === 0)!;
  const edge = `edge=${encodeURIComponent(open.key)}`;
  await openMap(page, `?status=accepted&${edge}`);
  await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
  const without = dimmedIds(await seeStepDrawing(page));
  await openMap(page, `?status=accepted&${edge}&${step}`);
  await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('network-edge-hidden')).toHaveText(
    'In der Zeichnung blenden die Filter diese Verbindung aus.',
  );
  await expect(page.getByTestId('network-step-note')).toHaveText(
    /^Auf dem Schritt „Vertrieb“: .+ vorgeschlagen\. Solange etwas gewählt ist, zeigt die Zeichnung den Schritt nicht\.$/,
  );
  expect(dimmedIds(await seeStepDrawing(page))).toEqual(without);
  await shot(page, 's6-09-step-hidden-edge-1440');
  // back: the step again
  await page.getByTestId('network-back').click();
  await expect(page.getByTestId('network-step-count')).toBeVisible();
  expectLit(
    await seeStepDrawing(page),
    new Set(members.keys()),
    litEdges(members).filter(accepted).length,
    'back',
  );
});

test('a step beside a selected process, an impact, the search and the focus view: one dimming at a time (§9 S6 D4)', async ({
  page,
}) => {
  const c = await restChain();
  const sales = stepNamed(c, 'Vertrieb');
  const members = membersOf(c, sales.elementId);
  const order = byName('Order handling');
  const credit = byName('Kreditprüfung');
  expect(members.get(order.ref)).toBe('proposed');
  expect(members.has(credit.ref)).toBe(false);
  const step = `step=${encodeURIComponent(sales.elementId)}`;
  const at = async (search: string) => {
    await openMap(page, search);
    await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
  };
  const DRAWING = 'Solange etwas gewählt ist, zeigt die Zeichnung den Schritt nicht.';

  // a selected process dims by its neighbours, as without the step; the panel says where it lies
  await at(`?process=${encodeURIComponent(order.ref)}`);
  const selected = dimmedIds(await seeStepDrawing(page));
  await at(`?process=${encodeURIComponent(order.ref)}&${step}`);
  await expect(page.getByTestId('network-step-note')).toHaveText(
    `Auf dem Schritt „Vertrieb“, vorgeschlagen. ${DRAWING}`,
  );
  expect(dimmedIds(await seeStepDrawing(page))).toEqual(selected);
  await shot(page, 's6-04-step-process-1440');
  await at(`?process=${encodeURIComponent(credit.ref)}&${step}`);
  await expect(page.getByTestId('network-step-note')).toHaveText(
    `Nicht auf dem Schritt „Vertrieb“. ${DRAWING}`,
  );

  // an impact marks and dims by its answer, as without the step (S5's marks unchanged)
  const answer = await restImpact(order.ref, 'dependents');
  await at(`?process=${encodeURIComponent(order.ref)}&impact=dependents`);
  await expect(page.getByTestId('network-impact-row').first()).toBeVisible();
  const impactOnly = await seeStepDrawing(page);
  const impactLooks = await seeLooks(page);
  await at(`?process=${encodeURIComponent(order.ref)}&impact=dependents&${step}`);
  await expect(page.getByTestId('network-impact-row').first()).toBeVisible();
  // the impact view says it too (S6's reviews)
  await expect(page.getByTestId('network-step-note')).toHaveText(
    `Auf dem Schritt „Vertrieb“, vorgeschlagen. ${DRAWING}`,
  );
  expect(await readImpact(page)).toEqual(impactPanelOf(answer));
  expect(dimmedIds(await seeStepDrawing(page))).toEqual(dimmedIds(impactOnly));
  expect(await seeLooks(page)).toEqual(impactLooks);
  const seen = await seeDrawing(page);
  const marks = expectMarks(seen, order.name, impactMarksOf(answer));
  expect(marks.marked + marks.ambiguous).toBe(answer.reached.length);
  expectDrawing(
    seen,
    net.nodes.map((n) => n.name),
  );
  // back to the process view, then to the overview: the step dims again, still in the URL
  await page.getByTestId('network-analysis-title').press('Escape');
  await expect(page.getByTestId('network-process')).toBeVisible();
  await page.getByTestId('network-back').click();
  await expect(page.getByTestId('network-overview')).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`[?&]${escape(step)}`));
  expectStepLit(await seeStepDrawing(page), members, '„Vertrieb“ after the impact');

  // the search: every hit stays lit with its ring, off the step too (S6's UX review: on a dimmed
  // box the ring kept 1.3:1 against the paper); the step dims the rest
  await at(`?q=zahl&${step}`);
  const hits = await page.getByTestId('network-hits').getByRole('button').count();
  expect(hits).toBeGreaterThan(0);
  const found = searchHits('zahl');
  expect(found.refs.size).toBe(hits);
  expect(
    [...found.refs].some((ref) => !members.has(ref)),
    'a hit off the step',
  ).toBe(true);
  const searched = await seeStepDrawing(page);
  expect(searched.boxes.filter((b) => b.hit)).toHaveLength(hits);
  expect(searched.boxes.filter((b) => b.hit && b.dimmed)).toEqual([]);
  const litByStep = litEdges(members);
  const litByHit = found.edges.filter(
    (e) => e.from !== e.to && shownTotal(e) > 0 && !litByStep.includes(e),
  );
  expectLit(
    searched,
    new Set([...members.keys(), ...found.refs]),
    litByStep.length + litByHit.length,
    '„Vertrieb“ with the search',
  );

  // the focus view dims by its own rule; the panel says where the process lies
  await at(`?process=${encodeURIComponent(order.ref)}&focus=1`);
  await expect(canvas(page)).toHaveAttribute('data-view', 'focus');
  const focus = dimmedIds(await seeStepDrawing(page));
  await at(`?process=${encodeURIComponent(order.ref)}&focus=1&${step}`);
  await expect(canvas(page)).toHaveAttribute('data-view', 'focus');
  await expect(page.getByTestId('network-step-note')).toHaveText(
    `Auf dem Schritt „Vertrieb“, vorgeschlagen. ${DRAWING}`,
  );
  expect(dimmedIds(await seeStepDrawing(page))).toEqual(focus);
  expectDrawing(
    await seeDrawing(page),
    net.nodes.map((n) => n.name),
  );
});

test('„Im Prozessnetz zeigen“ in the step view: the map with the step, its crumb back, a way out and in', async ({
  page,
}) => {
  const c = await restChain();
  const sales = stepNamed(c, 'Vertrieb');
  const members = membersOf(c, sales.elementId);
  const order = byName('Order handling');
  await page.goto(`/projects/${PROJECT}/value-chain/steps/${sales.elementId}`);
  await expect(page.getByTestId('step-view')).toBeVisible();
  const link = page.getByTestId('step-view-network');
  await expect(link).toHaveText('Im Prozessnetz zeigen');
  const href = new URL((await link.getAttribute('href'))!, base);
  expect(href.pathname).toBe(MAP);
  expect(Object.fromEntries(href.searchParams)).toEqual({ step: sales.elementId, from: 'step' });
  await shot(page, 's6-05-step-view-1440');
  await link.click();
  await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(
    new RegExp(`${escape(MAP)}\\?step=${escape(encodeURIComponent(sales.elementId))}&from=step$`),
  );
  const crumb = page.getByTestId('canvas-back');
  await expect(crumb).toHaveText('Vertrieb');
  // a screen reader hears a step, not a process of that name (S6's UX review)
  await expect(crumb).toHaveAttribute('aria-label', 'Schritt „Vertrieb“');
  await expect(stepToggle(page)).toHaveText('Vertrieb');
  expectStepLit(await seeStepDrawing(page), members, 'from the step view');
  await shot(page, 's6-06-map-from-step-1440');

  // a process of the step, the model view and back: the step and its way back stay
  await page
    .getByTestId('network-step-processes')
    .getByRole('button', { name: new RegExp(`^${escape(order.name)}`) })
    .click();
  await expect(page.getByTestId('network-process-name')).toHaveText(order.name);
  const open = new URL((await page.getByTestId('network-open-model').getAttribute('href'))!, base);
  expect(linkSearch(open.href)).toEqual({
    element: order.processId,
    from: 'network',
    process: order.ref,
    map: { step: sales.elementId, from: 'step' },
  });
  await page.getByTestId('network-open-model').click();
  await expect(page.getByTestId('model-view')).toBeVisible();
  await page.getByTestId('model-header').getByRole('link', { name: 'Prozessnetz' }).click();
  await expect(page.getByTestId('network-process-name')).toHaveText(order.name);
  await expect(page).toHaveURL(
    new RegExp(`[?&]step=${escape(encodeURIComponent(sales.elementId))}`),
  );
  await expect(page).toHaveURL(/[?&]from=step/);
  await expect(crumb).toHaveText('Vertrieb');
  // the crumb leads back to the step view
  await crumb.click();
  await expect(page.getByTestId('step-view')).toBeVisible();
  await expect(page).toHaveURL(`${base}/projects/${PROJECT}/value-chain/steps/${sales.elementId}`);
  await expect(page.getByTestId('step-view')).toContainText(sales.name);
});

test('390 × 844 with a step: „Liste“ keeps its connections, the sheet names the step, a process’s focus view', async ({
  browser,
}) => {
  const c = await restChain();
  const sales = stepNamed(c, 'Vertrieb');
  const members = membersOf(c, sales.elementId);
  const order = byName('Order handling');
  const context = await browser.newContext({ ...MOBILE, baseURL: base });
  const page = await context.newPage();
  page.on('pageerror', (error) => violations.push(`page error: ${error.message}`));
  page.on('console', (message) => {
    if (/Content Security Policy|CSP violation/i.test(message.text()))
      violations.push(message.text());
  });
  page.on('request', (request) => {
    const method = request.method();
    const path = new URL(request.url()).pathname;
    if (method !== 'GET' && method !== 'HEAD' && !(method === 'POST' && path === '/api/v1/session'))
      violations.push(`write: ${method} ${path}`);
  });
  try {
    await page.goto(`/projects/${PROJECT}/value-chain/steps/${sales.elementId}`);
    await page.getByTestId('step-view-network').click();
    await expect(page.getByTestId('network-page')).toHaveAttribute('data-view', 'list');
    const rows = page.getByTestId('network-row');
    await expect(rows).toHaveCount(litEdges(members).length);
    // every row here touches a process the step holds as a proposal: each says so
    for (const row of await rows.all())
      await expect(row).toContainText(/Auf dem Schritt: .+ vorgeschlagen/);
    // the collapsed sheet names the step, so „Liste“'s narrower rows are explained
    const panelEl = panel(page);
    await expect(panelEl).toHaveAttribute('data-sheet', 'collapsed');
    await expect(page.getByTestId('panel-handle')).toContainText(
      `Schritt „Vertrieb“: ${plural(onMap(members).length)}`,
    );
    await expect(page.getByTestId('canvas-back')).toHaveText('Vertrieb');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await shot(page, 's6-07-step-list-390');
    await page.getByTestId('panel-handle').click();
    await expect(panelEl).toHaveAttribute('data-sheet', 'expanded');
    await still(panelEl);
    expect(await readStepPanel(page)).toEqual(stepPanelOf(members, 7));
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await shot(page, 's6-07b-step-sheet-390');
    // Esc in the open picker closes the list, not the sheet, the focus back on its button (S6's
    // reviews: the sheet collapsed and the focus fell into its inert content)
    await stepToggle(page).click();
    await expect(stepToggle(page)).toHaveAttribute('aria-expanded', 'true');
    await expectPicker(page, c, sales.elementId);
    // half of the seventh option shows, so the list reads as going on, and „Schritt zeigen“ is there
    const box = await seePickerBox(page);
    expect(box.cut, 'the next option is cut').toBeGreaterThan(0.2);
    expect(box.cut).toBeLessThan(0.8);
    await expect(page.getByTestId('network-step-go')).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await shot(page, 's6-07c-step-picker-390');
    await page.keyboard.press('Escape');
    await expect(stepToggle(page)).toHaveAttribute('aria-expanded', 'false');
    await expect(panelEl).toHaveAttribute('data-sheet', 'expanded');
    await expect(stepToggle(page)).toBeFocused();
    // a process of the step opens its focus view; the panel says where it lies
    await page
      .getByTestId('network-step-processes')
      .getByRole('button', { name: new RegExp(`^${escape(order.name)}`) })
      .click();
    await expect(page).toHaveURL(/[?&]focus=1/);
    await expect(canvas(page)).toHaveAttribute('data-view', 'focus');
    await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
    await expect(canvas(page)).toHaveAttribute('data-rule', 'stacked-capped');
    await expect(page).toHaveURL(
      new RegExp(`[?&]step=${escape(encodeURIComponent(sales.elementId))}`),
    );
    const seen = await seeDrawing(page);
    expectDrawing(
      seen,
      net.nodes.map((n) => n.name),
    );
    await page.getByTestId('panel-handle').click();
    await expect(page.getByTestId('network-step-note')).toHaveText(
      'Auf dem Schritt „Vertrieb“, vorgeschlagen. Solange etwas gewählt ist, zeigt die Zeichnung den Schritt nicht.',
    );
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
  } finally {
    await context.close();
  }
});

test('a step where the window cannot show the overview: no word of a drawing beside the card', async ({
  page,
}) => {
  const c = await restChain();
  const sales = stepNamed(c, 'Vertrieb');
  const members = membersOf(c, sales.elementId);
  const step = `step=${encodeURIComponent(sales.elementId)}`;
  const filter = page.getByTestId('network-step');
  for (const width of [1100, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await openMap(page, `?view=net&${step}`);
    await expect(page.getByTestId('network-too-big')).toBeVisible({ timeout: 30_000 });
    const handle = page.getByTestId('panel-handle');
    if (width < 1024) await handle.click();
    await still(panel(page));
    await expect(filter).toContainText(/„Liste“ zeigt nur ihre Verbindungen\.$/);
    await expect(filter).not.toContainText('Blass ist');
    await shot(page, `s6-10-step-no-overview-${width}`);
    // a process of the step: its focus view, of which the note is true
    const order = byName('Order handling');
    await page
      .getByTestId('network-step-processes')
      .getByRole('button', { name: new RegExp(`^${escape(order.name)}`) })
      .click();
    await expect(canvas(page)).toHaveAttribute('data-view', 'focus');
    await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('network-step-note')).toHaveText(
      'Auf dem Schritt „Vertrieb“, vorgeschlagen. Solange etwas gewählt ist, zeigt die Zeichnung den Schritt nicht.',
    );
    // a connection chosen in „Liste“, then „Netz“: its view beside the card
    const edge = litEdges(members)[0]!;
    await openMap(page, `?view=net&edge=${encodeURIComponent(edge.key)}&${step}`);
    await expect(page.getByTestId('network-too-big')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('network-step-note')).toHaveText(
      /^Auf dem Schritt „Vertrieb“: .+ vorgeschlagen\.$/,
    );
  }
});

test('a sub-step under a long name shows its own: on the button and in the open list', async ({
  page,
}) => {
  const c = await restChain();
  const sales = stepNamed(c, 'Vertrieb');
  const sub = c.steps.filter((s) => s.parentId === sales.elementId).at(-1)!;
  const long =
    'Vertriebsprozessmanagementgesamtverantwortungskoordinierungsstelle für Neukunden im Großhandel und Filialgeschäft';
  await page.route(/\/api\/v1\/projects\/[^/]+\/value-chains\/main$/, async (route) => {
    const response = await route.fetch();
    const chain = (await response.json()) as { steps: ChainStep[] };
    const steps = chain.steps.map((s) => ({
      ...s,
      name: s.elementId === sales.elementId ? long : s.name,
      path: s.path.map((name, i) => (i === 0 && name === sales.name ? long : name)),
    }));
    await route.fulfill({ json: { ...chain, steps } });
  });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await openMap(page, `?view=list&step=${encodeURIComponent(sub.elementId)}`);
    const toggle = stepToggle(page);
    if (width < 1024) await page.getByTestId('panel-handle').click();
    await still(panel(page));
    await expect(toggle).toHaveText(`${long} › ${sub.name}`);
    await expect(toggle).toHaveAttribute('title', `${long} › ${sub.name}`);
    // the step above is cut, the step's own name whole and inside the button
    const cut = await toggle.evaluate((button) => {
      const right = button.getBoundingClientRect().right;
      return [...button.querySelector('span')!.children].map((el) => ({
        text: el.textContent,
        cut: el.scrollWidth > el.clientWidth,
        inside: el.getBoundingClientRect().right <= right,
      }));
    });
    expect(cut).toEqual([
      { text: long, cut: true, inside: true },
      { text: ` › ${sub.name}`, cut: false, inside: true },
    ]);
    await toggle.click();
    await expect(stepOption(page, sub.elementId)).toHaveAttribute('aria-checked', 'true');
    await expect(stepOption(page, sub.elementId)).toBeInViewport({ ratio: 1 });
    expect((await outside(page.getByTestId('network-step'))).outside).toEqual([]);
    await shot(page, `s6-11-step-long-${width}`);
  }
});

test('„Schritt“ that does not load says so in German', async ({ page }) => {
  await page.route('**/assets/network-steps-*.js', (route) => route.abort());
  await openMap(page);
  await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('network-step-error')).toHaveText(
    'Dieser Teil der Seite konnte nicht geladen werden. Prüf deine Verbindung und lade die Seite neu.',
  );
  await shot(page, 's6-12-step-not-loaded-1440');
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

test('from the impact and paths requests to the panel (printed)', async ({ page }) => {
  test.setTimeout(180_000);
  const order = byName('Order handling');
  const billing = byName('Rechnungsstellung');
  const ANSWERED =
    '[data-testid=network-impact-row], [data-testid=network-path], [data-testid=network-no-path]';
  // the first row's arrival, as an observer in the page sees it
  await page.addInitScript((selector) => {
    const w = window as unknown as { __rowAt?: number };
    new MutationObserver(() => {
      if (w.__rowAt === undefined && document.querySelector(selector))
        w.__rowAt = performance.now();
    }).observe(document, { subtree: true, childList: true });
  }, ANSWERED);
  const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
  const routes = [
    {
      what: 'impact (the dependencies of „Order handling“)',
      search: `?impact=dependencies`,
      path: /\/network\/impact$/,
      ask: async () => page.getByTestId('network-dependencies').click(),
    },
    {
      what: 'paths („Order handling“ → „Rechnungsstellung“)',
      search: `?to=${encodeURIComponent(billing.ref)}`,
      path: /\/network\/paths$/,
      ask: async () => {
        await page.getByTestId('network-paths-open').click();
        await page.getByLabel('Nach …').fill('rechnungsst');
        await page.getByTestId('network-path-target').click();
        await page.getByTestId('network-paths-go').click();
      },
    },
  ];
  const process = `?process=${encodeURIComponent(order.ref)}`;
  // from the request's start to the first row: asked on the drawn map (a click, its chunk from
  // the browser's cache), and from a link, where the answer comes while the overview is laid out
  const timing = (source: string) =>
    page.evaluate((pattern) => {
      const request = (
        performance.getEntriesByType('resource') as PerformanceResourceTiming[]
      ).find((e) => new RegExp(pattern).test(new URL(e.name).pathname))!;
      const at = (window as unknown as { __rowAt: number }).__rowAt;
      return { request: request.responseEnd - request.startTime, panel: at - request.startTime };
    }, source);
  for (const route of routes) {
    for (const how of ['asked on the drawn map', 'from a link'] as const) {
      const rows: { request: number; panel: number }[] = [];
      for (let i = 0; i < 7; i++) {
        if (how === 'from a link') await openMap(page, `${process}&${route.search.slice(1)}`);
        else {
          await openMap(page, process);
          await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
          await route.ask();
        }
        await expect(page.locator(ANSWERED).first()).toBeVisible({ timeout: 30_000 });
        rows.push(await timing(route.path.source));
      }
      const panelAt = rows.map((r) => r.panel);
      console.log(
        `${route.what}, ${how}: request to the panel, 7 loads: median ` +
          `${median(panelAt).toFixed(0)} ms (${Math.min(...panelAt).toFixed(0)} to ` +
          `${Math.max(...panelAt).toFixed(0)}); the request itself median ` +
          `${median(rows.map((r) => r.request)).toFixed(0)} ms`,
      );
    }
  }
});

test('from choosing a step to the restyled drawing (printed)', async ({ page }) => {
  test.setTimeout(120_000);
  const c = await restChain();
  const steps = [stepNamed(c, 'Vertrieb'), stepNamed(c, 'Beschaffung')];
  await openMap(page);
  await expect(drawn(page)).toBeVisible({ timeout: 30_000 });
  const rows: { dom: number; frame: number }[] = [];
  for (let i = 0; i < 7; i++) {
    const s = steps[i % 2]!;
    const dimmed = net.nodes.length - onMap(membersOf(c, s.elementId)).length;
    await stepToggle(page).click();
    await page.getByLabel('Schritt suchen').fill(s.name);
    // from the click on the option to the drawing's classes as the step sets them, and to the
    // frame after that, as an observer in the page sees them
    await page.evaluate((count) => {
      const w = window as unknown as { __step?: { click?: number; dom?: number; frame?: number } };
      w.__step = {};
      const done = () =>
        document.querySelectorAll(
          '.analyzr-net .djs-element.analyzr-net-dim[data-element-id^="node-"]',
        ).length === count;
      document.addEventListener(
        'click',
        (e) => {
          w.__step!.click = e.timeStamp;
        },
        { capture: true, once: true },
      );
      const observer = new MutationObserver(() => {
        if (w.__step!.click === undefined || !done()) return;
        w.__step!.dom = performance.now();
        observer.disconnect();
        requestAnimationFrame(() => (w.__step!.frame = performance.now()));
      });
      observer.observe(document.querySelector('.analyzr-net')!, {
        subtree: true,
        attributes: true,
        attributeFilter: ['class'],
      });
    }, dimmed);
    await stepOption(page, s.elementId).click();
    const at = await page
      .waitForFunction(
        () => (window as unknown as { __step: { frame?: number } }).__step.frame !== undefined,
      )
      .then(() =>
        page.evaluate(() => (window as unknown as { __step: Record<string, number> }).__step),
      );
    rows.push({ dom: at['dom']! - at['click']!, frame: at['frame']! - at['click']! });
  }
  const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
  const dom = rows.map((r) => r.dom);
  const frame = rows.map((r) => r.frame);
  console.log(
    `a step chosen to the restyled drawing, 7 choices: the classes set median ` +
      `${median(dom).toFixed(0)} ms (${Math.min(...dom).toFixed(0)} to ` +
      `${Math.max(...dom).toFixed(0)}), the next frame median ${median(frame).toFixed(0)} ms ` +
      `(${Math.min(...frame).toFixed(0)} to ${Math.max(...frame).toFixed(0)})`,
  );
});
