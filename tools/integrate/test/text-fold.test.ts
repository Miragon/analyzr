// The shared fold of the checks (src/fold.ts; round 5 of the review of M6 S6 step 4): what the
// excerpt, mask-token and contact-data checks, the scan's name check and the guards' file names
// compare. Proved over all of Unicode rather than chased one character at a time: for every code
// point the fold does not care how it is written (NFKC, upper or lower case) or which invisible
// character stands next to it, and it is a fold (folding again changes nothing). And it stays
// linear: no more than 30 marks in a row reach ICU's normalizer, which sorts a longer run in
// quadratic time.
import { describe, expect, it } from 'vitest';

import { folded, IGNORED, visible } from '../src/fold.ts';
import { foldedName } from '../src/guards.ts';

import { within } from './support.ts';

/** Every code point U+0000…U+10FFFF but the surrogates, as a string. */
function* codePoints(): Generator<[number, string]> {
  for (let cp = 0; cp <= 0x10ffff; cp++) {
    if (cp >= 0xd800 && cp <= 0xdfff) continue;
    yield [cp, String.fromCodePoint(cp)];
  }
}

/** One character of {@link IGNORED} alone. */
const IGNORABLE = new RegExp(`^${IGNORED.source}$`, 'u');

/** The code points the fold drops: Cf, Default_Ignorable_Code_Point and Me (over 4,000). */
const IGNORABLES: readonly string[] = [...codePoints()]
  .map(([, c]) => c)
  .filter((c) => IGNORABLE.test(c));

/** A word's first character after the fold: a letter or a digit. */
const WORDLIKE = /^[\p{L}\p{N}]/u;

