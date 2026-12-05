/**
 * The names of `transcripts/roles.yaml` as terms the masker replaces (M6 S6 §3.4 steps 2 and 3)
 * and `scan` looks for (§3.7), with one matcher for both, so what `prep` masks is what `scan`
 * finds. Whole words only (Unicode word boundaries), each word in one term at most, the longest
 * term first. Words compare by `labels.ts` `nameKey`: case, apostrophes (’ and '), the umlauts
 * and ß against their transliterations (ü and ue, ß and ss) and accents do not count.
 *
 * - **Full terms**, case-insensitive: a speaker's label of two words or more and its names as
 *   people say them (`labels.ts` `labelNames`: „Erika Mustermann“ of „Erika Mustermann (Nordwind
 *   Handel GmbH)“, of „Mustermann, Erika“ and of „Gast (Erika Mustermann)“), each of its `names`
 *   spellings, each `names` entry, each `mask` literal. Words may be joined by spaces or hyphens
 *   in the text whatever the term uses („Hans-Peter“, „Hans Peter“); other separators (the `(` in
 *   „Erika Mustermann (Nordwind …)“) must be the same. The last word may carry a genitive `s`,
 *   `'s` or `’s`.
 * - **Name parts**, matched when written with a capital („Max“, „MAX“, never „max. 3 Tage“): the
 *   words of three letters or more of a label's or a `names` entry's names (`labelNames`),
 *   unless the entry says `parts: false`, and a speaker label of one word whatever its length
 *   (Zoom's „Max“, „Bo“). A surname part is no name right after an indefinite article or a
 *   preposition with an article that never stands before a person's name, directly or with one
 *   lower-case adjective between („im Lager“, „im neuen Lager“, „zum Beispiel“, „ein Interview“):
 *   there the noun stays. A given name is always replaced (also „im Ernst“ for a listed „Ernst“),
 *   and so is any part after „am besten“, „zum einen“, „außer“, „namens“ and the like, „der
 *   Max“ and „Bisher macht das Jana“. „Max.“ or „Min.“ before a number at a sentence's start is
 *   the abbreviation („Max. 3 Tage“). A part several entries share with different roles becomes
 *   „[Person]“ (`part-shared`); a part also written in lower case or in capitals, found in such a
 *   noun position or as „Max.“, and a name of one word, give `part-common`; a name with a word of
 *   two letters, never masked alone, gives `part-short`; a label whose person is unclear, so a
 *   further side or bracket is masked too, gives `label-name-unclear` (all warnings name the
 *   entry by index, never the word).
 *
 * Pure, no I/O.
 */
import {
  allCaps,
  cleanLabel,
  GENERIC_WORDS,
  labelNames,
  lower,
  nameCased,
  nameKey,
  TITLE_WORDS,
  wordsOf,
  type Word,
} from './labels.ts';
import type { Roles } from './roles.ts';

/** What a term replaces: a name (`[<role>]` or `[Person]`) or a literal (`[geschwärzt]`). */
export type TermKind = 'names' | 'literal';

export interface Term {
  /** The words as compared (`nameKey`). */
  words: string[];
  /** Per gap between two words: `null` for spaces and hyphens, else the separator as written. */
  gaps: (string | null)[];
  /** `ci`: in any case; `cs`: one word written with a capital (`labels.ts` `nameCased`). */
  mode: 'ci' | 'cs';
  /** Closing characters after the last word the term includes, matched when present (`)`). */
  tail: string;
  /** The replacement: `[Lagerleitung]`, `[Person]`, `[geschwärzt]`. */
  token: string;
  kind: TermKind;
  /** The entries it comes from (`speakers[0]`, `names[2]`, `mask[1]`), first first. */
  entries: string[];
  /** A name part (a noun position keeps the word, unless it is a given name). */
  part: boolean;
  /** A given name in some entry: replaced in a noun position too. */
  given: boolean;
  /** Characters, for the longest-first order. */
  length: number;
}

export interface TermWarning {
  code: 'part-common' | 'part-shared' | 'part-short' | 'label-name-unclear';
  entry: string;
}

/** The token a name of `role` is replaced by. */
export const roleToken = (role: string | null): string =>
  role === null ? '[Person]' : `[${role}]`;

/** Separators between two words that join one name („Hans-Peter“, „Hans Peter“). */
const LIGHT = /^[\s\-‐‑–—]+$/u;

