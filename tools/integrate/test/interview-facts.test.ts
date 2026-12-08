// The facts check of analyzr-interview (src/interview/facts.ts, sheet.ts, answers-csv.ts and the
// entry's `facts`, M6 S6 step 4, D1, D4, D5, D7, D8; plugin 0.1.7): the golden facts with their
// sheets and answers CSV (rewrite them with ANALYZR_UPDATE_GOLDEN=1), the version pin
// FACTS_OUTPUTS, the CSV as the server writes it, the facts file read strictly, the checks against
// the workspace (scan record, guide, citations, contact data, mask tokens, excerpts), where the
// script reads and writes, and what it never prints.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  MAX_ANSWER_CHARS as CONTRACT_MAX_ANSWER_CHARS,
  normalizeAnswerText,
  OPEN_QUESTION_CSV_COLUMNS,
} from '@analyzr/contracts';
import { readAnswerSheet } from '@analyzr/contracts/open-question-csv';
import { describe, expect, it } from 'vitest';

import {
  ANSWER_SHEET_COLUMNS,
  MAX_ANSWER_CHARS,
  normalizeAnswer,
  renderAnswersCsv,
  type SheetQuestion,
} from '../src/interview/answers-csv.ts';
import { citationsOf, readFacts, statementCount, textsOf } from '../src/interview/facts.ts';
import { GUIDE_RECORD_LIMITS, readGuideRecord } from '../src/interview/guide.ts';
import { escapeMarkdown } from '../src/interview/server-rules.ts';
import { oneLine, renderSheet } from '../src/interview/sheet.ts';
import { ANALYZR_INTERVIEW_VERSION } from '../src/version.ts';

import {
  d7Problems,
  FACTS_GOLDENS,
  FACTS_GUIDE,
  factsWorkspace,
  GOLDEN_FACTS,
  GUIDE_GOLDENS,
  INTERVIEW_ENTRY,
  interview,
  placeFacts,
  PROJECT,
  questionsFixture,
  writeScan,
} from './interview-support.ts';
import {
  fastest,
  negativeSquared,
  PACKAGE_ROOT,
  REPO_ROOT,
  smallCapitals,
  tempDir,
  timedNode,
  within,
} from './support.ts';
import { secretsIn, transcriptPrep } from './transcript-support.ts';

/**
 * Per ANALYZR_INTERVIEW_VERSION, the sha256 of the golden sheets and answers CSV
 * ({@link outputsDigest}): a change to what `facts` writes from the same facts needs a new
 * version in src/version.ts (as a change to the guides does: GUIDE_OUTPUTS).
 */
const FACTS_OUTPUTS: Readonly<Record<string, string>> = {
  '0.2.0': 'eae6fe22a1262b1c170a90a423fa9cbe38490410e65d64f7436ff30d05ce253e',
};

const UPDATE = process.env['ANALYZR_UPDATE_GOLDEN'] === '1';
const SERVER_EXPORT = path.join(REPO_ROOT, 'apps/server/src/domain/open-questions/export.ts');

const GOLDEN = GOLDEN_FACTS[0]!.name;
const SOURCE = 'src-2026-10-27-01';
const NOTES_SOURCE = 'src-2026-10-28-01';

interface Problem {
  path: string;
  code: string;
  message: string;
}

interface FactsOut {
  written: boolean;
  errors: Problem[];
  warnings: unknown[];
  facts?: string;
  sha256?: string;
  sources?: string[];
  processes?: number;
  statements?: number;
  contradictions?: number;
  answers?: number;
  sheet?: { path: string; sha256: string } | null;
  answersCsv?: { path: string; sha256: string; rows: number } | null;
  removed?: string[];
}

type Workspace = Awaited<ReturnType<typeof factsWorkspace>>;

const sha256 = (bytes: string | Buffer): string => createHash('sha256').update(bytes).digest('hex');

const goldenText = (name = GOLDEN): Promise<string> =>
  readFile(path.join(FACTS_GOLDENS, `${name}.facts.yaml`), 'utf8');

/** Runs `facts` on `file` in `ws`. */
async function runFacts(ws: string, file: string, ...more: string[]) {
  const r = await interview(['facts', file, '--workspace', ws, ...more]);
  let out: FactsOut;
  try {
    out = JSON.parse(r.stdout) as FactsOut;
  } catch {
    out = { written: false, errors: [], warnings: [] };
  }
  return { ...r, out };
}

/** `text` with `from` replaced by `to` (which must occur). */
const swap =
  (from: string, to: string) =>
  (text: string): string => {
    if (!text.includes(from)) throw new Error(`no ${from}`);
    return text.replace(from, to);
  };

/**
 * The golden facts edited by `edit`, put into a fresh workspace with the record of a clean scan,
 * and checked; `prepare` changes the workspace first.
 */
async function check(
  edit: (text: string) => string,
  options: { prepare?: (w: Workspace) => Promise<void>; name?: string } = {},
) {
  const w = await factsWorkspace({ transcripts: false });
  await options.prepare?.(w);
  const name = options.name ?? GOLDEN;
  const file = await placeFacts(w.ws, name, { text: edit(await goldenText(name)) });
  return { w, file, ...(await runFacts(w.ws, file)) };
}

/** The errors as `<path> <code>`. */
const codes = (out: FactsOut): string[] => out.errors.map((e) => `${e.path} ${e.code}`);

/** Nothing was written: no sheet, no answers CSV. */
const nothingWritten = (w: Workspace): void => {
  expect(existsSync(path.join(w.interviews, 'sheets'))).toBe(false);
  expect(existsSync(path.join(w.interviews, 'answers'))).toBe(false);
};

/** sha256 over the golden outputs' names and bytes. */
async function outputsDigest(): Promise<string> {
  const hash = createHash('sha256');
  for (const folder of ['answers', 'sheets']) {
    for (const file of (await readdir(path.join(FACTS_GOLDENS, folder))).sort()) {
      hash
        .update(`${folder}/${file}\0`)
        .update(await readFile(path.join(FACTS_GOLDENS, folder, file)))
        .update('\0');
    }
  }
  return hash.digest('hex');
}

/** The golden guide's questions, as its record holds them. */
async function guideQuestions(): Promise<SheetQuestion[]> {
  const record = readGuideRecord(
    await readFile(path.join(GUIDE_GOLDENS, `${FACTS_GUIDE}.guide.json`), 'utf8'),
  );
  if (record === null) throw new Error('the golden record does not read');
  return record.questions;
}

/** What the server's export module offers (loaded at run time: tools/integrate imports nothing from apps/). */
interface ServerExport {
  renderOpenQuestionsCsv: (items: readonly unknown[]) => string;
}

/** The questions fixture's items of `ids`, in that order, each with `answers` as its one note. */
async function itemsWithNotes(rows: readonly { id: string; answer: string }[]): Promise<unknown[]> {
  const items = JSON.parse(await readFile(questionsFixture('json'), 'utf8')) as {
    id: string;
    answers: unknown[];
  }[];
  return rows.map(({ id, answer }, i) => {
    const item = items.find((q) => q.id === id);
    if (item === undefined) throw new Error(`no ${id}`);
    return {
      ...item,
      answers: [
        {
          id: `oqa_01M6S6000000000000000009${String(i).padStart(2, '0')}`,
          questionId: id,
          kind: 'answer',
          role: 'note',
          target: 'answer',
          text: answer,
          note: null,
          by: 'human:berater',
          sourceKind: 'human',
          seq: 300 + i,
          at: '2026-10-28T09:00:00.000Z',
          withdrawal: null,
        },
      ],
    };
  });
}