const hex = (cp: number): string => `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;

describe('the fold over all of Unicode (round 5)', () => {
  it('folds every code point alike however it is written: NFKC, upper and lower case, and with any ignorable beside it', () => {
    const failures: string[] = [];
    let wordlike = 0;
    for (const [cp, c] of codePoints()) {
      const f = folded(c);
      if (WORDLIKE.test(f)) wordlike++;
      // (checked for every code point, not only those that fold to a letter or a digit)
      const same = (what: string, other: string) => {
        if (folded(other) !== f && failures.length < 20) failures.push(`${hex(cp)} ${what}`);
      };
      // (but the acute accent, read as the masker's apostrophe rather than NFKC's space and accent)
      if (cp !== 0xb4) same('NFKC', c.normalize('NFKC'));
      same('upper', c.toUpperCase());
      same('lower', c.toLowerCase());
      same('again', f);
      // an ignorable before and after it: each code point with one of them, in turn, so each of
      // the 4,000 ignorables stands beside some 260 code points (the fold drops them first, one
      // character at a time, so a pair holds for every pair once it holds for each side)
      const m = IGNORABLES[cp % IGNORABLES.length] ?? '';
      same('ignorable after', c + m);
      same('ignorable before', m + c);
      if (IGNORABLE.test(c) && f !== '' && failures.length < 20) failures.push(`${hex(cp)} kept`);
      // what a reader sees (the case kept) holds the same way
      const v = visible(c);
      for (const [what, other] of [
        ['visible NFKC', cp === 0xb4 ? c : c.normalize('NFKC')],
        ['visible again', v],
        ['visible ignorable', c + m],
      ] as const) {
        if (visible(other) !== v && failures.length < 20) failures.push(`${hex(cp)} ${what}`);
      }
    }
    expect(failures).toEqual([]);
    // the letters and digits the property is about: some 148,000 (Unicode 17)
    expect(wordlike).toBeGreaterThan(140_000);
    expect(IGNORABLES.length).toBeGreaterThan(4_000);
  }, 180_000);

  it('drops every ignorable beside a letter, a digit, an accent and the letters the review named', () => {
    const failures: string[] = [];
    for (const c of [
      'a',
      'Z',
      '7',
      'ß',
      'ẞ',
      'ſ',
      'Ｍ',
      '７',
      'İ',
      'ı',
      'Σ',
      'ς',
      'é',
      'e\u0301',
      '가',
    ]) {
      const f = folded(c);
      for (const m of IGNORABLES) {
        if ((folded(c + m) !== f || folded(m + c) !== f) && failures.length < 20) {
          failures.push(`${c} ${hex(m.codePointAt(0) ?? 0)}`);
        }
      }
    }
    expect(failures).toEqual([]);
  }, 60_000);

  it('folds ẞ, ß, SS and ss alike, compatibility forms as their letters, and the final sigma as σ', () => {
    for (const word of ['GROẞE', 'große', 'Große', 'GROSSE', 'grosse', 'GROßE', 'groẞe']) {
      expect(folded(word), word).toBe('grosse');
    }
    for (const word of ['Ｍｕｓｔｅｒｍａｎｎ', 'Muſtermann', 'MUSTERMANN', 'mustermann']) {
      expect(folded(word), word).toBe('mustermann');
    }
    expect(folded('［Person］ lager＠nordwind ０１７１ ﬁnden ²')).toBe(
      '[person] lager@nordwind 0171 finden 2',
    );
    // Kelvin, Ångström, the dotless i; a Greek word at its end and before an apostrophe
    expect(folded('K Å ı')).toBe('k å i');
    expect(folded('ΟΔΟΣ')).toBe('οδοσ');
    expect(folded("ΟΔΟΣ'Α")).toBe("οδοσ'α");
    // a case mapping that leaves a letter and its marks apart is composed again
    expect(folded('ΐ')).toBe(folded('ΐ'.toUpperCase()));
    // the masker's apostrophes stay inside the word, the acute accent as ’
    for (const word of ["O'Brien", 'O’Brien', 'Oʼbrien', 'O‘Brien', 'O`Brien', 'O´Brien']) {
      expect(visible(word), word).toMatch(/^O['’ʼ‘`][Bb]rien$/u);
    }
    expect(folded('geht´s')).toBe('geht’s');
    // the case stays in what a reader sees
    expect(visible('Ｍｕｓｔｅｒｍａｎｎ\u200b')).toBe('Mustermann');
    expect(visible('GROẞE')).toBe('GROẞE');
  });

  it('takes as non-starters every code point NFKC sorts among the marks', () => {
    // (the stream-safe runs: the marks and U+FF9E, U+FF9F; anything else starts with a starter)
    const RUN = /^[\p{M}\uFF9E\uFF9F]/u;
    const failures: string[] = [];
    for (const [cp, c] of codePoints()) {
      if (RUN.test(c)) continue;
      const d = c.normalize('NFKD');
      // U+0345 has the highest combining class: anything after it with a lower one moves
      if (`a\u0345${c}`.normalize('NFKD') !== `a\u0345${d}` && failures.length < 20) {
        failures.push(hex(cp));
      }
    }
    expect(failures).toEqual([]);
  }, 120_000);

  it('folds a mebibyte of marks in linear time, and leaves 30 marks in a row as they are', async () => {
    const alternating = `a${'\u0301\u0316'.repeat(500_000)}`;
    const descending = `a${'\u0301'.repeat(500_000)}${'\u0316'.repeat(500_000)}`;
    const halfwidth = `a${'\u0301\uff9e'.repeat(500_000)}`;
    for (const [what, text] of [
      ['alternating', alternating],
      ['descending', descending],
      ['halfwidth', halfwidth],
    ] as const) {
      // alone about 0.3 s each; a run sorted whole takes minutes
      const f = await within(5_000, () => folded(text), `folded ${what}`);
      // (only the letter and its first accent compose)
      expect(f.length).toBe(text.length - 1);
      await within(5_000, () => visible(text), `visible ${what}`);
      await within(5_000, () => foldedName(text), `foldedName ${what}`);
    }
    // 30 marks are sorted as Unicode sorts them, a 31st starts a run of its own
    const thirty = `a${'\u0301\u0316'.repeat(15)}`;
    expect(folded(thirty)).toBe(thirty.normalize('NFKC'));
    expect(folded(`${thirty}\u0301`)).toBe(`${thirty.normalize('NFKC')}\u0301`);
    expect(visible(`${thirty}\u0316`)).toBe(`${thirty.normalize('NFKC')}\u034f\u0316`);
  }, 120_000);
});
