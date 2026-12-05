/**
 * Preparing one transcript (M6 S6 §3.2–§3.6), the pure part of `transcript-prep.mjs prep`: the
 * decoded text and the role file in, the prepared transcript out — segments `T1…Tn` with roles
 * instead of speakers and the names and patterns masked — or what stops it (unmapped speakers,
 * a refusal). The renderers write `transcript.md` (for the consultant's look and the agent),
 * `transcript.json` (for the checks of step 4) and `prep.json` (counts only). No I/O, no clock,
 * no environment: the same input gives the same bytes.
 */
import { TRANSCRIPT_PREP_VERSION } from '../version.ts';

import { isNameShaped, labelKey, MAX_LABEL_CHARS } from './labels.ts';
import { buildTerms } from './names.ts';
import { Refusal } from './refusal.ts';
import { Masker, MASK_KINDS, TOKENS, type MaskKind } from './mask.ts';
import type { Roles } from './roles.ts';
import { NO_ROLES } from './roles.ts';
import { buildTurns, noCounts, segmentTurns, type Segment } from './segments.ts';
import { classify, occurrencesOf } from './speakers.ts';
import { parseNotes, parseText, type ReadUnits } from './text.ts';
import { isVtt, parseVtt } from './vtt.ts';

export const TRANSCRIPT_FORMAT = 'analyzr-transcript/1';
export const PREP_FORMAT = 'analyzr-transcript-prep/1';

export type InputFormat = 'vtt' | 'text' | 'notes';
export type FormatOption = 'auto' | InputFormat;
export const FORMAT_OPTIONS: readonly FormatOption[] = ['auto', 'vtt', 'text', 'notes'];

export const PREP_LIMITS = {
  /** Largest transcript read (bytes). */
  inputBytes: 5 * 1024 * 1024,
  /** Most cues (WebVTT), lines (text) or paragraphs (notes). */
  units: 50_000,
  segments: 5_000,
  /** The `auto` format looks for a speaker among this many non-empty lines. */
  autoLines: 50,
  /** An entry replaced more often gives `mask-heavy`. */
  heavy: 20,
} as const;

/** A warning of a prepared transcript: a code, and a segment id or the role file's entry. */
export interface PrepWarning {
  code: string;
  segment?: string;
  entry?: string;
  count?: number;
}

export interface Prepared {
  sourceId: string;
  /** HMAC-SHA256 (hex) of the raw file under the workspace's key (`key.ts`). */
  inputHmac: string;
  inputFormat: InputFormat;
  date: string | null;
  segmentation: string;
  segments: Segment[];
  /** The roles of the segments, in order of first appearance. */
  roles: string[];
  /** The mask tokens the texts use, in order of first appearance. */
  tokens: string[];
  counts: {
    cues: number;
    turns: number;
    omitted: number;
    speakers: { mapped: number; unmapped: number; notSpeakers: number };
    masked: Record<MaskKind, number>;
  };
  warnings: PrepWarning[];
}

export type PrepOutcome =
  | { kind: 'prepared'; prepared: Prepared }
  | {
      kind: 'unmapped';
      /** Candidate labels the role file does not list yet (to append, in order). */
      labels: string[];
      /** Listed speakers this transcript uses without a role (their entries). */
      roleless: string[];
    };

export interface PrepInput {
  /** The decoded text (`decode.ts`). */
  text: string;
  /** HMAC-SHA256 (hex) of the raw file under {@link key} (`key.ts`): never a plain hash. */
  inputHmac: string;
  /** The workspace's key (`transcripts/.analyzr-key`): `segmentation` is keyed with it. */
  key: Uint8Array;
  format: FormatOption;
  /** The role file, `null` without one. */
  roles: Roles | null;
  /** The file lies below `transcripts/notes/`: there `auto` reads own notes unless it is WebVTT. */
  notesFolder?: boolean;
  sourceId: string;
  date: string | null;
}

/** A WebVTT voice span's start tag on one line (`<v Erika Mustermann>`). */
const VOICE_TAG = /<v(?:\.[^\s>]*)?[ \t][^>\n]*>/u;

