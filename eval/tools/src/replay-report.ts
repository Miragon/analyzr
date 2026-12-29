// Renders eval:replay scores as Markdown (eval/reports/replay.md).
// Deterministic: no timestamps, stable order. A recording on a holdout
// landscape, its live gate and its what-if are rendered from their headline
// views only (holdout.ts; replayView).
import {
  renderRelationWhatIf,
  type AutoAcceptWhatIf,
  type AutoAcceptWhatIfView,
} from './auto-accept-whatif.ts';
import { renderGapSections, type GapReport } from './gap-report.ts';
import {
  HOLDOUT_ROWS_NOTE,
  LIVE_GATE_HOLDOUT_NOTE,
  RATIOS_HOLDOUT_NOTE,
  REPLAY_HEADLINES,
  formatBucket,
  headlineTable,
  headlineText,
  isHoldout,
  liveGateHoldoutView,
  replayHoldoutView,
  viewOf,
  whatIfHoldoutView,
  type LiveGateHoldoutView,
  type ReplayHoldoutView,
} from './holdout.ts';
import type { ExpectedRelation } from './landscape.ts';
import {
  MAX_RECALL_DROP,
  MIN_LIVE_RUNS,
  SIM_AGENT,
  baselineLabel,
  gateLabel,
  type LiveGate,
} from './live-gate.ts';
import {
  placementReplayView,
  renderPlacementReplaySections,
  type PlacementReplayReport,
  type PlacementReplayReportView,
} from './placements-replay-report.ts';
import { formatRatio } from './score.ts';
import {
  HIGH_CONFIDENCE,
  type Metrics,
  type PairClass,
  type ProposedPair,
  type ReplayScore,
} from './replay-score.ts';

/** The full scores and gates. */
export interface ReplayReport {
  /** The relations recordings. */
  recordings: ReplayScore[];
  /** The live gate of every procedure version, landscape and declared model with live runs (`liveGates`). */
  liveGate: LiveGate[];
  /** The placement recordings (M4b); left out when there are none, so a relations-only report is unchanged. */
  placements?: PlacementReplayReport;
  /** What owner auto-accept rules would have accepted (owner decision 19; report only). */
  autoAcceptWhatIf?: AutoAcceptWhatIf;
  /** What agents say is missing (M6 §4.7); left out until a recording speaks of gaps. Never a holdout's. */
  gaps?: GapReport;
}

/** The report as written (replay.json) and printed: holdout recordings, gates and what-ifs as their views. */
export interface ReplayReportView {
  recordings: Array<ReplayScore | ReplayHoldoutView>;
  liveGate: Array<LiveGate | LiveGateHoldoutView>;
  placements?: PlacementReplayReportView;
  autoAcceptWhatIf?: AutoAcceptWhatIfView;
  gaps?: GapReport;
}

/** The report as written and printed ({@link ReplayReportView}). */
export function replayView(report: ReplayReport): ReplayReportView {
  const view: ReplayReportView = {
    recordings: report.recordings.map((s) => viewOf(s, replayHoldoutView)),
    liveGate: report.liveGate.map((g) => viewOf(g, liveGateHoldoutView)),
  };
  if (report.placements) view.placements = placementReplayView(report.placements);
  if (report.autoAcceptWhatIf) {
    const w = report.autoAcceptWhatIf;
    view.autoAcceptWhatIf = {
      thresholds: w.thresholds,
      relations: w.relations.map((x) => viewOf(x, whatIfHoldoutView)),
      placements: w.placements.map((x) => viewOf(x, whatIfHoldoutView)),
    };
  }
  if (report.gaps) view.gaps = report.gaps;
  return view;
}

