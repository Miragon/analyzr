/**
 * Which labels are speakers (M6 S6 §3.2, §3.3): `transcripts/roles.yaml` decides. A label under
 * `speakers` starts a turn of that speaker wherever it stands in a speaker's position, however
 * long it is or whatever it holds (up to 200 characters also where no shape reads it as a label,
 * „Erika Mustermann!: …“, `text.ts` `alt`); under `notSpeakers` its line stays text („Wichtig:
 * …“); a label in neither list is unmapped when it is a **candidate** and plain text otherwise.
 * Only a listed label on a bare line of its own („Jörg“, a one-word answer) needs more: there it
 * starts a turn only when bare lines are the file's speaker shape, or the file has none; so does
 * a listed label no shape reads. Lines read as text although they stand in the file's speaker
 * shape, or hold a listed label, are counted (`asText`, the warning `speaker-lines-as-text`).
 *
 * Candidates (what the template lists), so that no speaker's label passes into the text unseen:
 *
 * - every WebVTT voice and Webex label, and every label in a **strong** position, where only a
 *   speaker stands (a Zoom cue's first line, a stamped `[hh:mm:ss] Name:` or `hh:mm:ss Name:`
 *   line, `Name (hh:mm:ss):`, Zoom's `[Name] 10:02:15`, the line after a cue timing): lower-case,
 *   long, bracketed or a phone number alike; and a phone number on a speaker line of its own
 *   (`+49 30 23125000   0:03`, a participant who dialled in);
 * - every label in the file's **speaker shape**: the line shape most of its speakers (listed, or
 *   candidates by the other rules; never `notSpeakers`) use, at least twice, e.g. `Name   0:03`
 *   in Teams' Word export or `Name: text` in Google Meet's (a label on a line of its own only
 *   with text after it); where the speakers stand in a strong position, `Word: text` lines
 *   beside them stay prose;
 * - in a file too short for a speaker shape, every `Name   0:03` label with text after it once a
 *   listed speaker stands on such a line (also with the time on the next line), and a bare line
 *   that looks like a name and has text after it once a listed speaker stands on a bare line;
 * - otherwise a `Name: text` or speaker-line label that looks like a name or stands in a
 *   speaker's position twice or more, and a bare line only when it stands alone twice or more,
 *   looks like a name and has text after it.
 *
 * Teams' header before its first „… hat die Transkription gestartet“ (`text.ts`) is dropped when
 * none of its lines is a listed speaker or a candidate, and kept as text otherwise (the speech of
 * a transcription restarted). So the segment boundaries depend only on the raw text and on which
 * labels the role file lists under `speakers` (`segments.ts`). Pure.
 */
import { isNameShaped, isPhoneLabel, labelKey } from './labels.ts';
import type { Roles, Speaker } from './roles.ts';
import type { Unit } from './text.ts';

/** A unit with its speaker decided. */
export interface Resolved {
  /** The speaker it starts or continues, `null` for text that continues the current turn. */
  speaker: Speaker | null;
  text: string;
  start: string | null;
  /** A paragraph of notes: a turn of its own. */
  own: boolean;
}

export interface Classified {
  units: Resolved[];
  /** Candidate labels neither list knows, in order of first appearance (for the template). */
  unmapped: string[];
  /** Listed speakers this transcript uses without a role yet (by entry). */
  roleless: string[];
  /** Listed speakers this transcript uses. */
  mapped: number;
  /** Labels of `notSpeakers` this transcript uses. */
  notSpeakers: number;
  /** Per unit: a listed speaker or a candidate stands there (the `auto` format's check). */
  speakerAt: boolean[];
  /** Lines of Teams' header dropped (no speaker among them). */
  dropped: number;
  /**
   * Lines read as text that look like a speaker's: a listed label on a bare line outside the
   * file's speaker shape, or a label no shape reads (`alt`) in the file's speaker shape.
   */
  asText: number;
}

