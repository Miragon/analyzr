/**
 * What an as-told draft must not hold (M6 S6 step 4, D7/D8; "transcripts and excerpts never
 * enter analyzr", M6 §5): contact data (the shared check of `@analyzr/contracts/personal-data`),
 * a mask token of a prepared transcript (`[Person]`, `[Telefon]`, … and the roles' `[Lagerleitung]`)
 * and a verbatim excerpt: a run of {@link EXCERPT_WORDS} or more words that also stands in a
 * segment, compared after NFC and case folding, without punctuation, invisible format characters
 * and mask tokens (so a quote does not slip past by the tokens it left out). Pure, no I/O; a
 * finding is a yes or a tag, never the words.
 */
import { personalDataWarnings } from '@analyzr/contracts/personal-data';

/** Words in a row that make an excerpt. */
export const EXCERPT_WORDS = 8;

/**
 * The fixed tokens of the masking (transcript-prep's `TOKENS`, `src/transcript/mask.ts`; a test
 * keeps them equal): kept apart so analyzr-spec does not bundle the masker.
 */
export const MASK_TOKENS: readonly string[] = [
  '[E-Mail]',
  '[Telefon]',
  '[IBAN]',
  '[Nummer]',
  '[Adresse]',
  '[geschwärzt]',
  '[Person]',
  '[ausgelassen]',
];

/** A text as compared: NFC, case-folded (`ß` as `ss`), without invisible format characters. */
const folded = (text: string): string =>
  text
    .normalize('NFC')
    .replace(/\p{Cf}/gu, '')
    .toUpperCase()
    .toLowerCase();

/** A mask token as the masking writes them: a bracketed run without brackets or line breaks. */
const BRACKETED = /\[[^[\]\r\n]{1,200}\]/gu;
const WORD = /[\p{L}\p{M}\p{N}]+/gu;

/** Characters of a text the shared check reads per call, and the context around them. */
const WINDOW = 4096;
const MARGIN = 512;

/**
 * Whether `text` holds contact data (an e-mail address, a phone number, an IBAN): the shared
 * check, called on overlapping windows so a long text with many matches stays linear (a match
 * no longer than the margin lies whole in a window with its context; a window's cut can only
 * add a finding).
 */
export function contactDataIn(text: string): boolean {
  const s = text.normalize('NFC');
  for (let start = 0; ; start += WINDOW) {
    const piece = s.slice(Math.max(0, start - MARGIN), start + WINDOW + MARGIN);
    if (personalDataWarnings(piece).length > 0) return true;
    if (start + WINDOW >= s.length) return false;
  }
}

/** A check whether a text holds one of `tokens` (in any case). */
export function maskTokenCheck(tokens: Iterable<string>): (text: string) => boolean {
  const wanted = [...new Set([...tokens].map(folded))].filter((t) => t !== '');
  return (text) => {
    const s = folded(text);
    return wanted.some((t) => s.includes(t));
  };
}

/** The words of `text` as the excerpt rule compares them (see the module comment). */
export function excerptWords(text: string): string[] {
  return folded(text).replace(BRACKETED, ' ').match(WORD) ?? [];
}

/** The runs of {@link EXCERPT_WORDS} words of `words`, each as one key. */
function* runsOf(words: readonly string[]): Generator<string> {
  for (let i = 0; i + EXCERPT_WORDS <= words.length; i++) {
    yield words.slice(i, i + EXCERPT_WORDS).join(' ');
  }
}

/**
 * The runs of {@link EXCERPT_WORDS} words of the texts added, each with the tags of the texts it
 * stands in: the drafts' strings go in, then every segment is matched against them, so memory
 * stays bounded by the drafts, not by the transcripts.
 */
export class ExcerptIndex<T> {
  private readonly runs = new Map<string, T[]>();

  /** Adds the runs of `text` under `tag`. */
  add(text: string, tag: T): void {
    for (const run of runsOf(excerptWords(text))) {
      const tags = this.runs.get(run);
      if (tags === undefined) this.runs.set(run, [tag]);
      else if (!tags.includes(tag)) tags.push(tag);
    }
  }

  /** Whether no text added has {@link EXCERPT_WORDS} words. */
  get empty(): boolean {
    return this.runs.size === 0;
  }

  /** The tags of the texts that share a run with `text` (each once). */
  matches(text: string): T[] {
    const out = new Set<T>();
    if (this.empty) return [];
    for (const run of runsOf(excerptWords(text))) {
      for (const tag of this.runs.get(run) ?? []) out.add(tag);
    }
    return [...out];
  }
}