/**
 * Whether text read as own notes holds a transcript: a cue timing line (`0:0:3.42 --> …`), a
 * label in a strong position (`[00:00:03] Name:`, `Name (00:00:03):`, `[Name] 10:02:15`, the line
 * after a cue timing), two speaker lines of Teams' Word export (`Name   0:03`, or the time on the
 * next line, with text after it), or two labels or more that each stand in a speaker's position
 * twice and are listed speakers or look like a name („Erika:“, „Max Beispiel:“); never by a
 * `notSpeakers` label. Notes have no speakers, so a transcript read as notes would keep every
 * speaker's label.
 */
function transcriptInNotes(text: string, roles: Roles): boolean {
  const read = parseText(text);
  if ((read.timings ?? 0) > 0) return true;
  const speakers = new Set(roles.speakers.map((s) => s.key));
  const notSpeakers = new Set(roles.notSpeakers.map((n) => n.key));
  const occurrences = occurrencesOf(read.units);
  const recurring = new Set<string>();
  let speakerLines = 0;
  for (const u of read.units) {
    if (u.label === null) continue;
    const key = labelKey(u.label);
    if (notSpeakers.has(key)) continue;
    if (u.strong === true || u.via === 'id') return true;
    const speakerLine = u.shape === 'timed-speaker-line' || u.shape === 'bare-time';
    if (speakerLine && u.followed === true && ++speakerLines >= 2) return true;
    const counts = u.via === 'bare' ? occurrences.bare : occurrences.other;
    if ((counts.get(key) ?? 0) >= 2 && (speakers.has(key) || isNameShaped(u.label))) {
      recurring.add(key);
    }
  }
  return recurring.size >= 2;
}

/**
 * The units of the text in its format (`auto`: WebVTT by its header, below `transcripts/notes/`
 * else own notes, else text if it shows a speaker).
 */
function unitsOf(
  text: string,
  format: FormatOption,
  roles: Roles,
  notesFolder: boolean,
): { format: InputFormat; read: ReadUnits } {
  const vtt = isVtt(text);
  if (format === 'vtt' || (format === 'auto' && vtt)) {
    const read = parseVtt(text);
    if (read === null) {
      throw new Refusal(
        'format-mismatch',
        '--format vtt: the file does not start with WEBVTT; check the file, or leave out --format',
      );
    }
    return { format: 'vtt', read };
  }
  if (vtt) {
    throw new Refusal(
      'format-mismatch',
      `--format ${format}: the file is WebVTT (it starts with WEBVTT); leave out --format`,
    );
  }
  if (VOICE_TAG.test(text)) {
    throw new Refusal(
      'format-mismatch',
      'WebVTT voice tags (<v …>) without the WEBVTT first line: download the transcript as .vtt again, or check the file’s start',
    );
  }
  if (format === 'notes' || (format === 'auto' && notesFolder)) {
    if (transcriptInNotes(text, roles)) {
      throw new Refusal(
        'speakers-in-notes',
        'read as own notes, the file holds a transcript’s speaker labels or cue timings: prepare it as a transcript (outside transcripts/notes/, without --format notes) so its speakers get roles; a word before a colon that is no speaker goes under notSpeakers in transcripts/roles.yaml',
      );
    }
    return { format: 'notes', read: parseNotes(text) };
  }
  const read = parseText(text);
  if (format === 'auto') {
    const { speakerAt } = classify(read.units, roles);
    const shown = read.units.some(
      (u, i) => speakerAt[i] === true && (u.line ?? Infinity) <= PREP_LIMITS.autoLines,
    );
    if (!shown) {
      throw new Refusal(
        'format-unknown',
        `no WebVTT header and no speaker among the first ${PREP_LIMITS.autoLines} lines: check the file (a transcript of Teams, Zoom or Webex as .vtt or text); only own minutes without speakers or timestamps take --format notes`,
      );
    }
  }
  return { format: 'text', read };
}

