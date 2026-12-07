/**
 * What may not leave the workspace in a text the agent wrote from interviews (M6 S6 step 4, D7
 * and D8; plugin 0.1.7): the contact data the shared check finds (e-mail addresses, phone
 * numbers, IBANs; `@analyzr/contracts/personal-data`), the mask tokens of the prepared
 * transcripts (`[Person]`, `[Telefon]`, `[Lagerleitung]` …: a token in a text means a masked
 * passage was copied), and verbatim excerpts: a run of {@link EXCERPT_WORDS} or more words that
 * also stands in a prepared transcript, compared after one fold of both sides ({@link compared})
 * and dropping punctuation ("transcripts and excerpts never enter analyzr", M6 §5).
 *
 * Round 7: the agent's texts reach these checks as written, in the closed alphabet
 * (`../alphabet.ts`: the facts file and the bundle refuse anything else as `character` and pass
 * `map(NFC(text))`, the renderer's output for a draft), so they are read as written (and, round
 * 8, joined). The prepared transcripts keep any script: their side still reads through
 * `../fold.ts` (invisible characters dropped and, in a segment that holds one, also read as a
 * space; NFKC; a full case fold; the Latin lookalikes), and both sides then take the plain fold
 * (`plainFold`: no diacritics, `ß` as `ss`, `ae`, `oe`, `ue` as their vowel). A word starts with
 * a letter or a digit.
 * A transcript is read as one stream of words: its segments that were not omitted, in order, so a
 * run reaches across the pieces of a long turn, the paragraphs of minutes and the turns of a
 * conversation, and only an omitted segment breaks it (round 3, EXC-SEG); a run is found in the
 * segment where it starts. Square brackets are punctuation like any other: only a segment's own
 * mask tokens (the fixed ones and those its transcript lists) are dropped, so a passage in
 * brackets is compared on both sides (a consultant's remark „[Anm.: …]“ in minutes, a copy written
 * as „[…]“). On the agent's side a text is checked on its own and, where a script writes texts
 * next to each other (the lines of the interviewee's sheet, a draft's names in a row), also as it
 * reads there ({@link CheckedStream}). Round 9 of the review of step 4: the excerpt check compares
 * letter-and-digit streams ({@link ExcerptCheck}: every character that is no letter or digit
 * dropped, so how the agent splits, joins or punctuates words never hides a run), which replaces
 * round 8's joined readings; the mask tokens are compared by their letters and digits alone
 * (`[Per-son]`, `[E Mail]`, `\[Person\]`), and the contact data by closed readings of the
 * separators people type ({@link contactReadings}).
 * Pure, no I/O; a problem names the text's path and, for an excerpt of a source the file cites,
 * the segment (`src-…#T<n>`), never the words.
 */
import { personalDataWarnings } from '@analyzr/contracts/personal-data';

import { plainFold, unaccented } from '../alphabet.ts';
import { folded, holdsIgnored, type Blank } from '../fold.ts';
import { TOKENS } from '../transcript/format.ts';

import { Ints, SEPARATOR, SuffixAutomaton } from './automaton.ts';

import type { PreparedSource } from './sources.ts';

/** The shortest run of words that is an excerpt (owner decision of 2026-12-06). */
export const EXCERPT_WORDS = 8;

/** A text to check: where it stands (a YAML path) and the text. */
export interface CheckedText {
  path: string;
  text: string;
}

/**
 * Texts as a script writes them next to each other, read as one (SHEET-JOIN): the pieces in
 * order, the agent's texts with their path and the fixed words between them (`path` `null`: a
 * step's number, the „an“ of a handover). A run may reach from one piece into the next and is
 * found under the first text of the agent's it touches; a run of fixed words alone is none.
 */
export type CheckedStream = readonly { path: string | null; text: string }[];

/** A leak found: the text's path, the code and an English message (no value of the text). */
export interface LeakProblem {
  path: string;
  code: 'contact-data' | 'mask-token' | 'excerpt';
  message: string;
}

/**
 * A word: a letter or a digit, then letters, marks and digits; a mark that follows no letter or
 * digit is no word of its own (a stray selector or accent never splits a run of the agent's).
 */