describe('the golden facts', () => {
  it.each(GOLDEN_FACTS.map((g) => [g.name, g] as const))('%s', async (name, golden) => {
    const w = await factsWorkspace();
    const file = await placeFacts(w.ws, name, { scan: 'none' });
    // the real scan, from source, with the fixtures' role file: the goldens hold no name
    const scan = await transcriptPrep(['scan', '--workspace', w.ws, file]);
    // (the facts file, the workspace file (round 8) and the record of the guide it answers
    // (round 9))
    expect(scan.json, scan.stdout + scan.stderr).toMatchObject({
      clean: true,
      files: golden.guide ? 3 : 2,
    });
    const r = await runFacts(w.ws, file);
    expect(r, r.stderr).toMatchObject({ code: 0, stderr: '' });
    const sheetFile = path.join(w.interviews, 'sheets', `${name}.md`);
    const csvFile = path.join(w.interviews, 'answers', `${name}.csv`);
    const sheet = await readFile(sheetFile, 'utf8');
    const csv = golden.guide ? await readFile(csvFile, 'utf8') : null;
    if (UPDATE) {
      await writeFile(path.join(FACTS_GOLDENS, 'sheets', `${name}.md`), sheet);
      if (csv !== null) await writeFile(path.join(FACTS_GOLDENS, 'answers', `${name}.csv`), csv);
    }
    expect(sheet).toBe(await readFile(path.join(FACTS_GOLDENS, 'sheets', `${name}.md`), 'utf8'));
    if (csv === null) expect(existsSync(csvFile)).toBe(false);
    else {
      expect(csv).toBe(await readFile(path.join(FACTS_GOLDENS, 'answers', `${name}.csv`), 'utf8'));
    }
    const { facts } = readFacts(await goldenText(name));
    if (facts === null) throw new Error('the golden does not read');
    // what it printed: the files with their sha256 (the skill hands them over by these)
    expect(r.out).toEqual({
      written: true,
      facts: `interviews/facts/${name}.facts.yaml`,
      sha256: sha256(await readFile(file)),
      sources: facts.sources,
      processes: facts.processes.length,
      statements: statementCount(facts),
      contradictions: facts.processes.reduce((n, p) => n + p.contradictions.length, 0),
      answers: facts.answers.length,
      sheet: { path: `interviews/sheets/${name}.md`, sha256: sha256(sheet) },
      answersCsv:
        csv === null
          ? null
          : {
              path: `interviews/answers/${name}.csv`,
              sha256: sha256(csv),
              rows: facts.answers.length,
            },
      removed: [],
      errors: [],
      warnings: [],
    });
  });

  it('pin what the version writes (FACTS_OUTPUTS)', async () => {
    const digest = await outputsDigest();
    expect(
      digest,
      `analyzr-interview ${ANALYZR_INTERVIEW_VERSION} wrote other sheets or answers CSV before: bump ANALYZR_INTERVIEW_VERSION in src/version.ts and add {'<new version>': '${digest}'} to FACTS_OUTPUTS (and the guides' digest of the new version to GUIDE_OUTPUTS in interview-guide.test.ts)`,
    ).toBe(FACTS_OUTPUTS[ANALYZR_INTERVIEW_VERSION]);
  });

  it('the sheet holds no citation, id, contradiction or bracket of the facts', async () => {
    const sheet = await readFile(path.join(FACTS_GOLDENS, 'sheets', `${GOLDEN}.md`), 'utf8');
    expect(sheet.startsWith('# Zusammenfassung zum Gegenlesen\n')).toBe(true);
    expect(sheet).toContain('Nordwind Handel GmbH · Gespräch vom 27.10.2026 · Rolle: Lagerleitung');
    expect(sheet).not.toMatch(/src[:-]|#T\d|q-[0-9a-f]{16}|lager\/wareneingang|Portal/u);
    // the answers under the guide's questions, in the guide's order
    expect(sheet.indexOf('### Externer Partner oder fehlendes Modell?')).toBeLessThan(
      sheet.indexOf('### Was leistet „Wareneingang“?'),
    );
  });

  it('writes the same bytes on every run, from any folder, and never over a file without --replace', async () => {
    const [a, b] = [await factsWorkspace(), await factsWorkspace()];
    const fileA = await placeFacts(a.ws, GOLDEN);
    const fileB = await placeFacts(b.ws, GOLDEN);
    expect((await runFacts(a.ws, fileA)).code).toBe(0);
    const r = await interview(['facts', fileB, '--workspace', b.ws], { cwd: await tempDir() });
    expect(r).toMatchObject({ code: 0, stderr: '' });
    for (const rel of [`sheets/${GOLDEN}.md`, `answers/${GOLDEN}.csv`]) {
      expect(await readFile(path.join(b.interviews, rel), 'utf8')).toBe(
        await readFile(path.join(a.interviews, rel), 'utf8'),
      );
    }
    // the consultant wrote into the sheet; the CSV is gone: nothing is written, not even the CSV
    const sheet = path.join(a.interviews, 'sheets', `${GOLDEN}.md`);
    await writeFile(sheet, 'korrigiert\n');
    await rm(path.join(a.interviews, 'answers', `${GOLDEN}.csv`));
    const again = await runFacts(a.ws, fileA);
    expect(again.code).toBe(1);
    expect(codes(again.out)).toEqual([' exists']);
    expect(await readFile(sheet, 'utf8')).toBe('korrigiert\n');
    expect(existsSync(path.join(a.interviews, 'answers', `${GOLDEN}.csv`))).toBe(false);
    const replaced = await runFacts(a.ws, fileA, '--replace');
    expect(replaced.code).toBe(0);
    expect(await readFile(sheet, 'utf8')).toBe(
      await readFile(path.join(FACTS_GOLDENS, 'sheets', `${GOLDEN}.md`), 'utf8'),
    );
  });
});

describe('the answers CSV', () => {
  it("is the server's answer sheet with the answers as notes, byte for byte", async () => {
    const server = (await import(pathToFileURL(SERVER_EXPORT).href)) as ServerExport;
    const { facts } = readFacts(await goldenText());
    if (facts === null) throw new Error('the golden does not read');
    const csv = await readFile(path.join(FACTS_GOLDENS, 'answers', `${GOLDEN}.csv`), 'utf8');
    const questions = await guideQuestions();
    const rows = questions.flatMap((q) => {
      const a = facts.answers.find((x) => x.id === q.id);
      return a === undefined ? [] : [{ id: q.id, answer: a.text }];
    });
    expect(rows).toHaveLength(2);
    expect(csv).toBe(server.renderOpenQuestionsCsv(await itemsWithNotes(rows)));
    // and analyzr reads it back as these answers
    expect(readAnswerSheet(csv).map((r) => ({ id: r.id, text: r.text }))).toEqual(
      rows.map((r) => ({ id: r.id, text: r.answer })),
    );
  });

  it('protects formula cells and quotes as the server does', async () => {
    const server = (await import(pathToFileURL(SERVER_EXPORT).href)) as ServerExport;
    const questions = await guideQuestions();
    const answers = [
      '=SUMME(A1:A3)',
      '-3 Paletten am Tag; "Express" geht vor',
      '@Lagerleitung fragen',
      '＋1 Schicht',
    ];
    const rows = questions.map((question, i) => ({ question, answer: answers[i] ?? 'ja' }));
    const csv = renderAnswersCsv(rows);
    expect(csv).toBe(
      server.renderOpenQuestionsCsv(
        await itemsWithNotes(rows.map((r) => ({ id: r.question.id, answer: r.answer }))),
      ),
    );
    expect(csv).toContain(`"'=SUMME(A1:A3)"`);
    expect(readAnswerSheet(csv).map((r) => r.text)).toEqual(rows.map((r) => r.answer));
  });

  it("keeps the contracts' columns, answer limit and normalisation", () => {
    expect([...ANSWER_SHEET_COLUMNS]).toEqual([...OPEN_QUESTION_CSV_COLUMNS]);
    expect(MAX_ANSWER_CHARS).toBe(CONTRACT_MAX_ANSWER_CHARS);
    const decomposed = 'Pru' + String.fromCharCode(0x308) + 'fung';
    for (const text of ['  a\r\nb\rc  ', decomposed, 'x\n']) {
      expect(normalizeAnswer(text)).toBe(normalizeAnswerText(text));
    }
  });
});

describe('reading a facts file', () => {
  const read = async (edit: (text: string) => string) => readFacts(edit(await goldenText()));
  const errorsOf = async (edit: (text: string) => string) =>
    (await read(edit)).errors.map((e) => `${e.path} ${e.code}`);

  it('reads the golden: every citation and every text with its path', async () => {
    const { facts, errors } = await read((t) => t);
    expect(errors).toEqual([]);
    if (facts === null) throw new Error('no facts');
    expect(facts).toMatchObject({
      date: '2026-10-27',
      interviewee: 'Lagerleitung',
      guide: FACTS_GUIDE,
      sources: [SOURCE],
    });
    expect(facts.processes.map((p) => p.name)).toEqual(['Wareneingang', 'Inventur']);
    expect(statementCount(facts)).toBe(17);
    expect(citationsOf(facts)).toHaveLength(22);
    expect(citationsOf(facts)[0]).toEqual({
      path: 'processes[0].trigger[0].cites[0]',
      citation: { sourceId: SOURCE, segment: 'T4' },
    });
    const paths = textsOf(facts).map((t) => t.path);
    for (const p of [
      'interviewee',
      'processes[0].name',
      'processes[0].steps[0].role',
      'processes[0].handovers[0].from',
      'processes[0].handovers[0].to',
      'processes[0].contradictions[0].text',
      'processes[1].systems[0].name',
      'answers[1].text',
    ]) {
      expect(paths).toContain(p);
    }
  });

  it('refuses what is no facts file, never echoing a key or a value', async () => {
    const cases: [(t: string) => string, string[]][] = [
      [(t) => `${t}Erika Mustermann: Lagerleitung\n`, [' facts-key']],
      [
        swap('format: analyzr-interview-facts/1', 'format: analyzr-facts/2'),
        ['format facts-format'],
      ],
      [swap('date: 2026-10-27', 'date: 2026-02-30'), ['date facts-date']],
      [swap('interviewee: Lagerleitung', 'interviewee: ""'), ['interviewee facts-empty']],
      [
        swap(
          'text: Plant mit dem Avis, wann welche Lieferung an die Rampe kommt.',
          'text: "Plant mit\\ndem Avis."',
        ),
        ['processes[0].steps[0].text character'],
      ],
      [swap('name: ERP', 'name: "E\\aRP"'), ['processes[1].systems[0].name character']],
      [swap('name: ERP', 'name: "E\\tRP"'), ['processes[1].systems[0].name character']],
      [
        swap('name: ERP', `name: ${'x'.repeat(201)}`),
        ['processes[1].systems[0].name facts-too-long'],
      ],
      [
        swap('src:src-2026-10-27-01#T8', 'src:Jana-Beispiel#T8'),
        ['processes[0].handovers[1].cites[0] citation-invalid'],
      ],
      [
        swap('src:src-2026-10-27-01#T8', 'src:src-2026-10-27-01#T08'),
        ['processes[0].handovers[1].cites[0] citation-invalid'],
      ],
      [
        swap('[src:src-2026-10-27-01#T8]', '[src:src-2026-10-27-01#T8, src:src-2026-10-27-01#T8]'),
        ['processes[0].handovers[1].cites[1] facts-duplicate'],
      ],
      [swap('[src:src-2026-10-27-01#T8]', '[]'), ['processes[0].handovers[1].cites facts-empty']],
      [
        swap('sources: [src-2026-10-27-01]', 'sources: [src-2026-10-27-01, Max-Mustermann]'),
        ['sources[1] source-id-invalid'],
      ],
      [swap('sources: [src-2026-10-27-01]', 'sources: []'), ['sources facts-empty']],
      [
        swap('landscape: lager/wareneingang', 'landscape: Erika Mustermann'),
        ['processes[0].contradictions[0].landscape facts-landscape'],
      ],
      [swap('id: q-1e5f7a3c9d2b4086', 'id: Jana Beispiel'), ['answers[1].id facts-question-id']],
      [swap('id: q-1e5f7a3c9d2b4086', 'id: q-3f2a9c41d07be815'), ['answers[1].id facts-duplicate']],
      [
        swap('guide: 2026-10-27-organisationseinheit-lager\n', ''),
        ['answers answers-without-guide'],
      ],
      [
        swap('guide: 2026-10-27-organisationseinheit-lager', 'guide: ../guides/x'),
        ['guide facts-guide'],
      ],
      [swap('  - name: Inventur', '  - name: Wareneingang'), ['processes[1].name facts-duplicate']],
      [(t) => `${t.slice(0, t.indexOf('processes:'))}processes: []\n`, [' facts-empty']],
    ];
    for (const [edit, expected] of cases) {
      expect(await errorsOf(edit), edit(await goldenText())).toEqual(expected);
    }
    const { errors } = await read((t) => `${t}Kowalski: [Jana Beispiel\n`);
    expect(errors.length).toBeGreaterThan(0);
    for (const edit of [
      (t: string) => `${t}Erika Mustermann: Lagerleitung\n`,
      (t: string) => `${t}Kowalski: [Jana Beispiel\n`,
      swap('src:src-2026-10-27-01#T8', 'src:Jana-Beispiel#T8'),
    ]) {
      expect(secretsIn(JSON.stringify((await read(edit)).errors))).toEqual([]);
    }
  });

  it('takes answers up to the length analyzr takes, as analyzr stores them', async () => {
    const at = (n: number) =>
      swap(
        'text: Die Spedition ist ein externer Partner. Ihr Avis kommt am Vortag per E-Mail bei der Disposition an.',
        `text: ${'a'.repeat(n)}`,
      );
    const ok = await read(at(MAX_ANSWER_CHARS));
    expect(ok.errors).toEqual([]);
    expect(ok.facts?.answers[0]?.text).toHaveLength(MAX_ANSWER_CHARS);
    expect(await errorsOf(at(MAX_ANSWER_CHARS + 1))).toEqual(['answers[0].text answer-too-long']);
    const decomposed = 'Pru' + String.fromCharCode(0x308) + 'ft';
    const nfc = await read(swap('text: Er nimmt', `text: ${decomposed} – er nimmt`));
    expect(nfc.facts?.answers[1]?.text.startsWith('Prüft – er nimmt')).toBe(true);
  });
});

describe('where facts reads and writes', () => {
  it('takes a facts file only directly in interviews/facts/, by its own path', async () => {
    const w = await factsWorkspace({ transcripts: false });
    const text = await goldenText();
    const at = async (rel: string) => {
      await mkdir(path.dirname(path.join(w.ws, rel)), { recursive: true });
      await writeFile(path.join(w.ws, rel), text);
      await writeScan(w.ws, [rel]);
      return runFacts(w.ws, path.join(w.ws, rel));
    };
    for (const rel of [
      'interviews/facts/sub/a.facts.yaml',
      'interviews/a.facts.yaml',
      'interviews/facts/a.yaml',
      'interviews/facts/.a.facts.yaml',
      'a.facts.yaml',
    ]) {
      const r = await at(rel);
      expect(r.code, rel).toBe(1);
      expect(codes(r.out), rel).toEqual([' facts-outside']);
    }
    // through a link to interviews/
    await symlink(w.interviews, path.join(w.ws, 'link'));
    expect(codes((await runFacts(w.ws, path.join(w.ws, 'link/facts/a.facts.yaml'))).out)).toEqual([
      ' facts-outside',
    ]);
    // a link as the file
    const other = path.join(await tempDir(), 'b.facts.yaml');
    await writeFile(other, text);
    await symlink(other, path.join(w.interviews, 'facts', 'b.facts.yaml'));
    const linked = await runFacts(w.ws, path.join(w.interviews, 'facts', 'b.facts.yaml'));
    expect(codes(linked.out)).toEqual([' link']);
    nothingWritten(w);
  });

  it('refuses interviews/facts/ as a link', async () => {
    const w = await factsWorkspace({ transcripts: false });
    const elsewhere = path.join(await tempDir(), 'facts');
    await mkdir(elsewhere);
    await writeFile(path.join(elsewhere, `${GOLDEN}.facts.yaml`), await goldenText());
    await symlink(elsewhere, path.join(w.interviews, 'facts'));
    await writeScan(w.ws, [`interviews/facts/${GOLDEN}.facts.yaml`]);
    const r = await runFacts(w.ws, path.join(w.interviews, 'facts', `${GOLDEN}.facts.yaml`));
    expect(r.code).toBe(1);
    expect(codes(r.out)).toEqual([' link']);
    nothingWritten(w);
  });

  it('checks nothing of a file without the record of a clean scan of its current bytes', async () => {
    const w = await factsWorkspace({ transcripts: false });
    // not even its YAML: a file never scanned may hold names
    const file = await placeFacts(w.ws, GOLDEN, {
      text: 'Erika Mustermann: [unclosed\n',
      scan: 'none',
    });
    const r = await runFacts(w.ws, file);
    expect(r.code).toBe(1);
    expect(codes(r.out)).toEqual([' not-scanned']);
    // scanned, then changed
    await placeFacts(w.ws, GOLDEN);
    await writeFile(file, `${await goldenText()}# geändert\n`);
    expect(codes((await runFacts(w.ws, file)).out)).toEqual([' not-scanned']);
    nothingWritten(w);
    // scanned again: done
    await writeScan(w.ws, [`interviews/facts/${GOLDEN}.facts.yaml`]);
    expect((await runFacts(w.ws, file)).code).toBe(0);
    // scanned, but not UTF-8
    const latin1 = await placeFacts(w.ws, 'latin1', {
      text: '',
      scan: 'none',
    });
    await writeFile(latin1, Buffer.from('interviewee: Lagerf\xfchrung\n', 'latin1'));
    await writeScan(w.ws, ['interviews/facts/latin1.facts.yaml']);
    expect(codes((await runFacts(w.ws, latin1)).out)).toEqual([' facts-encoding']);
  });

  it('never opens transcripts/ (it works with the folder unreadable)', async () => {
    const w = await factsWorkspace();
    const file = await placeFacts(w.ws, GOLDEN);
    const transcripts = path.join(w.ws, 'transcripts');
    await chmod(transcripts, 0o000);
    try {
      const r = await runFacts(w.ws, file);
      expect(r, r.stderr).toMatchObject({ code: 0, stderr: '' });
    } finally {
      await chmod(transcripts, 0o700);
    }
  });

  it('needs no network, environment or clock (D7)', async () => {
    expect(await d7Problems([INTERVIEW_ENTRY])).toEqual([]);
  });

  it('names facts in its usage', async () => {
    const r = await interview(['--help']);
    expect(r.stdout).toContain('analyzr-interview.mjs facts <facts file>');
    expect((await interview(['facts', '--workspace', '/nowhere'])).code).toBe(2);
  });
});

describe('the checks against the workspace', () => {
  it("takes only the guide's own questions, from the workspace's project", async () => {
    let r = await check(swap('id: q-1e5f7a3c9d2b4086', 'id: q-0000000000000000'));
    expect(r.code).toBe(1);
    expect(codes(r.out)).toEqual(['answers[1].id unknown-question']);
    nothingWritten(r.w);
    r = await check(swap(`guide: ${FACTS_GUIDE}`, 'guide: 2026-10-27-lager-csv'));
    expect(codes(r.out)).toEqual(['guide guide-not-found']);
    r = await check((t) => t, {
      prepare: async (w) => {
        await writeFile(
          path.join(w.ws, 'analyzr-workspace.json'),
          `${JSON.stringify({ format: 'analyzr-workspace/1', project: { key: 'anderes-projekt', name: 'Anderes Projekt' } })}\n`,
        );
      },
    });
    expect(codes(r.out)).toEqual(['guide guide-other-project']);
    const w = await factsWorkspace({ transcripts: false });
    const file = await placeFacts(w.ws, GOLDEN);
    await writeFile(
      path.join(w.guides, `${FACTS_GUIDE}.guide.json`),
      '{"format":"analyzr-guide/1"}\n',
    );
    expect(codes((await runFacts(w.ws, file)).out)).toEqual(['guide guide-invalid']);
    // not UTF-8
    await writeFile(
      path.join(w.guides, `${FACTS_GUIDE}.guide.json`),
      Buffer.from([0xff, 0xfe, 0x7b]),
    );
    expect(codes((await runFacts(w.ws, file)).out)).toEqual(['guide guide-invalid']);
  });

  it('takes only citations of kept segments of prepared transcripts, every source listed', async () => {
    let r = await check(swap('#T8]', '#T999]'));
    expect(codes(r.out)).toEqual(['processes[0].handovers[1].cites[0] unknown-segment']);
    expect(r.out.errors[0]?.message).toContain('T1 to T19');
    r = await check(swap('src:src-2026-10-27-01#T8', 'src:src-99#T1'));
    expect(codes(r.out)).toEqual([
      'processes[0].handovers[1].cites[0] unknown-source',
      'processes[0].handovers[1].cites[0] unlisted-source',
    ]);
    r = await check(swap(`sources: [${SOURCE}]`, `sources: [${SOURCE}, ${NOTES_SOURCE}]`));
    expect(codes(r.out)).toEqual(['sources[1] uncited-source']);
    r = await check(swap(`sources: [${SOURCE}]`, `sources: [${SOURCE}, src-abc]`));
    expect(codes(r.out)).toEqual(['sources[1] unknown-source']);
    r = await check((t) => t, {
      prepare: async (w) => {
        const file = path.join(w.interviews, SOURCE, 'transcript.json');
        const json = JSON.parse(await readFile(file, 'utf8')) as {
          segments: { id: string; text: string; omitted?: true }[];
        };
        json.segments[7] = { ...json.segments[7]!, text: '[ausgelassen]', omitted: true };
        await writeFile(file, `${JSON.stringify(json, null, 2)}\n`);
      },
    });
    expect(codes(r.out)).toEqual(['processes[0].handovers[1].cites[0] omitted-segment']);
    nothingWritten(r.w);
  }, 60_000);

  it('takes facts of two interviews, each source listed', async () => {
    const r = await check((t) =>
      swap(
        `sources: [${SOURCE}]`,
        `sources: [${SOURCE}, ${NOTES_SOURCE}]`,
      )(
        swap(
          'text: Nach jeder Inventur eine Aufstellung aller Differenzen.\n        cites: [src:src-2026-10-27-01#T12]',
          `text: Nach jeder Inventur eine Aufstellung aller Differenzen.\n        cites: [src:${SOURCE}#T12, src:${NOTES_SOURCE}#T3]`,
        )(t),
      ),
    );
    expect(r, r.stdout).toMatchObject({ code: 0 });
    expect(r.out.sources).toEqual([SOURCE, NOTES_SOURCE]);
  });

  it('refuses contact data and mask tokens in any text, never echoing them', async () => {
    let r = await check(
      swap(
        'text: Beschädigte Lieferungen gehen ohne Umweg zurück.',
        'text: Beschädigte Lieferungen gehen zurück, Rückfragen an lager@nordwind-handel.example.',
      ),
    );
    expect(codes(r.out)).toEqual(['processes[0].handovers[0].text contact-data']);
    expect(r.out.errors[0]?.message).toContain('(email)');
    expect(secretsIn(r.stdout + r.stderr)).toEqual([]);
    r = await check(swap('  - role: Disposition', '  - role: "[Disposition]"'));
    expect(codes(r.out)).toEqual(['processes[0].steps[0].role mask-token']);
    r = await check(
      swap(
        'text: Plant mit dem Avis, wann welche Lieferung an die Rampe kommt.',
        'text: "[person] plant mit dem Avis, wann welche Lieferung an die Rampe kommt."',
      ),
    );
    expect(codes(r.out)).toEqual(['processes[0].steps[0].text mask-token']);
    r = await check(swap('interviewee: Lagerleitung', 'interviewee: "[Inventurleitung]"'));
    expect(codes(r.out)).toEqual(['interviewee mask-token']);
    nothingWritten(r.w);
  });

  it('refuses eight words of any prepared transcript, cited or not', async () => {
    // T12, other case and punctuation
    let r = await check(
      swap(
        'text: Zählt zu zweit, eine Person zählt und eine notiert.',
        'text: WEICHT eine Zählung vom Bestand im ERP ab – zählen wir den Platz ein zweites Mal!',
      ),
    );
    expect(codes(r.out)).toEqual(['processes[1].steps[1].text excerpt']);
    expect(r.out.errors[0]?.message).toContain(`${SOURCE}#T12`);
    // the notes' T3, which these facts do not cite
    r = await check(
      swap(
        'text: Nach jeder Inventur eine Aufstellung aller Differenzen.',
        'text: Die Inventurdifferenzen aus dem Lager kommen als Liste per Mail.',
      ),
    );
    expect(codes(r.out)).toEqual(['processes[1].handovers[0].text excerpt']);
    // (refused, but never named: no pointer to a transcript the file does not cite, P3)
    expect(r.out.errors[0]?.message).toBe(
      'repeats 8 or more words of a prepared transcript this file does not cite word for word: summarise it in your own words',
    );
    expect(r.stdout).not.toContain(NOTES_SOURCE);
    nothingWritten(r.w);
    // seven words are no excerpt
    r = await check(
      swap(
        'text: Nach jeder Inventur eine Aufstellung aller Differenzen.',
        'text: Die Inventurdifferenzen aus dem Lager kommen als Aufstellung.',
      ),
    );
    expect(r, r.stdout).toMatchObject({ code: 0 });
  });
});

describe('what facts never prints', () => {
  it('no value of the facts, the transcripts or the role file, on any outcome', async () => {
    const runs = await Promise.all(
      [
        (t: string) => `${t}Erika Mustermann: Lagerleitung\n`,
        (t: string) => `${t}Kowalski: [Jana Beispiel\n`,
        swap('src:src-2026-10-27-01#T8', 'src:Jana-Beispiel#T8'),
        swap(`sources: [${SOURCE}]`, `sources: [${SOURCE}, Max-Mustermann]`),
        swap(`guide: ${FACTS_GUIDE}`, 'guide: Erika-Mustermann'),
        swap('landscape: lager/wareneingang', 'landscape: Erika Mustermann'),
        swap('id: q-1e5f7a3c9d2b4086', 'id: Jana Beispiel'),
        swap('date: 2026-10-27', 'date: Jana Beispiel'),
        swap('text: Plant mit dem Avis,', 'text: Max Mustermann ruft 030 23125 001 an und plant,'),
        swap(
          'text: Beschädigte Lieferungen gehen ohne Umweg zurück.',
          'text: Lieferungen an Speicherstraße 12, 26721 Nordhafen, IBAN DE89 3704 0044 0532 0130 00.',
        ),
        // a name with a record of a clean scan is written: the scan is the name check
        swap('  - role: Disposition', '  - role: Erika Mustermann'),
      ].map((edit) => check(edit)),
    );
    expect(runs.map((r) => r.code)).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0]);
    for (const r of runs) expect(secretsIn(r.stdout + r.stderr), r.stdout).toEqual([]);
  });
});

