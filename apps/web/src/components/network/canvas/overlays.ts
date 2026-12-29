import type { Box, Point } from '@analyzr/contracts/network-layout';
import type Overlays from 'diagram-js/lib/features/overlays/Overlays';
import type { Element } from 'diagram-js/lib/model/Types';

import { CERTAINTY_LABEL } from '@/lib/network';

import type { NetworkMark } from '../network-canvas-types';
import { edgeLabelPoint, type Drawing, type DrawingState } from './drawing';
import {
  ONE_LINE_MIN_ZOOM,
  TWO_LINES_MIN_ZOOM,
  ZOOM_ROUNDING,
  markText,
  nameMode,
  overlaySize,
  tagText,
  type Measure,
  type NameMode,
} from './labels';

/**
 * The map's text overlays (M5 §4.4), `textContent` only as the chain's overlays do: „2×“ on an
 * edge that carries several relations under the filters, the open ends of a process (never 0),
 * and below zoom 0.3 the names of the search hits, the selection and its neighbours at 11 px
 * (the boxes show no name there, decision 47; `network-canvas.css` shows these labels only below
 * 0.3). They keep their size at every zoom. A dimmed element has none: dimmed, 11 px text would
 * fall below 4.5:1, and the selection's own overlays are what the drawing is about then. But for the
 * neighbours of a „Bereich“ (`DrawingState.pale`), which stay readable: their open ends show, only
 * quieter, since without them they would read as having none.
 *
 * The open ends by the zoom (decision 48): from 0.3 to 0.85, where every box shows its name on
 * one line, the number as a tag inside the process's own box at its right end („Zahl im
 * Kasten“, the name cut before it, `labels.ts`), so it is never beside another box; from 0.85,
 * where names show on two lines, „2 offen“ on its box's top border, clear of the two lines of
 * the box above (D29); below 0.3, where no box shows a name, none. „2 offen“ comes after the
 * name so it is drawn above it. From 0.3 to 0.85 „2×“ (18 px tall) cannot always sit on its
 * edge's middle, which can run 15 px beside a box: {@link countPlaces} puts it at the middle of
 * the edge's longest segment or beside it, else on another segment, clear of every box. The
 * stylesheet lets every click and hover through the overlays to the drawing below, but for „2×“:
 * it reads as a button, so a press or click on it is its own edge's, not the line's or box's under
 * it, and a drag from it pans the drawing as one from the edge does.
 *
 * An impact's distance (M5 §4.8), and „Ziel“ on the paths' target, is a tag of the same size at
 * the count tag's place, inside the process's own box at its right end, from 0.3 at every zoom:
 * from 0.3 to 0.85 in place of the count tag, which no box shows while an analysis is shown (the
 * process view and „Liste“ keep the open ends), from 0.85 beside „2 offen“ on the border, the
 * two lines wrapped to the room left of it (`renderer.ts`); below 0.3 none, as no box shows a
 * name there. Filled blau where the process is reached over „gilt“, framed blau where it is
 * reached only over open relations (on a tinted box) or not at all; it reads „Abstand 2, gilt“.
 */

/** The overlay type of the map, removed as a whole before every new state. */
export const OVERLAY_TYPE = 'analyzr-net';

/** The open ends of a pale neighbour (`DrawingState.pale`): quieter, as its box is. */
const PALE = 'analyzr-net-pale';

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

/**
 * An analysis's tag (M5 §4.8): the distance, „Abstand “ before it and the certainty after it for
 * screen readers only, so it reads „Abstand 2, gilt“; the paths' target „Ziel“, with its
 * certainty where a path reaches it. `null` where the mark shows no text.
 */
