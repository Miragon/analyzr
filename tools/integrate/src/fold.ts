/**
 * How the checks compare text (plugin 0.1.7, rounds 5 and 6 of the review of M6 S6 step 4): one
 * fold for every comparison of what an agent wrote with the prepared transcripts, the mask tokens
 * or the role file's names, and of a file name with the names the guards protect. Two strings a
 * reader reads as the same words fold alike, so no check can be passed by writing them in other
 * code points: invisible characters, compatibility forms (fullwidth letters and digits, `＠`,
 * `［`, the long s `ſ`, ligatures), case (`ẞ`, `ß`, `SS` and `ss` included) and the Latin
 * lookalikes no compatibility form covers (small capitals, negative circled letters and digits).
 * Every class is a rule of Unicode's own data, never a character the review happened to name.
 *
 * - {@link IGNORED}: what the fold drops (format characters, default-ignorable code points,
 *   enclosing marks, and since round 6 what the renderer drops: controls, U+FFFE, U+FFFF and lone
 *   surrogates). Some of them are drawn as a blank by some readers (a Hangul filler in a browser,
 *   a control as a box), so each is read **both ways**: as nothing and as a space
 *   ({@link foldings}, {@link visibles}; round 6, HF-SPACE and CTRL-RENDER).
 * - {@link visible}: drops {@link IGNORED} (or reads it as a space), reads the apostrophes NFKC
 *   would split into a space and an accent as `’` ({@link PRE}), then NFKC (Unicode's
 *   compatibility composition) and the {@link LOOKALIKES}. It keeps the case: the contact-data
 *   checks and the name matcher (whose name parts are matched with a capital) read it, each also
 *   in NFC (`visible(text, 'NFC')`, the reading before round 5, without the lookalikes), so NFKC
 *   never hides what they found before.
 * - {@link folded}: {@link visible}, then a full case fold (lower, upper and lower again, so `ẞ`
 *   and `ß` become `ss` as `SS` does, `ſ` and `K` (Kelvin) become `s` and `k`; the Greek final
 *   sigma `ς`, which `toLowerCase` writes by context, is `σ`), NFKC again (a case mapping can
 *   leave a letter and its marks apart, `ΐ` upper-cased) and the lookalikes again (a case mapping
 *   can make one, `Ʀ` lower-cased is the small capital `ʀ`).
 *
 * Linear in the text: dropping, mapping, case mapping and composing are, and so is normalizing
 * once no more than 30 non-starters (marks) stand in a row, which Unicode's Stream-Safe Text
 * Format (UAX #15) guarantees by a combining grapheme joiner (U+034F) before the 31st; ICU sorts a
 * longer run of marks in quadratic time. The joiners {@link folded} inserts are dropped again at
 * its end; {@link visible} keeps them, so a name matcher that normalizes its words again stays
 * linear (its name key drops marks, the joiner among them). Pure, no I/O, no imports: every script
 * that compares names (`guards.ts`) bundles it.
 */

/**
 * What the comparisons drop before anything else. Round 4 (EXC-VS): Unicode's format characters
 * (Cf: a zero-width space, a soft hyphen, bidi marks, an emoji's ZWJ and tags), its
 * default-ignorable code points (the variation selectors U+FE00–U+FE0F and U+E0100–U+E01EF, so the
 * U+FE0F of „❤️“; the combining grapheme joiner U+034F; the Hangul fillers U+115F, U+1160, U+3164,
 * U+FFA0) and the enclosing marks (Me: the keycap U+20E3 of „7\ufe0f\u20e3“, which reads as „7“). Round 6
 * (CTRL-RENDER): what the renderer drops from every label and documentation before it writes BPMN
 * (`spec/text.ts` `cleanLine`, `cleanBlock`): the controls that are no whitespace, the
 * noncharacters U+FFFE and U+FFFF and lone surrogates, so the checks read what the BPMN holds.
 * Each is read both as nothing and as a space ({@link foldings}).
 */
