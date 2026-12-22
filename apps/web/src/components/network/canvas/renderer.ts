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
import type { DrawnEdge, DrawnNode, DrawnText } from './drawing';
import {
  NAME_FONT,
  NAME_LINE_HEIGHT,
  lineFontSize,
  nameMode,
  oneLineName,
  type Measure,
  type NameMode,
} from './labels';

/**
 * The process network's renderer for diagram-js (M5 §4.4): a process as a 220 × 52 box with its
 * name in at most two lines and, for the zoom from 0.3 to 0.45, on one line of 11 px on screen
 * (decision 47, {@link createNameZoom}), a text row (a focus group's header, „und n weitere“, the
 * strip's header) and an edge as a line whose end tells the type and whose dashes tell the
 * status (`edge-style.ts`). It sets classes and data attributes only; `network-canvas.css` paints
 * them with the theme's tokens, so no colour is decided here. Text is set with `textContent`.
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
  const first = nameBaseline(height, node.lines.length);
  node.lines.forEach((line, i) => {
    const span = svg('tspan', { x: width / 2, y: first + i * NAME_LINE_HEIGHT }, text);
    span.textContent = line;
  });
  // filled for the zoom from 0.3 to 0.45 by `showName`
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
 * Shows a drawn box's name at `zoom` (decision 47): from 0.45 its two lines, from 0.3 its one
 * line cut to the box at 11 px on screen (`measure` at 11 px), below 0.3 neither (an overlay
 * labels the hits, the selection and its neighbours there). `gfx` holds what {@link drawNode}
 * drew; the text that does not show gets `display="none"`.
 */
export function showName(
  gfx: SVGElement,
  node: DrawnNode,
  zoom: number,
  measure: Measure,
  mode: NameMode = nameMode(zoom),
): void {
  const lines = gfx.querySelector('.analyzr-net-name');
  const line = gfx.querySelector('.analyzr-net-line-name');
  if (mode === 'lines') lines?.removeAttribute('display');
  else lines?.setAttribute('display', 'none');
  if (!line) return;
  if (mode !== 'line') {
    line.setAttribute('display', 'none');
    return;
  }
  const size = lineFontSize(zoom);
  line.setAttribute('font-size', String(size));
  line.setAttribute('y', String(lineBaseline(node.box.height, size)));
  line.textContent = oneLineName(node.name, zoom, measure);
  line.removeAttribute('display');
}

/** The names of a drawing at a zoom, kept up to date (see {@link createNameZoom}). */
export interface NameZoom {
  /** A new drawing: its boxes show their names at the last zoom. */
  drawn(nodes: readonly DrawnNode[], measure: Measure): void;
  /** The zoom changed (or the view only moved): the names follow when what they show changes. */
  zoomed(zoom: number): void;
}

/**
 * Keeps the boxes' names at the drawing's zoom (decision 47): `container` carries
 * `data-names="lines|line|far"` for the stylesheet (captions, the badge's place, the far labels),
 * and every box shows its name by {@link showName}. The texts change only when the zoom crosses
 * 0.3 or 0.45, and within 0.3 to 0.45 when the zoom itself changes (the cut follows the box's
 * width on screen); a pan changes nothing. `gfxOf` finds a drawn box's graphics by its id.
 */
export function createNameZoom(
  container: HTMLElement,
  gfxOf: (id: string) => SVGElement | undefined,
): NameZoom {
  // diagram-js starts at scale 1
  let zoom = 1;
  let shown: { mode: NameMode; zoom: number } | null = null;
  let nodes: readonly DrawnNode[] = [];
  let measure: Measure | null = null;
  const update = (force: boolean) => {
    const mode = nameMode(zoom);
    container.dataset['names'] = mode;
    const same = shown !== null && shown.mode === mode && (mode !== 'line' || shown.zoom === zoom);
    if (same && !force) return;
    shown = { mode, zoom };
    if (measure === null) return;
    for (const node of nodes) {
      const gfx = gfxOf(node.id);
      if (gfx) showName(gfx, node, zoom, measure, mode);
    }
  };
  container.dataset['names'] = nameMode(zoom);
  return {
    drawn(next, m) {
      nodes = next;
      measure = m;
      update(true);
    },
    zoomed(next) {
      zoom = next;
      update(false);
    },
  };
}

function drawText(gfx: SVGElement, shape: Shape, row: DrawnText): SVGElement {
  const text = svg(
    'text',
    {
      class: 'analyzr-net-caption',
      'data-tone': row.tone,
      'font-family': NAME_FONT.family,
      'font-size': 12,
      'font-weight': row.tone === 'header' ? 600 : 400,
      x: 2,
      y: shape.height / 2 + 4,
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