export function markTag(mark: NetworkMark): HTMLElement | null {
  const text = markText(mark);
  if (text === null) return null;
  const tag = span('analyzr-net-mark', '');
  tag.dataset['look'] = mark.look ?? 'none';
  tag.append(
    ...(mark.distance !== null ? [span('analyzr-net-sr', 'Abstand ')] : []),
    text,
    ...(mark.look ? [span('analyzr-net-sr', `, ${CERTAINTY_LABEL[mark.look]}`)] : []),
  );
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

/**
 * Where „2×“ stands at its point: centred on it (`middle`), or {@link OVERLAY_GAP} on screen
 * beside it, above or below a level segment's middle, left or right of an upright one's. The
 * stylesheet moves it by its side (`data-side`), so it keeps that gap at every zoom.
 */
export type CountSide = 'middle' | 'above' | 'below' | 'left' | 'right';

/** A place of „2×“: a point on its edge and its side there. */
export interface CountPlace {
  readonly at: Point;
  readonly side: CountSide;
}

/** The rectangle (drawing px) an overlay of `size` (screen px) centred on `at` takes at `zoom`. */
export function centredRect(at: Point, size: Size, zoom: number): Box {
  const width = size.width / zoom;
  const height = size.height / zoom;
  return { x: at.x - width / 2, y: at.y - height / 2, width, height };
}

/** The rectangle (drawing px) „2×“ of `size` (screen px) takes at its `place` at `zoom`. */
export function countRect(place: CountPlace, size: Size, zoom: number): Box {
  const box = centredRect(place.at, size, zoom);
  const away = (axis: number) => axis / 2 / zoom + OVERLAY_GAP / zoom;
  switch (place.side) {
    case 'above':
      return { ...box, y: box.y - away(size.height) };
    case 'below':
      return { ...box, y: box.y + away(size.height) };
    case 'left':
      return { ...box, x: box.x - away(size.width) };
    case 'right':
      return { ...box, x: box.x + away(size.width) };
    default:
      return box;
  }
}

const around = (a: Box, b: Box): Box => {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
};

/**
 * The least zoom 0.3 stands for ({@link ZOOM_ROUNDING}) up to 0.85: the zooms „2×“ keeps its
 * place across.
 */
const ONE_LINE_ZOOMS = [ONE_LINE_MIN_ZOOM - ZOOM_ROUNDING, TWO_LINES_MIN_ZOOM] as const;

/**
 * What „2×“ at `place` covers of the drawing across 0.3 to 0.85: its rectangles there lie within
 * the box around its rectangles at both ends, since each side only shrinks towards its point.
 */
export function countReach(place: CountPlace, size: Size): Box {
  const [least, most] = ONE_LINE_ZOOMS;
  return around(countRect(place, size, least), countRect(place, size, most));
}

/**
 * Where „2×“ may sit on an edge, in this order: for each segment, longest first, its middle
 * ({@link edgeLabelPoint} for the longest), then beside it, above and below a level segment or
 * left and right of an upright one.
 */
export function countPoints(points: readonly Point[]): CountPlace[] {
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
    const at = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const level = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
    const sides: CountSide[] = level ? ['middle', 'above', 'below'] : ['middle', 'left', 'right'];
    return sides.map((side) => ({ at, side }));
  });
}

const overlapArea = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

/**
 * Where „2×“ sits from 0.3 to 0.85, its place per edge id, one for the whole range: at a place
 * it stays {@link OVERLAY_GAP} beside its line on screen at every zoom, and what it covers there
 * ({@link countReach}) is reckoned once, so nothing moves on its line while the zoom changes
 * within. `measure` measures its text on screen (`OVERLAY_FONT_CSS`). Each takes the first of
 * its places that is clear of every box (so of every name and count tag) and of the „2×“ placed
 * before it; where none is, the first clear of the boxes that overlaps the others least; where no
 * place is clear of the boxes, the edge's middle (as from 0.85). The boxes are every drawn box,
 * the dimmed ones too (their names show).
 */
export function countPlaces(
  drawing: Drawing,
  state: DrawingState,
  measure: Measure,
): ReadonlyMap<string, CountPlace> {
  const placed: Box[] = [];
  const clearOfBoxes = (rect: Box) => drawing.nodes.every((n) => overlapArea(rect, n.box) === 0);
  const overlapOfPlaced = (rect: Box) => placed.reduce((sum, p) => sum + overlapArea(rect, p), 0);
  const counts = new Map<string, CountPlace>();
  for (const edge of drawing.edges) {
    if (state.hidden.has(edge.id) || state.dimmed.has(edge.id)) continue;
    const text = countText(state.counts.get(edge.id) ?? 0);
    if (text === null) continue;
    const size = overlaySize(text, measure);
    const options = countPoints(edge.points).map((place) => ({
      place,
      rect: countReach(place, size),
    }));
    if (options.length === 0) continue;
    // the first clear of the boxes that overlaps the placed „2×“ least: none, where it can
    const best = options
      .filter((o) => clearOfBoxes(o.rect))
      .map((o) => ({ ...o, overlap: overlapOfPlaced(o.rect) }))
      .reduce<{ place: CountPlace; rect: Box; overlap: number } | undefined>(
        (b, o) => (b === undefined || o.overlap < b.overlap ? o : b),
        undefined,
      );
    const chosen = best ?? options[0]!;
    placed.push(chosen.rect);
    counts.set(edge.id, chosen.place);
  }
  return counts;
}

// ---------------------------------------------------------------- the overlays

/**
 * What the overlays stand for: the names' mode at the zoom (`nameMode`) and, from 0.3 to 0.85,
 * „2×“'s places ({@link countPlaces}).
 */
export interface OverlayView {
  readonly mode: NameMode;
  readonly counts?: ReadonlyMap<string, CountPlace>;
}

/** Hands a mouse event on an overlay to its element, as if it had hit that element's line. */
export type Forward = (event: MouseEvent, element: Element) => void;

/**
 * Adds the overlays of `state` to the drawn elements (`elementOf(id)`); returns the cleanup. By
 * `view`'s mode: from 0.3 to 0.85 (`line`) the open ends as the count tag inside the box, or
 * with an analysis its tag there and no count tag, and „2×“ at its place; from 0.85 (`lines`)
 * an analysis's tag, „2 offen“ on the box's border and „2×“ on its edge's middle; below 0.3
 * (`far`) no open ends and no analysis's tag (no box shows a name there, and „2 offen“ fully
 * above a box covered the box above it, S1) and „2×“ on its edge's middle. `forward` gets a press
 * or click on a „2×“, with its edge.
 */
