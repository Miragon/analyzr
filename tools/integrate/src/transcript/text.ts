/**
 * Plain-text transcripts and own notes (M6 S6 §3.2), read into units: a unit is a line, a
 * speaker's position with its label, or a paragraph of notes. Which label is a speaker is not
 * decided here but by `transcripts/roles.yaml` (`speakers.ts`); this module finds the positions.
 *
 * The line shapes, as the tools document them (all to verify with the owner's samples,
 * decision 31 (4)):
 *
 * - `Name: text` (Google Meet's transcript document, many tools' plain export);
 * - `[hh:mm:ss] Name: text`, `hh:mm:ss Name: text`, `Name (hh:mm:ss): text` (the label may carry
 *   `(…)`, Teams' guest or organisation form);
 * - a speaker line, the label on a line of its own and the text on the lines after it:
 *   `[Name] 10:02:15` (Zoom's „Transkript speichern“), `Name   0:03` (Teams' Word export saved as
 *   text, Webex' text download; also with the time on a line of its own after the name), `Name:`
 *   alone, and a bare `Name` (Google Meet, if it writes one);
 * - a cue timing line `0:0:0.0 --> 0:0:3.420` (Teams' older Word export saved as text; stamps with
 *   seconds or a fraction, nothing after them but cue settings, `cues.ts`): the start of the next
 *   unit, and the line after it a speaker's position (Teams' GUID or a Webex id line before it is
 *   dropped, a Webex id names the cue's speaker; a number only when a blank line or the cue
 *   number before it by one precedes it, so a cue's text „12“ stays);
 * - a time alone on a line (`00:05:00`, Google Meet's marks every few minutes): no text, the
 *   start of the next unit;
 * - Teams' system lines („Erika Mustermann hat die Transkription gestartet“, „… beendet“) are
 *   dropped and counted (`dropped`). The lines before the first of them, when it is a „gestartet“
 *   line and they are at most {@link HEADER_UNITS}, are the header (title, date, duration, which
 *   can name people): `speakers.ts` drops them when none is a speaker.
 *
 * A label is read when it passes {@link isLooseLabel} (up to 200 characters, brackets, a phone
 * number, a degree, an e-mail address; `Name   0:03` also with a final `!`, `?` or `,`:
 * {@link isLineLabel}), so a listed label always starts its speaker's turn. A position is
 * **strong** when only a speaker stands there (a stamped line, a Zoom speaker line, a WebVTT
 * cue's first line, the line after a cue timing): there a label before a colon is read whatever
 * it looks like, of any length, and is a candidate (`speakers.ts`); a `:` inside brackets belongs
 * to the label („Erika Mustermann (Lager: Versand): …“). A spoken time at a line's start
 * (`9:15 Wareneingang: …`, no seconds) is no stamp: when its label is no speaker the line stays
 * whole, and its time is no segment's start.
 *
 * A new shape is one more entry of {@link LINE_SHAPES} that matches no line an existing shape
 * reads, so a sample added later moves no segment of the other formats.
 */
import { isCueId, isNextCueId, textTimingStart, WEBEX_ID } from './cues.ts';
import {
  cleanLabel,
  colonOutsideBrackets,
  isLabelShaped,
  isLineLabel,
  isLooseLabel,
  writtenTime,
} from './labels.ts';

/** How a unit's label was found. */
export type Via = 'voice' | 'id' | 'prefix' | 'line' | 'bare';

/** One cue, voice span, line or paragraph, in file order. */
export interface Unit {
  /** A label in a speaker's position, as written (NFC, whitespace collapsed), or `null`. */
  label: string | null;
  via: Via | null;
  /** The text without the label (empty for a speaker line). */
  text: string;
  /** The text when the label is no speaker: the line (a stamped line without its stamp; a voice span: its text). */
  asText: string;
  /** `hh:mm:ss` (WebVTT), the time as written (text), or `null`. */
  start: string | null;
  /** The start when the label is no speaker (default {@link start}): a spoken time is none. */
  asStart?: string | null;
  /** Speaker lines and bare ones (text): the next line holds text. */
  followed?: boolean;
  /** A unit that is a turn of its own (a paragraph of notes). */
  own?: boolean;
  /** The number of the non-empty line it starts on (text and notes; WebVTT: its cue's). */
  line?: number;
  /** Only a speaker stands at this position: its label is a candidate whatever it looks like. */
  strong?: boolean;
  /** The line shape its label was found in (the file's speaker shape, `speakers.ts`). */
  shape?: string;
  /** Text: a line of the header before Teams' first „… hat die Transkription gestartet“. */
  header?: boolean;
}

const TIME = String.raw`\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?`;

