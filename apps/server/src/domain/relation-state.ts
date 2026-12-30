/**
 * Shared relation writes: recording an assertion together with its event,
 * refreshing a relation's derived state (status, tier, confidence, anchor,
 * endpoint state) from its history, and turning records into API resources.
 * Used by ingest (`recompute.ts`), the pipeline and the review use cases.
 */
import {
  newId,
  type AssertionId,
  type DeclaredProcedure,
  type PrincipalId,
  type ProjectId,
  type Relation,
  type RelationId,
  type RelationType,
} from '@analyzr/contracts';

import type { HeadFingerprints } from './fingerprints.ts';
import { ascendingIds, updateRounds } from './ids.ts';
import type {
  AssertionKind,
  AssertionRecord,
  EventInput,
  RelationRecord,
  StoredAssertion,
  StoredNoLink,
  Tx,
} from './ports.ts';
import { endpointState, recomputeStatus, type AssertionView } from './status.ts';
import { toRelation } from './views.ts';

/** `type\0from\0to`: the natural key of a relation within a project. */
export function naturalKey(type: RelationType, from: string, to: string): string {
  return `${type}\u0000${from}\u0000${to}`;
}

const byCodePoint = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Natural key order (type, `from`, `to`; UTF-16 code units, never the
 * locale): the order a write over many relations takes, so its events and
 * seqs do not follow the order the store reads them in (owner decision 38).
 */
export function byNaturalKey(
  a: Pick<RelationRecord, 'type' | 'fromRef' | 'toRef'>,
  b: Pick<RelationRecord, 'type' | 'fromRef' | 'toRef'>,
): number {
  return (
    byCodePoint(a.type, b.type) ||
    byCodePoint(a.fromRef, b.fromRef) ||
    byCodePoint(a.toRef, b.toRef)
  );
}

/** Groups assertions by relation, keeping their order. */
export function byRelation<T extends { relationId: RelationId }>(
  rows: readonly T[],
): Map<RelationId, T[]> {
  const out = new Map<RelationId, T[]>();
  for (const a of rows) {
    const list = out.get(a.relationId) ?? [];
    list.push(a);
    out.set(a.relationId, list);
  }
  return out;
}

export type AssertionInput = Omit<AssertionRecord, 'id' | 'projectId' | 'relationId' | 'seq'>;

const EVENT_TYPE: Readonly<Record<AssertionKind, string>> = {
  proposal: 'relation.proposed',
  withdrawal: 'relation.withdrawn',
  decision: 'relation.decided',
  note: 'relation.noted',
};

/**
 * Appends the event of a new assertion (which allocates its `seq`) and
 * returns the record; the caller inserts it once the relation row exists.
 *
 * @param by who caused it, if not the assertion's principal (a submission
 *   that supersedes another principal's proposal)
 */
export async function prepareAssertion(
  tx: Pick<Tx, 'events'>,
  projectId: ProjectId,
  relation: Pick<RelationRecord, 'id' | 'type' | 'fromRef' | 'toRef'>,
  input: AssertionInput,
  by?: { principalId: PrincipalId; clientId: string | null },
): Promise<AssertionRecord> {
  const seq = await tx.events.append(projectId, assertionEvent(relation, input, by));
  return assertionRecord(projectId, relation, input, seq);
}

/**
 * The record of a new assertion whose event got `seq` ({@link prepareAssertion});
 * `id` a new one unless given.
 */
export function assertionRecord(
  projectId: ProjectId,
  relation: Pick<RelationRecord, 'id'>,
  input: AssertionInput,
  seq: number,
  id: AssertionId = newId('assertion'),
): AssertionRecord {
  return { ...input, id, projectId, relationId: relation.id, seq };
}

/**
 * The event of a new assertion (`relation.proposed`, `withdrawn`,
 * `decided`, `noted`), as {@link prepareAssertion} appends it; a recompute
 * appends many at once (`events.appendMany`).
 */
