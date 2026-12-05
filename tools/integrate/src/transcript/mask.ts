/**
 * Masking a turn's text (M6 S6 §3.4), deterministic, in this order, each step skipping what an
 * earlier one replaced:
 *
 * 1. **Patterns**, a superset of the shared check (`@analyzr/contracts/personal-data`, tuned
 *    for few false positives in process texts): first the shared e-mail, phone and IBAN
 *    matches, then this module's broader rules for speech: any IBAN shape without the checksum
 *    (a misheard IBAN) → `[IBAN]`; spoken and written-out e-mail addresses („erika punkt
 *    mustermann at nordwind punkt de“, `(at)`) → `[E-Mail]`; a street with its house number
 *    (`…straße|str.|allee|gasse|damm|ufer|chaussee <n>`, and `…weg|platz|ring|markt <n>` only with
 *    a following postal code and town), with `, <5 digits> <Ort>` → `[Adresse]`; the number after
 *    `Tel.`, `Telefon`, `Handy`, `Mobil`, `Durchwahl`, `Fax` → `[Telefon]`; the number after
 *    `Personalnummer`, `PNr`, `Mitarbeiternummer` (and other personal ids) and the date after
 *    `geboren am` or `Geburtsdatum` → `[Nummer]`; a digit run of 7 digits or more that is no
 *    date and no amount with a currency → `[Nummer]`. First, so `vorname.nachname@…` goes whole.
 * 2. **Literals** of `mask` → `[geschwärzt]` (case-insensitive, whole words).
 * 3. **Names** of the role file → `[<role>]` or `[Person]` (`names.ts`).
 * 4. **Address titles** `Herr`, `Herrn`, `Frau`, `Hr.`, `Fr.`, `Dr.`, `Prof.` (also chained,
 *    „Frau Dr.“) before one or two capitalised words → `[Person]`; a title right before a name of
 *    step 3 is taken into it („Frau [Inventurleitung]“ → „[Inventurleitung]“).
 *
 * Two replaced names next to each other with the same token (only spaces or hyphens between, „Erika
 * Mustermann“ by its two parts) become one. Step 5, the omitted segments, runs on the segments
 * (`segments.ts`). What the rules miss stays: a first name nobody listed, a misspelled name, a
 * name part of two letters said alone („Li“ of „Wei Li“, `part-short`), a listed surname that is
 * also a noun after an article („im Lager“), „Max.“ ending a sentence before one that starts with
 * a digit, an address without a street type, digits spoken as words, a statement about a person;
 * the consultant looks before the agent reads (confirmation 1) and adds a name or omits the
 * segment. Pure, no I/O.
 */
import { personalDataWarnings, type PersonalDataKind } from '@analyzr/contracts/personal-data';

import { TermIndex, type Term } from './names.ts';
import type { Roles, RolesProblem } from './roles.ts';

/** What a replacement replaced (the counts of `prep.json`). */
export type MaskKind =
  'names' | 'titles' | 'email' | 'phone' | 'iban' | 'number' | 'address' | 'literal';

export const MASK_KINDS: readonly MaskKind[] = [
  'names',
  'titles',
  'email',
  'phone',
  'iban',
  'number',
  'address',
  'literal',
];

/** The tokens of the patterns, the literals, an unknown person and an omitted segment. */
export const TOKENS = {
  email: '[E-Mail]',
  phone: '[Telefon]',
  iban: '[IBAN]',
  number: '[Nummer]',
  address: '[Adresse]',
  literal: '[geschwärzt]',
  person: '[Person]',
  omitted: '[ausgelassen]',
} as const;

/** One replacement: the span of the raw text (UTF-16, `end` exclusive), its token and kind. */
export interface Span {
  start: number;
  end: number;
  token: string;
  kind: MaskKind;
  /** The role file's entry of a name or literal (`speakers[0]`, `mask[1]`), else `null`. */
  entry: string | null;
}

type Free = (start: number, end: number) => boolean;
type Proposal = Omit<Span, 'entry'>;

const SHARED: Readonly<Record<PersonalDataKind, 'email' | 'phone' | 'iban'>> = {
  email: 'email',
  phone: 'phone',
  iban: 'iban',
};

