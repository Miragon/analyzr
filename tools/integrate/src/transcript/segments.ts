/**
 * Turns and segments `T1…Tn` (M6 S6 §3.5). A turn is a run of units with the same speaker (a
 * paragraph of notes is a turn of its own). A turn over 1,500 characters is split **on its raw
 * text only**: at the last sentence end (`.`, `!`, `?`, `…`, a closing quote or bracket, then a
 * space) within 1,500 characters, else at the last space, else hard (`hard-split`). Masks never
 * move a boundary, so **segment ids depend only on the raw bytes and on which labels the role
 * file lists under `speakers`**: a name, a mask literal or an omitted segment added later rewrites
 * texts, never ids. Masking runs on the whole turn; a replaced span that crosses a boundary goes
 * whole into the piece it starts in. A piece keeps the start time of the unit it begins in.
 * `segmentation` (HMAC-SHA256 under the workspace's key, `key.ts`, over every segment's id, turn,
 * raw offsets and raw text) pins the boundaries for a re-run; keyed, so it is no function of the
 * masked spans that anyone without the key could test guesses against. Pure, apart from hashing.
 */
import { createHmac } from 'node:crypto';

import { replaced, TOKENS, type MaskKind, type Span } from './mask.ts';
import type { Speaker } from './roles.ts';
import type { Resolved } from './speakers.ts';

/** Most characters of a segment's raw text. */
export const MAX_SEGMENT_CHARS = 1500;
/** The role of text before the first speaker. */
export const NO_SPEAKER = 'Ohne Sprecherangabe';
/** The role of a paragraph of own notes. */
export const NOTES_ROLE = 'Gesprächsnotiz';

export interface Turn {
  /** The speaker (the role file's entry), `null` for text before any speaker and for notes. */
  speaker: Speaker | null;
  role: string;
  /** The raw text: the units' texts, whitespace collapsed, joined by spaces. */
  text: string;
  /** Where each unit's text starts in {@link text}, with the unit's start time. */
  marks: { offset: number; start: string | null }[];
}

/** The turns of resolved units (see the module comment); turns without text are left out. */
export function buildTurns(units: readonly Resolved[]): Turn[] {
  const turns: Turn[] = [];
  let current: Turn | null = null;
  const open = (speaker: Speaker | null, role: string): Turn => {
    const t: Turn = { speaker, role, text: '', marks: [] };
    turns.push(t);
    return t;
  };
  const add = (turn: Turn, u: Resolved) => {
    const t = u.text.replace(/\s+/gu, ' ').trim();
    const offset = turn.text === '' ? 0 : turn.text.length + (t === '' ? 0 : 1);
    turn.marks.push({ offset, start: u.start });
    if (t !== '') turn.text = turn.text === '' ? t : `${turn.text} ${t}`;
  };
  for (const u of units) {
    if (u.own) {
      add(open(null, NOTES_ROLE), u);
      current = null;
    } else if (u.speaker !== null) {
      if (current?.speaker !== u.speaker) current = open(u.speaker, u.speaker.role ?? NO_SPEAKER);
      add(current, u);
    } else {
      current ??= open(null, NO_SPEAKER);
      add(current, u);
    }
  }
  return turns.filter((t) => t.text !== '');
}

/** A piece of a turn: raw offsets (`to` exclusive), and whether it was cut hard. */
export interface Piece {
  from: number;
  to: number;
  hard: boolean;
}