export function assertionEvent(
  relation: Pick<RelationRecord, 'id' | 'type' | 'fromRef' | 'toRef'>,
  input: AssertionInput,
  by?: { principalId: PrincipalId; clientId: string | null },
): EventInput {
  return {
    type: EVENT_TYPE[input.kind],
    principalId: by?.principalId ?? input.principalId,
    clientId: by ? by.clientId : input.clientId,
    subjectRef: relation.id,
    payload: {
      relationId: relation.id,
      type: relation.type,
      from: relation.fromRef,
      to: relation.toRef,
      sourceKind: input.sourceKind,
      ...(by ? { principalId: input.principalId } : {}),
      ...(input.verdict ? { verdict: input.verdict } : {}),
      ...(input.tier ? { tier: input.tier, confidence: input.confidence } : {}),
      ...(input.submissionId ? { submissionId: input.submissionId } : {}),
      ...(input.linkedRelationId ? { linkedRelationId: input.linkedRelationId } : {}),
      ...autoAcceptPayload(input),
    },
  };
}

/**
 * The `autoAccept` member of an assertion event (owner decision 19): the
 * rule, its revision and the trigger of a marked assertion (ids only, never
 * the rule's criteria); nothing for an unmarked one, so its event stays as
 * before.
 */
export function autoAcceptPayload(input: {
  autoAcceptRuleId?: string | null;
  autoAcceptRuleRevision?: number | null;
  autoAcceptTriggerId?: string | null;
}): { autoAccept?: { ruleId: string; revision: number; triggerId: string | null } } {
  if (!input.autoAcceptRuleId || input.autoAcceptRuleRevision == null) return {};
  return {
    autoAccept: {
      ruleId: input.autoAcceptRuleId,
      revision: input.autoAcceptRuleRevision,
      triggerId: input.autoAcceptTriggerId ?? null,
    },
  };
}

/** The derived columns of a relation, from its history and the head fingerprints of its endpoints. */
export function derivedState(
  relation: Pick<RelationRecord, 'tier'>,
  history: readonly AssertionView[],
  current: { from: string | undefined; to: string | undefined },
) {
  const state = recomputeStatus(history);
  return {
    status: state.status,
    endpointState: endpointState(state.anchor, current),
    tier: state.tier ?? relation.tier,
    confidence: state.confidence,
    fromFp: state.anchor?.fromFp ?? null,
    toFp: state.anchor?.toFp ?? null,
  };
}

/** The derived columns a refresh writes ({@link derivedState}). */
export type DerivedState = ReturnType<typeof derivedState>;

/**
 * What a refresh of a relation would write, pure: its derived state from
 * the history and the head fingerprints, whether that differs from the
 * stored row, and whether the endpoint state of a live relation changes
 * (`relation.endpoint_changed`).
 */
export function refreshPatch(
  relation: RelationRecord,
  history: readonly AssertionView[],
  current: { from: string | undefined; to: string | undefined },
): { patch: DerivedState; changed: boolean; endpointChanged: boolean } {
  const patch = derivedState(relation, history, current);
  const changed = (Object.keys(patch) as (keyof typeof patch)[]).some(
    (k) => patch[k] !== relation[k],
  );
  const endpointChanged =
    changed && patch.endpointState !== relation.endpointState && patch.status !== 'obsolete';
  return { patch, changed, endpointChanged };
}

/**
 * Writes a relation's derived state if it changed, or always with `touched`
 * (a new assertion: the version moves, so a bulk decision based on the old
 * state fails). Records `relation.endpoint_changed` when the endpoint state
 * of a live relation changes.
 *
 * @returns the stored relation (unchanged record if nothing was written)
 */
export async function refreshRelation(
  tx: Tx,
  projectId: ProjectId,
  relation: RelationRecord,
  history: readonly AssertionView[],
  current: { from: string | undefined; to: string | undefined },
  options: { touched: boolean; principalId: PrincipalId; clientId: string | null },
): Promise<{ relation: RelationRecord; endpointChanged: boolean }> {
  const { patch, changed, endpointChanged } = refreshPatch(relation, history, current);
  if (!changed && !options.touched) return { relation, endpointChanged: false };
  const stored = await writeRefresh(tx, projectId, relation, patch, endpointChanged, options);
  return { relation: stored, endpointChanged };
}

