// Candidate generation for agents (CONCEPT §3 claim input, §7): per endpoint
// the rule and key matches, the top lexical matches and further compatible
// endpoints, in both directions. No LLM, deterministic.
import type {
  Candidate,
  CandidateBasis,
  CandidateSignals,
  DerivedRelation,
  ProjectFacts,
  Ref,
} from '@analyzr/contracts';

import {
  LINK_TYPES,
  canLink,
  fileStem,
  indexLandscape,
  type Endpoint,
  type LandscapeIndex,
  type LinkType,
  type ProcessEntry,
} from './endpoints.ts';
import { compareStrings, compareTriples } from './order.ts';
import { nameKey, rulesFromIndex } from './rules.ts';
import {
  bestSimilarity,
  conceptBucket,
  conceptsMatch,
  hasLexicalEvidence,
  textForm,
  type Similarity,
  type TextForm,
} from './text.ts';

export interface CandidateOptions {
  /** Top lexical matches per endpoint (default 5). */
  lexicalPerEndpoint?: number;
  /** Further compatible endpoints per endpoint, by descending similarity (default 30). */
  compatiblePerEndpoint?: number;
  /**
   * The partner bound (default 100, owner decision 36): an endpoint with at
   * most this many compatible partners is ranked against all of them; one
   * with more only against its rule-tier partners and at most this many
   * partners that share a concept with it.
   */
  partnersPerEndpoint?: number;
}

export const DEFAULT_LEXICAL_PER_ENDPOINT = 5;
export const DEFAULT_COMPATIBLE_PER_ENDPOINT = 30;
/**
 * About twice the most compatible partners of an endpoint in `nordwind-handel`
 * (48); every corpus landscape lies within.
 */
export const DEFAULT_PARTNERS_PER_ENDPOINT = 100;
/**
 * Inverted-index entries an endpoint above the partner bound visits at most,
 * per partner the bound admits; entries of its own process, of its rule-tier
 * partners and repeats count too.
 */
export const INDEX_ENTRIES_PER_PARTNER = 8;

const BASIS_RANK: Readonly<Record<CandidateBasis, number>> = {
  rule: 0,
  key: 1,
  lexical: 2,
  compatible: 3,
};

function basisOf(relation: DerivedRelation): CandidateBasis {
  if (relation.tier === 'rule') return 'rule';
  return relation.tier === 'key' ? 'key' : 'lexical';
}

function pairKey(type: string, from: string, to: string): string {
  return `${type}|${from}|${to}`;
}

const processesByRef = new WeakMap<LandscapeIndex, ReadonlyMap<string, ProcessEntry>>();

/** The landscape's first process of a ref, through a map built once per index. */
function processOf(index: LandscapeIndex, ref: string): ProcessEntry | undefined {
  let byRef = processesByRef.get(index);
  if (byRef === undefined) {
    const map = new Map<string, ProcessEntry>();
    for (const p of index.processes) if (!map.has(p.ref)) map.set(p.ref, p);
    processesByRef.set(index, map);
    byRef = map;
  }
  return byRef.get(ref);
}

/** The texts an endpoint is known by: label and names from refs (and, for processes, ids and the file stem). */
export function textsOf(index: LandscapeIndex, e: Endpoint): string[] {
  const f = e.fact;
  const texts = [f.label];
  if (e.type === 'call' && f.kind === 'process') {
    const p = processOf(index, e.ref);
    texts.push(p?.name ?? '', p?.participantName ?? '', f.keyRaw, fileStem(e.modelKey));
  } else if (e.type !== 'trigger') {
    texts.push(e.name ?? f.keyRaw);
  }
  return [...new Set(texts.filter((t) => t.trim() !== ''))];
}

/**
 * What candidate generation computes once per landscape, whatever the focus
 * model: the index, the rule tier's relations and the pairs they fix, and
 * the endpoints' text forms (filled as they are needed). Built by
 * {@link indexCandidates}; {@link generateCandidates} over the same facts
 * returns the same candidates with it as without it, cheaper when one
 * landscape is asked about many focus models (the import's dry run, M6 S2b
 * follow-up).
 */
