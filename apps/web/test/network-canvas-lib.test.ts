import type { NetworkEdgeType } from '@analyzr/client';
import {
  NETWORK_GEOMETRY_VERSION,
  NETWORK_NODE_HEIGHT,
  NETWORK_NODE_WIDTH,
  NETWORK_VIEWPORTS,
  type Box,
  type NetworkGeometry,
} from '@analyzr/contracts/network-layout';
import ELK from 'elkjs';
import { describe, expect, it, vi } from 'vitest';

import {
  GROUP_TITLE,
  boxAround,
  drawingState,
  drawnOverviewFits,
  edgeLabelPoint,
  focusDrawing,
  overviewDrawing,
  type Drawing,
} from '@/components/network/canvas/drawing';
import {
  ELLIPSIS,
  LABEL_PX,
  ONE_LINE_MIN_ZOOM,
  OVERLAY_BORDER,
  OVERLAY_LINE_HEIGHT,
  OVERLAY_PADDING_X,
  TWO_LINES_MIN_ZOOM,
  ZOOM_ROUNDING,
  lineFontSize,
  nameMode,
  oneLineName,
  overlaySize,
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
  BADGE_PLACES,
  OVERLAY_GAP,
  applyOverlays,
  badgeAnchor,
  badgeRect,
  centredRect,
  countText,
  openEndsText,
  overlayPlaces,
  type BadgePlace,
} from '@/components/network/canvas/overlays';
import {
  createNameZoom,
  drawNode,
  lineBaseline,
  nameBaseline,
  setLineStatus,
} from '@/components/network/canvas/renderer';
import { LINE_DASH, LINE_END, edgeGlyphs, type Glyph } from '@/components/network/edge-style';
import { CANVAS_CHROME, fitArea, freeViewport } from '@/components/network/free-canvas';
import { drawnCount, drawnStatus, type NetworkFilters } from '@/lib/network';

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { networkEdge, networkMember, networkNode, processNetwork } from './support/fixtures';

