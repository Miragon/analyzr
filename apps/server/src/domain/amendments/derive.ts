/**
 * Deriving a model's head from its uploaded revision (M6 §4.8 c
 * "Revisions"): plan every live amendment against the uploaded bytes, splice
 * exactly the ones the plan marks `applied` (byte-preserving, through
 * `AnalysisPort.amend`), and extract the result. An amended revision is
 * always computed from the uploaded revision, never from the previous head:
 * a withdrawal is a derivation without it, a re-import re-applies the same
 * list, and an amendment in conflict is never forced onto bytes it no longer
 * fits. Pure but for the port.
 */
import type { AmendmentPlanEntry, ModelAmendmentId, RevisionUpstream } from '@analyzr/contracts';

import { DomainError } from '../errors.ts';
import type {
  AmendableDocument,
  AnalysisPort,
  ExtractFailure,
  Extracted,
  LibraryAmendmentOutcome,
  RevisionRecord,
} from '../ports.ts';
import { planAmendments, type LiveAmendment } from './plan.ts';

/** Why the library refused an amendment the plan marked `applied`. */
export type LibraryRefusal = Extract<LibraryAmendmentOutcome, { status: 'refused' }>;

/** A head derived from an uploaded revision. */
export interface Derivation {
  /** Every live amendment with its outcome, in seq order (the head's `source.amendments`). */
  plan: AmendmentPlanEntry[];
  /**
   * Amendments the plan marked `applied` that the library refused (their
   * check failed): conflicts `element-missing` in the plan, with the reason.
   */
  refusals: ReadonlyMap<ModelAmendmentId, LibraryRefusal>;
  /** The derived bytes: the uploaded bytes when nothing applies. */
  xml: Uint8Array;
  extracted: Extracted;
  /** How many amendments were spliced. */
  applied: number;
  /** What `readAmendable` read from the uploaded bytes. */
  uploaded: AmendableDocument;
}

/**
 * Stored bytes the library refuses now. They passed extraction when they were
 * stored, but a limit can be stricter since (a markup check of
 * `@analyzr/bpmn-facts`), and a parse that reads them together with
 * amendments can pass the parse pool's time or memory limit or the
 * request's budget (`too-complex`, `budget-exhausted`, `src/parse/pool.ts`):
 * 422 `bpmn-invalid` with the refusal's code as `reason`, as for an upload,
 * not an internal error. The remedy is a corrected import of the model.
 */
export function storedBytesRefused(
  what: string,
  modelKey: string,
  failure: ExtractFailure,
): DomainError {
  const { code, message, encoding } = failure;
  return new DomainError(
    'bpmn-invalid',
    `${what} of ${modelKey} refuses its stored bytes: ${message}`,
    { reason: code, ...(encoding === undefined ? {} : { encoding }) },
  );
}

/**
 * Derives the head of a model from its uploaded revision's bytes with the
 * live amendments (in seq order). `extracted` (the uploaded bytes' facts)
 * saves an extraction when nothing applies.
 *
 * @throws {DomainError} `bpmn-invalid` when the library refuses the bytes ({@link storedBytesRefused})
 */
export async function deriveHead(
  analysis: Pick<AnalysisPort, 'readAmendable' | 'amend' | 'extract'>,
  bytes: Uint8Array,
  modelKey: string,
  live: readonly LiveAmendment[],
  extracted?: Extracted,
): Promise<Derivation> {
  const doc = await analysis.readAmendable(bytes, modelKey);
  if (!doc.ok) throw storedBytesRefused('readAmendable', modelKey, doc.error);
  const planned = planAmendments(live, doc.value);
  const toApply = live.filter((_, i) => planned[i]?.outcome === 'applied');
  if (toApply.length === 0) {
    const facts = extracted ?? (await extractOrThrow(analysis, bytes, modelKey));
    return {
      plan: planned,
      refusals: new Map(),
      xml: bytes,
      extracted: facts,
      applied: 0,
      uploaded: doc.value,
    };
  }
  const amended = await analysis.amend(
    bytes,
    toApply.map((a) => ({ id: a.id, elementId: a.elementId, op: a.op, after: a.after })),
    modelKey,
  );
  if (!amended.ok) throw storedBytesRefused('amend', modelKey, amended.error);
  const refusals = new Map<ModelAmendmentId, LibraryRefusal>();
  for (const o of amended.value.outcomes) {
    if (o.status === 'refused') refusals.set(o.id as ModelAmendmentId, o);
  }
  const plan = planned.map((e): AmendmentPlanEntry =>
    refusals.has(e.id) ? { ...e, outcome: 'conflict', reason: 'element-missing' } : e,
  );
  return {
    plan,
    refusals,
    xml: amended.value.xml,
    extracted: amended.value.extracted,
    applied: toApply.length - refusals.size,
    uploaded: doc.value,
  };
}

async function extractOrThrow(
  analysis: Pick<AnalysisPort, 'extract'>,
  bytes: Uint8Array,
  modelKey: string,
): Promise<Extracted> {
  const out = await analysis.extract(bytes, modelKey);
  if (!out.ok) throw storedBytesRefused('extract', modelKey, out.error);
  return out.value;
}

/**
 * The uploaded revision a head is computed from: `source.upstream` of an
 * amended head, else the head itself.
 */
export function uploadedOf(head: RevisionRecord): RevisionUpstream {
  const upstream = head.source.upstream;
  return upstream ?? { revisionId: head.id, rev: head.rev, contentHash: head.contentHash };
}

/** The plan a head carries (`source.amendments`), empty without one. */
export function planOf(head: Pick<RevisionRecord, 'source'> | null): AmendmentPlanEntry[] {
  return [...(head?.source?.amendments ?? [])];
}
