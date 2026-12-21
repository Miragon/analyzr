// The holdout headline view (owner decision 33 „Auf Aggregate“, refined on
// 2026-12-06 „Nur Kennzahlen“): how the eval reports
// (eval/reports/{candidates,replay,placements,descriptive}.{md,json}) and the
// consoles of eval:candidates, eval:replay, eval:placements, eval:descriptive,
// eval:network (M5 §6.1, console only) and eval:live show a holdout landscape
// (split `holdout`) and every recording on one.
//
// An allow-list: each view below is built from scratch out of the full
// score, so nothing reaches a report or a console unless it is named here. A
// view shows the landscape id and split, a recording's label (file,
// procedure, agent, llmModel, landscape), a live gate's number of runs, each
// gate's status (pass, fail or incomplete) without its value, and the fixed
// headline ratios of its report, each rounded down to a bucket of five points
// ({@link bucket}) and shown only over at least {@link MIN_HEADLINE_ITEMS}
// items per denominator ({@link headlineBucket}). Nothing else: no other
// count, no per-type, per-tag, per-class, per-variant detail or per-item row
// or list, no unbucketed ratio or denominator, no what-if row, no live-gate or
// baseline number, no note with numbers. Gates and exit codes are decided on
// the full scores; only what is rendered changes. Dev landscapes and
// recordings render as before.
import type { LandscapeDescriptive, VariantName } from './descriptive-score.ts';
import type { LiveGate } from './live-gate.ts';
import type { LandscapeNetwork } from './network.ts';
import type { PlacementLiveGate } from './placement-live-gate.ts';
import type { PlacementReplayScore } from './placements-replay.ts';
import { scoredPlacements, type PlacementScore } from './placements-score.ts';
import { scoredProposals, type ReplayScore } from './replay-score.ts';
import { scoredPairs, type LandscapeScore } from './score.ts';

// ------------------------------------------------------------------ buckets

/** A ratio rounded down to five points: `from` ≤ ratio < `to` (1.0 in 0.95–1). */
export interface Bucket {
  from: number;
  to: number;
}

/** Buckets per unit: five points each. */
const BUCKETS = 20;
/** Absorbs the rounding of a ratio computed as n / d, so an exact bound like 17 / 20 stays in its own bucket. */
const EPSILON = 1e-9;

/**
 * Rounds a ratio down to its bucket of five points: 0 and 0.049999 → 0–0.05,
 * 0.05 → 0.05–0.1, 0.85 → 0.85–0.9; 1.0 falls in 0.95–1. `null` stays `null`.
 */
export function bucket(ratio: number | null): Bucket | null {
  if (ratio === null || Number.isNaN(ratio)) return null;
  const k = Math.min(BUCKETS - 1, Math.max(0, Math.floor(ratio * BUCKETS + EPSILON)));
  return { from: (k * 5) / 100, to: ((k + 1) * 5) / 100 };
}

/** A bucket as Markdown and the consoles show it, `80–85 %`; `–` for `null`. */
export function formatBucket(b: Bucket | null): string {
  return b === null ? '–' : `${Math.round(b.from * 100)}–${Math.round(b.to * 100)} %`;
}

// ------------------------------------------------------------ minimum items

/**
 * The least number of items each denominator of a headline ratio must count
 * for the ratio to show its bucket; below, it shows `null` („–“), as a ratio
 * without a denominator does. A bucket of five points over n / d spans d / 20
 * possible numerators: from 40 on every bucket holds at least two, below a
 * bucket can hold a single one (at d = 20 all but the top one do), and some
 * denominators are public (the golden files' sizes are in the docs, the rule
 * tier's acceptances follow from the models), so such a bucket would give the
 * exact count away. F1 needs both precision's and recall's denominators at 40
 * or more.
 */
export const MIN_HEADLINE_ITEMS = 40;

/** A headline ratio and the denominator(s) it is computed over (F1: precision's and recall's). */
export interface HeadlineRatio {
  ratio: number | null;
  of: readonly [number, ...number[]];
}

