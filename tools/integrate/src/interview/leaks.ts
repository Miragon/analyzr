/**
 * What may not leave the workspace in a text the agent wrote from interviews (M6 S6 step 4, D7
 * and D8; plugin 0.1.7): the contact data the shared check finds (e-mail addresses, phone
 * numbers, IBANs; `@analyzr/contracts/personal-data`), the mask tokens of the prepared
 * transcripts (`[Person]`, `[Telefon]`, `[Lagerleitung]` …: a token in a text means a masked
 * passage was copied), and verbatim excerpts: a run of {@link EXCERPT_WORDS} or more words that
 * also stands in a segment of a prepared transcript that was not omitted, compared after NFC,
 * dropping invisible format characters, case folding, and dropping punctuation and `[…]` tokens
 * ("transcripts and excerpts never enter analyzr", M6 §5). Pure, no I/O; a problem names the text's
 * path and, for an excerpt, the segment (`src-…#T<n>`), never the words.
 */
import { personalDataWarnings } from '@analyzr/contracts/personal-data';

import { TOKENS } from '../transcript/format.ts';

import type { PreparedSource } from './sources.ts';

/** The shortest run of words that is an excerpt (owner decision of 2026-12-06). */
export const EXCERPT_WORDS = 8;

/** A text to check: where it stands (a YAML path) and the text. */
export interface CheckedText {
  path: string;
  text: string;
}

/** A leak found: the text's path, the code and an English message (no value of the text). */
export interface LeakProblem {
  path: string;
  code: 'contact-data' | 'mask-token' | 'excerpt';
  message: string;
}

/** `text` as the comparisons read it: NFC, no invisible format characters, case-folded. */
const folded = (text: string): string =>
  text
    .normalize('NFC')
    .replace(/\p{Cf}/gu, '')
    .toUpperCase()
    .toLowerCase();

/** A bracketed token as the masking writes them (`[E-Mail]`, `[Lagerleitung]`), bounded. */
const BRACKETED = /\[[^[\]\n]{0,120}\]/gu;

/** The words of `text` for the excerpt check (see the module comment). */
export function wordsOf(text: string): string[] {
  return (
    folded(text)
      .replace(BRACKETED, ' ')
      .match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
  );
}

/** The kinds of contact data in `text` (`email`, `phone`, `iban`), none when it holds none. */
export function contactDataIn(text: string): string[] {
  return [...new Set(personalDataWarnings(text).map((w) => w.kind))].sort();
}

/** The mask tokens to look for: the fixed ones and those of `sources`, folded. */
export function maskTokens(sources: Iterable<Pick<PreparedSource, 'tokens'>>): Set<string> {
  const out = new Set<string>(Object.values(TOKENS).map(folded));
  for (const s of sources) for (const t of s.tokens) out.add(folded(t));
  return out;
}

/** Whether `text` holds one of `tokens` ({@link maskTokens}). */
export function holdsMaskToken(text: string, tokens: ReadonlySet<string>): boolean {
  const f = folded(text);
  if (!f.includes('[')) return false;
  for (const t of tokens) if (f.includes(t)) return true;
  return false;
}

/**
 * The excerpt check over a set of texts: their runs of {@link EXCERPT_WORDS} words are indexed
 * once, then every prepared transcript is fed in by {@link visit} (one at a time, so a workspace
 * of many transcripts is never held at once); {@link found} keeps, per text, the first segment it
 * shares a run with. Linear in the transcripts' words.
 */
export class ExcerptCheck {
  private readonly runs = new Map<string, string[]>();
  /** Text path → `src-…#T<n>`. */
  readonly found = new Map<string, string>();

  constructor(texts: readonly CheckedText[]) {
    for (const t of texts) {
      const words = wordsOf(t.text);
      for (let i = 0; i + EXCERPT_WORDS <= words.length; i++) {
        const key = words.slice(i, i + EXCERPT_WORDS).join(' ');
        const paths = this.runs.get(key);
        if (paths === undefined) this.runs.set(key, [t.path]);
        else if (!paths.includes(t.path)) paths.push(t.path);
      }
    }
  }

  /** Compares the texts with every segment of `source` that was not omitted. */
  visit(source: PreparedSource): void {
    if (this.runs.size === 0) return;
    for (const segment of source.segments.values()) {
      if (segment.omitted) continue;
      const words = wordsOf(segment.text);
      for (let i = 0; i + EXCERPT_WORDS <= words.length; i++) {
        const paths = this.runs.get(words.slice(i, i + EXCERPT_WORDS).join(' '));
        for (const p of paths ?? []) {
          if (!this.found.has(p)) this.found.set(p, `${source.sourceId}#${segment.id}`);
        }
      }
    }
  }
}

/**
 * The contact data and mask tokens of `texts` (the excerpts come from {@link ExcerptCheck},
 * which needs the transcripts): one problem per text and code.
 */
export function leakProblems(
  texts: readonly CheckedText[],
  tokens: ReadonlySet<string>,
  excerpts: ExcerptCheck,
): LeakProblem[] {
  const out: LeakProblem[] = [];
  for (const t of texts) {
    const kinds = contactDataIn(t.text);
    if (kinds.length > 0) {
      out.push({
        path: t.path,
        code: 'contact-data',
        message: `holds contact data (${kinds.join(', ')}): leave it out`,
      });
    }
    if (holdsMaskToken(t.text, tokens)) {
      out.push({
        path: t.path,
        code: 'mask-token',
        message:
          'holds a mask token of the prepared transcripts ([Person], [Telefon], a role in brackets …): say it as a role, or leave it out',
      });
    }
    const segment = excerpts.found.get(t.path);
    if (segment !== undefined) {
      out.push({
        path: t.path,
        code: 'excerpt',
        message: `repeats ${EXCERPT_WORDS} or more words of ${segment} word for word: summarise it in your own words`,
      });
    }
  }
  return out;
}