export interface CandidateIndex {
  /** The facts it indexes: {@link generateCandidates} refuses other facts. */
  readonly projectFacts: ProjectFacts;
  readonly index: LandscapeIndex;
  readonly ruleRelations: readonly DerivedRelation[];
  /** Pairs fixed by the rule tier, with their basis and score. */
  readonly fixed: ReadonlyMap<string, { basis: CandidateBasis; score: number }>;
  /** Text forms by endpoint (of {@link index}); they depend on the index only. */
  readonly forms: Map<Endpoint, readonly TextForm[]>;
  /** Concepts by bucket ({@link conceptBucket}) per endpoint, filled as needed. */
  readonly buckets: Map<Endpoint, ReadonlyMap<string, readonly string[]>>;
  /** {@link nameKey} of each endpoint's key, filled as needed (the `keyEqual` signal). */
  readonly nameKeys: Map<Endpoint, string>;
  /** Per relation type, the endpoints the perspectives rank as partners; built when first needed. */
  readonly partners: Map<LinkType, TypePartners>;
}

/** The partners one side of a relation type offers the other side's perspectives. */
interface PartnerSide {
  /** Every `to` endpoint; every `from` endpoint but calls whose target is settled. Ordered by ref. */
  readonly all: readonly Endpoint[];
  readonly byRef: ReadonlyMap<Ref, Endpoint>;
  /** By owning process; an endpoint is never the partner of one in its own process. */
  readonly byProcess: ReadonlyMap<Ref, readonly Endpoint[]>;
  /**
   * The inverted index: concept bucket → the endpoints with a concept in it,
   * ordered by ref. Built when an endpoint of the other side first has more
   * partners than the bound.
   */
  postings?: ReadonlyMap<string, readonly Endpoint[]>;
}

interface TypePartners {
  readonly from: PartnerSide;
  readonly to: PartnerSide;
  /** Per endpoint (`side|ref`), the partners of its rule-tier pairs among those it ranks. */
  readonly fixedPartners: ReadonlyMap<string, readonly Endpoint[]>;
  /**
   * Per endpoint (`side|ref`), its partners in another process that a message
   * flow inside the file connects to it (never compatible, {@link canLink}).
   */
  readonly flowLinked: ReadonlyMap<string, number>;
}

/** The landscape-wide part of {@link generateCandidates}, to pass to several of its calls. */
export function indexCandidates(projectFacts: ProjectFacts): CandidateIndex {
  const index = indexLandscape(projectFacts);
  const ruleRelations = rulesFromIndex(index).relations;
  const fixed = new Map<string, { basis: CandidateBasis; score: number }>();
  for (const r of ruleRelations) {
    fixed.set(pairKey(r.type, r.from, r.to), { basis: basisOf(r), score: r.confidence });
  }
  return {
    projectFacts,
    index,
    ruleRelations,
    fixed,
    forms: new Map(),
    buckets: new Map(),
    nameKeys: new Map(),
    partners: new Map(),
  };
}

interface Context {
  readonly index: LandscapeIndex;
  readonly forms: Map<Endpoint, readonly TextForm[]>;
  readonly buckets: Map<Endpoint, ReadonlyMap<string, readonly string[]>>;
  readonly nameKeys: Map<Endpoint, string>;
  readonly partners: Map<LinkType, TypePartners>;
  /** Pairs fixed by the rule tier, with their basis and score. */
  readonly fixed: ReadonlyMap<string, { basis: CandidateBasis; score: number }>;
  readonly ruleRelations: readonly DerivedRelation[];
  readonly out: Map<string, Candidate>;
  /**
   * {@link projectCandidates} only: per focus model the best candidate of a
   * basis other than `compatible` its own perspectives emit, by pair.
   */
  readonly byFocus?: Map<string, Map<string, Candidate>>;
  readonly lexicalN: number;
  readonly compatibleN: number;
  readonly partnersN: number;
}

function formsOf(ctx: Context, e: Endpoint): readonly TextForm[] {
  let forms = ctx.forms.get(e);
  if (forms === undefined) {
    forms = textsOf(ctx.index, e).map(textForm);
    ctx.forms.set(e, forms);
  }
  return forms;
}

function nameKeyOf(ctx: Context, e: Endpoint): string {
  let key = ctx.nameKeys.get(e);
  if (key === undefined) {
    key = nameKey(e.fact.keyRaw);
    ctx.nameKeys.set(e, key);
  }
  return key;
}

