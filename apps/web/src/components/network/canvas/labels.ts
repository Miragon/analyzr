import { NETWORK_NODE_WIDTH } from '@analyzr/contracts/network-layout';

/**
 * A process's name in its 220 × 52 box (M5 §4.4): wrapped between words to at most two lines,
 * with an ellipsis only after the second; the panel shows the full name. No fixed cut after a
 * number of characters, unlike the prototype. Pure but for {@link textMeasure}, which measures
 * with the browser's canvas.
 */

/** The name's font: the renderer sets it on the SVG text, and {@link textMeasure} measures with it. */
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