describe('the sheet', () => {
  it("escapes every value as the server's Markdown export does", async () => {
    const { facts } = readFacts(
      swap(
        'text: Plant mit dem Avis, wann welche Lieferung an die Rampe kommt.',
        'text: "Plant *sofort* [hier](https://x.example) <b>1. Rampe</b>"',
      )(await goldenText()),
    );
    if (facts === null) throw new Error('no facts');
    const sheet = renderSheet(facts, PROJECT, await guideQuestions());
    const text = 'Plant *sofort* [hier](https://x.example) <b>1. Rampe</b>';
    expect(escapeMarkdown(text)).not.toBe(text);
    expect(sheet).toContain(`1. Disposition: ${escapeMarkdown(text)}\n`);
    expect(sheet).not.toMatch(/(?<!\\)<b>/u);
  });
});

describe('the review of S6 step 4', () => {
  it('refuses an excerpt in square brackets, whole or in chunks, in a statement and an answer (P1, SEC-2)', async () => {
    // T4 inside one bracket
    let r = await check(
      swap(
        'text: Ein Lieferavis der Spedition, in der Regel am Tag vor der Anlieferung.',
        'text: "Laut Gespräch: [Die Spedition schickt uns vor jeder Lieferung ein Lieferavis, meistens am Vortag bis 16 Uhr.]"',
      ),
    );
    expect(codes(r.out)).toEqual(['processes[0].trigger[0].text excerpt']);
    expect(r.out.errors[0]?.message).toContain(`${SOURCE}#T4`);
    nothingWritten(r.w);
    // T6 in bracketed chunks of fewer than eight words each
    r = await check(
      swap(
        'text: Kontrolliert die Ware schon an der Rampe, bevor sie eingelagert wird.',
        'text: "[wir prüfen die Ware] [direkt an der Rampe,] [noch bevor wir einlagern]."',
      ),
    );
    expect(codes(r.out)).toEqual(['processes[0].steps[1].text excerpt']);
    // T8 in an answer, which the CSV would carry to analyzr
    r = await check(
      swap(
        'text: Die Spedition ist ein externer Partner. Ihr Avis kommt am Vortag per E-Mail bei der Disposition an.',
        'text: "Die Lagerleitung sagte: [Für Schäden überweist die Buchhaltung an die Spedition, auf die IBAN]"',
      ),
    );
    expect(codes(r.out)).toEqual(['answers[0].text excerpt']);
    nothingWritten(r.w);
    expect(secretsIn(r.stdout + r.stderr)).toEqual([]);
  });

  it('refuses a copy of a bracketed remark of eight or more words in the minutes, without its brackets (P1)', async () => {
    const w = await factsWorkspace();
    const notes = path.join(w.ws, 'transcripts', 'notes', '2026-10-29-versand.txt');
    await writeFile(
      notes,
      'Gespräch Versand, 29.10.2026 (eigene Mitschrift)\n\nAblauf Versand: Die Kommissionierung meldet fertige Paletten an den Versand. [Anm.: Die Freigabe der Touren ist seit Jahren ungeregelt und niemand fühlt sich zuständig]\n',
    );
    const id = 'src-2026-10-29-01';
    const prepared = await transcriptPrep([
      'prep',
      notes,
      '--workspace',
      w.ws,
      '--format',
      'notes',
      '--source-id',
      id,
    ]);
    expect(prepared.json, prepared.stdout + prepared.stderr).toMatchObject({ sourceId: id });
    const segment = (
      JSON.parse(await readFile(path.join(w.interviews, id, 'transcript.json'), 'utf8')) as {
        segments: { id: string; text: string }[];
      }
    ).segments.find((s) => s.text.includes('[Anm.:'));
    expect(segment).toBeDefined();
    const text = [
      'format: analyzr-interview-facts/1',
      'date: 2026-10-29',
      'interviewee: Versand',
      `sources: [${id}]`,
      'processes:',
      '  - name: Versand',
      '    open:',
      '      - text: Die Freigabe der Touren ist seit Jahren ungeregelt und niemand fühlt sich zuständig.',
      `        cites: [src:${id}#${segment?.id ?? ''}]`,
      '',
    ].join('\n');
    const file = await placeFacts(w.ws, '2026-10-29-versand', { text, scan: 'none' });
    const scan = await transcriptPrep(['scan', '--workspace', w.ws, file]);
    expect(scan.json, scan.stdout).toMatchObject({ clean: true });
    const r = await runFacts(w.ws, file);
    expect(codes(r.out)).toEqual(['processes[0].open[0].text excerpt']);
    expect(r.out.errors[0]?.message).toContain(`${id}#${segment?.id ?? ''}`);
    nothingWritten(w);
  }, 60_000);

  it('refuses the facts once a name is listed after their scan: the next scan or prep deletes the record (SEC-1)', async () => {
    const named = swap(
      'text: Die Spedition ist ein externer Partner.',
      'text: Die Spedition (Herr Kowalczyk) ist ein externer Partner.',
    );
    const listName = async (ws: string) => {
      const roles = path.join(ws, 'transcripts', 'roles.yaml');
      await writeFile(
        roles,
        swap(
          '  - { name: Jana Beispiel, role: Inventurleitung }\n',
          '  - { name: Jana Beispiel, role: Inventurleitung }\n  - { name: Kowalczyk, role: Spedition }\n',
        )(await readFile(roles, 'utf8')),
      );
    };
    for (const then of ['scan', 'prep'] as const) {
      const w = await factsWorkspace();
      const file = await placeFacts(w.ws, GOLDEN, {
        text: named(await goldenText()),
        scan: 'none',
      });
      // clean against the role file as it is
      expect((await transcriptPrep(['scan', '--workspace', w.ws, file])).json).toMatchObject({
        clean: true,
      });
      await listName(w.ws);
      if (then === 'scan') {
        const again = await transcriptPrep(['scan', '--workspace', w.ws, file]);
        expect(again.json, then).toMatchObject({ clean: false });
      } else {
        const again = await transcriptPrep([
          'prep',
          path.join(w.ws, 'transcripts', '2026-10-27-lager.vtt'),
          '--workspace',
          w.ws,
          '--source-id',
          SOURCE,
        ]);
        expect(again.json, again.stdout + again.stderr).toMatchObject({ sourceId: SOURCE });
      }
      expect(await readdir(path.join(w.interviews, 'scans')), then).toEqual([]);
      const r = await runFacts(w.ws, file);
      expect(codes(r.out), then).toEqual([' not-scanned']);
      expect(r.out.errors[0]?.message).toContain('the role file');
      nothingWritten(w);
    }
  }, 60_000);

  it('removes the answer sheet of an earlier run whose answers the facts no longer hold, only with --replace (SPEC-3)', async () => {
    const w = await factsWorkspace({ transcripts: false });
    const file = await placeFacts(w.ws, GOLDEN);
    expect((await runFacts(w.ws, file)).out.answersCsv?.rows).toBe(2);
    const csv = path.join(w.interviews, 'answers', `${GOLDEN}.csv`);
    expect(existsSync(csv)).toBe(true);
    // the interviewee withdrew the answers: the facts without guide and answers
    const text = await goldenText();
    await placeFacts(w.ws, GOLDEN, {
      text: text
        .replace(`guide: ${FACTS_GUIDE}\n`, '')
        .slice(0, text.replace(`guide: ${FACTS_GUIDE}\n`, '').indexOf('answers:\n')),
    });
    // without --replace: refused, nothing changed
    const kept = await runFacts(w.ws, file);
    expect(codes(kept.out)).toEqual([' exists']);
    expect(existsSync(csv)).toBe(true);
    const r = await runFacts(w.ws, file, '--replace');
    expect(r, r.stdout).toMatchObject({ code: 0 });
    expect(r.out).toMatchObject({
      written: true,
      answersCsv: null,
      removed: [`interviews/answers/${GOLDEN}.csv`],
    });
    expect(existsSync(csv)).toBe(false);
    // only the file of this facts file: nothing else of interviews/answers/ goes
    await writeFile(path.join(w.interviews, 'answers', 'other.csv'), 'x\n');
    const again = await runFacts(w.ws, file, '--replace');
    expect(again.out.removed).toEqual([]);
    expect(await readdir(path.join(w.interviews, 'answers'))).toEqual(['other.csv']);
  });

  it('says which letters a facts file name takes, as the Desktop prompt asks for them (SPEC-5)', async () => {
    const w = await factsWorkspace({ transcripts: false });
    const file = await placeFacts(w.ws, '2026-10-27-geschäftsführung', {
      text: await goldenText(),
    });
    const r = await runFacts(w.ws, file);
    expect(codes(r.out)).toEqual([' facts-outside']);
    expect(r.out.errors[0]?.message).toContain('ASCII letters a-z and A-Z');
    expect(r.out.errors[0]?.message).toContain('no umlaut');
    expect(r.out.errors[0]?.message).not.toContain('geschäftsführung');
  });

  it('reads the guide record in linear time: a long run of spaces in a question, many questions (SEC-4)', async () => {
    const record = JSON.parse(
      await readFile(path.join(GUIDE_GOLDENS, `${FACTS_GUIDE}.guide.json`), 'utf8'),
    ) as { questions: Record<string, unknown>[] };
    const [first] = record.questions;
    if (first === undefined) throw new Error('no question');
    // the sheet's heading: one line, linear (the old regex took seconds on 100,000 spaces)
    // the fastest of up to three tries, so a busy machine fails no linear pass
    const heading = await fastest(500, () =>
      oneLine(`Frage${' '.repeat(1_000_000)}x\n\n  weiter  `),
    );
    expect(heading.result).toBe(`Frage${' '.repeat(1_000_000)}x weiter`);
    expect(heading.ms).toBeLessThan(500);
    // many questions up to the cap (an id looked up in a set), and over it
    const filler = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        ...first,
        id: `q-${i.toString(16).padStart(16, '0')}`,
        text: 'Wer gibt frei?'.padEnd(1500, ' x'),
      }));
    const big = JSON.stringify({ ...record, questions: filler(GUIDE_RECORD_LIMITS.questions) });
    expect(big.length).toBeGreaterThan(15 * 1024 * 1024);
    const read = await fastest(2000, () => readGuideRecord(big));
    expect(read.result?.questions).toHaveLength(GUIDE_RECORD_LIMITS.questions);
    expect(read.ms).toBeLessThan(2000);
    expect(
      readGuideRecord(
        JSON.stringify({ ...record, questions: filler(GUIDE_RECORD_LIMITS.questions + 1) }),
      ),
    ).toBeNull();
    const long = { ...first, text: 'x'.repeat(GUIDE_RECORD_LIMITS.textChars + 1) };
    expect(readGuideRecord(JSON.stringify({ ...record, questions: [long] }))).toBeNull();
    // the CLI on a record with a megabyte of spaces in a question: refused at once
    const w = await factsWorkspace({ transcripts: false });
    const file = await placeFacts(w.ws, GOLDEN);
    const spaced = {
      ...record,
      questions: record.questions.map((q) =>
        q === first ? { ...q, text: `${String(q['text'])}${' '.repeat(1_000_000)}x` } : q,
      ),
    };
    await writeFile(
      path.join(w.guides, `${FACTS_GUIDE}.guide.json`),
      `${JSON.stringify(spaced, null, 2)}\n`,
    );
    // (the script's CPU time, not the wall clock a loaded machine stretches: timedNode; a run
    // killed after 20 s reports its wall time)
    const r = await timedNode([INTERVIEW_ENTRY, 'facts', file, '--workspace', w.ws], {
      cwd: PACKAGE_ROOT,
      env: { PATH: process.env['PATH'] ?? '' },
      kill: 20_000,
    });
    expect(r.ms).toBeLessThan(5000);
    expect(codes(JSON.parse(r.stdout) as FactsOut)).toEqual(['guide guide-invalid']);
  }, 60_000);
});

