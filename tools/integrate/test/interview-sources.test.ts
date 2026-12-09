// The sources and leak checks of plugin 0.1.7 (src/interview/sources.ts, leaks.ts, src/pinned.ts;
// M6 S6 step 4, D2, D7, D8): citations `src:<sourceId>#T<n>`, the prepared transcripts below
// interviews/<sourceId>/ read by the pinned walk, the records of clean scans, contact data, mask
// tokens and verbatim excerpts. Every refusal names a code, a path of the script's own folders and
// a source id, never a name or a text of a transcript (the SECRETS sweep); nothing reads below
// transcripts/ (a locked folder never matters, and no module of the checks names it).
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, cp, link, mkdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

import { personalDataWarnings } from '@analyzr/contracts/personal-data';
import { describe, expect, it } from 'vitest';

import { closedText } from '../src/alphabet.ts';
import { contactReadings } from '../src/fold.ts';
import {
  compared,
  contactDataIn,
  EXCERPT_WORDS,
  ExcerptCheck,
  holdsMaskToken,
  leakProblems,
  maskTokens,
  segmentWordsOf,
  wordsOf,
} from '../src/interview/leaks.ts';
import {
  citationText,
  eachPreparedSource,
  parseCitation,
  readPrepared,
  scannedFor,
  type PreparedSource,
} from '../src/interview/sources.ts';
import { TOKENS as FORMAT_TOKENS } from '../src/transcript/format.ts';
import { TOKENS } from '../src/transcript/mask.ts';
import { Refusal } from '../src/transcript/refusal.ts';
import { scanRecord } from '../src/transcript/scan.ts';
import { TRANSCRIPT_PREP_VERSION } from '../src/version.ts';

import { d7Problems, factsWorkspace, writeScan } from './interview-support.ts';
import { negativeSquared, PACKAGE_ROOT, smallCapitals, tempDir, within } from './support.ts';
import {
  FIXTURE_ROLES_HMAC,
  PREPARED_GOLDENS,
  secretsIn,
  transcriptPrep,
} from './transcript-support.ts';

const LAGER = 'src-2026-10-27-01';
const NOTES = 'src-2026-10-28-01';

/** Every refusal message and its details, for the SECRETS sweep. */
const refusals: string[] = [];

/** The refusal `p` rejects with (recorded for the sweep). */
async function refusal(p: Promise<unknown>): Promise<Refusal> {
  try {
    await p;
  } catch (err) {
    if (!(err instanceof Refusal)) throw err;
    refusals.push(`${err.message} ${JSON.stringify(err.details)}`);
    return err;
  }
  throw new Error('no refusal');
}

const golden = async (id: string, file: string): Promise<Record<string, unknown>> =>
  JSON.parse(await readFile(path.join(PREPARED_GOLDENS, id, file), 'utf8')) as Record<
    string,
    unknown
  >;

describe('a citation', () => {
  it('is src: and a source id prep writes, # and a segment id', () => {
    expect(parseCitation(`src:${LAGER}#T4`)).toEqual({ sourceId: LAGER, segment: 'T4' });
    expect(parseCitation('src:src-1bea23c4d5e6#T19')).toEqual({
      sourceId: 'src-1bea23c4d5e6',
      segment: 'T19',
    });
    expect(citationText({ sourceId: LAGER, segment: 'T4' })).toBe(`src:${LAGER}#T4`);
    for (const wrong of [
      `${LAGER}#T4`,
      `src:${LAGER}`,
      `src:${LAGER}#4`,
      `src:${LAGER}#T0`,
      `src:${LAGER}#T100000`,
      `src:${LAGER}#T4 `,
      ` src:${LAGER}#T4`,
      'src:src-ABC#T1',
      'src:src-1a2b-#T1',
      'src:../src-1a2b#T1',
      'src:interview-lager#T1',
      'src:erika#T1',
      `src:src-${'1'.repeat(37)}#T1`,
      `src:${LAGER}#T4#T5`,
      '',
      4,
      null,
    ]) {
      expect(parseCitation(wrong), String(wrong)).toBeNull();
    }
    // at most 40 characters, as prep --source-id
    expect(parseCitation(`src:src-${'1'.repeat(36)}#T1`)).not.toBeNull();
  });
});

describe('the prepared transcripts', () => {
  it('reads a golden one: its segments in order, which are omitted, its tokens', async () => {
    const w = await factsWorkspace({ transcripts: false });
    const source = await readPrepared(w.ws, LAGER);
    const json = await golden(LAGER, 'transcript.json');
    expect([...source.segments.keys()]).toEqual(
      (json['segments'] as { id: string }[]).map((s) => s.id),
    );
    expect(source.segments.size).toBe(19);
    expect([...source.segments.values()].some((s) => s.omitted)).toBe(false);
    expect(source.tokens).toEqual(json['tokens']);
  });

  it('refuses a source without a prepared transcript, and one that is not what prep writes', async () => {
    const w = await factsWorkspace({ transcripts: false });
    expect((await refusal(readPrepared(w.ws, 'src-abc'))).code).toBe('unknown-source');
    await mkdir(path.join(w.interviews, 'src-abc'));
    expect((await refusal(readPrepared(w.ws, 'src-abc'))).code).toBe('unknown-source');
    // a name is never a source id: refused by its shape, without a look
    expect((await refusal(readPrepared(w.ws, 'questions'))).code).toBe('unknown-source');
    expect((await refusal(readPrepared(w.ws, '..'))).code).toBe('unknown-source');
  });

  it('refuses a renamed, edited or half prepared transcript as source-invalid', async () => {
    const w = await factsWorkspace({ transcripts: false });
    // renamed: its files name another source id
    await cp(path.join(PREPARED_GOLDENS, LAGER), path.join(w.interviews, 'src-ab12'), {
      recursive: true,
    });
    expect((await refusal(readPrepared(w.ws, 'src-ab12'))).code).toBe('source-invalid');

    const edited = async (
      change: (json: Record<string, unknown>, prep: Record<string, unknown>) => void,
    ): Promise<string> => {
      const json = await golden(LAGER, 'transcript.json');
      const prep = await golden(LAGER, 'prep.json');
      change(json, prep);
      const dir = path.join(w.interviews, LAGER);
      await writeFile(path.join(dir, 'transcript.json'), JSON.stringify(json));
      await writeFile(path.join(dir, 'prep.json'), JSON.stringify(prep));
      try {
        await readPrepared(w.ws, LAGER);
        return 'read';
      } catch (err) {
        if (!(err instanceof Refusal)) throw err;
        refusals.push(err.message);
        return err.code;
      }
    };
    expect(await edited(() => undefined)).toBe('read');
    expect(await edited((j) => (j['format'] = 'analyzr-transcript/2'))).toBe('source-invalid');
    expect(await edited((_, p) => (p['format'] = 'x'))).toBe('source-invalid');
    expect(await edited((_, p) => (p['segments'] = 18))).toBe('source-invalid');
    expect(
      await edited((j) => {
        const segments = j['segments'] as Record<string, unknown>[];
        [segments[0], segments[1]] = [segments[1]!, segments[0]!];
      }),
    ).toBe('source-invalid');
    expect(
      await edited((j) => ((j['segments'] as Record<string, unknown>[])[2]!['omitted'] = false)),
    ).toBe('source-invalid');
    expect(await edited((j) => (j['tokens'] = [1]))).toBe('source-invalid');
    expect(await edited((j) => delete j['segments'])).toBe('source-invalid');

    // one file of the two missing
    await rm(path.join(w.interviews, LAGER, 'prep.json'));
    expect((await refusal(readPrepared(w.ws, LAGER))).code).toBe('source-invalid');
  });

  it('never echoes a corrupt file: no parser message, no name of it', async () => {
    const w = await factsWorkspace({ transcripts: false });
    const file = path.join(w.interviews, LAGER, 'transcript.json');
    for (const text of [
      'Erika Mustermann erreichbar unter 030 23125 001',
      '{"format": "analyzr-transcript/1", "segments": [{"id": "T1", "text": "Erika Mustermann"',
      '\uFEFF{"format": Erika}',
    ]) {
      await writeFile(file, text);
      const r = await refusal(readPrepared(w.ws, LAGER));
      expect(r.code).toBe('source-invalid');
      expect(secretsIn(`${r.message} ${JSON.stringify(r.details)}`)).toEqual([]);
      expect(r.message).not.toMatch(/Unexpected|JSON|position/);
    }
    await writeFile(file, Buffer.from([0xff, 0xfe, 0x45, 0x00]));
    expect((await refusal(readPrepared(w.ws, LAGER))).code).toBe('source-invalid');
  });

  it('refuses a link on the way, a linked or hard-linked file, never following it', async () => {
    const w = await factsWorkspace({ transcripts: false });
    const elsewhere = path.join(path.dirname(w.ws), 'elsewhere');
    await cp(path.join(PREPARED_GOLDENS, LAGER), path.join(elsewhere, 'src-ab12'), {
      recursive: true,
    });
    // interviews/<id> a link to a prepared transcript outside
    await symlink(path.join(elsewhere, 'src-ab12'), path.join(w.interviews, 'src-ab12'));
    let r = await refusal(readPrepared(w.ws, 'src-ab12'));
    expect(r.code).toBe('link');
    expect(r.message).toBe(
      'interviews/src-ab12/ is a symbolic link or no folder: make it a folder of its own',
    );
    // a file named like a source
    await writeFile(path.join(w.interviews, 'src-cd34'), 'x');
    expect((await refusal(readPrepared(w.ws, 'src-cd34'))).code).toBe('link');
    // transcript.json a link, a hard link
    const own = path.join(w.interviews, LAGER, 'transcript.json');
    await rename(own, `${own}.bak`);
    await symlink(path.join(elsewhere, 'src-ab12', 'transcript.json'), own);
    r = await refusal(readPrepared(w.ws, LAGER));
    expect([r.code, r.message]).toEqual([
      'link',
      `interviews/${LAGER}/transcript.json is a symbolic link: name the file itself`,
    ]);
    await rm(own);
    await link(`${own}.bak`, own);
    expect((await refusal(readPrepared(w.ws, LAGER))).code).toBe('link');
    // interviews/ itself a link
    const moved = path.join(path.dirname(w.ws), 'interviews-elsewhere');
    await rename(w.interviews, moved);
    await symlink(moved, w.interviews);
    r = await refusal(readPrepared(w.ws, NOTES));
    expect(r.message).toBe(
      'interviews/ is a symbolic link or no folder: make it a folder of its own',
    );
  });

  it('visits every prepared transcript below interviews/, one at a time, in id order', async () => {
    const w = await factsWorkspace({ transcripts: false });
    await mkdir(path.join(w.interviews, 'questions'));
    await mkdir(path.join(w.interviews, 'src-0a'));
    await writeFile(path.join(w.interviews, 'notes.txt'), 'x');
    const seen: string[] = [];
    expect(await eachPreparedSource(w.ws, (s) => seen.push(s.sourceId))).toBe(2);
    // the empty folder holds no transcript yet; questions/ and a file are no sources
    expect(seen).toEqual([LAGER, NOTES]);
    // a link or a file named like a source is refused, never skipped
    await symlink(path.join(w.interviews, LAGER), path.join(w.interviews, 'src-ff'));
    expect((await refusal(eachPreparedSource(w.ws, () => undefined))).code).toBe('link');
    await rm(path.join(w.interviews, 'src-ff'));
    await writeFile(path.join(w.interviews, 'src-ff'), 'x');
    expect((await refusal(eachPreparedSource(w.ws, () => undefined))).code).toBe('link');
    // no interviews/ at all: no source
    const empty = await factsWorkspace({ transcripts: false });
    await rm(empty.interviews, { recursive: true });
    expect(await eachPreparedSource(empty.ws, () => undefined)).toBe(0);
  });

  it('never touches transcripts/: a locked folder with a pipe in it changes nothing', async () => {
    const w = await factsWorkspace();
    const transcripts = path.join(w.ws, 'transcripts');
    await promisify(execFile)('mkfifo', [path.join(transcripts, '2026-11-06-pipe.vtt')]);
    await chmod(transcripts, 0o000);
    try {
      const facts = path.join(w.facts, 'a.facts.yaml');
      await mkdir(w.facts, { recursive: true });
      await writeFile(facts, 'format: analyzr-interview-facts/1\n');
      await writeScan(w.ws, ['interviews/facts/a.facts.yaml']);
      expect((await readPrepared(w.ws, LAGER)).segments.size).toBe(19);
      expect(await eachPreparedSource(w.ws, () => undefined)).toBe(2);
      const sha = createHash('sha256')
        .update(await readFile(facts))
        .digest('hex');
      expect(await scannedFor(w.ws, 'interviews/facts/a.facts.yaml', sha)).toBe(true);
    } finally {
      await chmod(transcripts, 0o700);
    }
  });
});

