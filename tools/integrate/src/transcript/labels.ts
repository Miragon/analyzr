/**
 * Speaker labels and words of interview transcripts (M6 S6 §3.2–§3.4): how a text splits into
 * words, how two labels compare, which strings in a speaker's position can be a label at all,
 * which look like a person's name, and the name parts a label or a mentioned name contributes to
 * the masking. Pure functions, no I/O; every reader and the masker use them, so a label means
 * the same in a WebVTT cue, a text line and `transcripts/roles.yaml`.
 */
import { plainFold } from '../alphabet.ts';

/**
 * A word: letters, marks, digits and `_`, with inner apostrophes (`O’Brien`, `Mustermann's`, also
 * typed as an accent or a backtick, `O´Brien`, `O`Brien`, or as `‘`).
 */
export const WORD = /[\p{L}\p{M}\p{N}_]+(?:['’‘`´][\p{L}\p{M}]+)*/gu;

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
 * (’ ʼ ‘ ` ´), the umlauts and ß as their transliterations (ä → ae, ß → ss), the letters no
 * accent removal reaches as German writes them (ø → oe, æ → ae, œ → oe, ł → l, ı → i, đ → dj, ð →
 * d, þ → th), other accents dropped. So a directory's „Mueller, Juergen“ names the „Jürgen Müller“
 * of the speech recognition, „Strauss“ is „Strauß“, „O'Brien“ is „O’Brien“, „Søren Bjørnsen“ is
 * „Sören Björnsen“, „Łukasz“ is „Lukasz“, „Yılmaz“ is „Yilmaz“ and „Đukić“ is „Djukic“. One way
 * only: „Michael“ stays „michael“, „Bjornsen“ stays „bjornsen“; the second key ({@link plainKey},
 * round 8) reads the spellings without the diacritics.
 */
export function nameKey(word: string): string {
  const plain = lower(word);
  // (most words are plain letters: nothing to fold)
  if (/^[a-z0-9_']*$/u.test(plain)) return plain;
  return lower(word.normalize('NFC'))
    .replace(/[’ʼ‘`´]/gu, "'")
    .replace(/ä|æ/gu, 'ae')
    .replace(/ö|ø|œ/gu, 'oe')
    .replace(/ü/gu, 'ue')
    .replace(/ß/gu, 'ss')
    .replace(/ł/gu, 'l')
    .replace(/ı/gu, 'i')
    .replace(/đ/gu, 'dj')
    .replace(/ð/gu, 'd')
    .replace(/þ/gu, 'th')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .normalize('NFC');
}

/**
 * The second key a word of a name compares by (round 8 of the review of M6 S6 step 4,
 * R7-NAME-DIACRITICS): its plain fold (`../alphabet.ts` `plainFold`: lower case, every letter
 * without its diacritics, `ß` as `ss`, `ø` as `o`, `đ` as `d`, then `ae`, `oe`, `ue` as `a`, `o`,
 * `u`), apostrophes as `'`. {@link nameKey} reads a name one way only („Müller“ is „Mueller“, not
 * „Muller“), so a listed name written with its diacritics dropped („Muller“, „Bjorn Lovstad“,
 * „Dorde“) is the same name by this key: a word matches a name's word when either key is equal
 * (`names.ts`). Linear, one code point at a time.
 */
