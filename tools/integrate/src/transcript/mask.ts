/**
 * Masking a turn's text (M6 S6 §3.4), deterministic, in this order, each step skipping what an
 * earlier one replaced:
 *
 * 1. **Patterns**, a superset of the shared check (`@analyzr/contracts/personal-data`, tuned
 *    for few false positives in process texts): first the shared e-mail, phone and IBAN
 *    matches, then this module's broader rules for speech and notes: any IBAN shape without the
 *    checksum (a misheard IBAN), its groups split by spaces, or by dots and hyphens at its
 *    country's length → `[IBAN]`; a phone number with a dot between its groups, also among
 *    spaces, slashes and brackets (`030.23125.000`, `(030) 23125.000`, `+49 (0) 30.23125.000`,
 *    read by the shared check as if the dots were spaces) → `[Telefon]`; spoken and written-out
 *    e-mail addresses („erika punkt mustermann at nordwind punkt de“, `(at)`, `(dot)`), the
 *    words of listed names right before one taken into it → `[E-Mail]`; a street with its house
 *    number (`…straße|str.|allee|gasse|damm|ufer|chaussee <n>`, also hyphenated „Karl-Marx-Straße
 *    12“, split by speech „Karl Marx Straße 12“, lower-case and with `Nr.` or `Hausnummer`, and
 *    `…weg|platz|ring|markt <n>` only with a following postal code and town), with `, <5 digits>
 *    <Ort>` → `[Adresse]`, but no aisle or line of a warehouse („Regalgasse 12“, „In Gasse 4“,
 *    „Kommissionierung Gasse 12“, „Packstraße 2“), no buyer or runner („Verkäufer 5“, „Läufer 3“)
 *    and no count after a postal code's place („10000 Paletten“); the number after `Tel.`,
 *    `Telefon`, `Handy`, `Mobil`, `Durchwahl`, `Fax` → `[Telefon]`, but not a count after a
 *    channel („am Telefon 300 Anrufe“, „Mobil 150 Geräte“, „Telefon 24/7“); the number or
 *    letter-and-digit code after `Personalnummer`, `PNr`, `Pers.-Nr.`, `Mitarbeiter-ID`, `SV-Nr.`,
 *    `Personalausweisnummer`, `Führerscheinnummer` (and other personal ids) and the date in the
 *    words after `geboren`, `Geburtsdatum`, `Geburtstag` or before `geboren` → `[Nummer]`, but
 *    not a length („8-stellig“); a digit run of 7 digits or more that is no date, no amount with
 *    a currency, no standard („ISO 9001 2015“) and no quantity („rund 3 000 000 Teile“) →
 *    `[Nummer]`, also the part of one an earlier pattern left („[IBAN] [Nummer]“). First, so
 *    `vorname.nachname@…` goes whole.
 * 2. **Literals** of `mask` → `[geschwärzt]` (case-insensitive, whole words).
 * 3. **Names** of the role file → `[<role>]` or `[Person]` (`names.ts`).
 * 4. **Address titles** `Herr`, `Herrn`, `Frau`, `Hr.`, `Fr.`, `Frl.`, `Dr.`, `Prof.`, also with a
 *    faculty or a degree and chained („Frau Dr. med. univ.“, „Herr Dr.-Ing.“, „Herr Dipl.-Ing.
 *    (FH)“, „Frau M.Sc.“, „Prof. Dr.“), without the dot („Dr Kowalski“), in capitals („DR.“) or
 *    spelled out („Frau Doktor“), before up to four capitalised words and initials, a name
 *    particle after the title or a name („Herr von Bergen“, „Herr Jan von Bergen“, „Graf von
 *    Bergen“), one starting with a capital in any case („Herr Zur Mühlen“, „Frau Von Der Leyen“,
 *    „Herr VON BERGEN“, „Herr Jan Von Bergen“, so „Herr Zum Glück“ too) → `[Person]` (two words
 *    after a title in capitals); a title word is never taken as
 *    the name, a title starting a chain of its own ends it; a title right before a name of step
 *    3 is taken into it („Frau [Inventurleitung]“ → „[Inventurleitung]“). Privacy first, so a
 *    noun right after the name goes with it („Frau Kowalski Rechnung“ → „[Person]“), except
 *    „Bescheid“ and a time of day; never a function word („Mo. bis Fr. Die Spedition“), a polite
 *    pronoun, „Plus“ or „Vollzeit“; „Fr.“ before a day's time or task („Fr. Vormittag“, „Fr. KW
 *    47“, „Fr. Inventur“), or after a weekday or „am“ before „Mittag“, „Abend“, „Morgen“, is
 *    Friday, also before a particle of one word („Fr. Zur Mühlen“, „bis Fr. Von 8 bis 12“); a
 *    department after „von der“ („Herr von der Spedition“, „Frau Von Der Buchhaltung“), a particle
 *    other than „von“, „van“, „de“ (alone or in lower case before capitalised particle words,
 *    „der Herr van De Velde“) after a determiner and „Herr“ or „Frau“ („die Frau Vom
 *    Wareneingang“; after an academic title or a degree it is a name: „der Dr. Zur Lippe“) and a
 *    spoken title before the noun it forms („keinen Doktor Titel“) stay.
 *
 * Two replaced names next to each other with the same token (only spaces or hyphens between, „Erika
 * Mustermann“ by its two parts) become one. Step 5, the omitted segments, runs on the segments
 * (`segments.ts`). What the rules miss stays: a first name nobody listed (also before a spoken
 * address, „jan [E-Mail]“), a misspelled name, a name part of two letters said alone („Li“ of
 * „Wei Li“, `part-short`), a listed surname that is also a noun after an article („im Lager“),
 * „Max.“ ending a sentence before one that starts with a digit, an address without a street type,
 * digits spoken as words, a statement about a person, a name after a lower-case „zu“, „zum“,
 * „zur“ or „vom“ („Herr zu Guttenberg“, „Frau zur Nedden“), after an article, „Herr“ or „Frau“
 * and a particle („der Herr von der Heide“, „die Frau Zur Nedden“, read as „der Herr von der
 * Spedition“, „die Frau Vom Wareneingang“), after „Fr.“ and a particle of one word („Fr. Zur
 * Mühlen“, read as Friday) or after a first name and a lower-case „von der“ („Herr Jan von der
 * Heide“, read as „Herr Kowalski von der Spedition“); the consultant looks before the agent
 * reads (confirmation 1) and adds a name or omits the segment. Linear in the text (no regex scans
 * the rest of the text from every position, every look around a match is bounded, a title's chain
 * takes eight elements at most, a run of particles four words; the shared check of
 * `@analyzr/contracts` is linear since plugin 0.1.7 and runs on windows of bounded size,
 * {@link sharedPatterns}). Pure, no I/O.
 */
import { personalDataWarnings, type PersonalDataKind } from '@analyzr/contracts/personal-data';

import { TOKENS } from './format.ts';
import { isCommonSpelling, nameKey, plainKey } from './labels.ts';
import { TermIndex, type Term, type TermIndexOptions } from './names.ts';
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
export { TOKENS };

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

/** Characters of text whose matches one call of the shared check keeps (see {@link sharedPatterns}). */
const WINDOW = 4096;
/**
 * Characters of context on each side of a window: more than an e-mail address may have (320),
 * an IBAN or a phone number, and the 40 the shared check reads before a number (an id's label).
 */
const MARGIN = 512;

/**
 * The shared check's matches (e-mail, phone, IBAN), found window by window. Each window of
 * {@link WINDOW} characters (cut at a line break or a space where one is near) is checked with
 * {@link MARGIN} characters around it and keeps the matches that start in it; a match no longer
 * than the margin is found exactly as in one call on the whole text. Linear in the text.
 *
 * The windows kept a turn packed with addresses from taking minutes while the shared check
 * compared each match with every one before it (R25, B4); plugin 0.1.7 made `@analyzr/contracts`
 * linear. They stay because one call on the whole text writes other files for some transcripts:
 * it also masks an address longer than the margin that no later pattern finds (one that starts
 * with `_`), so dropping them needs a new TRANSCRIPT_PREP_VERSION and its privacy review.
 */
function sharedPatterns(text: string): Proposal[] {
  const out: Proposal[] = [];
  const keep = (from: number, to: number) => {
    const lo = Math.max(0, from - MARGIN);
    const hi = Math.min(text.length, to + MARGIN);
    for (const w of personalDataWarnings(text.slice(lo, hi))) {
      const start = lo + w.start;
      if (start < from || start >= to) continue;
      out.push({ start, end: lo + w.end, token: TOKENS[SHARED[w.kind]], kind: SHARED[w.kind] });
    }
  };
  let from = 0;
  while (from < text.length) {
    let to = Math.min(text.length, from + WINDOW);
    if (to < text.length) {
      // a line break or a space in the window's last eighth, else a cut between two characters
      const tail = text.slice(to - WINDOW / 8, to);
      const brk = Math.max(tail.lastIndexOf('\n'), tail.lastIndexOf(' '));
      if (brk >= 0) to = to - WINDOW / 8 + brk + 1;
      else if (/[\udc00-\udfff]/u.test(text.charAt(to))) to--;
    }
    keep(from, to);
    from = to;
  }
  return out;
}

/** The word right before `at` with only whitespace between (lower-cased), else `null`. */
function wordBefore(text: string, at: number): string | null {
  let end = at;
  while (end > 0 && /\s/u.test(text.charAt(end - 1))) end--;
  if (end === at) return null;
  let begin = end;
  while (begin > 0 && /\p{L}/u.test(text.charAt(begin - 1))) begin--;
  return begin === end ? null : text.slice(begin, end).toLocaleLowerCase('de');
}