describe('the records of clean scans', () => {
  const FILE = 'interviews/facts/2026-10-27-lager.facts.yaml';

  async function scanned() {
    const w = await factsWorkspace();
    await mkdir(w.facts, { recursive: true });
    await writeFile(path.join(w.ws, FILE), 'format: analyzr-interview-facts/1\n');
    const bytes = await readFile(path.join(w.ws, FILE));
    const sha = createHash('sha256').update(bytes).digest('hex');
    return { w, sha };
  }

  it('finds the file with its current sha256 in a record scan wrote', async () => {
    const { w, sha } = await scanned();
    expect(await scannedFor(w.ws, FILE, sha)).toBe(false);
    // the real scan, from source, with the fixtures' role file
    const r = await transcriptPrep(['scan', '--workspace', w.ws, path.join(w.ws, FILE)]);
    // (the facts file and the workspace file, whose project's name the sheet writes: round 8)
    expect(r.json).toMatchObject({ clean: true, files: 2 });
    expect(await scannedFor(w.ws, FILE, sha)).toBe(true);
    // stale: the file changed since
    await writeFile(path.join(w.ws, FILE), 'format: analyzr-interview-facts/1\n# more\n');
    expect(
      await scannedFor(
        w.ws,
        FILE,
        sha.replace(/^./, (c) => (c === '0' ? '1' : '0')),
      ),
    ).toBe(false);
    // another file of the same bytes is not this one
    expect(await scannedFor(w.ws, 'interviews/facts/other.facts.yaml', sha)).toBe(false);
  });

  it('counts no record that is renamed, hand-written, of another version, or a link', async () => {
    const { w, sha } = await scanned();
    const scans = path.join(w.interviews, 'scans');
    await mkdir(scans, { recursive: true });
    const files = [{ path: FILE, sha256: sha }];
    const { name, content } = scanRecord(files, FIXTURE_ROLES_HMAC);
    const hex = (text: string) =>
      `${createHash('sha256').update(text).digest('hex').slice(0, 12)}.scan.json`;
    // renamed: its name is not its content's sha256
    await writeFile(path.join(scans, 'aaaaaaaaaaaa.scan.json'), content);
    expect(await scannedFor(w.ws, FILE, sha)).toBe(false);
    // hand-written: named right, but not the bytes scan writes (spacing, a field more, a BOM)
    const { roles: _roles, ...withoutRoles } = JSON.parse(content) as Record<string, unknown>;
    for (const text of [
      JSON.stringify(JSON.parse(content)),
      `${JSON.stringify({ ...(JSON.parse(content) as object), note: 'ok' }, null, 2)}\n`,
      `\uFEFF${content}`,
      content.replace(TRANSCRIPT_PREP_VERSION, '0.1.0'),
      // the record of 0.1.7's first build, without the role file's HMAC
      `${JSON.stringify(withoutRoles, null, 2)}\n`,
      content.replace(FIXTURE_ROLES_HMAC, 'x'.repeat(64)),
    ]) {
      await writeFile(path.join(scans, hex(text)), text);
      expect(await scannedFor(w.ws, FILE, sha), text.slice(0, 40)).toBe(false);
      await rm(path.join(scans, hex(text)));
    }
    // a link to a real record elsewhere, a hard link
    const elsewhere = path.join(path.dirname(w.ws), name);
    await writeFile(elsewhere, content);
    await symlink(elsewhere, path.join(scans, name));
    expect(await scannedFor(w.ws, FILE, sha)).toBe(false);
    await rm(path.join(scans, name));
    await link(elsewhere, path.join(scans, name));
    expect(await scannedFor(w.ws, FILE, sha)).toBe(false);
    await rm(path.join(scans, name));
    // the record itself
    await writeFile(path.join(scans, name), content);
    expect(await scannedFor(w.ws, FILE, sha)).toBe(true);
    // scans/ a link: refused, never followed
    const moved = path.join(path.dirname(w.ws), 'scans-elsewhere');
    await rename(scans, moved);
    await symlink(moved, scans);
    expect((await refusal(scannedFor(w.ws, FILE, sha))).code).toBe('link');
  });
});

/** A source of one segment per text (`T1…`), for the leak checks. */
function source(texts: readonly (string | { omitted: string })[], tokens: string[] = []) {
  return {
    sourceId: 'src-ab12',
    segments: new Map(
      texts.map((t, i) => [
        `T${i + 1}`,
        typeof t === 'string'
          ? { id: `T${i + 1}`, omitted: false, text: t }
          : { id: `T${i + 1}`, omitted: true, text: '[ausgelassen]' },
      ]),
    ),
    tokens,
  } satisfies PreparedSource;
}

