import { NETWORK_NODE_WIDTH, OVERVIEW_MIN_SCALE } from '@analyzr/contracts/network-layout';

import type { NetworkMark } from '../network-canvas-types';

/**
 * A process's name in its 220 × 52 box (M5 §4.4, decisions 47 and 48), by the drawing's zoom:
 * - from {@link TWO_LINES_MIN_ZOOM} (0.85) wrapped between words to at most two lines of 13 px
 *   (11.05 px on screen there), with an ellipsis only after the second ({@link wrapName});
 * - from {@link ONE_LINE_MIN_ZOOM} (0.3, the overview's least fit) on one line of 11 px on screen,
 *   cut by grapheme with „…“ to the room the box leaves on screen ({@link oneLineName}): with
 *   open ends the number as a tag inside the box at its right end and the name cut before it
 *   ({@link lineRoom}, decision 48 „Zahl im Kasten“), so every drawn overview opens with names
 *   and a name never shrinks on screen when the zoom grows;
 * - below 0.3 (only by zooming out by hand) none: the search hits, the selection and its
 *   neighbours keep an 11 px label (`overlays.ts`).
 * The panel shows the full name. No fixed cut after a number of characters, unlike the
 * prototype. Pure but for {@link textMeasure}, which measures with the browser's canvas.
 */

/**
 * The name's font: the renderer sets it on the SVG text, and {@link textMeasure} measures with
 * it.
 */
export const NAME_FONT = {
  family: "'Geist Variable', ui-sans-serif, system-ui, sans-serif",
  size: 13,
  weight: 500,
} as const;
/** The CSS `font` shorthand of {@link NAME_FONT}. */
export const NAME_FONT_CSS = `${NAME_FONT.weight} ${NAME_FONT.size}px ${NAME_FONT.family}`;
/** Baseline to baseline (px). */
export const NAME_LINE_HEIGHT = 16;
/** Room left and right of the name inside its box (px). */
export const NAME_PADDING_X = 12;
export const NAME_MAX_LINES = 2;
/** The width a line of the name may take. */
export const NAME_WIDTH = NETWORK_NODE_WIDTH - 2 * NAME_PADDING_X;

export const ELLIPSIS = '…';

/**
 * From this zoom a box shows its name in two lines of {@link NAME_FONT} (M5 §4.4, decision 48
 * „Eine Zeile bis 0,85“): the owner's 0.85, where 13 px of the drawing are 11.05 px on screen, so
 * the names never get smaller on screen than the line of {@link LABEL_PX} below it.
 */
export const TWO_LINES_MIN_ZOOM = 0.85;
/**
 * From this zoom up to {@link TWO_LINES_MIN_ZOOM} every box shows its name on one line of
 * {@link LABEL_PX} on screen (decision 47): the overview's least fit (`OVERVIEW_MIN_SCALE`).
 */
export const ONE_LINE_MIN_ZOOM = OVERVIEW_MIN_SCALE;
/** The on-screen size of a name on one line and of the labels kept below 0.3 (px). */
export const LABEL_PX = 11;
/** The font of a name on one line, measured at its on-screen size. */
export const LINE_FONT_CSS = `${NAME_FONT.weight} ${LABEL_PX}px ${NAME_FONT.family}`;

/**
 * What the boxes show at a zoom: `lines` the two lines of 13 px, `line` one line of 11 px on
 * screen with the count tag, `far` no name (the hits, the selection and its neighbours keep an
 * overlay label).
 */
export type NameMode = 'lines' | 'line' | 'far';

export function nameMode(zoom: number): NameMode {
  if (zoom >= TWO_LINES_MIN_ZOOM) return 'lines';
  return zoom >= ONE_LINE_MIN_ZOOM ? 'line' : 'far';
}

/** The width of a text in px. */
export type Measure = (text: string) => number;

/** A word, or a piece of a word too long for a line; `space` when a space came before it. */
interface Piece {
  readonly text: string;
  readonly space: boolean;
}

