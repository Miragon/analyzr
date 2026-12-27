import type EventBus from 'diagram-js/lib/core/EventBus';
import BaseRenderer from 'diagram-js/lib/draw/BaseRenderer';
import type { Connection, Element, Shape } from 'diagram-js/lib/model/Types';

import {
  LINE_DASH,
  THIN_TYPES,
  edgeGlyphs,
  pathOf,
  type DrawnStatus,
  type Glyph,
} from '../edge-style';
import type { NetworkMark } from '../network-canvas-types';
import type { DrawnEdge, DrawnNode, DrawnText } from './drawing';
import {
  CAPTION_INK_ASCENT,
  CAPTION_INK_DESCENT,
  CAPTION_SIZE,
  CAPTION_X,
  ELLIPSIS,
  NAME_FONT,
  NAME_LINE_HEIGHT,
  captionFontSize,
  lineFontSize,
  lineRoom,
  linesRoom,
  markText,
  nameMode,
  oneLineName,
  tagWidth,
  textMeasure,
  textTagWidth,
  wrapName,
  type Measure,
  type NameMode,
} from './labels';

/**
 * The process network's renderer for diagram-js (M5 §4.4): a process as a 220 × 52 box with its
 * name in at most two lines and, for the zoom from 0.3 to 0.85, on one line of 11 px on screen
 * (decisions 47 and 48, {@link createNameZoom}), a text row (a focus group's header, „und n
 * weitere“, the strip's header) and an edge as a line whose end tells the type and whose dashes
 * tell the status (`edge-style.ts`). It sets classes and data attributes only;
 * `network-canvas.css` paints them with the theme's tokens, so no colour is decided here. Text
 * is set with `textContent`.
 */

const SVG = 'http://www.w3.org/2000/svg';

/** What a diagram element of the map carries besides diagram-js' own fields. */
export type NetData =
  | { readonly kind: 'node'; readonly node: DrawnNode }
  | { readonly kind: 'text'; readonly text: DrawnText }
  | { readonly kind: 'edge'; readonly edge: DrawnEdge; readonly status: DrawnStatus };

export type NetElement = Element & { net?: NetData };

export function netOf(element: unknown): NetData | undefined {
  return (element as NetElement | undefined)?.net;
}

function svg<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
  parent: SVGElement,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, String(value));
  parent.append(el);
  return el;
}

/** The radius of a process box's corners and the gap of the search hit's outline around it. */
export const NODE_RADIUS = 8;
export const HIT_GAP = 5;
/**
 * The drawing's zoom as a CSS custom property on the container: the selection's and a reached
 * box's outline keep a width on screen at the overview's zoom (`network-canvas.css`, §9 "S5 as
 * delivered" D2).
 */
export const ZOOM_PROPERTY = '--analyzr-net-zoom';

/** Sets a line's dashes for `status` (the filters can change it without a new drawing). */
export function setLineStatus(line: Element | SVGElement | null, status: DrawnStatus): void {
  if (!(line instanceof SVGElement)) return;
  const dash = LINE_DASH[status];
  if (dash === null) line.removeAttribute('stroke-dasharray');
  else line.setAttribute('stroke-dasharray', dash);
  line.setAttribute('data-status', status);
}

function drawGlyph(glyph: Glyph, role: 'start' | 'end', parent: SVGElement): SVGElement {
  const attrs = { class: 'analyzr-net-glyph', 'data-paint': glyph.paint, 'data-role': role };
  return glyph.shape === 'path'
    ? svg('path', { ...attrs, d: glyph.d }, parent)
    : svg('circle', { ...attrs, cx: glyph.cx, cy: glyph.cy, r: glyph.r }, parent);
}

/** The name's first baseline in a box `height` tall for `lines` lines (13 px Geist). */
export function nameBaseline(height: number, lines: number): number {
  return (height - NAME_LINE_HEIGHT * lines) / 2 + 12;
}

/** The baseline of the name on one line, `size` px tall, centred as the two lines' one line is. */
export function lineBaseline(height: number, size: number): number {
  return height / 2 + (size * 4) / NAME_FONT.size;
}

/** The two lines' tspans of `lines` centred on `centre` in a box `height` tall, if they changed. */
function setLines(text: SVGElement, lines: readonly string[], centre: number, height: number) {
  const key = `${centre}\n${lines.join('\n')}`;
  if (text.dataset['lines'] === key) return;
  text.replaceChildren();
  const first = nameBaseline(height, lines.length);
  lines.forEach((line, i) => {
    const span = svg('tspan', { x: centre, y: first + i * NAME_LINE_HEIGHT }, text);
    span.textContent = line;
  });
  text.dataset['lines'] = key;
}