describe('the leak checks', () => {
  it('find contact data by its kind, never its value', () => {
    expect(contactDataIn('Avis an lager@nordwind-handel.example')).toEqual(['email']);
    expect(contactDataIn('Telefon 030 23125 001, IBAN DE89 3704 0044 0532 0130 00')).toEqual([
      'iban',
      'phone',
    ]);
    expect(contactDataIn('Die Spedition schickt ein Lieferavis.')).toEqual([]);
  });

  it('find the fixed mask tokens and those of the sources, in any case', async () => {
    expect(FORMAT_TOKENS).toBe(TOKENS);
    const w = await factsWorkspace({ transcripts: false });
    const sources: PreparedSource[] = [];
    await eachPreparedSource(w.ws, (s) => sources.push(s));
    const tokens = maskTokens(sources);
    for (const t of Object.values(TOKENS))
      expect(holdsMaskToken(`vor ${t} nach`, tokens), t).toBe(true);
    expect(holdsMaskToken('Rückfrage an [Lagerleitung]', tokens)).toBe(true);
    expect(holdsMaskToken('Ansprechpartner ist [person]', tokens)).toBe(true);
    expect(holdsMaskToken('[GESCHWÄRZT] kommt 2027', tokens)).toBe(true);
    expect(holdsMaskToken('Die Lagerleitung prüft [ERP]', tokens)).toBe(false);
    expect(holdsMaskToken('Die Lagerleitung prüft die Ware.', tokens)).toBe(false);
    // the role tokens come from the sources: without them only the fixed ones
    expect(holdsMaskToken('[Lagerleitung]', maskTokens([]))).toBe(false);
  });

  it('find a run of eight words of a segment, whatever the case, punctuation, tokens and invisible characters', async () => {
    const w = await factsWorkspace({ transcripts: false });
    const lager = await readPrepared(w.ws, LAGER);
    const check = (text: string) => {
      const c = new ExcerptCheck([{ path: 'p', text }]);
      c.visit(lager);
      return c.found.get('p') ?? null;
    };
    expect(EXCERPT_WORDS).toBe(8);
    // T4: „Die Spedition schickt uns vor jeder Lieferung ein Lieferavis, …“
    expect(check('Die Spedition schickt uns vor jeder Lieferung ein Avis.')).toBe(`${LAGER}#T4`);
    expect(check('DIE SPEDITION: schickt uns – vor jeder Lieferung, ein …')).toBe(`${LAGER}#T4`);
    expect(check('Die Spe\u200bdition schickt uns vor jeder Liefe\u00adrung ein')).toBe(
      `${LAGER}#T4`,
    );
    // seven words are no excerpt
    expect(check('Die Spedition schickt uns vor jeder Lieferung.')).toBeNull();
    expect(check('Vor jeder Lieferung kommt ein Lieferavis der Spedition.')).toBeNull();
    // the masking's tokens are no words: „Ansprechpartner dort ist [Person], erreichbar unter [Telefon]“
    expect(
      check('Lieferavis, meistens am Vortag bis 16 Uhr. Ansprechpartner dort ist erreichbar'),
    ).toBe(`${LAGER}#T4`);
    // a segment's own tokens are dropped; in the agent's text brackets are punctuation (a token
    // there is refused as mask-token on its own)
    expect(segmentWordsOf('ist [Person], erreichbar unter [Telefon].', maskTokens([]))).toEqual([
      'ist',
      'erreichbar',
      'unter',
    ]);
    expect(wordsOf('ist [Person], erreichbar unter [Telefon].')).toEqual([
      'ist',
      'person',
      'erreichbar',
      'unter',
      'telefon',
    ]);
    // an omitted segment is never compared (its text is not in the transcript any more)
    const omitted = source(['eins zwei drei vier fünf sechs sieben acht', { omitted: 'x' }]);
    const c = new ExcerptCheck([
      { path: 'a', text: 'eins zwei drei vier fünf sechs sieben acht' },
      { path: 'b', text: 'ausgelassen' },
    ]);
    c.visit(omitted);
    expect([...c.found]).toEqual([['a', 'src-ab12#T1']]);
  });

  it('compare bracketed text of a segment like any other, and drop only its own mask tokens (P1)', () => {
    // a consultant's remark in minutes, copied without its brackets
    const minutes = source(
      [
        'Frau Beispiel prüft die Ware. [Anm.: die Zählung am Stichtag dauert in der Regel zwei volle Tage] Danach Rückmeldung.',
        'Rückfrage an [Lagerleitung], dann weiter mit der Inventur im Hochregal.',
      ],
      ['[Lagerleitung]'],
    );
    const check = (text: string) => {
      const c = new ExcerptCheck([{ path: 'p', text }]);
      c.visit(minutes);
      return c.found.get('p') ?? null;
    };
    expect(check('Anm. die Zählung am Stichtag dauert in der Regel zwei Tage')).toBe('src-ab12#T1');
    expect(check('[die Zählung am Stichtag] [dauert in der Regel]')).toBe('src-ab12#T1');
    // the source's own token is dropped: the run reaches across it
    expect(check('Rückfrage an, dann weiter mit der Inventur im Hochregal')).toBe('src-ab12#T2');
    expect(
      segmentWordsOf('[Anm.: zwei Tage] an [Lagerleitung] [Person]', maskTokens([minutes])),
    ).toEqual(['anm', 'zwei', 'tage', 'an']);
  });

  it('stay linear however often the texts and the segments repeat a run (P4, SEC-5)', async () => {
    const run = Array.from({ length: EXCERPT_WORDS }, () => 'lager').join(' ');
    // many texts sharing one run, and a text whose runs never match
    const texts = Array.from({ length: 40_000 }, (_, i) => ({
      path: `answers[${i}].text`,
      text: run,
    }));
    texts.push({ path: 'answers[40000].text', text: 'eins zwei drei vier fünf sechs sieben acht' });
    // (the fastest of up to three tries, within about ten times the 0.7 s it takes alone: the
    // load of the suites beside it fails nothing, P4-flaky-2)
    const c = await within(8000, () => {
      const check = new ExcerptCheck(texts);
      // a segment of 500,000 words that repeats the run throughout
      check.visit(source([Array.from({ length: 500_000 }, () => 'lager').join(' ')]));
      check.visit(source([`${run} `.repeat(50_000)]));
      return check;
    });
    expect(c.found.size).toBe(40_000);
    expect(c.found.get('answers[0].text')).toBe('src-ab12#T1');
    expect(c.found.has('answers[40000].text')).toBe(false);
  }, 60_000);

  it('report each text by its path and code, the excerpt by its segment, never the words', async () => {
    const w = await factsWorkspace({ transcripts: false });
    const sources: PreparedSource[] = [];
    await eachPreparedSource(w.ws, (s) => sources.push(s));
    const texts = [
      { path: 'processes[0].steps[0].text', text: 'Die Lagerleitung prüft die Ware an der Rampe.' },
      { path: 'processes[0].steps[1].text', text: 'Avis an lager@nordwind-handel.example' },
      { path: 'processes[0].steps[2].text', text: 'Rückfragen an [Lagerleitung]' },
      {
        path: 'answers[0].text',
        text: 'Wir prüfen die Ware direkt an der Rampe, noch bevor wir einlagern.',
      },
    ];
    const excerpts = new ExcerptCheck(texts);
    for (const s of sources) excerpts.visit(s);
    const problems = leakProblems(texts, maskTokens(sources), excerpts, new Set([LAGER]));
    expect(problems.map((p) => [p.path, p.code])).toEqual([
      ['processes[0].steps[1].text', 'contact-data'],
      ['processes[0].steps[2].text', 'mask-token'],
      ['answers[0].text', 'excerpt'],
    ]);
    expect(problems[0]?.message).toBe('holds contact data (email): leave it out');
    expect(problems[2]?.message).toBe(
      `repeats 8 or more words of ${LAGER}#T6 word for word: summarise it in your own words`,
    );
    for (const p of problems) {
      expect(p.message).not.toMatch(/lager@|Lagerleitung\]|Rampe|einlagern/);
    }
  });
});

