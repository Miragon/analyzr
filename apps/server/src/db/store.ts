/**
 * Drizzle implementation of the domain's {@link Store} port. Every query that
 * reads project data filters by `project_id` (repositories only "find in
 * project"); composite foreign keys in the schema back that up.
 */
import {
  formatRef,
  isTypedId,
  newId,
  type AgentTokenId,
  type AnalysisTaskId,
  type AssertionId,
  type AutoAcceptRuleId,
  FactKind,
  type Fact,
  type Finding,
  type MessageFlowInfo,
  type ModelAmendmentId,
  type ModelFacts,
  type ModelId,
  type ModelIdentity,
  type ModelStage,
  type NoLinkId,
  type OpenQuestionAnswerId,
  type PlacementAssertionId,
  type PlacementId,
  type PrincipalId,
  type ProjectId,
  type Ref,
  type RelationId,
  type RevisionId,
  type RevisionSource,
  type SubmissionGaps,
  type SubmissionId,
  type TrustClass,
  type ValueChainId,
  type ValueChainRevisionId,
} from '@analyzr/contracts';
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  max,
  ne,
  notExists,
  notInArray,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { alias, type AnyPgColumn, type PgTable } from 'drizzle-orm/pg-core';
import type {
  NetworkTopology,
  TopologyElement,
  TopologyFact,
  TopologyPool,
} from '@analyzr/relations';

import type {
  AgentTokenRecord,
  AutoAcceptRuleHead,
  ChainTaskRecord,
  ClaimQuery,
  DoneChainTask,
  DoneModelTask,
  EventRecord,
  HeadFact,
  HeadFactFilter,
  HeadTrustRow,
  ModelOffer,
  ModelRecord,
  ModelTaskRecord,
  ModelView,
  PlacementClaim,
  PlacementInputRecord,
  PlacementRecord,
  PrincipalKind,
  PrincipalRecord,
  ProjectRecord,
  PlacementPatch,
  RelationPatch,
  RelationRecord,
  RevisionRecord,
  StoredAssertion,
  StoredAutoAcceptRuleRevision,
  StoredModelAmendment,
  StoredNoLink,
  StoredOpenQuestionAnswer,
  StoredPlacementAssertion,
  StoredPlacementInput,
  StoredSubmission,
  Store,
  TaskDetail,
  TaskRecord,
  Tx,
  ValueChainPipelineRecord,
  ValueChainRecord,
  ValueChainRevisionRecord,
  ValueChainStepRecord,
} from '../domain/ports.ts';
import { compareStoredFacts } from '../domain/fact-order.ts';
import { sourceSummary, withIdentity } from '../domain/provenance.ts';
import { trustSummary } from '../domain/trust.ts';
import { runOutsideParses } from '../parse/outside.ts';
import type { Db } from './client.ts';
import * as s from './schema.ts';

type Conn = Parameters<Parameters<Db['transaction']>[0]>[0];

/** Rows per INSERT statement (PostgreSQL allows 65,535 bind parameters). */
const INSERT_CHUNK = 1000;
/** Rows per multi-row UPDATE of relations or placements: at most 8 parameters each. */
const UPDATE_CHUNK = 1000;

/** Column and type of each field a multi-row update may set. */
type PatchColumns<P> = Readonly<Record<keyof P, { column: string; cast: string }>>;

/** The fields a relation update may set (`relations.updateMany`). */
const RELATION_PATCH_COLUMNS: PatchColumns<RelationPatch> = {
  status: { column: 'status', cast: 'text' },
  endpointState: { column: 'endpoint_state', cast: 'text' },
  tier: { column: 'tier', cast: 'text' },
  confidence: { column: 'confidence', cast: 'double precision' },
  attrs: { column: 'attrs', cast: 'jsonb' },
  fromFp: { column: 'from_fp', cast: 'text' },
  toFp: { column: 'to_fp', cast: 'text' },
};

/** The fields a placement update may set (`placements.updateMany`). */
const PLACEMENT_PATCH_COLUMNS: PatchColumns<PlacementPatch> = {
  status: { column: 'status', cast: 'text' },
  endpointState: { column: 'endpoint_state', cast: 'text' },
  tier: { column: 'tier', cast: 'text' },
  confidence: { column: 'confidence', cast: 'double precision' },
  stepFp: { column: 'step_fp', cast: 'text' },
  processFp: { column: 'process_fp', cast: 'text' },
};

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * `relations.updateMany` and `placements.updateMany`: each patch as the
 * one-row update applies it (its fields, `version` + 1, `updated_at`), one
 * `UPDATE … FROM (VALUES …)` per chunk of up to {@link UPDATE_CHUNK} patches
 * with the same fields (an undefined field is no field). Refuses an id twice
 * before writing, and an id that is no row of the project in any chunk.
 *
 * @param what the repository's name in the errors (`relations`, `placements`)
 */
async function updateManyById<P extends object>(
  db: Conn,
  table: PgTable,
  what: string,
  columns: PatchColumns<P>,
  projectId: ProjectId,
  patches: readonly { id: string; patch: P }[],
): Promise<void> {
  if (new Set(patches.map((p) => p.id)).size !== patches.length) {
    throw new Error(`${what}.updateMany: an id more than once`);
  }
  // One UPDATE … FROM (VALUES …) per chunk of patches with the same fields.
  const byFields = new Map<string, { id: string; patch: P }[]>();
  for (const p of patches) {
    const fields = (Object.keys(p.patch) as (keyof P & string)[])
      .filter((k) => p.patch[k] !== undefined)
      .sort()
      .join(',');
    const group = byFields.get(fields);
    if (group === undefined) byFields.set(fields, [p]);
    else group.push(p);
  }
  for (const [fields, group] of byFields) {
    const keys = (fields === '' ? [] : fields.split(',')) as (keyof P & string)[];
    for (const chunk of chunks(group, UPDATE_CHUNK)) {
      const values = sql.join(
        chunk.map(
          ({ id, patch }) =>
            sql`(${sql.join(
              [
                sql`${id}::text`,
                ...keys.map((k) => {
                  const { cast } = columns[k];
                  const value = cast === 'jsonb' ? JSON.stringify(patch[k]) : patch[k];
                  return sql`${value}::${sql.raw(cast)}`;
                }),
              ],
              sql`, `,
            )})`,
        ),
        sql`, `,
      );
      const names = sql.raw(['id', ...keys.map((k) => columns[k].column)].join(', '));
      const set = sql.raw(
        [
          ...keys.map((k) => `${columns[k].column} = v.${columns[k].column}`),
          'version = t.version + 1',
          'updated_at = now()',
        ].join(', '),
      );
      const result = await db.execute(sql`
        update ${table} t set ${set}
        from (values ${values}) as v(${names})
        where t.project_id = ${projectId} and t.id = v.id`);
      if (result.rowCount !== chunk.length) {
        throw new Error(
          `${what}.updateMany: ${String(result.rowCount)} of ${chunk.length} ${what} found`,
        );
      }
    }
  }
}

const byCodePoint = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** A fact's id list in `attrs` (`flowNodeRefs`, `readBy`, `writtenBy`) as jsonb, else `[]`. */
const placed = (name: 'flowNodeRefs' | 'readBy' | 'writtenBy'): SQL =>
  sql.raw(
    `case jsonb_typeof(f.attrs->'${name}') when 'array' then f.attrs->'${name}' else '[]'::jsonb end`,
  );

// ------------------------------------------------------------------ mappers

type ProjectRow = typeof s.project.$inferSelect;
type ModelRow = typeof s.model.$inferSelect;
type TokenRow = typeof s.agentToken.$inferSelect;
type RelationRow = typeof s.relation.$inferSelect;
type FactRow = typeof s.fact.$inferSelect;
type AssertionRow = typeof s.relationAssertion.$inferSelect;
type TaskRow = typeof s.analysisTask.$inferSelect;

const toProject = (r: ProjectRow): ProjectRecord => ({
  id: r.id as ProjectId,
  key: r.key,
  name: r.name,
  lastSeq: r.lastSeq,
  createdAt: r.createdAt,
});

const toModel = (r: ModelRow): ModelRecord => ({
  id: r.id as ModelId,
  projectId: r.projectId as ProjectId,
  key: r.key,
  name: r.name,
  headRevisionId: r.headRevisionId as RevisionId | null,
  deletedSeq: r.deletedSeq,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
});

const toToken = (r: TokenRow): AgentTokenRecord => ({
  id: r.id as AgentTokenId,
  projectId: r.projectId as ProjectId,
  principalId: r.principalId as PrincipalId,
  name: r.name,
  prefix: r.prefix,
  scopes: r.scopes,
  expiresAt: r.expiresAt,
  revokedAt: r.revokedAt,
  lastUsedAt: r.lastUsedAt,
  createdBy: r.createdBy as PrincipalId,
  createdAt: r.createdAt,
});

const toRelation = (r: RelationRow): RelationRecord => ({
  id: r.id as RelationId,
  projectId: r.projectId as ProjectId,
  type: r.type,
  fromRef: r.fromRef as Ref,
  toRef: r.toRef as Ref,
  status: r.status,
  endpointState: r.endpointState,
  tier: r.tier,
  confidence: r.confidence,
  version: r.version,
  attrs: r.attrs,
  fromFp: r.fromFp,
  toFp: r.toFp,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
});

const toAssertion = (r: AssertionRow, handle: string): StoredAssertion => ({
  id: r.id as AssertionId,
  projectId: r.projectId as ProjectId,
  relationId: r.relationId as RelationId,
  seq: r.seq,
  kind: r.kind,
  verdict: r.verdict,
  sourceKind: r.sourceKind,
  principalId: r.principalId as PrincipalId,
  clientId: r.clientId,
  declared: r.declared ?? null,
  submissionId: r.submissionId as SubmissionId | null,
  tier: r.tier,
  confidence: r.confidence,
  rationale: r.rationale,
  evidence: r.evidence ?? null,
  question: r.question,
  label: r.label,
  linkedRelationId: r.linkedRelationId as RelationId | null,
  fromFp: r.fromFp,
  toFp: r.toFp,
  fromHash: r.fromHash,
  toHash: r.toHash,
  ...autoAcceptMarker<AssertionId>(r),
  handle,
  createdAt: r.createdAt,
});

/**
 * The auto-accept marker of an assertion row (owner decision 19); unmarked
 * rows read back without the fields, as before the marker existed.
 */
function autoAcceptMarker<T extends string>(r: {
  autoAcceptRuleId: string | null;
  autoAcceptRuleRevision: number | null;
  autoAcceptTriggerId: string | null;
}): {
  autoAcceptRuleId?: AutoAcceptRuleId;
  autoAcceptRuleRevision?: number;
  autoAcceptTriggerId?: T | null;
} {
  if (r.autoAcceptRuleId === null || r.autoAcceptRuleRevision === null) return {};
  return {
    autoAcceptRuleId: r.autoAcceptRuleId as AutoAcceptRuleId,
    autoAcceptRuleRevision: r.autoAcceptRuleRevision,
    autoAcceptTriggerId: r.autoAcceptTriggerId as T | null,
  };
}

/** A `relations` task row (the subject check guarantees its model columns). */
function toModelTaskRecord(r: TaskRow): ModelTaskRecord {
  if (
    r.subjectKind !== 'model' ||
    r.modelId === null ||
    r.revisionId === null ||
    r.factsHash === null
  ) {
    throw new Error(`analysis task ${r.id} is not a model task`);
  }
  return {
    id: r.id as AnalysisTaskId,
    projectId: r.projectId as ProjectId,
    subjectKind: 'model',
    kind: 'relations',
    modelId: r.modelId as ModelId,
    revisionId: r.revisionId as RevisionId,
    factsHash: r.factsHash,
    state: r.state,
    seq: r.seq,
  };
}

/** A `placement` task row (the subject check guarantees its chain columns). */
function toChainTaskRecord(r: TaskRow): ChainTaskRecord {
  if (
    r.subjectKind !== 'value_chain' ||
    r.valueChainId === null ||
    r.valueChainRevisionId === null ||
    r.inputHash === null
  ) {
    throw new Error(`analysis task ${r.id} is not a value chain task`);
  }
  return {
    id: r.id as AnalysisTaskId,
    projectId: r.projectId as ProjectId,
    subjectKind: 'value_chain',
    kind: 'placement',
    valueChainId: r.valueChainId as ValueChainId,
    valueChainRevisionId: r.valueChainRevisionId as ValueChainRevisionId,
    inputHash: r.inputHash,
    state: r.state,
    seq: r.seq,
  };
}

type PlacementInputRow = typeof s.placementInput.$inferSelect;

const toPlacementInput = (r: PlacementInputRow): PlacementInputRecord => ({
  projectId: r.projectId as ProjectId,
  valueChainId: r.valueChainId as ValueChainId,
  processRef: r.processRef,
  inputHash: r.inputHash,
  taskId: r.taskId as AnalysisTaskId | null,
  principalId: r.principalId as PrincipalId,
  outcome: r.outcome,
  reason: r.reason,
  unsureKind: r.unsureKind,
  suggestedStep: r.suggestedStep,
  seq: r.seq,
});

/** The columns a task row is inserted with, from either subject. */
function taskRow(t: TaskRecord): typeof s.analysisTask.$inferInsert {
  const base = { id: t.id, projectId: t.projectId, state: t.state, seq: t.seq };
  return t.subjectKind === 'model'
    ? {
        ...base,
        subjectKind: 'model',
        kind: 'relations',
        modelId: t.modelId,
        revisionId: t.revisionId,
        factsHash: t.factsHash,
      }
    : {
        ...base,
        subjectKind: 'value_chain',
        kind: 'placement',
        valueChainId: t.valueChainId,
        valueChainRevisionId: t.valueChainRevisionId,
        inputHash: t.inputHash,
      };
}

const factRow = (
  projectId: ProjectId,
  revisionId: string,
  f: Fact,
): typeof s.fact.$inferInsert => ({
  revisionId,
  projectId,
  kind: f.kind,
  elementId: f.elementId,
  processId: f.processId,
  scope: f.scope,
  eventDef: f.eventDef,
  label: f.label,
  keyRaw: f.keyRaw,
  keyNorm: f.keyNorm,
  fingerprint: f.fingerprint,
  attrs: f.attrs,
});

const toFact = (r: FactRow, modelKey: string): Fact => ({
  modelKey,
  ref: formatRef(modelKey, r.elementId),
  kind: r.kind,
  elementId: r.elementId,
  processId: r.processId,
  scope: r.scope,
  eventDef: r.eventDef,
  label: r.label,
  keyRaw: r.keyRaw,
  keyNorm: r.keyNorm,
  fingerprint: r.fingerprint,
  attrs: r.attrs,
});

const revisionColumns = {
  id: s.modelRevision.id,
  projectId: s.modelRevision.projectId,
  modelId: s.modelRevision.modelId,
  rev: s.modelRevision.rev,
  contentHash: s.modelRevision.contentHash,
  factsHash: s.modelRevision.factsHash,
  factsVersion: s.modelRevision.factsVersion,
  engine: s.modelRevision.engine,
  source: s.modelRevision.source,
  principalId: s.modelRevision.principalId,
  seq: s.modelRevision.seq,
  createdAt: s.modelRevision.createdAt,
};

type RevisionRow = Pick<typeof s.modelRevision.$inferSelect, keyof typeof revisionColumns>;

