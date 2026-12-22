import type { NetworkEdgeType, NetworkStatus } from '@analyzr/client';

/**
 * How the process network draws an edge (M5 §4.4), shared by the canvas's renderer and the
 * panel's „Legende“, so the legend shows the very line ends and dashes the drawing has. Pure
 * geometry, no colour: the canvas's stylesheet paints a glyph by its `paint` with the theme's
 * tokens, the legend with the text colour.
 */

/** A status a drawn line tells; Abgelehnt never draws (it applies in „Liste“ only, §4.5). */
export type DrawnStatus = Exclude<NetworkStatus, 'rejected'>;

/** The line by status: Angenommen solid, Vorgeschlagen dashed, Vorgemerkt dotted (§4.4). */
export const LINE_DASH: Readonly<Record<DrawnStatus, string | null>> = {
  accepted: null,
  proposed: '6 4',
  held: '1.5 3',
};

/** The line end by type (§4.4); „Nachricht“ also starts with a small circle. */
export type LineEnd = 'filled-arrow' | 'open-arrow' | 'hollow-arrow' | 'dot' | 'bar' | 'thin-arrow';

export const LINE_END: Readonly<Record<NetworkEdgeType, LineEnd>> = {
  call: 'filled-arrow',
  message: 'open-arrow',
  signal: 'hollow-arrow',
  trigger: 'dot',
  manual: 'bar',
  flow: 'thin-arrow',
};

/** „Im Modell“ edges are thin lines (§4.4: „a thin open arrow“). */
export const THIN_TYPES: ReadonlySet<NetworkEdgeType> = new Set(['flow']);

export interface Point {
  readonly x: number;
  readonly y: number;
}

/**
 * A line end or start: an SVG path or circle and how it is painted: `solid` in the line's
 * colour, `hollow` with the paper inside, `stroke` as a line only.
 */
export type Glyph =
  | { readonly shape: 'path'; readonly d: string; readonly paint: 'solid' | 'hollow' | 'stroke' }
  | {
      readonly shape: 'circle';
      readonly cx: number;
      readonly cy: number;
      readonly r: number;
      readonly paint: 'solid' | 'hollow';
    };

export interface EdgeGlyphs {
  /** The line's points, shortened where a closed glyph sits on its end. */
  readonly line: readonly Point[];
  readonly start: Glyph | null;
  readonly end: Glyph;
}

/** Sizes of the glyphs (px at scale 1): length along the line, half width across it. */
const ARROW = {
  'filled-arrow': { length: 10, half: 5 },
  'open-arrow': { length: 9, half: 5 },
  'hollow-arrow': { length: 11, half: 6 },
  'thin-arrow': { length: 7, half: 4 },
} as const;
const DOT_RADIUS = 4;
const BAR_HALF = 6;
const START_RADIUS = 3.5;

const round = (n: number) => Math.round(n * 100) / 100;
const fmt = (p: Point) => `${round(p.x)},${round(p.y)}`;

/** An SVG path through `points`. */
export function pathOf(points: readonly Point[]): string {
  return points.map((p, i) => `${i === 0 ? 'M' : 'L'}${fmt(p)}`).join(' ');
}

/** The unit vector from `a` to `b`, `null` for a segment of no length. */
function unit(a: Point, b: Point): Point | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  return len === 0 ? null : { x: dx / len, y: dy / len };
}

/** The direction the line has at its end (its last segment of some length). */
function endDirection(points: readonly Point[]): Point | null {
  for (let i = points.length - 1; i > 0; i--) {
    const u = unit(points[i - 1]!, points[i]!);
    if (u) return u;
  }
  return null;
}

const along = (p: Point, u: Point, d: number): Point => ({ x: p.x + u.x * d, y: p.y + u.y * d });
const across = (p: Point, u: Point, d: number): Point => ({ x: p.x - u.y * d, y: p.y + u.x * d });

/** `points` with its last point moved back by `d` along the line's end direction. */
function shortenEnd(points: readonly Point[], u: Point, d: number): Point[] {
  const out = [...points];
  out[out.length - 1] = along(out.at(-1)!, u, -d);
  return out;
}

/**
 * The line and glyphs of an edge of `type` along `points` (from its `from` box to its `to` box,
 * M5 §4.4): Aufruf a filled arrow; Nachricht an open arrow from a small circle; Signal a hollow
 * arrow; Auslöser a dot; Manuell a bar; Im Modell a thin open arrow. A closed glyph ends the line
 * at its base, so no line shows inside it. `null` for fewer than two distinct points.
 */
export function edgeGlyphs(type: NetworkEdgeType, points: readonly Point[]): EdgeGlyphs | null {
  const u = endDirection(points);
  const tip = points.at(-1);
  if (u === null || tip === undefined) return null;
  const kind = LINE_END[type];
  let line: Point[] = [...points];
  let end: Glyph;
  switch (kind) {
    case 'filled-arrow':
    case 'hollow-arrow':
    case 'open-arrow':
    case 'thin-arrow': {
      const { length, half } = ARROW[kind];
      const base = along(tip, u, -length);
      const a = across(base, u, half);
      const b = across(base, u, -half);
      if (kind === 'open-arrow' || kind === 'thin-arrow') {
        end = { shape: 'path', d: `M${fmt(a)} L${fmt(tip)} L${fmt(b)}`, paint: 'stroke' };
      } else {
        end = {
          shape: 'path',
          d: `M${fmt(tip)} L${fmt(a)} L${fmt(b)} Z`,
          paint: kind === 'filled-arrow' ? 'solid' : 'hollow',
        };
        line = shortenEnd(points, u, length);
      }
      break;
    }
    case 'dot': {
      const c = along(tip, u, -DOT_RADIUS);
      end = { shape: 'circle', cx: round(c.x), cy: round(c.y), r: DOT_RADIUS, paint: 'solid' };
      line = shortenEnd(points, u, DOT_RADIUS);
      break;
    }
    case 'bar': {
      const at = along(tip, u, -1);
      end = {
        shape: 'path',
        d: `M${fmt(across(at, u, BAR_HALF))} L${fmt(across(at, u, -BAR_HALF))}`,
        paint: 'stroke',
      };
      break;
    }
  }
  let start: Glyph | null = null;
  if (type === 'message') {
    const first = points[0]!;
    const u0 = unit(first, points[1]!) ?? u;
    const c = along(first, u0, START_RADIUS);
    start = { shape: 'circle', cx: round(c.x), cy: round(c.y), r: START_RADIUS, paint: 'hollow' };
    line = [along(first, u0, 2 * START_RADIUS), ...line.slice(1)];
  }
  return { line, start, end };
}