/** The shared check's matches (e-mail, phone, IBAN). */
function sharedPatterns(text: string): Proposal[] {
  return personalDataWarnings(text).map((w) => ({
    start: w.start,
    end: w.end,
    token: TOKENS[SHARED[w.kind]],
    kind: SHARED[w.kind],
  }));
}

/** IBAN shapes without the checksum: two letters, two digits, 11–30 more in groups, ≥ 10 digits. */
function broadIbans(text: string): Proposal[] {
  const out: Proposal[] = [];
  for (const m of text.matchAll(/(?<![\p{L}\p{N}_])[A-Za-z]{2}\d{2}/gu)) {
    const start = m.index;
    let i = start + 4;
    let chars = 4;
    let digits = 2;
    let end = i;
    for (;;) {
      const j = text.charAt(i) === ' ' ? i + 1 : i;
      let k = j;
      while (k < text.length && /[A-Za-z0-9]/u.test(text.charAt(k))) k++;
      if (k === j || /[\p{L}\p{N}_]/u.test(text.charAt(k))) break;
      const group = text.slice(j, k);
      const groupDigits = group.replace(/\D/gu, '').length;
      // a word is no group (a British bank code of four capitals may come first)
      if (groupDigits === 0 && !(chars === 4 && /^[A-Z]{4}$/u.test(group))) break;
      if (chars + group.length > 34) break;
      chars += group.length;
      digits += groupDigits;
      i = k;
      end = k;
    }
    if (chars >= 15 && digits >= 10) out.push({ start, end, token: TOKENS.iban, kind: 'iban' });
  }
  return out;
}

const W = String.raw`[\p{L}\p{N}][\p{L}\p{N}_%+-]*(?:\.[\p{L}\p{N}][\p{L}\p{N}_%+-]*)*`;
const SPOKEN_SEP = String.raw`\s+(?:punkt|dot|minus|bindestrich|unterstrich|underscore|strich)\s+`;
const AT = String.raw`(?:\s*(?:@|\((?:at|ät)\)|\[(?:at|ät)\]|\{at\})\s*|\s+(?:at|ät|ätt)\s+)`;
const DOMAIN_SEP = String.raw`(?:\s+(?:punkt|dot|minus|bindestrich)\s+|\s*[([](?:dot|punkt)[)\]]\s*)`;
/** An e-mail address written out or spoken: local part, an „at“, a domain with a dot. */
const EMAIL_SPOKEN = new RegExp(
  String.raw`(?<![\p{L}\p{N}._%+-])(${W}(?:${SPOKEN_SEP}${W})*)(${AT})(${W}(?:${DOMAIN_SEP}${W})*)`,
  'giu',
);

function spokenEmails(text: string): Proposal[] {
  const out: Proposal[] = [];
  for (const m of text.matchAll(EMAIL_SPOKEN)) {
    const domain = m[3] ?? '';
    if (!/\.|(?:^|\s|[([])(?:punkt|dot)(?:$|\s|[)\]])/iu.test(domain)) continue;
    if (!/\p{L}{2,}$/u.test(domain)) continue;
    out.push({ start: m.index, end: m.index + m[0].length, token: TOKENS.email, kind: 'email' });
  }
  return out;
}

const STREET = String.raw`\p{Lu}[\p{L}\p{M}-]*?(?:straße|strasse|str\.|allee|gasse|damm|ufer|chaussee)`;
const STREET_TWO_WORDS = String.raw`\p{Lu}[\p{L}\p{M}-]*\s(?:Straße|Strasse|Str\.|Allee|Gasse|Damm|Ufer|Chaussee)`;
const STREET_AMBIGUOUS = String.raw`\p{Lu}[\p{L}\p{M}-]*?(?:weg|platz|ring|markt)|\p{Lu}[\p{L}\p{M}-]*\s(?:Weg|Platz|Ring|Markt)`;
const HOUSE = String.raw`\s?\d{1,4}(?:\s?[a-zA-Z](?![\p{L}\p{N}]))?(?:\s?[-–/]\s?\d{1,4}(?:[a-zA-Z](?![\p{L}\p{N}]))?)?(?!\p{N})`;
const PLACE = String.raw`,?\s+(?:D-)?\d{5}\s+\p{Lu}[\p{L}\p{M}-]*(?:\s(?:am|an der|im|in der|ob der|bei)\s\p{Lu}[\p{L}\p{M}-]*)?`;
const ADDRESS = new RegExp(
  String.raw`(?<![\p{L}\p{M}])(?:${STREET}|${STREET_TWO_WORDS})${HOUSE}(?:${PLACE})?`,
  'gu',
);
/** `…weg 3` or `…platz 5` is a place in a warehouse as often as an address: only with a town. */
const ADDRESS_AMBIGUOUS = new RegExp(
  String.raw`(?<![\p{L}\p{M}])(?:${STREET_AMBIGUOUS})${HOUSE}${PLACE}`,
  'gu',
);
const ARTICLE_FIRST =
  /^(?:Der|Die|Das|Den|Dem|Des|Ein|Eine|Einer|Einem|Einen|Jede|Diese|Unsere|Eure|Ihre|Seine|Meine|Deine|Keine)\s/u;

