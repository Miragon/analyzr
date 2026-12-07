/**
 * Preparing one transcript (M6 S6 §3.2–§3.6), the pure part of `transcript-prep.mjs prep`: the
 * decoded text and the role file in, the prepared transcript out — segments `T1…Tn` with roles
 * instead of speakers and the names and patterns masked — or what stops it (unmapped speakers,
 * a refusal). The renderers write `transcript.md` (for the consultant's look and the agent),
 * `transcript.json` (for the checks of step 4) and `prep.json` (counts only). No I/O, no clock,
 * no environment: the same input gives the same bytes.
 */
import { TRANSCRIPT_PREP_VERSION } from '../version.ts';

import {
  isNameShaped,
  isPlace,
  labelKey,
  lower,
  MAX_LABEL_CHARS,
  namePortion,
  PARTICLES,
} from './labels.ts';
import { PREP_FORMAT, TRANSCRIPT_FORMAT } from './format.ts';
import { buildTerms, namedCheck } from './names.ts';
import { Refusal } from './refusal.ts';
import { Masker, MASK_KINDS, TOKENS, type MaskKind } from './mask.ts';
import type { Roles } from './roles.ts';
import { NO_ROLES } from './roles.ts';
import { buildTurns, noCounts, segmentTurns, type Segment } from './segments.ts';
import { classify, occurrencesOf } from './speakers.ts';
import { parseNotes, parseText, type ReadUnits, type Unit } from './text.ts';
import { isVtt, parseVtt } from './vtt.ts';

export { PREP_FORMAT, TRANSCRIPT_FORMAT };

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
 * Words before a colon in notes that name no speaker however often they recur: questions and
 * answers, minutes, agendas („Frage:“, „Ergebnis:“, „Q:“); single letters count as well.
 */
const NOTE_WORDS: ReadonlySet<string> = new Set([
  'frage',
  'antwort',
  'thema',
  'ergebnis',
  'offen',
  'ziel',
  'hinweis',
  'wichtig',
  'notiz',
  'todo',
  'to-do',
  'beschluss',
  'status',
  'fazit',
  'beginn',
  'ende',
  'agenda',
  'protokoll',
  'aufgabe',
  'problem',
  'lösung',
  'idee',
  'nächste',
  'question',
  'answer',
  'topic',
  'result',
  'note',
  'notes',
  'action',
  'decision',
  'open',
]);

/**
 * Words before a colon in topic notes, never a speaker's name: states, comparisons, steps
 * („Ist:“/„Soll:“, „Vorteil:“/„Nachteil:“, „Heute:“/„Zukunft:“, „Pro:“/„Contra:“,
 * „Problem:“/„Lösung:“, „Status:“/„Maßnahme:“). A closed list: another word that recurs like a
 * speaker's name in a dialogue's shape is read as one ({@link dialogue}), and `notSpeakers` lets
 * it pass. A word of a listed name is a speaker's even so.
 */
const TOPIC_WORDS: ReadonlySet<string> = new Set([
  'ist',
  'soll',
  'ist-zustand',
  'soll-zustand',
  'ist-prozess',
  'soll-prozess',
  'vorteil',
  'vorteile',
  'nachteil',
  'nachteile',
  'heute',
  'zukunft',
  'künftig',
  'bisher',
  'vorher',
  'nachher',
  'alt',
  'neu',
  'prozess',
  'prozessschritt',
  'schritt',
  'ablauf',
  'verantwortlich',
  'verantwortung',
  'zuständig',
  'pro',
  'contra',
  'kontra',
  'maßnahme',
  'maßnahmen',
  'beispiel',
  'ursache',
  'wirkung',
  'risiko',
  'risiken',
  'chance',
  'chancen',
  'stärken',
  'schwächen',
  'kunde',
  'kunden',
  'lieferant',
  'lieferanten',
  'dienstleister',
  'kosten',
  'nutzen',
  'aufwand',
  'dauer',
  'menge',
  'zeitpunkt',
  'termin',
  'frist',
  'einlagerung',
  'auslagerung',
  'eingang',
  'ausgang',
  'input',
  'output',
  'anforderung',
  'anforderungen',
  'annahme',
  'abgrenzung',
  'empfehlung',
  'bewertung',
  'kommentar',
  'anmerkung',
  'quelle',
  'system',
  'rolle',
  'pros',
  'cons',
  'before',
  'after',
  'current',
  'target',
]);

