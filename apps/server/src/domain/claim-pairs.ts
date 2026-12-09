/**
 * The pairs a claim names (owner decision 36, „Kappen, Rest als Befund“, and
 * the owner's „Zusätzlich ~500 Paare“): per model, of its candidates of an
 * assigned basis (`CandidatePass.own`, best first), at most
 * {@link CLAIM_PAIRS} and as many as fit in {@link CLAIM_PAIR_BYTES} of the
 * claim input, shared out fairly over the model's endpoints (`claimPairQuota` of
 * `@analyzr/relations`, the bytes as `renderClaimInput` renders them); the
 * rest is no candidate of the claim, no assignment and no pair to judge, and
 * one finding `claim-bound` per model names it. A function of the landscape
 * version alone (its facts and its candidate pass), so the claim
 * (`renderClaims`), the summary's pairs to judge (`loadOpenQuestionInput`),
 * the dry runs' (`ingest`'s `taskInput`, the amendment cost) and the findings
 * (`GET …/findings`, `GET …/landscape`) read the same pairs. Pure.
 */
import {
  CLAIM_PAIR_BYTES,
  CLAIM_PAIRS,
  type Candidate,
  type Finding,
  type ProjectFacts,
} from '@analyzr/contracts';
import { claimBoundFinding, claimPairQuota, type ClaimPairBudget } from '@analyzr/relations';

import { claimLandscape, claimPairCost, type ClaimLandscape } from './claim-input.ts';
import { pairKey } from './judgements.ts';
import type { CandidatePassOutcome } from './ports.ts';

/** One model's pairs, as {@link ClaimPairs} reads them. */
interface ModelPairs {
  within: readonly Candidate[];
  beyond: ReadonlySet<string>;
  finding: Finding | null;
}

const NONE: ModelPairs = { within: [], beyond: new Set(), finding: null };

/** What a landscape version's claims name, per model ({@link claimPairs}). */
export interface ClaimPairs {
  /**
   * Of the model's candidates of an assigned basis, those its claim names,
   * in their order: what `pairsToJudge` and `planClaim`'s partner rule read.
   */
  within(modelKey: string): readonly Candidate[];
  /** Pair keys (`pairKey`) of the model's candidates of an assigned basis its claim leaves out. */
  beyond(modelKey: string): ReadonlySet<string>;
  /** The model's finding `claim-bound`, `null` when its claim leaves nothing out. */
  finding(modelKey: string): Finding | null;
  /** The findings `claim-bound` of `models`, in their order. */
  findings(models: Iterable<string>): Finding[];
  /** The landscape's {@link ClaimLandscape}, built once (`renderClaimInput` takes it). */
  landscape(): ClaimLandscape;
}

/**
 * The claims' pairs of a landscape version: `projectFacts` and its candidate
 * pass (unavailable: no candidates, so nothing within or beyond and no
 * finding). Each model is bounded once, when first read; the landscape's
 * facts are indexed once, when a model first needs them.
 *
 * @param budget the pairs at most and the bytes they may take (tests pass smaller ones)
 */
export function claimPairs(
  projectFacts: ProjectFacts,
  pass: CandidatePassOutcome,
  budget: ClaimPairBudget = { pairs: CLAIM_PAIRS, bytes: CLAIM_PAIR_BYTES },
): ClaimPairs {
  let landscape: ClaimLandscape | undefined;
  const indexed = () => (landscape ??= claimLandscape(projectFacts));
  const memo = new Map<string, ModelPairs>();
  const of = (modelKey: string): ModelPairs => {
    if (!pass.ok) return NONE;
    let known = memo.get(modelKey);
    if (known === undefined) {
      const own = pass.pass.own(modelKey);
      if (own.length === 0) {
        known = NONE;
      } else {
        const quota = claimPairQuota(own, modelKey, claimPairCost(indexed(), modelKey), budget);
        known = {
          within: quota.within,
          beyond: new Set(quota.beyond.map(pairKey)),
          finding: claimBoundFinding(quota, modelKey, budget),
        };
      }
      memo.set(modelKey, known);
    }
    return known;
  };
  return {
    within: (modelKey) => of(modelKey).within,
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