/**
 * The process network canvas without a browser (M5 §4.4–§4.7): line ends and dashes, names in
 * two lines, the focus layout's choice, the layout cache and its worker, the strip, what each
 * drawn element shows under the filters and the selection, the overlays' texts. jsdom cannot run
 * diagram-js; `network-canvas.test.tsx` covers the component with the diagram stubbed.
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

  it('centres one or two lines in the box', () => {
    expect(nameBaseline(NETWORK_NODE_HEIGHT, 1)).toBe(30);
    expect(nameBaseline(NETWORK_NODE_HEIGHT, 2)).toBe(22);
  });
});

describe('names by the zoom (§4.4, decision 47)', () => {
  /** Every grapheme 6 px wide at 11 px. */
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
  const drawn = NAMES.map((name, i) => ({
    id: `node-${i}`,
    ref: `p${i}#P`,
    box: { x: i * 300, y: 0, width: NETWORK_NODE_WIDTH, height: NETWORK_NODE_HEIGHT },
    lines: wrapName(name, mono),
    name,
    openEnds: 0,
    strip: false,
  }));
  /** A box per node as the renderer draws it, and the names kept at a zoom over them. */
  function boxes(nodes = drawn) {
    const container = document.createElement('div');
    const gfx = new Map<string, SVGElement>();
    for (const node of nodes) {
      const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      drawNode(g, node.box as never, node);
      gfx.set(node.id, g);
    }
    const names = createNameZoom(container, (id) => gfx.get(id));
    /** What each box shows: its two lines, its one line with the font size on screen, or nothing. */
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
          y: Number(line.getAttribute('y')),
        };
      });
    return { container, gfx, names, shown };
  }

  it('shows two lines from 0.45, one line of 11 px from 0.3 and no name below 0.3', () => {
    expect(ONE_LINE_MIN_ZOOM).toBe(0.3);
    expect(TWO_LINES_MIN_ZOOM).toBe(0.45);
    // decision 47's 11 px on screen, for the names on one line and every overlay
    expect(LABEL_PX).toBe(11);
    expect([0.29, 0.3, 0.394, 0.449, 0.45].map(nameMode)).toEqual([
      'far',
      'line',
      'line',
      'line',
      'lines',
    ]);
    const { container, names, shown } = boxes();
    names.drawn(drawn, mono11);
    for (const zoom of [0.29, 0.3, 0.394, 0.449, 0.45]) {
      names.zoomed(zoom);
      const mode = nameMode(zoom);
      expect(container.dataset['names'], String(zoom)).toBe(mode);
      const all = shown(zoom);
      if (mode === 'far')
        expect(
          all.every((s) => s === null),
          String(zoom),
        ).toBe(true);
      else if (mode === 'lines')
        expect(all, String(zoom)).toEqual(drawn.map((n) => ({ lines: [...n.lines] })));
      else
        for (const [i, s] of all.entries()) {
          // every box on one line, cut to the box's width on screen, at 11 px or more on screen
          expect(s && 'line' in s, `${zoom} ${NAMES[i]}`).toBe(true);
          const one = s as { line: string; px: number; y: number };
          expect(one.line).toBe(oneLineName(NAMES[i]!, zoom, mono11));
          expect(mono11(one.line)).toBeLessThanOrEqual((NETWORK_NODE_WIDTH - 24) * zoom);
          // 11 px at the least exact zoom diagram-js' rounded scale stands for, at most 0.2 % more
          expect(lineFontSize(zoom) * (zoom - ZOOM_ROUNDING)).toBeGreaterThanOrEqual(LABEL_PX);
          expect(one.px).toBeGreaterThanOrEqual(LABEL_PX);
          expect(one.px).toBeLessThan(LABEL_PX * 1.002 + 0.001);
          // inside the 52 px box: the baseline below the middle, the descent above the bottom
          expect(one.y).toBe(lineBaseline(NETWORK_NODE_HEIGHT, lineFontSize(zoom)));
          expect(one.y + 0.25 * lineFontSize(zoom)).toBeLessThan(NETWORK_NODE_HEIGHT);
        }
    }
    // below 0.3 the hits, the selection and its neighbours keep the overlay label; it and the
    // text rows show by the stylesheet's `data-names`: the rows only from 0.45, the label only
    // below 0.3, the badge fully above its box below 0.3
    const css = readFileSync(
      join(import.meta.dirname, '../src/components/network/canvas/network-canvas.css'),
      'utf8',
    );
    expect(css).toMatch(
      /\.analyzr-net\[data-names='line'\] \.analyzr-net-caption,\s*\.analyzr-net\[data-names='far'\] \.analyzr-net-caption \{\s*visibility: hidden;/,
    );
    expect(css).toMatch(
      /\.analyzr-net\[data-names='far'\] \.analyzr-net-far-label \{\s*display: inline-block;/,
    );
    expect(css).not.toMatch(/data-far/);
    expect(css).toMatch(
      /\.analyzr-net\[data-names='far'\] \.analyzr-net-badge,\s*\.analyzr-net \.analyzr-net-badge\[data-place='above'\] \{\s*transform: translate\(-100%, -100%\);/,
    );
  });

  it('cuts a name on one line by grapheme with „…“ to the box at the zoom', () => {
    // 196 px of the box's 220 take the line: about a dozen characters at 0.394
    expect(oneLineName('Zahlungslauf Kreditoren', 0.394, mono11)).toBe(`Zahlungslau${ELLIPSIS}`);
    expect(oneLineName('Zahlungslauf Kreditoren', 0.3, mono11)).toBe(`Zahlungs${ELLIPSIS}`);
    expect(oneLineName('Order handling', 0.394, mono11)).toBe(`Order handl${ELLIPSIS}`);
    expect(oneLineName('  Order   handling ', 0.449, mono11)).toBe('Order handling');
    expect(oneLineName('Druck', 0.3, mono11)).toBe('Druck');
    // a space before the cut is dropped
    expect(oneLineName('Lieferer anlegen', 0.3, mono11)).toBe(`Lieferer${ELLIPSIS}`);
    for (const zoom of [0.3, 0.394, 0.449]) {
      const families = oneLineName(family.repeat(20), zoom, mono11);
      expect(families.endsWith(ELLIPSIS)).toBe(true);
      expect(
        families
          .slice(0, -1)
          .split(family)
          .every((rest) => rest === ''),
      ).toBe(true);
      expect(graphemes(families)).toBe(Math.floor((196 * zoom) / 6));
      const flags = oneLineName('🇩🇪'.repeat(20), zoom, mono11);
      // a flag is two regional indicators, four UTF-16 units: none is left alone
      expect(flags.slice(0, -1).length % 4).toBe(0);
    }
    for (const zoom of [0.3, 0.394, 0.449]) {
      expect(lineFontSize(zoom) * zoom).toBeGreaterThanOrEqual(LABEL_PX);
      // diagram-js reports 0.394 for the exact fit of 892 / 2264 = 0.393993 (event 253)
      expect(lineFontSize(zoom) * (zoom - ZOOM_ROUNDING)).toBeGreaterThanOrEqual(LABEL_PX);
    }
    expect(lineFontSize(0.394) * (892 / 2264)).toBeGreaterThanOrEqual(LABEL_PX);
  });

  it('follows the zoom: texts change when it crosses 0.3 or 0.45 or moves within, not on a pan', () => {
    const { container, names, shown } = boxes();
    const measure = vi.fn(mono11);
    // a box drawn before any zoom shows its two lines (diagram-js starts at 1)
    expect(container.dataset['names']).toBe('lines');
    names.drawn(drawn, measure);
    expect(shown(1)[0]).toEqual({ lines: [...drawn[0]!.lines] });
    expect(measure).not.toHaveBeenCalled();
    names.zoomed(0.5);
    expect(shown(0.5)[1]).toEqual({ lines: ['Order handling'] });
    // crossing 0.45: one line
    names.zoomed(0.44);
    expect(container.dataset['names']).toBe('line');
    expect(shown(0.44)[1]).toMatchObject({ line: 'Order handling' });
    // within: the cut follows the box's width, and the font stays 11 px on screen
    names.zoomed(0.35);
    const at35 = shown(0.35);
    expect(at35[1]).toMatchObject({ line: `Order hand${ELLIPSIS}` });
    expect((at35[1] as { px: number }).px).toBeGreaterThanOrEqual(LABEL_PX);
    // a pan (the same zoom): nothing measured or written again
    measure.mockClear();
    names.zoomed(0.35);
    expect(measure).not.toHaveBeenCalled();
    // crossing 0.3: no name; a pan there changes nothing either
    names.zoomed(0.29);
    expect(container.dataset['names']).toBe('far');
    expect(shown(0.29).every((s) => s === null)).toBe(true);
    measure.mockClear();
    names.zoomed(0.2);
    expect(measure).not.toHaveBeenCalled();
    // back to 0.3 and to 0.45
    names.zoomed(0.3);
    expect(shown(0.3)[0]).toMatchObject({ line: `Zahlungs${ELLIPSIS}` });
    names.zoomed(0.45);
    expect(shown(0.45)).toEqual(drawn.map((n) => ({ lines: [...n.lines] })));
    // a new drawing shows its names at the zoom of the moment
    const next = boxes([drawn[1]!]);
    next.names.zoomed(0.394);
    next.names.drawn([drawn[1]!], mono11);
    expect(next.shown(0.394)).toEqual([
      {
        line: `Order handl${ELLIPSIS}`,
        px: lineFontSize(0.394) * 0.394,
        y: lineBaseline(NETWORK_NODE_HEIGHT, lineFontSize(0.394)),
      },
    ]);
  });
});

describe('overlays (§4.4)', () => {
  it('counts open ends and relations in words, never as a bare number', () => {
    expect(openEndsText(0)).toBeNull();
    expect(openEndsText(2)).toBe('2 offen');
    expect(countText(1)).toBeNull();
    expect(countText(2)).toBe('2×');
  });
});

describe('overlays beside the names on one line (§4.4, decision 47)', () => {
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
    { name: 'Lieferantenanlage', at: box(700, 416), open: 0 },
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
  };
  const overlapping = (a: Box, b: Box) =>
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  /** What `applyOverlays` adds: each overlay's rectangle in the drawing at `zoom`. */
  function added(places: ReturnType<typeof overlayPlaces> | null, zoom: number) {
    const out: { id: string; text: string; place: string | undefined; rect: Box }[] = [];
    const overlays = {
      add: (
        element: { id: string },
        _type: string,
        o: { html: HTMLElement; position: { top: number; left: number } },
      ) => {
        const text = o.html.textContent;
        const size = overlaySize(text, mono6);
        const place = o.html.dataset['place'];
        const node = crowd.nodes.find((n) => n.id === element.id);
        let rect: Box;
        if (node) {
          // the stylesheet's transform: D29's „above“ where no place is set
          const at = (place ?? 'above') as BadgePlace;
          expect(o.position).toEqual(badgeAnchor(at, node.box));
          rect = badgeRect(at, node.box, size, zoom);
        } else {
          const points = crowd.edges.find((e) => e.id === element.id)!.points;
          const at = {
            x: o.position.left + Math.min(...points.map((p) => p.x)),
            y: o.position.top + Math.min(...points.map((p) => p.y)),
          };
          rect = centredRect(at, size, zoom);
        }
        out.push({ id: element.id, text, place, rect });
      },
      remove: vi.fn(),
    };
    applyOverlays(overlays as never, crowd, quiet, (id) => ({ id }) as never, places);
    return out;
  }

  it('puts no „2 offen“ or „2×“ over a box but its own from 0.3 to 0.45', () => {
    const places = overlayPlaces(crowd, quiet, mono6);
    for (const zoom of [0.3, 0.323, 0.394, 0.449]) {
      const shown = added(places, zoom);
      expect(shown.map((o) => o.text).sort()).toEqual([
        '1 offen',
        '1 offen',
        '1 offen',
        '1 offen',
        '2×',
      ]);
      for (const o of shown) {
        const others = crowd.nodes.filter((n) => n.id !== o.id);
        expect(
          others.filter((n) => overlapping(o.rect, n.box)).map((n) => n.name),
          `${o.text} of ${o.id} at ${zoom}`,
        ).toEqual([]);
      }
    }
    // D29's place above the box, as before decision 47, covers the names of the boxes above
    const above = added(null, 0.323).filter((o) => o.text === '1 offen');
    const covered = above.flatMap((o) =>
      crowd.nodes.filter((n) => n.id !== o.id && overlapping(o.rect, n.box)).map((n) => n.name),
    );
    expect(covered).toEqual(['Auskunftei-Schnittstelle', 'Wareneingang', 'Bestellfreigabe']);
  });

  it('takes the first place clear of the boxes, the most crowded box first', () => {
    const places = overlayPlaces(crowd, quiet, mono6);
    expect(
      [...places.badges].map(([id, place]) => [CROWD[Number(id.slice(5))]!.name, place]),
    ).toEqual([
      // only one place each is clear of the boxes: they choose first, in the drawing's order
      ['Marketplace order import', 'above-right'],
      ['Order handling', 'above'],
      ['Bestellfreigabe', 'right'],
      ['Bestellfreigabe', 'below'],
    ]);
    expect(BADGE_PLACES).toEqual(['above', 'below', 'right', 'above-right', 'below-right']);
    // „2×“ between Marketplace and Order handling: below its line, clear of both badges
    const at = places.counts.get('edge-0')!;
    const size = overlaySize('2×', mono6);
    expect(at.x).toBe(293);
    expect(at.y).toBeCloseTo(442 + (size.height / 2 + OVERLAY_GAP) / 0.3, 9);
    for (const [id, place] of places.badges) {
      const node = crowd.nodes.find((n) => n.id === id)!;
      const rect = badgeRect(place, node.box, overlaySize('1 offen', mono6), 0.3);
      expect(overlapping(rect, centredRect(at, size, 0.3)), id).toBe(false);
    }
    // the stylesheet moves each badge from its anchor as `badgeRect` does
    const css = readFileSync(
      join(import.meta.dirname, '../src/components/network/canvas/network-canvas.css'),
      'utf8',
    );
    const transforms: Record<BadgePlace, string> = {
      above: 'translate(-100%, -100%)',
      below: 'translate(-100%, 0)',
      right: `translate(${OVERLAY_GAP}px, -50%)`,
      'above-right': `translate(${OVERLAY_GAP}px, -100%)`,
      'below-right': `translate(${OVERLAY_GAP}px, 0)`,
    };
    for (const place of BADGE_PLACES) {
      const rule = new RegExp(
        `\\.analyzr-net-badge\\[data-place='${place}'\\] \\{\\s*transform: ${transforms[place].replace(/[()]/g, '\\$&')};`,
      );
      expect(css, place).toMatch(rule);
    }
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

  it('falls back to a place clear of the boxes only, then to the place above', () => {
    // a box with a box on every side: no place is clear, so the badge stays above it (D29)
    const boxed: Drawing = {
      ...crowd,
      nodes: [
        { ...crowd.nodes[1]!, id: 'node-0', box: box(300, 300), openEnds: 3 },
        ...[box(300, 230), box(300, 370), box(538, 300), box(538, 230), box(538, 370)].map(
          (b, i) => ({ ...crowd.nodes[0]!, id: `node-${i + 1}`, box: b }),
        ),
      ],
      edges: [],
    };
    expect(overlayPlaces(boxed, quiet, mono6).badges.get('node-0')).toBe('above');
    // Order handling's only place clear of the boxes touches Marketplace's badge at 0.3: it
    // takes it all the same (no name covered); from about 0.37 the two stand apart
    const places = overlayPlaces(crowd, quiet, mono6);
    const one = overlaySize('1 offen', mono6);
    const badgeAt = (i: number, zoom: number) =>
      badgeRect(places.badges.get(`node-${i}`)!, crowd.nodes[i]!.box, one, zoom);
    expect(overlapping(badgeAt(1, 0.3), badgeAt(4, 0.3))).toBe(true);
    expect(overlapping(badgeAt(1, 0.394), badgeAt(4, 0.394))).toBe(false);
    // a dimmed process and a dimmed or hidden edge get no place, as they get no overlay
    const dimmed = { ...quiet, dimmed: new Set(['node-1', 'edge-0']) };
    const none = overlayPlaces(crowd, dimmed, mono6);
    expect(none.badges.has('node-1')).toBe(false);
    expect(none.counts.size).toBe(0);
  });

  it('moves „2×“ off a box beside the line, on the longest segment first', () => {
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
    const at = overlayPlaces(line, quiet, mono6).counts.get('edge-0')!;
    expect(edgeLabelPoint(line.edges[0]!.points)).toEqual({ x: 1081, y: 79 });
    expect(at.x).toBe(1081);
    expect(at.y).toBeCloseTo(79 - (size.height / 2 + OVERLAY_GAP) / 0.3, 9);
    expect(line.nodes.some((n) => overlapping(centredRect(at, size, 0.3), n.box))).toBe(false);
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
