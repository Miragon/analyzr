/**
 * Ports of the domain: what use cases need from persistence and from the
 * deterministic libraries. `src/db/store.ts` implements {@link Store} with
 * Drizzle; `src/analysis.ts` binds {@link AnalysisPort} to `@analyzr/bpmn-facts`
 * and `@analyzr/relations`; tests inject doubles.
 *
 * Every repository method that reads project data takes the `projectId` and
 * filters by it ("findInProject"): an id from another project is simply not
 * found, and the use case answers 404.
 */
import type {
  AmendableDocument,
  Amendment as LibraryAmendment,
  AmendmentOutcome as LibraryAmendmentOutcome,
  NormalizedAmendmentValue,
} from '@analyzr/bpmn-facts';
import type {
  AgentScope,
  AgentTokenId,
  AmendmentOp,
  AmendmentWithdrawalReason,
  AnalysisTaskId,
  AssertionId,
  AssertionKind,
  AutoAcceptDerivedKind,
  AutoAcceptKind,
  AutoAcceptProposer,
  AutoAcceptRelationType,
  AutoAcceptRuleId,
  AutoAcceptTier,
  Candidate,
  DeclaredProcedure,
  DerivedRelation,
  EmptyBox,
  Engine,
  EndpointState,
  ExtractWarning,
  Fact,
  FactKind,
  Finding,
  MessageFlowInfo,
  ModelAmendmentId,
  ModelId,
  ModelIdentity,
  ModelSourceSummary,
  ModelTrustSummary,
  ModelStage,
  NoLinkId,
  OpenQuestionAnswerId,
  OpenQuestionAnswerKind,
  OpenQuestionKind,
  OpenQuestionSubjectType,
  PlacementAssertionId,
  PlacementId,
  PrincipalId,
  ProcessInfo,
  ProjectFacts,
  ProjectId,
  Ref,
  RelationId,
  RelationStatus,
  RelationType,
  RevisionId,
  RevisionSource,
  Role,
  SourceKind,
  AnalysisSubmissionResult,
  PlacementInputOutcome,
  SubmissionGaps,
  SubmissionId,
  Tier,
  TrustClass,
  TypedPair,
  UnsureKind,
  ValueChainId,
  ValueChainRevisionId,
  Verdict,
} from '@analyzr/contracts';
import type { NetworkTopology, PairAssessment, PairQuery } from '@analyzr/relations';

// ---------------------------------------------------------------- records

export interface ProjectRecord {
  id: ProjectId;
  key: string;
  name: string;
  lastSeq: number;
  createdAt: Date;
}

export type PrincipalKind = 'user' | 'service' | 'system';

export interface PrincipalRecord {
  id: PrincipalId;
  kind: PrincipalKind;
  iss: string;
  subject: string;
  handle: string;
}

export interface AgentTokenRecord {
  id: AgentTokenId;
  projectId: ProjectId;
  principalId: PrincipalId;
  name: string;
  prefix: string;
  scopes: AgentScope[];
  expiresAt: Date;
  revokedAt: Date | null;
  lastUsedAt: Date | null;
  createdBy: PrincipalId;
  createdAt: Date;
}

export interface ModelRecord {
  id: ModelId;
  projectId: ProjectId;
  key: string;
  name: string | null;
  headRevisionId: RevisionId | null;
  /** Set while the model is deleted. */
  deletedSeq: number | null;
  createdAt: Date;
  updatedAt: Date;
}

/** A live model with its head and pipeline state (view `model_pipeline`). */
export interface ModelView extends ModelRecord {
  headRevisionId: RevisionId;
  headRev: number;
  engine: Engine | null;
  stage: ModelStage;
  openItems: number;
  processes: ProcessInfo[];
  /** The head's declared provenance in short ({@link ModelSourceSummary}); for an amended head its upstream's. */
  source: ModelSourceSummary | null;
  /** The model's newest identity row (M6 S2b follow-up step 5); `null` without one. */
  identity: ModelIdentity | null;
  /** The trust class of the head's uploaded revision (M6 S2c); `null` stored before S2c. */
  trust: ModelTrustSummary | null;
}

/** A live model as the trust rule reads it ({@link RevisionRepo.headTrustRows}). */
export interface HeadTrustRow {
  key: string;
  modelId: ModelId;
  /** The model's name (`bpmn:definitions` name or first process name). */
  name: string | null;
  /** The head revision's source. */
  head: RevisionSource;
  /** For an amended head, its uploaded revision's source (`source.upstream`); `null` otherwise. */
  upstream: RevisionSource | null;
  /** The uploaded revision: the head, or for an amended head `source.upstream`. */
  revisionId: RevisionId;
  /** Its revision number. */
  rev: number;
  /** Engine of the uploaded revision (the head's own, or `upstream`'s). */
  engine: Engine | null;
  /** Kind of the principal that stored the uploaded revision. */
  uploaderPrincipalKind: PrincipalKind;
  /**
   * The owner's review of the uploaded revision (M6 S2c-4,
   * `revision_trust_review`), read where it carries no `source.trust`;
   * `null` when none is recorded.
   */
  review: TrustClass | null;
}

/** A revision of the project as a review of one stored before the trust rule checks it (M6 S2c-4). */
export interface RevisionTrustState {
  id: RevisionId;
  modelId: ModelId;
  source: RevisionSource;
  engine: Engine | null;
  /** Kind of the principal that stored it. */
  uploaderPrincipalKind: PrincipalKind;
  /** Its review (`revision_trust_review`), if any. */
  review: TrustClass | null;
}

/**
 * The owner's review of an uploaded revision stored before the trust rule
 * (`revision_trust_review`, M6 S2c-4): humans only, once per revision;
 * `seq` of the `revision.trust_reviewed` event.
 */
export interface RevisionTrustReviewRecord {
  projectId: ProjectId;
  revisionId: RevisionId;
  modelId: ModelId;
  class: TrustClass;
  principalId: PrincipalId;
  clientId: string | null;
  sourceKind: 'human';
  seq: number;
}

/**
 * One identity row (`model_identity`, M6 S2b follow-up step 5): what one
 * import declared of where a model lives in its source tool.
 */
export interface ModelIdentityRecord extends ModelIdentity {
  projectId: ProjectId;
  modelId: ModelId;
  /** The revision's `model.revised` seq (`revision`) or the row's own `model.identity_declared` seq (`unchanged`). */
  seq: number;
  /** The uploaded revision stored with it, or the one unchanged bytes are kept as. */
  revisionId: RevisionId;
  kind: 'revision' | 'unchanged';
  principalId: PrincipalId;
  clientId: string | null;
}

export interface RevisionRecord {
  id: RevisionId;
  projectId: ProjectId;
  modelId: ModelId;
  rev: number;
  contentHash: string;
  factsHash: string;
  factsVersion: string;
  engine: Engine | null;
  source: RevisionSource;
  principalId: PrincipalId;
  seq: number;
  createdAt: Date;
}

export interface NewRevision extends Omit<RevisionRecord, 'createdAt'> {
  xml: Uint8Array;
  processes: ProcessInfo[];
  messageFlows: MessageFlowInfo[];
  /** As {@link Extracted.emptyBoxes}. */
  emptyBoxes: EmptyBox[] | null;
  /**
   * The hash of these facts ({@link AnalysisPort.factsHash}). `factsHash` is
   * the one judgements on them name: the same, unless the model had one of
   * them under another one before (`judgedHash`). `null`: stored facts that
   * lack what the boxes say, which nobody has read yet.
   */
  boxedFactsHash: string | null;
  /** The extractor's warnings for these bytes, as stored (M6 S2a: messages cut, `[]` for none). */
  extractWarnings: ExtractWarning[];
}

/** A revision whose facts lack what its empty boxes say. */
export interface UnreadBoxes {
  projectId: ProjectId;
  modelId: ModelId;
  modelKey: string;
  revisionId: RevisionId;
  /** Its boxes, where the version that stored it read them; `null`: its bytes say. */
  boxes: EmptyBox[] | null;
}

/** A stored revision's `facts_hash` and what it stands for ({@link RevisionRepo.namedFacts}). */
export interface NamedFacts {
  modelId: ModelId;
  factsHash: string;
  /** {@link NewRevision.boxedFactsHash}. */
  boxedFactsHash: string | null;
  contentHash: string;
  factsVersion: string;
}

/** Facts of one revision, as stored. */
export interface RevisionFactsRecord {
  modelKey: string;
  factsVersion: string;
  processes: ProcessInfo[];
  facts: Fact[];
  messageFlows: MessageFlowInfo[];
  /** `null` for a revision nobody read for them ({@link RevisionRepo.unreadBoxes}). */
  emptyBoxes: EmptyBox[] | null;
}

