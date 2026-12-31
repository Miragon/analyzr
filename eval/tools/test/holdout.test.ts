// Tests for the holdout headline view (src/holdout.ts): the buckets, the
// minimum of 40 items per denominator for each view's ratios, and a
// synthetic holdout, a copy of the dev landscape nordwind-handel marked
// `split: holdout`, through every report: eval:candidates, eval:placements,
// eval:descriptive, eval:network (console only, its failures and errors
// included) and eval:replay (with copies of the simulation agent's
// recordings). Each holdout entry of a JSON report has exactly the
// allow-listed keys and no number but bucket bounds; its Markdown and console
// lines hold no digit but in ranges and labels. The ranges are the dev
// landscape's public numbers rounded down; ratios over fewer than 40 items
// show „–“. The gates decide on the full scores (eval:live: live.test.ts and
// live-placements.test.ts).
import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, mock, test } from 'node:test';

import { getProcedure } from '@analyzr/procedures';

import { consoleLines as candidatesConsole, evaluate } from '../src/candidates.ts';
import { CORPUS_DIR } from '../src/corpus.ts';
import { descriptiveView, renderDescriptiveMarkdown } from '../src/descriptive-report.ts';
import { consoleLines as descriptiveConsole, evaluateDescriptive } from '../src/descriptive.ts';
import {
  MIN_HEADLINE_ITEMS,
  bucket,
  candidatesHoldoutView,
  descriptiveHoldoutView,
  formatBucket,
  headlineBucket,
  isHoldout,
  networkHoldoutView,
  placementReplayHoldoutView,
  placementsHoldoutView,
  replayHoldoutView,
  viewOf,
} from '../src/holdout.ts';
import type { LandscapeDescriptive } from '../src/descriptive-score.ts';
import type { PlacementReplayScore } from '../src/placements-replay.ts';
import type { PlacementScore } from '../src/placements-score.ts';
import type { ReplayScore } from '../src/replay-score.ts';
import type { LandscapeScore } from '../src/score.ts';
import { consoleLines as networkConsole, evaluateNetwork, runNetwork } from '../src/network.ts';
import { placementsView, renderPlacementsMarkdown } from '../src/placements-report.ts';
import { consoleLines as placementsConsole, evaluatePlacements, runPlacements } from '../src/placements.ts';
import { placementScoreLine } from '../src/placements-replay-report.ts';
import { RECORDINGS_DIR } from '../src/recordings.ts';
import { renderReplayMarkdown, replayView, scoreLine } from '../src/replay-report.ts';
import { replay } from '../src/replay.ts';
import { renderMarkdown, reportView } from '../src/report.ts';
import { HOLDOUT_KEYS, keyPaths, sectionLines, strayDigitLines, strayNumbers } from './support/holdout-check.ts';

const NAME = 'nordwind-handel';
const range = (from: number, to: number) => ({ from, to });

// ------------------------------------------------------------------ buckets

test('bucket: rounded down to five points, 1.0 in 95–100 %, null stays null', () => {
  assert.deepEqual(bucket(0), range(0, 0.05));
  assert.deepEqual(bucket(0.049999), range(0, 0.05));
  assert.deepEqual(bucket(0.05), range(0.05, 0.1));
  assert.deepEqual(bucket(0.8499), range(0.8, 0.85));
  assert.deepEqual(bucket(0.85), range(0.85, 0.9));
  assert.deepEqual(bucket(1), range(0.95, 1));
  assert.equal(bucket(null), null);
  assert.equal(bucket(Number.NaN), null);
  // A ratio n / d on a bound stays in its own bucket, despite floating point (0.05 * 20 > 1, 0.29 * 100 < 29).
  for (let k = 0; k <= 20; k++) {
    const from = Math.min(k, 19) * 5;
    assert.deepEqual(bucket(k / 20), range(from / 100, (from + 5) / 100), `${k}/20`);
    assert.deepEqual(bucket((k * 3) / 60), range(from / 100, (from + 5) / 100), `${k * 3}/60`);
  }
  assert.deepEqual(bucket(29 / 100), range(0.25, 0.3));
  assert.deepEqual(bucket(3 / 7), range(0.4, 0.45));
  // Markdown and console.
  assert.equal(formatBucket(bucket(0.8)), '80–85 %');
  assert.equal(formatBucket(bucket(0)), '0–5 %');
  assert.equal(formatBucket(bucket(1)), '95–100 %');
  assert.equal(formatBucket(bucket(0.15)), '15–20 %');
  assert.equal(formatBucket(null), '–');
});

