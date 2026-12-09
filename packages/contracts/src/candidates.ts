import { z } from 'zod';

import { Ref } from './refs.ts';
import { RelationType } from './relations.ts';

/**
 * Why a pair is a candidate (CONCEPT §3, claim input): `rule` (unambiguous
 * call), `key` (identical message/signal name or call target), `lexical`
 * (top matches by label similarity), `compatible` (type-compatible endpoint
 * without lexical evidence, offered so agents can find semantic links).
 */
export const CandidateBasis = z
  .enum(['rule', 'key', 'lexical', 'compatible'])
  .meta({ id: 'CandidateBasis', description: 'Why a pair of endpoints is a candidate.' });
export type CandidateBasis = z.infer<typeof CandidateBasis>;

/** Similarity signals behind a candidate's score; absent signals were not computed. */
export const CandidateSignals = z
  .object({
    /** `keyNorm` of both endpoints is identical, ignoring word separators. */
    keyEqual: z.boolean(),
    /** Token Jaccard similarity of the normalized labels, stopwords removed (0–1). */
    jaccard: z.number().min(0).max(1),
    /** 1 − Levenshtein distance / length of the longer normalized label (0–1). */
    levenshtein: z.number().min(0).max(1),
    /** The event definitions of both endpoints are compatible for the relation type. */
    eventDefCompatible: z.boolean(),
  })
  .partial()
  .meta({ id: 'CandidateSignals', description: 'Similarity signals behind a candidate score.' });
export type CandidateSignals = z.infer<typeof CandidateSignals>;

/**
 * A candidate endpoint pair offered to agents (no LLM involved). Computed in
 * both directions around the focus model, so a change to one model never
 * re-queues the others.
 */
export const Candidate = z
  .object({
    type: RelationType.exclude(['manual']),
    from: Ref,
    to: Ref,
    basis: CandidateBasis,
    /** Ranking score in [0, 1]; 1.0 for `rule` and `key`. */
    score: z.number().min(0).max(1),
    signals: CandidateSignals,
  })
  .meta({ id: 'Candidate', description: 'A candidate relation for agents to judge.' });
export type Candidate = z.infer<typeof Candidate>;

const count = () => z.number().int().min(0);

/**
 * Why a landscape version has no candidate pass (owner decision 36,
 * „Budget + Worker“): the pass took more CPU time or memory than one
 * landscape may (`too-complex`, for this version for good), or its thread
 * hardly got the CPU (`server-busy`, try again later).
 */
export const CandidatesUnavailable = z
  .enum(['too-complex', 'server-busy'])
  .meta({ id: 'CandidatesUnavailable', description: 'Why a landscape has no candidate pass.' });
export type CandidatesUnavailable = z.infer<typeof CandidatesUnavailable>;

/**
 * The candidate pass of a landscape (owner decision 36): `complete` (every
 * endpoint ranked against every partner it is compatible with), `bounded`
 * (the partner bound, `partnersPerEndpoint` besides an endpoint's rule-tier
 * partners, left `partners` compatible partners of `endpoints` endpoints in
 * `models` models unranked: the most similar were ranked) or `unavailable`
 * (`reason`; the candidates and every count from them are missing).
 */
export const CandidatePassState = z
  .discriminatedUnion('state', [
    z.object({ state: z.literal('complete'), partnersPerEndpoint: count() }),
    z.object({
      state: z.literal('bounded'),
      partnersPerEndpoint: count(),
      endpoints: count(),
      models: count(),
      partners: count(),
    }),
    z.object({ state: z.literal('unavailable'), reason: CandidatesUnavailable }),
  ])
  .meta({
    id: 'CandidatePassState',
    description:
      'The candidate pass of a landscape: complete, bounded (how much the partner bound left unranked) or unavailable (why).',
  });
export type CandidatePassState = z.infer<typeof CandidatePassState>;