/** Line shapes in which a label is a candidate once a listed speaker stands in them. */
const LISTED_SHAPES: readonly string[] = ['timed-speaker-line', 'bare-time', 'bare'];

/** How often each label (by key) stands in a speaker's position: bare lines, and the others. */
export interface Occurrences {
  bare: Map<string, number>;
  other: Map<string, number>;
}

/**
 * Whether a unit's label is a speaker candidate (see the module comment); `occurrences` counts
 * each label (by key) in the speaker's positions of the unit's kind (bare lines apart), `shapes`
 * are the file's speaker shapes.
 */
export function isCandidate(
  unit: Unit,
  occurrences: ReadonlyMap<string, number>,
  shapes: ReadonlySet<string> = new Set(),
  listed: ReadonlySet<string> = new Set(),
): boolean {
  if (unit.label === null || unit.via === null) return false;
  if (unit.via === 'voice' || unit.via === 'id' || unit.strong === true) return true;
  // a phone number on a speaker line of its own is a participant who dialled in
  if (unit.via === 'line' && isPhoneLabel(unit.label)) return true;
  // (a label on a line of its own counts in the speaker shape only with text after it)
  const placed = unit.via === 'prefix' || unit.followed === true;
  const inShape = unit.shape !== undefined && shapes.has(unit.shape) && placed;
  // the shape a listed speaker stands in (`Name   0:03`, a bare line)
  const besideListed = unit.shape !== undefined && listed.has(unit.shape) && placed;
  const twice = (occurrences.get(labelKey(unit.label)) ?? 0) >= 2;
  if (unit.via === 'bare') {
    // (beside a listed `Name` with its time on the next line, any label: Teams' layout)
    return (
      unit.followed === true &&
      (inShape ||
        (besideListed && unit.shape === 'bare-time') ||
        ((twice || besideListed) && isNameShaped(unit.label)))
    );
  }
  return inShape || besideListed || twice || isNameShaped(unit.label);
}

/**
 * The shapes of {@link LISTED_SHAPES} in which a listed speaker (`speakers`, by key) stands with
 * text after it.
 */
export function listedShapes(units: readonly Unit[], speakers: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  for (const u of units) {
    if (
      u.label !== null &&
      u.shape !== undefined &&
      u.followed === true &&
      LISTED_SHAPES.includes(u.shape) &&
      speakers.has(labelKey(u.label))
    ) {
      out.add(u.shape);
    }
  }
  return out;
}

/** How often each label (by key) stands in a speaker's position (see {@link Occurrences}). */
export function occurrencesOf(units: readonly Unit[]): Occurrences {
  const bare = new Map<string, number>();
  const other = new Map<string, number>();
  for (const u of units) {
    if (u.label === null) continue;
    const map = u.via === 'bare' ? bare : other;
    const key = labelKey(u.label);
    map.set(key, (map.get(key) ?? 0) + 1);
  }
  return { bare, other };
}

/**
 * The file's speaker shapes (see the module comment): of the units whose label is a listed
 * speaker or a candidate by the other rules (never a `notSpeakers` label; strong positions and
 * voices count too), the shapes most of them stand in, when at least two do.
 */
export function speakerShapes(
  units: readonly Unit[],
  roles: Roles,
  occurrences: Occurrences = occurrencesOf(units),
): Set<string> {
  const speakers = new Set(roles.speakers.map((s) => s.key));
  const notSpeakers = new Set(roles.notSpeakers.map((n) => n.key));
  const counts = new Map<string, number>();
  for (const u of units) {
    if (u.label === null) continue;
    const key = labelKey(u.label);
    if (notSpeakers.has(key)) continue;
    const occ = u.via === 'bare' ? occurrences.bare : occurrences.other;
    if (u.shape !== undefined && (speakers.has(key) || isCandidate(u, occ))) {
      counts.set(u.shape, (counts.get(u.shape) ?? 0) + 1);
    }
  }
  const most = Math.max(0, ...counts.values());
  return new Set(most < 2 ? [] : [...counts].filter(([, n]) => n === most).map(([s]) => s));
}