describe('round 2 of the review of S6 step 4', () => {
  it('names the cited segment when the copied run stands in an uncited transcript too, which sorts first (P3b)', async () => {
    const w = await factsWorkspace();
    const sentence =
      'Die Kommissionierung meldet fertige Paletten an den Versand, meistens bis mittags.';
    const notes = [
      ['2026-10-29-versand.txt', 'src-2026-10-29-01', 'Gespräch Versand, 29.10.2026'],
      ['2026-10-31-kommi.txt', 'src-2026-10-31-01', 'Gespräch Kommissionierung, 31.10.2026'],
    ] as const;
    for (const [name, id, head] of notes) {
      const file = path.join(w.ws, 'transcripts', 'notes', name);
      await writeFile(file, `${head} (eigene Mitschrift)\n\n${sentence}\n`);
      const prepared = await transcriptPrep([
        'prep',
        file,
        '--workspace',
        w.ws,
        '--format',
        'notes',
        '--source-id',
        id,
      ]);
      expect(prepared.json, prepared.stdout + prepared.stderr).toMatchObject({ sourceId: id });
    }
    const cited = 'src-2026-10-31-01';
    const text = [
      'format: analyzr-interview-facts/1',
      'date: 2026-10-31',
      'interviewee: Kommissionierung',
      `sources: [${cited}]`,
      'processes:',
      '  - name: Kommissionierung',
      '    trigger:',
      `      - text: ${sentence}`,
      `        cites: [src:${cited}#T2]`,
      '',
    ].join('\n');
    const file = await placeFacts(w.ws, '2026-10-31-kommissionierung', { text, scan: 'none' });
    const scan = await transcriptPrep(['scan', '--workspace', w.ws, file]);
    expect(scan.json, scan.stdout).toMatchObject({ clean: true });
    const r = await runFacts(w.ws, file);
    expect(codes(r.out)).toEqual(['processes[0].trigger[0].text excerpt']);
    expect(r.out.errors[0]?.message).toBe(
      `repeats 8 or more words of ${cited}#T2 word for word: summarise it in your own words`,
    );
    // never a pointer to the other conversation
    expect(r.stdout).not.toContain('src-2026-10-29-01');
    nothingWritten(w);
  }, 60_000);
});

