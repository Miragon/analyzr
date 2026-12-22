import type { Box, Point } from '@analyzr/contracts/network-layout';
import type Overlays from 'diagram-js/lib/features/overlays/Overlays';
import type { Element } from 'diagram-js/lib/model/Types';

import { edgeLabelPoint, type Drawing, type DrawingState } from './drawing';
import { ONE_LINE_MIN_ZOOM, nameMode, overlaySize, tagText, type Measure } from './labels';

/**
 * The map's text overlays (M5 §4.4), `textContent` only as the chain's overlays do: „2×“ on an
 * edge that carries several relations under the filters, the open ends of a process (never 0),
 * and below zoom 0.3 the names of the search hits, the selection and its neighbours at 11 px
 * (the boxes show no name there, decision 47; `network-canvas.css` shows these labels only below
 * 0.3). They keep their size at every zoom. A dimmed element has none: dimmed, 11 px text would
 * fall below 4.5:1, and the selection's own overlays are what the drawing is about then.
 *
 * The open ends by the zoom (decision 48): from 0.3 to 0.85, where every box shows its name on
 * one line, the number as a tag inside the process's own box at its right end („Zahl im
 * Kasten“, the name cut before it, `labels.ts`), so it is never beside another box; from 0.85,
 * where names show on two lines, „2 offen“ on its box's top border, clear of the two lines of
 * the box above (D29); below 0.3 fully above it. „2 offen“ comes after the name so it is drawn
 * above it. From 0.3 to 0.85 „2×“ (18 px tall) cannot always sit on its edge's middle, which can
 * run 15 px beside a box: {@link countPlaces} puts it at the middle of the edge's longest segment
 * or beside it, else on another segment, clear of every box.
 */

/** The overlay type of the map, removed as a whole before every new state. */
export const OVERLAY_TYPE = 'analyzr-net';

function span(className: string, text: string): HTMLElement {
  const el = document.createElement('span');
  el.className = className;
  el.textContent = text;
  return el;
}

/** „2 offen“: open ends are counted, never shown as 0. */
export function openEndsText(count: number): string | null {
  return count > 0 ? `${count} offen` : null;
}

/** „2×“ on an edge with two or more relations under the filters. */
export function countText(count: number): string | null {
  return count >= 2 ? `${count}×` : null;
}

/**
 * The count tag (decision 48): the number shown, „ offen“ for screen readers only, so its text
 * is „2 offen“ as the badge's is.
 */
export function countTag(count: number): HTMLElement | null {
  const text = tagText(count);
  if (text === null) return null;
  const tag = span('analyzr-net-tag', text);
  tag.append(span('analyzr-net-sr', ' offen'));
  return tag;
}

/** „2 offen“ ends this far left of its box's right end (drawing px). */
export const BADGE_INSET = 8;

/** Where „2 offen“ is anchored in its box (drawing px from the box's top left): its top border. */
export function badgeAnchor(box: { readonly width: number }): { top: number; left: number } {
  return { top: 0, left: box.width - BADGE_INSET };
}

/**
 * Where the count tag is anchored in its box: the middle of its right border; the stylesheet
 * moves the tag left of it by its width and `TAG_INSET`.
 */
export function tagAnchor(box: { readonly width: number; readonly height: number }): {
  top: number;
  left: number;
} {
  return { top: box.height / 2, left: box.width };
}

// ---------------------------------------------------------------- „2×“ from 0.3 to 0.85

/** Room between „2×“ and the line it stands beside (px on screen). */
export const OVERLAY_GAP = 2;

type Size = { readonly width: number; readonly height: number };

/** The rectangle (drawing px) an overlay of `size` (screen px) centred on `at` takes at `zoom`. */
export function centredRect(at: Point, size: Size, zoom: number): Box {
  const width = size.width / zoom;
  const height = size.height / zoom;
  return { x: at.x - width / 2, y: at.y - height / 2, width, height };
}

