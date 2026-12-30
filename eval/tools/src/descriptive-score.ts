// eval:descriptive (M6 §3.11): the numbers of one landscape in one variant
// (the unchanged models or one of the transforms of
// lib/descriptive.mjs). The report shows a holdout landscape as its headline
// view only (holdout.ts).
//
// Per variant: extractor warnings, engines, must_link coverage among the rule
// tier ∪ candidates (the eval:candidates metric), also within the rule tier ∪
// key/lexical candidates and within the rule tier alone, the rule tier's
// acceptances and their precision (and how many stay accepted under the
// trust policy of decision 24.2, which turns the calls of engine-less models
// into proposals), candidate volume, the estimated claim input size against
// the 100 KB budget (src/claim-estimate.ts), findings; per relation type and
// per tag.
import { FACTS_VERSION, extractFacts } from '@analyzr/bpmn-facts';
import type { FindingKind, ProjectFacts } from '@analyzr/contracts';
import { LINK_TYPES, generateCandidates, indexLandscape, runRules } from '@analyzr/relations';

import type { Variant } from '../lib/descriptive.mjs';
import { CLAIM_BUDGET_BYTES, claimBytes, estimateClaimInput } from './claim-estimate.ts';
import type { Expected, LandscapeMeta } from './landscape.ts';
import { scoreLandscape } from './score.ts';

export type VariantName = 'baseline' | Variant;

export const FINDING_KINDS = [
  'unresolved-call',
  'dynamic-call',
  'duplicate-process-id',
  'dangling-throw',
  'unmatched-catch',
] as const satisfies readonly FindingKind[];

export interface Coverage {
  /** must_link pairs of the group. */
  total: number;
  /** Among the rule tier ∪ all candidates (what agents get to judge). */
  covered: number;
  /** Among the rule tier ∪ key and lexical candidates. */
  keyLexical: number;
  /** Among the rule tier (accepted or proposed). */
  rules: number;
}

export interface TypeRow {
  type: string;
  /** Endpoints of the type (`from` and `to` side). */
  endpoints: { from: number; to: number };
  /** Candidate pairs of the type (rule, key, lexical, compatible). */
  candidates: number;
  ruleAccepted: number;
  /** must_link coverage of the type. */
  coverage: Coverage;
  ruleAcceptedCorrect: number;
}

export interface FindingRow {
  kind: FindingKind;
  /** Computed by the rule tier on the variant. */
  computed: number;
  /** In expected.yaml (units as eval:candidates compares them). */
  expected: number;
  /** Expected ones still computed. */
  found: number;
}

export interface VariantResult {
  variant: VariantName;
  /** Extractor warnings over all models, but for own-words' calls without a target (the transforms must produce none). */
  warnings: number;
  engines: { c7: number; c8: number; none: number };
  processes: number;
  executableProcesses: number;
  facts: number;
  mustLink: Coverage;
  ruleTier: {
    accepted: number;
    correct: number;
    /** correct / accepted; `null` without acceptances. */
    precision: number | null;
    proposed: number;
    /** Acceptances whose caller has an engine: what decision 24.2 (S2c) keeps accepted. */
    acceptedUnderTrustPolicy: number;
  };
  candidates: { total: number; rule: number; key: number; lexical: number; compatible: number };
  claim: {
    meanBytes: number;
    maxBytes: number;
    /** The model with the largest input; `null` without models. */
    maxModel: string | null;
    overBudget: number;
  };
  findings: FindingRow[];
  byType: TypeRow[];
}

export interface TagRow {
  tag: string;
  mustLink: number;
  /** must_link among the rule tier ∪ candidates, per variant in report order. */
  covered: number[];
}

export interface LandscapeDescriptive {
  name: string;
  split: 'dev' | 'holdout';
  models: number;
  variants: VariantResult[];
  byTag: TagRow[];
}

export interface VariantModel {
  key: string;
  xml: string;
}

/** Facts of a variant's models; every extractor warning is counted, but for the calls without a target own-words draws. */
export async function variantFacts(
  variant: VariantName,
  models: readonly VariantModel[],
): Promise<{ projectFacts: ProjectFacts; engines: Map<string, 'c7' | 'c8' | null>; warnings: number }> {
  const extracted = await Promise.all(models.map((m) => extractFacts(m.xml, { modelKey: m.key })));
  return {
    projectFacts: {
      models: extracted.map((r) => ({
        modelKey: r.modelKey,
        factsVersion: FACTS_VERSION,
        processes: r.processes,
        facts: r.facts,
        messageFlows: r.messageFlows,
      })),
    },
    engines: new Map(extracted.map((r) => [r.modelKey, r.engine])),
    warnings: extracted
      .flatMap((r) => r.warnings)
      .filter((w) => variant !== 'own-words' || w.code !== 'call-without-target').length,
  };
}