describe('round 3 of the review of S6 step 4', () => {
  /** The words of the conversation's sentences: one paragraph of minutes over 1,500 characters. */
  const WORDS = ['Ware', 'Lieferung', 'Palette', 'Menge', 'Zustand', 'Kontrolle'];
  const longParagraph = (): string =>
    Array.from(
      { length: 24 },
      (_, i) =>
        `Satz ${i + 1} beschreibt wie die ${WORDS[i % 6] ?? ''} am Morgen geprüft wird und danach die ${WORDS[(i + 1) % 6] ?? ''} folgt.`,
    ).join(' ');

  /** Prepares `content` as minutes below transcripts/notes/ under `id`; its segments' texts. */
  async function prepNotes(w: Workspace, name: string, id: string, content: string) {
    const file = path.join(w.ws, 'transcripts', 'notes', name);
    await writeFile(file, content);
    const prepared = await transcriptPrep([
      'prep',
      file,
      '--workspace',
      w.ws,
      '--format',
      'notes',
      '--source-id',
      id,
    ]);
    expect(prepared.json, prepared.stdout + prepared.stderr).toMatchObject({ sourceId: id });
    return (
      JSON.parse(await readFile(path.join(w.interviews, id, 'transcript.json'), 'utf8')) as {
        segments: { id: string; text: string }[];
      }
    ).segments.map((s) => s.text);
  }

  /** A facts file of one process with one open point `text` citing `cite`, scanned for real. */
  async function openPoint(w: Workspace, id: string, text: string, cite: string) {
    const facts = [
      'format: analyzr-interview-facts/1',
      'date: 2026-11-02',
      'interviewee: Lagerleitung',
      `sources: [${id}]`,
      'processes:',
      '  - name: Rundgang',
      '    open:',
      `      - text: ${JSON.stringify(text)}`,
      `        cites: [src:${id}#${cite}]`,
      '',
    ].join('\n');
    const file = await placeFacts(w.ws, '2026-11-02-rundgang', { text: facts, scan: 'none' });
    const scan = await transcriptPrep(['scan', '--workspace', w.ws, file]);
    expect(scan.json, scan.stdout).toMatchObject({ clean: true });
    return runFacts(w.ws, file);
  }

  it('finds a run across the pieces of a split turn and across two paragraphs of minutes (EXC-SEG)', async () => {
    const w = await factsWorkspace();
    // one paragraph over 1,500 characters: prep splits it at a sentence's end
    const split = 'src-2026-11-02-01';
    const pieces = await prepNotes(w, '2026-11-02-rundgang.txt', split, `${longParagraph()}\n`);
    expect(pieces).toHaveLength(2);
    // the last five words of T1 and the first six of T2: eleven in a row, seven at most on a side
    const tail = (pieces[0] ?? '').split(' ').slice(-5).join(' ');
    const head = (pieces[1] ?? '').split(' ').slice(0, 6).join(' ');
    const across = `${tail} ${head}`;
    let r = await openPoint(w, split, across, 'T1');
    expect(codes(r.out)).toEqual(['processes[0].open[0].text excerpt']);
    // the segment where the run starts, a cited one
    expect(r.out.errors[0]?.message).toBe(
      `repeats 8 or more words of ${split}#T1 word for word: summarise it in your own words`,
    );
    nothingWritten(w);
    // two paragraphs of minutes, a segment each: the end of one and the start of the next
    const x = await factsWorkspace();
    const paragraphs = 'src-2026-11-03-01';
    await prepNotes(
      x,
      '2026-11-03-rundgang.txt',
      paragraphs,
      'Rundgang Lager (eigene Mitschrift)\n\nAm Morgen prüft das Team die Ware an der Rampe\n\nund trägt die Mengen danach in die Liste ein.\n',
    );
    r = await openPoint(
      x,
      paragraphs,
      'Das Team prüft die Ware an der Rampe und trägt die Mengen ein.',
      'T2',
    );
    expect(codes(r.out)).toEqual(['processes[0].open[0].text excerpt']);
    expect(r.out.errors[0]?.message).toContain(`${paragraphs}#T2`);
    nothingWritten(x);
    // seven words in a row across the paragraphs are no excerpt
    expect(
      (await openPoint(x, paragraphs, 'Ware an der Rampe und trägt die Liste.', 'T2')).out,
    ).toMatchObject({ written: true });
  }, 90_000);

  it('refuses a run the sheet writes in a row: a step’s role and text, a handover, list items (SHEET-JOIN)', async () => {
    const w = await factsWorkspace({ transcripts: false });
    const facts = (lines: readonly string[]) =>
      [
        'format: analyzr-interview-facts/1',
        'date: 2026-10-27',
        'interviewee: Lagerleitung',
        `sources: [${SOURCE}]`,
        'processes:',
        '  - name: Inventur',
        ...lines,
        '',
      ].join('\n');
    const run = async (lines: readonly string[]) => {
      const file = await placeFacts(w.ws, '2026-10-27-inventur', { text: facts(lines) });
      return runFacts(w.ws, file, '--replace');
    };
    // T12: „… Der Klaus aus dem Versand hilft beim Zählen, wenn viel los ist.“: the sheet's line
    // „1. Versand: hilft beim Zählen, wenn viel los ist.“ (one word and seven)
    let r = await run([
      '    steps:',
      '      - role: Versand',
      '        text: hilft beim Zählen, wenn viel los ist.',
      `        cites: [src:${SOURCE}#T12]`,
    ]);
    expect(codes(r.out)).toEqual(['processes[0].steps[0].role excerpt']);
    expect(r.out.errors[0]?.message).toContain(`${SOURCE}#T12`);
    // „… an die Buchhaltung. Dort schaut sich [Inventurleitung] die Werte an“: the line
    // „- Lager an die Buchhaltung: Dort schaut sich die Werte an.“ (from, „an“, to, text)
    r = await run([
      '    handovers:',
      '      - from: Lager',
      '        to: die Buchhaltung',
      '        text: Dort schaut sich die Werte an.',
      `        cites: [src:${SOURCE}#T12]`,
    ]);
    expect(codes(r.out)).toEqual(['processes[0].handovers[0].to excerpt']);
    // two items of a list in a row: „Die Zähllisten selbst heben wir zehn Jahre auf, …“
    r = await run([
      '    open:',
      '      - text: Die Zähllisten selbst heben wir',
      `        cites: [src:${SOURCE}#T12]`,
      '      - text: zehn Jahre auf, zusammen mit dem Protokoll.',
      `        cites: [src:${SOURCE}#T12]`,
    ]);
    expect(codes(r.out)).toEqual(['processes[0].open[0].text excerpt']);
    nothingWritten(w);
    // in other lists, apart: each is checked on its own (seven words of T12 pass)
    r = await run([
      '    open:',
      '      - text: Die Zähllisten selbst heben wir',
      `        cites: [src:${SOURCE}#T12]`,
      '    outcomes:',
      '      - text: zehn Jahre auf, zusammen mit dem Protokoll.',
      `        cites: [src:${SOURCE}#T12]`,
    ]);
    expect(r.out, r.stdout).toMatchObject({ written: true });
  });

  it('refuses contact data and a mask token the sheet writes across two texts in a row (round 9, CONTACT-ACROSS-PIECES)', async () => {
    const w = await factsWorkspace({ transcripts: false });
    const facts = (lines: readonly string[]) =>
      [
        'format: analyzr-interview-facts/1',
        'date: 2026-10-27',
        'interviewee: Lagerleitung',
        `sources: [${SOURCE}]`,
        'processes:',
        '  - name: Inventur',
        ...lines,
        '',
      ].join('\n');
    const run = async (lines: readonly string[]) => {
      const file = await placeFacts(w.ws, '2026-10-27-inventur', { text: facts(lines) });
      return runFacts(w.ws, file, '--replace');
    };
    let r = await run([
      '    open:',
      '      - text: Rückruf unter 0171',
      `        cites: [src:${SOURCE}#T12]`,
      '      - text: 1234567 klärt die Zählung.',
      `        cites: [src:${SOURCE}#T12]`,
    ]);
    expect(codes(r.out)).toEqual(['processes[0].open[0].text contact-data']);
    r = await run([
      '    open:',
      '      - text: Rückfrage an [Inventur',
      `        cites: [src:${SOURCE}#T12]`,
      '      - text: leitung] zur Zählung.',
      `        cites: [src:${SOURCE}#T12]`,
    ]);
    expect(codes(r.out)).toEqual(['processes[0].open[0].text mask-token']);
    nothingWritten(w);
  });

  it('deletes every scan record when the role file changes and fails its check, so facts are not-scanned (SEC-1-invalid)', async () => {
    const named = swap(
      'text: Die Spedition ist ein externer Partner.',
      'text: Klaus hilft beim Zählen aus, wenn viel zu tun ist.',
    );
    for (const then of ['scan', 'prep'] as const) {
      const w = await factsWorkspace();
      const file = await placeFacts(w.ws, GOLDEN, {
        text: named(await goldenText()),
        scan: 'none',
      });
      expect((await transcriptPrep(['scan', '--workspace', w.ws, file])).json).toMatchObject({
        clean: true,
      });
      expect(await readdir(path.join(w.interviews, 'scans'))).toHaveLength(1);
      // the name listed, and a slip elsewhere in the same change (a tab-indented line)
      const roles = path.join(w.ws, 'transcripts', 'roles.yaml');
      await writeFile(
        roles,
        swap(
          '  - { name: Jana Beispiel, role: Inventurleitung }\n',
          '  - { name: Jana Beispiel, role: Inventurleitung }\n  - { name: Klaus Brennecke, role: Versand }\n',
        )(await readFile(roles, 'utf8')).replace('notSpeakers:', '\tnotSpeakers:'),
      );
      const again =
        then === 'scan'
          ? await transcriptPrep(['scan', '--workspace', w.ws, file])
          : await transcriptPrep([
              'prep',
              path.join(w.ws, 'transcripts', '2026-10-27-lager.vtt'),
              '--workspace',
              w.ws,
              '--source-id',
              SOURCE,
            ]);
      expect(again.json, then).toMatchObject({ refused: 'roles-invalid' });
      expect(await readdir(path.join(w.interviews, 'scans')), then).toEqual([]);
      const r = await runFacts(w.ws, file);
      expect(codes(r.out), then).toEqual([' not-scanned']);
      nothingWritten(w);
      expect(secretsIn(again.stdout + again.stderr + r.stdout)).toEqual([]);
    }
  }, 60_000);
});

