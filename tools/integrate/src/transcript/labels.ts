/**
 * Speaker labels and words of interview transcripts (M6 S6 §3.2–§3.4): how a text splits into
 * words, how two labels compare, which strings in a speaker's position can be a label at all,
 * which look like a person's name, and the name parts a label or a mentioned name contributes to
 * the masking. Pure functions, no I/O; every reader and the masker use them, so a label means
 * the same in a WebVTT cue, a text line and `transcripts/roles.yaml`.
 */

/** A word: letters, marks, digits and `_`, with inner apostrophes (`O’Brien`, `Mustermann's`). */
export const WORD = /[\p{L}\p{M}\p{N}_]+(?:['’][\p{L}\p{M}]+)*/gu;

/** A word of the text with its position (UTF-16 offsets, `end` exclusive). */
export interface Word {
  value: string;
  start: number;
  end: number;
}

/** The words of `text`, in order. */
export function wordsOf(text: string): Word[] {
  return [...text.matchAll(WORD)].map((m) => ({
    value: m[0],
    start: m.index,
    end: m.index + m[0].length,
  }));
}

/** `text` lower-cased as German (`de`). */
export const lower = (text: string): string => text.toLocaleLowerCase('de');

/**
 * A label as it is shown and stored: NFC, invisible format characters (Unicode Cf: a soft hyphen,
 * a zero-width space, bidi marks) removed as the decoder removes them from a transcript, whitespace
 * collapsed and trimmed. So a name pasted into the role file with a soft hyphen („Kowal\u00adski“)
 * is the name the transcript writes.
 */
export const cleanLabel = (label: string): string =>
  label
    .normalize('NFC')
    .replace(/\p{Cf}/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();

/** The key two labels (or names) compare by: {@link cleanLabel}, lower-cased. */
export function labelKey(label: string): string {
  return lower(cleanLabel(label));
}

/**
 * The key a word of a name compares by (`names.ts`): lower-cased (`de`), apostrophes as `'`
 * (’ ʼ ‘ ` ´), the umlauts and ß as their transliterations (ä → ae, ß → ss), other accents
 * dropped. So a directory's „Mueller, Juergen“ names the „Jürgen Müller“ of the speech
 * recognition, „Strauss“ is „Strauß“ and „O'Brien“ is „O’Brien“. One way only: „Michael“ stays
 * „michael“.
 */
export function nameKey(word: string): string {
  const plain = lower(word);
  // (most words are plain letters: nothing to fold)
  if (/^[a-z0-9_']*$/u.test(plain)) return plain;
  return lower(word.normalize('NFC'))
    .replace(/[’ʼ‘`´]/gu, "'")
    .replace(/ä/gu, 'ae')
    .replace(/ö/gu, 'oe')
    .replace(/ü/gu, 'ue')
    .replace(/ß/gu, 'ss')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .normalize('NFC');
}

/**
 * Whether a word of the text is written as a name part is matched (case-sensitively): starting
 * with a capital („Max“, „MAX“, „DiMarco“), never lower-case („max. 3 Tage“, „weiß“).
 */
export const nameCased = (word: string): boolean => /^\p{Lu}/u.test(word);

/** Whether `word` is written in capitals only („MAX“, „EDI“), with two letters or more. */
export const allCaps = (word: string): boolean =>
  [...word.replace(/[^\p{L}]/gu, '')].length > 1 &&
  word === word.toLocaleUpperCase('de') &&
  word !== lower(word);

/** Address titles: never a name part; masking step 4 replaces a title with the name after it. */
export const TITLE_WORDS: readonly string[] = ['herr', 'herrn', 'frau', 'hr', 'fr', 'dr', 'prof'];

/** Name particles: never a name part on their own (`von`, `van`, `de` …). */
export const PARTICLES: readonly string[] = [
  'von',
  'vom',
  'van',
  'de',
  'der',
  'den',
  'des',
  'zu',
  'zum',
  'zur',
  'di',
  'da',
  'del',
  'della',
  'la',
  'le',
  'du',
  'dos',
  'ten',
  'ter',
  'y',
];

/**
 * Words of the labels meeting tools give speakers that are no names (lower case): an unknown or
 * numbered speaker, a room or a device, the role in the meeting. Never a name part.
 */
export const GENERIC_WORDS: readonly string[] = [
  'sprecher',
  'sprecherin',
  'speaker',
  'teilnehmer',
  'teilnehmerin',
  'participant',
  'gast',
  'guest',
  'unbekannt',
  'unknown',
  'anonym',
  'anonymous',
  'raum',
  'room',
  'besprechungsraum',
  'konferenzraum',
  'meetingraum',
  'meeting',
  'besprechung',
  'moderator',
  'moderatorin',
  'moderation',
  'interviewer',
  'interviewerin',
  'interview',
  'host',
  'gerät',
  'device',
  'telefon',
  'phone',
  'iphone',
  'ipad',
  'android',
  'galaxy',
  'laptop',
  'desktop',
  'macbook',
  'extern',
  'external',
  'intern',
];

/** Most characters of a label taken as a speaker candidate (a listed label may have 200). */
export const MAX_CANDIDATE_CHARS = 60;
/** Most words of a label taken as a speaker candidate. */
const MAX_CANDIDATE_WORDS = 6;

/**
 * Whether `label`, found in a speaker's position (before a colon, on a line of its own, in a
 * Zoom speaker line), can be a speaker label: 1–60 characters, starting with a letter, without
 * `:` or brackets, no URL, at most six words, not ending in sentence punctuation (a final `.`
 * only after an initial, „Erika M.“), and not „Uhr“ (`10:30 Uhr: …`). Whether it is a speaker
 * decides `transcripts/roles.yaml`.
 */
export function isLabelShaped(label: string): boolean {
  const t = cleanLabel(label);
  if (t === '' || [...t].length > MAX_CANDIDATE_CHARS) return false;
  if (!/^\p{L}/u.test(t)) return false;
  if (/[:[\]]/u.test(t)) return false;
  if (/:\/\/|^www\.|\.(?:de|com|net|org|example)$/iu.test(t)) return false;
  if (/[!?…,;]$/u.test(t)) return false;
  if (/\.$/u.test(t) && !/(?:^|\s)\p{Lu}\.$/u.test(t)) return false;
  if (t.split(' ').length > MAX_CANDIDATE_WORDS) return false;
  if (lower(t) === 'uhr') return false;
  return true;
}

/**
 * Most characters of a label read outside a strong position, and of a label the role file takes
 * (a longer one in a strong position stops `prep`: `label-too-long`).
 */
export const MAX_LABEL_CHARS = 200;
/** Words a label may end in with a final `.`: academic titles and name suffixes. */
const DOTTED_ENDS: readonly string[] = [
  'dr',
  'prof',
  'med',
  'ing',
  'dipl',
  'rer',
  'nat',
  'phil',
  'habil',
  'msc',
  'bsc',
  'mba',
  'phd',
  'jr',
  'jun',
  'sen',
  'sr',
];

/**
 * Whether `label` is a phone number as meeting tools show a participant who dialled in
 * (`+49 30 23125001`, `030 23125 001`, Zoom's masked `+49 *** ***5001`): digits, stars, spaces and
 * `( ) / . -` only, starting with `+`, `0` or `(` or holding seven digits or more; never a date
 * (`2026-11-05`, `05.11.2026`), a year range (`2019 - 2021`) or an amount (`1.500.000`).
 */
export function isPhoneLabel(label: string): boolean {
  const t = cleanLabel(label);
  if (!/^[+(]?[\d*][\d *()/.-]*[\d*)]$/u.test(t)) return false;
  const digits = (t.match(/[\d*]/gu) ?? []).length;
  if (digits < 5) return false;
  if (
    /^\d{4}-\d{1,2}-\d{1,2}$|^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}$|^\d{4}\s*[-–/]\s*\d{4}$|^\d{1,3}(?:\.\d{3})+$/u.test(
      t,
    )
  ) {
    return false;
  }
  return /^[+(0]/u.test(t) || digits >= 7;
}

/**
 * Where a `:` stands in `text` outside `(…)` and `[…]`, from `from` on, or -1. A colon inside
 * brackets belongs to a label („Erika Mustermann (Lager: Versand)“); a closing bracket without
 * its opening one is ignored. Linear.
 */
export function colonOutsideBrackets(text: string, from = 0): number {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (c === '(' || c === '[') depth++;
    else if ((c === ')' || c === ']') && depth > 0) depth--;
    else if (c === ':' && depth === 0) return i;
  }
  return -1;
}

/**
 * Whether `label`, on a speaker line of its own before a time (`Name   0:03`, Teams' Word
 * export), is read as a label: 1–200 characters, starting with a letter, `(` or `[` (an
 * organisation, „[EXT] Erika Mustermann“) or a numbered name („01 - Otto Normalverbraucher“, as
 * Zoom shows breakout rooms), holding a letter, or a phone number ({@link isPhoneLabel}); no `:`
 * outside brackets, no URL, not „Uhr“. Any length in words, an e-mail address or a domain at its
 * end, a degree („M.A.“, „LL.M.“) and final punctuation („Klara Test!“) are read.
 */
export function isLineLabel(label: string): boolean {
  const t = cleanLabel(label);
  if (t === '' || [...t].length > MAX_LABEL_CHARS) return false;
  if (isPhoneLabel(t)) return true;
  if (!/^(?:[\p{L}([]|\d{1,3}\s*[-–—]\s*\p{L})/u.test(t) || !/\p{L}/u.test(t)) return false;
  if (colonOutsideBrackets(t) >= 0) return false;
  if (/:\/\/|^www\./iu.test(t)) return false;
  return lower(t) !== 'uhr';
}

/**
 * Whether a label ending in `.` ends in an abbreviation: an initial („erika m.“), a title or a
 * name suffix („Mustermann, Erika, Dr.“), or a word holding a further `.` („M.A.“, „LL.M.“,
 * „Dipl.-Ing.“, „B.Sc.“), never a word of a sentence („… geht zurück.“).
 */
function abbreviationEnd(label: string): boolean {
  const last = label.split(' ').pop() ?? '';
  const letters = lower(last.replace(/\./gu, ''));
  return [...letters].length <= 1 || DOTTED_ENDS.includes(letters) || /\..*\.$/u.test(last);
}

/**
 * Whether `label`, found in a weak speaker's position (before a colon, on a line of its own), is
 * read as a label at all (looser than {@link isLabelShaped}, which decides what may be a candidate
 * on a bare line): {@link isLineLabel}, and not ending in sentence punctuation (a final `.` only
 * after an abbreviation, „erika m.“, „Hans Beispiel M.A.“). A label read here is compared with the
 * role file whatever it looks like, so a listed label always starts its speaker's turn; in a
 * strong position (`text.ts`) every label is read.
 */
export function isLooseLabel(label: string): boolean {
  if (!isLineLabel(label)) return false;
  const t = cleanLabel(label);
  if (isPhoneLabel(t)) return true;
  if (/[!?…,;]$/u.test(t)) return false;
  return !t.endsWith('.') || abbreviationEnd(t);
}

/**
 * The name portion of a label: without `(…)` and `[…]` (an organisation, „Extern“, „Gast“), and
 * without what follows `|`, ` - `, ` – `, ` — ` or ` / ` („Erika Mustermann | Lager“). „Mustermann,
 * Erika“ stays as it is (last name, first name). To verify with the owner's samples: the label
 * shapes of Teams, Zoom and Webex (M6 S6 §3.4, decision 31 (4)).
 */
export function namePortion(label: string): string {
  let s = label.normalize('NFC');
  for (let before = ''; before !== s;) {
    before = s;
    s = s.replace(/\([^()]*\)|\[[^[\]]*\]/gu, ' ');
  }
  s = s.split(/\s*\|\s*|\s+[-–—/]\s+/u)[0] ?? '';
  // a guest shown by an e-mail address: its local part („erika.mustermann“)
  const at = s.indexOf('@');
  if (at > 0) s = s.slice(0, at).replace(/[._+-]+/gu, ' ');
  return s.replace(/\s+/gu, ' ').trim();
}

/**
 * Whether a label looks like a person's name: every word of its name portion starts with a
 * capital letter or is a particle (`von`), an initial counts („Erika M.“).
 */
export function isNameShaped(label: string): boolean {
  const words = namePortion(label)
    .split(/[\s,]+/u)
    .filter((w) => w !== '');
  if (words.length === 0) return false;
  return words.every((w) => /^\p{Lu}/u.test(w) || PARTICLES.includes(lower(w)));
}

/**
 * Words of an organisation in a label („GmbH“, „Team“): never a name part, and a side or bracket
 * holding one names no person.
 */
export const ORG_WORDS: readonly string[] = [
  'gmbh',
  'mbh',
  'ag',
  'kg',
  'kgaa',
  'se',
  'ug',
  'ohg',
  'gbr',
  'co',
  'ltd',
  'inc',
  'llc',
  'plc',
  'corp',
  'holding',
  'gruppe',
  'group',
  'team',
  'abteilung',
  'department',
  'firma',
  'company',
];

/** A name in a label: its text as written, and what it is. */
export interface LabelName {
  /** As written („Mustermann, Erika“, „Erika Mustermann“). */
  text: string;
  /** „Last, First“ as people say it („Erika Mustermann“), else {@link text}. */
  spoken: string;
  /**
   * `primary`: the person the label names; `nickname`: a bracket inside the name („Johannes
   * (Hannes) Beispiel“); `other`: a further side or bracket that may be a name, taken to be safe.
   */
  kind: 'primary' | 'nickname' | 'other';
}

/** The names a label (or a mentioned name) holds (masking steps 2 and 3, `names.ts`). */
export interface LabelNames {
  names: LabelName[];
  /**
   * The name parts, each once, in order: the words of three letters or more, no title, particle,
   * meeting tool's or organisation's word; `given` for a given name (every word of the person's
   * name but the surname, a nickname, a name of one word).
   */
  parts: { part: string; given: boolean }[];
  /** Whether a name holds a word of two letters („Li“ of „Wei Li“), never masked alone. */
  short: boolean;
  /** Whether a further side or bracket was taken as a name besides the person's own. */
  unclear: boolean;
}

const BRACKET = /\([^()]*\)|\[[^[\]]*\]/u;
const SIDE_SEPARATOR = /\s*\|\s*|\s+[-–—/]\s+/u;
const NAME_WORD = /^[\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*$/u;
const COMMA_NAME = /^([^,]+),\s*([^,]+)$/u;

const letters = (word: string): number => [...word.replace(/['’]/gu, '')].length;
const noNameWord = (key: string): boolean =>
  TITLE_WORDS.includes(key) ||
  PARTICLES.includes(key) ||
  GENERIC_WORDS.includes(key) ||
  ORG_WORDS.includes(key);

/**
 * The words of `text` that can be a name, in order: letters only (inner apostrophes allowed), no
 * title, particle, meeting tool's or organisation's word; a genitive before a device dropped
 * („Max's iPhone“, „Erikas iPad“ give „Max“, „Erika“).
 */
function nameWordsOf(text: string): string[] {
  const words = wordsOf(text);
  const out: string[] = [];
  words.forEach((w, j) => {
    let value = w.value;
    if (!NAME_WORD.test(value)) return;
    if (/['’]s$/iu.test(value)) value = value.slice(0, -2);
    else if (
      /s$/u.test(value) &&
      letters(value) >= 4 &&
      GENERIC_WORDS.includes(lower(words[j + 1]?.value ?? ''))
    ) {
      value = value.slice(0, -1);
    }
    if (!noNameWord(lower(value))) out.push(value);
  });
  return out;
}

/** A guest shown by an e-mail address: its local part („erika.mustermann“ → „erika mustermann“). */
function localPart(side: string): string {
  const at = side.indexOf('@');
  return at > 0 ? side.slice(0, at).replace(/[._+-]+/gu, ' ') : side;
}

/**
 * The names `label` holds. The person is the first side (before `|`, ` - `, ` – `, ` — `, ` / `)
 * that holds a name word, without its brackets (an organisation, „Extern“, „Gast“), „Mustermann,
 * Erika“ as it is; when no side holds one („Gast (Erika Mustermann)“), the bracket that looks
 * like a name. To be safe, and with `unclear` set, further names are taken too: a bracket that
 * looks like a name after a room or a device („Konferenzraum Nordhafen (Erika Mustermann)“), a
 * further side that looks like a name of two words or more („Nordwind Handel | Max Beispiel“),
 * or of one word when the person's is one word too („Lager - Erika“); never a side holding a
 * word of `roleWords` (the role file's roles, by {@link nameKey}), a meeting tool's or an
 * organisation's word („Max Mustermann | Disposition Nordwind“ with the role „Disposition“).
 * To verify with the owner's samples: the label shapes of Teams, Zoom and Webex (M6 S6 §3.4,
 * decision 31 (4)).
 */
export function labelNames(label: string, roleWords: ReadonlySet<string> = new Set()): LabelNames {
  let s = cleanLabel(label);
  const brackets: { text: string; nickname: boolean }[] = [];
  // innermost first; a bracket between two words of a side is a nickname
  for (let m = BRACKET.exec(s); m !== null; m = BRACKET.exec(s)) {
    const before = s.slice(0, m.index);
    const after = s.slice(m.index + m[0].length);
    brackets.push({
      text: m[0].slice(1, -1).trim(),
      nickname: /[\p{L}\p{M}]\s*$/u.test(before) && /^\s*\p{L}/u.test(after),
    });
    s = `${before} ${after}`;
  }
  const sides = s
    .split(SIDE_SEPARATOR)
    .map((x) => localPart(x).replace(/\s+/gu, ' ').trim())
    .filter((x) => x !== '');
  const named = (text: string) => nameWordsOf(text).some((w) => letters(w) >= 2);
  const hasWordOf = (text: string, list: readonly string[]) =>
    wordsOf(text).some((w) => list.includes(lower(w.value)));
  /** A text that looks like a person's name only: no tool's, organisation's or role's word. */
  const personal = (text: string) =>
    named(text) &&
    !hasWordOf(text, GENERIC_WORDS) &&
    !hasWordOf(text, ORG_WORDS) &&
    !wordsOf(text).some((w) => roleWords.has(nameKey(w.value))) &&
    wordsOf(text).every((w) => /^\p{Lu}/u.test(w.value) || PARTICLES.includes(lower(w.value)));

  const names: LabelName[] = [];
  let unclear = false;
  const add = (text: string, kind: LabelName['kind']) => {
    const comma = COMMA_NAME.exec(text);
    const spoken = comma === null ? text : `${comma[2] ?? ''} ${comma[1] ?? ''}`.trim();
    names.push({ text, spoken, kind });
    if (kind === 'other') unclear = true;
  };
  const first = sides.findIndex(named);
  const inBrackets = brackets.filter((b) => !b.nickname && personal(b.text));
  const side = sides[first];
  if (side === undefined && inBrackets[0] !== undefined) {
    // the person in brackets after a meeting tool's word („Gast (Erika Mustermann)“); one word
    // there („Interview (Miragon)“) may as well be an organisation
    add(inBrackets[0].text, 'primary');
    if (wordsOf(inBrackets[0].text).length === 1) unclear = true;
    for (const b of inBrackets.slice(1)) add(b.text, 'other');
  } else if (side !== undefined) {
    add(side, 'primary');
    // a room or a device with a name in brackets: both may be the person's
    if (hasWordOf(side, GENERIC_WORDS)) for (const b of inBrackets) add(b.text, 'other');
  }
  const own = names[0] === undefined ? 0 : nameWordsOf(names[0].text).length;
  sides.forEach((x, i) => {
    if (i === first || !personal(x)) return;
    const n = nameWordsOf(x).length;
    if (n >= 2 || (n === 1 && own <= 1)) add(x, 'other');
  });
  for (const b of brackets) if (b.nickname && personal(b.text)) add(b.text, 'nickname');

  const parts: LabelNames['parts'] = [];
  let short = false;
  for (const n of names) {
    const words = nameWordsOf(n.text);
    // the surname: the last word, before the comma of „Last, First“
    const comma = COMMA_NAME.exec(n.text);
    const surname = nameWordsOf(comma === null ? n.text : (comma[1] ?? '')).at(-1);
    for (const w of words) {
      const length = letters(w);
      if (length < 3) {
        if (length === 2 && !hasWordOf(n.text, GENERIC_WORDS)) short = true;
        continue;
      }
      const given =
        n.kind === 'nickname' || (n.kind === 'primary' && (words.length === 1 || w !== surname));
      const known = parts.find((p) => lower(p.part) === lower(w));
      if (known === undefined) parts.push({ part: w, given });
      else known.given ||= given;
    }
  }
  return { names, parts, short, unclear };
}

/**
 * The name parts of a label or a mentioned name (masking step 3, {@link labelNames}): the words of
 * its names that are letters only (inner apostrophes allowed), at least three, and no title,
 * particle or organisation's word, in order, each once. „Erika Mustermann (Nordwind Handel GmbH)“
 * gives `Erika`, `Mustermann`; „Mustermann, Erika“ the same; „Hans-Peter Müller“ `Hans`, `Peter`,
 * `Müller`; „erika.mustermann@nordwind-handel.example“ `erika`, `mustermann`; „iPhone von Max“
 * and „Max's iPhone“ `Max`; „Gast (Erika Mustermann)“ `Erika`, `Mustermann`; „Sprecher 1“ and
 * „Besprechungsraum 2.OG“ none ({@link GENERIC_WORDS}).
 */
export function nameParts(label: string, roleWords?: ReadonlySet<string>): string[] {
  return labelNames(label, roleWords).parts.map((p) => p.part);
}

/** `hh:mm:ss` of a time written `h:m:s(.t)`, `m:s(.t)` (minutes and seconds) or seconds. */
export function clockOf(hours: number, minutes: number, seconds: number): string {
  const total = Math.floor(hours * 3600 + minutes * 60 + seconds);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor(total / 60) % 60)}:${pad(total % 60)}`;
}

/**
 * A time of a text export as written, each part padded to two digits: `0:03` → `00:03`,
 * `1:02:03` → `01:02:03`. Text exports write either a clock (`10:02:15`) or an offset (`0:03`,
 * Teams' Word export), which the line alone does not tell, so the time is kept as written (to
 * verify with the owner's samples).
 */
export function writtenTime(time: string): string {
  return time
    .replace(/[.,]\d+$/u, '')
    .split(':')
    .map((p) => p.padStart(2, '0'))
    .join(':');
}