/** A full term from `text`, or `null` when it holds no word. */
function fullTerm(text: string, token: string, kind: TermKind, entry: string): Term | null {
  const words = wordsOf(text);
  if (words.length === 0) return null;
  const gaps = words.slice(1).map((w, i) => {
    const sep = text.slice((words[i] as Word).end, w.start);
    return LIGHT.test(sep) ? null : sep.replace(/\s+/gu, ' ');
  });
  const tail = /^[)\]]*/u.exec(text.slice((words.at(-1) as Word).end))?.[0] ?? '';
  return {
    words: words.map((w) => nameKey(w.value)),
    gaps,
    mode: 'ci',
    tail,
    token,
    kind,
    entries: [entry],
    part: false,
    given: false,
    length: text.length,
  };
}

/** What a term matches: two terms with the same signature match the same words. */
const signature = (t: Term): string =>
  [t.mode, t.tail, t.words.join('\u0000'), t.gaps.join('\u0000')].join('\u0001');

const partTerm = (part: string, given: boolean, token: string, entry: string): Term => ({
  words: [nameKey(part)],
  gaps: [],
  mode: 'cs',
  tail: '',
  token,
  kind: 'names',
  entries: [entry],
  part: true,
  given,
  length: part.length,
});

/** The words of the role file's roles (`nameKey`): a label's side holding one names no person. */
export function roleWordsOf(roles: Roles): Set<string> {
  return new Set(
    [...roles.speakers.map((s) => s.role), ...roles.names.map((n) => n.role)].flatMap((r) =>
      r === null ? [] : wordsOf(r).map((w) => nameKey(w.value)),
    ),
  );
}

/**
 * The terms of a role file, longest first (ties in file order), and the warnings of the parts.
 * `text` (the transcript's raw text, optional) gives `part-common` for a part written in lower
 * case or in capitals, found in a noun position or as „Max.“ there.
 */
export function buildTerms(roles: Roles, text = ''): { terms: Term[]; warnings: TermWarning[] } {
  const terms: Term[] = [];
  const warnings: TermWarning[] = [];
  const warn = (code: TermWarning['code'], entry: string) => {
    if (!warnings.some((w) => w.code === code && w.entry === entry)) warnings.push({ code, entry });
  };
  const roleWords = roleWordsOf(roles);
  /** The signatures of the full terms so far: a name's form adds no second term for them. */
  const seen = new Set<string>();
  const push = (t: Term) => {
    terms.push(t);
    seen.add(signature(t));
  };
  const full = (form: string, token: string, entry: string) => {
    const t = fullTerm(form, token, 'names', entry);
    if (t !== null && !seen.has(signature(t))) push(t);
  };
  /** Single words written as names (a spelling, an entry): a part equal to one of them yields. */
  const explicitWords = new Set<string>();
  const parts: { part: string; given: boolean; token: string; entry: string }[] = [];
  /** The full terms, parts and warnings of one entry's label or name; its names. */
  const nameEntry = (name: string, token: string, entry: string, withParts: boolean) => {
    const found = labelNames(name, roleWords);
    // its names as people say them: „Erika Mustermann“ of „Erika Mustermann (Nordwind Handel
    // GmbH)“, of „Mustermann, Erika“ and of „Gast (Erika Mustermann)“
    for (const n of found.names) {
      for (const form of new Set([n.text, n.spoken])) {
        if (wordsOf(form).length >= 2) full(form, token, entry);
      }
    }
    if (withParts) {
      for (const p of found.parts) parts.push({ ...p, token, entry });
      if (found.short) warn('part-short', entry);
      if (found.unclear) warn('label-name-unclear', entry);
    }
    return found;
  };

  for (const s of roles.speakers) {
    const token = roleToken(s.role);
    const words = wordsOf(s.label);
    if (words.length > 1) {
      // the label as written, and its names
      full(s.label, token, s.entry);
      const found = nameEntry(s.label, token, s.entry, s.parts);
      // the person's name of one word („Lager (Nordwind)“, a room) may be a noun: worth a look
      if (s.parts && found.parts.length > 0 && wordsOf(found.names[0]?.text ?? '').length === 1) {
        warn('part-common', s.entry);
      }
    } else if (s.parts) {
      // a label of one word is its own name part whatever its length (Zoom's „Max“, „Bo“), unless
      // it is a meeting tool's word („Interviewer“); it may be a noun: worth a look
      const word = words[0]?.value ?? '';
      const key = lower(word);
      if (
        /^[\p{L}\p{M}]{2,}$/u.test(word) &&
        !GENERIC_WORDS.includes(key) &&
        !TITLE_WORDS.includes(key)
      ) {
        parts.push({ part: word, given: true, token, entry: s.entry });
        warn('part-common', s.entry);
      }
    }
    for (const n of s.names) {
      const t = fullTerm(n, token, 'names', s.entry);
      if (t === null) continue;
      push(t);
      if (t.words.length === 1) explicitWords.add(t.words[0] as string);
    }
  }
  for (const n of roles.names) {
    const token = roleToken(n.role);
    const t = fullTerm(n.name, token, 'names', n.entry);
    if (t === null) continue;
    push(t);
    if (t.words.length === 1) explicitWords.add(t.words[0] as string);
    else nameEntry(n.name, token, n.entry, n.parts);
  }

  // parts: one term per word; a word of several roles is „[Person]“
  const byWord = new Map<string, Term>();
  for (const { part, given, token, entry } of parts) {
    const key = nameKey(part);
    if (explicitWords.has(key)) continue;
    const known = byWord.get(key);
    if (known === undefined) {
      byWord.set(key, partTerm(part, given, token, entry));
      continue;
    }
    known.given ||= given;
    if (!known.entries.includes(entry)) known.entries.push(entry);
    if (known.token !== token) {
      known.token = '[Person]';
      for (const e of known.entries) warn('part-shared', e);
    }
  }
  // the text's words by key, once (a transcript may hold many words, a role file many parts)
  const textWords = text === '' ? [] : wordsOf(text);
  const byKey = new Map<string, number[]>();
  textWords.forEach((w, i) => {
    const key = nameKey(w.value);
    if (!byWord.has(key)) return;
    const list = byKey.get(key) ?? [];
    list.push(i);
    byKey.set(key, list);
  });
  for (const [key, t] of byWord) {
    terms.push(t);
    if (partIsCommon(t, text, textWords, byKey.get(key) ?? [])) {
      for (const e of t.entries) warn('part-common', e);
    }
  }
  for (const m of roles.mask) {
    const t = fullTerm(m.text, '[geschwärzt]', 'literal', m.entry);
    if (t !== null) terms.push(t);
  }
  // longest first; the sort is stable, so ties keep the file's order
  terms.sort((a, b) => b.length - a.length);
  return { terms, warnings };
}

