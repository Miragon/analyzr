/**
 * Plain-text transcripts and own notes (M6 S6 §3.2), read into units: a unit is a line, a
 * speaker's position with its label, or a paragraph of notes. Which label is a speaker is not
 * decided here but by `transcripts/roles.yaml` (`speakers.ts`); this module finds the positions.
 *
 * The line shapes, as the tools document them (all to verify with the owner's samples,
 * decision 31 (4)):
 *
 * - `Name: text` (Google Meet's transcript document, many tools' plain export);
 * - `[hh:mm:ss] Name: text`, `hh:mm:ss Name: text`, `Name (hh:mm:ss): text`;
 * - a speaker line, the label on a line of its own and the text on the lines after it:
 *   `[Name] 10:02:15` (Zoom's „Transkript speichern“), `Name   0:03` (Teams' Word export saved as
 *   text, Webex' text download), `Name:` alone, and a bare `Name` (Google Meet, if it writes
 *   one; a bare line counts as a candidate only when it recurs, looks like a name and has text
 *   after it);
 * - a time alone on a line (`00:05:00`, Google Meet's marks every few minutes): no text, the
 *   start of the next unit.
 *
 * A new shape is one more entry of {@link LINE_SHAPES} that matches no line an existing shape
 * reads, so a sample added later moves no segment of the other formats.
 */
import { cleanLabel, isLabelShaped, writtenTime } from './labels.ts';

/** How a unit's label was found. */
export type Via = 'voice' | 'id' | 'prefix' | 'line' | 'bare';

/** One cue, voice span, line or paragraph, in file order. */
export interface Unit {
  /** A label in a speaker's position, as written (NFC, whitespace collapsed), or `null`. */
  label: string | null;
  via: Via | null;
  /** The text without the label (empty for a speaker line). */
  text: string;
  /** The text when the label is no speaker: the line without its time (a voice span: its text). */
  asText: string;
  /** `hh:mm:ss` (WebVTT), the time as written (text), or `null`. */
  start: string | null;
  /** Bare speaker lines: the next line holds text. */
  followed?: boolean;
  /** A unit that is a turn of its own (a paragraph of notes). */
  own?: boolean;
  /** The number of the non-empty line it starts on (text and notes; WebVTT: its cue's). */
  line?: number;
}

const TIME = String.raw`\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?`;

/** A time at a line's start (`[00:00:03] `, `00:00:03 `). */
const LEADING_TIME = new RegExp(String.raw`^\[?${TIME}\]?\s+`, 'u');

/** A line's whitespace collapsed and trimmed. */
const cleanLine = (line: string): string => line.replace(/\s+/gu, ' ').trim();

interface Shape {
  name: string;
  pattern: RegExp;
  /** The unit of a match, or `null` when its label is no label. */
  unit: (m: RegExpExecArray, line: string, pending: string | null) => Unit | null;
}

/** A `Name: text` unit; as text (no speaker) it is the line without a leading time. */
const prefixUnit = (
  label: string,
  rest: string,
  time: string | undefined,
  pending: string | null,
  line: string,
): Unit | null =>
  isLabelShaped(label)
    ? {
        label: cleanLabel(label),
        via: 'prefix',
        text: rest.trim(),
        asText: line.replace(LEADING_TIME, ''),
        start: time === undefined ? pending : writtenTime(time),
      }
    : null;

const lineUnit = (
  label: string,
  line: string,
  time: string | undefined,
  pending: string | null,
): Unit | null =>
  isLabelShaped(label)
    ? {
        label: cleanLabel(label),
        via: 'line',
        text: '',
        asText: line,
        start: time === undefined ? pending : writtenTime(time),
      }
    : null;

