/**
 * What may not leave the workspace in a text the agent wrote from interviews (M6 S6 step 4, D7
 * and D8; plugin 0.1.7): the contact data the shared check finds (e-mail addresses, phone
 * numbers, IBANs; `@analyzr/contracts/personal-data`), the mask tokens of the prepared
 * transcripts (`[Person]`, `[Telefon]`, `[Lagerleitung]` …: a token in a text means a masked
 * passage was copied), and verbatim excerpts: a run of {@link EXCERPT_WORDS} or more words that
 * also stands in a segment of a prepared transcript that was not omitted, compared after NFC,
 * dropping invisible format characters, case folding and dropping punctuation ("transcripts and
 * excerpts never enter analyzr", M6 §5). Square brackets are punctuation like any other: only a
 * segment's own mask tokens (the fixed ones and those its transcript lists) are dropped, so a
 * passage in brackets is compared on both sides (a consultant's remark „[Anm.: …]“ in minutes, a
 * copy written as „[…]“). Pure, no I/O; a problem names the text's path and, for an excerpt of a
 * source the file cites, the segment (`src-…#T<n>`), never the words.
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

/** A word: letters, marks and digits. */
const WORD = /[\p{L}\p{M}\p{N}]+/gu;

/** A bracketed run that may be a mask token (`[E-Mail]`, `[Lagerleitung]`), bounded. */
const BRACKETED = /\[[^[\]\n]{0,120}\]/gu;

/** The fixed mask tokens, folded. */
const FIXED_TOKENS: readonly string[] = Object.values(TOKENS).map(folded);

/**
 * The words of a text the agent wrote, for the excerpt check: brackets are punctuation (a mask
 * token in it is refused as `mask-token` on its own).
 */
export function wordsOf(text: string): string[] {
  return folded(text).match(WORD) ?? [];
}

/**
 * The words of a segment of a prepared transcript: without its mask tokens (`tokens`, folded:
 * the fixed ones and those of its transcript), so a run reaches across a masked passage; any
 * other bracketed text is words like the rest.
 */
export function segmentWordsOf(text: string, tokens: ReadonlySet<string>): string[] {
  return (
    folded(text)
      .replace(BRACKETED, (m) => (tokens.has(m) ? ' ' : m))
      .match(WORD) ?? []
  );
}

/** The contact data in `text` by kind (`email`, `phone`, `iban`), none when it holds none. */
export function contactDataIn(text: string): string[] {
  return [...new Set(personalDataWarnings(text).map((w) => w.kind))].sort();
}

