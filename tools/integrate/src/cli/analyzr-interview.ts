// Entry of analyzr-interview (M6 S6 §2, step 4): the interview guide from analyzr's open questions
// and the check of what the agent made of the interview. `groups` lists a questions file's contact
// groups with their slugs; `guide` writes the guide of the groups named by slug, with its record,
// into the workspace's interviews/guides/; `facts` (plugin 0.1.7) checks the agent's facts file
// and writes the interviewee's sheet and the answers CSV. It reads only below the workspace's
// interviews/ (the questions file, the agent's notes and facts files, a guide's record, the
// prepared transcripts and the scan records), never anything below transcripts/; it needs no
// network, environment or clock. Bundled into the plugin as scripts/analyzr-interview.mjs since
// plugin 0.1.6; the tests also run it from source (node tools/integrate/src/cli/analyzr-interview.ts).
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, unlinkSync, type Stats } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { personalDataList, personalDataWarnings } from '@analyzr/contracts/personal-data';

import { characterMessage, closedText } from '../alphabet.ts';
import {
  checkoutOf,
  isInside,
  MAX_WORKSPACE_FILE_BYTES,
  PathGuardError,
  projectNameOf,
  resolvedPath,
  WORKSPACE_FILE,
} from '../guards.ts';
import { renderAnswersCsv, type SheetQuestion } from '../interview/answers-csv.ts';
import {
  citationsOf,
  MAX_FACTS_BYTES,
  readFacts,
  statementCount,
  textsOf,
  type FactsProblem,
} from '../interview/facts.ts';
import { guideRecord, readGuideRecord, renderGuide, type GuideInput } from '../interview/guide.ts';
import { QUESTION_FIELDS } from '../interview/guide-record.ts';
import { type CheckedText, ExcerptCheck, leakProblems, maskTokens } from '../interview/leaks.ts';
import {
  checkNotes,
  closedNotes,
  MAX_NOTES_BYTES,
  notesStreams,
  notesTexts,
  type GuideNotes,
  type NotesProblem,
} from '../interview/notes.ts';
import {
  countGroups,
  inputOf,
  leftOutCounts,
  QuestionsError,
  readQuestions,
  selectQuestions,
  type QuestionItem,
  type QuestionsFile,
  type QuestionsProblem,
} from '../interview/questions.ts';
import { renderSheet, sheetStreams } from '../interview/sheet.ts';
import {
  citationText,
  eachPreparedSource,
  INTERVIEWS,
  preparedSourceIds,
  scannedFor,
  scannedTogether,
  sha256Of,
} from '../interview/sources.ts';
import {
  assertWritableHere,
  inPinnedFolder,
  lexicalBelow,
  readPinnedFile,
  writeHere,
} from '../pinned.ts';
import { Refusal, unexpected } from '../transcript/refusal.ts';
import { ANALYZR_INTERVIEW_VERSION } from '../version.ts';
import { decodeUtf8 } from '../yaml.ts';

import { parse, printJson, run, UsageError } from './common.ts';

const USAGE = `Usage:
  node analyzr-interview.mjs groups <questions file> --workspace <dir> [--include-agent]
  node analyzr-interview.mjs guide <questions file> --workspace <dir> --group <slug>...
      [--date <YYYY-MM-DD>] [--max <n>] [--include-agent] [--notes <notes.yaml>]
      [--out <guide.md>] [--replace]
  node analyzr-interview.mjs facts <facts file> --workspace <dir> [--replace]

<questions file> lies below <dir>/interviews/questions/ (the folder of the workspace with
analyzr-workspace.json): the CLI's "analyzr questions list -p <project> --state open
--group ask --group agent --format json -o <file>" (.json, preferred), else the web's
Markdown export (.md) or its CSV (.csv). Only the questions to clarify (group ask) are
asked; --include-agent adds the agents' questions on their proposals and what they found missing.

groups  prints the file's contact groups (the step owners, else the lanes, else „Ohne
        Ansprechpartner“) with their slug and the count of questions a guide would ask,
        and what no guide asks (informational, answered, technical: work for you in
        analyzr, agent, proposal). "scanNotes" true: the workspace holds prepared
        transcripts, so guide takes a notes file only after a clean scan.
guide   writes the German interview guide of the groups --group names by slug (repeat
        for several; never a label) into <guide.md> (default
        <dir>/interviews/guides/<date>-<slugs>.md), and its record <name>.guide.json:
        every question verbatim with its id (q-…), in the file's order, also across the
        groups (the warning group-cut names a group --max leaves empty). --date is the
        questions file's date (default: the YYYY-MM-DD its name starts with); --max keeps
        the first n questions; --notes adds the checked analyzr-guide-notes/1 file (in
        <dir>/interviews/guides/); beside prepared transcripts it needs a record of a
        clean "transcript-prep.mjs scan" of the notes file's current bytes and of
        analyzr-workspace.json (the project's name, which the scan of a notes file
        scans with it), and neither a note nor the project's name may hold a
        character outside the closed alphabet, contact data, a mask token or eight
        words of a prepared transcript; an existing guide is replaced
        only with --replace. Exit 1 with "errors" when the notes do not pass: nothing
        is written.
facts   checks your facts file <dir>/interviews/facts/<name>.facts.yaml
        (analyzr-interview-facts/1) and writes the interviewee's sheet
        interviews/sheets/<name>.md („Zusammenfassung zum Gegenlesen“, roles only, no
        citation) and, when it names its guide, the answers as an answer sheet
        interviews/answers/<name>.csv for „Antworten aus CSV übernehmen …“ and
        "analyzr questions answer --from" (both never overwritten without --replace).
        It needs a record of a clean "transcript-prep.mjs scan" of the file's current
        bytes and of analyzr-workspace.json (the project's name on the sheet, which the
        scan of a facts file scans and facts checks as one of its texts); every citation src:<sourceId>#T<n> names a segment, not omitted, of a
        prepared transcript interviews/<sourceId>/; sources lists exactly the sources
        cited; every answer id is a question of the guide's record; no text holds
        contact data, a mask token or eight words of a prepared transcript. It prints
        the files written (relative to <dir>) with their sha256, and in "removed" an
        answer sheet of an earlier run that --replace removed because the facts no
        longer hold answers. Exit 1 with "errors" (a field path and a code each, never
        a value): nothing is written.

Exit 0, 1 when the work fails, 2 on a usage error.
analyzr-integrate analyzr-interview ${ANALYZR_INTERVIEW_VERSION}
`;