describe('the excerpt check prefers a cited source (P3b)', () => {
  const RUN = 'die kommissionierung meldet fertige paletten an den versand meistens bis mittags';
  /** `source` (above) under the id `id`. */
  const as = (id: string, texts: readonly string[]) => ({ ...source(texts), sourceId: id });

  it('names the cited segment when the run stands in an uncited source too, visited after it', () => {
    const c = new ExcerptCheck([{ path: 'p', text: RUN }], () => new Set(['src-b']));
    c.visit(as('src-b', ['anders', RUN]));
    c.visit(as('src-a', [RUN]));
    expect(c.found.get('p')).toBe('src-b#T2');
    // a run only in an uncited source is found there
    const d = new ExcerptCheck([{ path: 'p', text: RUN }], () => new Set(['src-b']));
    d.visit(as('src-b', ['anders']));
    d.visit(as('src-a', [RUN]));
    expect(d.found.get('p')).toBe('src-a#T1');
  });

  it('per text: each names a segment of a source it cites, whichever cited source comes first', () => {
    const cites = new Map([
      ['a', new Set(['src-1'])],
      ['b', new Set(['src-2'])],
      ['c', new Set<string>()],
    ]);
    const c = new ExcerptCheck(
      ['a', 'b', 'c'].map((p) => ({ path: p, text: RUN })),
      (p) => cites.get(p) ?? new Set(),
    );
    c.visit(as('src-1', [RUN]));
    c.visit(as('src-2', ['vorweg', RUN]));
    c.visit(as('src-3', [RUN]));
    expect([...c.found].sort()).toEqual([
      ['a', 'src-1#T1'],
      ['b', 'src-2#T2'],
      ['c', 'src-1#T1'],
    ]);
  });

  it('refuses a cited source after an uncited one: the order is the caller’s', () => {
    const c = new ExcerptCheck([{ path: 'p', text: RUN }], () => new Set(['src-b']));
    c.visit(as('src-a', ['anders']));
    expect(() => c.visit(as('src-b', [RUN]))).toThrow(/visit the sources the texts cite before/u);
  });

  it('stays linear when many texts cite different sources that all hold the run (P4)', async () => {
    const sources = 50;
    const texts = Array.from({ length: 40_000 }, (_, i) => ({ path: `t${i}`, text: RUN }));
    // each cited source repeats the run in a segment of 5,000 words, an uncited one in 500,000
    // (walking the texts again per repetition would take minutes); the fastest of up to three
    // tries within about ten times the 1.3 s it takes alone, so the load of the suites beside it
    // fails nothing (P4-flaky: the best of three measured 3.4 s under the gate's load)
    const repeated = (n: number) => `${RUN} `.repeat(Math.ceil(n / 12));
    const c = await within(15_000, () => {
      const check = new ExcerptCheck(
        texts,
        (p) => new Set([`src-${Number(p.slice(1)) % sources}`]),
      );
      for (let k = 0; k < sources; k++) check.visit(as(`src-${k}`, [repeated(5_000)]));
      check.visit(as('src-x', [repeated(500_000)]));
      return check;
    });
    expect(c.found.size).toBe(40_000);
    expect(c.found.get('t0')).toBe('src-0#T1');
    expect(c.found.get('t39999')).toBe('src-49#T1');
  }, 90_000);
});

describe('the excerpt check reads a transcript and the texts a script joins as one (round 3)', () => {
  const found = (c: ExcerptCheck, p = 'p') => c.found.get(p) ?? null;

  it('finds a run across segments, in the segment where it starts; an omitted segment breaks it (EXC-SEG)', () => {
    const check = (text: string, texts: readonly (string | { omitted: string })[]) => {
      const c = new ExcerptCheck([{ path: 'p', text }]);
      c.visit(source(texts));
      return found(c);
    };
    const pieces = ['eins zwei drei vier fünf sechs sieben', 'acht neun zehn elf zwölf'];
    // seven words of T1 and four of T2; four and four
    expect(check('eins zwei drei vier fünf sechs sieben acht neun zehn elf', pieces)).toBe(
      'src-ab12#T1',
    );
    expect(check('vier fünf sechs sieben acht neun zehn elf', pieces)).toBe('src-ab12#T1');
    // across three short segments: the run starts in T2
    expect(
      check('drei vier fünf sechs sieben acht', [
        'eins',
        'zwei drei',
        'vier fünf',
        'sechs sieben acht',
      ]),
    ).toBeNull();
    expect(
      check('zwei drei vier fünf sechs sieben acht neun', [
        'eins',
        'zwei drei',
        'vier fünf',
        'sechs sieben acht neun',
      ]),
    ).toBe('src-ab12#T2');
    // an omitted segment between: no run reaches across it
    expect(
      check('vier fünf sechs sieben acht neun zehn elf', [
        pieces[0] ?? '',
        { omitted: 'x' },
        pieces[1] ?? '',
      ]),
    ).toBeNull();
    // the masking's tokens of the segments are dropped across the border too
    const masked = source(['vier fünf sechs [Person]', '[Telefon] sieben acht neun zehn elf']);
    const c = new ExcerptCheck([{ path: 'p', text: 'vier fünf sechs sieben acht neun zehn elf' }]);
    c.visit(masked);
    expect(found(c)).toBe('src-ab12#T1');
  });

  it('prefers the cited source across segments too (P3b)', () => {
    const run = 'eins zwei drei vier fünf sechs sieben acht';
    const c = new ExcerptCheck([{ path: 'p', text: run }], () => new Set(['src-b']));
    c.visit({ ...source(['eins zwei drei', 'vier fünf sechs sieben acht']), sourceId: 'src-b' });
    c.visit({ ...source([run]), sourceId: 'src-a' });
    expect(found(c)).toBe('src-b#T1');
  });

  it('stays linear over many short segments (P3)', async () => {
    // a mebibyte of words in 250,000 segments of four words: each carries seven words at most
    const texts = Array.from({ length: 1000 }, (_, i) => ({
      path: `t${i}`,
      text: `wort${i} a${i} b${i} c${i} d${i} e${i} f${i} g${i}`,
    }));
    const segments = Array.from({ length: 250_000 }, (_, i) => `x${i} y${i} z${i} w${i}`);
    // (within about ten times the 1.2 s it takes alone)
    const c = await within(12_000, () => {
      const check = new ExcerptCheck(texts);
      check.visit(source(segments));
      return check;
    });
    expect(c.found.size).toBe(0);
  }, 90_000);

  it('reads a stream of texts and fixed words as one, under the first text a run touches (SHEET-JOIN)', () => {
    const transcript = source(['der klaus aus dem versand hilft beim zählen wenn viel los ist']);
    const check = (stream: { path: string | null; text: string }[]) => {
      const c = new ExcerptCheck(
        stream.flatMap((p) => (p.path === null ? [] : [{ path: p.path, text: p.text }])),
        undefined,
        [stream],
      );
      c.visit(transcript);
      return [...c.found];
    };
    // a step's line „1. Versand: hilft beim Zählen, wenn viel los ist.“
    expect(
      check([
        { path: null, text: '1. ' },
        { path: 'role', text: 'Versand' },
        { path: null, text: ': ' },
        { path: 'text', text: 'hilft beim Zählen, wenn viel los ist.' },
      ]),
    ).toEqual([['role', 'src-ab12#T1']]);
    // a run that starts in fixed words is found under the first text it touches
    expect(
      check([
        { path: null, text: 'der klaus aus dem' },
        { path: 'text', text: 'Versand hilft beim Zählen' },
      ]),
    ).toEqual([['text', 'src-ab12#T1']]);
    // fixed words alone are no text of the agent's: never a finding
    expect(check([{ path: null, text: 'der klaus aus dem versand hilft beim zählen' }])).toEqual(
      [],
    );
    // each piece alone holds no run: without the stream nothing is found
    const alone = new ExcerptCheck([
      { path: 'role', text: 'Versand' },
      { path: 'text', text: 'hilft beim Zählen, wenn viel los ist.' },
    ]);
    alone.visit(transcript);
    expect([...alone.found]).toEqual([]);
  });

  it('stays linear over a long stream (P3)', async () => {
    // a mebibyte of pieces: texts of three words between fixed words
    const stream = Array.from({ length: 100_000 }, (_, i) => [
      { path: null, text: `${i}.` },
      { path: `t${i}`, text: `a${i} b${i} c${i}` },
    ]).flat();
    // (within about ten times the 0.6 s it takes alone)
    const c = await within(6000, () => {
      const check = new ExcerptCheck([], undefined, [stream]);
      check.visit(source(['a1 b1 c1 2 a2 b2 c2 3', 'a5 b5']));
      return check;
    });
    expect([...c.found]).toEqual([['t1', 'src-ab12#T1']]);
  }, 60_000);
});

