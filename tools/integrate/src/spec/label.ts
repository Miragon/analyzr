/**
 * How large bpmn-js draws a label (M6 S3c §3.2), so that the layout can give it room: Arial at 11px
 * beside a shape or a flow and 12px inside an activity or a pool's or lane's head, wrapped as
 * diagram-js's text layout wraps, which breaks a line at white space or after a hyphen and cuts
 * a word that does not fit the box. The boxes here are wide enough that it never has to cut one
 * of up to {@link WORD_MAX_W} (about 40 letters); a longer word is cut.
 */

/** Width a label is wrapped at, unless one of its words needs more. */
const WRAP_W = 90;
/** The widest box a label gets, however long its words are. */
export const WORD_MAX_W = 240;
export const LABEL_LINE_H = 14;
/** Font size beside shapes and flows, and inside activities, pools and lanes. */
const OUTSIDE = 11;
const INSIDE = 12;
/** An activity's padding on both sides together. */
const ACTIVITY_PADDING = 14;
/** Room for a font that runs wider than Arial. */
const SLACK = 1.05;

/** Arial's advance widths of U+0020 to U+007E in 1/1000 em (Helvetica's and Liberation Sans' too). */
const ARIAL = [
  [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278],
  [556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556],
  [1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778],
  [667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556],
  [333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556],
  [556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584],
].flat();
/** What is neither ASCII nor one of its letters with a mark on it; anything else counts as wide. */
const OTHER: Readonly<Record<string, number>> = {
  ß: 611,
  '€': 556,
  '§': 556,
  '°': 400,
  '–': 556,
  '„': 333,
  '“': 333,
  '”': 333,
  '’': 222,
  '·': 278,
  '\u00a0': 278,
};
const WIDE = 1000;

function charWidth(char: string): number {
  const base = char.charCodeAt(0) < 0x7f ? char : (char.normalize('NFD')[0] ?? char);
  return ARIAL[base.charCodeAt(0) - 0x20] ?? OTHER[base] ?? WIDE;
}

/** A line's width in Arial, white space at its end left out. */
export function textWidth(text: string, px: number): number {
  let sum = 0;
  for (const char of text.trimEnd()) sum += charWidth(char);
  return (sum * px) / 1000;
}

/**
 * The start of a line that ends at white space or after a hyphen, below `room` characters; as
 * diagram-js reads a line, it ends at the first of two such places in a row as well.
 */
function upToBreak(line: string, room: number): string {
  const parts = line.split(/(\s|-|\u00ad)/);
  if (parts.length < 2) return '';
  const kept: string[] = [];
  let length = 0;
  for (const part of parts) {
    if (part === '') break;
    if (length + part.length >= room) {
      if (part === '-' || part === '\u00ad') kept.pop();
      break;
    }
    kept.push(part);
    length += part.length;
  }
  return kept.join('');
}

/** A text's lines at a width, as diagram-js's text layout wraps it, and whether it cut a word. */
export function wrapLabel(
  text: string,
  width: number,
  px: number,
): { lines: string[]; cut: boolean } {
  const lines: string[] = [];
  let cut = false;
  const open = text.split(/\u00ad?\r?\n/);
  for (let line = open.shift(); line !== undefined; line = open.shift()) {
    let fit = line;
    for (;;) {
      const w = textWidth(fit, px);
      if (w <= width || fit.length < 2) break;
      const room = Math.max((fit.length * width) / w, 1);
      const shorter = upToBreak(fit, room);
      if (shorter === '') cut = true;
      fit = shorter === '' ? fit.slice(0, Math.max(Math.round(room - 1), 1)) : shorter;
    }
    if (fit.length < line.length) open.unshift(line.slice(fit.length).trim());
    lines.push(fit);
  }
  return { lines, cut };
}

/** Whether a word is cut at a width, in Arial or a font running {@link SLACK} times as wide. */
const cuts = (text: string, width: number, px: number): boolean =>
  wrapLabel(text, width, px).cut || wrapLabel(text, width / SLACK, px).cut;

/** The smallest of the widths `from`, `from + step`, … up to {@link WORD_MAX_W} that cuts no word. */
function widthFor(text: string, from: number, step: number, inner: number): number {
  let width = from;
  while (width < WORD_MAX_W && cuts(text, width - inner, inner === 0 ? OUTSIDE : INSIDE))
    width += step;
  return width;
}

/** The box of a label beside a shape or a flow: as wide as its lines, wrapped at {@link WRAP_W}. */
export function textBox(text: string): { width: number; height: number } {
  const label = text.trim();
  const most = widthFor(label, WRAP_W, 6, 0);
  const { lines } = wrapLabel(label, most, OUTSIDE);
  // no wider than its lines need, as long as that wraps it the same way
  let width = Math.ceil(Math.max(6, ...lines.map((l) => textWidth(l, OUTSIDE))) * SLACK) + 2;
  while (
    width < most &&
    (cuts(label, width, OUTSIDE) || wrapLabel(label, width, OUTSIDE).lines.length > lines.length)
  ) {
    width += 2;
  }
  width = Math.min(width, most);
  const { length } = wrapLabel(label, width, OUTSIDE).lines;
  return { width, height: length * LABEL_LINE_H };
}

/** The width of an activity whose name is drawn inside it, at least `least`. */
export const activityWidth = (name: string, least: number): number =>
  widthFor(name, least, 10, ACTIVITY_PADDING);

/** The height of a pool or lane whose name runs up its head, at least `least`. */
export function headHeight(name: string, least: number): number {
  let height = least;
  while (height < WORD_MAX_W && cuts(name, height, INSIDE)) height += 10;
  return height;
}
