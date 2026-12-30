// The gap part of eval:replay and eval:live (M6 §4.7): finds the recordings
// that count, scores them (gap-score.ts), judges the gap gate (gap-gate.ts)
// and renders both. It appears only for procedure versions that know gaps: a
// recording on a gap landscape, or one on its base that says anything about
// gaps. Every recording of such a version on the two landscapes then counts,
// also one without a gap: saying nothing is an answer too.
//
// Holdout: a gap landscape and its base are both dev, or neither is scored.
// So no gap number of a holdout exists, neither here nor in replay.json.
import path from 'node:path';

import { listGapDirs, loadGapTruth } from './gap-truth.ts';
import {
  GAP_THRESHOLDS,
  formatDrop,
  formatLinked,
  formatMeasure,
  formatNotCounted,
  gapGateLabel,
  gapGates,
  type GapGate,
  type GapThresholds,
} from './gap-gate.ts';
import { gapLandscapeOf, scoreGaps, speaksOfGaps, type GapScore } from './gap-score.ts';
import { loadLandscapeMeta, type LandscapeRun } from './landscape.ts';
import { MIN_LIVE_RUNS, SIM_AGENT } from './live-gate.ts';
import { landscapeDir, type RecordingFile } from './recordings.ts';
import { formatRatio } from './score.ts';

export interface GapReport {
  scores: GapScore[];
  gate: GapGate[];
}

/**
 * The gap report over relations recordings; `null` when no procedure version
 * among them knows gaps, or the landscapes are a holdout's. `runOf` gives the
 * run on a landscape (the caller has most of them already); with `landscape`
 * only the gap landscape it is, or is the base of, counts. The gate has the
 * limits of {@link GAP_THRESHOLDS} unless a test sets others.
 */
export async function gapReport(
  files: readonly RecordingFile[],
  dirs: { corpusDir: string; gapsDir: string },
  runOf: (landscape: string) => Promise<LandscapeRun>,
  landscape?: string,
  thresholds: GapThresholds = GAP_THRESHOLDS,
): Promise<GapReport | null> {
  const scores: GapScore[] = [];
  for (const dir of await listGapDirs(dirs.gapsDir)) {
    const name = path.basename(dir);
    const truth = await loadGapTruth(dir);
    if (!truth || (landscape !== undefined && landscape !== name && landscape !== truth.base)) continue;
    const both = files.filter((f) => f.landscape === name || f.landscape === truth.base);
    const versions = new Set(both.filter((f) => f.landscape === name || speaksOfGaps(f)).map((f) => f.procedure));
    if (versions.size === 0) continue;
    const metas = [dir, await landscapeDir(dirs.corpusDir, truth.base)].map(loadLandscapeMeta);
    if ((await Promise.all(metas)).some((m) => m.split !== 'dev')) continue;
    const gapLandscape = gapLandscapeOf(truth, await runOf(name));
    for (const f of both) {
      if (versions.has(f.procedure)) scores.push(scoreGaps(f, await runOf(f.landscape), gapLandscape));
    }
  }
  return scores.length === 0 ? null : { scores, gate: gapGates(scores, thresholds) };
}

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** One console line per scored recording (eval:replay, eval:live): counts, no subjects. */
export function gapScoreLine(s: GapScore): string {
  const plants =
    s.side === 'gaps'
      ? `planted reported ${s.plantsReported}/${s.plantsCounted}, ${formatLinked(s.plantsLinked)}, ${formatNotCounted(s.notCounted)}; `
      : '';
  const repeated = s.false.filter((g) => g.repeats).length;
  return (
    `gaps ${s.file}: ${plants}${count(s.gaps, 'gap', 'gaps')}, ${s.false.length} false ` +
    `(${repeated} asked by code already); missing-info ${s.missingInfo.pairs}/${s.missingInfo.noLinks} no-links; ` +
    `shared pairs ${s.shared.found}/${s.shared.pairs}`
  );
}

const cell = (s: string | number): string => String(s).replaceAll('|', '\\|');

