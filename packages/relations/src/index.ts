/**
 * `@analyzr/relations`: deterministic relation logic, no LLM (CONCEPT §2, §7):
 * - {@link runRules}: the rule tier (unambiguous calls accepted by
 *   `analyzr-rules/1.0.0`, `key`-tier proposals for identical message and
 *   signal names) and the findings `unresolved-call`, `dynamic-call`,
 *   `duplicate-process-id`, `dangling-throw`, `unmatched-catch` and
 *   `name-fan-out` (a name above {@link KEY_PAIRS_PER_NAME}, owner decision
 *   35);
 * - {@link generateCandidates}: candidate pairs for agents (key, lexical,
 *   compatible), in both directions around a focus model;
 *   {@link indexCandidates} computes its landscape-wide part once for many
 *   focus models; {@link candidatePass} every view of one pass, with what
 *   the partner bound left out (owner decision 36); {@link claimPairItems}
 *   a claim's relations and candidates in the order its bound takes them,
 *   {@link claimPairQuota} the pairs a claim names within its pair and byte
 *   bounds and {@link claimBoundFinding} the finding `claim-bound` for the
 *   rest;
 * - {@link labelBaseline} (`baseline-label/1`): label matching, for comparison in the eval;
 * - {@link derivePlacementRules} (the rule tier's key placements),
 *   {@link baselinePrefix} (`baseline-prefix/1`) and {@link sharesNameStem}:
 *   matching of processes to value chain steps (M4);
 * - the process network (M5): {@link projectNetwork} (nodes, edges, open
 *   ends and sizes of one snapshot of stored head state), {@link networkGraph}
 *   (the label-free graph that impact and paths walk, and
 *   {@link networkLayoutInput}, what `graphKey` hashes; {@link networkOverview}
 *   gives the overview and the graph from one resolution), {@link impactOf}
 *   (per relation type, with the reply rule and two certainties) and
 *   {@link tracePaths} (simple paths along the arrows);
 * - the shared endpoint semantics, compatibility matrix and text similarity.
 */
import { normalizeKey } from '@analyzr/bpmn-facts';
import { RULES_PROCEDURE } from '@analyzr/contracts';

/** Procedure id recorded on rule assertions: `analyzr-rules/1.0.0`. */
export const RULES_VERSION = RULES_PROCEDURE;

