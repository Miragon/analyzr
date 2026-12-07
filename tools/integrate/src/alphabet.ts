/**
 * The closed alphabet of what an agent writes from interviews (plugin 0.1.7, round 7 of the review
 * of M6 S6 step 4). Six rounds chased one class of Unicode evasions at a time (invisible
 * characters, compatibility forms, small capitals, `ı` with a combining dot, digraph letters,
 * overlays, the renderer's cleaning and cut); a fold over an open alphabet cannot win against an
 * agent that obfuscates on purpose. So every text an agent writes for the interviewee's sheet, the
 * answers CSV, an as-told BPMN or a spec bundled beside prepared transcripts is
 *
 * 1. written as `map(NFC(text))` ({@link closedText}: NFC, then the {@link WRITE_MAP}), and
 * 2. refused unless every character of that is one of the closed list below (code `character`,
 *    with the position and the code point, never the text around it).
 *
 * The checks read exactly that written text, so what a reader sees and what the checks compare
 * are the same characters, all of them ones whose reading is plain. The comparison then needs
 * only a plain fold ({@link plainFold}): case, the diacritics of these letters, `ß` and the
 * spellings `ae`, `oe`, `ue`. The prepared transcripts keep any script (only agent text is
 * closed); their side is folded the same way, after `fold.ts` (`../interview/leaks.ts`).
 *
 * Pure, no imports, linear in the text: one pass for a second mark in a row (so NFC never sorts a
 * long run of marks, which ICU does in quadratic time), NFC, the map, one search for the first
 * character outside the list.
 */

/**
 * The letters with diacritics, after NFC (the precomposed forms; a decomposed `a` + U+0308 is
 * composed first). Latin-1 Supplement (U+00C0–U+00FF) and Latin Extended-A (U+0100–U+017F): every
 * letter there whose canonical decomposition is one ASCII letter and one mark, so it folds to the
 * letter it is read as, plus `ß` and `ẞ` (folded to `ss`) and the four stroke letters below. Left
 * out, each because a reader takes it for another letter or a pair while it has no decomposition
 * to fold by:
 * - `Æ æ` (U+00C6, U+00E6) and `Œ œ` (U+0152, U+0153): the pairs `ae`, `oe` written as one letter;
 * - `Ĳ ĳ` (U+0132, U+0133): the pair `ij`; `ŉ` (U+0149): the pair `’n`;
 * - `Ð ð` (U+00D0, U+00F0): `Ð` is drawn as `Đ`, `ð` read as `d` or `o`;
 * - `Ø ø` (U+00D8, U+00F8): read as `o`, and the twin of `o` with an overlay U+0338;
 * - `Þ þ` (U+00DE, U+00FE): read as `p` or `b`;
 * - `ı` (U+0131): read as `i`, and with a combining dot it is drawn as `i` (R6-DOTLESS-I);
 * - `ĸ` (U+0138): read as `k` (or Greek `κ`); `ſ` (U+017F): read as `s` or `f`;
 * - `Ŀ ŀ` (U+013F, U+0140): `l` with a middle dot, read as `l·` or `ll`;
 * - `Ŋ ŋ` (U+014A, U+014B): read as `n` or the pair `ng`.
 * Kept although they have no decomposition: `Đ đ`, `Ħ ħ`, `Ł ł`, `Ŧ ŧ` (Croatian, Maltese, Polish,
 * Sámi names and places), read as `d`, `h`, `l`, `t` and folded so ({@link plainFold}).
 * The multiplication and division signs U+00D7, U+00F7 in the range are no letters (left out).
 */
export const LETTERS =
  // Latin-1 Supplement: À–Å, Ç–Ï, Ñ–Ö, Ù–Ý, ß, à–å, ç–ï, ñ–ö, ù–ý, ÿ
  'ÀÁÂÃÄÅÇÈÉÊËÌÍÎÏÑÒÓÔÕÖÙÚÛÜÝßàáâãäåçèéêëìíîïñòóôõöùúûüýÿ' +
  // Latin Extended-A: Ā–İ (without ı), Ĵ–ķ, Ĺ–ľ, Ł–ň, Ō–ő, Ŕ–ž (without ſ), Đ đ Ħ ħ Ł ł Ŧ ŧ among them
  'ĀāĂăĄąĆćĈĉĊċČčĎďĐđĒēĔĕĖėĘęĚěĜĝĞğĠġĢģĤĥĦħĨĩĪīĬĭĮįİ' +
  'ĴĵĶķĹĺĻļĽľŁłŃńŅņŇňŌōŎŏŐőŔŕŖŗŘřŚśŜŝŞşŠšŢţŤťŦŧŨũŪūŬŭŮůŰűŲųŴŵŶŷŸŹźŻżŽž' +
  // the capital sharp s (U+1E9E), which German capitals write for ß
  'ẞ';

