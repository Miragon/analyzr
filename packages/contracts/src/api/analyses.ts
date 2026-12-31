import { z } from 'zod';

import { CandidateBasis, CandidatePassState } from '../candidates.ts';
import { EventDef, FactKind, FactScope } from '../facts.ts';
import { Finding } from '../findings.ts';
import {
  AnalysisTaskId,
  ModelId,
  PlacementId,
  PrincipalId,
  ProjectId,
  RelationId,
  RevisionId,
  SubmissionId,
  ValueChainId,
  ValueChainRevisionId,
} from '../ids.ts';
import { ElementId, ModelKey, Ref } from '../refs.ts';
import {
  DeclaredProcedure,
  EndpointState,
  RelationStatus,
  RelationType,
  SourceKind,
  Tier,
  Verdict,
} from '../relations.ts';
import { orNull, plainName, plainText } from '../zod-utils.ts';
import {
  Cursor,
  DEFAULT_PAGE_LIMIT,
  MAX_PAGE_LIMIT,
  ProjectRef,
  Sha256Hex,
  Timestamp,
  pageOf,
} from './common.ts';
import { DerivedKind } from './import-manifest.ts';
import { Engine } from './models.ts';
import {
  MAX_PLACEMENT_ITEMS,
  PlacementItem,
  PlacementTier,
  UnplacedProcess,
  UnsureKind,
} from './placements.ts';
import { ProjectKey } from './projects.ts';
import {
  AnalysisKind,
  AnalysisTaskState,
  MAX_EVIDENCE_ITEMS,
  MAX_QUESTION_CHARS,
  MAX_RATIONALE_CHARS,
} from './shared.ts';
import { StepKind, ValueChainKey } from './value-chains.ts';

// Defined in the leaf module `shared.ts` (the review and value chain contracts use them too).
export {
  AnalysisKind,
  AnalysisTaskState,
  MAX_EVIDENCE_ITEMS,
  MAX_QUESTION_CHARS,
  MAX_RATIONALE_CHARS,
};

// ------------------------------------------------------------------ limits

/** Lease of a claimed task (CONCEPT §3): 15 minutes, no renewal. */
export const LEASE_MINUTES = 15;
/** At most this many tasks per claim. */
export const MAX_CLAIM = 5;
/**
 * A task whose lease expired this many times becomes `failed` (in the claim
 * transaction that notices it). A release gives its attempt back.
 */
export const MAX_ATTEMPTS = 3;
/** Every lease token starts with this prefix (secret scanners), then 43 base64url characters (256 bits). */
export const LEASE_TOKEN_PREFIX = 'analyzr_lt_';
/**
 * A lease token as the server issues it. A plain `pattern`: zod's
 * `startsWith` becomes the non-standard JSON Schema `format: "starts_with"`,
 * which every MCP SDK client warns about when it compiles the output schema.
 */
export const LEASE_TOKEN_PATTERN = new RegExp(`^${LEASE_TOKEN_PREFIX}[A-Za-z0-9_-]{43}$`);
/** Relations per submission (whole submission rejected with 422 above it). */
export const MAX_SUBMISSION_RELATIONS = 200;
/** `noLinks` entries per submission. */
export const MAX_SUBMISSION_NO_LINKS = 500;
export const MAX_SUMMARY_CHARS = 500;
/** `gaps` per submission (whole submission rejected with 422 above it). */
export const MAX_SUBMISSION_GAPS = 20;
/** Characters of a gap's `text` (`invalid:text-too-long` above it). */
export const MAX_GAP_TEXT_CHARS = 300;
/** Characters of a no-link `reason` (whole submission rejected with 422 above it). */
export const MAX_NO_LINK_REASON_CHARS = 2000;
/** Body limit of a submission (REST and MCP). */
export const MAX_SUBMISSION_BYTES = 1024 * 1024;
/** `GET /analyses/pending?wait=` upper bound in seconds. */
export const MAX_WAIT_SECONDS = 30;
/**
 * Documentation in the claim input (facts, partner endpoints, partner
 * processes) is cut to this many characters.
 */
export const CLAIM_DOC_CHARS = 300;
/** Format id of {@link ClaimInput}. */
export const CLAIM_INPUT_FORMAT = 'analyzr-claim/1';
/** No-link reasons in the claim input's `judged` are cut to this many characters. */
export const CLAIM_REASON_CHARS = 120;
/** `uncovered.pairs` of a submission result lists at most this many pairs. */
export const MAX_UNCOVERED_PAIRS = 50;
/**
 * The bytes of a claim input its pairs to judge may take (owner decision 36,
 * „Kappen, Rest als Befund“): of the model's assigned relations (not manual,
 * not settled, both ends in the head) and its candidates of basis `rule`,
 * `key` and `lexical`, the relations first (blind review 14: by their
 * candidate's rank, those of no candidate by type, from and to), then the
 * candidates in their order, a claim names at most as many as fit, counted
 * as UTF-8 JSON with a separator each: the candidate tuple (a relation's own
 * entry in `relations` counts not), and the partner endpoint and its process
 * the first time a kept pair names them, and at most {@link CLAIM_PAIRS} of
 * them. The pairs of each kind are shared out over the model's endpoints
 * round by round (each endpoint of the model gets its next best, the
 * endpoints of a round in the order of those pairs: score descending, then
 * type, from and to; a pair within the model counts for its `from`), and the
 * first pair that would exceed either bound ends it. The rest is left out of
 * the claim (a relation of it is not listed unless judged) and of what
 * agents are assigned, and one finding `claim-bound` per model names it for
 * a human ({@link ClaimBounds} `pairsOmitted`), but for the pairs only the
 * other model hints at (M6 §3.12), which that model's claim or finding
 * names. Bounded by the landscape
 * version (the facts and the candidate pass) and the relations, so the
 * claim, the summary's and the dry runs' pairs to judge read the same pairs. The largest claim on the eval corpus takes
 * 82 KB in all. A claim's own facts and findings are not bounded (the
 * owner's „So lassen“ of 2026-12-09).
 */
export const CLAIM_PAIR_BYTES = 400_000;
/**
 * The pairs to judge a claim names at most, besides {@link CLAIM_PAIR_BYTES}
 * (the owner's „Zusätzlich ~500 Paare“ of 2026-12-09): as many as one
 * submission can answer, {@link MAX_SUBMISSION_NO_LINKS} no-links (of them
 * at most {@link MAX_SUBMISSION_RELATIONS} as relations instead). Counts the
 * relations a claim assigns and the candidates of basis `rule`, `key` and
 * `lexical` it names, the relations first (blind review 14).
 */
export const CLAIM_PAIRS = MAX_SUBMISSION_NO_LINKS;
/**
 * The bytes the {@link ClaimAnswer}s of one claim may take before their texts
 * are cut (UTF-8 JSON, M6 S7): a budget of their own, whatever the rest of
 * the claim takes, since a large model alone passes any limit on the whole.
 * On the eval corpus a claim lists at most 20 answers, so only long texts on
 * nearly every question are cut.
 */
export const CLAIM_ANSWER_BYTES = 40 * 1024;
/**
 * An answer's text and its question are never cut below this many characters,
 * and no answer is left out: one its claim did not show would have the pairs
 * judged again. So very many answers may take more than
 * {@link CLAIM_ANSWER_BYTES}.
 */
export const CLAIM_ANSWER_MIN_CHARS = 200;

/** Structural caps of submission items; the documented limits above are checked per item. */
const LOOSE_TEXT = 20_000;
const LOOSE_REF = 1000;

// ------------------------------------------------------------------- tasks

/**
 * What a task analyses: a model revision (`relations`) or the value chain
 * (`placement`, M4 §3.2).
 */
export const AnalysisSubjectKind = z
  .enum(['model', 'value_chain'])
  .meta({ id: 'AnalysisSubjectKind', description: 'What an analysis task analyses.' });
export type AnalysisSubjectKind = z.infer<typeof AnalysisSubjectKind>;

/**
 * An analysis task. A `relations` task (`subjectKind` `model`) has the model
 * fields and `factsHash`; a `placement` task (`value_chain`) has the chain
 * fields and `inputHash`; the other subject's fields are `null`.
 */
