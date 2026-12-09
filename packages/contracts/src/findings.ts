import { z } from 'zod';

import { Ref } from './refs.ts';

/**
 * Deterministic findings (CONCEPT §2, eval/README.md):
 * - `unresolved-call`: static `calledElement` matching no process id;
 * - `dynamic-call`: `calledElement` is an expression;
 * - `duplicate-process-id`: the same process id in two or more models (all refs in one finding);
 * - `dangling-throw`: a message or signal throw nobody catches;
 * - `unmatched-catch`: a message or signal catch nobody throws;
 * - `name-fan-out` (owner decision 35, „Grenze je Name, dann Befund“): one
 *   name (a message or signal name by `nameKey`, or a call target matched by
 *   a duplicated process id, a file stem or a process name) that would give
 *   more pairs than the rule tier proposes for one name
 *   (`KEY_PAIRS_PER_NAME` of `@analyzr/relations`), or one of the names with
 *   the most pairs that give theirs up to keep the landscape within
 *   `KEY_PAIRS_TOTAL`: the rule tier proposes none of its pairs and names
 *   it once, with the number of senders and receivers (callers and
 *   processes); refs are every end that has a partner by that name (a claim
 *   input shows only the model's own). A human decides which pairs belong
 *   together;
 * - `claim-bound` (owner decision 36, „Kappen, Rest als Befund“): a model
 *   with more pairs to judge than a claim names (`CLAIM_PAIRS`,
 *   `CLAIM_PAIR_BYTES`): its claim leaves out the model's assigned relations
 *   and candidates of basis `rule`, `key` and `lexical` beyond the bound
 *   (the relations count first, blind review 14), one finding per model,
 *   its refs the model's endpoints with such pairs, its German detail the
 *   pairs named and left out. Not stored by the rule tier: computed on read
 *   from the head's candidate pass and the relations (with a pass too
 *   complex from the relations alone, as the claim then names them; none
 *   while the server is too busy for the pass). Unlike the other kinds, a claim input lists at most
 *   {@link MAX_FINDING_REFS} of its refs and counts them all in `refCount`
 *   (blind review 12: a model of 24,800 endpoints gave a finding of 24,800
 *   refs). A human decides which of the pairs belong together.
 */
export const FindingKind = z
  .enum([
    'unresolved-call',
    'dynamic-call',
    'duplicate-process-id',
    'dangling-throw',
    'unmatched-catch',
    'name-fan-out',
    'claim-bound',
  ])
  .meta({ id: 'FindingKind', description: 'Kind of a deterministic finding.' });
export type FindingKind = z.infer<typeof FindingKind>;

/**
 * The most refs an answer lists of one finding (review of 2026-12-08,
 * „Kappen mit Anzahl“): `GET …/findings`, `GET …/landscape` (and the MCP
 * tool `get_landscape`), the impact of a dry run of an import, a PUT or a
 * deletion, and the effect of an amendment. A `name-fan-out` names every
 * end of its name: one model of 12,000 throws and 12,000 catches of one
 * message gave one finding of 24,001 refs, 434 KB in each such answer and
 * twice that in the dry run of a model with one element of the name (the
 * finding resolved and added). Beyond the bound a finding lists its first
 * refs in its own order (sorted by UTF-16 code units) and counts them all in
 * `refCount` ({@link capFindingRefs}); an answer about some models (the dry
 * run of a PUT or an import, a deletion's impact, an amendment's effect)
 * lists their refs first (third review of 2026-12-08: a model with one end
 * of a name that 600 ends of another model share never saw its own ref).
 * `GET …/findings?modelKey=` lists every ref of that model, however many,
 * then the others' up to the bound ({@link capFindingRefsForModel}; owner
 * decision of 2026-12-09: the model view marks every end of a finding in
 * its model). The stored finding keeps every ref, and a claim input lists
 * every ref of its model (of a `name-fan-out` only the model's own, as many
 * as the model has) except of its `claim-bound`, of which it lists the first
 * {@link MAX_FINDING_REFS} and counts all in `refCount` (owner decision 36,
 * blind review 12).
 */
export const MAX_FINDING_REFS = 100;

