import type { Box, Point } from '@analyzr/contracts/network-layout';
import type Overlays from 'diagram-js/lib/features/overlays/Overlays';
import type { Element } from 'diagram-js/lib/model/Types';

import { edgeLabelPoint, type Drawing, type DrawingState } from './drawing';
import { ONE_LINE_MIN_ZOOM, overlaySize, type Measure } from './labels';

/**
 * The map's text overlays (M5 §4.4), `textContent` only as the chain's overlays do: „2×“ on an
 * edge that carries several relations under the filters, „2 offen“ on a process with open ends
 * (never 0), and below zoom 0.3 the names of the search hits, the selection and its neighbours
 * at 11 px (the boxes show no name there, decision 47; `network-canvas.css` shows these labels
 * only below 0.3). They keep their size at every zoom. A dimmed element has none: dimmed, 11 px
 * text would fall below 4.5:1, and the selection's own overlays are what the drawing is about
 * then. „2 offen“ comes after the name so it is drawn above it.
 *
 * From 0.45 „2 offen“ sits on its box's top border, clear of the two lines of the box above
 * (D29); below 0.3 fully above it. From 0.3 to 0.45, where every box shows its name on one line,
 * an overlay 18 px tall cannot sit between two boxes stacked 18 px of the drawing apart (5.4 to
 * 8.1 px on screen), so {@link overlayPlaces} places them clear of every box: „2 offen“ at the
 * first of {@link BADGE_PLACES} that is free, „2×“ at the middle of the edge's longest segment
 * or beside it, else on another segment.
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

// ---------------------------------------------------------------- places from 0.3 to 0.45

/** Room between an overlay and the box or line it stands beside (px on screen). */
export const OVERLAY_GAP = 2;
/** „2 offen“ above or below its box ends this far left of the box's right end (drawing px). */
export const BADGE_INSET = 8;

/**
 * Where „2 offen“ may sit by its box from 0.3 to 0.45, in this order: above its right end (D29's
 * place), below it, beside the box on the right, beside its top right corner, beside its bottom
 * right corner. `network-canvas.css` moves the overlay from its anchor ({@link badgeAnchor}).
 */
export const BADGE_PLACES = ['above', 'below', 'right', 'above-right', 'below-right'] as const;
export type BadgePlace = (typeof BADGE_PLACES)[number];

/** Where a badge at `place` is anchored in its box (drawing px from the box's top left). */
export function badgeAnchor(
  place: BadgePlace,
  box: { readonly width: number; readonly height: number },
): { top: number; left: number } {
  switch (place) {
    case 'above':
      return { top: 0, left: box.width - BADGE_INSET };
    case 'below':
      return { top: box.height, left: box.width - BADGE_INSET };
    case 'right':
      return { top: box.height / 2, left: box.width };
    case 'above-right':
      return { top: 0, left: box.width };
    case 'below-right':
      return { top: box.height, left: box.width };
  }
}

type Size = { readonly width: number; readonly height: number };

/** The rectangle (drawing px) a badge of `size` (screen px) takes at `place` by `box` at `zoom`. */
export function badgeRect(place: BadgePlace, box: Box, size: Size, zoom: number): Box {
  const width = size.width / zoom;
  const height = size.height / zoom;
  const gap = OVERLAY_GAP / zoom;
  const anchor = badgeAnchor(place, box);
  const x = box.x + anchor.left;
  const y = box.y + anchor.top;
  switch (place) {
    case 'above':
      return { x: x - width, y: y - height, width, height };
    case 'below':
      return { x: x - width, y, width, height };
    case 'right':
      return { x: x + gap, y: y - height / 2, width, height };
    case 'above-right':
      return { x: x + gap, y: y - height, width, height };
    case 'below-right':
      return { x: x + gap, y, width, height };
  }
}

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

/** Where the overlays sit from 0.3 to 0.45: „2 offen“ per node id, „2×“'s centre per edge id. */
export interface OverlayPlaces {
  readonly badges: ReadonlyMap<string, BadgePlace>;
  readonly counts: ReadonlyMap<string, Point>;
}