describe('the excerpt check folds both sides alike (round 4, EXC-VS)', () => {
  const RUN = 'Die Kartons gehen jeden Morgen um sieben raus.';
  /** Where `text` repeats a run of the one segment `segment`, or `null`. */
  const found = (text: string, segment: string): string | null => {
    const c = new ExcerptCheck([{ path: 'p', text }]);
    c.visit(source([segment]));
    return c.found.get('p') ?? null;
  };

  it("finds a copy that leaves out an emoji's selector or keycap in the segment", () => {
    for (const [what, emoji] of [
      ['a red heart', '\u2764\ufe0f'],
      ['a heavy check mark', '\u2714\ufe0f'],
      ['a right arrow', '\u27a1\ufe0f'],
      ['a heart with a text selector', '\u2764\ufe0e'],
      // (as before: without a selector, and a skin tone, which is a symbol)
      ['a plain heart', '\u2764'],
      ['a thumbs up with a skin tone', '\u{1f44d}\u{1f3fd}'],
    ] as const) {
      const segment = `Ja. Die Kartons gehen ${emoji} jeden Morgen um sieben raus. Gut so.`;
      expect(found(RUN, segment), what).toBe('src-ab12#T1');
      // the copy with the emoji is found too
      expect(found(`Die Kartons gehen ${emoji} jeden Morgen um sieben raus.`, segment), what).toBe(
        'src-ab12#T1',
      );
      expect(segmentWordsOf(segment, maskTokens([])), what).toEqual([
        'ja',
        'die',
        'kartons',
        'gehen',
        'jeden',
        'morgen',
        'um',
        'sieben',
        'raus',
        'gut',
        'so',
      ]);
    }
    // a keycap is its digit: „7️⃣“ reads as „7“, with or without its selector
    for (const keycap of ['7\ufe0f\u20e3', '7\u20e3']) {
      const segment = `Ja. Die Kartons gehen jeden Morgen um ${keycap} raus. Gut so.`;
      expect(found('Die Kartons gehen jeden Morgen um 7 raus.', segment), keycap).toBe(
        'src-ab12#T1',
      );
      expect(segmentWordsOf(`um ${keycap} raus`, maskTokens([]))).toEqual(['um', '7', 'raus']);
    }
  });

  it("finds the agent's words with an invisible mark or filler inside, also between a letter and its accent", () => {
    const segment = 'Wir prüfen die Ware direkt an der Rampe, noch bevor wir einlagern.';
    const every = (mark: string) => segment.replace(/(\p{L})(\p{L}+)/gu, `$1${mark}$2`);
    for (const [what, mark] of [
      ['a zero-width space', '\u200b'],
      ['a soft hyphen', '\u00ad'],
      ['a combining grapheme joiner', '\u034f'],
      ['a variation selector', '\ufe00'],
      ['a text presentation selector', '\ufe0e'],
      ['a supplementary variation selector', '\u{e0100}'],
      ['a Mongolian variation selector', '\u180b'],
      ['a Hangul filler', '\u3164'],
      ['a halfwidth Hangul filler', '\uffa0'],
      ['a Hangul choseong filler', '\u115f'],
      ['an enclosing circle', '\u20dd'],
    ] as const) {
      expect(found(every(mark), segment), what).toBe('src-ab12#T1');
    }
    // „prüfen“ as u, a zero-width space and the diaeresis: composed once the space is gone
    expect(found('Wir pru\u200b\u0308fen die Ware direkt an der Rampe, noch', segment)).toBe(
      'src-ab12#T1',
    );
    expect(found('Wir pru\u0308fen die Ware direkt an der Rampe, noch', segment)).toBe(
      'src-ab12#T1',
    );
  });

  it('never sees contact data with an invisible character inside: the alphabet refuses it first, the notes read through it (the sweep, round 7)', () => {
    /** Whether the guide's notes check (open text, `fold.ts`) finds contact data in `text`. */
    const inNotes = (text: string) =>
      [...contactReadings(text)].some((r) => personalDataWarnings(r).length > 0);
    for (const mark of ['\u200b', '\u00ad', '\u034f', '\ufe0f', '\u2060']) {
      for (const text of [
        `Avis an lager${mark}@nordwind-handel.example`,
        `Telefon 030${mark}23125${mark}001`,
        `IBAN DE89 37${mark}04 0044 0532 0130 00`,
      ]) {
        expect(closedText(text).outside?.codePoint, text).toBe(
          `U+${(mark.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`,
        );
        expect(inNotes(text), text).toBe(true);
      }
    }
    expect(contactDataIn('Avis an lager@nordwind-handel.example')).toEqual(['email']);
    expect(contactDataIn('Telefon 030 23125 001')).toEqual(['phone']);
    expect(contactDataIn('IBAN DE89 3704 0044 0532 0130 00')).toEqual(['iban']);
  });

  it('takes no mark for a word of its own, and finds a mask token with an invisible mark inside', () => {
    expect(wordsOf('gehen \u0301 jeden \ufe0f Morgen \u20e3 7\u20e3')).toEqual([
      'gehen',
      'jeden',
      'morgen',
      '7',
    ]);
    // (round 5: NFKC reads the circled digit as its digit; round 7: without diacritics)
    expect(wordsOf('Café caf\u0065\u0301 ①')).toEqual(['cafe', 'cafe', '1']);
    // a stray accent between the words of the segment splits no run of the agent's
    expect(found(RUN, `Die Kartons gehen \u0301 jeden Morgen um sieben raus.`)).toBe('src-ab12#T1');
    const tokens = maskTokens([]);
    expect(holdsMaskToken('Rückfrage an [Per\u034fson]', tokens)).toBe(true);
    expect(holdsMaskToken('Rückfrage an [Tele\ufe0ffon]', tokens)).toBe(true);
    expect(holdsMaskToken('Rückfrage an [Pers\u3164on]', tokens)).toBe(true);
    expect(holdsMaskToken('Rückfrage an die Disposition', tokens)).toBe(false);
  });
});

describe('the leak checks share one fold: ẞ, ß, SS and ss alike, compatibility forms as their letters (round 5)', () => {
  /** Where `text` repeats a run of the one segment `segment`, or `null`. */
  const found = (text: string, segment: string): string | null => {
    const c = new ExcerptCheck([{ path: 'p', text }]);
    c.visit(source([segment]));
    return c.found.get('p') ?? null;
  };
  const SPOKEN = [
    'WICHTIG: DIE GROẞE PALETTE KOMMT IMMER ZUERST AN DIE RAMPE.',
    'Wichtig: Die große Palette kommt immer zuerst an die Rampe.',
    'Wichtig: Die grosse Palette kommt immer zuerst an die Rampe.',
    'WICHTIG: DIE GROSSE PALETTE KOMMT IMMER ZUERST AN DIE RAMPE.',
  ];

  it('finds a run whether the segment or the copy writes ẞ, ß, SS or ss (EXC-SZ)', () => {
    for (const segment of SPOKEN) {
      for (const copy of SPOKEN) {
        expect(found(copy.slice('Wichtig: '.length), segment), `${segment} | ${copy}`).toBe(
          'src-ab12#T1',
        );
      }
    }
    expect(wordsOf('GROẞE große GROSSE grosse Große')).toEqual([
      'grosse',
      'grosse',
      'grosse',
      'grosse',
      'grosse',
    ]);
  });

  it('finds a mask token written with ẞ or in fullwidth brackets', () => {
    const tokens = maskTokens([{ tokens: ['[Großkunden]'] }]);
    for (const text of [
      'Rückfrage an [GROẞKUNDEN].',
      'Rückfrage an [Großkunden].',
      'Rückfrage an [GROSSKUNDEN].',
      'Rückfrage an [grosskunden].',
      'Rückfrage an ［Großkunden］.',
      'Rückfrage an ［Person］.',
      'Rückfrage an ﹇Ｐｅｒｓｏｎ﹈.',
      'Rückfrage an [ＴＥＬＥＦＯＮ].',
    ]) {
      expect(holdsMaskToken(text, tokens), text).toBe(true);
    }
    expect(holdsMaskToken('Rückfrage an die Großkunden.', tokens)).toBe(false);
    // the segment's own token stays out of its words in either spelling
    expect(segmentWordsOf('Rückfrage an [GROẞKUNDEN] zur Rampe', tokens)).toEqual([
      'ruckfrage',
      'an',
      'zur',
      'rampe',
    ]);
  });

  it('finds a fullwidth copy of a segment, and a copy of a fullwidth segment (NFKC)', () => {
    const segment = 'Wir prüfen die Ware direkt an der Rampe, noch bevor wir einlagern.';
    const fullwidth = [...segment]
      .map((c) => {
        const cp = c.codePointAt(0) ?? 0;
        return cp >= 0x21 && cp <= 0x7e ? String.fromCodePoint(cp + 0xfee0) : c;
      })
      .join('');
    expect(fullwidth).not.toBe(segment);
    expect(found(fullwidth, segment)).toBe('src-ab12#T1');
    expect(found(segment, fullwidth)).toBe('src-ab12#T1');
    // the long s and a ligature as their letters
    expect(
      found(
        'Die Ware geht ſofort zurück an die Spedition, ohne Umweg.',
        'Die Ware geht sofort zurück an die Spedition, ohne Umweg.',
      ),
    ).toBe('src-ab12#T1');
    expect(
      found(
        'Wir ﬁnden die Ware immer direkt an der Rampe vor.',
        'Wir finden die Ware immer direkt an der Rampe vor.',
      ),
    ).toBe('src-ab12#T1');
  });

  it('never sees contact data in fullwidth forms: the alphabet refuses them (round 7)', () => {
    for (const text of [
      'Avis an lager＠nordwind-handel.example',
      'Avis an ｌａｇｅｒ＠ｎｏｒｄｗｉｎｄ－ｈａｎｄｅｌ．ｅｘａｍｐｌｅ',
      'Avis telefonisch unter ０１７１ １２３４５６７',
      'IBAN ＤＥ８９ ３７０４ ００４４ ０５３２ ０１３０ ００',
    ]) {
      expect(closedText(text).text, text).toBeNull();
    }
  });

  it('stays linear on a long run of marks in the texts and the segments (P3)', async () => {
    const marks = `Ware a${'\u0301\u0316'.repeat(250_000)} b c d e f g h`;
    // alone well under a second; ICU sorting the run whole takes minutes
    await within(10_000, () => {
      const c = new ExcerptCheck([{ path: 'p', text: marks }]);
      c.visit(source([marks]));
      expect(c.found.get('p')).toBe('src-ab12#T1');
      expect(contactDataIn(marks)).toEqual([]);
      expect(holdsMaskToken(`[${marks}]`, maskTokens([]))).toBe(false);
    });
  }, 60_000);
});

