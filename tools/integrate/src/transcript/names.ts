/**
 * The names of `transcripts/roles.yaml` as terms the masker replaces (M6 S6 §3.4 steps 2 and 3)
 * and `scan` looks for (§3.7), with one matcher for both, so what `prep` masks is what `scan`
 * finds. Whole words only (Unicode word boundaries), each word in one term at most, the longest
 * term first. Words compare by `labels.ts` `nameKey`: case, apostrophes (’ and '), the umlauts
 * and ß against their transliterations (ü and ue, ß and ss) and accents do not count; and since
 * round 8 of the review of step 4 also by `plainKey`, so a name written with its diacritics
 * dropped is the same name („Muller“ and „Müller“, „Bjorn Lovstad“ and „Bjørn Løvstad“, „Dorde“
 * and „Đorđe“): a word matches when either key is equal.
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
 *   unless the entry says `parts: false` (a name of two words or more under a speaker's `names`
 *   gives its parts also when the speaker says `parts: false`, so the way out of `role-name` for
 *   a label holding its role's word never leaves a given name unmasked), and a speaker label of
 *   one word whatever its length (Zoom's „Max“, „Bo“, „O'Brien“), unless it names a place or a
 *   function („Lager“, „Einkauf“:
 *   `labels.ts` `isPlace`; replaced as a label only, or when listed under its `names`). A
 *   surname part is no name right after an indefinite article or a preposition with an article,
 *   directly or with one lower-case adjective between („im Lager“, „im neuen Lager“, „zum
 *   Beispiel“, „ein Interview“): there the noun stays. A given name stays only after „im“ and
 *   „ins“, where no person's name stands, directly or after an adjective of time, order or age of
 *   a closed list („im Mai“, „im Jan.“, „im Ernst“, „im kommenden Mai“; never „im unternehmen
 *   Jana“, „ins gebäude Max“); after „am“, „ein“, „zum“ … it is replaced („das liegt am Max“,
 *   „eine Jana aus dem Einkauf“), and so is any part
 *   after „am besten“, „zum einen“, „außer“, „namens“ and the like, „der Max“ and „Bisher macht
 *   das Jana“. „Max.“ or „Min.“ at a sentence's start before a quantity its clause holds alone
 *   is the abbreviation („Max. 3 Tage“, „Max. 3 Tage im Wareneingang“; not „Hm. Max. 3 Leute
 *   helfen ihm.“). A part several entries share with different roles becomes „[Person]“
 *   (`part-shared`); a part also written in lower case or in capitals, found in such a noun
 *   position or as „Max.“, and a name of one word, give `part-common`; a name with a word of two
 *   letters, never masked alone, gives `part-short`; a label whose person is unclear (a further
 *   side or bracket is masked too, or it names a place only, so none of its words is) gives
 *   `label-name-unclear` (all warnings name the entry by index, never the word).
 *
 * Round 9 of the review of step 4, as round 10 closed it (R9-PREP-PLAIN-REGRESSION): `prep`
 * matches a name of one word by its `plainKey` alone („Muller“, „Bjorn“) unless the word is an
 * ordinary German word („Schon“, „Bar“: `labels.ts` `isCommonWord`) or a name that is no given
 * name stands right after an article or a determiner („Der Schutz der Ware“, „der Graf“:
 * `plainNounAt`), and always in a strong name position (`plainStrong`: after a title such as
 * „Herr“ or „Dr.“, or next to a word of the same entry: „Herr Schutz“, „Kai Bar“); a word so kept
 * gives its entry `part-common` (P1); the exact key masks as before. Round 11
 * (R10-PREP-COMMON-PLAIN, R10-PREP-PLAIN-OVERMASK-SILENT): the ordinary word is read as written,
 * by its exact key only (`labels.ts` `isCommonSpelling`: „Schon“, never „Frohlich“ for
 * „fröhlich“); every such word replaced outside a strong position gives its entry `plain-masked`
 * ({@link TermIndex.plainMasked}), and an entry with `plain: false` keeps its words there
 * (`part-common`), so no word is lost silently. `scan` keeps both keys everywhere and reads parts
 * in lower case too unless they are common words (`lowerParts`, `labels.ts` `isCommonWord`), and
 * {@link SpelledNames} reads a name across any run of non-letters, hyphenated before a break or
 * spaced letter by letter („Muster- mann“, „Muster*mann“, „M u s t e r m a n n“). `aa` folds as
 * `a` beside the umlauts' spellings (`../alphabet.ts`), so „Aangstrom“ is „Ångström“.
 *
 * Pure, no I/O.
 */
import { unaccented } from '../alphabet.ts';

import {
  allCaps,
  cleanLabel,
  GENERIC_WORDS,
  isCommonSpelling,
  isCommonWord,
  isFunctionWord,
  isOneWordName,
  isPlace,
  labelNames,
  lower,
  nameCased,
  nameKey,
  ORG_WORDS,
  plainKey,
  PARTICLES,
  PLACE_WORDS,
  ROOM_WORDS,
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
  /** The words by their second key (`labels.ts` `plainKey`, round 8): either key matches. */
  plain: string[];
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
  /**
   * A part that is an ordinary German word in lower case (`labels.ts` `isCommonWord`: „Klein“,
   * „Schön“): `scan` matches it with a capital only, as `prep` does every part (round 9).
   */
  common: boolean;
  /**
   * Whether `prep` replaces a match of this term of one word by `plainKey` alone outside a strong
   * name position (round 11 of the review of step 4): `false` when every entry it comes from says
   * `plain: false` (`roles.ts`), so a word several entries share keeps the safe side.
   */
  plainAnywhere: boolean;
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

/** A full term from `text`, or `null` when it holds no word (`plain`: its entry's `plain`). */
function fullTerm(
  text: string,
  token: string,
  kind: TermKind,
  entry: string,
  plain = true,
): Term | null {
  const words = wordsOf(text);
  if (words.length === 0) return null;
  const gaps = words.slice(1).map((w, i) => {
    const sep = text.slice((words[i] as Word).end, w.start);
    return LIGHT.test(sep) ? null : sep.replace(/\s+/gu, ' ');
  });
  const tail = /^[)\]]*/u.exec(text.slice((words.at(-1) as Word).end))?.[0] ?? '';
  return {
    words: words.map((w) => nameKey(w.value)),
    plain: words.map((w) => plainKey(w.value)),
    gaps,
    mode: 'ci',
    tail,
    token,
    kind,
    entries: [entry],
    part: false,
    given: false,
    common: false,
    plainAnywhere: plain,
    length: text.length,
  };
}

