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
 * next to each other (the lines of the interviewee's sheet), also as it reads there
 * ({@link CheckedStream}). Round 8: both sides are also read with the words a reader reads
 * across a mark joined ({@link joined}: „Zweier-teams“, „Wa-re“, „25.000“), the mask tokens are
 * compared by their letters and digits alone (`[Per-son]`, `[E Mail]`, `\[Person\]`), and the
 * contact data by closed readings of the separators people type ({@link contactReadings}).
 * Pure, no I/O; a problem names the text's path and, for an excerpt of a source the file cites,
 * the segment (`src-…#T<n>`), never the words.
 */
import { personalDataWarnings } from '@analyzr/contracts/personal-data';

import { plainFold } from '../alphabet.ts';
import { folded, holdsIgnored, type Blank } from '../fold.ts';
import { TOKENS } from '../transcript/format.ts';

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

/**
 * Where a reader reads one word across a mark (round 8, R7-SPLIT-WORDS), in a folded text: a run of
 * characters that are no letter, mark, digit or blank between two letters or digits („Zweier-teams“,
 * „Zweier·teams“, „Zweier_teams“, „Zweier'teams“, „Zweier.teams“, „Wa-re“, „25.000“, „1,5“), a
 * hyphen and a line break between them („Wa-\nre“ in a documentation), and a space between digits
 * before a group of three („25 000“). Linear: each starts right after a letter or digit and reads
 * the run after it once.
 */
const JOIN =
  /(?<=[\p{L}\p{M}\p{N}])(?:[^\p{L}\p{M}\p{N}\s]+|-[^\S\n]*\n\s*)(?=[\p{L}\p{N}])|(?<=\p{N}) (?=\p{N}{3}(?!\p{N}))/gu;

/**
 * A folded text with the words a reader reads across a mark joined ({@link JOIN}): the second
 * reading of both sides of the excerpt check, beside the text as written, so a copy that splits a
 * word („Zweier-teams“ for „Zweierteams“, „Wa-re“, „25000“ for „25.000“) and one that joins what
 * the transcript splits are both found. `null` when it reads as written.
 */
export function joined(foldedText: string): string | null {
  const out = foldedText.replace(JOIN, '');
  return out === foldedText ? null : out;
}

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

/** The words of {@link wordsOf} read with the marks {@link joined} joins, or `null` when the same. */
export function joinedWordsOf(text: string): string[] | null {
  const read = joined(compared(text));
  return read === null ? null : (read.match(WORD) ?? []);
}

/** {@link wordsOf} and, when it differs, {@link joinedWordsOf}: each reading's words. */
const readingsOf = (text: string): string[][] => {
  const second = joinedWordsOf(text);
  return second === null ? [wordsOf(text)] : [wordsOf(text), second];
};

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
  join = false,
): string[] {
  const read = compared(
    text.replace(BRACKETED, (m) => (tokens.has(tokenKey(compared(m))) ? ' ' : m)),
    blank,
  );
  return ((join ? joined(read) : null) ?? read).match(WORD) ?? [];
}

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

/**
 * An e-mail address as people disguise it (round 8, R7-CONTACT-ASCII): `(at)`, `[at]`, `{at}`,
 * ` at ` for `@`, `(dot)`, `[dot]`, `(punkt)`, ` dot ` for `.`, and the blanks around `@` and
 * around a dot between letters or digits dropped („paula.krause(at)nordwind.example“,
 * „paula.krause [at] nordwind [dot] example“, „paula.krause @ nordwind.example“,
 * „paula.krause@nordwind .example“).
 */
function emailReading(spaced: string): string {
  return spaced
    .replace(/ ?[([{] ?(?:at) ?[)\]}] ?| at /giu, '@')
    .replace(/ ?[([{] ?(?:dot|punkt) ?[)\]}] ?| dot /giu, '.')
    .replace(/ ?@ ?/gu, '@')
    .replace(/(?<=[\p{L}\p{N}]) ?\. ?(?=[\p{L}\p{N}])/gu, '.');
}

/**
 * The readings of a text in the closed alphabet the contact-data checks look at, each with the
 * kinds it is read for: as written; its blanks (a space, a line break of a documentation) as one
 * space; its en and em dash as `-`; every dash, slash and middle dot as a space (round 6,
 * CONTACT-SEP; round 7, R6-SLASH-SPACING: „089 /12345678“, „0171·1234567“); round 8
 * (R7-CONTACT-ASCII): the separators of {@link TYPED} between two digits as `-` and next to one
 * as a space (a date „27.10.2026“ keeps the shared check's leading date), the same with every
 * separator as a space for an IBAN only („DE89.3704.0044.0532.0130.00“), and the disguised e-mail
 * address of {@link emailReading} for an e-mail address only. The shared check takes single
 * spaces, `-` and `/` between digits and ` – ` between groups only.
 */