/** Prepares one transcript (see the module comment); a refusal is thrown as a {@link Refusal}. */
export function prepare(input: PrepInput): PrepOutcome {
  const roles = input.roles ?? NO_ROLES;
  if (input.text.trim() === '') throw new Refusal('empty', 'the file holds no text');
  const { format, read } = unitsOf(input.text, input.format, roles, input.notesFolder === true);
  if (read.count > PREP_LIMITS.units) {
    throw new Refusal(
      'too-large',
      `${read.count} cues or lines; a transcript holds at most ${PREP_LIMITS.units}`,
      { cues: read.count },
    );
  }
  const classified = classify(read.units, roles);
  const warnings: PrepWarning[] = [];
  if (format !== 'notes' && (classified.unmapped.length > 0 || classified.roleless.length > 0)) {
    // a label in a strong position is read at any length; the role file takes 200 characters
    const long = classified.unmapped.filter((l) => [...l].length > MAX_LABEL_CHARS).length;
    if (long > 0) {
      throw new Refusal(
        'label-too-long',
        `${long} speaker label(s) longer than ${MAX_LABEL_CHARS} characters, more than transcripts/roles.yaml takes: shorten each in the transcript (every time it occurs, the same way), then run prep again`,
        { long },
      );
    }
    return { kind: 'unmapped', labels: classified.unmapped, roleless: classified.roleless };
  }
  // notes have no speakers: the role file's names and literals still apply
  const units =
    format === 'notes' ? classified.units.map((u) => ({ ...u, speaker: null })) : classified.units;
  const turns = buildTurns(units);
  if (turns.length === 0 && format === 'vtt' && read.count === 0) {
    throw new Refusal(
      'empty',
      'the file starts with WEBVTT but holds no cue (no line `<start> --> <end>`): download the transcript as .vtt again; own minutes must not start with WEBVTT',
    );
  }
  if (turns.length === 0) throw new Refusal('empty', 'the file holds no text');
  const { terms, warnings: termWarnings } = buildTerms(roles, turns.map((t) => t.text).join('\n'));
  const masker = new Masker(terms);
  const omitEntries = roles.omit.get(input.sourceId) ?? [];
  const { segments, segmentation } = segmentTurns(
    turns,
    (t) => masker.mask(t),
    new Set(omitEntries.map((o) => o.id)),
    { key: input.key },
  );
  if (segments.length > PREP_LIMITS.segments) {
    throw new Refusal(
      'too-large',
      `${segments.length} segments; a transcript holds at most ${PREP_LIMITS.segments}`,
      { segments: segments.length },
    );
  }

  if (roles.speakers.length + roles.names.length === 0) warnings.push({ code: 'no-names-listed' });
  // Teams' system lines („… hat die Transkription gestartet“) and the header before them
  const dropped = (read.dropped ?? 0) + classified.dropped;
  if (dropped > 0) warnings.push({ code: 'system-lines', count: dropped });
  warnings.push(...termWarnings);
  const masked = noCounts();
  const byEntry = new Map<string, number>();
  for (const s of segments) {
    for (const k of MASK_KINDS) masked[k] += s.masked[k];
    for (const [e, n] of s.entries) byEntry.set(e, (byEntry.get(e) ?? 0) + n);
  }
  for (const [entry, n] of byEntry) {
    if (n > PREP_LIMITS.heavy) warnings.push({ code: 'mask-heavy', entry, count: n });
  }
  const ids = new Set(segments.map((s) => s.id));
  for (const o of omitEntries)
    if (!ids.has(o.id)) warnings.push({ code: 'omit-unknown', entry: o.entry });
  for (const s of segments) if (s.hard) warnings.push({ code: 'hard-split', segment: s.id });

  const roleNames: string[] = [];
  const tokens: string[] = [];
  for (const s of segments) {
    if (!roleNames.includes(s.role)) roleNames.push(s.role);
    for (const t of s.tokens) if (!tokens.includes(t)) tokens.push(t);
  }
  return {
    kind: 'prepared',
    prepared: {
      sourceId: input.sourceId,
      inputHmac: input.inputHmac,
      inputFormat: format,
      date: input.date,
      segmentation,
      segments,
      roles: roleNames,
      tokens,
      counts: {
        cues: read.count,
        turns: turns.length,
        omitted: segments.filter((s) => s.omitted).length,
        speakers: {
          mapped: classified.mapped,
          unmapped: 0,
          notSpeakers: classified.notSpeakers,
        },
        masked,
      },
      warnings,
    },
  };
}