/** Largest questions file read (bytes). */
const MAX_QUESTIONS_BYTES = 20 * 1024 * 1024;

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

const wantsHelp = (argv: readonly string[]): boolean =>
  argv.includes('--help') || argv.includes('-h');

const posix = (p: string): string => p.split(path.sep).join('/');

interface Workspace {
  dir: string;
  project: { key: string; name: string };
}

/** The workspace: a folder with analyzr-workspace.json naming the project, outside any checkout. */
async function openWorkspace(dir: string | undefined): Promise<Workspace> {
  if (dir === undefined || dir === '') throw new UsageError('--workspace is required');
  const resolved = resolvedPath(dir);
  const checkout = checkoutOf(resolved);
  if (checkout !== null) {
    throw new PathGuardError(
      `--workspace ${dir} lies inside the analyzr checkout ${checkout}: customer data stays outside it, in a workspace per customer`,
    );
  }
  const file = path.join(resolved, WORKSPACE_FILE);
  if (!existsSync(file)) {
    throw new PathGuardError(
      `--workspace ${dir} holds no ${WORKSPACE_FILE}: open the workspace first`,
    );
  }
  let value: unknown;
  try {
    value = JSON.parse(await readFile(file, 'utf8'));
  } catch {
    throw new Error(`${WORKSPACE_FILE} is not valid JSON`);
  }
  const project = (value as { project?: { key?: unknown; name?: unknown } } | null)?.project;
  if (typeof project?.key !== 'string' || typeof project.name !== 'string') {
    throw new Error(`${WORKSPACE_FILE} names no project {key, name}`);
  }
  return { dir: resolved, project: { key: project.key, name: project.name } };
}

/**
 * The workspace's folder `interviews/<name>`: refused when it, or `interviews`, is a symbolic
 * link or no folder (so no link leads the script into transcripts/ or out of the workspace).
 */
function interviewsFolder(ws: Workspace, name: 'questions' | 'guides'): string {
  const folder = path.join(ws.dir, 'interviews', name);
  for (const dir of [path.join(ws.dir, 'interviews'), folder]) {
    const stat = lstatSync(dir, { throwIfNoEntry: false });
    if (stat !== undefined && !stat.isDirectory()) {
      throw new PathGuardError(
        `${posix(path.relative(ws.dir, dir))}/ of the workspace is a symbolic link or no folder: make it a folder of its own`,
      );
    }
  }
  return folder;
}

/**
 * Refuses a file to read that is no regular file of its own (a symbolic or hard link, a folder)
 * or lies outside `folder` (resolved); returns its resolved path and its size.
 */
function ownFile(
  file: string,
  option: string,
  folder: string,
  what: string,
): { resolved: string; stat: Stats } {
  const resolved = resolvedPath(file);
  if (!isInside(resolved, folder) || resolved === folder) {
    throw new PathGuardError(`${option} ${file} is refused: ${what}`);
  }
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (stat === undefined) throw new Error(`${file} does not exist`);
  if (!stat.isFile() || stat.nlink > 1) {
    throw new PathGuardError(
      `${option} ${file} is refused: a symbolic link, a hard link or no regular file`,
    );
  }
  return { resolved, stat };
}

/**
 * The bytes of a file {@link ownFile} let through, read by the pinned walk (`pinned.ts`): with the
 * read lock on, this script runs outside Claude Code's sandbox, so a folder or file swapped for a
 * link since the check must not lead it elsewhere (plugin 0.1.13).
 */