/**
 * The overlays' places for the names on one line (decision 47), at `zoom` (0.3, the least of
 * that mode: an overlay takes the most of the drawing there, so a place clear at 0.3 is clear up
 * to 0.45, and nothing moves while the zoom changes within). `measure` measures an overlay's text
 * on screen (`OVERLAY_FONT_CSS`). Each overlay takes the first of its places that is clear of
 * every box but its own and of the overlays placed before it; where none is, the first clear of
 * the boxes that overlaps the others least; where no place is clear of the boxes, the first (as
 * before decision 47). The badges come first, those with the fewest places clear of the boxes
 * first, then „2×“ by edge. The boxes are every drawn box, the dimmed ones too (their names
 * show); the text rows are hidden in this mode.
 */
export function overlayPlaces(
  drawing: Drawing,
  state: DrawingState,
  measure: Measure,
  zoom: number = ONE_LINE_MIN_ZOOM,
): OverlayPlaces {
  const placed: Box[] = [];
  const clearOfBoxes = (rect: Box, own: string | null) =>
    drawing.nodes.every((n) => n.id === own || overlapArea(rect, n.box) === 0);
  const overlapOfPlaced = (rect: Box) => placed.reduce((sum, p) => sum + overlapArea(rect, p), 0);
  const choose = <T>(options: readonly { value: T; rect: Box }[], own: string | null): T => {
    // the first clear of the boxes that overlaps the placed overlays least: none, where it can
    const best = options
      .filter((o) => clearOfBoxes(o.rect, own))
      .map((o) => ({ ...o, overlap: overlapOfPlaced(o.rect) }))
      .reduce<{ value: T; rect: Box; overlap: number } | undefined>(
        (b, o) => (b === undefined || o.overlap < b.overlap ? o : b),
        undefined,
      );
    const chosen = best ?? options[0]!;
    placed.push(chosen.rect);
    return chosen.value;
  };

  const badges = new Map<string, BadgePlace>();
  const wanting = drawing.nodes.flatMap((node) => {
    const text = openEndsText(node.openEnds);
    if (text === null || state.dimmed.has(node.id)) return [];
    const size = overlaySize(text, measure);
    const options = BADGE_PLACES.map((place) => ({
      value: place,
      rect: badgeRect(place, node.box, size, zoom),
    }));
    return [{ id: node.id, options, clear: options.filter((o) => clearOfBoxes(o.rect, node.id)) }];
  });
  // stable: among equally placed boxes, the drawing's order
  wanting.sort((a, b) => a.clear.length - b.clear.length);
  for (const w of wanting) badges.set(w.id, choose(w.options, w.id));

  const counts = new Map<string, Point>();
  for (const edge of drawing.edges) {
    if (state.hidden.has(edge.id) || state.dimmed.has(edge.id)) continue;
    const text = countText(state.counts.get(edge.id) ?? 0);
    if (text === null) continue;
    const size = overlaySize(text, measure);
    const options = countPoints(edge.points, size, zoom).map((at) => ({
      value: at,
      rect: centredRect(at, size, zoom),
    }));
    if (options.length > 0) counts.set(edge.id, choose(options, null));
  }
  return { badges, counts };
}

// ---------------------------------------------------------------- the overlays

/**
 * Adds the overlays of `state` to the drawn elements (`elementOf(id)`); returns the cleanup.
 * `places` (from 0.3 to 0.45 only, {@link overlayPlaces}) puts „2 offen“ at its place, marked
 * `data-place` for the stylesheet, and „2×“ at its point; without it both sit as from 0.45.
 */
export function applyOverlays(
  overlays: Overlays,
  drawing: Drawing,
  state: DrawingState,
  elementOf: (id: string) => Element | undefined,
  places: OverlayPlaces | null = null,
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
    const open = openEndsText(node.openEnds);
    if (open !== null) {
      const place = places?.badges.get(node.id);
      const html = span('analyzr-net-badge', open);
      if (place !== undefined) html.dataset['place'] = place;
      overlays.add(element, OVERLAY_TYPE, {
        position: badgeAnchor(place ?? 'above', node.box),
        html,
        scale: false,
      });
    }
  }
  for (const edge of drawing.edges) {
    if (state.hidden.has(edge.id) || state.dimmed.has(edge.id)) continue;
    const text = countText(state.counts.get(edge.id) ?? 0);
    const at = places?.counts.get(edge.id) ?? edgeLabelPoint(edge.points);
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
