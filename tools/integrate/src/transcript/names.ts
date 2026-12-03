/**
 * The names of `transcripts/roles.yaml` as terms the masker replaces (M6 S6 §3.4 steps 2 and 3)
 * and `scan` looks for (§3.7), with one matcher for both, so what `prep` masks is what `scan`
 * finds. Whole words only (Unicode word boundaries), each word in one term at most, the longest
 * term first.
 *
 * - **Full terms**, case-insensitive (`de`): a speaker's label of two words or more and its name
 *   portion as people say it („Erika Mustermann“ of „Erika Mustermann (Nordwind Handel GmbH)“
 *   and of „Mustermann, Erika“), each of its `names` spellings, each `names` entry, each `mask`
 *   literal. Words may be joined by spaces or hyphens in the text whatever the term uses
 *   („Hans-Peter“, „Hans Peter“); other separators (the `(` in „Erika Mustermann (Nordwind …)“)
 *   must be the same. The last word may carry a genitive `s`, `'s` or `’s`.
 * - **Name parts**, case-sensitive in their capitalised spellings (`labels.ts` `partSpellings`):
 *   the words of a label's or a `names` entry's name portion (`nameParts`), unless the entry
 *   says `parts: false`, and a speaker label of one word (Zoom's „Max“): so „max. 3 Tage“ stays
 *   for a speaker „Max Mustermann“. A part is no name right after an indefinite article or a
 *   preposition with an article that never stands before a person's name, directly or with one
 *   lower-case word between („im Lager“, „im neuen Lager“, „zum Beispiel“, „ein Interview“): there
 *   the noun stays; everywhere else it is replaced („der Max“ and „Bisher macht das Jana“, too).
 *   A part several entries share with different roles becomes „[Person]“ (`part-shared`); a part
 *   that equals a role is no name and is dropped; a part also written in lower case or found in
 *   such a noun position, and a label of one word, give `part-common`, so the consultant can look
 *   (all warnings name the entry by index, never the word).
 *
 * Pure, no I/O.
 */
import {
  capitalized,
  labelKey,
  lower,
  nameParts,
  namePortion,
  partSpellings,
  wordsOf,
  type Word,
} from './labels.ts';
import type { Roles, RolesProblem } from './roles.ts';

/** What a term replaces: a name (`[<role>]` or `[Person]`) or a literal (`[geschwärzt]`). */
export type TermKind = 'names' | 'literal';

export interface Term {
  /** The words as compared: lower-cased for a full term, as written for a part. */
  words: string[];
  /** Per gap between two words: `null` for spaces and hyphens, else the separator as written. */
  gaps: (string | null)[];
  /** `ci`: case-insensitive; `cs`: one word in one of {@link spellings}. */
  mode: 'ci' | 'cs';
  spellings: ReadonlySet<string>;
  /** Closing characters after the last word the term includes, matched when present (`)`). */
  tail: string;
  /** The replacement: `[Lagerleitung]`, `[Person]`, `[geschwärzt]`. */
  token: string;
  kind: TermKind;
  /** The entries it comes from (`speakers[0]`, `names[2]`, `mask[1]`), first first. */
  entries: string[];
  /** A name part (a noun position keeps the word). */
  part: boolean;
  /** Characters, for the longest-first order. */
  length: number;
}

export interface TermWarning {
  code: 'part-common' | 'part-shared';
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
    words: words.map((w) => lower(w.value)),
    gaps,
    mode: 'ci',
    spellings: new Set(),
    tail,
    token,
    kind,
    entries: [entry],
    part: false,
    length: text.length,
  };
}

/** Whether two full terms match the same words. */
const sameWords = (a: Term, b: Term): boolean =>
  a.mode === b.mode &&
  a.tail === b.tail &&
  a.words.join('\u0000') === b.words.join('\u0000') &&
  a.gaps.join('\u0000') === b.gaps.join('\u0000');

const partTerm = (part: string, token: string, entry: string): Term => ({
  words: [part],
  gaps: [],
  mode: 'cs',
  spellings: new Set(partSpellings(part)),
  tail: '',
  token,
  kind: 'names',
  entries: [entry],
  part: true,
  length: part.length,
});

/**
 * The terms of a role file, longest first (ties in file order), and the warnings of the parts.
 * `text` (the transcript's raw text, optional) gives `part-common` for a part written in lower
 * case or found in a noun position there.
 */
