import type { NetworkEdgeType } from '@analyzr/client';
import {
  NETWORK_FIT_INSET,
  NETWORK_GEOMETRY_VERSION,
  NETWORK_NODE_HEIGHT,
  NETWORK_NODE_WIDTH,
  NETWORK_VIEWPORTS,
  type Box,
  type NetworkGeometry,
  type Viewport,
} from '@analyzr/contracts/network-layout';
import ELK from 'elkjs';
import { describe, expect, it, vi } from 'vitest';

import {
  GROUP_TITLE,
  boxAround,
  drawingState,
  leastZoom,
  drawnOverviewFits,
  edgeLabelPoint,
  focusDrawing,
  overviewDrawing,
  type Drawing,
  type DrawingState,
  type DrawnText,
} from '@/components/network/canvas/drawing';
import {
  CAPTION_INK_ASCENT,
  CAPTION_INK_DESCENT,
  CAPTION_MIN_ZOOM,
  CAPTION_SIZE,
  CAPTION_X,
  ELLIPSIS,
  LABEL_PX,
  NAME_FONT,
  ONE_LINE_MIN_ZOOM,
  OVERLAY_BORDER,
  OVERLAY_LINE_HEIGHT,
  OVERLAY_PADDING_X,
  TAG_GAP,
  TAG_HEIGHT,
  TAG_INSET,
  TAG_LINE_HEIGHT,
  TAG_PADDING_X,
  TWO_LINES_MIN_ZOOM,
  ZOOM_ROUNDING,
  captionFontSize,
  lineFontSize,
  lineRoom,
  linesRoom,
  markText,
  nameMode,
  oneLineName,
  overlaySize,
  tagText,
  tagWidth,
  textTagWidth,
  wrapName,
  type Measure,
} from '@/components/network/canvas/labels';
import {
  FIT_MAX_SCALE,
  chooseFocusLayout,
  createLayouter,
  fitViewbox,
  layoutCacheKey,
  stripLayout,
  type ElkWorker,
} from '@/components/network/canvas/layout';
import {
  BADGE_INSET,
  OVERLAY_GAP,
  OVERLAY_TYPE,
  applyOverlays,
  badgeAnchor,
  centredRect,
  countPlaces,
  countReach,
  countRect,
  countTag,
  countText,
  createOverlayZoom,
  markTag,
  openEndsText,
  tagAnchor,
  type CountSide,
  type OverlayView,
} from '@/components/network/canvas/overlays';
import {
  captionBaseline,
  createNameZoom,
  drawNode,
  drawText,
  lineBaseline,
  nameBaseline,
  setLineStatus,
  ZOOM_PROPERTY,
} from '@/components/network/canvas/renderer';
import { LINE_DASH, LINE_END, edgeGlyphs, type Glyph } from '@/components/network/edge-style';
import type { NetworkMark } from '@/components/network/network-canvas-types';
import { CANVAS_CHROME, fitArea, freeViewport } from '@/components/network/free-canvas';
import { drawnCount, drawnStatus, type NetworkFilters } from '@/lib/network';

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { networkEdge, networkMember, networkNode, processNetwork } from './support/fixtures';

/**
 * The process network canvas without a browser (M5 §4.4–§4.7): line ends and dashes, names in
 * two lines, the focus layout's choice, the layout cache and its worker, the strip, what each
 * drawn element shows under the filters and the selection, the overlays' texts.
 * `network-canvas.test.tsx` covers the component with the diagram stubbed, `network-diagram.test.ts`
 * the clicks, the drags and the zoom's floor with diagram-js itself.
 */

const ALL_TYPES: NetworkEdgeType[] = ['call', 'message', 'signal', 'trigger', 'manual', 'flow'];
const filters = (
  statuses: ('accepted' | 'proposed' | 'held')[] = ['accepted', 'proposed'],
  types: NetworkEdgeType[] = ALL_TYPES,
): NetworkFilters => ({ statuses: new Set(statuses), types: new Set(types) });

/** Every character 8 px wide. */
const mono: Measure = (text) => [...text].length * 8;