async function readOwnFile(
  ws: Workspace,
  resolved: string,
  max: number,
  what: string,
): Promise<{ bytes: Uint8Array }> {
  const segments = path.relative(ws.dir, resolved).split(path.sep);
  return readPinnedFile(ws.dir, segments.slice(0, -1), segments.at(-1) ?? '', max, what);
}

interface Loaded {
  file: QuestionsFile;
  path: string;
  bytes: Uint8Array;
}

async function loadQuestions(input: string, ws: Workspace): Promise<Loaded> {
  const { resolved, stat } = ownFile(
    input,
    '<questions file>',
    interviewsFolder(ws, 'questions'),
    `the questions file lies in the workspace's interviews/questions/ (copy it there first)`,
  );
  const kind = inputOf(resolved);
  if (kind === null) throw new UsageError('<questions file> ends in .json, .md or .csv');
  // (the size before the read: a huge file is never loaded)
  if (stat.size > MAX_QUESTIONS_BYTES) {
    throw new Error(
      `${input}: ${stat.size} bytes; a questions file holds at most ${MAX_QUESTIONS_BYTES}`,
    );
  }
  const { bytes } = await readOwnFile(ws, resolved, MAX_QUESTIONS_BYTES, input);
  const text = decodeUtf8(bytes);
  if (text === null) throw new Error(`${input} is not UTF-8: save it as UTF-8`);
  return { file: readQuestions(kind, text), path: resolved, bytes };
}

/** The fields of a question the guide prints that the shared check finds personal data in. */
function personalDataOf(items: readonly QuestionItem[]): QuestionsProblem[] {
  const out: QuestionsProblem[] = [];
  items.forEach((q, i) => {
    const fields: [string, string | null][] = [
      ['text', q.text],
      ['detail', q.detail],
      ['subjectLabel', q.subjectLabel],
      ['context', q.context],
      ['label', q.label],
      ['latestNote', q.latestNote?.text ?? null],
    ];
    for (const [field, value] of fields) {
      const found = value === null ? null : personalDataList(personalDataWarnings(value));
      if (found !== null) {
        out.push({
          code: 'personal-data',
          message: `F${i + 1} (${q.id}): ${field} holds ${found}; the guide shows it as analyzr has it`,
        });
      }
    }
  });
  return out;
}

async function groupsCommand(argv: readonly string[]): Promise<void> {
  const { values, positionals } = parse(argv, {
    workspace: { type: 'string' },
    'include-agent': { type: 'boolean' },
  });
  if (positionals.length !== 1) throw new UsageError('groups expects one <questions file>');
  const ws = await openWorkspace(values.workspace);
  const loaded = await loadQuestions(positionals[0] ?? '', ws);
  const options = { includeAgent: values['include-agent'] === true };
  const groups = countGroups(loaded.file, options);
  const prepared = await preparedSourceIds(ws.dir);
  printJson({
    input: loaded.file.input,
    questionsFile: posix(path.relative(ws.dir, loaded.path)),
    questions: groups.reduce((n, g) => n + g.count, 0),
    groups: groups.map((g) => ({ slug: g.slug, label: g.label, count: g.count })),
    leftOut: leftOutCounts(loaded.file, options),
    // (what `guide --notes` asks for beside prepared transcripts, said before the agent needs it)
    scanNotes: prepared.length > 0,
    warnings: loaded.file.warnings,
  });
}

/** The date: `--date`, else the `YYYY-MM-DD` the file name starts with. */
function dateOf(given: string | undefined, file: string): string {
  const date = given ?? /^(\d{4}-\d{2}-\d{2})/.exec(path.basename(file))?.[1];
  if (date === undefined) {
    throw new UsageError(
      '--date <YYYY-MM-DD> is required: the questions file name starts with no date',
    );
  }
  const m = DATE.exec(date);
  const [year, month, day] = [Number(m?.[1]), Number(m?.[2]), Number(m?.[3])];
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0;
  if (m === null || day < 1 || day > days) {
    throw new UsageError(`--date ${JSON.stringify(date)} is no date YYYY-MM-DD`);
  }
  return date;
}