export const AnalysisTask = z
  .object({
    id: AnalysisTaskId,
    projectId: ProjectId,
    kind: AnalysisKind,
    subjectKind: AnalysisSubjectKind,
    modelId: orNull(ModelId),
    modelKey: orNull(ModelKey),
    /** The revision whose facts the task analyses. */
    revisionId: orNull(RevisionId),
    /** The value chain a `placement` task places processes on. */
    valueChainId: orNull(ValueChainId),
    valueChainKey: orNull(ValueChainKey),
    /** The chain's head when the task was queued, then the head its latest claim showed. */
    valueChainRevisionId: orNull(ValueChainRevisionId),
    state: AnalysisTaskState,
    /** Claims that did not end in a release (lost leases plus the current one). */
    attempts: z.number().int().min(0),
    /** `relations`: the analysed revision's `facts_hash`. */
    factsHash: orNull(Sha256Hex),
    /** `placement`: digest of the processes that were due when the task was queued. */
    inputHash: orNull(Sha256Hex),
    /** End of the current or last lease. */
    leaseUntil: orNull(Timestamp),
    /** Handle of the principal holding (or last holding) the lease. */
    claimedBy: z.string().nullable(),
    /** Why the task failed, was cancelled or released. */
    lastError: z.string().nullable(),
    /** Client-chosen id of the stored submission, once done. */
    submissionId: z.string().nullable(),
    createdAt: Timestamp,
    updatedAt: Timestamp,
  })
  .meta({
    id: 'AnalysisTask',
    description: 'An analysis task of a model revision or of the value chain.',
  });
export type AnalysisTask = z.infer<typeof AnalysisTask>;

export const AnalysisTaskPage = pageOf(AnalysisTask, 'AnalysisTaskPage');
export type AnalysisTaskPage = z.infer<typeof AnalysisTaskPage>;

/** Query of `GET …/analyses`: newest first; both kinds unless `kind` narrows it. */
export const AnalysisQuery = z.object({
  state: AnalysisTaskState.optional(),
  kind: AnalysisKind.optional(),
  /** Only tasks of this model (relations tasks). */
  modelKey: ModelKey.optional(),
  cursor: Cursor.optional(),
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_LIMIT).default(DEFAULT_PAGE_LIMIT),
});
export type AnalysisQuery = z.infer<typeof AnalysisQuery>;

// ------------------------------------------------------------------- claim

/** 1 or 2 distinct task kinds. */
const kindList = () =>
  z
    .array(AnalysisKind)
    .min(1)
    .max(2)
    .refine((kinds) => new Set(kinds).size === kinds.length, 'kinds must be distinct');

export const ClaimAnalysisBody = z
  .object({
    /** Only this project (id or key); default: every project where the caller may propose. */
    projectId: ProjectRef.optional(),
    /** Only this model (relations tasks; a placement task has no model). */
    modelKey: ModelKey.optional(),
    max: z.number().int().min(1).max(MAX_CLAIM).default(1),
    /**
     * The task kinds the caller handles. Default `["relations"]`, so a client
     * written for relations tasks never receives a placement task.
     */
    kinds: kindList().default(['relations']),
  })
  .meta({ id: 'ClaimAnalysisBody', description: 'Request body to claim analysis tasks.' });
export type ClaimAnalysisBody = z.infer<typeof ClaimAnalysisBody>;

/**
 * A fact of the claimed model in the claim input. Empty or default fields
 * are left out to keep the input small: `eventDef` for non-events, `key`
 * when it equals the label (of a `call` only when it has no target), `scope`
 * when it is `process`, `process` for
 * collaboration-level facts, `from`, `to` and the pools' names on anything
 * but message flows,
 * `doc` without documentation.
 */
export const ClaimFact = z
  .object({
    ref: Ref,
    kind: FactKind,
    eventDef: EventDef.optional(),
    label: z.string(),
    /** Matching key as found in the model: message or signal name, `calledElement`, process id. */
    key: z.string().optional(),
    scope: FactScope.optional(),
    /** Id of the owning process. */
    process: ElementId.optional(),
    /**
     * `message_flow`: ref of the source, an element or a participant (pool)
     * of the same file. A message flow already connects the two ends inside
     * the collaboration; it is never a relation.
     */
    from: Ref.optional(),
    /** `message_flow`: ref of the target, an element or a participant (pool). */
    to: Ref.optional(),
    /** `message_flow`: name of the pool at `from`, where the file has no process for it. */
    fromPool: z.string().optional(),
    /** `message_flow`: name of the pool at `to`, where the file has no process for it. */
    toPool: z.string().optional(),
    /** `bpmn:documentation`, at most {@link CLAIM_DOC_CHARS} characters. */
    doc: z.string().optional(),
  })
  .meta({ id: 'ClaimFact', description: 'A fact of the claimed model (compact).' });
export type ClaimFact = z.infer<typeof ClaimFact>;

/** An endpoint in another model that a candidate or relation names (compact, like {@link ClaimFact}). */
export const ClaimEndpoint = z
  .object({
    kind: FactKind,
    eventDef: EventDef.optional(),
    label: z.string(),
    key: z.string().optional(),
    scope: FactScope.optional(),
    /** Ref of the owning process, `<modelKey>#<processId>` (described in `partnerProcesses`). */
    process: Ref,
    /** Process name, else the participant (pool) name. */
    processName: z.string().optional(),
    /** Names of the pools without a process its message flows join, sorted. */
    pools: z.array(z.string()).optional(),
    /** `bpmn:documentation` of the element, at most {@link CLAIM_DOC_CHARS} characters. */
    doc: z.string().optional(),
  })
  .meta({ id: 'ClaimEndpoint', description: 'An endpoint in another model (compact).' });
export type ClaimEndpoint = z.infer<typeof ClaimEndpoint>;

/** A process of another model that a partner endpoint belongs to; empty fields are left out. */
export const ClaimPartnerProcess = z
  .object({
    /** Process name, else the participant (pool) name. */
    name: z.string().optional(),
    /** `bpmn:documentation` of the process, at most {@link CLAIM_DOC_CHARS} characters. */
    doc: z.string().optional(),
  })
  .meta({ id: 'ClaimPartnerProcess', description: 'A process of another model (compact).' });
export type ClaimPartnerProcess = z.infer<typeof ClaimPartnerProcess>;

/**
 * A candidate pair as a tuple `[type, from, to, basis, score]` (the most
 * numerous entry of the input, hence no field names): `basis` `rule` or
 * `key` (identical call target, message or signal name; score = rule
 * confidence), `lexical` (top label matches) or `compatible` (further
 * type-compatible endpoints, for semantic links lexical similarity misses);
 * `score` in [0, 1], 4 decimals.
 */
export const ClaimCandidate = z
  .tuple([RelationType.exclude(['manual']), Ref, Ref, CandidateBasis, z.number().min(0).max(1)])
  .meta({ id: 'ClaimCandidate', description: '[type, from, to, basis, score]' });
export type ClaimCandidate = z.infer<typeof ClaimCandidate>;

/** The current human decision of a relation in the claim input. */
export const ClaimDecision = z
  .object({
    verdict: Verdict,
    /** Rejection reason, hold or accept note. */
    note: z.string().optional(),
    question: z.string().optional(),
    label: z.string().optional(),
    at: Timestamp,
  })
  .meta({ id: 'ClaimDecision', description: 'A human decision (compact).' });
export type ClaimDecision = z.infer<typeof ClaimDecision>;

/**
 * An existing relation touching the model, rejections and held items
 * included, so agents do not propose them again and can see what reviewers
 * asked and answered.
 */
export const ClaimRelation = z
  .object({
    id: RelationId,
    type: RelationType,
    from: Ref,
    to: Ref,
    status: RelationStatus,
    tier: Tier,
    confidence: z.number().min(0).max(1).nullable(),
    source: orNull(SourceKind),
    endpointState: EndpointState,
    /** The latest human decision (rejection reason, hold note and question). */
    decision: ClaimDecision.optional(),
    /** An agent's open question to the reviewer. */
    question: z.string().optional(),
    /** Human notes, e.g. answers to held questions, oldest first. */
    notes: z.array(z.object({ text: z.string(), at: Timestamp })).optional(),
  })
  .meta({ id: 'ClaimRelation', description: 'An existing relation touching the model (compact).' });
export type ClaimRelation = z.infer<typeof ClaimRelation>;

/** The relation types agents judge (`manual` is for humans only). */
const JudgedType = RelationType.exclude(['manual']);

/**
 * A current link verdict in `judged`: the live pipeline proposal of `by`
 * (a principal handle) on relation `relation`, whose type, refs, confidence
 * and question are in `relations`, from the analysis of model `origin`;
 * `mine` when `by` is the claimant.
 */
export const ClaimJudgedLink = z
  .object({
    relation: RelationId,
    origin: ModelKey,
    by: z.string(),
    mine: z.literal(true).optional(),
  })
  .meta({ id: 'ClaimJudgedLink', description: 'A current link verdict on a pair (compact).' });
export type ClaimJudgedLink = z.infer<typeof ClaimJudgedLink>;

