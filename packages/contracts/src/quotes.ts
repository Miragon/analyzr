/**
 * German quotation marks inside a quoted text. Zod-free: the web's bundle
 * reads it through `open-question-labels.ts`.
 */

/** A pair of double marks, German (`„…“`) or closed the English way (`„…”`, `“…”`). */
const INNER_PAIR = /[„“]([^„“”]*)[“”]/g;

/**
 * The text as it stands between `„` and `“`: its own German quotation marks
 * turn single (`‚…‘`), so the outer quote ends only where the text ends.
 * Everything else stays, also straight quotes and a lone `”`.
 */
export function innerQuotesDe(text: string): string {
  return text.replace(INNER_PAIR, '‚$1‘').replaceAll('„', '‚').replaceAll('“', '‘');
}