/**
 * Indefinite articles and prepositions with an article that stand before a noun, never before a
 * person's name. Not the definite articles: „der Max“ is how many people speak, and „das“ is also
 * a pronoun („Bisher macht das Jana“). „zum“ stays for „zum Beispiel“, „zum Teil“ (a colloquial
 * „zum Mustermann“ keeps a surname that is also a noun: a limit the reference note states).
 */
export const NOUN_MARKERS: readonly string[] = [
  'ein',
  'eine',
  'einen',
  'einem',
  'einer',
  'eines',
  'kein',
  'keine',
  'keinen',
  'keinem',
  'keiner',
  'keines',
  'im',
  'ins',
  'am',
  'ans',
  'zum',
];

/**
 * Lower-case words after a marker that make an adverb or a pronoun, no adjective before a noun:
 * „zum einen …, zum anderen …“, „im übrigen“, „ein bisschen“, „keiner außer“, „einen namens“,
 * „ein gewisser“; after „am“ also a superlative („am besten“, „am ehesten“), but not „am ersten“,
 * „am nächsten“, „am letzten“, which stand before nouns.
 */
const NO_NOUN_AFTER: ReadonlyMap<string, readonly string[]> = new Map([
  ['zum', ['einen', 'anderen']],
  ['im', ['übrigen', 'wesentlichen', 'allgemeinen', 'grunde']],
]);
const NO_NOUN_WORDS: readonly string[] = [
  'bisschen',
  'wenig',
  'außer',
  'namens',
  'gewisse',
  'gewisser',
  'gewissen',
  'gewisses',
];
const ORDINALS: readonly string[] = ['ersten', 'nächsten', 'letzten'];

const isLowerWord = (w: string): boolean => w === lower(w) && /\p{L}/u.test(w);
const spaced = (text: string, a: Word, b: Word): boolean =>
  /^\s+$/u.test(text.slice(a.end, b.start));

/**
 * Whether the word at `i` stands where only a noun does („im Lager“, „im neuen Lager“), not after
 * an adverb or pronoun such a marker starts („zum einen Mustermann“, „am besten Mustermann“).
 */