/** `27.10.2026` of `2026-10-27`. */
const germanDate = (date: string): string => date.split('-').reverse().join('.');

/** Text of a segment as Markdown: no line can open a block, no `<` a tag or comment. */
export function markdownText(text: string): string {
  return text
    .replace(/[\\<]/gu, (c) => `\\${c}`)
    .replace(/^(?:#|>|[-*+](?= |$)|\d+[.)](?= |$)|```|~~~|[=-]+$|\|)/u, (c) => `\\${c}`);
}

/** The prepared transcript for the consultant's look and the agent (German). */
export function renderTranscriptMd(p: Prepared): string {
  const n = p.segments.length;
  const count = n === 1 ? '1 Abschnitt' : `${n} Abschnitte`;
  const line = [
    `Rollen: ${p.roles.map(markdownText).join(', ')}`,
    ...(p.date === null ? [] : [`Gespräch vom ${germanDate(p.date)}`]),
    ...(p.counts.omitted === 0
      ? []
      : [
          p.counts.omitted === 1
            ? '1 Abschnitt ausgelassen'
            : `${p.counts.omitted} Abschnitte ausgelassen`,
        ]),
    'Ersetzt sind die Namen aus der Rollenzuordnung und erkannte E-Mail-Adressen, Telefonnummern, IBANs, Adressen und lange Nummern.',
  ].join(' · ');
  const out = [
    `<!-- ${TRANSCRIPT_FORMAT} · ${p.sourceId} · ${count} -->`,
    `# Vorbereitetes Transkript ${p.sourceId}`,
    '',
    line,
  ];
  for (const s of p.segments) {
    out.push(
      '',
      `## ${[s.id, markdownText(s.role), ...(s.start === null ? [] : [s.start])].join(' · ')}`,
      '',
      markdownText(s.text),
    );
  }
  return `${out.join('\n')}\n`;
}

/** The prepared transcript for the checks (`analyzr-transcript/1`). */
export function renderTranscriptJson(p: Prepared): string {
  return `${JSON.stringify(
    {
      format: TRANSCRIPT_FORMAT,
      sourceId: p.sourceId,
      inputHmac: p.inputHmac,
      prepVersion: TRANSCRIPT_PREP_VERSION,
      date: p.date,
      inputFormat: p.inputFormat,
      segmentation: p.segmentation,
      roles: p.roles,
      tokens: p.tokens,
      segments: p.segments.map((s) => ({
        id: s.id,
        role: s.role,
        start: s.start,
        text: s.text,
        ...(s.omitted ? { omitted: true } : {}),
      })),
    },
    null,
    2,
  )}\n`;
}

/** The counts of a preparation (`analyzr-transcript-prep/1`): no text, no name. */
export function renderPrepJson(p: Prepared): string {
  return `${JSON.stringify(
    {
      format: PREP_FORMAT,
      sourceId: p.sourceId,
      prepVersion: TRANSCRIPT_PREP_VERSION,
      inputFormat: p.inputFormat,
      cues: p.counts.cues,
      turns: p.counts.turns,
      segments: p.segments.length,
      omitted: p.counts.omitted,
      speakers: p.counts.speakers,
      masked: p.counts.masked,
      warnings: p.warnings,
    },
    null,
    2,
  )}\n`;
}

/** `[Lagerleitung]`-like tokens of the masking (`[Person]`, `[E-Mail]`, … and the roles'). */
export const FIXED_TOKENS: readonly string[] = Object.values(TOKENS);
