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
  bestSimilarityBound,
  conceptBucket,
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
  /** The same per inferred endpoint (`inferredRoles`; default 5). */
  compatiblePerInferred?: number;
  /**
   * The partner bound (default 100, owner decision 36): an endpoint with at
   * most as many compatible partners as the landscape's bound
   * ({@link partnerBound}) is ranked against all of them; one with more
   * only against its rule-tier partners and the bound's number of partners
   * that share a concept with it, the most similar first.
   */
  partnersPerEndpoint?: number;
  /**
   * The pass budget (default {@link CANDIDATE_PASS_BUDGET}, owner decision
   * 36, „Budget + Worker“): a landscape's partner bound shrinks with its
   * weight so that the texts one pass compares stay within it.
   */
  passBudget?: number;
}

export const DEFAULT_LEXICAL_PER_ENDPOINT = 5;
export const DEFAULT_COMPATIBLE_PER_ENDPOINT = 30;
/**
 * Fewer than for an end the model states: a task that talks to a pool, or a
 * subprocess without content, often means nothing in the landscape (M6
 * §3.12), and with 30 such boxes gave four times the pairs for no pair more
 * that is right (`nordwind-handel` drawn as tasks and pools).
 */
export const DEFAULT_COMPATIBLE_PER_INFERRED = 5;
/**
 * About twice the most compatible partners of an endpoint in `nordwind-handel`
 * (48); every corpus landscape lies within.
 */
export const DEFAULT_PARTNERS_PER_ENDPOINT = 100;
/**
 * What one candidate pass may spend on finding partners above the partner
 * bound (owner decision 36, „Budget + Worker“): the landscape's partner
 * bound is this over its weight ({@link partnerBound},
 * {@link CandidateIndex.weight}), at most
 * {@link DEFAULT_PARTNERS_PER_ENDPOINT}, so the texts a pass compares
 * besides the rule tier's pairs stay below this times
 * {@link INDEX_ENTRIES_PER_PARTNER} for every landscape, and the candidates
 * it emits besides them below this (an endpoint without a text weighs one,
 * so a pass of thousands of them is bounded as well). Every corpus landscape
 * keeps 100 (`nordwind-handel` weighs 589); a file at the element limit,
 * 49,982 endpoints of one text each, gets 6; five such files, the most one
 * import holds, 1. Measured in DEVELOPMENT.md "Bounded candidate scoring".
 */
export const CANDIDATE_PASS_BUDGET = 300_000;
/**
 * Inverted-index entries an endpoint above the partner bound visits at most,
 * per partner the bound admits; entries of its own process, of its rule-tier
 * partners and repeats count too. Every partner met is compared exactly, but
 * one whose score cannot beat the last of those kept only by its Jaccard
 * ({@link bestSimilarityBound}).
 */
export const INDEX_ENTRIES_PER_PARTNER = 8;

/**
 * The partners one endpoint of a landscape is ranked against at most,
 * besides its rule-tier partners (owner decision 36): the partner bound, as
 * far as the pass budget lets every endpoint the landscape ranks have that
 * many, `⌊passBudget / weight⌋` ({@link CandidateIndex.weight}).
 */