const toRevision = (r: RevisionRow): RevisionRecord => ({
  ...r,
  id: r.id as RevisionId,
  projectId: r.projectId as ProjectId,
  modelId: r.modelId as ModelId,
  principalId: r.principalId as PrincipalId,
});

type ValueChainRow = typeof s.valueChain.$inferSelect;
type ValueChainStepRow = typeof s.valueChainStep.$inferSelect;
type PlacementRow = typeof s.placement.$inferSelect;
type PlacementAssertionRow = typeof s.placementAssertion.$inferSelect;

const toValueChain = (r: ValueChainRow): ValueChainRecord => ({
  id: r.id as ValueChainId,
  projectId: r.projectId as ProjectId,
  key: r.key,
  name: r.name,
  headRevisionId: r.headRevisionId as ValueChainRevisionId | null,
  deletedSeq: r.deletedSeq,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
});

const chainRevisionColumns = {
  id: s.valueChainRevision.id,
  projectId: s.valueChainRevision.projectId,
  valueChainId: s.valueChainRevision.valueChainId,
  rev: s.valueChainRevision.rev,
  contentHash: s.valueChainRevision.contentHash,
  structureHash: s.valueChainRevision.structureHash,
  schemaVersion: s.valueChainRevision.schemaVersion,
  baseRevisionId: s.valueChainRevision.baseRevisionId,
  principalId: s.valueChainRevision.principalId,
  sourceKind: s.valueChainRevision.sourceKind,
  seq: s.valueChainRevision.seq,
  createdAt: s.valueChainRevision.createdAt,
};

type ChainRevisionRow = Pick<
  typeof s.valueChainRevision.$inferSelect,
  keyof typeof chainRevisionColumns
>;

function toChainRevision(r: ChainRevisionRow): ValueChainRevisionRecord {
  if (r.sourceKind !== 'human') throw new Error(`revision ${r.id} not saved by a human`);
  return {
    ...r,
    id: r.id as ValueChainRevisionId,
    projectId: r.projectId as ProjectId,
    valueChainId: r.valueChainId as ValueChainId,
    baseRevisionId: r.baseRevisionId as ValueChainRevisionId | null,
    principalId: r.principalId as PrincipalId,
    sourceKind: 'human',
  };
}

const toStep = (r: ValueChainStepRow): ValueChainStepRecord => ({
  projectId: r.projectId as ProjectId,
  valueChainId: r.valueChainId as ValueChainId,
  elementId: r.elementId,
  generation: r.generation,
  createdRev: r.createdRev,
  deletedRev: r.deletedRev,
  deletedSeq: r.deletedSeq,
});

const toPlacement = (r: PlacementRow): PlacementRecord => ({
  id: r.id as PlacementId,
  projectId: r.projectId as ProjectId,
  valueChainId: r.valueChainId as ValueChainId,
  elementId: r.elementId,
  generation: r.generation,
  processRef: r.processRef as Ref,
  status: r.status,
  endpointState: r.endpointState,
  tier: r.tier,
  confidence: r.confidence,
  version: r.version,
  stepFp: r.stepFp,
  processFp: r.processFp,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
});

const toPlacementAssertion = (
  r: PlacementAssertionRow,
  handle: string,
): StoredPlacementAssertion => ({
  id: r.id as PlacementAssertionId,
  projectId: r.projectId as ProjectId,
  placementId: r.placementId as PlacementId,
  seq: r.seq,
  kind: r.kind,
  verdict: r.verdict,
  sourceKind: r.sourceKind,
  principalId: r.principalId as PrincipalId,
  clientId: r.clientId,
  declared: r.declared ?? null,
  submissionId: r.submissionId as SubmissionId | null,
  tier: r.tier,
  confidence: r.confidence,
  rationale: r.rationale,
  evidence: r.evidence ?? null,
  question: r.question,
  label: r.label,
  linkedPlacementId: r.linkedPlacementId as PlacementId | null,
  stepFp: r.stepFp,
  processFp: r.processFp,
  stepHash: r.stepHash,
  processHash: r.processHash,
  ...autoAcceptMarker<PlacementAssertionId>(r),
  handle,
  createdAt: r.createdAt,
});

type RuleRevisionRow = typeof s.autoAcceptRuleRevision.$inferSelect;

const toRuleRevision = (r: RuleRevisionRow, handle: string): StoredAutoAcceptRuleRevision => {
  if (r.sourceKind !== 'human') throw new Error(`rule ${r.ruleId} not written by a human`);
  return {
    projectId: r.projectId as ProjectId,
    ruleId: r.ruleId as AutoAcceptRuleId,
    kind: r.kind,
    revision: r.revision,
    name: r.name,
    enabled: r.enabled,
    tier: r.tier,
    minConfidence: r.minConfidence,
    note: r.note,
    relationType: r.relationType,
    agentPrincipalId: r.agentPrincipalId as PrincipalId | null,
    llmModel: r.llmModel,
    includeAdHoc: r.includeAdHoc,
    proposedBy: r.proposedBy,
    derivedKind: r.derivedKind,
    converter: r.converter,
    principalId: r.principalId as PrincipalId,
    clientId: r.clientId,
    sourceKind: 'human',
    seq: r.seq,
    handle,
    createdAt: r.createdAt,
  };
};

/** The four identity columns of a query that joins {@link newestIdentityOf}; all null without a row. */
interface IdentityColumns {
  identitySystem: string | null;
  identityExternalId: string | null;
  identityExternalPath: string | null;
  identityUrl: string | null;
}

/** A model's newest identity row from the columns {@link newestIdentityOf} gives; `null` without one. */
const toIdentity = (r: IdentityColumns): ModelIdentity | null =>
  r.identitySystem === null
    ? null
    : {
        system: r.identitySystem,
        externalId: r.identityExternalId,
        externalPath: r.identityExternalPath,
        url: r.identityUrl,
      };

/**
 * The newest identity row of the outer query's `model` row (M6 S2b
 * follow-up step 5), for a `LEFT JOIN LATERAL … ON true`: one primary-key
 * lookup per model (`model_identity_pk` ends in `seq`), so a single model's
 * read never sorts the project's rows.
 */
function newestIdentityOf(db: Conn) {
  return db
    .select({
      identitySystem: sql<string>`${s.modelIdentity.system}`.as('identity_system'),
      identityExternalId: sql<string | null>`${s.modelIdentity.externalId}`.as(
        'identity_external_id',
      ),
      identityExternalPath: sql<string | null>`${s.modelIdentity.externalPath}`.as(
        'identity_external_path',
      ),
      identityUrl: sql<string | null>`${s.modelIdentity.url}`.as('identity_url'),
    })
    .from(s.modelIdentity)
    .where(
      and(
        eq(s.modelIdentity.projectId, s.model.projectId),
        eq(s.modelIdentity.modelId, s.model.id),
      ),
    )
    .orderBy(desc(s.modelIdentity.seq))
    .limit(1)
    .as('newest_identity');
}

// ------------------------------------------------------------- repositories