async function guideCommand(argv: readonly string[]): Promise<void> {
  const { values, positionals } = parse(argv, {
    workspace: { type: 'string' },
    group: { type: 'string', multiple: true },
    date: { type: 'string' },
    max: { type: 'string' },
    'include-agent': { type: 'boolean' },
    notes: { type: 'string' },
    out: { type: 'string' },
    replace: { type: 'boolean' },
  });
  if (positionals.length !== 1) throw new UsageError('guide expects one <questions file>');
  const slugs = values.group ?? [];
  if (slugs.length === 0) {
    throw new UsageError(
      '--group <slug> is required (the slugs analyzr-interview.mjs groups prints)',
    );
  }
  for (const s of slugs) {
    if (!SLUG.test(s)) {
      throw new UsageError(
        `--group takes a slug as analyzr-interview.mjs groups prints it (a-z, 0-9 and -), never a label`,
      );
    }
  }
  let max: number | null = null;
  if (values.max !== undefined) {
    if (!/^[1-9]\d{0,3}$/.test(values.max)) throw new UsageError('--max is a count from 1 to 9999');
    max = Number(values.max);
  }
  const ws = await openWorkspace(values.workspace);
  const input = positionals[0] ?? '';
  const date = dateOf(values.date, input);
  const loaded = await loadQuestions(input, ws);
  const includeAgent = values['include-agent'] === true;
  const selected = selectQuestions(loaded.file, [...new Set(slugs)], { includeAgent });
  if (selected.items.length === 0) {
    throw new QuestionsError('nothing-to-ask', 'these groups hold no question to clarify');
  }
  const items = max === null ? selected.items : selected.items.slice(0, max);
  // the groups the guide asks (--max may leave one without a question)
  const groups = selected.groups.filter((g) => items.some((q) => q.groupLabel === g.key));
  const warnings: (QuestionsProblem | NotesProblem)[] = [...loaded.file.warnings];
  for (const g of selected.groups.filter((x) => !groups.includes(x))) {
    warnings.push(
      selected.items.some((q) => q.groupLabel === g.key)
        ? {
            code: 'group-cut',
            message: `--max ${max} leaves the group ${g.slug} without a question: its questions come later in the file's order`,
          }
        : { code: 'group-empty', message: `the group ${g.slug} holds no question to clarify` },
    );
  }

  const guides = interviewsFolder(ws, 'guides');
  const given =
    values.out === undefined
      ? path.join(
          guides,
          `${date}-${groups
            .map((g) => g.slug)
            .join('-')
            .slice(0, 120)
            .replace(/-+$/, '')}.md`,
        )
      : path.resolve(values.out);
  // a link named as --out is refused before it is followed
  const link = lstatSync(given, { throwIfNoEntry: false });
  const out = resolvedPath(given);
  if (
    link?.isSymbolicLink() === true ||
    !/\.md$/.test(out) ||
    /\.guide\.md$|\.notes\.md$/.test(out) ||
    path.dirname(out) !== resolvedPath(guides) ||
    checkoutOf(out) !== null
  ) {
    throw new PathGuardError(
      `--out ${out} is refused: it names a new <name>.md in the workspace's interviews/guides/`,
    );
  }
  const record = out.replace(/\.md$/, '.guide.json');

  let notes: GuideNotes | null = null;
  let notesFile: string | null = null;
  if (values.notes !== undefined) {
    if (!values.notes.endsWith('.notes.yaml')) {
      throw new UsageError(
        "--notes names a <name>.notes.yaml in the workspace's interviews/guides/",
      );
    }
    const { resolved, stat } = ownFile(
      values.notes,
      '--notes',
      guides,
      `the notes file lies in the workspace's interviews/guides/`,
    );
    const failed = (problem: NotesProblem): void => {
      printJson({ written: false, errors: [problem], warnings });
      process.exitCode = 1;
    };
    // (the size before the read, and strictly UTF-8)
    if (stat.size > MAX_NOTES_BYTES) {
      failed({
        path: '',
        code: 'notes-too-large',
        message: `${stat.size} bytes; a notes file holds at most ${MAX_NOTES_BYTES}`,
      });
      return;
    }
    const { bytes } = await readOwnFile(ws, resolved, MAX_NOTES_BYTES, values.notes);
    const text = decodeUtf8(bytes);
    if (text === null) {
      failed({ path: '', code: 'notes-encoding', message: 'not UTF-8: save the notes as UTF-8' });
      return;
    }
    // every chosen question (notes for one --max cuts off are left unused)
    const checked = checkNotes(text, new Set(selected.items.map((q) => q.id)));
    warnings.push(...checked.warnings);
    if (checked.notes === null) {
      printJson({ written: false, errors: checked.errors, warnings });
      process.exitCode = 1;
      return;
    }
    notes = checked.notes;
    notesFile = posix(path.relative(ws.dir, resolved));
    // beside prepared transcripts (a guide after an interview) the notes leave the workspace with
    // the guide: read like the facts (round 10, R9-GUIDE-NOTES-UNCHECKED)
    if ((await preparedSourceIds(ws.dir)).length > 0) {
      const errors = await notesLeakProblems(ws, notesFile, bytes, notes);
      if (errors.problems.length > 0) {
        printJson({ written: false, errors: errors.problems, warnings });
        process.exitCode = 1;
        return;
      }
      notes = errors.notes;
    }
  }
  warnings.push(...personalDataOf(items));

  const guide: GuideInput = {
    project: ws.project,
    date,
    input: loaded.file.input,
    groups,
    items,
    total: selected.items.length,
    notes,
  };
  const markdown = renderGuide(guide);
  const json = guideRecord(guide, {
    questionsFile: posix(path.relative(ws.dir, loaded.path)),
    sha256: createHash('sha256').update(loaded.bytes).digest('hex'),
    guide: posix(path.relative(ws.dir, out)),
    notes: notesFile,
    max,
  });
  // through no link, also one swapped in meanwhile (this script leaves the sandbox: `pinned.ts`),
  // and without --replace never over a file that appeared meanwhile
  const targets = [out, record].map((target) => ({ target, name: path.basename(target) }));
  await inPinnedFolder(ws.dir, [INTERVIEWS, 'guides'], true, async () => {
    for (const { target, name } of targets) {
      const existing = lstatSync(name, { throwIfNoEntry: false });
      if (existing !== undefined && (!existing.isFile() || existing.nlink > 1)) {
        throw new PathGuardError(`${target} is a symbolic link, a hard link or no regular file`);
      }
      if (existing !== undefined && values.replace !== true) {
        throw new Error(
          `${target} exists (the consultant may have written into it): name another --out, or pass --replace`,
        );
      }
    }
    const mode = values.replace === true ? 'replace' : 'new';
    for (const [i, content] of [markdown, json].entries()) {
      const { target, name } = targets[i] as (typeof targets)[number];
      await writeHere(name, content, mode, target);
    }
  });
  printJson({
    written: true,
    guide: out,
    record,
    input: loaded.file.input,
    questions: items.length,
    of: selected.items.length,
    groups: groups.map((g) => ({ slug: g.slug, label: g.label })),
    ids: items.map((q) => q.id),
    notes: notesFile,
    errors: [],
    warnings,
  });
}

