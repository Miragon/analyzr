// eval:live (CONCEPT §7): records a live run from what its project stored and
// judges it with the live gate.
//
//   pnpm eval:live --project <key> [--landscape <name>] [--url <url>] [--token <token>]
//                  [--agent <name>] [--out <dir>] [--corpus <dir>] [--gaps <dir>] [--no-write] [--json]
//
// A live run is one agent (Claude Desktop, Claude Code, …) working a fresh
// project seeded from eval/corpus (`analyzr seed <landscape> --project <key>
// --issue-tokens --token-name <run>`). eval:live reads the project's done
// analyses and their stored submissions over REST (live-recordings.ts),
// writes them as analyzr-recording/1 lines to
// <out>/<procedure>@<version>/<agent>/<llmModel>/<landscape>.jsonl (each file
// afresh; the agent is the token name, the declared procedure and model come
// from the submissions), scores them with the eval:replay scorer and prints
// the live gates (live-gate.ts) the new files count in, as a run or as the
// baseline, counting the other recordings in <out>. It refuses analyses of
// models the landscape does not have (a wrong --landscape), and warns when the
// project was worked under more than one token (also with --agent, which files
// them as one run), when it gives more than one file (the gate counts each as
// a run) and when it replaces a file with other content. Relative paths
// resolve against INIT_CWD, the repository root for `pnpm eval:live`.
//
// Placement tasks (M4b) are recorded the same way, as placement lines with
// the chain revision (number and content hash) their claim showed, scored
// against eval/value-chains/<landscape> (placements-replay.ts) and judged by
// the placement live gate (placement-live-gate.ts). A run on an edited chain
// (a content hash other than the golden chain's) is refused: its numbers
// would mean nothing. A run on a gap landscape (eval/gaps, M6 §4.7) is recorded
// like any other; once agents report gaps, a run there or on its base also gets
// its gap score and the gap gate (gap-report.ts), which counts the recordings
// of both. Exit codes: 0 when every gate passes or is incomplete, 1 when a gate
// fails (never the gap gate while its thresholds are open) or on a runtime
// error (server unreachable, 401/404, invalid data, an edited chain), 2 on a
// usage error. The gates and the exit code are decided on the full scores; on a
// holdout landscape the console and --json show each run's headline ranges and
// each gate's status and runs only (holdout.ts), and no task counts.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { ProjectKey } from '@analyzr/contracts';
import { getProcedure } from '@analyzr/procedures';

import { CORPUS_DIR, GAPS_DIR } from './corpus.ts';
import { formatGapGate, type GapThresholds } from './gap-gate.ts';
import { gapReport, gapScoreLine } from './gap-report.ts';
import {
  isHoldout,
  liveGateHoldoutView,
  placementReplayHoldoutView,
  replayHoldoutView,
  viewOf,
} from './holdout.ts';
import type { GapScore } from './gap-score.ts';
import { runLandscape } from './landscape.ts';
import { formatLiveGate, liveGates, splitProcedure, type LiveGate } from './live-gate.ts';
import { DEFAULT_ANALYZR_URL, buildRecordings, fetchStoredAnalyses, isStoredPlacement } from './live-recordings.ts';
import {
  formatPlacementLiveGate,
  placementLiveGates,
  type PlacementLiveGate,
} from './placement-live-gate.ts';
import { VALUE_CHAINS_DIR, loadPlacementRun } from './placements-load.ts';
import { placementScoreLine } from './placements-replay-report.ts';
import {
  placementBaselines,
  scorePlacementRecording,
  type PlacementReplayScore,
} from './placements-replay.ts';
import {
  RECORDINGS_DIR,
  landscapeDir,
  loadRecordings,
  parseRecording,
  recordingKind,
  type RecordingFile,
} from './recordings.ts';
import { scoreLine } from './replay-report.ts';
import { scoreRecording, type ReplayScore } from './replay-score.ts';

