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
 *   together.
 */
export const FindingKind = z
  .enum([
    'unresolved-call',
    'dynamic-call',
    'duplicate-process-id',
    'dangling-throw',
    'unmatched-catch',
    'name-fan-out',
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
 * `refCount` ({@link capFindingRefs}). The stored finding keeps every ref,
 * and a claim input lists every ref of its model (of a `name-fan-out` only
 * the model's own, as many as the model has).
 */
export const MAX_FINDING_REFS = 100;

export const Finding = z
  .object({
    kind: FindingKind,
    /**
     * Affected elements, sorted; one finding per call, per duplicated process id, per throw or
     * catch, per name with too many pairs (`name-fan-out`: every end of its pairs). An answer
     * lists at most {@link MAX_FINDING_REFS}, the first in this order, and counts all in
     * `refCount`.
     */
    refs: z.array(Ref).min(1),
    /**
     * The number of all refs, when `refs` lists only the first {@link MAX_FINDING_REFS} (an
     * answer of the API, the MCP server or a dry run); absent when `refs` lists them all.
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
 * when there are more; a finding within the bound as it is.
 */
export function capFindingRefs(f: Finding): Finding {
  if (f.refs.length <= MAX_FINDING_REFS) return f;
  return {
    kind: f.kind,
    refs: f.refs.slice(0, MAX_FINDING_REFS),
    refCount: f.refCount ?? f.refs.length,
    detail: f.detail,
  };
}
