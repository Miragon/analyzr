/**
 * Which labels are speakers (M6 S6 §3.2, §3.3): `transcripts/roles.yaml` decides. A label under
 * `speakers` starts a turn of that speaker wherever it stands in a speaker's position; under
 * `notSpeakers` its line stays text („Wichtig: …“); a label in neither list is unmapped when it
 * is a **candidate** and plain text otherwise. Candidates (what the template lists): every
 * WebVTT voice and Webex label; a `Name: text` or speaker-line label that looks like a name or
 * stands in a speaker's position twice or more; a bare line only when it stands alone twice or
 * more, looks like a name and has text after it. So the segment boundaries depend only on the
 * raw text and on which labels the role file lists under `speakers` (`segments.ts`). Pure.
 */
import { isNameShaped, labelKey } from './labels.ts';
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
}

/**
 * Whether a unit's label is a speaker candidate (see the module comment); `occurrences` counts
 * each label (by key) in the speaker's positions of the unit's kind (bare lines apart).
 */
export function isCandidate(unit: Unit, occurrences: ReadonlyMap<string, number>): boolean {
  if (unit.label === null || unit.via === null) return false;
  if (unit.via === 'voice' || unit.via === 'id') return true;
  const twice = (occurrences.get(labelKey(unit.label)) ?? 0) >= 2;
  if (unit.via === 'bare') return twice && isNameShaped(unit.label) && unit.followed === true;
  return twice || isNameShaped(unit.label);
}

/** How often each label (by key) stands in a speaker's position: bare lines, and the others. */
function occurrencesOf(units: readonly Unit[]): {
  bare: Map<string, number>;
  other: Map<string, number>;
} {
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

/** Decides every unit's speaker by the role file (see the module comment). */
export function classify(units: readonly Unit[], roles: Roles): Classified {
  const speakers = new Map(roles.speakers.map((s) => [s.key, s]));
  const notSpeakers = new Set(roles.notSpeakers.map((n) => n.key));
  const occurrences = occurrencesOf(units);
  const unmapped = new Map<string, string>();
  const roleless = new Set<string>();
  const mapped = new Set<string>();
  const usedNot = new Set<string>();
  const resolved: Resolved[] = [];
  const speakerAt: boolean[] = [];
  for (const u of units) {
    speakerAt.push(false);
    const text = (speaker: Speaker | null, t: string) =>
      resolved.push({ speaker, text: t, start: u.start, own: u.own === true });
    if (u.label === null) {
      text(null, u.text);
      continue;
    }
    const key = labelKey(u.label);
    const speaker = speakers.get(key);
    if (speaker !== undefined) {
      speakerAt[speakerAt.length - 1] = true;
      mapped.add(key);
      if (speaker.role === null) roleless.add(speaker.entry);
      text(speaker, u.text);
      continue;
    }
    if (notSpeakers.has(key)) {
      usedNot.add(key);
      text(null, u.asText);
      continue;
    }
    const counts = u.via === 'bare' ? occurrences.bare : occurrences.other;
    if (isCandidate(u, counts)) {
      speakerAt[speakerAt.length - 1] = true;
      if (!unmapped.has(key)) unmapped.set(key, u.label);
    }
    text(null, u.asText);
  }
  return {
    units: resolved,
    unmapped: [...unmapped.values()],
    roleless: [...roleless],
    mapped: mapped.size,
    notSpeakers: usedNot.size,
    speakerAt,
  };
}