/** Writes a refresh's patch and, when the endpoint state changed, its event. */
export async function writeRefresh(
  tx: Pick<Tx, 'relations' | 'events'>,
  projectId: ProjectId,
  relation: RelationRecord,
  patch: DerivedState,
  endpointChanged: boolean,
  options: { principalId: PrincipalId; clientId: string | null },
): Promise<RelationRecord> {
  const stored = await tx.relations.update(projectId, relation.id, patch);
  if (endpointChanged) {
    await tx.events.append(projectId, endpointChangedEvent(relation, patch, options));
  }
  return stored;
}

/**
 * The `relation.endpoint_changed` event of a refresh, as {@link writeRefresh}
 * appends it; a recompute appends many at once (`events.appendMany`).
 */
export function endpointChangedEvent(
  relation: RelationRecord,
  patch: DerivedState,
  options: { principalId: PrincipalId; clientId: string | null },
): EventInput {
  return {
    type: 'relation.endpoint_changed',
    principalId: options.principalId,
    clientId: options.clientId,
    subjectRef: relation.id,
    payload: {
      relationId: relation.id,
      type: relation.type,
      from: relation.fromRef,
      to: relation.toRef,
      previous: relation.endpointState,
      endpointState: patch.endpointState,
    },
  };
}

/** Who caused a write: the events' principal and client. */
type Cause = { principalId: PrincipalId; clientId: string | null };

/**
 * One relation's new assertions, then its refresh, as one step of
 * {@link planRelationAssertions}.
 */
export interface RelationAssertionStep {
  /**
   * The relation as read before the write; a relation an earlier step of the
   * same plan wrote continues from that write.
   */
  relation: RelationRecord;
  /** Its new assertions in order, each anchored on the head's fingerprints of both ends. */
  assertions: readonly Omit<AssertionInput, 'fromFp' | 'toFp'>[];
  /** Who caused them: the principal and client of every event of the step. */
  by: Cause;
}

/** What {@link writeRelationAssertions} writes ({@link planRelationAssertions}). */
export interface RelationAssertionWrites {
  /**
   * Every event in order: per step each assertion's event, then its
   * `relation.endpoint_changed` when the endpoint state of a relation that
   * stays live changes.
   */
  events: EventInput[];
  /** The assertions, each with the index of its event in {@link events}, whose seq it takes. */
  assertions: { assertion: Omit<AssertionRecord, 'seq'>; event: number }[];
  /** Each step's derived state in step order (its version moves); a relation of two steps comes twice. */
  updates: { id: RelationId; patch: DerivedState }[];
  /**
   * Per step: the relation as written (derived state, version moved;
   * `updatedAt` as read) and its history after the step, the new assertions
   * with provisional seqs above every stored one, in write order (status
   * reads only their order).
   */
  written: { relation: RelationRecord; history: AssertionRecord[] }[];
}

/**
 * What these steps write, pure, as one statement per row wrote them (each
 * assertion through `prepareAssertion` and `assertions.insert`, then
 * `refreshRelation` with `touched`): per step, in the given order, each new
 * assertion with its event caused `by` the step's principal (the payload
 * names the assertion's principal) and anchored on the head's
 * fingerprints, then the relation's derived state, always written (its
 * version moves once per step), and `relation.endpoint_changed` when the
 * endpoint state of a relation that stays live changes. The new assertions
 * get ids in ascending order.
 *
 * @param histories the stored assertions per relation, in seq order
 */