export const IGNORED =
  /[\p{Cf}\p{Default_Ignorable_Code_Point}\p{Me}\p{Cs}\ufffe\uffff]|[^\P{Cc}\s]/gu;

/** Whether a text holds a character of {@link IGNORED} (not global: no `lastIndex`). */
const HOLDS_IGNORED = new RegExp(IGNORED.source, 'u');

/** Whether `text` holds a character of {@link IGNORED}, so {@link foldings} reads it two ways. */
export const holdsIgnored = (text: string): boolean => HOLDS_IGNORED.test(text);

/**
 * The apostrophes NFKC would split into a space and an accent, which would split the word they
 * stand in: the code points UTS #39 (Unicode 16.0, `confusables.txt`) confuses with U+0027 and
 * whose NFKC is a space and marks, the acute accent U+00B4 („O´Brien“, „geht´s“, as the masker
 * reads it inside a word: `transcript/labels.ts` `WORD`, `nameKey`) and the Greek tonos, oxia,
 * koronis, psili and dasia. Read as U+2019 `’`, which the masker reads alike and NFKC keeps.
 */
export const PRE = /[\u00b4\u0384\u1fbd\u1fbf\u1ffd\u1ffe]/gu;

/** The capital Latin letters, in order. */
const LETTERS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
/** The numbers from `first` to `last` (by `step`), as digits. */
const numbers = (first: number, last: number, step = 1): string[] =>
  Array.from({ length: (last - first) / step + 1 }, (_, i) => String(first + i * step));

/**
 * Code points in a row that read as Latin capitals or numbers and have no compatibility form
 * (by their Unicode 16.0 names): `[first code point, what it and those after it read as]`.
 */
const RUNS: readonly (readonly [number, readonly string[]])[] = [
  [0x1f150, LETTERS], // NEGATIVE CIRCLED LATIN CAPITAL LETTER A … Z
  [0x1f170, LETTERS], // NEGATIVE SQUARED LATIN CAPITAL LETTER A … Z
  [0x1f1e6, LETTERS], // REGIONAL INDICATOR SYMBOL LETTER A … Z
  [0x24eb, numbers(11, 20)], // NEGATIVE CIRCLED NUMBER ELEVEN … TWENTY
  [0x24f5, numbers(1, 10)], // DOUBLE CIRCLED DIGIT ONE … NUMBER TEN
  [0x24ff, ['0']], // NEGATIVE CIRCLED DIGIT ZERO
  [0x2776, numbers(1, 10)], // DINGBAT NEGATIVE CIRCLED DIGIT ONE … NUMBER TEN
  [0x2780, numbers(1, 10)], // DINGBAT CIRCLED SANS-SERIF DIGIT ONE … NUMBER TEN
  [0x278a, numbers(1, 10)], // DINGBAT NEGATIVE CIRCLED SANS-SERIF DIGIT ONE … NUMBER TEN
  [0x3248, numbers(10, 80, 10)], // CIRCLED NUMBER TEN … EIGHTY ON BLACK SQUARE
  [0x1f10b, ['0', '0']], // DINGBAT (NEGATIVE) CIRCLED SANS-SERIF DIGIT ZERO
];

/**
 * Single code points and what they read as, each written as the code point and its reading
 * (`ᴀA`), by rule:
 * 1. every `LATIN LETTER SMALL CAPITAL <letter>` (and U+A7AE `LATIN CAPITAL LETTER SMALL CAPITAL
 *    I`) as the capital it shows, so a name in small capitals has its capital;
 * 2. every Latin letter UTS #39 (Unicode 16.0) confuses with one ASCII letter, and the dotless
 *    `ȷ` (`ɑ` `a`, `ɡ` `g`, `ǀ` `l`, `ꬽ` `o` …; `Ɩ` as `I`, which UTS #39 writes `l` like `I`);
 * 3. every Latin or modifier letter UTS #39 confuses with ASCII punctuation, as that punctuation:
 *    the apostrophes `ʼ`, `ʹ`, `ʻ`, `ˈ`, `ꞌ` … as `’` (a letter between two words joined them:
 *    „gehtʼs“), `ʺ` and `ˮ` as `"`, `ː` as `:`, `ǃ` as `!`;
 * 4. each case partner of those (`Ɡ` of `ɡ`, `Ɑ` of `ɑ`, `Ꞌ` of `ꞌ`), so the case fold never
 *    makes or breaks one (`text-fold.test.ts` checks the closure).
 * Letters of other scripts that look alike (a Cyrillic „а“) stay as they are (the documented
 * limit).
 */