// ------------------------------------------------------------ minimum items

test('headlineBucket: the bucket only when every denominator counts 40 items or more', () => {
  assert.equal(MIN_HEADLINE_ITEMS, 40);
  assert.deepEqual(headlineBucket({ ratio: 0.5, of: [40] }), range(0.5, 0.55));
  assert.equal(headlineBucket({ ratio: 0.5, of: [39] }), null);
  assert.deepEqual(headlineBucket({ ratio: 0.5, of: [40, 40] }), range(0.5, 0.55));
  assert.equal(headlineBucket({ ratio: 0.5, of: [39, 40] }), null);
  assert.equal(headlineBucket({ ratio: 0.5, of: [40, 39] }), null);
  assert.equal(headlineBucket({ ratio: null, of: [40] }), null);
  // Possible numerators per bucket over d: from 40 on (d / 20 ≥ 2) at least two in every bucket; below, a bucket
  // can hold a single one (d = 20: all but 95–100 %).
  const numerators = (d: number): number[] => {
    const per = new Map<number, number>();
    for (let n = 0; n <= d; n++) {
      const from = bucket(n / d)?.from ?? -1;
      per.set(from, (per.get(from) ?? 0) + 1);
    }
    return [...per.values()];
  };
  for (const d of [40, 41, 59, 60]) assert.ok(numerators(d).length === 20 && numerators(d).every((c) => c >= 2), `${d}`);
  assert.equal(numerators(20).filter((c) => c === 1).length, 19);
  assert.ok(numerators(38).some((c) => c === 1));
});

/** A recording's label (holdout). */
const LABEL = {
  file: 'p@1.0.0/a/m/synthetic.jsonl',
  procedure: 'p@1.0.0',
  agent: 'a',
  llmModel: 'm',
  landscape: 'synthetic',
  split: 'holdout',
} as const;
const GATES = [{ id: 'g', title: 'Gate', value: 'v', target: 't', pass: true }];

/**
 * Each denominator of a view at 39 items hides exactly the ratios computed
 * over it (F1 with either side), at 40 every ratio shows its bucket; every
 * ratio is one half, so a shown one is 50–55 %.
 */
function checkMinimum<D extends string>(
  over: Record<D, readonly string[]>,
  headlineOf: (items: Record<D, number>) => Record<string, unknown>,
): void {
  const names = Object.keys(over) as D[];
  const items = (n: (d: D) => number) => Object.fromEntries(names.map((d) => [d, n(d)])) as Record<D, number>;
  const hidden = (h: Record<string, unknown>): string[] => Object.keys(h).filter((k) => h[k] === null).sort();
  const all = headlineOf(items(() => 40));
  assert.deepEqual(Object.values(all), Object.keys(all).map(() => bucket(0.5)));
  assert.deepEqual(hidden(headlineOf(items(() => 39))), Object.keys(all).sort());
  for (const d of names) assert.deepEqual(hidden(headlineOf(items((x) => (x === d ? 39 : 40)))), [...over[d]].sort(), d);
  // Every ratio is computed over some denominator.
  assert.deepEqual([...new Set(names.flatMap((d) => over[d]))].sort(), Object.keys(all).sort());
}

test('eval:candidates view: each ratio hidden at 39 items, shown at 40', () => {
  const score = (d: { accepted: number; mustLink: number; baselinePairs: number }): LandscapeScore =>
    ({
      name: 'synthetic',
      split: 'holdout',
      pass: true,
      gates: GATES,
      counts: { expected: { must_link: d.mustLink, must_not_link: 0, may_link: 0 } },
      mustLinkMissed: Array.from({ length: Math.floor(d.mustLink / 2) }),
      ruleTier: { accepted: d.accepted, precision: 0.5 },
      systems: {
        keyLexical: { recall: 0.5 },
        // may_link is neutral: precision runs over the other pairs.
        baseline: { recall: 0.5, precision: 0.5, mustLink: 10, mayLink: 5, mustNotLink: 10, unlisted: 10, sameProcess: d.baselinePairs - 30 },
      },
    }) as unknown as LandscapeScore;
  checkMinimum(
    {
      accepted: ['rulePrecision'],
      mustLink: ['mustLinkInCandidates', 'mustLinkInKeyLexical', 'baselineRecall'],
      baselinePairs: ['baselinePrecision'],
    },
    (d) => candidatesHoldoutView(score(d)).headline,
  );
});