/** One console line per scored recording (eval:replay, eval:live); a holdout recording's headline ranges only. */
export function scoreLine(s: ReplayScore | ReplayHoldoutView): string {
  if (isHoldout(s)) return `${s.file}: ${s.split}; ${headlineText(REPLAY_HEADLINES, s.headline)}`;
  return (
    `${s.file}: ${s.tasks.lines} tasks, ${s.pairs} pairs; precision ${formatRatio(s.overall.precision)}, ` +
    `recall ${formatRatio(s.overall.recall)} (∪ rules ${formatRatio(s.withRules.recall)}), ` +
    `F1 ${formatRatio(s.overall.f1)}; must_not_link ${s.mustNotLinkHits.length} ` +
    `(${s.mustNotLinkHighConfidence} at ≥ ${HIGH_CONFIDENCE}); ${s.questions.pairs} questions; ` +
    `${s.pairsJudgedTwice} judged twice${s.uncovered === null ? '' : `, ${s.uncovered} uncovered`}`
  );
}

/** `uncovered` in a table: `–` for results that do not report it (before analyzr-relations@0.2.0). */
const uncoveredCell = (s: ReplayScore): string | number => s.uncovered ?? '–';

const cell = (s: string | number): string => String(s).replaceAll('|', '\\|');

function table(header: string[], rows: Array<Array<string | number>>): string {
  return [
    `| ${header.map(cell).join(' | ')} |`,
    `|${header.map((_, i) => (i === 0 ? '---' : '--:')).join('|')}|`,
    ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`),
  ].join('\n');
}

const of = (n: number, d: number): string => (d === 0 ? '–' : `${n}/${d}`);

const CLASSES: PairClass[] = ['must_link', 'may_link', 'must_not_link', 'unlisted', 'same_process'];

function metricRow(label: string, m: Metrics): Array<string | number> {
  return [
    label,
    of(m.found, m.mustLink),
    formatRatio(m.recall),
    formatRatio(m.precision),
    formatRatio(m.f1),
    m.mustNotLink,
    m.mayLink,
    m.unlisted,
    m.sameProcess,
  ];
}

const METRIC_HEADER = [
  '',
  'must_link found',
  'recall',
  'precision',
  'F1',
  'must_not_link',
  'may_link',
  'unlisted',
  'same process',
];
/** Tags come from expected entries only: no unlisted or same-process columns. */
const TAG_HEADER = METRIC_HEADER.slice(0, -2);

function pairList(items: readonly ProposedPair[]): string {
  if (items.length === 0) return '_none_';
  return items
    .map(
      (p) =>
        `- \`${p.type}\` ${p.from} → ${p.to} (confidence ${p.confidence.toFixed(2)}` +
        `${p.question ? ', with a question' : ''}${p.tags.length > 0 ? `; ${p.tags.join(', ')}` : ''})`,
    )
    .join('\n');
}

function relationList(items: readonly ExpectedRelation[]): string {
  if (items.length === 0) return '_none_';
  return items.map((r) => `- \`${r.type}\` ${r.from} → ${r.to} (${r.tags.join(', ')})`).join('\n');
}

const counts = (r: Record<string, number>): string =>
  Object.entries(r)
    .map(([k, v]) => `${k} ${v}`)
    .join(', ') || 'none';

function title(s: Pick<ReplayScore, 'procedure' | 'agent' | 'llmModel' | 'landscape'>): string {
  return `${s.procedure} / ${s.agent} / ${s.llmModel} / ${s.landscape}`;
}

