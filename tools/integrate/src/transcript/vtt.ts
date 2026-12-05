/**
 * WebVTT transcripts (W3C WebVTT; Microsoft Teams, Zoom, Webex; M6 S6 §3.2), read without a
 * library into units in file order (never sorted by time: Teams writes overlapping speakers as
 * cues that interleave). The header line's text and every `NOTE`, `STYLE` and `REGION` block are
 * dropped (a meeting title or a note can name people). A cue: an optional identifier line, the
 * timing line `<start> --> <end>` with optional settings, then its payload lines.
 *
 * Speakers, as the tools document them (all to verify with the owner's samples, decision 31 (4)):
 *
 * - Teams: a voice span `<v Name>` (or `<v.class Name>`) around the text, closed by `</v>` or not;
 *   several spans in one cue split it; cue identifiers `<guid>/<n>-<m>`; times `hh:mm:ss.ttt`,
 *   in older files `h:m:s.t`;
 * - Zoom: no voice span, the payload starts `Name: text`; numeric cue identifiers;
 * - Webex: an identifier line `<n> "Name" (<id>)`, read as the label when the payload has neither
 *   a voice span nor `Name: text`.
 *
 * Other tags (`<c…>`, `<i>`, `<b>`, `<u>`, `<lang …>`, `<ruby>`, `<rt>`, timestamps) are removed;
 * the entities `&amp; &lt; &gt; &nbsp; &lrm; &rlm;` (and `&quot; &apos;`) and numeric references
 * are decoded. A `<` that opens no known tag stays text. Pure, no I/O.
 */
import { cleanLabel, clockOf } from './labels.ts';
import { lineUnitOf, PREFIX_SHAPES, type ReadUnits, type Unit } from './text.ts';

/** The first line of a WebVTT file: `WEBVTT`, optionally a space or tab and a title. */
export const VTT_HEADER = /^WEBVTT(?:[ \t].*)?$/u;

/** Whether `text` (decoded) is a WebVTT file. */
export const isVtt = (text: string): boolean => VTT_HEADER.test(text.split('\n', 1)[0] ?? '');

const TIMING = /^\s*(\S+)\s+-->\s+(\S+)(?:[ \t].*)?$/u;
const TIMESTAMP = /^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/u;
/** A Webex cue identifier: `1 "Erika Mustermann" (2398403)` (to verify). */
const WEBEX_ID = /^\d+\s+"([^"]+)"(?:\s+\([^)]*\))?\s*$/u;

/** `hh:mm:ss` of a cue timestamp (`hh:mm:ss.ttt`, `mm:ss.ttt`, `h:m:s.t`), or `null`. */
export function cueStart(stamp: string): string | null {
  const m = TIMESTAMP.exec(stamp);
  if (m === null) return null;
  return m[1] === undefined
    ? clockOf(0, Number(m[2]), Number(m[3]))
    : clockOf(Number(m[1]), Number(m[2]), Number(m[3]));
}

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
          : { label, via: 'voice', text, asText: text, start },
      );
      // text after `</v>` and before the next span belongs to no voice: it continues the turn
      const after = close < 0 ? '' : cueText(body.slice(close + '</v>'.length));
      if (after !== '') units.push({ label: null, via: null, text: after, asText: after, start });
    });
    return units;
  }
  const lines = payload.map(cueText).filter((l) => l !== '');
  const webex = id === null ? null : WEBEX_ID.exec(id);
  lines.forEach((line, i) => {
    const unit = lineUnitOf(line, start, PREFIX_SHAPES);
    if (unit.via === null && i === 0 && webex !== null) {
      const label = cleanLabel(webex[1] ?? '');
      if (label !== '') {
        units.push({ label, via: 'id', text: line, asText: line, start });
        return;
      }
    }
    if (unit.via === null && units.length > 0) {
      // a payload line more: it continues the cue's last unit
      const last = units[units.length - 1] as Unit;
      units[units.length - 1] = {
        ...last,
        text: `${last.text} ${line}`.trim(),
        asText: `${last.asText} ${line}`.trim(),
      };
      return;
    }
    units.push({ ...unit, start });
  });
  return units;
}

/**
 * The units of a WebVTT file (see the module comment), or `null` when its first line is no
 * `WEBVTT` header.
 */
export function parseVtt(text: string): ReadUnits | null {
  const lines = text.split('\n');
  if (!VTT_HEADER.test(lines[0] ?? '')) return null;
  const blocks: string[][] = [];
  let block: string[] = [];
  // the header block (the WEBVTT line and what follows it up to the first blank line) is dropped
  let inHeader = true;
  for (const line of lines) {
    if (line.trim() === '') {
      inHeader = false;
      if (block.length > 0) blocks.push(block);
      block = [];
      continue;
    }
    // a timing line ends the header even without a blank line before it (as W3C's parser reads)
    if (inHeader && line.includes('-->')) inHeader = false;
    if (!inHeader) block.push(line);
  }
  if (block.length > 0) blocks.push(block);
  const units: Unit[] = [];
  let count = 0;
  for (const b of blocks) {
    const first = (b[0] ?? '').trim();
    if (/^(?:NOTE|STYLE|REGION)(?:[ \t]|$)/u.test(first)) continue;
    const t = b.findIndex((l) => l.includes('-->'));
    if (t < 0) continue;
    const timing = TIMING.exec(b[t] ?? '');
    const id = t >= 1 ? (b[t - 1] ?? '').trim() : null;
    count++;
    const start = timing === null ? null : cueStart(timing[1] ?? '');
    for (const u of cueUnits(b.slice(t + 1), id, start)) units.push({ ...u, line: count });
  }
  return { units, count };
}