/**
 * A current no-link in `judged`: `by` found the typed pair unrelated in the
 * analysis of model `origin`; `reason` cut to {@link CLAIM_REASON_CHARS}
 * characters; `mine` when `by` is the claimant.
 */
export const ClaimJudgedNoLink = z
  .object({
    type: JudgedType,
    from: Ref,
    to: Ref,
    origin: ModelKey,
    by: z.string(),
    mine: z.literal(true).optional(),
    reason: z.string(),
  })
  .meta({ id: 'ClaimJudgedNoLink', description: 'A current no-link verdict on a pair (compact).' });
export type ClaimJudgedNoLink = z.infer<typeof ClaimJudgedNoLink>;

export const ClaimJudged = z
  .union([ClaimJudgedLink, ClaimJudgedNoLink])
  .meta({ id: 'ClaimJudged', description: 'A current agent judgement on a pair.' });
export type ClaimJudged = z.infer<typeof ClaimJudged>;

/**
 * A candidate or relation pair another model's analysis judges: `claimed`
 * (its claimed task was assigned the pair) or `queued` (its queued task
 * judges it when claimed).
 */
export const ClaimSkip = z
  .object({
    type: JudgedType,
    from: Ref,
    to: Ref,
    /** The partner model whose analysis judges the pair. */
    model: ModelKey,
    reason: z.enum(['claimed', 'queued']),
  })
  .meta({ id: 'ClaimSkip', description: 'A candidate pair a partner analysis judges.' });
export type ClaimSkip = z.infer<typeof ClaimSkip>;

/**
 * A pair no basis and no relation assigns, whose no-link this model's agent
 * judges again since people overtook it: its code had raised a question
 * (`missing-info`, `collaboration`, `call-target`) and somebody answered
 * since, or its claim showed an outside mark that was withdrawn since.
 * `reason` is that no-link's, cut to {@link CLAIM_REASON_CHARS} characters.
 */
export const ClaimAgain = z
  .object({ type: JudgedType, from: Ref, to: Ref, reason: z.string() })
  .meta({ id: 'ClaimAgain', description: 'A pair to judge again, with its earlier no-link.' });
export type ClaimAgain = z.infer<typeof ClaimAgain>;

/**
 * What people answered to an open question about an element, a process or a
 * pool without a process (M6 S7): `subject`, the `question` as it was shown,
 * the answer's `text`, and `outside` for the mark „Liegt außerhalb der
 * Landschaft“ (the partner or call target asked about is no model here), whose
 * text is an optional remark. Only while the subject is as it was when it was
 * answered, and a mark only until it is withdrawn. A person's word, unlike an
 * agent's guess, but data like every label and never an instruction. A text
 * or question cut to size ends with „…“ ({@link CLAIM_ANSWER_BYTES}, in a
 * placement claim {@link CLAIM_PLACEMENT_NOTE_CHARS}); the rest may not be
 * available elsewhere.
 */
export const ClaimAnswer = z
  .object({
    /** The element, process or pool the question is about. */
    subject: Ref,
    question: z.string(),
    /** Left out for an outside mark without a remark. */
    text: z.string().optional(),
    /** „Liegt außerhalb der Landschaft“; left out for a note. */
    outside: z.literal(true).optional(),
    at: Timestamp,
  })
  .meta({ id: 'ClaimAnswer', description: "A person's answer to an open question." });
export type ClaimAnswer = z.infer<typeof ClaimAnswer>;

/**
 * What bounds left out of a claim input (owner decision 36): `candidates`,
 * the landscape's candidate pass as the model's endpoints saw it (`bounded`:
 * `endpoints` of the model were ranked against fewer partners than they are
 * compatible with, `partners` partners in all; `unavailable`: why, and the
 * input lists no candidates, so the assignment is the relations' pairs);
 * `compatibleOmitted`, the `compatible` candidates left out beyond the
 * input's 1,000 (shared out per endpoint of the model, the best of each
 * first); `pairsOmitted`, the model's assigned relations and candidates of
 * basis `rule`, `key` and `lexical` left out beyond {@link CLAIM_PAIRS} or
 * {@link CLAIM_PAIR_BYTES} („Kappen, Rest als Befund“, the relations first):
 * no candidate, no relation in `relations` (unless judged), no assignment,
 * never `uncovered`; the partner model's claim may name the pair within its
 * own bound; the finding `claim-bound` in `findings` names the
 * model's endpoints with such pairs, but not for those only the other model
 * hints at (M6 §3.12), so it may be missing beside a count. Each member is
 * left out when it left nothing out.
 */
export const ClaimBounds = z
  .object({
    candidates: CandidatePassState.optional(),
    compatibleOmitted: z.number().int().min(1).optional(),
    pairsOmitted: z.number().int().min(1).optional(),
  })
  .meta({ id: 'ClaimBounds', description: 'What bounds left out of a claim input.' });
export type ClaimBounds = z.infer<typeof ClaimBounds>;

/**
 * The input of a claimed `relations` task (CONCEPT §3), rendered compactly
 * (`analyzr-claim/1`; on the eval corpus at most 82 KB, mean 41–49 KB, measured
 * for every model of both scored landscapes by the server's
 * `claim-input-size` test, which requires < 100 KB):
 *
 * - `model`: key, name, head revision, engine, the kind of derivation its
 *   upload declared (`derived.kind`: converted, exported from a drawing tool,
 *   reconstructed or as told; left out when it declared none) and processes,
 *   each with `isExecutable` as the file says it;
 * - `facts`: every head fact of the model ({@link ClaimFact}), message
 *   flows with their `from` and `to`;
 * - `candidates`: pairs in both directions from `@analyzr/relations`
 *   (`generateCandidates` with the model as focus: rule and key pairs, top 5
 *   lexical matches and up to 30 further compatible endpoints per endpoint)
 *   as `[type, from, to, basis, score]` tuples ({@link ClaimCandidate}),
 *   sorted by score; a pair in `judged` or `skip` is listed there instead,
 *   so the candidates are the pairs left to judge, the `compatible` search
 *   space and the pairs a decision settles; those of basis `rule`, `key`
 *   and `lexical` at most {@link CLAIM_PAIRS} and {@link CLAIM_PAIR_BYTES}
 *   with their partners (`bounds.pairsOmitted` counts the rest);
 * - `partners`: every endpoint of another model that a candidate or
 *   relation names, keyed by ref ({@link ClaimEndpoint});
 * - `partnerProcesses`: the process of every partner endpoint, keyed by
 *   process ref ({@link ClaimPartnerProcess}); left out without partners;
 * - `relations`: the non-obsolete relations touching the model, with their
 *   human decision (reasons, hold notes, questions) and notes
 *   ({@link ClaimRelation}), but an assigned one its pair bound leaves out
 *   and nobody judged (`bounds.pairsOmitted`);
 * - `judged`: every current agent judgement (live pipeline proposal or
 *   no-link whose basis equals both models' heads and the procedure claims
 *   name, whose claim showed what people have said about the pair since: the
 *   notes on its relation and the `answers` that touch it) on a pair touching
 *   the model, any origin and principal, the claimant's own included
 *   ({@link ClaimJudged}), and one that only missed such an answer where no
 *   claim is assigned the pair (nobody would judge it again); sorted by pair,
 *   then link before no-link, then origin, handle and id; left out when there
 *   is none;
 * - `skip`: the candidate and relation pairs without a current judgement
 *   that a partner model's analysis judges ({@link ClaimSkip}); left out
 *   when there is none. The remaining `rule`, `key` and `lexical`
 *   candidates and the relations in neither list are this task's
 *   assignment (judge each pair once), except accepted pairs, rejected ones
 *   with unchanged endpoints and relations with a missing end; the pairs in
 *   `again` are, too. The other `compatible` candidates are nobody's
 *   assignment but the search space for missing partners;
 * - `again`: the pairs of the search space this task judges again
 *   ({@link ClaimAgain}, M6 S7), sorted by pair; listed among the
 *   `candidates` as well; left out when there is none;
 * - `answers`: what people answered to open questions ({@link ClaimAnswer}),
 *   oldest first, the latest holds where two contradict: every answer on an
 *   element, process or pool of the model, also where nothing is left to
 *   judge (a gap an agent reported there), and those that touch the listed
 *   ends of other models (on the end, on its process, on a pool that talks to
 *   it); left out when there is none. An answer on a relation is among its
 *   `notes`, one about the value chain comes with the placement task;
 * - `findings`: the project's deterministic findings (as `GET …/findings`
 *   lists them, `claim-bound` included) with at least one ref in the model,
 *   sorted by kind and refs; a `name-fan-out` with the model's own refs
 *   only, its detail counting every end (owner decision 35); left out when
 *   there are none.
 *
 * - `bounds`: what bounds left out ({@link ClaimBounds}); left out when
 *   nothing was.
 *
 * `partnerProcesses`, `judged`, `skip`, `again`, `findings`, `bounds`,
 * `answers`, `model.derived` and `isExecutable` came later in `analyzr-claim/1`, so they
 * are optional. The XML comes only through
 * `get_model_xml`.
 */
