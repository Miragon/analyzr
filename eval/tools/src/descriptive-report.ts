// Renders eval:descriptive as Markdown (eval/reports/descriptive.md).
// Deterministic: no timestamps, stable order. A holdout landscape is rendered
// from its headline view only (holdout.ts): bucketed ratios per variant.
import { CLAIM_BUDGET_BYTES } from './claim-estimate.ts';
import { SOME_PARTNER, UNKNOWN_PARTNER } from './descriptive-context.ts';
import type { LandscapeDescriptive, VariantName, VariantResult } from './descriptive-score.ts';
import {
  DESCRIPTIVE_HEADLINES,
  HOLDOUT_ROWS_NOTE,
  RATIOS_HOLDOUT_NOTE,
  descriptiveHoldoutView,
  formatBucket,
  isHoldout,
  viewOf,
  type DescriptiveHoldoutView,
} from './holdout.ts';
import { formatRatio } from './score.ts';

/** The full scores. */
export interface DescriptiveReport {
  /** Report order: the unchanged models, the cumulative variants, own-words. */
  variants: VariantName[];
  budgetBytes: number;
  /** Tool behaviour the variants model, still to verify against real exports (M6 §3.8). */
  assumptions: string[];
  /** What facts v1 makes of the variants, apart from tool behaviour. */
  factsEffects: string[];
  landscapes: LandscapeDescriptive[];
}

/** The report as written (descriptive.json) and printed: a holdout landscape as its headline view. */
export interface DescriptiveReportView extends Omit<DescriptiveReport, 'landscapes'> {
  landscapes: Array<LandscapeDescriptive | DescriptiveHoldoutView>;
}

/** The report as written and printed ({@link DescriptiveReportView}). */
export function descriptiveView(report: DescriptiveReport): DescriptiveReportView {
  return { ...report, landscapes: report.landscapes.map((l) => viewOf(l, descriptiveHoldoutView)) };
}

/** What each variant changes (the cumulative ones on top of the previous one). */
export const VARIANT_DESCRIPTIONS: Readonly<Record<VariantName, string>> = {
  baseline: 'the corpus models unchanged (executable Camunda 7 and 8)',
  'engine-stripped':
    'Camunda namespaces (camunda, zeebe, modeler) and everything in them removed, so no engine is detected; a C8 call target ' +
    '(zeebe:calledElement) moves verbatim to the standard BPMN attribute calledElement (the optimistic case: the tool keeps it)',
  descriptive:
    'plus isExecutable="false"; call activities as collapsed subprocesses named exactly like the callee process (no call ' +
    'target; the exact name is the optimistic case); messages and signals without messageRef and signalRef (names only on ' +
    'labels), no bpmn:message and bpmn:signal definitions',
  pools:
    'plus every message endpoint without a message flow in its file gets a message flow to or from a black-box pool per ' +
    'partner; every event, send and receive task stays what it is. Partners are the processes the rule tier pairs the ' +
    'endpoint with by message name in the unchanged models, each pool named exactly like the partner\'s pool or process (the ' +
    `optimistic case); without such a pair, one pool „${UNKNOWN_PARTNER}“`,
  tasks:
    'plus those endpoints\' intermediate message throws and catches and send and receive tasks become plain tasks with the ' +
    'same message flows (a catch or receive task after an event-based gateway, and start, end and boundary events, stay events)',
  'no-docs': 'plus every bpmn:documentation removed',
  'own-words':
    'beside the cumulative variants, from engine-stripped: what `tasks` does, but no name of a subprocess or pool is copied from ' +
    'a stripped call target or message name. Every call keeps its own label, and every second one of the landscape stays a call ' +
    "activity without a target (not counted under warnings); a pool is named by the partner's department (the first folder of " +
    `its model) where that is another one than the model's own, else „${SOME_PARTNER}“; and in every model one task that talks ` +
    'to no pool becomes a subprocess without content, which stands for no process. Labels, documentation and ids stay the ' +
    "corpus's",
};