const PAIRS: readonly string[] = [
  // 1. small capitals
  'ɢG ɪI ɴN ʀR ʏY ʙB ʜH ʟL ᴀA ᴄC ᴅD ᴇE ᴊJ ᴋK ᴍM ᴏO ᴘP ᴛT ᴜU ᴠV ᴡW ᴢZ ꜰF ꜱS ꞮI ꞯQ',
  // 2. letters
  'Ƅb ƅb ƍg ƔY ƖI ƜW ƦR ƲU ƼS ƽs ǀl ȷj ɑa ɡg ɣy ɩi ɯw ʋu ʝj ᴑo ᶃg ᶌy ẝf ỾY ỿy ⱭA ꞘF ꞙf ꞞU',
  'ꞟu ꞬG ꞲJ ꞳX ꞴB ꞵb ꬲe ꬵf ꬽo ꭇr ꭈr ꭎu ꭒu ꭓx ꭚy',
  // 3. punctuation
  'ǃ! ʹ’ ʺ" ʻ’ ʼ’ ʽ’ ʾ’ ˈ’ ˊ’ ˋ’ ː: ˮ" Ꞌ’ ꞌ’',
];

/** What each lookalike reads as ({@link RUNS}, {@link PAIRS}). */
export const LOOKALIKES: ReadonlyMap<string, string> = new Map([
  ...RUNS.flatMap(([first, reads]) =>
    reads.map((r, i): [string, string] => [String.fromCodePoint(first + i), r]),
  ),
  ...PAIRS.join(' ')
    .split(' ')
    .map((pair): [string, string] => {
      const [c = '', ...rest] = [...pair];
      return [c, rest.join('')];
    }),
]);

/** One lookalike of {@link LOOKALIKES}. */
const LOOKALIKE = new RegExp(`[${[...LOOKALIKES.keys()].join('')}]`, 'gu');

/**
 * A run of more than {@link MAX_NON_STARTERS} non-starters: the marks, and the two halfwidth
 * sound marks U+FF9E and U+FF9F that NFKC turns into the combining U+3099 and U+309A (no other
 * code point outside the marks decomposes to a non-starter; `text-fold.test.ts` checks it over
 * all of Unicode).
 */
const LONG_RUN = /[\p{M}ﾞﾟ]{31,}/gu;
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

/** How a reading takes the characters of {@link IGNORED}: dropped, or each as a space. */
export type Blank = '' | ' ';

/**
 * `text` as a reader sees it: {@link IGNORED} as `blank` (dropped by default), the apostrophes of
 * {@link PRE} as `’`, then NFKC and the {@link LOOKALIKES} (or NFC alone, `form`); the case is
 * kept. A run of more than 30 marks keeps the joiners that made it stream-safe (see the module
 * comment).
 */
export function visible(text: string, form: 'NFKC' | 'NFC' = 'NFKC', blank: Blank = ''): string {
  const normal = streamSafe(text.replace(IGNORED, blank).replace(PRE, '’')).normalize(form);
  return form === 'NFC' ? normal : normal.replace(LOOKALIKE, (c) => LOOKALIKES.get(c) ?? c);
}

/** The Greek final sigma, which `toLowerCase` writes for `Σ` at a word's end, by context. */
const FINAL_SIGMA = /ς/gu;