/**
 * The typographic punctuation beyond ASCII that people and models write in German texts, each
 * kept for its use: the German quotes `„ “` and `‚ ‘` with `”` and the apostrophe `’` (models
 * write `geht’s`); the guillemets `« » ‹ ›` (Swiss and Austrian quotes); the en and em dash
 * `– —` (ranges and asides; a dash between digits is read as a separator by the contact-data
 * check); the ellipsis `…`; the middle dot `·` (lists and „Mitarbeiter·innen“; a separator between
 * digits, as a dash); `°` (temperatures in storage), `€` (amounts) and `§` (legal references).
 * Not kept: the multiplication sign (write `x`), superscript digits (write `m2`), `µ` and every
 * other symbol.
 */
export const PUNCTUATION = '„“”‚‘’«»‹›–—…·°€§';

/**
 * The write map, applied after NFC and before the check, so that harmless variants are written
 * plainly instead of refused, and part of what is written: every space separator (`\p{Zs}`: the
 * no-break space U+00A0, the narrow no-break space U+202F, the thin, figure and punctuation spaces
 * U+2000–U+200A, the ideographic space U+3000 …) as U+0020, and the hyphens U+2010, U+2011, the
 * figure dash U+2012 and the minus sign U+2212 as `-` (the en and em dash stay as they are).
 * Nothing else.
 */
export const WRITE_MAP: readonly (readonly [RegExp, string])[] = [
  [/\p{Zs}/gu, ' '],
  [/[‐‑‒−]/gu, '-'],
];

/** A character outside the list on one line: not ASCII printable (U+0020–U+007E), no listed letter or mark. */
const OUTSIDE_LINE = new RegExp(`[^\\x20-\\x7e${LETTERS}${PUNCTUATION}]`, 'u');
/** The same where a field takes line breaks: U+000A only. */
const OUTSIDE_BLOCK = new RegExp(`[^\\n\\x20-\\x7e${LETTERS}${PUNCTUATION}]`, 'u');

/** A mark that follows a mark: no listed letter is one letter and two marks. */
const SECOND_MARK = /\p{M}(?=\p{M})/u;

/** Where a text left the list: the 1-based character (code point) and the code point there. */
export interface Outside {
  /** The character's position in the written text (`map(NFC(text))`), counted in code points from 1. */
  position: number;
  /** `U+XXXX` (a lone surrogate as its code unit). */
  codePoint: string;
}

/** A text as written ({@link closedText}), or where it left the list. */
export type Closed = { text: string; outside: null } | { text: null; outside: Outside };

