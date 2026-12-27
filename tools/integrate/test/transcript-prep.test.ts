// transcript-prep from source (src/cli/transcript-prep.ts; M6 S6 §3): the golden prepared
// transcripts (rewrite them with ANALYZR_UPDATE_GOLDEN=1) and their pin PREP_OUTPUTS, the same
// bytes on every run, one conversation in five shapes giving the same segments, `guard`, every
// refusal with its exit code, and the privacy sweep: no name, e-mail address, phone number, IBAN,
// address or number of the fixtures in any output, on stdout or stderr, also for each refusal;
// no published hash a guess of a masked span can be tested against (they are keyed with the
// workspace's key). Plus the sources' own guard over everything the entry imports: no network
// built-in, no environment, no clock, also with the yaml dependency's debug switches set, and the
// other scripts (D7, R57) leaving the prepared workspace's transcripts/ to this one. The bundle
// (scripts/transcript-prep.mjs, plugin 0.1.7) is pinned by the drift test's transcript-prep
// block, as every bundle is.
import { execFile, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import {
  chmod,
  copyFile,
  link,
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import { describe, expect, it } from 'vitest';

import { CANARY_TEXT, deniesTranscripts, LOCKED_FOLDERS } from '../src/transcript/guard.ts';
import { keyText } from '../src/transcript/key.ts';
import { isMask } from '../src/transcript/workspace.ts';
import { TRANSCRIPT_PREP_VERSION } from '../src/version.ts';

import { PACKAGE_ROOT, REPO_ROOT, tempDir } from './support.ts';
import {
  CONVERSATION,
  GOLDEN_PREPS,
  NOTES_FILE,
  PREPARED_GOLDENS,
  secretsIn,
  transcriptPrep,
  transcriptWorkspace,
  type Ran,
  type TranscriptWorkspace,
} from './transcript-support.ts';

/**
 * Per TRANSCRIPT_PREP_VERSION, the sha256 of the golden prepared transcripts ({@link goldenDigest}):
 * a change to what the script writes for the same transcript and role file needs a new version
 * in src/version.ts (and the privacy review of the S6 plan §12).
 */
const PREP_OUTPUTS: Readonly<Record<string, string>> = {
  '0.1.0': '754712c9b687d81c2937e838f5511559e42d1a6bdfe6760e3ce77cc0521bf816',
  '0.2.0': '53275f94b44d5134dbcfa47d3f93831df003a61bfafe25bc1bbb52235a0cc10a',
};

const UPDATE = process.env['ANALYZR_UPDATE_GOLDEN'] === '1';

/** sha256 over the golden files' relative paths and bytes. */
async function goldenDigest(): Promise<string> {
  const hash = createHash('sha256');
  const files = (await readdir(PREPARED_GOLDENS, { recursive: true, withFileTypes: true }))
    .filter((e) => e.isFile())
    .map((e) =>
      path.relative(PREPARED_GOLDENS, path.join(e.parentPath, e.name)).split(path.sep).join('/'),
    )
    .sort();
  for (const file of files) {
    hash
      .update(`${file}\0`)
      .update(await readFile(path.join(PREPARED_GOLDENS, file)))
      .update('\0');
  }
  return hash.digest('hex');
}

const OUTPUTS = ['transcript.md', 'transcript.json', 'prep.json'] as const;

/** Runs prep on `input` (below transcripts/) in `w`. */
const prep = (w: TranscriptWorkspace, input: string, ...args: string[]) =>
  transcriptPrep(['prep', w.input(input), '--workspace', w.ws, ...args]);

/** The files prep wrote for `sourceId`. */
async function outputs(w: TranscriptWorkspace, sourceId: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const f of OUTPUTS) out[f] = await readFile(path.join(w.interviews, sourceId, f), 'utf8');
  return out;
}

/** Expects the run refused with `code`, its output naming nothing of the transcripts. */
const refused = async (r: Promise<Ran>, code: string): Promise<Ran> => {
  const ran = swept(await r);
  expect(ran, ran.stdout + ran.stderr).toMatchObject({ code: 1, json: { refused: code } });
  return ran;
};

interface Segment {
  id: string;
  role: string;
  start: string | null;
  text: string;
}
const segmentsOf = (json: string) => (JSON.parse(json) as { segments: Segment[] }).segments;

/** The privacy sweep of one run: nothing of the fixtures' people on stdout or stderr. */
function swept(r: Ran): Ran {
  expect(secretsIn(r.stdout + r.stderr), r.stdout + r.stderr).toEqual([]);
  return r;
}

describe('the golden prepared transcripts', () => {
  it.each(GOLDEN_PREPS.map((g) => [g.name, g] as const))('%s', async (name, golden) => {
    const w = await transcriptWorkspace();
    const r = swept(await prep(w, golden.input, ...golden.args));
    expect(r, r.stderr).toMatchObject({ code: 0, stderr: '', json: { sourceId: name } });
    const written = await outputs(w, name);
    for (const f of OUTPUTS) {
      const golden = path.join(PREPARED_GOLDENS, name, f);
      if (UPDATE) {
        await mkdir(path.dirname(golden), { recursive: true });
        await writeFile(golden, written[f] ?? '');
      }
      expect(written[f], f).toBe(await readFile(golden, 'utf8'));
      expect(secretsIn(written[f] ?? ''), f).toEqual([]);
    }
    // prep.json holds counts and codes only
    const counts = JSON.parse(written['prep.json'] ?? '') as Record<string, unknown>;
    expect(Object.keys(counts)).toEqual([
      'format',
      'sourceId',
      'prepVersion',
      'inputFormat',
      'cues',
      'turns',
      'segments',
      'omitted',
      'speakers',
      'masked',
      'warnings',
    ]);
    expect(JSON.stringify(counts)).not.toMatch(/Lager|Inventur|Moderation|Disposition/u);
  });

  it('pins what the script writes per TRANSCRIPT_PREP_VERSION', async () => {
    const digest = await goldenDigest();
    expect(
      digest,
      `transcript-prep ${TRANSCRIPT_PREP_VERSION} wrote other files before: bump TRANSCRIPT_PREP_VERSION in src/version.ts (the privacy review of the S6 plan §12 follows) and add {'<new version>': '${digest}'} to PREP_OUTPUTS`,
    ).toBe(PREP_OUTPUTS[TRANSCRIPT_PREP_VERSION]);
  });

  it('keeps the known limits unmasked, as the reference note says: a first name alone, a remark about a person', async () => {
    const md = await readFile(
      path.join(PREPARED_GOLDENS, 'src-2026-10-27-01', 'transcript.md'),
      'utf8',
    );
    expect(md).toContain('Der Klaus aus dem Versand hilft beim Zählen');
    expect(md).toContain('Der Klaus ist seit drei Wochen krank.');
    // and what stays because it is no name: „Lager“, „Handel“, „max.“, „zum Beispiel“, „Interview“
    for (const kept of [
      'das Lager',
      'Im Handel',
      'max. 3 Tage',
      'zum Beispiel',
      'das Interview',
      'Nordwind',
      '31.12.',
      '2.500 Euro',
      '25.000 Artikel',
    ]) {
      expect(md, kept).toContain(kept);
    }
  });
});

describe('prep', () => {
  it('writes the same bytes on every run, from any folder, and rewrites its own files', async () => {
    const [a, b] = [await transcriptWorkspace(), await transcriptWorkspace()];
    const ra = await prep(a, '2026-10-27-lager.vtt');
    const rb = await transcriptPrep(
      ['prep', b.input('2026-10-27-lager.vtt'), '--workspace', b.ws],
      {
        cwd: await tempDir(),
      },
    );
    const id = String(ra.json['sourceId']);
    expect(id).toMatch(/^src-[0-9a-f]{12}$/u);
    expect(rb.json['sourceId']).toBe(id);
    expect(await outputs(a, id)).toEqual(await outputs(b, id));
    const again = await prep(a, '2026-10-27-lager.vtt');
    expect(again.json).toMatchObject({ rewritten: true });
    expect(await outputs(a, id)).toEqual(await outputs(b, id));
  });

  it('publishes no hash a guess of a masked value could be tested against: only HMACs under the workspace’s key', async () => {
    const paragraphs = (name: string, number: string) => [
      `Rückfragen zur Inventur gehen an Herrn ${name}.`,
      `Die Personalnummer ${number} steht auf dem Lieferschein.`,
    ];
    const file = 'notes/2026-11-04-notiz.txt';
    const runs: { w: TranscriptWorkspace; raw: Buffer; out: Record<string, string> }[] = [];
    // (a masked value of another length and one of the same length)
    for (const [name, number] of [
      ['Kowalczyk', '4711023'],
      ['Kowalski', '4711024'],
    ] as const) {
      const w = await transcriptWorkspace();
      const raw = Buffer.from(`${paragraphs(name, number).join('\n\n')}\n`);
      await writeFile(w.input(file), raw);
      const r = swept(await prep(w, file, '--source-id', 'src-0001'));
      expect(r, r.stdout).toMatchObject({ code: 0 });
      runs.push({ w, raw, out: await outputs(w, 'src-0001') });
    }
    const [a, b] = runs as [(typeof runs)[0], (typeof runs)[0]];
    expect(b.out['transcript.md']).toBe(a.out['transcript.md']);
    expect(b.out['prep.json']).toBe(a.out['prep.json']);
    expect(a.out['transcript.md']).toContain('gehen an [Person].');
    type Record_ = { inputHmac: string; segmentation: string; [k: string]: unknown };
    const json = (r: (typeof runs)[0]) => JSON.parse(r.out['transcript.json'] ?? '') as Record_;
    const rest = ({ inputHmac: _i, segmentation: _s, ...other }: Record_) => other;
    expect(rest(json(b))).toEqual(rest(json(a)));
    // what differs is keyed: neither is the plain sha256 of the raw bytes or of the segments
    const sha = (x: string | Buffer) => createHash('sha256').update(x).digest('hex');
    const [p1, p2] = paragraphs('Kowalczyk', '4711023') as [string, string];
    expect(json(a).inputHmac).toMatch(/^[0-9a-f]{64}$/u);
    expect(json(a).inputHmac).not.toBe(sha(a.raw));
    expect(json(a).segmentation).not.toBe(
      sha(`T1\t0\t0\t${p1.length}\t${p1}\nT2\t1\t0\t${p2.length}\t${p2}\n`),
    );
    expect(JSON.stringify(json(a))).not.toContain('inputSha256');
    // the default source id: keyed as well, the same under the same key, another under another
    const id = async (w: TranscriptWorkspace) =>
      String((await prep(w, file, '--date', '2026-11-04')).json['sourceId']);
    const idA = await id(a.w);
    expect(idA).toMatch(/^src-[0-9a-f]{12}$/u);
    expect(sha(a.raw).startsWith(idA.slice(4))).toBe(false);
    const same = await transcriptWorkspace();
    await writeFile(same.input(file), a.raw);
    expect(await id(same)).toBe(idA);
    const rekeyed = await transcriptWorkspace();
    await writeFile(rekeyed.input(file), a.raw);
    await writeFile(
      path.join(rekeyed.transcripts, '.analyzr-key'),
      keyText(new Uint8Array(32).fill(7)),
    );
    expect(await id(rekeyed)).not.toBe(idA);
  }, 60_000);

  it('creates the key when the workspace has none, keeps it, and refuses a damaged one', async () => {
    const w = await transcriptWorkspace();
    const keyFile = path.join(w.transcripts, '.analyzr-key');
    await rm(keyFile);
    const first = swept(await prep(w, '2026-10-27-lager.vtt'));
    expect(first).toMatchObject({ code: 0 });
    expect((await stat(keyFile)).mode & 0o777).toBe(0o600);
    const key = await readFile(keyFile, 'utf8');
    // (never printed)
    expect(first.stdout).not.toContain(key.split('\n')[2] ?? '-');
    const again = await prep(w, '2026-10-27-lager.vtt');
    expect(again.json).toMatchObject({ sourceId: first.json['sourceId'], rewritten: true });
    expect(await readFile(keyFile, 'utf8')).toBe(key);
    await writeFile(keyFile, 'analyzr-key/1\nkaputt\n');
    expect(swept(await prep(w, '2026-10-27-lager.vtt')).json).toMatchObject({
      refused: 'key-invalid',
    });
  });

  it('prints its JSON only, also with the yaml switches LOG_TOKENS and LOG_STREAM set', async () => {
    const env = { LOG_TOKENS: '1', LOG_STREAM: '1' };
    const [w, plain] = [await transcriptWorkspace(), await transcriptWorkspace()];
    const args = (x: TranscriptWorkspace) => [
      'prep',
      x.input('2026-10-27-lager.vtt'),
      '--workspace',
      x.ws,
      '--source-id',
      'src-0002',
    ];
    const r = swept(await transcriptPrep(args(w), { env }));
    expect(r).toMatchObject({ code: 0, stderr: '' });
    expect(JSON.parse(r.stdout)).toMatchObject({ sourceId: 'src-0002' });
    expect(r.stdout).not.toMatch(/Lagerleitung|Inventurleitung|Disposition|^\|/mu);
    await transcriptPrep(args(plain));
    expect(await outputs(w, 'src-0002')).toEqual(await outputs(plain, 'src-0002'));
    // scan reads the role file too
    await mkdir(path.join(w.interviews, 'facts'));
    const facts = path.join(w.interviews, 'facts', 'a.facts.yaml');
    await writeFile(facts, 'format: analyzr-interview-facts/1\nnotes: [Inventur]\n');
    const s = swept(await transcriptPrep(['scan', '--workspace', w.ws, facts], { env }));
    expect(s).toMatchObject({ code: 0, stderr: '' });
    expect(JSON.parse(s.stdout)).toMatchObject({ clean: true });
    expect(s.stdout).not.toMatch(/Lagerleitung|Inventurleitung|^\|/mu);
  });

  it('gives one conversation the same segments in all five shapes, and in UTF-16 or with CRLF', async () => {
    const w = await transcriptWorkspace();
    const vtt = await readFile(w.input(CONVERSATION[0]), 'utf8');
    const le = Buffer.concat([
      Buffer.from([0xff, 0xfe]),
      Buffer.from(vtt.replace(/\n/gu, '\r\n'), 'utf16le'),
    ]);
    await writeFile(w.input('2026-10-27-lager-utf16.vtt'), le);
    const all: Segment[][] = [];
    for (const input of [...CONVERSATION, '2026-10-27-lager-utf16.vtt']) {
      const r = swept(await prep(w, input));
      expect(r, input).toMatchObject({ code: 0, json: { segments: 19, roles: 3 } });
      all.push(segmentsOf((await outputs(w, String(r.json['sourceId'])))['transcript.json'] ?? ''));
    }
    const [first, ...rest] = all;
    const text = (s: Segment[] | undefined) => (s ?? []).map((x) => [x.id, x.role, x.text]);
    for (const other of rest) expect(text(other)).toEqual(text(first));
    // the start times as written: VTT, Zoom and [hh:mm:ss] agree; the speaker lines give m:ss
    const starts = (s: Segment[] | undefined) => (s ?? []).map((x) => x.start);
    expect(starts(all[1])).toEqual(starts(first));
    expect(starts(all[2])).toEqual(starts(first));
    expect(starts(all[3])?.slice(0, 3)).toEqual(['00:03', '00:09', '00:16']);
    // Teams' older text export: its `h:m:s.t --> …` lines are starts, never text
    expect(starts(all[4])).toEqual(starts(first));
    expect(JSON.stringify(all[4])).not.toContain('-->');
  }, 60_000);

  it('reads a WebVTT file with blank lines or spaces before WEBVTT as WebVTT, also below notes/', async () => {
    const w = await transcriptWorkspace();
    const zoom = await readFile(w.input(CONVERSATION[1]), 'utf8');
    const plain = await prep(w, CONVERSATION[1]);
    const golden = segmentsOf(
      (await outputs(w, String(plain.json['sourceId'])))['transcript.json'] ?? '',
    );
    for (const [name, lead] of [
      ['2026-11-01-blank.vtt', '\n'],
      ['2026-11-01-space.vtt', ' '],
    ] as const) {
      await writeFile(w.input(name), lead + zoom);
      const r = swept(await prep(w, name));
      expect(r.json, name).toMatchObject({ inputFormat: 'vtt', segments: 19 });
      const got = segmentsOf(
        (await outputs(w, String(r.json['sourceId'])))['transcript.json'] ?? '',
      );
      expect(got).toEqual(golden);
    }
    // the title (which can name people), cue numbers and timing lines never reach a segment
    const titled = zoom.replace('WEBVTT', '\nWEBVTT - Interview mit Sabine Musterfrau');
    await writeFile(w.input('2026-11-01-titel.vtt'), titled);
    const t = swept(await prep(w, '2026-11-01-titel.vtt'));
    const out = await outputs(w, String(t.json['sourceId']));
    for (const f of OUTPUTS) expect(out[f], f).not.toMatch(/Musterfrau|WEBVTT/u);
    expect(JSON.stringify(segmentsOf(out['transcript.json'] ?? ''))).not.toContain('-->');
    // below notes/, auto reads WebVTT as WebVTT; --format notes is refused
    await mkdir(w.input('notes/x'), { recursive: true });
    await writeFile(w.input('notes/2026-11-01-titel.vtt'), titled);
    expect(swept(await prep(w, 'notes/2026-11-01-titel.vtt')).json).toMatchObject({
      inputFormat: 'vtt',
    });
    const asNotes = swept(await prep(w, '2026-11-01-titel.vtt', '--format', 'notes'));
    expect(asNotes.json).toMatchObject({ refused: 'format-mismatch' });
    // cues without the WEBVTT line are refused; an arrow in a sentence is fine
    await writeFile(w.input('cues.txt'), zoom.replace(/^WEBVTT\n\n/u, ''));
    expect(swept(await prep(w, 'cues.txt')).json).toMatchObject({ refused: 'srt' });
    await writeFile(
      w.input('stimmen.txt'),
      '00:00:01.000 --> 00:00:02.000\n<v Erika Mustermann (Nordwind Handel GmbH)>Hallo.</v>\n',
    );
    for (const format of ['auto', 'text', 'notes']) {
      expect(swept(await prep(w, 'stimmen.txt', '--format', format)).json, format).toMatchObject({
        refused: 'format-mismatch',
      });
    }
    await writeFile(
      w.input('pfeil.txt'),
      '[00:00:01] Max Mustermann: Der Ablauf:\nWareneingang --> Kommissionierung\n',
    );
    expect(swept(await prep(w, 'pfeil.txt')).code).toBe(0);
  }, 90_000);

  it('stops at a speaker the reader used to pass into the text: a one-off lower-case label, a long one, a phone number', async () => {
    const w = await transcriptWorkspace();
    await writeFile(
      w.input('2026-11-02-zoom.vtt'),
      [
        'WEBVTT',
        '',
        '1',
        '00:00:01.000 --> 00:00:04.000',
        'Interview (Miragon): Wer prüft den Wareneingang?',
        '',
        '2',
        '00:00:05.000 --> 00:00:08.000',
        'Erika Mustermann (Nordwind Handel GmbH): Das mache ich mit dem Lager.',
        '',
        '3',
        '00:00:09.000 --> 00:00:11.000',
        'jana.beispiel: Und ich zähle bei der Inventur.',
        '',
        '4',
        '00:00:12.000 --> 00:00:13.000',
        '+49 30 23125001: Das Avis kommt von uns.',
        '',
        '5',
        '00:00:14.000 --> 00:00:15.000',
        'Max Mustermann (Nordwind Handel GmbH & Co. KG) - Leitung Disposition: Genau.',
        '',
      ].join('\n'),
    );
    const r = swept(await prep(w, '2026-11-02-zoom.vtt'));
    expect(r.json).toMatchObject({ refused: 'unmapped-speakers', unmapped: 3, added: 3 });
    expect(r.stdout).not.toMatch(/jana|23125001|Leitung/iu);
    const file = path.join(w.transcripts, 'roles.yaml');
    const listed = await readFile(file, 'utf8');
    for (const label of [
      'jana.beispiel',
      '+49 30 23125001',
      'Max Mustermann (Nordwind Handel GmbH & Co. KG) - Leitung Disposition',
    ]) {
      expect(listed).toContain(`  ${JSON.stringify(label)}:\n    role:\n`);
    }
    await writeFile(
      file,
      listed
        .replace('"jana.beispiel":\n    role:', '"jana.beispiel":\n    role: Inventurleitung')
        .replace('"+49 30 23125001":\n    role:', '"+49 30 23125001":\n    role: Spedition')
        .replace(
          '"Max Mustermann (Nordwind Handel GmbH & Co. KG) - Leitung Disposition":\n    role:',
          '"Max Mustermann (Nordwind Handel GmbH & Co. KG) - Leitung Disposition":\n    role: Disposition',
        ),
    );
    const ok = swept(await prep(w, '2026-11-02-zoom.vtt'));
    expect(ok.json).toMatchObject({ segments: 5, roles: 5 });
    const out = await outputs(w, String(ok.json['sourceId']));
    for (const f of OUTPUTS) {
      expect(secretsIn(out[f] ?? ''), f).toEqual([]);
      expect(out[f], f).not.toMatch(/jana|beispiel|23125001|Leitung Disposition/iu);
    }
    expect(segmentsOf(out['transcript.json'] ?? '').map((s) => [s.id, s.role, s.text])).toEqual([
      ['T1', 'Moderation', 'Wer prüft den Wareneingang?'],
      ['T2', 'Lagerleitung', 'Das mache ich mit dem Lager.'],
      ['T3', 'Inventurleitung', 'Und ich zähle bei der Inventur.'],
      ['T4', 'Spedition', 'Das Avis kommt von uns.'],
      ['T5', 'Disposition', 'Genau.'],
    ]);
  });

  it('stops at a label in a strong position whatever it looks like, appends it whole, and masks nothing of it after (F2, R15, R30)', async () => {
    const w = await transcriptWorkspace();
    const labels = [
      'Hans Beispiel M.A.',
      'Mustermann, Jana, Dipl.-Ing.',
      '01 - Otto Normalverbraucher',
      'jana.beispiel@nordwind-handel.de',
      'Petra Probe (Nordwind Handel GmbH & Co. KG, Standort Nordhafen, Lager und Logistik Abteilung Süd)',
      'Klara Test!',
      'Erika Mustermann (Lager: Versand)',
    ];
    const roleOf = [
      'Schulung',
      'Rampenplanung',
      'Gruppenraum',
      'Inventur',
      'Außenstelle',
      'Prüfung',
      'Versand',
    ];
    await writeFile(
      w.input('2026-11-21-leak.txt'),
      labels
        .flatMap((l, i) => [
          `[00:00:${String(i * 6 + 1).padStart(2, '0')}] Interview (Miragon): Und weiter?`,
          `[00:00:${String(i * 6 + 3).padStart(2, '0')}] ${l}: Ich erkläre den Wareneingang.`,
        ])
        .join('\n'),
    );
    const r = swept(await prep(w, '2026-11-21-leak.txt', '--source-id', 'src-0003-01'));
    expect(r.json).toMatchObject({ refused: 'unmapped-speakers', unmapped: 7, added: 7 });
    expect(r.stdout).not.toMatch(/Hans|Otto|Petra|Klara|Dipl/u);
    const file = path.join(w.transcripts, 'roles.yaml');
    let listed = await readFile(file, 'utf8');
    labels.forEach((l, i) => {
      const entry = `  ${JSON.stringify(l)}:\n    role:\n`;
      expect(listed, l).toContain(entry);
      listed = listed.replace(entry, `  ${JSON.stringify(l)}:\n    role: ${roleOf[i] ?? ''}\n`);
    });
    // (no partial label: „Erika Mustermann (Lager“ is never appended)
    expect(listed).not.toContain('"Erika Mustermann (Lager"');
    await writeFile(file, listed);
    const ok = swept(await prep(w, '2026-11-21-leak.txt', '--source-id', 'src-0003-01'));
    expect(ok.json, ok.stdout).toMatchObject({ segments: 14 });
    const out = await outputs(w, 'src-0003-01');
    for (const f of OUTPUTS) {
      expect(out[f], f).not.toMatch(
        /Hans|Otto|Normalverbraucher|Petra|Probe|Klara|Dipl|M\.A\.|jana/iu,
      );
    }
    expect(
      segmentsOf(out['transcript.json'] ?? '')
        .filter((_, i) => i % 2 === 1)
        .map((x) => [x.role, x.text]),
    ).toEqual(roleOf.map((role) => [role, 'Ich erkläre den Wareneingang.']));
  });

  it('removes invisible characters in text and notes, so a name split by them is masked', async () => {
    const w = await transcriptWorkspace();
    await writeFile(
      w.input('2026-11-03-unsichtbar.txt'),
      '[00:00:01] Max Mustermann: Frag Ja\u200bna Beispiel, oder Eri\u00adka Muster\u200emann.\n[00:00:05] Erika Mustermann (Nordwind Handel GmbH): Ja\u2060na weiss das.\n',
    );
    await writeFile(
      w.input('notes/2026-11-03-unsichtbar.txt'),
      'Laut Ja\u200bna Beispiel und Frau Bei\u00adspiel bucht Eri\u200dka.\n',
    );
    const text = swept(await prep(w, '2026-11-03-unsichtbar.txt'));
    const notes = swept(await prep(w, 'notes/2026-11-03-unsichtbar.txt'));
    const t = await outputs(w, String(text.json['sourceId']));
    const n = await outputs(w, String(notes.json['sourceId']));
    expect(segmentsOf(t['transcript.json'] ?? '').map((s) => s.text)).toEqual([
      'Frag [Inventurleitung], oder [Lagerleitung].',
      '[Inventurleitung] weiss das.',
    ]);
    expect(segmentsOf(n['transcript.json'] ?? '').map((s) => s.text)).toEqual([
      'Laut [Inventurleitung] und [Inventurleitung] bucht [Lagerleitung].',
    ]);
    for (const f of OUTPUTS) {
      for (const o of [t, n]) {
        expect(o[f], f).not.toMatch(/\p{Cf}/u);
        expect(secretsIn(o[f] ?? ''), f).toEqual([]);
      }
    }
  });

  it('takes the date from the file name or --date, and prints counts and paths only', async () => {
    const w = await transcriptWorkspace();
    // (below transcripts/notes/, `auto` reads own notes)
    const r = swept(await prep(w, NOTES_FILE, '--date', '2026-10-29'));
    expect(r.json).toMatchObject({ inputFormat: 'notes', roles: 1, omitted: 0, rewritten: false });
    const md = (await outputs(w, String(r.json['sourceId'])))['transcript.md'] ?? '';
    expect(md).toContain('Gespräch vom 29.10.2026');
    await writeFile(w.input('lager.txt'), await readFile(w.input('2026-10-27-lager.txt')));
    const undated = await prep(w, 'lager.txt');
    expect((await outputs(w, String(undated.json['sourceId'])))['transcript.json']).toContain(
      '"date": null',
    );
    expect((await prep(w, NOTES_FILE, '--date', '2026-02-30')).code).toBe(2);
  });

  it('lists unmapped speakers in a new role file, then appends new ones, and writes nothing else', async () => {
    const w = await transcriptWorkspace({ roles: false });
    const r = swept(await prep(w, '2026-10-27-lager.vtt'));
    expect(r).toMatchObject({
      code: 1,
      json: {
        refused: 'unmapped-speakers',
        unmapped: 4,
        added: 4,
        roles: 'transcripts/roles.yaml',
      },
    });
    await expect(readdir(w.interviews)).rejects.toThrow();
    const template = await readFile(path.join(w.transcripts, 'roles.yaml'), 'utf8');
    expect(template).toContain('  "Erika Mustermann (Nordwind Handel GmbH)":\n    role:\n');
    expect(template).toContain('  "Wichtig":\n    role:\n');
    // roles filled in, a speaker of another transcript missing: appended, never changed
    const filled = template
      .replace(
        '"Interview (Miragon)":\n    role:',
        '"Interview (Miragon)":\n    role: Moderation\n    parts: false',
      )
      .replace(
        '"Erika Mustermann (Nordwind Handel GmbH)":\n    role:',
        '"Erika Mustermann (Nordwind Handel GmbH)":\n    role: Lagerleitung',
      )
      .replace('"Max Mustermann":\n    role:', '"Max Mustermann":\n    role: Disposition')
      .replace('  "Wichtig":\n    role:\n', '')
      .replace('notSpeakers: []', 'notSpeakers: [Wichtig]');
    await writeFile(path.join(w.transcripts, 'roles.yaml'), filled);
    expect(swept(await prep(w, '2026-10-27-lager.vtt')).code).toBe(0);
    await writeFile(
      w.input('2026-10-28-versand.vtt'),
      'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n<v Kowalski, Piotr>Hallo.\n',
    );
    const more = swept(await prep(w, '2026-10-28-versand.vtt'));
    expect(more.json).toMatchObject({ refused: 'unmapped-speakers', unmapped: 1, added: 1 });
    const after = await readFile(path.join(w.transcripts, 'roles.yaml'), 'utf8');
    expect(after.startsWith(filled.replace(/\nnames: \[\]\n[\s\S]*$/u, ''))).toBe(true);
    expect(after).toContain('  "Kowalski, Piotr":\n    role:\n');
    // a role still empty: counted, nothing appended twice
    const again = swept(await prep(w, '2026-10-28-versand.vtt'));
    expect(again.json).toMatchObject({
      refused: 'unmapped-speakers',
      unmapped: 1,
      added: 0,
      roleless: ['speakers[3]'],
    });
    expect(await readFile(path.join(w.transcripts, 'roles.yaml'), 'utf8')).toBe(after);
  });

  it('appends new labels to a role file saved on Windows (CRLF, a comment after speakers:)', async () => {
    // R59
    const w = await transcriptWorkspace({ roles: false });
    const file = path.join(w.transcripts, 'roles.yaml');
    const before = 'format: analyzr-roles/1\r\nspeakers: # die Sprecher\r\nnames: []\r\n';
    await writeFile(file, before);
    const r = swept(await prep(w, '2026-10-27-lager.vtt'));
    expect(r.json).toMatchObject({ refused: 'unmapped-speakers', unmapped: 4, added: 4 });
    const after = await readFile(file, 'utf8');
    expect(after.startsWith('format: analyzr-roles/1\r\nspeakers: # die Sprecher\r\n')).toBe(true);
    expect(after).toContain('  "Max Mustermann":\r\n    role:\r\n');
    expect(after.replace(/\r\n/gu, '')).not.toContain('\n');
  });

  it('masks the people of labels whose name is not first, and of short or transliterated names', async () => {
    // R54, R55, R4: labels as meeting tools write them for guests and devices
    const w = await transcriptWorkspace();
    await writeFile(
      path.join(w.transcripts, 'roles.yaml'),
      [
        'format: analyzr-roles/1',
        'speakers:',
        '  "Interview":',
        '    role: Moderation',
        '    parts: false',
        '  "Gast (Erika Mustermann)":',
        '    role: Lagerleitung',
        '  "Max\'s iPhone":',
        '    role: Disposition',
        '  "Bo":',
        '    role: Versand',
        'names:',
        '  - { name: Jana Beispiel, role: Inventurleitung }',
        '',
      ].join('\n'),
    );
    await writeFile(
      w.input('2026-11-02-gespraech.vtt'),
      [
        'WEBVTT',
        '',
        '00:00:01.000 --> 00:00:04.000',
        '<v Interview>Danke, Erika Mustermann. Und Max, wie lange? Frag am besten JANA, sagt Bo.</v>',
        '',
        '00:00:05.000 --> 00:00:08.000',
        '<v Gast (Erika Mustermann)>Höchstens 3 Tage. Das weiß am ehesten Erika, zum Beispiel.</v>',
        '',
        '00:00:09.000 --> 00:00:11.000',
        "<v Max's iPhone>Genau, Bo und Frau Beispiel zählen.</v>",
        '',
      ].join('\n'),
    );
    const r = swept(await prep(w, '2026-11-02-gespraech.vtt'));
    expect(r.json, r.stdout).toMatchObject({ segments: 3 });
    const out = await outputs(w, String(r.json['sourceId']));
    expect(segmentsOf(out['transcript.json'] ?? '').map((s) => [s.role, s.text])).toEqual([
      [
        'Moderation',
        'Danke, [Lagerleitung]. Und [Disposition], wie lange? Frag am besten [Inventurleitung], sagt [Versand].',
      ],
      ['Lagerleitung', 'Höchstens 3 Tage. Das weiß am ehesten [Lagerleitung], zum Beispiel.'],
      ['Disposition', 'Genau, [Versand] und [Inventurleitung] zählen.'],
    ]);
    for (const f of OUTPUTS) {
      expect(secretsIn(out[f] ?? ''), f).toEqual([]);
      expect(out[f], f).not.toMatch(/\bBo\b|JANA|iPhone/u);
    }
  });

  it('warns `no-names-listed` for notes without a role file, and `synced-folder` in a Git repository', async () => {
    const w = await transcriptWorkspace({ roles: false });
    const r = swept(await prep(w, NOTES_FILE, '--format', 'notes'));
    expect(r.json).toMatchObject({ warnings: { items: [{ code: 'no-names-listed' }] } });
    await mkdir(path.join(path.dirname(w.ws), '.git'));
    const s = await prep(w, NOTES_FILE, '--format', 'notes');
    expect(s.json).toMatchObject({
      warnings: { items: [{ code: 'no-names-listed' }, { code: 'synced-folder' }] },
    });
    // (the workspace's place is no part of prep.json: the goldens hold on any machine)
    const json = (await outputs(w, String(s.json['sourceId'])))['prep.json'] ?? '';
    expect(json).not.toContain('synced-folder');
  });

  it('masks the shapes the review found leaking, end to end, and keeps the process content', async () => {
    const w = await transcriptWorkspace();
    const erika = 'Erika Mustermann (Nordwind Handel GmbH)';
    await writeFile(
      w.input('2026-11-02-wareneingang.txt'),
      [
        `[00:00:01] ${erika}: Das prüft Frau Dr. med. Kowalski, die Waage Herr Dr.-Ing. Nowak, die Rampe Herr Dipl.-Ing. Lewandowski.`,
        '[00:00:09] Interview (Miragon): Und die Freigabe?',
        `[00:00:12] ${erika}: Den Wareneingang prüft Herr von Bergen, die Freigabe macht Frau Hanna Maria Wolff.`,
        '[00:00:20] Interview (Miragon): Wohin geht die Ware?',
        `[00:00:23] ${erika}: Lieferung an die Karl-Marx-Straße 12, 26721 Nordhafen, Rechnungen an die Friedrich-Ebert-Str. 4.`,
        '[00:00:31] Interview (Miragon): Und die Avise?',
        `[00:00:34] ${erika}: An erika (dot) mustermann (at) nordwind-handel (dot) example, Rückfragen an erika mustermann at nordwind punkt de.`,
        '[00:00:42] Interview (Miragon): Was steht im Portal?',
        `[00:00:45] ${erika}: Pers.-Nr. 4812, Mitarbeiter-ID 4813, Ausweisnummer L01X00T47, ich bin am 03.05.1980 geboren.`,
        '[00:00:53] Interview (Miragon): Und bei Rückfragen?',
        `[00:00:56] ${erika}: Ruf an unter 030.23125.000, die Überweisung geht an DE89.3704.0044.0532.0130.00.`,
        '[00:01:04] Interview (Miragon): Wann wird abgeholt?',
        `[00:01:07] ${erika}: Abholung Mo. bis Fr. Vormittag, die Ware steht in Regalgasse 12, am Telefon 300 Anrufe pro Tag.`,
        '',
      ].join('\n'),
    );
    const r = swept(await prep(w, '2026-11-02-wareneingang.txt', '--source-id', 'src-0004-01'));
    expect(r, r.stderr).toMatchObject({ code: 0, json: { segments: 13 } });
    const leaks =
      /kowalski|nowak|lewandowski|bergen|hanna|wolff|karl-marx|ebert|26721|erika|mustermann|4812|4813|L01X00T47|1980|030\.23125|DE89|3704/iu;
    for (const [file, text] of Object.entries(await outputs(w, 'src-0004-01'))) {
      expect(leaks.exec(text), file).toBeNull();
      expect(secretsIn(text), file).toEqual([]);
    }
    const md = (await outputs(w, 'src-0004-01'))['transcript.md'] ?? '';
    for (const kept of ['Mo. bis Fr. Vormittag', 'Regalgasse 12', 'am Telefon 300 Anrufe']) {
      expect(md, kept).toContain(kept);
    }
  });
});

describe('the refusals', () => {
  // (four tests, each with its own workspace: as one, its 21 runs of the script took 14 to 17 s
  // on an idle machine and more than the package's 30 s under the load of several gates at once;
  // each of the four runs it up to eight times, so each gets a minute)
  describe('reads input only below transcripts/, never through a link', { timeout: 60_000 }, () => {
    const run = (w: TranscriptWorkspace, file: string) =>
      transcriptPrep(['prep', file, '--workspace', w.ws]);
    /** No refusal wrote anything: no interviews/, the role file as it was. */
    const nothingWritten = async (w: TranscriptWorkspace, rolesText: Buffer) => {
      await expect(readdir(w.interviews)).rejects.toThrow();
      expect(await readFile(w.input('roles.yaml'))).toEqual(rolesText);
    };

    it('refuses a file outside, a link to a file inside or outside, and a missing file', async () => {
      const w = await transcriptWorkspace();
      const rolesText = await readFile(w.input('roles.yaml'));
      const vtt = w.input('2026-10-27-lager.vtt');
      await copyFile(vtt, path.join(w.ws, 'lager.vtt'));
      await refused(run(w, path.join(w.ws, 'lager.vtt')), 'outside-transcripts');
      await refused(run(w, path.join(w.ws, 'analyzr-workspace.json')), 'outside-transcripts');
      await refused(run(w, w.transcripts), 'outside-transcripts');
      const outside = path.join(await tempDir(), 'owner-key.txt');
      await writeFile(outside, 'Erika Mustermann: geheim\n');
      await symlink(outside, w.input('key.txt'));
      await refused(run(w, w.input('key.txt')), 'outside-transcripts');
      await symlink(vtt, w.input('inside-link.vtt'));
      await refused(run(w, w.input('inside-link.vtt')), 'link');
      await link(outside, w.input('hard.txt'));
      await refused(run(w, w.input('hard.txt')), 'link');
      await refused(run(w, w.input('missing.vtt')), 'not-found');
      await nothingWritten(w, rolesText);
    });

    it('refuses a folder link below transcripts/, also one that stays inside', async () => {
      const w = await transcriptWorkspace();
      const rolesText = await readFile(w.input('roles.yaml'));
      await symlink(path.join(w.transcripts, 'notes'), w.input('alias'));
      await refused(run(w, w.input('alias/2026-10-28-controlling.txt')), 'link');
      const away = await tempDir();
      await writeFile(path.join(away, 'notiz.txt'), 'GEHEIM-AUSSERHALB: Erika Mustermann\n');
      await symlink(away, w.input('away'));
      await refused(run(w, w.input('away/notiz.txt')), 'outside-transcripts');
      await nothingWritten(w, rolesText);
    });

    it('reads no role file, canary, key or hidden file as a transcript, nor the role file under another spelling', async () => {
      const w = await transcriptWorkspace();
      const rolesText = await readFile(w.input('roles.yaml'));
      await writeFile(w.input('.analyzr-guard'), CANARY_TEXT);
      for (const file of ['roles.yaml', '.analyzr-guard', '.analyzr-key']) {
        await refused(run(w, w.input(file)), 'not-a-transcript');
      }
      // … nor the role file under a name a case-insensitive file system resolves to it
      for (const alias of [
        'Roles.yaml',
        'ROLES.YAML',
        'roleſ.yaml',
        'roles.yaml.',
        'roles.yaml::$DATA',
      ]) {
        // (on a case-insensitive file system the alias may open the role file itself)
        const own = !existsSync(w.input(alias));
        if (own) await writeFile(w.input(alias), rolesText);
        await refused(run(w, w.input(alias)), 'not-a-transcript');
        if (own) await rm(w.input(alias));
      }
      await nothingWritten(w, rolesText);
    });

    it('refuses a pipe, transcripts/ a link, and the role file a link or a pipe', async () => {
      const w = await transcriptWorkspace();
      const rolesText = await readFile(w.input('roles.yaml'));
      // a pipe is refused before it is read (opened without blocking)
      await promisify(execFile)('mkfifo', [w.input('2026-11-06-pipe.vtt')]);
      await refused(run(w, w.input('2026-11-06-pipe.vtt')), 'link');
      await nothingWritten(w, rolesText);
      // transcripts/ itself a link (to w's, so its role file is w's)
      const other = await transcriptWorkspace();
      await rm(other.transcripts, { recursive: true });
      await symlink(w.transcripts, other.transcripts);
      await refused(run(other, other.input('2026-10-27-lager.vtt')), 'link');
      await nothingWritten(other, rolesText);
      // the role file only at its place, never a link (to w's) …
      const third = await transcriptWorkspace();
      const roles = path.join(third.transcripts, 'roles.yaml');
      await rm(roles);
      await symlink(path.join(w.transcripts, 'roles.yaml'), roles);
      await refused(prep(third, '2026-10-27-lager.vtt'), 'link');
      await nothingWritten(third, rolesText);
      // … nor a pipe (still one afterwards; reading it here would block)
      await rm(roles);
      await promisify(execFile)('mkfifo', [roles]);
      await refused(prep(third, '2026-10-27-lager.vtt'), 'link');
      await expect(readdir(third.interviews)).rejects.toThrow();
      expect((await stat(roles)).isFIFO()).toBe(true);
      // and nothing reached w's workspace through the links
      await nothingWritten(w, rolesText);
    });
  });

  it.skipIf(!caseInsensitiveTemp())(
    'refuses the role file opened under another spelling on a case-insensitive file system',
    async () => {
      const w = await transcriptWorkspace();
      const before = await readFile(w.input('roles.yaml'));
      for (const alias of ['Roles.yaml', 'ROLES.YAML']) {
        await refused(
          prep(w, alias, '--format', 'notes', '--source-id', 'src-c1'),
          'not-a-transcript',
        );
        await refused(prep(w, alias, '--source-id', 'src-c1'), 'not-a-transcript');
      }
      await expect(readdir(w.interviews)).rejects.toThrow();
      expect(await readFile(w.input('roles.yaml'))).toEqual(before);
    },
  );

  it('writes only below interviews/, never through a link or over another transcript', async () => {
    const w = await transcriptWorkspace();
    await symlink(await tempDir(), w.interviews);
    await refused(prep(w, '2026-10-27-lager.vtt'), 'link');
    const x = await transcriptWorkspace();
    await prep(x, '2026-10-27-lager.vtt', '--source-id', 'src-a');
    await refused(prep(x, '2026-10-27-lager.txt', '--source-id', 'src-a'), 'source-id-taken');
    await mkdir(path.join(x.interviews, 'src-b'));
    await writeFile(path.join(x.interviews, 'src-b', 'notiz.md'), 'x');
    await refused(prep(x, '2026-10-27-lager.txt', '--source-id', 'src-b'), 'source-id-taken');
    const md = path.join(x.interviews, 'src-a', 'transcript.md');
    await rm(md);
    await symlink(path.join(x.ws, 'analyzr-workspace.json'), md);
    await refused(prep(x, '2026-10-27-lager.vtt', '--source-id', 'src-a'), 'link');
  }, 60_000);

  it('never writes through a hard link on a re-run, and refuses before it writes any file', async () => {
    const outputsBut = async (folder: string, name: string) => {
      const out: { name: string; bytes: string; mtime: number }[] = [];
      for (const o of OUTPUTS.filter((x) => x !== name)) {
        const file = path.join(folder, o);
        out.push({
          name: o,
          bytes: await readFile(file, 'utf8'),
          mtime: (await stat(file)).mtimeMs,
        });
      }
      return out;
    };
    const w = await transcriptWorkspace();
    expect((await prep(w, '2026-10-27-lager.vtt', '--source-id', 'src-d')).code).toBe(0);
    const folder = path.join(w.interviews, 'src-d');
    for (const name of ['transcript.md', 'prep.json']) {
      const outside = path.join(await tempDir(), 'victim.rc');
      await writeFile(outside, 'VICTIM\n');
      const target = path.join(folder, name);
      const kept = await readFile(target, 'utf8');
      await rm(target);
      await link(outside, target);
      // (the other outputs as they are: a refusal leaves them untouched, also those written first)
      const before = await outputsBut(folder, name);
      await refused(prep(w, '2026-10-27-lager.vtt', '--source-id', 'src-d'), 'link');
      expect(await readFile(outside, 'utf8'), name).toBe('VICTIM\n');
      expect((await stat(outside)).nlink, name).toBe(2);
      expect(await outputsBut(folder, name), name).toEqual(before);
      // restored for the next case
      await rm(target);
      await writeFile(target, kept);
      expect((await prep(w, '2026-10-27-lager.vtt', '--source-id', 'src-d')).code).toBe(0);
    }
  }, 60_000);

  it('refuses audio, video, Word, SubRip, binary and wrongly encoded files with a hint', async () => {
    const w = await transcriptWorkspace();
    const cases: [string, Buffer | string, string][] = [
      ['2026-10-27.m4a', 'x', 'audio'],
      ['2026-10-27.mp4', 'x', 'audio'],
      ['2026-10-27.docx', 'x', 'docx'],
      ['2026-10-27.srt', 'x', 'srt'],
      ['aufnahme.bin', Buffer.from('ID3\u0004\u0000'), 'audio'],
      ['export.txt', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00]), 'docx'],
      ['sub.txt', '1\n00:00:01,000 --> 00:00:02,000\nErika Mustermann: Hallo\n', 'srt'],
      ['bin.txt', Buffer.from([0x41, 0x00, 0x42]), 'binary'],
      ['latin1.txt', Buffer.from([0x45, 0x72, 0x69, 0x6b, 0x61, 0xe4]), 'encoding'],
    ];
    for (const [name, content, code] of cases) {
      await writeFile(w.input(name), content);
      const r = await refused(prep(w, name), code);
      expect(String(r.json['message']).length, name).toBeGreaterThan(20);
    }
    // own notes that merely start like an audio signature are read
    await writeFile(
      w.input('notes/2026-11-02-formulare.txt'),
      'FORMULARE IM WARENEINGANG\n\nDer Lieferschein wird geprüft und im Lager gebucht.\n',
    );
    expect(swept(await prep(w, 'notes/2026-11-02-formulare.txt')).json).toMatchObject({
      inputFormat: 'notes',
      segments: 2,
    });
  }, 90_000);

  it('refuses a transcript read as own notes (below notes/ or with --format notes): its speakers would keep their labels', async () => {
    const w = await transcriptWorkspace();
    const speakers = [
      '[00:00:03] Erika Mustermann: Guten Morgen, ich leite das Lager.',
      '[00:00:09] Max Beispiel: Ich mache die Disposition.',
      '[00:00:12] Erika Mustermann: Max kennt das ERP am besten.',
      '',
    ].join('\n');
    await writeFile(w.input('notes/2026-11-02-lager.txt'), speakers);
    await writeFile(w.input('2026-11-02-lager.txt'), speakers);
    await writeFile(
      w.input('2026-11-02-gast.txt'),
      'Erika Mustermann (Gast) (00:00:03): Guten Morgen, ich leite das Lager.\n',
    );
    await writeFile(
      w.input('notes/2026-11-02-teams.txt'),
      'Erika Mustermann   0:03\nGuten Morgen.\n\nMax Beispiel   0:09\nHallo.\n\nErika Mustermann   0:12\nWeiter.\n\nMax Beispiel   0:15\nGut.\n',
    );
    await writeFile(
      w.input('notes/2026-11-02-alt.txt'),
      '0:0:0.0 --> 0:0:3.420\nMax Beispiel\nGuten Morgen.\n',
    );
    // R53: Teams' Word export with first names, with one listed and one unlisted speaker, with the
    // time on the next line; a `Name: text` transcript with first names
    await writeFile(
      w.input('notes/2026-11-02-vornamen.txt'),
      'Erika   0:03\nGuten Morgen.\n\nMax   0:09\nIch mache die Disposition.\n\nErika   0:15\nWeiter.\n',
    );
    await writeFile(
      w.input('notes/2026-11-02-gemischt.txt'),
      'Erika Mustermann   0:03\nGuten Morgen.\n\nOtto Normalverbraucher   0:09\nIch mache die Disposition.\n',
    );
    await writeFile(
      w.input('notes/2026-11-02-umbruch.txt'),
      'Erika Mustermann\n0:03\nGuten Morgen.\n\nOtto Normalverbraucher\n0:09\nHallo.\n',
    );
    await writeFile(
      w.input('notes/2026-11-02-namen.txt'),
      'Erika: Guten Morgen.\nOtto: Ich mache die Disposition.\nErika: Das Avis kommt.\nOtto: Dann buchen wir.\n',
    );
    for (const run of [
      prep(w, 'notes/2026-11-02-lager.txt'),
      prep(w, '2026-11-02-lager.txt', '--format', 'notes'),
      prep(w, '2026-11-02-gast.txt', '--format', 'notes'),
      prep(w, 'notes/2026-11-02-teams.txt'),
      prep(w, 'notes/2026-11-02-alt.txt'),
      prep(w, 'notes/2026-11-02-vornamen.txt'),
      prep(w, 'notes/2026-11-02-gemischt.txt'),
      prep(w, 'notes/2026-11-02-umbruch.txt'),
      prep(w, 'notes/2026-11-02-namen.txt'),
    ]) {
      const r = await refused(run, 'speakers-in-notes');
      expect(r.stdout).not.toMatch(/Beispiel|Gast|Otto/u);
    }
    await expect(readdir(w.interviews)).rejects.toThrow();
    // a schedule with an arrow in own notes is no cue timing (regression 3)
    await writeFile(
      w.input('notes/2026-11-02-plan.txt'),
      'Begehung Lager\n\n08:00 --> 10:00 Wareneingang, danach Inventur\n\nDer Lieferschein wird geprüft.\n',
    );
    const plan = swept(await prep(w, 'notes/2026-11-02-plan.txt', '--source-id', 'src-0005'));
    expect(plan.json).toMatchObject({ inputFormat: 'notes', segments: 3 });
    expect((await outputs(w, 'src-0005'))['transcript.md']).toContain(
      '08:00 --> 10:00 Wareneingang, danach Inventur',
    );
    // read as a transcript, the same file stops at its speakers
    await refused(prep(w, '2026-11-02-gast.txt'), 'unmapped-speakers');
    // the format-unknown hint offers notes only for minutes without speakers
    await writeFile(w.input('protokoll.txt'), 'Wir haben über das Lager gesprochen.\n');
    const unknown = await refused(prep(w, 'protokoll.txt'), 'format-unknown');
    expect(String(unknown.json['message'])).toContain('without speakers or timestamps');
  }, 60_000);

  it('refuses a speaker label longer than the role file takes instead of passing it on', async () => {
    const w = await transcriptWorkspace();
    const long = `Jana Beispiel (${'Nordwind Handel Lager '.repeat(10).trim()})`;
    await writeFile(
      w.input('2026-11-22-lang.vtt'),
      `WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.000\nInterview (Miragon): Wer zählt?\n\n2\n00:00:03.000 --> 00:00:04.000\n${long}: Ich.\n`,
    );
    const before = await readFile(path.join(w.transcripts, 'roles.yaml'), 'utf8');
    const r = await refused(prep(w, '2026-11-22-lang.vtt'), 'label-too-long');
    expect(r.json).toMatchObject({ long: 1 });
    expect(r.stdout).not.toMatch(/Jana|Beispiel|Nordwind Handel Lager/u);
    expect(await readFile(path.join(w.transcripts, 'roles.yaml'), 'utf8')).toBe(before);
  });

  it('refuses an unknown or mismatched format, an empty file and one too large', async () => {
    const w = await transcriptWorkspace();
    await writeFile(
      w.input('protokoll.txt'),
      'Wir haben über das Lager gesprochen.\nEs ging um die Inventur.\n',
    );
    await refused(prep(w, 'protokoll.txt'), 'format-unknown');
    await refused(prep(w, 'protokoll.txt', '--format', 'vtt'), 'format-mismatch');
    await refused(prep(w, '2026-10-27-lager.vtt', '--format', 'notes'), 'format-mismatch');
    await refused(prep(w, '2026-10-27-lager.vtt', '--format', 'text'), 'format-mismatch');
    expect((await prep(w, 'protokoll.txt', '--format', 'notes')).code).toBe(0);
    expect((await prep(w, 'protokoll.txt', '--format', 'text')).code).toBe(0);
    await writeFile(w.input('leer.txt'), ' \n\n');
    await refused(prep(w, 'leer.txt'), 'empty');
    // a text whose first line starts with WEBVTT is read as WebVTT: no cue, and the hint says so
    await writeFile(
      w.input('notes/format.txt'),
      '\nWEBVTT ist ein Format.\n\nDas Lager nutzt es.\n',
    );
    const vtt = await refused(prep(w, 'notes/format.txt'), 'empty');
    expect(String(vtt.json['message'])).toContain('holds no cue');
    await writeFile(w.input('gross.txt'), Buffer.alloc(5 * 1024 * 1024 + 1, 0x61));
    await refused(prep(w, 'gross.txt'), 'too-large');
    await writeFile(w.input('lang.txt'), 'Max Mustermann: ja\n'.repeat(50_001));
    await refused(prep(w, 'lang.txt'), 'too-large');
    // at most 5,000 segments: 5,001 turns are refused, 5,000 prepared
    const turns = (n: number) =>
      Array.from({ length: n }, (_, i) =>
        i % 2 === 0 ? 'Interview (Miragon): Und weiter?' : 'Max Mustermann: Ja, das Lager.',
      ).join('\n');
    await writeFile(w.input('viele.txt'), `${turns(5001)}\n`);
    const r = await refused(prep(w, 'viele.txt', '--source-id', 'src-0006'), 'too-large');
    expect(r.json).toMatchObject({ segments: 5001 });
    expect(existsSync(path.join(w.interviews, 'src-0006'))).toBe(false);
    await writeFile(w.input('genug.txt'), `${turns(5000)}\n`);
    expect((await prep(w, 'genug.txt')).json).toMatchObject({ segments: 5000 });
  }, 120_000);

  // (two tests since round 4 of the S6 step 4 review, P4-flaky-2: some 45 runs of the script did
  // not finish within 30 s under the gate's load)
  it('refuses an invalid role file by entry and a name in the file name', async () => {
    const w = await transcriptWorkspace();
    const roles = path.join(w.transcripts, 'roles.yaml');
    const good = await readFile(roles, 'utf8');
    await writeFile(roles, good.replace('role: Disposition', 'role: Assistenz von Jana'));
    const r = await refused(prep(w, '2026-10-27-lager.vtt'), 'roles-invalid');
    expect(r.json['errors']).toEqual([
      expect.objectContaining({ path: 'speakers[2].role', code: 'role-name' }),
    ]);
    await writeFile(roles, `${good}Erika Mustermann: [\n`);
    await refused(prep(w, '2026-10-27-lager.vtt'), 'roles-invalid');
    // (a tag around a name: the parser's text would quote it)
    await writeFile(roles, 'format: analyzr-roles/1\nnames: [!Erika Jana Beispiel]\n');
    await refused(prep(w, '2026-10-27-lager.vtt'), 'roles-invalid');
    await writeFile(roles, Buffer.from([0xff, 0x41]));
    await refused(prep(w, '2026-10-27-lager.vtt'), 'roles-invalid');
    await writeFile(roles, good);
    await copyFile(w.input('2026-10-27-lager.vtt'), w.input('2026-10-27-erika_mustermann.vtt'));
    await refused(prep(w, '2026-10-27-erika_mustermann.vtt'), 'name-in-file-name');
    await mkdir(w.input('jana'));
    await copyFile(w.input('2026-10-27-lager.vtt'), w.input('jana/2026-10-27.vtt'));
    await refused(prep(w, 'jana/2026-10-27.vtt'), 'name-in-file-name');
    // R19: a genitive, joined capitals, a mask literal in a file name
    for (const name of ['2026-10-27-erikas-notizen.vtt', '2026-10-27-projekt-falke.vtt']) {
      await copyFile(w.input('2026-10-27-lager.vtt'), w.input(name));
      await refused(prep(w, name), 'name-in-file-name');
    }
    // B5: a path that names no file is refused as missing before any name test, so a made-up
    // path tells nothing about the role file's names
    await refused(prep(w, 'jana/2026-10-28-kowalski.vtt'), 'not-found');
    await refused(prep(w, 'erika/max/2026-10-28.vtt'), 'not-found');
    await refused(prep(w, '2026-10-28-erika.vtt', '--source-id', 'src-1a'), 'not-found');
    await expect(readdir(w.interviews)).rejects.toThrow();
    // „Interview (Miragon)“ has parts: false, so its word in a file name is fine
    await copyFile(w.input('2026-10-27-lager.vtt'), w.input('2026-10-27-interview.vtt'));
    expect((await prep(w, '2026-10-27-interview.vtt')).code).toBe(0);
  }, 90_000);

  it('refuses --source-id by its shape alone', async () => {
    const w = await transcriptWorkspace();
    // B5 (review round 2, near-variations): --source-id is `src-` and hex groups, checked by its
    // shape alone, so a refusal is the same whether a guess is a name or not (no oracle): names,
    // a mask literal, other words, the scripts' own folders, device names, a trailing dot, upper
    // case, too long
    const invalid = new Set<string>();
    for (const id of [
      'interview-mit-eri',
      'src-erikas-notizen',
      'src-ErikaMustermann',
      'src-projekt-falke-01',
      'Paul.Klaus.Jana',
      'src-kartoffel',
      'src-lager-01',
      'src-nordwind-lager-01',
      'mit Leerzeichen',
      '..',
      '.',
      '.hidden',
      'facts',
      'Scans',
      'guides',
      'questions',
      'facts.',
      'src-a.',
      'CON',
      'nul.txt',
      'src-',
      'src--1',
      'src-1-',
      'src-1A',
      'SRC-1',
      'src-1_2',
      'src-1.2',
      `src-${'a'.repeat(37)}`,
    ]) {
      const r = await refused(
        prep(w, '2026-10-27-lager.vtt', '--source-id', id),
        'source-id-invalid',
      );
      invalid.add(r.stdout);
      expect(r.stdout).toContain('src-1a2b');
    }
    expect(invalid.size).toBe(1);
    await expect(readdir(w.interviews)).rejects.toThrow();
    // the shape: the derived id's, a day, groups; 40 characters at most
    for (const id of ['src-1a2b', 'src-2026-10-27-02', `src-${'a'.repeat(36)}`]) {
      const r = swept(await prep(w, '2026-10-27-lager.vtt', '--source-id', id));
      expect(r, r.stdout).toMatchObject({ code: 0, json: { sourceId: id } });
      await rm(path.join(w.interviews, id), { recursive: true });
    }
  }, 180_000);

  it('refuses a role that is a name part, a mask literal or a titled name: it would head every segment', async () => {
    // R16, R56
    const w = await transcriptWorkspace();
    const roles = path.join(w.transcripts, 'roles.yaml');
    const good = await readFile(roles, 'utf8');
    for (const [role, path] of [
      ['Erika', 'speakers[2].role'],
      ['Vertretung von Herrn Kowalski', 'speakers[2].role'],
      ['Disposition Projekt Falke', 'speakers[2].role'],
    ] as const) {
      await writeFile(roles, good.replace('role: Disposition', `role: ${role}`));
      const r = await refused(prep(w, '2026-10-27-lager.vtt'), 'roles-invalid');
      expect(r.json['errors'], role).toEqual([
        expect.objectContaining({ path, code: 'role-name' }),
      ]);
      expect(r.stdout).not.toMatch(/Kowalski|Falke|Vertretung/u);
    }
    await expect(readdir(w.interviews)).rejects.toThrow();
  });

  it('refuses a folder that is no workspace, or one inside an analyzr checkout', async () => {
    const bare = await tempDir();
    await mkdir(path.join(bare, 'transcripts'));
    await writeFile(path.join(bare, 'transcripts', 'a.vtt'), 'WEBVTT\n');
    await refused(
      transcriptPrep(['prep', path.join(bare, 'transcripts', 'a.vtt'), '--workspace', bare]),
      'no-workspace',
    );
    await refused(transcriptPrep(['guard', '--workspace', PACKAGE_ROOT]), 'workspace-in-checkout');
    await refused(transcriptPrep(['guard', '--workspace', REPO_ROOT]), 'workspace-in-checkout');
  });

  it.skipIf(process.getuid?.() === 0)(
    'says `read-denied` when the transcript may not be read',
    async () => {
      const w = await transcriptWorkspace();
      const file = w.input('2026-10-27-lager.vtt');
      await chmod(file, 0o000);
      try {
        await refused(prep(w, '2026-10-27-lager.vtt'), 'read-denied');
      } finally {
        await chmod(file, 0o644);
      }
    },
  );

  it.skipIf(process.getuid?.() === 0)(
    'prints an unexpected error by its kind and code only, never its message or path',
    async () => {
      const w = await transcriptWorkspace();
      const locked = path.join(w.interviews, 'facts', 'Erika-Mustermann');
      await mkdir(locked, { recursive: true });
      await chmod(locked, 0o000);
      try {
        const r = await refused(
          transcriptPrep(['scan', '--workspace', w.ws, path.join(w.interviews, 'facts')]),
          'failed',
        );
        expect(r.json['message']).toBe('unexpected Error (EACCES)');
        expect(r.stdout + r.stderr).not.toContain(w.ws);
      } finally {
        await chmod(locked, 0o700);
      }
    },
  );

  it('exits 2 on a usage error, prints its help with the version', async () => {
    expect((await transcriptPrep([])).code).toBe(2);
    expect((await transcriptPrep(['nope'])).code).toBe(2);
    expect((await transcriptPrep(['prep', '--workspace', '/x'])).code).toBe(2);
    expect((await transcriptPrep(['prep', 'a', 'b', '--workspace', '/x'])).code).toBe(2);
    expect((await transcriptPrep(['prep', 'a', '--format', 'pdf', '--workspace', '/x'])).code).toBe(
      2,
    );
    expect((await transcriptPrep(['prep', 'a'])).code).toBe(2);
    expect((await transcriptPrep(['guard', '--workspace', '/x', '--roles', 'r'])).code).toBe(2);
    const help = await transcriptPrep(['--help']);
    expect(help).toMatchObject({ code: 0 });
    expect(help.stdout).toMatch(
      /^Usage:[\s\S]*never pre-approve it\.[\s\S]*analyzr-integrate transcript-prep 0\.2\.0\n$/u,
    );
    expect((await transcriptPrep(['prep', '--help'])).stdout).toBe(help.stdout);
  }, 60_000);
});