/** The bucket of a headline ratio; `null` when a denominator counts fewer than {@link MIN_HEADLINE_ITEMS} items. */
export function headlineBucket(r: HeadlineRatio): Bucket | null {
  return r.of.every((d) => d >= MIN_HEADLINE_ITEMS) ? bucket(r.ratio) : null;
}

// ---------------------------------------------------------------- headlines

/** A report's fixed headline ratios: JSON key → label (Markdown, console). */
type Headlines = Readonly<Record<string, string>>;

/** The buckets of a report's headline ratios, by JSON key. */
export type Headline<H extends Headlines> = { [K in keyof H]: Bucket | null };

/** eval:candidates: the ratios of the summary row. */
export const CANDIDATES_HEADLINES = {
  rulePrecision: 'rule-tier precision (accepted relations)',
  mustLinkInCandidates: 'must_link in rules ∪ candidates',
  mustLinkInKeyLexical: 'must_link in rules ∪ key/lexical',
  baselineRecall: 'baseline-label/1 must_link recall',
  baselinePrecision: 'baseline-label/1 precision',
} as const;

/** eval:placements: the ratios of the summary row. */
export const PLACEMENTS_HEADLINES = {
  baselineRecallAt1: 'baseline-prefix/1 recall@1',
  baselineRecallAt3: 'baseline-prefix/1 recall@3',
  baselinePrecisionAt1: 'baseline-prefix/1 precision@1',
  baselineAreaRecallAt1: 'baseline-prefix/1 area recall@1',
  noVotesRecallAt1: 'baseline-prefix/1 recall@1 without votes',
} as const;

/** eval:descriptive: the ratios of the summary rows, per variant. */
export const DESCRIPTIVE_HEADLINES = {
  mustLinkInCandidates: 'must_link in rules ∪ candidates',
  mustLinkInRuleTier: 'must_link in rule tier',
} as const;

/** eval:network (M5 §6.1): the ratios of a landscape's rule-tier network. */
export const NETWORK_HEADLINES = {
  edgesClear: 'edges crossing no foreign node box',
  focusReadableDesktop: 'processes with a readable focus view (1018 × 668)',
  focusReadablePhone: 'processes with a readable focus view (390 × 700)',
} as const;

/** eval:replay and eval:live, relations recordings: the ratios of the summary row. */
export const REPLAY_HEADLINES = {
  precision: 'precision',
  recall: 'recall',
  f1: 'F1',
  recallWithRules: 'recall ∪ rule-tier acceptances',
} as const;

/** eval:replay and eval:live, placement recordings: the ratios of the summary row. */
export const PLACEMENT_REPLAY_HEADLINES = {
  precision: 'precision',
  recall: 'recall',
  recallAt1: 'recall@1',
  recallAt3: 'recall@3',
  areaRecallAt1: 'area recall@1',
  f1: 'F1',
  trapRate: 'trap rate',
} as const;

/** The buckets of a report's headline ratios, each from its ratio and denominators ({@link headlineBucket}). */
function headline<H extends Headlines>(keys: H, ratios: { [K in keyof H]: HeadlineRatio }): Headline<H> {
  const out = {} as Headline<H>;
  for (const k of Object.keys(keys) as Array<keyof H>) out[k] = headlineBucket(ratios[k]);
  return out;
}

/** n / d over d items; `null` without items. */
const over = (n: number, d: number): HeadlineRatio => ({ ratio: d === 0 ? null : n / d, of: [d] });

// -------------------------------------------------------------------- views

export type GateStatus = 'pass' | 'fail' | 'incomplete';

/** A gate of a holdout landscape: its status, not its value or target. */
export interface HoldoutGate {
  id: string;
  title: string;
  status: GateStatus;
}

const status = (pass: boolean): 'pass' | 'fail' => (pass ? 'pass' : 'fail');

export interface CandidatesHoldoutView {
  name: string;
  split: 'holdout';
  status: 'pass' | 'fail';
  gates: HoldoutGate[];
  headline: Headline<typeof CANDIDATES_HEADLINES>;
}

