/**
 * Cue timing lines and cue identifiers (W3C WebVTT; M6 S6 §3.2), shared by the WebVTT reader and
 * the text reader: Teams' older text export writes `0:0:0.0 --> 0:0:3.420` lines too. A timing
 * line counts only when both stamps read as times, so a line of text with an arrow
 * („Wareneingang --> Einlagerung“) stays text. Pure, no I/O.
 */
import { clockOf } from './labels.ts';

/** A cue timing line: `<start> --> <end>`, optional settings after it. */
export const TIMING = /^\s*(\S+)\s+-->\s+(\S+)(?:[ \t].*)?$/u;
/** A cue timestamp: `hh:mm:ss.ttt`, `mm:ss.ttt` or Teams' older `h:m:s.t` (up to 7 decimals). */
const TIMESTAMP = /^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,7}))?$/u;

/** `hh:mm:ss` of a cue timestamp (`hh:mm:ss.ttt`, `mm:ss.ttt`, `h:m:s.t`), or `null`. */
export function cueStart(stamp: string): string | null {
  const m = TIMESTAMP.exec(stamp);
  if (m === null) return null;
  return m[1] === undefined
    ? clockOf(0, Number(m[2]), Number(m[3]))
    : clockOf(Number(m[1]), Number(m[2]), Number(m[3]));
}

/** The start (`hh:mm:ss`) of a cue timing line whose two stamps both read, or `null`. */
export function timingStart(line: string): string | null {
  const m = TIMING.exec(line);
  if (m === null) return null;
  const start = cueStart(m[1] ?? '');
  return start !== null && cueStart(m[2] ?? '') !== null ? start : null;
}

/**
 * A cue timing line as a text export writes it (Teams' older Word export: `0:0:0.0 --> 0:0:3.420`):
 * both stamps with hours, minutes and seconds or with a fraction, and nothing after them but cue
 * settings (`align:start`). So a schedule someone wrote („8:00 --> 10:00 Wareneingang“) stays text.
 */
const TEXT_TIMING = /^\s*(\S+)\s+-->\s+(\S+)(?:\s+[A-Za-z]+:\S+)*\s*$/u;
const TEXT_TIMESTAMP = /^(?:\d+:\d{1,2}:\d{1,2}(?:[.,]\d{1,7})?|\d{1,2}:\d{1,2}[.,]\d{1,7})$/u;

/** The start (`hh:mm:ss`) of a text export's cue timing line ({@link TEXT_TIMING}), or `null`. */
export function textTimingStart(line: string): string | null {
  const m = TEXT_TIMING.exec(line);
  if (m === null || !TEXT_TIMESTAMP.test(m[1] ?? '') || !TEXT_TIMESTAMP.test(m[2] ?? '')) {
    return null;
  }
  return timingStart(`${m[1] ?? ''} --> ${m[2] ?? ''}`);
}

/** The start of a Webex cue identifier: its number and the label's opening quote. */
const WEBEX_HEAD = /^\d+\s+"/u;
/** The end of a Webex cue identifier: the label's closing quote and the participant's id. */
const WEBEX_TAIL = /^"(?:\s+\([^)]*\))?\s*$/u;

/**
 * The label of a Webex cue identifier `1 "Erika Mustermann" (2398403)` (to verify), up to its
 * last quote, so a nickname in quotes stays in it (`2 "Johannes "Hannes" Beispiel" (2398402)`);
 * `null` for any other line. Linear (one look for the last quote).
 */
export function webexLabel(line: string): string | null {
  const t = line.trim();
  const head = WEBEX_HEAD.exec(t);
  if (head === null) return null;
  const close = t.lastIndexOf('"');
  if (close <= head[0].length || !WEBEX_TAIL.test(t.slice(close))) return null;
  return t.slice(head[0].length, close);
}
/** A Teams cue identifier: `<guid>` or `<guid>/<n>-<m>`. */
const GUID_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\/\d+-\d+)?$/iu;

/** Whether `line` is a Teams cue identifier (`<guid>`, `<guid>/<n>-<m>`) or Zoom's number. */
export const isPlainCueId = (line: string): boolean =>
  /^\d+$/u.test(line.trim()) || GUID_ID.test(line.trim());

/** Whether `line` is a cue identifier as Zoom (a number), Teams or Webex write it. */
export function isCueId(line: string): boolean {
  const t = line.trim();
  return /^\d+$/u.test(t) || GUID_ID.test(t) || webexLabel(t) !== null;
}

/**
 * Whether `line`, right before a cue timing line without the blank line between them, is the
 * next cue's identifier rather than the last line of the cue before: Teams' GUID and Webex' id
 * line always (no one says them), a number only when it follows the cue before's number
 * (`previous`, its identifier line) by one, so a cue whose text ends in a number („120“) keeps it.
 */
export function isNextCueId(line: string, previous: string | null): boolean {
  const t = line.trim();
  if (GUID_ID.test(t) || webexLabel(t) !== null) return true;
  const before = previous?.trim() ?? '';
  return /^\d{1,9}$/u.test(t) && /^\d{1,9}$/u.test(before) && Number(t) === Number(before) + 1;
}
