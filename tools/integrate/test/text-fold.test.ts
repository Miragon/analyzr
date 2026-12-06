// The fold of open text (src/fold.ts; rounds 5 and 6 of the review of M6 S6 step 4): what the
// prepared transcripts' side of the excerpt check, the scan's name check, the guide's notes and
// the guards' file names compare (since round 7 the agent's interview texts are written in the
// closed alphabet instead, alphabet.test.ts). Proved over all of Unicode rather than chased one
// character at a time: for every code point the fold does not care how it is written (NFKC, upper
// or lower case) or which invisible character stands next to it, and it is a fold (folding again
// changes nothing); every character it drops is read both as nothing and as a space; the Latin
// lookalikes read as their letters, closed under case; and a number's separators a reader reads
// are read as the shared check's in the notes, and written as `-` or refused in the agent's texts.
// And it stays linear: no more than 30 marks in a row reach ICU's normalizer, which sorts a longer
// run in quadratic time.
import { personalDataWarnings } from '@analyzr/contracts/personal-data';
import { describe, expect, it } from 'vitest';

import { closedText } from '../src/alphabet.ts';
import {
  contactReadings,
  DASHES,
  folded,
  holdsIgnored,
  IGNORED,
  LOOKALIKES,
  PRE,
  SLASHES,
  visible,
  visibles,
} from '../src/fold.ts';
import { foldedName } from '../src/guards.ts';
import { compared, contactDataIn, wordsOf } from '../src/interview/leaks.ts';

import { within } from './support.ts';

/** Every code point U+0000…U+10FFFF but the surrogates, as a string. */
function* codePoints(): Generator<[number, string]> {
  for (let cp = 0; cp <= 0x10ffff; cp++) {
    if (cp >= 0xd800 && cp <= 0xdfff) continue;
    yield [cp, String.fromCodePoint(cp)];
  }
}

/** One character of {@link IGNORED} alone. */
const IGNORABLE = new RegExp(`^(?:${IGNORED.source})$`, 'u');
/** One character of {@link PRE} alone: read as `’` before NFKC, which would split it. */
const PRE_ONE = new RegExp(`^${PRE.source}$`, 'u');

/**
 * The code points the fold drops: Cf, Default_Ignorable_Code_Point and Me, and since round 6 the
 * controls that are no whitespace, U+FFFE and U+FFFF (over 4,000; lone surrogates aside).
 */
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
      // (but the acute accent and the Greek apostrophes, read as the masker's apostrophe rather
      // than NFKC's space and accent)
      const pre = PRE_ONE.test(c);
      if (!pre) same('NFKC', c.normalize('NFKC'));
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
        ['visible NFKC', pre ? c : c.normalize('NFKC')],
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
    // (round 6: the controls and the two noncharacters among them)
    expect(IGNORABLES).toEqual(expect.arrayContaining(['\u0007', '\u0085', '\ufffe', '\uffff']));
    expect(IGNORABLES).not.toEqual(expect.arrayContaining(['\t']));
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