const modelOf = (ref: string): string => ref.slice(0, ref.indexOf('#'));

/** Scores one variant of a landscape (unredacted). */
export async function scoreVariant(
  variant: VariantName,
  meta: LandscapeMeta,
  expected: Expected,
  models: readonly VariantModel[],
): Promise<{ result: VariantResult; byTag: Map<string, { mustLink: number; covered: number }> }> {
  const { projectFacts, engines, warnings } = await variantFacts(variant, models);
  const rules = runRules(projectFacts);
  const candidates = generateCandidates(projectFacts);
  const score = scoreLandscape({ meta, expected, facts: projectFacts, rules, candidates, baseline: [], extraEvents: [] });
  const index = indexLandscape(projectFacts);

  const accepted = rules.relations.filter((r) => r.status === 'accepted');
  const sizes = projectFacts.models.map((m) => ({
    key: m.modelKey,
    bytes: claimBytes(estimateClaimInput({ projectFacts, rules, modelKey: m.modelKey, engine: engines.get(m.modelKey) ?? null })),
  }));
  const largest = sizes.reduce<{ key: string; bytes: number } | null>(
    (best, s) => (best === null || s.bytes > best.bytes ? s : best),
    null,
  );

  const engineCounts = { c7: 0, c8: 0, none: 0 };
  for (const e of engines.values()) engineCounts[e ?? 'none']++;
  const processes = projectFacts.models.flatMap((m) => m.processes);

  const findings: FindingRow[] = FINDING_KINDS.map((kind) => {
    const check = score.findings.find((f) => f.kind === kind);
    const computed = rules.findings.filter((f) => f.kind === kind).length;
    const exp = check?.expected ?? [];
    const comp = new Set(check?.computed ?? []);
    return { kind, computed, expected: exp.length, found: exp.filter((u) => comp.has(u)).length };
  });

  const byType: TypeRow[] = LINK_TYPES.map((type) => {
    const g = score.byType[type];
    return {
      type,
      coverage: {
        total: g?.mustLink ?? 0,
        covered: g?.mustLinkCandidates ?? 0,
        keyLexical: g?.mustLinkKeyLexical ?? 0,
        rules: g?.mustLinkRules ?? 0,
      },
      endpoints: { from: index.endpoints[type].from.length, to: index.endpoints[type].to.length },
      candidates: candidates.filter((c) => c.type === type).length,
      ruleAccepted: accepted.filter((r) => r.type === type).length,
      ruleAcceptedCorrect: accepted.filter((r) => r.type === type).length - score.ruleTier.wrong.filter((w) => w.type === type).length,
    };
  });

  const ml = score.counts.expected.must_link;
  const result: VariantResult = {
    variant,
    warnings,
    engines: engineCounts,
    processes: processes.length,
    executableProcesses: processes.filter((p) => p.isExecutable).length,
    facts: score.counts.facts,
    mustLink: {
      total: ml,
      covered: score.systems.candidates.mustLink,
      keyLexical: score.systems.keyLexical.mustLink,
      rules: score.systems.rules.mustLink,
    },
    ruleTier: {
      accepted: score.ruleTier.accepted,
      correct: score.ruleTier.correct,
      precision: score.ruleTier.precision,
      proposed: score.counts.rules.proposed,
      acceptedUnderTrustPolicy: accepted.filter((r) => (engines.get(modelOf(r.from)) ?? null) !== null).length,
    },
    candidates: {
      total: score.counts.candidates.total,
      rule: score.counts.candidates.rule,
      key: score.counts.candidates.key,
      lexical: score.counts.candidates.lexical,
      compatible: score.counts.candidates.compatible,
    },
    claim: {
      meanBytes: sizes.length === 0 ? 0 : Math.round(sizes.reduce((n, s) => n + s.bytes, 0) / sizes.length),
      maxBytes: largest?.bytes ?? 0,
      maxModel: largest?.key ?? null,
      overBudget: sizes.filter((s) => s.bytes > CLAIM_BUDGET_BYTES).length,
    },
    findings,
    byType,
  };
  const byTag = new Map(
    Object.entries(score.byTag)
      .filter(([, g]) => g.mustLink > 0)
      .map(([tag, g]) => [tag, { mustLink: g.mustLink, covered: g.mustLinkCandidates }]),
  );
  return { result, byTag };
}