/** A holdout landscape of eval:candidates. */
export function candidatesHoldoutView(s: LandscapeScore): CandidatesHoldoutView {
  // Recall and coverage run over the expected must_link entries.
  const mustLink = s.counts.expected.must_link;
  const { keyLexical, baseline } = s.systems;
  return {
    name: s.name,
    split: 'holdout',
    status: status(s.pass),
    gates: s.gates.map((g) => ({ id: g.id, title: g.title, status: status(g.pass) })),
    headline: headline(CANDIDATES_HEADLINES, {
      // Over the rule tier's accepted relations.
      rulePrecision: { ratio: s.ruleTier.precision, of: [s.ruleTier.accepted] },
      // The gate's ratio: must_link entries among rules ∪ candidates.
      mustLinkInCandidates: over(mustLink - s.mustLinkMissed.length, mustLink),
      mustLinkInKeyLexical: { ratio: keyLexical.recall, of: [mustLink] },
      baselineRecall: { ratio: baseline.recall, of: [mustLink] },
      // Over the baseline's scored pairs (may_link is neutral).
      baselinePrecision: { ratio: baseline.precision, of: [scoredPairs(baseline)] },
    }),
  };
}

export interface PlacementsHoldoutView {
  name: string;
  split: 'holdout';
  status: 'pass' | 'fail';
  gates: HoldoutGate[];
  headline: Headline<typeof PLACEMENTS_HEADLINES>;
}

/** A holdout landscape of eval:placements. */
export function placementsHoldoutView(s: PlacementScore): PlacementsHoldoutView {
  const b = s.systems.baseline;
  const noVotes = s.systems.baselineNoVotes;
  return {
    name: s.name,
    split: 'holdout',
    status: status(s.pass),
    gates: s.gates.map((g) => ({ id: g.id, title: g.title, status: status(g.pass) })),
    // Recall over the golden processes, precision over the scored top-1 proposals.
    headline: headline(PLACEMENTS_HEADLINES, {
      baselineRecallAt1: { ratio: b.leaf.at1?.recall ?? null, of: [b.leaf.processes] },
      baselineRecallAt3: { ratio: b.leaf.at3?.recall ?? null, of: [b.leaf.processes] },
      baselinePrecisionAt1: { ratio: b.leaf.at1?.precision ?? null, of: [b.leaf.at1 ? scoredPlacements(b.leaf.at1) : 0] },
      baselineAreaRecallAt1: { ratio: b.area.at1?.recall ?? null, of: [b.area.processes] },
      noVotesRecallAt1: { ratio: noVotes.leaf.at1?.recall ?? null, of: [noVotes.leaf.processes] },
    }),
  };
}

export interface DescriptiveHoldoutView {
  name: string;
  split: 'holdout';
  variants: Array<{ variant: VariantName; headline: Headline<typeof DESCRIPTIVE_HEADLINES> }>;
}

/** A holdout landscape of eval:descriptive (no gates: report only). */
export function descriptiveHoldoutView(l: LandscapeDescriptive): DescriptiveHoldoutView {
  return {
    name: l.name,
    split: 'holdout',
    variants: l.variants.map((v) => ({
      variant: v.variant,
      // Coverage over the expected must_link entries.
      headline: headline(DESCRIPTIVE_HEADLINES, {
        mustLinkInCandidates: over(v.mustLink.covered, v.mustLink.total),
        mustLinkInRuleTier: over(v.mustLink.rules, v.mustLink.total),
      }),
    })),
  };
}

export interface NetworkHoldoutView {
  name: string;
  split: 'holdout';
  status: 'pass' | 'fail';
  gates: HoldoutGate[];
  headline: Headline<typeof NETWORK_HEADLINES>;
}

/**
 * A holdout landscape of eval:network: each check's status (G1 to G6 and
 * determinism, on the rule tier's network, the only variant a holdout runs)
 * and the three ratios: the laid-out edges that cross no foreign node box
 * (none when the overview is above the cap and not drawn), and the processes
 * whose focus view is readable on each canvas.
 */