describe('guard', () => {
  it('creates transcripts/ and the canary, and reports the deny rule in the workspace’s settings', async () => {
    const w = await transcriptWorkspace();
    await rm(w.transcripts, { recursive: true });
    const r = swept(await transcriptPrep(['guard', '--workspace', w.ws]));
    expect(r.json).toEqual({
      guard: 'transcripts/.analyzr-guard',
      written: true,
      key: 'transcripts/.analyzr-key',
      keyWritten: true,
      denyRule: { present: false, files: [], unreadable: [] },
      editDenyRule: { present: false, files: [] },
      // every folder the edit rules lock, so no skill needs a mkdir the lock refuses (0.1.13)
      folders: [
        'interviews/questions',
        'interviews/guides',
        'interviews/facts',
        'interviews/scans',
        'interviews/sheets',
        'interviews/answers',
        'bundles',
      ],
      warnings: [],
    });
    for (const segments of LOCKED_FOLDERS) {
      expect((await stat(path.join(w.ws, ...segments))).isDirectory(), segments.join('/')).toBe(
        true,
      );
    }
    expect(await readFile(path.join(w.transcripts, '.analyzr-guard'), 'utf8')).toBe(CANARY_TEXT);
    // the folder and the files the script creates are the owner's alone
    expect((await stat(w.transcripts)).mode & 0o777).toBe(0o700);
    expect((await stat(path.join(w.transcripts, '.analyzr-guard'))).mode & 0o777).toBe(0o600);
    expect((await stat(path.join(w.transcripts, '.analyzr-key'))).mode & 0o777).toBe(0o600);
    const key = await readFile(path.join(w.transcripts, '.analyzr-key'), 'utf8');
    expect(r.stdout).not.toContain(key.split('\n')[2] ?? '-');
    await mkdir(path.join(w.ws, '.claude'));
    await writeFile(
      path.join(w.ws, '.claude', 'settings.json'),
      JSON.stringify({
        permissions: {
          deny: ['Bash(curl *)', 'Read(./transcripts/**)', 'Edit(./transcripts/**)'],
        },
      }),
    );
    await writeFile(path.join(w.ws, '.claude', 'settings.local.json'), '{ nicht json');
    const again = await transcriptPrep(['guard', '--workspace', w.ws]);
    expect(again.json).toEqual({
      guard: 'transcripts/.analyzr-guard',
      written: false,
      key: 'transcripts/.analyzr-key',
      keyWritten: false,
      denyRule: {
        present: true,
        files: ['.claude/settings.json'],
        unreadable: ['.claude/settings.local.json'],
      },
      editDenyRule: { present: true, files: ['.claude/settings.json'] },
      folders: [],
      warnings: [],
    });
    // an empty settings.local.json holds no rule and is none that cannot be read
    await writeFile(path.join(w.ws, '.claude', 'settings.local.json'), '');
    expect((await transcriptPrep(['guard', '--workspace', w.ws])).json).toMatchObject({
      denyRule: { present: true, files: ['.claude/settings.json'], unreadable: [] },
    });
    expect(await readFile(path.join(w.transcripts, '.analyzr-key'), 'utf8')).toBe(key);
    await writeFile(path.join(w.transcripts, '.analyzr-guard'), 'verändert');
    expect((await transcriptPrep(['guard', '--workspace', w.ws])).json).toMatchObject({
      written: true,
    });
    expect(await readFile(path.join(w.transcripts, '.analyzr-guard'), 'utf8')).toBe(CANARY_TEXT);
    await rm(path.join(w.transcripts, '.analyzr-guard'));
    await symlink(
      path.join(w.ws, 'analyzr-workspace.json'),
      path.join(w.transcripts, '.analyzr-guard'),
    );
    expect((await transcriptPrep(['guard', '--workspace', w.ws])).json).toMatchObject({
      refused: 'link',
    });
  });

  it('knows the spellings of the deny rule', () => {
    const ws = '/Users/berater/kunde';
    for (const rule of [
      'Read(./transcripts/**)',
      'Read(transcripts/**)',
      'Read(/transcripts/**)',
      'Read(./transcripts/)',
      'Read(./transcripts/*)',
      'Read(//Users/berater/kunde/transcripts/**)',
    ]) {
      expect(deniesTranscripts(rule, ws), rule).toBe(true);
    }
    for (const rule of [
      'Read(./interviews/**)',
      'Edit(./transcripts/**)',
      'Read(./transcripts/a.vtt)',
      'Read(**)',
    ]) {
      expect(deniesTranscripts(rule, ws), rule).toBe(false);
    }
    // the edit rules: Edit(…), in the same spellings; Write(…) is none Claude Code checks files
    // against (the live session: "is not matched by file permission checks")
    for (const rule of ['Edit(./transcripts/**)', 'Edit(transcripts/**)', 'Edit(/transcripts/)']) {
      expect(deniesTranscripts(rule, ws, 'Edit'), rule).toBe(true);
    }
    for (const rule of [
      'Read(./transcripts/**)',
      'Edit(./interviews/**)',
      'Write(./transcripts/**)',
      'Write(transcripts/**)',
    ]) {
      expect(deniesTranscripts(rule, ws, 'Edit'), rule).toBe(false);
      if (rule.startsWith('Write')) expect(deniesTranscripts(rule, ws), rule).toBe(false);
    }
  });

  it('warns `synced-folder` below a sync client’s root', async () => {
    const ws = path.join(await tempDir(), 'iCloudDrive', 'nordwind');
    await mkdir(ws, { recursive: true });
    await writeFile(path.join(ws, 'analyzr-workspace.json'), '{}\n');
    expect((await transcriptPrep(['guard', '--workspace', ws])).json).toMatchObject({
      warnings: [{ code: 'synced-folder' }],
    });
  });
});