export function contactReadings(text: string): { text: string; kinds: 'all' | 'iban' | 'email' }[] {
  const spaced = text.replace(/\s+/gu, ' ');
  const collapse = (t: string): string => t.replace(/ {2,}/gu, ' ');
  const out = new Map<string, 'all' | 'iban' | 'email'>();
  const add = (t: string, kinds: 'all' | 'iban' | 'email') => {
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
  add(collapse(spaced.replace(TYPED_NEAR, ' ').replace(/[-–—/·]/gu, ' ')), 'iban');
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
    if (reading.kinds !== 'all' || kinds.has('phone')) continue;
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

/** The source id of a segment `src-…#T<n>` as {@link ExcerptCheck.found} holds it. */
export const sourceOf = (segment: string): string => segment.slice(0, segment.indexOf('#'));

const NONE: ReadonlySet<string> = new Set();

/**
 * The excerpt check over a set of texts: their runs of {@link EXCERPT_WORDS} words are indexed
 * once (each text on its own, and each {@link CheckedStream} as one), then every prepared
 * transcript is fed in by {@link visit} (one at a time, so a workspace of many transcripts is
 * never held at once) and read as one stream of its segments that were not omitted; {@link found}
 * keeps, per text, the segment where a run it shares starts: one of a source the text cites
 * (`cites`, e.g. the file's sources or a draft's `from`) when it shares a run with such a source,
 * else the first (P3b: the refusal then points at the cited segment, never at another interview,
 * when the run stands in both). The sources some text cites are visited first; {@link visit}
 * refuses one after any other.
 *
 * Linear in the texts' and the transcripts' words: a run's texts are listed once per window that
 * holds it (texts are indexed one after the other); a source no text cites drops a run once it
 * matched, so no run is walked twice, however often the texts or the segments repeat it; a cited
 * source walks a run at most once and drops the texts that cite it, so a run's texts that cite
 * another source are walked once per cited source that holds the run (at most the workspace's
 * prepared transcripts, `MAX_SOURCES`). The stream over the segments carries at most
 * {@link EXCERPT_WORDS} - 1 words from one segment into the next.
 */
export class ExcerptCheck {
  private readonly runs = new Map<string, string[]>();
  /** Text path → `src-…#T<n>`. */
  readonly found = new Map<string, string>();
  /** Text path → the source ids it cites. */
  private readonly cited = new Map<string, ReadonlySet<string>>();
  /** The source ids some text cites. */
  private readonly citedIds = new Set<string>();
  /** The texts whose found segment is of a source they cite. */
  private readonly settled = new Set<string>();
  private uncitedVisited = false;

  constructor(
    texts: readonly CheckedText[],
    cites: (path: string) => ReadonlySet<string> = () => NONE,
    streams: readonly CheckedStream[] = [],
  ) {
    const citing = (path: string): void => {
      if (this.cited.has(path)) return;
      const ids = cites(path);
      this.cited.set(path, ids);
      for (const id of ids) this.citedIds.add(id);
    };
    for (const t of texts) {
      citing(t.path);
      // (as written and with the words read across a mark joined: round 8)
      for (const words of readingsOf(t.text)) {
        for (let i = 0; i + EXCERPT_WORDS <= words.length; i++) {
          this.index(words.slice(i, i + EXCERPT_WORDS).join(' '), t.path);
        }
      }
    }
    for (const stream of streams) {
      this.indexStream(stream, citing, false);
      this.indexStream(stream, citing, true);
    }
  }

  /** Indexes the runs of a {@link CheckedStream}, read as one (`join`: each piece {@link joined}). */
  private indexStream(stream: CheckedStream, citing: (path: string) => void, join: boolean): void {
    const words: string[] = [];
    /** The path of each word's text, `null` for a fixed word. */
    const owners: (string | null)[] = [];
    let differs = false;
    for (const piece of stream) {
      if (piece.path !== null) citing(piece.path);
      const second = join ? joinedWordsOf(piece.text) : null;
      if (second !== null) differs = true;
      for (const w of second ?? wordsOf(piece.text)) {
        words.push(w);
        owners.push(piece.path);
      }
    }
    if (join && !differs) return;
    // (backwards: the next word at or after each that is the agent's)
    const next: number[] = new Array<number>(words.length + 1).fill(words.length);
    for (let i = words.length - 1; i >= 0; i--) {
      next[i] = owners[i] === null ? (next[i + 1] ?? words.length) : i;
    }
    for (let i = 0; i + EXCERPT_WORDS <= words.length; i++) {
      const owner = next[i] ?? words.length;
      if (owner >= i + EXCERPT_WORDS) continue;
      this.index(words.slice(i, i + EXCERPT_WORDS).join(' '), owners[owner] ?? null);
    }
  }

  /** Lists `path` under the run `key` (once in a row). */
  private index(key: string, path: string | null): void {
    if (path === null) return;
    const paths = this.runs.get(key);
    if (paths === undefined) this.runs.set(key, [path]);
    else if (paths[paths.length - 1] !== path) paths.push(path);
  }

  /**
   * Compares the texts with `source`: its segments that were not omitted, in order, as one
   * stream of words (an omitted segment breaks it), each run found in the segment where it starts.
   * A transcript that holds a character `../fold.ts` drops is read both ways, as nothing and as
   * a space (round 6; `prep` drops only the format characters): the agent's text, in the closed
   * alphabet, writes a space or nothing where it stood. A transcript with a word split by a mark
   * is also read with it joined ({@link joined}, round 8), as the agent's texts are.
   *
   * @throws {Error} for a source some text cites after a source no text cites
   */
  visit(source: PreparedSource): void {
    const cited = this.citedIds.has(source.sourceId);
    if (cited && this.uncitedVisited) {
      throw new Error('ExcerptCheck: visit the sources the texts cite before any other');
    }
    if (!cited) this.uncitedVisited = true;
    if (this.runs.size === 0) return;
    const tokens = maskTokens([source]);
    // (a cited source walks each run once: its texts that cite another source stay listed)
    const walked = new Set<string>();
    let twoWays = false;
    let joins = false;
    for (const s of source.segments.values()) {
      if (s.omitted) continue;
      if (holdsIgnored(s.text)) twoWays = true;
      if (!joins && joined(compared(s.text)) !== null) joins = true;
    }
    for (const blank of twoWays ? (['', ' '] as const) : ([''] as const)) {
      for (const join of joins ? [false, true] : [false]) {
        if (this.walk(source, tokens, cited, walked, blank, join)) return;
      }
    }
  }

  /**
   * One reading of {@link visit} (`blank` and `join`, as `segmentWordsOf` takes them); `true` once
   * no run is left.
   */
  private walk(
    source: PreparedSource,
    tokens: ReadonlySet<string>,
    cited: boolean,
    walked: Set<string>,
    blank: Blank,
    join: boolean,
  ): boolean {
    // the last words before a segment (fewer than a run) and the segments they stand in
    let carried: string[] = [];
    let carriedAt: string[] = [];
    for (const segment of source.segments.values()) {
      if (segment.omitted) {
        carried = [];
        carriedAt = [];
        continue;
      }
      const own = segmentWordsOf(segment.text, tokens, blank, join);
      const words = carried.length === 0 ? own : [...carried, ...own];
      const before = carriedAt;
      const atOf = (i: number): string => before[i] ?? segment.id;
      const keep = Math.max(0, words.length - (EXCERPT_WORDS - 1));
      carriedAt = Array.from({ length: words.length - keep }, (_, k) => atOf(keep + k));
      carried = words.slice(keep);
      for (let i = 0; i + EXCERPT_WORDS <= words.length; i++) {
        const key = words.slice(i, i + EXCERPT_WORDS).join(' ');
        const paths = this.runs.get(key);
        if (paths === undefined || walked.has(key)) continue;
        const at = `${source.sourceId}#${atOf(i)}`;
        if (!cited) {
          // (exact: every text of the run is found now, and found keeps a text's first segment)
          this.runs.delete(key);
          for (const p of paths) if (!this.found.has(p)) this.found.set(p, at);
        } else {
          walked.add(key);
          const open = paths.filter((p) => {
            if (this.settled.has(p)) return false;
            if (this.cited.get(p)?.has(source.sourceId) === true) {
              this.found.set(p, at);
              this.settled.add(p);
              return false;
            }
            if (!this.found.has(p)) this.found.set(p, at);
            return true;
          });
          if (open.length === 0) this.runs.delete(key);
          else this.runs.set(key, open);
        }
        if (this.runs.size === 0) return true;
      }
    }
    return false;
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
 * source ids the file cites ({@link excerptMessage}).
 */
export function leakProblems(
  texts: readonly CheckedText[],
  tokens: ReadonlySet<string>,
  excerpts: ExcerptCheck,
  cited: ReadonlySet<string>,
): LeakProblem[] {
  const out: LeakProblem[] = [];
  for (const t of texts) {
    const kinds = contactDataIn(t.text);
    if (kinds.length > 0) {
      out.push({
        path: t.path,
        code: 'contact-data',
        message: `holds contact data (${kinds.join(', ')}): leave it out`,
      });
    }
    if (holdsMaskToken(t.text, tokens)) {
      out.push({
        path: t.path,
        code: 'mask-token',
        message:
          'holds a mask token of the prepared transcripts ([Person], [Telefon], a role in brackets …): say it as a role, or leave it out',
      });
    }
    const segment = excerpts.found.get(t.path);
    if (segment !== undefined) {
      out.push({ path: t.path, code: 'excerpt', message: excerptMessage(segment, cited) });
    }
  }
  return out;
}