export function inNounPosition(text: string, words: readonly Word[], i: number): boolean {
  const prev = words[i - 1];
  const word = words[i] as Word;
  if (prev === undefined || !spaced(text, prev, word)) return false;
  const p = lower(prev.value);
  const before = words[i - 2];
  const b = before !== undefined && spaced(text, before, prev) ? lower(before.value) : null;
  if (NOUN_MARKERS.includes(p)) return !(b !== null && NO_NOUN_AFTER.get(b)?.includes(p) === true);
  if (b === null || !NOUN_MARKERS.includes(b) || !isLowerWord(prev.value)) return false;
  if (NO_NOUN_WORDS.includes(p) || NO_NOUN_AFTER.get(b)?.includes(p) === true) return false;
  return !(b === 'am' && /^\p{Ll}+sten$/u.test(p) && !ORDINALS.includes(p));
}

/** Name parts that are also abbreviations before a quantity („Max. 3 Tage“, „Min. 50“). */
export const ABBREVIATIONS: readonly string[] = ['max', 'min'];
/** A number written as a word, lower-case („drei“, „zweihundert“, „anderthalb“). */
const NUMBER_WORD =
  /^(?:anderthalb|einhalb|halb|hundert|tausend|zwölf|zwanzig|dreißig|sechzig|siebzig|sieben|sechs|sech|sieb|zwei|drei|vier|fünf|acht|neun|zehn|elf|eine|ein|zig|und)+$/u;

/**
 * Whether the word at `i` is the abbreviation „Max.“ or „Min.“ before a quantity, not a name: with
 * its period and then a lower-case number word („Max. drei Tage“), or a digit at a sentence's
 * start („Wie lange? Max. 3 Tage“). „Max 3 Tage“ without the period, and „Frag Max. 3 Leute
 * fehlen“, stay names (a dative name before a number, a name ending a sentence).
 */