export const USAGE = `usage: pnpm eval:live --project <key> [options]

Records the live run of a project (its done analyses and stored submissions,
relations and placement tasks) in eval/recordings and checks the live gates.

  --project <key>       project the run worked on (required)
  --landscape <name>    landscape of eval/corpus or eval/gaps the project was
                        seeded from (default: the project key, if it is one)
  --url <url>           analyzr server (env ANALYZR_URL, default ${DEFAULT_ANALYZR_URL})
  --token <token>       the run's agent token or the owner key analyzr_ok_… (env ANALYZR_TOKEN)
  --agent <name>        agent segment of the recording (default: the token name)
  --out <dir>           recordings directory (default: eval/recordings)
  --corpus <dir>        corpus directory (default: eval/corpus)
  --gaps <dir>          gap landscapes (default: eval/gaps)
  --value-chains <dir>  golden value chains (default: eval/value-chains)
  --no-write            score and check without writing
  --json                print JSON

Exit codes: 0 every gate passes or is incomplete, 1 a gate fails or a runtime
error (server unreachable, 401/404, invalid data), 2 a usage error.
`;

export interface LiveIo {
  stdout(text: string): void;
  stderr(text: string): void;
  env: Readonly<Record<string, string | undefined>>;
  /**
   * Base of relative paths: pnpm's INIT_CWD, which is the repository root for
   * `pnpm eval:live` wherever in the checkout it is started; not eval/tools.
   */
  cwd: string;
  fetch: typeof globalThis.fetch;
  /** The limits of the gap gate, for tests; `GAP_THRESHOLDS` without it. */
  gapThresholds?: GapThresholds;
}

export const processIo: LiveIo = {
  stdout: (t) => process.stdout.write(t),
  stderr: (t) => process.stderr.write(t),
  env: process.env,
  cwd: process.env['INIT_CWD'] ?? process.cwd(),
  fetch: (input, init) => globalThis.fetch(input, init),
};

/** A wrong call: exit code 2, with the usage text. */
class UsageError extends Error {}

/** Exit code of a usage error, as `analyzr-agent-sim` and `run-headless.sh` have it. */
const USAGE_EXIT = 2;

/** What `--json` prints per placement recording: the numbers, not the items; a holdout run's headline view. */
function placementRunSummary(s: PlacementReplayScore) {
  if (s.split === 'holdout') return placementReplayHoldoutView(s);
  return {
    file: s.file,
    procedure: s.procedure,
    agent: s.agent,
    llmModel: s.llmModel,
    landscape: s.landscape,
    split: s.split,
    tasks: s.tasks,
    numbers: s.numbers,
    unsure: s.unsure,
    skipped: s.skipped,
    invalid: s.invalid,
  };
}

/**
 * What `--json` prints per recording: the numbers, not the pairs (no ground
 * truth on the console); a holdout run's headline view.
 */
function runSummary(s: ReplayScore) {
  if (s.split === 'holdout') return replayHoldoutView(s);
  return {
    file: s.file,
    procedure: s.procedure,
    agent: s.agent,
    llmModel: s.llmModel,
    landscape: s.landscape,
    split: s.split,
    tasks: s.tasks,
    pairs: s.pairs,
    overall: s.overall,
    withRules: s.withRules,
    mustNotLink: s.mustNotLinkHits.length,
    mustNotLinkHighConfidence: s.mustNotLinkHighConfidence,
    questions: s.questions.pairs,
    noLinks: s.noLinks.pairs,
    invalid: s.items.invalid,
    pairsJudgedTwice: s.pairsJudgedTwice,
    uncovered: s.uncovered,
  };
}

/** What `--json` prints per gap score: the numbers, neither plants nor false gaps (no ground truth on the console). */
function gapSummary(s: GapScore) {
  return { ...s, plants: s.plants.length, false: s.false.length };
}

/**
 * Runs eval:live; returns the exit code (0: every gate passes or is
 * incomplete, 1: a gate fails or a runtime error, 2: usage) and never throws.
 */