export function networkHoldoutView(l: LandscapeNetwork): NetworkHoldoutView {
  const rules = l.variants.find((v) => v.variant === 'rules');
  const drawing = rules?.drawing ?? null;
  const edges = rules?.overview.edges ?? 0;
  return {
    name: l.name,
    split: 'holdout',
    status: status(l.pass),
    gates: l.variants.filter((v) => v.gated).flatMap((v) => v.checks.map((c) => ({ id: c.id, title: c.title, status: status(c.pass) }))),
    headline: headline(NETWORK_HEADLINES, {
      edgesClear: drawing === null ? { ratio: null, of: [0] } : over(edges - drawing.crossing, edges),
      focusReadableDesktop: over(rules?.focus.desktop.readable ?? 0, rules?.focus.desktop.processes ?? 0),
      focusReadablePhone: over(rules?.focus.phone.readable ?? 0, rules?.focus.phone.processes ?? 0),
    }),
  };
}

/** A recording's label: what names it, no number of it. */
interface RecordingLabel {
  file: string;
  procedure: string;
  agent: string;
  llmModel: string;
  landscape: string;
  split: 'holdout';
}

const labelOf = (s: Omit<RecordingLabel, 'split'>): RecordingLabel => ({
  file: s.file,
  procedure: s.procedure,
  agent: s.agent,
  llmModel: s.llmModel,
  landscape: s.landscape,
  split: 'holdout',
});

export interface ReplayHoldoutView extends RecordingLabel {
  headline: Headline<typeof REPLAY_HEADLINES>;
}

/** A relations recording on a holdout landscape (eval:replay, eval:live). */
export function replayHoldoutView(s: ReplayScore): ReplayHoldoutView {
  const o = s.overall;
  // Precision over the scored proposals (may_link is neutral), recall over the expected must_link entries.
  const proposals = scoredProposals(o, s.closedWorld);
  return {
    ...labelOf(s),
    headline: headline(REPLAY_HEADLINES, {
      precision: { ratio: o.precision, of: [proposals] },
      recall: { ratio: o.recall, of: [o.mustLink] },
      f1: { ratio: o.f1, of: [proposals, o.mustLink] },
      recallWithRules: { ratio: s.withRules.recall, of: [s.withRules.mustLink] },
    }),
  };
}

export interface PlacementReplayHoldoutView extends RecordingLabel {
  headline: Headline<typeof PLACEMENT_REPLAY_HEADLINES>;
}

/** A placement recording on a holdout landscape (eval:replay, eval:live); no baseline rows. */
export function placementReplayHoldoutView(s: PlacementReplayScore): PlacementReplayHoldoutView {
  const n = s.numbers;
  const { leaf, area } = s.system;
  // Precision over the scored placements (may and coarse are neutral), recall over the golden
  // processes, the trap rate over the processes with a must_not.
  const placements = scoredPlacements(leaf.all);
  return {
    ...labelOf(s),
    headline: headline(PLACEMENT_REPLAY_HEADLINES, {
      precision: { ratio: n.precision, of: [placements] },
      recall: { ratio: n.recall, of: [leaf.processes] },
      recallAt1: { ratio: n.recallAt1, of: [leaf.processes] },
      recallAt3: { ratio: n.recallAt3, of: [leaf.processes] },
      areaRecallAt1: { ratio: n.areaRecallAt1, of: [area.processes] },
      f1: { ratio: n.f1, of: [placements, leaf.processes] },
      trapRate: { ratio: n.trapRate, of: [leaf.withTraps] },
    }),
  };
}

/** A live gate (relations or placements) on a holdout landscape: status and runs only. */
export interface LiveGateHoldoutView {
  procedure: string;
  landscape: string;
  llmModel: string;
  split: 'holdout';
  status: GateStatus;
  runs: number;
}

export function liveGateHoldoutView(g: LiveGate | PlacementLiveGate): LiveGateHoldoutView {
  return {
    procedure: g.procedure,
    landscape: g.landscape,
    llmModel: g.llmModel,
    split: 'holdout',
    status: g.status,
    runs: g.runs,
  };
}

/** The auto-accept what-if of a holdout recording: its label, no rows. */
export type WhatIfHoldoutView = RecordingLabel;

export function whatIfHoldoutView(w: Omit<RecordingLabel, 'split'>): WhatIfHoldoutView {
  return labelOf(w);
}

/**
 * Whether a rendered entry is a holdout view. Every holdout entry of a
 * rendered report is one (the report modules build them), so this narrows a
 * `DevScore | HoldoutView` union.
 */
