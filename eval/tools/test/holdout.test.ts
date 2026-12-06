// Tests for the holdout headline view (src/holdout.ts): the buckets, and a
// synthetic holdout, a copy of the dev landscape nordwind-handel marked
// `split: holdout`, through every report: eval:candidates, eval:placements,
// eval:descriptive and eval:replay (with copies of the simulation agent's
// recordings). Each holdout entry of a JSON report has exactly the
// allow-listed keys and no number but bucket bounds; its Markdown and console
// lines hold no digit but in ranges and labels. The ranges are the dev
// landscape's public numbers rounded down. The gates decide on the full
// scores (eval:live: live.test.ts and live-placements.test.ts).
import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

import { consoleLines as candidatesConsole, evaluate } from '../src/candidates.ts';
import { CORPUS_DIR } from '../src/corpus.ts';
import { descriptiveView, renderDescriptiveMarkdown } from '../src/descriptive-report.ts';
import { consoleLines as descriptiveConsole, evaluateDescriptive } from '../src/descriptive.ts';
import { bucket, formatBucket, isHoldout } from '../src/holdout.ts';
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
  for (const procedure of await readdir(RECORDINGS_DIR)) {
    const rel = path.join(procedure, 'agent-sim', 'sim-policy-1', `${NAME}.jsonl`);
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
  // The dev numbers rounded down: rule tier 100 %, baseline-label/1 recall 33.3 % and precision 66.7 %.
  assert.deepEqual(v.headline.rulePrecision, range(0.95, 1));
  assert.deepEqual(v.headline.baselineRecall, range(0.3, 0.35));
  assert.deepEqual(v.headline.baselinePrecision, range(0.65, 0.7));
  const md = renderMarkdown(report);
  const lines = sectionLines(md, NAME);
  assert.ok(lines.includes(`## ${NAME} (holdout)`));
  assert.ok(lines.includes('| Rule-tier precision (accepted relations) | pass |'));
  assert.ok(lines.includes('| rule-tier precision (accepted relations) | 95–100 % |'));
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
  // baseline-prefix/1: recall@1 43.8 %, recall@3 65.6 %, precision@1 53.8 %, area recall@1 59.4 %, 46.9 % without votes.
  assert.deepEqual(v.headline, {
    baselineRecallAt1: range(0.4, 0.45),
    baselineRecallAt3: range(0.65, 0.7),
    baselinePrecisionAt1: range(0.5, 0.55),
    baselineAreaRecallAt1: range(0.55, 0.6),
    noVotesRecallAt1: range(0.45, 0.5),
  });
  const md = renderPlacementsMarkdown(report);
  const lines = sectionLines(md, NAME);
  assert.ok(lines.includes(`| ${NAME} | holdout | – | ok | ok | – | 40–45 % | 65–70 % | 50–55 % | 55–60 % | 45–50 % | pass |`));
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
  // must_link in rules ∪ candidates: pools 33/42, tasks 9/42.
  const at = (variant: string) => v.variants.find((x) => x.variant === variant)?.headline.mustLinkInCandidates;
  assert.deepEqual(at('pools'), range(0.75, 0.8));
  assert.deepEqual(at('tasks'), range(0.2, 0.25));
  const md = renderDescriptiveMarkdown(report);
  const lines = sectionLines(md, NAME);
  assert.ok(lines.includes(`## ${NAME} (holdout)`));
  assert.equal(strayDigitLines(lines, LABELS), 0);
  assert.ok(noRefs(lines));
  for (const hidden of ['### Findings', 'by tag', '### By relation type', '### Overview']) assert.ok(!md.includes(hidden), hidden);
  assert.equal(strayDigitLines(descriptiveConsole(v), LABELS), 0);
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
  // Placements: precision 57.7 %, recall and recall@1 46.9 %, area recall@1 56.3 %, F1 51.7 %, trap rate 29.2 %.
  const [placement] = view.placements?.recordings ?? [];
  assert.ok(placement !== undefined && isHoldout(placement));
  assert.deepEqual(keyPaths(placement), HOLDOUT_KEYS.placementReplay);
  assert.deepEqual(placement.headline.precision, range(0.55, 0.6));
  assert.deepEqual(placement.headline.recallAt1, range(0.45, 0.5));
  assert.deepEqual(placement.headline.trapRate, range(0.25, 0.3));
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
      'holdout; precision 55–60 %, recall 45–50 %, recall@1 45–50 %, recall@3 45–50 %, area recall@1 55–60 %, ' +
        'F1 50–55 %, trap rate 25–30 %',
    ],
  );
  assert.equal(strayDigitLines(out, LABELS), 0);
});
