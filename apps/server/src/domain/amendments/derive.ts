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
import type {
  AmendmentPlanEntry,
  BpmnRefusalStep,
  ModelAmendmentId,
  RevisionUpstream,
} from '@analyzr/contracts';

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
}

/**
 * What the caller already has of the bytes a head is derived from, so they
 * are not parsed again: their facts (`extracted`, extracted in this
 * request; else `stored`, which loads the uploaded revision's stored facts
 * where nothing applies, `undefined` where they cannot stand for the bytes)
 * and what `readAmendable` read of them (`uploaded`).
 */
export interface KnownOfBytes {
  extracted?: Extracted | undefined;
  stored?: (() => Promise<Extracted | undefined>) | undefined;
  uploaded?: AmendableDocument | undefined;
}

/** Where the bytes a head is derived from are: stored (a model's uploaded revision) or uploaded in this request. */
export type DerivedFrom = 'stored' | 'uploaded';

/** The step of a derivation the library refused. */
export type DerivationStep = 'readAmendable' | 'amend' | 'extract';

/** A derivation, or why the library refused the bytes ({@link derivationRefused}). */
export type DeriveOutcome = { ok: true; value: Derivation } | { ok: false; error: DomainError };

/**
 * What a derivation is for, where it changes the remedy a refusal names:
 * `withdrawal`, a withdrawal (or its dry run) that leaves amendments, whose
 * reading of the stored bytes for them withdrawing all of the model's
 * amendments at once does not need either ({@link derivationRefused}).
 */
export interface DerivationPurpose {
  withdrawal?: boolean | undefined;
}

/**
 * Bytes the library refuses while a head is derived from them. Stored bytes
 * passed extraction when they were stored, uploaded bytes just now, but a
 * limit can be stricter since (a markup check of `@analyzr/bpmn-facts`), and
 * a parse that reads them together with amendments can pass the parse
 * pool's limits of one file or the request's budget (`too-complex`,
 * `budget-exhausted`, `server-busy`, `src/parse/pool.ts`): 422
 * `bpmn-invalid` with the refusal's code as `reason`, as for an upload, not
 * an internal error, and the step as `step` ({@link refusalStep}), by which
 * the web names the remedy. Where withdrawing all of the model's amendments
 * at once ends the refusal ({@link withdrawingAllEnds}) the detail names it
 * for a client without the web's action ({@link withdrawAllRemedy}).
 */
export function derivationRefused(
  step: DerivationStep,
  modelKey: string,
  from: DerivedFrom,
  failure: ExtractFailure,
  purpose: DerivationPurpose = {},
): DomainError {
  const { code, message, encoding } = failure;
  const what =
    step === 'readAmendable'
      ? `reading the ${from} bytes of ${modelKey} for amendments`
      : step === 'amend'
        ? `applying the live amendments of ${modelKey} to its ${from} bytes`
        : `extracting the ${from} bytes of ${modelKey}`;
  const refused = refusalStep(step, from);
  const remedy = withdrawingAllEnds(step, refused, code, purpose)
    ? withdrawAllRemedy(modelKey, from)
    : '';
  return new DomainError('bpmn-invalid', `${what} was refused: ${message}${remedy}`, {
    reason: code,
    step: refused,
    ...(encoding === undefined ? {} : { encoding }),
  });
}

/**
 * Whether withdrawing all of the model's amendments at once ends a refused
 * derivation: that applies none and takes the uploaded revision's stored
 * facts, so it reads the bytes neither to apply amendments
 * (`apply-amendments`) nor, unlike a withdrawal that leaves amendments
 * ({@link DerivationPurpose}), to read them for those (`read-stored`). It
 * extracts the bytes again where those facts are of an earlier facts
 * version, so a refused extraction stays refused. Nor does it end a
 * refusal past the request's budget (`budget-exhausted`: the tasks of one
 * file cannot spend it under the server's limits, an import of many files
 * can, and fewer at once end it) or on a busy server (`server-busy`:
 * later).
 */
function withdrawingAllEnds(
  step: DerivationStep,
  refused: BpmnRefusalStep,
  code: ExtractFailure['code'],
  { withdrawal = false }: DerivationPurpose,
): boolean {
  if (code === 'server-busy' || code === 'budget-exhausted') return false;
  return refused === 'apply-amendments' || (withdrawal && step === 'readAmendable');
}

/**
 * How a human ends a refusal that withdrawing all of a model's amendments
 * at once ends ({@link withdrawingAllEnds}; owner decision 34, „Knopf beim
 * Fehler“): through the route, the CLI or the web's action of that name; an
 * import's file can be imported again then.
 */