/** An endpoint's concepts by bucket ({@link conceptBucket}), over all its texts. */
function bucketsOf(ctx: Context, e: Endpoint): ReadonlyMap<string, readonly string[]> {
  let buckets = ctx.buckets.get(e);
  if (buckets === undefined) {
    const made = new Map<string, string[]>();
    for (const form of formsOf(ctx, e)) {
      for (const concept of form.concepts) {
        const bucket = conceptBucket(concept);
        const list = made.get(bucket);
        if (list === undefined) made.set(bucket, [concept]);
        else if (!list.includes(concept)) list.push(concept);
      }
    }
    buckets = made;
    ctx.buckets.set(e, buckets);
  }
  return buckets;
}

function partnerSide(endpoints: readonly Endpoint[]): PartnerSide {
  const byProcess = new Map<Ref, Endpoint[]>();
  for (const e of endpoints) {
    const list = byProcess.get(e.process);
    if (list === undefined) byProcess.set(e.process, [e]);
    else list.push(e);
  }
  return { all: endpoints, byRef: new Map(endpoints.map((e) => [e.ref, e])), byProcess };
}

/** The partner sides of a relation type and its rule-tier partners, built once per index. */
function typePartners(ctx: Context, type: LinkType): TypePartners {
  const known = ctx.partners.get(type);
  if (known !== undefined) return known;
  const index = ctx.index;
  const froms = index.endpoints[type].from;
  const from = partnerSide(type === 'call' ? froms.filter((c) => isOpenCall(index, c)) : froms);
  const to = partnerSide(index.endpoints[type].to);
  const fixedPartners = new Map<string, Endpoint[]>();
  const add = (self: Endpoint, partner: Endpoint) => {
    const key = `${self.side}|${self.ref}`;
    const list = fixedPartners.get(key);
    if (list === undefined) fixedPartners.set(key, [partner]);
    else list.push(partner);
  };
  for (const r of ctx.ruleRelations) {
    if (r.type !== type) continue;
    const f = from.byRef.get(r.from);
    const t = to.byRef.get(r.to);
    if (f === undefined || t === undefined || !canLink(index, f, t)) continue;
    add(f, t);
    add(t, f);
  }
  const flowLinked = new Map<string, number>();
  const flowPairs = new Set<string>();
  for (const model of index.models) {
    for (const flow of model.messageFlows) {
      const f = from.byRef.get(flow.from);
      const t = to.byRef.get(flow.to);
      const pair = `${flow.from}>${flow.to}`;
      if (f === undefined || t === undefined || f.process === t.process || flowPairs.has(pair)) {
        continue;
      }
      flowPairs.add(pair);
      for (const key of [`from|${f.ref}`, `to|${t.ref}`]) {
        flowLinked.set(key, (flowLinked.get(key) ?? 0) + 1);
      }
    }
  }
  const made = { from, to, fixedPartners, flowLinked };
  ctx.partners.set(type, made);
  return made;
}

/**
 * How many partners of `side` an endpoint can link with: all but those in its
 * own process and those a message flow inside the file already connects to it.
 */
function compatibleCount(self: Endpoint, side: PartnerSide, t: TypePartners): number {
  return (
    side.all.length -
    (side.byProcess.get(self.process)?.length ?? 0) -
    (t.flowLinked.get(`${self.side}|${self.ref}`) ?? 0)
  );
}

/** The inverted index over one side's concepts, built on first use. */
function postingsOf(ctx: Context, side: PartnerSide): ReadonlyMap<string, readonly Endpoint[]> {
  if (side.postings !== undefined) return side.postings;
  const postings = new Map<string, Endpoint[]>();
  for (const e of side.all) {
    for (const bucket of bucketsOf(ctx, e).keys()) {
      const list = postings.get(bucket);
      if (list === undefined) postings.set(bucket, [e]);
      else list.push(e);
    }
  }
  side.postings = postings;
  return postings;
}

/**
 * The partners one endpoint is ranked against (owner decision 36). With at
 * most {@link CandidateOptions.partnersPerEndpoint} compatible partners: all
 * of them, as before the bound. With more: its rule-tier partners, and at
 * most the bound of the partners that share a concept with it (a concept of
 * one of its texts {@link conceptsMatch} one of the partner's, so the Jaccard
 * signal of that pair of texts is above zero), found through the inverted
 * index. It visits its concept buckets from the rarest, each bucket's
 * endpoints by ref, at most {@link INDEX_ENTRIES_PER_PARTNER} entries per
 * partner the bound admits, and keeps the partners sharing the most of its
 * buckets, then those met first.
 */
