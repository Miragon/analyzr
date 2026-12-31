// Assessment of one pair that an agent or a human proposes (CONCEPT §3
// "Validation", §2 "Assertions"): is it a possible relation at all, and which
// tier does the server record for it? No LLM, deterministic.
import type { CandidateSignals, ProjectFacts, Ref, Tier } from '@analyzr/contracts';

import { textsOf } from './candidates.ts';
import {
  canLink,
  indexLandscape,
  type Endpoint,
  type LinkType,
  type ProcessEntry,
} from './endpoints.ts';
import { round4 } from './order.ts';
import { callPairTier, nameKey } from './rules.ts';
import { bestSimilarity, hasLexicalEvidence, wholeTextForm, type TextForm } from './text.ts';

/** Why a pair can never be a relation of its type. */
export type PairRejection = 'unknown-ref' | 'type-mismatch' | 'same-process' | 'message-flow';

/** Tier of a proposal, computed by the server, never sent by agents. */
export type ProposalTier = Extract<Tier, 'key' | 'lexical' | 'semantic'>;

export type PairAssessment =
  | {
      ok: true;
      tier: ProposalTier;
      score: number;
      signals: CandidateSignals;
      /**
       * The models only hint at the link: an end its model does not state
       * ({@link Endpoint.inferred}), or a call without a target. An agent may
       * propose it as a question to a person only (`MAX_HINTED_CONFIDENCE`).
       */
      hinted: boolean;
    }
  | { ok: false; reason: PairRejection };

export interface PairQuery {
  type: LinkType;
  from: Ref;
  to: Ref;
}

/**
 * Prepares the landscape once and returns a function that assesses pairs:
 * - `unknown-ref`: an end is not an element of the head facts (no
 *   hallucinated elements);
 * - `type-mismatch`: an end cannot take that side of the type (fact kind,
 *   event definition, scope: `endpointRole`; or, where the model does not say
 *   it, `inferredRoles`);
 * - `same-process`, `message-flow`: both ends in one process, or already
 *   joined by a message flow inside their file (a fact, not a relation);
 * - otherwise the tier: `key` for the rule tier's own pairs and identical
 *   names from real refs, `lexical` with lexical evidence (shared concept or
 *   relative Levenshtein ≥ 0.75), else `semantic`, rated on the endpoints'
 *   whole texts (`wholeTextForm`), not the candidates' bounded forms.
 *
 * Within the text bounds (`MAX_SCORED_WORDS` content words,
 * `MAX_SCORED_LENGTH` code units), where every corpus text lies, this tier
 * and the candidates' agree. Beyond them they can differ either way (blind
 * review 12): a word shared only after the bounds makes a pair `lexical`
 * here but no `lexical` candidate (`compatible` at best, so no pair to
 * judge), and texts alike only in a long first word a `lexical` candidate
 * but `semantic` here (their whole words share no concept). Documented in
 * DEVELOPMENT.md "Bounded candidate scoring", second review, item 6.
 *
 * A call's rule tier is judged on the pair itself (`callPairTier`), not
 * looked up among the rule tier's relations: above the bounds of owner
 * decision 35 the rule tier proposes none of a name's pairs, and an agent's
 * proposal of a call matched by file stem would fall from `key` to
 * `lexical`. Message and signal pairs of the rule tier have equal names, so
 * `keyEqual` already gives them `key`.
 */
export function createPairAssessor(
  projectFacts: ProjectFacts,
): (pair: PairQuery) => PairAssessment {
  const index = indexLandscape(projectFacts);
  const refs = new Set<string>();
  for (const model of index.models) for (const fact of model.facts) refs.add(fact.ref);
  const endpoints = new Map<string, Endpoint>();
  for (const stated of [index.inferred, index.endpoints]) {
    for (const [type, sides] of Object.entries(stated)) {
      for (const [side, list] of Object.entries(sides)) {
        for (const e of list) endpoints.set(`${type}|${side}|${e.ref}`, e);
      }
    }
  }
  /** Processes by the ref of their endpoint (the `to` end of a call). */
  const processes = new Map<string, ProcessEntry>();
  for (const p of index.processes) if (p.endpoint !== null) processes.set(p.endpoint.ref, p);
  const forms = new Map<string, readonly TextForm[]>();
  const formsOf = (e: Endpoint): readonly TextForm[] => {
    const key = `${e.type}|${e.side}|${e.ref}`;
    let f = forms.get(key);
    if (f === undefined) {
      // The whole texts, not the candidates' bounded forms (owner decision 36, „Alle beheben“):
      // one pair costs little, and a shared word late in a long label still counts.
      f = textsOf(index, e).map(wholeTextForm);
      forms.set(key, f);
    }
    return f;
  };

  return ({ type, from, to }) => {
    if (!refs.has(from) || !refs.has(to)) return { ok: false, reason: 'unknown-ref' };
    const f = endpoints.get(`${type}|from|${from}`);
    const t = endpoints.get(`${type}|to|${to}`);
    if (f === undefined || t === undefined) return { ok: false, reason: 'type-mismatch' };
    if (f.process === t.process) return { ok: false, reason: 'same-process' };
    if (!canLink(index, f, t)) return { ok: false, reason: 'message-flow' };

    const sim = bestSimilarity(formsOf(f), formsOf(t));
    const keyEqual = f.name !== null && t.name !== null && nameKey(f.name) === nameKey(t.name);
    const callee = type === 'call' ? processes.get(t.ref) : undefined;
    const ruleTier: Tier | null = callee === undefined ? null : callPairTier(index, f, callee);
    const tier: ProposalTier =
      ruleTier === 'rule' || ruleTier === 'key' || keyEqual
        ? 'key'
        : ruleTier === 'lexical' || hasLexicalEvidence(sim)
          ? 'lexical'
          : 'semantic';
    return {
      ok: true,
      tier,
      score: round4(sim.score),
      signals: {
        keyEqual,
        jaccard: sim.jaccard,
        levenshtein: sim.levenshtein,
        eventDefCompatible: true,
      },
      hinted: f.inferred || t.inferred || (type === 'call' && f.fact.keyRaw === ''),
    };
  };
}