function addresses(text: string): Proposal[] {
  const out: Proposal[] = [];
  for (const re of [ADDRESS, ADDRESS_AMBIGUOUS]) {
    for (const m of text.matchAll(re)) {
      if (ARTICLE_FIRST.test(m[0])) continue;
      out.push({
        start: m.index,
        end: m.index + m[0].length,
        token: TOKENS.address,
        kind: 'address',
      });
    }
  }
  return out;
}

const PHONE_KEY =
  /(?<![\p{L}\p{N}])(?:Telefonnummer|Telefon|Tel\.|Tel|Rufnummer|Handynummer|Handy|Mobilnummer|Mobiltelefon|Mobil|Durchwahl|Faxnummer|Fax|Festnetznummer|Festnetz)(?!\p{L})/giu;
const PHONE_FILLER = /^(?:\s*(?::|-|–|ist|lautet|wäre|unter|die|der|nr\.?|nummer)(?!\p{L}))*\s*/iu;
const PHONE_DIGITS = /^(?:\+\s?)?(?:\(\d{1,5}\)\s?)?\d+(?:(?:\s|\s?[/.\-–]\s?)\d+)*/u;

const ID_KEY =
  /(?<![\p{L}\p{N}])(?:Personalnummer|Personal-Nr\.?|Personalnr\.?|P-Nr\.?|PNr\.?|Mitarbeiternummer|Mitarbeiter-Nr\.?|Mitarbeiternr\.?|Ausweisnummer|Sozialversicherungsnummer|SV-Nummer|Rentenversicherungsnummer|Versichertennummer|Krankenversicherungsnummer|Steuer-ID|Steueridentifikationsnummer)(?!\p{L})/giu;
const ID_FILLER = /^(?:\s*(?::|-|–|ist|lautet|wäre|nr\.?)(?!\p{L}))*\s*/iu;
const ID_VALUE = /^[A-Za-z]{0,3}[-\s]?\d+(?:[\s/.-]\d+)*/u;
const BIRTH_KEY =
  /(?<![\p{L}\p{N}])(?:geboren am|geb\. am|geb\.|Geburtsdatum|Geburtstag ist am|Geburtstag am|Geburtstag)(?!\p{L})/giu;
const BIRTH_FILLER = /^(?:\s*(?::|ist|der|am)(?!\p{L}))*\s*/iu;
const DATE_VALUE =
  /^(?:\d{1,2}\.\s?\d{1,2}\.\s?(?:\d{4}|\d{2})?|\d{1,2}\.\s?(?:Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember)(?:\s\d{4})?|\d{4}-\d{2}-\d{2})/u;

/** The value after a keyword: the filler skipped, then `value`; with at least `digits` digits. */
function afterKeys(
  text: string,
  key: RegExp,
  filler: RegExp,
  value: RegExp,
  digits: number,
  kind: MaskKind,
  token: string,
): Proposal[] {
  const out: Proposal[] = [];
  for (const m of text.matchAll(key)) {
    const at = m.index + m[0].length;
    const rest = text.slice(at, at + 200);
    const skip = filler.exec(rest)?.[0].length ?? 0;
    const v = value.exec(rest.slice(skip));
    if (v === null || v[0].replace(/\D/gu, '').length < digits) continue;
    const start = at + skip;
    out.push({ start, end: start + v[0].trimEnd().length, token, kind });
  }
  return out;
}