const WORD = /[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu;

/** A bracketed run of a segment that may be one of its mask tokens (`[E-Mail]`, `[Lagerleitung]`), bounded. */
const BRACKETED = /\[[^[\]\n]{0,120}\]/gu;

/**
 * The fold of every comparison (round 7): `../fold.ts` `folded` (for a transcript: invisible
 * characters dropped or, with `blank` `' '`, read as a space; NFKC, a full case fold and the Latin
 * lookalikes; for the agent's closed text no more than lower case), then the plain fold of
 * `../alphabet.ts` (diacritics, `ß`, the spellings `ae`, `oe`, `ue`). Both sides alike.
 */
export const compared = (text: string, blank: Blank = ''): string => plainFold(folded(text, blank));

/** A mask token as the checks compare it: folded, the blanks inside its brackets trimmed and collapsed. */
const tokenKey = (bracketed: string): string =>
  `[${bracketed.slice(1, -1).replace(/\s+/gu, ' ').trim()}]`;

/**
 * A bracketed run of the agent's text as it is compared with the mask tokens (round 8,
 * R7-SPLIT-WORDS): its letters and digits alone, folded, so `[Per-son]`, `[E Mail]`, `[EMail]`,
 * `[E·Mail]`, `[ Person ]` and `[Person\]` (the sheet shows `\[Person\]`) are the tokens they
 * show. Only the agent's side: a segment drops exactly its own tokens ({@link segmentWordsOf}).
 */
const looseKey = (bracketed: string): string => bracketed.replace(/[^\p{L}\p{N}]/gu, '');

/** The fixed mask tokens, folded. */
const FIXED_TOKENS: readonly string[] = Object.values(TOKENS).map((t) => tokenKey(compared(t)));

/**
 * The words of a text the agent wrote, for the excerpt check: brackets are punctuation (a mask
 * token in it is refused as `mask-token` on its own). One reading: the text is written as it
 * stands (round 7).
 */
export function wordsOf(text: string): string[] {
  return compared(text).match(WORD) ?? [];
}

/**
 * The words of a segment of a prepared transcript: without its mask tokens (`tokens`, folded:
 * the fixed ones and those of its transcript), so a run reaches across a masked passage; any
 * other bracketed text is words like the rest. A token is taken out where the segment writes it
 * in square brackets, as `prep` writes it, and only then folded: a passage NFKC would put into
 * square brackets (`［Person］` said or typed in fullwidth) stays words of the segment, never
 * dropped from the comparison (round 5). `blank`: the characters `../fold.ts` drops as nothing or
 * as a space (round 6).
 */
export function segmentWordsOf(
  text: string,
  tokens: ReadonlySet<string>,
  blank: Blank = '',
): string[] {
  return compared(withoutTokens(text, tokens), blank).match(WORD) ?? [];
}

/** A segment's text with its own mask tokens as a space ({@link segmentWordsOf}). */
const withoutTokens = (text: string, tokens: ReadonlySet<string>): string =>
  text.replace(BRACKETED, (m) => (tokens.has(tokenKey(compared(m))) ? ' ' : m));

/**
 * The phone-number candidates of the shared check, `PHONE_CANDIDATE` of
 * `@analyzr/contracts/personal-data` (not exported there; `interview-sources.test.ts` pins the
 * copy to the original): a run of digit groups with single separators, not inside a word or a
 * number.
 */
const PHONE_CANDIDATE =
  /(?<![\p{L}\p{N}_@.,+\-/])(?:\+ ?)?\(?\d(?:\d|[(/-](?=[\d( ])|\) ?(?=[\d(])| [/–-] (?=\d)| (?=[\d(]))*\d(?![\p{L}\p{N}_])/gu;

/** The shared check's leading date (`01-10-2026`), copied as {@link PHONE_CANDIDATE} is. */
const LEADING_DATE = /^\(?\d{1,2}[-/]\d{1,2}[-/]\d{2,4}(?!\d)/;

/**
 * The shared check's phone number (`isPhone` of `@analyzr/contracts/personal-data`, copied as
 * {@link PHONE_CANDIDATE} is; the test pins the copy): `+` and 8 to 15 digits, `00` and a country
 * code with 8 to 15 more, or a national `0` and an area code (`01` only as 015 to 017) with 9 to 14
 * digits in all; no leading date, no bare run of fewer than 11 digits. The gate calls it without
 * the shared check's label context (round 8, R7-CONTACT-ASCII): digits right after an id's label
 * („Lieferant“, „Materialwirtschaft“, „Kontakt-ID“) are a phone number here too.
 */
function isPhone(candidate: string): boolean {
  if (LEADING_DATE.test(candidate)) return false;
  const digits = candidate.replace(/\D/g, '');
  if (candidate.startsWith('+')) return digits.length >= 8 && digits.length <= 15;
  // A bare run of digits is a phone number from 11 digits on only: SAP and
  // other document numbers have 10, padded with zeros („0090001234“).
  if (/^\d+$/.test(candidate) && digits.length < 11) return false;
  if (/^\(?00/.test(candidate)) {
    return digits[2] !== '0' && digits.length - 2 >= 8 && digits.length - 2 <= 15;
  }
  if (/^\(?0/.test(candidate)) {
    // After the national 0, `01` starts only the mobile numbers 015–017.
    if (digits[1] === '1' && !['5', '6', '7'].includes(digits[2] ?? '')) return false;
    return digits[1] !== '0' && digits.length >= 9 && digits.length <= 14;
  }
  return false;
}

/** The digits of one group of a candidate. */
const DIGIT_GROUP = /\d+/gu;
/** The fewest digits a phone number has (`+` and 8 digits, {@link isPhone}): shorter sub-runs are skipped. */
const MIN_PHONE_DIGITS = 8;
/** The most digits a phone number has (`00`, a country code and 15 digits, {@link isPhone}). */
const MAX_PHONE_DIGITS = 17;

/**
 * Whether the first digits of a sub-run (`a`, `b`, `c`; `''` past its end) can start a phone
 * number of {@link isPhone} without a `+`: a national `0` and no `0` after it (`00` and no third
 * `0`), `01` only as 015 to 017. Lets the gate skip the sub-runs that cannot be one.
 */
function phoneStart(a: string, b: string, c: string): boolean {
  if (a !== '0') return false;
  if (b === '0') return c !== '0';
  return b !== '1' || c === '' || c === '5' || c === '6' || c === '7';
}

/**
 * Whether `text` holds a phone number (round 8, R7-CONTACT-ASCII and R7-CONTACT-TIME): every
 * candidate of the shared check ({@link PHONE_CANDIDATE}) is checked on its own, without the label
 * before it ({@link isPhone}), and so is every sub-run of its digit groups that starts and ends at
 * a group (round 7, R6-PHONE-ADJACENT: „Rückruf 2026 0171 1234567“, „Tor 12 089 12345678 Rampe 4“).
 * A sub-run from a later group takes a `(` before it; one that cannot start a number
 * ({@link phoneStart}) is skipped, and one ends after at most {@link MAX_PHONE_DIGITS} digits, so
 * each group starts at most a bounded number of short checks: linear, with a small constant.
 * `claimed`: the characters the shared check's matches hold (an IBAN's groups are no phone number).
 */
function phoneIn(text: string, claimed: Uint8Array): boolean {
  for (const m of text.matchAll(PHONE_CANDIDATE)) {
    const free = (from: number, to: number): boolean =>
      !claimed.subarray(m.index + from, m.index + to).includes(1);
    if (free(0, m[0].length) && isPhone(m[0])) return true;
    const groups = [...m[0].matchAll(DIGIT_GROUP)].map((g) => ({ start: g.index, digits: g[0] }));
    if (groups.length < 2) continue;
    for (let i = 0; i < groups.length; i++) {
      const first = groups[i] as { start: number; digits: string };
      // (the candidate's own start, with its `+` or `(`; a later group with a `(` before it)
      const from =
        i === 0 ? 0 : m[0].charAt(first.start - 1) === '(' ? first.start - 1 : first.start;
      const plus = i === 0 && m[0].startsWith('+');
      let head = '';
      for (let j = i; j < groups.length && head.length < 3; j++) head += groups[j]?.digits ?? '';
      if (!plus && !phoneStart(head.charAt(0), head.charAt(1), head.charAt(2))) continue;
      let digits = 0;
      for (let j = i; j < groups.length; j++) {
        const last = groups[j] as { start: number; digits: string };
        digits += last.digits.length;
        if (digits > MAX_PHONE_DIGITS) break;
        if (digits < MIN_PHONE_DIGITS || (i === 0 && j === groups.length - 1)) continue;
        const to = last.start + last.digits.length;
        if (free(from, to) && isPhone(m[0].slice(from, to))) return true;
      }
    }
  }
  return false;
}

/**
 * Separators people type between or before a number's digit groups that the shared check does not
 * read (round 8, R7-CONTACT-ASCII): `.`, `_`, apostrophes, `:`, `,`, `;` and square or curly
 * brackets („0171_1234567“, „0171,1234567“, „Tel.0171 1234567“, „[0171] 1234567“).
 */
const TYPED = `._'’‘\`:,;[\\]{}`;
/** A run of {@link TYPED} between two digits. */
const TYPED_BETWEEN = new RegExp(`(?<=\\d)[${TYPED}]+(?=\\d)`, 'gu');
/**
 * A run of {@link TYPED} before or after a digit (not between two). Linear: a run is tried from
 * its first character only (the look-behind), or right after a digit.
 */
const TYPED_NEAR = new RegExp(`(?<![${TYPED}])[${TYPED}]+(?=\\d)|(?<=\\d)[${TYPED}]+`, 'gu');

/** What people wrap a disguised `at` or `dot` in (round 9, R7-CONTACT-ASCII): brackets, quotes, dashes, underscores. */
const OPEN = `[([{<"'„“‚‘«_\\-]`;
const CLOSE = `[)\\]}>"'“”‘’»_\\-]`;
/** A disguised `@`: wrapped `at`, `ät` or `@` („(at)“, „<at>“, „[ät]“, „-at-“, „_at_“, „(@)“), or a bare ` at `, ` ät `. */
const DISGUISED_AT = new RegExp(` ?${OPEN} ?(?:at|ät|@) ?${CLOSE} ?| (?:at|ät) `, 'giu');
/** A disguised `.`: wrapped `dot`, `punkt` or `.` („(dot)“, „[punkt]“, „(.)“, „-dot-“), or a bare ` dot `. */
const DISGUISED_DOT = new RegExp(` ?${OPEN} ?(?:dot|punkt|\\.) ?${CLOSE} ?| dot `, 'giu');

/**
 * An e-mail address as people disguise it (round 8, R7-CONTACT-ASCII; round 9, F): `@` and `.`
 * wrapped in brackets, angle brackets, quotes, dashes or underscores ({@link DISGUISED_AT},
 * {@link DISGUISED_DOT}), ` at `, ` ät `, ` dot ` and, between two letters, ` punkt ` for them, and
 * the blanks around `@` and around a dot between letters or digits dropped
 * („paula.krause(at)nordwind.example“, „paula.krause <at> nordwind (.) example“,
 * „paula.krause-at-nordwind.example“, „paula punkt krause [ät] nordwind punkt example“,
 * „paula.krause @ nordwind.example“, „paula.krause@nordwind .example“).
 */
function emailReading(spaced: string): string {
  return spaced
    .replace(DISGUISED_AT, '@')
    .replace(DISGUISED_DOT, '.')
    .replace(/(?<=\p{L}) punkt (?=\p{L})/giu, '.')
    .replace(/ ?@ ?/gu, '@')
    .replace(/(?<=[\p{L}\p{N}]) ?\. ?(?=[\p{L}\p{N}])/gu, '.');
}

/** A run between two digits that holds no letter, digit or `+` (blanks included: „0171 / 1234567“). */
const BETWEEN_DIGITS = /(?<=\d)[^\p{L}\p{N}+]+(?=\d)/gu;

/**
 * The readings of a text in the closed alphabet the contact-data checks look at, each with the
 * kinds it is read for: as written; its blanks (a space, a line break of a documentation) as one
 * space; its en and em dash as `-`; every dash, slash and middle dot as a space (round 6,
 * CONTACT-SEP; round 7, R6-SLASH-SPACING: „089 /12345678“, „0171·1234567“); round 8
 * (R7-CONTACT-ASCII): the separators of {@link TYPED} between two digits as `-` and next to one
 * as a space (a date „27.10.2026“ keeps the shared check's leading date), the same with every
 * separator as a space for an IBAN only („DE89.3704.0044.0532.0130.00“), and the disguised e-mail
 * address of {@link emailReading} for an e-mail address only; round 9 (F): every run between two
 * digits that holds no letter, digit or `+`, blanks included, as `-` for a phone number („0171 /
 * 1234567“, „0171 _ 1234567“, „(0171) 1234567“) and as a space for an IBAN („DE89 / 3704 …“).
 * The shared check takes single spaces, `-` and `/` between digits and ` – ` between groups only.
 * Each distinct reading is checked once (R7-CONTACT-TIME).
 */
export function contactReadings(
  text: string,
): { text: string; kinds: 'all' | 'phone' | 'iban' | 'email' }[] {
  const spaced = text.replace(/\s+/gu, ' ');
  const collapse = (t: string): string => t.replace(/ {2,}/gu, ' ');
  const out = new Map<string, 'all' | 'phone' | 'iban' | 'email'>();
  const add = (t: string, kinds: 'all' | 'phone' | 'iban' | 'email') => {
    const known = out.get(t);
    if (known === undefined || kinds === 'all') out.set(t, kinds);
  };
  for (const t of [
    text,
    spaced,
    spaced.replace(/[–—]/gu, '-'),
    collapse(spaced.replace(/[-–—/·]/gu, ' ')),
    collapse(spaced.replace(TYPED_BETWEEN, '-').replace(TYPED_NEAR, ' ')),
  ]) {
    add(t, 'all');
  }
  add(spaced.replace(BETWEEN_DIGITS, '-'), 'phone');
  add(collapse(spaced.replace(TYPED_NEAR, ' ').replace(/[-–—/·]/gu, ' ')), 'iban');
  add(collapse(spaced.replace(BETWEEN_DIGITS, ' ')), 'iban');
  add(emailReading(spaced), 'email');
  return [...out].map(([t, kinds]) => ({ text: t, kinds }));
}

/**
 * The contact data in `text` by kind (`email`, `phone`, `iban`), none when it holds none: the
 * shared check over each of {@link contactReadings} (the kinds each is read for), and in each a
 * phone number of {@link phoneIn}, without the label context. `text` is written in the closed
 * alphabet (round 7): no invisible character, compatibility form or other separator hides a number
 * there.
 */
export function contactDataIn(text: string): string[] {
  const kinds = new Set<string>();
  for (const reading of contactReadings(text)) {
    const found = personalDataWarnings(reading.text);
    for (const w of found) {
      if (reading.kinds === 'all' || reading.kinds === w.kind) kinds.add(w.kind);
    }
    if ((reading.kinds !== 'all' && reading.kinds !== 'phone') || kinds.has('phone')) continue;
    const claimed = new Uint8Array(reading.text.length);
    for (const w of found) claimed.fill(1, w.start, w.end);
    if (phoneIn(reading.text, claimed)) kinds.add('phone');
  }
  return [...kinds].sort();
}

/** The mask tokens to look for: the fixed ones and those of `sources`, folded. */
export function maskTokens(sources: Iterable<Pick<PreparedSource, 'tokens'>>): Set<string> {
  const out = new Set<string>(FIXED_TOKENS);
  for (const s of sources) for (const t of s.tokens) out.add(tokenKey(compared(t)));
  return out;
}

/** A bracketed run of the agent's text, any length (linear: no bracket inside it). */
const BRACKETS = /\[[^[\]]*\]/gu;

/** The {@link looseKey}s of a set of mask tokens, computed once per set. */
const LOOSE = new WeakMap<ReadonlySet<string>, ReadonlySet<string>>();

/**
 * Whether `text` holds one of `tokens` ({@link maskTokens}): a bracketed run whose folded letters
 * and digits are a token's ({@link looseKey}; R6-TOKEN-SPACES „[ Person ]“, round 8 „[Per-son]“,
 * „[E Mail]“, „\[Person\]“).
 */
export function holdsMaskToken(text: string, tokens: ReadonlySet<string>): boolean {
  const f = compared(text);
  if (!f.includes('[')) return false;
  let loose = LOOSE.get(tokens);
  if (loose === undefined) {
    loose = new Set([...tokens].map(looseKey));
    LOOSE.set(tokens, loose);
  }
  for (const m of f.matchAll(BRACKETS)) if (loose.has(looseKey(m[0]))) return true;
  return false;
}

/**
 * Whether `text` holds one of `tokens` written exactly as a mask token: a bracketed run whose
 * folded content, its blanks trimmed, is a token's (round 9, CONVERTER-SKIP: the source code of a
 * converter, where `row['Person']` is code, no token; {@link holdsMaskToken} reads the agent's
 * prose more loosely).
 */
export function holdsExactMaskToken(text: string, tokens: ReadonlySet<string>): boolean {
  const f = compared(text);
  if (!f.includes('[')) return false;
  for (const m of f.matchAll(BRACKETS)) if (tokens.has(tokenKey(m[0]))) return true;
  return false;
}

/** The source id of a segment `src-…#T<n>` as {@link ExcerptCheck.found} holds it. */
export const sourceOf = (segment: string): string => segment.slice(0, segment.indexOf('#'));

const NONE: ReadonlySet<string> = new Set();

/**
 * The fewest characters a run's stream holds after the fold ({@link streamChars}, without its
 * first character) for the run to be compared: one per word. Eight words of single letters or
 * digits („a b c d e f g h“, „1 2 3 4 5 6 7 8“) fold to fewer and would match any agent's text that
 * writes those characters in a row across other words; a run of {@link EXCERPT_WORDS} words of
 * speech holds some 30.
 */
export const MIN_EXCERPT_CHARS = EXCERPT_WORDS;

/** Folded characters, remembered (bounded). */
const FOLDED_CHARS = new Map<string, string>();

/**
 * The characters one code point of a folded text adds to a stream (round 9): none for anything
 * that is no letter or digit (a mark, a blank, punctuation, a bracket); else its letters without
 * diacritics, lower-case (`../alphabet.ts` `unaccented`: `ä` as `a`, `ß` as `ss`, `ł` as `l`),
 * without `e`. Context-free, one code point at a time, so it folds a stream piece by piece as it
 * folds the whole: dropping every `e` makes `ä`, `ae` and `a` (`ö`, `oe`, `o`; `ü`, `ue`, `u`)
 * alike without reading two characters together. {@link Stream} then writes a character equal to
 * the one before once (`ss` and `ß` as `s`, `aa` and `å` as `a`).
 */
function streamChars(c: string): string {
  const code = c.charCodeAt(0);
  if (code < 0x80) {
    return (code >= 0x61 && code <= 0x7a && code !== 0x65) || (code >= 0x30 && code <= 0x39)
      ? c
      : '';
  }
  let out = FOLDED_CHARS.get(c);
  if (out === undefined) {
    out = /^[\p{L}\p{N}]$/u.test(c) ? unaccented(c).replace(/[^\p{L}\p{N}]|e/gu, '') : '';
    if (FOLDED_CHARS.size >= 1 << 16) FOLDED_CHARS.clear();
    FOLDED_CHARS.set(c, out);
  }
  return out;
}

/**
 * A letter-and-digit stream as it is written (round 9): {@link streamChars} of each code point, a
 * code point equal to the one before written once. Folding a text this way, every substring of the
 * text folds to a substring of the fold (the fold of a piece stands in the fold of any text that
 * holds the piece, whatever stands before or after it: a dropped character drops alone, and a
 * repeated one merges with its equal only), so no prefix the agent writes can shift or hide a
 * match.
 */
class Stream {
  private last = -1;
  /** The characters written. */
  length = 0;

  private readonly write: (c: number) => void;

  constructor(write: (c: number) => void) {
    this.write = write;
  }

  /** Writes the stream of `text` (a folded text or a part of one). */
  add(text: string): void {
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      if (code < 0x80) {
        // (ASCII, most of a text: a letter but `e`, or a digit)
        if (code === 0x65 || !((code >= 0x61 && code <= 0x7a) || (code >= 0x30 && code <= 0x39))) {
          continue;
        }
        this.put(code);
        continue;
      }
      const point = text.codePointAt(i) as number;
      if (point > 0xffff) i++;
      const chars = streamChars(String.fromCodePoint(point));
      for (let k = 0; k < chars.length; k++) this.put(chars.charCodeAt(k));
    }
  }

  private put(code: number): void {
    if (code === this.last) return;
    this.last = code;
    this.length++;
    this.write(code);
  }

  /** Starts a new stream: nothing merges across. */
  break(): void {
    this.last = -1;
  }
}

/**
 * The excerpt check over a set of texts (round 9 of the review of step 4: letter-and-digit
 * streams). Each text is folded to its stream ({@link Stream}; after `../fold.ts` `folded`, as
 * before), and so is each {@link CheckedStream}, read as one; a suffix automaton over all of them,
 * a separator between two, is built once (`automaton.ts`). Every prepared transcript is then fed in
 * by {@link visit} (one at a time, so a workspace of many transcripts is never held at once) and
 * read as one stream of its segments that were not omitted, word by word: a run of
 * {@link EXCERPT_WORDS} consecutive words is a hit when an agent's stream holds the run's stream
 * without its first character (the first letter of the first word may differ: a „Und“ the agent
 * starts with a „und“, a word it inflects at the front), and that holds at least
 * {@link MIN_EXCERPT_CHARS} characters. How the agent splits, joins, hyphenates or punctuates the
 * words never hides a run („Zweier-teams“, „25.000“ and „25000“, „Wa-\nre“, a run copied across
 * two fields), and the readings of round 8 are gone. {@link found} keeps, per text, the segment
 * where a run it shares starts: one of a source the text cites (`cites`, e.g. the file's sources
 * or a draft's `from`) when it shares a run with such a source, else the first (P3b). A run of a
 * {@link CheckedStream} is found under the first text of the agent's it touches; one of fixed
 * words alone is none. The sources some text cites are visited first; {@link visit} refuses one
 * after any other.
 *
 * Linear, memory bounded by the agent's streams: the automaton has at most twice as many states as
 * the streams have characters, and a transcript's stream is walked once (matching statistics: the
 * longest suffix read so far that an agent's stream holds, shortened along suffix links, each of
 * which lowers the state's depth in the link tree while a character raises it by one at most). A
 * hit enters the states below the run's state in the link tree once per visit of a cited source
 * and once for all other sources (a state entered is skipped with its subtree), and each state it
 * enters names the text of its end position: so every text that holds the run is found, however
 * many (40,000 texts of one run), and a source no text cites never enters a state twice.
 */
export class ExcerptCheck {
  /** Text path → `src-…#T<n>`. */
  readonly found = new Map<string, string>();
  /** Text path → the source ids it cites. */
  private readonly cited = new Map<string, ReadonlySet<string>>();
  /** The source ids some text cites. */
  private readonly citedIds = new Set<string>();
  /** The texts whose found segment is of a source they cite. */
  private readonly settled = new Set<string>();
  private uncitedVisited = false;
  /** The texts' paths, by their index in {@link owners}. */
  private readonly paths: string[] = [];
  private readonly sam: SuffixAutomaton | null;
  /** Per position of the automaton's string: the index of its text's path, −1 for fixed words and separators. */
  private readonly owners: Int32Array;
  /** Per position: the first position at or after it with a text's path. */
  private readonly owned: Int32Array;
  private readonly covered: Int32Array;
  private readonly stack: Int32Array;
  private epoch = 1;

  constructor(
    texts: readonly CheckedText[],
    cites: (path: string) => ReadonlySet<string> = () => NONE,
    streams: readonly CheckedStream[] = [],
  ) {
    const index = new Map<string, number>();
    const pathIndex = (path: string): number => {
      let i = index.get(path);
      if (i === undefined) {
        i = this.paths.length;
        this.paths.push(path);
        index.set(path, i);
        const ids = cites(path);
        this.cited.set(path, ids);
        for (const id of ids) this.citedIds.add(id);
      }
      return i;
    };
    const chars = new Ints(1024);
    const owners = new Ints(1024);
    let owner = -1;
    const stream = new Stream((c) => {
      chars.push(c);
      owners.push(owner);
    });
    const separate = () => {
      if (chars.size > 0 && chars.data[chars.size - 1] !== SEPARATOR) {
        chars.push(SEPARATOR);
        owners.push(-1);
      }
      stream.break();
    };
    for (const t of texts) {
      owner = pathIndex(t.path);
      stream.add(folded(t.text));
      separate();
    }
    for (const pieces of streams) {
      for (const piece of pieces) {
        owner = piece.path === null ? -1 : pathIndex(piece.path);
        stream.add(folded(piece.text));
      }
      separate();
    }
    const n = chars.size;
    this.owners = owners.data.subarray(0, n);
    this.owned = new Int32Array(n + 1);
    this.owned[n] = n;
    for (let q = n - 1; q >= 0; q--) {
      this.owned[q] = (this.owners[q] as number) >= 0 ? q : (this.owned[q + 1] as number);
    }
    if (n < MIN_EXCERPT_CHARS) {
      this.sam = null;
      this.covered = new Int32Array(0);
      this.stack = new Int32Array(0);
      return;
    }
    const sam = new SuffixAutomaton(n);
    for (let q = 0; q < n; q++) sam.append(chars.data[q] as number);
    sam.seal();
    this.sam = sam;
    this.covered = new Int32Array(sam.states);
    this.stack = new Int32Array(sam.states);
  }

  /**
   * Compares the texts with `source`: its segments that were not omitted, in order, as one
   * stream of words (an omitted segment breaks it), each run found in the segment where it starts.
   * A transcript that holds a character `../fold.ts` drops is read both ways, as nothing and as
   * a space (round 6; `prep` drops only the format characters): its words, and so its runs, differ.
   *
   * @throws {Error} for a source some text cites after a source no text cites
   */
  visit(source: PreparedSource): void {
    const cited = this.citedIds.has(source.sourceId);
    if (cited && this.uncitedVisited) {
      throw new Error('ExcerptCheck: visit the sources the texts cite before any other');
    }
    if (!cited) this.uncitedVisited = true;
    if (this.sam === null || this.done(cited)) return;
    // (a cited source enters each state once; all other sources share one epoch)
    if (cited) this.epoch++;
    else if (this.epoch > 0) this.epoch = -1;
    const tokens = maskTokens([source]);
    let twoWays = false;
    for (const s of source.segments.values()) {
      if (!s.omitted && holdsIgnored(s.text)) twoWays = true;
    }
    for (const blank of twoWays ? (['', ' '] as const) : ([''] as const)) {
      if (this.walk(this.sam, source, tokens, cited, blank)) return;
    }
  }

  /** Whether no visit can change {@link found} any more. */
  private done(cited: boolean): boolean {
    return (
      this.settled.size === this.paths.length || (!cited && this.found.size === this.paths.length)
    );
  }

  /** One reading of {@link visit}; `true` once nothing is left to find. */
  private walk(
    sam: SuffixAutomaton,
    source: PreparedSource,
    tokens: ReadonlySet<string>,
    cited: boolean,
    blank: Blank,
  ): boolean {
    // the matching statistics: the state and length of the longest suffix an agent's stream holds
    let state = 0;
    let length = 0;
    const stream = new Stream((c) => {
      let to = sam.next(state, c);
      while (to === -1 && state !== 0) {
        state = sam.link(state);
        length = sam.len(state);
        to = sam.next(state, c);
      }
      if (to === -1) {
        state = 0;
        length = 0;
      } else {
        state = to;
        length++;
      }
    });
    // the last words: where each starts in the stream, and its segment
    const starts = new Int32Array(EXCERPT_WORDS);
    const at: string[] = new Array<string>(EXCERPT_WORDS).fill('');
    let words = 0;
    for (const segment of source.segments.values()) {
      if (segment.omitted) {
        state = 0;
        length = 0;
        words = 0;
        stream.break();
        continue;
      }
      for (const m of folded(withoutTokens(segment.text, tokens), blank).matchAll(WORD)) {
        const slot = words % EXCERPT_WORDS;
        starts[slot] = stream.length;
        at[slot] = segment.id;
        words++;
        stream.add(m[0]);
        if (words < EXCERPT_WORDS) continue;
        // the run of the last words, without its first character
        const first = words % EXCERPT_WORDS;
        const key = stream.length - (starts[first] as number) - 1;
        if (key < MIN_EXCERPT_CHARS || length < key) continue;
        while (sam.len(sam.link(state)) >= key) state = sam.link(state);
        length = key;
        this.hit(sam, state, key, `${source.sourceId}#${at[first] as string}`, cited, source);
        if (this.done(cited)) return true;
      }
    }
    return false;
  }

  /** Names the texts that hold the run of `state` (its stream `key` characters long). */
  private hit(
    sam: SuffixAutomaton,
    state: number,
    key: number,
    at: string,
    cited: boolean,
    source: PreparedSource,
  ): void {
    sam.endsOf(state, this.covered, this.epoch, this.stack, (end) => {
      const q = this.owned[end - key + 1] as number;
      if (q > end) return;
      const path = this.paths[this.owners[q] as number] as string;
      if (this.settled.has(path)) return;
      if (cited && this.cited.get(path)?.has(source.sourceId) === true) {
        this.found.set(path, at);
        this.settled.add(path);
        return;
      }
      if (!this.found.has(path)) this.found.set(path, at);
    });
  }
}

/**
 * The message of an excerpt of `segment` (`src-…#T<n>`): the segment only when `cited` holds its
 * source, since naming a segment of a transcript the file does not cite would point the agent at
 * a transcript it may not read (and confirm what its words share with it).
 */
export function excerptMessage(segment: string, cited: ReadonlySet<string>): string {
  const where = cited.has(sourceOf(segment))
    ? segment
    : 'a prepared transcript this file does not cite';
  return `repeats ${EXCERPT_WORDS} or more words of ${where} word for word: summarise it in your own words`;
}

/**
 * The contact data, mask tokens and excerpts of `texts` (the excerpts as {@link ExcerptCheck}
 * found them, after it saw the transcripts): one problem per text and code. `cited` holds the
 * source ids the file cites ({@link excerptMessage}). Round 9 (C, CONTACT-ACROSS-PIECES): each of
 * `streams` is also read as written in a row (its pieces joined by a space) for contact data and
 * mask tokens that no piece holds alone, a problem under its first text of the agent's („0171“ in
 * one field, „1234567“ in the next).
 */
export function leakProblems(
  texts: readonly CheckedText[],
  tokens: ReadonlySet<string>,
  excerpts: ExcerptCheck,
  cited: ReadonlySet<string>,
  streams: readonly CheckedStream[] = [],
): LeakProblem[] {
  const out: LeakProblem[] = [];
  const seen = new Set<string>();
  const push = (p: LeakProblem): void => {
    const key = `${p.path}\u0000${p.code}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(p);
  };
  for (const t of texts) {
    const kinds = contactDataIn(t.text);
    if (kinds.length > 0) {
      push({
        path: t.path,
        code: 'contact-data',
        message: `holds contact data (${kinds.join(', ')}): leave it out`,
      });
    }
    if (holdsMaskToken(t.text, tokens)) {
      push({
        path: t.path,
        code: 'mask-token',
        message:
          'holds a mask token of the prepared transcripts ([Person], [Telefon], a role in brackets …): say it as a role, or leave it out',
      });
    }
    const segment = excerpts.found.get(t.path);
    if (segment !== undefined) {
      push({ path: t.path, code: 'excerpt', message: excerptMessage(segment, cited) });
    }
  }
  for (const pieces of streams) {
    const owner = pieces.find((p) => p.path !== null)?.path;
    if (owner === undefined || owner === null) continue;
    // (only what no piece holds alone: that one is named on its own)
    const joined = pieces.map((p) => p.text).join(' ');
    const kinds = contactDataIn(joined);
    if (kinds.length > 0 && !pieces.some((p) => contactDataIn(p.text).length > 0)) {
      push({
        path: owner,
        code: 'contact-data',
        message: `holds contact data (${kinds.join(', ')}) together with the texts written after it: leave it out`,
      });
    }
    if (holdsMaskToken(joined, tokens) && !pieces.some((p) => holdsMaskToken(p.text, tokens))) {
      push({
        path: owner,
        code: 'mask-token',
        message:
          'holds a mask token of the prepared transcripts together with the texts written after it ([Person], [Telefon], a role in brackets …): say it as a role, or leave it out',
      });
    }
  }
  return out;
}