export {
  FILE_STEM_CONFIDENCE,
  PROCESS_NAME_CONFIDENCE,
  keyPairs,
  nameKey,
  rulesFromIndex,
  runRules,
} from './rules.ts';
export type { RuleResult } from './rules.ts';
export { KEY_PAIRS_PER_NAME, KEY_PAIRS_TOTAL, PAIR_BOUNDS, capNames } from './fan-out.ts';
export type { CapReason, NamePairs, PairBounds } from './fan-out.ts';
export {
  CANDIDATE_PASS_BUDGET,
  DEFAULT_COMPATIBLE_PER_ENDPOINT,
  DEFAULT_COMPATIBLE_PER_INFERRED,
  DEFAULT_LEXICAL_PER_ENDPOINT,
  DEFAULT_PARTNERS_PER_ENDPOINT,
  candidatePass,
  generateCandidates,
  indexCandidates,
  partnerBound,
  projectCandidates,
} from './candidates.ts';
export type {
  CandidateBounds,
  CandidateIndex,
  CandidateOptions,
  CandidatePass,
  ProjectCandidates,
} from './candidates.ts';
export {
  claimBoundFinding,
  claimPairItems,
  claimPairQuota,
  claimPairTier,
  quotaEndpoint,
} from './claim-pairs.ts';
export type {
  ClaimPair,
  ClaimPairBudget,
  ClaimPairQuota,
  PairCost,
  TypedEnds,
} from './claim-pairs.ts';
export { createPairAssessor } from './assess.ts';
export type { PairAssessment, PairQuery, PairRejection, ProposalTier } from './assess.ts';
export {
  LABEL_BASELINE,
  LABEL_BASELINE_MAX_DISTANCE,
  baselineEventsFromFacts,
  labelBaseline,
  labelBaselineProcessNames,
  searchLabel,
} from './baseline.ts';
export type { BaselineEvent, BaselineEventPosition, BaselineOptions } from './baseline.ts';
export {
  BASELINE_PREFIX,
  NAME_STEM_MIN,
  PREFIX_ANCESTOR_VOTE,
  PREFIX_ANCESTOR_WEIGHT,
  PREFIX_FOLDER_WEIGHT,
  PREFIX_NAME_WEIGHT,
  PREFIX_TOP,
  PREFIX_VOTE,
  baselinePrefix,
  derivePlacementRules,
  prefixTokensMatch,
  sharedStem,
  sharesNameStem,
  stemWords,
} from './placement.ts';
export type {
  PlacementRuleMatch,
  PrefixHint,
  PrefixInput,
  PrefixProcess,
  PrefixStep,
  RuleProcess,
  RuleStep,
} from './placement.ts';
export {
  EVENT_DEF_COMPATIBILITY,
  LINK_TYPES,
  canLink,
  endpointRole,
  fileStem,
  inEndpointScope,
  indexLandscape,
  inferredRoles,
  hintedPairs,
  poolTalks,
  processRefOf,
} from './endpoints.ts';
export type {
  Endpoint,
  HintedPairs,
  LandscapeIndex,
  LinkType,
  ProcessEntry,
  Side,
} from './endpoints.ts';
export {
  JACCARD_WEIGHT,
  LEXICAL_MIN_LEVENSHTEIN,
  STOPWORDS,
  SYNONYMS,
  bestSimilarity,
  conceptJaccard,
  conceptOf,
  contentWords,
  hasLexicalEvidence,
  levenshtein,
  quoteDe,
  quoteValueDe,
  relativeLevenshtein,
  similarity,
  splitCamelCase,
  textForm,
  wholeTextForm,
} from './text.ts';
export type { Similarity, TextForm } from './text.ts';
export {
  ANSWER_RESERVE,
  DEFAULT_IMPACT_DEPTH,
  DEFAULT_MAX_HOPS,
  MAX_EDGE_KEYS,
  MAX_EDGE_RELATIONS,
  MAX_HOP_RELATIONS,
  MAX_IMPACT_DEPTH,
  MAX_IMPACT_OPEN_ENDS,
  MAX_NETWORK_EDGES,
  MAX_NETWORK_MEMBERS,
  MAX_NETWORK_MODELS,
  MAX_NETWORK_PROCESSES,
  MAX_NETWORK_RELATIONS,
  MAX_PATHS,
  MAX_PATH_EXPANSIONS,
  MAX_PATH_HOPS,
  MAX_REACHED,
  MAX_VIA_RELATIONS,
  MAX_WALK_EXPANSIONS,
  NETWORK_ANSWER_CHARS,
  NETWORK_BOUNDS,
  NETWORK_LAYOUT_VERSION,
  WALK_LIMITS,
} from './network/types.ts';
export type {
  GraphEdge,
  GraphNode,
  GraphOpenEnd,
  HopStatus,
  ImpactCertainty,
  ImpactDirection,
  ImpactEntry,
  ImpactOpenEnd,
  ImpactQuery,
  NetworkBounds,
  NetworkEdge,
  NetworkEdgeType,
  NetworkFinding,
  NetworkGraph,
  NetworkHop,
  NetworkImpact,
  NetworkInclude,
  NetworkInput,
  NetworkMember,
  NetworkModel,
  NetworkNode,
  NetworkOpenEndKind,
  NetworkPath,
  NetworkPaths,
  NetworkReadTooLarge,
  NetworkRelation,
  NetworkSize,
  NetworkStatus,
  NetworkTooLarge,
  NetworkTopology,
  PathHint,
  PathsQuery,
  ProcessNetworkBody,
  TopologyElement,
  TopologyFact,
  TopologyPool,
  WalkLimits,
} from './network/types.ts';
export {
  isNetworkStart,
  networkGraph,
  networkLayoutInput,
  networkOverview,
  networkReadTooLarge,
  networkTopology,
  projectNetwork,
  topologyFact,
  topologyKey,
} from './network/project.ts';
export type { ProjectNetworkOptions } from './network/project.ts';
export { impactOf } from './network/impact.ts';
export { tracePaths } from './network/paths.ts';

/**
 * Normalizes a label for lexical matching; the same transform as fact
 * `keyNorm` (`normalizeKey` from `@analyzr/bpmn-facts`): NFKC, lowercase,
 * ä/ö/ü/ß → ae/oe/ue/ss, diacritics folded, punctuation → space.
 */
export function normalizeLabel(label: string): string {
  return normalizeKey(label);
}