function withdrawAllRemedy(modelKey: string, from: DerivedFrom): string {
  const then = from === 'uploaded' ? ', then import the file again' : '';
  return (
    `; withdraw all amendments of ${modelKey} at once, which applies none` +
    ` (a human: POST …/models/{model}/amendments/withdrawal,` +
    ` \`analyzr amendments withdraw --model ${modelKey} -p <project>\`,` +
    ` or „Alle Ergänzungen dieses Modells zurücknehmen“ in the web)${then}`
  );
}

/**
 * The problem's `step` (`BPMN_REFUSAL_STEPS`) of a refused derivation:
 * reading stored bytes (for amendments, or their facts where nothing
 * applies) is `read-stored`; applying amendments, and anything of bytes
 * uploaded in this request, which were extracted already, is
 * `apply-amendments`.
 */
function refusalStep(step: DerivationStep, from: DerivedFrom): BpmnRefusalStep {
  return from === 'stored' && step !== 'amend' ? 'read-stored' : 'apply-amendments';
}

/**
 * Derives the head of a model from its uploaded revision's bytes with the
 * live amendments (in seq order). What the caller already has of the bytes
 * ({@link KnownOfBytes}) is not parsed again: with no live amendment nothing
 * is read for amendments, and with their facts known nothing is parsed (a
 * withdrawal of the last amendment stores the uploaded revision's bytes and
 * stored facts again, whatever the library would say of the bytes now); the
 * facts save an extraction where nothing applies, and stored facts are
 * loaded only then; the amendable document saves the reading for
 * amendments. A refusal of the bytes is an outcome ({@link
 * derivationRefused}): an import reports its file `failed`, the amendment
 * use cases answer it ({@link deriveHead}).
 */
export async function deriveHeadOutcome(
  analysis: Pick<AnalysisPort, 'readAmendable' | 'amend' | 'extract'>,
  bytes: Uint8Array,
  modelKey: string,
  live: readonly LiveAmendment[],
  from: DerivedFrom,
  known: KnownOfBytes = {},
  purpose: DerivationPurpose = {},
): Promise<DeriveOutcome> {
  const refused = (step: DerivationStep, failure: ExtractFailure): DeriveOutcome => ({
    ok: false,
    error: derivationRefused(step, modelKey, from, failure, purpose),
  });
  /** Nothing applies: the bytes as they are, with their facts known, else stored, else extracted. */
  const unchanged = async (plan: AmendmentPlanEntry[]): Promise<DeriveOutcome> => {
    let extracted = known.extracted ?? (await known.stored?.());
    if (extracted === undefined) {
      const out = await analysis.extract(bytes, modelKey);
      if (!out.ok) return refused('extract', out.error);
      extracted = out.value;
    }
    return { ok: true, value: { plan, refusals: new Map(), xml: bytes, extracted, applied: 0 } };
  };
  if (live.length === 0) return unchanged([]);
  let uploaded = known.uploaded;
  if (uploaded === undefined) {
    const doc = await analysis.readAmendable(bytes, modelKey);
    if (!doc.ok) return refused('readAmendable', doc.error);
    uploaded = doc.value;
  }
  const planned = planAmendments(live, uploaded);
  const toApply = live.filter((_, i) => planned[i]?.outcome === 'applied');
  if (toApply.length === 0) return unchanged(planned);
  const amended = await analysis.amend(
    bytes,
    toApply.map((a) => ({ id: a.id, elementId: a.elementId, op: a.op, after: a.after })),
    modelKey,
  );
  if (!amended.ok) return refused('amend', amended.error);
  const refusals = new Map<ModelAmendmentId, LibraryRefusal>();
  for (const o of amended.value.outcomes) {
    if (o.status === 'refused') refusals.set(o.id as ModelAmendmentId, o);
  }
  const plan = planned.map((e): AmendmentPlanEntry =>
    refusals.has(e.id) ? { ...e, outcome: 'conflict', reason: 'element-missing' } : e,
  );
  return {
    ok: true,
    value: {
      plan,
      refusals,
      xml: amended.value.xml,
      extracted: amended.value.extracted,
      applied: toApply.length - refusals.size,
    },
  };
}

/**
 * {@link deriveHeadOutcome} of a model's stored bytes, for the amendment use
 * cases.
 *
 * @throws {DomainError} `bpmn-invalid` when the library refuses the bytes ({@link derivationRefused})
 */
export async function deriveHead(
  analysis: Pick<AnalysisPort, 'readAmendable' | 'amend' | 'extract'>,
  bytes: Uint8Array,
  modelKey: string,
  live: readonly LiveAmendment[],
  known: KnownOfBytes = {},
  purpose: DerivationPurpose = {},
): Promise<Derivation> {
  const derived = await deriveHeadOutcome(
    analysis,
    bytes,
    modelKey,
    live,
    'stored',
    known,
    purpose,
  );
  if (!derived.ok) throw derived.error;
  return derived.value;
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