/**
 * A run of digit groups that starts with `+`, `0` or a bracket, its groups split by dots, spaces,
 * slashes, hyphens or brackets: „030.23125.000“, „+49 (0) 30.23125.000“, „030 / 23125.000“.
 */
const PHONE_RUN =
  /(?<![\p{L}\p{N}_.,+\-/()])(?:\+ ?\d+|\(\+ ?\d+|\(?0\d*)(?:(?:[.\-/]| ?\( ?| ?\) ?| [/–-] | )\d+)*/gu;
/** A run that starts with a date or a time („03.05.2026 10:30“, „08.30.00 Uhr“). */
const DATE_FIRST = /^\(?\d{1,2}\.\d{1,2}(?!\d)/u;

/**
 * Phone numbers with a dot between groups (`PHONE_RUN` with a dot), which the shared check never
 * reads: such a run is a phone number when the shared check, given the 40 characters before it
 * (an id's label, an IBAN) and the run's longest start with no more digits than a phone number
 * has (or up to three shorter ones), the dots read as spaces, finds exactly that start. So
 * „0815.12.34“, an article code, and „03.05.2026“, a date, stay; „0152.2312500 4711 Stück“ is a
 * phone number and a count.
 */
function phoneRuns(text: string): Proposal[] {
  const out: Proposal[] = [];
  for (const m of text.matchAll(PHONE_RUN)) {
    // (only the run's start: a phone number has at most 17 digits)
    const head = m[0].slice(0, 80);
    if (!head.includes('.') || DATE_FIRST.test(head)) continue;
    const plain = head.replace(/[^\d+]/gu, '');
    const max = plain.startsWith('+') ? 15 : plain.startsWith('00') ? 17 : 14;
    const ends: number[] = [];
    let digits = 0;
    for (const g of head.matchAll(/\d+/gu)) {
      digits += g[0].length;
      if (digits > max) break;
      ends.push(g.index + g[0].length);
    }
    const before = text.slice(Math.max(0, m.index - 40), m.index);
    for (const end of ends.reverse().slice(0, 4)) {
      const part = head.slice(0, end);
      if (!part.includes('.')) break;
      // a line break before it: the shared check starts the number there, never in the text before
      const probe = `${before}\n${part.replaceAll('.', ' ')}`;
      const at = before.length + 1;
      if (
        personalDataWarnings(probe).some(
          (w) => w.kind === 'phone' && w.start === at && w.end === probe.length,
        )
      ) {
        out.push({ start: m.index, end: m.index + end, token: TOKENS.phone, kind: 'phone' });
        break;
      }
    }
  }
  return out;
}

/** The length of an IBAN by its country (ISO 13616 registry). */
const IBAN_LENGTHS: Readonly<Record<string, number>> = {
  AD: 24,
  AE: 23,
  AL: 28,
  AT: 20,
  AZ: 28,
  BA: 20,
  BE: 16,
  BG: 22,
  BH: 22,
  BR: 29,
  BY: 28,
  CH: 21,
  CR: 22,
  CY: 28,
  CZ: 24,
  DE: 22,
  DK: 18,
  DO: 28,
  EE: 20,
  EG: 29,
  ES: 24,
  FI: 18,
  FO: 18,
  FR: 27,
  GB: 22,
  GE: 22,
  GI: 23,
  GL: 18,
  GR: 27,
  GT: 28,
  HR: 21,
  HU: 28,
  IE: 22,
  IL: 23,
  IQ: 23,
  IS: 26,
  IT: 27,
  JO: 30,
  KW: 30,
  KZ: 20,
  LB: 28,
  LC: 32,
  LI: 21,
  LT: 20,
  LU: 20,
  LV: 21,
  LY: 25,
  MC: 27,
  MD: 24,
  ME: 22,
  MK: 19,
  MR: 27,
  MT: 31,
  MU: 30,
  NL: 18,
  NO: 15,
  PK: 24,
  PL: 28,
  PS: 29,
  PT: 25,
  QA: 29,
  RO: 24,
  RS: 22,
  SA: 24,
  SC: 31,
  SE: 24,
  SI: 19,
  SK: 24,
  SM: 27,
  ST: 25,
  SV: 28,
  TL: 23,
  TN: 24,
  TR: 26,
  UA: 29,
  VA: 22,
  VG: 24,
  XK: 20,
};

/**
 * IBAN shapes without the checksum: two letters, two digits, 11–30 more in groups, ≥ 10 digits;
 * the groups split by spaces, or by dots and hyphens (also mixed with spaces) when the length is
 * within two of the country's, so a misheard IBAN goes and a dotted code („Kostenstelle
 * DE12.3456.7890.1234“) stays.
 */
function broadIbans(text: string): Proposal[] {
  const out: Proposal[] = [];
  for (const m of text.matchAll(/(?<![\p{L}\p{N}_])[A-Za-z]{2}\d{2}/gu)) {
    const start = m.index;
    let i = start + 4;
    let chars = 4;
    let digits = 2;
    let end = i;
    let spacesOnly = true;
    /** The groups up to the first dot or hyphen: the old rule's IBAN („DE89 3704 … 00-12“). */
    let spaced = { end, chars, digits };
    for (;;) {
      const c = text.charAt(i);
      const split = c === ' ' || c === '.' || c === '-';
      const j = split ? i + 1 : i;
      let k = j;
      let groupDigits = 0;
      for (; k < text.length && k - j <= 34; k++) {
        const code = text.charCodeAt(k);
        if (code >= 48 && code <= 57) groupDigits++;
        else if (!((code >= 65 && code <= 90) || (code >= 97 && code <= 122))) break;
      }
      if (k === j || /[\p{L}\p{N}_]/u.test(text.charAt(k))) break;
      const group = text.slice(j, k);
      // a word is no group (a British bank code of four capitals may come first)
      if (groupDigits === 0 && !(chars === 4 && /^[A-Z]{4}$/u.test(group))) break;
      if (chars + group.length > 34) break;
      if (split && c !== ' ') spacesOnly = false;
      chars += group.length;
      digits += groupDigits;
      i = k;
      end = k;
      if (spacesOnly) spaced = { end, chars, digits };
    }
    const expected = IBAN_LENGTHS[m[0].slice(0, 2).toUpperCase()];
    if (digits >= 10 && expected !== undefined && Math.abs(chars - expected) <= 2) {
      out.push({ start, end, token: TOKENS.iban, kind: 'iban' });
    } else if (spaced.chars >= 15 && spaced.digits >= 10) {
      out.push({ start, end: spaced.end, token: TOKENS.iban, kind: 'iban' });
    }
  }
  return out;
}

const W = String.raw`[\p{L}\p{N}][\p{L}\p{N}_%+-]*(?:\.[\p{L}\p{N}][\p{L}\p{N}_%+-]*)*`;
/** A written-out dot: `(dot)`, `[punkt]`, `{dot}`. */
const BRACKET_DOT = String.raw`\s*[([{](?:dot|punkt)[)\]}]\s*`;
const SPOKEN_SEP = String.raw`(?:\s+(?:punkt|dot|minus|bindestrich|unterstrich|underscore|strich|plus)\s+|${BRACKET_DOT})`;
const AT = String.raw`(?:\s*(?:@|\((?:at|ät)\)|\[(?:at|ät)\]|\{at\})\s*|\s+(?:at|ät|ätt)\s+)`;
const DOMAIN_SEP = String.raw`(?:\s+(?:punkt|dot|minus|bindestrich)\s+|${BRACKET_DOT})`;
/**
 * An e-mail address written out or spoken: local part (at most nine words, so no position
 * scans the rest of the text), an „at“, a domain with a dot.
 */
const EMAIL_SPOKEN = new RegExp(
  String.raw`(?<![\p{L}\p{N}._%+-])(${W}(?:${SPOKEN_SEP}${W}){0,8})(${AT})(${W}(?:${DOMAIN_SEP}${W})*)`,
  'giu',
);

function spokenEmails(text: string): Proposal[] {
  const out: Proposal[] = [];
  for (const m of text.matchAll(EMAIL_SPOKEN)) {
    const domain = m[3] ?? '';
    if (!/\.|(?:^|\s|[([{])(?:punkt|dot)(?:$|\s|[)\]}])/iu.test(domain)) continue;
    if (!/\p{L}{2,}$/u.test(domain)) continue;
    out.push({ start: m.index, end: m.index + m[0].length, token: TOKENS.email, kind: 'email' });
  }
  return out;
}

/** Letters of a street's name, also a dot before a hyphen („St.-Georg-Straße“). */
const NAME_CHARS = String.raw`(?:[\p{L}\p{M}-]|\.(?=-))`;
// `…ufer` after ä or r may be a buyer, runner or caller (Käufer, Läufer, Anrufer): `addresses`
const STREET = String.raw`[\p{Lu}\p{Ll}]${NAME_CHARS}*?(?:straße|strasse|str\.?|allee|gasse|damm|ufer|chaussee)`;
// the type as a word of its own, after a space or a hyphen: „Kieler Straße“, „Karl-Marx-Straße“,
// split by speech after up to three words („Karl Marx Straße“); „Gasse“ after one word only
const STREET_TWO_WORDS = String.raw`(?:\p{Lu}\p{L}*\s){0,2}[\p{Lu}\p{Ll}]${NAME_CHARS}*[\s-](?:Straße|Strasse|Str\.?|Allee|Damm|Ufer|Chaussee|straße|strasse|str\.?|allee|damm|ufer|chaussee)|[\p{Lu}\p{Ll}]${NAME_CHARS}*[\s-](?:Gasse|gasse)`;
const STREET_AMBIGUOUS = String.raw`\p{Lu}[\p{L}\p{M}-]*?(?:weg|platz|ring|markt)|\p{Lu}[\p{L}\p{M}-]*[\s-](?:Weg|Platz|Ring|Markt)`;
const HOUSE = String.raw`(?:\s(?:Nr\.?|Nummer|Hausnummer|Hausnr\.?))?\s?\d{1,4}(?:\s?[a-zA-Z](?![\p{L}\p{N}]))?(?:\s?[-–/]\s?\d{1,4}(?:[a-zA-Z](?![\p{L}\p{N}]))?)?(?!\p{N})`;
/** Words after five digits that make them a count, no postal code and place („10000 Paletten“). */
const COUNT_WORDS = [
  'Paletten',
  'Stück',
  'Teile',
  'Kartons',
  'Artikel',
  'Pakete',
  'Positionen',
  'Einheiten',
  'Stellplätze',
  'Plätze',
  'Sendungen',
  'Lieferungen',
  'Aufträge',
  'Bestellungen',
  'Kunden',
  'Mitarbeiter',
  'Euro',
  'Tonnen',
  'Kilo',
  'Liter',
  'Meter',
  'Kisten',
  'Behälter',
  'Rollen',
  'Scans',
  'Anrufe',
  'Seiten',
  'Stunden',
  'Minuten',
  'Tage',
  'Mal',
  'Und',
  'Oder',
  'Bis',
  'Pro',
  'Je',
  'Im',
  'Am',
  'In',
  'Ist',
  'Sind',
];
/** {@link COUNT_WORDS} (also lower-case first) before no letter: `(?:Paletten|paletten|…)`. */
const countWords = (words: readonly string[]): string =>
  String.raw`(?:${words.map((w) => `[${w.charAt(0)}${w.charAt(0).toLocaleLowerCase('de')}]${w.slice(1)}`).join('|')})(?![\p{L}\p{M}])`;
const NO_PLACE = String.raw`(?!${countWords(COUNT_WORDS)})`;
/** The function words of {@link COUNT_WORDS}: after a street's code they start no count. */
const COUNT_FUNCTION_WORDS = ['Und', 'Oder', 'Bis', 'Pro', 'Je', 'Im', 'Am', 'In', 'Ist', 'Sind'];
/**
 * After a street and its house number, a postal code without a town („Hafenweg 3, 26721“,
 * „Lindenweg 3, 15838 Oder so“): five digits before neither a count noun nor „pro“, „je“, „mal“
 * („Stellplatz 4 12000 Paletten“, „Stellplatz 4, 12000 pro Tag“ stay).
 */
const CODE_ONLY = String.raw`,?\s+(?:D-)?\d{5}(?!\p{N})(?!\s+(?:${countWords(COUNT_WORDS.filter((w) => !COUNT_FUNCTION_WORDS.includes(w)))}|(?:pro|je|mal)(?![\p{L}\p{M}])))`;
/**
 * A town after a postal code: a word that is no count („10000 Paletten“, „12000 und …“), or a
 * town starting with a capitalised „Am“, „Im“, „In“, „An“, „Auf“, also with an article and an
 * adjective („15838 Am Mellensee“, „26721 Im Tal“, „15838 In der Aue“, „37359 Am Großen Bruch“),
 * with a further part („Frankfurt am Main“).
 */
const TOWN = String.raw`(?:(?:Am|Im|In|An|Auf)(?:\s(?:der|dem|den|die))?\s(?:\p{Lu}[\p{L}\p{M}-]*(?:en|er|es)\s)?\p{Lu}[\p{L}\p{M}-]*|${NO_PLACE}[\p{Lu}\p{Ll}][\p{L}\p{M}-]*)(?:\s(?:am|an der|im|in der|ob der|bei)\s\p{Lu}[\p{L}\p{M}-]*)?`;
/** A postal code and place; after a street the code alone („Speicherstraße 12, 26721“). */
const PLACE_AFTER_STREET = String.raw`,?\s+(?:D-)?\d{5}(?!\p{N})(?:\s+${TOWN})?`;
const PLACE = String.raw`,?\s+(?:D-)?\d{5}\s+${TOWN}`;
// (no start right after a hyphen: a word of hyphens and capitals is read from its first letter
// only, so no position scans the rest of it again)
const ADDRESS_SOURCE = String.raw`(?<![\p{L}\p{M}-])(?:${STREET}|${STREET_TWO_WORDS})${HOUSE}(?:${PLACE_AFTER_STREET})?`;
const ADDRESS = new RegExp(ADDRESS_SOURCE, 'gu');
const ADDRESS_AT = new RegExp(ADDRESS_SOURCE, 'uy');
/**
 * `…weg 3` or `…platz 5` is a place in a warehouse as often as an address: only with a postal
 * code, and its town when one follows.
 */
const AMBIGUOUS_SOURCE = String.raw`(?<![\p{L}\p{M}-])(?:${STREET_AMBIGUOUS})${HOUSE}(?:${PLACE}|${CODE_ONLY})`;
const ADDRESS_AMBIGUOUS = new RegExp(AMBIGUOUS_SOURCE, 'gu');
const AMBIGUOUS_AT = new RegExp(AMBIGUOUS_SOURCE, 'uy');
/**
 * An article, a preposition, an adverb or a conjunction first is no part of a street: „Die
 * Straße 5 mal gesperrt“, „In Gasse 4 steht …“, „Dann Gasse 12“ (not „Am“: „Am Hafenweg 3“).
 */
const NOT_STREET_FIRST =
  /^(?:der|die|das|den|dem|des|ein|eine|einer|einem|einen|jede|jeden|diese|dieser|unsere|eure|ihre|seine|meine|deine|keine|in|im|ins|ab|nach|aus|bis|von|vom|vor|hinter|hinterm|neben|auf|an|ans|bei|beim|mit|zu|zum|zur|über|unter|durch|für|gegen|ohne|um|zwischen|seit|dann|danach|hier|dort|also|und|oder|aber|sonst|zuerst|erst|jetzt|nur|auch|noch|wie|wo|wenn|weil|da|dass)\s+/iu;
/**
 * A warehouse's aisle, not a street: „Regalgasse 12“, „Kommissionier-Gasse 4“, „Kühlgasse 3“
 * (with a town it is one; only words no street is named after, so „Lagergasse 4“ stays an
 * address).
 */
const AISLE =
  /^(?:Hochregal|Regal|Kommissionier|Pick|Fach|Paletten|Palette|Tiefkühl|Kühlhaus|Kühl|Durchlauf|Pack|Versand|Block|Wareneingangs|Warenausgangs|Gefahrgut|Leergut|Retouren)[\s-]?gasse/iu;
/** A process word before „Gasse“ („Kommissionierung Gasse 12“, „Wareneingang Gasse 3“). */
const PROCESS_AISLE = /^[\p{L}\p{M}-]*(?:ung|ang|ion)\s+[Gg]asse/u;
/** A line of a warehouse or a plant, not a street: „Packstraße 2“, „Verpackungs-Straße 1“. */
const LINE =
  /^(?:Pack|Verpackungs|Kommissionier|Sortier|Fertigungs|Montage|Produktions|Abfüll|Lackier)[\s-]?(?:straße|strasse|str\.?)/iu;
/** A buyer, runner or caller with a count, no bank of a river: „Verkäufer 5“, „Anrufer 2“. */
const AGENT = /(?:äufer|^(?:an|aus|auf|ab|zu)?rufer)$/iu;

function addresses(text: string): Proposal[] {
  const out: Proposal[] = [];
  for (const [re, at] of [
    [ADDRESS, ADDRESS_AT],
    [ADDRESS_AMBIGUOUS, AMBIGUOUS_AT],
  ] as const) {
    for (const m of text.matchAll(re)) {
      let start = m.index;
      let found = m[0];
      // read again after a leading article or adverb („Die Kieler Straße 3“ → „Kieler Straße 3“)
      for (let k = 0; k < 4 && found !== ''; k++) {
        const lead = NOT_STREET_FIRST.exec(found);
        if (lead === null) break;
        at.lastIndex = start + lead[0].length;
        const again = at.exec(text);
        start = again?.index ?? start;
        found = again?.[0] ?? '';
      }
      if (found === '') continue;
      const town = /\d{5}/u.test(found);
      if (!town && (AISLE.test(found) || LINE.test(found) || PROCESS_AISLE.test(found))) continue;
      if (AGENT.test(/^[^\s\d]+/u.exec(found)?.[0] ?? '')) continue;
      out.push({ start, end: start + found.length, token: TOKENS.address, kind: 'address' });
    }
  }
  return out;
}

const PHONE_KEY =
  /(?<![\p{L}\p{N}])(?:Telefonnummer|Telefon|Tel\.|Tel|Rufnummer|Handynummer|Handy|Mobilnummer|Mobiltelefon|Mobil|Durchwahl|Faxnummer|Fax|Festnetznummer|Festnetz)(?!\p{L})/giu;
const PHONE_FILLER = /^(?:\s*(?::|-|–|ist|lautet|wäre|unter|die|der|nr\.?|nummer)(?!\p{L}))*\s*/iu;
const PHONE_DIGITS = /^(?:\+\s?)?(?:\(\d{1,5}\)\s?)?\d+(?:(?:\s|\s?[/.\-–]\s?)\d+)*/u;
/** Keys of a number to dial, never a channel that counts („Tel. 315 Lager“, „Durchwahl 215“). */
const DIAL_KEY =
  /^(?:Telefonnummer|Rufnummer|Handynummer|Mobilnummer|Faxnummer|Festnetznummer|Durchwahl)$/iu;
/** Words before a channel that make it a medium: „am Telefon 300“, „per Fax 120“, „über Handy“. */
const MEDIUM_BEFORE = new Set([
  'am',
  'per',
  'über',
  'übers',
  'via',
  'vom',
  'beim',
  'ans',
  'aufs',
  'mit',
  'dem',
]);
/** What a channel counts: „Mobil 150 Geräte“, „Telefon 300 Anrufe“, „Fax 120 pro Woche“. */
const COUNTED = [
  'Anrufe',
  'Anrufen',
  'Anruf',
  'Anfragen',
  'Bestellungen',
  'Aufträge',
  'Aufträgen',
  'Seiten',
  'Geräte',
  'Geräten',
  'Scans',
  'Stück',
  'Nachrichten',
  'Gespräche',
  'Gesprächen',
  'Faxe',
  'Kunden',
  'Minuten',
  'Stunden',
  'Tage',
  'Tagen',
  'Mails',
  'E-Mails',
  'SMS',
  'Euro',
  'Prozent',
  'Leute',
  'Mitarbeiter',
  'Belege',
  'Rechnungen',
  'Lieferungen',
  'Positionen',
  'Meldungen',
  'Rückfragen',
  'Reklamationen',
  'Tickets',
  'Fälle',
  'Fällen',
  'Kontakte',
  'Termine',
  'Mal',
];
const COUNT_AFTER = new RegExp(
  String.raw`^\s?(?:%|x\s|(?:mal|pro|je|${COUNTED.join('|')})(?![\p{L}\p{M}-]))`,
  'u',
);
/** Words after a number that make it one to call: „über Telefon 315 erreichbar“, „… 315 an“. */
const REACH_AFTER =
  /^\s(?:erreichbar|erreichst|erreichen|erreicht|zu erreichen|anrufen|anrufbar|wählen|durchwählen|an(?=\s*[.,;!?]|$))(?![\p{L}\p{M}])/u;

/**
 * Whether the number `value` after the phone keyword `key` (at `keyStart`) is one to dial: always
 * after a number's key („Telefonnummer“, „Durchwahl“), after a word that gives a number („unter“,
 * „ist die“, „lautet“, „Nr.“: „am Telefon unter 315“) and „Tel. 315 Lager“; never „24/7“; a short
 * one (< 5 digits, no leading `0`, `+`, `(`) is a count before what it counts, also after a colon
 * („Telefon: 300 Anrufe“), or right after a channel that a preposition makes a medium („am
 * Telefon 300“, „per Fax 120, …“, „Mobil 150 Geräte“).
 */
function dialled(
  text: string,
  keyStart: number,
  key: string,
  value: string,
  after: string,
  filler: string,
): boolean {
  if (/^durchwahl$/iu.test(key)) return true;
  if (/^24\s?\/\s?7$/u.test(value)) return false;
  if (DIAL_KEY.test(key)) return true;
  const short = !/^[+(0]/u.test(value) && value.replace(/\D/gu, '').length < 5;
  if (!short) return true;
  // „unter“, „ist (die)“, „lautet“, „wäre“, „Nr.“, „Nummer“ before it: a number to dial
  if (/\p{L}/u.test(filler)) return true;
  // a colon or a dash before it: dialled unless a count follows („Telefon: 300 Anrufe“)
  if (filler.trim() !== '') return !COUNT_AFTER.test(after);
  // a verb of calling after it („über Telefon 315 erreichbar“, „am Telefon 315 an“)
  if (REACH_AFTER.test(after)) return true;
  const medium = MEDIUM_BEFORE.has(wordBefore(text, keyStart) ?? '');
  // „Tel.“ is a number's key, unless a medium's count: „am Tel. 300 Anrufe“
  if (/^tel\.?$/iu.test(key)) return !(medium && COUNT_AFTER.test(after));
  return !(medium || COUNT_AFTER.test(after));
}

const ID_KEY =
  /(?<![\p{L}\p{N}])(?:Pers(?:onal)?\.?\s?-?\s?(?:nummer|nr\.?|kennziffer|kennung|id)|P-Nr\.?|PNr\.?|Mitarbeiter[-\s]?(?:nummer|nr\.?|id|kennung|kennziffer)|MA-(?:Nummer|Nr\.?|ID)|(?:Personal)?ausweis[-\s]?(?:nummer|nr\.?)|(?:Reise)?pass[-\s]?(?:nummer|nr\.?)|Führerschein[-\s]?(?:nummer|nr\.?)|(?:Sozial|Renten|Kranken)versicherungs[-\s]?(?:nummer|nr\.?)|(?:SV|RV|KV)-?(?:Nummer|Nr\.?)|Versicherten[-\s]?(?:nummer|nr\.?)|Krankenkassen[-\s]?(?:nummer|nr\.?)|Steuer-ID|Steueridentifikationsnummer)(?!\p{L})/giu;
const ID_FILLER = /^(?:\s*(?::|-|–|ist|lautet|wäre|auf|die|der|den|das|so|nr\.?)(?!\p{L}))*\s*/iu;
/**
 * An id: an optional prefix of capitals („AB 0815“, „AB-0815“) or letters with a hyphen, then
 * groups of letters and digits, each with a digit („L01X00T47“, „12 150380 M 123“); never a
 * lower-case word before a number („und 2“).
 */
const ID_VALUE =
  /^(?:[A-Z]{1,3}[-\s]?|[A-Za-z]{1,3}-)?[A-Za-z0-9]*\d[A-Za-z0-9]*(?:[\s/.-](?:[A-Za-z0-9]*\d[A-Za-z0-9]*|[A-Z](?=\s\d)))*/u;
/** A count of one or two digits after an id's key, never the id: „Personalnummer 2 mal eingeben“. */
const ID_COUNT_AFTER = /^\s(?:mal|Mal|x|Felder|Teile)(?![\p{L}\p{M}])/u;
const notCounted = (_t: string, _k: number, _key: string, value: string, after: string) =>
  !(/^\d{1,2}$/u.test(value) && ID_COUNT_AFTER.test(after));

const MONTH = String.raw`(?:Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember)`;
/** A day's date: „03.05.1980“, „3. Mai 1980“, „3. Mai“, „1980-05-03“, „03/05/1980“. */
const DAY_DATE = String.raw`\d{1,2}\.\s?\d{1,2}\.\s?(?:\d{4}|\d{2})?|\d{1,2}\.\s?${MONTH}(?:\s\d{4})?|\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/(?:\d{4}|\d{2})(?!\d)`;
/** A date of birth: a day's date, a month and year („Mai 1980“) or a year. */
const DATE = String.raw`${DAY_DATE}|${MONTH}\s\d{4}|(?:19|20)\d{2}(?!\d)`;
const BIRTH_KEY = /(?<![\p{L}\p{N}])(?:geboren|geb\.|Geburtsdatum|Geburtstag)(?!\p{L})/giu;
/** Up to five words without digits or punctuation before the date: „geboren in Bremen am …“. */
const BIRTH_WORDS = String.raw`(?:[^\S\n]*[:\-–])?(?:[^\S\n]+[^\s\d,;:!?.]+){0,5}?[^\S\n]*`;
const AFTER_BIRTH = new RegExp(String.raw`^(${BIRTH_WORDS})(${DATE})`, 'u');
/** After „Geburtstag“ only a day („Geburtstag ist am 3. Mai“; „Geburtstag 2019“ is a party). */
const AFTER_BIRTHDAY = new RegExp(String.raw`^(${BIRTH_WORDS})(${DAY_DATE})`, 'u');
/** A date before „geboren“, up to four words between: „ich bin am 03.05.1980 in Bremen geboren“. */
const DATE_BEFORE_BIRTH = new RegExp(
  String.raw`(?<![\p{L}\p{N}.])(?:${DATE})(?=(?:[^\S\n]+[^\s\d,;:!?.]+){0,4}?[^\S\n]+geboren(?!\p{L}))`,
  'gu',
);

/** Birth dates after their key, in the words after it. */
function birthDates(text: string): Proposal[] {
  const out: Proposal[] = [];
  for (const m of text.matchAll(BIRTH_KEY)) {
    const at = m.index + m[0].length;
    const rest = text.slice(at, at + 200);
    const v = (/^geburtstag$/iu.test(m[0]) ? AFTER_BIRTHDAY : AFTER_BIRTH).exec(rest);
    if (v === null) continue;
    const start = at + (v[1] ?? '').length;
    out.push({
      start,
      end: start + (v[2] ?? '').trimEnd().length,
      token: TOKENS.number,
      kind: 'number',
    });
  }
  return out;
}

function birthDatesBefore(text: string): Proposal[] {
  return [...text.matchAll(DATE_BEFORE_BIRTH)].map((m) => ({
    start: m.index,
    end: m.index + m[0].trimEnd().length,
    token: TOKENS.number,
    kind: 'number' as const,
  }));
}

/** A number and a word after it that make it a length, never an id: „8-stellig“, „6 Stellen“. */
const LENGTH_AFTER = /^(?:-?\s?stellig|\s(?:Stellen|Ziffern|Zeichen)(?!\p{L}))/u;

type Keep = (
  text: string,
  keyStart: number,
  key: string,
  value: string,
  after: string,
  filler: string,
) => boolean;

/**
 * The value after a keyword: the filler skipped, then `value`; with at least `digits` digits,
 * no length after it, and what `keep(text, keyStart, key, value, after, filler)` accepts.
 */
function afterKeys(
  text: string,
  key: RegExp,
  filler: RegExp,
  value: RegExp,
  digits: number,
  kind: MaskKind,
  token: string,
  keep: Keep = () => true,
): Proposal[] {
  const out: Proposal[] = [];
  for (const m of text.matchAll(key)) {
    const at = m.index + m[0].length;
    const rest = text.slice(at, at + 200);
    const skipped = filler.exec(rest)?.[0] ?? '';
    const skip = skipped.length;
    const v = value.exec(rest.slice(skip));
    if (v === null || v[0].replace(/\D/gu, '').length < digits) continue;
    const found = v[0].trimEnd();
    const after = rest.slice(skip + found.length);
    if (LENGTH_AFTER.test(after) || !keep(text, m.index, m[0], found, after, skipped)) continue;
    const start = at + skip;
    out.push({ start, end: start + found.length, token, kind });
  }
  return out;
}

const RUN = /(?<![\p{L}\p{N}_.,])\d+(?:[ \-/]\d+)*(?![\p{L}\p{N}_]|[.,]\d)/gu;
const CURRENCY_AFTER =
  /^\s?(?:€|EUR|Euro|USD|US-Dollar|Dollar|\$|CHF|Franken|GBP|Pfund|Cent)(?!\p{L})/u;
const CURRENCY_BEFORE = /(?:€|EUR|USD|\$|CHF|GBP)\s?$/u;
/** A standard before its number and year: „ISO 9001 2015“, „DIN EN 1090 2“. */
const STANDARD_BEFORE = /(?:ISO|DIN|EN|IEC|VDE|VDA|VDI)\s?$/u;
/** A word of quantity before a number written with thousands spaces: „rund 3 000 000 Teile“. */
const QUANTITY_BEFORE =
  /(?:^|[^\p{L}])(?:rund|etwa|ca\.|circa|zirka|ungefähr|über|unter|knapp|fast|insgesamt|bis zu|mehr als|weniger als|gut|nahezu)\s$/iu;

/**
 * Digit runs of 7 digits or more that are no date, no amount, no standard's number and year, no
 * year with a running number („2024-117“) and no quantity with thousands spaces after a word of
 * quantity.
 */
function longNumbers(text: string): Proposal[] {
  const out: Proposal[] = [];
  for (const m of text.matchAll(RUN)) {
    const run = m[0];
    if (run.replace(/\D/gu, '').length < 7) continue;
    if (/^\d{4}-\d{2}-\d{2}$|^\d{1,2}\/\d{1,2}\/\d{2,4}$|^\d{4}[-/]\d{4}$/u.test(run)) continue;
    if (/^(?:19|20)\d{2}[-/]\d{1,4}$/u.test(run)) continue;
    const end = m.index + run.length;
    if (CURRENCY_AFTER.test(text.slice(end, end + 12))) continue;
    const before = text.slice(Math.max(0, m.index - 20), m.index);
    if (CURRENCY_BEFORE.test(before) || STANDARD_BEFORE.test(before)) continue;
    if (/^[1-9]\d{0,2}(?: \d{3})+$/u.test(run) && QUANTITY_BEFORE.test(before)) continue;
    out.push({ start: m.index, end, token: TOKENS.number, kind: 'number' });
  }
  return out;
}

/**
 * The patterns of step 1, in the order they claim their spans; `split`: a match an earlier one
 * overlaps still masks its free digits (a long number after an IBAN or a house number, „[IBAN]
 * 030 23125 000“, whose digit run starts inside the earlier match).
 */
const PATTERNS: readonly { find: (text: string) => Proposal[]; split: boolean }[] = [
  { find: sharedPatterns, split: false },
  // (an IBAN shape first: a phone run may start in its groups, „DE12-3704 0044.0532-…“)
  { find: broadIbans, split: false },
  { find: phoneRuns, split: false },
  { find: spokenEmails, split: false },
  { find: addresses, split: false },
  {
    find: (t) =>
      afterKeys(t, PHONE_KEY, PHONE_FILLER, PHONE_DIGITS, 3, 'phone', TOKENS.phone, dialled),
    split: false,
  },
  {
    find: (t) => afterKeys(t, ID_KEY, ID_FILLER, ID_VALUE, 1, 'number', TOKENS.number, notCounted),
    split: false,
  },
  { find: birthDates, split: false },
  { find: birthDatesBefore, split: false },
  { find: longNumbers, split: true },
];

/** Address words: only at a title chain's start („Frau Dr.“). */
const ADDRESS_WORD = String.raw`(?:Herrn|Herr|Frau|HERRN|HERR|FRAU|Hrn\.|Hr\.|Fr\.|Frl\.|Hr(?=\s+\p{Lu}))`;
const FACULTY = String.raw`(?:med|dent|vet|rer|nat|pol|oec|soc|phil|jur|iur|h|c|habil|theol|paed|sc|agr|ing|techn|em|univ|mult|pharm|hum|biol|math|publ|troph)`;
/**
 * Faculties after a doctor's title, with their dot or, before a capital, without („Dr. med
 * Kowalski“); at most eight (bounded, so no start rescans a long run).
 */
const FACULTIES = String.raw`(?:\s*${FACULTY}(?:\.|(?=\s+\p{Lu}))){0,8}`;
/**
 * A doctor's or professor's title, with its faculties or a degree after a hyphen („Dr. med.
 * dent.“, „Dr. rer. nat.“, „Dr.-Ing.“), in capitals („DR.“), without its dot before a capital
 * („Dr Kowalski“), or spelled out as a speech recogniser writes it („Doktor“, „Professorin“).
 */
const ACADEMIC = String.raw`(?:(?:(?:Dr|DR|Prof|PROF)\.(?:-\p{L}+\.)?|Doktorin|Doktor|Professorin|Professor)${FACULTIES}|(?:Dr|DR|Prof|PROF)(?=\s+\p{Lu}))`;
/**
 * A degree: only after another title („Herr Dipl.-Ing.“; „ein Dipl.-Ing. Maschinenbau“ stays):
 * „Dipl.-Wirt.-Ing.“, „Dipl.-Kauffrau“, „Mag. rer. soc. oec.“, „M.Sc.“, „B.A.“, „LL.M.“, „MBA“,
 * „Univ.“, „(FH)“.
 */
const DEGREE = String.raw`(?:Dipl\.(?:-\p{L}+\.?)*|Diplom-\p{L}+|Ing\.|Mag\.|(?:B|M)\.\s?(?:Sc|A|Eng|Ed|Arch|Mus|F\.A)\.|LL\.\s?[MB]\.|MBA|MSc|BSc|Univ\.|\((?:FH|TU|TH|Univ\.?|BA|DH|HS|Uni|PH)\))${FACULTIES}`;
/**
 * A title, also chained („Frau Dr.“, „Prof.Dr.“), followed by whitespace or, after a dot, by a
 * capital („Dr.Kowalski“). At most eight titles after the first, and eight faculties after each:
 * a run of glued titles whose end fits nowhere („Dr.(FH)Dr.(FH)…“) would otherwise be rescanned
 * from every title in it (quadratic); a longer chain ends after the eighth, and the next title
 * starts a chain of its own.
 */
const TITLE_CHAIN = new RegExp(
  String.raw`(?<![\p{L}\p{N}_])(?:${ADDRESS_WORD}|${ACADEMIC})(?:(?:\s+|(?<=[.)]))(?:${ACADEMIC}|${DEGREE})){0,8}(?:(?<=\.)(?=\p{Lu})|(?=\s))`,
  'gu',
);
const CAPITALISED = /\p{Lu}[\p{L}\p{M}'’‘`´-]*/uy;
const GAP = /\s*/uy;
/**
 * The particles of a name after a title: „von und zu“, „von“ or „van“ (with „der“, „den“, „dem“,
 * „de“), „de“ (with „la“, „le“), „del“, „della“, „di“, „da“, „du“, „dos“, „ten“, „ter“, in lower
 * case. Never „vom“, „zum“, „zur“, „der“, „des“ first („die Frau vom Wareneingang“, „Herr der
 * Lage“), never „zu“ alone („Frau zu Hause“); a particle that starts with a capital is
 * {@link particleRun}'s.
 */
const PARTICLE =
  /(?:von\s+und\s+zu|(?:von|van)(?:\s+(?:der|den|dem|de))?|de(?:\s+(?:la|le))?|del|della|di|da|du|dos|ten|ter)\s+(?=\p{Lu})/uy;
/**
 * The particles after a name word („Herr Jan von Bergen“): never „von der“, „von dem“ („Herr
 * Kowalski von der Spedition“); all of them after a title of nobility („Freiherr von dem …“).
 */
const NAME_PARTICLE =
  /(?:von|van(?:\s+(?:der|den))?|de(?:\s+(?:la|le))?|del|della|di|da|du|dos|ten|ter)\s+(?=\p{Lu})/uy;
const NOBILITY = new Set([
  'Graf',
  'Gräfin',
  'Freiherr',
  'Freifrau',
  'Freiin',
  'Baron',
  'Baronin',
  'Ritter',
  'Edler',
  'Edle',
  'Prinz',
  'Prinzessin',
  'Fürst',
  'Fürstin',
  'Herzog',
  'Herzogin',
]);
/** An acronym, never a name after a particle: „Herr Kowalski von DHL“. */
const ACRONYM = /^\p{Lu}{2,}(?!\p{Ll})/u;
/**
 * A department after „von der“, no name: a noun with its ending („Spedition“, „Buchhaltung“,
 * „Logistik“, „Kanzlei“, „Gesellschaft“, „Universität“).
 */
const DEPARTMENT = /^\p{Lu}\p{Ll}{2,}(?:ung|ion|ei|schaft|tät|ik)(?![\p{L}\p{M}])/u;
/** A degree's qualifier in brackets after a title: „(FH)“. */
const QUALIFIER = /\((?:FH|TU|TH|Univ\.?|BA|DH|HS|Uni|PH)\)/uy;
/**
 * Words that start a title chain of their own (`TITLE_CHAIN`): never the name, and the end of the
 * name before them („Herr Herr Kowalski“: the second chain masks „Herr Kowalski“).
 */
const CHAIN_STARTS = new Set([
  'herr',
  'herrn',
  'frau',
  'hr',
  'hrn',
  'fr',
  'frl',
  'dr',
  'prof',
  'doktor',
  'doktorin',
  'professor',
  'professorin',
]);
/** Abbreviations of a title with their dot inside a chain, never taken as the name („Univ.“). */
const TITLE_ABBREVIATIONS = new Set([
  'dipl',
  'ing',
  'mag',
  'univ',
  'mult',
  'habil',
  'med',
  'dent',
  'rer',
  'nat',
  'phil',
  'jur',
  'oec',
  'techn',
  'sc',
  'msc',
  'bsc',
  'kfm',
  'kffr',
  'wirt',
]);
/** A determiner before a title makes it a noun („der Herr von der Spedition“, „die Frau am Tor“). */
const DETERMINERS = new Set([
  'der',
  'die',
  'das',
  'den',
  'dem',
  'des',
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
  'jede',
  'jeder',
  'jeden',
  'jedem',
  'diese',
  'dieser',
  'diesen',
  'diesem',
  'unsere',
  'unserer',
  'unseren',
  'unserem',
  'eure',
  'ihre',
  'seine',
  'meine',
  'deine',
]);

/**
 * Capitalised words after a name that are no name: „Bescheid“, a time of day („Herrn Kowalski
 * Bescheid geben“, „Frau Kowalski Vormittag“). Right after the title they are one („Herr
 * Bescheid“).
 */
const NO_NAME = new Set([
  'Bescheid',
  'Vormittag',
  'Nachmittag',
  'Vormittags',
  'Nachmittags',
  'Frühschicht',
  'Spätschicht',
  'Nachtschicht',
]);
/**
 * Words that are never a name, also right after a title, compared in lower case: function words
 * a sentence starts with („Mo. bis Fr. Die Spedition“), a polite pronoun („Frau Kowalski Ihre
 * Nummer“), „Plus“ („Office Prof. Plus“), „KW“, „Vollzeit“ („eine Frau Vollzeit“). Function words
 * that are surnames too are {@link SENTENCE_WORDS}.
 */
const STOP_WORDS = new Set(
  [
    'Der',
    'Die',
    'Das',
    'Den',
    'Dem',
    'Des',
    'Ein',
    'Eine',
    'Einen',
    'Einem',
    'Einer',
    'Eines',
    'Kein',
    'Keine',
    'Und',
    'Oder',
    'Aber',
    'Danach',
    'Dort',
    'Hier',
    'Wir',
    'Ich',
    'Wie',
    'Was',
    'Wer',
    'Wann',
    'Warum',
    'Wenn',
    'Als',
    'Auch',
    'Noch',
    'Nur',
    'Schon',
    'Jetzt',
    'Also',
    'Bitte',
    'Danke',
    'Nein',
    'Doch',
    'Mit',
    'Von',
    'Vom',
    'Zum',
    'Zur',
    'Für',
    'Nach',
    'Vor',
    'Über',
    'Unter',
    'Seit',
    'Bis',
    'Ohne',
    'Gegen',
    'Durch',
    'Heute',
    'Gestern',
    'Sie',
    'Ihnen',
    'Ihr',
    'Ihre',
    'Ihren',
    'Ihrem',
    'Ihrer',
    'Ihres',
    'Plus',
    'KW',
    'Vollzeit',
    'Teilzeit',
  ].map((w) => w.toLocaleLowerCase('de')),
);
/**
 * Function words that are surnames too („Herr Weil“, „Frau Dann“): no name only where a sentence
 * may start, after „Fr.“ (Friday: „bis Fr. Dann kommt …“) or an initial's dot („Frau E. Dann
 * ging sie“); a name after any other title and after a name word („Frau Anna Weil“).
 */
const SENTENCE_WORDS: ReadonlySet<string> = new Set(['dann', 'weil']);
/**
 * The words of a name particle, compared in lower case: „von“, „van“, „vom“, „zu“, „zum“, „zur“,
 * „de“, „der“, „den“, „dem“, „des“, „la“, „le“, „ten“, „ter“, „del“, „della“, „di“, „da“, „du“,
 * „dos“ (and „und“ in „von und zu“).
 */
const PARTICLE_WORDS: ReadonlySet<string> = new Set([
  'von',
  'van',
  'vom',
  'zu',
  'zum',
  'zur',
  'de',
  'der',
  'den',
  'dem',
  'des',
  'la',
  'le',
  'ten',
  'ter',
  'del',
  'della',
  'di',
  'da',
  'du',
  'dos',
]);
/** Most words of a run of particles ({@link particleRun}): „Von Und Zu“ has three. */
const PARTICLE_RUN_WORDS = 4;
const LETTERS = /\p{L}+/uy;
const SPACES = /\s+/uy;

/**
 * The length of the run of particle words at `at` that a capitalised word follows, else 0: words
 * of {@link PARTICLE_WORDS} in any case („Zur “, „Von Der “, „VON “, „van Der “, „Von und zu “),
 * at most {@link PARTICLE_RUN_WORDS}, the longest such run. `capital`: its first word starts with
 * a capital (a lower-case first word is {@link PARTICLE}'s, never „vom“, „zum“, „zur“, „der“ or
 * „zu“ alone: „die Frau vom Wareneingang“, „Frau zu Hause“). Right after a title or a name word,
 * a capitalised particle is read as a name's, never as a function word („Herr Zur Mühlen“, „Frau
 * Von Der Leyen“, „Herr VON BERGEN“, „Herr Jan Von Bergen“: privacy first, so „Herr Zum Glück“ is
 * replaced too). Bounded: it reads {@link PARTICLE_RUN_WORDS} words at most.
 */
function particleRun(text: string, at: number, capital: boolean, previous = ''): number {
  let pos = at;
  let best = 0;
  for (let k = 0; k < PARTICLE_RUN_WORDS; k++) {
    const word = sticky(LETTERS, text, pos);
    if (word === '' || (k === 0 && capital && !/^\p{Lu}/u.test(word))) break;
    const key = word.toLocaleLowerCase('de');
    // „und“ only between „von“ and „zu“
    const und =
      key === 'und' &&
      previous === 'von' &&
      /^\s+zu\s/iu.test(text.slice(pos + word.length, pos + word.length + 8));
    if (!PARTICLE_WORDS.has(key) && !und) break;
    const gap = sticky(SPACES, text, pos + word.length);
    if (gap === '') break;
    pos += word.length + gap.length;
    previous = key;
    if (!und && /^\p{Lu}/u.test(text.charAt(pos))) best = pos - at;
  }
  return best;
}
/** A run of particles in capitals only („VON DER “): no acronym follows it, a name in capitals. */
const capitalsOnly = (run: string): boolean => run === run.toLocaleUpperCase('de');
/**
 * The particle at `at`: `lower`'s (its first word in lower case, {@link PARTICLE} or
 * {@link NAME_PARTICLE}) with the particle words after it („von Der “), else a run that starts
 * with a capital ({@link particleRun}); `''` for none.
 */
function particleAt(text: string, at: number, lower: RegExp): string {
  const head = sticky(lower, text, at);
  const last = head.trim().split(/\s+/u).at(-1) ?? '';
  const length =
    head === ''
      ? particleRun(text, at, true)
      : head.length + particleRun(text, at + head.length, false, last);
  return text.slice(at, at + length);
}
/**
 * A lower-case „von“, „van“ or „de“ followed by capitalised particle words („van De “, „de La “),
 * never „von der“, „von dem“, „von den“ in any case: a name's particle after a determiner too.
 */
const mixedParticle = (particle: string): boolean =>
  /^(?:von|van|de)(?:\s+\p{Lu}\p{Ll}*)+\s+$/u.test(particle) &&
  !/^von\s+d(?:er|em|en)\s/iu.test(particle);
/** „von der“, „van den“ … before a department („Spedition“, „Buchhaltung“): no name. */
const departmentAfter = (particle: string, after: string): boolean =>
  /^(?:von|van)\s+(?:der|dem|den)\s+$/iu.test(particle) && DEPARTMENT.test(after);
/**
 * „Fr.“ as Friday before these, never a surname: a time of day, a calendar week, a day's task
 * („Fr. Vormittag“, „bis Fr. KW 47“, „Jeden Fr. Inventur“).
 */
const FRIDAY_NEXT = new Set([
  'Vormittag',
  'Vormittags',
  'Nachmittag',
  'Nachmittags',
  'Frühschicht',
  'Spätschicht',
  'Nachtschicht',
  'Frühdienst',
  'Spätdienst',
  'Nachtdienst',
  'KW',
  'Inventur',
  'Lieferung',
  'Lieferungen',
  'Anlieferung',
  'Auslieferung',
  'Abholung',
  'Zählung',
  'Besprechung',
  'Schulung',
  'Wartung',
  'Abrechnung',
  'Tour',
  'Touren',
  'Feiertag',
  'Ruhetag',
  'Liefertag',
  'Abholtag',
]);
/** Times of day that are surnames too: Friday only after a weekday or „am“ („am Fr. Abend“). */
const FRIDAY_AMBIGUOUS = new Set([
  'Mittag',
  'Mittags',
  'Abend',
  'Abends',
  'Morgen',
  'Morgens',
  'Früh',
  'Nacht',
]);
/** Words before „Fr.“ that never stand before „Frau“: „am Fr.“, „jeden Fr.“, „ab Fr.“. */
const FRIDAY_BEFORE = new Set([
  'am',
  'ab',
  'jeden',
  'jeder',
  'jedem',
  'diesen',
  'diesem',
  'nächsten',
  'nächstem',
  'letzten',
  'letztem',
  'kommenden',
  'vom',
  'zum',
]);
/** A weekday and a range or a list before „Fr.“: „Mo. bis Fr.“, „Mo–Fr.“, „Di., Fr.“, „Mi, Fr.“. */
const WEEKDAY_BEFORE =
  /(?:^|[^\p{L}])(?:(?:Mo|Di|Mi|Do|Sa|So)\.?\s*(?:bis|[–—-])|(?:Mo|Di|Mi|Do|Sa|So)\.\s*(?:,|und|u\.|&|\/)|(?:Mo|Di|Mi|Do|Sa)\s*(?:,|und|&|\/))\s*$/u;
/**
 * An academic title or a degree in a title chain („Dr.“, „Prof.“, „Doktor“, „Dipl.-Ing.“): a
 * person, also after a determiner („der Dr. Zur Lippe“).
 */
const ACADEMIC_TITLE = /(?<!\p{L})(?:Dr|DR|Prof|PROF|Doktor|Professor|Dipl|Diplom|Ing\.|Mag\.)/u;
/** A spoken or dotless title before a noun it forms („keinen Doktor Titel“, „ein Dr Labor“). */
const SPOKEN_TITLE = /^(?:Doktorin|Doktor|Professorin|Professor|Dr|DR|Prof|PROF|Hr)$/u;
const TITLE_HEADS = new Set([
  'Titel',
  'Titels',
  'Arbeit',
  'Arbeiten',
  'Grad',
  'Prüfung',
  'Vorlesung',
  'Vorlesungen',
  'Notdienst',
  'Labor',
  'Praxis',
  'Stelle',
  'Stellen',
  'Kolloquium',
  'Studium',
  'Kandidat',
  'Kandidatin',
]);

/** Whether „Fr.“ at `start` is Friday before the word `next`. */
function friday(text: string, start: number, next: string): boolean {
  if (FRIDAY_NEXT.has(next)) return true;
  if (!FRIDAY_AMBIGUOUS.has(next)) return false;
  return (
    WEEKDAY_BEFORE.test(text.slice(Math.max(0, start - 12), start)) ||
    FRIDAY_BEFORE.has(wordBefore(text, start) ?? '')
  );
}

/** Whether the patterns of step 1 find personal data in `text` (`roles.ts`, `scan`). */
export function hasPattern(text: string): boolean {
  return PATTERNS.some((p) => p.find(text).length > 0);
}

/** The masker of one role file: its terms, indexed once. */
export class Masker {
  private readonly literals: TermIndex;
  private readonly names: TermIndex;
  /** The words of every name (`nameKey`): taken into an e-mail address right after them. */
  private readonly nameWords: ReadonlySet<string>;
  /**
   * The same by their second key (`labels.ts` `plainKey`, round 8 of the review of step 4), each
   * with the entries of its names and whether one of them replaces a plain spelling standing
   * alone (`Term.plainAnywhere`, round 11).
   */
  private readonly plainWords: ReadonlyMap<string, { entries: Set<string>; anywhere: boolean }>;
  /** `prep`'s masker (`plainStrong`): an ordinary word takes no address by its second key. */
  private readonly plainStrong: boolean;
  /** The entries of the words taken into an address by their plain spelling alone (round 11). */
  private readonly plainTaken = new Set<string>();

  /**
   * `anyCase`: name parts match in any case (the role check, {@link roleNameProblems});
   * `plainStrong`: `prep`'s masker (rounds 9 and 10 of the review of step 4, `names.ts`
   * `TermIndexOptions`): a word that matches a name of one word by `plainKey` only stays where it
   * is an ordinary word or stands in a noun position, outside a strong name position (round 11:
   * or its entries say `plain: false`; replaced, it gives `plain-masked`).
   */
  constructor(terms: readonly Term[], options: TermIndexOptions = {}) {
    this.literals = new TermIndex(
      terms.filter((t) => t.kind === 'literal'),
      options,
    );
    const names = terms.filter((t) => t.kind === 'names');
    this.names = new TermIndex(names, options);
    this.nameWords = new Set(names.flatMap((t) => t.words));
    const plainWords = new Map<string, { entries: Set<string>; anywhere: boolean }>();
    for (const t of names) {
      for (const key of t.plain) {
        const known = plainWords.get(key) ?? { entries: new Set<string>(), anywhere: false };
        for (const e of t.entries) known.entries.add(e);
        known.anywhere ||= t.plainAnywhere;
        plainWords.set(key, known);
      }
    }
    this.plainWords = plainWords;
    this.plainStrong = options.plainStrong === true;
  }

  /**
   * The entries a word matched by `plainKey` only and was kept for (`plainStrong`, round 10 of the
   * review of step 4), over every {@link mask} so far: `prep` warns `part-common` for each.
   */
  plainKept(): Set<string> {
    return new Set([...this.literals.plainKept, ...this.names.plainKept]);
  }

  /**
   * The entries a word matched by `plainKey` only and was replaced for outside a strong name
   * position (`plainStrong`, round 11 of the review of step 4, R10-PREP-PLAIN-OVERMASK-SILENT),
   * also taken into an e-mail address, over every {@link mask} so far: `prep` warns
   * `plain-masked` for each.
   */
  plainMasked(): Set<string> {
    return new Set([...this.literals.plainMasked, ...this.names.plainMasked, ...this.plainTaken]);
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
    for (const { find, split } of PATTERNS) {
      for (const p of find(text).sort((a, b) => a.start - b.start)) {
        if (take({ ...p, entry: null }) || !split) continue;
        // the free digits of a long number an earlier match overlaps
        for (const [start, end] of freeDigits(text, covered, p.start, p.end)) {
          take({ ...p, start, end, entry: null });
        }
      }
    }
    this.emailNames(text, spans, covered);
    for (const f of this.literals.find(text, free)) {
      take({
        start: f.start,
        end: f.end,
        token: f.term.token,
        kind: 'literal',
        entry: f.term.entries[0] ?? null,
      });
    }
    /** The spans of a listed given name („Brigitte“): a surname may follow it after a title. */
    const given = new Set<Span>();
    for (const f of this.names.find(text, free)) {
      const span: Span = {
        start: f.start,
        end: f.end,
        token: f.term.token,
        kind: 'names',
        entry: f.term.entries[0] ?? null,
      };
      if (take(span) && f.term.part && f.term.given) given.add(span);
    }
    this.titles(text, spans, covered, given);
    return mergeNames(
      text,
      spans.sort((a, b) => a.start - b.start),
    );
  }

  /**
   * After step 1: the words of listed names right before an e-mail address (only spaces between,
   * up to four, in any case) are taken into it, so no name stays before `[E-Mail]` („erika
   * mustermann at …“, „erika m at …“, „mustermann erika at …“). Each address looks only at the
   * words before it, so this is linear in the text. In `prep` (`plainStrong`) a word that is a
   * name's only by its second key is taken unless it is an ordinary word as written
   * (`labels.ts` `isCommonSpelling`, round 11: „schon“, never „frohlich“) or its entries say
   * `plain: false`, and gives its entries `plain-masked` (round 11).
   */
  private emailNames(text: string, spans: readonly Span[], covered: Uint8Array): void {
    if (this.nameWords.size === 0) return;
    for (const email of spans) {
      if (email.kind !== 'email') continue;
      for (let k = 0; k < 4; k++) {
        let end = email.start;
        while (end > 0 && email.start - end < 3 && /[ \t]/u.test(text.charAt(end - 1))) end--;
        if (end === email.start) break;
        let begin = end;
        while (begin > 0 && /[\p{L}\p{M}'’‘`´]/u.test(text.charAt(begin - 1))) begin--;
        if (begin === end || /[\p{N}_]/u.test(text.charAt(begin - 1))) break;
        if (covered.subarray(begin, end).includes(1)) break;
        const word = text.slice(begin, end);
        if (!this.nameWords.has(nameKey(word))) {
          const plain = this.plainWords.get(plainKey(word));
          if (plain === undefined) break;
          if (this.plainStrong) {
            // (`prep`: an ordinary word as written, „schon“ for a listed „Schön“, only by the
            // exact key; an entry with `plain: false` only by its exact spellings; round 11)
            if (isCommonSpelling(word) || !plain.anywhere) break;
            for (const e of plain.entries) this.plainTaken.add(e);
          }
        }
        covered.fill(1, begin, email.start);
        email.start = begin;
      }
    }
  }

  /**
   * Step 4: titles taken into the name after them (also after a name particle), or with up to
   * four capitalised words and initials (and a particle after one) as `[Person]`.
   */
  private titles(text: string, spans: Span[], covered: Uint8Array, given: ReadonlySet<Span>): void {
    const nameAt = new Map(spans.filter((s) => s.kind === 'names').map((s) => [s.start, s]));
    const free = (start: number, end: number) => !covered.subarray(start, end).includes(1);
    for (const m of text.matchAll(TITLE_CHAIN)) {
      const start = m.index;
      const chainEnd = start + m[0].length;
      if (!free(start, chainEnd)) continue;
      let at = chainEnd + sticky(GAP, text, chainEnd).length;
      const next = sticky(CAPITALISED, text, at);
      if (m[0] === 'Fr.' && friday(text, start, next)) continue;
      if (SPOKEN_TITLE.test(m[0]) && TITLE_HEADS.has(next)) continue;
      let particle = particleAt(text, at, PARTICLE);
      // after „Fr.“ (Friday: „bis Fr. Von 8 bis 12“) a particle starting with a capital only of
      // two capitalised words or more („Fr. Von Der Heide“)
      if (
        m[0] === 'Fr.' &&
        /^\p{Lu}/u.test(particle) &&
        !/^\p{Lu}\p{L}*\s+\p{Lu}/u.test(particle)
      ) {
        particle = '';
      }
      if (particle !== '' && free(at, at + particle.length)) {
        const after = text.slice(at + particle.length, at + particle.length + 40);
        // „Herr von der Spedition“, „Frau Von Der Buchhaltung“: a department, no name
        if (departmentAfter(particle, after)) continue;
        if (
          !DETERMINERS.has(wordBefore(text, start) ?? '') ||
          // an academic title names a person after a determiner too („der Dr. Zur Lippe“)
          ACADEMIC_TITLE.test(m[0]) ||
          // after a determiner only „von“, „van“, „de“ right before a name, never before an
          // acronym: „die Frau von Bergen“, but „der Herr von der Spedition“, „der Herr von DHL“
          // („der Herr VON BERGEN“ in capitals is a name); a lower-case „von“, „van“, „de“ with
          // capitalised particle words after it too („der Herr van De Velde“, „die Frau de La
          // Cruz“), but never „von der“, „von dem“, „von den“ (a department, see above)
          ((/^(?:von|van|de)\s+$/iu.test(particle) || mixedParticle(particle)) &&
            (!ACRONYM.test(after) || capitalsOnly(particle)))
        ) {
          at += particle.length;
        }
      }
      // a title in capitals („HERR KOWALSKI“) takes two words at most: the text may be all capitals
      const most = m[0] === m[0].toLocaleUpperCase('de') ? 2 : 4;
      const words = this.wordsAfter(text, at, most, m[0] === 'Fr.', '', nameAt, free);
      const listed = words.listed;
      if (listed === undefined || (words.end !== null && !words.hyphen)) {
        // „Frau Anna [Wiesenhöfer]“: the words before a listed name are a person of their own
        if (words.end === null) continue;
        covered.fill(1, start, words.end);
        spans.push({ start, end: words.end, token: TOKENS.person, kind: 'titles', entry: null });
        continue;
      }
      this.intoListed(text, start, listed, words.hyphen, most, given.has(listed), nameAt, free);
      covered.fill(1, start, listed.end);
    }
  }

  /**
   * The title at `start` taken into the listed name after it („Frau Dr. [Inventurleitung]“ →
   * „[Inventurleitung]“). When more of a name joins the listed one, a hyphenated word before or
   * after it („Lehmann-Wiesenhöfer“, „Wiesenhöfer-Lehmann“) or, after a listed given name, further
   * name words („Frau Brigitte Schneider“, „Brigitte von Bergen“), the whole name is another
   * person's or unclear: `[Person]` (never the listed role, never a word left).
   */
  private intoListed(
    text: string,
    start: number,
    listed: Span,
    hyphen: boolean,
    most: number,
    given: boolean,
    nameAt: ReadonlyMap<number, Span>,
    free: Free,
  ): void {
    const own = text.slice(listed.start, listed.end);
    listed.start = start;
    let end: number | null = null;
    if (text.charAt(listed.end) === '-') {
      end = this.wordsAfter(text, listed.end + 1, most, false, '', nameAt, free).end;
    } else if (given && text.charAt(listed.end) === ' ') {
      end = this.wordsAfter(text, listed.end + 1, most, false, own, nameAt, free).end;
    }
    if (!hyphen && end === null) return;
    listed.end = Math.max(listed.end, end ?? 0);
    listed.token = TOKENS.person;
    listed.kind = 'titles';
    listed.entry = null;
  }

  /**
   * The name words from `at` (after a title, or after a listed name: `last`, its last word):
   * up to `most` capitalised words, initials („E.“) and title words between („Univ.“, „(FH)“, never
   * the name), a particle after a word („Jan von Bergen“); `end` is `null` without one. Stops at
   * a listed name (`listed`), also one joined by a hyphen to the word before (`hyphen`:
   * „Lehmann-[Wiesenhöfer]“). `sentence`: a sentence may start at `at` (after „Fr.“), so a
   * function word that is a surname too ends it there ({@link SENTENCE_WORDS}).
   */
  private wordsAfter(
    text: string,
    at: number,
    most: number,
    sentence: boolean,
    last: string,
    nameAt: ReadonlyMap<number, Span>,
    free: Free,
  ): { end: number | null; listed?: Span; hyphen: boolean } {
    let pos = at;
    let end: number | null = null;
    // (after a listed name, its word counts: „Brigitte Bescheid“ keeps „Bescheid“)
    let names = last === '' ? 0 : 1;
    let previous = last;
    // a sentence may start here: after „Fr.“ or an initial's dot
    let open = sentence;
    for (let tokens = 0; tokens < 8; tokens++) {
      let from = pos;
      if (previous !== '') {
        const p = particleAt(text, from, NOBILITY.has(previous) ? PARTICLE : NAME_PARTICLE);
        const after = text.slice(from + p.length, from + p.length + 40);
        if (
          p !== '' &&
          // an acronym after a lower-case particle is no name („Herr Kowalski von DHL“)
          (!ACRONYM.test(after) || !/^\p{Ll}/u.test(p)) &&
          // „Herr Kowalski Von Der Spedition“: a department, no name
          !departmentAfter(p, after)
        ) {
          from += p.length;
        }
      }
      const listed = nameAt.get(from);
      if (listed !== undefined) return { end, listed, hyphen: false };
      const qualifier = sticky(QUALIFIER, text, from);
      let word = qualifier !== '' ? qualifier : sticky(CAPITALISED, text, from);
      let joined: Span | undefined;
      if (word !== '' && !free(from, from + word.length)) {
        // a hyphenated word running into a listed name („Lehmann-[Wiesenhöfer]“): its free part
        let cut = from;
        while (cut < from + word.length && free(cut, cut + 1)) cut++;
        joined = text.charAt(cut - 1) === '-' ? nameAt.get(cut) : undefined;
        if (joined === undefined || cut - 1 <= from) break;
        word = text.slice(from, cut - 1);
      }
      if (word === '') break;
      const key = word.toLocaleLowerCase('de');
      if (
        STOP_WORDS.has(key) ||
        CHAIN_STARTS.has(key) ||
        (open && SENTENCE_WORDS.has(key)) ||
        (names > 0 && NO_NAME.has(word))
      ) {
        break;
      }
      let wordEnd = from + word.length;
      const dot = text.charAt(wordEnd) === '.';
      const title = qualifier !== '' || (dot && TITLE_ABBREVIATIONS.has(key));
      const initial = !title && /^\p{Lu}$/u.test(word);
      const dotted = (title || initial) && dot;
      if (dotted) wordEnd++;
      if (!title) {
        // (an initial's dot may end the sentence: „Das sagte Frau E.“ → „Das sagte [Person].“)
        end = from + word.length;
        previous = word;
        if (!initial) names++;
      }
      if (joined !== undefined) return { end, listed: joined, hyphen: true };
      open = initial && dotted;
      if (names >= most) break;
      if (text.charAt(wordEnd) === ' ') pos = wordEnd + 1;
      else if (dotted || qualifier !== '')
        pos = text.charAt(wordEnd) === '-' ? wordEnd + 1 : wordEnd;
      else break;
    }
    return { end, hyphen: false };
  }
}

/** The free stretches of `[start, end)` that hold a digit, trimmed to their first and last digit. */
function freeDigits(
  text: string,
  covered: Uint8Array,
  start: number,
  end: number,
): [number, number][] {
  const out: [number, number][] = [];
  let i = start;
  while (i < end) {
    while (i < end && (covered[i] === 1 || !/\d/u.test(text.charAt(i)))) i++;
    let j = i;
    let last = i;
    while (j < end && covered[j] !== 1) {
      if (/\d/u.test(text.charAt(j))) last = j + 1;
      j++;
    }
    if (last > i) out.push([i, last]);
    i = j;
  }
  return out;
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
  'a role that holds a name of this file, a word of mask or a title with a name (Frau …, Dr. …): a role names a function, never a person, and heads every segment unmasked. When a label holds its role’s word beside the person’s name (a department in its brackets, „(<organisation> Einkauf)“ beside the role „Einkauf“), set parts: false for that label and list the person under the top-level names as „- { name: <given name> <surname>, role: <role> }“, so the given name and the surname are still replaced alone; when the person’s name itself holds the role’s word, rename the role';

/** What the sticky `re` matches at `at` in `text` (`''` for nothing), without copying the text. */
function sticky(re: RegExp, text: string, at: number): string {
  re.lastIndex = at;
  return re.exec(text)?.[0] ?? '';
}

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
