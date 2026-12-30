// The gap gate (M6 §4.7): may agents be asked for gaps, judged by live runs
// on a gap landscape and on its base? A pure function over gap scores, shared
// by eval:live and the "Gaps" section of eval:replay.
//
// Live runs count as in the live gate (every agent but `agent-sim`, one file
// per run), grouped by procedure version, gap landscape and declared
// `llmModel`, at least MIN_LIVE_RUNS on each of the two landscapes. Counts are
// summed over the runs before they are divided, so a run with two gaps does
// not weigh as much as one with twenty. The four measures:
//
//   measure          landscape      numerator                       denominator
//   plantsReported   gap landscape  counting plants reported (a     counting plants
//                                   fitting gap or a                × runs
//                                   `missing-info` no-link)
//   falseGaps        base           gaps neither planted nor        stored gaps
//                                   natural
//   missingInfo      base           pairs no-linked `missing-info`  pairs no-linked
//                                   in at least one task
//   recallDrop       both           shared required pairs proposed on the base minus on the
//                                   gap landscape, each over shared pairs × runs
//
// Plants that do not count (`counts: false` in expected-gaps.yaml) are in none
// of them: `notCounted` shows how many were reported all the same.
//
// No gap means none is false, and no no-link that none is one too many: an
// empty denominator of these two meets its limit. A gate is `open` until the
// owner confirms the thresholds: it shows the measures, never counts as
// passed and fails nothing.
import type { GapScore } from './gap-score.ts';
import { MAX_RECALL_DROP, MIN_LIVE_RUNS, isLiveRun } from './live-gate.ts';
import { formatRatio } from './score.ts';

export interface GapThresholds {
  /** The owner said yes to these numbers. Until then the gate stays open. */
  confirmed: boolean;
  /** At least this share of the counting plants reported. */
  plantsReported: number;
  /** At most this share of the gaps on the base false. */
  falseGaps: number;
  /** At most this share of the no-links on the base coded `missing-info`. */
  missingInfo: number;
  /** At most this much less recall over the shared pairs on the gap landscape. */
  recallDrop: number;
}

/** The proposed thresholds (M6 §8 "S7 step 6 as delivered"); the owner confirms or changes them after the first runs. */
export const GAP_THRESHOLDS: GapThresholds = {
  confirmed: false,
  plantsReported: 0.8,
  falseGaps: 0.15,
  missingInfo: 0.1,
  recallDrop: MAX_RECALL_DROP,
};

/** Tolerance of the comparisons: a ratio exactly at its limit meets it despite rounding. */
const EPSILON = 1e-9;

export interface GapMeasure {
  count: number;
  of: number;
  /** null for an empty denominator. */
  ratio: number | null;
}

export type GapGateStatus = 'open' | 'pass' | 'fail' | 'incomplete';

export interface GapGate {
  /** `<id>@<version>`. */
  procedure: string;
  llmModel: string;
  gapLandscape: string;
  base: string;
  split: 'dev';
  status: GapGateStatus;
  /** Live runs on each landscape. */
  runs: { gaps: number; base: number };
  plantsReported: GapMeasure;
  /** Counting plants not reported whose pair was proposed all the same, over the runs: no measure either. */
  plantsLinked: number;
  /** The plants that do not count, over the runs: no measure, so no limit. */
  notCounted: GapScore['notCounted'];
  falseGaps: GapMeasure;
  missingInfo: GapMeasure;
  recall: { base: GapMeasure; gaps: GapMeasure; /** Base minus gap landscape; null without runs on both. */ drop: number | null };
  /** The limits the measures miss, whatever the status. */
  missed: string[];
  /** What is not there to judge yet. */
  incomplete: string[];
  thresholds: GapThresholds;
  /** The recordings it counts, sorted. */
  files: string[];
}

const measure = (count: number, of: number): GapMeasure => ({ count, of, ratio: of === 0 ? null : count / of });
const sum = <T>(items: readonly T[], value: (item: T) => number): number => items.reduce((n, x) => n + value(x), 0);
const byString = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const percent = (x: number): string => `${Math.round(x * 100)} %`;

/** `7/8 (87.5 %)`; `0/0 (–)` for an empty denominator. */
export const formatMeasure = (m: GapMeasure): string => `${m.count}/${m.of} (${m.ratio === null ? '–' : formatRatio(m.ratio)})`;

/** `also 2/6 not counted`: the plants that do not count, reported of listed; without a ratio, since it is no measure. */
export const formatNotCounted = (n: GapScore['notCounted']): string => `also ${n.reported}/${n.listed} not counted`;

/** `2 more linked`: the plants not reported whose pair was proposed all the same; no measure. */
export const formatLinked = (n: number): string => `${n} more linked`;

/** `3.2 points`, negative when the gap landscape's recall is higher; `–` without runs on both. */
export const formatDrop = (drop: number | null): string => (drop === null ? '–' : `${(drop * 100).toFixed(1)} points`);

