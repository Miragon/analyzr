/**
 * The pairs a claim names (owner decision 36, „Kappen, Rest als Befund“, and
 * the owner's „Zusätzlich ~500 Paare“): per model, of its assigned relations
 * ({@link isAssignedRelation}) and its candidates of an assigned basis
 * (`CandidatePass.own`, best first), the relations first (blind review 14:
 * a claim lists a relation it does not name nowhere, since the procedure
 * judges every relation it lists) and those with an end a model only hints
 * at last (M6 §3.12), at most {@link CLAIM_PAIRS} and as many
 * as fit in {@link CLAIM_PAIR_BYTES} of the claim input, shared out fairly
 * over the model's endpoints (`claimPairItems` and `claimPairQuota` of
 * `@analyzr/relations`, the bytes as `renderClaimInput` renders them); the
 * rest is no candidate of the claim, no assignment and no pair to judge,
 * and one finding `claim-bound` per model names it, but for the pairs only
 * the other model hints at. A function of the
 * landscape version (its facts and its candidate pass) and the relations,
 * so the claim (`renderClaims`), the summary's pairs to judge
 * (`loadOpenQuestionInput`), the dry runs' (`ingest`'s `taskInput` and the
 * amendment cost, over the relations after the write) and the findings
 * (`GET …/findings`, `GET …/landscape`) read the same pairs. Pure.
 */
import {
  CLAIM_PAIR_BYTES,
  CLAIM_PAIRS,
  type Candidate,
  type Finding,
  type ProjectFacts,
  type TypedPair,
} from '@analyzr/contracts';
import {
  claimBoundFinding,
  claimPairItems,
  claimPairQuota,
  claimPairTier,
  hintedPairs,
  type ClaimPair,
  type ClaimPairBudget,
} from '@analyzr/relations';

import { claimLandscape, claimPairCost, type ClaimLandscape } from './claim-input.ts';
import { isAssignedRelation, modelOf, pairKey, type RelationState } from './judgements.ts';
import type { CandidatePassOutcome } from './ports.ts';

/** One model's pairs, as {@link ClaimPairs} reads them. */
interface ModelPairs {
  within: readonly Candidate[];
  relations: readonly TypedPair[];
  named: readonly TypedPair[];
  beyond: ReadonlySet<string>;
  finding: Finding | null;
}

const NONE: ModelPairs = { within: [], relations: [], named: [], beyond: new Set(), finding: null };

/** What a landscape version's claims name, per model ({@link claimPairs}). */
export interface ClaimPairs {
  /** Of the model's candidates of an assigned basis, those its claim names, in their order. */
  within(modelKey: string): readonly Candidate[];
  /** Of the model's assigned relations, the pairs its claim names: what `planClaim` assigns. */
  relations(modelKey: string): readonly TypedPair[];
  /**
   * Every pair the model's claim names, its relations' first: what
   * `pairsToJudge` counts and `planClaim`'s partner rule reads.
   */
  named(modelKey: string): readonly TypedPair[];
  /**
   * Pair keys (`pairKey`) of the model's assigned relations and candidates
   * of an assigned basis its claim leaves out.
   */
  beyond(modelKey: string): ReadonlySet<string>;
  /** The model's finding `claim-bound`, `null` when its claim leaves nothing out. */
  finding(modelKey: string): Finding | null;
  /** The findings `claim-bound` of `models`, in their order. */
  findings(models: Iterable<string>): Finding[];
  /** The landscape's {@link ClaimLandscape}, built once (`renderClaimInput` takes it). */
  landscape(): ClaimLandscape;
}

const typed = (p: ClaimPair<Candidate>): TypedPair => ({ type: p.type, from: p.from, to: p.to });

/**
 * The claims' pairs of a landscape version: `projectFacts`, its candidate
 * pass (unavailable: no candidates, so a claim names its relations alone)
 * and `relations` (the non-obsolete ones as they are, or will be after a
 * dry run's write; those a claim assigns, {@link isAssignedRelation}, count
 * into its bound). Each model is bounded once, when first read; the
 * landscape's facts are indexed once, when a model first needs them.
 *
 * @param budget the pairs at most and the bytes they may take (tests pass smaller ones)
 */
export function claimPairs(
  projectFacts: ProjectFacts,
  pass: CandidatePassOutcome,
  relations: Iterable<RelationState>,
  budget: ClaimPairBudget = { pairs: CLAIM_PAIRS, bytes: CLAIM_PAIR_BYTES },
): ClaimPairs {
  let landscape: ClaimLandscape | undefined;
  const indexed = () => (landscape ??= claimLandscape(projectFacts));
  let hinted: ReturnType<typeof hintedPairs> | undefined;
  // The assigned relations by the models they touch.
  const relationsOf = new Map<string, TypedPair[]>();
  for (const r of relations) {
    if (r.type === 'manual' || !isAssignedRelation(r)) continue;
    const pair: TypedPair = { type: r.type, from: r.fromRef, to: r.toRef };
    for (const key of new Set([modelOf(r.fromRef), modelOf(r.toRef)])) {
      const list = relationsOf.get(key);
      if (list === undefined) relationsOf.set(key, [pair]);
      else list.push(pair);
    }
  }
  const memo = new Map<string, ModelPairs>();
  const of = (modelKey: string): ModelPairs => {
    let known = memo.get(modelKey);
    if (known === undefined) {
      const own = pass.ok ? pass.pass.own(modelKey) : [];
      const touching = relationsOf.get(modelKey) ?? [];
      if (own.length === 0 && touching.length === 0) {
        known = NONE;
      } else {
        hinted ??= hintedPairs(projectFacts);
        const quota = claimPairQuota(
          claimPairItems(own, touching),
          modelKey,
          claimPairCost(indexed(), modelKey),
          budget,
          claimPairTier(hinted),
        );
        known = {
          within: quota.within.flatMap((p) => (p.candidate === null ? [] : [p.candidate])),
          relations: quota.within.filter((p) => p.relation).map(typed),
          named: quota.within.map(typed),
          beyond: new Set(quota.beyond.map(pairKey)),
          finding: claimBoundFinding(quota, modelKey, budget, hinted),
        };
      }
      memo.set(modelKey, known);
    }
    return known;
  };
  return {
    within: (modelKey) => of(modelKey).within,
    relations: (modelKey) => of(modelKey).relations,
    named: (modelKey) => of(modelKey).named,
    beyond: (modelKey) => of(modelKey).beyond,
    finding: (modelKey) => of(modelKey).finding,
    findings(models) {
      const out: Finding[] = [];
      for (const key of models) {
        const f = of(key).finding;
        if (f !== null) out.push(f);
      }
      return out;
    },
    landscape: indexed,
  };
}