/** A time at a line's start (`[00:00:03] `, `00:00:03 `). */
const LEADING_TIME = new RegExp(String.raw`^\[?${TIME}\]?\s+`, 'u');
/** A time with seconds: a transcript's stamp, never a time someone says („9:15“). */
const STAMP = /^\d{1,2}:\d{2}:\d{2}/u;

/** A line's whitespace collapsed and trimmed. */
const cleanLine = (line: string): string => line.replace(/\s+/gu, ' ').trim();

interface Shape {
  name: string;
  pattern: RegExp;
  /**
   * The unit of a match, or `null` when its label is no label; `strong`: the line stands where
   * only a speaker stands (a WebVTT cue's first line, the line after a cue timing).
   */
  unit: (m: RegExpExecArray, line: string, pending: string | null, strong: boolean) => Unit | null;
}

/**
 * How a label is read: `strong` whatever it looks like (not empty), `line` on a speaker line of its
 * own before a time ({@link isLineLabel}), `weak` elsewhere ({@link isLooseLabel}).
 */
type Reading = 'strong' | 'line' | 'weak';

/** A unit of `label` found by a shape, or `null` when it is no label by `reading`. */
const labelUnit = (
  label: string,
  reading: Reading,
  fields: Omit<Unit, 'label'> & { via: 'prefix' | 'line' },
): Unit | null => {
  const read =
    reading === 'strong'
      ? cleanLabel(label) !== ''
      : reading === 'line'
        ? isLineLabel(label)
        : isLooseLabel(label);
  return read ? { label: cleanLabel(label), ...fields } : null;
};

/**
 * Where the label before a colon ends in `line` (from `from` on): the first `:` outside brackets,
 * which must be followed by a space or end the line („10:30 …“ and a URL hold none); in a line
 * whose brackets never close, its first `:` (as written: „Erika (Lager: …“). -1 for none. Linear.
 */
export function labelColon(line: string, from = 0): number {
  const at = colonOutsideBrackets(line, from);
  const ends = (i: number) => i + 1 >= line.length || /\s/u.test(line.charAt(i + 1));
  if (at >= 0) return ends(at) ? at : -1;
  const first = line.indexOf(':', from);
  return first >= 0 && ends(first) && unclosed(line, from) ? first : -1;
}

/** Whether a bracket opened in `line` (from `from` on) stays open to its end. */
function unclosed(line: string, from: number): boolean {
  let depth = 0;
  for (let i = from; i < line.length; i++) {
    const c = line[i];
    if (c === '(' || c === '[') depth++;
    else if ((c === ')' || c === ']') && depth > 0) depth--;
  }
  return depth > 0;
}

/** The label before the colon of `line` from `from` on and the text after it, or `null`. */
function splitLabel(line: string, from = 0): { label: string; text: string } | null {
  const at = labelColon(line, from);
  if (at < 0) return null;
  return { label: line.slice(from, at).trim(), text: line.slice(at + 1).trim() };
}