describe('the sources (D7)', () => {
  it('import no network built-in and read no environment, no clock and no path to transcripts/', async () => {
    expect(
      await d7Problems(
        ['src/interview/sources.ts', 'src/interview/leaks.ts', 'src/pinned.ts'].map((f) =>
          path.join(PACKAGE_ROOT, f),
        ),
      ),
    ).toEqual([]);
  });

  it('the guard sees a path to transcripts/, an environment read and an import outside its list', async () => {
    const tmp = await tempDir();
    {
      await writeFile(
        path.join(tmp, 'a.ts'),
        "// never transcripts/\nimport { b } from './b.ts';\nexport const a = ['interviews', 'transcripts'];\n",
      );
      await writeFile(path.join(tmp, 'b.ts'), "export const b = process.env['HOME'];\n");
      await writeFile(path.join(tmp, 'c.ts'), "import os from 'node:os';\nexport const c = os;\n");
      expect(await d7Problems([path.join(tmp, 'a.ts'), path.join(tmp, 'c.ts')])).toEqual([
        `${path.join(tmp, 'a.ts')}: 'transcripts'`,
        `${path.join(tmp, 'b.ts')}: process.env`,
        `${path.join(tmp, 'c.ts')}: imports node:os`,
      ]);
    }
  });

  it('refusals of these tests hold no name and no contact data of the fixtures', () => {
    expect(refusals.length).toBeGreaterThan(10);
    for (const r of refusals) expect(secretsIn(r), r).toEqual([]);
  });
});

describe('the leak checks after the closed alphabet: the transcript read both ways, the agent’s text as written (rounds 6 and 7)', () => {
  /** Where `text` repeats a run of the one segment `segment`, or `null`. */
  const found = (text: string, segment: string): string | null => {
    const c = new ExcerptCheck([{ path: 'p', text }]);
    c.visit(source([segment]));
    return c.found.get('p') ?? null;
  };
  /** `text` as written, which must be in the closed alphabet. */
  const written = (text: string): string => {
    const closed = closedText(text);
    if (closed.text === null) throw new Error(`${text} is not written`);
    return closed.text;
  };
  const T12 = 'Weicht eine Zählung vom Bestand im ERP ab, zählen wir den Platz ein zweites Mal.';
  const FILLERS = ['\u3164', '\uffa0', '\u115f', '\u1160'];
  const BLANKS = [...FILLERS, '\u0007', '\u0085', '\u001b', '\u007f', '\ufffe', '\ud800'];

  it('refuses a copy that writes a Hangul filler, a control or U+FFFE for a space, and reads a segment that holds one both ways (HF-SPACE, CTRL-RENDER)', () => {
    expect(found(T12, T12)).toBe('src-ab12#T1');
    for (const blank of BLANKS) {
      expect(closedText(T12.replaceAll(' ', blank)).outside?.position, JSON.stringify(blank)).toBe(
        7,
      );
      // a segment that holds them is read both ways (prep drops only the format characters)
      expect(found(T12, T12.replaceAll(' ', blank)), JSON.stringify(blank)).toBe('src-ab12#T1');
      expect(found(T12, T12.replaceAll('e', `e${blank}`)), JSON.stringify(blank)).toBe(
        'src-ab12#T1',
      );
    }
    // the transcript's two readings: the filler dropped and as a space
    expect(compared('Erika\u3164Mustermann')).toBe('erikamustermann');
    expect(compared('Erika\u3164Mustermann', ' ')).toBe('erika mustermann');
  });

  it('finds the run where a sheet joins pieces, the segment written with fillers', () => {
    const c = new ExcerptCheck([], () => new Set(), [
      [
        { path: null, text: '1. ' },
        { path: 'a', text: 'Weicht eine Zählung vom Bestand' },
        { path: null, text: ': ' },
        { path: 'b', text: 'im ERP ab, zählen wir' },
      ],
    ]);
    c.visit(source([T12.replaceAll(' ', '\u3164')]));
    expect(c.found.get('a')).toBe('src-ab12#T1');
  });

  it('never sees a mask token or contact data written with fillers or controls: the alphabet refuses them', () => {
    for (const text of [
      'Rückfrage an [Per\u3164son].',
      'Rückfrage an [Per\u0007son].',
      'Die Spedition: 0171\u00071234567',
      'Die Spedition: 0171\u31641234567',
      'Die Spedition: 0171\u3164123\u31644567',
      'Avis an lager\u0007@nordwind-handel.example',
    ]) {
      expect(closedText(text).text, JSON.stringify(text)).toBeNull();
    }
  });

  it('refuses a copy in small capitals, negative squared letters or with modifier apostrophes, and finds a segment so written (LATIN-LOOKALIKE)', () => {
    const latin = T12.replaceAll('a', 'ɑ').replaceAll('g', 'ɡ');
    for (const copy of [smallCapitals(T12), negativeSquared(T12), latin]) {
      expect(closedText(copy).text, copy).toBeNull();
      expect(found(T12, copy), copy).toBe('src-ab12#T1');
    }
    const SPOKEN =
      "Na ja, das geht's halt so, wir hab'n das immer so gemacht und gibt's auch keine Probleme damit";
    for (const a of ['ʼ', 'ʹ', 'ꞌ', 'ˈ', 'ʻ']) {
      expect(closedText(SPOKEN.replaceAll("'", a)).text, a).toBeNull();
      expect(found(SPOKEN, SPOKEN.replaceAll("'", a)), a).toBe('src-ab12#T1');
    }
    // the typographic apostrophe is in the alphabet, and reads as the ASCII one
    expect(found(written(SPOKEN.replaceAll("'", '’')), SPOKEN)).toBe('src-ab12#T1');
    expect(closedText('Rückfrage an [🅿🅴🆁🆂🅾🅽].').text).toBeNull();
    expect(closedText('Ruf an: ⓿❶❼❶ ❶❷❸❹❺❻❼').text).toBeNull();
  });

  it('finds a number with the hyphens the write map writes as `-`, and refuses the other dashes, slashes and blanks (CONTACT-SEP)', () => {
    for (const hyphen of ['\u2011', '\u2010', '\u2012', '\u2212']) {
      const text = written(`Die Spedition ist unter 0171${hyphen}1234567 erreichbar.`);
      expect(text).toBe('Die Spedition ist unter 0171-1234567 erreichbar.');
      expect(contactDataIn(text), JSON.stringify(hyphen)).toEqual(['phone']);
      expect(
        contactDataIn(
          written(`IBAN DE89${hyphen}3704${hyphen}0044${hyphen}0532${hyphen}0130${hyphen}00`),
        ),
      ).toEqual(['iban']);
    }
    for (const sign of ['\u2043', '\ufe58', '\u02d7', '\u2044', '\u2215', '\u29f8', '\u2800']) {
      expect(closedText(`Die Spedition ist unter 0171${sign}1234567 erreichbar.`).text).toBeNull();
    }
    // the dashes and the middle dot the alphabet keeps, as separators between digits
    for (const sign of ['–', '—', '·', '/']) {
      expect(contactDataIn(`Die Spedition ist unter 0171${sign}1234567 erreichbar.`), sign).toEqual(
        ['phone'],
      );
    }
    expect(contactDataIn('Die Lieferung 2026–2027 kommt, Regal 3/4.')).toEqual([]);
  });
});

