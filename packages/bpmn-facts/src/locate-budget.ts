// What bpmn-moddle may spend locating the warnings of one document.
//
// moddle-xml gives every warning of saxen's and of its own element handlers
// a line and a column, and saxen finds them by matching every line break
// from the start of the document up to the warning (saxen 11.2.0,
// dist/index.js: `getParseContext`). One warning near the end of 5 MiB of
// line feeds costs 280 ms, near the end of 5 MiB without a line break 3 ms
// (Node 24). A document may give as many such warnings as fit into one
// budget of these scans ({@link locateAllowance}): its markup warnings are
// counted before parsing (markup-warnings.ts), its element warnings while
// parsing (moddle.ts).

const LF = 0x0a;

/** Characters scanned past without a line break that cost about as much as one line break. */
const CHARACTERS_PER_LINE_BREAK = 100;

/**
 * What locating one warning costs at most, in line breaks: every line break
 * of `text` as saxen matches them (`\r\n`, `\r`, `\n`), plus one per
 * {@link CHARACTERS_PER_LINE_BREAK} characters.
 */
export function locateCost(text: string): number {
  let breaks = 0;
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) breaks++;
  // `\r\n` is one line break, counted at its `\n`
  for (let i = text.indexOf('\r'); i >= 0; i = text.indexOf('\r', i + 1)) {
    if (text.charCodeAt(i + 1) !== LF) breaks++;
  }
  return breaks + Math.ceil(text.length / CHARACTERS_PER_LINE_BREAK);
}

/**
 * The line breaks bpmn-moddle may match to locate all warnings of one
 * document: 2^24, about 0.9 s at 53 ns per line break (Node 24).
 */
export const LOCATE_BUDGET = 2 ** 24;

/**
 * How many warnings bpmn-moddle may locate in `text`, markup and element
 * warnings together: 3 in 5 MiB of line feeds, about 300 in 5 MiB without a
 * line break, thousands in a model of a few hundred KiB.
 */
export function locateAllowance(text: string): number {
  return Math.floor(LOCATE_BUDGET / Math.max(1, locateCost(text)));
}