/**
 * `text` in user-perceived characters (grapheme clusters): an emoji of several code points, a
 * flag or a letter with combining marks stays whole when a name is broken or cut.
 */
const graphemes = (() => {
  const segmenter =
    typeof Intl !== 'undefined' && 'Segmenter' in Intl
      ? new Intl.Segmenter('de', { granularity: 'grapheme' })
      : null;
  return (text: string): string[] =>
    segmenter ? Array.from(segmenter.segment(text), (s) => s.segment) : Array.from(text);
})();

/** `word` in pieces that each fit `width`, by grapheme; a single grapheme always fits. */
function breakWord(word: string, measure: Measure, width: number): string[] {
  const out: string[] = [];
  let current = '';
  for (const c of graphemes(word)) {
    if (current !== '' && measure(current + c) > width) {
      out.push(current);
      current = c;
    } else current += c;
  }
  if (current !== '') out.push(current);
  return out;
}

/** `text` cut so that it and the ellipsis fit `width`, trailing spaces dropped. */
export function ellipsize(text: string, measure: Measure, width: number): string {
  const chars = graphemes(text.trimEnd());
  while (chars.length > 0 && measure(chars.join('').trimEnd() + ELLIPSIS) > width) chars.pop();
  return chars.join('').trimEnd() + ELLIPSIS;
}

/**
 * The lines of `name` in a box `width` wide: greedy between words; a word longer than a line is
 * broken by grapheme. More than `maxLines` lines keep the first `maxLines − 1` and end with
 * the rest cut to the last line with an ellipsis. Whitespace runs count as one space.
 */
export function wrapName(
  name: string,
  measure: Measure,
  width: number = NAME_WIDTH,
  maxLines: number = NAME_MAX_LINES,
): string[] {
  const pieces: Piece[] = name
    .trim()
    .split(/\s+/)
    .filter((w) => w !== '')
    .flatMap((word) =>
      measure(word) <= width
        ? [{ text: word, space: true }]
        : breakWord(word, measure, width).map((text, i) => ({ text, space: i === 0 })),
    );
  /** The pieces from `from` up to `to` as one line; the first one's space is dropped. */
  const join = (from: number, to: number) =>
    pieces
      .slice(from, to)
      .map((p, i) => (i > 0 && p.space ? ` ${p.text}` : p.text))
      .join('');
  /** Where each line starts. */
  const starts: number[] = [];
  let start = 0;
  for (let i = 0; i < pieces.length; i++) {
    if (i > start && measure(join(start, i + 1)) > width) {
      starts.push(start);
      start = i;
    }
  }
  if (pieces.length > 0) starts.push(start);
  const lines = starts.map((s, k) => join(s, starts[k + 1] ?? pieces.length));
  if (lines.length <= maxLines) return lines;
  const cut = starts[maxLines - 1]!;
  return [...lines.slice(0, maxLines - 1), ellipsize(join(cut, pieces.length), measure, width)];
}

/**
 * The map's text overlays („2 offen“, „2×“, the labels kept below 0.3) as `network-canvas.css`
 * sets them: 600 at {@link LABEL_PX} on a 16 px line, 6 px padding and a 1 px border on each
 * side. {@link overlaySize} is their size on screen, which `overlays.ts` places „2×“ by. The
 * count tag takes the same font and border on a line of {@link TAG_LINE_HEIGHT}.
 */
export const OVERLAY_FONT_CSS = `600 ${LABEL_PX}px ${NAME_FONT.family}`;
export const OVERLAY_LINE_HEIGHT = 16;
export const OVERLAY_PADDING_X = 6;
export const OVERLAY_BORDER = 1;

/**
 * An overlay's size on screen (px), its text measured with `measure` in
 * {@link OVERLAY_FONT_CSS}.
 */
export function overlaySize(text: string, measure: Measure): { width: number; height: number } {
  return {
    width: measure(text) + 2 * (OVERLAY_PADDING_X + OVERLAY_BORDER),
    height: OVERLAY_LINE_HEIGHT + 2 * OVERLAY_BORDER,
  };
}

