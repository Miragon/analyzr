// Shared fixtures and helpers of the interview guide's tests (M6 S6 step 2) and of the facts
// check's (S6 step 4).
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

import { scanRecord } from '../src/transcript/scan.ts';

import { PACKAGE_ROOT, REPO_ROOT, tempDir } from './support.ts';
import {
  FIXTURE_ROLES_HMAC,
  FIXTURE_TRANSCRIPTS,
  GOLDEN_PREPS,
  PREPARED_GOLDENS,
} from './transcript-support.ts';

/** The synthetic open questions (test/fixtures/interview/README.md). */
export const INTERVIEW_FIXTURES = path.join(PACKAGE_ROOT, 'test/fixtures/interview');
export const QUESTIONS_DATE = '2026-10-27';
export const questionsFixture = (ext: 'json' | 'md' | 'csv'): string =>
  path.join(INTERVIEW_FIXTURES, `${QUESTIONS_DATE}.questions.${ext}`);
/** The agent's notes for the guide of the group `organisationseinheit-lager` from the JSON. */
export const NOTES_FIXTURE = path.join(
  INTERVIEW_FIXTURES,
  `${QUESTIONS_DATE}-organisationseinheit-lager.notes.yaml`,
);
/** The golden guides and their records. */
export const GUIDE_GOLDENS = path.join(INTERVIEW_FIXTURES, 'guides');

export const PROJECT = { key: 'nordwind-handel', name: 'Nordwind Handel GmbH' };

export const INTERVIEW_ENTRY = path.join(PACKAGE_ROOT, 'src/cli/analyzr-interview.ts');

/** A workspace with analyzr-workspace.json and the three questions fixtures in interviews/questions/. */
export async function interviewWorkspace(): Promise<{
  ws: string;
  questions: (ext: 'json' | 'md' | 'csv') => string;
  guides: string;
}> {
  const ws = path.join(await tempDir(), 'kunde');
  const folder = path.join(ws, 'interviews', 'questions');
  await mkdir(folder, { recursive: true });
  await writeFile(
    path.join(ws, 'analyzr-workspace.json'),
    `${JSON.stringify({ format: 'analyzr-workspace/1', project: PROJECT, analyzrUrl: 'http://127.0.0.1:7400', cli: 'plugin', systems: [] }, null, 2)}\n`,
  );
  for (const ext of ['json', 'md', 'csv'] as const) {
    await copyFile(questionsFixture(ext), path.join(folder, path.basename(questionsFixture(ext))));
  }
  return {
    ws,
    questions: (ext) => path.join(folder, path.basename(questionsFixture(ext))),
    guides: path.join(ws, 'interviews', 'guides'),
  };
}

const run = promisify(execFile);

