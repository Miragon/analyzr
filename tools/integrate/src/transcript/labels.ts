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

/** `word` with its first character upper-cased (`de`). */
export function capitalized(word: string): string {
  const [first = '', ...rest] = [...word];
  return `${first.toLocaleUpperCase('de')}${rest.join('')}`;
}

/** The key two labels (or names) compare by: NFC, whitespace collapsed and trimmed, lower-cased. */
export function labelKey(label: string): string {
  return lower(label.normalize('NFC').replace(/\s+/gu, ' ').trim());
}

/** A label as it is shown and stored: NFC, whitespace collapsed and trimmed. */
export const cleanLabel = (label: string): string =>
  label.normalize('NFC').replace(/\s+/gu, ' ').trim();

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

/** Most characters of any label read (the role file's limit for a listed label). */
export const MAX_LABEL_CHARS = 200;
/** Most words of a label read at all. */
const MAX_LABEL_WORDS = 12;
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
 * Whether `label`, found in a speaker's position, is read as a label at all (looser than
 * {@link isLabelShaped}, which decides what may be a candidate in a weak position): 1–200
 * characters and at most twelve words, starting with a letter, `(` or `[` (an organisation, „[EXT]
 * Erika Mustermann“), or a phone number ({@link isPhoneLabel}); no `:`, no URL, not ending in
 * sentence punctuation (a final `.` only after a single letter or a title, „erika m.“,
 * „Mustermann, Erika, Dr.“), and not „Uhr“. A label read here is compared with the role file
 * whatever it looks like, so a listed long label always starts its speaker's turn.
 */
export function isLooseLabel(label: string): boolean {
  const t = cleanLabel(label);
  if (t === '' || [...t].length > MAX_LABEL_CHARS) return false;
  if (isPhoneLabel(t)) return true;
  if (!/^[\p{L}([]/u.test(t) || !/\p{L}/u.test(t)) return false;
  if (t.includes(':')) return false;
  if (/^www\.|\.(?:de|com|net|org|example)$/iu.test(t)) return false;
  if (/[!?…,;]$/u.test(t)) return false;
  if (t.endsWith('.')) {
    const last = lower((t.split(' ').pop() ?? '').replace(/\./gu, ''));
    if ([...last].length > 1 && !DOTTED_ENDS.includes(last)) return false;
  }
  if (t.split(' ').length > MAX_LABEL_WORDS) return false;
  if (lower(t) === 'uhr') return false;
  return true;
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
 * The name parts of a label or a mentioned name (masking step 3): the words of its name portion
 * that are letters only (inner apostrophes allowed), at least three, and no title or particle,
 * in order, each once. „Erika Mustermann (Nordwind Handel GmbH)“ gives `Erika`, `Mustermann`;
 * „Mustermann, Erika“ the same; „Hans-Peter Müller“ `Hans`, `Peter`, `Müller`;
 * „erika.mustermann@nordwind-handel.example“ `erika`, `mustermann`; „iPhone von Max“ `Max`;
 * „Sprecher 1“ and „Besprechungsraum 2.OG“ none ({@link GENERIC_WORDS}).
 */
export function nameParts(label: string): string[] {
  const out: string[] = [];
  for (const { value } of wordsOf(namePortion(label))) {
    if (!/^[\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*$/u.test(value)) continue;
    if ([...value.replace(/['’]/gu, '')].length < 3) continue;
    const key = lower(value);
    if (TITLE_WORDS.includes(key) || PARTICLES.includes(key) || GENERIC_WORDS.includes(key)) {
      continue;
    }
    if (!out.some((p) => lower(p) === key)) out.push(value);
  }
  return out;
}

/**
 * The spellings a name part is matched in, case-sensitively: capitalised as names are in
 * transcripts („max“ in a label gives `Max`, so „max. 3 Tage“ stays), as written when it is
 * capitalised already, and both forms of an all-caps word (`MAX`, `Max`).
 */
export function partSpellings(part: string): string[] {
  const out = new Set<string>([capitalized(part)]);
  if (/^\p{Lu}/u.test(part)) out.add(part);
  if ([...part].length > 1 && part === part.toLocaleUpperCase('de')) {
    out.add(capitalized(lower(part)));
  }
  return [...out].sort();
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