/**
 * The count tag of a box with open ends on one line (decision 48, „Zahl im Kasten“): the number
 * in {@link OVERLAY_FONT_CSS} (the badge's 600 at {@link LABEL_PX}, its border, radius and
 * colours, `network-canvas.css`), {@link TAG_HEIGHT} tall, at least as wide, centred on the box's
 * middle and {@link TAG_INSET} inside its right border; the name ends {@link TAG_GAP} before it.
 * All in px on screen: the tag is an overlay that keeps its size at every zoom.
 */
export const TAG_PADDING_X = 3;
export const TAG_LINE_HEIGHT = 11;
export const TAG_HEIGHT = TAG_LINE_HEIGHT + 2 * OVERLAY_BORDER;
export const TAG_INSET = 3;
export const TAG_GAP = 4;

/** The tag's text: the open ends' number, never 0. */
export function tagText(count: number): string | null {
  return count > 0 ? String(count) : null;
}

/** The tag's width on screen (px) for `count` open ends, its text measured by `measure`, or 0. */
export function tagWidth(count: number, measure: Measure): number {
  return textTagWidth(tagText(count), measure);
}

/** The text an analysis's tag shows (M5 §4.8): the distance, „Ziel“ on the paths' target. */
export function markText(mark: NetworkMark): string | null {
  return mark.distance !== null ? String(mark.distance) : mark.target ? 'Ziel' : null;
}

/**
 * A tag's width on screen (px) for its text (a count, an analysis's distance or „Ziel“) measured
 * by `measure`, at least as wide as tall; 0 for none.
 */
export function textTagWidth(text: string | null, measure: Measure): number {
  return text === null
    ? 0
    : Math.max(TAG_HEIGHT, measure(text) + 2 * (TAG_PADDING_X + OVERLAY_BORDER));
}

/**
 * The room of the name on one line in a box at `zoom`, beside a count tag `tag` px wide on screen
 * (0 for none): its width on screen and its centre in the box (drawing px from the box's left).
 * Without a tag {@link NAME_WIDTH} at `zoom`, centred; with one, from the box's left padding to
 * {@link TAG_GAP} before the tag, centred there.
 */
export function lineRoom(zoom: number, tag = 0): { width: number; centre: number } {
  if (tag <= 0) return { width: NAME_WIDTH * zoom, centre: NETWORK_NODE_WIDTH / 2 };
  const left = NAME_PADDING_X * zoom;
  const right = NETWORK_NODE_WIDTH * zoom - TAG_INSET - tag - TAG_GAP;
  return { width: Math.max(0, right - left), centre: (left + right) / 2 / zoom };
}

/**
 * The room of the two lines (from 0.85) beside a tag `tag` px wide on screen at the box's right
 * end (an analysis's distance, M5 §4.8), in drawing px: their width and centre. The tag is widest
 * in the drawing at the least zoom 0.85 stands for ({@link ZOOM_ROUNDING}), so lines wrapped to
 * this width end {@link TAG_GAP} on screen before it there and further before it above. Without
 * a tag {@link NAME_WIDTH}, centred.
 */
export function linesRoom(tag: number): { width: number; centre: number } {
  if (tag <= 0) return { width: NAME_WIDTH, centre: NETWORK_NODE_WIDTH / 2 };
  const zoom = TWO_LINES_MIN_ZOOM - ZOOM_ROUNDING;
  const room = lineRoom(zoom, tag);
  return { width: room.width / zoom, centre: room.centre };
}

/**
 * The name on one line in a box at `zoom`, with `measure` at {@link LABEL_PX}: whitespace runs as
 * one space, cut by grapheme with „…“ to the room the box leaves on screen ({@link lineRoom}
 * beside a tag `tag` px wide): about a dozen characters at 0.394 (two fewer beside a tag), 18 at
 * 0.6, 27 at 0.849.
 */
