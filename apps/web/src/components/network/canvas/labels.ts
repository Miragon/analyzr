import { NETWORK_NODE_WIDTH, OVERVIEW_MIN_SCALE } from '@analyzr/contracts/network-layout';

/**
 * A process's name in its 220 × 52 box (M5 §4.4, decision 47), by the drawing's zoom:
 * - from {@link TWO_LINES_MIN_ZOOM} (0.45) wrapped between words to at most two lines of 13 px,
 *   with an ellipsis only after the second ({@link wrapName});
 * - from {@link ONE_LINE_MIN_ZOOM} (0.3, the overview's least fit) on one line of 11 px on screen,
 *   cut by grapheme to the box's width with „…“ ({@link oneLineName}), so every drawn overview
 *   opens with names;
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

/** From this zoom a box shows its name in two lines of {@link NAME_FONT} (M5 §4.4). */
export const TWO_LINES_MIN_ZOOM = 0.45;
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
 * screen, `far` no name (the hits, the selection and its neighbours keep an overlay label).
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
 * The name on one line in a box at `zoom`, with `measure` at {@link LABEL_PX}: whitespace runs as
 * one space, cut by grapheme with „…“ to the width a line takes in the box on screen
 * ({@link NAME_WIDTH} at `zoom`, about a dozen characters at 0.394).
 */
export function oneLineName(name: string, zoom: number, measure: Measure): string {
  const text = name.trim().split(/\s+/).join(' ');
  const width = NAME_WIDTH * zoom;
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

/**
 * The map's text overlays („2 offen“, „2×“, the labels kept below 0.3) as `network-canvas.css`
 * sets them: 600 at {@link LABEL_PX} on a 16 px line, 6 px padding and a 1 px border on each
 * side. {@link overlaySize} is their size on screen, which `overlays.ts` places them by.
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