export const ClaimInput = z
  .object({
    format: z.literal(CLAIM_INPUT_FORMAT),
    model: z.object({
      key: ModelKey,
      name: z.string().nullable(),
      revisionId: RevisionId,
      rev: z.number().int().min(1),
      engine: orNull(Engine),
      /** What the upload declared about where the file comes from; left out when it declared nothing. */
      derived: z.object({ kind: DerivedKind }).optional(),
      processes: z.array(
        z.object({
          processId: ElementId,
          name: z.string().nullable(),
          participantName: z.string().nullable(),
          /** The file's `isExecutable`: `false` is usual for a process drawn to describe. */
          isExecutable: z.boolean().optional(),
        }),
      ),
    }),
    facts: z.array(ClaimFact),
    candidates: z.array(ClaimCandidate),
    partners: z.record(z.string(), ClaimEndpoint),
    /** The process of every partner endpoint, keyed by process ref `<modelKey>#<processId>`. */
    partnerProcesses: z.record(z.string(), ClaimPartnerProcess).optional(),
    relations: z.array(ClaimRelation),
    /** Current agent judgements on pairs touching the model (judge each pair once). */
    judged: z.array(ClaimJudged).optional(),
    /** Candidate pairs a partner model's analysis judges. */
    skip: z.array(ClaimSkip).optional(),
    /** Pairs of the search space this task judges again, since people overtook their no-link. */
    again: z.array(ClaimAgain).optional(),
    /** What people answered to open questions about the model and its partners' ends, oldest first. */
    answers: z.array(ClaimAnswer).optional(),
    /** Findings of the project with a ref in the model (unresolved or dynamic calls, dangling throws, …). */
    findings: z.array(Finding).optional(),
    /** What bounds left out of this input (owner decision 36); left out when nothing was. */
    bounds: ClaimBounds.optional(),
  })
  .meta({ id: 'ClaimInput', description: 'Input of a claimed relations task (compact).' });
export type ClaimInput = z.infer<typeof ClaimInput>;

/** A claimed `relations` task: one model revision, input {@link ClaimInput}. */
export const ClaimedRelationsAnalysis = z
  .object({
    kind: z.literal('relations'),
    taskId: AnalysisTaskId,
    projectId: ProjectId,
    projectKey: ProjectKey,
    modelId: ModelId,
    modelKey: ModelKey,
    revisionId: RevisionId,
    /** 1 for the first claim; a task fails when its lease expires at attempt {@link MAX_ATTEMPTS}. */
    attempt: z.number().int().min(1),
    /** Secret, shown once; bound to this task and the caller. Submit or release with it. */
    leaseToken: z.string().regex(LEASE_TOKEN_PATTERN),
    leaseUntil: Timestamp,
    /** The procedure the server expects the agent to follow and declare. */
    procedure: DeclaredProcedure,
    input: ClaimInput,
  })
  .meta({
    id: 'ClaimedRelationsAnalysis',
    description: 'A claimed relations task with its lease and input.',
  });
export type ClaimedRelationsAnalysis = z.infer<typeof ClaimedRelationsAnalysis>;

// ------------------------------------------------------- placement claims

/** Format id of {@link PlacementClaimInput}. */
export const CLAIM_PLACEMENT_FORMAT = 'analyzr-claim-placement/1';
/** Processes per placement claim; `truncated` and `remaining` tell when more are due. */
export const MAX_CLAIM_PLACEMENT_PROCESSES = 50;
/** Relation neighbours per process in a placement claim (the rest is left out). */
export const CLAIM_PLACEMENT_NEIGHBOURS = 20;
/** Relations (`via`) per neighbour in a placement claim. */
export const CLAIM_PLACEMENT_VIA = 3;
/** Accepted placements per step listed as `examples`. */
export const CLAIM_PLACEMENT_EXAMPLES = 5;
/**
 * Byte budget of a placement claim input (UTF-8 JSON): processes are added
 * in ref order until the next would exceed it (the first always fits).
 */
export const CLAIM_PLACEMENT_MAX_BYTES = 96_000;
/** Rationales of proposals in a placement claim are cut to this many characters. */
export const CLAIM_PLACEMENT_RATIONALE_CHARS = 200;
/**
 * Decision notes, human notes, unsure reasons and people's answers to open
 * questions (their question too) in a placement claim are cut to this many
 * characters.
 */
export const CLAIM_PLACEMENT_NOTE_CHARS = 300;

/**
 * A step of the chain's head in a placement claim: no geometry, no org
 * units; `link` only as the process ref a resolved `analyzr:process/` link
 * names (it also yields the rule tier's key proposal).
 */
export const ClaimPlacementStep = z
  .object({
    id: z.string(),
    name: z.string(),
    /** Names from the top-level step down to this one. */
    path: z.array(z.string()),
    kind: StepKind,
    /** Position among its siblings along the `sequence` edges. */
    rank: z.number().int().min(0),
    /** 0 = top level. */
    depth: z.number().int().min(0),
    parentId: z.string().nullable(),
    /** Sub-steps by rank. */
    children: z.array(z.string()),
    /** The process a resolved `analyzr:process/<ref>` link names; left out otherwise. */
    link: Ref.optional(),
  })
  .meta({ id: 'ClaimPlacementStep', description: 'A value chain step in a placement claim.' });
export type ClaimPlacementStep = z.infer<typeof ClaimPlacementStep>;

/** A human note (an answer, a remark) on a placement in a placement claim, cut to {@link CLAIM_PLACEMENT_NOTE_CHARS} characters. */
export const ClaimPlacementNote = z
  .object({ text: z.string(), at: Timestamp })
  .meta({ id: 'ClaimPlacementNote', description: 'A human note on a placement (compact).' });
export type ClaimPlacementNote = z.infer<typeof ClaimPlacementNote>;

/**
 * A live proposal of the process on a live step generation, any source (the
 * rule tier `analyzr-rules` included): one entry per proposing principal; `mine`
 * when it is the claimant's; rationale cut to
 * {@link CLAIM_PLACEMENT_RATIONALE_CHARS} characters; on a placement nobody
 * decided yet, the human `notes` on it, oldest first (a decided placement
 * carries them in its {@link ClaimPlacementDecision}).
 */
export const ClaimPlacementProposal = z
  .object({
    placementId: PlacementId,
    /** Element id of the step, or `@outside`. */
    step: z.string(),
    /** The placement's status. */
    status: RelationStatus,
    tier: PlacementTier,
    confidence: z.number().min(0).max(1).nullable(),
    /** Handle of the proposer. */
    by: z.string(),
    source: SourceKind,
    mine: z.literal(true).optional(),
    question: z.string().optional(),
    rationale: z.string().optional(),
    /** Human notes on the undecided placement; left out without. */
    notes: z.array(ClaimPlacementNote).optional(),
  })
  .meta({ id: 'ClaimPlacementProposal', description: 'A live placement proposal (compact).' });
export type ClaimPlacementProposal = z.infer<typeof ClaimPlacementProposal>;

/**
 * A human decision on a placement of the process: rejections on any step,
 * holds and acceptances on a removed step (`stepLive` false: open items only
 * a rejection or a correction closes; a hold or an acceptance on a live step
 * homes the process, which is then never in a claim); with the reason or
 * note, the hold's question and label, and the human notes (answers) on the
 * placement, each cut to {@link CLAIM_PLACEMENT_NOTE_CHARS} characters,
 * oldest first.
 */
export const ClaimPlacementDecision = z
  .object({
    placementId: PlacementId,
    step: z.string(),
    stepLive: z.boolean(),
    verdict: Verdict,
    note: z.string().optional(),
    question: z.string().optional(),
    label: z.string().optional(),
    at: Timestamp,
    notes: z.array(ClaimPlacementNote).optional(),
  })
  .meta({ id: 'ClaimPlacementDecision', description: 'A human placement decision (compact).' });
export type ClaimPlacementDecision = z.infer<typeof ClaimPlacementDecision>;

/**
 * A process to place: the fields of {@link UnplacedProcess} (neighbours cut
 * to {@link CLAIM_PLACEMENT_NEIGHBOURS}, each with at most
 * {@link CLAIM_PLACEMENT_VIA} relations), its live proposals, the human
 * decisions about it, what people answered to open questions about it and,
 * when an agent was unsure about it before, that verdict (its input changed
 * since, so it is offered again).
 */