test('eval:placements view: each ratio hidden at 39 items, shown at 40', () => {
  // Precision@1 over hit, trap and wrong at rank 1; may and coarse are neutral.
  const cut = (scored: number) => ({ recall: 0.5, precision: 0.5, hit: 10, may: 5, coarse: 5, trap: 10, wrong: scored - 20 });
  const score = (d: { processes: number; scoredAt1: number; areaProcesses: number; noVotesProcesses: number }): PlacementScore =>
    ({
      name: 'synthetic',
      split: 'holdout',
      pass: true,
      gates: GATES,
      systems: {
        baseline: {
          leaf: { processes: d.processes, at1: cut(d.scoredAt1), at3: cut(d.scoredAt1) },
          area: { processes: d.areaProcesses, at1: cut(d.scoredAt1) },
        },
        baselineNoVotes: { leaf: { processes: d.noVotesProcesses, at1: cut(d.scoredAt1) } },
      },
    }) as unknown as PlacementScore;
  checkMinimum(
    {
      processes: ['baselineRecallAt1', 'baselineRecallAt3'],
      scoredAt1: ['baselinePrecisionAt1'],
      areaProcesses: ['baselineAreaRecallAt1'],
      noVotesProcesses: ['noVotesRecallAt1'],
    },
    (d) => placementsHoldoutView(score(d)).headline,
  );
});

test('eval:descriptive view: each ratio hidden at 39 must_link, shown at 40', () => {
  const landscape = (d: { mustLink: number }): LandscapeDescriptive =>
    ({
      name: 'synthetic',
      split: 'holdout',
      variants: [{ variant: 'baseline', mustLink: { total: d.mustLink, covered: Math.floor(d.mustLink / 2), keyLexical: 0, rules: Math.floor(d.mustLink / 2) } }],
    }) as unknown as LandscapeDescriptive;
  checkMinimum({ mustLink: ['mustLinkInCandidates', 'mustLinkInRuleTier'] }, (d) => {
    const [v] = descriptiveHoldoutView(landscape(d)).variants;
    assert.ok(v !== undefined);
    return v.headline;
  });
});

test('eval:replay view, relations: each ratio hidden at 39 items, shown at 40; F1 hidden when either side is', () => {
  // Precision over the must_link found and the false positives; may_link is neutral, unlisted pairs count in a closed world.
  const score = (d: { proposals: number; mustLink: number; withRules: number }, closedWorld = true): ReplayScore =>
    ({
      ...LABEL,
      closedWorld,
      overall: {
        mustLink: d.mustLink,
        found: 10,
        mayLink: 5,
        mustNotLink: 10,
        sameProcess: 10,
        unlisted: d.proposals - 30,
        precision: 0.5,
        recall: 0.5,
        f1: 0.5,
      },
      withRules: { mustLink: d.withRules, recall: 0.5 },
    }) as unknown as ReplayScore;
  checkMinimum(
    { proposals: ['precision', 'f1'], mustLink: ['recall', 'f1'], withRules: ['recallWithRules'] },
    (d) => replayHoldoutView(score(d)).headline,
  );
  // In an open world unlisted pairs are no false positives: 30 scored proposals hide precision and F1.
  const open = replayHoldoutView(score({ proposals: 60, mustLink: 40, withRules: 40 }, false)).headline;
  assert.deepEqual([open.precision, open.f1], [null, null]);
  assert.deepEqual([open.recall, open.recallWithRules], [bucket(0.5), bucket(0.5)]);
});

test('eval:replay view, placements: each ratio hidden at 39 items, shown at 40; F1 hidden when either side is', () => {
  const score = (d: { placements: number; processes: number; areaProcesses: number; withTraps: number }): PlacementReplayScore =>
    ({
      ...LABEL,
      numbers: { precision: 0.5, recall: 0.5, recallAt1: 0.5, recallAt3: 0.5, areaRecallAt1: 0.5, f1: 0.5, trapRate: 0.5 },
      system: {
        // Precision over hit, trap and wrong; may and coarse are neutral.
        leaf: {
          processes: d.processes,
          withTraps: d.withTraps,
          all: { hit: 10, may: 5, coarse: 5, trap: 10, wrong: d.placements - 20 },
        },
        area: { processes: d.areaProcesses },
      },
    }) as unknown as PlacementReplayScore;
  checkMinimum(
    {
      placements: ['precision', 'f1'],
      processes: ['recall', 'recallAt1', 'recallAt3', 'f1'],
      areaProcesses: ['areaRecallAt1'],
      withTraps: ['trapRate'],
    },
    (d) => placementReplayHoldoutView(score(d)).headline,
  );
});