/** The deny rules the skill writes for `transcripts/` (interview-facts step 0). */
const LOCK = JSON.stringify({
  permissions: { deny: ['Read(./transcripts/**)', 'Edit(./transcripts/**)'] },
});

/** Runs transcript-prep as Claude Code's sandbox does on Linux: `binds` over the whole machine. */
const inBubblewrap = (binds: readonly string[], args: readonly string[]) =>
  promisify(execFile)('bwrap', [
    ...['--bind', '/', '/', '--dev', '/dev', '--proc', '/proc'],
    ...binds,
    process.execPath,
    path.join(PACKAGE_ROOT, 'src/cli/transcript-prep.ts'),
    ...args,
  ]).then(
    ({ stdout }) => ({ code: 0, stdout }),
    (err: { code?: number; stdout?: string }) => ({
      code: err.code ?? -1,
      stdout: err.stdout ?? '',
    }),
  );

/** Whether bubblewrap may make a sandbox here (not installed, or refused by AppArmor: no). */
const bubblewrap =
  process.platform === 'linux' &&
  spawnSync('bwrap', ['--bind', '/', '/', '--dev', '/dev', 'true']).status === 0;

describe('the read lock’s sandbox around the script itself (plugin 0.1.13)', () => {
  it('takes only an empty file system in memory of its own for the mask', () => {
    const mask = { workspaceDev: 43, dev: 91, type: 0x01021994, entries: 0 };
    expect(isMask(mask)).toBe(true);
    // the workspace's own folder, a mounted disk or encrypted volume, a filled one in memory
    expect(isMask({ ...mask, dev: 43 })).toBe(false);
    expect(isMask({ ...mask, type: 0xef53 })).toBe(false);
    expect(isMask({ ...mask, entries: 2 })).toBe(false);
  });

  it('names the likely cause when the transcript does not exist and the lock is on', async () => {
    const w = await transcriptWorkspace();
    const before = await refused(prep(w, 'fehlt.vtt'), 'not-found');
    expect(before.json['message']).toBe('the transcript does not exist');
    await mkdir(path.join(w.ws, '.claude'));
    await writeFile(path.join(w.ws, '.claude', 'settings.json'), LOCK);
    const locked = await refused(prep(w, 'fehlt.vtt'), 'not-found');
    expect(locked.json['message']).toMatch(
      /^the transcript does not exist\. If the consultant sees it there: the read lock is on .* sandbox\.excludedCommands .* matches the command as typed/u,
    );
    expect(locked.stdout).not.toContain('fehlt');
  });

  it.skipIf(!bubblewrap)(
    'refuses `sandboxed` behind the mask and claims nothing written; a masked settings file is a missing one',
    async () => {
      const w = await transcriptWorkspace();
      await mkdir(path.join(w.ws, '.claude'));
      await writeFile(path.join(w.ws, '.claude', 'settings.json'), LOCK);
      const scans = path.join(w.interviews, 'scans');
      await mkdir(scans, { recursive: true });
      const record = path.join(scans, '000000000000.scan.json');
      await writeFile(record, '{}');
      const before = (await readdir(w.ws, { recursive: true })).sort();
      const masked = ['--tmpfs', w.transcripts];
      const input = w.input('2026-10-27-lager.vtt');
      for (const args of [
        ['guard', '--workspace', w.ws],
        ['prep', input, '--workspace', w.ws],
        ['scan', '--workspace', w.ws, path.join(w.ws, 'interviews')],
      ]) {
        const r = await inBubblewrap(masked, args);
        expect(r.code, r.stdout).toBe(1);
        const json = JSON.parse(r.stdout) as Record<string, unknown>;
        expect(Object.keys(json)).toEqual(['refused', 'message']);
        expect(json['refused']).toBe('sandboxed');
        expect(json['message']).toMatch(
          /nothing was read or written: .*sandbox\.excludedCommands/u,
        );
      }
      // (scan deletes the records of a missing role file: not on the word of a mask)
      expect((await readdir(w.ws, { recursive: true })).sort()).toEqual(before);

      const local = path.join(w.ws, '.claude', 'settings.local.json');
      const r = await inBubblewrap(
        ['--ro-bind', '/dev/null', local],
        ['guard', '--workspace', w.ws],
      );
      expect(r.code, r.stdout).toBe(0);
      expect(JSON.parse(r.stdout)).toMatchObject({
        denyRule: { present: true, files: ['.claude/settings.json'], unreadable: [] },
      });
    },
  );
});