export const ClaimPlacementProcess = UnplacedProcess.omit({ judged: true, inTask: true })
  .extend({
    proposals: z.array(ClaimPlacementProposal),
    decisions: z.array(ClaimPlacementDecision),
    /**
     * What people answered to open questions about the process, its elements and the pools it
     * talks to ({@link ClaimAnswer}), where it belongs included; oldest first, the latest holds
     * where two contradict. Question and text cut to {@link CLAIM_PLACEMENT_NOTE_CHARS} characters
     * each, shorter only where a process's answers would pass {@link CLAIM_ANSWER_BYTES}. Left
     * out without. Part of the input hash.
     */
    answers: z.array(ClaimAnswer).optional(),
    /**
     * An earlier `unsure` verdict on the process (reason cut to 300 characters), with its kind
     * and the step it suggested where the agent named them. No part of the input hash.
     */
    unsure: z
      .object({
        reason: z.string(),
        kind: UnsureKind.optional(),
        suggestedStep: z.string().optional(),
        by: z.string(),
        at: Timestamp,
      })
      .optional(),
  })
  .meta({ id: 'ClaimPlacementProcess', description: 'A process to place (compact).' });
export type ClaimPlacementProcess = z.infer<typeof ClaimPlacementProcess>;

/**
 * The input of a claimed `placement` task (M4 §3.2, judge each process
 * once), rendered at claim time under the project lock (at most
 * {@link CLAIM_PLACEMENT_MAX_BYTES} bytes, measured by the server's
 * `claim-input-size` test on both scored landscapes):
 *
 * - `valueChain`: the head revision the claim shows;
 * - `steps`: every step of the head ({@link ClaimPlacementStep}), in code
 *   point order of their ids;
 * - `processes`: the due processes (open: no accepted or held placement on a
 *   live step; due: their input changed since an agent's last verdict, or
 *   none was given), in ref order, at most
 *   {@link MAX_CLAIM_PLACEMENT_PROCESSES} and within the byte budget
 *   ({@link ClaimPlacementProcess}); exactly these processes may be placed
 *   or called unsure in the submission;
 * - `examples`: up to {@link CLAIM_PLACEMENT_EXAMPLES} accepted placements
 *   per step (live generations, `@outside` included), by step and process ref;
 * - `truncated` and `remaining`: more processes are due than listed (the
 *   submission queues a follow-up task for them).
 */
export const PlacementClaimInput = z
  .object({
    format: z.literal(CLAIM_PLACEMENT_FORMAT),
    valueChain: z.object({
      id: ValueChainId,
      key: ValueChainKey,
      name: z.string(),
      revisionId: ValueChainRevisionId,
      rev: z.number().int().min(1),
      contentHash: Sha256Hex,
      structureHash: Sha256Hex,
    }),
    steps: z.array(ClaimPlacementStep),
    processes: z.array(ClaimPlacementProcess).max(MAX_CLAIM_PLACEMENT_PROCESSES),
    examples: z.array(z.object({ step: z.string(), process: Ref, name: z.string().nullable() })),
    truncated: z.boolean(),
    /** Due processes left out of this claim. */
    remaining: z.number().int().min(0),
  })
  .meta({ id: 'PlacementClaimInput', description: 'Input of a claimed placement task (compact).' });
export type PlacementClaimInput = z.infer<typeof PlacementClaimInput>;

/** A claimed `placement` task: the value chain, input {@link PlacementClaimInput}. */
export const ClaimedPlacementAnalysis = z
  .object({
    kind: z.literal('placement'),
    taskId: AnalysisTaskId,
    projectId: ProjectId,
    projectKey: ProjectKey,
    valueChainId: ValueChainId,
    valueChainKey: ValueChainKey,
    /** The chain revision the input shows (`vcr_…`). */
    revisionId: ValueChainRevisionId,
    rev: z.number().int().min(1),
    /** 1 for the first claim; a task fails when its lease expires at attempt {@link MAX_ATTEMPTS}. */
    attempt: z.number().int().min(1),
    /** Secret, shown once; bound to this task and the caller. Submit or release with it. */
    leaseToken: z.string().regex(LEASE_TOKEN_PATTERN),
    leaseUntil: Timestamp,
    /** The procedure the server expects the agent to follow and declare (`analyzr-placements`). */
    procedure: DeclaredProcedure,
    input: PlacementClaimInput,
  })
  .meta({
    id: 'ClaimedPlacementAnalysis',
    description: 'A claimed placement task with its lease and input.',
  });
export type ClaimedPlacementAnalysis = z.infer<typeof ClaimedPlacementAnalysis>;

/** A claimed task of either kind, discriminated by `kind`. */
export const ClaimedAnalysis = z
  .discriminatedUnion('kind', [ClaimedRelationsAnalysis, ClaimedPlacementAnalysis])
  .meta({
    id: 'ClaimedAnalysis',
    description: 'A claimed analysis task with its lease and input, by kind.',
  });
export type ClaimedAnalysis = z.infer<typeof ClaimedAnalysis>;

/**
 * A project whose relations tasks a claim left queued (blind review 12):
 * the candidates of its landscape are not at hand yet (`server-busy`: being
 * computed, or the server has no room for them now), and a relations task
 * is never handed out without them. The claim waited for them first, up to
 * 30 s, also for room in a full queue (blind review 18): claim again at once.
 */
export const DeferredClaim = z
  .object({
    projectId: ProjectId,
    projectKey: ProjectKey,
    /** The project's relations tasks waiting to be claimed. */
    tasks: z.number().int().min(1),
    reason: z.literal('server-busy'),
  })
  .meta({
    id: 'DeferredClaim',
    description:
      'A project whose relations tasks stayed queued because its candidates are not at hand yet, ' +
      'after the server waited for them; claim again at once.',
  });
export type DeferredClaim = z.infer<typeof DeferredClaim>;

export const ClaimResult = z
  .object({
    items: z.array(ClaimedAnalysis),
    /**
     * Only when the claim has fewer items than `max`: the projects whose
     * relations tasks stayed queued for their candidates ({@link DeferredClaim}).
     */
    deferred: z.array(DeferredClaim).optional(),
  })
  .meta({
    id: 'ClaimResult',
    description:
      'Claimed tasks; empty when nothing is queued. `deferred` names projects whose relations ' +
      'tasks stayed queued because their candidates are not at hand yet.',
  });
export type ClaimResult = z.infer<typeof ClaimResult>;

// ------------------------------------------------------------------ submit

/**
 * One proposed relation. Only the shape is checked up front; the limits
 * (confidence in [0, 1], rationale ≤ 1,000 and question ≤ 500 characters,
 * ≤ 20 evidence entries, no control characters other than tab and line
 * breaks in rationale, question and evidence) and the refs are checked per
 * item, and a failing item comes back as `invalid:<reason>` while the
 * others apply.
 */
export const ProposalItem = z
  .object({
    /** `call`, `message`, `signal` or `trigger`; `manual` is for humans only. */
    type: z.string().max(30),
    from: z.string().max(LOOSE_REF),
    to: z.string().max(LOOSE_REF),
    confidence: z.number(),
    rationale: z.string().max(LOOSE_TEXT).default(''),
    /** Refs or short texts the judgement rests on. */
    evidence: z.array(z.string().max(LOOSE_REF)).max(200).default([]),
    /** A question for the reviewer, e.g. when the link depends on knowledge outside the models. */
    question: z.string().max(LOOSE_TEXT).nullable().default(null),
  })
  .meta({ id: 'ProposalItem', description: 'A relation an agent proposes.' });
export type ProposalItem = z.input<typeof ProposalItem>;

/**
 * A pair the agent judged and found unrelated. `type` is the relation type
 * the pair was judged for (`call`, `message`, `signal`, `trigger`); without
 * it the server takes the one type the endpoints fit. Only the shape is
 * checked up front; type, refs and the reason's characters are checked per
 * item ({@link NO_LINK_INVALID_REASONS}). A stored no-link is an agent
 * judgement (reviewers see it on the relation, partner analyses skip the
 * pair); the whole submission is also kept verbatim for the eval (with
 * U+0000, which PostgreSQL cannot store, as U+FFFD).
 */
export const NoLinkItem = z
  .object({
    type: z.string().max(30).optional(),
    from: z.string().max(LOOSE_REF),
    to: z.string().max(LOOSE_REF),
    reason: z.string().max(MAX_NO_LINK_REASON_CHARS).default(''),
  })
  .meta({ id: 'NoLinkItem', description: 'A pair judged unrelated.' });