export const Finding = z
  .object({
    kind: FindingKind,
    /**
     * Affected elements, sorted; one finding per call, per duplicated process id, per throw or
     * catch, per name with too many pairs (`name-fan-out`: every end of its pairs), per model
     * with pairs beyond a claim's bound (`claim-bound`: its endpoints with such pairs). An
     * answer lists at most {@link MAX_FINDING_REFS}, the first in this order (in an answer about
     * some models, theirs first), and counts all in `refCount`; `GET …/findings?modelKey=`
     * lists every ref of that model and the others' up to that bound
     * ({@link capFindingRefsForModel}).
     */
    refs: z.array(Ref).min(1),
    /**
     * The number of all refs, when `refs` lists only the first {@link MAX_FINDING_REFS} (an
     * answer of the API, the MCP server or a dry run), or, in `GET …/findings?modelKey=`,
     * every ref of that model and fewer of the others' than it has; absent when `refs` lists
     * them all.
     */
    refCount: z
      .number()
      .int()
      .min(MAX_FINDING_REFS + 1)
      .optional()
      .meta({
        description: `The number of all refs when refs lists only the first ${MAX_FINDING_REFS}; absent when refs lists them all.`,
      }),
    /** Human-readable explanation. */
    detail: z.string(),
  })
  .meta({ id: 'Finding', description: 'A deterministic finding about the landscape.' });
export type Finding = z.infer<typeof Finding>;

/**
 * A finding as an answer lists it: at most {@link MAX_FINDING_REFS} refs,
 * the first in the finding's order, and `refCount` with the number of all
 * when there are more; a finding within the bound as it is. With `models`
 * (an answer about these models: the file of a PUT's dry run or the files of
 * an import's, a deleted or amended model, the model view's), a finding
 * above the bound lists their refs first, up to the bound, then the others,
 * each part in the finding's order: the first 100 of 600 ends of one model
 * never named the one end of the model the answer is about.
 */
export function capFindingRefs(f: Finding, models?: ReadonlySet<string>): Finding {
  if (f.refs.length <= MAX_FINDING_REFS) return f;
  return {
    kind: f.kind,
    refs:
      models === undefined || models.size === 0
        ? f.refs.slice(0, MAX_FINDING_REFS)
        : theirsFirst(f.refs, models),
    refCount: f.refCount ?? f.refs.length,
    detail: f.detail,
  };
}

/**
 * A finding as an answer about the findings of one model lists it
 * (`GET …/findings?modelKey=`, the model view's marks; owner decision of
 * 2026-12-09): above {@link MAX_FINDING_REFS} refs, every ref of that model,
 * however many (a model has at most the parse limit's 50,000 elements, the
 * bound a claim input's refs have too), then the others' first refs up to
 * {@link MAX_FINDING_REFS} in all (none when the model has that many), each
 * part in the finding's order, and `refCount` with the number of all when
 * that leaves some out; a finding within the bound as it is. With
 * {@link capFindingRefs} a model of 600 ends of a name that one end of
 * another model shares found only its first 100 marked in the model view.
 */
export function capFindingRefsForModel(f: Finding, modelKey: string): Finding {
  if (f.refs.length <= MAX_FINDING_REFS) return f;
  const own: Ref[] = [];
  const others: Ref[] = [];
  for (const ref of f.refs) {
    // A model key never contains `#` (MODEL_KEY_PATTERN).
    if (ref.slice(0, ref.indexOf('#')) === modelKey) own.push(ref);
    else if (own.length + others.length < MAX_FINDING_REFS) others.push(ref);
  }
  const refs = [...own, ...others.slice(0, Math.max(0, MAX_FINDING_REFS - own.length))];
  const refCount = f.refCount ?? f.refs.length;
  return refs.length === refCount
    ? { kind: f.kind, refs, detail: f.detail }
    : { kind: f.kind, refs, refCount, detail: f.detail };
}

/** The first {@link MAX_FINDING_REFS} refs with those of `models` first, each part in order. */
function theirsFirst(refs: readonly Ref[], models: ReadonlySet<string>): Ref[] {
  const theirs: Ref[] = [];
  const others: Ref[] = [];
  for (const ref of refs) {
    // A model key never contains `#` (MODEL_KEY_PATTERN).
    const list = models.has(ref.slice(0, ref.indexOf('#'))) ? theirs : others;
    if (list.length < MAX_FINDING_REFS) list.push(ref);
    if (theirs.length === MAX_FINDING_REFS) break;
  }
  return [...theirs, ...others].slice(0, MAX_FINDING_REFS);
}

/**
 * Where a list of findings misses the findings `claim-bound` (owner decision
 * 36, blind review 14): the server was too busy for the head's candidate
 * pass, so whether claims leave pairs out could not be computed. Such an
 * answer carries no `ETag` and `Cache-Control: no-store`; load it again later.
 */
export const ClaimBoundUnavailable = z.literal('server-busy').meta({
  id: 'ClaimBoundUnavailable',
  description: 'Why the findings claim-bound are missing.',
});
export type ClaimBoundUnavailable = z.infer<typeof ClaimBoundUnavailable>;