const RUN = /(?<![\p{L}\p{N}_.,])\d+(?:[ \-/]\d+)*(?![\p{L}\p{N}_]|[.,]\d)/gu;
const CURRENCY_AFTER =
  /^\s?(?:€|EUR|Euro|USD|US-Dollar|Dollar|\$|CHF|Franken|GBP|Pfund|Cent)(?!\p{L})/u;
const CURRENCY_BEFORE = /(?:€|EUR|USD|\$|CHF|GBP)\s?$/u;

/** Digit runs of 7 digits or more that are no date and no amount. */
function longNumbers(text: string): Proposal[] {
  const out: Proposal[] = [];
  for (const m of text.matchAll(RUN)) {
    const run = m[0];
    if (run.replace(/\D/gu, '').length < 7) continue;
    if (/^\d{4}-\d{2}-\d{2}$|^\d{1,2}\/\d{1,2}\/\d{2,4}$|^\d{4}[-/]\d{4}$/u.test(run)) continue;
    const end = m.index + run.length;
    if (CURRENCY_AFTER.test(text.slice(end, end + 12))) continue;
    if (CURRENCY_BEFORE.test(text.slice(Math.max(0, m.index - 5), m.index))) continue;
    out.push({ start: m.index, end, token: TOKENS.number, kind: 'number' });
  }
  return out;
}

/** The patterns of step 1, in the order they claim their spans. */
const PATTERNS: readonly ((text: string) => Proposal[])[] = [
  sharedPatterns,
  broadIbans,
  spokenEmails,
  addresses,
  (t) => afterKeys(t, PHONE_KEY, PHONE_FILLER, PHONE_DIGITS, 3, 'phone', TOKENS.phone),
  (t) => afterKeys(t, ID_KEY, ID_FILLER, ID_VALUE, 1, 'number', TOKENS.number),
  (t) => afterKeys(t, BIRTH_KEY, BIRTH_FILLER, DATE_VALUE, 1, 'number', TOKENS.number),
  longNumbers,
];

/** A title, also chained („Frau Dr.“), followed by whitespace. */
const TITLE_CHAIN =
  /(?<![\p{L}\p{N}_])(?:Herrn|Herr|Frau|Hr\.|Fr\.|Dr\.|Prof\.)(?:\s+(?:Dr\.|Prof\.))*(?=\s)/gu;