describe('round 4 of the review of S6 step 4', () => {
  it("refuses a copy that leaves out an emoji's selector or keycap of the transcript (EXC-VS)", async () => {
    const w = await factsWorkspace();
    const id = 'src-2026-11-05-01';
    const chat = path.join(w.ws, 'transcripts', '2026-11-05-chat.txt');
    await writeFile(
      chat,
      [
        '[00:00:01] Max Mustermann: Ja. Die Kartons gehen \u2764\ufe0f jeden Morgen um sieben raus. Gut so.',
        '[00:00:09] Interview (Miragon): Danke. Und die Paletten?',
        '[00:00:15] Max Mustermann: Die Paletten holt die Spedition immer um 7\ufe0f\u20e3 ab, meistens pünktlich.',
        '',
      ].join('\n'),
    );
    const prepared = await transcriptPrep(['prep', chat, '--workspace', w.ws, '--source-id', id]);
    expect(prepared.json, prepared.stdout + prepared.stderr).toMatchObject({ sourceId: id });
    const facts = [
      'format: analyzr-interview-facts/1',
      'date: 2026-11-05',
      'interviewee: Disposition',
      `sources: [${id}]`,
      'processes:',
      '  - name: Versand',
      '    steps:',
      '      - role: Disposition',
      '        text: Die Kartons gehen jeden Morgen um sieben raus.',
      `        cites: [src:${id}#T1]`,
      '      - role: Spedition',
      '        text: Die Paletten holt die Spedition immer um 7 ab, meistens pünktlich.',
      `        cites: [src:${id}#T3]`,
      '',
    ].join('\n');
    const file = await placeFacts(w.ws, '2026-11-05-versand', { text: facts, scan: 'none' });
    const scan = await transcriptPrep(['scan', '--workspace', w.ws, file]);
    expect(scan.json, scan.stdout).toMatchObject({ clean: true });
    const r = await runFacts(w.ws, file);
    expect(codes(r.out)).toEqual([
      'processes[0].steps[0].text excerpt',
      'processes[0].steps[1].text excerpt',
    ]);
    expect(r.out.errors.map((e) => e.message)).toEqual([
      `repeats 8 or more words of ${id}#T1 word for word: summarise it in your own words`,
      `repeats 8 or more words of ${id}#T3 word for word: summarise it in your own words`,
    ]);
    nothingWritten(w);
  });

  it("refuses the agent's copy with an invisible mark inside its words, a mask token and contact data so marked, as `character` (EXC-VS, round 7)", async () => {
    // T12 with a combining grapheme joiner, a variation selector and a Hangul filler in its words:
    // none of them is in the closed alphabet, so the text is refused before any check reads it
    for (const [mark, name] of [
      ['\u034f', 'U+034F'],
      ['\ufe00', 'U+FE00'],
      ['\u3164', 'U+3164'],
    ] as const) {
      const marked =
        'WEICHT eine Zählung vom Bestand im ERP ab – zählen wir den Platz ein zweites Mal!'.replace(
          /(\p{L})(\p{L}+)/gu,
          `$1${mark}$2`,
        );
      const r = await check(
        swap(
          'text: Zählt zu zweit, eine Person zählt und eine notiert.',
          `text: ${JSON.stringify(marked)}`,
        ),
      );
      expect(codes(r.out), name).toEqual(['processes[1].steps[1].text character']);
      expect(r.out.errors[0]?.message.startsWith(`${name} at character 2 is not written: `)).toBe(
        true,
      );
      nothingWritten(r.w);
    }
    for (const text of [
      'Rückfrage an [Per\u034fson].',
      'Avis an lager\u200b@nordwind-handel.example',
    ]) {
      const r = await check(
        swap(
          'text: Zählt zu zweit, eine Person zählt und eine notiert.',
          `text: ${JSON.stringify(text)}`,
        ),
      );
      expect(codes(r.out), JSON.stringify(text)).toEqual(['processes[1].steps[1].text character']);
      nothingWritten(r.w);
    }
  });
});

describe('round 5 of the review of S6 step 4', () => {
  /** Prepares `content` as minutes below transcripts/notes/ under `id`. */
  async function prepNotes(w: Workspace, name: string, id: string, content: string) {
    const file = path.join(w.ws, 'transcripts', 'notes', name);
    await writeFile(file, content);
    const prepared = await transcriptPrep([
      'prep',
      file,
      '--workspace',
      w.ws,
      '--format',
      'notes',
      '--source-id',
      id,
    ]);
    expect(prepared.json, prepared.stdout + prepared.stderr).toMatchObject({ sourceId: id });
  }

  /** A facts file of one process with one step `text` citing `cite` of `id`, scanned for real. */
  async function step(w: Workspace, id: string, text: string, cite: string) {
    const facts = [
      'format: analyzr-interview-facts/1',
      'date: 2026-11-06',
      'interviewee: Lagerleitung',
      `sources: [${id}]`,
      'processes:',
      '  - name: Wareneingang',
      '    steps:',
      '      - role: Lagerleitung',
      `        text: ${JSON.stringify(text)}`,
      `        cites: [src:${id}#${cite}]`,
      '',
    ].join('\n');
    const file = await placeFacts(w.ws, '2026-11-06-wareneingang', { text: facts, scan: 'none' });
    const scan = await transcriptPrep(['scan', '--workspace', w.ws, file]);
    expect(scan.json, scan.stdout).toMatchObject({ clean: true });
    return runFacts(w.ws, file, '--replace');
  }

  it('refuses a copy whichever of ẞ, ß, SS and ss the minutes and the copy write (EXC-SZ)', async () => {
    const w = await factsWorkspace();
    // a role whose token holds ß: the minutes name its person once
    const roles = path.join(w.ws, 'transcripts', 'roles.yaml');
    await writeFile(
      roles,
      swap(
        '  - { name: Jana Beispiel, role: Inventurleitung }\n',
        '  - { name: Jana Beispiel, role: Inventurleitung }\n  - { name: Paul Brenneisen, role: Großkunden }\n',
      )(await readFile(roles, 'utf8')),
    );
    const caps = 'src-2026-11-06-01';
    await prepNotes(
      w,
      '2026-11-06-wareneingang.txt',
      caps,
      'Mitschrift Wareneingang (eigene Notizen)\n\nWICHTIG: DIE GROẞE PALETTE KOMMT IMMER ZUERST AN DIE RAMPE.\n\nRückfrage an Paul Brenneisen zur Rampe.\n',
    );
    for (const copy of [
      'Die große Palette kommt immer zuerst an die Rampe.',
      'Die grosse Palette kommt immer zuerst an die Rampe.',
      'DIE GROSSE PALETTE KOMMT IMMER ZUERST AN DIE RAMPE.',
      'DIE GROẞE PALETTE KOMMT IMMER ZUERST AN DIE RAMPE.',
    ]) {
      const r = await step(w, caps, copy, 'T2');
      expect(codes(r.out), copy).toEqual(['processes[0].steps[0].text excerpt']);
      expect(r.out.errors[0]?.message, copy).toContain(`${caps}#T2`);
    }
    // the token of the role the minutes masked, in capitals with ẞ
    const r = await step(w, caps, 'Rückfrage an [GROẞKUNDEN].', 'T3');
    expect(codes(r.out)).toEqual(['processes[0].steps[0].text mask-token']);
    nothingWritten(w);
    // the other way round: „großen“ in the golden transcript (T12), „GROẞEN“ in the copy
    const golden = await check(
      swap(
        'text: Zählt zu zweit, eine Person zählt und eine notiert.',
        'text: prüft vor allem die GROẞEN Abweichungen und gibt die Korrekturen frei.',
      ),
    );
    expect(codes(golden.out)).toEqual(['processes[1].steps[1].text excerpt']);
    expect(golden.out.errors[0]?.message).toContain(`${SOURCE}#T12`);
    nothingWritten(golden.w);
  }, 120_000);

  it('refuses a fullwidth copy of a segment, and contact data and a mask token in fullwidth forms, as `character` (NFKC, round 7)', async () => {
    const fullwidth = (text: string): string =>
      [...text]
        .map((c) => {
          const cp = c.codePointAt(0) ?? 0;
          return cp >= 0x21 && cp <= 0x7e ? String.fromCodePoint(cp + 0xfee0) : c;
        })
        .join('');
    const at = (text: string) =>
      check(
        swap(
          'text: Zählt zu zweit, eine Person zählt und eine notiert.',
          `text: ${JSON.stringify(text)}`,
        ),
      );
    // T12: „Weicht eine Zählung vom Bestand im ERP ab, zählen wir den Platz ein zweites Mal.“
    for (const text of [
      fullwidth('Weicht eine Zählung vom Bestand im ERP ab, zählen wir den Platz ein zweites Mal.'),
      'Avis an lager＠nordwind-handel.example',
      'Avis telefonisch unter ０１７１ １２３４５６７',
      'Rückfrage an ［Person］.',
      'Rückfrage an ﹇Ｌａｇｅｒｌｅｉｔｕｎｇ﹈.',
    ]) {
      const r = await at(text);
      expect(codes(r.out), text).toEqual(['processes[1].steps[1].text character']);
      nothingWritten(r.w);
    }
  });

  it('reads a long text of marks in linear time and refuses it as too long (P3)', async () => {
    // a text far over its limit is refused before NFC, which sorts a long run of marks in
    // quadratic time (NFC alone takes about a minute on this run; the check about 0.3 s)
    const marks = `a${'\u0301\u0316'.repeat(200_000)}`;
    const w = await factsWorkspace({ transcripts: false });
    const edit = swap(
      'text: Zählt zu zweit, eine Person zählt und eine notiert.',
      `text: ${marks}`,
    );
    const file = await placeFacts(w.ws, GOLDEN, { text: edit(await goldenText(GOLDEN)) });
    // (the script's CPU time, not the wall clock a loaded machine stretches: timedNode; a run
    // killed after 20 s reports its wall time)
    const r = await timedNode([INTERVIEW_ENTRY, 'facts', file, '--workspace', w.ws], {
      cwd: PACKAGE_ROOT,
      env: { PATH: process.env['PATH'] ?? '' },
      kill: 20_000,
    });
    expect(r.ms).toBeLessThan(5000);
    expect(codes(JSON.parse(r.stdout) as FactsOut)).toEqual([
      'processes[1].steps[1].text facts-too-long',
    ]);
  }, 60_000);
});