/**
 * Where „2×“ (of `size` on screen) may sit on an edge, in this order: for each segment, longest
 * first, its middle ({@link edgeLabelPoint} for the longest), then beside it, above and below a
 * level segment or left and right of an upright one, {@link OVERLAY_GAP} clear of the line.
 */
export function countPoints(points: readonly Point[], size: Size, zoom: number): Point[] {
  const width = size.width / zoom;
  const height = size.height / zoom;
  const gap = OVERLAY_GAP / zoom;
  const segments = points
    .slice(1)
    .map((b, i) => ({
      a: points[i]!,
      b,
      length: Math.hypot(b.x - points[i]!.x, b.y - points[i]!.y),
    }))
    // stable: of two equally long segments the first comes first, as in `edgeLabelPoint`
    .sort((s, t) => t.length - s.length);
  return segments.flatMap(({ a, b }) => {
    const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const level = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
    return level
      ? [m, { x: m.x, y: m.y - height / 2 - gap }, { x: m.x, y: m.y + height / 2 + gap }]
      : [m, { x: m.x - width / 2 - gap, y: m.y }, { x: m.x + width / 2 + gap, y: m.y }];
  });
}

const overlapArea = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

/**
 * Where „2×“ sits from 0.3 to 0.85, its centre per edge id, reckoned at `zoom` (0.3, the least of
 * that range: „2×“ takes the most of the drawing there, and centred on the same point it only
 * shrinks as the zoom grows, so a place clear at 0.3 is clear up to 0.85 and nothing moves while
 * the zoom changes within). `measure` measures its text on screen (`OVERLAY_FONT_CSS`). Each
 * takes the first of its places that is clear of every box (so of every name and count tag) and
 * of the „2×“ placed before it; where none is, the first clear of the boxes that overlaps the
 * others least; where no place is clear of the boxes, the edge's middle (as from 0.85). The
 * boxes are every drawn box, the dimmed ones too (their names show).
 */
export function countPlaces(
  drawing: Drawing,
  state: DrawingState,
  measure: Measure,
  zoom: number = ONE_LINE_MIN_ZOOM,
): ReadonlyMap<string, Point> {
  const placed: Box[] = [];
  const clearOfBoxes = (rect: Box) => drawing.nodes.every((n) => overlapArea(rect, n.box) === 0);
  const overlapOfPlaced = (rect: Box) => placed.reduce((sum, p) => sum + overlapArea(rect, p), 0);
  const counts = new Map<string, Point>();
  for (const edge of drawing.edges) {
    if (state.hidden.has(edge.id) || state.dimmed.has(edge.id)) continue;
    const text = countText(state.counts.get(edge.id) ?? 0);
    if (text === null) continue;
    const size = overlaySize(text, measure);
    const options = countPoints(edge.points, size, zoom).map((at) => ({
      at,
      rect: centredRect(at, size, zoom),
    }));
    if (options.length === 0) continue;
    // the first clear of the boxes that overlaps the placed „2×“ least: none, where it can
    const best = options
      .filter((o) => clearOfBoxes(o.rect))
      .map((o) => ({ ...o, overlap: overlapOfPlaced(o.rect) }))
      .reduce<{ at: Point; rect: Box; overlap: number } | undefined>(
        (b, o) => (b === undefined || o.overlap < b.overlap ? o : b),
        undefined,
      );
    const chosen = best ?? options[0]!;
    placed.push(chosen.rect);
    counts.set(edge.id, chosen.at);
  }
  return counts;
}

// ---------------------------------------------------------------- the overlays

/**
 * Adds the overlays of `state` to the drawn elements (`elementOf(id)`); returns the cleanup.
 * `oneLine` (from 0.3 to 0.85 only) carries „2×“'s places ({@link countPlaces}): the open ends
 * then show as the count tag inside the box and „2×“ at its place; without it „2 offen“ sits on
 * the box's border and „2×“ on its edge's middle, as from 0.85.
 */
