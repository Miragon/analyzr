// The candidate generation and text similarity as they were before owner
// decision 36 (29628bc): every compatible partner scored, the whole text
// compared, the plain Levenshtein programme. The tests check the bounded
// versions against it where the bounds claim equality.
import type { Candidate, CandidateBasis, ProjectFacts } from '@analyzr/contracts';

import { textsOf } from '../../src/candidates.ts';
import {
  LINK_TYPES,
  canLink,
  indexLandscape,
  type Endpoint,
  type LandscapeIndex,
} from '../../src/endpoints.ts';
import { compareStrings, compareTriples, round4 } from '../../src/order.ts';
import { nameKey, rulesFromIndex } from '../../src/rules.ts';
import {
  JACCARD_WEIGHT,
  conceptOf,
  contentWords,
  hasLexicalEvidence,
  type Similarity,
  type TextForm,
} from '../../src/text.ts';

/** The plain dynamic programme over UTF-16 code units. */
export function levenshteinReference(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  let curr = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= b.length; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min((prev[j] ?? 0) + 1, (curr[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[b.length] ?? 0;
}

/** The whole text's form: all content words. */
export function textFormReference(raw: string): TextForm {
  const words = contentWords(raw);
  return { words: words.join(' '), concepts: [...new Set(words.map(conceptOf))].sort() };
}

function commonPrefix(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a.charCodeAt(i) === b.charCodeAt(i)) i++;
  return i;
}

function conceptsMatch(a: string, b: string): boolean {
  if (a === b) return true;
  const shorter = Math.min(a.length, b.length);
  if (shorter < 5) return false;
  const prefix = commonPrefix(a, b);
  return prefix >= shorter - 1 && Math.max(a.length, b.length) - prefix <= 4;
}

/** Greedy one-to-one matching over every pair. */
export function conceptJaccardReference(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const used = new Array<boolean>(b.length).fill(false);
  let matched = 0;
  for (const x of a) {
    for (let j = 0; j < b.length; j++) {
      if (!used[j] && conceptsMatch(x, b[j] ?? '')) {
        used[j] = true;
        matched++;
        break;
      }
    }
  }
  return matched / (a.length + b.length - matched);
}

function similarity(a: TextForm, b: TextForm): Similarity {
  const jaccard = round4(conceptJaccardReference(a.concepts, b.concepts));
  const lev =
    a.words === '' || b.words === ''
      ? 0
      : round4(
          1 - levenshteinReference(a.words, b.words) / Math.max(a.words.length, b.words.length),
        );
  return {
    jaccard,
    levenshtein: lev,
    score: round4(JACCARD_WEIGHT * jaccard + (1 - JACCARD_WEIGHT) * lev),
  };
}

function bestSimilarity(a: readonly TextForm[], b: readonly TextForm[]): Similarity {
  let best: Similarity = { jaccard: 0, levenshtein: 0, score: 0 };
  for (const x of a) {
    for (const y of b) {
      const s = similarity(x, y);
      if (
        s.score > best.score ||
        (s.score === best.score &&
          (s.jaccard > best.jaccard ||
            (s.jaccard === best.jaccard && s.levenshtein > best.levenshtein)))
      ) {
        best = s;
      }
    }
  }
  return best;
}

const BASIS_RANK: Readonly<Record<CandidateBasis, number>> = {
  rule: 0,
  key: 1,
  lexical: 2,
  compatible: 3,
};

const pairKey = (type: string, from: string, to: string) => `${type}|${from}|${to}`;

function isOpenCall(index: LandscapeIndex, e: Endpoint): boolean {
  return e.name === null || !index.processesById.has(e.name);
}

/** `generateCandidates` of 29628bc, default caps (5 lexical, 30 compatible). */
export function generateCandidatesReference(
  projectFacts: ProjectFacts,
  focusModelKey?: string,
): Candidate[] {
  const index = indexLandscape(projectFacts);
  const ruleRelations = rulesFromIndex(index).relations;
  const fixed = new Map<string, { basis: CandidateBasis; score: number }>();
  for (const r of ruleRelations) {
    const basis: CandidateBasis = r.tier === 'rule' ? 'rule' : r.tier === 'key' ? 'key' : 'lexical';
    fixed.set(pairKey(r.type, r.from, r.to), { basis, score: r.confidence });
  }
  const forms = new Map<Endpoint, TextForm[]>();
  const formsOf = (e: Endpoint) => {
    let f = forms.get(e);
    if (f === undefined) {
      f = textsOf(index, e).map(textFormReference);
      forms.set(e, f);
    }
    return f;
  };
  const out = new Map<string, Candidate>();
  const emit = (
    from: Endpoint,
    to: Endpoint,
    basis: CandidateBasis,
    score: number,
    sim: Similarity,
  ) => {
    const key = pairKey(from.type, from.ref, to.ref);
    const existing = out.get(key);
    if (existing !== undefined && BASIS_RANK[existing.basis] <= BASIS_RANK[basis]) return;
    out.set(key, {
      type: from.type,
      from: from.ref,
      to: to.ref,
      basis,
      score,
      signals: {
        keyEqual: from.fact.keyNorm !== '' && nameKey(from.fact.keyRaw) === nameKey(to.fact.keyRaw),
        jaccard: sim.jaccard,
        levenshtein: sim.levenshtein,
        eventDefCompatible: true,
      },
    });
  };
  const perspective = (self: Endpoint, partners: readonly Endpoint[]) => {
    const ranked = partners
      .map((p) => {
        const [from, to] = self.side === 'from' ? [self, p] : [p, self];
        return { partner: p, from, to, sim: bestSimilarity(formsOf(from), formsOf(to)) };
      })
      .sort(
        (a, b) =>
          b.sim.score - a.sim.score ||
          b.sim.jaccard - a.sim.jaccard ||
          compareStrings(a.partner.ref, b.partner.ref),
      );
    let lexical = 0;
    let compatible = 0;
    for (const r of ranked) {
      const f = fixed.get(pairKey(r.from.type, r.from.ref, r.to.ref));
      if (f !== undefined) emit(r.from, r.to, f.basis, f.score, r.sim);
      else if (lexical < 5 && hasLexicalEvidence(r.sim)) {
        lexical++;
        emit(r.from, r.to, 'lexical', r.sim.score, r.sim);
      } else if (compatible < 30) {
        compatible++;
        emit(r.from, r.to, 'compatible', r.sim.score, r.sim);
      }
    }
  };
  const inFocus = (e: Endpoint) => focusModelKey === undefined || e.modelKey === focusModelKey;
  for (const type of LINK_TYPES) {
    const froms = index.endpoints[type].from;
    const tos = index.endpoints[type].to;
    const rankedFroms = type === 'call' ? froms.filter((c) => isOpenCall(index, c)) : froms;
    for (const from of rankedFroms) {
      if (inFocus(from))
        perspective(
          from,
          tos.filter((to) => canLink(index, from, to)),
        );
    }
    for (const to of tos) {
      if (inFocus(to))
        perspective(
          to,
          rankedFroms.filter((from) => canLink(index, from, to)),
        );
    }
    if (type === 'call') {
      const byRef = new Map([...froms, ...tos].map((e) => [`${e.side}|${e.ref}`, e]));
      for (const r of ruleRelations) {
        const from = byRef.get(`from|${r.from}`);
        const to = byRef.get(`to|${r.to}`);
        if (r.type !== 'call' || from === undefined || to === undefined) continue;
        if (isOpenCall(index, from) || (!inFocus(from) && !inFocus(to))) continue;
        const basis: CandidateBasis =
          r.tier === 'rule' ? 'rule' : r.tier === 'key' ? 'key' : 'lexical';
        emit(from, to, basis, r.confidence, bestSimilarity(formsOf(from), formsOf(to)));
      }
    }
  }
  return [...out.values()].sort((a, b) => b.score - a.score || compareTriples(a, b));
}