/** The line shapes in the order they are tried; the first whose label is a label wins. */
export const LINE_SHAPES: readonly Shape[] = [
  {
    // [Erika Mustermann] 10:02:15 (Zoom, „Transkript speichern“)
    name: 'zoom-speaker-line',
    pattern: new RegExp(String.raw`^\[([^[\]]+)\]\s+(${TIME})$`, 'u'),
    unit: (m, line, pending) => lineUnit(m[1] ?? '', line, m[2], pending),
  },
  {
    // [00:00:03] Erika Mustermann: Guten Morgen.
    name: 'bracket-time-prefix',
    pattern: new RegExp(String.raw`^\[(${TIME})\]\s*([^:]+?):\s+(.*)$`, 'u'),
    unit: (m, line, pending) => prefixUnit(m[2] ?? '', m[3] ?? '', m[1], pending, line),
  },
  {
    // 00:00:03 Erika Mustermann: Guten Morgen.
    name: 'time-prefix',
    pattern: new RegExp(String.raw`^(${TIME})\s+([^:]+?):\s+(.*)$`, 'u'),
    unit: (m, line, pending) => prefixUnit(m[2] ?? '', m[3] ?? '', m[1], pending, line),
  },
  {
    // Erika Mustermann (00:00:03): Guten Morgen.
    name: 'paren-time-prefix',
    pattern: new RegExp(String.raw`^([^:()]+?)\s*\((${TIME})\):\s*(.*)$`, 'u'),
    unit: (m, line, pending) => prefixUnit(m[1] ?? '', m[3] ?? '', m[2], pending, line),
  },
  {
    // Erika Mustermann: Guten Morgen.
    name: 'prefix',
    pattern: /^([^:]+?):\s+(.*)$/u,
    unit: (m, line, pending) => prefixUnit(m[1] ?? '', m[2] ?? '', undefined, pending, line),
  },
  {
    // Erika Mustermann:   (the text on the next lines)
    name: 'label-line',
    pattern: /^([^:]+?):$/u,
    unit: (m, line, pending) => lineUnit(m[1] ?? '', line, undefined, pending),
  },
  {
    // Erika Mustermann   0:03 (Teams' Word export as text, Webex' text download)
    name: 'timed-speaker-line',
    pattern: new RegExp(String.raw`^(.+?)\s+\(?(${TIME})\)?$`, 'u'),
    unit: (m, line, pending) => lineUnit(m[1] ?? '', line, m[2], pending),
  },
];

/** A time alone on a line: the start of the next unit. */
const TIME_LINE = new RegExp(String.raw`^\[?(${TIME})\]?$`, 'u');

/**
 * The unit of one non-empty line that is no time line: in the first of `shapes` whose label is
 * a label, else plain text. Shared with the WebVTT reader for a cue's `Name: text` lines
 * ({@link PREFIX_SHAPES}).
 */
export function lineUnitOf(line: string, pending: string | null, shapes = LINE_SHAPES): Unit {
  for (const shape of shapes) {
    const m = shape.pattern.exec(line);
    if (m === null) continue;
    const unit = shape.unit(m, line, pending);
    if (unit !== null) return unit;
  }
  return { label: null, via: null, text: line, asText: line, start: pending };
}

/** The `Name: text` shape alone (a WebVTT cue's first line, Zoom's way). */
export const PREFIX_SHAPES: readonly Shape[] = LINE_SHAPES.filter((s) => s.name === 'prefix');

export interface ReadUnits {
  units: Unit[];
  /** Cues (WebVTT), non-empty lines (text) or paragraphs (notes). */
  count: number;
}

/** The units of a plain-text transcript (see the module comment). */
export function parseText(text: string): ReadUnits {
  const lines = text.split('\n').map(cleanLine);
  const units: Unit[] = [];
  let pending: string | null = null;
  let count = 0;
  lines.forEach((line, i) => {
    if (line === '') return;
    count++;
    const time = TIME_LINE.exec(line);
    if (time !== null) {
      pending = writtenTime(time[1] ?? '');
      return;
    }
    let unit = lineUnitOf(line, pending);
    if (unit.via === null && isLabelShaped(line)) {
      unit = {
        label: cleanLabel(line),
        via: 'bare',
        text: '',
        asText: line,
        start: pending,
        followed: (lines[i + 1] ?? '') !== '',
      };
    }
    units.push({ ...unit, line: count });
    pending = null;
  });
  return { units, count };
}

/** The units of own notes: every paragraph (lines up to a blank line) a turn of its own. */
export function parseNotes(text: string): ReadUnits {
  const units: Unit[] = [];
  for (const paragraph of text.split(/\n[ \t]*\n/u)) {
    const t = cleanLine(paragraph);
    if (t !== '') {
      units.push({
        label: null,
        via: null,
        text: t,
        asText: t,
        start: null,
        own: true,
        line: units.length + 1,
      });
    }
  }
  return { units, count: units.length };
}