/** The tool behaviour the variants assume; to verify against real exports, but for the counts named with own-words. */
export const ASSUMPTIONS: readonly string[] = [
  'Descriptive tools (Signavio, ARIS, ADONIS, Bizagi, Visio exports) write no Camunda namespaces and no `modeler:executionPlatform`, so `engine` is null.',
  'A tool that keeps a call target writes the standard `calledElement` (engine-stripped); one that links a subprocess to another diagram exports a collapsed `bpmn:subProcess` named exactly like the linked process, without a call target (descriptive; the exact name is the optimistic case).',
  'Descriptive message and signal events carry no `messageRef` or `signalRef` and the tool writes no `bpmn:message` or `bpmn:signal`; the names exist only as labels.',
  `Modellers connect an exchange with another process by a message flow to a black-box pool named exactly like the partner (pools; the exact name is the optimistic case, and a partner the unchanged models do not reveal becomes one pool „${UNKNOWN_PARTNER}“).`,
  'Modellers draw such an exchange as a task (tasks); they keep message start, end and boundary events, and catches after an event-based gateway, as events.',
  'Message flows to black-box pools carry no name; the layout of added pools and flows is generated (pools below the diagram).',
  'People name what they draw in their own words, often leave a call activity without a target and a subprocess without content (own-words; in the public BPMN MIWG exports 79 of 163 call activities have no target, and of 110 empty subprocesses one stands for another diagram).',
  'Element ids survive the export unchanged (as the integrate skill requires, M6 §3.4); labels and documentation are the corpus texts. Nothing scored here reads an id, but the corpus\'s say what an element was and sometimes whom it calls (`Call_Mahnwesen`), so an agent must not see them.',
];

/** What facts v1 makes of the variants, apart from tool behaviour (gaps for a later facts version). */
export const FACTS_EFFECTS: readonly string[] = [
  'engine-stripped copies a C8 FEEL call target (`=expr`) verbatim into `calledElement`. Without an engine, facts v1 treats only a JUEL expression there as dynamic, so such a call counts as a static target: an unresolved call instead of a dynamic one. The shift of unresolved-call and dynamic-call in engine-stripped is this facts gap, not tool behaviour; `descriptive.test.ts` pins it until a facts version fixes it.',
  'A collapsed subprocess (from descriptive on) and a task with a message flow to a pool (from tasks on) state no call and no message: no rule relation and no finding comes from them, and the columns of endpoints leave them out. Since M6 §3.12 step 4 candidates pair them as ends a model only hints at, so their pairs count among the candidates and the pairs covered. A black-box pool is never an end itself.',
  'A message flow to a black-box pool answers its throw or catch: from pools on, no dangling-throw or unmatched-catch is computed for it, while candidates still pair it (only the exact pair a flow connects in one file is excluded).',
];

const cell = (s: string | number): string => String(s).replaceAll('|', '\\|');