// -------------------------------------------------------- synthetic holdout

let tmp = '';
/** A corpus with nordwind-handel marked holdout. */
let corpus = '';
/** The simulation agent's nordwind-handel recordings (relations and placements). */
let recordings = '';

before(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), 'analyzr-holdout-'));
  corpus = path.join(tmp, 'corpus');
  await cp(path.join(CORPUS_DIR, NAME), path.join(corpus, NAME), { recursive: true });
  const yaml = path.join(corpus, NAME, 'landscape.yaml');
  const text = await readFile(yaml, 'utf8');
  assert.match(text, /^split: dev$/m);
  await writeFile(yaml, text.replace(/^split: dev$/m, 'split: holdout'));
  recordings = path.join(tmp, 'recordings');
  // Of the current versions: an earlier one keeps its recordings only where a live gate needs them.
  for (const id of ['analyzr-relations', 'analyzr-placements'] as const) {
    const procedure = getProcedure(id);
    assert.ok(procedure, id);
    const rel = path.join(`${id}@${procedure.version}`, 'agent-sim', 'sim-policy-1', `${NAME}.jsonl`);
    await cp(path.join(RECORDINGS_DIR, rel), path.join(recordings, rel));
  }
});

after(async () => {
  await rm(tmp, { recursive: true, force: true });
});

/** Labels with digits that a holdout line may hold. */
const LABELS = [
  /analyzr-[a-z]+@\d+\.\d+\.\d+/g,
  'sim-policy-1',
  /baseline-(label|prefix)\/1/g,
  /(recall|precision)@[13]/g,
  /\bF1\b/g,
];