/** The mask tokens to look for: the fixed ones and those of `sources`, folded. */
export function maskTokens(sources: Iterable<Pick<PreparedSource, 'tokens'>>): Set<string> {
  const out = new Set<string>(FIXED_TOKENS);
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

/** The source id of a segment `src-…#T<n>` as {@link ExcerptCheck.found} holds it. */
export const sourceOf = (segment: string): string => segment.slice(0, segment.indexOf('#'));

const NONE: ReadonlySet<string> = new Set();

/**
 * The excerpt check over a set of texts: their runs of {@link EXCERPT_WORDS} words are indexed
 * once, then every prepared transcript is fed in by {@link visit} (one at a time, so a workspace
 * of many transcripts is never held at once); {@link found} keeps, per text, a segment it shares
 * a run with: one of a source the text cites (`cites`, e.g. the file's sources or a draft's
 * `from`) when it shares a run with such a source, else the first (P3b: the refusal then points
 * at the cited segment, never at another interview, when the run stands in both). The sources
 * some text cites are visited first; {@link visit} refuses one after any other.
 *
 * Linear in the texts' and the transcripts' words: a run's texts are listed once each (texts
 * are indexed one after the other); a source no text cites drops a run once it matched, so no
 * run is walked twice, however often the texts or the segments repeat it; a cited source walks
 * a run at most once and drops the texts that cite it, so a run's texts that cite another source
 * are walked once per cited source that holds the run (at most the workspace's prepared
 * transcripts, `MAX_SOURCES`).
 */
export class ExcerptCheck {
  private readonly runs = new Map<string, string[]>();
  /** Text path → `src-…#T<n>`. */
  readonly found = new Map<string, string>();
  /** Text path → the source ids it cites. */
  private readonly cited = new Map<string, ReadonlySet<string>>();
  /** The source ids some text cites. */
  private readonly citedIds = new Set<string>();
  /** The texts whose found segment is of a source they cite. */
  private readonly settled = new Set<string>();
  private uncitedVisited = false;

  constructor(
    texts: readonly CheckedText[],
    cites: (path: string) => ReadonlySet<string> = () => NONE,
  ) {
    for (const t of texts) {
      if (!this.cited.has(t.path)) {
        const ids = cites(t.path);
        this.cited.set(t.path, ids);
        for (const id of ids) this.citedIds.add(id);
      }
      const words = wordsOf(t.text);
      for (let i = 0; i + EXCERPT_WORDS <= words.length; i++) {
        const key = words.slice(i, i + EXCERPT_WORDS).join(' ');
        const paths = this.runs.get(key);
        if (paths === undefined) this.runs.set(key, [t.path]);
        else if (paths[paths.length - 1] !== t.path) paths.push(t.path);
      }
    }
  }

  /**
   * Compares the texts with every segment of `source` that was not omitted.
   *
   * @throws {Error} for a source some text cites after a source no text cites
   */
  visit(source: PreparedSource): void {
    const cited = this.citedIds.has(source.sourceId);
    if (cited && this.uncitedVisited) {
      throw new Error('ExcerptCheck: visit the sources the texts cite before any other');
    }
    if (!cited) this.uncitedVisited = true;
    if (this.runs.size === 0) return;
    const tokens = new Set(FIXED_TOKENS);
    for (const t of source.tokens) tokens.add(folded(t));
    // (a cited source walks each run once: its texts that cite another source stay listed)
    const walked = new Set<string>();
    for (const segment of source.segments.values()) {
      if (segment.omitted) continue;
      const words = segmentWordsOf(segment.text, tokens);
      for (let i = 0; i + EXCERPT_WORDS <= words.length; i++) {
        const key = words.slice(i, i + EXCERPT_WORDS).join(' ');
        const paths = this.runs.get(key);
        if (paths === undefined || walked.has(key)) continue;
        const at = `${source.sourceId}#${segment.id}`;
        if (!cited) {
          // (exact: every text of the run is found now, and found keeps a text's first segment)
          this.runs.delete(key);
          for (const p of paths) if (!this.found.has(p)) this.found.set(p, at);
        } else {
          walked.add(key);
          const open = paths.filter((p) => {
            if (this.settled.has(p)) return false;
            if (this.cited.get(p)?.has(source.sourceId) === true) {
              this.found.set(p, at);
              this.settled.add(p);
              return false;
            }
            if (!this.found.has(p)) this.found.set(p, at);
            return true;
          });
          if (open.length === 0) this.runs.delete(key);
          else this.runs.set(key, open);
        }
        if (this.runs.size === 0) return;
      }
    }
  }
}

/**
 * The message of an excerpt of `segment` (`src-…#T<n>`): the segment only when `cited` holds its
 * source, since naming a segment of a transcript the file does not cite would point the agent at
 * a transcript it may not read (and confirm what its words share with it).
 */
export function excerptMessage(segment: string, cited: ReadonlySet<string>): string {
  const where = cited.has(sourceOf(segment))
    ? segment
    : 'a prepared transcript this file does not cite';
  return `repeats ${EXCERPT_WORDS} or more words of ${where} word for word: summarise it in your own words`;
}

/**
 * The contact data, mask tokens and excerpts of `texts` (the excerpts as {@link ExcerptCheck}
 * found them, after it saw the transcripts): one problem per text and code. `cited` holds the
 * source ids the file cites ({@link excerptMessage}).
 */
export function leakProblems(
  texts: readonly CheckedText[],
  tokens: ReadonlySet<string>,
  excerpts: ExcerptCheck,
  cited: ReadonlySet<string>,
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
      out.push({ path: t.path, code: 'excerpt', message: excerptMessage(segment, cited) });
    }
  }
  return out;
}