export function oneLineName(name: string, zoom: number, measure: Measure, tag = 0): string {
  const text = name.trim().split(/\s+/).join(' ');
  const { width } = lineRoom(zoom, tag);
  return measure(text) <= width ? text : ellipsize(text, measure, width);
}

/**
 * How far diagram-js' reported zoom may be off: `canvas.viewbox.changed` carries the scale
 * rounded to a thousandth (`Canvas#viewbox`), while the drawing is shown at the exact one.
 */
export const ZOOM_ROUNDING = 0.0005;

/**
 * The font size in the drawing that shows as {@link LABEL_PX} on screen at the reported `zoom`:
 * taken at the least exact zoom it can stand for ({@link ZOOM_ROUNDING}) and rounded up to a
 * thousandth, so it is never below 11 px (at most 0.2 % above it).
 */
export function lineFontSize(zoom: number): number {
  return Math.ceil((LABEL_PX / (zoom - ZOOM_ROUNDING)) * 1000) / 1000;
}

/** A text row's font size in the drawing (a focus group's header, „und n weitere“, the strip's). */
export const CAPTION_SIZE = 12;
/** Where a text row's text starts in its row (drawing px from the row's left). */
export const CAPTION_X = 2;
/**
 * The ink of the text rows' letters in Geist (em), rounded up from fonttools' bounds of the
 * shipped font: up to 0.726 above the baseline („d“, „b“, the figures), 0.162 below („g“).
 */
export const CAPTION_INK_ASCENT = 0.73;
export const CAPTION_INK_DESCENT = 0.17;
/** From this zoom a text row that cannot follow the names shows at 12 px, as before. */
export const CAPTION_MIN_ZOOM = 0.45;

/**
 * A text row's font size in the drawing at the reported `zoom` (decision 48), or `null` where it
 * hides: `width` is its text's width at {@link LABEL_PX} on screen (in the overlays' 600, at least
 * as wide as the rows' 400). It follows the names, 11 px on screen ({@link lineFontSize}, 12 px
 * of the drawing where that is more, from about 0.917), where its letters so fit its row: their
 * ink within its height and its text within its width; elsewhere {@link CAPTION_SIZE} from
 * {@link CAPTION_MIN_ZOOM} as before decision 48, and none below it. Below 0.3 none, with the
 * names. A row that fits at a zoom fits at every greater one, so it never gets smaller on screen
 * when the zoom grows.
 */
export function captionFontSize(
  zoom: number,
  row: { readonly width: number; readonly height: number },
  width: number,
): number | null {
  if (nameMode(zoom) === 'far') return null;
  const size = Math.max(CAPTION_SIZE, lineFontSize(zoom));
  const fits =
    (CAPTION_INK_ASCENT + CAPTION_INK_DESCENT) * size <= row.height &&
    CAPTION_X + (width * size) / LABEL_PX <= row.width;
  if (fits) return size;
  return zoom >= CAPTION_MIN_ZOOM ? CAPTION_SIZE : null;
}

/** The ratio of an average character's width to the font size, where nothing can measure. */
const FALLBACK_EM = 0.58;

/**
 * A measure of text in `font` (a CSS `font` shorthand) with a canvas 2D context, cached per text;
 * where the document has no canvas (jsdom) an estimate by character count.
 */
export function textMeasure(font: string = NAME_FONT_CSS, size: number = NAME_FONT.size): Measure {
  let context: CanvasRenderingContext2D | null = null;
  try {
    const isJsdom = typeof navigator !== 'undefined' && navigator.userAgent.includes('jsdom');
    context = isJsdom ? null : document.createElement('canvas').getContext('2d');
  } catch {
    context = null;
  }
  if (context) context.font = font;
  const cache = new Map<string, number>();
  return (text) => {
    let width = cache.get(text);
    if (width === undefined) {
      width = context
        ? context.measureText(text).width
        : Array.from(text).length * size * FALLBACK_EM;
      cache.set(text, width);
    }
    return width;
  };
}