/** What shows a transcript in own notes: its kind, how many lines, the first one's number (1…). */
export interface NotesHit {
  kind: 'timings' | 'speaker-position' | 'speaker-lines' | 'labels';
  count: number;
  line: number;
}

/** A time alone on a line (`7:30`, `[00:05:00]`). */
const TIME_ONLY = /^\[?\d{1,2}(?::\d{2}){1,2}\]?$/u;

/**
 * What shows that text read as own notes holds a transcript, or `null`: a cue timing line
 * (`0:0:3.42 --> …`), a label in a strong position (`[00:00:03] Name:`, `Name (00:00:03):`,
 * `[Name] 10:02:15`, the line after a cue timing), two speaker lines of Teams' Word export
 * (`Name   0:03`, or the time on the next line) where they start a block (the file's start or
 * after a blank line) and text follows them that is no further time or speaker line (so an
 * agenda, „Begrüßung 9:00“ line by line, and a timeline, a time before each step, are notes),
 * or two labels or more that each stand in a speaker's position twice and look like a speaker
 * ({@link speakerLike}; a single word beside a speaker's label, or any when the labels read as a
 * dialogue, {@link dialogue}: „Erika:“, „Max:“, „Jonas:“ of no role file); never by a
 * `notSpeakers` label. Notes have no speakers, so a transcript read as notes would keep every
 * speaker's label.
 */
function transcriptInNotes(text: string, roles: Roles): NotesHit | null {
  const read = parseText(text);
  const units = read.units;
  if ((read.timings ?? 0) > 0) {
    return { kind: 'timings', count: read.timings ?? 0, line: lineOf(text, 0, '-->') };
  }
  const notSpeakers = new Set(roles.notSpeakers.map((n) => n.key));
  const occurrences = occurrencesOf(units);
  const speakerKind = speakerLike(roles);
  /** The kind of each label as written, once (a file may repeat a few labels many times). */
  const kinds = new Map<string, ReturnType<typeof speakerKind>>();
  const like = (label: string) => {
    let kind = kinds.get(label);
    if (kind === undefined) {
      kind = speakerKind(label);
      kinds.set(label, kind);
    }
    return kind;
  };
  let strong: NotesHit | null = null;
  const speakerLines: number[] = [];
  /** The labels in a speaker's position, in order: key, line, kind (recurring only). */
  const labelled: { key: string; line: number; kind: 'anchor' | 'single' | null }[] = [];
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    if (u === undefined || u.label === null) continue;
    const key = labelKey(u.label);
    if (notSpeakers.has(key)) continue;
    const line = u.line ?? 0;
    if (u.strong === true || u.via === 'id') {
      strong ??= { kind: 'speaker-position', count: 0, line };
      strong.count++;
    }
    if (teamsBlock(units, i)) speakerLines.push(line);
    const counts = u.via === 'bare' ? occurrences.bare : occurrences.other;
    labelled.push({ key, line, kind: (counts.get(key) ?? 0) >= 2 ? like(u.label) : null });
  }
  // a single word counts once it stands next to a speaker's label („Otto:“ after „Erika
  // Mustermann:“) or the labels read as a dialogue („Erika:“, „Max:“, „Jonas:“), never among
  // topics alone („Ist:“, „Soll:“)
  const talk = dialogue(labelled);
  const recurring = new Set<string>();
  labelled.forEach((l, i) => {
    if (l.kind === null || recurring.has(l.key)) return;
    if (
      talk ||
      l.kind === 'anchor' ||
      labelled[i - 1]?.kind === 'anchor' ||
      labelled[i + 1]?.kind === 'anchor'
    ) {
      recurring.add(l.key);
    }
  });
  const counted = labelled.filter((l) => recurring.has(l.key));
  const hit: NotesHit | null =
    strong ??
    (speakerLines.length >= 2
      ? { kind: 'speaker-lines', count: speakerLines.length, line: speakerLines[0] ?? 0 }
      : recurring.size >= 2
        ? { kind: 'labels', count: counted.length, line: counted[0]?.line ?? 0 }
        : null);
  return hit === null ? null : { ...hit, line: lineOf(text, hit.line) };
}