function partnersOf(ctx: Context, self: Endpoint): readonly Endpoint[] {
  const t = typePartners(ctx, self.type);
  const side = self.side === 'from' ? t.to : t.from;
  const cap = ctx.partnersN;
  // Without a message flow to a partner, every endpoint of another process is one.
  const flows = t.flowLinked.has(`${self.side}|${self.ref}`);
  const linked = (p: Endpoint): boolean =>
    p.process !== self.process &&
    (!flows || (self.side === 'from' ? canLink(ctx.index, self, p) : canLink(ctx.index, p, self)));
  if (compatibleCount(self, side, t) <= cap) {
    const all: Endpoint[] = [];
    for (const [process, members] of side.byProcess) {
      if (process === self.process) continue;
      for (const p of members) if (linked(p)) all.push(p);
    }
    return all;
  }
  const fixed = t.fixedPartners.get(`${self.side}|${self.ref}`) ?? [];
  const pool = new Set<Endpoint>(fixed);
  const postings = postingsOf(ctx, side);
  const mine = bucketsOf(ctx, self);
  const buckets = [...mine.keys()]
    .map((bucket) => ({ bucket, entries: postings.get(bucket) ?? [] }))
    .filter((b) => b.entries.length > 0)
    .sort((a, b) => a.entries.length - b.entries.length || compareStrings(a.bucket, b.bucket));
  // Shared buckets per partner met (in the order met).
  const shared = new Map<Endpoint, number>();
  let visits = cap * INDEX_ENTRIES_PER_PARTNER;
  scan: for (const { bucket, entries } of buckets) {
    // A bucket of a short concept holds that concept only; a longer one needs a match.
    const exact = bucket.startsWith('=');
    const concepts = mine.get(bucket) ?? [];
    for (const p of entries) {
      if (visits <= 0) break scan;
      visits--;
      if (pool.has(p) || !linked(p)) continue;
      if (!exact) {
        const theirs = bucketsOf(ctx, p).get(bucket) ?? [];
        if (!concepts.some((x) => theirs.some((y) => conceptsMatch(x, y)))) continue;
      }
      shared.set(p, (shared.get(p) ?? 0) + 1);
    }
  }
  if (shared.size <= cap) return [...fixed, ...shared.keys()];
  const byCount: Endpoint[][] = [];
  for (const [p, count] of shared) (byCount[count] ??= []).push(p);
  const out = [...fixed];
  const limit = fixed.length + cap;
  for (let count = byCount.length - 1; count > 0 && out.length < limit; count--) {
    for (const p of byCount[count] ?? []) {
      if (out.length >= limit) break;
      out.push(p);
    }
  }
  return out;
}

function signalsOf(ctx: Context, from: Endpoint, to: Endpoint, sim: Similarity): CandidateSignals {
  return {
    keyEqual: from.fact.keyNorm !== '' && nameKeyOf(ctx, from) === nameKeyOf(ctx, to),
    jaccard: sim.jaccard,
    levenshtein: sim.levenshtein,
    eventDefCompatible: true,
  };
}

const candidateOf = (
  ctx: Context,
  from: Endpoint,
  to: Endpoint,
  basis: CandidateBasis,
  score: number,
  sim: Similarity,
): Candidate => ({
  type: from.type,
  from: from.ref,
  to: to.ref,
  basis,
  score,
  signals: signalsOf(ctx, from, to, sim),
});

/**
 * Keeps the candidate of a pair with the better basis (the first on a tie;
 * candidates of one pair and basis are equal whichever perspective emits
 * them) and, for {@link projectCandidates}, notes it for the focus models
 * whose perspectives emit it (`owners`).
 */
function emit(
  ctx: Context,
  from: Endpoint,
  to: Endpoint,
  basis: CandidateBasis,
  score: number,
  sim: Similarity,
  owners: readonly string[],
): void {
  const key = pairKey(from.type, from.ref, to.ref);
  const rank = BASIS_RANK[basis];
  const existing = ctx.out.get(key);
  let made: Candidate | undefined;
  if (existing === undefined || BASIS_RANK[existing.basis] > rank) {
    made = candidateOf(ctx, from, to, basis, score, sim);
    ctx.out.set(key, made);
  }
  if (ctx.byFocus === undefined || basis === 'compatible') return;
  for (const owner of owners) {
    let pairs = ctx.byFocus.get(owner);
    if (pairs === undefined) {
      pairs = new Map();
      ctx.byFocus.set(owner, pairs);
    }
    const known = pairs.get(key);
    if (known !== undefined && BASIS_RANK[known.basis] <= rank) continue;
    made ??= candidateOf(ctx, from, to, basis, score, sim);
    pairs.set(key, made);
  }
}