/** The gap gate of every procedure version, gap landscape and declared model with live runs, sorted. */
export function gapGates(scores: readonly GapScore[], thresholds: GapThresholds = GAP_THRESHOLDS): GapGate[] {
  const groups = Map.groupBy(scores.filter(isLiveRun), (s) => `${s.procedure}\n${s.gapLandscape}\n${s.llmModel}`);
  const gates: GapGate[] = [];
  for (const group of groups.values()) {
    const [first] = group;
    if (!first) continue;
    const onGaps = group.filter((s) => s.side === 'gaps');
    const onBase = group.filter((s) => s.side === 'base');
    const recallOn = (runs: readonly GapScore[]) => measure(sum(runs, (s) => s.shared.found), sum(runs, (s) => s.shared.pairs));
    const recall = { base: recallOn(onBase), gaps: recallOn(onGaps) };
    const drop = recall.base.ratio === null || recall.gaps.ratio === null ? null : recall.base.ratio - recall.gaps.ratio;
    const plantsReported = measure(sum(onGaps, (s) => s.plantsReported), sum(onGaps, (s) => s.plantsCounted));
    const notCounted = {
      listed: sum(onGaps, (s) => s.notCounted.listed),
      reported: sum(onGaps, (s) => s.notCounted.reported),
    };
    const plantsLinked = sum(onGaps, (s) => s.plantsLinked);
    const falseGaps = measure(sum(onBase, (s) => s.false.length), sum(onBase, (s) => s.gaps));
    const missingInfo = measure(sum(onBase, (s) => s.missingInfo.pairs), sum(onBase, (s) => s.missingInfo.noLinks));

    const missed: string[] = [];
    const t = thresholds;
    if (plantsReported.ratio !== null && plantsReported.ratio < t.plantsReported - EPSILON) {
      missed.push(`planted gaps reported ${formatMeasure(plantsReported)}, at least ${percent(t.plantsReported)} wanted`);
    }
    if (falseGaps.ratio !== null && falseGaps.ratio > t.falseGaps + EPSILON) {
      missed.push(`false gaps ${formatMeasure(falseGaps)}, at most ${percent(t.falseGaps)} allowed`);
    }
    if (missingInfo.ratio !== null && missingInfo.ratio > t.missingInfo + EPSILON) {
      missed.push(`missing-info no-links ${formatMeasure(missingInfo)}, at most ${percent(t.missingInfo)} allowed`);
    }
    if (drop !== null && drop > t.recallDrop + EPSILON) {
      missed.push(`recall over the shared pairs ${formatDrop(drop)} lower, at most ${Math.round(t.recallDrop * 100)} allowed`);
    }
    const incomplete = [
      [first.gapLandscape, onGaps.length] as const,
      [first.base, onBase.length] as const,
    ].flatMap(([name, n]) => (n < MIN_LIVE_RUNS ? [`${n} of ${MIN_LIVE_RUNS} runs on ${name}`] : []));

    gates.push({
      procedure: first.procedure,
      llmModel: first.llmModel,
      gapLandscape: first.gapLandscape,
      base: first.base,
      split: 'dev',
      status: !t.confirmed ? 'open' : missed.length > 0 ? 'fail' : incomplete.length > 0 ? 'incomplete' : 'pass',
      runs: { gaps: onGaps.length, base: onBase.length },
      plantsReported,
      plantsLinked,
      notCounted,
      falseGaps,
      missingInfo,
      recall: { ...recall, drop },
      missed,
      incomplete,
      thresholds: t,
      files: group.map((s) => s.file).sort(byString),
    });
  }
  return gates.sort(
    (a, b) => byString(a.procedure, b.procedure) || byString(a.gapLandscape, b.gapLandscape) || byString(a.llmModel, b.llmModel),
  );
}

/** The group of a gate: `<procedure>@<version> / <gap landscape> and <base> / <llmModel>`. */
export const gapGateLabel = (g: Pick<GapGate, 'procedure' | 'gapLandscape' | 'base' | 'llmModel'>): string =>
  `${g.procedure} / ${g.gapLandscape} and ${g.base} / ${g.llmModel}`;

const STATUS: Record<GapGateStatus, string> = {
  open: 'thresholds open',
  pass: 'pass',
  fail: 'FAIL',
  incomplete: 'INCOMPLETE',
};

/** One console line per gate, plus what is missing or misses its limit. */
export function formatGapGate(g: GapGate): string {
  const head =
    `gap gate ${gapGateLabel(g)}: ${STATUS[g.status]}; ${g.runs.gaps} and ${g.runs.base} runs; ` +
    `planted reported ${formatMeasure(g.plantsReported)}, ${formatLinked(g.plantsLinked)}, ${formatNotCounted(g.notCounted)}, ` +
    `false ${formatMeasure(g.falseGaps)}, missing-info ${formatMeasure(g.missingInfo)}, ` +
    `recall over the shared pairs ${formatMeasure(g.recall.gaps)} against ${formatMeasure(g.recall.base)}, ${formatDrop(g.recall.drop)} lower`;
  return [head, ...g.missed, ...g.incomplete].map((line, i) => (i === 0 ? line : `  - ${line}`)).join('\n');
}