export function applyOverlays(
  overlays: Overlays,
  drawing: Drawing,
  state: DrawingState,
  elementOf: (id: string) => Element | undefined,
  oneLine: { readonly counts: ReadonlyMap<string, Point> } | null = null,
): () => void {
  for (const node of drawing.nodes) {
    const element = elementOf(node.id);
    if (!element || state.dimmed.has(node.id)) continue;
    if (state.labelled.has(node.id)) {
      overlays.add(element, OVERLAY_TYPE, {
        position: { top: node.box.height / 2, left: node.box.width / 2 },
        html: span('analyzr-net-far-label', node.name),
        scale: false,
      });
    }
    if (oneLine !== null) {
      const tag = countTag(node.openEnds);
      if (tag !== null)
        overlays.add(element, OVERLAY_TYPE, {
          position: tagAnchor(node.box),
          html: tag,
          scale: false,
        });
      continue;
    }
    const open = openEndsText(node.openEnds);
    if (open !== null) {
      overlays.add(element, OVERLAY_TYPE, {
        position: badgeAnchor(node.box),
        html: span('analyzr-net-badge', open),
        scale: false,
      });
    }
  }
  for (const edge of drawing.edges) {
    if (state.hidden.has(edge.id) || state.dimmed.has(edge.id)) continue;
    const text = countText(state.counts.get(edge.id) ?? 0);
    const at = oneLine?.counts.get(edge.id) ?? edgeLabelPoint(edge.points);
    const element = elementOf(edge.id);
    if (text === null || at === null || !element) continue;
    // An overlay on a connection is placed from the top left of its waypoints' box.
    const left = at.x - Math.min(...edge.points.map((p) => p.x));
    const top = at.y - Math.min(...edge.points.map((p) => p.y));
    overlays.add(element, OVERLAY_TYPE, {
      position: { top, left },
      html: span('analyzr-net-count', text),
      scale: false,
    });
  }
  return () => overlays.remove({ type: OVERLAY_TYPE });
}

/** The overlays of a drawing at a zoom, kept up to date (see {@link createOverlayZoom}). */
export interface OverlayZoom {
  /** A new drawing, measured by `measure` (`OVERLAY_FONT_CSS`): its overlays come with a state. */
  drawn(drawing: Drawing, measure: Measure): void;
  /** A new state of the drawn elements (filters, selection, search): its overlays. */
  applied(state: DrawingState): void;
  /** The zoom changed: the overlays again when it enters or leaves 0.3 to 0.85. */
  zoomed(zoom: number): void;
  /** Removes the overlays. */
  clear(): void;
}

/**
 * Keeps the overlays of `overlays` at the drawing's zoom (decision 48): from 0.3 to 0.85 the
 * count tags and „2×“ at its places ({@link countPlaces}, reckoned once per drawing and state),
 * else „2 offen“ and „2×“ on its edge's middle. They are set again only on a new state and when
 * the zoom enters or leaves that range, never on a pan or a zoom within it.
 */
export function createOverlayZoom(
  overlays: Overlays,
  elementOf: (id: string) => Element | undefined,
): OverlayZoom {
  let clear: (() => void) | null = null;
  let drawing: Drawing | null = null;
  let state: DrawingState | null = null;
  let measure: Measure | null = null;
  /** Whether the overlays stand for the names on one line; diagram-js starts at 1. */
  let oneLine = false;
  /** „2×“'s places there, for the drawing and the state of the moment. */
  let places: ReadonlyMap<string, Point> | null = null;
  const remove = () => {
    clear?.();
    clear = null;
  };
  const show = () => {
    remove();
    if (drawing === null || state === null) return;
    if (oneLine && places === null && measure !== null)
      places = countPlaces(drawing, state, measure);
    clear = applyOverlays(
      overlays,
      drawing,
      state,
      elementOf,
      oneLine ? { counts: places ?? new Map() } : null,
    );
  };
  return {
    drawn(next, m) {
      remove();
      drawing = next;
      state = null;
      places = null;
      measure = m;
    },
    applied(next) {
      state = next;
      places = null;
      show();
    },
    zoomed(zoom) {
      const line = nameMode(zoom) === 'line';
      if (line === oneLine) return;
      oneLine = line;
      show();
    },
    clear: remove,
  };
}
