// Segments T1…Tn (src/transcript/segments.ts, prep.ts; M6 S6 §3.5): splitting on the raw text
// only, the invariant that a name, a literal or an omitted segment added to the role file keeps
// every id and the segmentation, a replaced span across a boundary in the piece it starts in,
// start times of pieces, and `segments-changed` when a cited conversation's boundaries would move.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { decodeTranscript } from '../src/transcript/decode.ts';
import { prepare, type Prepared } from '../src/transcript/prep.ts';
import { TOKENS, type Span } from '../src/transcript/mask.ts';
import {
  buildTurns,
  MAX_SEGMENT_CHARS,
  segmentTurns,
  splitTurn,
} from '../src/transcript/segments.ts';

import {
  FIXTURE_KEY,
  FIXTURE_ROLES,
  FIXTURE_TRANSCRIPTS,
  roles,
  transcriptPrep,
  transcriptWorkspace,
} from './transcript-support.ts';

const fixture = async (name: string): Promise<string> => {
  const d = decodeTranscript(await readFile(path.join(FIXTURE_TRANSCRIPTS, name)));
  if (d.refusal !== undefined) throw new Error(d.refusal);
  return d.text;
};

/** The fixture conversation prepared with the role file `yaml`. */
async function prepared(yaml: string, sourceId = 'src-nordwind-lager-01'): Promise<Prepared> {
  const outcome = prepare({
    text: await fixture('2026-10-27-lager.vtt'),
    inputHmac: '0'.repeat(64),
    key: FIXTURE_KEY,
    format: 'auto',
    roles: roles(yaml),
    sourceId,
    date: null,
  });
  if (outcome.kind !== 'prepared') throw new Error(outcome.kind);
  return outcome.prepared;
}

const ids = (p: Prepared) => p.segments.map((s) => [s.id, s.role, s.start]);

describe('splitting a turn', () => {
  it('cuts at the last sentence end within the limit, else at a space, else hard', () => {
    const sentence = 'Ein Satz mit Ende. ';
    const text = sentence.repeat(100).trim();
    const pieces = splitTurn(text);
    expect(pieces.every((p) => p.to - p.from <= MAX_SEGMENT_CHARS)).toBe(true);
    expect(pieces.every((p) => text.slice(p.from, p.to).endsWith('Ende.'))).toBe(true);
    expect(pieces.map((p) => text.slice(p.from, p.to)).join(' ')).toBe(text);
    // a closing quote belongs to the sentence
    expect(splitTurn('„Ja.“ Nein.', 6).map((p) => p.to)).toEqual([5, 11]);
    const words = 'wort '.repeat(400).trim();
    expect(splitTurn(words).every((p) => !p.hard && words.charAt(p.to) !== 'w')).toBe(true);
    const block = 'x'.repeat(3100);
    expect(splitTurn(block).map((p) => [p.to - p.from, p.hard])).toEqual([
      [1500, true],
      [1500, true],
      [100, false],
    ]);
    // never between a surrogate pair
    const emoji = `${'x'.repeat(1499)}😀${'y'.repeat(10)}`;
    expect(splitTurn(emoji)[0]?.to).toBe(1499);
  });

  it('puts a replaced span that crosses a boundary whole into the piece it starts in', () => {
    const text = `${'a '.repeat(10)}Erika Mustermann b`;
    const at = text.indexOf('Erika');
    const span: Span = { start: at, end: at + 16, token: '[X]', kind: 'names', entry: null };
    const turn = { speaker: null, role: 'R', text, marks: [{ offset: 0, start: '00:00:01' }] };
    // a limit that cuts between the two words of the name
    const cut = at + 6;
    const pieces = splitTurn(text, cut);
    expect(pieces[0]?.to).toBeLessThanOrEqual(cut);
    // (the same limit through segmentTurns: the turn is really cut inside the name)
    const options = { key: FIXTURE_KEY, max: cut };
    const { segments } = segmentTurns([turn], () => [span], new Set(), options);
    expect(segments.map((s) => s.text)).toEqual(['a a a a a a a a a a [X]', 'b']);
    expect(segments.map((s) => s.text).join(' | ')).not.toContain('Mustermann');
    const small = segmentTurns([turn], () => [span], new Set(['T1']), options);
    expect(small.segments[0]?.text).toBe(TOKENS.omitted);
    expect(small.segments[1]?.text).toBe('b');
  });

  it('gives a piece the start time of the unit it begins in', () => {
    const turns = buildTurns([
      { speaker: null, text: 'a'.repeat(1000), start: '00:00:01', own: false },
      { speaker: null, text: `${'b'.repeat(999)}.`, start: '00:01:00', own: false },
      { speaker: null, text: 'c', start: null, own: false },
    ]);
    const { segments } = segmentTurns(turns, () => [], new Set(), { key: FIXTURE_KEY });
    expect(segments.map((s) => [s.id, s.start])).toEqual([
      ['T1', '00:00:01'],
      ['T2', '00:01:00'],
    ]);
  });
});

