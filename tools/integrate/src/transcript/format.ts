/**
 * What a prepared transcript and a scan record look like to their readers (M6 S6 §3.6, §3.7): the
 * format ids, the shapes of a source and a segment id and the masking's fixed tokens. A leaf
 * module of constants only (no import), so the checks of plugin 0.1.7 (`analyzr-interview.mjs
 * facts`, `analyzr-spec.mjs bundle`) read prepared transcripts without bundling the masker, the
 * role file's reader or anything that opens `transcripts/` (D7). `prep.ts`, `roles.ts`, `mask.ts`
 * and `scan.ts` re-export them.
 */

/** `transcript.md` and `transcript.json` of a prepared transcript. */
export const TRANSCRIPT_FORMAT = 'analyzr-transcript/1';
/** `prep.json`: the counts of a preparation. */
export const PREP_FORMAT = 'analyzr-transcript-prep/1';
/** A clean scan's record `interviews/scans/<12 hex>.scan.json`. */
export const SCAN_FORMAT = 'analyzr-scan/1';

/**
 * A source id: the pattern of `derived.from` (`packages/contracts/src/api/import-manifest.ts`,
 * `[A-Za-z0-9._:-]{1,64}`), starting with a letter or digit, since it names a folder below
 * `interviews/` (never `.` or `..`).
 */
export const SOURCE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/u;
/**
 * A source id named on the command line (`prep --source-id`): `src-` and groups of lower-case hex
 * digits joined by hyphens, at most {@link OWN_SOURCE_ID_CHARS} characters („src-1a2b“,
 * „src-2026-11-03“), as the derived `src-<12 hex>`. No letter run beyond `src` and a–f, so it
 * holds no name and is tested against no name: a refusal tells nothing about the role file. Every
 * folder `prep` writes below `interviews/` has such a name.
 */
export const OWN_SOURCE_ID = /^src-[0-9a-f]+(?:-[0-9a-f]+)*$/u;
export const OWN_SOURCE_ID_CHARS = 40;
/** A segment id. */
export const SEGMENT_ID = /^T[1-9]\d{0,4}$/u;

/** Whether `id` is a source id `prep` writes (its shape and length). */
export const isOwnSourceId = (id: string): boolean =>
  OWN_SOURCE_ID.test(id) && id.length <= OWN_SOURCE_ID_CHARS;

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