/** Runs `script` (default: analyzr-interview from source) with Node; the exit code instead of a throw. */
export async function interview(
  args: readonly string[],
  options: { cwd?: string; script?: string; node?: readonly string[] } = {},
): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await run(
      process.execPath,
      [...(options.node ?? []), options.script ?? INTERVIEW_ENTRY, ...args],
      { cwd: options.cwd ?? PACKAGE_ROOT, env: { PATH: process.env['PATH'] ?? '' } },
    );
    return { code: 0, stdout, stderr };
  } catch (err) {
    const e = err as { code?: number; stdout?: string; stderr?: string };
    return { code: e.code ?? -1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}

/** The golden runs: name → the questions input and the `guide` options. */
export const GOLDEN_GUIDES: readonly {
  name: string;
  ext: 'json' | 'md' | 'csv';
  args: readonly string[];
  notes?: boolean;
}[] = [
  // the preferred input, one group, the agent's notes
  {
    name: `${QUESTIONS_DATE}-organisationseinheit-lager`,
    ext: 'json',
    args: ['--group', 'organisationseinheit-lager'],
    notes: true,
  },
  // the same group from the Markdown export
  {
    name: `${QUESTIONS_DATE}-organisationseinheit-lager-md`,
    ext: 'md',
    args: ['--group', 'organisationseinheit-lager'],
  },
  // two groups of the CSV (its contact cell joins owners and lanes)
  {
    name: `${QUESTIONS_DATE}-lager-csv`,
    ext: 'csv',
    args: ['--group', 'lager-kommissionierung', '--group', 'ohne-ansprechpartner'],
  },
  // two groups with the agents' questions, in the list's order across them, cut to five
  {
    name: `${QUESTIONS_DATE}-lager-agent`,
    ext: 'json',
    args: [
      '--group',
      'organisationseinheit-lager',
      '--group',
      'lanes-lagerleitung',
      '--include-agent',
      '--max',
      '5',
    ],
  },
];

// ------------------------------------------------------------------ S6 step 4: facts

/**
 * A workspace (analyzr-workspace.json) with the golden prepared transcripts below
 * `interviews/<sourceId>/` and a copy of the transcript fixtures' `transcripts/` (the role file
 * and the fixed key, for a real `transcript-prep.mjs scan`); `transcripts: false` leaves that
 * folder out.
 */
export async function factsWorkspace(options: { transcripts?: boolean } = {}): Promise<{
  ws: string;
  interviews: string;
  facts: string;
  guides: string;
}> {
  const ws = path.join(await tempDir(), 'kunde');
  const interviews = path.join(ws, 'interviews');
  await mkdir(interviews, { recursive: true });
  await writeFile(
    path.join(ws, 'analyzr-workspace.json'),
    `${JSON.stringify({ format: 'analyzr-workspace/1', project: PROJECT, analyzrUrl: 'http://127.0.0.1:7400', cli: 'plugin', systems: [] }, null, 2)}\n`,
  );
  for (const golden of GOLDEN_PREPS) {
    await cp(path.join(PREPARED_GOLDENS, golden.name), path.join(interviews, golden.name), {
      recursive: true,
    });
  }
  if (options.transcripts !== false) {
    await cp(FIXTURE_TRANSCRIPTS, path.join(ws, 'transcripts'), { recursive: true });
  }
  return {
    ws,
    interviews,
    facts: path.join(interviews, 'facts'),
    guides: path.join(interviews, 'guides'),
  };
}

/**
 * Writes the record of a clean scan of `files` (workspace-relative) as `scan` writes it, against
 * the fixtures' role file: with a facts file, the workspace file too (the project's name the
 * sheet writes; round 8).
 */
export async function writeScan(ws: string, files: readonly string[]): Promise<string> {
  const entries = [];
  const facts = files.some((f) => f.startsWith('interviews/facts/'));
  // (with facts, the scan reads the workspace file and the guide's records: round 8 and round 9)
  const guides = facts
    ? (await readdir(path.join(ws, 'interviews', 'guides')).catch(() => [] as string[]))
        .filter((n) => n.endsWith('.guide.json'))
        .sort()
        .map((n) => `interviews/guides/${n}`)
    : [];
  for (const file of facts ? [...files, 'analyzr-workspace.json', ...guides] : files) {
    const bytes = await readFile(path.join(ws, file));
    entries.push({ path: file, sha256: createHash('sha256').update(bytes).digest('hex') });
  }
  const { name, content } = scanRecord(entries, FIXTURE_ROLES_HMAC);
  const folder = path.join(ws, 'interviews', 'scans');
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, name), content);
  return path.join(folder, name);
}

/** The modules a D7 guard lets the interview checks import (built-ins, yaml, zod-free contracts). */
const D7_IMPORTS =
  /^(?:node:(?:crypto|fs|fs\/promises|path|util)|yaml|@analyzr\/contracts\/(?:personal-data|open-question-csv|open-question-labels|paths)|\.{1,2}\/.+\.ts)$/u;
/**
 * What none of them may hold: network, environment, clock, foreign code, a path naming
 * `transcripts` (as the drift test checks the bundle: its German texts may say `` `transcripts/` ``).
 */