export function planRelationAssertions(input: {
  projectId: ProjectId;
  steps: readonly RelationAssertionStep[];
  fps: HeadFingerprints;
  histories: ReadonlyMap<string, readonly AssertionRecord[]>;
}): RelationAssertionWrites {
  const { projectId, steps, fps, histories } = input;
  const ids = ascendingIds(
    'assertion',
    steps.reduce((n, step) => n + step.assertions.length, 0),
  );
  let seq = 0;
  for (const history of histories.values()) for (const a of history) seq = Math.max(seq, a.seq);
  const out: RelationAssertionWrites = { events: [], assertions: [], updates: [], written: [] };
  const latest = new Map<RelationId, RelationAssertionWrites['written'][number]>();
  for (const step of steps) {
    const before = latest.get(step.relation.id);
    const relation = before?.relation ?? step.relation;
    const history = [...(before?.history ?? histories.get(relation.id) ?? [])];
    const current = {
      from: fps.get(relation.type, 'from', relation.fromRef),
      to: fps.get(relation.type, 'to', relation.toRef),
    };
    for (const a of step.assertions) {
      const assertion: AssertionInput = {
        ...a,
        fromFp: current.from ?? null,
        toFp: current.to ?? null,
      };
      const record = {
        ...assertion,
        id: ids[out.assertions.length]!,
        projectId,
        relationId: relation.id,
      };
      out.assertions.push({
        assertion: record,
        event: out.events.push(assertionEvent(relation, assertion, step.by)) - 1,
      });
      history.push({ ...record, seq: ++seq });
    }
    const { patch, endpointChanged } = refreshPatch(relation, history, current);
    out.updates.push({ id: relation.id, patch });
    if (endpointChanged) out.events.push(endpointChangedEvent(relation, patch, step.by));
    const written = { relation: { ...relation, ...patch, version: relation.version + 1 }, history };
    latest.set(relation.id, written);
    out.written.push(written);
  }
  return out;
}

/**
 * Writes {@link planRelationAssertions}' plan in multi-row statements, as
 * the recompute writes its own: the events in one `events.appendMany` (one
 * seq allocation, in the order one statement per row appended them), the
 * assertions and the relations' states in statements of up to 1,000 rows
 * (a relation of two steps in a second `relations.updateMany`). The caller
 * holds the project lock.
 */
export async function writeRelationAssertions(
  tx: Pick<Tx, 'events' | 'assertions' | 'relations'>,
  projectId: ProjectId,
  writes: RelationAssertionWrites,
): Promise<void> {
  const seqs = await tx.events.appendMany(projectId, writes.events);
  await tx.assertions.insertMany(
    writes.assertions.map(({ assertion, event }) => ({ ...assertion, seq: seqs[event]! })),
  );
  for (const round of updateRounds(writes.updates)) {
    await tx.relations.updateMany(projectId, round);
  }
}

/**
 * Relations as API resources: provenance from their histories (one query)
 * and the live no-links on their typed pairs judged on the head versions of
 * both models (one query, in SQL against the heads). One made under an
 * earlier procedure counts, too: a new version has the pair judged again, and
 * until an agent did, a pair somebody disputes must not get easier to accept
 * (M6 S7).
 *
 * @param procedure the procedure claims name now (the listing computes currency; unused here)
 */
export async function relationViews(
  tx: Tx,
  projectId: ProjectId,
  records: readonly RelationRecord[],
  procedure: DeclaredProcedure,
): Promise<Relation[]> {
  if (records.length === 0) return [];
  const histories = byRelation<StoredAssertion>(
    await tx.assertions.listForRelations(
      projectId,
      records.map((r) => r.id),
    ),
  );
  const pairs = records.flatMap((r) =>
    r.type === 'manual' ? [] : [{ type: r.type, from: r.fromRef, to: r.toRef }],
  );
  const noLinks = new Map<string, StoredNoLink[]>();
  if (pairs.length > 0) {
    for (const n of await tx.noLinks.listLive(projectId, { pairs }, procedure)) {
      if (!n.factsCurrent) continue;
      const key = naturalKey(n.type, n.fromRef, n.toRef);
      noLinks.set(key, [...(noLinks.get(key) ?? []), n]);
    }
  }
  return records.map((r) =>
    toRelation(
      r,
      histories.get(r.id) ?? [],
      noLinks.get(naturalKey(r.type, r.fromRef, r.toRef)) ?? [],
    ),
  );
}