function section(s: ReplayScore): string {
  const parts: string[] = [];
  parts.push(`## ${title(s)}`);
  const invalid = Object.values(s.items.invalid).reduce((a, b) => a + b, 0);
  parts.push(
    `\`${s.file}\` · ${s.split}${s.closedWorld ? ', closed world' : ''} · ${s.tasks.lines} tasks on ` +
      `${s.tasks.models} of ${s.tasks.landscapeModels} models (${s.tasks.submitted} submitted, ` +
      `${s.tasks.dryRun} dry run, ${s.tasks.failed} failed) · ${s.items.total} proposals ` +
      `(outcomes: ${counts(s.items.outcomes)}; invalid ${invalid}${invalid > 0 ? `: ${counts(s.items.invalid)}` : ''}) ` +
      `on ${s.pairs} distinct pairs.`,
  );
  parts.push(
    `Judge each pair once: ${s.pairsJudgedTwice} ${s.pairsJudgedTwice === 1 ? 'pair' : 'pairs'} judged (proposed or ` +
      'no-linked) in the tasks of more than one model; ' +
      (s.uncovered === null
        ? 'uncovered pairs not reported (results before analyzr-relations@0.2.0).'
        : `${s.uncovered} assigned ${s.uncovered === 1 ? 'pair' : 'pairs'} left uncovered.`),
  );
  parts.push(
    table(METRIC_HEADER, [
      metricRow('proposals', s.overall),
      metricRow('proposals ∪ rule-tier acceptances', s.withRules),
    ]),
  );
  parts.push('### By relation type');
  parts.push(
    table(
      METRIC_HEADER,
      Object.entries(s.byType).map(([k, m]) => metricRow(k, m)),
    ),
  );
  parts.push('### By tag');
  parts.push(
    'Only expected entries carry tags, so precision within a tag counts must_not_link hits, not unlisted pairs.',
  );
  parts.push(
    table(
      TAG_HEADER,
      Object.entries(s.byTag).map(([k, m]) => metricRow(k, m).slice(0, -2)),
    ),
  );
  parts.push('### Questions and no-links');
  parts.push(
    table(
      ['', ...CLASSES],
      [
        [`questions (${s.questions.pairs} pairs)`, ...CLASSES.map((c) => s.questions.byClass[c])],
        [`no-links (${s.noLinks.pairs} pairs)`, ...CLASSES.map((c) => s.noLinks.byClass[c])],
      ],
    ),
  );
  parts.push('### must_not_link proposed');
  parts.push(
    `${s.mustNotLinkHits.length} hits, ${s.mustNotLinkHighConfidence} with confidence ≥ ${HIGH_CONFIDENCE} ` +
      '(the live gate allows none).',
  );
  parts.push(pairList(s.mustNotLinkHits));
  parts.push('### Unlisted and same-process proposals');
  parts.push(pairList(s.unlistedPairs));
  parts.push('### must_link missed (neither proposed nor accepted by the rule tier)');
  parts.push(relationList(s.missed));
  parts.push('### must_link judged unrelated (no-links)');
  parts.push(relationList(s.noLinks.onMustLink));
  return parts.join('\n\n');
}

function holdoutSection(v: ReplayHoldoutView): string {
  return [
    `## ${title(v)}`,
    `\`${v.file}\` · ${v.split}`,
    `_${RATIOS_HOLDOUT_NOTE}._`,
    headlineTable(REPLAY_HEADLINES, v.headline),
  ].join('\n\n');
}

function holdoutRow(v: ReplayHoldoutView): Array<string | number> {
  const h = v.headline;
  return [
    title(v),
    v.split,
    '–',
    '–',
    formatBucket(h.precision),
    formatBucket(h.recall),
    formatBucket(h.f1),
    formatBucket(h.recallWithRules),
    '–',
    '–',
    '–',
    '–',
    '–',
    '–',
  ];
}

function liveGateSection(gates: ReadonlyArray<LiveGate | LiveGateHoldoutView>): string {
  const parts: string[] = [];
  parts.push('## Live gate');
  parts.push(
    `Per procedure version, landscape and declared llmModel, over the live runs (every agent but ` +
      `\`${SIM_AGENT}\`, one recording per run): **fail** if a run proposes a must_not_link pair with confidence ` +
      `≥ ${HIGH_CONFIDENCE} or the mean recall is more than ${MAX_RECALL_DROP * 100} points below the baseline (the ` +
      'mean recall of the live runs of the highest earlier version of the procedure on that landscape with the same ' +
      `llmModel, else the \`${SIM_AGENT}\` recordings of the same version, whatever their model); else ` +
      `**incomplete** with fewer than ${MIN_LIVE_RUNS} runs or without a baseline; else **pass**. Recall and ` +
      "precision are the proposals' (without the rule tier), averaged over the runs.",
  );
  if (gates.length === 0) {
    parts.push('_No live runs yet._');
    return parts.join('\n\n');
  }
  parts.push(
    table(
      [
        'Procedure / landscape / llmModel',
        'split',
        'status',
        'runs',
        'precision',
        'recall',
        'F1',
        'baseline recall',
        'baseline',
        `must_not_link ≥ ${HIGH_CONFIDENCE}`,
      ],
      gates.map((g) =>
        isHoldout(g)
          ? [gateLabel(g), g.split, g.status, g.runs, '–', '–', '–', '–', '–', '–']
          : [
              gateLabel(g),
              g.split,
              g.status,
              g.runs,
              formatRatio(g.precision),
              formatRatio(g.recall),
              formatRatio(g.f1),
              formatRatio(g.baseline.recall),
              baselineLabel(g.baseline),
              g.mustNotLinkHighConfidence,
            ],
      ),
    ),
  );
  if (gates.some(isHoldout)) parts.push(LIVE_GATE_HOLDOUT_NOTE);
  const reasons = gates
    .filter((g): g is LiveGate => !isHoldout(g))
    .filter((g) => g.reasons.length > 0)
    .map((g) => `- ${gateLabel(g)}: ${g.status}: ${g.reasons.join('; ')}`);
  if (reasons.length > 0) parts.push(reasons.join('\n'));
  return parts.join('\n\n');
}