const SENTENCE_END = /[.!?…]["“”„»«'’)\]]*(?= )/gu;

/** The pieces of a turn's raw text (see the module comment). */
export function splitTurn(text: string, max = MAX_SEGMENT_CHARS): Piece[] {
  const out: Piece[] = [];
  let from = 0;
  while (from < text.length) {
    if (text.length - from <= max) {
      out.push({ from, to: text.length, hard: false });
      break;
    }
    // one character more, so a sentence end right at the limit sees its space
    const window = text.slice(from, from + max + 1);
    let cut = -1;
    for (const m of window.matchAll(SENTENCE_END)) {
      const end = m.index + m[0].length;
      if (end <= max) cut = end;
    }
    let hard = false;
    if (cut <= 0) cut = window.lastIndexOf(' ');
    if (cut <= 0) {
      cut = max;
      hard = true;
      // never between the two halves of a surrogate pair
      const code = text.charCodeAt(from + cut);
      if (code >= 0xdc00 && code <= 0xdfff) cut--;
    }
    out.push({ from, to: from + cut, hard });
    from += cut;
    while (text.charAt(from) === ' ') from++;
  }
  return out;
}

export interface Segment {
  /** `T1`, `T2`, … in file order. */
  id: string;
  role: string;
  start: string | null;
  /** The masked text (or „[ausgelassen]“). */
  text: string;
  omitted: boolean;
  /** Replacements by kind in this segment (none for an omitted one). */
  masked: Record<MaskKind, number>;
  /** Replacements by the role file's entry (`mask-heavy`). */
  entries: Map<string, number>;
  /** The tokens in {@link text}, each once, in order. */
  tokens: string[];
  /** Cut hard (no sentence end or space within 1,500 characters). */
  hard: boolean;
}

export const noCounts = (): Record<MaskKind, number> => ({
  names: 0,
  titles: 0,
  email: 0,
  phone: 0,
  iban: 0,
  number: 0,
  address: 0,
  literal: 0,
});

export interface Segmented {
  segments: Segment[];
  /** HMAC-SHA256 over the boundaries and raw texts (see the module comment). */
  segmentation: string;
}

/**
 * The segments of the turns: split (pieces of at most `max` characters, the tests' knob),
 * masked by `mask` (a turn's spans), omitted by `omit` (ids); `segmentation` under `key`.
 */
export function segmentTurns(
  turns: readonly Turn[],
  mask: (text: string) => Span[],
  omit: ReadonlySet<string>,
  options: { key: Uint8Array; max?: number },
): Segmented {
  const segments: Segment[] = [];
  const hash = createHmac('sha256', options.key);
  turns.forEach((turn, t) => {
    // (spans come ordered by position; a piece takes those that start in it)
    const spans = mask(turn.text);
    let next = 0;
    let overflow = 0;
    let mark = 0;
    let start: string | null = null;
    for (const piece of splitTurn(turn.text, options.max)) {
      const id = `T${segments.length + 1}`;
      hash.update(
        `${id}\t${t}\t${piece.from}\t${piece.to}\t${turn.text.slice(piece.from, piece.to)}\n`,
      );
      const from = Math.max(piece.from, overflow);
      const own: Span[] = [];
      while (next < spans.length && (spans[next] as Span).start < piece.to) {
        const s = spans[next++] as Span;
        if (s.start >= from) own.push(s);
        overflow = Math.max(overflow, s.end);
      }
      // the start time of the last unit that begins at or before the piece (marks are ordered)
      while (mark < turn.marks.length && (turn.marks[mark]?.offset ?? 0) <= piece.from) {
        start = turn.marks[mark]?.start ?? start;
        mark++;
      }
      const omitted = omit.has(id);
      const masked = noCounts();
      const entries = new Map<string, number>();
      const tokens = new Set<string>(omitted ? [TOKENS.omitted] : []);
      if (!omitted) {
        for (const s of own) {
          masked[s.kind]++;
          tokens.add(s.token);
          if (s.entry !== null) entries.set(s.entry, (entries.get(s.entry) ?? 0) + 1);
        }
      }
      segments.push({
        id,
        role: turn.role,
        start,
        text: omitted
          ? TOKENS.omitted
          : replaced(turn.text, own, from, piece.to).replace(/\s+/gu, ' ').trim(),
        omitted,
        masked,
        entries,
        tokens: [...tokens],
        hard: piece.hard,
      });
    }
  });
  return { segments, segmentation: hash.digest('hex') };
}