function table(header: string[], rows: Array<Array<string | number>>): string {
  return [
    `| ${header.map(cell).join(' | ')} |`,
    `|${header.map((_, i) => (i === 0 ? '---' : '--:')).join('|')}|`,
    ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`),
  ].join('\n');
}

function of(n: number, d: number): string {
  return d === 0 ? '–' : `${n}/${d} (${((n / d) * 100).toFixed(0)} %)`;
}

const kb = (bytes: number): string => `${(bytes / 1024).toFixed(1)} KB`;

function precision(v: VariantResult): string {
  const p = v.ruleTier.precision;
  if (p === null) return '–';
  return `${formatRatio(p)} (${v.ruleTier.correct}/${v.ruleTier.accepted})`;
}

function overview(l: LandscapeDescriptive): string {
  return table(
    [
      'Variant',
      'engines c7/c8/none',
      'executable processes',
      'facts',
      'must_link in rules ∪ candidates',
      'in rules ∪ key/lexical',
      'in rule tier',
      'rule-tier accepted: precision',
      'accepted under decision 24.2',
      'rule proposals',
      'candidates',
      'warnings',
    ],
    l.variants.map((v) => [
      v.variant,
      `${v.engines.c7}/${v.engines.c8}/${v.engines.none}`,
      `${v.executableProcesses}/${v.processes}`,
      v.facts,
      of(v.mustLink.covered, v.mustLink.total),
      of(v.mustLink.keyLexical, v.mustLink.total),
      of(v.mustLink.rules, v.mustLink.total),
      precision(v),
      v.ruleTier.acceptedUnderTrustPolicy,
      v.ruleTier.proposed,
      v.candidates.total,
      v.warnings,
    ]),
  );
}

function candidatesTable(l: LandscapeDescriptive): string {
  return table(
    ['Variant', 'total', 'rule', 'key', 'lexical', 'compatible', ...l.variants[0]!.byType.map((t) => `${t.type} pairs`)],
    l.variants.map((v) => [
      v.variant,
      v.candidates.total,
      v.candidates.rule,
      v.candidates.key,
      v.candidates.lexical,
      v.candidates.compatible,
      ...v.byType.map((t) => t.candidates),
    ]),
  );
}

function claimTable(l: LandscapeDescriptive): string {
  const largest = l.variants.some((v) => v.claim.maxModel !== null);
  return table(
    ['Variant', 'mean', 'max', ...(largest ? ['largest'] : []), `over ${kb(CLAIM_BUDGET_BYTES)}`],
    l.variants.map((v) => [
      v.variant,
      kb(v.claim.meanBytes),
      kb(v.claim.maxBytes),
      ...(largest ? [v.claim.maxModel ?? '–'] : []),
      `${v.claim.overBudget} of ${l.models}`,
    ]),
  );
}

function typeTables(l: LandscapeDescriptive): string {
  const types = (l.variants[0]?.byType ?? []).map((t) => t.type);
  const parts: string[] = [];
  for (const type of types) {
    const rows = l.variants.map((v) => ({ v, t: v.byType.find((r) => r.type === type) }));
    const total = rows[0]?.t?.coverage.total ?? 0;
    parts.push(`**${type}** (${total} must_link)`);
    parts.push(
      table(
        [
          'Variant',
          'endpoints from/to',
          'must_link in rules ∪ candidates',
          'in rules ∪ key/lexical',
          'in rule tier',
          'rule-accepted correct',
          'candidate pairs',
        ],
        rows.map(({ v, t }) => [
          v.variant,
          t ? `${t.endpoints.from}/${t.endpoints.to}` : '–',
          t ? of(t.coverage.covered, total) : '–',
          t ? of(t.coverage.keyLexical, total) : '–',
          t ? of(t.coverage.rules, total) : '–',
          t && t.ruleAccepted > 0 ? `${t.ruleAcceptedCorrect}/${t.ruleAccepted}` : '–',
          t ? t.candidates : '–',
        ]),
      ),
    );
  }
  return parts.join('\n\n');
}

function findingsTable(l: LandscapeDescriptive): string {
  const kinds = l.variants[0]?.findings.map((f) => f.kind) ?? [];
  return table(
    ['Kind', 'expected', ...l.variants.map((v) => v.variant)],
    kinds.map((kind) => {
      const first = l.variants[0]?.findings.find((f) => f.kind === kind);
      return [
        kind,
        first?.expected ?? '–',
        ...l.variants.map((v) => {
          const f = v.findings.find((x) => x.kind === kind);
          if (!f) return '–';
          return f.expected === 0 ? String(f.computed) : `${f.computed} (expected found: ${f.found}/${f.expected})`;
        }),
      ];
    }),
  );
}

function tagTable(l: LandscapeDescriptive): string {
  return table(
    ['Tag', 'must_link', ...l.variants.map((v) => v.variant)],
    l.byTag.map((t) => [t.tag, t.mustLink, ...t.covered.map((c) => `${c}/${t.mustLink}`)]),
  );
}

function landscapeSection(l: LandscapeDescriptive): string {
  const parts: string[] = [];
  parts.push(`## ${l.name} (${l.split})`);
  parts.push(`${l.models} models. Each variant applies on top of the previous one, but for \`own-words\` (from \`engine-stripped\`).`);
  parts.push('### Overview');
  parts.push(overview(l));
  parts.push('### By relation type');
  parts.push(typeTables(l));
  parts.push('### must_link in rules ∪ candidates by tag');
  parts.push(tagTable(l));
  parts.push('### Candidate volume');
  parts.push(candidatesTable(l));
  parts.push('### Estimated claim input size');
  parts.push(claimTable(l));
  parts.push('### Findings');
  parts.push(
    'Computed by the rule tier on the variant; for kinds with expected entries, how many of them are still computed.',
  );
  parts.push(findingsTable(l));
  return parts.join('\n\n');
}

function holdoutSection(v: DescriptiveHoldoutView): string {
  return [
    `## ${v.name} (${v.split})`,
    `_${RATIOS_HOLDOUT_NOTE}._`,
    '### Headline ratios',
    table(
      ['Variant', DESCRIPTIVE_HEADLINES.mustLinkInCandidates, DESCRIPTIVE_HEADLINES.mustLinkInRuleTier],
      v.variants.map((r) => [
        r.variant,
        formatBucket(r.headline.mustLinkInCandidates),
        formatBucket(r.headline.mustLinkInRuleTier),
      ]),
    ),
  ].join('\n\n');
}

/** descriptive.md from the full scores; a holdout landscape only through its headline view. */
export function renderDescriptiveMarkdown(full: DescriptiveReport): string {
  const report = descriptiveView(full);
  const parts: string[] = [];
  parts.push('# eval:descriptive');
  parts.push(
    'Generated by `pnpm eval:descriptive` (eval/tools/src/descriptive.ts); do not edit. M6 §3.11: how much of the ' +
      'LLM-free relation finding survives tool-style, descriptive models. Deterministic byte transforms of every scored ' +
      "landscape's models (`eval/tools/lib/descriptive.mjs`), cumulative but for `own-words`, scored like `eval:candidates` against " +
      '`expected.yaml`. Report only: no threshold. Element ids never change, so the ground truth applies unchanged.',
  );
  parts.push('**Variants**');
  parts.push(table(['Variant', 'Transform'], report.variants.map((v) => [v, VARIANT_DESCRIPTIONS[v]])));
  parts.push('**Assumptions to verify** (tool behaviour the variants model; of it only the counts named with own-words come from real exports, M6 §3.8 and §3.12):');
  parts.push(report.assumptions.map((a) => `- ${a}`).join('\n'));
  parts.push('**Facts v1 effects** (what the extractor and the rule tier make of the variants, not tool behaviour):');
  parts.push(report.factsEffects.map((a) => `- ${a}`).join('\n'));
  parts.push(
    `**Claim size** is estimated per model as the server renders a relations task's input on a fresh import ` +
      '(`src/claim-estimate.ts`, pinned to `renderClaimInput` by the server test `claim-estimate.test.ts`): every ' +
      'candidate listed, without the judge-once lists `judged` and `skip`, which depend on the claim order; budget ' +
      `${kb(report.budgetBytes)}. **Rule-tier precision** counts unlisted pairs as wrong (closed world). ` +
      '**Accepted under decision 24.2** counts the acceptances whose caller has an engine: the trust policy (S2c) ' +
      'turns the calls of engine-less models into proposals. A holdout landscape shows its headline ratios only, ' +
      'per variant and rounded down to ranges of five points (eval/README.md, holdout hygiene).',
  );
  parts.push('## Summary');
  parts.push(
    table(
      ['Landscape', 'split', 'variant', 'must_link in rules ∪ candidates', 'in rule tier', 'rule-tier accepted', 'under 24.2', 'candidates', 'claim max'],
      report.landscapes.flatMap((l) =>
        isHoldout(l)
          ? l.variants.map((v) => [
              l.name,
              l.split,
              v.variant,
              formatBucket(v.headline.mustLinkInCandidates),
              formatBucket(v.headline.mustLinkInRuleTier),
              '–',
              '–',
              '–',
              '–',
            ])
          : l.variants.map((v) => [
              l.name,
              l.split,
              v.variant,
              of(v.mustLink.covered, v.mustLink.total),
              of(v.mustLink.rules, v.mustLink.total),
              v.ruleTier.accepted,
              v.ruleTier.acceptedUnderTrustPolicy,
              v.candidates.total,
              kb(v.claim.maxBytes),
            ]),
      ),
    ),
  );
  if (report.landscapes.some(isHoldout)) parts.push(HOLDOUT_ROWS_NOTE);
  for (const l of report.landscapes) parts.push(isHoldout(l) ? holdoutSection(l) : landscapeSection(l));
  return `${parts.join('\n\n')}\n`;
}
