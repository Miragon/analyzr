/**
 * WebVTT transcripts (W3C WebVTT; Microsoft Teams, Zoom, Webex; M6 S6 §3.2), read without a
 * library into units in file order (never sorted by time: Teams writes overlapping speakers as
 * cues that interleave). Leading blank lines or spaces before `WEBVTT` are skipped. The header
 * line's text and every `NOTE`, `STYLE` and `REGION` block are dropped (a meeting title or a note
 * can name people). A cue: an optional identifier line, the timing line `<start> --> <end>` with
 * optional settings, then its payload lines. As W3C's parser collects a block, a valid timing line
 * after a block's second line starts a new block, so a cue written without the blank line before
 * it is still a cue of its own, and a block whose `NOTE` line stands right before a valid timing
 * line is a cue. The line right before such a timing line goes with the new cue as its identifier
 * only when it is one beyond doubt (`cues.ts`, {@link isNextCueId}: Teams' GUID, a Webex id, or
 * the number after the cue's own); else it stays the cue's last line of text (W3C), so a cue
 * ending in „120“ keeps it.
 *
 * Speakers, as the tools document them (all to verify with the owner's samples, decision 31 (4)):
 *
 * - Teams: a voice span `<v Name>` (or `<v.class Name>`) around the text, closed by `</v>` or not;
 *   several spans in one cue split it; cue identifiers `<guid>/<n>-<m>`; times `hh:mm:ss.ttt`,
 *   in older files `h:m:s.t`;
 * - Zoom: no voice span, the payload starts `Name: text` (a strong position: the label before the
 *   first colon outside brackets is read and is a candidate whatever it looks like, of any length,
 *   `text.ts`); numeric cue identifiers;
 * - Webex: an identifier line `<n> "Name" (<id>)`, which names the cue's speaker (up to the last
 *   quote, so a nickname in quotes stays in it); a `Name:` in its payload starts a turn of its
 *   own only when `transcripts/roles.yaml` lists it;
 * - any other identifier (neither a number nor Teams' GUID, „Erika Mustermann“) names the cue's
 *   speaker as Webex' does, so no cue passes into the turn before it unseen.
 *
 * Other tags (`<c…>`, `<i>`, `<b>`, `<u>`, `<lang …>`, `<ruby>`, `<rt>`, timestamps) are removed;
 * the entities `&amp; &lt; &gt; &nbsp; &lrm; &rlm;` (and `&quot; &apos;`) and numeric references
 * are decoded. A `<` that opens no known tag stays text. Pure, no I/O.
 */
import {
  cueStart,
  isCueId,
  isNextCueId,
  isPlainCueId,
  TIMING,
  timingStart,
  webexLabel,
} from './cues.ts';
import { cleanLabel } from './labels.ts';
import { CUE_FIRST_SHAPES, lineUnitOf, PREFIX_SHAPES, type ReadUnits, type Unit } from './text.ts';

export { cueStart } from './cues.ts';

/** The first line of a WebVTT file: `WEBVTT`, optionally a space or tab and a title. */
export const VTT_HEADER = /^WEBVTT(?:[ \t].*)?$/u;

/** The text from its first non-blank character (blank lines or spaces before `WEBVTT`). */
const fromFirst = (text: string): string => text.replace(/^\s+/u, '');

/** Whether `text` (decoded) is a WebVTT file. */
export const isVtt = (text: string): boolean =>
  VTT_HEADER.test(fromFirst(text).split('\n', 1)[0] ?? '');

/** The tags a cue may carry (W3C WebVTT cue text), and its timestamps (sticky, see {@link tagsIn}). */
const TAG =
  /<\/?(?:c|i|b|u|v|lang|ruby|rt)(?:\.[^\s<>]*)?(?:[ \t][^>]*)?>|<\d{1,2}:\d{2}(?::\d{2})?\.\d{3}>/uy;

/**
 * The matches of the sticky tag pattern `re` in `text`, as `matchAll` would give them: each `<`
 * tried once, none after the last `>` (a tag ends at the first `>` after its `<`, and its class
 * holds no `<`), so a cue of many unclosed `<v ` or `<v.` stays linear.
 */
function tagsIn(text: string, re: RegExp): RegExpExecArray[] {
  const out: RegExpExecArray[] = [];
  let lt = text.indexOf('<');
  let gt = lt < 0 ? -1 : text.indexOf('>', lt);
  while (lt >= 0 && gt >= 0) {
    re.lastIndex = lt;
    const m = re.exec(text);
    if (m !== null) out.push(m);
    lt = text.indexOf('<', m === null ? lt + 1 : lt + m[0].length);
    if (lt > gt) gt = text.indexOf('>', lt);
  }
  return out;
}

/** `text` without its tags. */
function withoutTags(text: string): string {
  let out = '';
  let at = 0;
  for (const m of tagsIn(text, TAG)) {
    out += text.slice(at, m.index);
    at = m.index + m[0].length;
  }
  return out + text.slice(at);
}
const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  nbsp: '\u00a0',
  lrm: '',
  rlm: '',
  quot: '"',
  apos: "'",
};

/** A cue's text: tags removed, entities decoded, invisible format characters dropped. */
export function cueText(raw: string): string {
  return withoutTags(raw)
    .replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-z]+));/gu, (all, dec, hex, name) => {
      if (typeof name === 'string') return ENTITIES[name] ?? all;
      const code = Number.parseInt(typeof dec === 'string' ? dec : String(hex), dec ? 10 : 16);
      return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff)
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/\p{Cf}/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

/** A voice span's start tag: `<v Name>`, `<v.loud Name>`; group 1 the label (sticky, {@link tagsIn}). */
const VOICE = /<v(?:\.[^\s<>]*)?(?:[ \t]+([^>]*))?>/uy;