export function abbreviationAt(text: string, words: readonly Word[], i: number): boolean {
  const w = words[i] as Word;
  if (!ABBREVIATIONS.includes(nameKey(w.value))) return false;
  const next = /^\.[^\S\n]+([\p{L}\p{N}]+)/u.exec(text.slice(w.end, w.end + 40))?.[1];
  if (next === undefined) return false;
  if (/^\p{Ll}/u.test(next)) return NUMBER_WORD.test(next);
  if (!/^\p{N}/u.test(next)) return false;
  const before = text.slice(0, w.start);
  return /\n\s*$/u.test(before) || /(?:^|[.!?:;…(•*–—-])$/u.test(before.trimEnd());
}

/**
 * Whether a part occurs in lower case or in capitals, in a noun position or as „Max.“ in `text`
 * (its `words`; `at`: the indices of the words with the part's key): where the part may be a
 * word, not a name, so the consultant looks.
 */
function partIsCommon(
  t: Term,
  text: string,
  words: readonly Word[],
  at: readonly number[],
): boolean {
  const key = t.words[0] ?? '';
  return at.some((i) => {
    const w = words[i] as Word;
    return (
      isLowerWord(w.value) ||
      allCaps(w.value) ||
      inNounPosition(text, words, i) ||
      (ABBREVIATIONS.includes(key) && text.charAt(w.end) === '.')
    );
  });
}

/** A term found in a text: where, and which. */
export interface Found {
  start: number;
  end: number;
  term: Term;
}

/** `key` (a `nameKey`) without a genitive ending (`s`, `'s`), or `null` without one. */
function withoutGenitive(key: string): string | null {
  if (key.endsWith("'s")) return key.slice(0, -2);
  if (key.length > 1 && key.endsWith('s')) return key.slice(0, -1);
  return null;
}

/** The terms indexed by their first word. */
export class TermIndex {
  private readonly byFirst = new Map<string, Term[]>();
  readonly terms: readonly Term[];
  /** Name parts match in any case (the role check: a role „erika“ holds a name too). */
  private readonly anyCase: boolean;

  constructor(terms: readonly Term[], options: { anyCase?: boolean } = {}) {
    this.terms = terms;
    this.anyCase = options.anyCase === true;
    for (const t of terms) {
      const key = t.words[0] ?? '';
      const list = this.byFirst.get(key) ?? [];
      list.push(t);
      this.byFirst.set(key, list);
    }
  }

  /**
   * Every term found in `text`, non-overlapping, longest term first, then by position;
   * `free(start, end)` says whether a span is still unmasked (earlier steps' spans are skipped).
   */
  find(text: string, free: (start: number, end: number) => boolean = () => true): Found[] {
    if (this.terms.length === 0) return [];
    const words = wordsOf(text);
    const candidates: Found[] = [];
    words.forEach((w, i) => {
      const key = nameKey(w.value);
      const keys = [key];
      const base = withoutGenitive(key);
      if (base !== null) keys.push(base);
      for (const k of keys) {
        for (const t of this.byFirst.get(k) ?? []) {
          const end = this.matchAt(t, text, words, i);
          if (end === null) continue;
          if (t.part && !t.given && inNounPosition(text, words, i)) continue;
          if (t.part && abbreviationAt(text, words, i)) continue;
          candidates.push({ start: w.start, end, term: t });
        }
      }
    });
    const order = new Map(this.terms.map((t, i) => [t, i]));
    candidates.sort(
      (a, b) =>
        b.term.length - a.term.length ||
        a.start - b.start ||
        (order.get(a.term) ?? 0) - (order.get(b.term) ?? 0),
    );
    const taken = new Uint8Array(text.length);
    const out: Found[] = [];
    for (const c of candidates) {
      if (!free(c.start, c.end) || taken.subarray(c.start, c.end).includes(1)) continue;
      taken.fill(1, c.start, c.end);
      out.push(c);
    }
    return out.sort((a, b) => a.start - b.start);
  }

  private wordMatches(t: Term, k: number, value: string, last: boolean): boolean {
    const key = nameKey(value);
    const same = key === t.words[k] || (last && withoutGenitive(key) === t.words[k]);
    return same && (t.mode === 'ci' || this.anyCase || nameCased(value));
  }

  private matchAt(t: Term, text: string, words: readonly Word[], i: number): number | null {
    const n = t.words.length;
    for (let k = 0; k < n; k++) {
      const w = words[i + k];
      if (w === undefined) return null;
      if (k > 0) {
        const sep = text.slice((words[i + k - 1] as Word).end, w.start);
        const gap = t.gaps[k - 1] ?? null;
        if (gap === null ? !LIGHT.test(sep) || sep.length > 3 : sep.replace(/\s+/gu, ' ') !== gap) {
          return null;
        }
      }
      if (!this.wordMatches(t, k, w.value, k === n - 1)) return null;
    }
    const end = (words[i + n - 1] as Word).end;
    return t.tail !== '' && text.startsWith(t.tail, end) ? end + t.tail.length : end;
  }
}

/** The letter runs of `text` by `nameKey` (`2026-10-27-erika_mustermann.vtt` → erika, mustermann, vtt). */
const letterRuns = (text: string): string[] =>
  [...cleanLabel(text).matchAll(/[\p{L}\p{M}]+/gu)].map((m) => nameKey(m[0]));

/**
 * Whether `text` (a file name, a path below `transcripts/`, a source id) holds a name or a
 * literal of the role file: a full name's or a literal's letter runs in a row, or a name part
 * (of an entry with parts), compared by `nameKey`, each run also with a genitive `s`
 * („erikas-notizen“), and also split where a lower-case letter meets a capital
 * („ErikaMustermann“) (`name-in-file-name`, `source-id-invalid`).
 */
export function namedIn(text: string, roles: Roles): boolean {
  const lists = [letterRuns(text), letterRuns(text.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2'))];
  const roleWords = roleWordsOf(roles);
  const sequences: string[][] = [];
  const add = (name: string, parts: boolean) => {
    sequences.push(letterRuns(name));
    const found = labelNames(name, roleWords);
    for (const n of found.names) {
      for (const form of [n.text, n.spoken]) {
        if (letterRuns(form).length >= 2) sequences.push(letterRuns(form));
      }
    }
    if (parts) sequences.push(...found.parts.map((p) => letterRuns(p.part)));
  };
  for (const s of roles.speakers) {
    add(s.label, s.parts);
    sequences.push(...s.names.map(letterRuns));
  }
  for (const n of roles.names) add(n.name, n.parts);
  for (const m of roles.mask) sequences.push(letterRuns(m.text));
  const holds = (runs: readonly string[], seq: readonly string[]) =>
    runs.some((_, i) => seq.every((w, k) => runs[i + k] === w || runs[i + k] === `${w}s`));
  return sequences.some((seq) => seq.length > 0 && lists.some((runs) => holds(runs, seq)));
}