export interface RelationRecord {
  id: RelationId;
  projectId: ProjectId;
  type: RelationType;
  fromRef: Ref;
  toRef: Ref;
  status: RelationStatus;
  endpointState: EndpointState;
  tier: Tier;
  confidence: number | null;
  version: number;
  attrs: Record<string, unknown>;
  /** Endpoint fingerprints of the assertion the status rests on. */
  fromFp: string | null;
  toFp: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type { AssertionKind, Verdict };

/** Procedure and LLM model an agent declares (CONCEPT §6: declared, never verified). */
export interface Declared {
  procedure: DeclaredProcedure | null;
  llmModel: string | null;
}

export interface AssertionRecord {
  id: AssertionId;
  projectId: ProjectId;
  relationId: RelationId;
  seq: number;
  kind: AssertionKind;
  verdict: Verdict | null;
  sourceKind: SourceKind;
  principalId: PrincipalId;
  clientId: string | null;
  declared: Declared | null;
  /** The stored submission (pipeline proposals, their supersession). */
  submissionId: SubmissionId | null;
  tier: Tier | null;
  confidence: number | null;
  rationale: string | null;
  evidence: string[] | null;
  question: string | null;
  label: string | null;
  linkedRelationId: RelationId | null;
  fromFp: string | null;
  toFp: string | null;
  /**
   * Basis of a pipeline proposal (judge each pair once): the `facts_hash` of
   * each endpoint's model as the judging agent saw it; `null` otherwise.
   */
  fromHash: string | null;
  toHash: string | null;
  /**
   * The auto-accept marker (owner decision 19): on a human acceptance, the
   * rule and revision that recorded it and the agent proposal that
   * triggered it; on a human withdrawal, the rule and revision whose
   * acceptance it revokes (no trigger). Absent (or `null`) on unmarked
   * assertions; the store reads unmarked rows back without these fields.
   */
  autoAcceptRuleId?: AutoAcceptRuleId | null;
  autoAcceptRuleRevision?: number | null;
  autoAcceptTriggerId?: AssertionId | null;
}

/** An assertion as read back: with the principal's handle and the time it was recorded. */
export interface StoredAssertion extends AssertionRecord {
  handle: string;
  createdAt: Date;
}

export type TaskState = 'queued' | 'claimed' | 'done' | 'failed' | 'cancelled';
export type TaskKind = 'relations' | 'placement';

interface TaskBase {
  id: AnalysisTaskId;
  projectId: ProjectId;
  state: TaskState;
  /** Seq of the `analysis.queued` event; orders a subject's tasks. */
  seq: number;
}

/** A `relations` task: its subject is one model revision (CONCEPT §3). */
export interface ModelTaskRecord extends TaskBase {
  subjectKind: 'model';
  kind: 'relations';
  modelId: ModelId;
  revisionId: RevisionId;
  factsHash: string;
}

/** A `placement` task: its subject is the value chain (M4 §3.2). */
export interface ChainTaskRecord extends TaskBase {
  subjectKind: 'value_chain';
  kind: 'placement';
  valueChainId: ValueChainId;
  /** The head when queued, then the head the latest claim showed. */
  valueChainRevisionId: ValueChainRevisionId;
  /** Digest of the processes that were due when the task was queued. */
  inputHash: string;
}

export type TaskRecord = ModelTaskRecord | ChainTaskRecord;

/**
 * What a placement claim showed (M4 §3.2): the head's structure hash and the
 * digest of its steps as the claim listed them, whether more processes were
 * due, and per claimed process its input hash and the digest of its own
 * fields (the two digests are the basis of the submission's proposals).
 */
export interface PlacementClaim {
  /** `structure_hash` of the head the claim showed. */
  structureHash: string;
  /** `chainInputDigest` of that head: the `step_hash` basis of the submission's proposals. */
  chainDigest: string;
  truncated: boolean;
  remaining: number;
  /** Each process with its input hash and `processInputDigest` (the `process_hash` basis). */
  processes: {
    process: string;
    inputHash: string;
    processDigest: string;
    /**
     * The ids of the answers to open questions the claim showed on it (M6 S7); absent for none,
     * and in claims from before.
     */
    answers?: readonly string[];
    /** Those of them whose text it showed uncut ({@link ClaimView}); absent with them, and in claims from before. */
    wholeAnswers?: readonly string[];
  }[];
}

/** The lease of a task (CONCEPT §3 "Claim and lease"). */
interface TaskLease {
  attempts: number;
  /** sha256 of `taskId|principalId|token`; null while queued. */
  leaseTokenHash: string | null;
  claimedBy: PrincipalId | null;
  claimedByHandle: string | null;
  leaseUntil: Date | null;
  lastError: string | null;
  /** Client-chosen id of the stored submission. */
  submissionId: string | null;
  /** Seq of the latest `analysis.claimed` event: the state the claim input shows. */
  claimedSeq: number | null;
  /**
   * The answers to open questions the latest relations claim showed
   * ({@link ClaimView}); `null` for none, and after a release or cancel. A
   * placement claim keeps them per process ({@link PlacementClaim}).
   */
  shownAnswers: readonly string[] | null;
  /** Those of them it showed uncut ({@link ClaimView}). */
  wholeAnswers: readonly string[] | null;
  /**
   * A judgement the claim relied on was withdrawn (relations), or the chain
   * or the models changed during the lease (placement): the submit queues a
   * follow-up. On a queued relations task: something besides what people said
   * needs it, so a mark taken back does not cancel it (M6 S7).
   */
  requeueAfter: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/** A `relations` task with its lease. */
export interface ModelTaskDetail extends ModelTaskRecord, TaskLease {
  modelKey: string;
  /**
   * The typed pairs the latest claim must judge; `null` before the first
   * claim and after a release or cancel; kept when the task fails, so a late
   * submit reports `uncovered`.
   */
  assignment: TypedPair[] | null;
}

/** A `placement` task with its lease. */
export interface ChainTaskDetail extends ChainTaskRecord, TaskLease {
  valueChainKey: string;
  /** What the latest claim showed; `null` before the first claim and after a release or cancel. */
  placementClaim: PlacementClaim | null;
}

/** A task with its lease (CONCEPT §3 "Claim and lease"), by subject. */
export type TaskDetail = ModelTaskDetail | ChainTaskDetail;

/** A done `relations` task as open questions read it (M6 S4): no assignment, no lease. */
export interface DoneModelTask {
  id: AnalysisTaskId;
  modelKey: string;
  factsHash: string;
  seq: number;
}

/** A done `placement` task as open questions read it (M6 S4): the processes its claim showed. */
export interface DoneChainTask {
  id: AnalysisTaskId;
  valueChainKey: string;
  seq: number;
  /** The processes of its placement claim; `null` without one. */
  processes: readonly string[] | null;
}

export interface TaskFilter {
  state?: TaskState | undefined;
  kind?: TaskKind | undefined;
  /** Only tasks of this model (relations tasks). */
  modelKey?: string | undefined;
}

export interface ClaimQuery {
  projectIds: readonly ProjectId[];
  /** The kinds to claim. */
  kinds: readonly TaskKind[];
  /** Only tasks of this model (relations tasks; a placement task never matches). */
  modelKey?: string | undefined;
  principalId: PrincipalId;
  now: Date;
  leaseUntil: Date;
  maxAttempts: number;
  limit: number;
  /**
   * Projects whose relations tasks stay where they are: their landscape's
   * candidate pass is not at hand (blind review 12), so a claim would hand
   * them out without candidates.
   */
  skipRelationsIn?: readonly ProjectId[];
}

/** A task {@link TaskStore.upcoming} names: what a claim would take next. */
export interface UpcomingTask {
  projectId: ProjectId;
  kind: TaskKind;
}

export interface SubmissionRecord {
  id: SubmissionId;
  projectId: ProjectId;
  taskId: AnalysisTaskId;
  clientSubmissionId: string;
  principalId: PrincipalId;
  clientId: string | null;
  declared: { procedure: DeclaredProcedure; llmModel: string | null };
  /** The request body as received, minus the lease token. */
  payload: Record<string, unknown>;
  result: AnalysisSubmissionResult;
  seq: number;
}

export interface StoredSubmission extends SubmissionRecord {
  handle: string;
  createdAt: Date;
}

/** A no-link as stored (judge each pair once): an agent's judgement that a typed pair is unrelated. */
export interface NoLinkRecord {
  id: NoLinkId;
  projectId: ProjectId;
  type: TypedPair['type'];
  fromRef: Ref;
  toRef: Ref;
  fromModel: string;
  toModel: string;
  /** Basis: the `facts_hash` of each endpoint's model as the judging agent saw it. */
  fromHash: string;
  toHash: string;
  reason: string;
  sourceKind: Exclude<SourceKind, 'rule'>;
  principalId: PrincipalId;
  clientId: string | null;
  declared: { procedure: DeclaredProcedure; llmModel: string | null };
  submissionId: SubmissionId;
  /** The analysed model (origin). */
  modelId: ModelId;
  /** Seq of the submission's `analysis.done` event. */
  seq: number;
}

/** A live no-link as read back. */
export interface StoredNoLink extends NoLinkRecord {
  handle: string;
  /** Key of the origin model. */
  origin: string;
  /**
   * Both basis hashes equal the head `facts_hash` of the endpoint models (a
   * deleted model has none), under whatever procedure: the objection a
   * reviewer sees (`Relation.noLinks`).
   */
  factsCurrent: boolean;
  /** `factsCurrent`, and the declared procedure is the one asked for. */
  current: boolean;
  createdAt: Date;
}

/** A no-link as the auto-accept preview replays it: when it was live. */
export interface NoLinkHistoryRecord {
  type: TypedPair['type'];
  fromRef: Ref;
  toRef: Ref;
  principalId: PrincipalId;
  seq: number;
  /** Seq of its withdrawal; `null` while live. */
  withdrawnSeq: number | null;
}

export interface NoLinkFilter {
  /** No-links with an endpoint in this model. */
  touchingModelKey?: string;
  /** No-links with an endpoint in one of these models (none for an empty list). */
  touchingModelKeys?: readonly string[];
  principalId?: PrincipalId;
  /** No-links on these typed pairs. */
  pairs?: readonly TypedPair[];
}

export interface EventInput {
  type: string;
  principalId: PrincipalId;
  clientId: string | null;
  subjectRef: string | null;
  payload: Record<string, unknown>;
}

export interface EventRecord extends EventInput {
  projectId: ProjectId;
  seq: number;
  at: Date;
}

export interface RelationFilter {
  type?: RelationType | undefined;
  status?: RelationStatus | undefined;
  tier?: Tier | undefined;
  /** Relations with an endpoint in this model. */
  modelKey?: string | undefined;
  /** Without a `status` filter, obsolete relations are left out unless this is set. */
  includeObsolete?: boolean;
}

export interface HeadFactFilter {
  kinds?: readonly FactKind[];
  keyNorm?: string;
  /** `key_norm` without word separators equals this (the rule tier's `nameKey`). */
  nameKey?: string;
  keyRaw?: string;
  modelKey?: string;
  processId?: string;
}

/** A head fact plus the name of the process it belongs to. */
export interface HeadFact extends Fact {
  processName: string | null;
}

// ------------------------------------------------- value chain (M4 §2)

export interface ValueChainRecord {
  id: ValueChainId;
  projectId: ProjectId;
  /** Immutable (`main` in M4). */
  key: string;
  /** `meta.name` of the head revision. */
  name: string;
  /** Null only inside the transaction that creates the chain. */
  headRevisionId: ValueChainRevisionId | null;
  /** Set while the chain is deleted. */
  deletedSeq: number | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ValueChainRevisionRecord {
  id: ValueChainRevisionId;
  projectId: ProjectId;
  valueChainId: ValueChainId;
  rev: number;
  /** sha256 (hex) of the canonical content. */
  contentHash: string;
  structureHash: string;
  schemaVersion: number;
  baseRevisionId: ValueChainRevisionId | null;
  principalId: PrincipalId;
  /** Revisions are saved by humans only (DB check). */
  sourceKind: 'human';
  seq: number;
  createdAt: Date;
}

/** A revision as read back: with the saving principal's handle. */
export interface StoredValueChainRevision extends ValueChainRevisionRecord {
  handle: string;
}

export interface NewValueChainRevision extends Omit<ValueChainRevisionRecord, 'createdAt'> {
  /** Canonical bytes: UTF-8 of `serializeDocument(loadDocument(input))`. */
  content: Uint8Array;
}

/** One generation of a step element (or of the pseudo-step `@outside`). */
export interface StepKey {
  elementId: string;
  generation: number;
}

export interface ValueChainStepRecord extends StepKey {
  projectId: ProjectId;
  valueChainId: ValueChainId;
  /** The revision that added this generation. */
  createdRev: number;
  /** The first revision without it; null while live and when the chain's deletion ended it. */
  deletedRev: number | null;
  /** The tombstone (seq of the event that ended the generation); null while live. */
  deletedSeq: number | null;
}

/**
 * Tiers of a placement: server-computed, never `rule` (the rule tier only
 * proposes; an owner's auto-accept rule records a human decision instead).
 */
export type PlacementTier = Exclude<Tier, 'rule'>;

export interface PlacementRecord {
  id: PlacementId;
  projectId: ProjectId;
  valueChainId: ValueChainId;
  elementId: string;
  generation: number;
  /** `<model_key>#<process_id>`. */
  processRef: Ref;
  status: RelationStatus;
  endpointState: EndpointState;
  tier: PlacementTier;
  confidence: number | null;
  version: number;
  /** Fingerprints of the assertion the status rests on. */
  stepFp: string | null;
  processFp: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface PlacementAssertionRecord {
  id: PlacementAssertionId;
  projectId: ProjectId;
  placementId: PlacementId;
  seq: number;
  kind: AssertionKind;
  verdict: Verdict | null;
  sourceKind: SourceKind;
  principalId: PrincipalId;
  clientId: string | null;
  declared: Declared | null;
  /** The stored submission of a pipeline proposal (M4b). */
  submissionId: SubmissionId | null;
  tier: PlacementTier | null;
  confidence: number | null;
  rationale: string | null;
  evidence: string[] | null;
  question: string | null;
  label: string | null;
  linkedPlacementId: PlacementId | null;
  stepFp: string | null;
  processFp: string | null;
  /**
   * Basis of a pipeline proposal (M4b): digests of what the claim showed of
   * the chain's steps and of the process (`chainInputDigest`,
   * `processInputDigest`); `null` otherwise.
   */
  stepHash: string | null;
  processHash: string | null;
  /** The auto-accept marker (owner decision 19), as on {@link AssertionRecord}. */
  autoAcceptRuleId?: AutoAcceptRuleId | null;
  autoAcceptRuleRevision?: number | null;
  autoAcceptTriggerId?: PlacementAssertionId | null;
}

/** A placement assertion as read back: with the principal's handle and the time it was recorded. */
export interface StoredPlacementAssertion extends PlacementAssertionRecord {
  handle: string;
  createdAt: Date;
}

export interface PlacementFilter {
  valueChainId: ValueChainId;
  elementId?: string | undefined;
  processRef?: Ref | undefined;
  /** Placements of the processes of this model. */
  touchingModelKey?: string | undefined;
  status?: RelationStatus | undefined;
  tier?: PlacementTier | undefined;
  endpointState?: EndpointState | undefined;
  /** Without a `status` filter, obsolete placements are left out unless this is set. */
  includeObsolete?: boolean;
}

// ------------------------------------------------------------ repositories

export interface ProjectRepo {
  /** `null` if the key is taken. */
  insert(p: { id: ProjectId; key: string; name: string }): Promise<ProjectRecord | null>;
  /** By id (`prj_…`) or key. Not scoped: callers go through `policy.require`. */
  findByRef(idOrKey: string): Promise<ProjectRecord | null>;
  /** Projects the principal is a member of, ordered by key. */
  listForPrincipal(
    principalId: PrincipalId,
    page: { afterKey?: string | undefined; limit: number },
  ): Promise<(ProjectRecord & { role: Role })[]>;
  /** `SELECT … FOR UPDATE`: serializes writers of one project. */
  lockForWrite(projectId: ProjectId): Promise<ProjectRecord>;
  /** Every project, ordered by key (system operations only, e.g. `grantDemoVisitor`). */
  listAll(): Promise<ProjectRecord[]>;
}

export interface PrincipalRepo {
  /** Finds or creates the principal with this `(iss, kind, subject)`. */
  ensure(identity: Omit<PrincipalRecord, 'id'>): Promise<PrincipalRecord>;
  /** The principal with this `(iss, kind, subject)`, without creating it (reads only). */
  find(
    identity: Pick<PrincipalRecord, 'iss' | 'kind' | 'subject'>,
  ): Promise<PrincipalRecord | null>;
  insert(p: PrincipalRecord): Promise<void>;
}

export interface MembershipRepo {
  roleOf(projectId: ProjectId, principalId: PrincipalId): Promise<Role | null>;
  insert(projectId: ProjectId, principalId: PrincipalId, role: Role): Promise<void>;
  /** Inserts the membership unless one exists (an existing role is left as it is). */
  ensure(
    projectId: ProjectId,
    principalId: PrincipalId,
    role: Role,
  ): Promise<'created' | 'existing'>;
}

export interface AgentTokenRepo {
  insert(token: AgentTokenRecord & { secretHash: string }): Promise<void>;
  listInProject(projectId: ProjectId): Promise<AgentTokenRecord[]>;
  findInProject(projectId: ProjectId, id: AgentTokenId): Promise<AgentTokenRecord | null>;
  revoke(projectId: ProjectId, id: AgentTokenId, at: Date): Promise<void>;
  /** The token with this secret hash and the handle of its principal. */
  findBySecretHash(hash: string): Promise<(AgentTokenRecord & { handle: string }) | null>;
  /** Sets `last_used_at = at` unless it was set less than `minIntervalMs` before. */
  touch(id: AgentTokenId, at: Date, minIntervalMs: number): Promise<void>;
}

export interface ModelRepo {
  /** A live (not deleted) model. */
  findInProject(projectId: ProjectId, id: ModelId): Promise<ModelRecord | null>;
  /** A model by id, deleted ones included (their amendments stay live, M6 S5c-2). */
  findIncludingDeleted(projectId: ProjectId, id: ModelId): Promise<ModelRecord | null>;
  /** By key, deleted models included (an upload revives them). */
  findByKey(projectId: ProjectId, key: string): Promise<ModelRecord | null>;
  insert(m: { id: ModelId; projectId: ProjectId; key: string; name: string | null }): Promise<void>;
  update(
    projectId: ProjectId,
    id: ModelId,
    patch: { name?: string | null; headRevisionId?: RevisionId; deletedSeq?: number | null },
  ): Promise<void>;
  /** The live models' count. */
  count(projectId: ProjectId): Promise<number>;
  /** Live models with head and stage, ordered by key. */
  list(
    projectId: ProjectId,
    page: { stage?: ModelStage | undefined; afterKey?: string | undefined; limit: number },
  ): Promise<ModelView[]>;
  view(projectId: ProjectId, id: ModelId): Promise<ModelView | null>;
  viewByKey(projectId: ProjectId, key: string): Promise<ModelView | null>;
}

export interface RevisionRepo {
  insert(r: NewRevision): Promise<void>;
  findInProject(
    projectId: ProjectId,
    modelId: ModelId,
    id: RevisionId,
  ): Promise<RevisionRecord | null>;
  /** Newest first. */
  listForModel(
    projectId: ProjectId,
    modelId: ModelId,
    page: { beforeRev?: number | undefined; limit: number },
  ): Promise<RevisionRecord[]>;
  content(projectId: ProjectId, modelId: ModelId, id: RevisionId): Promise<Uint8Array | null>;
  /**
   * The extractor's warnings a revision stores (M6 S2a, cut); `null` for a
   * revision stored before S2a or none of the model.
   */
  warnings(
    projectId: ProjectId,
    modelId: ModelId,
    id: RevisionId,
  ): Promise<ExtractWarning[] | null>;
  facts(
    projectId: ProjectId,
    modelId: ModelId,
    id: RevisionId,
  ): Promise<RevisionFactsRecord | null>;
  /**
   * The revisions of all projects the server works with whose facts lack
   * what their empty boxes say (M6 §3.12): the heads of live models and, for
   * an amended head, its uploaded revision. By project and model key.
   */
  unreadBoxes(): Promise<UnreadBoxes[]>;
  /**
   * Adds to a stored revision what its bytes say of its empty boxes, the one
   * write to a stored revision: the boxes, and its facts with them
   * (`AnalysisPort.withEmptyBoxes`: new `subprocess` facts, and the
   * attributes of its message flows; any other fact stays as it is), whose
   * hash is `boxedFactsHash`. Its `facts_hash` stays, and with it everything
   * that rests on these facts. For every revision of its model with these
   * bytes and the facts it had: a withdrawal of the last amendment since
   * then has made another head of the uploaded bytes. `false` where none
   * lacks them any more.
   */
  addBoxes(
    projectId: ProjectId,
    id: RevisionId,
    boxes: readonly EmptyBox[],
    facts: readonly Fact[],
    boxedFactsHash: string,
  ): Promise<boolean>;
  /**
   * What the `facts_hash` of each revision of these models stands for, the
   * oldest first: `judgedHash` names the facts of a new head by them.
   */
  namedFacts(projectId: ProjectId, modelIds: readonly ModelId[]): Promise<NamedFacts[]>;
  maxRev(projectId: ProjectId, modelId: ModelId): Promise<number>;
  /**
   * The `content_hash` of every amended revision of the model (`source.kind`
   * `amendment`, M6 S5c-2) whose bytes differ from its uploaded revision's:
   * analyzr's own output, which an upload of the same bytes leaves
   * `unchanged`. A re-derivation that applied nothing (a withdrawal with no
   * amendment left to apply) holds the tool's export, which a later upload
   * may bring back as a revert; it does not count.
   */
  amendedContentHashes(projectId: ProjectId, modelId: ModelId): Promise<string[]>;
  /**
   * The provenance source of each live model, by key, with the model's
   * newest identity (M6 S2a §3.3, §3.4; M6 S2b follow-up step 5): `system`,
   * `externalId`, `externalPath` and `url` from its newest identity row
   * (absent without one, or where the row has none); every other field from
   * its uploaded head (the head's own, or for an amended head, `source.kind`
   * `amendment`, its uploaded revision's, `source.upstream`), never another
   * revision's. An upload without a manifest writes no row, so it never
   * erases a declared identity.
   */
  uploadedSources(projectId: ProjectId): Promise<Map<string, RevisionSource>>;
  /**
   * What the trust rule reads of every live model (M6 S2c, `modelTrust`):
   * its head's source and, for an amended head, its uploaded revision's
   * (`source.upstream`), with the uploaded revision's engine and the kind of
   * the principal that stored it. Never the identity rows, which
   * {@link uploadedSources} reads. Ordered by key.
   */
  headTrustRows(projectId: ProjectId): Promise<HeadTrustRow[]>;
  /**
   * The revisions of the project with these ids, with what the trust rule
   * reads of each (M6 S2c-4): source, engine, the kind of the principal that
   * stored it and its review; ids of other projects or none are missing.
   */
  trustStates(projectId: ProjectId, ids: readonly RevisionId[]): Promise<RevisionTrustState[]>;
  /**
   * The stored extractor warnings of every live model's head revision that
   * has at least one (M6 S2a); heads stored before S2a (null) and without
   * warnings are missing. By model key.
   */
  headWarnings(projectId: ProjectId): Promise<Map<string, ExtractWarning[]>>;
  /**
   * `facts_hash` of the head revision of every live model, by model key: what
   * judgements rest on. What the heads hold is {@link heldHashes}.
   */
  headHashes(projectId: ProjectId): Promise<Map<string, string>>;
  /**
   * The hash of the facts the head revision of every live model holds, by
   * model key: `boxed_facts_hash`, or `facts_hash` while nobody has read its
   * boxes. The same facts have the same one in every model and project, as a
   * landscape version needs ({@link headLandscapeVersion}).
   */
  heldHashes(projectId: ProjectId): Promise<Map<string, string>>;
  /** `facts_hash` and seq of the head revision of every live model, by model key. */
  heads(projectId: ProjectId): Promise<Map<string, { factsHash: string; seq: number }>>;
  /**
   * `facts_hash` of the revision of each model that was its head at event
   * `seq` (the latest revision with a seq ≤ `seq`, unless the model was
   * deleted after it and not revived by `seq`), by model key; models without
   * one are missing.
   */
  hashesAt(
    projectId: ProjectId,
    modelKeys: readonly string[],
    seq: number,
  ): Promise<Map<string, string>>;
}

export interface FactRepo {
  insertMany(projectId: ProjectId, revisionId: RevisionId, facts: readonly Fact[]): Promise<void>;
  /** Facts of the head revisions of live models. */
  head(projectId: ProjectId, filter?: HeadFactFilter): Promise<HeadFact[]>;
  /** Input of `runRules`: head facts per live model, ordered by model key. */
  headProjectFacts(projectId: ProjectId): Promise<ProjectFacts>;
  /**
   * What the process network reads of the head revisions besides the models and relations (M5
   * §2.3), as `networkTopology` of `@analyzr/relations` gives it from the whole head facts:
   * - the head facts, of any kind, at `ends` (the ends of the non-obsolete relations and the
   *   visible findings' refs, but `claim-bound`'s) and at the stored message flows' ends, with
   *   `isStart` and the end's matching name (`key`);
   * - the pool (`attrs.participantId`) of every `process` fact;
   * - the message flows' ends without a fact of their own (and naming no pool) that a head fact
   *   places in a process (§2.3's fourth step, §9 D17);
   * - every head message flow, in model key order.
   *
   * Its rows grow with `ends` and the flows, not with the elements nothing names. Documentation
   * and the rest of `attrs` are not read.
   */
  headTopology(projectId: ProjectId, ends: readonly string[]): Promise<NetworkTopology>;
}

/** The fields a relation update may change. */
export type RelationPatch = Partial<
  Pick<
    RelationRecord,
    'status' | 'endpointState' | 'tier' | 'confidence' | 'attrs' | 'fromFp' | 'toFp'
  >
>;

export interface RelationRepo {
  /**
   * Every relation of the project, in natural key order (type, `from`, `to`)
   * by the database's collation, as {@link list} reads them (owner decision
   * 38); a reader that needs UTF-16 code unit order sorts them itself.
   */
  all(projectId: ProjectId): Promise<RelationRecord[]>;
  findInProject(projectId: ProjectId, id: RelationId): Promise<RelationRecord | null>;
  /** Inserts and returns the stored row (timestamps from the database). */
  insert(r: Omit<RelationRecord, 'createdAt' | 'updatedAt'>): Promise<RelationRecord>;
  /**
   * Inserts the rows as {@link insert} does, a multi-row INSERT per chunk of
   * rows (a recompute's new relations, owner decision 35); returns nothing.
   */
  insertMany(rows: readonly Omit<RelationRecord, 'createdAt' | 'updatedAt'>[]): Promise<void>;
  /** Applies the patch, increments `version`, sets `updated_at`; returns the stored row. */
  update(projectId: ProjectId, id: RelationId, patch: RelationPatch): Promise<RelationRecord>;
  /**
   * Applies each patch as {@link update} does (`version` + 1, `updated_at`),
   * a multi-row UPDATE per chunk of rows with the same fields; each id once,
   * and every id must be a relation of the project.
   */
  updateMany(
    projectId: ProjectId,
    patches: readonly { id: RelationId; patch: RelationPatch }[],
  ): Promise<void>;
  /** `SELECT … FOR UPDATE` of one relation in the project. */
  lock(projectId: ProjectId, id: RelationId): Promise<RelationRecord | null>;
  findByNaturalKey(
    projectId: ProjectId,
    type: RelationType,
    from: string,
    to: string,
  ): Promise<RelationRecord | null>;
  /** The count of the relations that are not obsolete. */
  countLive(projectId: ProjectId): Promise<number>;
  /** Ordered by `(type, from, to)`. */
  list(
    projectId: ProjectId,
    filter: RelationFilter,
    page: { after?: readonly [string, string, string] | undefined; limit: number },
  ): Promise<RelationRecord[]>;
}

export interface AssertionRepo {
  insert(a: AssertionRecord): Promise<void>;
  /** Inserts the rows as {@link insert} does, a multi-row INSERT per chunk of rows. */
  insertMany(rows: readonly AssertionRecord[]): Promise<void>;
  /** All assertions of the project, ordered by seq. */
  listForProject(projectId: ProjectId): Promise<StoredAssertion[]>;
  /** The assertions of these relations, ordered by seq. */
  listForRelations(projectId: ProjectId, ids: readonly RelationId[]): Promise<StoredAssertion[]>;
}

/** A live model with what queueing a `relations` task for it reads ({@link TaskRepo.offers}). */
export interface ModelOffer {
  model: Pick<ModelRecord, 'id' | 'key'>;
  head: Pick<RevisionRecord, 'id' | 'factsHash'>;
  /** Its queued or claimed task: at most one (`analysis_task_open_unique`). */
  open: { id: AnalysisTaskId; state: TaskState } | null;
}

export interface TaskRepo {
  /** The model's latest `relations` task (by seq) among `states`. */
  latest(
    projectId: ProjectId,
    modelId: ModelId,
    states: readonly TaskState[],
  ): Promise<ModelTaskRecord | null>;
  /** The chain's latest `placement` task (by seq) among `states`. */
  latestForChain(
    projectId: ProjectId,
    valueChainId: ValueChainId,
    states: readonly TaskState[],
  ): Promise<ChainTaskRecord | null>;
  /** The live models among `modelKeys`, by key in code unit order, in one read. */
  offers(projectId: ProjectId, modelKeys: Iterable<string>): Promise<ModelOffer[]>;
  insert(t: TaskRecord): Promise<void>;
  /** Inserts the rows as {@link insert} does, a multi-row INSERT per chunk. */
  insertMany(rows: readonly TaskRecord[]): Promise<void>;
  /** `cancelled` also clears the assignment and the placement claim. */
  setState(
    projectId: ProjectId,
    id: AnalysisTaskId,
    state: TaskState,
    lastError?: string,
  ): Promise<void>;
  /** The project of a task id; not scoped: callers go through `policy.require` next. */
  projectOf(id: AnalysisTaskId): Promise<ProjectId | null>;
  /** One task with its lease; `forUpdate` locks the row. */
  findInProject(
    projectId: ProjectId,
    id: AnalysisTaskId,
    options?: { forUpdate?: boolean },
  ): Promise<TaskDetail | null>;
  /** Newest first (by seq). */
  list(
    projectId: ProjectId,
    filter: TaskFilter,
    page: { beforeSeq?: number | undefined; limit: number },
  ): Promise<TaskDetail[]>;
  /**
   * Per live model and facts hash the newest done `relations` task, newest
   * first (open questions read the one on the head facts, M6 S4); one row per
   * revision content, not per task, and without the assignment.
   */
  latestDoneByModelHash(projectId: ProjectId): Promise<DoneModelTask[]>;
  /**
   * The done `placement` tasks of a chain whose claim showed this revision,
   * newest first (the batches of one placement run, M6 S4).
   */
  doneOnChainRevision(
    projectId: ProjectId,
    valueChainId: ValueChainId,
    valueChainRevisionId: ValueChainRevisionId,
  ): Promise<DoneChainTask[]>;
  /** Whether a claimed task of any kind has a lease that expired at the last attempt (see {@link failExpired}). */
  hasExpired(projectIds: readonly ProjectId[], now: Date, maxAttempts: number): Promise<boolean>;
  /**
   * Claimed tasks whose lease expired at the last attempt become `failed`.
   * The assignment stays: a late submit of the holder reports `uncovered`
   * from it.
   */
  failExpired(
    projectIds: readonly ProjectId[],
    now: Date,
    maxAttempts: number,
    reason: string,
  ): Promise<TaskDetail[]>;
  /**
   * One `UPDATE … WHERE id IN (SELECT … ORDER BY created_at FOR UPDATE SKIP
   * LOCKED LIMIT n)` over queued tasks and expired leases with attempts
   * left: sets the lease and `attempts + 1`. The lease token hash is set
   * per task afterwards ({@link setLeaseHash}).
   */
  claim(q: ClaimQuery): Promise<TaskDetail[]>;
  /**
   * The tasks {@link claim} would take now, in its order, without locking or
   * claiming them: a claim computes their projects' candidate passes before
   * its transaction (blind review 12). Ignores `principalId` and `leaseUntil`.
   */
  upcoming(q: ClaimQuery): Promise<UpcomingTask[]>;
  setLeaseHash(projectId: ProjectId, id: AnalysisTaskId, hash: string): Promise<void>;
  /** Stores the seq of the claim's `analysis.claimed` event. */
  setClaimedSeq(projectId: ProjectId, id: AnalysisTaskId, seq: number): Promise<void>;
  /** Stores the pairs the claim must judge. */
  setAssignment(
    projectId: ProjectId,
    id: AnalysisTaskId,
    pairs: readonly TypedPair[],
  ): Promise<void>;
  /** Stores what a placement claim showed and the head revision it rendered. */
  setPlacementClaim(
    projectId: ProjectId,
    id: AnalysisTaskId,
    claim: PlacementClaim,
    valueChainRevisionId: ValueChainRevisionId,
  ): Promise<void>;
  /**
   * Stores the ids of the answers to open questions the claim showed (M6 S7), and which of them
   * uncut; both as `null` when it showed none.
   */
  setShownAnswers(
    projectId: ProjectId,
    id: AnalysisTaskId,
    answers: readonly string[],
    whole: readonly string[],
  ): Promise<void>;
  setRequeueAfter(projectId: ProjectId, ...ids: readonly AnalysisTaskId[]): Promise<void>;
  /**
   * Back to `queued`; the attempt is given back, assignment, placement claim
   * and shown answers are cleared. `requeueAfter` is set until the next claim:
   * the last one cleared it, so whether something besides an answer needs the
   * task is no longer known, and withdrawing a mark must not cancel it.
   */
  release(projectId: ProjectId, id: AnalysisTaskId, reason: string | null): Promise<void>;
  /**
   * Claimable tasks of `kinds` per project: queued, or claimed with an
   * expired lease and attempts left.
   */
  countClaimable(
    projectIds: readonly ProjectId[],
    now: Date,
    maxAttempts: number,
    kinds: readonly TaskKind[],
  ): Promise<Map<ProjectId, number>>;
  /**
   * The tasks {@link claim} could take per project, without its limit and
   * without locking: its filter (projects, kinds, model, the projects it
   * skips), so a claim names a project in `deferred` only for tasks it
   * would take (blind review 14). Ignores `principalId`, `leaseUntil` and
   * `limit`.
   */
  countClaimableFor(q: ClaimQuery): Promise<Map<ProjectId, number>>;
}

export interface SubmissionRepo {
  insert(s: SubmissionRecord): Promise<void>;
  findByTask(projectId: ProjectId, taskId: AnalysisTaskId): Promise<StoredSubmission | null>;
  /** The stored submissions of these tasks (at most one each), in no particular order. */
  findByTasks(
    projectId: ProjectId,
    taskIds: readonly AnalysisTaskId[],
  ): Promise<StoredSubmission[]>;
  /**
   * Where the judgements of every stored submission of a `relations` task
   * come from ({@link SubmissionOrigin}). `shownAnswers` only where a live
   * no-link or a live pipeline proposal rests on the submission, as they are
   * at this read; elsewhere it is `null` whatever the claim showed, so ask the
   * view of live judgements only.
   */
  origins(projectId: ProjectId): Promise<Map<SubmissionId, SubmissionOrigin>>;
  /**
   * What the claims of these submissions showed, relations and placement
   * tasks alike, whatever became of their judgements ({@link origins} asks for
   * live ones only); of a placement claim the answers of all its processes.
   */
  claimViews(
    projectId: ProjectId,
    ids: readonly SubmissionId[],
  ): Promise<Map<SubmissionId, ClaimView>>;
  /**
   * The submissions that count: of a `relations` task on a live model's head
   * facts, under `procedure`, with the gaps they stored (M6 S7) and what their
   * claims showed. Reads nothing else of a submission (a payload may have 1 MB).
   */
  currentAnalyses(projectId: ProjectId, procedure: DeclaredProcedure): Promise<CurrentAnalysis[]>;
}

/**
 * What a claim showed of what people said: every human note on a relation up
 * to its seq (`analysis_task.claimed_seq`, M6 S5b), and the answers to open
 * questions with these ids (`analysis_task.shown_answers`, S7). The answers by
 * id, since the seq cannot tell: a server from before S7 showed none, and an
 * answer counts again when an edit of its element is undone.
 */
export interface ClaimView {
  claimedSeq: number | null;
  /** `null`: it showed none. */
  shownAnswers: readonly string[] | null;
  /**
   * Those of them whose text it showed uncut (`claimAnswers`): what a rule may take for read. Not
   * there where nobody asks for it, and unknown (`null`) for a claim from before it was stored:
   * then none counts as whole.
   */
  wholeAnswers?: readonly string[] | null;
}

/**
 * The origin of a relations submission's judgements: the analysed model, and
 * what the claim it answers showed (a submitted task is never claimed again,
 * so its columns stay that claim's).
 */
export interface SubmissionOrigin extends ClaimView {
  modelKey: string;
}

/** A stored submission of a `relations` task as the gaps read it, without the rest of it. */
export interface CurrentAnalysis extends ClaimView {
  modelKey: string;
  principalId: PrincipalId;
  handle: string;
  /** Whether the principal's agent token was revoked. */
  revoked: boolean;
  seq: number;
  /** `payload.gaps`, the items as sent; `null` when none was stored. */
  items: unknown;
  /** `result.gaps`, their outcomes; `null` when none was stored. */
  outcomes: SubmissionGaps | null;
}

/** The agent's last verdict on a process of a chain (`placement_input`, M4 §3.2). */
export interface PlacementInputRecord {
  projectId: ProjectId;
  valueChainId: ValueChainId;
  processRef: string;
  inputHash: string;
  /** The placement task whose submission wrote it; `null` for an ad-hoc proposal. */
  taskId: AnalysisTaskId | null;
  principalId: PrincipalId;
  outcome: PlacementInputOutcome;
  /** `unsure` only. */
  reason: string | null;
  /** `unsure` only: why, where the agent named a kind the server knows (M6 S7). */
  unsureKind: UnsureKind | null;
  /** `no-fitting-step` only: the step the agent misses, in its words (M6 S7). */
  suggestedStep: string | null;
  seq: number;
}

/** A `placement_input` row as read back, with the agent's handle. */
export interface StoredPlacementInput extends PlacementInputRecord {
  handle: string;
  /**
   * The answers to open questions its own claim showed on the process (M6
   * S7, {@link PlacementClaim}); none for an ad-hoc proposal.
   */
  shownAnswers: readonly string[];
  /** Those of them it showed uncut ({@link ClaimView}). */
  wholeAnswers: readonly string[];
  createdAt: Date;
  updatedAt: Date;
}

export interface PlacementInputRepo {
  /** Every row of the chain, by process ref. */
  forChain(projectId: ProjectId, valueChainId: ValueChainId): Promise<StoredPlacementInput[]>;
  /** Inserts or replaces the rows (one per chain and process). */
  upsertMany(rows: readonly PlacementInputRecord[]): Promise<void>;
  /** @returns the number of rows deleted */
  deleteProcesses(
    projectId: ProjectId,
    valueChainId: ValueChainId,
    processRefs: readonly string[],
  ): Promise<number>;
  /** Deletes the principal's rows on every chain of the project; returns them as they were. */
  deleteByPrincipal(
    projectId: ProjectId,
    principalId: PrincipalId,
  ): Promise<PlacementInputRecord[]>;
  /** The chain's `unsure` rows, by process ref. */
  unsure(projectId: ProjectId, valueChainId: ValueChainId): Promise<StoredPlacementInput[]>;
}

/** A row of the view `value_chain_pipeline` (M4 §3.5). */
export interface ValueChainPipelineRecord {
  taskId: AnalysisTaskId | null;
  taskState: TaskState | null;
  reviewItems: number;
  heldItems: number;
  stage: ModelStage;
}

export interface NoLinkRepo {
  insertMany(rows: readonly NoLinkRecord[]): Promise<void>;
  /**
   * Live no-links (without a withdrawal), oldest first, with `factsCurrent`
   * and `current` computed in SQL against the head revisions and `procedure`.
   */
  listLive(
    projectId: ProjectId,
    filter: NoLinkFilter,
    procedure: DeclaredProcedure,
  ): Promise<StoredNoLink[]>;
  /** Every no-link of the project, withdrawn ones included, oldest first (the auto-accept preview). */
  listHistory(projectId: ProjectId): Promise<NoLinkHistoryRecord[]>;
  /** Ends live no-links (one withdrawal row each). */
  withdraw(
    projectId: ProjectId,
    ids: readonly NoLinkId[],
    by: { seq: number; principalId: PrincipalId; reason: string },
  ): Promise<void>;
}

export interface ValueChainRepo {
  /** By key, deleted chains included (creating the key again revives them). */
  findByKey(projectId: ProjectId, key: string): Promise<ValueChainRecord | null>;
  /** A live (not deleted) chain. */
  findInProject(projectId: ProjectId, id: ValueChainId): Promise<ValueChainRecord | null>;
  /** Live chains, ordered by key. */
  list(projectId: ProjectId): Promise<ValueChainRecord[]>;
  insert(c: {
    id: ValueChainId;
    projectId: ProjectId;
    key: string;
    name: string;
  }): Promise<ValueChainRecord>;
  /** Applies the patch and sets `updated_at`; returns the stored row. */
  update(
    projectId: ProjectId,
    id: ValueChainId,
    patch: {
      name?: string;
      headRevisionId?: ValueChainRevisionId;
      deletedSeq?: number | null;
    },
  ): Promise<ValueChainRecord>;
  /** The stage of a live chain's placement pipeline (view `value_chain_pipeline`). */
  pipeline(projectId: ProjectId, id: ValueChainId): Promise<ValueChainPipelineRecord | null>;
  /**
   * Live chains with a head of every project that never had a placement task
   * (the server start queues their first one). Not scoped: a system step.
   */
  listWithoutPlacementTask(): Promise<ValueChainRecord[]>;
}

export interface ValueChainRevisionRepo {
  insert(r: NewValueChainRevision): Promise<void>;
  findInProject(
    projectId: ProjectId,
    valueChainId: ValueChainId,
    id: ValueChainRevisionId,
  ): Promise<ValueChainRevisionRecord | null>;
  findByRev(
    projectId: ProjectId,
    valueChainId: ValueChainId,
    rev: number,
  ): Promise<StoredValueChainRevision | null>;
  /** Newest first. */
  listForChain(
    projectId: ProjectId,
    valueChainId: ValueChainId,
    page: { beforeRev?: number | undefined; limit: number },
  ): Promise<StoredValueChainRevision[]>;
  content(
    projectId: ProjectId,
    valueChainId: ValueChainId,
    id: ValueChainRevisionId,
  ): Promise<Uint8Array | null>;
  /** Highest `rev` of the chain, 0 without revisions. */
  maxRev(projectId: ProjectId, valueChainId: ValueChainId): Promise<number>;
}

export interface ValueChainStepRepo {
  /** Every generation, tombstones included, ordered by element id (code points) and generation. */
  list(projectId: ProjectId, valueChainId: ValueChainId): Promise<ValueChainStepRecord[]>;
  insertMany(
    rows: readonly Omit<ValueChainStepRecord, 'deletedRev' | 'deletedSeq'>[],
  ): Promise<void>;
  /**
   * Tombstones these live generations (`deleted_rev = by.rev`, `deleted_seq
   * = by.seq`); generations already tombstoned are left alone.
   *
   * @returns the number of generations tombstoned
   */
  tombstone(
    projectId: ProjectId,
    valueChainId: ValueChainId,
    keys: readonly StepKey[],
    by: { rev: number | null; seq: number },
  ): Promise<number>;
}

/** The fields a placement update may change. */
export type PlacementPatch = Partial<
  Pick<PlacementRecord, 'status' | 'endpointState' | 'tier' | 'confidence' | 'stepFp' | 'processFp'>
>;

export interface PlacementRepo {
  /** Every placement of the chain, obsolete ones included. */
  forChain(projectId: ProjectId, valueChainId: ValueChainId): Promise<PlacementRecord[]>;
  findInProject(projectId: ProjectId, id: PlacementId): Promise<PlacementRecord | null>;
  findByNaturalKey(
    projectId: ProjectId,
    valueChainId: ValueChainId,
    elementId: string,
    generation: number,
    processRef: Ref,
  ): Promise<PlacementRecord | null>;
  /** Inserts and returns the stored row (timestamps from the database). */
  insert(p: Omit<PlacementRecord, 'createdAt' | 'updatedAt'>): Promise<PlacementRecord>;
  /**
   * Inserts the rows as {@link insert} does, a multi-row INSERT per chunk of
   * rows (the rule tier's new placements, owner decision 35); returns nothing.
   */
  insertMany(rows: readonly Omit<PlacementRecord, 'createdAt' | 'updatedAt'>[]): Promise<void>;
  /** Applies the patch, increments `version`, sets `updated_at`; returns the stored row. */
  update(projectId: ProjectId, id: PlacementId, patch: PlacementPatch): Promise<PlacementRecord>;
  /**
   * Applies each patch as {@link update} does (`version` + 1, `updated_at`),
   * a multi-row UPDATE per chunk of rows with the same fields; each id once,
   * and every id must be a placement of the project.
   */
  updateMany(
    projectId: ProjectId,
    patches: readonly { id: PlacementId; patch: PlacementPatch }[],
  ): Promise<void>;
  /** Ordered by `(element_id, generation, process_ref)`. */
  list(
    projectId: ProjectId,
    filter: PlacementFilter,
    page: { after?: readonly [string, number, string] | undefined; limit: number },
  ): Promise<PlacementRecord[]>;
}

export interface PlacementAssertionRepo {
  insert(a: PlacementAssertionRecord): Promise<void>;
  /** Inserts the rows as {@link insert} does, a multi-row INSERT per chunk of rows. */
  insertMany(rows: readonly PlacementAssertionRecord[]): Promise<void>;
  /** The assertions of every placement of the chain, ordered by seq. */
  listForChain(
    projectId: ProjectId,
    valueChainId: ValueChainId,
  ): Promise<StoredPlacementAssertion[]>;
  /** The assertions of these placements, ordered by seq. */
  listForPlacements(
    projectId: ProjectId,
    ids: readonly PlacementId[],
  ): Promise<StoredPlacementAssertion[]>;
}

// --------------------------------------- auto-accept rules (owner decision 19)

/** The immutable head row of an auto-accept rule. */
export interface AutoAcceptRuleRecord {
  id: AutoAcceptRuleId;
  projectId: ProjectId;
  kind: AutoAcceptKind;
  createdBy: PrincipalId;
  /** Seq of `auto_accept_rule.created`: the creation order. */
  seq: number;
}

/** One revision of an auto-accept rule (every create, edit, enable and disable). */
export interface AutoAcceptRuleRevisionRecord {
  projectId: ProjectId;
  ruleId: AutoAcceptRuleId;
  kind: AutoAcceptKind;
  revision: number;
  name: string;
  enabled: boolean;
  tier: AutoAcceptTier;
  minConfidence: number;
  note: string | null;
  relationType: AutoAcceptRelationType | null;
  agentPrincipalId: PrincipalId | null;
  llmModel: string | null;
  includeAdHoc: boolean;
  /** Whose proposals (M6 S2c-3): agents', or the rule tier's of unique calls from derived models. */
  proposedBy: AutoAcceptProposer;
  /** A rule for derived calls: the caller's declared derivation (`none`: no kind declared). */
  derivedKind: AutoAcceptDerivedKind | null;
  /** A rule for converted calls: the converter, matched exactly. */
  converter: string | null;
  /** The author: decisions of this revision are recorded under this principal. */
  principalId: PrincipalId;
  clientId: string | null;
  /** Rules are written by humans only (DB check). */
  sourceKind: 'human';
  seq: number;
}

/** A revision as read back: with the author's handle and the time it was written. */
export interface StoredAutoAcceptRuleRevision extends AutoAcceptRuleRevisionRecord {
  handle: string;
  createdAt: Date;
}

/** A rule at its head revision, with its head row. */
export interface AutoAcceptRuleHead extends StoredAutoAcceptRuleRevision {
  createdBy: PrincipalId;
  createdByHandle: string;
  /** Seq of the rule's creation (its order among the rules). */
  ruleSeq: number;
  ruleCreatedAt: Date;
}

export interface AutoAcceptRuleRepo {
  insertRule(r: AutoAcceptRuleRecord): Promise<void>;
  insertRevision(r: AutoAcceptRuleRevisionRecord): Promise<void>;
  /**
   * Every rule at its head revision, in creation order; `enabledOnly` keeps
   * the rules whose head is enabled.
   */
  heads(
    projectId: ProjectId,
    filter?: { kind?: AutoAcceptKind; enabledOnly?: boolean },
  ): Promise<AutoAcceptRuleHead[]>;
  /** A rule with every revision, oldest first. */
  find(
    projectId: ProjectId,
    ruleId: AutoAcceptRuleId,
  ): Promise<{ head: AutoAcceptRuleHead; revisions: StoredAutoAcceptRuleRevision[] } | null>;
  /** Every revision of these rules, by rule and revision. */
  revisions(
    projectId: ProjectId,
    ruleIds: readonly AutoAcceptRuleId[],
  ): Promise<StoredAutoAcceptRuleRevision[]>;
}

/**
 * An answer to an open question (`open_question_answer`, M6 S5a): the text
 * in `text`, or, for a relation or placement subject, the human note it was
 * recorded as (`noteAssertionId`); an outside mark (kind
 * `outside-landscape`, S5c-1) may have neither.
 */
export interface OpenQuestionAnswerRecord {
  id: OpenQuestionAnswerId;
  projectId: ProjectId;
  /** The answered item's id (`q-` + 16 hex). */
  questionId: string;
  subjectType: OpenQuestionSubjectType;
  subjectId: string;
  /** The answered item's kind. */
  questionKind: OpenQuestionKind;
  /** The answered item's question as it was shown (`askedText`). */
  questionText: string;
  /** The subject's version when it was answered (`subjectVersion`); `null` where it has none. */
  subjectVersion: string | null;
  kind: OpenQuestionAnswerKind;
  text: string | null;
  /** A relation assertion (`asr_…`) or placement assertion (`pas_…`) of kind `note`. */
  noteAssertionId: AssertionId | PlacementAssertionId | null;
  principalId: PrincipalId;
  sourceKind: 'human';
  /** Seq of the `open_question.answered` event. */
  seq: number;
}

/**
 * The withdrawal of an outside mark (`open_question_answer_withdrawal`, M6
 * S5c-1): humans only; `seq` of the `open_question.answer_withdrawn` event.
 */
export interface OpenQuestionAnswerWithdrawalRecord {
  answerId: OpenQuestionAnswerId;
  projectId: ProjectId;
  principalId: PrincipalId;
  sourceKind: 'human';
  seq: number;
}

/**
 * An answer as read back: with its text resolved (a note answer's note
 * text; `null` for an outside mark without a note), the handle, the time
 * and its withdrawal. An answer recorded before M6 S7 has no question
 * (`questionKind` and `questionText` are `null`, and so is its
 * `subjectVersion`): the dialog promised then that it stays with its
 * question and the export, so no claim ever carries it and no judgement uses
 * it; who may read the questions reads it with them, as every answer.
 */
export interface StoredOpenQuestionAnswer extends Omit<
  OpenQuestionAnswerRecord,
  'questionKind' | 'questionText'
> {
  questionKind: OpenQuestionKind | null;
  questionText: string | null;
  /** `text`, or the text of the note it was recorded as. */
  answerText: string | null;
  handle: string;
  createdAt: Date;
  /** The withdrawal of an outside mark, with the withdrawing principal's handle. */
  withdrawal: { seq: number; principalId: PrincipalId; handle: string; createdAt: Date } | null;
}

export interface OpenQuestionAnswerRepo {
  insert(row: OpenQuestionAnswerRecord): Promise<void>;
  /** Records a withdrawal (an outside mark's „Rückgängig“). */
  withdraw(row: OpenQuestionAnswerWithdrawalRecord): Promise<void>;
  /** Every answer of the project, oldest first, with the note texts and withdrawals resolved. */
  list(projectId: ProjectId): Promise<StoredOpenQuestionAnswer[]>;
}

/**
 * A model amendment (`model_amendment`, M6 §4.8 c, S5c-2): humans only;
 * `seq` of the `model.amended` event. Live while it has no withdrawal.
 */
export interface ModelAmendmentRecord {
  id: ModelAmendmentId;
  projectId: ProjectId;
  modelId: ModelId;
  /** The element whose field is written (for `message-name` the message or signal). */
  elementId: string;
  /** The endpoint the form was opened from, when the amendment is keyed by its message or signal. */
  viaElementId: string | null;
  op: AmendmentOp;
  /** The value the base revision reads (`''` for no call target, `null` for no name or documentation). */
  before: string | null;
  after: string;
  /** The uploaded revision `before` was read from. */
  baseRevisionId: RevisionId;
  supersedesId: ModelAmendmentId | null;
  principalId: PrincipalId;
  clientId: string | null;
  sourceKind: 'human';
  seq: number;
}

/** The end of an amendment (`model_amendment_withdrawal`): humans only. */
export interface ModelAmendmentWithdrawalRecord {
  amendmentId: ModelAmendmentId;
  projectId: ProjectId;
  reason: AmendmentWithdrawalReason;
  principalId: PrincipalId;
  sourceKind: 'human';
  /** Seq of the `model.amendment_withdrawn` (withdrawn) or `model.amended` (superseded) event. */
  seq: number;
}

/** An amendment as read back: with its model, the handle, the time and its end. */
export interface StoredModelAmendment extends ModelAmendmentRecord {
  modelKey: string;
  /** The model's `deleted_seq`: set while it is deleted. */
  modelDeletedSeq: number | null;
  handle: string;
  createdAt: Date;
  withdrawal: {
    reason: AmendmentWithdrawalReason;
    seq: number;
    principalId: PrincipalId;
    handle: string;
    createdAt: Date;
  } | null;
}

export interface ModelAmendmentRepo {
  insert(rows: readonly ModelAmendmentRecord[]): Promise<void>;
  /** Ends live amendments (one row each). */
  withdraw(rows: readonly ModelAmendmentWithdrawalRecord[]): Promise<void>;
  /** Every amendment of the project, or of one model, oldest first (by seq, then id). */
  list(projectId: ProjectId, filter?: { modelId?: ModelId }): Promise<StoredModelAmendment[]>;
}

export interface RevisionTrustReviewRepo {
  /** Records reviews (one per revision; the database refuses a second and a classified revision). */
  insert(rows: readonly RevisionTrustReviewRecord[]): Promise<void>;
}

export interface ModelIdentityRepo {
  /**
   * Appends a row (the database refuses a second row of one seq or one
   * stored revision, and one that does not match its revision, its event or,
   * for unchanged bytes, the revision the live model keeps them as).
   */
  insert(row: ModelIdentityRecord): Promise<void>;
  /** The newest row of each of the models (live or deleted), by model id; models without one are missing. */
  newest(projectId: ProjectId, modelIds: readonly ModelId[]): Promise<Map<ModelId, ModelIdentity>>;
}

export interface FindingRepo {
  replace(projectId: ProjectId, findings: readonly Finding[]): Promise<void>;
  list(projectId: ProjectId): Promise<Finding[]>;
}

export interface EventRepo {
  /** Allocates the next seq (`UPDATE project SET last_seq = last_seq + 1 RETURNING`) and appends. */
  append(projectId: ProjectId, event: EventInput): Promise<number>;
  /**
   * Appends the events in order, as many {@link append} calls would: one
   * `UPDATE project SET last_seq = last_seq + n` allocates their dense seqs,
   * a multi-row INSERT per chunk writes them; returns the seqs in order.
   */
  appendMany(projectId: ProjectId, events: readonly EventInput[]): Promise<number[]>;
  list(projectId: ProjectId, page: { afterSeq: number; limit: number }): Promise<EventRecord[]>;
}

/** Repositories bound to one transaction. */
/** A one-time step a migration left to the server (`pending_start_step`). */
export type StartStep = 'requeue-noted-pairs' | 'offer-release';

export interface StartStepRepo {
  /** The projects the step still has to run on, by id. */
  pending(step: StartStep): Promise<ProjectId[]>;
  /** Takes the project off the step's list; `false` when it was off already. */
  finish(projectId: ProjectId, step: StartStep): Promise<boolean>;
}

export interface Tx {
  projects: ProjectRepo;
  principals: PrincipalRepo;
  memberships: MembershipRepo;
  agentTokens: AgentTokenRepo;
  models: ModelRepo;
  revisions: RevisionRepo;
  facts: FactRepo;
  relations: RelationRepo;
  assertions: AssertionRepo;
  tasks: TaskRepo;
  submissions: SubmissionRepo;
  noLinks: NoLinkRepo;
  valueChains: ValueChainRepo;
  valueChainRevisions: ValueChainRevisionRepo;
  valueChainSteps: ValueChainStepRepo;
  placements: PlacementRepo;
  placementAssertions: PlacementAssertionRepo;
  placementInputs: PlacementInputRepo;
  autoAcceptRules: AutoAcceptRuleRepo;
  openQuestionAnswers: OpenQuestionAnswerRepo;
  amendments: ModelAmendmentRepo;
  trustReviews: RevisionTrustReviewRepo;
  identities: ModelIdentityRepo;
  findings: FindingRepo;
  events: EventRepo;
  startSteps: StartStepRepo;
}

export interface Store {
  /** A read-only snapshot (REPEATABLE READ): every read sees one state. */
  read<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
  /** One read-write transaction; rolled back if `fn` throws. */
  write<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
}

// ------------------------------------------------------- analysis (libraries)

/** Facts of one file, as the extractor returns them. */
export interface Extracted {
  factsVersion: string;
  engine: Engine | null;
  processes: ProcessInfo[];
  facts: Fact[];
  messageFlows: MessageFlowInfo[];
  /**
   * Pools without a process and subprocesses without content (M6 §3.12);
   * `null` only where stored facts stand for their bytes and were stored
   * before the server read the boxes.
   */
  emptyBoxes: EmptyBox[] | null;
  /**
   * The extractor's non-fatal observations, in its order (at most 100 plus
   * `too-many-warnings`; messages up to 1,000 characters). The import and
   * PUT results carry them cut and capped (M6 S1); each revision stores them
   * cut (M6 S2a, `extract_warnings`).
   */
  warnings: ExtractWarning[];
}

/**
 * Why a file was rejected (BpmnInputError codes of `@analyzr/bpmn-facts`);
 * `encoding` where a `not-xml` rejection's cause is the encoding (`utf-16`,
 * `not-utf-8`).
 */
export type ExtractFailure = { code: string; message: string; encoding?: string };

export type ExtractOutcome = { ok: true; value: Extracted } | { ok: false; error: ExtractFailure };

/**
 * The result of {@link AnalysisPort.amend}: the bytes with the applied
 * amendments spliced in (the input bytes when none applies), one outcome
 * per amendment in input order, and the facts of the result.
 */
export interface Amended {
  xml: Uint8Array;
  outcomes: LibraryAmendmentOutcome[];
  extracted: Extracted;
}

export type AmendOutcome = { ok: true; value: Amended } | { ok: false; error: ExtractFailure };

export type ReadAmendableOutcome =
  { ok: true; value: AmendableDocument } | { ok: false; error: ExtractFailure };

export type { AmendableDocument, LibraryAmendment, LibraryAmendmentOutcome };

/** Output of the rule tier. */
export interface RuleOutput {
  relations: DerivedRelation[];
  findings: Finding[];
}

/**
 * The deterministic libraries (CONCEPT §7): fact extraction and the rule
 * tier. Rejections of hostile or malformed input come back as values; any
 * other error is a bug and propagates.
 */
export interface AnalysisPort {
  extract(xml: Uint8Array, modelKey: string): Promise<ExtractOutcome>;
  /**
   * The facts version {@link extract} writes (`FACTS_VERSION`), over which
   * {@link factsHash} hashes: stored facts of another version are extracted
   * again before they stand for their bytes in a new revision.
   */
  readonly factsVersion: string;
  factsHash(facts: readonly Fact[]): string;
  /**
   * Stored facts with what the model's empty boxes add to them, as
   * {@link extract} adds it: for a model stored before the facts had it.
   */
  withEmptyBoxes(modelKey: string, facts: readonly Fact[], boxes: readonly EmptyBox[]): Fact[];
  runRules(projectFacts: ProjectFacts): RuleOutput;
  /**
   * The candidate pass over a landscape version (owner decision 36, „Budget
   * + Worker“): candidate pairs in both directions (claim input, CONCEPT §3)
   * without a focus model and around each one, and what the partner bound
   * left out. Off the event loop within CPU-time and memory limits, once per
   * version ({@link PassRequest}) however many reads wait for it, and kept
   * within a byte bound. A pass past its limits is `unavailable`, never an
   * error: the reads that need it say so. Passes wait for their worker in a
   * bounded queue, and a request waits for all the passes it asks for within
   * one budget from its first wait, else they are `server-busy` (blind
   * reviews 12, 14 and 15); a claim waits within it for room in a full
   * queue too ({@link PassRequest.whenFull}, blind review 18). Never call it
   * inside a transaction: a use case computes its passes before
   * (`head-passes.ts`) and reads them in
   * the transaction with {@link cachedCandidatePass}.
   */
  candidatePass(request: PassRequest): Promise<CandidatePassOutcome>;
  /**
   * The kept pass of `version` (or its refusal `too-complex`), `undefined`
   * where none is kept: never computes, never waits, so a transaction may
   * read it.
   */
  cachedCandidatePass(version: string): CandidatePassOutcome | undefined;
  /** Validates proposed pairs against the head facts and computes their tier. */
  pairAssessor(projectFacts: ProjectFacts): (pair: PairQuery) => PairAssessment;
  /**
   * Model amendments (M6 §4.8 c): splices the amendments (in seq order) into
   * `xml` byte-preserving and extracts the result; an amendment whose result
   * would not read exactly the intended change is refused, the others are
   * applied. Deterministic in its bytes.
   */
  amend(
    xml: Uint8Array,
    amendments: readonly LibraryAmendment[],
    modelKey: string,
  ): Promise<AmendOutcome>;
  /** What an amendment of `xml` can key, beyond facts v1 (message ids, `caseRef`, expressions). */
  readAmendable(xml: Uint8Array, modelKey: string): Promise<ReadAmendableOutcome>;
  /** The value an amendment stores: sanitized like the field's fact, refused instead of cut. */
  normalizeAmendmentValue(op: AmendmentOp, raw: string): NormalizedAmendmentValue;
}

export type { PairAssessment, PairQuery };

/** What the partner bound left out of a pass (owner decision 36, „Nach Ähnlichkeit, ausweisen“). */
export interface PassBounds {
  /** The landscape's partner bound: partners per endpoint besides its rule-tier ones. */
  readonly partnersPerEndpoint: number;
  /** The endpoints the landscape ranks (the pass budget is spread over them). */
  readonly perspectives: number;
  /**
   * Per model key, its endpoints ranked against fewer partners than they are
   * compatible with, and the compatible partners they were not ranked
   * against in all; a model without any is missing.
   */
  readonly byModel: ReadonlyMap<string, { endpoints: number; partners: number }>;
}

/** One candidate pass over a landscape version ({@link AnalysisPort.candidatePass}). */
export interface CandidatePass {
  /** `generateCandidates` without a focus model, in its order. */
  all(): readonly Candidate[];
  /** `generateCandidates` around the model, every basis, in its order (a claim's, a dry run's). */
  around(modelKey: string): readonly Candidate[];
  /** Of {@link around}, those of a basis other than `compatible` (the summary's pairs to judge). */
  own(modelKey: string): readonly Candidate[];
  readonly bounds: PassBounds;
}

/**
 * Why a landscape version has no candidate pass: it took more CPU time or
 * memory than one pass may (`too-complex`, for this version for good), or
 * the server could not give it one in time (`server-busy`, try again
 * later): its thread hardly got the CPU, too many passes waited for the
 * worker, the read waited longer than it may, or a newer head of the
 * project was asked for.
 */
export type CandidatesUnavailable = 'too-complex' | 'server-busy';

/** What a candidate pass is computed from ({@link AnalysisPort.candidatePass}). */
export interface PassRequest {
  /** {@link landscapeVersion}; `null`: none known, computed for this call only and not kept. */
  readonly version: string | null;
  /**
   * The landscape's facts: at hand (a dry run's would-be landscape), or read
   * when the pass starts (a project's head; `null` when the head is no
   * longer `version`: the pass is then read from another reader's head, or
   * not computed).
   */
  readonly facts: ProjectFacts | (() => Promise<ProjectFacts | null>);
  /**
   * A project's head as of its event `seq`: a queued pass of an older head is
   * dropped once every project that asked for it (projects of one landscape
   * version share its pass) asked for a newer head, and an older head than
   * one already asked for is not computed (blind review 14).
   */
  readonly head?: { readonly project: ProjectId; readonly seq: number };
  /**
   * What a read of a version no pass is under way for does when the queue
   * has no room: `busy` (the default) is `server-busy` at once, as reads, dry
   * runs and the writes on the open questions are; `wait` waits for room
   * within the read's wait for its pass, then queues it (a claim, the
   * owner's „Server wartet auch dann“ of blind review 18).
   */
  readonly whenFull?: 'busy' | 'wait';
}

export type CandidatePassOutcome =
  { ok: true; pass: CandidatePass } | { ok: false; reason: CandidatesUnavailable };

/**
 * A landscape version's name for {@link AnalysisPort.candidatePass}: the
 * sorted `modelKey=hash` of its models, whatever their order, each with the
 * hash of the facts it holds ({@link RevisionRepo.heldHashes}), never the one
 * its judgements name; `null` where a model's hash is unknown.
 */
export function landscapeVersion(
  models: Iterable<string>,
  hashes: ReadonlyMap<string, string>,
): string | null {
  const parts: string[] = [];
  for (const key of models) {
    const hash = hashes.get(key);
    if (hash === undefined) return null;
    parts.push(`${key}=${hash}`);
  }
  return parts.sort().join('\n');
}

/** {@link landscapeVersion} of a project's head: every live model with the facts its head holds. */
export async function headLandscapeVersion(
  tx: { revisions: Pick<RevisionRepo, 'heldHashes'> },
  projectId: ProjectId,
): Promise<string> {
  const hashes = await tx.revisions.heldHashes(projectId);
  return landscapeVersion(hashes.keys(), hashes) ?? '';
}

/** A subscription to "work was queued" in some projects (LISTEN/NOTIFY). */
export interface WorkSubscription {
  /**
   * Resolves `true` when a task is queued in one of the projects, `false`
   * after `timeoutMs` or when `signal` aborts. Call {@link close} afterwards.
   */
  wait(timeoutMs: number, signal?: AbortSignal): Promise<boolean>;
  close(): void;
}

export interface Notifier {
  /**
   * Subscribes before the caller counts, so no wake-up is lost in between.
   * `owner` (the caller's principal) bounds the concurrent waits of one
   * caller, so one credential cannot take every waiting slot.
   */
  subscribe(projectIds: readonly ProjectId[], owner: string): Promise<WorkSubscription>;
}

export interface Clock {
  now(): Date;
}