/** The units of one cue's payload. */
function cueUnits(payload: readonly string[], id: string | null, start: string | null): Unit[] {
  const raw = payload.join('\n');
  const units: Unit[] = [];
  const voices = tagsIn(raw, VOICE);
  if (voices.length > 0) {
    const before = cueText(raw.slice(0, voices[0]?.index));
    if (before !== '') units.push({ label: null, via: null, text: before, asText: before, start });
    voices.forEach((v, i) => {
      const body = raw.slice(v.index + v[0].length, voices[i + 1]?.index ?? raw.length);
      const close = body.indexOf('</v>');
      const label = cleanLabel(cueText(v[1] ?? ''));
      const text = cueText(close < 0 ? body : body.slice(0, close));
      units.push(
        label === ''
          ? { label: null, via: null, text, asText: text, start }
          : { label, via: 'voice', text, asText: text, start, shape: 'voice' },
      );
      // text after `</v>` and before the next span belongs to no voice: it continues the turn
      const after = close < 0 ? '' : cueText(body.slice(close + '</v>'.length));
      if (after !== '') units.push({ label: null, via: null, text: after, asText: after, start });
    });
    return units;
  }
  const lines = payload.map(cueText).filter((l) => l !== '');
  // Webex: the id line names the cue's speaker; its payload continues that speaker's turn. Any
  // other identifier but Zoom's number and Teams' GUID is read as a label too (a candidate,
  // never dropped unseen: a Webex id of another shape names a speaker)
  const idLabel = cleanLabel(
    id === null || isPlainCueId(id) || /^(?:NOTE|STYLE|REGION)(?:[ \t]|$)/u.test(id)
      ? ''
      : (webexLabel(id) ?? id),
  );
  // each unit with the payload lines that continue it, joined once at the end (linear)
  const parts: { unit: Unit; more: string[] }[] = [];
  if (idLabel !== '') {
    parts.push({
      unit: { label: idLabel, via: 'id', text: '', asText: '', start, shape: 'id' },
      more: [],
    });
  }
  lines.forEach((line, i) => {
    // a cue's first line without a voice span or Webex id: only a speaker stands there (Zoom)
    const first = i === 0 && idLabel === '';
    const unit = first
      ? lineUnitOf(line, start, CUE_FIRST_SHAPES, true)
      : lineUnitOf(line, start, PREFIX_SHAPES);
    const last = parts[parts.length - 1];
    if (unit.via === null && unit.alt === undefined && last !== undefined) {
      // a payload line more: it continues the cue's last unit
      last.more.push(line);
      return;
    }
    parts.push({
      unit: {
        ...unit,
        start,
        ...(first && unit.via !== null ? { strong: true, shape: 'cue-prefix' } : {}),
      },
      more: [],
    });
  });
  return parts.map(({ unit, more }) =>
    more.length === 0
      ? unit
      : {
          ...unit,
          text: [unit.text, ...more].join(' ').trim(),
          asText: [unit.asText, ...more].join(' ').trim(),
        },
  );
}

/**
 * The units of a WebVTT file (see the module comment), or `null` when its first non-blank line is
 * no `WEBVTT` header.
 */
export function parseVtt(text: string): ReadUnits | null {
  const lines = fromFirst(text).split('\n');
  if (!VTT_HEADER.test(lines[0] ?? '')) return null;
  const blocks: string[][] = [];
  let block: string[] = [];
  // where the block's valid timing line stands, -1 before one
  let timed = -1;
  const close = () => {
    if (block.length > 0) blocks.push(block);
    block = [];
    timed = -1;
  };
  // the header block (the WEBVTT line and what follows it up to the first blank line) is dropped
  let inHeader = true;
  // the header's last line after the WEBVTT line (the first cue's id when no blank line follows)
  let headerLast: string | null = null;
  for (const [i, line] of lines.entries()) {
    if (line.trim() === '') {
      inHeader = false;
      close();
      continue;
    }
    // a timing line ends the header even without a blank line before it (as W3C's parser reads)
    if (inHeader && line.includes('-->')) {
      inHeader = false;
      if (headerLast !== null && isCueId(headerLast)) block.push(headerLast);
    }
    if (inHeader) {
      if (i > 0) headerLast = line;
      continue;
    }
    const valid = timingStart(line) !== null;
    if (valid && (timed >= 0 || block.length >= 2)) {
      // a new cue without the blank line before it; the line before goes with it when it is
      // its id beyond doubt, never the previous cue's only text
      const last = block[block.length - 1] ?? '';
      const carry =
        timed < 0
          ? isCueId(last)
          : block.length - 1 > timed + 1 &&
            isNextCueId(last, timed > 0 ? (block[timed - 1] ?? null) : null);
      if (carry) block.pop();
      close();
      if (carry) block.push(last);
    }
    if (valid && timed < 0) timed = block.length;
    block.push(line);
  }
  close();
  const units: Unit[] = [];
  let count = 0;
  for (const b of blocks) {
    const first = (b[0] ?? '').trim();
    let t: number;
    if (/^(?:NOTE|STYLE|REGION)(?:[ \t]|$)/u.test(first)) {
      // a note is a cue's identifier only right before a valid timing line (W3C)
      if (timingStart(b[1] ?? '') === null) continue;
      t = 1;
    } else {
      t = b.findIndex((l) => l.includes('-->'));
      if (t < 0) continue;
    }
    const timing = TIMING.exec(b[t] ?? '');
    const id = t >= 1 ? (b[t - 1] ?? '').trim() : null;
    count++;
    const start = timing === null ? null : cueStart(timing[1] ?? '');
    for (const u of cueUnits(b.slice(t + 1), id, start)) units.push({ ...u, line: count });
  }
  return { units, count };
}