function table(header: string[], rows: Array<Array<string | number>>): string {
  return [
    `| ${header.map(cell).join(' | ')} |`,
    `|${header.map((_, i) => (i === 0 ? '---' : '--:')).join('|')}|`,
    ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`),
  ].join('\n');
}

const share = (n: number, d: number): string => (d === 0 ? `${n}/${d} (–)` : `${n}/${d} (${formatRatio(n / d)})`);
const title = (s: GapScore): string => `${s.procedure} / ${s.agent} / ${s.llmModel} / ${s.landscape}`;
const limit = (x: number): string => `${Math.round(x * 100)} %`;

function thresholdText(t: GapThresholds): string {
  return (
    `at least ${limit(t.plantsNoticed)} of the counting plants reported, or their pair proposed all the same (over the ` +
    'runs on the gap landscape), at most ' +
    `${limit(t.falseGaps)} of the gaps false and at most ${limit(t.missingInfo)} of the no-links coded ` +
    `\`missing-info\` (both over the runs on its base), and at most ${Math.round(t.recallDrop * 100)} points less ` +
    'recall over the shared pairs on the gap landscape than on its base'
  );
}

function plantLines(s: GapScore): string {
  return s.plants
    .map((p) => {
      const silent = p.linked ? 'not reported, its pair proposed all the same' : p.counts ? 'missed' : 'not reported';
      const how = p.by === 'gap' ? 'reported' : p.by === 'no-link' ? 'reported by a missing-info no-link' : silent;
      const uncounted = p.counts ? '' : ', does not count';
      const unfit = p.otherKind ? `; a gap of kind ${p.otherKind} does not fit` : '';
      return `- ${p.id} (${p.type}) ${p.subject}: ${how}${uncounted}${unfit}`;
    })
    .join('\n');
}

const falseLines = (s: GapScore): string =>
  s.false.length === 0
    ? '_no false gap_'
    : s.false.map((g) => `- ${g.kind} ${g.subject}${g.repeats ? ' (code asks it already)' : ''}`).join('\n');

/** The "Gaps" sections of replay.md. */
export function renderGapSections(report: GapReport): string[] {
  const parts: string[] = ['## Gaps'];
  parts.push(
    'What agents say is missing (M6 §4.7), against `expected-gaps.yaml` in `eval/gaps`: the facts removed from a ' +
      'landscape (plants) and the gaps that landscape has by itself (natural). A plant is reported by a gap of a fitting ' +
      'kind on its subject, or by a no-link coded `missing-info` with an end there (inside the process, where the ' +
      'subject is one). "more linked" are those not reported whose pair the agent proposed all the same, from what the ' +
      'models still tell. Plants where a careful agent rightly says nothing do not count: "also reported" shows them ' +
      'apart, and reporting them is not false. A gap is false when it is neither planted nor natural; "asked by code" ' +
      'are the false ones that repeat a question analyzr asks without any agent; "neutral" ones miss the partner at the ' +
      'other end of a pair that lost its evidence. Shared pairs are the required ones that keep it, counted without the ' +
      'rule tier.',
  );
  parts.push(
    table(
      [
        'Recording',
        'planted reported',
        'more linked',
        'also reported',
        'gaps',
        'refused',
        'natural',
        'neutral',
        'false',
        'asked by code',
        'missing-info no-links',
        'shared pairs',
      ],
      report.scores.map((s) => [
        title(s),
        s.side === 'gaps' ? share(s.plantsReported, s.plantsCounted) : '–',
        s.side === 'gaps' ? s.plantsLinked : '–',
        s.side === 'gaps' ? `${s.notCounted.reported}/${s.notCounted.listed}` : '–',
        s.gaps,
        s.refused,
        `${s.natural.reported}/${s.natural.listed}`,
        s.side === 'gaps' ? s.neutral : '–',
        share(s.false.length, s.gaps),
        s.false.filter((g) => g.repeats).length,
        share(s.missingInfo.pairs, s.missingInfo.noLinks),
        share(s.shared.found, s.shared.pairs),
      ]),
    ),
  );

  parts.push('## Gap gate');
  const [first] = report.gate;
  if (first === undefined) {
    parts.push('_No live runs yet._');
  } else {
    parts.push(
      `Per procedure version and declared llmModel, over the live runs (every agent but \`${SIM_AGENT}\`), at least ` +
        `${MIN_LIVE_RUNS} on each of the two landscapes, counts summed over the runs: ${thresholdText(first.thresholds)}. ` +
        (first.thresholds.confirmed
          ? '**fail** when a limit is missed, else **incomplete** with fewer runs, else **pass**.'
          : '**open**: the thresholds are proposed and wait for the owner, so no gate passes or fails.'),
    );
    parts.push(
      table(
        [
          'Procedure / landscapes / llmModel',
          'status',
          'runs',
          'planted reported',
          'more linked',
          'also reported',
          'false',
          'missing-info',
          'recall, gaps',
          'recall, base',
          'lower by',
        ],
        report.gate.map((g) => [
          gapGateLabel(g),
          g.status === 'open' ? 'thresholds open' : g.status,
          `${g.runs.gaps} + ${g.runs.base}`,
          formatMeasure(g.plantsReported),
          g.plantsLinked,
          `${g.notCounted.reported}/${g.notCounted.listed}`,
          formatMeasure(g.falseGaps),
          formatMeasure(g.missingInfo),
          formatMeasure(g.recall.gaps),
          formatMeasure(g.recall.base),
          formatDrop(g.recall.drop),
        ]),
      ),
    );
    const notes = report.gate
      .filter((g) => g.missed.length + g.incomplete.length > 0)
      .map((g) => `- ${gapGateLabel(g)}: ${[...g.missed, ...g.incomplete].join('; ')}`);
    if (notes.length > 0) parts.push(notes.join('\n'));
  }

  for (const s of report.scores) {
    parts.push(`### Gaps: ${title(s)}`);
    if (s.side === 'gaps') parts.push(plantLines(s));
    parts.push(falseLines(s));
  }
  return parts;
}