export function applyOverlays(
  overlays: Overlays,
  drawing: Drawing,
  state: DrawingState,
  elementOf: (id: string) => Element | undefined,
  view: OverlayView = { mode: 'lines' },
  forward?: Forward,
): () => void {
  for (const node of drawing.nodes) {
    const element = elementOf(node.id);
    const dimmed = state.dimmed.has(node.id);
    if (!element || (dimmed && !state.pale)) continue;
    const add = (position: { top: number; left: number }, html: HTMLElement) => {
      html.classList.toggle(PALE, dimmed);
      overlays.add(element, OVERLAY_TYPE, { position, html, scale: false });
    };
    if (state.labelled.has(node.id))
      add(
        { top: node.box.height / 2, left: node.box.width / 2 },
        span('analyzr-net-far-label', node.name),
      );
    const mark = state.marks.get(node.id);
    const distance = mark === undefined || view.mode === 'far' ? null : markTag(mark);
    if (view.mode === 'line') {
      // while an analysis is shown no count tag: no number in a box reads two ways
      const tag = distance ?? (state.analysed ? null : countTag(node.openEnds));
      if (tag !== null) add(tagAnchor(node.box), tag);
      continue;
    }
    if (distance !== null) add(tagAnchor(node.box), distance);
    const open = view.mode === 'lines' ? openEndsText(node.openEnds) : null;
    if (open !== null) add(badgeAnchor(node.box), span('analyzr-net-badge', open));
  }
  for (const edge of drawing.edges) {
    if (state.hidden.has(edge.id) || state.dimmed.has(edge.id)) continue;
    const text = countText(state.counts.get(edge.id) ?? 0);
    const middle = edgeLabelPoint(edge.points);
    const place: CountPlace | null =
      (view.mode === 'line' ? view.counts?.get(edge.id) : undefined) ??
      (middle === null ? null : { at: middle, side: 'middle' });
    const element = elementOf(edge.id);
    if (text === null || place === null || !element) continue;
    // An overlay on a connection is placed from the top left of its waypoints' box.
    const left = place.at.x - Math.min(...edge.points.map((p) => p.x));
    const top = place.at.y - Math.min(...edge.points.map((p) => p.y));
    const html = span('analyzr-net-count', text);
    html.dataset['side'] = place.side;
    html.onmousedown = html.onclick = (event: MouseEvent) => {
      // the browser would select the drawing's text along the drag, and then drag that text
      event.preventDefault();
      forward?.(event, element);
    };
    overlays.add(element, OVERLAY_TYPE, { position: { top, left }, html, scale: false });
  }
  return () => overlays.remove({ type: OVERLAY_TYPE });
}

/** The overlays of a drawing at a zoom, kept up to date (see {@link createOverlayZoom}). */
export interface OverlayZoom {
  /** A new drawing, measured by `measure` (`OVERLAY_FONT_CSS`): its overlays come with a state. */
  drawn(drawing: Drawing, measure: Measure): void;
  /** A new state of the drawn elements (filters, selection, search): its overlays. */
  applied(state: DrawingState): void;
  /** The zoom changed: the overlays again when it crosses 0.3 or 0.85. */
  zoomed(zoom: number): void;
  /** Removes the overlays. */
  clear(): void;
}

/**
 * Keeps the overlays of `overlays` at the drawing's zoom (decision 48, {@link applyOverlays}):
 * from 0.3 to 0.85 the count tags and „2×“ at its places ({@link countPlaces}, reckoned once per
 * drawing and state), from 0.85 „2 offen“ and „2×“ on its edge's middle, below 0.3 that „2×“
 * alone. They are set again only on a new state and when the zoom crosses 0.3 or 0.85, never on
 * a pan or a zoom between.
 */
export function createOverlayZoom(
  overlays: Overlays,
  elementOf: (id: string) => Element | undefined,
  forward?: Forward,
): OverlayZoom {
  let clear: (() => void) | null = null;
  let drawing: Drawing | null = null;
  let state: DrawingState | null = null;
  let measure: Measure | null = null;
  /** What the names show at the zoom; diagram-js starts at 1. */
  let mode: NameMode = nameMode(1);
  /** „2×“'s places from 0.3 to 0.85, for the drawing and the state of the moment. */
  let places: ReadonlyMap<string, CountPlace> | null = null;
  const remove = () => {
    clear?.();
    clear = null;
  };
  const show = () => {
    remove();
    if (drawing === null || state === null) return;
    if (mode === 'line' && places === null && measure !== null)
      places = countPlaces(drawing, state, measure);
    const view = { mode, counts: places ?? new Map() };
    clear = applyOverlays(overlays, drawing, state, elementOf, view, forward);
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
      const next = nameMode(zoom);
      if (next === mode) return;
      mode = next;
      show();
    },
    clear: remove,
  };
}