/** `U+XXXX` of a code point. */
export const codePointName = (cp: number): string =>
  `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;

/** {@link WRITE_MAP} applied to `text`. */
export function writeMapped(text: string): string {
  let out = text;
  for (const [from, to] of WRITE_MAP) out = out.replace(from, to);
  return out;
}

/** The first character of `text` outside the list, or `null` (`lineBreaks`: U+000A allowed). */
function outsideOf(text: string, lineBreaks: boolean): Outside | null {
  const m = (lineBreaks ? OUTSIDE_BLOCK : OUTSIDE_LINE).exec(text);
  if (m === null) return null;
  return {
    position: [...text.slice(0, m.index)].length + 1,
    codePoint: codePointName(text.codePointAt(m.index) ?? 0),
  };
}

/**
 * `text` as written, `map(NFC(text))`, when every character of it is in the closed list (ASCII
 * printable, {@link LETTERS}, {@link PUNCTUATION}, and U+000A where `lineBreaks`); else the first
 * character outside it. A second mark in a row is refused before NFC sees it: no listed letter
 * has two marks, so such a text never passes, and NFC sorts a long run of marks in quadratic time.
 * The position is counted in the NFC of the text up to that mark.
 */
export function closedText(raw: string, lineBreaks = false): Closed {
  const second = SECOND_MARK.exec(raw);
  // (the text up to and with the first of the two marks; the second is the one refused)
  const head = second === null ? raw : raw.slice(0, second.index + second[0].length);
  const text = writeMapped(head.normalize('NFC'));
  const outside = outsideOf(text, lineBreaks);
  if (outside !== null) return { text: null, outside };
  if (second !== null) {
    const at = second.index + second[0].length;
    return {
      text: null,
      outside: {
        position: [...text].length + 1,
        codePoint: codePointName(raw.codePointAt(at) ?? 0),
      },
    };
  }
  return { text, outside: null };
}

/** Whether `text` is written as it stands: every character in the closed list. */
export const isClosed = (text: string, lineBreaks = false): boolean =>
  outsideOf(text, lineBreaks) === null;

/**
 * The one message of the code `character` (English, for the agent): where, which code point and
 * what is allowed, never the text around it.
 */
export function characterMessage(outside: Outside, lineBreaks = false): string {
  return `${outside.codePoint} at character ${outside.position} is not written: write only letters of the Latin alphabet (with umlauts and common accents), digits, spaces and ordinary punctuation (also „ “ ‚ ‘ ’ « » – — … · ° € §)${lineBreaks ? '' : ', on one line'}`;
}

/**
 * What the plain fold writes for a letter that has no decomposition to fold by, after lower case:
 * the four kept stroke letters, `ß`, and the letters the list leaves out, which a prepared
 * transcript may hold (a name or place an agent writes with the letter a reader reads instead:
 * `ø` as `o` or `oe`, `æ` as `ae`, `þ` as `th`).
 */
const LETTER_FOLD: Readonly<Record<string, string>> = {
  ß: 'ss',
  đ: 'd',
  ħ: 'h',
  ł: 'l',
  ŧ: 't',
  æ: 'ae',
  œ: 'oe',
  ĳ: 'ij',
  ŉ: 'n',
  ð: 'd',
  ø: 'o',
  þ: 'th',
  ı: 'i',
  ĸ: 'k',
  ſ: 's',
  ŀ: 'l',
  ŋ: 'n',
};

/** A non-ASCII character as the plain fold writes it: its letter without marks. */
function plainCharacter(c: string): string {
  const mapped = LETTER_FOLD[c];
  if (mapped !== undefined) return mapped;
  // (one code point at a time: its canonical decomposition without its marks; a mark alone is
  // nothing, so the order of marks never matters and nothing is sorted)
  return c.normalize('NFD').replace(/\p{M}/gu, '');
}

/** A character beyond ASCII. */
const NON_ASCII = /[^\p{ASCII}]/gu;
/**
 * The spellings of the umlauts, read as their vowel, and `aa` as `a` (after
 * {@link plainCharacter}; round 9 of the review of M6 S6 step 4, RING-A-FOLD: Nordic `å` is also
 * written `aa`, „Aangstrom“ for „Ångström“).
 */
const SPELLED = /aa|ae|oe|ue/g;

/**
 * The comparison fold of the checks: lower case, every letter without its diacritics (`é` as `e`,
 * `ä` as `a`, `Ł` as `l`, `ẞ` and `ß` as `ss`), and the spellings `ae`, `oe`, `ue` as `a`, `o`,
 * `u`, so „Müller“, „Mueller“, „Muller“ and „MÜLLER“ fold alike. Any text (a transcript keeps any
 * script): a letter of another script keeps its own letters without marks. Linear: lower case, one
 * code point at a time, one pass for the spellings.
 */
export function plainFold(text: string): string {
  return unaccented(text).replace(SPELLED, (m) => m.charAt(0));
}

/**
 * {@link plainFold} without its last pass (the spellings `ae`, `oe`, `ue`): lower case and every
 * letter without its diacritics, one code point at a time, so the text's pieces fold alike one
 * after the other (`transcript/names.ts` walks a name's letters across the runs of a text and
 * drops an `e` after `a`, `o` or `u` itself).
 */
export function unaccented(text: string): string {
  return text.toLowerCase().replace(NON_ASCII, plainCharacter);
}