export async function runLive(argv: readonly string[], io: LiveIo = processIo): Promise<number> {
  try {
    return await live(argv, io);
  } catch (err) {
    io.stderr(`eval:live: ${err instanceof Error ? err.message : String(err)}\n`);
    if (!(err instanceof UsageError)) return 1;
    io.stderr(`\n${USAGE}`);
    return USAGE_EXIT;
  }
}

/** The file's current content; null if it does not exist. */
async function readIfExists(file: string): Promise<string | null> {
  try {
    return await readFile(file, 'utf8');
  } catch (err) {
    if ((err as { code?: string }).code === 'ENOENT') return null;
    throw err;
  }
}

const lineCount = (text: string): number => text.split('\n').filter((l) => l.trim() !== '').length;

function parseOptions(argv: readonly string[]) {
  try {
    return parseArgs({
      args: [...argv],
      options: {
        project: { type: 'string' },
        landscape: { type: 'string' },
        url: { type: 'string' },
        token: { type: 'string' },
        agent: { type: 'string' },
        out: { type: 'string' },
        corpus: { type: 'string' },
        gaps: { type: 'string' },
        'value-chains': { type: 'string' },
        'no-write': { type: 'boolean', default: false },
        json: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    }).values;
  } catch (err) {
    throw new UsageError(err instanceof Error ? err.message : String(err));
  }
}

async function live(argv: readonly string[], io: LiveIo): Promise<number> {
  const values = parseOptions(argv);
  if (values.help) {
    io.stdout(USAGE);
    return 0;
  }
  const project = values.project;
  if (!project) throw new UsageError('--project is required');
  const token = values.token ?? io.env['ANALYZR_TOKEN'];
  if (!token) throw new UsageError("give the run's agent token or the owner key with --token or ANALYZR_TOKEN");
  const url = values.url ?? io.env['ANALYZR_URL'] ?? DEFAULT_ANALYZR_URL;
  const out = path.resolve(io.cwd, values.out ?? RECORDINGS_DIR);
  const corpus = path.resolve(io.cwd, values.corpus ?? CORPUS_DIR);
  const gapsDir = path.resolve(io.cwd, values.gaps ?? GAPS_DIR);
  const valueChains = path.resolve(io.cwd, values['value-chains'] ?? VALUE_CHAINS_DIR);

  // The landscape: named, or the project key (`analyzr seed` names projects after landscapes).
  const landscape = (values.landscape ?? project).replace(/^_+/, '');
  let dir: string | null = null;
  if (ProjectKey.safeParse(landscape).success) dir = await landscapeDir(corpus, landscape, gapsDir).catch(() => null);
  if (dir === null) {
    throw new UsageError(
      values.landscape !== undefined
        ? `no landscape ${values.landscape} in ${corpus} or ${gapsDir}`
        : `project ${project} is not named after a corpus landscape; name the landscape it was seeded from with --landscape`,
    );
  }

  const stored = await fetchStoredAnalyses({ url, token, project, fetch: io.fetch });
  if (stored.length === 0) throw new Error(`project ${project} has no done analyses yet`);
  // The analysed models must be the landscape's: another landscape's name would file the run under it.
  const run = await runLandscape(dir);
  const landscapeModels = new Set(run.facts.models.map((m) => m.modelKey));
  const relationsStored = stored.filter((s) => !isStoredPlacement(s));
  const placementStored = stored.filter(isStoredPlacement);
  const foreign = [...new Set(relationsStored.map((s) => s.modelKey))].filter((k) => !landscapeModels.has(k)).sort();
  if (foreign.length > 0) {
    throw new UsageError(
      `project ${project} has analyses of ${foreign.length} ${foreign.length === 1 ? 'model' : 'models'} ` +
        `not in landscape ${landscape} (${foreign.slice(0, 3).join(', ')}${foreign.length > 3 ? ', …' : ''}); ` +
        'name the landscape the project was seeded from with --landscape',
    );
  }
  // On the holdout no count of the run's tasks or lines is printed (holdout.ts).
  const holdout = run.meta.split === 'holdout';
  // Placement tasks count only on the golden chain: an edited chain makes the run incomparable.
  const placementRun =
    placementStored.length > 0 ? await loadPlacementRun(path.basename(dir), { corpusDir: corpus, valueChainsDir: valueChains }) : null;
  if (placementRun) {
    const edited = placementStored.filter((s) => s.valueChain.contentHash !== placementRun.golden.contentHash);
    if (edited.length > 0) {
      const revs = [...new Set(edited.map((s) => `r${s.valueChain.rev}`))].join(', ');
      const what = holdout ? 'placement tasks' : `${edited.length} placement ${edited.length === 1 ? 'task' : 'tasks'}`;
      throw new Error(
        `project ${project}: ${what} worked on value chain ` +
          `${revs}, not the golden chain of ${landscape}: not comparable (edited chain); record placement runs on a ` +
          'freshly seeded chain (analyzr seed --value-chains) that nobody edited',
      );
    }
  }
  const built = buildRecordings(stored, { landscape, ...(values.agent !== undefined ? { agent: values.agent } : {}) });

  // The declared procedure should be the one this checkout serves.
  const declared = new Map(built.flatMap((b) => b.lines.map((l) => [`${l.procedure.id}@${l.procedure.version}`, l.procedure])));
  for (const [name, { id, version }] of declared) {
    const current = getProcedure(id);
    if (!current) io.stderr(`eval:live: warning: the declared procedure ${name} is unknown to this checkout\n`);
    else if (current.version !== version) {
      io.stderr(`eval:live: warning: the run declared ${name}; the current procedure is ${current.id}@${current.version}\n`);
    }
  }

  // One run is one agent token. Several give several files, or one under --agent or a shared token name.
  const tokens = new Map(stored.map((s) => [s.submission.principalId, s.submission.handle]));
  if (tokens.size > 1) {
    io.stderr(
      `eval:live: warning: project ${project} was worked under ${tokens.size} tokens ` +
        `(${[...tokens.values()].sort().join(', ')})` +
        (values.agent !== undefined ? `, which --agent ${values.agent} records as one run` : '') +
        ': one run is one agent token in a fresh project; do not commit it.\n',
    );
  }

  // One run is one file: several declared models, agents or procedures split it, and the gate counts each.
  if (built.length > 1) {
    io.stderr(
      `eval:live: warning: project ${project} gives ${built.length} recording files, one per declared procedure, ` +
        `agent and llmModel:\n${built.map((b) => `  ${b.path}\n`).join('')}` +
        '  One run should declare one llmModel and one procedure under one agent token: ' +
        'the live gate counts every file as a run.\n',
    );
  }

  const files: RecordingFile[] = built.map((b) => parseRecording(b.path, b.text));
  if (!values['no-write']) {
    for (const b of built) {
      const file = path.join(out, b.path);
      // Re-recording a finished or longer run of the same project is legitimate; say so all the same.
      const before = await readIfExists(file);
      if (before !== null && before !== b.text) {
        const counts = holdout ? '' : ` (${lineCount(before)} lines before, ${b.lines.length} now)`;
        io.stderr(`eval:live: replacing ${path.relative(io.cwd, file)}${counts}\n`);
      }
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, b.text);
    }
  }

  // Score the built files with every other recording of the same procedures on this landscape (baselines, runs).
  const ids = new Set(files.map((f) => splitProcedure(f.procedure).id));
  const byPath = new Map<string, RecordingFile>();
  for (const f of await loadRecordings(out)) byPath.set(f.path, f);
  for (const f of files) byPath.set(f.path, f);
  const recorded = [...byPath.values()]
    .filter((f) => ids.has(splitProcedure(f.procedure).id))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const peers = recorded.filter((f) => f.landscape === landscape);
  const scores = peers.filter((f) => recordingKind(f) === 'relations').map((f) => scoreRecording(f, run));
  const builtPaths = new Set(files.map((f) => f.path));
  const runs = scores.filter((s) => builtPaths.has(s.file));
  // The gates the new files count in: as a live run of the group, or as its baseline.
  const gates: LiveGate[] = liveGates(scores).filter(
    (g) => g.liveRuns.some((r) => builtPaths.has(r.file)) || g.baseline.files.some((f) => builtPaths.has(f)),
  );
  // Placement recordings of the same procedures (earlier live runs too) and their gates.
  const baselines = placementRun ? [placementBaselines(landscape, placementRun)] : [];
  const placementScores = placementRun
    ? peers.filter((f) => recordingKind(f) === 'placement').map((f) => scorePlacementRecording(f, placementRun))
    : [];
  const placementRuns = placementScores.filter((s) => builtPaths.has(s.file));
  const placementGates: PlacementLiveGate[] = placementLiveGates(placementScores, baselines).filter((g) =>
    g.liveRuns.some((r) => builtPaths.has(r.file)),
  );

  // The gaps, over the recordings on both landscapes the gap gate compares (none for a holdout).
  const runsOn = new Map([[landscape, Promise.resolve(run)]]);
  const gaps = await gapReport(
    recorded.filter((f) => recordingKind(f) === 'relations'),
    { corpusDir: corpus, gapsDir },
    (name) => {
      const known = runsOn.get(name) ?? landscapeDir(corpus, name, gapsDir).then(runLandscape);
      runsOn.set(name, known);
      return known;
    },
    landscape,
    io.gapThresholds,
  );
  const gapScores = gaps?.scores.filter((s) => builtPaths.has(s.file)) ?? [];
  const gapGates = gaps?.gate.filter((g) => g.files.some((f) => builtPaths.has(f))) ?? [];

  // What the console and --json show: a holdout run and gate as their headline views.
  const gateViews = gates.map((g) => viewOf(g, liveGateHoldoutView));
  const placementGateViews = placementGates.map((g) => viewOf(g, liveGateHoldoutView));
  if (values.json) {
    io.stdout(
      `${JSON.stringify(
        {
          project,
          landscape,
          written: !values['no-write'],
          recordings: built.map((b) => (holdout ? { path: b.path } : { path: b.path, lines: b.lines.length })),
          runs: runs.map(runSummary),
          gates: gateViews,
          placementRuns: placementRuns.map(placementRunSummary),
          placementGates: placementGateViews,
          ...(gapScores.length > 0 ? { gaps: gapScores.map(gapSummary), gapGates } : {}),
        },
        null,
        2,
      )}\n`,
    );
  } else {
    for (const b of built) {
      const where = values['no-write'] ? `${b.path} (not written)` : path.relative(io.cwd, path.join(out, b.path));
      const tasks = holdout ? 'recorded' : `${b.lines.length} ${b.lines.length === 1 ? 'task' : 'tasks'}`;
      io.stdout(`${where}: ${tasks} from project ${project}\n`);
    }
    for (const s of runs) io.stdout(`${scoreLine(viewOf(s, replayHoldoutView))}\n`);
    for (const g of gateViews) io.stdout(`${formatLiveGate(g)}\n`);
    if (gates.length === 0 && runs.length > 0) {
      io.stdout('live gate: none (the recorded files are neither live runs nor the baseline of one)\n');
    }
    for (const s of placementRuns) {
      const v = viewOf(s, placementReplayHoldoutView);
      io.stdout(`${isHoldout(v) ? placementScoreLine(v) : placementScoreLine(v, baselines[0])}\n`);
    }
    for (const s of gapScores) io.stdout(`${gapScoreLine(s)}\n`);
    for (const g of gapGates) io.stdout(`${formatGapGate(g)}\n`);
    for (const g of placementGateViews) io.stdout(`${formatPlacementLiveGate(g)}\n`);
    if (placementRuns.length > 0 && placementGates.length === 0) {
      io.stdout('placement live gate: none (the recorded placement files are no live runs)\n');
    }
  }
  return [...gates, ...placementGates, ...gapGates].some((g) => g.status === 'fail') ? 1 : 0;
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await runLive(process.argv.slice(2));
}
