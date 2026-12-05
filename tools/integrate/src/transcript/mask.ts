/**
 * Masking a turn's text (M6 S6 §3.4), deterministic, in this order, each step skipping what an
 * earlier one replaced:
 *
 * 1. **Patterns**, a superset of the shared check (`@analyzr/contracts/personal-data`, tuned
 *    for few false positives in process texts): first the shared e-mail, phone and IBAN
 *    matches, then this module's broader rules for speech and notes: a phone number with dots
 *    between its groups (`030.23125.000`, read by the shared check as if the dots were spaces) →
 *    `[Telefon]`; any IBAN shape without the checksum (a misheard IBAN), its groups split by
 *    spaces, dots or hyphens → `[IBAN]`; spoken and written-out e-mail addresses („erika punkt
 *    mustermann at nordwind punkt de“, `(at)`, `(dot)`), a listed full name right before one
 *    taken into it → `[E-Mail]`; a street with its house number (`…straße|str.|allee|gasse|damm|
 *    ufer|chaussee <n>`, also hyphenated „Karl-Marx-Straße 12“ and with `Nr.`, and
 *    `…weg|platz|ring|markt <n>` only with a following postal code and town), with
 *    `, <5 digits> <Ort>` → `[Adresse]`, but no aisle of a warehouse („Regalgasse 12“, „In Gasse
 *    4“) and no buyer or runner („Verkäufer 5“, „Läufer 3“); the number after `Tel.`, `Telefon`,
 *    `Handy`, `Mobil`, `Durchwahl`, `Fax` → `[Telefon]`, but not a count after the channel („am
 *    Telefon 300 Anrufe“, „Telefon 24/7“); the number or letter-and-digit code after
 *    `Personalnummer`, `PNr`, `Pers.-Nr.`, `Mitarbeiter-ID` (and other personal ids) and the date
 *    after `geboren (am)` or `Geburtsdatum` or right before `geboren` → `[Nummer]`, but not a
 *    length („8-stellig“); a digit run of 7 digits or more that is no date and no amount with a
 *    currency → `[Nummer]`. First, so `vorname.nachname@…` goes whole.
 * 2. **Literals** of `mask` → `[geschwärzt]` (case-insensitive, whole words).
 * 3. **Names** of the role file → `[<role>]` or `[Person]` (`names.ts`).
 * 4. **Address titles** `Herr`, `Herrn`, `Frau`, `Hr.`, `Fr.`, `Dr.`, `Prof.`, also with a
 *    faculty or a degree and chained („Frau Dr. med.“, „Herr Dr.-Ing.“, „Herr Dipl.-Ing.“,
 *    „Prof. Dr.“), without the dot („Dr Kowalski“) or spelled out („Frau Doktor“), before up to
 *    three capitalised words, after a name particle („Herr von Bergen“, „Frau van der Heide“) →
 *    `[Person]`; a title right before a name of step 3 is taken into it („Frau [Inventurleitung]“
 *    → „[Inventurleitung]“). Privacy first, so a noun right after the name goes with it („Frau
 *    Kowalski Rechnung“ → „[Person]“), except „Bescheid“, a polite pronoun („Ihnen“) and a time
 *    of day; „Fr.“ after a weekday („Mo. bis Fr.“) or before a time of day is Friday.
 *
 * Two replaced names next to each other with the same token (only spaces or hyphens between, „Erika
 * Mustermann“ by its two parts) become one. Step 5, the omitted segments, runs on the segments
 * (`segments.ts`). What the rules miss stays: a first name nobody listed (also before a spoken
 * address, „jan [E-Mail]“), a misspelled name, a name part of two letters said alone („Li“ of
 * „Wei Li“, `part-short`), a listed surname that is also a noun after an article („im Lager“),
 * „Max.“ ending a sentence before one that starts with a digit, an address without a street type,
 * digits spoken as words, a statement about a person, a name after „zu“ („Herr zu Guttenberg“)
 * or after an article, a title and „von der“ („der Herr von der Heide“, read as „der Herr von der
 * Spedition“), a short extension before a capitalised word („Tel. 315 Lager“, read as „Telefon
 * 300 Anrufe“); the consultant looks before the agent reads (confirmation 1) and adds a name or
 * omits the segment. Linear in the text (no regex scans the rest of the text from every position;
 * the shared check's own cost is quadratic in its matches, to fix with plugin 0.1.7). Pure, no
 * I/O.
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

/**
 * Phone numbers with dots between the groups („030.23125.000“, „+49.30.23125.000“, „0171.2312500“),
 * which the shared check never reads: a run of digits and dots that starts with `0` or `+` is a
 * phone number when the shared check, given the 40 characters before it (an id's label) and the
 * run with spaces for the dots, finds exactly that run (so „0815.12.34“, an article code, and
 * „03.05.1980“, a date, stay).
 */