function repos(db: Conn): Tx {
  const liveHead = and(
    eq(s.model.projectId, s.modelRevision.projectId),
    eq(s.model.headRevisionId, s.modelRevision.id),
  );
  /** The tasks a claim takes: queued or with an expired lease and attempts left, in `q`'s scope. */
  const claimableWhere = (q: ClaimQuery) => {
    const projectIds = [...q.projectIds];
    const t = s.analysisTask;
    const skip = [...(q.skipRelationsIn ?? [])];
    return and(
      inArray(t.projectId, projectIds),
      inArray(t.kind, [...q.kinds]),
      or(
        eq(t.state, 'queued'),
        and(eq(t.state, 'claimed'), lt(t.leaseUntil, q.now), lt(t.attempts, q.maxAttempts)),
      ),
      skip.length === 0 ? undefined : or(ne(t.kind, 'relations'), notInArray(t.projectId, skip)),
      // A model narrows to that model's tasks; a chain task has no model.
      q.modelKey === undefined
        ? undefined
        : inArray(
            t.modelId,
            db
              .select({ id: s.model.id })
              .from(s.model)
              .where(
                and(
                  inArray(s.model.projectId, projectIds),
                  eq(s.model.key, q.modelKey),
                  isNull(s.model.deletedSeq),
                ),
              ),
          ),
    );
  };
  const newestIdentity = newestIdentityOf(db);

  // An amended head declares no provenance of its own: its uploaded revision `upstream` does.
  const upstreamRevision = alias(s.modelRevision, 'upstream_revision');
  const viewUploader = alias(s.principal, 'view_uploader');

  function modelViews(projectId: ProjectId, ...where: (SQL | undefined)[]) {
    return (
      db
        .select({
          model: s.model,
          rev: s.modelRevision.rev,
          engine: s.modelRevision.engine,
          processes: s.modelRevision.processes,
          source: s.modelRevision.source,
          upstreamSource: upstreamRevision.source,
          upstreamEngine: upstreamRevision.engine,
          uploaderKind: viewUploader.kind,
          review: s.revisionTrustReview.class,
          stage: s.modelPipeline.stage,
          openItems: s.modelPipeline.openItems,
          identitySystem: newestIdentity.identitySystem,
          identityExternalId: newestIdentity.identityExternalId,
          identityExternalPath: newestIdentity.identityExternalPath,
          identityUrl: newestIdentity.identityUrl,
        })
        .from(s.model)
        .innerJoin(s.modelRevision, liveHead)
        .leftJoin(
          upstreamRevision,
          and(
            eq(upstreamRevision.projectId, s.modelRevision.projectId),
            eq(upstreamRevision.id, sql`${s.modelRevision.source}->'upstream'->>'revisionId'`),
          ),
        )
        // `Model.trust` of a revision stored before S2c reads the owner's review (M6 S2c-4).
        .innerJoin(
          viewUploader,
          eq(
            viewUploader.id,
            sql`coalesce(${upstreamRevision.principalId}, ${s.modelRevision.principalId})`,
          ),
        )
        .leftJoin(
          s.revisionTrustReview,
          and(
            eq(s.revisionTrustReview.projectId, s.modelRevision.projectId),
            eq(
              s.revisionTrustReview.revisionId,
              sql`coalesce(${upstreamRevision.id}, ${s.modelRevision.id})`,
            ),
          ),
        )
        .innerJoin(s.modelPipeline, eq(s.modelPipeline.modelId, s.model.id))
        // Where the model lives in its source tool (M6 S2b follow-up step 5).
        .leftJoinLateral(newestIdentity, sql`true`)
        .where(and(eq(s.model.projectId, projectId), isNull(s.model.deletedSeq), ...where))
    );
  }

  const toView = (
    r: {
      model: ModelRow;
      rev: number;
      engine: ModelView['engine'];
      processes: ModelView['processes'];
      source: RevisionSource;
      upstreamSource: RevisionSource | null;
      upstreamEngine: ModelView['engine'];
      uploaderKind: PrincipalKind;
      review: TrustClass | null;
      stage: string;
      openItems: number;
    } & IdentityColumns,
  ): ModelView => ({
    ...toModel(r.model),
    headRevisionId: r.model.headRevisionId as RevisionId,
    headRev: r.rev,
    engine: r.engine,
    stage: r.stage as ModelStage,
    openItems: r.openItems,
    processes: r.processes,
    source: sourceSummary(r.source, r.upstreamSource),
    identity: toIdentity(r),
    trust: trustSummary({
      head: r.source,
      upstream: r.upstreamSource,
      engine: r.upstreamSource ? r.upstreamEngine : r.engine,
      uploaderPrincipalKind: r.uploaderKind,
      review: r.review,
    }),
  });

  const processFact = alias(s.fact, 'process_fact');

  async function headFacts(projectId: ProjectId, filter: HeadFactFilter = {}): Promise<HeadFact[]> {
    const rows = await db
      .select({ fact: s.fact, modelKey: s.model.key, processName: processFact.label })
      .from(s.fact)
      .innerJoin(
        s.model,
        and(
          eq(s.model.projectId, s.fact.projectId),
          eq(s.model.headRevisionId, s.fact.revisionId),
          isNull(s.model.deletedSeq),
        ),
      )
      .leftJoin(
        processFact,
        and(
          eq(processFact.revisionId, s.fact.revisionId),
          eq(processFact.kind, 'process'),
          eq(processFact.elementId, s.fact.processId),
        ),
      )
      .where(
        and(
          eq(s.fact.projectId, projectId),
          filter.kinds ? inArray(s.fact.kind, [...filter.kinds]) : undefined,
          filter.keyNorm === undefined ? undefined : eq(s.fact.keyNorm, filter.keyNorm),
          filter.nameKey === undefined
            ? undefined
            : sql`replace(${s.fact.keyNorm}, ' ', '') = ${filter.nameKey}`,
          filter.keyRaw === undefined ? undefined : eq(s.fact.keyRaw, filter.keyRaw),
          filter.modelKey === undefined ? undefined : eq(s.model.key, filter.modelKey),
          filter.processId === undefined ? undefined : eq(s.fact.processId, filter.processId),
        ),
      );
    return rows
      .map((r) => ({ ...toFact(r.fact, r.modelKey), processName: r.processName || null }))
      .sort(compareStoredFacts);
  }

  /**
   * M5 §2.3 ({@link FactRepo.headTopology}): four small reads in the caller's snapshot. The facts
   * at the wanted refs are looked up one by one through the fact table's primary key (`kind` among
   * every fact kind, so the lookup needs no kind of its own); `isStart` and the end's name are
   * computed in SQL as `isNetworkStart` and `topologyKey` read them, except a call's blank-name
   * test, which uses JavaScript's `trim()` (its whitespace is not Postgres's). PostgreSQL's JIT is
   * off for these reads and set back for the caller's transaction afterwards (S3 D18).
   */
  async function headTopology(
    projectId: ProjectId,
    ends: readonly string[],
  ): Promise<NetworkTopology> {
    // The reads below are small index lookups behind fences, whose cost the planner multiplies by
    // rows it cannot count; past the JIT thresholds LLVM compiled for about 0.3 s on every read
    // of a fourth step that ran in 30 ms (S3 D18). Off for the transaction until they are done.
    const jit = await db.execute<{ was: string }>(sql`
      select s.was, set_config('jit', 'off', true)
      from (select current_setting('jit') as was offset 0) s`);
    const topology = await readTopology(projectId, ends);
    await db.execute(sql`select set_config('jit', ${jit.rows[0]!.was}, true)`);
    return topology;
  }

  async function readTopology(
    projectId: ProjectId,
    ends: readonly string[],
  ): Promise<NetworkTopology> {
    const heads = await db
      .select({ modelKey: s.model.key, messageFlows: s.modelRevision.messageFlows })
      .from(s.model)
      .innerJoin(s.modelRevision, liveHead)
      .where(
        and(
          eq(s.model.projectId, projectId),
          isNull(s.model.deletedSeq),
          sql`jsonb_array_length(${s.modelRevision.messageFlows}) > 0`,
        ),
      );
    heads.sort((a, b) => byCodePoint(a.modelKey, b.modelKey));
    const messageFlows: MessageFlowInfo[] = heads.flatMap((h) => h.messageFlows);
    const wanted = new Set(ends);
    for (const flow of messageFlows) {
      wanted.add(flow.from);
      wanted.add(flow.to);
    }

    const facts: TopologyFact[] = [];
    if (wanted.size > 0) {
      const result = await db.execute<{
        model_key: string;
        element_id: string;
        process_id: string | null;
        kind: FactKind;
        label: string;
        is_start: boolean;
        key: string | null;
      }>(sql`
        select w.model_key, f.element_id, f.process_id, f.kind, f.label,
          coalesce(
            f.attrs->>'elementType' = 'bpmn:StartEvent' and (
              f.scope = 'process' or (
                f.scope = 'event_subprocess' and f.event_def is not null and f.event_def <> 'none'
              )
            ),
            false
          ) as is_start,
          case
            when f.attrs->'dynamic' = 'true'::jsonb then null
            when f.kind = 'call' then f.key_raw
            when f.kind in ('msg_throw', 'msg_catch') then f.attrs->>'messageName'
            when f.kind in ('sig_throw', 'sig_catch') then f.attrs->>'signalName'
          end as key
        from (
          select distinct split_part(e.ref, '#', 1) as model_key,
            substr(e.ref, strpos(e.ref, '#') + 1) as element_id
          from jsonb_array_elements_text(${JSON.stringify([...wanted])}::jsonb) as e(ref)
          where strpos(e.ref, '#') > 0
        ) w
        join lateral (
          select y.head_revision_id from ${s.model} y
          where y.project_id = ${projectId} and y.key = w.model_key and y.deleted_seq is null
          -- A fence: each wanted ref looks its model up by its key. Joined, a planner that
          -- estimates a project's models at a row (statistics from before a bulk import) looped
          -- over the wanted refs once per model: minutes at the read bounds (S3 D6).
          offset 0
        ) m on true
        join lateral (
          select x.* from ${s.fact} x
          where x.revision_id = m.head_revision_id and x.kind in ${[...FactKind.options]}
            and x.element_id = w.element_id
          -- A fence (as below): the planner, which cannot estimate the rows, would otherwise
          -- join every head fact of the project against the wanted refs (a second on 496 models).
          offset 0
        ) f on true`);
      for (const r of result.rows) {
        facts.push({
          modelKey: r.model_key,
          elementId: r.element_id,
          processId: r.process_id,
          kind: r.kind,
          label: r.label,
          isStart: r.is_start,
          key: r.kind === 'call' && r.key !== null && r.key.trim() === '' ? null : r.key,
        });
      }
    }

    const poolRows = await db.execute<{
      model_key: string;
      process_id: string;
      participant_id: string;
    }>(sql`
      select m.key as model_key, f.element_id as process_id,
        f.attrs->>'participantId' as participant_id
      from ${s.model} m
      join lateral (
        select x.* from ${s.fact} x
        where x.revision_id = m.head_revision_id and x.kind = 'process'
        offset 0
      ) f on true
      where m.project_id = ${projectId} and m.deleted_seq is null
        and jsonb_typeof(f.attrs->'participantId') = 'string'`);
    const pools: TopologyPool[] = poolRows.rows.map((r) => ({
      modelKey: r.model_key,
      processId: r.process_id,
      participantId: r.participant_id,
    }));

    // The fourth step (§9 D17): a flow's end without a fact of its own that names no pool (ids
    // are unique in a file, and a pool maps first anyway), so an embedded subprocess or a
    // black-box pool. Only the head revisions with such an end are read, each once, and of their
    // facts only those whose attributes name such an end are expanded (S3 D13): a black-box pool
    // is such an end too, so the scan still reads the model's facts, but expands none of them.
    const known = new Set<string>();
    for (const f of facts) known.add(`${f.modelKey}#${f.elementId}`);
    for (const p of pools) known.add(`${p.modelKey}#${p.participantId}`);
    const open = new Set<string>();
    const openEnds: [string, string][] = [];
    for (const flow of messageFlows) {
      for (const ref of [flow.from, flow.to]) {
        const at = ref.indexOf('#');
        if (at < 0 || known.has(ref) || open.has(ref)) continue;
        open.add(ref);
        openEnds.push([ref.slice(0, at), ref.slice(at + 1)]);
      }
    }
    const elements: TopologyElement[] = [];
    if (openEnds.length > 0) {
      const result = await db.execute<{
        model_key: string;
        element_id: string;
        process_id: string;
      }>(sql`
        select distinct w.model_key, p.id as element_id, f.process_id
        from (
          select x->>0 as model_key, array_agg(x->>1) as ids
          from jsonb_array_elements(${JSON.stringify(openEnds)}::jsonb) as x
          group by 1
        ) w
        join lateral (
          select y.head_revision_id from ${s.model} y
          where y.project_id = ${projectId} and y.key = w.model_key and y.deleted_seq is null
          offset 0
        ) m on true
        join lateral (
          select x.* from ${s.fact} x
          where x.revision_id = m.head_revision_id
            and x.kind in ${FactKind.options.filter((k) => k !== 'process')}
            and x.process_id is not null
            and (
              x.attrs->>'subprocessId' = any(w.ids) or x.attrs->>'attachedTo' = any(w.ids)
              or x.attrs->'flowNodeRefs' ?| w.ids or x.attrs->'readBy' ?| w.ids
              or x.attrs->'writtenBy' ?| w.ids
            )
          offset 0
        ) f on true
        cross join lateral (
          select f.attrs->>'subprocessId'
          union all select f.attrs->>'attachedTo'
          union all select jsonb_array_elements_text(${placed('flowNodeRefs')})
          union all select jsonb_array_elements_text(${placed('readBy')})
          union all select jsonb_array_elements_text(${placed('writtenBy')})
        ) as p(id)
        where p.id = any(w.ids)`);
      for (const r of result.rows) {
        elements.push({ modelKey: r.model_key, elementId: r.element_id, processId: r.process_id });
      }
    }
    return { facts, pools, elements, messageFlows };
  }

  /** The stored submissions of these tasks, with the submitting principal's handle. */
  async function storedSubmissions(
    projectId: ProjectId,
    taskIds: readonly AnalysisTaskId[],
  ): Promise<StoredSubmission[]> {
    if (taskIds.length === 0) return [];
    const rows = await db
      .select({ sub: s.analysisSubmission, handle: s.principal.handle })
      .from(s.analysisSubmission)
      .innerJoin(s.principal, eq(s.principal.id, s.analysisSubmission.principalId))
      .where(
        and(
          eq(s.analysisSubmission.projectId, projectId),
          inArray(s.analysisSubmission.taskId, [...new Set(taskIds)]),
        ),
      );
    return rows.map(
      (r) =>
        ({
          id: r.sub.id as SubmissionId,
          projectId: r.sub.projectId as ProjectId,
          taskId: r.sub.taskId as AnalysisTaskId,
          clientSubmissionId: r.sub.clientSubmissionId,
          principalId: r.sub.principalId as PrincipalId,
          clientId: r.sub.clientId,
          declared: r.sub.declared,
          payload: r.sub.payload,
          result: r.sub.result,
          seq: r.sub.seq,
          handle: r.handle,
          createdAt: r.sub.createdAt,
        }) satisfies StoredSubmission,
    );
  }

  const claimer = alias(s.principal, 'claimer');

  /** Tasks with model or chain key, lease holder handle and client submission id. */
  async function taskDetails(
    where: SQL | undefined,
    options: { order?: 'seq-desc' | 'created'; limit?: number } = {},
  ): Promise<TaskDetail[]> {
    const t = s.analysisTask;
    let query = db
      .select({
        task: t,
        modelKey: s.model.key,
        valueChainKey: s.valueChain.key,
        handle: claimer.handle,
        submissionId: s.analysisSubmission.clientSubmissionId,
      })
      .from(t)
      .leftJoin(s.model, and(eq(s.model.projectId, t.projectId), eq(s.model.id, t.modelId)))
      .leftJoin(
        s.valueChain,
        and(eq(s.valueChain.projectId, t.projectId), eq(s.valueChain.id, t.valueChainId)),
      )
      .leftJoin(claimer, eq(claimer.id, t.claimedBy))
      .leftJoin(
        s.analysisSubmission,
        and(eq(s.analysisSubmission.projectId, t.projectId), eq(s.analysisSubmission.taskId, t.id)),
      )
      .where(where)
      .orderBy(...(options.order === 'seq-desc' ? [desc(t.seq)] : [asc(t.createdAt), asc(t.seq)]))
      .$dynamic();
    if (options.limit !== undefined) query = query.limit(options.limit);
    const rows = await query;
    return rows.map((r): TaskDetail => {
      const lease = {
        attempts: r.task.attempts,
        leaseTokenHash: r.task.leaseTokenHash,
        claimedBy: r.task.claimedBy as PrincipalId | null,
        claimedByHandle: r.handle,
        leaseUntil: r.task.leaseUntil,
        lastError: r.task.lastError,
        submissionId: r.submissionId,
        claimedSeq: r.task.claimedSeq,
        shownAnswers: r.task.shownAnswers,
        wholeAnswers: r.task.wholeAnswers,
        requeueAfter: r.task.requeueAfter,
        createdAt: r.task.createdAt,
        updatedAt: r.task.updatedAt,
      };
      if (r.task.subjectKind === 'model') {
        if (r.modelKey === null) throw new Error(`model of task ${r.task.id} not found`);
        return {
          ...toModelTaskRecord(r.task),
          ...lease,
          modelKey: r.modelKey,
          assignment: r.task.assignment,
        };
      }
      if (r.valueChainKey === null) throw new Error(`value chain of task ${r.task.id} not found`);
      return {
        ...toChainTaskRecord(r.task),
        ...lease,
        valueChainKey: r.valueChainKey,
        placementClaim: r.task.placementClaim,
      };
    });
  }

  /** `placement_input` rows with the agent's handle and the answers its claim showed, by process ref (code points). */
  async function placementInputRows(where: SQL | undefined): Promise<StoredPlacementInput[]> {
    const rows = await db
      .select({
        row: s.placementInput,
        handle: s.principal.handle,
        // What the claim showed on this process.
        claimed: sql<
          PlacementClaim['processes'][number] | null
        >`jsonb_path_query_first(${s.analysisTask.placementClaim}, '$.processes[*] ? (@.process == $ref)', jsonb_build_object('ref', ${s.placementInput.processRef}))`,
      })
      .from(s.placementInput)
      .innerJoin(s.principal, eq(s.principal.id, s.placementInput.principalId))
      .leftJoin(
        s.analysisTask,
        and(
          eq(s.analysisTask.projectId, s.placementInput.projectId),
          eq(s.analysisTask.id, s.placementInput.taskId),
        ),
      )
      .where(where);
    return rows
      .map((r) => ({
        ...toPlacementInput(r.row),
        shownAnswers: r.claimed?.answers ?? [],
        wholeAnswers: r.claimed?.wholeAnswers ?? [],
        handle: r.handle,
        createdAt: r.row.createdAt,
        updatedAt: r.row.updatedAt,
      }))
      .sort((a, b) => byCodePoint(a.processRef, b.processRef));
  }

  const uploadedRevision = alias(s.modelRevision, 'uploaded_revision');
  const uploaderPrincipal = alias(s.principal, 'uploader_principal');
  const noLinkFrom = alias(s.model, 'no_link_from_model');
  const noLinkFromHead = alias(s.modelRevision, 'no_link_from_head');
  const noLinkTo = alias(s.model, 'no_link_to_model');
  const noLinkToHead = alias(s.modelRevision, 'no_link_to_head');
  const noLinkOrigin = alias(s.model, 'no_link_origin');
  const ruleCreator = alias(s.principal, 'rule_creator');

  /** Rules at their head revision (one `DISTINCT ON` query), in creation order. */
  async function ruleHeads(
    projectId: ProjectId,
    where: SQL | undefined,
  ): Promise<AutoAcceptRuleHead[]> {
    const rev = s.autoAcceptRuleRevision;
    const rows = await db
      .selectDistinctOn([rev.ruleId], {
        rev,
        handle: s.principal.handle,
        createdBy: s.autoAcceptRule.createdBy,
        createdByHandle: ruleCreator.handle,
        ruleSeq: s.autoAcceptRule.seq,
        ruleCreatedAt: s.autoAcceptRule.createdAt,
      })
      .from(rev)
      .innerJoin(
        s.autoAcceptRule,
        and(eq(s.autoAcceptRule.projectId, rev.projectId), eq(s.autoAcceptRule.id, rev.ruleId)),
      )
      .innerJoin(s.principal, eq(s.principal.id, rev.principalId))
      .innerJoin(ruleCreator, eq(ruleCreator.id, s.autoAcceptRule.createdBy))
      .where(and(eq(rev.projectId, projectId), where))
      .orderBy(rev.ruleId, desc(rev.revision));
    return rows
      .map((r) => ({
        ...toRuleRevision(r.rev, r.handle),
        createdBy: r.createdBy as PrincipalId,
        createdByHandle: r.createdByHandle,
        ruleSeq: r.ruleSeq,
        ruleCreatedAt: r.ruleCreatedAt,
      }))
      .sort((a, b) => a.ruleSeq - b.ruleSeq);
  }

  return {
    projects: {
      async insert(p) {
        const rows = await db
          .insert(s.project)
          .values(p)
          .onConflictDoNothing({ target: s.project.key })
          .returning();
        return rows[0] ? toProject(rows[0]) : null;
      },
      async findByRef(idOrKey) {
        const column = isTypedId('prj', idOrKey) ? s.project.id : s.project.key;
        const rows = await db.select().from(s.project).where(eq(column, idOrKey));
        return rows[0] ? toProject(rows[0]) : null;
      },
      async listForPrincipal(principalId, page) {
        const rows = await db
          .select({ project: s.project, role: s.membership.role })
          .from(s.project)
          .innerJoin(s.membership, eq(s.membership.projectId, s.project.id))
          .where(
            and(
              eq(s.membership.principalId, principalId),
              page.afterKey === undefined ? undefined : gt(s.project.key, page.afterKey),
            ),
          )
          .orderBy(asc(s.project.key))
          .limit(page.limit);
        return rows.map((r) => ({ ...toProject(r.project), role: r.role }));
      },
      async lockForWrite(projectId) {
        const rows = await db
          .select()
          .from(s.project)
          .where(eq(s.project.id, projectId))
          .for('update');
        if (!rows[0]) throw new Error(`project ${projectId} not found`);
        return toProject(rows[0]);
      },
      async listAll() {
        const rows = await db.select().from(s.project).orderBy(asc(s.project.key));
        return rows.map(toProject);
      },
    },

    principals: {
      async find(identity) {
        const rows = await db
          .select()
          .from(s.principal)
          .where(
            and(
              eq(s.principal.iss, identity.iss),
              eq(s.principal.kind, identity.kind),
              eq(s.principal.subject, identity.subject),
            ),
          );
        const row = rows[0];
        return row ? ({ ...row, id: row.id as PrincipalId } satisfies PrincipalRecord) : null;
      },
      async ensure(identity) {
        const match = and(
          eq(s.principal.iss, identity.iss),
          eq(s.principal.kind, identity.kind),
          eq(s.principal.subject, identity.subject),
        );
        const existing = await db.select().from(s.principal).where(match);
        if (!existing[0]) {
          await db
            .insert(s.principal)
            .values({ id: newId('principal'), ...identity })
            .onConflictDoNothing();
        }
        const rows = existing[0] ? existing : await db.select().from(s.principal).where(match);
        const row = rows[0];
        if (!row) throw new Error(`principal ${identity.iss} ${identity.subject} not found`);
        return { ...row, id: row.id as PrincipalId } satisfies PrincipalRecord;
      },
      async insert(p) {
        await db.insert(s.principal).values(p);
      },
    },

    memberships: {
      async roleOf(projectId, principalId) {
        const rows = await db
          .select({ role: s.membership.role })
          .from(s.membership)
          .where(
            and(eq(s.membership.projectId, projectId), eq(s.membership.principalId, principalId)),
          );
        return rows[0]?.role ?? null;
      },
      async insert(projectId, principalId, role) {
        await db.insert(s.membership).values({ projectId, principalId, role });
      },
      async ensure(projectId, principalId, role) {
        const rows = await db
          .insert(s.membership)
          .values({ projectId, principalId, role })
          .onConflictDoNothing()
          .returning({ projectId: s.membership.projectId });
        return rows.length > 0 ? 'created' : 'existing';
      },
    },

    agentTokens: {
      async insert(token) {
        await db.insert(s.agentToken).values(token);
      },
      async listInProject(projectId) {
        const rows = await db
          .select()
          .from(s.agentToken)
          .where(eq(s.agentToken.projectId, projectId))
          .orderBy(desc(s.agentToken.createdAt), desc(s.agentToken.id));
        return rows.map(toToken);
      },
      async findInProject(projectId, id) {
        const rows = await db
          .select()
          .from(s.agentToken)
          .where(and(eq(s.agentToken.projectId, projectId), eq(s.agentToken.id, id)));
        return rows[0] ? toToken(rows[0]) : null;
      },
      async revoke(projectId, id, at) {
        await db
          .update(s.agentToken)
          .set({ revokedAt: at })
          .where(and(eq(s.agentToken.projectId, projectId), eq(s.agentToken.id, id)));
      },
      async findBySecretHash(hash) {
        const rows = await db
          .select({ token: s.agentToken, handle: s.principal.handle })
          .from(s.agentToken)
          .innerJoin(s.principal, eq(s.principal.id, s.agentToken.principalId))
          .where(eq(s.agentToken.secretHash, hash));
        return rows[0] ? { ...toToken(rows[0].token), handle: rows[0].handle } : null;
      },
      async touch(id, at, minIntervalMs) {
        await db
          .update(s.agentToken)
          .set({ lastUsedAt: at })
          .where(
            and(
              eq(s.agentToken.id, id),
              or(
                isNull(s.agentToken.lastUsedAt),
                lt(s.agentToken.lastUsedAt, new Date(at.getTime() - minIntervalMs)),
              ),
            ),
          );
      },
    },

    models: {
      async findInProject(projectId, id) {
        const rows = await db
          .select()
          .from(s.model)
          .where(
            and(eq(s.model.projectId, projectId), eq(s.model.id, id), isNull(s.model.deletedSeq)),
          );
        return rows[0] ? toModel(rows[0]) : null;
      },
      async findByKey(projectId, key) {
        const rows = await db
          .select()
          .from(s.model)
          .where(and(eq(s.model.projectId, projectId), eq(s.model.key, key)));
        return rows[0] ? toModel(rows[0]) : null;
      },
      async findIncludingDeleted(projectId, id) {
        const rows = await db
          .select()
          .from(s.model)
          .where(and(eq(s.model.projectId, projectId), eq(s.model.id, id)));
        return rows[0] ? toModel(rows[0]) : null;
      },
      async insert(m) {
        await db.insert(s.model).values(m);
      },
      async update(projectId, id, patch) {
        await db
          .update(s.model)
          .set({ ...patch, updatedAt: sql`now()` })
          .where(and(eq(s.model.projectId, projectId), eq(s.model.id, id)));
      },
      async count(projectId) {
        const rows = await db
          .select({ n: count() })
          .from(s.model)
          .where(and(eq(s.model.projectId, projectId), isNull(s.model.deletedSeq)));
        return rows[0]?.n ?? 0;
      },
      async list(projectId, page) {
        const rows = await modelViews(
          projectId,
          page.stage === undefined ? undefined : eq(s.modelPipeline.stage, page.stage),
          page.afterKey === undefined ? undefined : gt(s.model.key, page.afterKey),
        )
          .orderBy(asc(s.model.key))
          .limit(page.limit);
        return rows.map(toView);
      },
      async view(projectId, id) {
        const rows = await modelViews(projectId, eq(s.model.id, id));
        return rows[0] ? toView(rows[0]) : null;
      },
      async viewByKey(projectId, key) {
        const rows = await modelViews(projectId, eq(s.model.key, key));
        return rows[0] ? toView(rows[0]) : null;
      },
    },

    revisions: {
      async insert(r) {
        await db.insert(s.modelRevision).values(r);
      },
      async findInProject(projectId, modelId, id) {
        const rows = await db
          .select(revisionColumns)
          .from(s.modelRevision)
          .where(
            and(
              eq(s.modelRevision.projectId, projectId),
              eq(s.modelRevision.modelId, modelId),
              eq(s.modelRevision.id, id),
            ),
          );
        return rows[0] ? toRevision(rows[0]) : null;
      },
      async listForModel(projectId, modelId, page) {
        const rows = await db
          .select(revisionColumns)
          .from(s.modelRevision)
          .where(
            and(
              eq(s.modelRevision.projectId, projectId),
              eq(s.modelRevision.modelId, modelId),
              page.beforeRev === undefined ? undefined : lt(s.modelRevision.rev, page.beforeRev),
            ),
          )
          .orderBy(desc(s.modelRevision.rev))
          .limit(page.limit);
        return rows.map(toRevision);
      },
      async content(projectId, modelId, id) {
        const rows = await db
          .select({ xml: s.modelRevision.xml })
          .from(s.modelRevision)
          .where(
            and(
              eq(s.modelRevision.projectId, projectId),
              eq(s.modelRevision.modelId, modelId),
              eq(s.modelRevision.id, id),
            ),
          );
        return rows[0]?.xml ?? null;
      },
      async warnings(projectId, modelId, id) {
        const rows = await db
          .select({ warnings: s.modelRevision.extractWarnings })
          .from(s.modelRevision)
          .where(
            and(
              eq(s.modelRevision.projectId, projectId),
              eq(s.modelRevision.modelId, modelId),
              eq(s.modelRevision.id, id),
            ),
          );
        return rows[0]?.warnings ?? null;
      },
      async facts(projectId, modelId, id) {
        const rows = await db
          .select({
            modelKey: s.model.key,
            factsVersion: s.modelRevision.factsVersion,
            processes: s.modelRevision.processes,
            messageFlows: s.modelRevision.messageFlows,
            emptyBoxes: s.modelRevision.emptyBoxes,
          })
          .from(s.modelRevision)
          .innerJoin(
            s.model,
            and(
              eq(s.model.projectId, s.modelRevision.projectId),
              eq(s.model.id, s.modelRevision.modelId),
            ),
          )
          .where(
            and(
              eq(s.modelRevision.projectId, projectId),
              eq(s.modelRevision.modelId, modelId),
              eq(s.modelRevision.id, id),
            ),
          );
        const head = rows[0];
        if (!head) return null;
        const facts = await db
          .select()
          .from(s.fact)
          .where(and(eq(s.fact.projectId, projectId), eq(s.fact.revisionId, id)));
        return {
          ...head,
          facts: facts.map((f) => toFact(f, head.modelKey)).sort(compareStoredFacts),
        };
      },
      async unreadBoxes() {
        const rows = await db
          .select({
            projectId: s.model.projectId,
            modelId: s.model.id,
            modelKey: s.model.key,
            headId: s.modelRevision.id,
            headBoxes: s.modelRevision.emptyBoxes,
            headHash: s.modelRevision.boxedFactsHash,
            upstreamId: uploadedRevision.id,
            upstreamBoxes: uploadedRevision.emptyBoxes,
            upstreamHash: uploadedRevision.boxedFactsHash,
          })
          .from(s.model)
          .innerJoin(s.modelRevision, liveHead)
          .leftJoin(
            uploadedRevision,
            and(
              eq(uploadedRevision.projectId, s.modelRevision.projectId),
              eq(uploadedRevision.modelId, s.modelRevision.modelId),
              sql`${uploadedRevision.id} = ${s.modelRevision.source}->'upstream'->>'revisionId'`,
            ),
          )
          .where(
            and(
              isNull(s.model.deletedSeq),
              or(
                isNull(s.modelRevision.boxedFactsHash),
                and(isNotNull(uploadedRevision.id), isNull(uploadedRevision.boxedFactsHash)),
              ),
            ),
          )
          .orderBy(asc(s.model.projectId), asc(s.model.key));
        return rows.flatMap((r) => {
          const of = {
            projectId: r.projectId as ProjectId,
            modelId: r.modelId as ModelId,
            modelKey: r.modelKey,
          };
          return [
            ...(r.headHash === null
              ? [{ ...of, revisionId: r.headId as RevisionId, boxes: r.headBoxes }]
              : []),
            ...(r.upstreamId !== null && r.upstreamHash === null
              ? [{ ...of, revisionId: r.upstreamId as RevisionId, boxes: r.upstreamBoxes }]
              : []),
          ];
        });
      },
      async addBoxes(projectId, id, boxes, facts, boxedFactsHash) {
        const r = s.modelRevision;
        const read = alias(r, 'read');
        const rows = await db
          .update(r)
          .set({ emptyBoxes: [...boxes], boxedFactsHash })
          .from(read)
          .where(
            and(
              eq(read.projectId, projectId),
              eq(read.id, id),
              eq(r.projectId, read.projectId),
              eq(r.modelId, read.modelId),
              eq(r.contentHash, read.contentHash),
              eq(r.factsHash, read.factsHash),
              isNull(r.boxedFactsHash),
            ),
          )
          .returning({ id: r.id });
        if (boxes.length === 0) return rows.length > 0;
        const changed = facts.filter((f) => f.kind === 'subprocess' || f.kind === 'message_flow');
        const added = rows.flatMap((row) => changed.map((f) => factRow(projectId, row.id, f)));
        for (const chunk of chunks(added, INSERT_CHUNK)) {
          await db
            .insert(s.fact)
            .values(chunk)
            .onConflictDoUpdate({
              target: [s.fact.revisionId, s.fact.kind, s.fact.elementId],
              set: { attrs: sql`excluded.attrs` },
            });
        }
        return rows.length > 0;
      },
      async namedFacts(projectId, modelIds) {
        if (modelIds.length === 0) return [];
        const r = s.modelRevision;
        const rows = await db
          .select({
            modelId: r.modelId,
            factsHash: r.factsHash,
            boxedFactsHash: r.boxedFactsHash,
            contentHash: r.contentHash,
            factsVersion: r.factsVersion,
          })
          .from(r)
          .where(and(eq(r.projectId, projectId), inArray(r.modelId, [...modelIds])))
          .orderBy(asc(r.seq));
        return rows.map((row) => ({ ...row, modelId: row.modelId as ModelId }));
      },
      async maxRev(projectId, modelId) {
        const rows = await db
          .select({ rev: max(s.modelRevision.rev) })
          .from(s.modelRevision)
          .where(
            and(eq(s.modelRevision.projectId, projectId), eq(s.modelRevision.modelId, modelId)),
          );
        return rows[0]?.rev ?? 0;
      },
      async amendedContentHashes(projectId, modelId) {
        const rows = await db
          .selectDistinct({ contentHash: s.modelRevision.contentHash })
          .from(s.modelRevision)
          .where(
            and(
              eq(s.modelRevision.projectId, projectId),
              eq(s.modelRevision.modelId, modelId),
              sql`${s.modelRevision.source}->>'kind' = 'amendment'`,
              // analyzr's own output only: a re-derivation that applied nothing (a withdrawal
              // with nothing left) has the uploaded bytes, which a later upload may bring back.
              sql`${s.modelRevision.contentHash} IS DISTINCT FROM ${s.modelRevision.source}->'upstream'->>'contentHash'`,
            ),
          );
        return rows.map((r) => r.contentHash);
      },
      async uploadedSources(projectId) {
        // An amended head's provenance lives on its uploaded revision (`source.upstream`); where
        // the model lives in its source tool on its newest identity row (M6 S2b follow-up step
        // 5), which an upload without a manifest leaves as it was.
        const rows = await db
          .select({
            key: s.model.key,
            head: s.modelRevision.source,
            uploaded: uploadedRevision.source,
            identitySystem: newestIdentity.identitySystem,
            identityExternalId: newestIdentity.identityExternalId,
            identityExternalPath: newestIdentity.identityExternalPath,
            identityUrl: newestIdentity.identityUrl,
          })
          .from(s.model)
          .innerJoin(s.modelRevision, liveHead)
          .leftJoin(
            uploadedRevision,
            and(
              eq(uploadedRevision.projectId, s.modelRevision.projectId),
              eq(uploadedRevision.modelId, s.modelRevision.modelId),
              sql`${uploadedRevision.id} = ${s.modelRevision.source}->'upstream'->>'revisionId'`,
            ),
          )
          .leftJoinLateral(newestIdentity, sql`true`)
          .where(and(eq(s.model.projectId, projectId), isNull(s.model.deletedSeq)));
        return new Map(rows.map((r) => [r.key, withIdentity(r.uploaded ?? r.head, toIdentity(r))]));
      },
      async headTrustRows(projectId) {
        // An amended head's uploaded revision (`source.upstream`) carries the class and signals,
        // and a review of it where it carries no class (M6 S2c-4).
        const rows = await db
          .select({
            key: s.model.key,
            modelId: s.model.id,
            name: s.model.name,
            headId: s.modelRevision.id,
            headRev: s.modelRevision.rev,
            head: s.modelRevision.source,
            headEngine: s.modelRevision.engine,
            upstreamId: uploadedRevision.id,
            upstreamRev: uploadedRevision.rev,
            upstream: uploadedRevision.source,
            upstreamEngine: uploadedRevision.engine,
            principalKind: uploaderPrincipal.kind,
            review: s.revisionTrustReview.class,
          })
          .from(s.model)
          .innerJoin(s.modelRevision, liveHead)
          .leftJoin(
            uploadedRevision,
            and(
              eq(uploadedRevision.projectId, s.modelRevision.projectId),
              eq(uploadedRevision.modelId, s.modelRevision.modelId),
              sql`${uploadedRevision.id} = ${s.modelRevision.source}->'upstream'->>'revisionId'`,
            ),
          )
          .innerJoin(
            uploaderPrincipal,
            eq(
              uploaderPrincipal.id,
              sql`coalesce(${uploadedRevision.principalId}, ${s.modelRevision.principalId})`,
            ),
          )
          .leftJoin(
            s.revisionTrustReview,
            and(
              eq(s.revisionTrustReview.projectId, s.modelRevision.projectId),
              eq(
                s.revisionTrustReview.revisionId,
                sql`coalesce(${uploadedRevision.id}, ${s.modelRevision.id})`,
              ),
            ),
          )
          .where(and(eq(s.model.projectId, projectId), isNull(s.model.deletedSeq)))
          .orderBy(s.model.key);
        return rows.map((r): HeadTrustRow => ({
          key: r.key,
          modelId: r.modelId as ModelId,
          name: r.name,
          head: r.head,
          upstream: r.upstream,
          revisionId: (r.upstream ? r.upstreamId : r.headId) as RevisionId,
          rev: (r.upstream ? r.upstreamRev : r.headRev) ?? r.headRev,
          engine: r.upstream ? r.upstreamEngine : r.headEngine,
          uploaderPrincipalKind: r.principalKind,
          review: r.review,
        }));
      },
      async trustStates(projectId, ids) {
        if (ids.length === 0) return [];
        const rows = await db
          .select({
            id: s.modelRevision.id,
            modelId: s.modelRevision.modelId,
            source: s.modelRevision.source,
            engine: s.modelRevision.engine,
            principalKind: s.principal.kind,
            review: s.revisionTrustReview.class,
          })
          .from(s.modelRevision)
          .innerJoin(s.principal, eq(s.principal.id, s.modelRevision.principalId))
          .leftJoin(
            s.revisionTrustReview,
            and(
              eq(s.revisionTrustReview.projectId, s.modelRevision.projectId),
              eq(s.revisionTrustReview.revisionId, s.modelRevision.id),
            ),
          )
          .where(
            and(eq(s.modelRevision.projectId, projectId), inArray(s.modelRevision.id, [...ids])),
          );
        return rows.map((r) => ({
          id: r.id as RevisionId,
          modelId: r.modelId as ModelId,
          source: r.source,
          engine: r.engine,
          uploaderPrincipalKind: r.principalKind,
          review: r.review,
        }));
      },
      async headWarnings(projectId) {
        const rows = await db
          .select({ key: s.model.key, warnings: s.modelRevision.extractWarnings })
          .from(s.model)
          .innerJoin(s.modelRevision, liveHead)
          .where(
            and(
              eq(s.model.projectId, projectId),
              isNull(s.model.deletedSeq),
              sql`jsonb_array_length(coalesce(${s.modelRevision.extractWarnings}, '[]'::jsonb)) > 0`,
            ),
          );
        return new Map(rows.map((r) => [r.key, r.warnings ?? []]));
      },
      async headHashes(projectId) {
        const rows = await db
          .select({ key: s.model.key, factsHash: s.modelRevision.factsHash })
          .from(s.model)
          .innerJoin(s.modelRevision, liveHead)
          .where(and(eq(s.model.projectId, projectId), isNull(s.model.deletedSeq)));
        return new Map(rows.map((r) => [r.key, r.factsHash]));
      },
      async heldHashes(projectId) {
        const r = s.modelRevision;
        const rows = await db
          .select({
            key: s.model.key,
            held: sql<string>`coalesce(${r.boxedFactsHash}, ${r.factsHash})`,
          })
          .from(s.model)
          .innerJoin(r, liveHead)
          .where(and(eq(s.model.projectId, projectId), isNull(s.model.deletedSeq)));
        return new Map(rows.map((row) => [row.key, row.held]));
      },
      async heads(projectId) {
        const rows = await db
          .select({
            key: s.model.key,
            factsHash: s.modelRevision.factsHash,
            seq: s.modelRevision.seq,
          })
          .from(s.model)
          .innerJoin(s.modelRevision, liveHead)
          .where(and(eq(s.model.projectId, projectId), isNull(s.model.deletedSeq)));
        return new Map(rows.map((r) => [r.key, { factsHash: r.factsHash, seq: r.seq }]));
      },
      async hashesAt(projectId, modelKeys, seq) {
        if (modelKeys.length === 0) return new Map();
        // The latest revision up to `seq`, unless a deletion followed it by
        // `seq` (a revival always adds a revision, so none came between).
        const result = await db.execute<{ key: string; facts_hash: string }>(sql`
          select m.key, r.facts_hash
          from ${s.model} m
          join lateral (
            select x.facts_hash, x.seq from ${s.modelRevision} x
            where x.project_id = m.project_id and x.model_id = m.id and x.seq <= ${seq}
            order by x.seq desc limit 1
          ) r on true
          where m.project_id = ${projectId} and m.key in ${[...new Set(modelKeys)]}
            and not exists (
              select 1 from ${s.event} e
              where e.project_id = m.project_id and e.type = 'model.deleted'
                and e.seq > r.seq and e.seq <= ${seq} and e.payload->>'modelId' = m.id
            )`);
        return new Map(result.rows.map((r) => [r.key, r.facts_hash]));
      },
    },

    facts: {
      async insertMany(projectId, revisionId, facts) {
        for (const chunk of chunks(facts, INSERT_CHUNK)) {
          await db.insert(s.fact).values(chunk.map((f) => factRow(projectId, revisionId, f)));
        }
      },
      head: headFacts,
      async headProjectFacts(projectId) {
        const heads = await db
          .select({
            modelKey: s.model.key,
            factsVersion: s.modelRevision.factsVersion,
            processes: s.modelRevision.processes,
            messageFlows: s.modelRevision.messageFlows,
            emptyBoxes: s.modelRevision.emptyBoxes,
          })
          .from(s.model)
          .innerJoin(s.modelRevision, liveHead)
          .where(and(eq(s.model.projectId, projectId), isNull(s.model.deletedSeq)));
        const facts = await headFacts(projectId);
        const byModel = new Map<string, Fact[]>();
        for (const { processName: _processName, ...f } of facts) {
          const list = byModel.get(f.modelKey) ?? [];
          list.push(f);
          byModel.set(f.modelKey, list);
        }
        const models: ModelFacts[] = heads
          .map((h) => ({ ...h, facts: byModel.get(h.modelKey) ?? [] }))
          .sort((a, b) => byCodePoint(a.modelKey, b.modelKey));
        return { models };
      },
      headTopology,
    },

    relations: {
      async all(projectId) {
        // In natural key order, as `list` reads them (`relation_natural_key_unique` covers it):
        // without an order the rows came in the plan's order, which statistics and the rows'
        // placement change (owner decision 38).
        const rows = await db
          .select()
          .from(s.relation)
          .where(eq(s.relation.projectId, projectId))
          .orderBy(asc(s.relation.type), asc(s.relation.fromRef), asc(s.relation.toRef));
        return rows.map(toRelation);
      },
      async findInProject(projectId, id) {
        const rows = await db
          .select()
          .from(s.relation)
          .where(and(eq(s.relation.projectId, projectId), eq(s.relation.id, id)));
        return rows[0] ? toRelation(rows[0]) : null;
      },
      async insert(r) {
        const rows = await db.insert(s.relation).values(r).returning();
        if (!rows[0]) throw new Error(`relation ${r.id} not inserted`);
        return toRelation(rows[0]);
      },
      async insertMany(rows) {
        for (const chunk of chunks(rows, INSERT_CHUNK)) await db.insert(s.relation).values(chunk);
      },
      async updateMany(projectId, patches) {
        await updateManyById(
          db,
          s.relation,
          'relations',
          RELATION_PATCH_COLUMNS,
          projectId,
          patches,
        );
      },
      async update(projectId, id, patch) {
        const rows = await db
          .update(s.relation)
          .set({ ...patch, version: sql`${s.relation.version} + 1`, updatedAt: sql`now()` })
          .where(and(eq(s.relation.projectId, projectId), eq(s.relation.id, id)))
          .returning();
        if (!rows[0]) throw new Error(`relation ${id} not found`);
        return toRelation(rows[0]);
      },
      async lock(projectId, id) {
        const rows = await db
          .select()
          .from(s.relation)
          .where(and(eq(s.relation.projectId, projectId), eq(s.relation.id, id)))
          .for('update');
        return rows[0] ? toRelation(rows[0]) : null;
      },
      async findByNaturalKey(projectId, type, from, to) {
        const rows = await db
          .select()
          .from(s.relation)
          .where(
            and(
              eq(s.relation.projectId, projectId),
              eq(s.relation.type, type),
              eq(s.relation.fromRef, from),
              eq(s.relation.toRef, to),
            ),
          );
        return rows[0] ? toRelation(rows[0]) : null;
      },
      async countLive(projectId) {
        const rows = await db
          .select({ n: count() })
          .from(s.relation)
          .where(and(eq(s.relation.projectId, projectId), ne(s.relation.status, 'obsolete')));
        return rows[0]?.n ?? 0;
      },
      async list(projectId, filter, page) {
        const statusFilter =
          filter.status !== undefined
            ? eq(s.relation.status, filter.status)
            : filter.includeObsolete
              ? undefined
              : sql`${s.relation.status} <> 'obsolete'`;
        const after = page.after;
        const rows = await db
          .select()
          .from(s.relation)
          .where(
            and(
              eq(s.relation.projectId, projectId),
              statusFilter,
              filter.type === undefined ? undefined : eq(s.relation.type, filter.type),
              filter.tier === undefined ? undefined : eq(s.relation.tier, filter.tier),
              filter.modelKey === undefined
                ? undefined
                : or(
                    eq(s.relation.fromModel, filter.modelKey),
                    eq(s.relation.toModel, filter.modelKey),
                  ),
              after === undefined
                ? undefined
                : sql`(${s.relation.type}, ${s.relation.fromRef}, ${s.relation.toRef}) > (${after[0]}, ${after[1]}, ${after[2]})`,
            ),
          )
          .orderBy(asc(s.relation.type), asc(s.relation.fromRef), asc(s.relation.toRef))
          .limit(page.limit);
        return rows.map(toRelation);
      },
    },

    assertions: {
      async insert(a) {
        await db.insert(s.relationAssertion).values(a);
      },
      async insertMany(rows) {
        for (const chunk of chunks(rows, INSERT_CHUNK)) {
          await db.insert(s.relationAssertion).values(chunk);
        }
      },
      async listForProject(projectId) {
        const rows = await db
          .select({ a: s.relationAssertion, handle: s.principal.handle })
          .from(s.relationAssertion)
          .innerJoin(s.principal, eq(s.principal.id, s.relationAssertion.principalId))
          .where(eq(s.relationAssertion.projectId, projectId))
          .orderBy(asc(s.relationAssertion.seq));
        return rows.map((r) => toAssertion(r.a, r.handle));
      },
      async listForRelations(projectId, ids) {
        if (ids.length === 0) return [];
        const rows = await db
          .select({ a: s.relationAssertion, handle: s.principal.handle })
          .from(s.relationAssertion)
          .innerJoin(s.principal, eq(s.principal.id, s.relationAssertion.principalId))
          .where(
            and(
              eq(s.relationAssertion.projectId, projectId),
              inArray(s.relationAssertion.relationId, [...ids]),
            ),
          )
          .orderBy(asc(s.relationAssertion.seq));
        return rows.map((r) => toAssertion(r.a, r.handle));
      },
    },

    tasks: {
      async latest(projectId, modelId, states) {
        const rows = await db
          .select()
          .from(s.analysisTask)
          .where(
            and(
              eq(s.analysisTask.projectId, projectId),
              eq(s.analysisTask.modelId, modelId),
              eq(s.analysisTask.kind, 'relations'),
              inArray(s.analysisTask.state, [...states]),
            ),
          )
          .orderBy(desc(s.analysisTask.seq))
          .limit(1);
        return rows[0] ? toModelTaskRecord(rows[0]) : null;
      },
      async latestForChain(projectId, valueChainId, states) {
        const rows = await db
          .select()
          .from(s.analysisTask)
          .where(
            and(
              eq(s.analysisTask.projectId, projectId),
              eq(s.analysisTask.valueChainId, valueChainId),
              eq(s.analysisTask.kind, 'placement'),
              inArray(s.analysisTask.state, [...states]),
            ),
          )
          .orderBy(desc(s.analysisTask.seq))
          .limit(1);
        return rows[0] ? toChainTaskRecord(rows[0]) : null;
      },
      async offers(projectId, modelKeys) {
        const out: ModelOffer[] = [];
        for (const keys of chunks([...new Set(modelKeys)].sort(), INSERT_CHUNK)) {
          const rows = await db
            .select({
              id: s.model.id,
              key: s.model.key,
              revisionId: s.modelRevision.id,
              factsHash: s.modelRevision.factsHash,
              taskId: s.analysisTask.id,
              state: s.analysisTask.state,
            })
            .from(s.model)
            .innerJoin(s.modelRevision, liveHead)
            .leftJoin(
              s.analysisTask,
              and(
                eq(s.analysisTask.projectId, s.model.projectId),
                eq(s.analysisTask.modelId, s.model.id),
                eq(s.analysisTask.kind, 'relations'),
                inArray(s.analysisTask.state, ['queued', 'claimed']),
              ),
            )
            .where(
              and(
                eq(s.model.projectId, projectId),
                inArray(s.model.key, keys),
                isNull(s.model.deletedSeq),
              ),
            );
          const byKey = new Map(rows.map((r) => [r.key, r]));
          for (const key of keys) {
            const r = byKey.get(key);
            if (!r) continue;
            out.push({
              model: { id: r.id as ModelId, key },
              head: { id: r.revisionId as RevisionId, factsHash: r.factsHash },
              open:
                r.taskId === null || r.state === null
                  ? null
                  : { id: r.taskId as AnalysisTaskId, state: r.state },
            });
          }
        }
        return out;
      },
      async insert(t) {
        await db.insert(s.analysisTask).values(taskRow(t));
      },
      async insertMany(rows) {
        for (const chunk of chunks(rows.map(taskRow), INSERT_CHUNK)) {
          await db.insert(s.analysisTask).values(chunk);
        }
      },
      async setState(projectId, id, state, lastError) {
        await db
          .update(s.analysisTask)
          .set({
            state,
            updatedAt: sql`now()`,
            ...(lastError === undefined ? {} : { lastError }),
            // A cancelled claim judges nothing any more.
            ...(state === 'cancelled'
              ? { assignment: null, placementClaim: null, shownAnswers: null, wholeAnswers: null }
              : {}),
          })
          .where(and(eq(s.analysisTask.projectId, projectId), eq(s.analysisTask.id, id)));
      },
      async projectOf(id) {
        const rows = await db
          .select({ projectId: s.analysisTask.projectId })
          .from(s.analysisTask)
          .where(eq(s.analysisTask.id, id));
        return (rows[0]?.projectId as ProjectId | undefined) ?? null;
      },
      async findInProject(projectId, id, options = {}) {
        if (options.forUpdate) {
          await db
            .select({ id: s.analysisTask.id })
            .from(s.analysisTask)
            .where(and(eq(s.analysisTask.projectId, projectId), eq(s.analysisTask.id, id)))
            .for('update');
        }
        const rows = await taskDetails(
          and(eq(s.analysisTask.projectId, projectId), eq(s.analysisTask.id, id)),
        );
        return rows[0] ?? null;
      },
      async list(projectId, filter, page) {
        return taskDetails(
          and(
            eq(s.analysisTask.projectId, projectId),
            filter.state === undefined ? undefined : eq(s.analysisTask.state, filter.state),
            filter.kind === undefined ? undefined : eq(s.analysisTask.kind, filter.kind),
            filter.modelKey === undefined ? undefined : eq(s.model.key, filter.modelKey),
            page.beforeSeq === undefined ? undefined : lt(s.analysisTask.seq, page.beforeSeq),
          ),
          { order: 'seq-desc', limit: page.limit },
        );
      },
      async latestDoneByModelHash(projectId) {
        const t = s.analysisTask;
        const rows = await db
          .selectDistinctOn([t.modelId, t.factsHash], {
            id: t.id,
            modelKey: s.model.key,
            factsHash: t.factsHash,
            seq: t.seq,
          })
          .from(t)
          .innerJoin(s.model, and(eq(s.model.projectId, t.projectId), eq(s.model.id, t.modelId)))
          .where(
            and(
              eq(t.projectId, projectId),
              eq(t.kind, 'relations'),
              eq(t.state, 'done'),
              isNull(s.model.deletedSeq),
            ),
          )
          .orderBy(t.modelId, t.factsHash, desc(t.seq));
        return rows
          .flatMap((r): DoneModelTask[] =>
            r.factsHash === null
              ? []
              : [
                  {
                    id: r.id as AnalysisTaskId,
                    modelKey: r.modelKey,
                    factsHash: r.factsHash,
                    seq: r.seq,
                  },
                ],
          )
          .sort((a, b) => b.seq - a.seq);
      },
      async doneOnChainRevision(projectId, valueChainId, valueChainRevisionId) {
        const t = s.analysisTask;
        const rows = await db
          .select({
            id: t.id,
            valueChainKey: s.valueChain.key,
            seq: t.seq,
            claim: t.placementClaim,
          })
          .from(t)
          .innerJoin(
            s.valueChain,
            and(eq(s.valueChain.projectId, t.projectId), eq(s.valueChain.id, t.valueChainId)),
          )
          .where(
            and(
              eq(t.projectId, projectId),
              eq(t.valueChainId, valueChainId),
              eq(t.valueChainRevisionId, valueChainRevisionId),
              eq(t.kind, 'placement'),
              eq(t.state, 'done'),
            ),
          )
          .orderBy(desc(t.seq));
        return rows.map((r): DoneChainTask => ({
          id: r.id as AnalysisTaskId,
          valueChainKey: r.valueChainKey,
          seq: r.seq,
          processes: r.claim ? r.claim.processes.map((p) => p.process) : null,
        }));
      },
      async hasExpired(projectIds, now, maxAttempts) {
        if (projectIds.length === 0) return false;
        const rows = await db
          .select({ id: s.analysisTask.id })
          .from(s.analysisTask)
          .where(
            and(
              inArray(s.analysisTask.projectId, [...projectIds]),
              eq(s.analysisTask.state, 'claimed'),
              lt(s.analysisTask.leaseUntil, now),
              gte(s.analysisTask.attempts, maxAttempts),
            ),
          )
          .limit(1);
        return rows.length > 0;
      },
      async failExpired(projectIds, now, maxAttempts, reason) {
        if (projectIds.length === 0) return [];
        const rows = await db
          .update(s.analysisTask)
          // The assignment stays: a late submit of the holder reports `uncovered` from it
          // (claims read only queued and claimed tasks).
          .set({ state: 'failed', lastError: reason, updatedAt: sql`now()` })
          .where(
            and(
              inArray(s.analysisTask.projectId, [...projectIds]),
              eq(s.analysisTask.state, 'claimed'),
              lt(s.analysisTask.leaseUntil, now),
              gte(s.analysisTask.attempts, maxAttempts),
            ),
          )
          .returning({ id: s.analysisTask.id });
        if (rows.length === 0) return [];
        return taskDetails(
          inArray(
            s.analysisTask.id,
            rows.map((r) => r.id),
          ),
        );
      },
      async upcoming(q) {
        if (q.projectIds.length === 0 || q.limit < 1) return [];
        const t = s.analysisTask;
        const rows = await db
          .select({ projectId: t.projectId, kind: t.kind })
          .from(t)
          .where(claimableWhere(q))
          .orderBy(asc(t.createdAt), asc(t.seq))
          .limit(q.limit);
        return rows.map((r) => ({ projectId: r.projectId as ProjectId, kind: r.kind }));
      },
      async claim(q) {
        if (q.projectIds.length === 0 || q.limit < 1) return [];
        const t = s.analysisTask;
        const claimable = db
          .select({ id: t.id })
          .from(t)
          .where(claimableWhere(q))
          .orderBy(asc(t.createdAt), asc(t.seq))
          .limit(q.limit)
          .for('update', { skipLocked: true });
        const rows = await db
          .update(t)
          .set({
            state: 'claimed',
            claimedBy: q.principalId,
            leaseUntil: q.leaseUntil,
            leaseTokenHash: null,
            attempts: sql`${t.attempts} + 1`,
            // The claim renders its input and assignment next; it sees every loss so far.
            assignment: null,
            placementClaim: null,
            shownAnswers: null,
            wholeAnswers: null,
            requeueAfter: false,
            updatedAt: sql`now()`,
          })
          .where(inArray(t.id, claimable))
          .returning({ id: t.id });
        if (rows.length === 0) return [];
        return taskDetails(
          inArray(
            t.id,
            rows.map((r) => r.id),
          ),
          { order: 'created' },
        );
      },
      async setLeaseHash(projectId, id, hash) {
        await db
          .update(s.analysisTask)
          .set({ leaseTokenHash: hash })
          .where(and(eq(s.analysisTask.projectId, projectId), eq(s.analysisTask.id, id)));
      },
      async setClaimedSeq(projectId, id, seq) {
        await db
          .update(s.analysisTask)
          .set({ claimedSeq: seq })
          .where(and(eq(s.analysisTask.projectId, projectId), eq(s.analysisTask.id, id)));
      },
      async setAssignment(projectId, id, pairs) {
        await db
          .update(s.analysisTask)
          .set({ assignment: [...pairs] })
          .where(and(eq(s.analysisTask.projectId, projectId), eq(s.analysisTask.id, id)));
      },
      async setPlacementClaim(projectId, id, claim, valueChainRevisionId) {
        await db
          .update(s.analysisTask)
          .set({ placementClaim: claim, valueChainRevisionId })
          .where(and(eq(s.analysisTask.projectId, projectId), eq(s.analysisTask.id, id)));
      },
      async setShownAnswers(projectId, id, answers, whole) {
        const none = answers.length === 0;
        await db
          .update(s.analysisTask)
          .set({
            shownAnswers: none ? null : [...answers],
            wholeAnswers: none ? null : [...whole],
          })
          .where(and(eq(s.analysisTask.projectId, projectId), eq(s.analysisTask.id, id)));
      },
      async setRequeueAfter(projectId, ...ids) {
        for (const chunk of chunks(ids, INSERT_CHUNK)) {
          await db
            .update(s.analysisTask)
            .set({ requeueAfter: true })
            .where(and(eq(s.analysisTask.projectId, projectId), inArray(s.analysisTask.id, chunk)));
        }
      },
      async release(projectId, id, reason) {
        await db
          .update(s.analysisTask)
          .set({
            state: 'queued',
            leaseTokenHash: null,
            leaseUntil: null,
            attempts: sql`greatest(${s.analysisTask.attempts} - 1, 0)`,
            lastError: reason,
            assignment: null,
            placementClaim: null,
            shownAnswers: null,
            wholeAnswers: null,
            // The claim cleared it and its result never came: what set it still needs a run.
            requeueAfter: true,
            updatedAt: sql`now()`,
          })
          .where(and(eq(s.analysisTask.projectId, projectId), eq(s.analysisTask.id, id)));
      },
      async countClaimableFor(q) {
        const out = new Map<ProjectId, number>();
        if (q.projectIds.length === 0 || q.kinds.length === 0) return out;
        const t = s.analysisTask;
        const rows = await db
          .select({ projectId: t.projectId, n: count() })
          .from(t)
          .where(claimableWhere(q))
          .groupBy(t.projectId);
        for (const r of rows) out.set(r.projectId as ProjectId, r.n);
        return out;
      },
      async countClaimable(projectIds, now, maxAttempts, kinds) {
        const out = new Map<ProjectId, number>();
        if (projectIds.length === 0 || kinds.length === 0) return out;
        const t = s.analysisTask;
        const rows = await db
          .select({ projectId: t.projectId, n: count() })
          .from(t)
          .where(
            and(
              inArray(t.projectId, [...projectIds]),
              inArray(t.kind, [...kinds]),
              or(
                eq(t.state, 'queued'),
                and(eq(t.state, 'claimed'), lt(t.leaseUntil, now), lt(t.attempts, maxAttempts)),
              ),
            ),
          )
          .groupBy(t.projectId);
        for (const r of rows) out.set(r.projectId as ProjectId, r.n);
        return out;
      },
    },

    submissions: {
      async insert(r) {
        await db.insert(s.analysisSubmission).values(r);
      },
      async findByTask(projectId, taskId) {
        const [found] = await storedSubmissions(projectId, [taskId]);
        return found ?? null;
      },
      findByTasks: storedSubmissions,
      async origins(projectId) {
        const nl = s.noLink;
        const a = s.relationAssertion;
        const later = alias(a, 'later_stance');
        const shown = s.analysisTask.shownAnswers;
        const liveNoLinks = db
          .selectDistinct({ id: nl.submissionId })
          .from(nl)
          .leftJoin(s.noLinkWithdrawal, eq(s.noLinkWithdrawal.noLinkId, nl.id))
          .where(and(eq(nl.projectId, projectId), isNull(s.noLinkWithdrawal.noLinkId)));
        // As `currentStances` reads them: those their principal followed by no other stance. A note
        // is none, and a marked withdrawal ends a rule's acceptance only.
        const liveProposals = db
          .selectDistinct({ id: a.submissionId })
          .from(a)
          .where(
            and(
              eq(a.projectId, projectId),
              eq(a.kind, 'proposal'),
              isNotNull(a.submissionId),
              notExists(
                db
                  .select({ id: later.id })
                  .from(later)
                  .where(
                    and(
                      eq(later.projectId, a.projectId),
                      eq(later.relationId, a.relationId),
                      eq(later.principalId, a.principalId),
                      gt(later.seq, a.seq),
                      ne(later.kind, 'note'),
                      or(ne(later.kind, 'withdrawal'), isNull(later.autoAcceptRuleId)),
                    ),
                  ),
              ),
            ),
          );
        const rows = await db
          .select({
            id: s.analysisSubmission.id,
            key: s.model.key,
            claimedSeq: s.analysisTask.claimedSeq,
            // Every claim stores its whole list again: only those a live judgement rests on are
            // sent. A project without answers does not look for them.
            shownAnswers: sql<string[] | null>`case
              when ${shown} is null then null
              when ${inArray(s.analysisSubmission.id, liveNoLinks)}
                or ${inArray(s.analysisSubmission.id, liveProposals)} then ${shown}
            end`,
          })
          .from(s.analysisSubmission)
          .innerJoin(
            s.analysisTask,
            and(
              eq(s.analysisTask.projectId, s.analysisSubmission.projectId),
              eq(s.analysisTask.id, s.analysisSubmission.taskId),
            ),
          )
          .innerJoin(
            s.model,
            and(
              eq(s.model.projectId, s.analysisTask.projectId),
              eq(s.model.id, s.analysisTask.modelId),
            ),
          )
          .where(
            and(
              eq(s.analysisSubmission.projectId, projectId),
              eq(s.analysisTask.subjectKind, 'model'),
            ),
          );
        return new Map(
          rows.map(({ id, key, claimedSeq, shownAnswers }) => [
            id as SubmissionId,
            { modelKey: key, claimedSeq, shownAnswers },
          ]),
        );
      },
      async claimViews(projectId, ids) {
        if (ids.length === 0) return new Map();
        const sub = s.analysisSubmission;
        const task = s.analysisTask;
        // A task has one of the two, by its kind.
        const ofClaim = (own: AnyPgColumn, path: string) =>
          sql<
            string[] | null
          >`coalesce(${own}, jsonb_path_query_array(${task.placementClaim}, ${path}::jsonpath))`;
        const rows = await db
          .select({
            id: sub.id,
            claimedSeq: task.claimedSeq,
            shownAnswers: ofClaim(task.shownAnswers, '$.processes[*].answers[*]'),
            wholeAnswers: ofClaim(task.wholeAnswers, '$.processes[*].wholeAnswers[*]'),
          })
          .from(sub)
          .innerJoin(task, and(eq(task.projectId, sub.projectId), eq(task.id, sub.taskId)))
          .where(and(eq(sub.projectId, projectId), inArray(sub.id, [...ids])));
        return new Map(rows.map(({ id, ...view }) => [id as SubmissionId, view]));
      },
      async currentAnalyses(projectId, procedure) {
        const sub = s.analysisSubmission;
        // The gaps of a submission that stored one; the others only tell what their claim showed.
        const stored = sql`coalesce(${sub.result}->'gaps'->'counts'->>'stored', '0') <> '0'`;
        const rows = await db
          .select({
            modelKey: s.model.key,
            principalId: sub.principalId,
            handle: s.principal.handle,
            revokedAt: s.agentToken.revokedAt,
            seq: sub.seq,
            claimedSeq: s.analysisTask.claimedSeq,
            shownAnswers: s.analysisTask.shownAnswers,
            items: sql<unknown>`case when ${stored} then ${sub.payload}->'gaps' end`,
            outcomes: sql<SubmissionGaps | null>`case when ${stored} then ${sub.result}->'gaps' end`,
          })
          .from(sub)
          .innerJoin(
            s.analysisTask,
            and(eq(s.analysisTask.projectId, sub.projectId), eq(s.analysisTask.id, sub.taskId)),
          )
          .innerJoin(
            s.model,
            and(
              eq(s.model.projectId, s.analysisTask.projectId),
              eq(s.model.id, s.analysisTask.modelId),
              isNull(s.model.deletedSeq),
            ),
          )
          .innerJoin(
            s.modelRevision,
            and(
              eq(s.modelRevision.projectId, s.model.projectId),
              eq(s.modelRevision.id, s.model.headRevisionId),
              eq(s.modelRevision.factsHash, s.analysisTask.factsHash),
            ),
          )
          .innerJoin(s.principal, eq(s.principal.id, sub.principalId))
          .leftJoin(s.agentToken, eq(s.agentToken.principalId, sub.principalId))
          .where(
            and(
              eq(sub.projectId, projectId),
              sql`${sub.declared}->'procedure'->>'id' = ${procedure.id}`,
              sql`${sub.declared}->'procedure'->>'version' = ${procedure.version}`,
            ),
          )
          .orderBy(asc(sub.seq));
        return rows.map((r) => ({
          modelKey: r.modelKey,
          principalId: r.principalId as PrincipalId,
          handle: r.handle,
          revoked: r.revokedAt !== null,
          seq: r.seq,
          claimedSeq: r.claimedSeq,
          shownAnswers: r.shownAnswers,
          items: r.items,
          outcomes: r.outcomes,
        }));
      },
    },

    noLinks: {
      async insertMany(rows) {
        for (const chunk of chunks(rows, INSERT_CHUNK)) await db.insert(s.noLink).values(chunk);
      },
      async listLive(projectId, filter, procedure) {
        const nl = s.noLink;
        const froms = filter.pairs ? [...new Set(filter.pairs.map((p) => p.from))] : undefined;
        if (froms?.length === 0) return [];
        const rows = await db
          .select({
            nl,
            handle: s.principal.handle,
            origin: noLinkOrigin.key,
            // Both bases are the heads; current: under the procedure asked for, too.
            factsCurrent: sql<boolean>`coalesce(
              ${noLinkFromHead.factsHash} = ${nl.fromHash}
              and ${noLinkToHead.factsHash} = ${nl.toHash}, false)`,
            current: sql<boolean>`coalesce(
              ${noLinkFromHead.factsHash} = ${nl.fromHash}
              and ${noLinkToHead.factsHash} = ${nl.toHash}
              and ${nl.declared}->'procedure'->>'id' = ${procedure.id}
              and ${nl.declared}->'procedure'->>'version' = ${procedure.version}, false)`,
          })
          .from(nl)
          .innerJoin(s.principal, eq(s.principal.id, nl.principalId))
          .innerJoin(
            noLinkOrigin,
            and(eq(noLinkOrigin.projectId, nl.projectId), eq(noLinkOrigin.id, nl.modelId)),
          )
          .leftJoin(
            noLinkFrom,
            and(
              eq(noLinkFrom.projectId, nl.projectId),
              eq(noLinkFrom.key, nl.fromModel),
              isNull(noLinkFrom.deletedSeq),
            ),
          )
          .leftJoin(
            noLinkFromHead,
            and(
              eq(noLinkFromHead.projectId, noLinkFrom.projectId),
              eq(noLinkFromHead.id, noLinkFrom.headRevisionId),
            ),
          )
          .leftJoin(
            noLinkTo,
            and(
              eq(noLinkTo.projectId, nl.projectId),
              eq(noLinkTo.key, nl.toModel),
              isNull(noLinkTo.deletedSeq),
            ),
          )
          .leftJoin(
            noLinkToHead,
            and(
              eq(noLinkToHead.projectId, noLinkTo.projectId),
              eq(noLinkToHead.id, noLinkTo.headRevisionId),
            ),
          )
          .leftJoin(s.noLinkWithdrawal, eq(s.noLinkWithdrawal.noLinkId, nl.id))
          .where(
            and(
              eq(nl.projectId, projectId),
              isNull(s.noLinkWithdrawal.noLinkId),
              filter.touchingModelKey === undefined
                ? undefined
                : or(
                    eq(nl.fromModel, filter.touchingModelKey),
                    eq(nl.toModel, filter.touchingModelKey),
                  ),
              filter.touchingModelKeys === undefined
                ? undefined
                : filter.touchingModelKeys.length === 0
                  ? sql`false`
                  : or(
                      inArray(nl.fromModel, [...filter.touchingModelKeys]),
                      inArray(nl.toModel, [...filter.touchingModelKeys]),
                    ),
              filter.principalId === undefined ? undefined : eq(nl.principalId, filter.principalId),
              froms === undefined ? undefined : inArray(nl.fromRef, froms),
            ),
          )
          .orderBy(asc(nl.seq), asc(nl.id));
        const wanted = filter.pairs
          ? new Set(filter.pairs.map((p) => `${p.type}\u0000${p.from}\u0000${p.to}`))
          : undefined;
        return rows
          .filter(
            (r) => !wanted || wanted.has(`${r.nl.type}\u0000${r.nl.fromRef}\u0000${r.nl.toRef}`),
          )
          .map((r): StoredNoLink => ({
            id: r.nl.id as NoLinkId,
            projectId: r.nl.projectId as ProjectId,
            type: r.nl.type,
            fromRef: r.nl.fromRef as Ref,
            toRef: r.nl.toRef as Ref,
            fromModel: r.nl.fromModel,
            toModel: r.nl.toModel,
            fromHash: r.nl.fromHash,
            toHash: r.nl.toHash,
            reason: r.nl.reason,
            sourceKind: r.nl.sourceKind,
            principalId: r.nl.principalId as PrincipalId,
            clientId: r.nl.clientId,
            declared: r.nl.declared,
            submissionId: r.nl.submissionId as SubmissionId,
            modelId: r.nl.modelId as ModelId,
            seq: r.nl.seq,
            handle: r.handle,
            origin: r.origin,
            factsCurrent: r.factsCurrent,
            current: r.current,
            createdAt: r.nl.createdAt,
          }));
      },
      async listHistory(projectId) {
        const rows = await db
          .select({
            type: s.noLink.type,
            fromRef: s.noLink.fromRef,
            toRef: s.noLink.toRef,
            principalId: s.noLink.principalId,
            seq: s.noLink.seq,
            withdrawnSeq: s.noLinkWithdrawal.seq,
          })
          .from(s.noLink)
          .leftJoin(s.noLinkWithdrawal, eq(s.noLinkWithdrawal.noLinkId, s.noLink.id))
          .where(eq(s.noLink.projectId, projectId))
          .orderBy(asc(s.noLink.seq), asc(s.noLink.id));
        return rows.map((r) => ({
          type: r.type,
          fromRef: r.fromRef as Ref,
          toRef: r.toRef as Ref,
          principalId: r.principalId as PrincipalId,
          seq: r.seq,
          withdrawnSeq: r.withdrawnSeq,
        }));
      },
      async withdraw(projectId, ids, by) {
        for (const chunk of chunks(ids, INSERT_CHUNK)) {
          await db.insert(s.noLinkWithdrawal).values(
            chunk.map((id) => ({
              noLinkId: id,
              projectId,
              seq: by.seq,
              principalId: by.principalId,
              reason: by.reason,
            })),
          );
        }
      },
    },

    valueChains: {
      async findByKey(projectId, key) {
        const rows = await db
          .select()
          .from(s.valueChain)
          .where(and(eq(s.valueChain.projectId, projectId), eq(s.valueChain.key, key)));
        return rows[0] ? toValueChain(rows[0]) : null;
      },
      async findInProject(projectId, id) {
        const rows = await db
          .select()
          .from(s.valueChain)
          .where(
            and(
              eq(s.valueChain.projectId, projectId),
              eq(s.valueChain.id, id),
              isNull(s.valueChain.deletedSeq),
            ),
          );
        return rows[0] ? toValueChain(rows[0]) : null;
      },
      async list(projectId) {
        const rows = await db
          .select()
          .from(s.valueChain)
          .where(and(eq(s.valueChain.projectId, projectId), isNull(s.valueChain.deletedSeq)));
        return rows.map(toValueChain).sort((a, b) => byCodePoint(a.key, b.key));
      },
      async insert(c) {
        const rows = await db.insert(s.valueChain).values(c).returning();
        if (!rows[0]) throw new Error(`value chain ${c.id} not inserted`);
        return toValueChain(rows[0]);
      },
      async update(projectId, id, patch) {
        const rows = await db
          .update(s.valueChain)
          .set({ ...patch, updatedAt: sql`now()` })
          .where(and(eq(s.valueChain.projectId, projectId), eq(s.valueChain.id, id)))
          .returning();
        if (!rows[0]) throw new Error(`value chain ${id} not found`);
        return toValueChain(rows[0]);
      },
      async pipeline(projectId, id) {
        const v = s.valueChainPipeline;
        const rows = await db
          .select()
          .from(v)
          .where(and(eq(v.projectId, projectId), eq(v.valueChainId, id)));
        const r = rows[0];
        if (!r) return null;
        return {
          taskId: r.taskId as AnalysisTaskId | null,
          taskState: r.taskState,
          reviewItems: r.reviewItems,
          heldItems: r.heldItems,
          stage: r.stage as ModelStage,
        } satisfies ValueChainPipelineRecord;
      },
      async listWithoutPlacementTask() {
        const t = s.analysisTask;
        const rows = await db
          .select()
          .from(s.valueChain)
          .where(
            and(
              isNull(s.valueChain.deletedSeq),
              isNotNull(s.valueChain.headRevisionId),
              notExists(
                db
                  .select({ id: t.id })
                  .from(t)
                  .where(
                    and(
                      eq(t.projectId, s.valueChain.projectId),
                      eq(t.valueChainId, s.valueChain.id),
                      eq(t.kind, 'placement'),
                    ),
                  ),
              ),
            ),
          );
        return rows
          .map(toValueChain)
          .sort((a, b) => byCodePoint(a.projectId, b.projectId) || byCodePoint(a.key, b.key));
      },
    },

    valueChainRevisions: {
      async insert(r) {
        await db.insert(s.valueChainRevision).values(r);
      },
      async findInProject(projectId, valueChainId, id) {
        const rows = await db
          .select(chainRevisionColumns)
          .from(s.valueChainRevision)
          .where(
            and(
              eq(s.valueChainRevision.projectId, projectId),
              eq(s.valueChainRevision.valueChainId, valueChainId),
              eq(s.valueChainRevision.id, id),
            ),
          );
        return rows[0] ? toChainRevision(rows[0]) : null;
      },
      async findByRev(projectId, valueChainId, rev) {
        const rows = await db
          .select({ ...chainRevisionColumns, handle: s.principal.handle })
          .from(s.valueChainRevision)
          .innerJoin(s.principal, eq(s.principal.id, s.valueChainRevision.principalId))
          .where(
            and(
              eq(s.valueChainRevision.projectId, projectId),
              eq(s.valueChainRevision.valueChainId, valueChainId),
              eq(s.valueChainRevision.rev, rev),
            ),
          );
        return rows[0] ? { ...toChainRevision(rows[0]), handle: rows[0].handle } : null;
      },
      async listForChain(projectId, valueChainId, page) {
        const rows = await db
          .select({ ...chainRevisionColumns, handle: s.principal.handle })
          .from(s.valueChainRevision)
          .innerJoin(s.principal, eq(s.principal.id, s.valueChainRevision.principalId))
          .where(
            and(
              eq(s.valueChainRevision.projectId, projectId),
              eq(s.valueChainRevision.valueChainId, valueChainId),
              page.beforeRev === undefined
                ? undefined
                : lt(s.valueChainRevision.rev, page.beforeRev),
            ),
          )
          .orderBy(desc(s.valueChainRevision.rev))
          .limit(page.limit);
        return rows.map((r) => ({ ...toChainRevision(r), handle: r.handle }));
      },
      async content(projectId, valueChainId, id) {
        const rows = await db
          .select({ content: s.valueChainRevision.content })
          .from(s.valueChainRevision)
          .where(
            and(
              eq(s.valueChainRevision.projectId, projectId),
              eq(s.valueChainRevision.valueChainId, valueChainId),
              eq(s.valueChainRevision.id, id),
            ),
          );
        return rows[0]?.content ?? null;
      },
      async maxRev(projectId, valueChainId) {
        const rows = await db
          .select({ rev: max(s.valueChainRevision.rev) })
          .from(s.valueChainRevision)
          .where(
            and(
              eq(s.valueChainRevision.projectId, projectId),
              eq(s.valueChainRevision.valueChainId, valueChainId),
            ),
          );
        return rows[0]?.rev ?? 0;
      },
    },

    valueChainSteps: {
      async list(projectId, valueChainId) {
        const rows = await db
          .select()
          .from(s.valueChainStep)
          .where(
            and(
              eq(s.valueChainStep.projectId, projectId),
              eq(s.valueChainStep.valueChainId, valueChainId),
            ),
          );
        return rows
          .map(toStep)
          .sort((a, b) => byCodePoint(a.elementId, b.elementId) || a.generation - b.generation);
      },
      async insertMany(rows) {
        for (const chunk of chunks(rows, INSERT_CHUNK)) {
          await db.insert(s.valueChainStep).values(chunk);
        }
      },
      async tombstone(projectId, valueChainId, keys, by) {
        let n = 0;
        for (const chunk of chunks(keys, INSERT_CHUNK)) {
          const rows = await db
            .update(s.valueChainStep)
            .set({ deletedRev: by.rev, deletedSeq: by.seq })
            .where(
              and(
                eq(s.valueChainStep.projectId, projectId),
                eq(s.valueChainStep.valueChainId, valueChainId),
                isNull(s.valueChainStep.deletedSeq),
                sql`(${s.valueChainStep.elementId}, ${s.valueChainStep.generation}) in (${sql.join(
                  chunk.map((k) => sql`(${k.elementId}::text, ${k.generation}::integer)`),
                  sql`, `,
                )})`,
              ),
            )
            .returning({ elementId: s.valueChainStep.elementId });
          n += rows.length;
        }
        return n;
      },
    },

    placements: {
      async forChain(projectId, valueChainId) {
        const rows = await db
          .select()
          .from(s.placement)
          .where(
            and(eq(s.placement.projectId, projectId), eq(s.placement.valueChainId, valueChainId)),
          );
        return rows.map(toPlacement);
      },
      async findInProject(projectId, id) {
        const rows = await db
          .select()
          .from(s.placement)
          .where(and(eq(s.placement.projectId, projectId), eq(s.placement.id, id)));
        return rows[0] ? toPlacement(rows[0]) : null;
      },
      async findByNaturalKey(projectId, valueChainId, elementId, generation, processRef) {
        const rows = await db
          .select()
          .from(s.placement)
          .where(
            and(
              eq(s.placement.projectId, projectId),
              eq(s.placement.valueChainId, valueChainId),
              eq(s.placement.elementId, elementId),
              eq(s.placement.generation, generation),
              eq(s.placement.processRef, processRef),
            ),
          );
        return rows[0] ? toPlacement(rows[0]) : null;
      },
      async insert(p) {
        const rows = await db.insert(s.placement).values(p).returning();
        if (!rows[0]) throw new Error(`placement ${p.id} not inserted`);
        return toPlacement(rows[0]);
      },
      async insertMany(rows) {
        for (const chunk of chunks(rows, INSERT_CHUNK)) await db.insert(s.placement).values(chunk);
      },
      async updateMany(projectId, patches) {
        await updateManyById(
          db,
          s.placement,
          'placements',
          PLACEMENT_PATCH_COLUMNS,
          projectId,
          patches,
        );
      },
      async update(projectId, id, patch) {
        const rows = await db
          .update(s.placement)
          .set({ ...patch, version: sql`${s.placement.version} + 1`, updatedAt: sql`now()` })
          .where(and(eq(s.placement.projectId, projectId), eq(s.placement.id, id)))
          .returning();
        if (!rows[0]) throw new Error(`placement ${id} not found`);
        return toPlacement(rows[0]);
      },
      async list(projectId, filter, page) {
        const statusFilter =
          filter.status !== undefined
            ? eq(s.placement.status, filter.status)
            : filter.includeObsolete
              ? undefined
              : sql`${s.placement.status} <> 'obsolete'`;
        const after = page.after;
        const rows = await db
          .select()
          .from(s.placement)
          .where(
            and(
              eq(s.placement.projectId, projectId),
              eq(s.placement.valueChainId, filter.valueChainId),
              statusFilter,
              filter.elementId === undefined
                ? undefined
                : eq(s.placement.elementId, filter.elementId),
              filter.processRef === undefined
                ? undefined
                : eq(s.placement.processRef, filter.processRef),
              filter.touchingModelKey === undefined
                ? undefined
                : eq(s.placement.processModel, filter.touchingModelKey),
              filter.tier === undefined ? undefined : eq(s.placement.tier, filter.tier),
              filter.endpointState === undefined
                ? undefined
                : eq(s.placement.endpointState, filter.endpointState),
              after === undefined
                ? undefined
                : sql`(${s.placement.elementId} collate "C", ${s.placement.generation}, ${s.placement.processRef} collate "C") > (${after[0]} collate "C", ${after[1]}::integer, ${after[2]} collate "C")`,
            ),
          )
          .orderBy(
            sql`${s.placement.elementId} collate "C"`,
            asc(s.placement.generation),
            sql`${s.placement.processRef} collate "C"`,
          )
          .limit(page.limit);
        return rows.map(toPlacement);
      },
    },

    placementAssertions: {
      async insert(a) {
        await db.insert(s.placementAssertion).values(a);
      },
      async insertMany(rows) {
        for (const chunk of chunks(rows, INSERT_CHUNK)) {
          await db.insert(s.placementAssertion).values(chunk);
        }
      },
      async listForChain(projectId, valueChainId) {
        const rows = await db
          .select({ a: s.placementAssertion, handle: s.principal.handle })
          .from(s.placementAssertion)
          .innerJoin(
            s.placement,
            and(
              eq(s.placement.projectId, s.placementAssertion.projectId),
              eq(s.placement.id, s.placementAssertion.placementId),
            ),
          )
          .innerJoin(s.principal, eq(s.principal.id, s.placementAssertion.principalId))
          .where(
            and(
              eq(s.placementAssertion.projectId, projectId),
              eq(s.placement.valueChainId, valueChainId),
            ),
          )
          .orderBy(asc(s.placementAssertion.seq));
        return rows.map((r) => toPlacementAssertion(r.a, r.handle));
      },
      async listForPlacements(projectId, ids) {
        if (ids.length === 0) return [];
        const rows = await db
          .select({ a: s.placementAssertion, handle: s.principal.handle })
          .from(s.placementAssertion)
          .innerJoin(s.principal, eq(s.principal.id, s.placementAssertion.principalId))
          .where(
            and(
              eq(s.placementAssertion.projectId, projectId),
              inArray(s.placementAssertion.placementId, [...ids]),
            ),
          )
          .orderBy(asc(s.placementAssertion.seq));
        return rows.map((r) => toPlacementAssertion(r.a, r.handle));
      },
    },

    placementInputs: {
      async forChain(projectId, valueChainId) {
        return placementInputRows(
          and(
            eq(s.placementInput.projectId, projectId),
            eq(s.placementInput.valueChainId, valueChainId),
          ),
        );
      },
      async upsertMany(rows) {
        for (const chunk of chunks(rows, INSERT_CHUNK)) {
          await db
            .insert(s.placementInput)
            .values(chunk.map((r) => ({ ...r })))
            .onConflictDoUpdate({
              target: [s.placementInput.valueChainId, s.placementInput.processRef],
              set: {
                inputHash: sql`excluded.input_hash`,
                taskId: sql`excluded.task_id`,
                principalId: sql`excluded.principal_id`,
                outcome: sql`excluded.outcome`,
                reason: sql`excluded.reason`,
                unsureKind: sql`excluded.unsure_kind`,
                suggestedStep: sql`excluded.suggested_step`,
                seq: sql`excluded.seq`,
                updatedAt: sql`now()`,
              },
            });
        }
      },
      async deleteProcesses(projectId, valueChainId, processRefs) {
        if (processRefs.length === 0) return 0;
        const rows = await db
          .delete(s.placementInput)
          .where(
            and(
              eq(s.placementInput.projectId, projectId),
              eq(s.placementInput.valueChainId, valueChainId),
              inArray(s.placementInput.processRef, [...processRefs]),
            ),
          )
          .returning({ processRef: s.placementInput.processRef });
        return rows.length;
      },
      async deleteByPrincipal(projectId, principalId) {
        const rows = await db
          .delete(s.placementInput)
          .where(
            and(
              eq(s.placementInput.projectId, projectId),
              eq(s.placementInput.principalId, principalId),
            ),
          )
          .returning();
        return rows
          .map(toPlacementInput)
          .sort(
            (a, b) =>
              byCodePoint(a.valueChainId, b.valueChainId) ||
              byCodePoint(a.processRef, b.processRef),
          );
      },
      async unsure(projectId, valueChainId) {
        return placementInputRows(
          and(
            eq(s.placementInput.projectId, projectId),
            eq(s.placementInput.valueChainId, valueChainId),
            eq(s.placementInput.outcome, 'unsure'),
          ),
        );
      },
    },

    findings: {
      async replace(projectId, findings) {
        await db.delete(s.finding).where(eq(s.finding.projectId, projectId));
        for (const chunk of chunks(
          findings.map((f, ord) => ({
            projectId,
            ord,
            kind: f.kind,
            refs: f.refs,
            detail: f.detail,
          })),
          INSERT_CHUNK,
        )) {
          await db.insert(s.finding).values(chunk);
        }
      },
      async list(projectId) {
        const rows = await db
          .select()
          .from(s.finding)
          .where(eq(s.finding.projectId, projectId))
          .orderBy(asc(s.finding.ord));
        return rows.map((r): Finding => ({
          kind: r.kind,
          refs: r.refs as Ref[],
          detail: r.detail,
        }));
      },
    },

    autoAcceptRules: {
      async insertRule(r) {
        await db.insert(s.autoAcceptRule).values(r);
      },
      async insertRevision(r) {
        await db.insert(s.autoAcceptRuleRevision).values(r);
      },
      async heads(projectId, filter = {}) {
        const heads = await ruleHeads(
          projectId,
          filter.kind === undefined ? undefined : eq(s.autoAcceptRuleRevision.kind, filter.kind),
        );
        return filter.enabledOnly ? heads.filter((h) => h.enabled) : heads;
      },
      async find(projectId, ruleId) {
        const [head] = await ruleHeads(projectId, eq(s.autoAcceptRuleRevision.ruleId, ruleId));
        if (!head) return null;
        const rows = await db
          .select({ rev: s.autoAcceptRuleRevision, handle: s.principal.handle })
          .from(s.autoAcceptRuleRevision)
          .innerJoin(s.principal, eq(s.principal.id, s.autoAcceptRuleRevision.principalId))
          .where(
            and(
              eq(s.autoAcceptRuleRevision.projectId, projectId),
              eq(s.autoAcceptRuleRevision.ruleId, ruleId),
            ),
          )
          .orderBy(asc(s.autoAcceptRuleRevision.revision));
        return { head, revisions: rows.map((r) => toRuleRevision(r.rev, r.handle)) };
      },
      async revisions(projectId, ruleIds) {
        if (ruleIds.length === 0) return [];
        const rows = await db
          .select({ rev: s.autoAcceptRuleRevision, handle: s.principal.handle })
          .from(s.autoAcceptRuleRevision)
          .innerJoin(s.principal, eq(s.principal.id, s.autoAcceptRuleRevision.principalId))
          .where(
            and(
              eq(s.autoAcceptRuleRevision.projectId, projectId),
              inArray(s.autoAcceptRuleRevision.ruleId, [...new Set(ruleIds)]),
            ),
          )
          .orderBy(asc(s.autoAcceptRuleRevision.ruleId), asc(s.autoAcceptRuleRevision.revision));
        return rows.map((r) => toRuleRevision(r.rev, r.handle));
      },
    },

    openQuestionAnswers: {
      async insert(row) {
        await db.insert(s.openQuestionAnswer).values(row);
      },
      async withdraw(row) {
        await db.insert(s.openQuestionAnswerWithdrawal).values(row);
      },
      async list(projectId) {
        const withdrawer = alias(s.principal, 'withdrawer');
        const rows = await db
          .select({
            answer: s.openQuestionAnswer,
            handle: s.principal.handle,
            relationNote: s.relationAssertion.rationale,
            placementNote: s.placementAssertion.rationale,
            withdrawal: s.openQuestionAnswerWithdrawal,
            withdrawnBy: withdrawer.handle,
          })
          .from(s.openQuestionAnswer)
          .innerJoin(s.principal, eq(s.principal.id, s.openQuestionAnswer.principalId))
          .leftJoin(
            s.openQuestionAnswerWithdrawal,
            and(
              eq(s.openQuestionAnswerWithdrawal.projectId, s.openQuestionAnswer.projectId),
              eq(s.openQuestionAnswerWithdrawal.answerId, s.openQuestionAnswer.id),
            ),
          )
          .leftJoin(withdrawer, eq(withdrawer.id, s.openQuestionAnswerWithdrawal.principalId))
          .leftJoin(
            s.relationAssertion,
            and(
              eq(s.relationAssertion.projectId, s.openQuestionAnswer.projectId),
              eq(s.relationAssertion.relationId, s.openQuestionAnswer.relationId),
              eq(s.relationAssertion.id, s.openQuestionAnswer.noteAssertionId),
            ),
          )
          .leftJoin(
            s.placementAssertion,
            and(
              eq(s.placementAssertion.projectId, s.openQuestionAnswer.projectId),
              eq(s.placementAssertion.placementId, s.openQuestionAnswer.placementId),
              eq(s.placementAssertion.id, s.openQuestionAnswer.noteAssertionId),
            ),
          )
          .where(eq(s.openQuestionAnswer.projectId, projectId))
          .orderBy(asc(s.openQuestionAnswer.seq), asc(s.openQuestionAnswer.id));
        return rows.map(({ answer: r, handle, relationNote, placementNote, ...w }) => {
          const stored: StoredOpenQuestionAnswer = {
            id: r.id as OpenQuestionAnswerId,
            projectId: r.projectId as ProjectId,
            questionId: r.questionId,
            subjectType: r.subjectType,
            subjectId: r.subjectId,
            questionKind: r.questionKind,
            questionText: r.questionText,
            subjectVersion: r.subjectVersion,
            kind: r.kind,
            text: r.text,
            noteAssertionId: r.noteAssertionId as StoredOpenQuestionAnswer['noteAssertionId'],
            principalId: r.principalId as PrincipalId,
            sourceKind: 'human',
            seq: r.seq,
            answerText: r.text ?? relationNote ?? placementNote ?? null,
            handle,
            createdAt: r.createdAt,
            withdrawal:
              w.withdrawal === null
                ? null
                : {
                    seq: w.withdrawal.seq,
                    principalId: w.withdrawal.principalId as PrincipalId,
                    handle: w.withdrawnBy ?? '',
                    createdAt: w.withdrawal.createdAt,
                  },
          };
          return stored;
        });
      },
    },

    amendments: {
      async insert(rows) {
        if (rows.length > 0) await db.insert(s.modelAmendment).values([...rows]);
      },
      async withdraw(rows) {
        if (rows.length > 0) await db.insert(s.modelAmendmentWithdrawal).values([...rows]);
      },
      async list(projectId, filter = {}) {
        const withdrawer = alias(s.principal, 'withdrawer');
        const rows = await db
          .select({
            amendment: s.modelAmendment,
            modelKey: s.model.key,
            modelDeletedSeq: s.model.deletedSeq,
            handle: s.principal.handle,
            withdrawal: s.modelAmendmentWithdrawal,
            withdrawnBy: withdrawer.handle,
          })
          .from(s.modelAmendment)
          .innerJoin(
            s.model,
            and(
              eq(s.model.projectId, s.modelAmendment.projectId),
              eq(s.model.id, s.modelAmendment.modelId),
            ),
          )
          .innerJoin(s.principal, eq(s.principal.id, s.modelAmendment.principalId))
          .leftJoin(
            s.modelAmendmentWithdrawal,
            and(
              eq(s.modelAmendmentWithdrawal.projectId, s.modelAmendment.projectId),
              eq(s.modelAmendmentWithdrawal.amendmentId, s.modelAmendment.id),
            ),
          )
          .leftJoin(withdrawer, eq(withdrawer.id, s.modelAmendmentWithdrawal.principalId))
          .where(
            and(
              eq(s.modelAmendment.projectId, projectId),
              filter.modelId === undefined
                ? undefined
                : eq(s.modelAmendment.modelId, filter.modelId),
            ),
          )
          .orderBy(asc(s.modelAmendment.seq), asc(s.modelAmendment.id));
        return rows.map(({ amendment: r, modelKey, modelDeletedSeq, handle, ...w }) => {
          const stored: StoredModelAmendment = {
            id: r.id as ModelAmendmentId,
            projectId: r.projectId as ProjectId,
            modelId: r.modelId as ModelId,
            elementId: r.elementId,
            viaElementId: r.viaElementId,
            op: r.op,
            before: r.before,
            after: r.after,
            baseRevisionId: r.baseRevisionId as RevisionId,
            supersedesId: r.supersedesId as ModelAmendmentId | null,
            principalId: r.principalId as PrincipalId,
            clientId: r.clientId,
            sourceKind: 'human',
            seq: r.seq,
            modelKey,
            modelDeletedSeq,
            handle,
            createdAt: r.createdAt,
            withdrawal:
              w.withdrawal === null
                ? null
                : {
                    reason: w.withdrawal.reason,
                    seq: w.withdrawal.seq,
                    principalId: w.withdrawal.principalId as PrincipalId,
                    handle: w.withdrawnBy ?? '',
                    createdAt: w.withdrawal.createdAt,
                  },
          };
          return stored;
        });
      },
    },

    trustReviews: {
      async insert(rows) {
        if (rows.length > 0) await db.insert(s.revisionTrustReview).values([...rows]);
      },
    },

    identities: {
      async insert(row) {
        await db.insert(s.modelIdentity).values(row);
      },
      async newest(projectId, modelIds) {
        if (modelIds.length === 0) return new Map();
        const rows = await db
          .selectDistinctOn([s.modelIdentity.modelId], {
            modelId: s.modelIdentity.modelId,
            system: s.modelIdentity.system,
            externalId: s.modelIdentity.externalId,
            externalPath: s.modelIdentity.externalPath,
            url: s.modelIdentity.url,
          })
          .from(s.modelIdentity)
          .where(
            and(
              eq(s.modelIdentity.projectId, projectId),
              inArray(s.modelIdentity.modelId, [...new Set(modelIds)]),
            ),
          )
          .orderBy(s.modelIdentity.modelId, desc(s.modelIdentity.seq));
        return new Map(
          rows.map((r): [ModelId, ModelIdentity] => [
            r.modelId as ModelId,
            {
              system: r.system,
              externalId: r.externalId,
              externalPath: r.externalPath,
              url: r.url,
            },
          ]),
        );
      },
    },

    startSteps: {
      async pending(step) {
        const p = s.pendingStartStep;
        const rows = await db
          .select({ projectId: p.projectId })
          .from(p)
          .where(eq(p.step, step))
          .orderBy(asc(p.projectId));
        return rows.map((r) => r.projectId as ProjectId);
      },
      async finish(projectId, step) {
        const p = s.pendingStartStep;
        const rows = await db
          .delete(p)
          .where(and(eq(p.projectId, projectId), eq(p.step, step)))
          .returning({ projectId: p.projectId });
        return rows.length > 0;
      },
    },

    events: {
      async append(projectId, event) {
        const rows = await db
          .update(s.project)
          .set({ lastSeq: sql`${s.project.lastSeq} + 1` })
          .where(eq(s.project.id, projectId))
          .returning({ seq: s.project.lastSeq });
        const seq = rows[0]?.seq;
        if (seq === undefined) throw new Error(`project ${projectId} not found`);
        await db.insert(s.event).values({ projectId, seq, ...event });
        return seq;
      },
      async appendMany(projectId, events) {
        if (events.length === 0) return [];
        const rows = await db
          .update(s.project)
          .set({ lastSeq: sql`${s.project.lastSeq} + ${events.length}` })
          .where(eq(s.project.id, projectId))
          .returning({ seq: s.project.lastSeq });
        const last = rows[0]?.seq;
        if (last === undefined) throw new Error(`project ${projectId} not found`);
        const seqs = events.map((_, i) => last - events.length + 1 + i);
        const stored = events.map((event, i) => ({ projectId, seq: seqs[i] as number, ...event }));
        for (const chunk of chunks(stored, INSERT_CHUNK)) await db.insert(s.event).values(chunk);
        return seqs;
      },
      async list(projectId, page) {
        const rows = await db
          .select()
          .from(s.event)
          .where(and(eq(s.event.projectId, projectId), gt(s.event.seq, page.afterSeq)))
          .orderBy(asc(s.event.seq))
          .limit(page.limit);
        return rows.map((r): EventRecord => ({
          ...r,
          projectId: r.projectId as ProjectId,
          principalId: r.principalId as PrincipalId,
        }));
      },
    },
  };
}

/** Creates the Drizzle-backed store. */
export function createStore(db: Db): Store {
  // owner decision 39: a transaction that asks for BPMN not read yet ends, it is read outside,
  // and the transaction runs again (`parse/outside.ts`); a read reads again where it changed
  return {
    read: (fn) =>
      runOutsideParses(
        (body: (tx: Conn) => ReturnType<typeof fn>) =>
          db.transaction(body, { isolationLevel: 'repeatable read', accessMode: 'read only' }),
        (tx) => fn(repos(tx)),
        'read',
      ),
    write: (fn) =>
      runOutsideParses(
        (body: (tx: Conn) => ReturnType<typeof fn>) => db.transaction(body),
        (tx) => fn(repos(tx)),
      ),
  };
}