/**
 * Calls whose target is open: an expression, no `calledElement`, or a
 * constant no process has as id. Only these get lexical and compatible
 * partners; a call whose id matches is settled by the rule tier.
 */
function isOpenCall(index: LandscapeIndex, e: Endpoint): boolean {
  return e.name === null || !index.processesById.has(e.name);
}

/** Ranks the partners of one endpoint and emits its candidates. */
function perspective(ctx: Context, self: Endpoint, partners: readonly Endpoint[]): void {
  const ranked = partners
    .map((p) => {
      const [from, to] = self.side === 'from' ? [self, p] : [p, self];
      return { partner: p, from, to, sim: bestSimilarity(formsOf(ctx, from), formsOf(ctx, to)) };
    })
    .sort(
      (a, b) =>
        b.sim.score - a.sim.score ||
        b.sim.jaccard - a.sim.jaccard ||
        compareStrings(a.partner.ref, b.partner.ref),
    );
  let lexical = 0;
  let compatible = 0;
  const owners = [self.modelKey];
  for (const r of ranked) {
    const fixed = ctx.fixed.get(pairKey(r.from.type, r.from.ref, r.to.ref));
    if (fixed !== undefined) {
      emit(ctx, r.from, r.to, fixed.basis, fixed.score, r.sim, owners);
    } else if (lexical < ctx.lexicalN && hasLexicalEvidence(r.sim)) {
      lexical++;
      emit(ctx, r.from, r.to, 'lexical', r.sim.score, r.sim, owners);
    } else if (compatible < ctx.compatibleN) {
      compatible++;
      emit(ctx, r.from, r.to, 'compatible', r.sim.score, r.sim, owners);
    }
  }
}

/**
 * Candidate pairs for agents (claim input, CONCEPT §3), per endpoint and in
 * both directions:
 * - `rule` and `key` pairs of {@link runRules} (score = rule confidence);
 * - the top `lexicalPerEndpoint` matches with lexical evidence (a shared
 *   concept after stopword removal, DE/EN synonyms and transliteration, or a
 *   relative Levenshtein ≥ 0.75), ranked by
 *   `0.6 · Jaccard + 0.4 · relative Levenshtein`;
 * - up to `compatiblePerEndpoint` further compatible endpoints, by the same
 *   score, so agents can find semantic links lexical similarity misses.
 *
 * Only compatible pairs appear (`EVENT_DEF_COMPATIBILITY`, endpoints in
 * different processes, scope rules, no message flow inside the file between
 * them). Calls get lexical and compatible partners only while their target is
 * open (expression, missing, or matching no process id).
 *
 * With `focusModelKey`, the perspectives of that model's endpoints only:
 * its throws, ends and calls towards every other process, and every other
 * process's throws, ends and calls towards its catches, starts and
 * processes. Without it, the union over all endpoints.
 *
 * Sorted by score descending, then `(type, from, to)`; deterministic.
 *
 * @param prepared {@link indexCandidates} of these very facts, shared by
 *   several calls (the same candidates, computed once per landscape)
 * @throws {Error} when `prepared` indexes other facts
 */
export function generateCandidates(
  projectFacts: ProjectFacts,
  focusModelKey?: string,
  options?: CandidateOptions,
  prepared?: CandidateIndex,
): Candidate[] {
  return run(projectFacts, focusModelKey, options, prepared);
}

/** What {@link projectCandidates} returns. */
export interface ProjectCandidates {
  /** {@link generateCandidates} without a focus model. */
  candidates: Candidate[];
  /**
   * Per model key, the candidates {@link generateCandidates} with that focus
   * model gives of a basis other than `compatible` (the search space), in
   * its order; a model without any is missing.
   */
  byFocus: Map<string, Candidate[]>;
}

/**
 * {@link generateCandidates} without a focus model and, from the same pass,
 * what each focus model's own call gives of a basis other than `compatible`
 * (the server's summary of the agents' next run, M6 S2b follow-up step 3b):
 * a focus model's candidates are those its own endpoints' perspectives emit,
 * which the pass computes anyway, so the per-model part costs no call per
 * model. The candidates are those {@link generateCandidates} returns.
 *
 * @throws {Error} when `prepared` indexes other facts
 */