/** Lines a block of {@link dialogue} spans, the labelled lines in it, the uses of a label. */
const DIALOGUE_BLOCK = 10;
const DIALOGUE_LABELLED = 6;
const DIALOGUE_USES = 5;

/**
 * Whether the labels of own notes that look like a speaker's (`labelled`, in order, by line)
 * read as a dialogue, so a single word counts as a speaker's name („Erika:“, „Max:“): a label
 * repeated on the next labelled line (a turn split in two), three labels or more that each recur
 * and take turns, or a block of {@link DIALOGUE_BLOCK} lines that are mostly labelled (at least
 * {@link DIALOGUE_LABELLED}) by two labels or more used {@link DIALOGUE_USES} times or more each.
 * Topic notes of words of {@link TOPIC_WORDS} or {@link NOTE_WORDS} never count; other topics
 * that recur so are read as a dialogue (refused; `notSpeakers` lets them pass). Linear.
 */
function dialogue(
  labelled: readonly { key: string; line: number; kind: 'anchor' | 'single' | null }[],
): boolean {
  /** A label that may be a speaker's: a topic's word never is ({@link TOPIC_WORDS}). */
  const speaks = (l: (typeof labelled)[0]) =>
    l.kind === 'anchor' || (l.kind === 'single' && !TOPIC_WORDS.has(l.key));
  // a split turn: the same label on two labelled lines in a row
  for (let i = 1; i < labelled.length; i++) {
    const a = labelled[i - 1];
    const b = labelled[i];
    if (a !== undefined && b !== undefined && a.key === b.key && speaks(b)) return true;
  }
  const speaking = labelled.filter(speaks);
  const uses = new Map<string, number>();
  for (const l of speaking) uses.set(l.key, (uses.get(l.key) ?? 0) + 1);
  // three labels or more taking turns
  let turns = 0;
  for (let i = 1; i < speaking.length; i++) if (speaking[i]?.key !== speaking[i - 1]?.key) turns++;
  if (uses.size >= 3 && turns >= uses.size + 1) return true;
  // a block of lines mostly labelled by labels used often
  const often = speaking.filter((l) => (uses.get(l.key) ?? 0) >= DIALOGUE_USES);
  let from = 0;
  const inBlock = new Map<string, number>();
  for (let to = 0; to < often.length; to++) {
    const l = often[to] as (typeof often)[0];
    inBlock.set(l.key, (inBlock.get(l.key) ?? 0) + 1);
    while (l.line - (often[from] as (typeof often)[0]).line >= DIALOGUE_BLOCK) {
      const k = (often[from] as (typeof often)[0]).key;
      const n = (inBlock.get(k) ?? 0) - 1;
      if (n === 0) inBlock.delete(k);
      else inBlock.set(k, n);
      from++;
    }
    if (to - from + 1 >= DIALOGUE_LABELLED && inBlock.size >= 2) return true;
  }
  return false;
}

/**
 * How a recurring label in own notes looks: `anchor`, a speaker's label on its own (a listed
 * speaker, a word of a listed name, „Erika:“ for a listed „Erika Mustermann“, or a name of two
 * words or more, „Max Beispiel:“, without a word of {@link NOTE_WORDS}); `single`, a word that
 * may be a first name and counts next to an anchor („Otto:“ after „Erika Mustermann:“) or in a
 * dialogue ({@link dialogue}); else `null`: a single letter („F:“, „A:“), a note word („Frage:“,
 * „Ergebnis:“), a company's function or place (`labels.ts` `PLACE_WORDS`: „Wareneingang:“,
 * „Lager:“), a word in lower case, in capitals or with a digit. So topic notes of single words („Ist:“/„Soll:“,
 * „Vorteil:“/„Nachteil:“, „Einlagerung:“, „Ist-Zustand:“) are notes, and a transcript of first
 * names alone is one when one of them is listed or they read as a dialogue.
 */