export function buildTerms(roles: Roles, text = ''): { terms: Term[]; warnings: TermWarning[] } {
  const terms: Term[] = [];
  const warnings: TermWarning[] = [];
  const warn = (code: TermWarning['code'], entry: string) => {
    if (!warnings.some((w) => w.code === code && w.entry === entry)) warnings.push({ code, entry });
  };
  const roleKeys = new Set(
    [...roles.speakers.map((s) => s.role), ...roles.names.map((n) => n.role)].flatMap((r) =>
      r === null ? [] : [labelKey(r)],
    ),
  );
  /** Single words written as names (a spelling, an entry): a part equal to one of them yields. */
  const explicitWords = new Set<string>();
  const parts: { part: string; token: string; entry: string }[] = [];

  for (const s of roles.speakers) {
    const token = roleToken(s.role);
    const own = nameParts(s.label);
    // a label of one word is its own name part (Zoom's „Max“), or a meeting tool's word
    // („Interviewer“): no full term
    if (wordsOf(s.label).length > 1) {
      // the label, and its name portion as people say it: „Erika Mustermann“ of „Erika
      // Mustermann (Nordwind Handel GmbH)“, „Erika Mustermann“ of „Mustermann, Erika“
      const portion = namePortion(s.label);
      const comma = /^([^,]+),\s*([^,]+)$/u.exec(portion);
      const spoken = comma === null ? portion : `${comma[2] ?? ''} ${comma[1] ?? ''}`;
      for (const form of new Set([s.label, portion, spoken])) {
        const t =
          form === s.label || wordsOf(form).length >= 2
            ? fullTerm(form, token, 'names', s.entry)
            : null;
        if (t !== null && !terms.some((x) => sameWords(x, t))) terms.push(t);
      }
    }
    if (s.parts) for (const part of own) parts.push({ part, token, entry: s.entry });
    // one word alone („Interview (Miragon)“, a room, Zoom's „Max“) may be a noun: worth a look
    if (s.parts && own.length > 0 && wordsOf(namePortion(s.label)).length === 1) {
      warn('part-common', s.entry);
    }
    for (const n of s.names) {
      const t = fullTerm(n, token, 'names', s.entry);
      if (t === null) continue;
      terms.push(t);
      if (t.words.length === 1) explicitWords.add(t.words[0] as string);
    }
  }
  for (const n of roles.names) {
    const token = roleToken(n.role);
    const t = fullTerm(n.name, token, 'names', n.entry);
    if (t === null) continue;
    terms.push(t);
    if (t.words.length === 1) explicitWords.add(t.words[0] as string);
    else if (n.parts)
      for (const part of nameParts(n.name)) parts.push({ part, token, entry: n.entry });
  }

  // parts: one term per word; a word of several roles is „[Person]“
  const byWord = new Map<string, Term>();
  for (const { part, token, entry } of parts) {
    const key = lower(part);
    if (explicitWords.has(key)) continue;
    if (roleKeys.has(key)) {
      warn('part-common', entry);
      continue;
    }
    const known = byWord.get(key);
    if (known === undefined) {
      byWord.set(key, partTerm(capitalized(part), token, entry));
      continue;
    }
    for (const s of partSpellings(part)) (known.spellings as Set<string>).add(s);
    if (!known.entries.includes(entry)) known.entries.push(entry);
    if (known.token !== token) {
      known.token = '[Person]';
      for (const e of known.entries) warn('part-shared', e);
    }
  }
  const textWords = text === '' ? [] : wordsOf(text);
  for (const t of byWord.values()) {
    terms.push(t);
    if (partIsCommon(t, text, textWords)) for (const e of t.entries) warn('part-common', e);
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
 * „zum Max“ keeps the name: a limit the reference note states).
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

const isLowerWord = (w: string): boolean => w === lower(w) && /\p{L}/u.test(w);
const spaced = (text: string, a: Word, b: Word): boolean =>
  /^\s+$/u.test(text.slice(a.end, b.start));

/** Whether the word at `i` stands where only a noun does („im Lager“, „im neuen Lager“). */
export function inNounPosition(text: string, words: readonly Word[], i: number): boolean {
  const prev = words[i - 1];
  const word = words[i] as Word;
  if (prev === undefined || !spaced(text, prev, word)) return false;
  if (NOUN_MARKERS.includes(lower(prev.value))) return true;
  const before = words[i - 2];
  return (
    before !== undefined &&
    isLowerWord(prev.value) &&
    spaced(text, before, prev) &&
    NOUN_MARKERS.includes(lower(before.value))
  );
}

/** Whether a part occurs in lower case or in a noun position in `text` (its `words`). */
function partIsCommon(t: Term, text: string, words: readonly Word[]): boolean {
  const key = lower(t.words[0] ?? '');
  return words.some(
    (w, i) =>
      lower(w.value) === key &&
      (isLowerWord(w.value) || (t.spellings.has(w.value) && inNounPosition(text, words, i))),
  );
}

/** A term found in a text: where, and which. */
export interface Found {
  start: number;
  end: number;
  term: Term;
}

/** `word` without a genitive ending (`s`, `'s`, `’s`), or `null` without one. */
function withoutGenitive(word: string): string | null {
  if (/['’]s$/u.test(word)) return word.slice(0, -2);
  if (word.length > 1 && word.endsWith('s')) return word.slice(0, -1);
  return null;
}

function wordMatches(t: Term, k: number, value: string, last: boolean): boolean {
  if (t.mode === 'cs') {
    if (t.spellings.has(value)) return true;
    const base = last ? withoutGenitive(value) : null;
    return base !== null && t.spellings.has(base);
  }
  const v = lower(value);
  if (v === t.words[k]) return true;
  const base = last ? withoutGenitive(v) : null;
  return base !== null && base === t.words[k];
}

/** The terms indexed by their first word (lower-cased). */
export class TermIndex {
  private readonly byFirst = new Map<string, Term[]>();
  readonly terms: readonly Term[];

  constructor(terms: readonly Term[]) {
    this.terms = terms;
    for (const t of terms) {
      const key = lower(t.words[0] ?? '');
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
      const key = lower(w.value);
      const keys = [key];
      const base = withoutGenitive(key);
      if (base !== null) keys.push(base);
      for (const k of keys) {
        for (const t of this.byFirst.get(k) ?? []) {
          const end = this.matchAt(t, text, words, i);
          if (end === null) continue;
          if (t.part && inNounPosition(text, words, i)) continue;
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
      if (!wordMatches(t, k, w.value, k === n - 1)) return null;
    }
    const end = (words[i + n - 1] as Word).end;
    return t.tail !== '' && text.startsWith(t.tail, end) ? end + t.tail.length : end;
  }
}

/**
 * The roles of a role file that contain one of its names (`role-name`: a role names a function,
 * never a person), by the role's entry.
 */
export function roleNameProblems(roles: Roles, terms: readonly Term[]): RolesProblem[] {
  const index = new TermIndex(terms.filter((t) => t.kind === 'names'));
  const out: RolesProblem[] = [];
  const check = (role: string | null, entry: string) => {
    if (role !== null && index.find(role).length > 0) {
      out.push({ path: `${entry}.role`, code: 'role-name', message: ROLE_NAME_MESSAGE });
    }
  };
  for (const s of roles.speakers) check(s.role, s.entry);
  for (const n of roles.names) check(n.role, n.entry);
  return out;
}

const ROLE_NAME_MESSAGE =
  'a role that contains a name of this file: a role names a function, never a person';

/** The letter runs of `text`, lower-cased (`2026-10-27-erika_mustermann.vtt` → erika, mustermann, vtt). */
const letterRuns = (text: string): string[] =>
  [...text.normalize('NFC').matchAll(/[\p{L}\p{M}]+/gu)].map((m) => lower(m[0]));

/**
 * Whether `text` (a file name, a path below `transcripts/`, a source id) holds a name of the role
 * file: a full name's letter runs in a row, or a name part (of an entry with parts), compared
 * case-insensitively (`name-in-file-name`, `source-id-invalid`).
 */
export function namedIn(text: string, roles: Roles): boolean {
  const runs = letterRuns(text);
  const sequences: string[][] = [];
  for (const s of roles.speakers) {
    sequences.push(letterRuns(s.label), ...s.names.map(letterRuns));
    if (s.parts) sequences.push(...nameParts(s.label).map((p) => [lower(p)]));
  }
  for (const n of roles.names) {
    sequences.push(letterRuns(n.name));
    if (n.parts) sequences.push(...nameParts(n.name).map((p) => [lower(p)]));
  }
  return sequences.some(
    (seq) => seq.length > 0 && runs.some((_, i) => seq.every((w, k) => runs[i + k] === w)),
  );
}