/** The two lines beside an analysis's distance tag: wrapped to the room left of it. */
export interface Wrapped {
  readonly lines: readonly string[];
  readonly centre: number;
}

/** A process box with its ring, its name in two lines and the (empty) text of its one line. */
export function drawNode(gfx: SVGElement, shape: Shape, node: DrawnNode): SVGElement {
  const { width, height } = shape;
  svg(
    'rect',
    {
      class: 'analyzr-net-ring',
      x: -HIT_GAP,
      y: -HIT_GAP,
      width: width + 2 * HIT_GAP,
      height: height + 2 * HIT_GAP,
      rx: NODE_RADIUS + HIT_GAP,
    },
    gfx,
  );
  const box = svg(
    'rect',
    { class: 'analyzr-net-box', x: 0, y: 0, width, height, rx: NODE_RADIUS },
    gfx,
  );
  const text = svg(
    'text',
    {
      class: 'analyzr-net-name',
      'font-family': NAME_FONT.family,
      'font-size': NAME_FONT.size,
      'font-weight': NAME_FONT.weight,
      'text-anchor': 'middle',
    },
    gfx,
  );
  setLines(text, node.lines, width / 2, height);
  // filled for the zoom from 0.3 to 0.85 by `showName`
  svg(
    'text',
    {
      class: 'analyzr-net-line-name',
      'font-family': NAME_FONT.family,
      'font-weight': NAME_FONT.weight,
      'text-anchor': 'middle',
      x: width / 2,
      display: 'none',
    },
    gfx,
  );
  box.setAttribute('data-strip', node.strip ? 'true' : 'false');
  return box;
}

/**
 * Shows a drawn box's name at `zoom` (decisions 47 and 48): from 0.85 its two lines (`wrapped`
 * left of an analysis's distance tag, M5 §4.8), from 0.3 its one line at 11 px on screen
 * (`measure` at 11 px), cut to the room the box leaves beside its count tag or distance tag `tag`
 * px wide on screen (0 for none; the tags are overlays, `overlays.ts`), below 0.3 neither (an
 * overlay labels the hits, the selection and its neighbours there). A name not shown whole is the
 * box's tooltip (an SVG `title`), so the pointer reads it without a click. `gfx` holds what
 * {@link drawNode} drew; the text that does not show gets `display="none"`.
 */
export function showName(
  gfx: SVGElement,
  node: DrawnNode,
  zoom: number,
  measure: Measure,
  mode: NameMode = nameMode(zoom),
  tag = 0,
  wrapped?: Wrapped,
): void {
  const lines = gfx.querySelector<SVGTextElement>('.analyzr-net-name');
  const line = gfx.querySelector('.analyzr-net-line-name');
  /** The end of what shows: „…“ where the name is cut or, below 0.3, not shown at all. */
  let end = ELLIPSIS;
  if (mode === 'lines') {
    const two = wrapped?.lines ?? node.lines;
    if (lines) setLines(lines, two, wrapped?.centre ?? node.box.width / 2, node.box.height);
    lines?.removeAttribute('display');
    end = two.at(-1) ?? '';
  } else lines?.setAttribute('display', 'none');
  if (mode === 'line' && line) {
    const size = lineFontSize(zoom);
    line.setAttribute('font-size', String(size));
    line.setAttribute('x', String(lineRoom(zoom, tag).centre));
    line.setAttribute('y', String(lineBaseline(node.box.height, size)));
    line.textContent = end = oneLineName(node.name, zoom, measure, tag);
    line.removeAttribute('display');
  } else line?.setAttribute('display', 'none');
  const title = gfx.querySelector('title') ?? svg('title', {}, gfx);
  title.textContent = end.endsWith(ELLIPSIS) ? node.name : '';
}

/**
 * The baseline of a text row `size` px tall in a row `height` tall: its letters' ink
 * ({@link CAPTION_INK_ASCENT}, {@link CAPTION_INK_DESCENT}) centred on the row's middle (15.36
 * of 24 at 12 px), so where they fit the row (`captionFontSize`) they stay inside it.
 */
export function captionBaseline(height: number, size: number): number {
  return height / 2 + ((CAPTION_INK_ASCENT - CAPTION_INK_DESCENT) / 2) * size;
}