function speakerLike(roles: Roles): (label: string) => 'anchor' | 'single' | null {
  const speakers = new Set(roles.speakers.map((s) => s.key));
  const named = namedCheck(roles);
  return (label) => {
    const key = labelKey(label);
    if (speakers.has(key)) return 'anchor';
    if (!isNameShaped(label)) return null;
    const words = namePortion(label)
      .split(/[\s,]+/u)
      .filter((w) => w !== '' && !PARTICLES.includes(lower(w)));
    if (words.some((w) => NOTE_WORDS.has(lower(w)))) return null;
    if (words.length >= 2) return 'anchor';
    const word = words[0] ?? '';
    if ([...word].length <= 1 || isPlace(word)) return null;
    if (!/^\p{Lu}[\p{Ll}\p{M}]*(?:[-'’`´]\p{Lu}?[\p{Ll}\p{M}]+)*$/u.test(word)) return null;
    return named(word) ? 'anchor' : 'single';
  };
}

/**
 * Whether `units[i]` is a speaker line in the shape of Teams' Word export: `Name   0:03` (or
 * `Name` with its time on the next line) starting a block, the next line (after the time) text
 * that is no further speaker line and no time.
 */
function teamsBlock(units: readonly Unit[], i: number): boolean {
  const u = units[i];
  if (u === undefined || u.block !== true || u.followed !== true) return false;
  const gap = u.shape === 'timed-speaker-line' ? 1 : u.shape === 'bare-time' ? 2 : 0;
  if (gap === 0) return false;
  const next = units[i + 1];
  if (next === undefined || next.line !== (u.line ?? 0) + gap || next.block === true) return false;
  if (next.shape === 'timed-speaker-line' || next.shape === 'bare-time') return false;
  return !TIME_ONLY.test(next.asText.trim());
}

/**
 * The file's line number (1…) of its `nonEmpty`-th non-empty line (`text.ts` counts those), or of
 * the first line holding `holding`.
 */
function lineOf(text: string, nonEmpty: number, holding?: string): number {
  let n = 0;
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (line.trim() === '') continue;
    n++;
    if (holding === undefined ? n === nonEmpty : line.includes(holding)) return i + 1;
  }
  return 0;
}

/** The refusal's words for each kind of {@link NotesHit}. */
const NOTES_HITS: Record<NotesHit['kind'], string> = {
  timings: 'cue timing line(s) („0:0:3.420 --> …“)',
  'speaker-position': 'speaker label(s) where only a speaker stands (before or after a timestamp)',
  'speaker-lines':
    'speaker line(s) as Teams writes them (a line ending in a time, „… 0:03“, with text below it)',
  labels: 'line(s) whose word(s) before a colon recur like a speaker’s name („…: text“)',
};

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
    const hit = transcriptInNotes(text, roles);
    if (hit !== null) {
      throw new Refusal(
        'speakers-in-notes',
        `read as own notes, the file looks like a transcript: ${hit.count} ${NOTES_HITS[hit.kind]}, the first in line ${hit.line}. A transcript is prepared as one (outside transcripts/notes/, without --format notes) so its speakers get roles; if these are notes, list the words before the colon, or the text before the time, under notSpeakers in transcripts/roles.yaml`,
        { hit: hit.kind, count: hit.count, line: hit.line },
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
  const masker = new Masker(terms, { plainStrong: true });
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
  // lines that look like a speaker's but are read as text (`speakers.ts`)
  if (format !== 'notes' && classified.asText > 0) {
    warnings.push({ code: 'speaker-lines-as-text', count: classified.asText });
  }
  warnings.push(...termWarnings);
  // a name written without its diacritics kept as an ordinary word or in a noun position („Der
  // Schutz“ for a listed „Schütz“): its entry is worth a look (round 10, R9-PREP-PLAIN-REGRESSION)
  for (const entry of masker.plainKept()) {
    if (!termWarnings.some((w) => w.code === 'part-common' && w.entry === entry)) {
      warnings.push({ code: 'part-common', entry });
    }
  }
  // a name written without its diacritics replaced where it may be an ordinary word („Ohne
  // [Lager] geht da nichts“ for a listed „Schütz“): its entry is named, never the word, and
  // `plain: false` on it keeps such words (round 11, R10-PREP-PLAIN-OVERMASK-SILENT)
  for (const entry of masker.plainMasked()) warnings.push({ code: 'plain-masked', entry });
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