export function isHoldout<T extends { split: string }>(x: T): x is Extract<T, { split: 'holdout' }> {
  return x.split === 'holdout';
}

/** The full score for a dev entry, the view for a holdout one. */
export function viewOf<T extends { split: string }, V>(s: T, view: (s: T) => V): T | V {
  return s.split === 'holdout' ? view(s) : s;
}

// ------------------------------------------------------------------- render

/** What a holdout landscape's section says in place of everything it leaves out (no numbers). */
export const HOLDOUT_NOTE =
  'holdout: only the gate status and the headline ratios, rounded down to ranges of five points, ' +
  '„–“ over too few items (eval/README.md, holdout hygiene)';
/** The same for a section without gates: a recording on a holdout landscape, eval:descriptive. */
export const RATIOS_HOLDOUT_NOTE =
  'holdout: only the headline ratios, rounded down to ranges of five points, „–“ over too few items ' +
  '(eval/README.md, holdout hygiene)';
/** Below a table with holdout rows. */
export const HOLDOUT_ROWS_NOTE =
  'Holdout rows show the headline ratios as ranges of five points („–“ over too few items) and no counts ' +
  '(eval/README.md, holdout hygiene).';
/** What a holdout live gate shows. */
export const LIVE_GATE_HOLDOUT_NOTE = 'Holdout gates show their status and runs only (eval/README.md, holdout hygiene).';
/** What the auto-accept what-if says for a holdout recording. */
export const WHAT_IF_HOLDOUT_NOTE = 'no what-if rows for the holdout (eval/README.md, holdout hygiene)';

const cell = (s: string | number): string => String(s).replaceAll('|', '\\|');

function table(header: string[], rows: Array<Array<string | number>>): string {
  return [
    `| ${header.map(cell).join(' | ')} |`,
    `|${header.map((_, i) => (i === 0 ? '---' : '--:')).join('|')}|`,
    ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`),
  ].join('\n');
}

/** A gate status as the report tables show it. */
export const statusCell = (s: GateStatus): string => (s === 'fail' ? '**FAIL**' : s);

/** The gates of a holdout landscape: title and status. */
export function gateTable(gates: readonly HoldoutGate[]): string {
  return table(['Gate', 'Result'], gates.map((g) => [g.title, statusCell(g.status)]));
}

/** The headline ratios of a holdout entry as a table: label and range. */
export function headlineTable<H extends Headlines>(labels: H, h: Headline<H>): string {
  return table(
    ['Headline ratio', 'Range'],
    (Object.keys(labels) as Array<keyof H>).map((k) => [labels[k] as string, formatBucket(h[k])]),
  );
}

/** The headline ratios in one console line: `precision 60–65 %, recall 80–85 %`. */
export function headlineText<H extends Headlines>(labels: H, h: Headline<H>): string {
  return (Object.keys(labels) as Array<keyof H>).map((k) => `${labels[k] as string} ${formatBucket(h[k])}`).join(', ');
}

/** The console lines of a holdout landscape with gates (eval:candidates, eval:placements). */
export function gateConsoleLines<H extends Headlines>(
  v: { name: string; split: 'holdout'; status: 'pass' | 'fail'; gates: readonly HoldoutGate[]; headline: Headline<H> },
  labels: H,
): string[] {
  return [
    `${v.name} (${v.split}): ${v.status === 'pass' ? 'pass' : 'FAIL'}`,
    ...v.gates.map((g) => `  ${g.status === 'pass' ? 'ok  ' : 'FAIL'} ${g.title}`),
    `       headline: ${headlineText(labels, v.headline)}`,
  ];
}

/** A holdout live gate in one console line: `live gate <label> (holdout): PASS; 3 runs`. */
export function liveGateHoldoutLine(prefix: string, g: LiveGateHoldoutView): string {
  return (
    `${prefix} ${g.procedure} / ${g.landscape} / ${g.llmModel} (${g.split}): ` +
    `${g.status === 'pass' ? 'pass' : g.status.toUpperCase()}; ${g.runs} ${g.runs === 1 ? 'run' : 'runs'} ` +
    '(holdout: status and runs only)'
  );
}