/**
 * `text` as the comparisons read it: {@link visible}, case-folded (`ẞ`, `ß`, `SS` and `ss` all
 * `ss`; `ς` as `σ`), NFKC and the lookalikes again, without the joiners {@link visible} kept.
 */
export function folded(text: string, blank: Blank = ''): string {
  return visible(text, 'NFKC', blank)
    .toLowerCase()
    .toUpperCase()
    .toLowerCase()
    .replace(FINAL_SIGMA, 'σ')
    .normalize('NFKC')
    .replace(LOOKALIKE, (c) => (LOOKALIKES.get(c) ?? c).toLowerCase())
    .replace(IGNORED, '');
}

/**
 * The ways the checks read `text` (round 6, HF-SPACE): {@link folded}, and when it holds a
 * character of {@link IGNORED}, also with each of them as a space. A reader sees one or the
 * other: a browser draws a Hangul filler as a blank (HarfBuzz hides every other default-ignorable
 * code point, but not U+115F, U+1160, U+3164, U+FFA0 and U+1BCA0–U+1BCA3, as Uniscribe draws
 * them), a terminal a control as nothing or as a box, the renderer drops the controls and writes
 * U+FEFF as a space. Words in place of spaces („Erika\u3164Mustermann“) are found in the second,
 * words split inside („Mus\u0007termann“) in the first. One or two strings.
 */
export function foldings(text: string): string[] {
  const joined = folded(text);
  if (!HOLDS_IGNORED.test(text)) return [joined];
  const spaced = folded(text, ' ');
  return spaced === joined ? [joined] : [joined, spaced];
}

/** {@link visible} both ways, as {@link foldings} reads {@link folded}: one or two strings. */
export function visibles(text: string, form: 'NFKC' | 'NFC' = 'NFKC'): string[] {
  const joined = visible(text, form);
  if (!HOLDS_IGNORED.test(text)) return [joined];
  const spaced = visible(text, form, ' ');
  return spaced === joined ? [joined] : [joined, spaced];
}

/**
 * Dashes between digit groups: Unicode's `Dash` property (the hyphens U+2010 and U+2011, the
 * figure, en and em dashes, the minus sign U+2212, U+FE58 …) and the other code points UTS #39
 * confuses with `-` that are no letters (U+02D7, U+06D4, U+2043, U+2796).
 */
export const DASHES = /[\p{Dash}\u02d7\u06d4\u2043\u2796]/gu;
/**
 * Slashes between digit groups: the code points UTS #39 confuses with `/` that are no letters
 * (the fraction and division slashes U+2044 and U+2215, the big solidus U+29F8 …).
 */
export const SLASHES = /[\u1735\u2041\u2044\u2215\u2571\u27cb\u29f8\u31d3\u{1d23a}]/gu;
/** Blanks between digit groups, in runs: any whitespace and the Braille blank U+2800. */
const BLANKS = /[\s\u2800]+/gu;

/**
 * The readings of `text` the contact-data checks look at (round 6, CONTACT-SEP): as written, as
 * a reader sees it ({@link visibles}, in NFC and in NFKC, so without invisible characters and in
 * their compatibility forms: „lager＠…“, „０１７１ …“), and each of those with the separators a
 * reader reads in a number as the shared check's ASCII ones: blanks as one space, slashes as `/`,
 * dashes as `-` („0171\u20111234567“) and, for an IBAN in groups, as a space. The shared check
 * (`@analyzr/contracts/personal-data`) is unchanged.
 */
export function contactReadings(text: string): Set<string> {
  const out = new Set<string>([text]);
  for (const form of ['NFC', 'NFKC'] as const) {
    for (const v of visibles(text, form)) {
      out.add(v);
      const spaced = v.replace(BLANKS, ' ').replace(SLASHES, '/');
      out.add(spaced.replace(DASHES, '-'));
      out.add(spaced.replace(DASHES, ' ').replace(BLANKS, ' '));
    }
  }
  return out;
}