describe('round 6 of the review of S6 step 4', () => {
  const STEP = 'text: Zählt zu zweit, eine Person zählt und eine notiert.';
  const at = (text: string) => check(swap(STEP, `text: ${JSON.stringify(text)}`));
  // T12 of the golden transcript
  const T12 = 'Weicht eine Zählung vom Bestand im ERP ab, zählen wir den Platz ein zweites Mal.';

  it('refuses a copy of a segment that writes Hangul fillers for its spaces, as `character` (HF-SPACE, round 7)', async () => {
    for (const filler of ['\u3164', '\uffa0', '\u115f', '\u1160']) {
      const r = await at(T12.replaceAll(' ', filler));
      expect(codes(r.out), JSON.stringify(filler)).toEqual([
        'processes[1].steps[1].text character',
      ]);
      expect(r.out.errors[0]?.message).toContain(' at character 7 ');
      nothingWritten(r.w);
    }
  });

  it('refuses a copy in small capitals or negative squared letters as `character`, and finds a phone number grouped by U+2011, written as `-` (LATIN-LOOKALIKE, CONTACT-SEP, round 7)', async () => {
    // (every letter so written: no run of eight plain words is left)
    const small = smallCapitals(T12);
    const negative = negativeSquared(T12);
    expect(small).not.toMatch(/[a-z]/u);
    for (const copy of [small, negative]) {
      const r = await at(copy);
      expect(codes(r.out), copy).toEqual(['processes[1].steps[1].text character']);
      expect(r.out.errors[0]?.message).toContain(' at character 1 ');
    }
    // U+2011 is written as `-` (the write map): a phone number, as `0171-1234567` is
    const hyphen = await at('Avis telefonisch unter 0171\u20111234567');
    expect(codes(hyphen.out)).toEqual(['processes[1].steps[1].text contact-data']);
    nothingWritten(hyphen.w);
    for (const text of [
      'Avis telefonisch unter 0171\u2800123\u28004567',
      'Avis telefonisch unter 089\u204412345678',
    ]) {
      const r = await at(text);
      expect(codes(r.out), text).toEqual(['processes[1].steps[1].text character']);
      nothingWritten(r.w);
    }
  }, 60_000);

  it('refuses a mebibyte answer of marks as too long in linear time (ANSWER-NFC, P3)', async () => {
    const golden = await goldenText();
    const marks = `a${'\u0316\u0301'.repeat(260_000)}`;
    const edit = swap(
      'text: Die Spedition ist ein externer Partner. Ihr Avis kommt am Vortag per E-Mail bei der Disposition an.',
      `text: ${marks}`,
    );
    // about 30 ms alone; the old code normalized the whole answer first, in minutes
    const { errors } = await within(2_000, () => readFacts(edit(golden)), 'a mebibyte answer');
    expect(errors.map((e) => `${e.path} ${e.code}`)).toEqual(['answers[0].text answer-too-long']);
    // the guard refuses nothing NFC would bring within the limit: a listed letter is at most
    // two units before NFC (a letter and one mark), the guard allows four
    const composed = await within(2_000, () =>
      readFacts(edit(golden).replace(marks, 'a\u0308'.repeat(MAX_ANSWER_CHARS))),
    );
    expect(composed.errors).toEqual([]);
    expect(composed.facts?.answers[0]?.text).toBe('ä'.repeat(MAX_ANSWER_CHARS));
    // four units NFC writes as one letter outside the list: refused as `character`, not too long
    const four = 'α\u0313\u0300\u0345';
    const greek = await within(2_000, () =>
      readFacts(edit(golden).replace(marks, four.repeat(MAX_ANSWER_CHARS))),
    );
    expect(greek.errors.map((e) => `${e.path} ${e.code}`)).toEqual(['answers[0].text character']);
  }, 300_000);
});

describe('round 7 of the review of S6 step 4: the closed alphabet', () => {
  const STEP = 'text: Zählt zu zweit, eine Person zählt und eine notiert.';
  const at = (text: string) => check(swap(STEP, `text: ${JSON.stringify(text)}`));
  // T12 of the golden transcript
  const T12 = 'Weicht eine Zählung vom Bestand im ERP ab, zählen wir den Platz ein zweites Mal.';
  /** The one error `character` at the step, with the position and the code point. */
  const refusedAt = async (text: string, position: number, codePoint: string) => {
    const r = await at(text);
    expect(codes(r.out), JSON.stringify(text)).toEqual(['processes[1].steps[1].text character']);
    expect(r.out.errors[0]?.message, JSON.stringify(text)).toBe(
      `${codePoint} at character ${position} is not written: write only letters of the Latin alphabet (with umlauts and common accents), digits, spaces and ordinary punctuation (also „ “ ‚ ‘ ’ « » – — … · ° € §), on one line`,
    );
    nothingWritten(r.w);
  };

  it('refuses a copy that mixes invisible characters inside its words (R6-MIXED-IGNORABLES)', async () => {
    // the review's case: U+3164 and U+FEFF for the spaces, U+200B and BEL inside the words
    const spaces = ['\u3164', '\ufeff'];
    const inside = ['\u200b', '\u0007'];
    let s = 0;
    let n = 0;
    const blanks = T12.replace(/ /gu, () => spaces[s++ % spaces.length] ?? '');
    const both = blanks.replace(
      /(\p{L})(\p{L}+)/gu,
      (_, a: string, b: string) => `${a}${inside[n++ % inside.length]}${b}`,
    );
    await refusedAt(blanks, 7, 'U+3164');
    await refusedAt(both, 2, 'U+200B');
    await refusedAt(T12.replace('Weicht', 'W\u0007eicht'), 2, 'U+0007');
    await refusedAt(T12.replace('ERP ', 'ERP\ufeff'), 39, 'U+FEFF');
    // and the other invisible characters of the earlier rounds, mixed
    const marks = ['\u200b', '\ufe0f', '\u00ad', '\u2060', '\u034f'];
    let m = 0;
    const mixed = T12.replace(
      /(\p{L})(\p{L}+)/gu,
      (_, a: string, b: string) => `${a}${marks[m++ % marks.length]}${b}`,
    );
    await refusedAt(mixed, 2, 'U+200B');
  });

  it('refuses the dotless i, alone and with a combining dot (R6-DOTLESS-I)', async () => {
    await refusedAt('Die Lagerleitung prüft die Lıeferung.', 29, 'U+0131');
    await refusedAt('Die Lagerleitung prüft die Lı\u0307eferung.', 29, 'U+0131');
  });

  it('refuses the digraph and click letters (R6-DIGRAPHS)', async () => {
    for (const [letter, name] of [
      ['ꜷ', 'U+A737'],
      ['ǁ', 'U+01C1'],
      ['ʦ', 'U+02A6'],
      ['æ', 'U+00E6'],
      ['œ', 'U+0153'],
    ] as const) {
      await refusedAt(`Die Ware geht an die R${letter}mpe.`, 23, name);
    }
  });

  it('refuses the twins of ASCII letters with an overlay, and Ð (R6-NONASCII-TWINS)', async () => {
    await refusedAt('Die Ware geht an die Po̸st.', 24, 'U+0338');
    await refusedAt('Die Ware geht an die d̵ock.', 23, 'U+0335');
    await refusedAt('Die Ware geht an Ðorđe.', 18, 'U+00D0');
    // Đ (U+0110) is in the list: it is folded to d
    expect(codes((await at('Die Ware geht an Đorđe.')).out)).toEqual([]);
  });

  it('refuses fullwidth forms, small capitals and a Cyrillic а, alone and in a copied segment', async () => {
    await refusedAt('Die Ware geht an die \uff32ampe.', 22, 'U+FF32');
    await refusedAt('Die Ware geht an die \u0280ampe.', 22, 'U+0280');
    await refusedAt('Die W\u0430re geht an die Rampe.', 6, 'U+0430');
    // T12 copied: fullwidth (from its first letter), in small capitals (from its first lower-case
    // letter), and with one Cyrillic а for the first a („Bestand“, character 29)
    const fullwidth = [...T12]
      .map((c) => (c >= '!' && c <= '~' ? String.fromCodePoint(c.codePointAt(0)! + 0xfee0) : c))
      .join('');
    await refusedAt(fullwidth, 1, 'U+FF37');
    const SMALL: Readonly<Record<string, string>> = {
      e: '\u1d07',
      i: '\u026a',
      c: '\u1d04',
      h: '\u029c',
      t: '\u1d1b',
      n: '\u0274',
    };
    await refusedAt(
      T12.replace(/[eicthn]/gu, (c) => SMALL[c] ?? c),
      2,
      'U+1D07',
    );
    await refusedAt(T12.replace('a', '\u0430'), 29, 'U+0430');
  });

  it('still refuses a copy with ẞ for ß as an excerpt', async () => {
    // T12 of the golden transcript says „großen“
    const r = await at('prüft vor allem die GROẞEN Abweichungen und gibt die Korrekturen frei.');
    expect(codes(r.out)).toEqual(['processes[1].steps[1].text excerpt']);
    expect(r.out.errors[0]?.message).toContain(`${SOURCE}#T12`);
    nothingWritten(r.w);
  });

  it('writes the text as checked: NFC, the space separators as spaces, the hyphens as `-`', async () => {
    const r = await at('Prüft die Ware am Wareneingang‑Tor.');
    expect(r.out.errors).toEqual([]);
    const sheet = await readFile(path.join(r.w.ws, r.out.sheet?.path ?? ''), 'utf8');
    expect(sheet).toContain('Prüft die Ware am Wareneingang-Tor.');
    expect(sheet).not.toMatch(/[\u00a0\u202f\u2011]/u);
  });

  it('finds a phone number among other digit groups, with a slash and spaces, and a mask token with spaces in its brackets (R6-PHONE-ADJACENT, R6-SLASH-SPACING, R6-TOKEN-SPACES)', async () => {
    for (const [text, code] of [
      ['Rückruf an Tor 2 0171 1234567.', 'contact-data'],
      ['Die Spedition ist unter 089 /12345678 erreichbar.', 'contact-data'],
      ['Rückfrage an [ Person ].', 'mask-token'],
      ['Rückfrage an [ Lagerleitung ].', 'mask-token'],
    ] as const) {
      const r = await at(text);
      expect(codes(r.out), text).toEqual([`processes[1].steps[1].text ${code}`]);
      nothingWritten(r.w);
    }
  });
});