/** No process or element ref of the landscape (`model/key#Id`). */
const noRefs = (lines: readonly string[]): boolean => !lines.some((l) => /\w#\w/.test(l));

test('eval:candidates: a holdout landscape as gate status and headline ranges', async () => {
  const report = await evaluate([NAME], corpus);
  assert.equal(report.pass, true);
  const view = reportView(report);
  const [v] = view.landscapes;
  assert.ok(v !== undefined && isHoldout(v));
  assert.deepEqual(keyPaths(v), HOLDOUT_KEYS.candidates);
  assert.equal(strayNumbers(JSON.parse(JSON.stringify(view)) as unknown), 0);
  assert.ok(v.gates.every((g) => g.status === 'pass'));
  // The dev numbers rounded down: must_link in rules ∪ candidates 42/42, baseline-label/1 recall 14/42 (33.3 %).
  assert.deepEqual(v.headline.mustLinkInCandidates, range(0.95, 1));
  assert.deepEqual(v.headline.baselineRecall, range(0.3, 0.35));
  // Too few items: the rule tier's 9 acceptances, baseline-label/1's 21 scored pairs (precision 66.7 %).
  assert.equal(v.headline.rulePrecision, null);
  assert.equal(v.headline.baselinePrecision, null);
  const md = renderMarkdown(report);
  const lines = sectionLines(md, NAME);
  assert.ok(lines.includes(`## ${NAME} (holdout)`));
  assert.ok(lines.includes('| Rule-tier precision (accepted relations) | pass |'));
  assert.ok(lines.includes('| rule-tier precision (accepted relations) | – |'));
  assert.ok(lines.includes('| baseline-label/1 must_link recall | 30–35 % |'));
  assert.equal(strayDigitLines(lines, LABELS), 0);
  assert.ok(noRefs(lines));
  for (const hidden of ['### By tag', '### Findings', '### baseline-label/1: must_link misses', 'must_link outside']) {
    assert.ok(!md.includes(hidden), hidden);
  }
  const out = candidatesConsole(v);
  assert.equal(out[0], `${NAME} (holdout): pass`);
  assert.equal(strayDigitLines(out, LABELS), 0);
});

test('eval:placements: a holdout landscape as gate status and headline ranges; a failing gate still fails the run', async () => {
  const report = await evaluatePlacements([NAME], { corpusDir: corpus });
  assert.equal(report.pass, true);
  const view = placementsView(report);
  const [v] = view.landscapes;
  assert.ok(v !== undefined && isHoldout(v));
  assert.deepEqual(keyPaths(v), HOLDOUT_KEYS.placements);
  assert.equal(strayNumbers(v), 0);
  // 32 processes (precision@1: 26 scored proposals at rank 1): too few items for every ratio.
  assert.deepEqual(v.headline, {
    baselineRecallAt1: null,
    baselineRecallAt3: null,
    baselinePrecisionAt1: null,
    baselineAreaRecallAt1: null,
    noVotesRecallAt1: null,
  });
  const md = renderPlacementsMarkdown(report);
  const lines = sectionLines(md, NAME);
  assert.ok(lines.includes(`| ${NAME} | holdout | – | ok | ok | – | – | – | – | – | – | pass |`));
  assert.equal(strayDigitLines(lines, LABELS), 0);
  assert.ok(noRefs(lines));
  assert.ok(!md.includes('### Rule proposals') && !md.includes('| rule tier'));
  assert.equal(strayDigitLines(placementsConsole(v), LABELS), 0);

  // A process fact missing: the coverage gate fails on the full score, eval:placements exits 1 and shows the status.
  const models = path.join(corpus, NAME, 'models');
  const area = (await readdir(models)).sort()[0] ?? '';
  const [file] = (await readdir(path.join(models, area))).sort();
  assert.ok(file !== undefined);
  const moved = path.join(tmp, 'moved.bpmn');
  await cp(path.join(models, area, file), moved);
  await rm(path.join(models, area, file));
  try {
    const out: string[] = [];
    const err: string[] = [];
    const code = await runPlacements([NAME, '--no-write'], { stdout: (t) => out.push(t), stderr: (t) => err.push(t), cwd: tmp }, {
      corpusDir: corpus,
    });
    assert.equal(err.join(''), '');
    assert.equal(code, 1);
    const lines = out.join('').split('\n');
    assert.ok(lines.includes(`${NAME} (holdout): FAIL`));
    assert.ok(lines.includes('  FAIL golden placements = process facts'));
    assert.ok(lines.includes('eval:placements: FAIL'));
    assert.equal(strayDigitLines(lines, LABELS), 0);
    assert.ok(!out.join('').includes('missing'));
  } finally {
    await cp(moved, path.join(models, area, file));
  }
});

test('eval:descriptive: a holdout landscape as headline ranges per variant', async () => {
  const report = await evaluateDescriptive([NAME], corpus);
  const view = descriptiveView(report);
  const [v] = view.landscapes;
  assert.ok(v !== undefined && isHoldout(v));
  assert.deepEqual(keyPaths(v), HOLDOUT_KEYS.descriptive);
  assert.equal(strayNumbers(v), 0);
  // must_link in rules ∪ candidates: 42/42 on both since a model's hints count as ends (M6 §3.12).
  const at = (variant: string) => v.variants.find((x) => x.variant === variant)?.headline.mustLinkInCandidates;
  assert.deepEqual(at('pools'), range(0.95, 1));
  assert.deepEqual(at('tasks'), range(0.95, 1));
  const md = renderDescriptiveMarkdown(report);
  const lines = sectionLines(md, NAME);
  assert.ok(lines.includes(`## ${NAME} (holdout)`));
  assert.equal(strayDigitLines(lines, LABELS), 0);
  assert.ok(noRefs(lines));
  for (const hidden of ['### Findings', 'by tag', '### By relation type', '### Overview']) assert.ok(!md.includes(hidden), hidden);
  assert.equal(strayDigitLines(descriptiveConsole(v), LABELS), 0);
});

/** Labels with digits that a line of eval:network's holdout view may hold: the check ids and the canvases. */
const NETWORK_LABELS = [/\bG[1-6]\b/g, '(1018 × 668)', '(390 × 700)'];

/**
 * eval:network's whole console on the holdout copy: exit code, stdout lines, and stderr together
 * with anything written past `io` meanwhile (the console's methods and process.stderr).
 */
async function runNetworkCaptured(options: { budgetMs?: number } = {}): Promise<{ code: number; lines: string[]; err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    mock.method(console, m, (...args: unknown[]) => void err.push(args.map(String).join(' ')));
  }
  mock.method(process.stderr, 'write', (chunk: unknown) => (err.push(String(chunk)), true));
  try {
    const code = await runNetwork([NAME], { stdout: (t) => void out.push(t), stderr: (t) => void err.push(t) }, {
      corpusDir: corpus,
      syntheticSizes: [],
      ...options,
    });
    return { code, lines: out.join('').split('\n').filter((line) => line !== ''), err: err.join('') };
  } finally {
    mock.restoreAll();
  }
}