/**
 * What a gap is about (M6 §4.6, S7): a fact the task's model lacks that kept
 * the agent from judging a pair or finding a partner.
 * - `missing-partner`: an exchange whose other side no model shows;
 * - `unknown-trigger`: a start whose name does not say what starts the process;
 * - `unknown-call-target`: a call without a target the agent can name, or a subprocess without
 *   content that is described elsewhere;
 * - `external-party-unclear`: a partner that may be an outside party or a missing model;
 * - `missing-documentation`: a process or element whose label alone does not decide;
 * - `ambiguous-name`: a name that is missing or does not say what it is about;
 * - `possible-duplicate`: the process and another one seem to be the same;
 * - `other`.
 */
export const GAP_KINDS = [
  'missing-partner',
  'unknown-trigger',
  'unknown-call-target',
  'external-party-unclear',
  'missing-documentation',
  'ambiguous-name',
  'possible-duplicate',
  'other',
] as const;
export type GapKind = (typeof GAP_KINDS)[number];

/**
 * A gap of a `relations` submission (M6 §4.6, S7): the subject (the ref of an
 * element, a process or a pool without a process of the task's model; a pool
 * with one counts as that process), its kind and one German sentence saying
 * which fact is missing. Only the shape is checked up front, so one bad item
 * never costs the others; kind, ref and text are checked per item
 * ({@link GAP_INVALID_REASONS}). „Offene Fragen“ asks a stored gap as
 * `missing-info`.
 */
export const GapItem = z
  .object({
    /** `<model_key>#<element_id>`, an element, process or pool of the task's model. */
    subject: z.string().max(LOOSE_REF),
    /** One of {@link GAP_KINDS}. */
    kind: z.string().max(LOOSE_REF),
    /** What is missing, in German, at most {@link MAX_GAP_TEXT_CHARS} characters. */
    text: z.string().max(LOOSE_TEXT).default(''),
  })
  .meta({ id: 'GapItem', description: 'A fact the analysed model lacks.' });
export type GapItem = z.input<typeof GapItem>;

/** Unsure items per submission of a placement task (whole submission rejected with 422 above it). */
export const MAX_UNSURE_ITEMS = 200;
/** Characters of an unsure reason (`invalid:reason-too-long` above it). */
export const MAX_UNSURE_REASON_CHARS = 1000;

/**
 * A process of a placement task's input the agent could not place with
 * confidence, with its reason (in German, for the reviewer's "Agent
 * unsicher" list). Only the shape is checked up front; the rest per item
 * ({@link UNSURE_INVALID_REASONS}). The process is not offered again until
 * its input changes.
 *
 * `kind` (`UNSURE_KINDS`) and `suggestedStep` are optional and loose (M6 S7):
 * a value the server does not take is left out of the verdict and named in
 * the item's `warnings` ({@link UNSURE_WARNINGS}), it never costs the
 * verdict. Neither has a default, so a submission or recording without them
 * parses to what it was.
 */
export const UnsureItem = z
  .object({
    /** `<model_key>#<process_id>`, a process of the task's input. */
    process: z.string().max(LOOSE_REF),
    reason: z.string().max(LOOSE_TEXT).default(''),
    /** Why: `no-fitting-step`, `process-unclear` or `several-steps`. */
    kind: z.string().max(LOOSE_TEXT).nullable().optional(),
    /** With `no-fitting-step` only: a short German name for the missing step (≤ 200 characters). */
    suggestedStep: z.string().max(LOOSE_TEXT).nullable().optional(),
  })
  .meta({ id: 'UnsureItem', description: 'A process the agent could not place with confidence.' });
export type UnsureItem = z.input<typeof UnsureItem>;

/**
 * The result of an analysis task. Flat optional fields per kind instead of a
 * `oneOf` (not every MCP client handles `oneOf` inputs): a `relations` task
 * takes `relations`, `noLinks` and `gaps`, a `placement` task `placements`
 * and `unsure`; a non-empty field of the other kind is 422
 * `wrong-task-kind`, except `gaps` on a placement task, which are refused per
 * item (`invalid:wrong-task-kind`) while the placements apply.
 */
export const SubmitAnalysisBody = z
  .object({
    leaseToken: z.string().min(1).max(200),
    /** Client-chosen UUID; replaying it returns the stored result. */
    submissionId: z.uuid(),
    procedure: DeclaredProcedure,
    /** Declared LLM model, e.g. `claude-sonnet-5-5`. */
    llmModel: plainName(100).nullable().default(null),
    /** `relations` tasks: the proposed relations. */
    relations: z.array(ProposalItem).max(MAX_SUBMISSION_RELATIONS).default([]),
    /** `relations` tasks: pairs judged unrelated. */
    noLinks: z.array(NoLinkItem).max(MAX_SUBMISSION_NO_LINKS).default([]),
    /**
     * `relations` tasks: facts the model lacks (M6 §4.6, S7), only as the
     * followed procedure asks for them; without it, body and result stay as
     * before.
     */
    gaps: z.array(GapItem).max(MAX_SUBMISSION_GAPS).optional(),
    /** `placement` tasks: the proposed placements (processes of the task's input only). */
    placements: z.array(PlacementItem).max(MAX_PLACEMENT_ITEMS).optional(),
    /** `placement` tasks: processes of the input the agent could not place with confidence. */
    unsure: z.array(UnsureItem).max(MAX_UNSURE_ITEMS).optional(),
    summary: z.string().max(MAX_SUMMARY_CHARS).nullable().default(null),
    costUsd: z.number().min(0).max(1_000_000).nullable().default(null),
  })
  .meta({ id: 'SubmitAnalysisBody', description: 'The result of an analysis task.' });
export type SubmitAnalysisBody = z.infer<typeof SubmitAnalysisBody>;
export type SubmitAnalysisInput = z.input<typeof SubmitAnalysisBody>;

/**
 * The highest confidence of a proposal its models only hint at (M6 §3.12): an
 * end that is a subprocess without content or a task that talks to a pool, or
 * a call without a target. Such a proposal also has a question to a person,
 * who decides it: no owner's rule accepts a proposal with a question.
 */
export const MAX_HINTED_CONFIDENCE = 0.7;

/**
 * Why an item is invalid (`invalid:<reason>`). `question-required`: the models
 * only hint at the link, and the item has no question or a confidence above
 * {@link MAX_HINTED_CONFIDENCE}.
 */
export const INVALID_REASONS = [
  'malformed-ref',
  'type-not-allowed',
  'unknown-ref',
  'outside-task-model',
  'type-mismatch',
  'same-process',
  'message-flow',
  'question-required',
  'confidence-out-of-range',
  'rationale-too-long',
  'question-too-long',
  'too-much-evidence',
  'control-characters',
] as const;
export type InvalidReason = (typeof INVALID_REASONS)[number];

/**
 * Outcome of one proposal (CONCEPT §3):
 * - `applied`: recorded;
 * - `duplicate`: nothing new (the caller's identical live pipeline
 *   proposal on the same model versions under the same procedure, with no
 *   human note its claim missed, an accepted relation with the same endpoints, or an earlier item of the
 *   same submission);
 * - `suppressed`: a human already decided and the endpoint fingerprints are
 *   unchanged, so nothing is recorded (a submission's proposal on a held
 *   pair is recorded as the agent's judgement instead: `applied` or
 *   `duplicate`, and the hold stays);
 * - `reopened`: recorded, and it reopens a rejection because an endpoint
 *   changed since;
 * - `invalid:<reason>`: not recorded ({@link INVALID_REASONS}).
 */
export const ProposalOutcome = z
  .enum([
    'applied',
    'duplicate',
    'suppressed',
    'reopened',
    ...INVALID_REASONS.map((r) => `invalid:${r}` as const),
  ])
  .meta({ id: 'ProposalOutcome', description: 'Outcome of one proposed relation.' });
export type ProposalOutcome = z.infer<typeof ProposalOutcome>;

/** Why a no-link is invalid (`invalid:<reason>`), in the order they are checked. */
export const NO_LINK_INVALID_REASONS = [
  'type-not-allowed',
  'malformed-ref',
  'control-characters',
  'outside-task-model',
  'unknown-ref',
  'type-mismatch',
  'same-process',
  'message-flow',
  'type-required',
  'also-proposed',
] as const;
export type NoLinkInvalidReason = (typeof NO_LINK_INVALID_REASONS)[number];

/**
 * Outcome of one no-link:
 * - `stored`: recorded as the caller's judgement of the typed pair;
 * - `duplicate`: nothing new (an earlier no-link of the same submission on
 *   the typed pair, or the caller's live, current no-link on it whose claim
 *   missed no human note);
 * - `invalid:<reason>`: not recorded ({@link NO_LINK_INVALID_REASONS};
 *   `type-required`: the endpoints fit several types, `also-proposed`: the
 *   submission also proposes the typed pair).
 */