/**
 * The checks of a guide's notes beside prepared transcripts (round 10 of the review of step 4,
 * R9-GUIDE-NOTES-UNCHECKED), as `facts` checks its texts: one record of a clean scan of the notes
 * file's current bytes and of `analyzr-workspace.json` first (the project's name the guide writes,
 * which the scan of a notes file scans with it; `not-scanned`: nothing else is checked), then
 * every text and the project's name in the closed alphabet (`notes-character`), then contact
 * data, mask tokens and 8 words of any prepared transcript (`leaks.ts`; each text on its own and
 * what the guide writes in a row). Returns the problems, or the notes as the guide writes them.
 */
async function notesLeakProblems(
  ws: Workspace,
  rel: string,
  bytes: Uint8Array,
  notes: GuideNotes,
): Promise<{ problems: NotesProblem[]; notes: GuideNotes }> {
  const workspace = ws.dir;
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const workspaceFile = await readPinnedFile(
    workspace,
    [],
    WORKSPACE_FILE,
    MAX_WORKSPACE_FILE_BYTES,
    WORKSPACE_FILE,
  );
  const scanned = await scannedTogether(workspace, [
    { path: rel, sha256 },
    { path: WORKSPACE_FILE, sha256: workspaceFile.sha256 },
  ]);
  if (!scanned || projectNameOf(workspaceFile.bytes) !== ws.project.name) {
    return {
      problems: [
        {
          path: '',
          code: 'not-scanned',
          message: `the guide writes the notes and the project's name, and the workspace holds prepared transcripts: no record of a clean scan lists ${rel} and ${WORKSPACE_FILE} as they stand; run transcript-prep.mjs scan on the notes file (it scans the project's name with it; again after every change of either or of the role file)`,
        },
      ],
      notes,
    };
  }
  const project = closedText(ws.project.name.trim());
  const closed = closedNotes(notes);
  const outside: NotesProblem[] =
    project.text === null
      ? [
          {
            path: 'project.name',
            code: 'notes-character',
            message: characterMessage(project.outside),
          },
        ]
      : [];
  if (closed.notes === null || project.text === null) {
    return { problems: [...outside, ...closed.errors], notes };
  }
  const texts = [{ path: 'project.name', text: project.text }, ...notesTexts(closed.notes)];
  const streams = notesStreams(closed.notes);
  const none: ReadonlySet<string> = new Set();
  const excerpts = new ExcerptCheck(texts, () => none, streams);
  const tokenLists: { tokens: readonly string[] }[] = [];
  await eachPreparedSource(workspace, (source) => {
    excerpts.visit(source);
    tokenLists.push({ tokens: source.tokens });
  });
  return {
    problems: leakProblems(texts, maskTokens(tokenLists), excerpts, none, streams),
    notes: closed.notes,
  };
}

/** A facts file's name: directly in interviews/facts/, `<name>.facts.yaml`. */
const FACTS_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}\.facts\.yaml$/u;
/** The path the checks of `facts` give the facts file's name (round 8). */
const FILE_NAME_PATH = '(file name)';
/** Largest guide record read (bytes), as its questions file. */
const MAX_GUIDE_RECORD_BYTES = MAX_QUESTIONS_BYTES;
/** Most errors `facts` prints. */
const MAX_FACTS_ERRORS = 100;

/** The sources the facts cite: which segments exist and which are omitted, by source id. */
type Segments = ReadonlyMap<string, boolean>;

/**
 * The checks of `facts` against the workspace (the facts already read): the guide's record and
 * its question ids, the citations and `sources`, and the leaks over every prepared transcript.
 * Returns the errors and the guide's questions.
 */