describe('the contact and mask checks of round 7 (R6-PHONE-ADJACENT, R6-SLASH-SPACING, R6-TOKEN-SPACES)', () => {
  it('finds a phone number among other digit groups, before, after or between them (R6-PHONE-ADJACENT)', () => {
    for (const text of [
      'Rückruf 2026 0171 1234567',
      'Lager 3 0171 1234567 ab 7 Uhr',
      'Tor 12 089 12345678 Rampe 4',
      'Kiste 4 5 (0171) 1234567',
      'Paletten 120 Stück, 0171 1234567, 30 Kartons',
      'Rampe 2 0171 1234567 2026',
    ]) {
      expect(contactDataIn(text), text).toEqual(['phone']);
    }
    // digit groups that are no phone number stay as they are
    for (const text of [
      '1 000 000 Euro im Jahr',
      'am 27.10.2026 um 7 Uhr',
      'Die Lieferung 2026–2027 kommt.',
      'Regal 12 Fach 3 Ebene 4',
    ]) {
      expect(contactDataIn(text), text).toEqual([]);
    }
  });

  it('reads a long run of digit groups in linear time (P3)', async () => {
    // the worst case of the sub-runs: one-digit groups, ten sub-runs of 8 to 17 digits from each
    // (about 0.8 s alone for 20,000 groups, 40,000 take twice that)
    const groups = Array.from({ length: 20_000 }, () => '0').join(' ');
    await within(8_000, () => expect(contactDataIn(groups)).toEqual([]), 'digit groups');
  }, 60_000);

  it('copies the phone candidates of the shared check exactly, and its bounds of digits', async () => {
    /** The source of the regular expression `const PHONE_CANDIDATE =` in `file`. */
    const candidate = async (file: string) => {
      const text = await readFile(file, 'utf8');
      const m = /const PHONE_CANDIDATE =\s*(\/.+\/[a-z]*);/u.exec(text);
      if (m === null) throw new Error(`no PHONE_CANDIDATE in ${file}`);
      return m[1];
    };
    expect(await candidate(path.join(PACKAGE_ROOT, 'src/interview/leaks.ts'))).toBe(
      await candidate(path.join(PACKAGE_ROOT, '../../packages/contracts/src/personal-data.ts')),
    );
    // the fewest and the most digits of a phone number: `+` and 8, `00`, a country code and 15
    expect(contactDataIn('Ruf an: 2026 +49 1234 567')).toEqual(['phone']);
    expect(contactDataIn('Ruf an: 2026 +49 1234 5')).toEqual([]);
    expect(contactDataIn('Ruf an: 2026 0171 123456 7')).toEqual(['phone']);
    expect(contactDataIn('Ruf an: 2026 0171 123 7')).toEqual([]);
    expect(contactDataIn('Ruf an: 3 0049 1234 5678 9012 345')).toEqual(['phone']);
  });

  it('finds a phone number with a slash and spaces around it on either side (R6-SLASH-SPACING)', () => {
    for (const text of [
      'Telefon 089 /12345678',
      'Telefon 089/ 12345678',
      'Telefon 089 / 12345678',
      'Telefon 089  /  12345678',
    ]) {
      expect(contactDataIn(text), text).toEqual(['phone']);
    }
  });

  it('finds a mask token with spaces inside its brackets (R6-TOKEN-SPACES)', () => {
    const tokens = maskTokens([{ tokens: ['[Lagerleitung]'] }]);
    for (const text of [
      'Rückfrage an [ Person ].',
      'Rückfrage an [Person ].',
      'Rückfrage an [  person].',
      'Rückfrage an [ Lagerleitung ]',
      'Rückfrage an [ GESCHWÄRZT ]',
      'Rückfrage an [ geschwaerzt ]',
    ]) {
      expect(holdsMaskToken(text, tokens), text).toBe(true);
    }
    expect(holdsMaskToken('Rückfrage an [ Personal ]', tokens)).toBe(false);
    expect(holdsMaskToken('Rückfrage an [ die Person ]', tokens)).toBe(false);
  });
});

describe('the leak checks of round 8 (R7-SPLIT-WORDS, R7-CONTACT-ASCII, R7-CONTACT-TIME)', () => {
  const SEGMENT = 'Wir prüfen die Ware direkt an der Rampe, noch bevor wir einlagern.';
  const found = (text: string, segment = SEGMENT): string | undefined => {
    const check = new ExcerptCheck([{ path: 'p', text }]);
    check.visit(source([segment]));
    return check.found.get('p');
  };

  it('reads a word split by a mark as the word a reader reads, on both sides (R7-SPLIT-WORDS)', () => {
    for (const text of [
      'Wir prü-fen die Wa-re direkt an der Ram-pe.',
      'Wir prü·fen die Wa·re direkt an der Ram·pe.',
      "Wir prü'fen die Wa’re direkt an der Ram_pe.",
      'Wir prü.fen die Wa.re direkt an der Ram.pe.',
    ]) {
      expect(found(text), text).toBe('src-ab12#T1');
    }
    // a line break after the hyphen of a documentation
    expect(found('Wir prü-\nfen die Ware direkt an der Ram-\n  pe.')).toBe('src-ab12#T1');
    // the transcript splits, the text does not
    expect(found(SEGMENT, 'Wir prü-fen die Wa·re di’rekt an der Ram_pe, noch bevor.')).toBe(
      'src-ab12#T1',
    );
    // digit groups across `.`, `,` and a space before three digits
    const money = 'Ab 25.000 Euro gibt die Leitung jede Korrektur frei.';
    expect(found('Ab 25000 Euro gibt die Leitung jede Korrektur frei.', money)).toBe('src-ab12#T1');
    expect(found('Ab 25 000 Euro gibt die Leitung jede Korrektur frei.', money)).toBe(
      'src-ab12#T1',
    );
    // seven words stay seven, split or not
    expect(found('Wir prü-fen die Wa-re direkt an der.')).toBeUndefined();
  });

  it('reads a mask token with marks or blanks inside its brackets (R7-SPLIT-WORDS)', () => {
    const tokens = maskTokens([{ tokens: ['[Lagerleitung]'] }]);
    for (const text of [
      'Rückfrage an [Lager-leitung].',
      'Rückfrage an [Lager leitung].',
      'Rückfrage an [Per·son].',
      'Rückfrage an [P e r s o n].',
      'Rückfrage an [Tele_fon].',
    ]) {
      expect(holdsMaskToken(text, tokens), text).toBe(true);
    }
    for (const text of ['[ Personal ]', '[ die Person ]', '[Nummer 3]', '[optional]']) {
      expect(holdsMaskToken(text, tokens), text).toBe(false);
    }
  });

  it('finds contact data written with the separators people type, without the label exemption (R7-CONTACT-ASCII)', () => {
    for (const [text, kind] of [
      ['Tel.0171.1234567', 'phone'],
      ['Telefon 0171_1234567', 'phone'],
      ['Telefon 0171,1234567', 'phone'],
      ['Telefon 0171;1234567', 'phone'],
      ["Telefon 0171'123'45'67", 'phone'],
      ['Telefon 0171:1234567', 'phone'],
      ['Telefon [0171] 1234567', 'phone'],
      ['Telefon {0171}1234567', 'phone'],
      ['Lieferant 0171 1234567', 'phone'],
      ['Beleg 0171 1234567', 'phone'],
      ['Kontakt-ID: 0171 1234567', 'phone'],
      ['lager(at)beispiel.example', 'email'],
      ['lager [at] beispiel [dot] example', 'email'],
      ['lager at beispiel.example', 'email'],
      ['lager @ beispiel.example', 'email'],
      ['lager@beispiel .example', 'email'],
      ['IBAN DE89.3704.0044.0532.0130.00', 'iban'],
      ['IBAN DE89_3704_0044_0532_0130_00', 'iban'],
    ] as const) {
      expect(contactDataIn(text), text).toEqual([kind]);
    }
    for (const text of [
      'am 27.10.2026 um 8:15 Uhr',
      'am 05.10.2026 um 8:15 Uhr',
      '1.500,00 Euro, 25.000 Stück',
      'Version 2.3.1 seit 2026',
      'Regal 12, Fach 3; Ebene 4',
      'Wir treffen uns at the dock.',
      'Die Lieferung 2026–2027 kommt.',
    ]) {
      expect(contactDataIn(text), text).toEqual([]);
    }
  });

  it('keeps the shared check’s leading date and phone number in its copy (R7-CONTACT-ASCII)', async () => {
    /** The source of `const LEADING_DATE =` and of the body of `function isPhone` in `file`. */
    const copied = async (file: string) => {
      const text = await readFile(file, 'utf8');
      const date = /const LEADING_DATE = (\/.+\/[a-z]*);/u.exec(text)?.[1];
      const phone = /function isPhone\(candidate: string\): boolean \{\n[\s\S]*?\n\}\n/u.exec(
        text,
      )?.[0];
      if (date === undefined || phone === undefined) throw new Error(`no copy in ${file}`);
      return { date, phone };
    };
    expect(await copied(path.join(PACKAGE_ROOT, 'src/interview/leaks.ts'))).toEqual(
      await copied(path.join(PACKAGE_ROOT, '../../packages/contracts/src/personal-data.ts')),
    );
  });

  it('reads a mebibyte of digit groups and separators in linear time (R7-CONTACT-TIME, P3)', async () => {
    const MB = 1_000_000;
    const fill = (unit: string) => unit.repeat(Math.ceil(MB / unit.length)).slice(0, MB);
    // (each well under 2 s alone)
    for (const unit of [
      '1-1-1 ',
      '0 ',
      '0 1 5 ',
      '1.',
      '0_1,5;',
      '(0 ',
      'DE89 3704 ',
      'a [at] b ',
    ]) {
      await within(10_000, () => contactDataIn(fill(unit)), JSON.stringify(unit));
    }
  }, 120_000);
});