export function projectCandidates(
  projectFacts: ProjectFacts,
  options?: CandidateOptions,
  prepared?: CandidateIndex,
): ProjectCandidates {
  const byFocus = new Map<string, Map<string, Candidate>>();
  const candidates = run(projectFacts, undefined, options, prepared, byFocus);
  return {
    candidates,
    byFocus: new Map(
      [...byFocus].map(([modelKey, pairs]) => [modelKey, sortCandidates([...pairs.values()])]),
    ),
  };
}

const sortCandidates = (list: Candidate[]): Candidate[] =>
  list.sort((a, b) => b.score - a.score || compareTriples(a, b));

function contextOf(
  prepared: CandidateIndex,
  options: CandidateOptions | undefined,
  byFocus?: Map<string, Map<string, Candidate>>,
): Context {
  return {
    index: prepared.index,
    forms: prepared.forms,
    buckets: prepared.buckets,
    nameKeys: prepared.nameKeys,
    partners: prepared.partners,
    fixed: prepared.fixed,
    ruleRelations: prepared.ruleRelations,
    out: new Map(),
    ...(byFocus === undefined ? {} : { byFocus }),
    lexicalN: options?.lexicalPerEndpoint ?? DEFAULT_LEXICAL_PER_ENDPOINT,
    compatibleN: options?.compatiblePerEndpoint ?? DEFAULT_COMPATIBLE_PER_ENDPOINT,
    partnersN: options?.partnersPerEndpoint ?? DEFAULT_PARTNERS_PER_ENDPOINT,
  };
}

/**
 * Per endpoint a perspective ranks (`type|side|ref`), the refs of the
 * partners it is ranked against, ordered by ref: what the partner bound
 * admits (owner decision 36), for its tests.
 */
export function rankedPartners(
  prepared: CandidateIndex,
  options?: CandidateOptions,
): Map<string, Ref[]> {
  const ctx = contextOf(prepared, options);
  const out = new Map<string, Ref[]>();
  for (const type of LINK_TYPES) {
    const sides = typePartners(ctx, type);
    for (const self of [...sides.from.all, ...sides.to.all]) {
      out.set(
        `${type}|${self.side}|${self.ref}`,
        partnersOf(ctx, self)
          .map((p) => p.ref)
          .sort(compareStrings),
      );
    }
  }
  return out;
}

function run(
  projectFacts: ProjectFacts,
  focusModelKey: string | undefined,
  options: CandidateOptions | undefined,
  prepared: CandidateIndex | undefined,
  byFocus?: Map<string, Map<string, Candidate>>,
): Candidate[] {
  if (prepared !== undefined && prepared.projectFacts !== projectFacts) {
    throw new Error('generateCandidates: the prepared index is of other facts');
  }
  const ctx = contextOf(prepared ?? indexCandidates(projectFacts), options, byFocus);
  const { index, ruleRelations } = ctx;
  const inFocus = (e: Endpoint): boolean =>
    focusModelKey === undefined || e.modelKey === focusModelKey;

  for (const type of LINK_TYPES) {
    const froms = index.endpoints[type].from;
    const tos = index.endpoints[type].to;
    const sides = typePartners(ctx, type);
    for (const self of [...sides.from.all, ...sides.to.all]) {
      if (inFocus(self)) perspective(ctx, self, partnersOf(ctx, self));
    }
    // Pairs of settled calls (accepted, or ambiguous ids) are not ranked above; add them directly.
    if (type === 'call') {
      const byRef = new Map([...froms, ...tos].map((e) => [`${e.side}|${e.ref}`, e]));
      for (const r of ruleRelations) {
        const from = byRef.get(`from|${r.from}`);
        const to = byRef.get(`to|${r.to}`);
        if (r.type !== 'call' || from === undefined || to === undefined) continue;
        if (isOpenCall(index, from) || (!inFocus(from) && !inFocus(to))) continue;
        const f = basisOf(r);
        // Either end's focus model emits it.
        const owners =
          from.modelKey === to.modelKey ? [from.modelKey] : [from.modelKey, to.modelKey];
        emit(
          ctx,
          from,
          to,
          f,
          r.confidence,
          bestSimilarity(formsOf(ctx, from), formsOf(ctx, to)),
          owners,
        );
      }
    }
  }

  return sortCandidates([...ctx.out.values()]);
}