/**
 * Sets a drawn text row's font to `size` px of the drawing, on its baseline, or hides it for
 * `null` (decision 48, `captionFontSize`).
 */
export function showCaption(gfx: SVGElement, row: DrawnText, size: number | null): void {
  const text = gfx.querySelector('.analyzr-net-caption');
  if (!text) return;
  if (size === null) {
    text.setAttribute('display', 'none');
    return;
  }
  text.setAttribute('font-size', String(size));
  text.setAttribute('y', String(captionBaseline(row.box.height, size)));
  text.removeAttribute('display');
}

/** The names of a drawing at a zoom, kept up to date (see {@link createNameZoom}). */
export interface NameZoom {
  /**
   * A new drawing: its boxes show their names and its text rows their size at the last zoom;
   * `measure` measures a name on one line at 11 px, `overlayMeasure` a count tag's number and a
   * text row's text (600 at 11 px, `OVERLAY_FONT_CSS`), `nameMeasure` a name at 13 px (the
   * two lines beside a distance tag; without it `textMeasure()`).
   */
  drawn(
    nodes: readonly DrawnNode[],
    texts: readonly DrawnText[],
    measure: Measure,
    overlayMeasure: Measure,
    nameMeasure?: Measure,
  ): void;
  /** The zoom changed (or the view only moved): the names follow when what they show changes. */
  zoomed(zoom: number): void;
  /**
   * An analysis's tags by node id (M5 §4.8), `analysed` while one is shown: from 0.3 to 0.85 the
   * name is cut before a tag instead of the count tag, which no box shows then, from 0.85 its two
   * lines wrap to the room left of it.
   */
  marked(marks: ReadonlyMap<string, NetworkMark>, analysed?: boolean): void;
}

/**
 * Keeps the boxes' names and the text rows at the drawing's zoom (decisions 47 and 48):
 * `container` carries `data-names="lines|line|far"` for the stylesheet (the far labels), every
 * box shows its name by {@link showName} beside its count tag, and every text row takes
 * {@link captionFontSize} for its text's width. The names change only when the zoom crosses 0.3
 * or 0.85 and, within 0.3 to 0.85, when the zoom itself changes (the cut follows the box's width
 * on screen); a row only when its size changes; a pan changes nothing. `gfxOf` finds a drawn
 * element's graphics by its id.
 */
export function createNameZoom(
  container: HTMLElement,
  gfxOf: (id: string) => SVGElement | undefined,
): NameZoom {
  // diagram-js starts at scale 1
  let zoom = 1;
  let shown: { mode: NameMode; zoom: number } | null = null;
  let nodes: readonly DrawnNode[] = [];
  /** Each text row with its text's width at 11 px on screen and the size it shows at. */
  let rows: { row: DrawnText; width: number; size: number | null | undefined }[] = [];
  /** Each box's count tag's width on screen (0 for none). */
  let tags = new Map<string, number>();
  /** Each marked box's tag's width on screen (its distance or „Ziel“). */
  let marks = new Map<string, number>();
  /** An analysis is shown: no count tag, so no cut for one. */
  let analysed = false;
  let measure: Measure | null = null;
  let overlays: Measure | null = null;
  /** The name at 13 px, for the two lines beside a distance tag. */
  let nameMeasure: Measure | null = null;
  const wraps = new Map<string, Wrapped>();
  const wrappedOf = (node: DrawnNode, tag: number): Wrapped => {
    const key = `${node.id}@${tag}`;
    let wrapped = wraps.get(key);
    if (wrapped === undefined) {
      nameMeasure ??= textMeasure();
      const room = linesRoom(tag);
      wrapped = { lines: wrapName(node.name, nameMeasure, room.width), centre: room.centre };
      wraps.set(key, wrapped);
    }
    return wrapped;
  };
  const update = (force: boolean) => {
    const mode = nameMode(zoom);
    container.dataset['names'] = mode;
    // the strokes that keep a width on screen at the overview's zoom (`network-canvas.css`)
    container.style.setProperty(ZOOM_PROPERTY, String(zoom));
    if (measure === null) return;
    const names =
      force || shown === null || shown.mode !== mode || (mode === 'line' && shown.zoom !== zoom);
    if (names) {
      shown = { mode, zoom };
      for (const node of nodes) {
        const gfx = gfxOf(node.id);
        if (!gfx) continue;
        const mark = marks.get(node.id) ?? 0;
        const tag = mark > 0 ? mark : analysed ? 0 : (tags.get(node.id) ?? 0);
        const wrapped = mode === 'lines' && mark > 0 ? wrappedOf(node, mark) : undefined;
        showName(gfx, node, zoom, measure, mode, tag, wrapped);
      }
    }
    for (const r of rows) {
      const size = captionFontSize(zoom, r.row.box, r.width);
      if (!force && size === r.size) continue;
      r.size = size;
      const gfx = gfxOf(r.row.id);
      if (gfx) showCaption(gfx, r.row, size);
    }
  };
  container.dataset['names'] = nameMode(zoom);
  return {
    drawn(nextNodes, nextTexts, m, overlayMeasure, names) {
      nodes = nextNodes;
      rows = nextTexts.map((row) => ({ row, width: overlayMeasure(row.text), size: undefined }));
      tags = new Map(nodes.map((n) => [n.id, tagWidth(n.openEnds, overlayMeasure)]));
      marks = new Map();
      wraps.clear();
      measure = m;
      overlays = overlayMeasure;
      if (names) nameMeasure = names;
      update(true);
    },
    marked(next, nextAnalysed = next.size > 0) {
      const widths = new Map<string, number>();
      for (const [id, mark] of next) {
        const width = overlays ? textTagWidth(markText(mark), overlays) : 0;
        if (width > 0) widths.set(id, width);
      }
      const same =
        nextAnalysed === analysed &&
        widths.size === marks.size &&
        [...widths].every(([id, w]) => marks.get(id) === w);
      marks = widths;
      analysed = nextAnalysed;
      if (!same) update(true);
    },
    zoomed(next) {
      zoom = next;
      update(false);
    },
  };
}