async function checkAgainstWorkspace(
  ws: Workspace,
  facts: NonNullable<ReturnType<typeof readFacts>['facts']>,
  more: readonly CheckedText[] = [],
  scanned: { path: string; sha256: string } | null = null,
): Promise<{ errors: FactsProblem[]; questions: SheetQuestion[] }> {
  const errors: FactsProblem[] = [];
  let questions: SheetQuestion[] = [];
  /** The strings of the guide's record the sheets write (round 9, GUIDE-RECORD-UNCHECKED). */
  const guideTexts: CheckedText[] = [];
  if (facts.guide !== null) {
    const name = `${facts.guide}.guide.json`;
    let text: string | null = null;
    let sha256 = '';
    try {
      const read = await readPinnedFile(
        ws.dir,
        [INTERVIEWS, 'guides'],
        name,
        MAX_GUIDE_RECORD_BYTES,
        `${INTERVIEWS}/guides/<guide>.guide.json`,
      );
      // (a record not in UTF-8 is no record: guide-invalid)
      text = decodeUtf8(read.bytes) ?? '';
      sha256 = read.sha256;
    } catch (err) {
      if (!(err instanceof Refusal && err.code === 'not-found')) throw err;
      errors.push({
        path: 'guide',
        code: 'guide-not-found',
        message:
          'interviews/guides/<guide>.guide.json does not exist: name the record analyzr-interview.mjs guide wrote, without .guide.json',
      });
    }
    const record = text === null ? null : readGuideRecord(text);
    if (text !== null && record === null) {
      errors.push({
        path: 'guide',
        code: 'guide-invalid',
        message:
          'interviews/guides/<guide>.guide.json is no record analyzr-interview.mjs guide wrote',
      });
    } else if (record !== null && record.project.key !== ws.project.key) {
      errors.push({
        path: 'guide',
        code: 'guide-other-project',
        message: "the guide's record is of another project than the workspace's",
      });
    } else if (record !== null) {
      // the record's strings the sheets write, of the questions the facts answer: scanned with the
      // facts file in one run (its record lists both), written in the closed alphabet with the
      // arrow analyzr writes, and checked like the agent's texts below
      const relRecord = `${INTERVIEWS}/guides/${name}`;
      if (
        scanned !== null &&
        !(await scannedTogether(ws.dir, [scanned, { path: relRecord, sha256 }]))
      ) {
        errors.push({
          path: 'guide',
          code: 'not-scanned',
          message: `the sheets write the questions of ${relRecord} that the facts answer, and no record of a clean scan lists it with the facts file's current bytes: run transcript-prep.mjs scan on the facts file again (it scans the guide's record with it)`,
        });
      }
      const answeredIds = new Set(facts.answers.map((a) => a.id));
      questions = record.questions.map((q) => {
        if (!answeredIds.has(q.id)) return q;
        const closed = { ...q };
        for (const field of QUESTION_FIELDS) {
          const raw = q[field];
          if (raw === null) continue;
          const at = `guide.questions[${q.id}].${field}`;
          const parts = raw.split('→').map((part) => closedText(part, true));
          const outside = parts.find((part) => part.text === null)?.outside;
          if (outside !== undefined) {
            errors.push({ path: at, code: 'character', message: characterMessage(outside, true) });
            continue;
          }
          const written = parts.map((part) => part.text ?? '').join('→');
          closed[field] = written;
          guideTexts.push({ path: at, text: written.replace(/→/gu, ' ') });
        }
        return closed;
      });
      const asked = new Set(questions.map((q) => q.id));
      for (const a of facts.answers) {
        if (!asked.has(a.id)) {
          errors.push({
            path: `${a.path}.id`,
            code: 'unknown-question',
            message: `${a.id} is no question of the guide's record: answer only the questions it asked`,
          });
        }
      }
    }
  }

  const citations = citationsOf(facts);
  const wanted = new Set([...facts.sources, ...citations.map((c) => c.citation.sourceId)]);
  const texts = [...textsOf(facts), ...more, ...guideTexts];
  // (an excerpt that stands in a cited source names its segment there: P3b); each text on its
  // own and the sheet's lists as the interviewee reads them (SHEET-JOIN)
  const streams = sheetStreams(facts);
  const excerpts = new ExcerptCheck(texts, () => wanted, streams);
  const tokenLists: { tokens: readonly string[] }[] = [];
  const cited = new Map<string, Segments>();
  // every prepared transcript, one at a time, the cited ones first: an excerpt of an uncited
  // one is refused too
  await eachPreparedSource(
    ws.dir,
    (source) => {
      excerpts.visit(source);
      tokenLists.push({ tokens: source.tokens });
      if (wanted.has(source.sourceId)) {
        cited.set(
          source.sourceId,
          new Map([...source.segments.values()].map((s) => [s.id, s.omitted])),
        );
      }
    },
    wanted,
  );
  const unlisted = new Set<string>();
  for (const { path, citation } of citations) {
    const shown = citationText(citation);
    const segments = cited.get(citation.sourceId);
    if (segments === undefined) {
      errors.push({
        path,
        code: 'unknown-source',
        message: `${shown}: interviews/${citation.sourceId}/ holds no prepared transcript`,
      });
    } else if (!segments.has(citation.segment)) {
      errors.push({
        path,
        code: 'unknown-segment',
        message: `${shown}: the prepared transcript has the segments T1 to T${segments.size}`,
      });
    } else if (segments.get(citation.segment) === true) {
      errors.push({
        path,
        code: 'omitted-segment',
        message: `${shown}: the segment is left out (omit: in the role file); cite only what was kept`,
      });
    }
    if (!facts.sources.includes(citation.sourceId) && !unlisted.has(citation.sourceId)) {
      unlisted.add(citation.sourceId);
      errors.push({
        path,
        code: 'unlisted-source',
        message: `${shown}: sources does not list ${citation.sourceId}; list every source cited`,
      });
    }
  }
  facts.sources.forEach((id, i) => {
    if (!cited.has(id)) {
      errors.push({
        path: `sources[${i}]`,
        code: 'unknown-source',
        message: `interviews/${id}/ holds no prepared transcript`,
      });
    } else if (!citations.some((c) => c.citation.sourceId === id)) {
      errors.push({
        path: `sources[${i}]`,
        code: 'uncited-source',
        message: `nothing cites ${id}: list only the sources the statements and answers cite`,
      });
    }
  });
  // (an excerpt names its segment only for a source the file cites)
  errors.push(...leakProblems(texts, maskTokens(tokenLists), excerpts, wanted, streams));
  return { errors, questions };
}