/** The holdout's headline line when nothing could be counted. */
const NETWORK_NO_HEADLINE =
  '       headline: edges crossing no foreign node box –, processes with a readable focus view (1018 × 668) –, processes with a readable focus view (390 × 700) –';

test('eval:network: a holdout landscape as check status and headline ranges, the rule tier only; a failing check still fails the run', async () => {
  const report = await evaluateNetwork([NAME], { corpusDir: corpus, syntheticSizes: [] });
  assert.equal(report.pass, true);
  const [l] = report.landscapes;
  assert.ok(l !== undefined);
  // No event-253 fixture and no stress variant on a holdout.
  assert.deepEqual(
    l.variants.map((v) => v.variant),
    ['rules'],
  );
  const v = viewOf(l, networkHoldoutView);
  assert.ok(isHoldout(v));
  assert.deepEqual(keyPaths(v), HOLDOUT_KEYS.network);
  assert.equal(strayNumbers(JSON.parse(JSON.stringify(v)) as unknown), 0);
  assert.deepEqual(
    v.gates.map((g) => [g.id, g.status]),
    ['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'determinism'].map((id) => [id, 'pass']),
  );
  // The dev numbers rounded down: 44 of 44 laid-out edges clear; 32 processes are too few.
  assert.deepEqual(v.headline.edgesClear, range(0.95, 1));
  assert.equal(v.headline.focusReadableDesktop, null);
  assert.equal(v.headline.focusReadablePhone, null);
  const out: string[] = [];
  const io = { stdout: (t: string) => void out.push(t), stderr: (t: string) => void out.push(t) };
  assert.equal(await runNetwork([NAME], io, { corpusDir: corpus, syntheticSizes: [] }), 0);
  const lines = out
    .join('')
    .split('\n')
    .filter((line) => line !== '');
  assert.deepEqual(lines, [
    `${NAME} (holdout): pass`,
    '  ok   G1 layout CPU time within the budget',
    '  ok   G2 no two node boxes overlap',
    '  ok   G3 every edge ends on its own two boxes',
    '  ok   G4 no edge crosses a foreign node box',
    '  ok   G5 the overview fits the desktop canvas, or is above the cap',
    '  ok   G6 focus views readable on desktop and phone',
    '  ok   two layouts give byte-identical geometry',
    '       headline: edges crossing no foreign node box 95–100 %, processes with a readable focus view (1018 × 668) –, processes with a readable focus view (390 × 700) –',
    'eval:network: pass (console only; no report file while M6 §7 freezes the reports)',
  ]);
  assert.equal(strayDigitLines(lines.slice(0, -1), NETWORK_LABELS), 0);
  assert.ok(noRefs(lines));
  // A failing check: G1 at a budget no layout meets; the view names the check, no number.
  const failing = await evaluateNetwork([NAME], {
    corpusDir: corpus,
    syntheticSizes: [],
    budgetMs: 0.001,
  });
  assert.equal(failing.pass, false);
  const [f] = failing.landscapes;
  assert.ok(f !== undefined);
  const fv = networkHoldoutView(f);
  assert.deepEqual(
    fv.gates.filter((g) => g.status === 'fail').map((g) => g.id),
    ['G1'],
  );
  const failLines = networkConsole(fv);
  assert.equal(failLines[0], `${NAME} (holdout): FAIL`);
  assert.ok(failLines.includes('  FAIL G1 layout CPU time within the budget'));
  assert.equal(strayDigitLines(failLines, NETWORK_LABELS), 0);
  // The same failure through the command: exit 1, the view's lines and nothing else, no stderr.
  const failed = await runNetworkCaptured({ budgetMs: 0.001 });
  assert.equal(failed.err, '');
  assert.equal(failed.code, 1);
  assert.deepEqual(failed.lines, [
    `${NAME} (holdout): FAIL`,
    '  FAIL G1 layout CPU time within the budget',
    '  ok   G2 no two node boxes overlap',
    '  ok   G3 every edge ends on its own two boxes',
    '  ok   G4 no edge crosses a foreign node box',
    '  ok   G5 the overview fits the desktop canvas, or is above the cap',
    '  ok   G6 focus views readable on desktop and phone',
    '  ok   two layouts give byte-identical geometry',
    '       headline: edges crossing no foreign node box 95–100 %, processes with a readable focus view (1018 × 668) –, processes with a readable focus view (390 × 700) –',
    'eval:network: FAIL (console only; no report file while M6 §7 freezes the reports)',
  ]);
});

test('eval:network: an error on a holdout landscape fails it with its view only, no message', async () => {
  // A model that does not parse: on a dev landscape the error names the model, on the holdout nothing does.
  const models = path.join(corpus, NAME, 'models');
  const area = (await readdir(models)).sort()[0] ?? '';
  const [file] = (await readdir(path.join(models, area))).sort();
  assert.ok(file !== undefined);
  const model = path.join(models, area, file);
  const saved = path.join(tmp, 'saved.bpmn');
  await cp(model, saved);
  await writeFile(model, '<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"><bpmn:process id="');
  try {
    const failed = await runNetworkCaptured();
    assert.equal(failed.err, '');
    assert.equal(failed.code, 1);
    assert.deepEqual(failed.lines, [
      `${NAME} (holdout): FAIL`,
      NETWORK_NO_HEADLINE,
      'eval:network: FAIL (console only; no report file while M6 §7 freezes the reports)',
    ]);
    assert.ok(!failed.lines.join('\n').includes(area));
  } finally {
    await cp(saved, model);
  }
});

test('eval:replay: holdout recordings as headline ranges, no baseline rows, no what-if rows', async () => {
  const report = await replay(recordings, corpus);
  const view = replayView(report);
  // Relations: precision 73.3 %, recall 78.6 % (∪ rules 100.0 %), F1 75.9 %.
  const [rel] = view.recordings;
  assert.ok(rel !== undefined && isHoldout(rel));
  assert.deepEqual(keyPaths(rel), HOLDOUT_KEYS.replay);
  assert.deepEqual(rel.headline, {
    precision: range(0.7, 0.75),
    recall: range(0.75, 0.8),
    f1: range(0.75, 0.8),
    recallWithRules: range(0.95, 1),
  });
  // Placements: 32 processes, 26 scored placements, 24 processes with a must_not: too few items for every ratio.
  const [placement] = view.placements?.recordings ?? [];
  assert.ok(placement !== undefined && isHoldout(placement));
  assert.deepEqual(keyPaths(placement), HOLDOUT_KEYS.placementReplay);
  assert.ok(Object.values(placement.headline).every((b) => b === null));
  assert.deepEqual(view.placements?.baselines, []);
  assert.deepEqual(view.liveGate, []);
  assert.deepEqual(view.autoAcceptWhatIf?.relations.map(keyPaths), [HOLDOUT_KEYS.whatIf]);
  assert.deepEqual(view.autoAcceptWhatIf?.placements.map(keyPaths), [HOLDOUT_KEYS.whatIf]);
  assert.equal(strayNumbers(JSON.parse(JSON.stringify(view.recordings)) as unknown), 0);
  assert.equal(strayNumbers(view.placements), 0);
  assert.equal(strayNumbers(view.autoAcceptWhatIf?.relations), 0);
  // The full scores keep everything (the live gate decides on them).
  assert.ok((report.recordings[0]?.pairs ?? 0) > 0);
  assert.ok((report.placements?.baselines.length ?? 0) === 1);
  const md = renderReplayMarkdown(report);
  const lines = sectionLines(md, NAME);
  assert.ok(lines.length > 10);
  assert.equal(strayDigitLines(lines, LABELS), 0);
  assert.ok(noRefs(lines));
  for (const hidden of ['### Traps', '### Wrong', 'Musts missed', '| with votes |', 'would accept']) {
    assert.ok(!md.includes(hidden), hidden);
  }
  const out = [scoreLine(rel), placementScoreLine(placement)];
  assert.deepEqual(
    out.map((l) => l.slice(l.indexOf(': ') + 2)),
    [
      'holdout; precision 70–75 %, recall 75–80 %, F1 75–80 %, recall ∪ rule-tier acceptances 95–100 %',
      'holdout; precision –, recall –, recall@1 –, recall@3 –, area recall@1 –, F1 –, trap rate –',
    ],
  );
  assert.equal(strayDigitLines(out, LABELS), 0);
});
