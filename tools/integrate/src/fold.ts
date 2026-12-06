/**
 * How the checks compare text (plugin 0.1.7, round 5 of the review of M6 S6 step 4): one fold for
 * every comparison of what an agent wrote with the prepared transcripts, the mask tokens or the
 * role file's names, and of a file name with the names the guards protect. Two strings a reader
 * reads as the same words fold alike, so no check can be passed by writing them in other code
 * points: invisible characters, compatibility forms (fullwidth letters and digits, `＠`, `［`,
 * the long s `ſ`, ligatures) and case, `ẞ`, `ß`, `SS` and `ss` included.
 *
 * - {@link visible}: drops {@link IGNORED}, reads the acute accent `´` as the apostrophe `’`
 *   ({@link ACUTE}), then NFKC (Unicode's compatibility composition). It keeps the case: the
 *   contact-data checks and the name matcher (whose name parts are matched with a capital) read
 *   it, each also in NFC (`visible(text, 'NFC')`, the reading before round 5), so NFKC never hides
 *   what they found before.
 * - {@link folded}: {@link visible}, then a full case fold (lower, upper and lower again, so `ẞ`
 *   and `ß` become `ss` as `SS` does, `ſ` and `K` (Kelvin) become `s` and `k`; the Greek final
 *   sigma `ς`, which `toLowerCase` writes by context, is `σ`), then NFKC again (a case mapping can
 *   leave a letter and its marks apart, `ΐ` upper-cased).
 *
 * Linear in the text: dropping, case mapping and composing are, and so is normalizing once no
 * more than 30 non-starters (marks) stand in a row, which Unicode's Stream-Safe Text Format (UAX
 * #15) guarantees by a combining grapheme joiner (U+034F) before the 31st; ICU sorts a longer run
 * of marks in quadratic time. The joiners {@link folded} inserts are dropped again at its end;
 * {@link visible} keeps them, so a name matcher that normalizes its words again stays linear (its
 * name key drops marks, the joiner among them). Pure, no I/O, no imports: every script that
 * compares names (`guards.ts`) bundles it.
 */

/**
 * What the comparisons drop before anything else (round 4, EXC-VS): Unicode's format characters
 * (Cf: a zero-width space, a soft hyphen, bidi marks, an emoji's ZWJ and tags), its
 * default-ignorable code points (the variation selectors U+FE00–U+FE0F and U+E0100–U+E01EF, so the
 * U+FE0F of „❤️“; the combining grapheme joiner U+034F; the Hangul fillers U+115F, U+1160, U+3164,
 * U+FFA0) and the enclosing marks (Me: the keycap U+20E3 of „7️⃣“, which reads as „7“).
 */
export const IGNORED = /[\p{Cf}\p{Default_Ignorable_Code_Point}\p{Me}]/gu;

/**
 * The acute accent U+00B4, which the masker reads as an apostrophe inside a word („O´Brien“,
 * „geht´s“; `transcript/labels.ts` `WORD`, `nameKey`): NFKC makes it a space and a combining
 * accent, which would split the word, so it is read as U+2019 `’`, which the masker reads alike
 * and NFKC keeps (the masker's other apostrophes have no compatibility form).
 */
const ACUTE = /\u00b4/gu;

/**
 * A run of more than {@link MAX_NON_STARTERS} non-starters: the marks, and the two halfwidth
 * sound marks U+FF9E and U+FF9F that NFKC turns into the combining U+3099 and U+309A (no other
 * code point outside the marks decomposes to a non-starter; `text-fold.test.ts` checks it over
 * all of Unicode).
 */
const LONG_RUN = /[\p{M}\uFF9E\uFF9F]{31,}/gu;
/** The most non-starters in a row the Stream-Safe Text Format allows (UAX #15). */
const MAX_NON_STARTERS = 30;
/** The combining grapheme joiner, a starter that marks nothing. */
const CGJ = '\u034f';

/** `text` in the Stream-Safe Text Format: a {@link CGJ} before every 31st non-starter in a row. */
function streamSafe(text: string): string {
  return text.replace(LONG_RUN, (run) => {
    const marks = [...run];
    let out = '';
    for (let i = 0; i < marks.length; i++) {
      if (i > 0 && i % MAX_NON_STARTERS === 0) out += CGJ;
      out += marks[i];
    }
    return out;
  });
}

/**
 * `text` as a reader sees it: without {@link IGNORED}, `´` as `’` ({@link ACUTE}), then NFKC (or
 * `form`); the case is kept. A run of more than 30 marks keeps the joiners that made it
 * stream-safe (see the module comment).
 */
export function visible(text: string, form: 'NFKC' | 'NFC' = 'NFKC'): string {
  return streamSafe(text.replace(IGNORED, '').replace(ACUTE, '\u2019')).normalize(form);
}

/** The Greek final sigma, which `toLowerCase` writes for `Σ` at a word's end, by context. */
const FINAL_SIGMA = /\u03c2/gu;

/**
 * `text` as the comparisons read it: {@link visible}, case-folded (`ẞ`, `ß`, `SS` and `ss` all
 * `ss`; `ς` as `σ`), NFKC again, without the joiners {@link visible} kept.
 */
export function folded(text: string): string {
  return visible(text)
    .toLowerCase()
    .toUpperCase()
    .toLowerCase()
    .replace(FINAL_SIGMA, '\u03c3')
    .normalize('NFKC')
    .replace(IGNORED, '');
}