/** The line shapes in the order they are tried; the first whose label is a label wins. */
export const LINE_SHAPES: readonly Shape[] = [
  {
    // [Erika Mustermann] 10:02:15 (Zoom, „Transkript speichern“; a label may hold one […])
    name: 'zoom-speaker-line',
    pattern: new RegExp(String.raw`^\[((?:[^[\]]|\[[^[\]]*\])+)\]\s+(${TIME})$`, 'u'),
    unit: (m, line) => {
      const start = writtenTime(m[2] ?? '');
      return labelUnit(m[1] ?? '', 'strong', {
        via: 'line',
        text: '',
        asText: line,
        start,
        asStart: start,
        strong: true,
        shape: 'zoom-speaker-line',
      });
    },
  },
  {
    // [00:00:03] Erika Mustermann: Guten Morgen.
    name: 'bracket-time-prefix',
    pattern: new RegExp(String.raw`^\[(${TIME})\]\s*`, 'u'),
    unit: (m, line) => {
      const split = splitLabel(line, m[0].length);
      if (split === null || split.text === '') return null;
      const start = writtenTime(m[1] ?? '');
      return labelUnit(split.label, 'strong', {
        via: 'prefix',
        text: split.text,
        asText: line.replace(LEADING_TIME, ''),
        start,
        asStart: start,
        strong: true,
        shape: 'bracket-time-prefix',
      });
    },
  },
  {
    // 00:00:03 Erika Mustermann: Guten Morgen. (with seconds a stamp; „9:15 Wareneingang: …“
    // without them may be a time someone says, so the line stays whole when no speaker)
    name: 'time-prefix',
    pattern: new RegExp(String.raw`^(${TIME})\s+`, 'u'),
    unit: (m, line, pending) => {
      const split = splitLabel(line, m[0].length);
      if (split === null || split.text === '') return null;
      // „14:00 Uhr Cut-off: …“: the time's unit, no label
      if (/^uhr(?:\s|$)/iu.test(split.label)) return null;
      const time = m[1] ?? '';
      const stamped = STAMP.test(time);
      const start = writtenTime(time);
      return labelUnit(split.label, stamped ? 'strong' : 'weak', {
        via: 'prefix',
        text: split.text,
        asText: stamped ? line.replace(LEADING_TIME, '') : line,
        start,
        asStart: stamped ? start : pending,
        strong: stamped,
        shape: 'time-prefix',
      });
    },
  },
  {
    // Erika Mustermann (00:00:03): Guten Morgen.   Erika Mustermann (Extern) (00:00:03): Hallo.
    // (a colon outside brackets before the time is a `Name: text` line's: „Erika: um (10:30): …“)
    name: 'paren-time-prefix',
    pattern: new RegExp(String.raw`^(.+?)\s*\((${TIME})\):\s*(.*)$`, 'u'),
    unit: (m, line) => {
      const label = m[1] ?? '';
      if (colonOutsideBrackets(label) >= 0) return null;
      const start = writtenTime(m[2] ?? '');
      return labelUnit(label, 'strong', {
        via: 'prefix',
        text: (m[3] ?? '').trim(),
        asText: line,
        start,
        asStart: start,
        strong: true,
        shape: 'paren-time-prefix',
      });
    },
  },
  {
    // Erika Mustermann: Guten Morgen.
    name: 'prefix',
    pattern: /:/u,
    unit: (_m, line, pending, strong) => {
      const split = splitLabel(line);
      if (split === null || split.text === '') return null;
      return labelUnit(split.label, strong ? 'strong' : 'weak', {
        via: 'prefix',
        text: split.text,
        asText: line,
        start: pending,
        shape: 'prefix',
      });
    },
  },
  {
    // Erika Mustermann:   (the text on the next lines)
    name: 'label-line',
    pattern: /:$/u,
    unit: (_m, line, pending, strong) => {
      const split = splitLabel(line);
      if (split === null || split.text !== '') return null;
      return labelUnit(split.label, strong ? 'strong' : 'weak', {
        via: 'line',
        text: '',
        asText: line,
        start: pending,
        shape: 'label-line',
      });
    },
  },
  {
    // Erika Mustermann   0:03 (Teams' Word export as text, Webex' text download)
    name: 'timed-speaker-line',
    pattern: new RegExp(String.raw`^(.+?)\s+\(?(${TIME})\)?$`, 'u'),
    unit: (m, line, pending) =>
      labelUnit(m[1] ?? '', 'line', {
        via: 'line',
        text: '',
        asText: line,
        start: writtenTime(m[2] ?? ''),
        asStart: pending,
        shape: 'timed-speaker-line',
      }),
  },
];

/** A time alone on a line: the start of the next unit. */
const TIME_LINE = new RegExp(String.raw`^\[?(${TIME})\]?$`, 'u');

/**
 * The unit of one non-empty line that is no time line: in the first of `shapes` whose label is
 * a label, else plain text; `strong`, the line stands where only a speaker stands (a WebVTT cue's
 * first line, the line after a cue timing), so a label before its colon is read whatever it looks
 * like. Shared with the WebVTT reader for a cue's `Name: text` lines ({@link PREFIX_SHAPES}).
 */
export function lineUnitOf(
  line: string,
  pending: string | null,
  shapes = LINE_SHAPES,
  strong = false,
): Unit {
  for (const shape of shapes) {
    const m = shape.pattern.exec(line);
    if (m === null) continue;
    const unit = shape.unit(m, line, pending, strong);
    if (unit !== null) return unit;
  }
  return { label: null, via: null, text: line, asText: line, start: pending };
}

/** The `Name: text` shape alone (a WebVTT cue's later lines). */
export const PREFIX_SHAPES: readonly Shape[] = LINE_SHAPES.filter((s) => s.name === 'prefix');
/** `Name: text` and `Name:` alone (a WebVTT cue's first line, Zoom's way: a strong position). */
export const CUE_FIRST_SHAPES: readonly Shape[] = LINE_SHAPES.filter(
  (s) => s.name === 'prefix' || s.name === 'label-line',
);

export interface ReadUnits {
  units: Unit[];
  /** Cues (WebVTT), non-empty lines (text) or paragraphs (notes). */
  count: number;
  /** Text: the cue timing lines read (Teams' older export). */
  timings?: number;
  /** Text: the lines dropped as Teams' system lines. */
  dropped?: number;
}

/**
 * Teams' line when the transcription starts or stops (German and English, to verify): no speech,
 * and the name in it is no speaker's.
 */
