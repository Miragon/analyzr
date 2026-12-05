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

/** A Webex cue identifier: `1 "Erika Mustermann" (2398403)` (to verify); group 1 the label. */
export const WEBEX_ID = /^\d+\s+"([^"]+)"(?:\s+\([^)]*\))?\s*$/u;
/** A Teams cue identifier: `<guid>` or `<guid>/<n>-<m>`. */
const GUID_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\/\d+-\d+)?$/iu;

/** Whether `line` is a cue identifier as Zoom (a number), Teams or Webex write it. */
export function isCueId(line: string): boolean {
  const t = line.trim();
  return /^\d+$/u.test(t) || GUID_ID.test(t) || WEBEX_ID.test(t);
}