/** Decides every unit's speaker by the role file (see the module comment). */
export function classify(units: readonly Unit[], roles: Roles): Classified {
  const speakers = new Map(roles.speakers.map((s) => [s.key, s]));
  const notSpeakers = new Set(roles.notSpeakers.map((n) => n.key));
  const occurrences = occurrencesOf(units);
  const shapes = speakerShapes(units, roles, occurrences);
  const listed = listedShapes(units, new Set(speakers.keys()));
  const candidate = (u: Unit) =>
    isCandidate(u, u.via === 'bare' ? occurrences.bare : occurrences.other, shapes, listed);
  // Teams' header: dropped when none of its lines is a listed speaker or a candidate
  const header = units.filter((u) => u.header === true);
  const dropHeader =
    header.length > 0 &&
    header.every(
      (u) =>
        u.label === null ||
        notSpeakers.has(labelKey(u.label)) ||
        (!speakers.has(labelKey(u.label)) && !candidate(u)),
    );
  const unmapped = new Map<string, string>();
  const roleless = new Set<string>();
  const mapped = new Set<string>();
  const usedNot = new Set<string>();
  const resolved: Resolved[] = [];
  const speakerAt: boolean[] = [];
  let asText = 0;
  // where a listed label on a bare line, or one no shape reads, starts a turn
  const opens = (u: Unit) =>
    u.strong === true || shapes.size === 0 || (u.shape !== undefined && shapes.has(u.shape));
  units.forEach((unit, i) => {
    speakerAt.push(false);
    if (dropHeader && unit.header === true) return;
    let u = unit;
    if (u.label === null && u.alt !== undefined && u.alt.label !== null) {
      // a label no shape reads („Erika Mustermann!: …“): a listed speaker's turn, else text
      const key = labelKey(u.alt.label);
      if (speakers.has(key) && opens(u.alt)) u = { ...u.alt, line: u.line };
      else if (
        !notSpeakers.has(key) &&
        u.alt.shape !== undefined &&
        shapes.has(u.alt.shape) &&
        (u.alt.via === 'prefix' || u.alt.followed === true || speakers.has(key))
      ) {
        asText++;
      }
    }
    const text = (speaker: Speaker | null, t: string, start = u.start) =>
      resolved.push({ speaker, text: t, start, own: u.own === true });
    // as text, a unit keeps its start only when it is a stamp (`asStart`)
    const asStart = u.asStart === undefined ? u.start : u.asStart;
    if (u.label === null) {
      text(null, u.text);
      return;
    }
    const key = labelKey(u.label);
    const speaker = speakers.get(key);
    if (speaker !== undefined && u.shape === 'bare' && !opens(u)) {
      // a listed label on a bare line where speakers stand elsewhere: a word said („Jörg“)
      asText++;
      text(null, u.asText, asStart);
      return;
    }
    if (speaker !== undefined) {
      speakerAt[speakerAt.length - 1] = true;
      mapped.add(key);
      if (speaker.role === null) roleless.add(speaker.entry);
      // a Webex id whose cue starts with another listed speaker's `Name:` gives way to it
      const next = units[i + 1];
      const yields =
        u.via === 'id' &&
        u.text === '' &&
        next !== undefined &&
        next.line === u.line &&
        typeof next.label === 'string' &&
        speakers.has(labelKey(next.label));
      if (!yields) text(speaker, u.text);
      return;
    }
    if (notSpeakers.has(key)) {
      usedNot.add(key);
      text(null, u.asText, asStart);
      return;
    }
    if (candidate(u)) {
      speakerAt[speakerAt.length - 1] = true;
      if (!unmapped.has(key)) unmapped.set(key, u.label);
    }
    text(null, u.asText, asStart);
  });
  return {
    units: resolved,
    unmapped: [...unmapped.values()],
    roleless: [...roleless],
    mapped: mapped.size,
    notSpeakers: usedNot.size,
    speakerAt,
    dropped: dropHeader ? header.length : 0,
    asText,
  };
}