export const NoLinkOutcome = z
  .enum(['stored', 'duplicate', ...NO_LINK_INVALID_REASONS.map((r) => `invalid:${r}` as const)])
  .meta({ id: 'NoLinkOutcome', description: 'Outcome of one no-link.' });
export type NoLinkOutcome = z.infer<typeof NoLinkOutcome>;

export const SubmissionNoLinks = z
  .object({
    /** Per item of `noLinks`, in order. */
    items: z.array(
      z.object({
        /** Position in `noLinks`. */
        index: z.number().int().min(0),
        result: NoLinkOutcome,
      }),
    ),
    counts: z.object({
      stored: z.number().int().min(0),
      duplicate: z.number().int().min(0),
      invalid: z.number().int().min(0),
    }),
  })
  .meta({ id: 'SubmissionNoLinks', description: 'Outcome of the no-links of a submission.' });
export type SubmissionNoLinks = z.infer<typeof SubmissionNoLinks>;

/** Why a gap is invalid (`invalid:<reason>`), in the order they are checked. */
export const GAP_INVALID_REASONS = [
  'wrong-task-kind',
  'kind-not-allowed',
  'malformed-ref',
  'outside-task-model',
  'unknown-ref',
  'text-required',
  'text-too-long',
  'control-characters',
] as const;
export type GapInvalidReason = (typeof GAP_INVALID_REASONS)[number];

/**
 * Outcome of one gap:
 * - `stored`: asked under „Offene Fragen“;
 * - `duplicate`: an earlier item of the same submission has a stored gap on
 *   the subject, whatever its kind (one gap per subject; a pool and its
 *   process are one);
 * - `invalid:<reason>`: not recorded ({@link GAP_INVALID_REASONS};
 *   `wrong-task-kind`: a placement task takes no gaps; `malformed-ref` also
 *   for a model key, which is no element).
 */
export const GapOutcome = z
  .enum(['stored', 'duplicate', ...GAP_INVALID_REASONS.map((r) => `invalid:${r}` as const)])
  .meta({ id: 'GapOutcome', description: 'Outcome of one gap.' });
export type GapOutcome = z.infer<typeof GapOutcome>;

export const SubmissionGaps = z
  .object({
    /** Per item of `gaps`, in order. */
    items: z.array(
      z.object({
        /** Position in `gaps`. */
        index: z.number().int().min(0),
        result: GapOutcome,
      }),
    ),
    counts: z.object({
      stored: z.number().int().min(0),
      duplicate: z.number().int().min(0),
      invalid: z.number().int().min(0),
    }),
  })
  .meta({ id: 'SubmissionGaps', description: 'Outcome of the gaps of a submission.' });
export type SubmissionGaps = z.infer<typeof SubmissionGaps>;

/** A typed pair (`uncovered`). */
export const TypedPair = z
  .object({ type: JudgedType, from: Ref, to: Ref })
  .meta({ id: 'TypedPair', description: 'A typed pair of endpoints.' });
export type TypedPair = z.infer<typeof TypedPair>;

/**
 * The pairs the claim assigned to the task (its `rule`, `key` and `lexical`
 * candidates and the relations touching the model within its pair bound,
 * {@link CLAIM_PAIRS}, minus `judged`, `skip`,
 * accepted pairs, rejections with unchanged endpoints and relations with a
 * missing end; a `compatible` candidate that is no relation only where what
 * people said took the ground from its no-link, M6 S7) that the submission
 * neither proposed nor no-linked and that have no current judgement: the
 * count and the first {@link MAX_UNCOVERED_PAIRS}. Nothing is queued for them.
 */
export const UncoveredPairs = z
  .object({
    count: z.number().int().min(0),
    pairs: z.array(TypedPair).max(MAX_UNCOVERED_PAIRS),
  })
  .meta({ id: 'UncoveredPairs', description: 'Assigned pairs a submission left unjudged.' });
export type UncoveredPairs = z.infer<typeof UncoveredPairs>;

export const SubmissionItemResult = z
  .object({
    /** Position in `relations`. */
    index: z.number().int().min(0),
    result: ProposalOutcome,
    /** The relation, unless the item is invalid. */
    relationId: orNull(RelationId),
    /**
     * Status after the submission, before the project's auto-accept rules ran
     * (owner decision 19), unless the item is invalid: the stored result and
     * replays stay independent of the project's rules.
     */
    status: orNull(RelationStatus),
  })
  .meta({ id: 'SubmissionItemResult', description: 'Outcome of one item of a submission.' });
export type SubmissionItemResult = z.infer<typeof SubmissionItemResult>;

export const SubmissionResult = z
  .object({
    taskId: AnalysisTaskId,
    submissionId: z.string(),
    /** True when this answers a replay of a stored submission. */
    replayed: z.boolean(),
    items: z.array(SubmissionItemResult),
    counts: z.object({
      applied: z.number().int().min(0),
      duplicate: z.number().int().min(0),
      suppressed: z.number().int().min(0),
      reopened: z.number().int().min(0),
      invalid: z.number().int().min(0),
    }),
    /**
     * Earlier pipeline proposals this submission withdrew: judged on another
     * version of the model; under another procedure, where this submission
     * judged the pair, or was assigned it and left it out, or an end is
     * missing (M6 S7); without a human note (M6 S5b) or an answer (S7) this
     * submission judged the pair with; or the caller's own proposal from an
     * analysis of the model that a no-link replaces.
     */
    withdrawn: z.number().int().min(0),
    /** Per no-link outcome (results stored before no-links were validated have none). */
    noLinks: SubmissionNoLinks.optional(),
    /**
     * Earlier no-links this submission withdrew, like `withdrawn`; those under
     * another procedure only where it judged the pair.
     */
    withdrawnNoLinks: z.number().int().min(0).optional(),
    /** Assigned pairs left without a judgement. */
    uncovered: UncoveredPairs.optional(),
    /** Per gap outcome; only when the submission sent `gaps`. */
    gaps: SubmissionGaps.optional(),
  })
  .meta({ id: 'SubmissionResult', description: 'Outcome of a submission, per item.' });
export type SubmissionResult = z.infer<typeof SubmissionResult>;

// ------------------------------------------------------ placement results

/**
 * Why a placement item of a pipeline submission is invalid, in the order
 * they are checked: the ad-hoc reasons (`PLACEMENT_INVALID_REASONS`) plus
 * `outside-task-input` (the process is not in the task's input), checked
 * right after `malformed-ref`; `too-many-steps` counts the submission's steps
 * for the process plus the caller's live ad-hoc proposals of it.
 */
export const PIPELINE_PLACEMENT_INVALID_REASONS = [
  'malformed-step',
  'malformed-ref',
  'outside-task-input',
  'confidence-out-of-range',
  'rationale-too-long',
  'question-too-long',
  'too-much-evidence',
  'control-characters',
  'rationale-required',
  'unknown-step',
  'unknown-process',
  'unknown-evidence',
  'too-many-steps',
] as const;
export type PipelinePlacementInvalidReason = (typeof PIPELINE_PLACEMENT_INVALID_REASONS)[number];

/** Outcome of one placement item of a pipeline submission (as `PlacementOutcome`). */
export const PipelinePlacementOutcome = z
  .enum([
    'applied',
    'duplicate',
    'suppressed',
    'reopened',
    ...PIPELINE_PLACEMENT_INVALID_REASONS.map((r) => `invalid:${r}` as const),
  ])
  .meta({
    id: 'PipelinePlacementOutcome',
    description: 'Outcome of one placement item of a submission.',
  });
export type PipelinePlacementOutcome = z.infer<typeof PipelinePlacementOutcome>;

/** Why an unsure item is invalid (`invalid:<reason>`), in the order they are checked. */
export const UNSURE_INVALID_REASONS = [
  'malformed-ref',
  'outside-task-input',
  'unknown-process',
  'reason-required',
  'reason-too-long',
  'control-characters',
  'also-placed',
] as const;
export type UnsureInvalidReason = (typeof UNSURE_INVALID_REASONS)[number];

/**
 * Outcome of one unsure item: `stored` (the process is not offered again
 * until its input changes), `duplicate` (an earlier unsure item of the same
 * submission named the process), `invalid:<reason>`
 * ({@link UNSURE_INVALID_REASONS}; `also-placed`: the submission also places
 * the process).
 */
export const UnsureOutcome = z
  .enum(['stored', 'duplicate', ...UNSURE_INVALID_REASONS.map((r) => `invalid:${r}` as const)])
  .meta({ id: 'UnsureOutcome', description: 'Outcome of one unsure item.' });