/** Whether the temporary folder's file system ignores letter case (macOS, Windows, casefold). */
function caseInsensitiveTemp(): boolean {
  const dir = mkdtempSync(path.join(tmpdir(), 'analyzr-case-'));
  try {
    writeFileSync(path.join(dir, 'probe'), '');
    return existsSync(path.join(dir, 'PROBE'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The modules the D7 guard may import (built-ins, the yaml dependency, the contracts' check). */
const D7_IMPORTS =
  /^(?:node:(?:crypto|fs|fs\/promises|path|util)|yaml|@analyzr\/contracts\/personal-data|\.{1,2}\/.+\.ts)$/u;
/** What none of them may hold (the one assignment of an empty environment, seal.ts, aside). */
const D7_FORBIDDEN =
  /\bfetch\(|WebSocket|EventSource|XMLHttpRequest|process\.env(?!\s*=\s*\{\};)|getBuiltinModule|Date\.now|new Date\(|performance\.now|child_process|\bimport\(|\brequire\(/u;

/**
 * The D7 problems of the module graph from `entry`: every module it imports at run time,
 * transitively (relative imports and re-exports, `@analyzr/contracts/personal-data`; `import
 * type` skipped), checked for its imports and for {@link D7_FORBIDDEN}.
 */
async function d7Problems(entry: string, contracts: string): Promise<string[]> {
  const problems: string[] = [];
  const seen = new Set<string>();
  const visit = async (file: string): Promise<void> => {
    if (seen.has(file)) return;
    seen.add(file);
    const code = await readFile(file, 'utf8');
    if (D7_FORBIDDEN.test(code)) problems.push(`${file}: ${D7_FORBIDDEN.exec(code)?.[0] ?? ''}`);
    const statements = [
      ...code.matchAll(/^import\s(type\s)?[^'"]*["']([^"']+)["']/gmu),
      ...code.matchAll(/^export\s(type\s)?[^'"=;]*\sfrom\s*["']([^"']+)["']/gmu),
    ];
    for (const m of statements) {
      if (m[1] !== undefined) continue;
      const spec = m[2] ?? '';
      if (!D7_IMPORTS.test(spec)) problems.push(`${file}: imports ${spec}`);
      else if (spec.startsWith('.')) await visit(path.resolve(path.dirname(file), spec));
      else if (spec === '@analyzr/contracts/personal-data') await visit(contracts);
    }
  };
  await visit(entry);
  return problems.length > 0 ? problems : seen.size === 0 ? ['nothing read'] : [];
}

describe('the sources (the bundle of plugin 0.1.7 is pinned by the drift test)', () => {
  const contracts = path.join(REPO_ROOT, 'packages/contracts/src/personal-data.ts');

  it('import no network built-in and read no environment and no clock, in every module the entry imports', async () => {
    expect(
      await d7Problems(path.join(PACKAGE_ROOT, 'src/cli/transcript-prep.ts'), contracts),
    ).toEqual([]);
  });

  it('the check sees a module imported on the way, a dynamic import and a built-in fetched at run time', async () => {
    const dir = await tempDir();
    await writeFile(
      path.join(dir, 'a.ts'),
      "import { b } from './b.ts';\nimport type { T } from './t.ts';\n",
    );
    await writeFile(path.join(dir, 'b.ts'), "export { c } from './c.ts';\nexport const b = 1;\n");
    await writeFile(path.join(dir, 'c.ts'), "export const c = process.env['HOME'];\n");
    await writeFile(path.join(dir, 't.ts'), 'export const t = Date.now();\n');
    expect(await d7Problems(path.join(dir, 'a.ts'), contracts)).toEqual([
      `${path.join(dir, 'c.ts')}: process.env`,
    ]);
    await writeFile(path.join(dir, 'b.ts'), "export const b = () => import('node:net');\n");
    expect(await d7Problems(path.join(dir, 'a.ts'), contracts)).toEqual([
      `${path.join(dir, 'b.ts')}: import(`,
    ]);
    await writeFile(
      path.join(dir, 'b.ts'),
      "export const b = process.getBuiltinModule('node:net');\n",
    );
    expect((await d7Problems(path.join(dir, 'a.ts'), contracts)).length).toBe(1);
    await writeFile(path.join(dir, 'b.ts'), "import os from 'node:os';\nexport const b = os;\n");
    expect(await d7Problems(path.join(dir, 'a.ts'), contracts)).toEqual([
      `${path.join(dir, 'b.ts')}: imports node:os`,
    ]);
  });
});

describe('the other scripts (D7, R57: only this one opens anything below transcripts/)', () => {
  /** A sibling script from source, as the plugin runs its bundle; a hanging run is killed. */
  async function sibling(entry: string, args: readonly string[]): Promise<Omit<Ran, 'json'>> {
    try {
      const { stdout, stderr } = await promisify(execFile)(
        process.execPath,
        [path.join(PACKAGE_ROOT, 'src/cli', `${entry}.ts`), ...args],
        { cwd: PACKAGE_ROOT, timeout: 30_000, killSignal: 'SIGKILL' },
      );
      return { code: 0, stdout, stderr };
    } catch (err) {
      const e = err as { code?: number; stdout?: string; stderr?: string };
      return { code: e.code ?? -1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
    }
  }

  it('inspect, analyzr-spec validate and normalize-bpmn plan on a prepared workspace name nothing of its transcripts/', async () => {
    const w = await transcriptWorkspace();
    for (const golden of GOLDEN_PREPS) {
      expect((await prep(w, golden.input, ...golden.args)).code).toBe(0);
    }
    const names = (await readdir(w.transcripts, { recursive: true, withFileTypes: true }))
      .filter((e) => e.isFile())
      .map((e) => e.name);
    const other = path.join(await tempDir(), 'andere');
    await mkdir(other);
    await writeFile(path.join(other, 'analyzr-workspace.json'), '{}\n');
    const runs = [
      await sibling('inspect', [w.ws]),
      await sibling('inspect', [w.ws, '--summary']),
      await sibling('analyzr-spec', ['validate', w.ws]),
      await sibling('normalize-bpmn', ['plan', w.ws, '--workspace', other, '--system', 'x']),
    ];
    for (const [i, r] of runs.entries()) {
      const said = r.stdout + r.stderr;
      // (normalize-bpmn takes no workspace as a tool's export since round 3: refused by place)
      expect(r.code, said).toBe(i === 3 ? 1 : 0);
      expect(secretsIn(said)).toEqual([]);
      expect(said).not.toMatch(/(?:^|["'/\s])transcripts\//u);
      expect(names.filter((n) => said.includes(n))).toEqual([]);
    }
    expect(runs[3]?.stderr).toMatch(/but not below its exports\//u);
    // the prepared transcripts below interviews/ are listed: the skip is transcripts/ only
    expect(JSON.parse(runs[0]?.stdout ?? '{}')).toMatchObject({
      totals: { transcripts: 1 },
      files: expect.arrayContaining([
        expect.objectContaining({ path: 'interviews/src-2026-10-27-01/transcript.md' }),
      ]) as unknown,
    });
    // a file of transcripts/ named directly is refused unnamed
    const direct = await sibling('inspect', [w.input('2026-10-27-lager.vtt')]);
    expect(direct.code).toBe(1);
    expect(direct.stderr).toMatch(/below a workspace's transcripts\//u);
    expect(direct.stderr).not.toContain('2026-10-27-lager');
  });
});
