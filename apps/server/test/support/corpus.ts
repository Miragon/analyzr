/**
 * The eval corpus (`eval/corpus/<landscape>/models/**.bpmn`) as upload files,
 * plus the libraries' own view of a landscape (facts → rules), which the
 * server must reproduce after an import.
 */
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { extractFacts } from '@analyzr/bpmn-facts';
import { MAX_IMPORT_FILES, type ImportResult, type ProjectFacts } from '@analyzr/contracts';
import { runRules, type RuleResult } from '@analyzr/relations';

export const CORPUS_DIR = fileURLToPath(new URL('../../../../eval/corpus', import.meta.url));
export const CANDIDATES_REPORT = fileURLToPath(
  new URL('../../../../eval/reports/candidates.json', import.meta.url),
);

export interface CorpusFile {
  /** Path below `models/`, with `/` separators, e.g. `finanzen/mahnwesen.bpmn`. */
  path: string;
  /** Model key: the path without `.bpmn`. */
  key: string;
  bytes: Uint8Array;
}

/** Every model of a landscape of `root`, sorted by path. */
export async function corpusFiles(landscape: string, root = CORPUS_DIR): Promise<CorpusFile[]> {
  const dir = path.join(root, landscape, 'models');
  const entries = (await readdir(dir, { recursive: true }))
    .map((e) => e.split(path.sep).join('/'))
    .filter((e) => e.endsWith('.bpmn'))
    .sort();
  return Promise.all(
    entries.map(async (p) => ({
      path: p,
      key: p.slice(0, -'.bpmn'.length),
      bytes: new Uint8Array(await readFile(path.join(dir, p))),
    })),
  );
}

/** multipart/form-data body of an import. */
export function importForm(files: readonly { path: string; bytes: Uint8Array }[]): FormData {
  const fd = new FormData();
  for (const f of files) fd.append('files', new Blob([f.bytes]), f.path);
  return fd;
}

/** Imports `files` in batches of at most {@link MAX_IMPORT_FILES}; returns every file's outcome. */
export async function importAll(
  request: (path: string, init?: RequestInit) => Promise<Response>,
  project: string,
  files: readonly CorpusFile[],
): Promise<ImportResult['files']> {
  const outcomes: ImportResult['files'] = [];
  for (let i = 0; i < files.length; i += MAX_IMPORT_FILES) {
    const res = await request(`/api/v1/projects/${project}/imports`, {
      method: 'POST',
      body: importForm(files.slice(i, i + MAX_IMPORT_FILES)),
    });
    if (res.status !== 200) throw new Error(`import: ${res.status} ${await res.text()}`);
    outcomes.push(...((await res.json()) as ImportResult).files);
  }
  return outcomes;
}

/** The libraries' result for a set of files: extracted facts and the rule tier. */
export async function libraryView(
  files: readonly CorpusFile[],
): Promise<{ projectFacts: ProjectFacts; rules: RuleResult; factCount: number }> {
  const models: ProjectFacts['models'] = [];
  for (const f of files) {
    const r = await extractFacts(f.bytes, { modelKey: f.key });
    models.push({
      modelKey: f.key,
      factsVersion: r.factsVersion,
      processes: r.processes,
      facts: r.facts,
      messageFlows: r.messageFlows,
      emptyBoxes: r.emptyBoxes,
    });
  }
  const projectFacts = { models };
  return {
    projectFacts,
    rules: runRules(projectFacts),
    factCount: models.reduce((n, m) => n + m.facts.length, 0),
  };
}

/** What an import of a landscape must give: model, process, fact and rule counts and the computed findings. */
export interface ExpectedImport {
  counts: {
    models: number;
    processes: number;
    facts: number;
    rules: { accepted: number; proposed: number };
  };
  findings: { kind: string; computed: string[] }[];
}

/**
 * The parts of `eval/reports/candidates.json` the server is compared with. A
 * holdout landscape shows only its gate status and headline ranges there
 * (eval/README.md, holdout hygiene).
 */
export interface CandidatesReport {
  landscapes: Array<
    { name: string } & (({ split: 'dev' } & ExpectedImport) | { split: 'holdout' })
  >;
}

export async function candidatesReport(): Promise<CandidatesReport> {
  return JSON.parse(await readFile(CANDIDATES_REPORT, 'utf8')) as CandidatesReport;
}

const FINDING_KINDS = [
  'unresolved-call',
  'dynamic-call',
  'duplicate-process-id',
  'dangling-throw',
  'unmatched-catch',
] as const;

/**
 * What importing `landscape` must give: eval:candidates' counts and computed
 * findings from `candidates.json` for a dev landscape; for the holdout, which
 * the report shows without them, the same numbers from the libraries, as
 * eval:candidates computes them (facts → rules over the corpus models).
 */
export async function expectedImport(
  report: CandidatesReport,
  landscape: string,
  view?: Awaited<ReturnType<typeof libraryView>>,
): Promise<ExpectedImport> {
  const entry = report.landscapes.find((l) => l.name === landscape);
  if (!entry) throw new Error(`${landscape} missing in eval/reports/candidates.json`);
  if (entry.split === 'dev') return entry;
  const files = await corpusFiles(landscape);
  const { projectFacts, rules, factCount } = view ?? (await libraryView(files));
  const accepted = rules.relations.filter((r) => r.status === 'accepted').length;
  return {
    counts: {
      models: files.length,
      processes: projectFacts.models.reduce((n, m) => n + m.processes.length, 0),
      facts: factCount,
      rules: { accepted, proposed: rules.relations.length - accepted },
    },
    // In the report's form: one entry per ref, duplicate ids as one space-joined group.
    findings: FINDING_KINDS.map((kind) => {
      const of = rules.findings.filter((f) => f.kind === kind);
      const computed =
        kind === 'duplicate-process-id'
          ? of.map((f) => f.refs.join(' '))
          : of.flatMap((f) => f.refs);
      return { kind, computed: computed.sort() };
    }),
  };
}