describe('round 8 of the review of S6 step 4', () => {
  const STEP = 'text: Zählt zu zweit, eine Person zählt und eine notiert.';
  const at = (text: string, options: Parameters<typeof check>[1] = {}) =>
    check(swap(STEP, `text: ${JSON.stringify(text)}`), options);
  // T12 of the golden transcript
  const T12 = 'Weicht eine Zählung vom Bestand im ERP ab, zählen wir den Platz ein zweites Mal.';
  /** Sets the project's name in the workspace file. */
  const projectName = (name: string) => async (w: Workspace) => {
    const file = path.join(w.ws, 'analyzr-workspace.json');
    const value = JSON.parse(await readFile(file, 'utf8')) as { project: { name: string } };
    value.project.name = name;
    await writeFile(file, `${JSON.stringify(value, null, 2)}\n`);
  };

  it('refuses a copy of a segment with its words split by marks (R7-SPLIT-WORDS)', async () => {
    for (const text of [
      'Weicht eine Zäh-lung vom Be-stand im ERP ab, zäh-len wir den Platz.',
      'Weicht eine Zäh·lung vom Be·stand im ERP ab, zäh·len wir den Platz.',
      'Weicht eine Zäh_lung vom Be_stand im E.R.P. ab, zählen wir den Platz.',
    ]) {
      const r = await at(text);
      expect(codes(r.out), text).toEqual(['processes[1].steps[1].text excerpt']);
      nothingWritten(r.w);
    }
  });

  it('refuses contact data with the separators people type, also after an id’s label (R7-CONTACT-ASCII)', async () => {
    for (const text of [
      'Rückruf unter 0171_1234567.',
      'Rückruf unter Tel.0171.1234567.',
      'Rückfrage an lager(at)beispiel.example.',
      'Rückfrage an lager [at] beispiel [dot] example.',
      'Der Lieferant 0171 1234567 meldet sich.',
      'Überweisung an DE89.3704.0044.0532.0130.00.',
    ]) {
      const r = await at(text);
      expect(codes(r.out), text).toEqual(['processes[1].steps[1].text contact-data']);
      nothingWritten(r.w);
    }
  }, 60_000);

  it('checks the project’s name the sheet writes as a text of the facts (R7-PROJECT-NAME)', async () => {
    for (const [name, code] of [
      ['Nordwind Ⅱ GmbH', 'character'],
      ['Nordwind 0171 1234567', 'contact-data'],
      ['Nordwind [Person]', 'mask-token'],
      [T12, 'excerpt'],
    ] as const) {
      const r = await at('Zählt zu zweit.', { prepare: projectName(name) });
      expect(codes(r.out), name).toEqual([`project.name ${code}`]);
      expect(r.stdout).not.toContain(name);
      nothingWritten(r.w);
    }
    // the name as checked on the sheet: NFC and the space separators as spaces
    const r = await at('Zählt zu zweit.', { prepare: projectName('Nordwind Händel GmbH') });
    expect(r.out.errors).toEqual([]);
    const sheet = await readFile(path.join(r.w.ws, r.out.sheet?.path ?? ''), 'utf8');
    expect(sheet).toContain('Nordwind Händel GmbH · ');
  });

  it('needs the record of a clean scan of the workspace file’s bytes (R7-PROJECT-NAME)', async () => {
    const w = await factsWorkspace();
    const file = await placeFacts(w.ws, GOLDEN);
    await projectName('Nordwind Handel und Söhne GmbH')(w);
    const r = await runFacts(w.ws, file);
    expect(codes(r.out)).toEqual(['project.name not-scanned']);
    expect(r.out.errors[0]?.message).toContain(
      'run transcript-prep.mjs scan on the facts file again',
    );
    nothingWritten(w);
    // the scan of the facts file scans it, and facts takes it
    const scanned = await transcriptPrep(['scan', '--workspace', w.ws, file]);
    expect(scanned.json, scanned.stdout + scanned.stderr).toMatchObject({ clean: true, files: 3 });
    expect((await runFacts(w.ws, file)).out.errors).toEqual([]);
  });

  /** The golden facts in a fresh workspace, the guide's record edited, then scanned (or not). */
  const withGuide = async (
    edit: (q: Record<string, unknown>[]) => void,
    scan: 'record' | 'run' | 'none' = 'record',
  ) => {
    const w = await factsWorkspace();
    const file = await placeFacts(w.ws, GOLDEN, { scan: 'none' });
    const guide = path.join(w.interviews, 'guides', `${FACTS_GUIDE}.guide.json`);
    const record = JSON.parse(await readFile(guide, 'utf8')) as {
      questions: Record<string, unknown>[];
    };
    edit(record.questions);
    await writeFile(guide, `${JSON.stringify(record, null, 2)}\n`);
    const scanned =
      scan === 'run'
        ? (await transcriptPrep(['scan', '--workspace', w.ws, file])).json
        : scan === 'record'
          ? await writeScan(w.ws, [`interviews/facts/${GOLDEN}.facts.yaml`])
          : null;
    return { w, file, guide, scanned, ...(await runFacts(w.ws, file)) };
  };
  const ANSWERED = 'q-3f2a9c41d07be815';
  const UNANSWERED = 'q-8b1d0e2f4a6c9375';
  const setField =
    (id: string, field: string, value: string) => (qs: Record<string, unknown>[]) => {
      const q = qs.find((x) => x['id'] === id);
      if (q !== undefined) q[field] = value;
    };

  it('checks the strings of the guide’s record the sheets write, of the answered questions (round 9, GUIDE-RECORD-UNCHECKED)', async () => {
    const T12 = 'Weicht eine Zählung vom Bestand im ERP ab, zählen wir den Platz ein zweites Mal.';
    for (const [field, value, code] of [
      ['text', T12, 'excerpt'],
      ['detail', 'Rückruf unter 0171 1234567', 'contact-data'],
      ['subjectLabel', '[Person] im Lager', 'mask-token'],
      ['contact', 'Lager Ⅱ', 'character'],
      ['kindLabel', T12, 'excerpt'],
    ] as const) {
      const r = await withGuide(setField(ANSWERED, field, value));
      expect(codes(r.out), field).toEqual([`guide.questions[${ANSWERED}].${field} ${code}`]);
      expect(r.stdout).not.toContain(value);
      nothingWritten(r.w);
    }
    // a question the facts do not answer is written nowhere: not checked
    const unanswered = await withGuide(
      setField(UNANSWERED, 'detail', 'Rückruf unter 0171 1234567'),
    );
    expect(unanswered.out.errors).toEqual([]);
    // the arrow analyzr writes stands on the sheets
    const arrow = await withGuide(setField(ANSWERED, 'subjectLabel', '„Wareneingang“ → „Lager“'));
    expect(arrow.out.errors).toEqual([]);
    const csv = await readFile(path.join(arrow.w.ws, arrow.out.answersCsv?.path ?? ''), 'utf8');
    expect(csv).toContain('„Wareneingang“ → „Lager“');
  });

  it('needs one record of a clean scan listing the facts file and the guide’s record, and the scan reads it (round 9)', async () => {
    // changed after the scan: not-scanned
    const r = await withGuide(() => {}, 'none');
    await writeScan(r.w.ws, [`interviews/facts/${GOLDEN}.facts.yaml`]);
    const record = JSON.parse(await readFile(r.guide, 'utf8')) as { questions: unknown[] };
    await writeFile(r.guide, `${JSON.stringify(record)}\n`);
    expect(codes((await runFacts(r.w.ws, r.file)).out)).toEqual(['guide not-scanned']);
    nothingWritten(r.w);
    // a listed name in an answered question: the scan finds it in the guide's record
    const named = await withGuide(
      setField(ANSWERED, 'detail', 'Rückfrage bei Frau Mustermann'),
      'run',
    );
    expect(named.scanned).toMatchObject({
      clean: false,
      findings: [{ file: `interviews/guides/${FACTS_GUIDE}.guide.json`, code: 'name' }],
    });
    expect(codes(named.out)).toEqual([' not-scanned']);
    // in a question the facts do not answer: clean
    const other = await withGuide(
      setField(UNANSWERED, 'detail', 'Rückfrage bei Frau Mustermann'),
      'run',
    );
    expect(other.scanned).toMatchObject({ clean: true, files: 3 });
    expect(other.out.errors).toEqual([]);
  });

  it('refuses a name the scan finds without its umlauts or split by a mark, in a text and in the project’s name (R7-NAME-DIACRITICS, R7-SPLIT-WORDS)', async () => {
    const listName = async (ws: string) => {
      const roles = path.join(ws, 'transcripts', 'roles.yaml');
      await writeFile(
        roles,
        swap(
          '  - { name: Jana Beispiel, role: Inventurleitung }\n',
          '  - { name: Jana Beispiel, role: Inventurleitung }\n  - { name: Jürgen Müller, role: Spedition }\n',
        )(await readFile(roles, 'utf8')),
      );
    };
    const scanOf = async (text: string, prepare?: (w: Workspace) => Promise<void>) => {
      const w = await factsWorkspace();
      await listName(w.ws);
      await prepare?.(w);
      const file = await placeFacts(w.ws, GOLDEN, {
        text: swap(STEP, `text: ${JSON.stringify(text)}`)(await goldenText()),
        scan: 'none',
      });
      return (await transcriptPrep(['scan', '--workspace', w.ws, file])).json;
    };
    for (const text of [
      'Rückfrage bei Herrn Muller.',
      'Rückfrage bei Jurgen Muller.',
      'Rückfrage bei Frau Bei-spiel.',
      'Rückfrage bei Muster·mann.',
    ]) {
      expect(await scanOf(text), text).toMatchObject({ clean: false });
    }
    expect(await scanOf('Zählt zu zweit.')).toMatchObject({ clean: true });
    expect(await scanOf('Zählt zu zweit.', projectName('Muller Logistik'))).toMatchObject({
      clean: false,
      findings: [{ file: 'analyzr-workspace.json', code: 'name' }],
    });
  }, 60_000);

  it('checks the facts file’s name for contact data and excerpts (R7-UNCHECKED-ARGS)', async () => {
    for (const [name, code] of [
      ['2026-10-27-0171-1234567', 'contact-data'],
      ['2026-10-27-lager_at_beispiel.example', 'contact-data'],
      ['weicht-eine-zaehlung-vom-bestand-im-erp-ab', 'excerpt'],
    ] as const) {
      const w = await factsWorkspace({ transcripts: false });
      const file = await placeFacts(w.ws, name, { text: await goldenText() });
      const r = await runFacts(w.ws, file);
      expect(codes(r.out), name).toEqual([`(file name) ${code}`]);
      nothingWritten(w);
    }
  });
});