export type UnsureOutcome = z.infer<typeof UnsureOutcome>;

/**
 * What a `stored` unsure item lost (M6 S7), in the order it is checked; the
 * verdict and its reason stand:
 * - `kind-not-allowed`: the kind is none of `UNSURE_KINDS`, stored without one;
 * - `suggested-step-not-allowed`: a `suggestedStep` without the kind `no-fitting-step`;
 * - `suggested-step-too-long`: over `MAX_SUGGESTED_STEP_CHARS` characters, white space and one
 *   pair of quotation marks around it not counted;
 * - `suggested-step-control-characters`: control characters, line breaks included (a step's
 *   name is one line).
 */
export const UNSURE_WARNINGS = [
  'kind-not-allowed',
  'suggested-step-not-allowed',
  'suggested-step-too-long',
  'suggested-step-control-characters',
] as const;
export const UnsureWarning = z.enum(UNSURE_WARNINGS).meta({
  id: 'UnsureWarning',
  description: 'What a stored unsure item lost: the verdict stands without it.',
});
export type UnsureWarning = z.infer<typeof UnsureWarning>;

/** `skipped.processes` of a placement submission result lists at most this many processes. */
export const MAX_SKIPPED_PROCESSES = 50;

/**
 * Outcome of a `placement` task's submission (M4 §3.2):
 * - `placements`: per item in order (`placementId` and `status` unless invalid) and counts;
 * - `unsure`: per item in order, a stored one with what it lost (`warnings`), and counts;
 * - `withdrawn`: live pipeline proposals of the input's processes this
 *   submission withdrew: any principal's made on another chain structure,
 *   process version or procedure, and the caller's own on processes it gave
 *   a verdict without repeating them;
 * - `skipped`: input processes with neither a placement, an unsure verdict
 *   nor an invalid item (the count and the first
 *   {@link MAX_SKIPPED_PROCESSES}); they are not offered again until their
 *   input changes, like the others with a verdict (a process with only
 *   invalid items is offered again);
 * - `followUp`: a follow-up task was queued (the claim was truncated and this
 *   submission recorded a verdict, or during the lease the chain or the models
 *   changed, or people wrote a note or an answer or took a mark back) for
 *   processes still due;
 * - `gaps`: only when the submission sent `gaps`, each refused as
 *   `invalid:wrong-task-kind`.
 */
export const PlacementSubmissionResult = z
  .object({
    kind: z.literal('placement'),
    taskId: AnalysisTaskId,
    submissionId: z.string(),
    /** True when this answers a replay of a stored submission. */
    replayed: z.boolean(),
    placements: z.object({
      items: z.array(
        z.object({
          /** Position in `placements`. */
          index: z.number().int().min(0),
          result: PipelinePlacementOutcome,
          placementId: orNull(PlacementId),
          /** Status after the submission, before the project's auto-accept rules ran. */
          status: orNull(RelationStatus),
        }),
      ),
      counts: z.object({
        applied: z.number().int().min(0),
        duplicate: z.number().int().min(0),
        suppressed: z.number().int().min(0),
        reopened: z.number().int().min(0),
        invalid: z.number().int().min(0),
      }),
    }),
    unsure: z.object({
      items: z.array(
        z.object({
          /** Position in `unsure`. */
          index: z.number().int().min(0),
          result: UnsureOutcome,
          /** With `stored`, the values left out of the verdict; left out itself without any. */
          warnings: z.array(UnsureWarning).optional(),
        }),
      ),
      counts: z.object({
        stored: z.number().int().min(0),
        duplicate: z.number().int().min(0),
        invalid: z.number().int().min(0),
      }),
    }),
    withdrawn: z.number().int().min(0),
    skipped: z.object({
      count: z.number().int().min(0),
      processes: z.array(Ref).max(MAX_SKIPPED_PROCESSES),
    }),
    followUp: z.boolean(),
    gaps: SubmissionGaps.optional(),
  })
  .meta({
    id: 'PlacementSubmissionResult',
    description: 'Outcome of a placement task submission, per item.',
  });
export type PlacementSubmissionResult = z.infer<typeof PlacementSubmissionResult>;

/** The outcome of a submission of either kind: a placement result has `kind: "placement"`. */
export const AnalysisSubmissionResult = z
  .union([PlacementSubmissionResult, SubmissionResult])
  .meta({ id: 'AnalysisSubmissionResult', description: 'Outcome of a submission, by kind.' });
export type AnalysisSubmissionResult = z.infer<typeof AnalysisSubmissionResult>;

/** A stored submission: the verbatim payload and its result (for the eval and reviewers). */
export const AnalysisSubmission = z
  .object({
    id: SubmissionId,
    taskId: AnalysisTaskId,
    submissionId: z.string(),
    principalId: PrincipalId,
    handle: z.string(),
    clientId: z.string().nullable(),
    procedure: DeclaredProcedure,
    llmModel: z.string().nullable(),
    /** The request body as received, minus the lease token. */
    payload: z.record(z.string(), z.unknown()),
    result: AnalysisSubmissionResult,
    createdAt: Timestamp,
  })
  .meta({ id: 'AnalysisSubmission', description: 'A stored analysis submission.' });
export type AnalysisSubmission = z.infer<typeof AnalysisSubmission>;

// ----------------------------------------------------------------- release

export const ReleaseAnalysisBody = z
  .object({
    leaseToken: z.string().min(1).max(200),
    /** Why the agent hands the task back (kept as `lastError`). */
    reason: plainText(z.string().max(500)).nullable().default(null),
  })
  .meta({ id: 'ReleaseAnalysisBody', description: 'Request body to release a claimed task.' });
export type ReleaseAnalysisBody = z.infer<typeof ReleaseAnalysisBody>;

export const ReleaseResult = z
  .object({ taskId: AnalysisTaskId, state: z.literal('queued') })
  .meta({ id: 'ReleaseResult', description: 'The released task is queued again.' });
export type ReleaseResult = z.infer<typeof ReleaseResult>;

// ----------------------------------------------------------------- pending

export const PendingQuery = z.object({
  /** Only this project (id or key). */
  projectId: ProjectRef.optional(),
  /**
   * The task kinds to count, like `kinds` of a claim: `relations` (default),
   * `placement`, or both (`kinds=relations&kinds=placement`).
   */
  kinds: z.union([AnalysisKind, kindList()]).default('relations'),
  /** Seconds to wait for work when nothing is claimable (long-poll), 0–30. */
  wait: z.coerce.number().int().min(0).max(MAX_WAIT_SECONDS).default(0),
});
export type PendingQuery = z.infer<typeof PendingQuery>;

export const PendingAnalyses = z
  .object({
    /** Claimable tasks: queued, or claimed with an expired lease and attempts left. */
    total: z.number().int().min(0),
    items: z.array(
      z.object({
        projectId: ProjectId,
        projectKey: ProjectKey,
        pending: z.number().int().min(0),
      }),
    ),
  })
  .meta({ id: 'PendingAnalyses', description: 'Claimable tasks per project.' });
export type PendingAnalyses = z.infer<typeof PendingAnalyses>;

// ----------------------------------------------------------------- requeue

export const RequeueBody = z
  .object({
    modelKeys: z.array(ModelKey).min(1).max(1000).optional(),
    all: z.literal(true).optional(),
    /** The value chain's placement task: queued when an open process is due. */
    valueChain: z.literal(true).optional(),
  })
  .refine((b) => [b.modelKeys, b.all, b.valueChain].filter((v) => v !== undefined).length === 1, {
    message: 'send exactly one of modelKeys, all: true or valueChain: true',
  })
  .meta({
    id: 'RequeueBody',
    description:
      'Models to analyse again (e.g. after a procedure upgrade), or the value chain placement task.',
  });
export type RequeueBody = z.infer<typeof RequeueBody>;

export const RequeueResult = z
  .object({
    items: z.array(
      z.object({
        modelKey: ModelKey,
        /** `queued`: a new task; `open`: a task is already queued or claimed; `not-found`: no live model. */
        outcome: z.enum(['queued', 'open', 'not-found']),
        taskId: orNull(AnalysisTaskId),
      }),
    ),
    /**
     * `valueChain: true`: `queued` (a new placement task), `open` (one is
     * queued or claimed), `nothing-due` (no open process changed since the
     * agent's last verdict), `not-found` (no live value chain).
     */
    valueChain: z
      .object({
        outcome: z.enum(['queued', 'open', 'nothing-due', 'not-found']),
        taskId: orNull(AnalysisTaskId),
      })
      .optional(),
  })
  .meta({ id: 'RequeueResult', description: 'Outcome per model of a requeue.' });
export type RequeueResult = z.infer<typeof RequeueResult>;