async function factsCommand(argv: readonly string[]): Promise<void> {
  const { values, positionals } = parse(argv, {
    workspace: { type: 'string' },
    replace: { type: 'boolean' },
  });
  if (positionals.length !== 1) throw new UsageError('facts expects one <facts file>');
  const ws = await openWorkspace(values.workspace);
  const failed = (errors: readonly FactsProblem[]): void => {
    const shown = errors.slice(0, MAX_FACTS_ERRORS);
    if (errors.length > MAX_FACTS_ERRORS) {
      shown.push({
        path: '',
        code: 'too-many-problems',
        message: `${errors.length - MAX_FACTS_ERRORS} more errors`,
      });
    }
    printJson({ written: false, errors: shown, warnings: [] });
    process.exitCode = 1;
  };
  try {
    // directly in interviews/facts/, by its own path (no link on the way)
    const segments = lexicalBelow(ws.dir, path.resolve(positionals[0] ?? ''));
    const name = segments?.[2] ?? '';
    if (
      segments?.length !== 3 ||
      segments[0] !== INTERVIEWS ||
      segments[1] !== 'facts' ||
      !FACTS_FILE.test(name)
    ) {
      failed([
        {
          path: '',
          code: 'facts-outside',
          message:
            "the facts file lies directly in the workspace's interviews/facts/, named <name>.facts.yaml (ASCII letters a-z and A-Z, digits, ., _ and -: no umlaut, no space, e.g. 2026-10-27-geschaeftsfuehrung.facts.yaml), by its own path",
        },
      ]);
      return;
    }
    const rel = `${INTERVIEWS}/facts/${name}`;
    const read = await readPinnedFile(ws.dir, [INTERVIEWS, 'facts'], name, MAX_FACTS_BYTES, rel);
    // the scan's record for these bytes first: nothing of an unscanned file is checked
    if (!(await scannedFor(ws.dir, rel, read.sha256))) {
      failed([
        {
          path: '',
          code: 'not-scanned',
          message: `${rel} has no record of a clean scan of its current bytes: run transcript-prep.mjs scan on it (again after every change of it, and after every change of the role file, which deletes the earlier records)`,
        },
      ]);
      return;
    }
    // the project's name the sheet writes, from the workspace file's bytes the scan's record
    // lists (the scan of a facts file scans it: round 8, R7-PROJECT-NAME)
    const workspaceFile = await readPinnedFile(
      ws.dir,
      [],
      WORKSPACE_FILE,
      MAX_WORKSPACE_FILE_BYTES,
      WORKSPACE_FILE,
    );
    const projectName = projectNameOf(workspaceFile.bytes);
    if (projectName === null || !(await scannedFor(ws.dir, WORKSPACE_FILE, workspaceFile.sha256))) {
      failed([
        {
          path: 'project.name',
          code: 'not-scanned',
          message: `the project's name in ${WORKSPACE_FILE} stands on the sheet, and no record of a clean scan lists that file's current bytes: run transcript-prep.mjs scan on the facts file again (it scans the project's name with it)`,
        },
      ]);
      return;
    }
    const text = decodeUtf8(read.bytes);
    if (text === null) {
      failed([{ path: '', code: 'facts-encoding', message: 'not UTF-8: save the facts as UTF-8' }]);
      return;
    }
    const { facts, errors } = readFacts(text);
    // the project's name as a checked text of the sheet (the closed alphabet, the leak checks)
    const project = closedText(projectName.trim());
    if (project.text === null) {
      errors.push({
        path: 'project.name',
        code: 'character',
        message: characterMessage(project.outside),
      });
    }
    if (facts === null || project.text === null) {
      failed(errors);
      return;
    }
    // and the file's name, which the sheet and the answer sheet carry: its words with `-` and `_`
    // as spaces (the scan checked it for names; round 8, R7-UNCHECKED-ARGS)
    const base = name.slice(0, -'.facts.yaml'.length);
    const checked = await checkAgainstWorkspace(
      ws,
      facts,
      [
        { path: 'project.name', text: project.text },
        { path: FILE_NAME_PATH, text: base.replace(/[-_]+/gu, ' ') },
      ],
      { path: rel, sha256: read.sha256 },
    );
    if (checked.errors.length > 0) {
      failed(checked.errors);
      return;
    }

    const answered = new Map(facts.answers.map((a) => [a.id, a.text]));
    const rows = checked.questions.flatMap((question) => {
      const answer = answered.get(question.id);
      return answer === undefined ? [] : [{ question, answer }];
    });
    const sheet = renderSheet(facts, { name: project.text }, checked.questions);
    const files: { folder: string; file: string; content: string }[] = [
      { folder: 'sheets', file: `${base}.md`, content: sheet },
    ];
    if (rows.length > 0) {
      files.push({ folder: 'answers', file: `${base}.csv`, content: renderAnswersCsv(rows) });
    }
    const mode = values.replace === true ? 'replace' : 'new';
    // every target checked before the first is written
    for (const f of files) {
      const what = `${INTERVIEWS}/${f.folder}/${f.file}`;
      await inPinnedFolder(ws.dir, [INTERVIEWS, f.folder], false, () => {
        assertWritableHere(f.file, what);
        if (mode === 'new' && lstatSync(f.file, { throwIfNoEntry: false }) !== undefined) {
          throw new Refusal(
            'exists',
            `${what} exists (the consultant may have written into it): pass --replace to write it again`,
          );
        }
      });
    }
    // an answer sheet of an earlier run whose answers these facts no longer hold goes, so no
    // withdrawn answer stays where the consultant imports from (only with --replace)
    const stale = rows.length === 0 ? `${base}.csv` : null;
    const staleWhat = `${INTERVIEWS}/answers/${stale ?? ''}`;
    const staleFound =
      stale !== null &&
      (await inPinnedFolder(ws.dir, [INTERVIEWS, 'answers'], false, () => {
        if (lstatSync(stale, { throwIfNoEntry: false }) === undefined) return false;
        assertWritableHere(stale, staleWhat);
        if (mode === 'new') {
          throw new Refusal(
            'exists',
            `${staleWhat} exists from an earlier run, with answers these facts no longer hold: pass --replace to write the summary again and remove it`,
          );
        }
        return true;
      })) === true;
    for (const f of files) {
      const what = `${INTERVIEWS}/${f.folder}/${f.file}`;
      await inPinnedFolder(ws.dir, [INTERVIEWS, f.folder], true, () =>
        writeHere(f.file, f.content, mode, what),
      );
    }
    const removed: string[] = [];
    if (stale !== null && staleFound) {
      await inPinnedFolder(ws.dir, [INTERVIEWS, 'answers'], false, () => {
        assertWritableHere(stale, staleWhat);
        unlinkSync(stale);
      });
      removed.push(staleWhat);
    }
    const written = (folder: string) => {
      const f = files.find((x) => x.folder === folder);
      return f === undefined
        ? null
        : { path: `${INTERVIEWS}/${f.folder}/${f.file}`, sha256: sha256Of(f.content) };
    };
    printJson({
      written: true,
      facts: rel,
      sha256: read.sha256,
      sources: facts.sources,
      processes: facts.processes.length,
      statements: statementCount(facts),
      contradictions: facts.processes.reduce((n, p) => n + p.contradictions.length, 0),
      answers: rows.length,
      sheet: written('sheets'),
      answersCsv: rows.length === 0 ? null : { ...written('answers'), rows: rows.length },
      removed,
      errors: [],
      warnings: [],
    });
  } catch (err) {
    if (err instanceof Refusal) {
      failed([{ path: '', code: err.code, message: err.message, ...err.details }]);
      return;
    }
    // never an error's message: it may quote a file
    failed([{ path: '', code: 'failed', message: unexpected(err).message }]);
  }
}

run('analyzr-interview', USAGE, async () => {
  const [command, ...rest] = process.argv.slice(2);
  if (command === '--help' || command === '-h' || (command !== undefined && wantsHelp(rest))) {
    process.stdout.write(USAGE);
    return;
  }
  switch (command) {
    case 'groups':
      return groupsCommand(rest);
    case 'guide':
      return guideCommand(rest);
    case 'facts':
      return factsCommand(rest);
    default:
      throw new UsageError(
        command === undefined ? 'a command is required' : `unknown command ${command}`,
      );
  }
});