describe('the fold over all of Unicode (round 6): both ways, lookalikes, separators', () => {
  /** The lone surrogates, each a string of its own (a YAML escape can write one). */
  const LONE = Array.from({ length: 0x800 }, (_, i) => String.fromCharCode(0xd800 + i));

  it('reads every character it drops both as nothing and as a space (HF-SPACE, CTRL-RENDER)', () => {
    const failures: string[] = [];
    for (const d of [...IGNORABLES, ...LONE]) {
      const text = `Wir${d}prüfen`;
      for (const [what, got, want] of [
        ['folded', [folded(text), folded(text, ' ')], ['wirprüfen', 'wir prüfen']],
        ['holdsIgnored', holdsIgnored(text), true],
        ['visibles', visibles(text), ['Wirprüfen', 'Wir prüfen']],
        ['visibles NFC', visibles(text, 'NFC'), ['Wirprüfen', 'Wir prüfen']],
      ] as const) {
        if (JSON.stringify(got) !== JSON.stringify(want) && failures.length < 20) {
          failures.push(`${hex(d.codePointAt(0) ?? 0)} ${what}`);
        }
      }
    }
    expect(failures).toEqual([]);
    // a text without any is read one way
    expect(holdsIgnored('Wir prüfen')).toBe(false);
    expect(visibles('Wir prüfen')).toEqual(['Wir prüfen']);
    // the fillers HarfBuzz draws as blanks (it hides every other default-ignorable code point),
    // as the transcripts' side of the excerpt check compares them (round 7: plain folded too)
    for (const d of ['\u115f', '\u1160', '\u3164', '\uffa0', '\u{1bca0}', '\u{1bca3}']) {
      expect(
        [compared(`ERIKA${d}MÜLLER`), compared(`ERIKA${d}MÜLLER`, ' ')],
        hex(d.codePointAt(0) ?? 0),
      ).toEqual(['erikamuller', 'erika muller']);
    }
  });

  it('reads the Latin lookalikes as the letters, digits and punctuation they show, closed under case (LATIN-LOOKALIKE)', () => {
    const failures: string[] = [];
    const ascii = (x: string) => (x.codePointAt(0) ?? 0) < 0x80;
    for (const [k, v] of LOOKALIKES) {
      if ([...k].length !== 1 || k.normalize('NFKC') !== k) failures.push(`${k} key`);
      if (!/^(?:[A-Za-z]|\d{1,2}|[’":!])$/u.test(v)) failures.push(`${k} value`);
      if (visible(k) !== v) failures.push(`${k} visible`);
      if (folded(k) !== v.toLowerCase()) failures.push(`${k} folded`);
      for (const x of [k.toUpperCase(), k.toLowerCase()]) {
        if ([...x].length === 1 && !ascii(x) && folded(x) !== folded(k)) {
          failures.push(`${k} case ${x}`);
        }
      }
    }
    expect(failures).toEqual([]);
    // 26 small capitals, 78 negative circled and squared capitals and regional indicators, 61
    // digits and numbers, 44 letters and 14 punctuation letters (with their case partners)
    expect(LOOKALIKES.size).toBe(223);
    // the review's: small capitals write any German text, negative squared and circled capitals
    // names, ɡ ȷ ɑ, the modifier apostrophes join no words, dingbat digits make a number
    expect(folded('ᴡɪʀ ᴘʀüꜰᴇɴ ᴅɪᴇ ᴡᴀʀᴇ ᴅɪʀᴇᴋᴛ ᴀɴ ᴅᴇʀ ʀᴀᴍᴘᴇ')).toBe(
      'wir prüfen die ware direkt an der rampe',
    );
    expect(visible('ᴍᴜꜱᴛᴇʀᴍᴀɴɴ Mᴜꜱᴛᴇʀᴍᴀɴɴ 🅼🆄🆂🆃🅴🆁🅼🅰🅽🅽 🅜🅤🅢🅣🅔🅡🅜🅐🅝🅝')).toBe(
      'MUSTERMANN MUSTERMANN MUSTERMANN MUSTERMANN',
    );
    expect(folded('ɡ ȷ ɑ Ɡ Ɑ Ɪ ꞯ')).toBe('g j a g a i q');
    for (const a of ["'", '’', '´', 'ʼ', 'ʹ', 'ꞌ', 'ˈ', 'ʻ', 'Ꞌ', '΄', '᾿']) {
      expect(wordsOf(`geht${a}s`), a).toEqual(['geht', 's']);
    }
    expect(visible('⓿❶❼❶ ❶❷❸❹❺❻❼ ⓫ ➓ ㉈ 🄌')).toBe('0171 1234567 11 10 10 0');
    // what a reader sees in NFC stays as written (the reading before round 5)
    expect(visible('ᴍᴜꜱᴛᴇʀᴍᴀɴɴ', 'NFC')).toBe('ᴍᴜꜱᴛᴇʀᴍᴀɴɴ');
  });

  it('reads the dashes, slashes and blanks a reader reads in a number as the shared check’s in the notes, and writes them as `-` or refuses them in the agent’s texts, over all of Unicode (CONTACT-SEP)', () => {
    const DASH = new RegExp(`^${DASHES.source}$`, 'u');
    const SLASH = new RegExp(`^${SLASHES.source}$`, 'u');
    /** Whether the guide's notes check finds a phone number in `text` (`notes.ts`). */
    const inNotes = (text: string) =>
      [...contactReadings(text)].some((r) =>
        personalDataWarnings(r).some((w) => w.kind === 'phone'),
      );
    /** Whether the agent's `text` is refused, or written with a phone number the check finds. */
    const inAgentText = (text: string) => {
      const closed = closedText(text);
      return closed.text === null || contactDataIn(closed.text).includes('phone');
    };
    const failures: string[] = [];
    const counts = { dash: 0, slash: 0, blank: 0, written: 0 };
    for (const [cp, c] of codePoints()) {
      let text: string | null = null;
      if (DASH.test(c)) {
        counts.dash++;
        text = `Ruf an: 0171${c}1234567.`;
      } else if (SLASH.test(c)) {
        counts.slash++;
        text = `Ruf an: 089${c}12345678.`;
      } else if (/^[\s\u2800]$/u.test(c) || IGNORABLE.test(c)) {
        counts.blank++;
        text = `Ruf an: 0171${c}123${c}4567.`;
      }
      if (text === null) continue;
      if (closedText(text).text !== null) counts.written++;
      if ((!inNotes(text) || !inAgentText(text)) && failures.length < 20) failures.push(hex(cp));
    }
    expect(failures).toEqual([]);
    expect(counts.dash).toBeGreaterThan(25);
    expect(counts.slash).toBe(9);
    expect(counts.blank).toBeGreaterThan(4_000);
    // written: the ASCII ones, the en and em dash, the four hyphens of the write map, the space
    // separators (as spaces); everything else is refused
    expect(counts.written).toBeLessThan(40);
    // the review's: U+2011 (some models write it in numbers), the minus sign, the division slash,
    // the Braille blank; an IBAN in groups of a dash or a blank
    for (const text of [
      'Die Spedition ist unter 0171\u20111234567 erreichbar.',
      'Die Spedition ist unter 0171\u22121234567 erreichbar.',
      'Die Spedition ist unter 089\u221512345678 erreichbar.',
      'Die Spedition ist unter 0171\u2800123\u28004567 erreichbar.',
      'Ruf an: ⓿❶❼❶ ❶❷❸❹❺❻❼',
    ]) {
      expect(inNotes(text), text).toBe(true);
    }
    for (const sep of ['-', '\u2011', '\u2800', '\u3164']) {
      const iban = `Zahlung an DE89${sep}3704${sep}0044${sep}0532${sep}0130${sep}00.`;
      expect(
        [...contactReadings(iban)].some((r) =>
          personalDataWarnings(r).some((w) => w.kind === 'iban'),
        ),
        JSON.stringify(sep),
      ).toBe(true);
    }
    // no number stays no number
    for (const text of [
      'Die Lieferung 2026–2027 kommt.',
      'Seite 12 – 14 und Regal 3\u22154',
      'Die Spedition schickt ein Lieferavis.',
    ]) {
      expect(inNotes(text), text).toBe(false);
    }
    expect(contactReadings('abc')).toEqual(new Set(['abc']));
  });
});