const SYSTEM_LINE =
  /^(.+?) (?:hat die Transkription (?:gestartet|beendet|angehalten)|(?:has )?(?:started|stopped) transcription)\.?$/u;
const STARTED = /(?:gestartet|started transcription)\.?$/u;
/** Most lines of the header before Teams' first „… hat die Transkription gestartet“. */
export const HEADER_UNITS = 5;

/** The units of a plain-text transcript (see the module comment). Linear. */
export function parseText(text: string): ReadUnits {
  const lines = text.split('\n').map(cleanLine);
  const units: Unit[] = [];
  let pending: string | null = null;
  let count = 0;
  let timings = 0;
  let dropped = 0;
  let system = false;
  // the line after a cue timing line is its speaker's position
  let cue = false;
  // a Webex id line names the next cue's speaker
  let idLabel: string | null = null;
  // the last cue number dropped (a number before a timing line follows it by one)
  let lastId: string | null = null;
  lines.forEach((line, i) => {
    if (line === '') return;
    count++;
    const time = TIME_LINE.exec(line);
    if (time !== null) {
      pending = writtenTime(time[1] ?? '');
      cue = false;
      return;
    }
    const timing = textTimingStart(line);
    if (timing !== null) {
      timings++;
      pending = timing;
      cue = idLabel === null;
      if (idLabel !== null) {
        units.push({
          label: idLabel,
          via: 'id',
          text: '',
          asText: '',
          start: timing,
          strong: true,
          shape: 'id',
          line: count,
        });
        idLabel = null;
        pending = null;
      }
      return;
    }
    if (isCueId(line) && cueIdAt(lines, i, lastId)) {
      // a cue's identifier: a number or Teams' GUID is no text, Webex' names the speaker
      const label = cleanLabel(WEBEX_ID.exec(line)?.[1] ?? '');
      idLabel = label === '' ? null : label;
      if (/^\d+$/u.test(line)) lastId = line;
      return;
    }
    const sys = SYSTEM_LINE.exec(line);
    if (sys !== null && isLooseLabel(sys[1] ?? '')) {
      dropped++;
      // Teams' header (title, date, duration) before the first „… hat die Transkription
      // gestartet“: `speakers.ts` drops it when none of it is a speaker
      if (!system && STARTED.test(line) && units.length <= HEADER_UNITS) {
        for (const u of units) u.header = true;
      }
      system = true;
      return;
    }
    const next = lines[i + 1] ?? '';
    const followed = next !== '' && textTimingStart(next) === null;
    let unit = lineUnitOf(line, pending, LINE_SHAPES, cue);
    if (unit.via === 'line') unit = { ...unit, followed };
    if (cue && unit.via !== null) {
      unit = { ...unit, strong: true };
    } else if (cue && isLooseLabel(line) && followed) {
      unit = {
        label: cleanLabel(line),
        via: 'line',
        text: '',
        asText: line,
        start: pending,
        strong: true,
        shape: 'cue-label',
      };
    } else if (unit.via === null && TIME_LINE.test(next) && isLineLabel(line)) {
      // `Name` and its time on the next line (Teams' Word export with a line break): read as
      // `Name   0:03` is, a candidate as a bare line is (`speakers.ts`)
      unit = {
        label: cleanLabel(line),
        via: 'bare',
        text: '',
        asText: line,
        start: pending,
        followed: true,
        shape: 'bare-time',
      };
    } else if (unit.via === null && isLabelShaped(line)) {
      unit = {
        label: cleanLabel(line),
        via: 'bare',
        text: '',
        asText: line,
        start: pending,
        followed: next !== '',
        shape: 'bare',
      };
    }
    units.push({ ...unit, line: count });
    pending = null;
    cue = false;
  });
  return { units, count, timings, dropped };
}

/**
 * Whether the cue identifier `lines[i]` stands before a cue timing line: Teams' GUID or a Webex
 * id before the next non-empty line; a number only right before it and after a blank line (or
 * at the start), or following the cue number before (`lastId`) by one ({@link isNextCueId}), so
 * the last line of a cue („12“, „40“) stays its text. Each blank run is scanned by the one line
 * before it: linear.
 */
function cueIdAt(lines: readonly string[], i: number, lastId: string | null): boolean {
  const line = lines[i] ?? '';
  if (!/^\d+$/u.test(line)) {
    for (let j = i + 1; j < lines.length; j++) {
      if (lines[j] !== '') return textTimingStart(lines[j] ?? '') !== null;
    }
    return false;
  }
  if (textTimingStart(lines[i + 1] ?? '') === null) return false;
  return i === 0 || lines[i - 1] === '' || isNextCueId(line, lastId);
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