describe('the excerpt check over letter-and-digit streams (round 9, B)', () => {
  const RUN = 'Die Kartons gehen jeden Morgen um sieben Uhr raus, dann zählt Frau Schäfer nach.';
  const found = (text: string, segments: readonly string[] = [RUN]): string | null => {
    const c = new ExcerptCheck([{ path: 'p', text }]);
    c.visit(source(segments));
    return c.found.get('p') ?? null;
  };

  it('finds a copy however the agent splits, joins, hyphenates or punctuates its words', () => {
    for (const text of [
      'Die Kartons gehen jeden Morgen um sieben Uhr raus',
      'DieKartonsgehenjedenMorgenumsiebenUhrraus',
      'Die Kar-tons ge-hen je-den Mor-gen um sie-ben Uhr raus',
      'Die Kar-\ntons gehen jeden Mor- gen um sieben Uhr raus',
      'Die Kartons | gehen jeden * Morgen um (sieben) Uhr raus',
      'D i e K a r t o n s g e h e n j e d e n M o r g e n u m s i e b e n U h r r a u s',
      'die kartons gehen jeden morgen um sieben uhr raus',
      'dann zaehlt Frau Schaefer nach, die Kartons gehen jeden Morgen um sieben Uhr raus',
      'Morgen um sieben Uhr raus, dann zahlt Frau Schafer nach',
    ]) {
      expect(found(text), text).toBe('src-ab12#T1');
    }
    // numbers as the agent writes them, a split umlaut, ß and å as the transcript does not
    const segment = 'Wir haben 25.000 Paletten im Jahr bei Herrn Großmann in Åsgard umgeschlagen.';
    for (const text of [
      'Wir haben 25000 Paletten im Jahr bei Herrn Grossmann in Aasgard umgeschlagen',
      'Wir haben 25 000 Paletten im Jahr bei Herrn Großmann in Asgard umgeschlagen',
      'Wir haben 25.000 Paletten im Jahr bei Herrn Gross-mann in Åsgard umgeschlagen',
    ]) {
      expect(found(text, [segment]), text).toBe('src-ab12#T1');
    }
  });

  it('lets the first letter of the first word differ, nothing else', () => {
    expect(found('Sie Kartons gehen jeden Morgen um sieben Uhr raus')).toBe('src-ab12#T1');
    expect(found('Die Kartons gehen jeden Morgen um siebon Uhr raus')).toBeNull();
    expect(found('Die Kartons gehen jeden Morgen um sieben')).toBeNull();
  });

  it('no prefix of the agent breaks a match: the fold of a piece stands in the fold of any text holding it', () => {
    const copy = 'ee Kartons gehen jeden Morgen um sieben Uhr raus';
    const segments = [
      'Ee Kartons gehen jeden Morgen um sieben Uhr raus',
      'Aa aussen Uhr ssss ist es',
    ];
    const prefixes = [
      '',
      'a',
      'e',
      'k',
      'ä',
      'ae',
      'aa',
      'å',
      'ß',
      's',
      'ss',
      'u',
      'ü',
      '1',
      'ee',
      'eee',
      'Ä',
    ];
    for (const prefix of prefixes) {
      for (const joiner of ['', ' ', '-', '\n']) {
        const text = `${prefix}${joiner}${copy}`;
        expect(found(text, segments), JSON.stringify(text)).toBe('src-ab12#T1');
      }
    }
    // and none breaks a run whose first word repeats a letter at its start or after its end
    const doubled = 'Aaron sagt die Kartons gehen jeden Morgen raus Sonntags';
    for (const prefix of prefixes) {
      expect(found(`${prefix}${doubled}`, [doubled]), prefix).toBe('src-ab12#T1');
      expect(found(`${prefix}${doubled}s`, [doubled]), prefix).toBe('src-ab12#T1');
    }
  });

  it('keeps the agent’s texts apart: no run reaches from one text into another', () => {
    const c = new ExcerptCheck([
      { path: 'a', text: 'Die Kartons gehen jeden' },
      { path: 'b', text: 'Morgen um sieben Uhr raus' },
    ]);
    c.visit(source([RUN]));
    expect([...c.found]).toEqual([]);
  });

  it('stays linear with bounded memory at the largest input on both sides and on hostile streams (P3)', async () => {
    const MiB = 1024 * 1024;
    const A = 'die kartons gehen jeden morgen um sieben uhr raus und dann wird gezählt'.split(' ');
    const B = 'wir prüfen am abend die bestände im lager halle zwei bevor der fahrer kommt'.split(
      ' ',
    );
    const prose = (words: readonly string[], bytes: number, seed: number): string => {
      const out: string[] = [];
      for (let n = 0, i = seed; n < bytes; i++) {
        const w = `${words[(i * 7 + (i >> 3)) % words.length] as string}${i % 13}`;
        out.push(w);
        n += w.length + 1;
      }
      return out.join(' ');
    };
    // the agent's side: a facts file's texts (1 MiB) and the sheet's streams over them again
    const texts = Array.from({ length: 1024 }, (_, i) => ({
      path: `t${i}`,
      text: prose(A, 1024, i),
    }));
    const streams = [texts.map((t) => ({ path: t.path, text: t.text }))];
    // the transcript's side: the largest prepared transcript (64 MiB) of one segment repeated
    const segment = prose(B, MiB, 7);
    const largest = source(Array.from({ length: 64 }, () => segment));
    // (alone about 0.4 s to build and 5 s to walk)
    await within(
      60_000,
      () => {
        const c = new ExcerptCheck(texts, undefined, streams);
        c.visit(largest);
        expect(c.found.size).toBe(0);
      },
      'largest',
    );
    for (const [what, agent, transcript] of [
      ['aaaa against a a a', 'a'.repeat(2 * MiB), 'a '.repeat(4 * MiB)],
      ['abab against a a a', 'ab'.repeat(MiB), 'a '.repeat(4 * MiB)],
      ['abab against ab ab', 'ab'.repeat(MiB), 'ab '.repeat(3 * MiB)],
      ['a b a b against aaaa', 'a b '.repeat(MiB / 2), 'a'.repeat(8 * MiB)],
      ['prose against abab', prose(A, 2 * MiB, 3), 'ab'.repeat(4 * MiB)],
    ] as const) {
      // (alone each under a second)
      await within(
        10_000,
        () => {
          const c = new ExcerptCheck([{ path: 'p', text: agent }]);
          c.visit(source([transcript]));
          return c;
        },
        what,
      );
    }
    // every window a hit, in 40,000 texts: each state is entered once
    const many = Array.from({ length: 40_000 }, (_, i) => ({
      path: `m${i}`,
      text: Array.from(
        { length: 10 },
        (_, k) => `${A[(i + k) % A.length] as string}${i}x${k}`,
      ).join(' '),
    }));
    await within(
      20_000,
      () => {
        const c = new ExcerptCheck(many);
        c.visit(source([many.map((t) => t.text).join(' ')]));
        expect(c.found.size).toBe(many.length);
      },
      'every window a hit',
    );
  }, 360_000);
});

describe('contact data people type with spaced separators and disguised marks (round 9, F, R7-CONTACT-ASCII)', () => {
  it('reads every run between digit groups without a letter, digit or + as a separator', () => {
    for (const text of [
      'Rückruf 0171 / 1234567',
      'Rückruf 0171 _ 1234567',
      'Rückruf (0171) 1234567',
      'Rückruf 0171 ... 1234567',
      'Rückruf 0171 // 123 45 67',
      'Rückruf 089 | 12345678',
      'Rückruf +49 / 171 / 1234567',
    ]) {
      expect(contactDataIn(text), text).toContain('phone');
    }
    expect(contactDataIn('IBAN DE89 / 3704 / 0044 / 0532 / 0130 / 00')).toContain('iban');
  });

  it('reads an e-mail address with @ and . wrapped in brackets, quotes, dashes or underscores, and ät, punkt', () => {
    for (const text of [
      'paula.krause<at>nordwind.example',
      'paula.krause (ät) nordwind (.) example',
      'paula.krause[ät]nordwind.example',
      'paula.krause-at-nordwind.example',
      'paula.krause_at_nordwind.example',
      'paula.krause "at" nordwind.example',
      'paula.krause (@) nordwind.example',
      'paula punkt krause ät nordwind punkt example',
      'paula.krause [at] nordwind <dot> example',
    ]) {
      expect(contactDataIn(text), text).toEqual(['email']);
    }
  });

  it('keeps dates, times, counts and lists of short numbers', () => {
    for (const text of [
      'Am 27.10.2026 um 10:30 Uhr',
      'Tore 01, 02, 03 und 04',
      'Wir haben 25.000 Paletten, 4.000 Plätze',
      'Die Schicht startet 6:00 bis 14:00, 3 Leute',
      'Zählung am Punkt 3 punkt 4',
      'Er kommt at home an.',
    ]) {
      expect(contactDataIn(text), text).toEqual([]);
    }
  });
});