describe('line ends and dashes (§4.4)', () => {
  const line = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
  ];
  const glyphOf = (type: NetworkEdgeType) => edgeGlyphs(type, line)!;

  it('gives each type its own end', () => {
    expect(LINE_END).toEqual({
      call: 'filled-arrow',
      message: 'open-arrow',
      signal: 'hollow-arrow',
      trigger: 'dot',
      manual: 'bar',
      flow: 'thin-arrow',
    });
    const ends = ALL_TYPES.map((t) => JSON.stringify(glyphOf(t).end));
    expect(new Set(ends).size).toBe(ALL_TYPES.length);
    const paint = (g: Glyph) => g.paint;
    expect(paint(glyphOf('call').end)).toBe('solid');
    expect(paint(glyphOf('signal').end)).toBe('hollow');
    expect(paint(glyphOf('message').end)).toBe('stroke');
    expect(glyphOf('trigger').end).toMatchObject({ shape: 'circle', paint: 'solid' });
  });

  it('starts a message with a hollow circle and ends closed glyphs on the line', () => {
    expect(glyphOf('message').start).toMatchObject({ shape: 'circle', paint: 'hollow' });
    for (const t of ALL_TYPES.filter((x) => x !== 'message')) expect(glyphOf(t).start).toBeNull();
    // the line stops at the base of a filled arrow, so the arrow's tip stays sharp
    expect(glyphOf('call').line.at(-1)).toEqual({ x: 90, y: 0 });
    expect(glyphOf('message').line.at(-1)).toEqual({ x: 100, y: 0 });
    expect(glyphOf('message').line[0]).toEqual({ x: 7, y: 0 });
  });

  it('draws nothing for a line without length', () => {
    expect(edgeGlyphs('call', [{ x: 1, y: 1 }])).toBeNull();
    expect(
      edgeGlyphs('call', [
        { x: 1, y: 1 },
        { x: 1, y: 1 },
      ]),
    ).toBeNull();
  });

  it('dashes by status: accepted solid, proposed dashed, held dotted', () => {
    expect(LINE_DASH).toEqual({ accepted: null, proposed: '6 4', held: '1.5 3' });
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    setLineStatus(path, 'proposed');
    expect(path.getAttribute('stroke-dasharray')).toBe('6 4');
    expect(path.dataset['status']).toBe('proposed');
    setLineStatus(path, 'accepted');
    expect(path.hasAttribute('stroke-dasharray')).toBe(false);
  });

  it('draws every line at least 1 px wide on screen, with the legend’s dashes at every width', () => {
    /** A width of the stylesheet: „max(drawing, calc(screen / zoom))“. */
    const width = (rule: RegExp) => {
      const found = new RegExp(
        `${rule.source}max\\(([\\d.]+)px, calc\\(([\\d.]+)px / var\\(--analyzr-net-zoom, 1\\)\\)\\)`,
      ).exec(css);
      expect(found, rule.source).not.toBeNull();
      const [drawing, least] = [Number(found![1]), Number(found![2])];
      return { drawing, at: (zoom: number) => Math.max(drawing * zoom, least) };
    };
    const plain = width(/--analyzr-net-plain: /);
    const thin = width(/\[data-thin='true'\] \{\s*stroke-width: var\(--analyzr-net-wide, /);
    const hit = width(/\.analyzr-net-hit \{\s*--analyzr-net-wide: /);
    const way = width(/\.analyzr-net-way \{\s*--analyzr-net-wide: /);
    const selected = width(/\.selected \{\s*--analyzr-net-wide: /);
    // the overview's fits at 1280 and 1440 (0.323, 0.394) had 0.48 and 0.59 px
    for (const zoom of [0.2, 0.3, 0.323, 0.394, 0.6, 0.85, 1, 1.5, 4]) {
      const at = [plain, hit, way, selected].map((w) => w.at(zoom));
      expect(at[0], `${zoom}`).toBeGreaterThanOrEqual(1);
      expect(thin.at(zoom), `${zoom}`).toBeGreaterThanOrEqual(1);
      expect(at, `${zoom}`).toEqual([...at].sort((a, b) => a - b));
      expect(new Set(at).size, `${zoom}`).toBe(4);
    }
    // later rules win where an edge is several of them: found, on an analysis's way, selected
    const order = ['hit', 'way'].map((c) => css.indexOf(`.analyzr-net-${c} {`));
    expect(order.every((at, i) => at > (order[i - 1] ?? 0))).toBe(true);
    expect(css.indexOf('.selected {')).toBeGreaterThan(order[1]!);
    // the dashes in widths of the plain line: at 1.5 px the legend's
    const factors = (status: string) =>
      /dasharray: ([^;]+);/
        .exec(css.slice(css.indexOf(`.analyzr-net-line[data-status='${status}']`)))![1]!
        .replaceAll(/\s+/g, ' ');
    expect(factors('proposed')).toBe(
      'calc(4 * var(--analyzr-net-plain)) calc(8 / 3 * var(--analyzr-net-plain))',
    );
    expect(LINE_DASH.proposed).toBe(`${4 * plain.drawing} ${(8 / 3) * plain.drawing}`);
    // dotted with round ends: the gap is the plain width more than the line's, so it stays open
    expect(factors('held')).toBe(
      'var(--analyzr-net-plain) calc(var(--analyzr-net-plain) + var(--analyzr-net-wide, var(--analyzr-net-plain)))',
    );
    expect(LINE_DASH.held).toBe(`${plain.drawing} ${2 * plain.drawing}`);
  });

  it('draws an edge by its strongest status the filters show', () => {
    const edge = networkEdge({
      type: 'call',
      from: 'a#P',
      to: 'b#P',
      relations: [
        networkMember({ id: 'rel_1', status: 'proposed' }),
        networkMember({ id: 'rel_2', status: 'held' }),
        networkMember({ id: 'rel_3', status: 'held' }),
      ],
    });
    expect(drawnStatus(edge, filters())).toBe('proposed');
    expect(drawnCount(edge, filters())).toBe(1);
    expect(drawnStatus(edge, filters(['held']))).toBe('held');
    expect(drawnCount(edge, filters(['proposed', 'held']))).toBe(3);
    expect(drawnStatus(edge, filters(['accepted']))).toBeNull();
    expect(drawnStatus(edge, filters(['proposed'], ['message']))).toBeNull();
    const flow = networkEdge({ type: 'flow', from: 'a#P', to: 'b#P' });
    expect(drawnStatus(flow, filters(['held']))).toBe('accepted');
    expect(drawnCount(flow, filters())).toBe(1);
  });
});

describe('names (§4.4)', () => {
  it('wraps a name into at most two lines with an ellipsis only after the second', () => {
    expect(wrapName('Order handling', mono, 196)).toEqual(['Order handling']);
    expect(wrapName('Kommissionierung und Verpackung', mono, 196)).toEqual([
      'Kommissionierung und',
      'Verpackung',
    ]);
    const long = wrapName(
      'Rechnungsstellung und Forderungsmanagement mit Mahnwesen und Inkasso',
      mono,
      196,
    );
    expect(long).toHaveLength(2);
    expect(long[0]).toBe('Rechnungsstellung und');
    expect(long[1]!.endsWith(ELLIPSIS)).toBe(true);
    for (const l of long) expect(mono(l)).toBeLessThanOrEqual(196);
  });

  it('breaks a word wider than the box', () => {
    const lines = wrapName('Donaudampfschifffahrtsgesellschaftskapitän', mono, 96);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe('Donaudampfsc');
    expect(lines[1]!.endsWith(ELLIPSIS)).toBe(true);
  });

  it('breaks and cuts by grapheme: an emoji of several code points or a flag stays whole', () => {
    const family = '👩‍👩‍👧‍👦';
    const families = wrapName(family.repeat(18), mono, 196);
    expect(families).toHaveLength(2);
    expect(families[1]!.endsWith(ELLIPSIS)).toBe(true);
    for (const line of families) {
      expect(
        line
          .replace(ELLIPSIS, '')
          .split(family)
          .every((rest) => rest === ''),
      ).toBe(true);
    }
    const flags = wrapName('🇩🇪'.repeat(28), mono, 196);
    expect(flags).toHaveLength(2);
    // a flag is two regional indicators, four UTF-16 units: none is left alone
    for (const line of flags) expect(line.replace(ELLIPSIS, '').length % 4).toBe(0);
  });

  it('offers a name that does not show whole as the box’s tooltip, and only then', () => {
    const long = 'Abstimmung Lieferantenbewertung Rohstoffe Ausland';
    const box = { x: 0, y: 0, width: NETWORK_NODE_WIDTH, height: NETWORK_NODE_HEIGHT };
    const tooltip = (name: string, zoom: number) => {
      const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      const node = { id: 'n', ref: 'n', box, lines: wrapName(name, mono), name, openEnds: 0 };
      drawNode(g, box as never, { ...node, strip: false });
      const names = createNameZoom(document.createElement('div'), () => g);
      names.drawn([{ ...node, strip: false }], [], mono, mono);
      names.zoomed(zoom);
      return g.querySelector('title')!.textContent;
    };
    expect(wrapName(long, mono).at(-1)).toMatch(/…$/);
    expect(tooltip(long, 1)).toBe(long);
    expect(tooltip(long, 0.4)).toBe(long);
    expect(tooltip('Order handling', 1)).toBe('');
    expect(tooltip('Druck', 0.4)).toBe('');
    // below 0.3 no box shows its name
    expect(tooltip('Druck', 0.25)).toBe('Druck');
  });

  it('centres one or two lines in the box', () => {
    expect(nameBaseline(NETWORK_NODE_HEIGHT, 1)).toBe(30);
    expect(nameBaseline(NETWORK_NODE_HEIGHT, 2)).toBe(22);
  });
});

/** The map's stylesheet, which the overlays' sizes and places below are pinned to. */
const css = readFileSync(
  join(import.meta.dirname, '../src/components/network/canvas/network-canvas.css'),
  'utf8',
);

describe('names by the zoom (§4.4, decisions 47 and 48)', () => {
  /** Every grapheme 6 px wide at 11 px, the names' font and the count tags' alike. */
  const segmenter = new Intl.Segmenter('de', { granularity: 'grapheme' });
  const mono11: Measure = (text) => [...segmenter.segment(text)].length * 6;
  const graphemes = (text: string) => [...segmenter.segment(text)].length;
  const family = '👩‍👩‍👧‍👦';
  const NAMES = [
    'Zahlungslauf Kreditoren',
    'Order handling',
    'Druck',
    family.repeat(20),
    '🇩🇪'.repeat(20),
  ];
  /** Their open ends: none, one digit, two digits. */
  const OPEN = [0, 1, 12, 0, 3];
  const drawn = NAMES.map((name, i) => ({
    id: `node-${i}`,
    ref: `p${i}#P`,
    box: { x: i * 300, y: 0, width: NETWORK_NODE_WIDTH, height: NETWORK_NODE_HEIGHT },
    lines: wrapName(name, mono),
    name,
    openEnds: OPEN[i]!,
    strip: false,
  }));
  /** A focus group's header row. */
  const rows: DrawnText[] = [
    {
      id: 'group-0',
      box: { x: 0, y: 200, width: 220, height: 24 },
      text: 'Eingehend',
      tone: 'header',
    },
  ];
  /** A box per node and a text per row as the renderer draws them, and the names at a zoom. */
  function boxes(nodes = drawn, texts = rows) {
    const container = document.createElement('div');
    const gfx = new Map<string, SVGElement>();
    for (const node of nodes) {
      const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      drawNode(g, node.box as never, node);
      gfx.set(node.id, g);
    }
    for (const row of texts) {
      const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      drawText(g, row.box as never, row);
      gfx.set(row.id, g);
    }
    const names = createNameZoom(container, (id) => gfx.get(id));
    /** What each box shows: its two lines, its one line with its size on screen, or nothing. */
    const shown = (zoom: number) =>
      nodes.map((node) => {
        const g = gfx.get(node.id)!;
        const lines = g.querySelector('.analyzr-net-name')!;
        const line = g.querySelector('.analyzr-net-line-name')!;
        if (lines.getAttribute('display') !== 'none') {
          expect(line.getAttribute('display')).toBe('none');
          return { lines: [...lines.querySelectorAll('tspan')].map((t) => t.textContent) };
        }
        if (line.getAttribute('display') === 'none') return null;
        return {
          line: line.textContent,
          px: Number(line.getAttribute('font-size')) * zoom,
          x: Number(line.getAttribute('x')),
          y: Number(line.getAttribute('y')),
        };
      });
    /** Each text row's font size in the drawing and its baseline, or null where it hides. */
    const captions = () =>
      texts.map((row) => {
        const t = gfx.get(row.id)!.querySelector('.analyzr-net-caption')!;
        if (t.getAttribute('display') === 'none') return null;
        return { size: Number(t.getAttribute('font-size')), y: Number(t.getAttribute('y')) };
      });
    return { container, gfx, names, shown, captions };
  }

  it('shows two lines from 0.85, one line of 11 px beside the count tag from 0.3, none below', () => {
    expect(ONE_LINE_MIN_ZOOM).toBe(0.3);
    // decision 48, „Eine Zeile bis 0,85“: the owner's 0.85, not 11 / 13
    expect(TWO_LINES_MIN_ZOOM).toBe(0.85);
    // decision 47's 11 px on screen, for the names on one line and every overlay
    expect(LABEL_PX).toBe(11);
    const ZOOMS = [0.29, 0.3, 0.394, 0.45, 0.6, 0.849, 0.85];
    expect(ZOOMS.map(nameMode)).toEqual(['far', 'line', 'line', 'line', 'line', 'line', 'lines']);
    const { container, names, shown } = boxes();
    names.drawn(drawn, rows, mono11, mono11);
    for (const zoom of ZOOMS) {
      names.zoomed(zoom);
      const mode = nameMode(zoom);
      expect(container.dataset['names'], String(zoom)).toBe(mode);
      const all = shown(zoom);
      if (mode === 'far')
        expect(
          all.every((s) => s === null),
          String(zoom),
        ).toBe(true);
      else if (mode === 'lines') {
        expect(all, String(zoom)).toEqual(drawn.map((n) => ({ lines: [...n.lines] })));
        // 13 px of the drawing: 11.05 px on screen at 0.85, never less than the line below it
        expect(NAME_FONT.size * zoom).toBeGreaterThanOrEqual(11.05 - 1e-9);
      } else
        for (const [i, s] of all.entries()) {
          // every box on one line, cut to the room its count tag leaves, at 11 px on screen
          expect(s && 'line' in s, `${zoom} ${NAMES[i]}`).toBe(true);
          const one = s as { line: string; px: number; x: number; y: number };
          const tag = tagWidth(OPEN[i]!, mono11);
          const room = lineRoom(zoom, tag);
          expect(one.line).toBe(oneLineName(NAMES[i]!, zoom, mono11, tag));
          expect(mono11(one.line), `${zoom} ${NAMES[i]}`).toBeLessThanOrEqual(room.width);
          expect(one.x).toBe(room.centre);
          // 11 px at the least exact zoom diagram-js' rounded scale stands for, at most 0.2 % more
          expect(lineFontSize(zoom) * (zoom - ZOOM_ROUNDING)).toBeGreaterThanOrEqual(LABEL_PX);
          expect(one.px).toBeGreaterThanOrEqual(LABEL_PX);
          expect(one.px).toBeLessThan(LABEL_PX * 1.002 + 0.001);
          // inside the 52 px box: the baseline below the middle, the descent above the bottom
          expect(one.y).toBe(lineBaseline(NETWORK_NODE_HEIGHT, lineFontSize(zoom)));
          expect(one.y + 0.25 * lineFontSize(zoom)).toBeLessThan(NETWORK_NODE_HEIGHT);
        }
    }
    // below 0.3 the hits, the selection and its neighbours keep the overlay label, which shows by
    // the stylesheet's `data-names` only below 0.3; the text rows show by the renderer alone
    // (`captionFontSize`, below), so no rule of the stylesheet hides them
    expect(css).not.toMatch(/data-names='(line|far|lines)'\] \.analyzr-net-caption/);
    expect(css).toMatch(
      /\.analyzr-net\[data-names='far'\] \.analyzr-net-far-label \{\s*display: inline-block;/,
    );
    expect(css).not.toMatch(/data-far|data-place/);
  });

  it('never shows a name smaller on screen when the zoom grows', () => {
    // every zoom from 0.3 to 1.5 a thousandth apart, as diagram-js reports them
    const zooms = Array.from({ length: 1201 }, (_, i) => (300 + i) / 1000);
    /** A name's size on screen at the exact zoom `by` off the reported one (`ZOOM_ROUNDING`). */
    const px = (zoom: number, by: number) =>
      (nameMode(zoom) === 'line' ? lineFontSize(zoom) : NAME_FONT.size) * (zoom + by);
    const one = zooms.filter((z) => nameMode(z) === 'line');
    const two = zooms.filter((z) => nameMode(z) === 'lines');
    expect(one).toHaveLength(550);
    expect(Math.min(...one.map((z) => px(z, -ZOOM_ROUNDING)))).toBeGreaterThanOrEqual(LABEL_PX);
    // the two lines at their least are larger than every name on one line below them at its most
    expect(Math.min(...two.map((z) => px(z, -ZOOM_ROUNDING)))).toBeGreaterThan(
      Math.max(...one.map((z) => px(z, ZOOM_ROUNDING))),
    );
    expect(two.every((z, i) => i === 0 || px(z, 0) > px(two[i - 1]!, 0))).toBe(true);
  });

  it('cuts a name on one line by grapheme with „…“ to the room beside its count tag', () => {
    // without a tag the line takes 196 px of the box's 220 at the zoom, centred
    expect(lineRoom(0.3)).toEqual({ width: 196 * 0.3, centre: 110 });
    // a tag is its number, 3 px padding and a 1 px border each side, at least as wide as tall
    expect([TAG_HEIGHT, TAG_PADDING_X, TAG_INSET, TAG_GAP]).toEqual([13, 3, 3, 4]);
    const narrow: Measure = (text) => text.length * 4;
    expect([0, 1, 9, 12, 123].map((n) => tagWidth(n, mono11))).toEqual([0, 14, 14, 20, 26]);
    expect(tagWidth(1, narrow)).toBe(13);
    // beside a tag the line ends TAG_GAP before it; the tag is TAG_INSET inside the right border
    for (const [zoom, tag] of [
      [0.3, 14],
      [0.3, 20],
      [0.394, 14],
      [0.849, 20],
    ] as const) {
      const room = lineRoom(zoom, tag);
      expect(room.centre * zoom - room.width / 2).toBeCloseTo(12 * zoom, 9);
      expect(room.centre * zoom + room.width / 2).toBeCloseTo(
        220 * zoom - TAG_INSET - tag - TAG_GAP,
        9,
      );
    }
    expect(lineRoom(0.3, 14).width).toBeCloseTo(41.4, 9);
    expect(lineRoom(0.3, 20).width).toBeCloseTo(35.4, 9);
    // at event 253's fit about a dozen characters, two fewer beside one digit, three beside two
    expect(oneLineName('Zahlungslauf Kreditoren', 0.394, mono11)).toBe(`Zahlungslau${ELLIPSIS}`);
    expect(oneLineName('Zahlungslauf Kreditoren', 0.394, mono11, 14)).toBe(`Zahlungsl${ELLIPSIS}`);
    expect(oneLineName('Zahlungslauf Kreditoren', 0.394, mono11, 20)).toBe(`Zahlungs${ELLIPSIS}`);
    expect(oneLineName('Zahlungslauf Kreditoren', 0.3, mono11)).toBe(`Zahlungs${ELLIPSIS}`);
    expect(oneLineName('Zahlungslauf Kreditoren', 0.3, mono11, 14)).toBe(`Zahlu${ELLIPSIS}`);
    expect(oneLineName('Zahlungslauf Kreditoren', 0.3, mono11, 20)).toBe(`Zahl${ELLIPSIS}`);
    // the line grows with the zoom: 18 characters at 0.6, the whole name at 0.849
    expect(oneLineName('Zahlungslauf Kreditoren', 0.6, mono11)).toBe(
      `Zahlungslauf Kredi${ELLIPSIS}`,
    );
    expect(oneLineName('Zahlungslauf Kreditoren', 0.6, mono11, 14)).toBe(
      `Zahlungslauf Kre${ELLIPSIS}`,
    );
    expect(oneLineName('Zahlungslauf Kreditoren', 0.849, mono11, 20)).toBe(
      'Zahlungslauf Kreditoren',
    );
    expect(oneLineName('Order handling', 0.394, mono11)).toBe(`Order handl${ELLIPSIS}`);
    expect(oneLineName('  Order   handling ', 0.849, mono11)).toBe('Order handling');
    expect(oneLineName('Druck', 0.3, mono11, 20)).toBe('Druck');
    // a space before the cut is dropped
    expect(oneLineName('Lieferer anlegen', 0.3, mono11)).toBe(`Lieferer${ELLIPSIS}`);
    expect(oneLineName('Order handling', 0.3, mono11, 14)).toBe(`Order${ELLIPSIS}`);
    for (const zoom of [0.3, 0.394, 0.6, 0.849])
      for (const tag of [0, 14, 20]) {
        const families = oneLineName(family.repeat(40), zoom, mono11, tag);
        expect(families.endsWith(ELLIPSIS)).toBe(true);
        expect(
          families
            .slice(0, -1)
            .split(family)
            .every((rest) => rest === ''),
        ).toBe(true);
        expect(graphemes(families)).toBe(Math.floor(lineRoom(zoom, tag).width / 6));
        const flags = oneLineName('🇩🇪'.repeat(40), zoom, mono11, tag);
        // a flag is two regional indicators, four UTF-16 units: none is left alone
        expect(flags.slice(0, -1).length % 4).toBe(0);
      }
    for (const zoom of [0.3, 0.394, 0.6, 0.849]) {
      expect(lineFontSize(zoom) * zoom).toBeGreaterThanOrEqual(LABEL_PX);
      // diagram-js reports 0.394 for the exact fit of 892 / 2264 = 0.393993 (event 253)
      expect(lineFontSize(zoom) * (zoom - ZOOM_ROUNDING)).toBeGreaterThanOrEqual(LABEL_PX);
    }
    expect(lineFontSize(0.394) * (892 / 2264)).toBeGreaterThanOrEqual(LABEL_PX);
  });

  it('follows the zoom: texts change when it crosses 0.3 or 0.85 or moves within, not on a pan', () => {
    const { container, names, shown, captions } = boxes();
    const measure = vi.fn(mono11);
    // a box drawn before any zoom shows its two lines (diagram-js starts at 1)
    expect(container.dataset['names']).toBe('lines');
    names.drawn(drawn, rows, measure, mono11);
    expect(shown(1)[0]).toEqual({ lines: [...drawn[0]!.lines] });
    expect(measure).not.toHaveBeenCalled();
    // a text row at scale 1: its 12 px, its letters centred on the row
    expect(captions()).toEqual([{ size: 12, y: captionBaseline(24, 12) }]);
    names.zoomed(0.9);
    expect(shown(0.9)[1]).toEqual({ lines: ['Order handling'] });
    // below about 0.917 a text row is 11 px on screen
    expect(captions()).toEqual([
      { size: lineFontSize(0.9), y: captionBaseline(24, lineFontSize(0.9)) },
    ]);
    // crossing 0.85: one line, beside its tag; still one line at 0.6, longer than at 0.45
    names.zoomed(0.84);
    expect(container.dataset['names']).toBe('line');
    expect(shown(0.84)[1]).toMatchObject({ line: 'Order handling' });
    names.zoomed(0.45);
    expect(shown(0.45)[0]).toMatchObject({ line: `Zahlungslauf${ELLIPSIS}` });
    expect(captions()[0]!.size * 0.45).toBeGreaterThanOrEqual(LABEL_PX);
    names.zoomed(0.6);
    expect(shown(0.6)[0]).toMatchObject({ line: `Zahlungslauf Kredi${ELLIPSIS}` });
    // within: the cut follows the box's width, and the font stays 11 px on screen
    names.zoomed(0.35);
    const at35 = shown(0.35);
    expect(at35[1]).toMatchObject({ line: `Order h${ELLIPSIS}` });
    expect((at35[1] as { px: number }).px).toBeGreaterThanOrEqual(LABEL_PX);
    // the row's letters at 11 px on screen would not fit its 24 px (below 0.413): hidden, as
    // below 0.45 before decision 48
    expect(captions()).toEqual([null]);
    // a pan (the same zoom): nothing measured or written again
    measure.mockClear();
    names.zoomed(0.35);
    expect(measure).not.toHaveBeenCalled();
    // crossing 0.3: no name; a pan there changes nothing either
    names.zoomed(0.29);
    expect(container.dataset['names']).toBe('far');
    expect(shown(0.29).every((s) => s === null)).toBe(true);
    expect(captions()).toEqual([null]);
    measure.mockClear();
    names.zoomed(0.2);
    expect(measure).not.toHaveBeenCalled();
    // back to 0.3 and to 0.85
    names.zoomed(0.3);
    expect(shown(0.3)[0]).toMatchObject({ line: `Zahlungs${ELLIPSIS}` });
    expect(shown(0.3)[1]).toMatchObject({ line: `Order${ELLIPSIS}` });
    names.zoomed(0.85);
    expect(shown(0.85)).toEqual(drawn.map((n) => ({ lines: [...n.lines] })));
    expect(captions()).toEqual([
      { size: lineFontSize(0.85), y: captionBaseline(24, lineFontSize(0.85)) },
    ]);
    // a new drawing shows its names at the zoom of the moment
    const next = boxes([drawn[1]!]);
    next.names.zoomed(0.394);
    next.names.drawn([drawn[1]!], rows, mono11, mono11);
    const tag = tagWidth(1, mono11);
    expect(next.shown(0.394)).toEqual([
      {
        line: `Order han${ELLIPSIS}`,
        px: lineFontSize(0.394) * 0.394,
        x: lineRoom(0.394, tag).centre,
        y: lineBaseline(NETWORK_NODE_HEIGHT, lineFontSize(0.394)),
      },
    ]);
  });
});

describe('the count tag and „2 offen“ (§4.4, decision 48)', () => {
  /** Every character 6 px wide at 11 px: „1 offen“ is 56 px with its padding and border. */
  const mono6: Measure = (text) => [...text].length * 6;
  const box = (x: number, y: number) => ({
    x,
    y,
    width: NETWORK_NODE_WIDTH,
    height: NETWORK_NODE_HEIGHT,
  });
  /**
   * Event 253's crowded part at its ELK boxes (2,264 × 911): three columns of boxes 18 px apart,
   * four of them with open ends, and „2×“ between two of them.
   */
  const CROWD = [
    { name: 'Auskunftei-Schnittstelle', at: box(24, 346), open: 0 },
    { name: 'Marketplace order import', at: box(24, 416), open: 1 },
    { name: 'Bestandsüberwachung', at: box(24, 504), open: 0 },
    { name: 'Ersatzlieferung', at: box(342, 298), open: 0 },
    { name: 'Order handling', at: box(342, 421), open: 1 },
    { name: 'Bestellanforderung', at: box(342, 491), open: 0 },
    { name: 'Parcel shipping', at: box(700, 316), open: 0 },
    { name: 'Lieferantenanlage', at: box(700, 416), open: 12 },
    { name: 'Wareneingang', at: box(700, 486), open: 0 },
    { name: 'Bestellfreigabe', at: box(700, 556), open: 1 },
    { name: 'Bestellfreigabe', at: box(700, 626), open: 1 },
  ];
  const crowd: Drawing = {
    kind: 'overview',
    width: 2264,
    height: 911,
    nodes: CROWD.map((c, i) => ({
      id: `node-${i}`,
      ref: `p${i}#P`,
      box: c.at,
      lines: wrapName(c.name, mono),
      name: c.name,
      openEnds: c.open,
      strip: false,
    })),
    edges: [
      {
        id: 'edge-0',
        key: 'message|p1#P|p4#P',
        type: 'message',
        from: 'p1#P',
        to: 'p4#P',
        points: [
          { x: 244, y: 442 },
          { x: 342, y: 442 },
        ],
        status: 'proposed',
      },
    ],
    texts: [],
    rule: null,
  };
  const quiet = {
    hidden: new Set<string>(),
    dimmed: new Set<string>(),
    hits: new Set<string>(),
    labelled: new Set<string>(),
    selected: null,
    status: new Map(),
    counts: new Map([['edge-0', 2]]),
    around: new Set<string>(),
    analysed: false,
    marks: new Map(),
    ways: new Set<string>(),
    lacking: 0,
    pale: false,
  };
  /** Screen rectangles relative to the canvas at `zoom` (the drawing's origin at 0). */
  type Rect = { left: number; top: number; right: number; bottom: number };
  const onScreen = (b: Box, zoom: number): Rect => ({
    left: b.x * zoom,
    top: b.y * zoom,
    right: (b.x + b.width) * zoom,
    bottom: (b.y + b.height) * zoom,
  });
  const meets = (a: Rect, b: Rect) =>
    a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  const within = (a: Rect, b: Rect, margin = 0) =>
    a.left >= b.left + margin &&
    a.right <= b.right - margin &&
    a.top >= b.top + margin &&
    a.bottom <= b.bottom - margin;
  /**
   * What `applyOverlays` adds, each overlay's rectangle on screen at `zoom`: a tag by its anchor
   * moved by the stylesheet (its width and TAG_INSET left, half its height up), „2 offen“ by
   * D29's transform, „2×“ on its point or beside it by its side (`countRect`, the stylesheet's
   * transforms by `data-side`, pinned below).
   */
  function added(
    view: OverlayView,
    zoom: number,
    measure: Measure = mono6,
    state: DrawingState = quiet,
  ) {
    const out: { id: string; className: string; text: string; rect: Rect }[] = [];
    const overlays = {
      add: (
        element: { id: string },
        _type: string,
        o: { html: HTMLElement; position: { top: number; left: number }; scale: boolean },
      ) => {
        expect(o.scale).toBe(false);
        const className = o.html.className;
        const text = o.html.textContent;
        const node = crowd.nodes.find((n) => n.id === element.id);
        let rect: Rect;
        if (className === 'analyzr-net-tag' || className === 'analyzr-net-mark') {
          const n = node!;
          expect(o.position).toEqual(tagAnchor(n.box));
          const width =
            className === 'analyzr-net-mark'
              ? textTagWidth(markText(state.marks.get(n.id)!), measure)
              : tagWidth(n.openEnds, measure);
          const right = (n.box.x + o.position.left) * zoom - TAG_INSET;
          const middle = (n.box.y + o.position.top) * zoom;
          rect = {
            left: right - width,
            right,
            top: middle - TAG_HEIGHT / 2,
            bottom: middle + TAG_HEIGHT / 2,
          };
        } else if (className === 'analyzr-net-badge') {
          const n = node!;
          expect(o.position).toEqual(badgeAnchor(n.box));
          const size = overlaySize(text, measure);
          const left = (n.box.x + o.position.left) * zoom - size.width;
          const top = (n.box.y + o.position.top) * zoom - 0.5 * size.height;
          rect = { left, top, right: left + size.width, bottom: top + size.height };
        } else {
          const points = crowd.edges.find((e) => e.id === element.id)!.points;
          const at = {
            x: o.position.left + Math.min(...points.map((p) => p.x)),
            y: o.position.top + Math.min(...points.map((p) => p.y)),
          };
          const side = o.html.dataset['side'] as CountSide;
          rect = onScreen(countRect({ at, side }, overlaySize(text, measure), zoom), zoom);
        }
        out.push({ id: element.id, className, text, rect });
      },
      remove: vi.fn(),
    };
    applyOverlays(overlays as never, crowd, state, (id) => ({ id }) as never, view);
    return out;
  }

  it('counts open ends and relations in words, never as a bare number, but in the tag', () => {
    expect(openEndsText(0)).toBeNull();
    expect(openEndsText(2)).toBe('2 offen');
    expect(countText(1)).toBeNull();
    expect(countText(2)).toBe('2×');
    // the tag shows the bare number inside its box; it reads „2 offen“ (below)
    expect(tagText(2)).toBe('2');
  });

  it('shows the open ends as a tag of their number inside the box, read as „n offen“', () => {
    const tag = countTag(12)!;
    expect(tag.className).toBe('analyzr-net-tag');
    expect(tag.firstChild?.textContent).toBe('12');
    expect(tag.lastElementChild?.className).toBe('analyzr-net-sr');
    // what a screen reader reads, as the badge said it
    expect(tag.textContent).toBe('12 offen');
    expect(tag.textContent).toBe(openEndsText(12));
    expect(countTag(0)).toBeNull();
    expect(tagText(0)).toBeNull();
    // the badge's border, radius, colours and 600 at 11 px, on a line of 11 px, 3 px padding
    expect(TAG_LINE_HEIGHT).toBe(11);
    const rule = /\.analyzr-net \.analyzr-net-tag \{([^}]*)\}/.exec(css)?.[1] ?? '';
    for (const declaration of [
      // an inline box: a transform moves it (on an inline one the tag would stay outside)
      'display: inline-block;',
      'vertical-align: top;',
      'box-sizing: border-box;',
      'min-width: 13px;',
      'padding: 0 3px;',
      'border: 1px solid var(--cd-kontur);',
      'border-radius: var(--cd-radius-sm);',
      'background: var(--cd-weiss);',
      'color: var(--cd-schwarz);',
      'pointer-events: none;',
      // moved left of its anchor by its width and TAG_INSET, centred on the box's middle
      `transform: translate(calc(-100% - ${TAG_INSET}px), -50%);`,
    ])
      expect(rule, declaration).toContain(declaration);
    expect(rule).toMatch(/font:\s*600 11px\/11px 'Geist Variable'/);
    const badge = /\.analyzr-net \.analyzr-net-badge,[^{]*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    for (const shared of [
      'border: 1px solid var(--cd-kontur);',
      'border-radius: var(--cd-radius-sm);',
    ])
      expect(badge).toContain(shared);
    // diagram-js' untransformed box around each overlay lets clicks and hovers through to the
    // edges leaving the box beside a tag (and the box under a badge or „2×“), as the spans do
    // (diagram-js names that box `djs-overlay-<type>`)
    expect(OVERLAY_TYPE).toBe('analyzr-net');
    expect(css).toMatch(/\.analyzr-net \.djs-overlay-analyzr-net \{\s*pointer-events: none;\s*\}/);
    // „ offen“ out of the flow and clipped: shown, it would widen the tag past its box
    const sr = /\.analyzr-net \.analyzr-net-sr \{([^}]*)\}/.exec(css)?.[1] ?? '';
    for (const declaration of [
      'position: absolute;',
      'clip: rect(0, 0, 0, 0);',
      'overflow: hidden;',
    ])
      expect(sr, declaration).toContain(declaration);
    // and an overlay's size is the stylesheet's: 11 px on a 16 px line, 6 px padding, 1 px border,
    // its top at its anchor (not on the overlay box's baseline, about 4 px lower)
    expect([OVERLAY_LINE_HEIGHT, OVERLAY_PADDING_X, OVERLAY_BORDER]).toEqual([16, 6, 1]);
    expect(css).toMatch(
      /\.analyzr-net-far-label \{\s*display: inline-block;\s*vertical-align: top;/,
    );
    expect(css).toMatch(
      /padding: 0 6px;\s*border: 1px solid var\(--cd-kontur\);[^}]*font:\s*600 11px\/16px 'Geist Variable'/,
    );
  });

  // the least exact zoom 0.3 stands for, event 253's fits, one „Vergrößern“, two, the last line
  const ONE_LINE = [0.3 - ZOOM_ROUNDING, 0.3, 0.323, 0.394, 0.549, 0.741, 0.849];

  it('puts each tag inside its own box from 0.3 to 0.85, clear of its name and every other box', () => {
    /** Geist's figures at 600 and 11 px: about 7 px each, the „1“ 4.7. */
    const geist: Measure = (text) => [...text].reduce((w, c) => w + (c === '1' ? 4.7 : 6.8), 0);
    for (const measure of [mono6, geist])
      for (const zoom of ONE_LINE) {
        const shown = added({ mode: 'line', counts: new Map() }, zoom, measure);
        // no „2 offen“ on one line: the tags, one per box with open ends
        expect(shown.filter((o) => o.className === 'analyzr-net-badge')).toEqual([]);
        const tags = shown.filter((o) => o.className === 'analyzr-net-tag');
        expect(tags.map((t) => t.text)).toEqual([
          '1 offen',
          '1 offen',
          '12 offen',
          '1 offen',
          '1 offen',
        ]);
        for (const t of tags) {
          const node = crowd.nodes.find((n) => n.id === t.id)!;
          const own = onScreen(node.box, zoom);
          // inside its box, clear of the selection's 3 px of the drawing (half inside) and the
          // border, TAG_INSET from the right one
          expect(within(t.rect, own, 1.5 * zoom), `${node.name} at ${zoom}`).toBe(true);
          expect(t.rect.right).toBeCloseTo(own.right - TAG_INSET, 9);
          // the name's room ends TAG_GAP before the tag
          const room = lineRoom(zoom, tagWidth(node.openEnds, measure));
          const roomRight = own.left + room.centre * zoom + room.width / 2;
          expect(roomRight).toBeCloseTo(t.rect.left - TAG_GAP, 9);
          expect(room.width, `${node.name} at ${zoom}`).toBeGreaterThan(0);
          // never over another box (decision 48: the count reads as its own box's)
          const others = crowd.nodes.filter((n) => n.id !== t.id);
          expect(
            others.filter((n) => meets(t.rect, onScreen(n.box, zoom))).map((n) => n.name),
            `${node.name} at ${zoom}`,
          ).toEqual([]);
        }
        // and no two tags touch (D34's two „1 offen“ at 1280 × 800 did)
        for (const [i, a] of tags.entries())
          for (const b of tags.slice(i + 1)) expect(meets(a.rect, b.rect)).toBe(false);
      }
  });

  it('shows „2 offen“ from 0.85 on its box’s top border, and no open ends below 0.3', () => {
    // from 0.85 centred on the border: 9 px above it, 9 px on it, right of the two lines' start
    const shown = added({ mode: 'lines' }, 0.85).filter((o) => o.className === 'analyzr-net-badge');
    expect(shown.map((o) => o.text)).toEqual([
      '1 offen',
      '1 offen',
      '12 offen',
      '1 offen',
      '1 offen',
    ]);
    expect(added({ mode: 'lines' }, 0.85).some((o) => o.className === 'analyzr-net-tag')).toBe(
      false,
    );
    for (const o of shown) {
      const node = crowd.nodes.find((n) => n.id === o.id)!;
      const own = onScreen(node.box, 0.85);
      expect(o.rect.bottom - own.top).toBeCloseTo(9, 9);
      // the first of its two lines starts about 12.5 px of the drawing below the box's top
      expect(o.rect.bottom).toBeLessThan(own.top + (nameBaseline(52, 2) - 0.73 * 13) * 0.85);
      // a focus view's boxes stand 12 px of the drawing apart: clear of the one above there too
      expect(own.top - o.rect.top).toBeLessThan(12 * 0.85);
      // and clear of the box above, 18 px of the drawing away
      const above = crowd.nodes.filter((n) => n.box.x === node.box.x && n.box.y < node.box.y);
      for (const a of above)
        expect(o.rect.top).toBeGreaterThanOrEqual(onScreen(a.box, 0.85).bottom - 1e-9);
    }
    // below 0.3 no box shows a name and none its open ends: „2 offen“ fully above its box lay
    // over the box above (S1); „2×“ stays on its edge's middle
    const far = added({ mode: 'far' }, 0.29);
    expect(far.map((o) => o.className)).toEqual(['analyzr-net-count']);
    // the stylesheet: on the border from 0.85, no other place
    expect(css).toMatch(
      /\.analyzr-net \.analyzr-net-badge \{\s*position: relative;\s*z-index: 1;\s*transform: translate\(-100%, -50%\);/,
    );
    expect(css).not.toMatch(/\[data-names='far'\] \.analyzr-net-badge/);
    expect(badgeAnchor(crowd.nodes[1]!.box)).toEqual({ top: 0, left: 220 - BADGE_INSET });
  });

  it('sets the tags from 0.3 to 0.85, „2 offen“ from 0.85, again only when the zoom crosses', () => {
    const log: string[] = [];
    const overlays = {
      add: (element: { id: string }, _type: string, o: { html: HTMLElement }) =>
        log.push(`${element.id} ${o.html.className}`),
      remove: () => log.push('remove'),
    };
    const zoom = createOverlayZoom(overlays as never, (id) => ({ id }) as never);
    zoom.drawn(crowd, mono6);
    expect(log).toEqual([]);
    const kinds = () => {
      const added = log.filter((l) => l !== 'remove').map((l) => l.split(' ')[1]);
      log.length = 0;
      return [...new Set(added)].sort();
    };
    // diagram-js starts at 1: „2 offen“ and „2×“
    zoom.applied(quiet);
    expect(kinds()).toEqual(['analyzr-net-badge', 'analyzr-net-count']);
    zoom.zoomed(0.9);
    zoom.zoomed(0.85);
    expect(log).toEqual([]);
    zoom.zoomed(0.849);
    expect(kinds()).toEqual(['analyzr-net-count', 'analyzr-net-tag']);
    for (const z of [0.6, 0.45, 0.394, 0.3]) zoom.zoomed(z);
    expect(log).toEqual([]);
    // below 0.3 „2×“ alone
    zoom.zoomed(0.29);
    expect(kinds()).toEqual(['analyzr-net-count']);
    zoom.zoomed(0.2);
    expect(log).toEqual([]);
    // below 0.3 straight to two lines: „2 offen“ again
    zoom.zoomed(0.85);
    expect(kinds()).toEqual(['analyzr-net-badge', 'analyzr-net-count']);
    zoom.zoomed(0.6);
    expect(kinds()).toEqual(['analyzr-net-count', 'analyzr-net-tag']);
    // a new state sets them again at the zoom of the moment; a new drawing removes them
    zoom.applied({ ...quiet, dimmed: new Set(['node-1']) });
    expect(log.filter((l) => l.endsWith('analyzr-net-tag'))).toHaveLength(4);
    log.length = 0;
    zoom.drawn(crowd, mono6);
    expect(log).toEqual(['remove']);
  });

  /** How far `rect` lies from the polyline `points` (0 where the line runs through it). */
  const fromLine = (rect: Rect, points: readonly { x: number; y: number }[]) =>
    Math.min(
      ...points.slice(1).map((b, i) => {
        const a = points[i]!;
        // the segments here are level or upright: the gap between their boxes
        const dx = Math.max(0, Math.min(a.x, b.x) - rect.right, rect.left - Math.max(a.x, b.x));
        const dy = Math.max(0, Math.min(a.y, b.y) - rect.bottom, rect.top - Math.max(a.y, b.y));
        return Math.hypot(dx, dy);
      }),
    );

  it('a press or click on „2×“ is its own edge’s, and only „2×“ takes one (D42)', () => {
    const got: string[] = [];
    const add = (_element: unknown, _type: string, { html }: { html: HTMLElement }) => {
      html.dispatchEvent(new MouseEvent('mousedown'));
      html.click();
    };
    const overlays = { add, remove: vi.fn() };
    applyOverlays(
      overlays as never,
      crowd,
      quiet,
      (id) => ({ id }) as never,
      { mode: 'lines' },
      (event, { id }) => got.push(`${event.type} ${id}`),
    );
    expect(got).toEqual(['mousedown edge-0', 'click edge-0']);
    const rule = (name: string) =>
      [...css.matchAll(new RegExp(`\\.analyzr-net-${name} \\{([^}]*)\\}`, 'g'))]
        .map((m) => m[1])
        .join('');
    expect(rule('count')).toMatch(/pointer-events: auto;\s*cursor: pointer;/);
    for (const other of ['badge', 'tag', 'mark', 'far'])
      expect(rule(other), other).not.toMatch(/pointer-events: auto/);
  });

  it('keeps „2×“ clear of every box from 0.3 to 0.85, on its line or 2 px beside it', () => {
    const counts = countPlaces(crowd, quiet, mono6);
    // „2×“ between Marketplace and Order handling: on its line's middle, clear of both boxes
    // (D34 had to move it below the line, clear of the badges beside the boxes)
    expect(counts.get('edge-0')).toEqual({ at: { x: 293, y: 442 }, side: 'middle' });
    for (const zoom of ONE_LINE) {
      const shown = added({ mode: 'line', counts }, zoom).filter(
        (o) => o.className === 'analyzr-net-count',
      );
      expect(shown).toHaveLength(1);
      expect(
        crowd.nodes.filter((n) => meets(shown[0]!.rect, onScreen(n.box, zoom))).map((n) => n.name),
        String(zoom),
      ).toEqual([]);
      const line = crowd.edges[0]!.points.map((p) => ({ x: p.x * zoom, y: p.y * zoom }));
      expect(fromLine(shown[0]!.rect, line)).toBe(0);
    }
    // a dimmed or hidden edge gets no place, as it gets no overlay
    expect(countPlaces(crowd, { ...quiet, dimmed: new Set(['edge-0']) }, mono6).size).toBe(0);
    expect(countPlaces(crowd, { ...quiet, hidden: new Set(['edge-0']) }, mono6).size).toBe(0);
    // the stylesheet moves „2×“ by its side as `countRect` reckons: OVERLAY_GAP beside its point
    expect(OVERLAY_GAP).toBe(2);
    for (const [side, transform] of [
      ['above', 'translate(-50%, calc(-100% - 2px))'],
      ['below', 'translate(-50%, 2px)'],
      ['left', 'translate(calc(-100% - 2px), -50%)'],
      ['right', 'translate(2px, -50%)'],
    ])
      expect(css).toContain(
        `.analyzr-net .analyzr-net-count[data-side='${side}'] {\n  transform: ${transform};\n}`,
      );
    expect(css).toMatch(
      /\.analyzr-net \.analyzr-net-count \{\s*transform: translate\(-50%, -50%\);/,
    );
  });

  it('moves „2×“ off a box beside the line, 2 px from it on screen at every zoom', () => {
    // Event 253's „2×“ from Parcel shipping to Kundenbenachrichtigung, 15 px above „Speditions…“
    const line: Drawing = {
      ...crowd,
      nodes: [
        { ...crowd.nodes[0]!, id: 'node-0', box: box(964, 94) },
        { ...crowd.nodes[0]!, id: 'node-1', box: box(700, 207) },
      ],
      edges: [
        {
          ...crowd.edges[0]!,
          points: [
            { x: 920, y: 333 },
            { x: 934, y: 333 },
            { x: 934, y: 79 },
            { x: 1228, y: 79 },
          ],
        },
      ],
    };
    const size = overlaySize('2×', mono6);
    const place = countPlaces(line, quiet, mono6).get('edge-0')!;
    expect(edgeLabelPoint(line.edges[0]!.points)).toEqual({ x: 1081, y: 79 });
    expect(place).toEqual({ at: { x: 1081, y: 79 }, side: 'above' });
    // what it covers across the range, clear of both boxes
    expect(line.nodes.some((n) => overlapping(countReach(place, size), n.box))).toBe(false);
    for (const zoom of ONE_LINE) {
      const rect = countRect(place, size, zoom);
      expect(line.nodes.some((n) => overlapping(rect, n.box))).toBe(false);
      // centred above the line's middle, its bottom 2 px above the line on screen, not drifting
      // away as the zoom grows (a place fixed in the drawing at 0.3 stood 22 px off at 0.849)
      expect(rect.x + rect.width / 2).toBeCloseTo(1081, 9);
      expect((79 - (rect.y + rect.height)) * zoom).toBeCloseTo(OVERLAY_GAP, 9);
      expect(rect.height * zoom).toBeCloseTo(size.height, 9);
      const reach = countReach(place, size);
      expect(rect.y).toBeGreaterThanOrEqual(reach.y - 1e-9);
      expect(rect.y + rect.height).toBeLessThanOrEqual(reach.y + reach.height + 1e-9);
    }
    // the overlay carries its side for the stylesheet, anchored at the line's middle (from the
    // top left of the waypoints' box); from 0.85 and below 0.3 centred there
    const count = (view: OverlayView) => {
      const out: { side: string | undefined; position: { top: number; left: number } }[] = [];
      const overlays = {
        add: (_e: unknown, _t: string, o: { html: HTMLElement; position: never }) => {
          if (o.html.className === 'analyzr-net-count')
            out.push({ side: o.html.dataset['side'], position: o.position });
        },
        remove: vi.fn(),
      };
      applyOverlays(overlays as never, line, quiet, (id) => ({ id }) as never, view);
      return out;
    };
    const counts = new Map([['edge-0', place]]);
    expect(count({ mode: 'line', counts })).toEqual([
      { side: 'above', position: { top: 79 - 79, left: 1081 - 920 } },
    ]);
    for (const mode of ['lines', 'far'] as const)
      expect(count({ mode, counts })).toEqual([
        { side: 'middle', position: { top: 0, left: 1081 - 920 } },
      ]);
    // from 0.85 on its line's middle again, clear of the box 15 px below it
    expect(overlapping(centredRect({ x: 1081, y: 79 }, size, 0.85), line.nodes[0]!.box)).toBe(
      false,
    );
    // an upright segment: left of it, then right
    const upright: Drawing = {
      ...line,
      nodes: [{ ...crowd.nodes[0]!, id: 'node-0', box: box(940, 170) }],
      edges: [
        {
          ...crowd.edges[0]!,
          points: [
            { x: 934, y: 0 },
            { x: 934, y: 400 },
          ],
        },
      ],
    };
    const left = countPlaces(upright, quiet, mono6).get('edge-0')!;
    expect(left).toEqual({ at: { x: 934, y: 200 }, side: 'left' });
    for (const zoom of ONE_LINE) {
      const rect = countRect(left, size, zoom);
      expect((934 - (rect.x + rect.width)) * zoom).toBeCloseTo(OVERLAY_GAP, 9);
    }
    // a place clear of the boxes overlaps another „2×“ least; none clear: the middle
    const boxed: Drawing = {
      ...line,
      nodes: [{ ...crowd.nodes[0]!, id: 'node-0', box: { x: 900, y: 0, width: 400, height: 400 } }],
    };
    expect(countPlaces(boxed, quiet, mono6).get('edge-0')).toEqual({
      at: { x: 1081, y: 79 },
      side: 'middle',
    });
  });

  // ---------------------------------------------------------------- S5: an analysis (§4.8)

  /**
   * An impact over the crowd: distances of one and two digits, on boxes with and without open
   * ends and with long names, reached over „gilt“ and only over open relations; one process on a
   * path (no tag) and a path's target („Ziel“).
   */
  const MARKS = new Map<string, NetworkMark>([
    ['node-0', { distance: 10, look: 'holds', target: false }],
    ['node-1', { distance: 1, look: 'holds', target: false }],
    ['node-4', { distance: 10, look: 'open', target: false }],
    ['node-5', { distance: 2, look: 'open', target: false }],
    ['node-7', { distance: 2, look: 'holds', target: false }],
    ['node-3', { distance: null, look: 'holds', target: false }],
    ['node-8', { distance: null, look: 'open', target: true }],
  ]);
  const analysed: DrawingState = { ...quiet, analysed: true, marks: MARKS };
  /** The text's rectangle on screen around a baseline `y` (screen px), its ink as Geist's. */
  const inkRect = (centre: number, width: number, y: number, px: number): Rect => ({
    left: centre - width / 2,
    right: centre + width / 2,
    top: y - 0.73 * px,
    bottom: y + 0.17 * px,
  });
  /**
   * What each crowd box shows of its name at `zoom` with the marks of `state`, as the renderer
   * draws it: one line (11 px measured by `mono6`) or two lines (13 px measured by `mono`), as
   * rectangles on screen.
   */
  function nameRects(
    zoom: number,
    state: DrawingState = analysed,
    exact = zoom,
    overlayMeasure: Measure = mono6,
  ) {
    const gfx = new Map<string, SVGElement>();
    for (const node of crowd.nodes) {
      const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      drawNode(g, node.box as never, node);
      gfx.set(node.id, g);
    }
    const names = createNameZoom(document.createElement('div'), (id) => gfx.get(id));
    names.drawn(crowd.nodes, [], mono6, overlayMeasure, mono);
    names.marked(state.marks, state.analysed);
    names.zoomed(zoom);
    return new Map(
      crowd.nodes.map((node) => {
        const g = gfx.get(node.id)!;
        const lines = g.querySelector('.analyzr-net-name')!;
        const line = g.querySelector('.analyzr-net-line-name')!;
        const rects: Rect[] = [];
        if (lines.getAttribute('display') !== 'none')
          for (const t of lines.querySelectorAll('tspan')) {
            const x = (node.box.x + Number(t.getAttribute('x'))) * exact;
            const y = (node.box.y + Number(t.getAttribute('y'))) * exact;
            rects.push(inkRect(x, mono(t.textContent) * exact, y, NAME_FONT.size * exact));
          }
        else if (line.getAttribute('display') !== 'none') {
          const size = Number(line.getAttribute('font-size'));
          const x = (node.box.x + Number(line.getAttribute('x'))) * exact;
          const y = (node.box.y + Number(line.getAttribute('y'))) * exact;
          rects.push(inkRect(x, mono6(line.textContent), y, size * exact));
        }
        return [
          node.id,
          { rects, lines: [...lines.querySelectorAll('tspan')].map((t) => t.textContent) },
        ];
      }),
    );
  }
  /** The task's zooms: 0.3 (and the least it stands for), the fits, 0.849, 0.85, 1 and more. */
  const MARK_ZOOMS = [0.3 - ZOOM_ROUNDING, 0.3, 0.323, 0.394, 0.6, 0.849, 0.85, 1, 1.5];

  it('shows a reached process’s distance inside its own box from 0.3, clear of everything', () => {
    const geist: Measure = (text) => [...text].reduce((w, c) => w + (c === '1' ? 4.7 : 6.8), 0);
    for (const measure of [mono6, geist])
      for (const zoom of MARK_ZOOMS) {
        // diagram-js reports 0.3 for the least exact zoom it stands for: the names and the
        // overlays follow the reported zoom, the screen the exact one
        const reported = Math.max(zoom, ONE_LINE_MIN_ZOOM);
        const mode = nameMode(reported);
        const shown = added(
          { mode, counts: countPlaces(crowd, analysed, measure) },
          zoom,
          measure,
          analysed,
        );
        const marks = shown.filter((o) => o.className === 'analyzr-net-mark');
        // one per reached process with a distance and on the target, none on the path's process
        expect(
          marks.map((m) => m.id),
          `${zoom}`,
        ).toEqual(['node-0', 'node-1', 'node-4', 'node-5', 'node-7', 'node-8']);
        expect(marks.map((m) => m.text)).toEqual([
          'Abstand 10, gilt',
          'Abstand 1, gilt',
          'Abstand 10, nur über offene Relationen',
          'Abstand 2, nur über offene Relationen',
          'Abstand 2, gilt',
          'Ziel, nur über offene Relationen',
        ]);
        // from 0.3 to 0.85 in the count tag's place, and no count tag on any box while an
        // analysis is shown: no number reads two ways (UX review); from 0.85 „2 offen“ stays on
        // the border beside it
        const tags = shown.filter((o) => o.className === 'analyzr-net-tag').map((o) => o.id);
        const badges = shown.filter((o) => o.className === 'analyzr-net-badge').map((o) => o.id);
        if (mode === 'line') {
          expect(tags, `${zoom}`).toEqual([]);
          expect(badges).toEqual([]);
        } else {
          expect(tags).toEqual([]);
          expect(badges).toEqual(['node-1', 'node-4', 'node-7', 'node-9', 'node-10']);
        }
        const names = nameRects(reported, analysed, zoom, measure);
        for (const m of marks) {
          const node = crowd.nodes.find((n) => n.id === m.id)!;
          const own = onScreen(node.box, zoom);
          const label = `${node.name} at ${zoom}`;
          // inside its own box, clear of the selection's stroke, TAG_INSET from the right border
          expect(within(m.rect, own, 1.5 * zoom), label).toBe(true);
          expect(m.rect.right).toBeCloseTo(own.right - TAG_INSET, 9);
          expect(m.rect.bottom - m.rect.top).toBe(TAG_HEIGHT);
          // never over another box: it reads as its own box's
          expect(
            crowd.nodes.filter((n) => n.id !== m.id && meets(m.rect, onScreen(n.box, zoom))),
            label,
          ).toEqual([]);
          // never over its name, which ends TAG_GAP before it (two lines wrapped left of it)
          const name = names.get(m.id)!;
          expect(name.rects.length, label).toBeGreaterThan(0);
          for (const r of name.rects) {
            expect(meets(r, m.rect), label).toBe(false);
            if (reported === zoom)
              expect(r.right, label).toBeLessThanOrEqual(m.rect.left - TAG_GAP + 1e-9);
          }
          if (mode === 'lines') expect(name.lines.length).toBeLessThanOrEqual(2);
        }
        // nor over any other overlay: count tags, „2 offen“, „2×“, another distance
        for (const m of marks)
          for (const o of shown)
            if (o !== m)
              expect(meets(m.rect, o.rect), `${m.id} × ${o.id} ${o.className} at ${zoom}`).toBe(
                false,
              );
      }
  });

  it('shows no distance below 0.3, nor on a dimmed process', () => {
    const far = added({ mode: 'far' }, 0.29, mono6, analysed);
    expect(far.filter((o) => o.className === 'analyzr-net-mark')).toEqual([]);
    const dimmed = added({ mode: 'line', counts: new Map() }, 0.6, mono6, {
      ...analysed,
      dimmed: new Set(['node-0', 'node-1']),
    });
    expect(dimmed.filter((o) => o.className === 'analyzr-net-mark').map((o) => o.id)).toEqual([
      'node-4',
      'node-5',
      'node-7',
      'node-8',
    ]);
    // the count tags only without an analysis: the same boxes show theirs again
    const back = added({ mode: 'line', counts: new Map() }, 0.6, mono6, quiet);
    expect(back.filter((o) => o.className === 'analyzr-net-tag').map((o) => o.id)).toEqual([
      'node-1',
      'node-4',
      'node-7',
      'node-9',
      'node-10',
    ]);
    // below 0.3 the boxes show no name, marked or not
    const names = nameRects(0.29);
    expect([...names.values()].every((n) => n.rects.length === 0)).toBe(true);
  });

  it('cuts and wraps a reached name to the room left of its distance, and back without it', () => {
    // two lines from 0.85: wrapped to the room the tag leaves at the least zoom 0.85 stands for
    const w = tagWidth(10, mono6);
    const room = linesRoom(w);
    const least = TWO_LINES_MIN_ZOOM - ZOOM_ROUNDING;
    expect(room.centre + room.width / 2).toBeCloseTo(220 - (TAG_INSET + w + TAG_GAP) / least, 9);
    expect(room.centre - room.width / 2).toBeCloseTo(12, 9);
    expect(linesRoom(0)).toEqual({ width: 196, centre: 110 });
    const at = (zoom: number, state: DrawingState) => nameRects(zoom, state).get('node-0')!;
    // „Auskunftei-Schnittstelle“ fits 196 px on one line, not the room beside „10“
    expect(at(0.85, quiet).lines).toEqual(['Auskunftei-Schnittstelle']);
    expect(at(0.85, analysed).lines).toEqual(
      wrapName('Auskunftei-Schnittstelle', mono, room.width),
    );
    expect(at(0.85, analysed).lines).toHaveLength(2);
    // the analysis gone: the drawn lines again, centred, on the same boxes
    const gfx = new Map<string, SVGElement>();
    for (const node of crowd.nodes) {
      const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      drawNode(g, node.box as never, node);
      gfx.set(node.id, g);
    }
    const names = createNameZoom(document.createElement('div'), (id) => gfx.get(id));
    names.drawn(crowd.nodes, [], mono6, mono6, mono);
    names.marked(MARKS);
    const tspans = (id: string) =>
      [...gfx.get(id)!.querySelectorAll('.analyzr-net-name tspan')].map((t) => ({
        text: t.textContent,
        x: Number(t.getAttribute('x')),
      }));
    expect(tspans('node-4').map((t) => t.x)).toEqual([room.centre]);
    expect(tspans('node-0')).toHaveLength(2);
    // one line from 0.3 to 0.85: cut to the room beside the distance, not the count tag
    names.zoomed(0.6);
    const line = gfx.get('node-0')!.querySelector('.analyzr-net-line-name')!;
    expect(line.textContent).toBe(oneLineName('Auskunftei-Schnittstelle', 0.6, mono6, w));
    expect(Number(line.getAttribute('x'))).toBe(lineRoom(0.6, w).centre);
    // a box with open ends and no mark: its name not cut for a count tag an analysis hides
    const nine = gfx.get('node-9')!.querySelector('.analyzr-net-line-name')!;
    names.zoomed(0.394);
    const cut = oneLineName('Bestellfreigabe', 0.394, mono6, tagWidth(1, mono6));
    expect(cut).not.toBe(oneLineName('Bestellfreigabe', 0.394, mono6, 0));
    expect(nine.textContent).toBe(oneLineName('Bestellfreigabe', 0.394, mono6, 0));
    names.marked(new Map());
    expect(nine.textContent).toBe(cut);
    names.zoomed(0.6);
    expect(line.textContent).toBe(oneLineName('Auskunftei-Schnittstelle', 0.6, mono6, 0));
    names.zoomed(1);
    for (const node of crowd.nodes)
      expect(tspans(node.id)).toEqual(node.lines.map((text) => ({ text, x: 110 })));
  });

  it('marks the look by classes the stylesheet paints: never a dashed ring for open ones', () => {
    // the distance tag: the count tag's size and font, round, filled for „gilt“
    const rule = /\.analyzr-net \.analyzr-net-mark \{([^}]*)\}/.exec(css)?.[1] ?? '';
    for (const declaration of [
      'display: inline-block;',
      'vertical-align: top;',
      'box-sizing: border-box;',
      'min-width: 13px;',
      'padding: 0 3px;',
      'border: 1px solid var(--cd-blau);',
      'pointer-events: none;',
      `transform: translate(calc(-100% - ${TAG_INSET}px), -50%);`,
    ])
      expect(rule, declaration).toContain(declaration);
    expect(rule).toMatch(/font:\s*600 11px\/11px 'Geist Variable'/);
    expect(css).toMatch(
      /\.analyzr-net-mark\[data-look='holds'\] \{\s*background: var\(--cd-blau\);\s*color: var\(--cd-weiss\);/,
    );
    // „gilt“ (on a path too): a solid outline; open: a tinted box; no dash on any of them (the
    // search hit's ring is dashed, 5 px outside the box)
    const analysis = css.slice(css.indexOf('.analyzr-net-holds'));
    expect(analysis).not.toMatch(/dasharray/);
    expect(css).not.toMatch(/analyzr-net-path/);
    // 2 px of the drawing or 1 px on screen; the selection 3 px or 2 px on screen: the start
    // stays the selection at every zoom, the overview's fits too (UX review, D2)
    expect(css).toMatch(
      /\.analyzr-net-holds \.analyzr-net-box \{\s*stroke: var\(--cd-blau\);\s*stroke-width: max\(2px, calc\(1px \/ var\(--analyzr-net-zoom, 1\)\)\);/,
    );
    expect(css).toMatch(/\.analyzr-net-open \.analyzr-net-box \{\s*fill: var\(--cd-info-soft\);/);
    expect(css).toMatch(
      /\.selected \.analyzr-net-box \{\s*stroke: var\(--cd-blau\);[^}]*stroke-width: max\(3px, calc\(2px \/ var\(--analyzr-net-zoom, 1\)\)\);/,
    );
    expect(ZOOM_PROPERTY).toBe('--analyzr-net-zoom');
    const onScreenWidth = (drawing: number, least: number, zoom: number) =>
      Math.max(drawing * zoom, least);
    for (const zoom of [0.3, 0.323, 0.394, 0.6, 0.85, 1, 1.5]) {
      const selected = onScreenWidth(3, 2, zoom);
      const holds = onScreenWidth(2, 1, zoom);
      expect(selected / holds, `${zoom}`).toBeGreaterThanOrEqual(1.5);
      // the selection's outer half stays inside the hit's ring (5 px out, 2 px wide)
      expect(selected / 2, `${zoom}`).toBeLessThan((5 - 1) * zoom);
    }
    // an edge the analysis goes over: darker and thicker than the others, thinner than selected
    expect(css).toMatch(
      /\.analyzr-net-way \{\s*--analyzr-net-wide: max\(2\.5px, calc\(1\.75px \/ var\(--analyzr-net-zoom, 1\)\)\);/,
    );
    expect(css).toMatch(/\.analyzr-net-way \.analyzr-net-line \{\s*stroke: var\(--cd-schwarz\);/);
    const tag = markTag({ distance: 3, look: 'open', target: false })!;
    expect(tag.className).toBe('analyzr-net-mark');
    expect(tag.dataset['look']).toBe('open');
    expect([...tag.childNodes].map((n) => n.textContent)).toEqual([
      'Abstand ',
      '3',
      ', nur über offene Relationen',
    ]);
    expect([...tag.children].map((c) => c.className)).toEqual(['analyzr-net-sr', 'analyzr-net-sr']);
    // the paths' target: „Ziel“, with its certainty where a path reaches it; a process on a path
    // shows no text
    const target = markTag({ distance: null, look: 'holds', target: true })!;
    expect([...target.childNodes].map((n) => n.textContent)).toEqual(['Ziel', ', gilt']);
    const none = markTag({ distance: null, look: null, target: true })!;
    expect(none.dataset['look']).toBe('none');
    expect(none.textContent).toBe('Ziel');
    expect(markTag({ distance: null, look: 'open', target: false })).toBeNull();
    // the renderer sets the zoom on the container, which the strokes above read
    const container = document.createElement('div');
    const zoomed = createNameZoom(container, () => undefined);
    zoomed.zoomed(0.394);
    expect(container.style.getPropertyValue(ZOOM_PROPERTY)).toBe('0.394');
  });
});

const overlapping = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

describe('the text rows by the zoom (§4.4, decision 48)', () => {
  /**
   * A process with `incoming` neighbours calling it, `outgoing` it calls and `both` joined both
   * ways (drawn under „Eingehend“, their edges back along the stacked column's lanes).
   */
  function focusNet(incoming: number, outgoing: number, both = 0) {
    const named = (prefix: string, n: number) =>
      Array.from({ length: n }, (_, i) =>
        networkNode({ ref: `${prefix}${String(i).padStart(2, '0')}#P`, name: `${prefix} ${i}` }),
      );
    const ins = named('i', incoming);
    const outs = named('o', outgoing);
    const boths = named('b', both);
    const call = (from: string, to: string) =>
      networkEdge({
        type: 'call',
        from,
        to,
        relations: [networkMember({ id: `rel_${from}_${to}`, status: 'accepted' })],
      });
    return processNetwork(
      [networkNode({ ref: 'z#P', name: 'Zentrum' }), ...ins, ...outs, ...boths],
      [
        ...ins.map((n) => call(n.ref, 'z#P')),
        ...outs.map((n) => call('z#P', n.ref)),
        ...boths.flatMap((n) => [call(n.ref, 'z#P'), call('z#P', n.ref)]),
      ],
    );
  }
  /** Geist's advances at 600 (em, fonttools on the shipped font), a text at 11 px on screen. */
  const ADVANCE: Record<string, number> = {
    ...{ ' ': 0.236, '0': 0.683, '1': 0.427, '2': 0.642, '3': 0.637, '4': 0.643, '5': 0.656 },
    ...{ '6': 0.615, '7': 0.538, '8': 0.644, '9': 0.618, A: 0.709, E: 0.615, N: 0.748, O: 0.763 },
    ...{ V: 0.709, b: 0.621, d: 0.621, e: 0.591, g: 0.62, h: 0.601, i: 0.269, m: 0.892 },
    ...{ n: 0.601, r: 0.409, s: 0.553, t: 0.427, u: 0.597, w: 0.839, z: 0.567 },
  };
  const geist11: Measure = (text) =>
    [...text].reduce((w, c) => w + (ADVANCE[c] ?? 0.7), 0) * LABEL_PX;
  /** A row's letters at `size` px of the drawing: their ink around the baseline, their width. */
  const ink = (row: DrawnText, size: number): Box => {
    const baseline = row.box.y + captionBaseline(row.box.height, size);
    return {
      x: row.box.x + CAPTION_X,
      y: baseline - CAPTION_INK_ASCENT * size,
      width: (geist11(row.text) * size) / LABEL_PX,
      height: (CAPTION_INK_ASCENT + CAPTION_INK_DESCENT) * size,
    };
  };
  const inside = (a: Box, b: Box) =>
    a.x >= b.x - 1e-9 &&
    a.x + a.width <= b.x + b.width + 1e-9 &&
    a.y >= b.y - 1e-9 &&
    a.y + a.height <= b.y + b.height + 1e-9;
  /** Whether a segment of `points` runs through `r` (Liang–Barsky). */
  const crosses = (r: Box, points: readonly { x: number; y: number }[]) =>
    points.slice(1).some((b, i) => {
      const a = points[i]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      let t0 = 0;
      let t1 = 1;
      for (const [p, q] of [
        [-dx, a.x - r.x],
        [dx, r.x + r.width - a.x],
        [-dy, a.y - r.y],
        [dy, r.y + r.height - a.y],
      ] as const) {
        if (p === 0) {
          if (q < 0) return false;
          continue;
        }
        const t = q / p;
        if (p < 0) t0 = Math.max(t0, t);
        else t1 = Math.min(t1, t);
        if (t0 > t1) return false;
      }
      return true;
    });
  const ZOOMS = [
    0.2995, 0.3, 0.31, 0.323, 0.35, 0.394, 0.407, 0.413, 0.414, 0.42, 0.449, 0.45, 0.549, 0.6,
    0.626, 0.627, 0.741, 0.849, 0.85, 0.917, 1,
  ];

  it('follows the names where a row’s letters fit it, else shows from 0.45 at 12 px as before', () => {
    const wide = focusNet(12, 12);
    const columns = chooseFocusLayout(wide, 'z#P', 'desktop', { width: 4000, height: 4000 })!;
    const stacked = chooseFocusLayout(wide, 'z#P', 'phone', NETWORK_VIEWPORTS.phone)!;
    // the rules review's stacked views: „und n weitere“ beside the lanes back to both-way ones
    const laneNets = [focusNet(5, 0, 1), focusNet(8, 0, 2), focusNet(16, 4, 4)];
    const lanes = laneNets.map((n) =>
      chooseFocusLayout(n, 'z#P', 'phone', NETWORK_VIEWPORTS.phone)!,
    );
    expect([columns.rule, stacked.rule, ...lanes.map((l) => l.rule)]).toEqual([
      'columns',
      'stacked-capped',
      'stacked-capped',
      'stacked-capped',
      'stacked-capped',
    ]);
    const drawings = [
      focusDrawing(wide, columns.layout, columns.rule, wrap),
      focusDrawing(wide, stacked.layout, stacked.rule, wrap),
      ...lanes.map((l, i) => focusDrawing(laneNets[i]!, l.layout, l.rule, wrap)),
      overviewDrawing(network, rowGeometry(), true, wrap),
    ];
    expect(drawings.map((d) => d.texts.map((t) => t.text))).toEqual([
      ['Eingehend', 'und 2 weitere', 'Ausgehend', 'und 2 weitere'],
      ['Eingehend', 'und 8 weitere', 'Ausgehend', 'und 8 weitere'],
      ['Eingehend', 'und 2 weitere'],
      ['Eingehend', 'und 6 weitere'],
      ['Eingehend', 'und 16 weitere', 'Ausgehend'],
      ['Ohne Verbindung im Netz'],
    ]);
    for (const zoom of ZOOMS)
      for (const d of drawings)
        for (const row of d.texts) {
          const at = `„${row.text}“ at ${zoom}`;
          const size = captionFontSize(zoom, row.box, geist11(row.text));
          // hidden below 0.3 with the names; shown wherever it showed before (from 0.45)
          if (zoom < ONE_LINE_MIN_ZOOM - ZOOM_ROUNDING / 2) expect(size, at).toBeNull();
          if (zoom >= CAPTION_MIN_ZOOM) expect(size, at).not.toBeNull();
          if (size === null) continue;
          const letters = ink(row, size);
          if (size * (zoom - ZOOM_ROUNDING) >= LABEL_PX) {
            // following the names: its letters inside its row, never smaller than 12 px
            expect(inside(letters, row.box), at).toBe(true);
            expect(size).toBeGreaterThanOrEqual(CAPTION_SIZE);
          } else {
            // else as before decision 48: 12 px of the drawing from 0.45
            expect(size, at).toBe(CAPTION_SIZE);
            expect(zoom, at).toBeGreaterThanOrEqual(CAPTION_MIN_ZOOM);
          }
          expect(
            d.nodes.filter((n) => overlapping(letters, n.box)).map((n) => n.name),
            at,
          ).toEqual([]);
          expect(
            d.edges.filter((e) => crosses(letters, e.points)).map((e) => e.key),
            at,
          ).toEqual([]);
        }
    // the thresholds: the letters' 0.9 em fit 24 px from 11 × 0.9 / 24 = 0.4125 (the reported
    // zoom 0.414, by `lineFontSize`'s rounding); a header from there, the strip's 136.4 px at
    // 11 px fit its 218 from 0.626
    const header = drawings[0]!.texts[0]!;
    const width = geist11(header.text);
    expect(captionFontSize(0.413, header.box, width)).toBeNull();
    expect(captionFontSize(0.414, header.box, width)).toBe(lineFontSize(0.414));
    const strip = drawings[5]!.texts[0]!;
    const stripWidth = geist11(strip.text);
    expect(stripWidth).toBeCloseTo(136.37, 2);
    expect(captionFontSize(0.449, strip.box, stripWidth)).toBeNull();
    expect(captionFontSize(0.45, strip.box, stripWidth)).toBe(CAPTION_SIZE);
    expect(captionFontSize(0.626, strip.box, stripWidth)).toBe(CAPTION_SIZE);
    expect(captionFontSize(0.627, strip.box, stripWidth)).toBe(lineFontSize(0.627));
    // never smaller on screen as the zoom grows, from 0.3 to 1.5 as diagram-js reports it (but
    // for `lineFontSize`'s rounding, at most 0.2 % above 11 px)
    for (const row of [header, strip]) {
      let last = 0;
      for (let i = 300; i <= 1500; i++) {
        const size = captionFontSize(i / 1000, row.box, geist11(row.text));
        const px = size === null ? 0 : size * (i / 1000);
        expect(px, `„${row.text}“ at ${i / 1000}`).toBeGreaterThanOrEqual(last - 0.002 * LABEL_PX);
        last = px;
      }
    }
    // 12 px of the drawing from about 0.917, its letters centred on the row
    expect(captionFontSize(1, header.box, width)).toBe(CAPTION_SIZE);
    expect(captionBaseline(24, 12)).toBeCloseTo(15.36, 9);
  });
});

// ---- a small network

const nodes = [
  networkNode({ ref: 'a#P', name: 'Auftrag' }),
  networkNode({ ref: 'b#P', name: 'Bonität', openEnds: { total: 2, byKind: {} } }),
  networkNode({ ref: 'c#P', name: 'Calls' }),
  networkNode({ ref: 'd#P', name: 'Druck' }),
  networkNode({ ref: 'e#P', name: 'Einsam', connected: false }),
];
const edges = [
  networkEdge({
    type: 'call',
    from: 'a#P',
    to: 'b#P',
    relations: [networkMember({ id: 'rel_1', status: 'accepted' })],
  }),
  networkEdge({
    type: 'message',
    from: 'b#P',
    to: 'a#P',
    relations: [networkMember({ id: 'rel_2', status: 'proposed' })],
  }),
  networkEdge({
    type: 'signal',
    from: 'b#P',
    to: 'c#P',
    relations: [
      networkMember({ id: 'rel_3', status: 'held' }),
      networkMember({ id: 'rel_4', status: 'held' }),
    ],
  }),
  networkEdge({ type: 'flow', from: 'c#P', to: 'd#P' }),
];
const network = processNetwork(nodes, edges);
const keyed = { ...network, graphKey: network.graphKey };

/** A geometry as S2's `layoutNetwork` answers it: boxes in a row, straight lines. */
function rowGeometry(): NetworkGeometry {
  const connected = nodes.filter((n) => n.connected);
  const box = (i: number) => ({ x: 12 + i * 300, y: 12, width: 220, height: 52 });
  const at = new Map(connected.map((n, i) => [n.ref, box(i)]));
  return {
    width: 12 + connected.length * 300,
    height: 76,
    nodes: connected.map((n, i) => ({ ref: n.ref, ...box(i) })),
    edges: edges.map((e) => ({
      key: e.key,
      from: e.from,
      to: e.to,
      points: [
        { x: at.get(e.from)!.x + 220, y: 38 },
        { x: at.get(e.to)!.x, y: 38 },
      ],
    })),
  };
}
const wrap = (name: string) => wrapName(name, mono);

describe('the overview drawing', () => {
  it('draws the connected processes at their ELK boxes, with synthetic ids', () => {
    const d = overviewDrawing(network, rowGeometry(), false, wrap);
    expect(d.kind).toBe('overview');
    expect(d.nodes.map((n) => n.ref)).toEqual(['a#P', 'b#P', 'c#P', 'd#P']);
    expect(d.nodes.map((n) => n.id)).toEqual(['node-0', 'node-1', 'node-2', 'node-3']);
    expect(d.edges.every((e) => /^edge-\d+$/.test(e.id))).toBe(true);
    expect(d.nodes[1]!.openEnds).toBe(2);
    expect(d.texts).toEqual([]);
  });

  it('draws the strip „Ohne Verbindung im Netz“ below the drawing on request', () => {
    const geometry = rowGeometry();
    const d = overviewDrawing(network, geometry, true, wrap);
    const strip = d.nodes.filter((n) => n.strip);
    expect(strip.map((n) => n.ref)).toEqual(['e#P']);
    expect(strip[0]!.box.y).toBeGreaterThan(geometry.height);
    expect(d.texts.map((t) => t.text)).toEqual(['Ohne Verbindung im Netz']);
    expect(d.height).toBeGreaterThan(strip[0]!.box.y + NETWORK_NODE_HEIGHT);
  });

  it('lays the strip out in rows that fit the drawing', () => {
    const s = stripLayout({ width: 1000, height: 400 }, 9);
    expect(s.boxes).toHaveLength(9);
    expect(new Set(s.boxes.map((b) => b.y)).size).toBe(3);
    expect(Math.max(...s.boxes.map((b) => b.x + b.width))).toBeLessThanOrEqual(1000);
    expect(s.header.y).toBeGreaterThan(400);
    expect(stripLayout({ width: 0, height: 0 }, 0).boxes).toEqual([]);
  });

  it('decides `fits` on the ELK drawing at 0.3 in the canvas less its chrome', () => {
    const wide = { ...rowGeometry(), width: 3000, height: 800 };
    expect(drawnOverviewFits(wide, freeViewport({ width: 1018, height: 900 }, 'desktop'))).toBe(
      true,
    );
    expect(drawnOverviewFits(wide, freeViewport({ width: 390, height: 700 }, 'phone'))).toBe(false);
    const free = freeViewport({ width: 1000, height: 700 }, 'desktop');
    const chrome = CANVAS_CHROME.desktop;
    expect(free).toEqual({
      width: 1000 - chrome.left - chrome.right,
      height: 700 - chrome.top - chrome.bottom,
    });
    expect(fitArea({ width: 1000, height: 700 }, 'desktop')).toEqual({
      x: chrome.left + 16,
      y: chrome.top + 16,
      width: free.width - 32,
      height: free.height - 32,
    });
  });

  it('fits the whole overview never below 0.3: with the strip, from the top', () => {
    const size = { width: 972, height: 900 };
    const area = fitArea(size, 'desktop');
    // event 253 at 1440 × 900: width-bound, centred
    const elk = { x: 0, y: 0, width: 2264, height: 911 };
    const fitted = fitViewbox(elk, area, size, ONE_LINE_MIN_ZOOM);
    expect(fitted.scale).toBeCloseTo(area.width / 2264, 6);
    expect(fitted.scale).toBeGreaterThan(0.3);
    expect(-fitted.y * fitted.scale).toBeCloseTo(
      area.y + (area.height - 911 * fitted.scale) / 2,
      6,
    );
    // a small drawing never past scale 1, centred both ways
    const small = fitViewbox({ x: 0, y: 0, width: 300, height: 100 }, area, size, 0.3);
    expect(small.scale).toBe(FIT_MAX_SCALE);
    expect(-small.x).toBeCloseTo(area.x + (area.width - 300) / 2, 6);
    // the strip makes it 3,000 px tall: 0.3, not the 0.23 the whole would need, its top at the
    // area's top and the strip running on below the canvas
    const strip = { x: 0, y: 0, width: 2264, height: 3000 };
    expect(fitViewbox(strip, area, size).scale).toBeCloseTo(area.height / 3000, 6);
    const floored = fitViewbox(strip, area, size, ONE_LINE_MIN_ZOOM);
    expect(floored.scale).toBe(0.3);
    expect(-floored.y * 0.3).toBeCloseTo(area.y, 6);
    expect(-floored.x * 0.3).toBeCloseTo(area.x + (area.width - 2264 * 0.3) / 2, 6);
    expect(floored.width).toBeCloseTo(size.width / 0.3, 6);
    expect(floored.height).toBeCloseTo(size.height / 0.3, 6);
  });
});

describe('the focus view (§4.4)', () => {
  /** A process with `count` callers, each joined by one call. */
  function star(count: number) {
    const many = [
      networkNode({ ref: 'z#P', name: 'Zentrum' }),
      ...Array.from({ length: count }, (_, i) =>
        networkNode({ ref: `n${String(i).padStart(2, '0')}#P`, name: `Nachbar ${i}` }),
      ),
    ];
    const calls = many.slice(1).map((n) =>
      networkEdge({
        type: 'call',
        from: n.ref,
        to: 'z#P',
        relations: [networkMember({ id: `rel_${n.ref}`, status: 'accepted' })],
      }),
    );
    return processNetwork(many, calls);
  }

  it('draws three columns from 1024 px where they fit at 0.8', () => {
    const chosen = chooseFocusLayout(network, 'b#P', 'desktop', { width: 1018, height: 668 });
    expect(chosen?.rule).toBe('columns');
    expect(chosen?.layout.viewport).toBe('desktop');
  });

  it('stacks the groups where three columns do not fit, and caps them at 4 where that fails', () => {
    const narrow = { width: 700, height: 1200 };
    expect(chooseFocusLayout(network, 'b#P', 'desktop', narrow)?.rule).toBe('stacked');
    const low = { width: 700, height: 500 };
    const capped = chooseFocusLayout(star(9), 'z#P', 'desktop', low);
    expect(capped?.rule).toBe('stacked-capped');
    expect(capped?.layout.groups[0]?.nodes).toHaveLength(4);
    expect(capped?.layout.groups[0]?.more?.count).toBe(5);
  });

  it('stacks on the phone at a cap of 4', () => {
    const chosen = chooseFocusLayout(star(9), 'z#P', 'phone', NETWORK_VIEWPORTS.phone);
    expect(chosen?.rule).toBe('stacked-capped');
    const d = focusDrawing(star(9), chosen!.layout, chosen!.rule, wrap);
    expect(d.texts.map((t) => t.text)).toEqual([GROUP_TITLE.incoming, 'und 5 weitere']);
    expect(d.nodes).toHaveLength(5);
  });

  it('counts the lines the filters hide of an impact over those it draws, not behind „und n weitere“', () => {
    const net = star(9);
    const chosen = chooseFocusLayout(net, 'z#P', 'phone', NETWORK_VIEWPORTS.phone)!;
    const edges = new Set(net.edges.map((e) => e.key));
    const lacking = (types?: NetworkEdgeType[]) =>
      drawingState(focusDrawing(net, chosen.layout, chosen.rule, wrap), net, {
        filters: filters(undefined, types),
        selection: { kind: 'process', ref: 'z#P' },
        hits: new Set(),
        analysis: { kind: 'impact', nodes: new Map(), edges },
      }).lacking;
    expect([edges.size, lacking(), lacking(['message'])]).toEqual([9, 0, 4]);
  });

  it('draws a neighbour joined both ways once under „Eingehend“, with both edges', () => {
    const chosen = chooseFocusLayout(network, 'b#P', 'desktop', { width: 1018, height: 668 })!;
    const d = focusDrawing(network, chosen.layout, chosen.rule, wrap);
    expect(d.nodes.filter((n) => n.ref === 'a#P')).toHaveLength(1);
    expect(d.edges.filter((e) => e.from === 'a#P' || e.to === 'a#P')).toHaveLength(2);
    expect(d.texts.map((t) => t.text)).toEqual(['Eingehend', 'Ausgehend']);
    expect(d.rule).toBe('columns');
  });

  it('answers null for a process outside the answer', () => {
    expect(chooseFocusLayout(network, 'x#P', 'desktop', { width: 1018, height: 668 })).toBeNull();
  });
});

describe('the drawing under filters, selection and search (§4.4, §4.5)', () => {
  const drawing: Drawing = overviewDrawing(network, rowGeometry(), true, wrap);
  const idOf = (ref: string) => drawing.nodes.find((n) => n.ref === ref)!.id;
  const edgeId = (key: string) => drawing.edges.find((e) => e.key === key)!.id;
  const base = { filters: filters(), selection: null, hits: new Set<string>() };

  it('keeps the dashes of an edge the filters hide, and hides it for good (B1)', () => {
    // drawn with its own status, before any filter is applied
    const drawn = (key: string) => drawing.edges.find((e) => e.key === key)!.status;
    expect(drawn('message|b#P|a#P')).toBe('proposed');
    expect(drawn('flow|c#P|d#P')).toBe('accepted');
    const state = drawingState(drawing, network, { ...base, filters: filters(['accepted']) });
    const hidden = edgeId('message|b#P|a#P');
    expect(state.hidden.has(hidden)).toBe(true);
    expect(state.status.get(hidden)).toBe('proposed');
    expect(state.status.size).toBe(drawing.edges.length);
    // diagram-js writes `display: block` inline on every element it draws: only this beats it
    expect(css).toMatch(/\.djs-element\.analyzr-net-hidden \{\s*display: none !important;/);
  });

  it('lets no drag select the drawing’s text, which the browser would drag from then on', () => {
    expect(css).toMatch(/\.analyzr-net \.djs-container \{[^}]*\buser-select: none;/);
  });

  it('takes a drawing no smaller than 0.3, but a focus view as small as its fit needs (N1)', () => {
    const [large, small] = [1, 0.2].map((s) => ({
      width: s * drawing.width + 2 * NETWORK_FIT_INSET,
      height: s * drawing.height + 2 * NETWORK_FIT_INSET,
    })) as [Viewport, Viewport];
    expect(leastZoom(drawing, large)).toBe(0.3);
    expect(leastZoom(drawing, small)).toBe(0.3);
    const focus = { ...drawing, kind: 'focus' as const };
    expect(leastZoom(focus, large)).toBe(0.3);
    expect(leastZoom(focus, small)).toBeCloseTo(0.2, 6);
  });

  it('hides edges the filters leave out and dims processes left without one', () => {
    const state = drawingState(drawing, network, base);
    expect(state.hidden).toEqual(new Set([edgeId('signal|b#P|c#P')]));
    expect(state.status.get(edgeId('message|b#P|a#P'))).toBe('proposed');
    expect(state.status.get(edgeId('flow|c#P|d#P'))).toBe('accepted');
    // c#P keeps the flow; the strip's process is never dimmed for having no edge
    expect(state.dimmed).toEqual(new Set());
    const calls = drawingState(drawing, network, {
      ...base,
      filters: filters(undefined, ['call']),
    });
    expect(calls.dimmed).toEqual(new Set([idOf('c#P'), idOf('d#P')]));
  });

  it('dims all but the selection and its neighbours, and keeps their labels', () => {
    const state = drawingState(drawing, network, {
      ...base,
      selection: { kind: 'process', ref: 'a#P' },
      hits: new Set(['d#P']),
    });
    expect(state.selected).toBe(idOf('a#P'));
    expect(state.around).toEqual(
      new Set([idOf('a#P'), idOf('b#P'), edgeId('call|a#P|b#P'), edgeId('message|b#P|a#P')]),
    );
    expect(state.dimmed.has(idOf('c#P'))).toBe(true);
    expect(state.dimmed.has(edgeId('flow|c#P|d#P'))).toBe(true);
    expect(state.dimmed.has(idOf('b#P'))).toBe(false);
    expect(state.hits).toEqual(new Set([idOf('d#P')]));
    expect(state.labelled).toEqual(new Set([idOf('a#P'), idOf('b#P'), idOf('d#P')]));
  });

  it('outlines an edge the search found by its name, but not one the filters hide', () => {
    const state = drawingState(drawing, network, {
      ...base,
      hits: new Set(['b#P', 'a#P', 'message|b#P|a#P', 'signal|b#P|c#P']),
    });
    expect(state.hits).toEqual(new Set([idOf('a#P'), idOf('b#P'), edgeId('message|b#P|a#P')]));
    // the far labels are the processes'
    expect(state.labelled).toEqual(new Set([idOf('a#P'), idOf('b#P')]));
  });

  it('puts no overlay on a dimmed element, and „2 offen“ after the name', () => {
    const added: { id: string; className: string; text: string }[] = [];
    const overlays = {
      add: (element: { id: string }, _type: string, o: { html: HTMLElement }) => {
        added.push({ id: element.id, className: o.html.className, text: o.html.textContent });
      },
      remove: vi.fn(),
    };
    const elementOf = (id: string) => ({ id }) as never;
    const shown = { ...base, filters: filters(['accepted', 'proposed', 'held']) };
    const all = drawingState(drawing, network, { ...shown, hits: new Set(['b#P']) });
    applyOverlays(overlays as never, drawing, all, elementOf);
    expect(added).toEqual([
      { id: idOf('b#P'), className: 'analyzr-net-far-label', text: 'Bonität' },
      { id: idOf('b#P'), className: 'analyzr-net-badge', text: '2 offen' },
      { id: edgeId('signal|b#P|c#P'), className: 'analyzr-net-count', text: '2×' },
    ]);
    // the flow selected: Bonität and the signal are dimmed, so neither keeps an overlay
    added.length = 0;
    const flow = drawingState(drawing, network, {
      ...shown,
      selection: { kind: 'edge', key: 'flow|c#P|d#P' },
    });
    expect(flow.dimmed.has(idOf('b#P'))).toBe(true);
    applyOverlays(overlays as never, drawing, flow, elementOf);
    expect(added.map((a) => a.className)).toEqual([
      'analyzr-net-far-label',
      'analyzr-net-far-label',
    ]);
    expect(added.map((a) => a.text)).toEqual(['Calls', 'Druck']);
  });

  it('selects an edge with its two processes, and none the filters hide', () => {
    const state = drawingState(drawing, network, {
      ...base,
      selection: { kind: 'edge', key: 'call|a#P|b#P' },
    });
    expect(state.around).toEqual(new Set([edgeId('call|a#P|b#P'), idOf('a#P'), idOf('b#P')]));
    const hidden = drawingState(drawing, network, {
      ...base,
      selection: { kind: 'edge', key: 'signal|b#P|c#P' },
    });
    expect(hidden.selected).toBeNull();
    // the panel, on that connection, says so
    expect([state.lacking, hidden.lacking]).toEqual([0, 1]);
  });

  it('an analysis of the selection: what it marks takes the neighbours’ place (S5, §4.8)', () => {
    const analysis = {
      kind: 'impact' as const,
      nodes: new Map<string, NetworkMark>([
        ['a#P', { distance: 1, look: 'holds', target: false }],
        ['b#P', { distance: 1, look: 'holds', target: false }],
        ['c#P', { distance: 2, look: 'open', target: false }],
        ['gone#P', { distance: 1, look: 'open', target: false }],
      ]),
      edges: new Set(['call|a#P|b#P', 'signal|b#P|c#P', 'message|x#P|y#P']),
    };
    const state = drawingState(drawing, network, {
      ...base,
      selection: { kind: 'process', ref: 'a#P' },
      hits: new Set(['d#P']),
      analysis,
    });
    // the start is the selection, never marked; a process the drawing lacks is left out
    expect(state.selected).toBe(idOf('a#P'));
    expect(state.marks).toEqual(
      new Map([
        [idOf('b#P'), { distance: 1, look: 'holds', target: false }],
        [idOf('c#P'), { distance: 2, look: 'open', target: false }],
      ]),
    );
    expect(state.analysed).toBe(true);
    // an edge the filters hide stays hidden, not a way
    expect(state.ways).toEqual(new Set([edgeId('call|a#P|b#P')]));
    expect(state.around).toEqual(
      new Set([idOf('a#P'), idOf('b#P'), idOf('c#P'), edgeId('call|a#P|b#P')]),
    );
    // everything else dimmed, as the selection dims: the neighbour edge back, d, the strip
    expect(state.dimmed).toEqual(
      new Set([idOf('d#P'), idOf('e#P'), edgeId('message|b#P|a#P'), edgeId('flow|c#P|d#P')]),
    );
    expect(state.hidden.has(edgeId('signal|b#P|c#P'))).toBe(true);
    // what the panel says is lacking: that one, not one the drawing never has
    expect(state.lacking).toBe(1);
    // below 0.3 still the hits, the selection and its neighbours (decision 48)
    expect(state.labelled).toEqual(new Set([idOf('a#P'), idOf('b#P'), idOf('d#P')]));
    // „Auswahl einpassen“ fits what it marks
    const box = boxAround(drawing, state.around)!;
    expect(box.x + box.width).toBeGreaterThanOrEqual(612 + 220);
    // no analysis without a process selected; none given: S4's state
    const edge = drawingState(drawing, network, {
      ...base,
      selection: { kind: 'edge', key: 'call|a#P|b#P' },
      analysis,
    });
    expect([edge.marks.size, edge.ways.size, edge.analysed]).toEqual([0, 0, false]);
    const plain = drawingState(drawing, network, {
      ...base,
      selection: { kind: 'process', ref: 'a#P' },
      hits: new Set(['d#P']),
    });
    expect(plain.around).toEqual(
      new Set([idOf('a#P'), idOf('b#P'), edgeId('call|a#P|b#P'), edgeId('message|b#P|a#P')]),
    );
    expect([plain.marks.size, plain.ways.size, plain.analysed]).toEqual([0, 0, false]);
  });

  it('a step without a selection: its processes and the edges touching them stay lit (S6)', () => {
    const shown = { ...base, filters: filters(['accepted', 'proposed', 'held']) };
    const state = drawingState(drawing, network, {
      ...shown,
      step: new Set(['c#P', 'e#P', 'gone#P']),
    });
    // c with the signal from b and the flow to d; the strip's e; a ref the drawing lacks is left
    // out
    expect(state.around).toEqual(
      new Set([idOf('c#P'), idOf('e#P'), edgeId('signal|b#P|c#P'), edgeId('flow|c#P|d#P')]),
    );
    // the rest dims, as a selection dims it: b and d too, though an edge to c is lit
    expect(state.dimmed).toEqual(
      new Set([
        idOf('a#P'),
        idOf('b#P'),
        idOf('d#P'),
        edgeId('call|a#P|b#P'),
        edgeId('message|b#P|a#P'),
      ]),
    );
    // no node moves, nothing selected, no analysis; the step labels nothing below 0.3 (decision
    // 48)
    expect(state.selected).toBeNull();
    expect([state.marks.size, state.ways.size, state.analysed]).toEqual([0, 0, false]);
    expect(state.labelled).toEqual(new Set());
    // „Schritt einpassen“ fits the step's processes
    const box = boxAround(drawing, state.around)!;
    expect(box.x + box.width).toBeGreaterThanOrEqual(612 + 220);
    // a search hit off the step stays lit, its ring on a box that is not pale (S6's UX review:
    // dimmed, the ring kept 1.3:1 against the paper), and so does an edge found by its message;
    // labels as before; „Schritt einpassen“ still fits the step alone (S6's final check)
    const searched = drawingState(drawing, network, {
      ...shown,
      hits: new Set(['a#P', 'message|b#P|a#P']),
      step: new Set(['c#P', 'e#P', 'gone#P']),
    });
    expect(searched.hits).toEqual(new Set([idOf('a#P'), edgeId('message|b#P|a#P')]));
    expect(searched.around).toEqual(state.around);
    expect(boxAround(drawing, searched.around)).toEqual(box);
    expect(searched.dimmed).toEqual(new Set([idOf('b#P'), idOf('d#P'), edgeId('call|a#P|b#P')]));
    expect(searched.labelled).toEqual(new Set([idOf('a#P')]));
    // under a selection a hit outside its neighbourhood still dims (S4), the step gives way
    const selected = { ...shown, selection: { kind: 'process', ref: 'd#P' } as const };
    expect(
      drawingState(drawing, network, {
        ...selected,
        hits: new Set(['a#P']),
        step: new Set(['c#P']),
      }).dimmed,
    ).toEqual(drawingState(drawing, network, { ...selected, hits: new Set(['a#P']) }).dimmed);
    // the filters still hide: the signal is hidden, so neither lit nor dimmed
    const hiding = drawingState(drawing, network, { ...base, step: new Set(['c#P']) });
    expect(hiding.hidden.has(edgeId('signal|b#P|c#P'))).toBe(true);
    expect(hiding.around).toEqual(new Set([idOf('c#P'), edgeId('flow|c#P|d#P')]));
    expect(hiding.dimmed.has(edgeId('signal|b#P|c#P'))).toBe(false);
    // „2×“ counts what the filters leave, the same with a step or without
    expect(hiding.counts).toEqual(drawingState(drawing, network, base).counts);
    expect(hiding.lacking).toBe(0);
    // a step with no process on the map dims every process; „Alle Schritte“ is S4's state
    const none = drawingState(drawing, network, { ...base, step: new Set() });
    expect(drawing.nodes.every((n) => none.dimmed.has(n.id))).toBe(true);
    expect(drawingState(drawing, network, { ...base, step: null })).toEqual(
      drawingState(drawing, network, base),
    );
  });

  it('a selection, the focus view or an analysis dims by its own rule, not the step’s (S6)', () => {
    const step = new Set(['c#P']);
    const process = { ...base, selection: { kind: 'process', ref: 'a#P' } as const };
    expect(drawingState(drawing, network, { ...process, step })).toEqual(
      drawingState(drawing, network, process),
    );
    const edge = { ...base, selection: { kind: 'edge', key: 'flow|c#P|d#P' } as const };
    expect(drawingState(drawing, network, { ...edge, step })).toEqual(
      drawingState(drawing, network, edge),
    );
    // an edge the filters hide is selected all the same: no step in its place, as the panel says
    const lost = { ...base, selection: { kind: 'edge', key: 'signal|b#P|c#P' } as const };
    expect(drawingState(drawing, network, lost).lacking).toBe(1);
    expect(drawingState(drawing, network, { ...lost, step })).toEqual(
      drawingState(drawing, network, lost),
    );
    const analysis = {
      kind: 'paths' as const,
      nodes: new Map<string, NetworkMark>([['b#P', { distance: 1, look: 'holds', target: true }]]),
      edges: new Set(['call|a#P|b#P']),
    };
    const analysed = { ...process, analysis };
    expect(drawingState(drawing, network, { ...analysed, step })).toEqual(
      drawingState(drawing, network, analysed),
    );
    // the focus view always has its process selected
    const chosen = chooseFocusLayout(network, 'b#P', 'desktop', { width: 1018, height: 668 })!;
    const focus = focusDrawing(network, chosen.layout, chosen.rule, wrap);
    const inFocus = { ...base, selection: { kind: 'process', ref: 'b#P' } as const };
    expect(drawingState(focus, network, { ...inFocus, step })).toEqual(
      drawingState(focus, network, inFocus),
    );
  });

  it('a step adds no overlay: dimmed boxes lose theirs, lit ones keep theirs (S6, decision 48)', () => {
    const added: { id: string; className: string; text: string }[] = [];
    const overlays = {
      add: (element: { id: string }, _type: string, o: { html: HTMLElement }) => {
        added.push({ id: element.id, className: o.html.className, text: o.html.textContent });
      },
      remove: vi.fn(),
    };
    const elementOf = (id: string) => ({ id }) as never;
    const shown = { ...base, filters: filters(['accepted', 'proposed', 'held']) };
    applyOverlays(
      overlays as never,
      drawing,
      drawingState(drawing, network, { ...shown, step: new Set(['b#P']) }),
      elementOf,
    );
    const lit = [...added];
    added.length = 0;
    applyOverlays(overlays as never, drawing, drawingState(drawing, network, shown), elementOf);
    // b keeps „2 offen“, the signal from b its „2×“: what S4 shows, nothing more
    expect(lit).toEqual(added.filter((a) => a.className !== 'analyzr-net-far-label'));
    expect(lit.map((a) => a.text)).toEqual(['2 offen', '2×']);
    added.length = 0;
    applyOverlays(
      overlays as never,
      drawing,
      drawingState(drawing, network, { ...shown, step: new Set(['a#P']) }),
      elementOf,
    );
    expect(added).toEqual([]);
  });

  it('the pale neighbours of a „Bereich“ keep their open ends, quieter', () => {
    const added: { id: string; className: string; text: string }[] = [];
    const overlays = {
      add: (element: { id: string }, _type: string, o: { html: HTMLElement }) => {
        added.push({ id: element.id, className: o.html.className, text: o.html.textContent });
      },
      remove: vi.fn(),
    };
    const elementOf = (id: string) => ({ id }) as never;
    const shown = { ...base, filters: filters(['accepted', 'proposed', 'held']) };
    /** The open ends shown under `input`, in both of the names' modes. */
    const openEnds = (input: Parameters<typeof drawingState>[2]) =>
      (['line', 'lines'] as const).map((mode) => {
        added.length = 0;
        applyOverlays(
          overlays as never,
          drawing,
          drawingState(drawing, network, input),
          elementOf,
          {
            mode,
          },
        );
        return added.filter((a) => a.text.endsWith('offen'));
      });
    // „Bonität“ (b#P) has the open ends: a neighbour of the area a#P, then a process of its own
    const id = idOf('b#P');
    expect(openEnds({ ...shown, step: new Set(['a#P']), area: true })).toEqual([
      [{ id, className: 'analyzr-net-tag analyzr-net-pale', text: '2 offen' }],
      [{ id, className: 'analyzr-net-badge analyzr-net-pale', text: '2 offen' }],
    ]);
    expect(openEnds({ ...shown, step: new Set(['b#P']), area: true })).toEqual([
      [{ id, className: 'analyzr-net-tag', text: '2 offen' }],
      [{ id, className: 'analyzr-net-badge', text: '2 offen' }],
    ]);
    // a step dims too strongly for them
    expect(openEnds({ ...shown, step: new Set(['a#P']) })).toEqual([[], []]);
  });

  it('fits the selection around what it keeps lit', () => {
    const state = drawingState(drawing, network, {
      ...base,
      selection: { kind: 'process', ref: 'a#P' },
    });
    const box = boxAround(drawing, state.around)!;
    expect(box.x).toBeLessThanOrEqual(12);
    expect(box.x + box.width).toBeGreaterThanOrEqual(312 + 220);
    expect(boxAround(drawing, new Set())).toBeNull();
    expect(
      edgeLabelPoint([
        { x: 0, y: 0 },
        { x: 0, y: 10 },
        { x: 100, y: 10 },
      ]),
    ).toEqual({ x: 50, y: 10 });
  });
});

describe('the layout cache and its worker (§4.4, decision 44)', () => {
  it('keys by graphKey, the elkjs version and the geometry version', () => {
    expect(layoutCacheKey('abc', '0.12.2')).toBe(
      `abc elkjs@0.12.2 geometry@${NETWORK_GEOMETRY_VERSION}`,
    );
  });

  /** A worker over the real (bundled) ELK, held until `release()`. */
  function heldWorker() {
    const elk = new ELK();
    const gates: (() => void)[] = [];
    const worker: ElkWorker & { calls: number; terminated: number } = {
      calls: 0,
      terminated: 0,
      layout(graph) {
        worker.calls += 1;
        return new Promise<void>((resolve) => gates.push(resolve)).then(() =>
          elk.layout(graph as Parameters<typeof elk.layout>[0]),
        );
      },
      terminateWorker() {
        worker.terminated += 1;
      },
    };
    return { worker, release: () => gates.splice(0).forEach((g) => g()) };
  }

  it('lays a graph out once and answers it from the cache', async () => {
    const { worker, release } = heldWorker();
    const make = vi.fn(() => worker);
    const layouter = createLayouter(make, '0.12.2');
    expect(layouter.running()).toBe(false);
    const first = layouter.layout(keyed);
    const again = layouter.layout(keyed);
    expect(again).toBe(first);
    release();
    const geometry = await first;
    expect(geometry.nodes).toHaveLength(4);
    expect(geometry.nodes[0]).toMatchObject({ width: NETWORK_NODE_WIDTH, height: 52 });
    expect(layouter.cached(keyed.graphKey)).toBe(geometry);
    expect(await layouter.layout(keyed)).toBe(geometry);
    expect(worker.calls).toBe(1);
    expect(make).toHaveBeenCalledTimes(1);
  });

  it('never settles a layout past terminate() and starts a fresh worker after it', async () => {
    const held = heldWorker();
    const fresh = heldWorker();
    const make = vi.fn().mockReturnValueOnce(held.worker).mockReturnValueOnce(fresh.worker);
    const layouter = createLayouter(make, '0.12.2');
    const settled = vi.fn();
    void layouter.layout(keyed).then(settled, settled);
    expect(layouter.running()).toBe(true);
    layouter.terminate();
    expect(held.worker.terminated).toBe(1);
    expect(layouter.running()).toBe(false);
    held.release();
    await new Promise((r) => setTimeout(r, 50));
    expect(settled).not.toHaveBeenCalled();
    expect(layouter.cached(keyed.graphKey)).toBeUndefined();
    const next = layouter.layout(keyed);
    fresh.release();
    expect((await next).nodes).toHaveLength(4);
    expect(make).toHaveBeenCalledTimes(2);
  });

  it('rejects when the worker fails, and keeps the last 8 layouts', async () => {
    const failing = createLayouter(() => {
      throw new Error('no worker');
    }, '0.12.2');
    await expect(failing.layout(keyed)).rejects.toThrow('no worker');
    const elk = new ELK();
    const layouter = createLayouter(
      () => ({
        layout: (graph) => elk.layout(graph as Parameters<typeof elk.layout>[0]),
        terminateWorker: () => undefined,
      }),
      '0.12.2',
      2,
    );
    await layouter.layout({ ...keyed, graphKey: 'k1' });
    await layouter.layout({ ...keyed, graphKey: 'k2' });
    await layouter.layout({ ...keyed, graphKey: 'k1' });
    await layouter.layout({ ...keyed, graphKey: 'k3' });
    expect(layouter.cached('k1')).toBeDefined();
    expect(layouter.cached('k2')).toBeUndefined();
    expect(layouter.cached('k3')).toBeDefined();
  });
});