const D7_FORBIDDEN =
  /\bfetch\(|WebSocket|EventSource|XMLHttpRequest|process\.env|getBuiltinModule|Date\.now|new Date\(\s*\)|performance\.now|child_process|\bimport\(|\brequire\(|["']transcripts["'/]/u;

/**
 * The one name of the folder a module of the checks may reach: the fence of `src/guards.ts`
 * (R57), shared by the scripts that skip a workspace's `transcripts/` in an export and refuse a
 * path below it; it opens nothing there. A bundle keeps the constant only when it uses the fence
 * (the drift test reads the bundles).
 */
const SHARED_FENCE = {
  file: path.join(PACKAGE_ROOT, 'src/guards.ts'),
  declaration: "export const TRANSCRIPTS_FOLDER = 'transcripts';",
};

/**
 * The D7 problems of the module graph from `entries` (relative imports, re-exports and the
 * contracts' zod-free subpaths, transitively; `import type` skipped): an import outside
 * {@link D7_IMPORTS} or code matching {@link D7_FORBIDDEN}. Comments are left out of the match
 * (they name `transcripts/` to say it is never opened), and so is {@link SHARED_FENCE}'s
 * declaration. `seen` collects the modules read.
 */
export async function d7Problems(
  entries: readonly string[],
  seen: Set<string> = new Set<string>(),
): Promise<string[]> {
  const problems: string[] = [];
  const visit = async (file: string): Promise<void> => {
    if (seen.has(file)) return;
    seen.add(file);
    const source = await readFile(file, 'utf8');
    const stripped = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    const code =
      file === SHARED_FENCE.file ? stripped.replace(SHARED_FENCE.declaration, '') : stripped;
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
      else if (spec.startsWith('@analyzr/contracts/')) {
        const sub = spec.slice('@analyzr/contracts/'.length);
        await visit(path.join(REPO_ROOT, 'packages/contracts/src', `${sub}.ts`));
      }
    }
  };
  for (const entry of entries) await visit(entry);
  return problems.length > 0 ? problems : seen.size === 0 ? ['nothing read'] : [];
}

/** The golden facts files and what `facts` writes from them (test/fixtures/interview/facts/). */
export const FACTS_GOLDENS = path.join(INTERVIEW_FIXTURES, 'facts');

/** The golden facts: the name (`<name>.facts.yaml`) and whether it names its guide. */
export const GOLDEN_FACTS: readonly { name: string; guide: boolean }[] = [
  // the conversation's facts, with the answers to the guide of organisationseinheit-lager
  { name: '2026-10-27-lagerleitung', guide: true },
  // the minutes' facts, no guide (so no answers CSV)
  { name: '2026-10-28-controlling', guide: false },
];

/** The golden guide the facts with answers name. */
export const FACTS_GUIDE = `${QUESTIONS_DATE}-organisationseinheit-lager`;

/**
 * Puts a facts file (default: the golden `name`'s text) into `interviews/facts/<name>.facts.yaml`
 * of `ws`, with the golden guide's record in interviews/guides/; `scan: 'record'` writes the record
 * of a clean scan of it ({@link writeScan}, no name check), `'none'` none. Returns its path.
 */
export async function placeFacts(
  ws: string,
  name: string,
  options: { text?: string; scan?: 'record' | 'none' } = {},
): Promise<string> {
  const folder = path.join(ws, 'interviews', 'facts');
  const guides = path.join(ws, 'interviews', 'guides');
  await mkdir(folder, { recursive: true });
  await mkdir(guides, { recursive: true });
  await copyFile(
    path.join(GUIDE_GOLDENS, `${FACTS_GUIDE}.guide.json`),
    path.join(guides, `${FACTS_GUIDE}.guide.json`),
  );
  const file = path.join(folder, `${name}.facts.yaml`);
  await writeFile(
    file,
    options.text ?? (await readFile(path.join(FACTS_GOLDENS, `${name}.facts.yaml`), 'utf8')),
  );
  if ((options.scan ?? 'record') === 'record') {
    await writeScan(ws, [`interviews/facts/${name}.facts.yaml`]);
  }
  return file;
}