/** replay.md from the full scores; holdout recordings, gates and what-ifs only through their views. */
export function renderReplayMarkdown(full: ReplayReport): string {
  const report = replayView(full);
  const parts: string[] = [];
  parts.push('# eval:replay');
  parts.push(
    'Generated by `pnpm eval:replay` (eval/tools/src/replay.ts); do not edit. Scores the recorded ' +
      'submissions in `eval/recordings` (CONCEPT §7: `<procedure>@<version>/<agent>/<llmModel>/<landscape>.jsonl`) ' +
      "against each landscape's `expected.yaml`. The agent's link set is the union of the valid proposals of " +
      'all its submissions, by `(from, to)`. Precision counts must_not_link, same-process and (closed world) ' +
      'unlisted pairs as false positives; may_link pairs are neutral. Recall counts must_link pairs; ' +
      '"∪ rule-tier acceptances" adds the unambiguous calls the rule tier accepts at ingest, which agents ' +
      'do not propose again. "judged twice" counts the pairs judged (a valid proposal or no-link) in the tasks ' +
      'of more than one model, "uncovered" the assigned pairs the submissions left without a judgement (– for ' +
      'results before analyzr-relations@0.2.0, which do not report them).',
  );
  // The placement sections come after the relations sections, which stay as they were.
  const placements = report.placements?.recordings.length
    ? renderPlacementReplaySections(report.placements, report.autoAcceptWhatIf?.placements)
    : [];
  if (report.recordings.length === 0) {
    parts.push('_No recordings._');
    return `${[...parts, ...placements].join('\n\n')}\n`;
  }
  parts.push(
    table(
      [
        'Recording',
        'split',
        'tasks',
        'pairs',
        'precision',
        'recall',
        'F1',
        'recall ∪ rules',
        `must_not_link (≥ ${HIGH_CONFIDENCE})`,
        'questions',
        'no-links',
        'invalid',
        'judged twice',
        'uncovered',
      ],
      report.recordings.map((s) =>
        isHoldout(s)
          ? holdoutRow(s)
          : [
              title(s),
              s.split,
              s.tasks.lines,
              s.pairs,
              formatRatio(s.overall.precision),
              formatRatio(s.overall.recall),
              formatRatio(s.overall.f1),
              formatRatio(s.withRules.recall),
              `${s.mustNotLinkHits.length} (${s.mustNotLinkHighConfidence})`,
              s.questions.pairs,
              s.noLinks.pairs,
              Object.values(s.items.invalid).reduce((a, b) => a + b, 0),
              s.pairsJudgedTwice,
              uncoveredCell(s),
            ],
      ),
    ),
  );
  if (report.recordings.some(isHoldout)) parts.push(HOLDOUT_ROWS_NOTE);
  parts.push(liveGateSection(report.liveGate));
  for (const s of report.recordings) parts.push(isHoldout(s) ? holdoutSection(s) : section(s));
  if (report.autoAcceptWhatIf) parts.push(renderRelationWhatIf(report.autoAcceptWhatIf.relations));
  parts.push(...placements);
  if (report.gaps) parts.push(...renderGapSections(report.gaps));
  return `${parts.join('\n\n')}\n`;
}