describe('a replaced span across the cut of a long turn (prepare)', () => {
  /** One turn of Max over 1,500 characters ending in `tail`, prepared with `yaml`. */
  const long = (tail: string, yaml = FIXTURE_ROLES): Prepared => {
    const outcome = prepare({
      text: `[00:00:01] Max Mustermann: ${'Wir zählen jede Woche einen Teil. '.repeat(43)}${tail}\n`,
      inputHmac: '0'.repeat(64),
      key: FIXTURE_KEY,
      format: 'text',
      roles: roles(yaml),
      sourceId: 'src-lang-01',
      date: null,
    });
    if (outcome.kind !== 'prepared') throw new Error(outcome.kind);
    return outcome.prepared;
  };

  it('keeps an address cut after „str.“ whole in the segment it starts in', () => {
    const p = long(
      'Lieferung an die Speicherstr. 12, 26721 Nordhafen und dann weiter ohne Ende bis zum Tor',
    );
    expect(p.segments.map((s) => s.id)).toEqual(['T1', 'T2']);
    expect(p.segments[0]?.text).toMatch(/Lieferung an die \[Adresse\]$/u);
    expect(p.segments[1]?.text).toBe('und dann weiter ohne Ende bis zum Tor');
    expect(JSON.stringify(p.segments)).not.toMatch(/26721|Nordhafen|Speicher/u);
  });

  it('keeps a name cut after „Dr.“ whole in the segment it starts in, and the ids with or without it listed', () => {
    const tail =
      'Das hat Frau Dr. Beispiel so entschieden und dabei bleibt es auch ohne Ende bis zum Tor';
    const p = long(tail);
    expect(p.segments[0]?.text).toMatch(/Das hat \[Inventurleitung\]$/u);
    expect(p.segments[1]?.text).toMatch(/^so entschieden/u);
    expect(JSON.stringify(p.segments)).not.toMatch(/\bBeispiel\b/u);
    const unlisted = long(tail, FIXTURE_ROLES.replace(/names:\n {2}- .*\n/u, ''));
    expect(ids(unlisted)).toEqual(ids(p));
    expect(unlisted.segmentation).toBe(p.segmentation);
  });
});