export function partnerBound(weight: number, options?: CandidateOptions): number {
  const cap = options?.partnersPerEndpoint ?? DEFAULT_PARTNERS_PER_ENDPOINT;
  const budget = options?.passBudget ?? CANDIDATE_PASS_BUDGET;
  return weight === 0 ? cap : Math.min(cap, Math.floor(budget / weight));
}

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
  /**
   * The endpoints the landscape ranks: every `to` endpoint; every `from`
   * endpoint but calls whose target is settled; every inferred one.
   */
  readonly perspectives: number;
  /**
   * The comparisons of two texts one partner more per endpoint costs a pass
   * at most: over the endpoints it ranks, each one's texts times the most
   * texts an endpoint of the other side of its type has, an endpoint without
   * a text counted as one (the pass budget's divisor, {@link partnerBound}).
   * At least the number of endpoints with a partner, so the candidates a
   * pass emits besides the rule tier's pairs, at most the partner bound per
   * endpoint, stay within the pass budget too.
   */
  readonly weight: number;
  readonly ruleRelations: readonly DerivedRelation[];
  /** Pairs fixed by the rule tier, with their basis and score. */
  readonly fixed: ReadonlyMap<string, { basis: CandidateBasis; score: number }>;
  /** Text forms by endpoint (of {@link index}); they depend on the index only. */
  readonly forms: Map<Endpoint, readonly TextForm[]>;
  /** The concept buckets ({@link conceptBucket}) per endpoint, filled as needed. */
  readonly buckets: Map<Endpoint, ReadonlySet<string>>;
  /** {@link nameKey} of each endpoint's key, filled as needed (the `keyEqual` signal). */
  readonly nameKeys: Map<Endpoint, string>;
  /**
   * Per relation type, the endpoints the perspectives rank as partners; built
   * when first needed. What inferred endpoints rank besides (`inferred`): the
   * inferred ones of the other side too.
   */
  readonly partners: Map<LinkType | `inferred ${LinkType}`, TypePartners>;
}