/**
 * A text row (a focus group's header, „und n weitere“, the strip's header) at 12 px; its size by
 * the zoom is {@link createNameZoom}'s.
 */
export function drawText(gfx: SVGElement, shape: Shape, row: DrawnText): SVGElement {
  const text = svg(
    'text',
    {
      class: 'analyzr-net-caption',
      'data-tone': row.tone,
      'font-family': NAME_FONT.family,
      'font-size': CAPTION_SIZE,
      'font-weight': row.tone === 'header' ? 600 : 400,
      x: CAPTION_X,
      y: captionBaseline(shape.height, CAPTION_SIZE),
    },
    gfx,
  );
  text.textContent = row.text;
  return text;
}

function drawEdge(gfx: SVGElement, connection: Connection, data: NetData & { kind: 'edge' }) {
  const glyphs = edgeGlyphs(data.edge.type, connection.waypoints);
  const line = svg(
    'path',
    {
      class: 'analyzr-net-line',
      d: pathOf(glyphs?.line ?? connection.waypoints),
      'data-thin': THIN_TYPES.has(data.edge.type) ? 'true' : 'false',
    },
    gfx,
  );
  setLineStatus(line, data.status);
  if (glyphs?.start) drawGlyph(glyphs.start, 'start', gfx);
  if (glyphs) drawGlyph(glyphs.end, 'end', gfx);
  return line;
}

export default class NetworkRenderer extends BaseRenderer {
  static $inject = ['eventBus'];

  constructor(eventBus: EventBus) {
    // Above diagram-js' DefaultRenderer (priority 1): every element of the map is ours.
    super(eventBus, 1500);
  }

  override canRender(element: Element): boolean {
    return netOf(element) !== undefined;
  }

  override drawShape(visuals: SVGElement, shape: Shape): SVGElement {
    const data = netOf(shape);
    if (data?.kind === 'node') return drawNode(visuals, shape, data.node);
    if (data?.kind === 'text') return drawText(visuals, shape, data.text);
    return svg('rect', { width: shape.width, height: shape.height, fill: 'none' }, visuals);
  }

  override drawConnection(visuals: SVGElement, connection: Connection): SVGElement {
    const data = netOf(connection);
    if (data?.kind === 'edge') return drawEdge(visuals, connection, data);
    return svg('path', { d: pathOf(connection.waypoints) }, visuals);
  }

  override getShapePath(shape: Shape): string {
    const { x, y, width, height } = shape;
    return `M${x},${y}h${width}v${height}h${-width}z`;
  }

  override getConnectionPath(connection: Connection): string {
    return pathOf(connection.waypoints);
  }
}

/** The renderer as a diagram-js module. */
export const NetworkRendererModule = {
  __init__: ['networkRenderer'],
  networkRenderer: ['type', NetworkRenderer],
};