export function plainKey(word: string): string {
  return plainFold(word.normalize('NFC').replace(/[’ʼ‘`´]/gu, "'"));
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

/**
 * Ordinary German words written in lower case that are also names or name parts (round 9 of the
 * review of M6 S6 step 4): adjectives, adverbs, verbs and function words („klein“, „lang“, „schön“,
 * „schon“, „bar“, „ernst“, „frank“, „will“, „nur“, „max“ …), each also by its plain spelling, so
 * „Schön“ (plain „schon“) and „Bär“ (plain „bar“) are common. Nouns are not listed: German writes
 * them with a capital, so a lower-case „mustermann“ or „fischer“ is no ordinary word. A closed
 * list: `scan` finds a listed name part written in lower case unless it is one of these
 * (`names.ts` `TermIndex`, option `lowerParts`), which keep the capitalised-only rule in prose; a
 * common part written in lower case stays unfound there (a limit the reference names).
 */
const COMMON_WORD_LIST: readonly string[] = [
  // adjectives and adverbs that are surnames or given names
  'alt',
  'arm',
  'bald',
  'bar',
  'bitter',
  'blank',
  'bloß',
  'böse',
  'braun',
  'breit',
  'dick',
  'dunkel',
  'dürr',
  'ehrlich',
  'ernst',
  'fein',
  'fest',
  'frank',
  'frei',
  'frey',
  'frisch',
  'froh',
  'fröhlich',
  'fromm',
  'früh',
  'ganz',
  'gerade',
  'gern',
  'gerne',
  'groß',
  'gut',
  'hart',
  'heil',
  'hell',
  'herb',
  'hoch',
  'hübsch',
  'jung',
  'kalt',
  'keck',
  'klar',
  'klein',
  'kluge',
  'klug',
  'krause',
  'kraus',
  'kühn',
  'kurz',
  'kurze',
  'lang',
  'lange',
  'langsam',
  'laut',
  'lieb',
  'link',
  'mild',
  'munter',
  'nett',
  'neu',
  'rasch',
  'recht',
  'reich',
  'rein',
  'rot',
  'roth',
  'rund',
  'sauer',
  'scharf',
  'schlicht',
  'schmal',
  'schnell',
  'schön',
  'schwarz',
  'selig',
  'sicher',
  'spät',
  'stark',
  'steil',
  'still',
  'stolz',
  'streng',
  'süß',
  'tief',
  'treu',
  'voll',
  'wach',
  'warm',
  'weise',
  'weiß',
  'weit',
  'wild',
  'wirth',
  'blau',
  'edel',
  'grau',
  'grün',
  'heiß',
  'kahl',
  'krumm',
  'lieber',
  'lustig',
  'sanft',
  'zart',
  // adverbs, verbs and function words a name may equal, also by its plain spelling
  'auch',
  'also',
  'dann',
  'denn',
  'doch',
  'eben',
  'fast',
  'hin',
  'immer',
  'kann',
  'mal',
  'mehr',
  'muss',
  'nie',
  'noch',
  'nur',
  'oft',
  'schon',
  'sehr',
  'so',
  'viel',
  'wahr',
  'weil',
  'will',
  'wohl',
  // the abbreviations „max.“ and „min.“, and „rosa“ (a colour)
  'max',
  'min',
  'rosa',
];

/** {@link COMMON_WORD_LIST} by both keys of each word ({@link nameKey} and {@link plainKey}). */
let commonWords: ReadonlySet<string> | null = null;

/**
 * Whether a name part is an ordinary German word in lower case ({@link COMMON_WORD_LIST}), by either
 * of its keys: „Klein“, „Schön“ (plain „schon“), „Bär“ (plain „bar“), „Ernst“; not „Mustermann“.
 */
export function isCommonWord(word: string): boolean {
  commonWords ??= new Set(COMMON_WORD_LIST.flatMap((w) => [nameKey(w), plainKey(w)]));
  return commonWords.has(nameKey(word)) || commonWords.has(plainKey(word));
}

/** {@link COMMON_WORD_LIST} by the exact key of each word ({@link nameKey}) only. */
let commonSpellings: ReadonlySet<string> | null = null;

/**
 * Whether `word` as written is an ordinary German word of {@link COMMON_WORD_LIST}: its exact key
 * ({@link nameKey}) is a listed word's, never by a listed word's plain spelling (round 11 of the
 * review of M6 S6 step 4, R10-PREP-COMMON-PLAIN): „Schon“, „Bar“; not „Frohlich“, „Durr“, „Bose“,
 * „Grun“, „Kuhn“, „Hubsch“, „Suss“, which are no German words, only the plain spellings of
 * „fröhlich“, „dürr“, „böse“ …. `prep` keeps a word that matches a name by `plainKey` alone when
 * this holds (`names.ts` `TermIndex`, option `plainStrong`, and `mask.ts` `emailNames`).
 */
export function isCommonSpelling(word: string): boolean {
  commonSpellings ??= new Set(COMMON_WORD_LIST.map((w) => nameKey(w)));
  return commonSpellings.has(nameKey(word));
}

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
 * export), is read as a label: 1–200 characters holding a letter, whatever its first character
 * (a room, „3.OG Besprechungsraum Alster“, an emoji, a quote mark, an organisation in brackets,
 * „[EXT] Erika Mustermann“, a numbered name, „01 - Otto Normalverbraucher“: the time marks the
 * position), or a phone number ({@link isPhoneLabel}); no `:` outside brackets, no URL, not „Uhr“,
 * no date (Teams' header „27. Oktober 2026, 09:02“). Any length in words, an e-mail address or a
 * domain at its end, a degree („M.A.“, „LL.M.“) and final punctuation („Klara Test!“) are read.
 */
export function isLineLabel(label: string): boolean {
  const t = cleanLabel(label);
  if (t === '' || [...t].length > MAX_LABEL_CHARS) return false;
  if (isPhoneLabel(t)) return true;
  if (!/\p{L}/u.test(t) || DATE.test(t)) return false;
  if (colonOutsideBrackets(t) >= 0) return false;
  if (/:\/\/|^www\./iu.test(t)) return false;
  return lower(t) !== 'uhr';
}

/** A date in a label: „27. Oktober 2026“, „27.10.2026“, „2026-10-27“. */
const DATE =
  /(?<!\p{N})(?:\d{1,2}\.\s?(?:\d{1,2}\.|\p{L}{3,}\.?)\s?\d{2,4}(?!\p{N})|\d{4}-\d{2}-\d{2})/u;

/** A numbered list item („1. Schritt“, „2) Avis“): in a weak position no label. */
const LIST_ITEM = /^\d{1,3}[.)]\s/u;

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
 * after an abbreviation, „erika m.“, „Hans Beispiel M.A.“), no numbered list item („1. Schritt“)
 * unless `items` (the line after a cue timing, „2. OG Besprechungsraum“). A label read here is
 * compared with the role file; one it lists starts its speaker's turn also where this reads no
 * label (`text.ts` `alt`); in a strong position (`text.ts`) every label is read.
 */
export function isLooseLabel(label: string, items = false): boolean {
  if (!isLineLabel(label)) return false;
  const t = cleanLabel(label);
  if (isPhoneLabel(t)) return true;
  if (!items && LIST_ITEM.test(t)) return false;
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

/**
 * A meeting tool's words for a room (lower case, among {@link GENERIC_WORDS}): a side starting with
 * one names the room („Konferenzraum Nordhafen“, „Raum Elbe“), not a person; a genitive before it
 * names the owner („Erikas Raum“).
 */
export const ROOM_WORDS: readonly string[] = [
  'raum',
  'room',
  'besprechungsraum',
  'konferenzraum',
  'meetingraum',
];

/**
 * A company's functions and places (lower case; compared by {@link nameKey}): a label, side or
 * bracket whose name words are all such words names a shared account, a team or a place
 * („Lager“, „Teilnehmer (Einkauf)“, „Leitstand (Jana Beispiel)“, „Halle 3“), not a person, so its
 * words are no name parts. Only words no person is called by alone; a name that holds another
 * word stays a name („Thomas Lager“, „Lager Erika“, and so „Büro Hamburg“ too).
 */
export const PLACE_WORDS: readonly string[] = [
  'einkauf',
  'verkauf',
  'vertrieb',
  'versand',
  'lager',
  'lagerhalle',
  'zentrallager',
  'logistik',
  'disposition',
  'produktion',
  'fertigung',
  'montage',
  'wareneingang',
  'warenausgang',
  'kommissionierung',
  'inventur',
  'buchhaltung',
  'controlling',
  'finanzen',
  'rechnungswesen',
  'verwaltung',
  'personal',
  'personalabteilung',
  'geschäftsführung',
  'geschäftsleitung',
  'vorstand',
  'sekretariat',
  'empfang',
  'zentrale',
  'pforte',
  'leitstand',
  'leitstelle',
  'werkstatt',
  'instandhaltung',
  'qualitätssicherung',
  'entwicklung',
  'technik',
  'kundenservice',
  'service',
  'support',
  'hotline',
  'helpdesk',
  'marketing',
  'beschaffung',
  'halle',
  'büro',
  'kantine',
  'rampe',
  'werk',
  'standort',
  'filiale',
  'niederlassung',
  'labor',
  'poststelle',
  'warehouse',
  'shipping',
  'purchasing',
  'sales',
  'finance',
  'accounting',
  'logistics',
  'production',
  'office',
  'reception',
  'operations',
];

const ROOM_KEYS: ReadonlySet<string> = new Set(ROOM_WORDS.map((w) => nameKey(w)));
const PLACE_KEYS: ReadonlySet<string> = new Set(PLACE_WORDS.map((w) => nameKey(w)));

/**
 * Whether a word of a role names a function or a department, never a person: a word of
 * {@link PLACE_WORDS} („Disposition“, „Einkauf“) or a capitalised noun with a department's ending
 * („Lagerleitung“, „Spedition“, „Moderation“, „Logistik“, „Gesellschaft“). Not a particle or an
 * article („der“ of „Assistenz der Geschäftsführung“), not a short word („DE“ of „Vertrieb DE“),
 * and not a word that is a surname as often as a trade („Koch“, „Meister“): a label's side
 * holding one of those may be a person (`names.ts` `roleWordsOf`).
 */
export function isFunctionWord(word: string): boolean {
  if (PLACE_KEYS.has(nameKey(word))) return /^\p{Lu}/u.test(word);
  return /^\p{Lu}\p{Ll}{2,}(?:ung|ion|schaft|tät|ik)$/u.test(word);
}

/**
 * Whether `text` (a label, a side or a bracket of one) names a room, a company's function or a
 * place rather than a person: its first word is one of {@link ROOM_WORDS} (what follows names the
 * room: „Konferenzraum Nordhafen“), or it holds name words and all are {@link PLACE_WORDS}
 * („Lager“, „Halle 3“, „Besprechungsraum Wareneingang“).
 */
export function isPlace(text: string): boolean {
  const first = wordsOf(text)[0];
  if (first === undefined) return false;
  if (ROOM_KEYS.has(nameKey(first.value))) return true;
  const words = nameWordsOf(text);
  return words.length > 0 && words.every((w) => PLACE_KEYS.has(nameKey(w)));
}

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
   * meeting tool's or organisation's word; `given` for a given name (every word of a name but its
   * surname, a nickname, a name of one word).
   */
  parts: { part: string; given: boolean }[];
  /** Whether a name holds a word of two letters („Li“ of „Wei Li“), never masked alone. */
  short: boolean;
  /**
   * Whether the person is unclear: a further side or bracket was taken as a name besides the
   * person's own, the person is one word in brackets („Interview (Miragon)“), or the label names a
   * room, a function or an organisation only („Lager“, „Teilnehmer (Einkauf)“), so no word of it
   * is masked as a name.
   */
  unclear: boolean;
}

const BRACKET = /\([^()]*\)|\[[^[\]]*\]/u;
/**
 * Adjectives a department's name starts with before its function's word („Zentraler Einkauf“,
 * „Interne Revision“, „Kaufmännische Leitung“), in every ending, by {@link nameKey}: a closed
 * list, so no given name („Werner“, „Heike“) passes as one.
 */
const DEPARTMENT_ADJECTIVES: ReadonlySet<string> = new Set(
  [
    'zentral',
    'intern',
    'extern',
    'strategisch',
    'operativ',
    'taktisch',
    'technisch',
    'kaufmännisch',
    'administrativ',
    'organisatorisch',
    'international',
    'national',
    'regional',
    'global',
    'lokal',
    'digital',
    'allgemein',
    'gewerblich',
    'betrieblich',
  ].flatMap((stem) => ['e', 'er', 'es', 'en', 'em'].map((ending) => nameKey(stem + ending))),
);
/**
 * An organisation's abbreviation before a department's function word („NWH Einkauf“,
 * „NWH-Einkauf“): two to five capitals, the word after it not in capitals (a label in capitals,
 * „MAX EINKAUF“, may be a name).
 */
const abbreviationBefore = (word: string, next: string): boolean =>
  /^\p{Lu}{2,5}$/u.test(word) && !allCaps(next);
/**
 * Where a further side or bracket splits into pieces when one of them is a clear person's
 * department („Nordwind/Einkauf“, „Nordwind - Einkauf“, „Nordwind | Einkauf“).
 */
const PIECE_SEPARATOR = /\s*[|/]\s*|\s+[-–—]\s+/u;
const SIDE_SEPARATOR = /\s*\|\s*|\s+[-–—/]\s+/u;
const NAME_WORD = /^[\p{L}\p{M}]+(?:['’‘`´][\p{L}\p{M}]+)*$/u;
const COMMA_NAME = /^([^,]+),\s*([^,]+)$/u;

const letters = (word: string): number => [...word.replace(/['’‘`´]/gu, '')].length;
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
    if (/['’‘`´]s$/iu.test(value)) value = value.slice(0, -2);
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

/**
 * Whether a label of one word is its own name part (Zoom's „Max“, „Bo“, „O'Brien“): letters only
 * (inner apostrophes allowed), two or more, and no title, particle, meeting tool's or
 * organisation's word, no room, function or place ({@link isPlace}: „Lager“, „Einkauf“).
 */
export function isOneWordName(word: string): boolean {
  return NAME_WORD.test(word) && letters(word) >= 2 && !noNameWord(lower(word)) && !isPlace(word);
}

/** A guest shown by an e-mail address: its local part („erika.mustermann“ → „erika mustermann“). */
function localPart(side: string): string {
  const at = side.indexOf('@');
  return at > 0 ? side.slice(0, at).replace(/[._+-]+/gu, ' ') : side;
}

/**
 * The names `label` holds. The person is the first side (before `|`, ` - `, ` – `, ` — `, ` / `)
 * that holds a name word, without its brackets (an organisation, „Extern“, „Gast“), „Mustermann,
 * Erika“ as it is; never a side that names a room, a function or a place ({@link isPlace}:
 * „Lager“, „Leitstand“, „Halle 3“, „Konferenzraum Nordhafen“) or holds an organisation's word
 * („Nordwind Handel GmbH“), but also one holding a word of `roleWords` (the role file's roles, by
 * {@link nameKey}): a surname may be a role's word („Thomas Halle“ beside a role „Schichtleitung
 * Halle 2“), and the role check then refuses that role. When no side may be the person („Gast
 * (Erika Mustermann)“, „Leitstand (Jana Beispiel)“), the bracket that looks like a name. To be
 * safe, and with `unclear` set, further names are taken too: a bracket that looks like a name
 * after a device or a name of one word („Max's iPhone (Erika Mustermann)“, „Nordwind (Erika)“), a
 * further side that looks like a name of two words or more („Nordwind Handel | Max Beispiel“),
 * or of one word when the person's is one word too („Nordwind - Erika“), and a bracket of two
 * words or more after a side of two words or more („Nordwind Handel (Erika Mustermann)“ without
 * „GmbH“; „Erika Mustermann (Nordwind Handel)“ reads the same, so the organisation is masked
 * too), unless the side is a directory's „Last, First“; never a side or bracket naming a place or
 * holding a meeting tool's or an organisation's word, and never the department of a clear person
 * (the person a side of two name words or more without a role's word; the department a side or
 * bracket holding a role's word and starting with a function's word, `isFunctionWord`, also after
 * an adjective of a closed list or an organisation's abbreviation: „Max Mustermann | Disposition
 * Nordwind“, „Max Mustermann - Leitung Disposition“, „Erika Mustermann (Zentraler Einkauf)“,
 * „Erika Mustermann (NWH-Einkauf)“; a side or bracket split by „/“, „|“ or a spaced dash with
 * such a department as one piece: the department left out, every other piece that looks like a
 * name taken, „Nordwind“ of „Erika Mustermann (Nordwind/Einkauf)“). Any other side or bracket
 * holding a role's word is taken („Nordwind Handel (Lena Technik)“, „Lager Thomas (Nordwind
 * Handel)“, „Erika Mustermann (Nordwind Einkauf)“): a name that looks like a role's word is never
 * left out unseen. When nothing else may be the person, a side holding an organisation's word is
 * taken after all (`unclear`: „Mustermann GmbH“ may be the speaker's own firm); a label naming
 * only a place („Lager“, „Teilnehmer (Einkauf)“) has no name and is `unclear`. To verify with
 * the owner's samples: the label shapes of Teams, Zoom and Webex (M6 S6 §3.4, decision 31 (4)).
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
  const capitalised = (text: string) =>
    wordsOf(text).every((w) => /^\p{Lu}/u.test(w.value) || PARTICLES.includes(lower(w.value)));
  const roleWorded = (text: string) => wordsOf(text).some((w) => roleWords.has(nameKey(w.value)));
  /**
   * A department: its first name word names a function or a place, a role's word or another
   * („Disposition Nordwind“, „Leitung Disposition“), also after an adjective of
   * {@link DEPARTMENT_ADJECTIVES} („Zentraler Einkauf“, „Interne Revision“) or an organisation's
   * abbreviation („NWH Einkauf“, „NWH-Einkauf“), and it is no „Last, First“.
   */
  const department = (text: string) => {
    if (COMMA_NAME.test(text)) return false;
    const words = nameWordsOf(text);
    const lead = words[0] ?? '';
    const next = words[1];
    const qualified =
      next !== undefined &&
      (DEPARTMENT_ADJECTIVES.has(nameKey(lead)) || abbreviationBefore(lead, next));
    const head = (qualified ? next : lead) ?? '';
    return roleWords.has(nameKey(head)) || isFunctionWord(head);
  };
  /**
   * A side that may be the person: a name word, no place, no organisation's word. A role's word
   * does not keep it out: a surname may be one („Thomas Halle“ beside a role „Schichtleitung
   * Halle 2“, „Halle, Thomas“), and the role check then refuses the role.
   */
  const candidate = (text: string) => named(text) && !isPlace(text) && !hasWordOf(text, ORG_WORDS);
  /** A text that looks like a person's name only: no meeting tool's word either, capitalised. */
  const personal = (text: string) =>
    candidate(text) && !hasWordOf(text, GENERIC_WORDS) && capitalised(text);

  const names: LabelName[] = [];
  let unclear = false;
  const add = (text: string, kind: LabelName['kind']) => {
    const comma = COMMA_NAME.exec(text);
    const spoken = comma === null ? text : `${comma[2] ?? ''} ${comma[1] ?? ''}`.trim();
    names.push({ text, spoken, kind });
    if (kind === 'other') unclear = true;
  };
  const free = brackets.filter((b) => !b.nickname);
  let first = sides.findIndex(candidate);
  const side = sides[first];
  // a further side or bracket holding a role's word is the person's department when the person
  // is clear (a side of two name words or more without a role's word) and it starts with a
  // function's word („Max Mustermann | Disposition Nordwind“, „Erika Mustermann (Einkauf
  // Nordwind)“, „Max Mustermann - Leitung Disposition“); any other may be a name whose surname is
  // the role's word („Nordwind Handel (Lena Technik)“, „Lager Thomas (Nordwind Handel)“) and is
  // taken, so the role check refuses the role that holds its word
  const clear = side !== undefined && !roleWorded(side) && nameWordsOf(side).length >= 2;
  const departmentOf = (text: string) => clear && roleWorded(text) && department(text);
  const further = (text: string) => personal(text) && !departmentOf(text);
  /**
   * A further side or bracket of a clear person split at „/“, „|“ or a spaced dash when a piece
   * is its department („Nordwind/Einkauf“, „Nordwind - Einkauf“): the department is left out,
   * every other piece that looks like a name is taken, whatever its length (`null`: unsplit).
   */
  const piecesOf = (text: string): string[] | null => {
    const pieces = text
      .split(PIECE_SEPARATOR)
      .map((x) => x.trim())
      .filter((x) => x !== '');
    return pieces.length > 1 && pieces.some(departmentOf) ? pieces : null;
  };
  const addPieces = (pieces: readonly string[]) => {
    for (const p of pieces) if (!departmentOf(p) && personal(p)) add(p, 'other');
  };
  const inBrackets = free.filter((b) => further(b.text));
  if (side !== undefined) {
    add(side, 'primary');
    const own = nameWordsOf(side).length;
    for (const b of free) {
      const pieces = piecesOf(b.text);
      if (pieces !== null) {
        addPieces(pieces);
        continue;
      }
      if (!further(b.text)) continue;
      // a device or a name of one word with a name in brackets, or two words with two more
      // („Nordwind Handel (Erika Mustermann)“): both may be the person's; a directory's „Last,
      // First“ is the person
      const n = nameWordsOf(b.text).length;
      if (hasWordOf(side, GENERIC_WORDS) || own <= 1 || (n >= 2 && !COMMA_NAME.test(side))) {
        add(b.text, 'other');
      }
    }
  } else if (inBrackets[0] !== undefined) {
    // the person in brackets after a meeting tool's word or a place („Gast (Erika
    // Mustermann)“, „Leitstand (Jana Beispiel)“); one word there („Interview (Miragon)“) may as
    // well be an organisation
    add(inBrackets[0].text, 'primary');
    if (wordsOf(inBrackets[0].text).length === 1) unclear = true;
    for (const b of inBrackets.slice(1)) add(b.text, 'other');
  } else {
    // nothing else may be the person: a side holding an organisation's word is taken after all;
    // a place never
    first = sides.findIndex((x) => named(x) && !isPlace(x));
    const bracket = free.find(
      (b) =>
        named(b.text) &&
        !isPlace(b.text) &&
        !hasWordOf(b.text, ORG_WORDS) &&
        !hasWordOf(b.text, GENERIC_WORDS) &&
        capitalised(b.text),
    );
    const fallback = sides[first] ?? bracket?.text;
    if (fallback !== undefined) add(fallback, 'primary');
    if (fallback !== undefined || sides.some(isPlace) || free.some((b) => isPlace(b.text))) {
      unclear = true;
    }
  }
  const own = names[0] === undefined ? 0 : nameWordsOf(names[0].text).length;
  sides.forEach((x, i) => {
    if (i === first) return;
    const pieces = piecesOf(x);
    if (pieces !== null) {
      addPieces(pieces);
      return;
    }
    if (!further(x)) return;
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
      // every name taken may be the person's: its given names are always replaced
      const given = n.kind === 'nickname' || words.length === 1 || w !== surname;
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