const DOTTED_RUN = /(?<![\p{L}\p{N}_.,+\-/])(?:\+|0)\d*(?:\.\d+)+(?![\p{L}\p{N}_]|[.,]\d)/gu;

function dottedPhones(text: string): Proposal[] {
  const out: Proposal[] = [];
  for (const m of text.matchAll(DOTTED_RUN)) {
    const from = Math.max(0, m.index - 40);
    const probe = text.slice(from, m.index) + m[0].replaceAll('.', ' ');
    const at = m.index - from;
    if (
      personalDataWarnings(probe).some(
        (w) => w.kind === 'phone' && w.start === at && w.end === probe.length,
      )
    ) {
      out.push({ start: m.index, end: m.index + m[0].length, token: TOKENS.phone, kind: 'phone' });
    }
  }
  return out;
}

/**
 * IBAN shapes without the checksum: two letters, two digits, 11–30 more in groups, ≥ 10 digits;
 * the groups split by spaces, dots or hyphens, the same separator throughout.
 */
function broadIbans(text: string): Proposal[] {
  const out: Proposal[] = [];
  for (const m of text.matchAll(/(?<![\p{L}\p{N}_])[A-Za-z]{2}\d{2}/gu)) {
    const start = m.index;
    let i = start + 4;
    let chars = 4;
    let digits = 2;
    let end = i;
    let separator: string | null = null;
    for (;;) {
      const c = text.charAt(i);
      const split = c === ' ' || c === '.' || c === '-';
      if (split && separator !== null && c !== separator) break;
      const j = split ? i + 1 : i;
      let k = j;
      while (k < text.length && /[A-Za-z0-9]/u.test(text.charAt(k))) k++;
      if (k === j || /[\p{L}\p{N}_]/u.test(text.charAt(k))) break;
      const group = text.slice(j, k);
      const groupDigits = group.replace(/\D/gu, '').length;
      // a word is no group (a British bank code of four capitals may come first)
      if (groupDigits === 0 && !(chars === 4 && /^[A-Z]{4}$/u.test(group))) break;
      if (chars + group.length > 34) break;
      if (split) separator = c;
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

// `…ufer` is no street after ä or r: Käufer, Verkäufer, Läufer, Anrufer (Fraenkelufer is one)
const STREET = String.raw`\p{Lu}[\p{L}\p{M}-]*?(?:straße|strasse|str\.?|allee|gasse|damm|(?<![är])ufer|chaussee)`;
// the type as a word of its own, after a space or a hyphen: „Kieler Straße“, „Karl-Marx-Straße“
const STREET_TWO_WORDS = String.raw`\p{Lu}[\p{L}\p{M}-]*[\s-](?:Straße|Strasse|Str\.?|Allee|Gasse|Damm|Ufer|Chaussee)`;
const STREET_AMBIGUOUS = String.raw`\p{Lu}[\p{L}\p{M}-]*?(?:weg|platz|ring|markt)|\p{Lu}[\p{L}\p{M}-]*[\s-](?:Weg|Platz|Ring|Markt)`;
const HOUSE = String.raw`(?:\s(?:Nr\.|Nummer))?\s?\d{1,4}(?:\s?[a-zA-Z](?![\p{L}\p{N}]))?(?:\s?[-–/]\s?\d{1,4}(?:[a-zA-Z](?![\p{L}\p{N}]))?)?(?!\p{N})`;
const PLACE = String.raw`,?\s+(?:D-)?\d{5}\s+\p{Lu}[\p{L}\p{M}-]*(?:\s(?:am|an der|im|in der|ob der|bei)\s\p{Lu}[\p{L}\p{M}-]*)?`;
// (no start right after a hyphen: a word of hyphens and capitals is read from its first letter
// only, so no position scans the rest of it again)
const ADDRESS = new RegExp(
  String.raw`(?<![\p{L}\p{M}-])(?:${STREET}|${STREET_TWO_WORDS})${HOUSE}(?:${PLACE})?`,
  'gu',
);
/** `…weg 3` or `…platz 5` is a place in a warehouse as often as an address: only with a town. */
const ADDRESS_AMBIGUOUS = new RegExp(
  String.raw`(?<![\p{L}\p{M}-])(?:${STREET_AMBIGUOUS})${HOUSE}${PLACE}`,
  'gu',
);
/** An article or a preposition first: „Die Straße 5 mal gesperrt“, „In Gasse 4 steht …“ (not „Am“). */
const ARTICLE_FIRST =
  /^(?:Der|Die|Das|Den|Dem|Des|Ein|Eine|Einer|Einem|Einen|Jede|Diese|Unsere|Eure|Ihre|Seine|Meine|Deine|Keine|In|Im|Ins|Ab|Nach|Aus|Bis|Von|Vom|Vor|Hinter|Hinterm|Neben|Auf|An|Ans|Bei|Beim|Mit|Zu|Zum|Zur|Über|Unter|Durch|Für|Gegen|Ohne|Um|Zwischen|Seit)\s/u;
/**
 * A warehouse's aisle, not a street: „Regalgasse 12“, „Kommissionier-Gasse 4“ (with a town it is
 * one; only words no street is named after, so „Lagergasse 4“ stays an address).
 */
const AISLE =
  /^(?:Hochregal|Regal|Kommissionier|Pick|Fach|Paletten|Palette|Tiefkühl|Durchlauf)[\s-]?gasse/iu;

function addresses(text: string): Proposal[] {
  const out: Proposal[] = [];
  for (const re of [ADDRESS, ADDRESS_AMBIGUOUS]) {
    for (const m of text.matchAll(re)) {
      if (ARTICLE_FIRST.test(m[0])) continue;
      if (AISLE.test(m[0]) && !/\d{5}/u.test(m[0])) continue;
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

/**
 * A short number after a channel that counts, never dials: „am Telefon 300 Anrufe“, „Mobil 150
 * Geräte“, „per Fax 120 pro Woche“ (a capitalised word after it, unless a title: „Tel. 315 Frau
 * Beispiel“ is an extension and a person).
 */
const COUNT_AFTER =
  /^\s?(?:(?!(?:Herrn?|Frau|Hr\.?|Fr\.|Dr\.?|Prof\.?)(?![\p{L}]))\p{Lu}\p{Ll}|%|x\s|(?:mal|pro|je|im|am)(?!\p{L}))/u;

/** Whether the number `value` after the phone keyword `key` is one (not „Telefon 24/7“, a count). */
function dialled(key: string, value: string, after: string): boolean {
  if (/^durchwahl$/iu.test(key)) return true;
  if (/^24\s?\/\s?7$/u.test(value)) return false;
  const short = !/^[+(0]/u.test(value) && value.replace(/\D/gu, '').length < 5;
  return !(short && COUNT_AFTER.test(after));
}

const ID_KEY =
  /(?<![\p{L}\p{N}])(?:Pers(?:onal)?\.?\s?-?\s?(?:nummer|nr\.?|kennziffer|kennung|id)|P-Nr\.?|PNr\.?|Mitarbeiter[-\s]?(?:nummer|nr\.?|id|kennung|kennziffer)|Ausweisnummer|Sozialversicherungsnummer|SV-Nummer|Rentenversicherungsnummer|Versichertennummer|Krankenversicherungsnummer|Steuer-ID|Steueridentifikationsnummer)(?!\p{L})/giu;
const ID_FILLER = /^(?:\s*(?::|-|–|ist|lautet|wäre|nr\.?)(?!\p{L}))*\s*/iu;
/**
 * An id: an optional prefix of capitals („AB 0815“, „AB-0815“) or letters with a hyphen, then
 * groups of letters and digits, each with a digit („L01X00T47“, „12 150380 M 123“); never a
 * lower-case word before a number („und 2“).
 */
const ID_VALUE =
  /^(?:[A-Z]{1,3}[-\s]?|[A-Za-z]{1,3}-)?[A-Za-z0-9]*\d[A-Za-z0-9]*(?:[\s/.-](?:[A-Za-z0-9]*\d[A-Za-z0-9]*|[A-Z](?=\s\d)))*/u;
const BIRTH_KEY =
  /(?<![\p{L}\p{N}])(?:geboren am|geboren|geb\. am|geb\.|Geburtsdatum|Geburtstag ist am|Geburtstag am|Geburtstag)(?!\p{L})/giu;
const BIRTH_FILLER = /^(?:\s*(?::|ist|der|am)(?!\p{L}))*\s*/iu;
const DATE = String.raw`\d{1,2}\.\s?\d{1,2}\.\s?(?:\d{4}|\d{2})?|\d{1,2}\.\s?(?:Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember)(?:\s\d{4})?|\d{4}-\d{2}-\d{2}|(?:19|20)\d{2}(?!\d)`;
const DATE_VALUE = new RegExp(`^(?:${DATE})`, 'u');
/** A date right before „geboren“: „ich bin am 03.05.1980 geboren“. */
const DATE_BEFORE_BIRTH = new RegExp(
  String.raw`(?<![\p{L}\p{N}.])(?:${DATE})(?=\s+geboren(?!\p{L}))`,
  'gu',
);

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

/**
 * The value after a keyword: the filler skipped, then `value`; with at least `digits` digits,
 * no length after it, and what `keep(key, value, after)` accepts.
 */
function afterKeys(
  text: string,
  key: RegExp,
  filler: RegExp,
  value: RegExp,
  digits: number,
  kind: MaskKind,
  token: string,
  keep: (key: string, value: string, after: string) => boolean = () => true,
): Proposal[] {
  const out: Proposal[] = [];
  for (const m of text.matchAll(key)) {
    const at = m.index + m[0].length;
    const rest = text.slice(at, at + 200);
    const skip = filler.exec(rest)?.[0].length ?? 0;
    const v = value.exec(rest.slice(skip));
    if (v === null || v[0].replace(/\D/gu, '').length < digits) continue;
    const found = v[0].trimEnd();
    const after = rest.slice(skip + found.length);
    if (LENGTH_AFTER.test(after) || !keep(m[0], found, after)) continue;
    const start = at + skip;
    out.push({ start, end: start + found.length, token, kind });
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
  dottedPhones,
  broadIbans,
  spokenEmails,
  addresses,
  (t) => afterKeys(t, PHONE_KEY, PHONE_FILLER, PHONE_DIGITS, 3, 'phone', TOKENS.phone, dialled),
  (t) => afterKeys(t, ID_KEY, ID_FILLER, ID_VALUE, 1, 'number', TOKENS.number),
  (t) => afterKeys(t, BIRTH_KEY, BIRTH_FILLER, DATE_VALUE, 1, 'number', TOKENS.number),
  birthDatesBefore,
  longNumbers,
];

/** Address words: only at a title chain's start („Frau Dr.“). */
const ADDRESS_WORD = String.raw`(?:Herrn|Herr|Frau|Hr\.|Fr\.|Hr(?=\s+\p{Lu}))`;
const FACULTY = String.raw`(?:med|dent|vet|rer|nat|pol|oec|soc|phil|jur|iur|h|c|habil|theol|paed|sc|agr|ing|techn|em)`;
/** Faculties after a doctor's title, with their dot or, before a capital, without („Dr. med Kowalski“). */
const FACULTIES = String.raw`(?:\s*${FACULTY}(?:\.|(?=\s+\p{Lu})))*`;
/**
 * A doctor's or professor's title, with its faculties or a degree after a hyphen („Dr. med.
 * dent.“, „Dr. rer. nat.“, „Dr.-Ing.“), without its dot before a capital („Dr Kowalski“), or
 * spelled out as a speech recogniser writes it („Doktor“, „Professorin“).
 */
const ACADEMIC = String.raw`(?:(?:(?:Dr|Prof)\.(?:-\p{L}+\.)?|Doktorin|Doktor|Professorin|Professor)${FACULTIES}|(?:Dr|Prof)(?=\s+\p{Lu}))`;
/** A degree: only after another title („Herr Dipl.-Ing.“; „ein Dipl.-Ing. Maschinenbau“ stays). */
const DEGREE = String.raw`(?:Dipl\.(?:-\p{L}+\.)?|Diplom-\p{L}+|Ing\.|Mag\.)`;
/**
 * A title, also chained („Frau Dr.“, „Prof.Dr.“), followed by whitespace or, after a dot, by a
 * capital („Dr.Kowalski“).
 */
const TITLE_CHAIN = new RegExp(
  String.raw`(?<![\p{L}\p{N}_])(?:${ADDRESS_WORD}|${ACADEMIC})(?:(?:\s+|(?<=\.))(?:${ACADEMIC}|${DEGREE}))*(?:(?<=\.)(?=\p{Lu})|(?=\s))`,
  'gu',
);
const CAPITALISED = /\p{Lu}[\p{L}\p{M}'’-]*/uy;
const GAP = /\s*/uy;
/**
 * The particles of a name after a title: „von“ or „van“ (with „der“, „den“, „dem“, „de“), „de“
 * (with „la“, „le“), „del“, „della“, „di“, „da“, „du“, „dos“, „ten“, „ter“. Never „vom“, „zum“,
 * „zur“, „der“, „des“ first („die Frau vom Wareneingang“, „Herr der Lage“), never „zu“ („Frau zu
 * Hause“).
 */
const PARTICLE =
  /(?:(?:von|van)(?:\s+(?:der|den|dem|de))?|de(?:\s+(?:la|le))?|del|della|di|da|du|dos|ten|ter)\s+(?=\p{Lu})/uy;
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
 * Capitalised words after a name that are no name: „Bescheid“, a polite pronoun, a time of day
 * („Herrn Kowalski Bescheid geben“, „Frau Kowalski Ihre Nummer“).
 */
const NO_NAME = new Set([
  'Bescheid',
  'Sie',
  'Ihnen',
  'Ihr',
  'Ihre',
  'Ihren',
  'Ihrem',
  'Ihrer',
  'Ihres',
  'Vormittag',
  'Nachmittag',
  'Vormittags',
  'Nachmittags',
  'Frühschicht',
  'Spätschicht',
  'Nachtschicht',
]);
/**
 * „Fr.“ as Friday: after a weekday and a range („Mo. bis Fr.“, „Mo–Fr.“), or a weekday with its
 * dot and a list („Di., Fr.“; not „So, Fr. Kowalski“).
 */
const WEEKDAY_BEFORE =
  /(?:^|[^\p{L}])(?:(?:Mo|Di|Mi|Do|Sa|So)\.?\s*(?:bis|[–—-])|(?:Mo|Di|Mi|Do|Sa|So)\.\s*(?:,|und|u\.|&|\/))\s*$/u;
/** „Fr.“ as Friday: before a time of day („Fr. Vormittag“, „Fr. Frühschicht“). */
const TIME_OF_DAY =
  /^(?:Vormittag|Nachmittag|Mittag|Abend|Frühschicht|Spätschicht|Nachtschicht|Frühdienst|Spätdienst)s?(?!\p{L})/u;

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

  /**
   * After step 1: a listed full name („erika mustermann“) whose last words an e-mail address took
   * („mustermann at nordwind punkt de“) is taken into the address, so no first name stays before
   * `[E-Mail]`.
   */
  private emailNames(text: string, spans: readonly Span[], covered: Uint8Array): void {
    const emails = spans.filter((s) => s.kind === 'email');
    if (emails.length === 0) return;
    for (const f of this.names.find(text)) {
      if (f.term.mode !== 'ci') continue;
      const email = emails.find((e) => f.start < e.start && e.start < f.end && f.end <= e.end);
      if (email === undefined || covered.subarray(f.start, email.start).includes(1)) continue;
      covered.fill(1, f.start, email.start);
      email.start = f.start;
    }
  }

  /**
   * Step 4: titles taken into the name after them (also after a name particle), or with up to
   * three capitalised words (after a name particle) as `[Person]`.
   */
  private titles(text: string, spans: Span[], covered: Uint8Array): void {
    const nameAt = new Map(spans.filter((s) => s.kind === 'names').map((s) => [s.start, s]));
    const free = (start: number, end: number) => !covered.subarray(start, end).includes(1);
    for (const m of text.matchAll(TITLE_CHAIN)) {
      const start = m.index;
      const chainEnd = start + m[0].length;
      if (!free(start, chainEnd)) continue;
      let at = chainEnd + sticky(GAP, text, chainEnd).length;
      if (
        m[0] === 'Fr.' &&
        (WEEKDAY_BEFORE.test(text.slice(Math.max(0, start - 12), start)) ||
          TIME_OF_DAY.test(text.slice(at, at + 20)))
      ) {
        continue;
      }
      const particle = sticky(PARTICLE, text, at);
      if (
        particle !== '' &&
        free(at, at + particle.length) &&
        (!DETERMINERS.has(wordBefore(text, start) ?? '') ||
          // after a determiner only „von“, „van“, „de“ right before a name, never before an
          // acronym: „die Frau von Bergen“, but „der Herr von der Spedition“, „der Herr von DHL“
          (/^(?:von|van|de)\s+$/u.test(particle) &&
            !/^\p{Lu}{2,}(?!\p{Ll})/u.test(
              text.slice(at + particle.length, at + particle.length + 40),
            )))
      ) {
        at += particle.length;
      }
      const name = nameAt.get(at);
      if (name !== undefined) {
        covered.fill(1, start, name.start);
        name.start = start;
        continue;
      }
      let end = at;
      for (let n = 0; n < 3; n++) {
        const from = n === 0 ? at : end + 1;
        if (n > 0 && text.charAt(end) !== ' ') break;
        const word = sticky(CAPITALISED, text, from);
        if (word === '' || NO_NAME.has(word) || !free(from, from + word.length)) break;
        end = from + word.length;
      }
      if (end === at) continue;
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