const CAPITALISED = /^\p{Lu}[\p{L}\p{M}'’-]*/u;

/** Whether the patterns of step 1 find personal data in `text` (`roles.ts`, `scan`). */
export function hasPattern(text: string): boolean {
  return PATTERNS.some((p) => p(text).length > 0);
}

/** The masker of one role file: its terms, indexed once. */
export class Masker {
  private readonly literals: TermIndex;
  private readonly names: TermIndex;

  /** `anyCase`: name parts match in any case (the role check, {@link roleNameProblems}). */
  constructor(terms: readonly Term[], options: { anyCase?: boolean } = {}) {
    this.literals = new TermIndex(
      terms.filter((t) => t.kind === 'literal'),
      options,
    );
    this.names = new TermIndex(
      terms.filter((t) => t.kind === 'names'),
      options,
    );
  }

  /** The replacements of `text` (a turn's raw text), ordered by position, non-overlapping. */
  mask(text: string): Span[] {
    const covered = new Uint8Array(text.length);
    const spans: Span[] = [];
    const free: Free = (start, end) => !covered.subarray(start, end).includes(1);
    const take = (s: Span): boolean => {
      if (s.end <= s.start || !free(s.start, s.end)) return false;
      covered.fill(1, s.start, s.end);
      spans.push(s);
      return true;
    };
    for (const pattern of PATTERNS) {
      for (const p of pattern(text).sort((a, b) => a.start - b.start)) take({ ...p, entry: null });
    }
    for (const f of this.literals.find(text, free)) {
      take({
        start: f.start,
        end: f.end,
        token: f.term.token,
        kind: 'literal',
        entry: f.term.entries[0] ?? null,
      });
    }
    for (const f of this.names.find(text, free)) {
      take({
        start: f.start,
        end: f.end,
        token: f.term.token,
        kind: 'names',
        entry: f.term.entries[0] ?? null,
      });
    }
    this.titles(text, spans, covered);
    return mergeNames(
      text,
      spans.sort((a, b) => a.start - b.start),
    );
  }

  /** Step 4: titles taken into the name after them, or with one or two words as `[Person]`. */
  private titles(text: string, spans: Span[], covered: Uint8Array): void {
    const nameAt = new Map(spans.filter((s) => s.kind === 'names').map((s) => [s.start, s]));
    const free = (start: number, end: number) => !covered.subarray(start, end).includes(1);
    for (const m of text.matchAll(TITLE_CHAIN)) {
      const start = m.index;
      const chainEnd = start + m[0].length;
      if (!free(start, chainEnd)) continue;
      const gap = /^\s+/u.exec(text.slice(chainEnd))?.[0].length ?? 0;
      const at = chainEnd + gap;
      const name = nameAt.get(at);
      if (name !== undefined) {
        covered.fill(1, start, name.start);
        name.start = start;
        continue;
      }
      const first = CAPITALISED.exec(text.slice(at));
      if (first === null || !free(at, at + first[0].length)) continue;
      let end = at + first[0].length;
      const second = text.charAt(end) === ' ' ? CAPITALISED.exec(text.slice(end + 1)) : null;
      if (second !== null && free(end + 1, end + 1 + second[0].length)) {
        end = end + 1 + second[0].length;
      }
      covered.fill(1, start, end);
      spans.push({ start, end, token: TOKENS.person, kind: 'titles', entry: null });
    }
  }
}

/**
 * The roles of a role file that hold what the masker replaces in a text (`role-name`: a role names
 * a function, never a person), by the role's entry: a name of the file, also a part written in
 * any case or equal to the role („Erika“ for „Erika Mustermann“), a `mask` literal („Lagerleitung
 * Projekt Falke“), or a title with a name („Vertretung von Herrn Kowalski“). A role is printed
 * unmasked in every heading, so it may hold none of them. (The patterns are `role-personal-data`.)
 */
export function roleNameProblems(roles: Roles, terms: readonly Term[]): RolesProblem[] {
  const masker = new Masker(terms, { anyCase: true });
  const out: RolesProblem[] = [];
  const check = (role: string | null, entry: string) => {
    if (role === null) return;
    const named = masker
      .mask(role)
      .some((s) => s.kind === 'names' || s.kind === 'titles' || s.kind === 'literal');
    if (named) out.push({ path: `${entry}.role`, code: 'role-name', message: ROLE_NAME_MESSAGE });
  };
  for (const s of roles.speakers) check(s.role, s.entry);
  for (const n of roles.names) check(n.role, n.entry);
  return out;
}

const ROLE_NAME_MESSAGE =
  'a role that holds a name of this file, a word of mask or a title with a name (Frau …, Dr. …): a role names a function, never a person; when a label holds its own role, set parts: false for it and list its name under its names';

/** Neighbouring names with the same token, only spaces or hyphens between, as one replacement. */
function mergeNames(text: string, spans: readonly Span[]): Span[] {
  const out: Span[] = [];
  for (const s of spans) {
    const last = out.at(-1);
    if (
      last !== undefined &&
      (last.kind === 'names' || last.kind === 'titles') &&
      (s.kind === 'names' || s.kind === 'titles') &&
      last.token === s.token &&
      /^[\s\-‐‑–—]{1,3}$/u.test(text.slice(last.end, s.start))
    ) {
      out[out.length - 1] = { ...last, end: s.end, kind: last.kind === 'names' ? 'names' : s.kind };
      continue;
    }
    out.push({ ...s });
  }
  return out;
}

/** `text[from, to)` with the spans that start in it replaced (a span may end after `to`). */
export function replaced(text: string, spans: readonly Span[], from: number, to: number): string {
  let out = '';
  let at = from;
  for (const s of spans) {
    if (s.start < from || s.start >= to) continue;
    out += text.slice(at, s.start) + s.token;
    at = Math.max(at, s.end);
  }
  if (at < to) out += text.slice(at, to);
  return out;
}