/** The partners one side of a relation type offers the other side's perspectives. */
interface PartnerSide {
  /** Every `to` endpoint; every `from` endpoint but calls whose target is settled. Ordered by ref. */
  readonly all: readonly Endpoint[];
  /** Each endpoint's place in {@link all}: its ref's order, compared as a number. */
  readonly rank: ReadonlyMap<Endpoint, number>;
  readonly byRef: ReadonlyMap<Ref, Endpoint>;
  /** By owning process; an endpoint is never the partner of one in its own process. */
  readonly byProcess: ReadonlyMap<Ref, readonly Endpoint[]>;
  /**
   * The inverted index: concept bucket → the endpoints with a concept in it,
   * ordered by ref. Built when an endpoint of the other side first has more
   * partners than the bound.
   */
  postings?: ReadonlyMap<string, readonly Endpoint[]>;
  /**
   * Text form words → the endpoints with a text of these words, ordered by
   * ref: the partners a perspective scores 1. Built with {@link postings}.
   */
  same?: ReadonlyMap<string, readonly Endpoint[]>;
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
  // What one partner more per endpoint costs the pass: per side, its texts times the most
  // texts an endpoint of the other side has (each comparison is one of every pair of texts).
  // An endpoint without a text counts as one: ranking a partner and emitting its candidate
  // cost the pass as much without a text, so the candidates too stay within the budget.
  let perspectives = 0;
  let weight = 0;
  for (const type of LINK_TYPES) {
    const { from: froms, to } = index.endpoints[type];
    const from = type === 'call' ? froms.filter((c) => isOpenCall(index, c)) : froms;
    const texts = (list: readonly Endpoint[]) =>
      list.map((e) => Math.max(1, textsOf(index, e).length));
    const fromTexts = texts(from);
    const toTexts = texts(to);
    const most = (counts: readonly number[]) => counts.reduce((m, n) => (n > m ? n : m), 0);
    const sum = (counts: readonly number[]) => counts.reduce((a, n) => a + n, 0);
    perspectives += from.length + to.length;
    weight += sum(fromTexts) * most(toTexts) + sum(toTexts) * most(fromTexts);
    const inferredFrom = texts(index.inferred[type].from);
    const inferredTo = texts(index.inferred[type].to);
    perspectives += inferredFrom.length + inferredTo.length;
    weight +=
      sum(inferredFrom) * Math.max(most(toTexts), most(inferredTo)) +
      sum(inferredTo) * Math.max(most(fromTexts), most(inferredFrom));
  }
  return {
    projectFacts,
    index,
    perspectives,
    weight,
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
  readonly buckets: Map<Endpoint, ReadonlySet<string>>;
  readonly nameKeys: Map<Endpoint, string>;
  readonly partners: CandidateIndex['partners'];
  /** Pairs fixed by the rule tier, with their basis and score. */
  readonly fixed: ReadonlyMap<string, { basis: CandidateBasis; score: number }>;
  readonly ruleRelations: readonly DerivedRelation[];
  readonly out: Map<string, Candidate>;
  /**
   * {@link projectCandidates} only: per focus model the best candidate of a
   * basis other than `compatible` its own perspectives emit, by pair.
   */
  readonly byFocus?: Map<string, Map<string, Candidate>>;
  /**
   * {@link candidatePass} only: per focus model the best candidate of every
   * basis its own perspectives emit, by pair (its `generateCandidates`).
   */
  readonly around?: Map<string, Map<string, Candidate>>;
  /** Per model key, its endpoints with compatible partners left unranked and how many. */
  readonly leftOut: Map<string, { endpoints: number; partners: number }>;
  /** Per end (`type|side|ref`), the pairs other models' inferred ends have there. */
  readonly hints: Map<string, Hint[]>;
  readonly lexicalN: number;
  readonly compatibleN: number;
  readonly compatibleInferredN: number;
  /** The landscape's partner bound ({@link partnerBound}). */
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

/** An endpoint's concept buckets ({@link conceptBucket}), over all its texts, in order met. */
function bucketsOf(ctx: Context, e: Endpoint): ReadonlySet<string> {
  let buckets = ctx.buckets.get(e);
  if (buckets === undefined) {
    buckets = new Set(formsOf(ctx, e).flatMap((form) => form.concepts.map(conceptBucket)));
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
  return {
    all: endpoints,
    rank: new Map(endpoints.map((e, i) => [e, i])),
    byRef: new Map(endpoints.map((e) => [e.ref, e])),
    byProcess,
  };
}

/**
 * The partner sides of a relation type and its rule-tier partners, built once
 * per index: for a stated endpoint the stated ones, for an inferred one the
 * inferred ones too (two tasks may talk to each other's pools).
 */
function typePartners(ctx: Context, type: LinkType, inferred: boolean): TypePartners {
  const key = inferred ? (`inferred ${type}` as const) : type;
  const known = ctx.partners.get(key);
  if (known !== undefined) return known;
  const index = ctx.index;
  const froms = index.endpoints[type].from;
  const open = type === 'call' ? froms.filter((c) => isOpenCall(index, c)) : froms;
  const side = (stated: readonly Endpoint[], more: readonly Endpoint[]): PartnerSide =>
    partnerSide(
      inferred && more.length > 0
        ? [...stated, ...more].sort((a, b) => compareStrings(a.ref, b.ref))
        : stated,
    );
  const from = side(open, index.inferred[type].from);
  const to = side(index.endpoints[type].to, index.inferred[type].to);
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
  ctx.partners.set(key, made);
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
    for (const bucket of bucketsOf(ctx, e)) {
      const list = postings.get(bucket);
      if (list === undefined) postings.set(bucket, [e]);
      else list.push(e);
    }
  }
  const same = new Map<string, Endpoint[]>();
  for (const e of side.all) {
    for (const words of new Set(formsOf(ctx, e).map((form) => form.words))) {
      if (words === '') continue;
      const list = same.get(words);
      if (list === undefined) same.set(words, [e]);
      else list.push(e);
    }
  }
  side.postings = postings;
  side.same = same;
  return postings;
}

/** A partner met in the inverted index and its similarity to the endpoint ranking it. */
interface Scored {
  partner: Endpoint;
  sim: Similarity;
  /** Its place by ref ({@link PartnerSide.rank}). */
  rank: number;
}

/** The ranking's order ({@link perspective}): score, then Jaccard, both descending, then by ref. */
const ranksBefore = (a: Scored, b: Scored): boolean =>
  a.sim.score !== b.sim.score
    ? a.sim.score > b.sim.score
    : a.sim.jaccard !== b.sim.jaccard
      ? a.sim.jaccard > b.sim.jaccard
      : a.rank < b.rank;

/** Adds `s` to `kept` (at most `cap`, in the ranking's order) when it belongs among them. */
function keep(kept: Scored[], s: Scored, cap: number): void {
  if (kept.length === cap) {
    const last = kept[cap - 1];
    if (last === undefined || !ranksBefore(s, last)) return;
    kept.pop();
  }
  let at = kept.length;
  while (at > 0 && ranksBefore(s, kept[at - 1] as Scored)) at--;
  kept.splice(at, 0, s);
}

/**
 * The partners one endpoint is ranked against (owner decision 36), and how
 * many partners it is compatible with. With at most the landscape's bound
 * ({@link partnerBound}) of compatible partners: all of them, as before the
 * bound. With more: its rule-tier partners, and the bound's number of those
 * it meets in the inverted index, the most similar first („Nach
 * Ähnlichkeit“): it reads first the partners with a text of the same words
 * as one of its own (they score 1), then its concept buckets from the
 * rarest, each bucket's entries by ref, at most
 * {@link INDEX_ENTRIES_PER_PARTNER} entries per partner the bound admits;
 * it scores every partner met that can still be among the best
 * ({@link bestSimilarityBound}) and keeps the bound's number in the
 * ranking's own order: score, then Jaccard, then ref. A concept that
 * `conceptsMatch` one of the partner's shares its bucket
 * ({@link conceptBucket}), so every partner with a Jaccard signal above zero
 * is among those met while the entries last.
 */
function partnersOf(
  ctx: Context,
  self: Endpoint,
): {
  partners: readonly Endpoint[];
  compatible: number;
  /** The similarities of the partners it scored to select them. */
  scored?: ReadonlyMap<Endpoint, Similarity>;
} {
  const t = typePartners(ctx, self.type, self.inferred);
  const side = self.side === 'from' ? t.to : t.from;
  const cap = ctx.partnersN;
  // Without a message flow to a partner, every endpoint of another process is one.
  const flows = t.flowLinked.has(`${self.side}|${self.ref}`);
  const linked = (p: Endpoint): boolean =>
    p.process !== self.process &&
    (!flows || (self.side === 'from' ? canLink(ctx.index, self, p) : canLink(ctx.index, p, self)));
  const compatible = compatibleCount(self, side, t);
  if (compatible <= cap) {
    const all: Endpoint[] = [];
    for (const [process, members] of side.byProcess) {
      if (process === self.process) continue;
      for (const p of members) if (linked(p)) all.push(p);
    }
    return { partners: all, compatible };
  }
  const fixed = t.fixedPartners.get(`${self.side}|${self.ref}`) ?? [];
  if (cap === 0) return { partners: fixed, compatible };
  const met = new Set<Endpoint>(fixed);
  const postings = postingsOf(ctx, side);
  const own = formsOf(ctx, self);
  const same = [...new Set(own.map((form) => form.words))]
    .map((words) => ({ bucket: '', entries: side.same?.get(words) ?? [] }))
    .filter((b) => b.entries.length > 0);
  const buckets = [
    ...same,
    ...[...bucketsOf(ctx, self)]
      .map((bucket) => ({ bucket, entries: postings.get(bucket) ?? [] }))
      .filter((b) => b.entries.length > 0)
      .sort((a, b) => a.entries.length - b.entries.length || compareStrings(a.bucket, b.bucket)),
  ];
  const kept: Scored[] = [];
  let visits = cap * INDEX_ENTRIES_PER_PARTNER;
  scan: for (const { entries } of buckets) {
    for (const p of entries) {
      if (visits <= 0) break scan;
      visits--;
      if (met.has(p)) continue;
      met.add(p);
      if (!linked(p)) continue;
      const [from, to] = self.side === 'from' ? [own, formsOf(ctx, p)] : [formsOf(ctx, p), own];
      // A partner whose score cannot reach the last one kept is not scored: the bound costs
      // the Jaccard only, the score a Levenshtein besides (the bound is ≥ the score).
      const last = kept.length === cap ? kept[cap - 1] : undefined;
      if (last !== undefined && bestSimilarityBound(from, to).bound < last.sim.score) continue;
      keep(kept, { partner: p, sim: bestSimilarity(from, to), rank: side.rank.get(p) ?? 0 }, cap);
    }
  }
  return {
    partners: [...fixed, ...kept.map((s) => s.partner)],
    compatible,
    scored: new Map(kept.map((s) => [s.partner, s.sim])),
  };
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
 * them) and, for {@link projectCandidates} and {@link candidatePass}, notes
 * it for the focus models whose perspectives emit it (`owners`).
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
  for (const focus of [ctx.around, basis === 'compatible' ? undefined : ctx.byFocus]) {
    if (focus === undefined) continue;
    for (const owner of owners) {
      let pairs = focus.get(owner);
      if (pairs === undefined) {
        pairs = new Map();
        focus.set(owner, pairs);
      }
      const known = pairs.get(key);
      if (known !== undefined && BASIS_RANK[known.basis] <= rank) continue;
      made ??= candidateOf(ctx, from, to, basis, score, sim);
      pairs.set(key, made);
    }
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

/** The endpoints of a type that rank partners: the stated ones, then the inferred ones. */
function perspectivesOf(ctx: Context, type: LinkType): Endpoint[] {
  const { from, to } = typePartners(ctx, type, false);
  const inferred = ctx.index.inferred[type];
  return [...from.all, ...to.all, ...inferred.from, ...inferred.to];
}

/** A `lexical` pair of an inferred end, as {@link hintsAtPartners} ranks it for its partner. */
interface Hint {
  self: Endpoint;
  partner: Endpoint;
  from: Endpoint;
  to: Endpoint;
  sim: Similarity;
}

/**
 * Ranks the partners of one endpoint and emits its candidates, for its own
 * model's focus. The `lexical` ones an inferred end has in another model are
 * kept for that model as well (`ctx.hints`, {@link hintsAtPartners}); with
 * `only`, a focus model that is not the endpoint's, just those in it.
 */
function perspective(
  ctx: Context,
  self: Endpoint,
  { partners, scored }: Pick<ReturnType<typeof partnersOf>, 'partners' | 'scored'>,
  only?: string,
): void {
  const ranked = partners
    .map((p) => {
      const [from, to] = self.side === 'from' ? [self, p] : [p, self];
      const sim = scored?.get(p) ?? bestSimilarity(formsOf(ctx, from), formsOf(ctx, to));
      return { partner: p, from, to, sim };
    })
    .sort(
      (a, b) =>
        b.sim.score - a.sim.score ||
        b.sim.jaccard - a.sim.jaccard ||
        compareStrings(a.partner.ref, b.partner.ref),
    );
  let lexical = 0;
  let compatible = 0;
  const compatibleN = self.inferred ? ctx.compatibleInferredN : ctx.compatibleN;
  for (const r of ranked) {
    const owners = [self.modelKey];
    const fixed = ctx.fixed.get(pairKey(r.from.type, r.from.ref, r.to.ref));
    if (fixed !== undefined) {
      emit(ctx, r.from, r.to, fixed.basis, fixed.score, r.sim, owners);
    } else if (lexical < ctx.lexicalN && hasLexicalEvidence(r.sim)) {
      lexical++;
      const theirs = r.partner.modelKey;
      if (self.inferred && theirs !== self.modelKey && (only ?? theirs) === theirs) {
        const at = `${r.partner.type}|${r.partner.side}|${r.partner.ref}`;
        const hints = ctx.hints.get(at);
        if (hints === undefined) ctx.hints.set(at, [{ self, ...r }]);
        else hints.push({ self, ...r });
      }
      if (only === undefined) emit(ctx, r.from, r.to, 'lexical', r.sim.score, r.sim, owners);
    } else if (compatible < compatibleN && only === undefined) {
      compatible++;
      emit(ctx, r.from, r.to, 'compatible', r.sim.score, r.sim, owners);
    }
  }
}

/**
 * Gives each model the pairs other models' inferred ends have in it: no
 * stated end ranks them (`typePartners`), so a partner uploaded or changed
 * later would have nobody judge them. As many per end as an end ranks of its
 * own (`lexicalPerEndpoint`), the best first, since many models that hint at
 * one end would else fill the claim of its model; the next ones are
 * `compatible` there (`compatiblePerEndpoint`), so its agent sees them.
 */
function hintsAtPartners(ctx: Context): void {
  for (const hints of ctx.hints.values()) {
    hints.sort(
      (a, b) =>
        b.sim.score - a.sim.score ||
        b.sim.jaccard - a.sim.jaccard ||
        compareStrings(a.self.ref, b.self.ref),
    );
    for (const [i, { partner, from, to, sim }] of hints.entries()) {
      if (i >= ctx.lexicalN + ctx.compatibleN) break;
      const basis = i < ctx.lexicalN ? 'lexical' : 'compatible';
      emit(ctx, from, to, basis, sim.score, sim, [partner.modelKey]);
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
 * open (expression, missing, or matching no process id). An endpoint is
 * ranked against at most the landscape's partner bound of partners besides
 * its rule-tier ones ({@link partnerBound}, owner decision 36).
 *
 * An inferred endpoint (`inferredRoles`: a subprocess without content, a task
 * that talks to a pool without a process) ranks partners of its own, at most
 * `lexicalPerEndpoint` and `compatiblePerInferred`, inferred ones among
 * them, and is no partner a stated endpoint ranks: what a landscape's stated
 * ends give is the same with and without them, unless its weight reaches the
 * pass budget.
 *
 * With `focusModelKey`, the perspectives of that model's endpoints only:
 * its throws, ends and calls towards every other process, and every other
 * process's throws, ends and calls towards its catches, starts and
 * processes; and the lexical matches other models' inferred ends have in it,
 * which no perspective of its own gives: at each of its ends the best
 * `lexicalPerEndpoint`, and up to `compatiblePerEndpoint` more as
 * `compatible` ones. Without it, the union over all endpoints.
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
  return run(projectFacts, focusModelKey, options, prepared).candidates;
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
 * What the partner bound left out of a pass (owner decision 36, „Nach
 * Ähnlichkeit, ausweisen“): an endpoint above the bound is ranked against
 * fewer partners than it is compatible with.
 */
export interface CandidateBounds {
  /** The landscape's partner bound ({@link partnerBound}). */
  partnersPerEndpoint: number;
  /** The endpoints the landscape ranks (the pass budget's divisor). */
  perspectives: number;
  /**
   * Per model key, its endpoints ranked against fewer partners than they are
   * compatible with, and how many compatible partners they were not ranked
   * against in all; a model without any is missing.
   */
  byModel: Map<string, { endpoints: number; partners: number }>;
}

/** What {@link candidatePass} returns: one pass, every view of it the server reads. */
export interface CandidatePass extends ProjectCandidates {
  /**
   * Per model key, {@link generateCandidates} with that focus model, every
   * basis, in its order; a model without any is missing.
   */
  around: Map<string, Candidate[]>;
  bounds: CandidateBounds;
}

/**
 * {@link generateCandidates} without a focus model and, from the same pass,
 * what each focus model's own call gives of a basis other than `compatible`
 * (the server's summary of the agents' next run, M6 S2b follow-up step 3b):
 * a focus model's candidates are those its own endpoints' perspectives emit
 * (and other models' inferred ends towards it), which the pass computes
 * anyway, so the per-model part costs no call per model. The candidates are
 * those {@link generateCandidates} returns.
 *
 * @throws {Error} when `prepared` indexes other facts
 */
export function projectCandidates(
  projectFacts: ProjectFacts,
  options?: CandidateOptions,
  prepared?: CandidateIndex,
): ProjectCandidates {
  const byFocus = new Map<string, Map<string, Candidate>>();
  const { candidates } = run(projectFacts, undefined, options, prepared, { byFocus });
  return { candidates, byFocus: sortedFocus(byFocus) };
}

/**
 * The whole candidate pass the server runs once per landscape version (owner
 * decision 36, „Budget + Worker“): {@link projectCandidates}, every focus
 * model's {@link generateCandidates} (`around`, for the claim) and what the
 * partner bound left out (`bounds`), from one pass.
 *
 * @throws {Error} when `prepared` indexes other facts
 */
export function candidatePass(
  projectFacts: ProjectFacts,
  options?: CandidateOptions,
  prepared?: CandidateIndex,
): CandidatePass {
  const byFocus = new Map<string, Map<string, Candidate>>();
  const around = new Map<string, Map<string, Candidate>>();
  const { candidates, bounds } = run(projectFacts, undefined, options, prepared, {
    byFocus,
    around,
  });
  return { candidates, byFocus: sortedFocus(byFocus), around: sortedFocus(around), bounds };
}

const sortedFocus = (focus: Map<string, Map<string, Candidate>>): Map<string, Candidate[]> =>
  new Map([...focus].map(([modelKey, pairs]) => [modelKey, sortCandidates([...pairs.values()])]));

const sortCandidates = (list: Candidate[]): Candidate[] =>
  list.sort((a, b) => b.score - a.score || compareTriples(a, b));

function contextOf(
  prepared: CandidateIndex,
  options: CandidateOptions | undefined,
  focus: {
    byFocus?: Map<string, Map<string, Candidate>>;
    around?: Map<string, Map<string, Candidate>>;
  } = {},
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
    ...(focus.byFocus === undefined ? {} : { byFocus: focus.byFocus }),
    ...(focus.around === undefined ? {} : { around: focus.around }),
    leftOut: new Map(),
    hints: new Map(),
    lexicalN: options?.lexicalPerEndpoint ?? DEFAULT_LEXICAL_PER_ENDPOINT,
    compatibleN: options?.compatiblePerEndpoint ?? DEFAULT_COMPATIBLE_PER_ENDPOINT,
    compatibleInferredN: options?.compatiblePerInferred ?? DEFAULT_COMPATIBLE_PER_INFERRED,
    partnersN: partnerBound(prepared.weight, options),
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
    for (const self of perspectivesOf(ctx, type)) {
      out.set(
        `${type}|${self.side}|${self.ref}`,
        partnersOf(ctx, self)
          .partners.map((p) => p.ref)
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
  focus?: {
    byFocus?: Map<string, Map<string, Candidate>>;
    around?: Map<string, Map<string, Candidate>>;
  },
): { candidates: Candidate[]; bounds: CandidateBounds } {
  if (prepared !== undefined && prepared.projectFacts !== projectFacts) {
    throw new Error('generateCandidates: the prepared index is of other facts');
  }
  const indexed = prepared ?? indexCandidates(projectFacts);
  const ctx = contextOf(indexed, options, focus);
  const { index, ruleRelations } = ctx;
  const inFocus = (e: Endpoint): boolean =>
    focusModelKey === undefined || e.modelKey === focusModelKey;

  for (const type of LINK_TYPES) {
    const froms = index.endpoints[type].from;
    const tos = index.endpoints[type].to;
    for (const self of perspectivesOf(ctx, type)) {
      if (!inFocus(self)) {
        if (self.inferred) perspective(ctx, self, partnersOf(ctx, self), focusModelKey);
        continue;
      }
      const ranked = partnersOf(ctx, self);
      const { partners, compatible } = ranked;
      if (partners.length < compatible) {
        const left = ctx.leftOut.get(self.modelKey) ?? { endpoints: 0, partners: 0 };
        left.endpoints++;
        left.partners += compatible - partners.length;
        ctx.leftOut.set(self.modelKey, left);
      }
      perspective(ctx, self, ranked);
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

  hintsAtPartners(ctx);

  return {
    candidates: sortCandidates([...ctx.out.values()]),
    bounds: {
      partnersPerEndpoint: ctx.partnersN,
      perspectives: indexed.perspectives,
      byModel: new Map([...ctx.leftOut].sort(([a], [b]) => compareStrings(a, b))),
    },
  };
}