/** What a term matches: two terms with the same signature match the same words. */
const signature = (t: Term): string =>
  [t.mode, t.tail, t.words.join('\u0000'), t.gaps.join('\u0000')].join('\u0001');

const partTerm = (
  part: string,
  given: boolean,
  token: string,
  entry: string,
  plain: boolean,
): Term => ({
  words: [nameKey(part)],
  plain: [plainKey(part)],
  gaps: [],
  mode: 'cs',
  tail: '',
  token,
  kind: 'names',
  entries: [entry],
  part: true,
  given,
  common: isCommonWord(part),
  plainAnywhere: plain,
  length: part.length,
});

/**
 * The words of the role file's roles that name a function (`nameKey`, `labels.ts`
 * `isFunctionWord`): a label's further side or bracket that holds one and starts with a
 * function's word is a clear person's department, no name („Max Mustermann | Disposition
 * Nordwind“, `labels.ts` `labelNames`). Every other side that looks like a name is masked, also
 * one holding a role's word („Thomas Halle“, „Anna von der Heide“ beside the roles
 * „Schichtleitung Halle 2“ and „Assistenz der Geschäftsführung“), and the role check then
 * refuses a role holding its word.
 */
export function roleWordsOf(roles: Roles): Set<string> {
  return new Set(
    [...roles.speakers.map((s) => s.role), ...roles.names.map((n) => n.role)].flatMap((r) =>
      r === null
        ? []
        : wordsOf(r)
            .filter((w) => isFunctionWord(w.value))
            .map((w) => nameKey(w.value)),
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
  const full = (form: string, token: string, entry: string, plain: boolean) => {
    const t = fullTerm(form, token, 'names', entry, plain);
    if (t !== null && !seen.has(signature(t))) push(t);
  };
  /** Single words written as names (a spelling, an entry): a part equal to one of them yields. */
  const explicitWords = new Set<string>();
  const parts: { part: string; given: boolean; token: string; entry: string; plain: boolean }[] =
    [];
  /** The full terms, parts and warnings of one entry's label or name; its names. */
  const nameEntry = (
    name: string,
    token: string,
    entry: string,
    withParts: boolean,
    plain: boolean,
  ) => {
    const found = labelNames(name, roleWords);
    // its names as people say them: „Erika Mustermann“ of „Erika Mustermann (Nordwind Handel
    // GmbH)“, of „Mustermann, Erika“ and of „Gast (Erika Mustermann)“
    for (const n of found.names) {
      for (const form of new Set([n.text, n.spoken])) {
        if (wordsOf(form).length >= 2) full(form, token, entry, plain);
      }
    }
    if (withParts) {
      for (const p of found.parts) parts.push({ ...p, token, entry, plain });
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
      full(s.label, token, s.entry, s.plain);
      const found = nameEntry(s.label, token, s.entry, s.parts, s.plain);
      // the person's name of one word („Lager (Nordwind)“, a room) may be a noun: worth a look
      if (s.parts && found.parts.length > 0 && wordsOf(found.names[0]?.text ?? '').length === 1) {
        warn('part-common', s.entry);
      }
    } else if (s.parts) {
      // a label of one word is its own name part whatever its length (Zoom's „Max“, „Bo“,
      // „O'Brien“), unless it is a meeting tool's word („Interviewer“); it may be a noun: worth a
      // look. A function or place („Lager“, „Einkauf“) names no person: replaced as a label only
      // (or when listed under names), and worth a look too
      const word = words[0]?.value ?? '';
      if (isOneWordName(word)) {
        parts.push({ part: word, given: true, token, entry: s.entry, plain: s.plain });
        warn('part-common', s.entry);
      } else if (isPlace(word)) {
        warn('label-name-unclear', s.entry);
      }
    }
    // its names: each a full term, and a name of two words or more its parts too, also under
    // `parts: false` (a label that holds its role's word lists its person here: „Erika“ alone
    // is replaced then)
    for (const n of s.names) {
      const t = fullTerm(n, token, 'names', s.entry, s.plain);
      if (t === null) continue;
      push(t);
      if (t.words.length === 1) explicitWords.add(t.words[0] as string);
      else nameEntry(n, token, s.entry, true, s.plain);
    }
  }
  for (const n of roles.names) {
    const token = roleToken(n.role);
    const t = fullTerm(n.name, token, 'names', n.entry, n.plain);
    if (t === null) continue;
    push(t);
    if (t.words.length === 1) explicitWords.add(t.words[0] as string);
    else nameEntry(n.name, token, n.entry, n.parts, n.plain);
  }

  // parts: one term per word; a word of several roles is „[Person]“
  const byWord = new Map<string, Term>();
  for (const { part, given, token, entry, plain } of parts) {
    const key = nameKey(part);
    if (explicitWords.has(key)) continue;
    const known = byWord.get(key);
    if (known === undefined) {
      byWord.set(key, partTerm(part, given, token, entry, plain));
      continue;
    }
    known.given ||= given;
    // (kept by its plain spelling only when every entry that shares it says `plain: false`)
    known.plainAnywhere ||= plain;
    if (!known.entries.includes(entry)) known.entries.push(entry);
    if (known.token !== token) {
      known.token = '[Person]';
      for (const e of known.entries) warn('part-shared', e);
    }
  }
  // the text's words by key, once (a transcript may hold many words, a role file many parts);
  // a word whose second key is a part's (`plainKey`, round 8) counts for that part too
  const textWords = text === '' ? [] : wordsOf(text);
  const byPlain = new Map<string, string[]>();
  for (const [key, t] of byWord) {
    const plain = t.plain[0] ?? '';
    byPlain.set(plain, [...(byPlain.get(plain) ?? []), key]);
  }
  const byKey = new Map<string, number[]>();
  textWords.forEach((w, i) => {
    const own = nameKey(w.value);
    for (const key of new Set([own, ...(byPlain.get(plainKey(w.value)) ?? [])])) {
      if (!byWord.has(key)) continue;
      const list = byKey.get(key) ?? [];
      list.push(i);
      byKey.set(key, list);
    }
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
  [
    'im',
    [
      'übrigen',
      'wesentlichen',
      'allgemeinen',
      'grunde',
      'einzelnen',
      'folgenden',
      'besonderen',
      'voraus',
      'vorhinein',
      'nachhinein',
      'vorfeld',
      'zweifel',
      'moment',
      'regelfall',
      'normalfall',
      'prinzip',
      'schnitt',
      'durchschnitt',
      'endeffekt',
      'anschluss',
      'nachgang',
      'gegenteil',
      'falle',
      'zuge',
    ],
  ],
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
 * The markers of {@link NOUN_MARKERS} that never stand before a person's name, not even
 * colloquially („im Mai“, „ins neue Lager“; but „eine Jana aus dem Einkauf“, „das liegt am Max“,
 * „ich geh zum Max“): a given name stays only after these („im Ernst“, „im Jan.“).
 */
export const PLACE_MARKERS: readonly string[] = ['im', 'ins'];

/**
 * The marker (lower case) when the word at `i` stands where only a noun does („im Lager“, „im
 * neuen Lager“), not after an adverb or pronoun such a marker starts („zum einen Mustermann“, „am
 * besten Mustermann“); else `null`.
 */
export function nounMarkerAt(text: string, words: readonly Word[], i: number): string | null {
  const prev = words[i - 1];
  const word = words[i] as Word;
  if (prev === undefined || !spaced(text, prev, word)) return null;
  const p = lower(prev.value);
  const before = words[i - 2];
  const b = before !== undefined && spaced(text, before, prev) ? lower(before.value) : null;
  if (NOUN_MARKERS.includes(p)) {
    return b !== null && NO_NOUN_AFTER.get(b)?.includes(p) === true ? null : p;
  }
  if (b === null || !NOUN_MARKERS.includes(b) || !isLowerWord(prev.value)) return null;
  if (NO_NOUN_WORDS.includes(p) || NO_NOUN_AFTER.get(b)?.includes(p) === true) return null;
  return b === 'am' && /^\p{Ll}+sten$/u.test(p) && !ORDINALS.includes(p) ? null : b;
}

/** Whether the word at `i` stands where only a noun does ({@link nounMarkerAt}). */
export const inNounPosition = (text: string, words: readonly Word[], i: number): boolean =>
  nounMarkerAt(text, words, i) !== null;

/**
 * The inflected adjectives of time, order and age that stand between „im“ or „ins“ and a noun
 * that is a given name too („im kommenden Mai“, „im letzten August“, „im nächsten Jan.“, „ins
 * neue Jan-Lager“): a closed list, by its marker („im“ takes „-en“, „ins“ „-e“). After any other
 * lower-case word („im oktober Jana“, „im unternehmen Jana“, „ins gebäude Jana“, „im ganzen
 * Jana“) a given name is a person's and replaced.
 */
const ADJECTIVES_BEFORE_GIVEN: ReadonlyMap<string, readonly string[]> = new Map([
  [
    'im',
    [
      'kommenden',
      'nächsten',
      'letzten',
      'vergangenen',
      'laufenden',
      'vorigen',
      'frühen',
      'späten',
      'ersten',
      'zweiten',
      'dritten',
      'vierten',
      'neuen',
      'alten',
    ],
  ],
  [
    'ins',
    [
      'kommende',
      'nächste',
      'letzte',
      'laufende',
      'frühe',
      'späte',
      'erste',
      'zweite',
      'dritte',
      'vierte',
      'neue',
      'alte',
    ],
  ],
]);

/**
 * Whether the part `t` at word `i` is a noun, not a name: a surname part in any noun position, a
 * given name only right after „im“ or „ins“ ({@link PLACE_MARKERS}) or after one of the
 * adjectives {@link ADJECTIVES_BEFORE_GIVEN} between („im kommenden Mai“, „ins neue Jan-Lager“),
 * never after another word in lower case („im oktober Jana“, „im lager Max“, „im unternehmen
 * Jana“, „ins gebäude Jana“, „im voraus Jana“, „im ganzen Jana“).
 */
function nounAt(t: Term, text: string, words: readonly Word[], i: number): boolean {
  const marker = nounMarkerAt(text, words, i);
  if (marker === null) return false;
  if (!t.given) return true;
  if (!PLACE_MARKERS.includes(marker)) return false;
  const prev = lower((words[i - 1] as Word).value);
  if (PLACE_MARKERS.includes(prev)) return true;
  return ADJECTIVES_BEFORE_GIVEN.get(marker)?.includes(prev) === true;
}

/**
 * The articles and determiners besides {@link NOUN_MARKERS} that stand right before a noun (round
 * 10 of the review of step 4, R9-PREP-PLAIN-REGRESSION): the definite articles, the prepositions
 * with an article and the demonstratives. {@link plainNounAt} reads them for a word that matches
 * a name of one word by `plainKey` only („Der Schutz der Ware“ for a listed „Schütz“, „der Graf“
 * for „Gräf“); a match by the exact key keeps the narrow rule of {@link nounAt} („der Max“ is how
 * many people speak). Directly before the word only: after „das“, „die“ or „der“ a lower-case
 * word may be a verb („Das wollte Bjorn so“), so no adjective is read between.
 */
const PLAIN_NOUN_MARKERS: readonly string[] = [
  'der',
  'die',
  'das',
  'den',
  'dem',
  'des',
  'zur',
  'vom',
  'beim',
  'aufs',
  'fürs',
  'ums',
  'durchs',
  'übers',
  'unters',
  'vors',
  'hinters',
  'dieser',
  'diese',
  'dieses',
  'diesem',
  'diesen',
  'jener',
  'jene',
  'jenes',
  'jenem',
  'jenen',
  'jeder',
  'jede',
  'jedes',
  'jedem',
  'jeden',
];

/**
 * Whether the term `t` of one word, matched by `plainKey` only at word `i`, stands where a noun
 * does, as {@link nounAt} reads it with the markers of {@link PLAIN_NOUN_MARKERS} added (round 10,
 * R9-PREP-PLAIN-REGRESSION): a name that is no given name right after an article or a determiner
 * („Der Schutz“, „der Graf“, „die Muller-Halle“); a given name only where {@link nounAt} keeps it
 * (after „im“ or „ins“), so „der Bjorn“ is replaced.
 */
function plainNounAt(t: Term, text: string, words: readonly Word[], i: number): boolean {
  if (t.given) return false;
  const prev = words[i - 1];
  if (prev === undefined || !spaced(text, prev, words[i] as Word)) return false;
  const p = lower(prev.value);
  return PLAIN_NOUN_MARKERS.includes(p) || NOUN_MARKERS.includes(p);
}

/** Name parts that are also abbreviations before a quantity („Max. 3 Tage“, „Min. 50“). */
export const ABBREVIATIONS: readonly string[] = ['max', 'min'];
/** The parts a number written as a word is made of, lower-case. */
const NUMBER_PARTS: readonly string[] = [
  'anderthalb',
  'einhalb',
  'halb',
  'hundert',
  'tausend',
  'zwölf',
  'zwanzig',
  'dreißig',
  'sechzig',
  'siebzig',
  'sieben',
  'sechs',
  'sech',
  'sieb',
  'zwei',
  'drei',
  'vier',
  'fünf',
  'acht',
  'neun',
  'zehn',
  'elf',
  'eine',
  'ein',
  'zig',
  'und',
];
/**
 * Whether `word` is a number written as a word, lower-case („drei“, „zweihundert“,
 * „anderthalb“): a run of {@link NUMBER_PARTS}. A pass over the positions the parts reach, linear
 * in the word's length; a regex `(?:…|einhalb|ein|halb|…)+` backtracks exponentially on
 * „einhalbeinhalb…x“, since its parts overlap.
 */
export function isNumberWord(word: string): boolean {
  if (word === '') return false;
  const reached = new Uint8Array(word.length + 1);
  reached[0] = 1;
  for (let i = 0; i < word.length; i++) {
    if (reached[i] === 0) continue;
    for (const part of NUMBER_PARTS) if (word.startsWith(part, i)) reached[i + part.length] = 1;
  }
  return reached[word.length] === 1;
}

/** After „Max“: its period and a number or a range („. 3“, „. 3,5“, „. 3–4“, „. 3 bis 4“). */
const QUANTITY =
  /\.[^\S\n]+\p{N}+(?:[.,]\p{N}+)*(?:[^\S\n]*(?:[–—-]|bis)[^\S\n]*\p{N}+(?:[.,]\p{N}+)*)?/uy;
/** Where a quantity's sentence or clause ends. */
const CLAUSE_END = '.,;:!?)…–—\n';
/** A word or a unit after a quantity. */
const FRAGMENT_WORD = /[\p{L}\p{N}%°€/]+/uy;
/**
 * Lower-case words a quantity's fragment may hold besides nouns: prepositions, articles, units
 * („3 Tage im Wareneingang“, „50 kg pro Palette“), never a verb („3 Leute helfen“).
 */
const FRAGMENT_WORDS: ReadonlySet<string> = new Set([
  'im',
  'in',
  'ins',
  'am',
  'an',
  'auf',
  'aus',
  'bei',
  'beim',
  'bis',
  'für',
  'je',
  'pro',
  'zum',
  'zur',
  'vor',
  'nach',
  'ab',
  'über',
  'unter',
  'mit',
  'ohne',
  'à',
  'der',
  'die',
  'das',
  'dem',
  'den',
  'des',
  'ein',
  'eine',
  'einer',
  'einem',
  'einen',
  'und',
  'oder',
  'kg',
  'g',
  't',
  'l',
  'm',
  'cm',
  'mm',
  'km',
  'h',
  'min',
  'std',
  'stk',
  'sek',
  'mal',
]);
/** Most characters after the quantity read for its clause's end (linear: a bounded look). */
const FRAGMENT_CHARS = 60;

/**
 * Whether a period and a quantity follow at `at` that are all their clause holds: the number, at
 * most nouns, units, prepositions and articles, then a clause's end within
 * {@link FRAGMENT_CHARS} („. 3 Tage.“, „. 3–4 Std., dann …“, „. 3 Tage im Wareneingang“), not a
 * sentence of its own („. 3 Leute helfen ihm.“).
 */
function quantityOnly(text: string, at: number): boolean {
  QUANTITY.lastIndex = at;
  if (!QUANTITY.test(text)) return false;
  let i = QUANTITY.lastIndex;
  const limit = i + FRAGMENT_CHARS;
  for (;;) {
    while (i < text.length && /[^\S\n]/u.test(text.charAt(i))) i++;
    if (i >= text.length || CLAUSE_END.includes(text.charAt(i))) return true;
    if (i >= limit) return false;
    FRAGMENT_WORD.lastIndex = i;
    const word = FRAGMENT_WORD.exec(text)?.[0];
    if (word === undefined) return false;
    if (/^\p{Ll}/u.test(word) && !FRAGMENT_WORDS.has(word) && !isNumberWord(word)) {
      return false;
    }
    i += word.length;
  }
}

/**
 * Whether the word at `i` is the abbreviation „Max.“ or „Min.“ before a quantity, not a name: with
 * its period and then a lower-case number word („Max. drei Tage“), or at a sentence's start
 * before a quantity its clause holds alone ({@link quantityOnly}: „Wie lange? Max. 3 Tage.“,
 * „Max. 3 Tage im Wareneingang“). „Max 3 Tage“ without the period, „Frag Max. 3 Leute fehlen“
 * and „Hm. Max. 3 Leute helfen ihm.“ stay names (a dative name before a number, a name ending a
 * sentence before one that starts with a digit). Looks back over the spaces before the word and
 * a bounded way ahead only, so a text of many „Max.“ costs linear time.
 */
export function abbreviationAt(text: string, words: readonly Word[], i: number): boolean {
  const w = words[i] as Word;
  if (!ABBREVIATIONS.includes(nameKey(w.value))) return false;
  const next = /^\.[^\S\n]+([\p{L}\p{N}]+)/u.exec(text.slice(w.end, w.end + 40))?.[1];
  if (next === undefined) return false;
  if (/^\p{Ll}/u.test(next)) return isNumberWord(next);
  if (!/^\p{N}/u.test(next)) return false;
  if (!quantityOnly(text, w.end)) return false;
  // a sentence's start: the text's or a line's, or after a sentence's end or a bullet
  let j = w.start - 1;
  for (; j >= 0 && /\s/u.test(text.charAt(j)); j--) if (text.charAt(j) === '\n') return true;
  return j < 0 || '.!?:;…(•*–—-'.includes(text.charAt(j));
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
/**
 * A key function remembered per distinct word (bounded: cleared at {@link MEMO_SIZE} entries), so
 * a word a text repeats („a/a/a/…“ of a deep path, the „und“ of a transcript) is folded once.
 */
function memo(fn: (word: string) => string): (word: string) => string {
  let cache = new Map<string, string>();
  return (word) => {
    let key = cache.get(word);
    if (key === undefined) {
      key = fn(word);
      if (cache.size >= MEMO_SIZE) cache = new Map();
      cache.set(word, key);
    }
    return key;
  };
}
/** The most words {@link memo} remembers. */
const MEMO_SIZE = 1 << 16;
const nameKeyOf = memo(nameKey);
const plainKeyOf = memo(plainKey);
const unaccentedOf = memo(unaccented);

function withoutGenitive(key: string): string | null {
  if (key.endsWith("'s")) return key.slice(0, -2);
  if (key.length > 1 && key.endsWith('s')) return key.slice(0, -1);
  return null;
}

/** How a {@link TermIndex} matches (see its constructor). */
export interface TermIndexOptions {
  /** Name parts match in any case (the role check: a role „erika“ holds a name too). */
  anyCase?: boolean;
  /**
   * `prep` (round 9 of the review of step 4, P1-PLAINKEY-OVERMASK; round 10,
   * R9-PREP-PLAIN-REGRESSION): a term of one word that matches a word by `plainKey` only
   * („Schutz“ for „Schütz“, „Bar“ for „Bär“, „Muller“ for „Müller“) matches unless the word is an
   * ordinary German word (`labels.ts` `isCommonWord`: „Schon“, „Bar“) or stands in a noun position
   * ({@link plainNounAt}: „Der Schutz“, „der Graf“), and in a strong name position
   * ({@link TermIndex.strongAt}: „Herr Schutz“, „Kai Bar“) always; each word so kept names its
   * entries in {@link TermIndex.plainKept}. By `nameKey` it matches as before. Round 11
   * (R10-PREP-COMMON-PLAIN, R10-PREP-PLAIN-OVERMASK-SILENT): the ordinary word is the word as
   * written (`labels.ts` `isCommonSpelling`, by its exact key: „Schon“, not „Frohlich“); a term
   * whose entries all say `plain: false` (`Term.plainAnywhere`) keeps the word outside a strong
   * position too; each word replaced by `plainKey` alone outside a strong position names its
   * entries in {@link TermIndex.plainMasked}.
   */
  plainStrong?: boolean;
  /**
   * `scan` (round 9, NAME-SCAN-MISSES): a name part also matches written in lower case
   * („mustermann“), unless it is an ordinary German word (`Term.common`: „klein“, „schön“).
   */
  lowerParts?: boolean;
}

/** The terms indexed by their first word. */
export class TermIndex {
  private readonly byFirst = new Map<string, Term[]>();
  /** Each term's place in `terms` (ties of a length and a position keep the file's order). */
  private readonly order = new Map<Term, number>();
  readonly terms: readonly Term[];
  private readonly anyCase: boolean;
  private readonly plainStrong: boolean;
  private readonly lowerParts: boolean;
  /** Per entry (`speakers[0]`): the keys (`nameKey`, `plainKey`) of the words of its names. */
  private readonly entryKeys = new Map<string, Set<string>>();
  /**
   * With `plainStrong`: the entries of the terms a word matched by `plainKey` only and was kept
   * for (an ordinary word or a noun position, round 10), over every call of {@link find}, for
   * `prep`'s warning `part-common`; never the word.
   */
  readonly plainKept = new Set<string>();
  /**
   * With `plainStrong`: the entries of the terms a word matched by `plainKey` only and was
   * replaced for outside a strong name position (round 11, R10-PREP-PLAIN-OVERMASK-SILENT), over
   * every call of {@link find}, for `prep`'s warning `plain-masked`; never the word.
   */
  readonly plainMasked = new Set<string>();

  constructor(terms: readonly Term[], options: TermIndexOptions = {}) {
    this.terms = terms;
    this.anyCase = options.anyCase === true;
    this.plainStrong = options.plainStrong === true;
    this.lowerParts = options.lowerParts === true;
    terms.forEach((t, i) => this.order.set(t, i));
    for (const t of terms) {
      // (by both keys of its first word: a word of the text is looked up by both)
      for (const key of new Set([t.words[0] ?? '', t.plain[0] ?? ''])) {
        const list = this.byFirst.get(key) ?? [];
        list.push(t);
        this.byFirst.set(key, list);
      }
      if (t.kind !== 'names') continue;
      for (const e of t.entries) {
        const keys = this.entryKeys.get(e) ?? new Set<string>();
        for (const k of [...t.words, ...t.plain]) keys.add(k);
        this.entryKeys.set(e, keys);
      }
    }
  }

  /**
   * Every term found in `text`, non-overlapping, longest term first, then by position;
   * `free(start, end)` says whether a span is still unmasked (earlier steps' spans are skipped).
   */
  find(text: string, free: (start: number, end: number) => boolean = () => true): Found[] {
    if (this.terms.length === 0 || text === '') return [];
    const words = wordsOf(text);
    const candidates: Found[] = [];
    /** Words kept by `plainKey` only (round 10): their entries count unless a term takes the word. */
    const kept: Found[] = [];
    /** The candidates replaced by `plainKey` alone outside a strong position (round 11). */
    const plainOnly = new Set<Found>();
    words.forEach((w, i) => {
      const own = nameKeyOf(w.value);
      const plain = plainKeyOf(w.value);
      const lists: Term[][] = [];
      for (const key of [own, withoutGenitive(own), plain, withoutGenitive(plain)]) {
        const list = key === null ? undefined : this.byFirst.get(key);
        if (list !== undefined && !lists.includes(list)) lists.push(list);
      }
      if (lists.length === 0) return;
      // (a term listed under both keys of the word is tried once)
      const tried = new Set<Term>();
      for (const list of lists) {
        for (const t of list) {
          if (tried.has(t)) continue;
          tried.add(t);
          const match = this.matchAt(t, text, words, i);
          if (match === null) continue;
          if (t.part && nounAt(t, text, words, i)) continue;
          if (t.part && abbreviationAt(text, words, i)) continue;
          const found: Found = { start: w.start, end: match.end, term: t };
          if (
            this.plainStrong &&
            match.plainOnly &&
            t.words.length === 1 &&
            !this.strongAt(t, text, words, i)
          ) {
            // an ordinary word as written, a noun after an article, or an entry whose plain
            // spellings stand alone (`plain: false`): kept, `part-common`; else replaced,
            // `plain-masked` (round 11)
            if (isCommonSpelling(w.value) || plainNounAt(t, text, words, i) || !t.plainAnywhere) {
              kept.push(found);
              continue;
            }
            plainOnly.add(found);
          }
          candidates.push(found);
        }
      }
    });
    // (per call: the candidates only, never every term of the role file)
    candidates.sort(
      (a, b) =>
        b.term.length - a.term.length ||
        a.start - b.start ||
        (this.order.get(a.term) ?? 0) - (this.order.get(b.term) ?? 0),
    );
    const taken = new Uint8Array(text.length);
    const out: Found[] = [];
    for (const c of candidates) {
      if (!free(c.start, c.end) || taken.subarray(c.start, c.end).includes(1)) continue;
      taken.fill(1, c.start, c.end);
      out.push(c);
      if (plainOnly.has(c)) for (const e of c.term.entries) this.plainMasked.add(e);
    }
    for (const k of kept) {
      if (!free(k.start, k.end) || taken.subarray(k.start, k.end).includes(1)) continue;
      for (const e of k.term.entries) this.plainKept.add(e);
    }
    return out.sort((a, b) => a.start - b.start);
  }

  /**
   * A strong name position for the word at `i` (round 9, P1-PLAINKEY-OVERMASK): right after a
   * title („Herr Schutz“, „Frau Dr. Bar“), or directly next to another word of a name of the same
   * entry, by either key and written with a capital, joined by a space or a hyphen („Tobias
   * Schutz“, „Schutz, Tobias“ is not: a comma stands between). Looks at the two neighbours only.
   */
  strongAt(t: Term, text: string, words: readonly Word[], i: number): boolean {
    const w = words[i] as Word;
    const prev = words[i - 1];
    if (
      prev !== undefined &&
      TITLE_WORDS.includes(nameKeyOf(prev.value)) &&
      /^\.?\s{1,2}$/u.test(text.slice(prev.end, w.start))
    ) {
      return true;
    }
    for (const j of [i - 1, i + 1]) {
      const n = words[j];
      if (n === undefined || !nameCased(n.value)) continue;
      const sep = j < i ? text.slice(n.end, w.start) : text.slice(w.end, n.start);
      if (!LIGHT.test(sep) || sep.length > 3) continue;
      const keys = [nameKeyOf(n.value), plainKeyOf(n.value)];
      if (t.entries.some((e) => keys.some((k) => this.entryKeys.get(e)?.has(k) === true))) {
        return true;
      }
    }
    return false;
  }

  /** 0: no match; 1: by `nameKey`; 2: by `plainKey` only. */
  private wordMatches(t: Term, k: number, value: string, last: boolean): 0 | 1 | 2 {
    const key = nameKeyOf(value);
    const byKey = key === t.words[k] || (last && withoutGenitive(key) === t.words[k]);
    if (!byKey) {
      const plain = plainKeyOf(value);
      if (plain !== t.plain[k] && !(last && withoutGenitive(plain) === t.plain[k])) return 0;
    }
    const cased =
      t.mode === 'ci' ||
      this.anyCase ||
      nameCased(value) ||
      (this.lowerParts && t.part && !t.common);
    if (!cased) return 0;
    return byKey ? 1 : 2;
  }

  private matchAt(
    t: Term,
    text: string,
    words: readonly Word[],
    i: number,
  ): { end: number; plainOnly: boolean } | null {
    const n = t.words.length;
    let plainOnly = false;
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
      const how = this.wordMatches(t, k, w.value, k === n - 1);
      if (how === 0) return null;
      if (how === 2) plainOnly = true;
    }
    const end = (words[i + n - 1] as Word).end;
    return {
      end: t.tail !== '' && text.startsWith(t.tail, end) ? end + t.tail.length : end,
      plainOnly,
    };
  }
}

/** The letter runs of `text` as written (`2026-10-27-erika_mustermann.vtt` → erika, mustermann, vtt). */
const rawRuns = (text: string): string[] =>
  [...cleanLabel(text).matchAll(/[\p{L}\p{M}]+/gu)].map((m) => m[0]);

/** Words of a label that name no person alone (by `nameKey`): titles, particles, a meeting tool's, an organisation's word, a room or a place. */
const NO_NAME_KEYS: ReadonlySet<string> = new Set(
  [...TITLE_WORDS, ...PARTICLES, ...GENERIC_WORDS, ...ORG_WORDS, ...ROOM_WORDS, ...PLACE_WORDS].map(
    (w) => nameKey(w),
  ),
);

/** A node of {@link JoinedNames}' trie: the next letters, and whether a name ends here. */
interface TrieNode {
  next: Map<string, TrieNode>;
  end: boolean;
}

/**
 * The names' letters in a row, read across the run boundaries of a text (round 8 of the review
 * of step 4, R7-SPLIT-WORDS): a name of the role file matches consecutive letter runs of the text
 * whose letters in a row are the name's letters in a row (its words joined, also with a genitive
 * `s`), starting at a run's start and ending at a run's end, whatever splits them: „Muster-mann“,
 * „Muster.mann“ and „2026-10-27-Muster-mann.facts.yaml“ for „Mustermann“, „jana-bei-spiel“ and
 * „janabeispiel“ for „Jana Beispiel“. Two tries, one per key: `nameKey` (a run's key is its
 * letters' keys in a row, so the runs' keys are walked one after the other) and `plainKey`, whose
 * spellings `ae`, `oe`, `ue` are read across the boundaries too (an `e` after `a`, `o` or `u` is
 * dropped as {@link plainFold}'s pass drops it). Linear in the text for a role file: from each
 * run the walk follows the trie, at most the longest name's letters.
 */
class JoinedNames {
  private readonly byKey: TrieNode = { next: new Map(), end: false };
  private readonly byPlain: TrieNode = { next: new Map(), end: false };

  /** Adds a name by its runs as written. */
  add(runs: readonly string[]): void {
    const insert = (root: TrieNode, letters: string) => {
      for (const word of [letters, `${letters}s`]) {
        let node = root;
        for (const c of word) {
          let next = node.next.get(c);
          if (next === undefined) {
            next = { next: new Map(), end: false };
            node.next.set(c, next);
          }
          node = next;
        }
        node.end = true;
      }
    };
    insert(this.byKey, runs.map((r) => nameKey(r)).join(''));
    insert(this.byPlain, plainKey(runs.join('')));
  }

  /** Whether consecutive runs of `runs` (as written) spell a name, by either key. */
  holds(runs: readonly string[], keys: readonly string[]): boolean {
    if (this.byKey.next.size === 0) return false;
    const plain = runs.map(unaccentedOf);
    for (let i = 0; i < runs.length; i++) {
      if (this.walk(this.byKey, keys, i, false) || this.walk(this.byPlain, plain, i, true)) {
        return true;
      }
    }
    return false;
  }

  /** The walk from run `i` (`spelled`: an `e` after `a`, `o` or `u`, an `a` after `a` dropped across the runs). */
  private walk(root: TrieNode, runs: readonly string[], i: number, spelled: boolean): boolean {
    let node: TrieNode | undefined = root;
    let previous = '';
    for (let j = i; j < runs.length; j++) {
      for (const c of runs[j] as string) {
        // (as {@link plainFold}'s pass: an `e` after `a`, `o`, `u` and an `a` after `a` that
        // was kept; round 9 adds `aa`)
        const dropped =
          spelled &&
          ((c === 'e' && (previous === 'a' || previous === 'o' || previous === 'u')) ||
            (c === 'a' && previous === 'a'));
        previous = dropped ? '' : c;
        if (dropped) continue;
        node = node.next.get(c);
        if (node === undefined) return false;
      }
      if (node.end) return true;
    }
    return false;
  }
}

/** A node of {@link SpelledNames}' tries: the next letters, and how a name ending here matches. */
interface SpellNode {
  next: Map<string, SpellNode>;
  /** The terms whose letters (or with a genitive `s`) end here. */
  terms: Term[];
}

/** Hyphens and dashes (with U+00AD, which `../fold.ts` `visibles` reads as nothing or a space). */
const DASH_RUN =
  /^[\s\u00ad\u2010-\u2015\u2212-]*[\u00ad\u2010-\u2015\u2212-][\s\u00ad\u2010-\u2015\u2212-]*$/u;
/** A run of letters and their marks. */
const LETTER_RUN = /[\p{L}\p{M}]+/gu;
/** Most characters between two single letters that letter spacing puts there („M u s“, „M - u“). */
const SPACING_CHARS = 3;
/** A run of one letter, with the combining marks around it (round 11, R10-SPELLED-SPACED-MARKS). */
const ONE_LETTER = /^\p{M}*\p{L}\p{M}*$/u;

/**
 * The terms of a role file read across the separators a writer puts into a word (round 9 of the
 * review of step 4, NAME-SCAN-MISSES): a term matches two or more consecutive letter runs of a
 * prose text whose keys in a row (`nameKey`, or `plainKey`, run by run) are its words' keys in a
 * row, also with a genitive `s`, starting at a run's start and ending at a run's end, when each
 * separator between the runs is one a reader reads a word across: any run of characters without a
 * blank („Muster*mann“, „Muster|mann“, „Muster(mann“, „Muster°mann“, „Muster.mann“), a run of
 * blanks with a hyphen or dash in it (a word hyphenated before a line break or a space,
 * „Muster-\nmann“, „Muster- mann“), or, between two runs of one letter each, up to
 * {@link SPACING_CHARS} characters of any kind (letter spacing: „M u s t e r m a n n“,
 * „M-u-s-t-e-r-m-a-n-n“), counted between the runs of lone marks the separator holds, and a
 * letter with its combining marks one letter (round 11, R10-SPELLED-SPACED-MARKS:
 * „M  \u0301  u  \u0301  s …“, „M\u0301  u\u0301  s\u0301 …“). A name part matches written with a
 * capital only when it is an ordinary German word (`Term.common`), else in any case, as `scan`'s
 * prose (`TermIndexOptions` `lowerParts`); a term of one run is the prose matcher's
 * ({@link TermIndex.find}), with its rules for nouns and „Max.“. Boolean; linear in the text for
 * a role file: from each run the walk follows a trie, at most the longest term's letters.
 */
export class SpelledNames {
  private readonly byKey: SpellNode = { next: new Map(), terms: [] };
  private readonly byPlain: SpellNode = { next: new Map(), terms: [] };

  constructor(terms: readonly Term[]) {
    for (const t of terms) {
      this.insert(this.byKey, t.words.join(''), t);
      this.insert(this.byPlain, t.plain.join(''), t);
    }
  }

  private insert(root: SpellNode, letters: string, term: Term): void {
    if (letters === '') return;
    for (const word of [letters, `${letters}s`]) {
      let node = root;
      for (const c of word) {
        let next = node.next.get(c);
        if (next === undefined) {
          next = { next: new Map(), terms: [] };
          node.next.set(c, next);
        }
        node = next;
      }
      if (!node.terms.includes(term)) node.terms.push(term);
    }
  }

  /** Whether `text` (prose) holds a term spelled across two or more of its runs. */
  holds(text: string): boolean {
    if (this.byKey.next.size === 0) return false;
    /** The letter runs; `spacing`: the widest piece of the separator before it (between marks). */
    const runs: { start: number; end: number; value: string; spacing: number }[] = [];
    // (the end of the last run, a skipped one too, and the widest piece since the last kept one)
    let from = 0;
    let widest = 0;
    for (const m of text.matchAll(LETTER_RUN)) {
      const end = m.index + m[0].length;
      // a run whose keys are empty (a combining mark after no letter, „*\u0301“) is part of the
      // separator: walked as a run it would join on without a letter, from every start (round 10,
      // R9-SPELLED-QUADRATIC); the letter spacing is counted between such runs, as it was while
      // they were runs of their own (round 11, R10-SPELLED-SPACED-MARKS: „M  \u0301  u“)
      if (nameKeyOf(m[0]) === '' && plainKeyOf(m[0]) === '') {
        widest = Math.max(widest, m.index - from);
        from = end;
        continue;
      }
      runs.push({ start: m.index, end, value: m[0], spacing: Math.max(widest, m.index - from) });
      from = end;
      widest = 0;
    }
    // (per gap after run i: whether a reader reads the word on across it)
    const joins = new Uint8Array(runs.length);
    for (let i = 0; i + 1 < runs.length; i++) {
      const a = runs[i] as { end: number; value: string };
      const b = runs[i + 1] as { start: number; value: string; spacing: number };
      const sep = text.slice(a.end, b.start);
      const single = ONE_LETTER.test(a.value) && ONE_LETTER.test(b.value);
      joins[i] =
        !/\s/u.test(sep) || DASH_RUN.test(sep) || (single && b.spacing <= SPACING_CHARS) ? 1 : 0;
    }
    const keys = runs.map((r) => nameKeyOf(r.value));
    const plains = runs.map((r) => plainKeyOf(r.value));
    /** A name part spelled from run `i` stays in a noun position („Zum Bei-spiel“), as in prose. */
    let words: Word[] | null = null;
    let wordAt: Map<number, number> | null = null;
    const accepts = (t: Term, i: number, capital: boolean): boolean => {
      if (!t.part) return true;
      if (t.common && !capital) return false;
      words ??= wordsOf(text);
      wordAt ??= new Map(words.map((w, k) => [w.start, k]));
      const k = wordAt.get((runs[i] as { start: number }).start);
      return k === undefined || !nounAt(t, text, words, k);
    };
    for (let i = 0; i + 1 < runs.length; i++) {
      if (joins[i] === 0) continue;
      const capital = nameCased((runs[i] as { value: string }).value);
      for (const root of [this.byKey, this.byPlain]) {
        if (
          this.walk(root, root === this.byKey ? keys : plains, joins, i, (t) =>
            accepts(t, i, capital),
          )
        ) {
          return true;
        }
      }
    }
    return false;
  }

  /** The walk from run `i` across the joined gaps; a match spans two runs or more. */
  private walk(
    root: SpellNode,
    keys: readonly string[],
    joins: Uint8Array,
    i: number,
    accepts: (t: Term) => boolean,
  ): boolean {
    let node: SpellNode | undefined = root;
    for (let j = i; j < keys.length; j++) {
      // (each run walked takes a letter of the trie at least: linear)
      if (keys[j] === '') return false;
      for (const c of keys[j] as string) {
        node = node.next.get(c);
        if (node === undefined) return false;
      }
      if (j > i && node.terms.some(accepts)) return true;
      if (joins[j] === 0) return false;
    }
    return false;
  }
}

/**
 * The check whether a text (a file name, a path below `transcripts/` or `interviews/facts/`, an
 * identifier) holds a name or a literal of `roles`, for many texts: the role file's
 * names are read once. A name's letter runs in a row are what `prep` masks as a name: a speaker
 * label of two words or more and the names it holds (`labels.ts` `labelNames`), its name parts
 * (of an entry with parts) and its spellings, a label of one word that is its own name part
 * (`labels.ts` `isOneWordName`: „Max“, not „Interview“ or „Lager“), every `names` entry, its
 * names and parts, and every `mask` literal; a label's runs that name no person alone („Sprecher
 * 1“) count for nothing. Runs compare by `nameKey` and, since round 8 of the review of step 4, by
 * `plainKey` (a name written with its diacritics dropped, „bjorn-lovstad“), each also with a
 * genitive `s` („erikas-notizen“), in the text as written and split where the case changes
 * („ErikaMustermann“, „ERIKAMustermann“) (`name-in-file-name`, `scan`). With `joined` (the scan's
 * reading of what an agent wrote) a name also matches its letters in a row across the runs
 * ({@link JoinedNames}: „Muster-mann“, „jana-bei-spiel“).
 * Linear in the text (the names are indexed by their first run).
 */
export function namedCheck(
  roles: Roles,
  options: { joined?: boolean } = {},
): (text: string) => boolean {
  const roleWords = roleWordsOf(roles);
  const byFirst = new Map<string, string[][]>();
  const byFirstPlain = new Map<string, string[][]>();
  const joined = options.joined === true ? new JoinedNames() : null;
  const index = (map: Map<string, string[][]>, runs: string[]) => {
    const head = runs[0] as string;
    const list = map.get(head) ?? [];
    list.push(runs);
    map.set(head, list);
  };
  /** A name's runs (as written); a label's (not `explicit`) only when one of them may be a name. */
  const push = (raw: string[], explicit: boolean) => {
    if (raw.length === 0) return;
    const runs = raw.map((r) => nameKey(r));
    if (!explicit && runs.every((r) => r.length < 2 || NO_NAME_KEYS.has(r))) return;
    index(byFirst, runs);
    index(
      byFirstPlain,
      raw.map((r) => plainKey(r)),
    );
    joined?.add(raw);
  };
  const add = (name: string, parts: boolean) => {
    const found = labelNames(name, roleWords);
    for (const n of found.names) {
      for (const form of new Set([n.text, n.spoken])) {
        const runs = rawRuns(form);
        if (runs.length >= 2) push(runs, false);
      }
    }
    if (parts) for (const p of found.parts) push(rawRuns(p.part), false);
  };
  for (const s of roles.speakers) {
    if (wordsOf(s.label).length > 1) {
      push(rawRuns(s.label), false);
      add(s.label, s.parts);
    } else if (s.parts && isOneWordName(s.label)) {
      push(rawRuns(s.label), false);
    }
    for (const n of s.names) push(rawRuns(n), true);
  }
  for (const n of roles.names) {
    push(rawRuns(n.name), true);
    if (wordsOf(n.name).length > 1) add(n.name, n.parts);
  }
  for (const m of roles.mask) push(rawRuns(m.text), true);
  const holdsIn = (map: Map<string, string[][]>, runs: readonly string[]): boolean =>
    runs.some((r, i) =>
      (r.length > 1 && r.endsWith('s') ? [r, r.slice(0, -1)] : [r]).some((key) =>
        (map.get(key) ?? []).some((seq) =>
          seq.every((w, k) => runs[i + k] === w || runs[i + k] === `${w}s`),
        ),
      ),
    );
  const holds = (raw: readonly string[]): boolean => {
    const keys = raw.map(nameKeyOf);
    return (
      holdsIn(byFirst, keys) ||
      holdsIn(byFirstPlain, raw.map(plainKeyOf)) ||
      (joined !== null && joined.holds(raw, keys))
    );
  };
  return (text) => {
    if (byFirst.size === 0) return false;
    if (holds(rawRuns(text))) return true;
    // (split where the case changes, when it does)
    const split = text
      .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
      .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2');
    return split !== text && holds(rawRuns(split));
  };
}

/** Whether `text` holds a name or a literal of `roles` ({@link namedCheck}, for one text). */
export function namedIn(text: string, roles: Roles): boolean {
  return namedCheck(roles)(text);
}