describe('segment ids that never move with the name lists', () => {
  it('splits the fixture’s long turn, ids only from the raw text and the speakers', async () => {
    const p = await prepared(FIXTURE_ROLES);
    expect(p.segments).toHaveLength(19);
    expect(p.segments[11]?.text.length).toBeGreaterThan(1300);
    expect(p.segments[12]?.text).toMatch(/^Insgesamt/u);
  });

  it('keeps every id, start and the segmentation when a name, a literal or an omit is added', async () => {
    const base = await prepared(FIXTURE_ROLES);
    const grown = await prepared(
      FIXTURE_ROLES.replace(
        'names:\n',
        'names:\n  - Klaus\n  - { name: Erica Musterman, role: Lagerleitung }\n  - Inventur\n',
      )
        .replace('mask: [Projekt Falke]', 'mask: [Projekt Falke, Zykluszählungen, Stichtag]')
        .concat('omit:\n  src-nordwind-lager-01: [T16, T2]\n'),
    );
    expect(ids(grown)).toEqual(ids(base));
    expect(grown.segmentation).toBe(base.segmentation);
    // the texts changed: the first name, the literal, the omitted segments
    expect(base.segments[15]?.text).toContain('Klaus');
    expect(grown.segments[15]?.text).toBe('[ausgelassen]');
    expect(grown.segments[11]?.text).not.toMatch(/Klaus|Zykluszählungen|Stichtag\b/u);
    expect(grown.counts.omitted).toBe(2);
  });

  it('changes the segmentation when a label moves between notSpeakers and speakers', async () => {
    const base = await prepared(FIXTURE_ROLES);
    const moved = await prepared(
      FIXTURE_ROLES.replace('notSpeakers: [Wichtig]', '').replace(
        'speakers:\n',
        'speakers:\n  "Wichtig":\n    role: Hinweis\n',
      ),
    );
    expect(moved.segmentation).not.toBe(base.segmentation);
    expect(moved.segments.length).toBe(base.segments.length + 1);
  });

  it('warns `omit-unknown` for an omitted id the transcript does not have', async () => {
    const p = await prepared(FIXTURE_ROLES.concat('omit:\n  src-nordwind-lager-01: [T99]\n'));
    expect(p.warnings).toContainEqual({ code: 'omit-unknown', entry: 'omit[0][0]' });
    // another source's list does not apply
    const other = await prepared(FIXTURE_ROLES.concat('omit:\n  src-other: [T1]\n'));
    expect(other.counts.omitted).toBe(0);
  });
});

describe('a re-run (the CLI)', () => {
  it('rewrites the same transcript, and refuses `segments-changed` when a facts file cites it', async () => {
    const w = await transcriptWorkspace();
    const args = ['prep', w.input('2026-10-27-lager.vtt'), '--workspace', w.ws];
    const first = await transcriptPrep(args);
    expect(first.json).toMatchObject({ rewritten: false, segments: 19 });
    const sourceId = String(first.json['sourceId']);
    // a name added: same ids, rewritten
    const rolesFile = path.join(w.transcripts, 'roles.yaml');
    const yaml = await readFile(rolesFile, 'utf8');
    await writeFile(rolesFile, yaml.replace('names:\n', 'names:\n  - Klaus\n'));
    expect((await transcriptPrep(args)).json).toMatchObject({ rewritten: true, segments: 19 });
    // a facts file cites it; then a speaker change is refused, a name change is not
    await mkdir(path.join(w.interviews, 'facts'), { recursive: true });
    await writeFile(
      path.join(w.interviews, 'facts', '2026-10-27-lager.facts.yaml'),
      `format: analyzr-interview-facts/1\nsources: [${sourceId}]\n`,
    );
    await writeFile(
      rolesFile,
      yaml
        .replace('notSpeakers: [Wichtig]', '')
        .replace('speakers:\n', 'speakers:\n  "Wichtig":\n    role: Hinweis\n'),
    );
    const refused = await transcriptPrep(args);
    expect(refused).toMatchObject({ code: 1 });
    expect(refused.json).toMatchObject({
      refused: 'segments-changed',
      sourceId,
      facts: ['interviews/facts/2026-10-27-lager.facts.yaml'],
    });
    await writeFile(
      rolesFile,
      yaml.replace('mask: [Projekt Falke]', 'mask: [Projekt Falke, Rampe]'),
    );
    expect(await transcriptPrep(args)).toMatchObject({ code: 0, json: { rewritten: true } });
  });
});
