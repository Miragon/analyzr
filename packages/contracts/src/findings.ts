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

export const Finding = z
  .object({
    kind: FindingKind,
    /**
     * Affected elements, sorted; one finding per call, per duplicated process id, per throw or
     * catch, per name with too many pairs (`name-fan-out`: every end of its pairs).
     */
    refs: z.array(Ref).min(1),
    /** Human-readable explanation. */
    detail: z.string(),
  })
  .meta({ id: 'Finding', description: 'A deterministic finding about the landscape.' });
export type Finding = z.infer<typeof Finding>;
