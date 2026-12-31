import type { RouteConfig } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';

import {
  AgentTokenId,
  AnalysisTaskId,
  AutoAcceptRuleId,
  ModelAmendmentId,
  ModelId,
  PlacementId,
  RelationId,
  RevisionId,
} from '../ids.ts';
import {
  ApiProblem,
  CALLER_LIMIT_REASON,
  MAX_CALLER_REQUESTS,
  MODEL_CHANGING_REASON,
  PARSE_QUEUE_FULL_REASON,
  PROBLEMS,
  PROBLEM_CONTENT_TYPE,
  RETRY_AFTER_CODES,
  type ProblemCode,
} from '../problem.ts';
import { ModelKey } from '../refs.ts';
import { AgentTokenList, CreateAgentTokenBody, CreatedAgentToken } from './agent-tokens.ts';
import { MAX_AMENDMENT_ITEMS } from './amendment-core.ts';
import {
  AmendModelBody,
  AmendModelQuery,
  AmendModelResult,
  AmendableElement,
  AmendmentExportQuery,
  AmendmentListQuery,
  ModelAmendmentList,
  WithdrawAmendmentsQuery,
  WithdrawAmendmentsResult,
} from './amendments.ts';
import {
  ApplyAutoAcceptBody,
  ApplyAutoAcceptResult,
  AutoAcceptCriteria,
  AutoAcceptDryRunQuery,
  AutoAcceptLedger,
  AutoAcceptLedgerQuery,
  AutoAcceptPreview,
  AutoAcceptRevocationBody,
  AutoAcceptRevocationResult,
  AutoAcceptRuleDetail,
  AutoAcceptRuleDraft,
  AutoAcceptRuleList,
  SaveAutoAcceptRuleResult,
} from './auto-accept.ts';
import { PreTrustList, PreTrustReviewBody, PreTrustReviewResult } from './trust-review.ts';
import {
  AnalysisQuery,
  AnalysisSubmission,
  AnalysisSubmissionResult,
  AnalysisTaskPage,
  ClaimAnalysisBody,
  ClaimResult,
  PendingAnalyses,
  PendingQuery,
  ReleaseAnalysisBody,
  ReleaseResult,
  RequeueBody,
  RequeueResult,
  SubmitAnalysisBody,
} from './analyses.ts';
import { Me } from './auth.ts';
import { CreateSessionBody, MAX_SESSION_BODY_BYTES, SESSION_COOKIE } from './session.ts';
import { API_PREFIX, PageQuery, ProjectParam } from './common.ts';
import { Health } from './health.ts';
import {
  ExternalIdList,
  ExternalIdQuery,
  IMPORT_MANIFEST_FORMAT,
  MAX_MANIFEST_HEADER_CHARS,
} from './import-manifest.ts';
import { Landscape } from './landscape.ts';
import {
  ImportDryRunQuery,
  ImportImpact,
  ImportResult,
  Model,
  ModelPage,
  ModelStage,
  PutModelDryRunResult,
  PutModelResult,
  RevisionFacts,
  RevisionPage,
} from './models.ts';
import {
  BulkPlacementDecisionBody,
  BulkPlacementDecisionResult,
  Placement,
  PlacementAssertion,
  PlacementAssertionList,
  PlacementDecisionBody,
  PlacementDecisionResult,
  PlacementPage,
  PlacementQuery,
  PostPlacementsBody,
  PostPlacementsResult,
  UnplacedProcessPage,
  ValueChainDetail,
  ValueChainFindingList,
  ValueChainStepDetail,
} from './placements.ts';
import {
  AnswerOpenQuestionBody,
  AnswerOpenQuestionResult,
  AnswerSheetBody,
  AnswerSheetQuery,
  AnswerSheetResult,
  MAX_ANSWER_CHARS,
  MAX_ANSWER_SHEET_BODY_BYTES,
  MAX_ANSWER_SHEET_ROWS,
  OPEN_QUESTION_CSV_COLUMNS,
  OpenQuestionActionBody,
  OpenQuestionActionResult,
  OpenQuestionAnswerParam,
  OpenQuestionExportQuery,
  OpenQuestionPage,
  OpenQuestionParam,
  OpenQuestionQuery,
  WithdrawOpenQuestionAnswerResult,
} from './open-questions.ts';
import {
  MAX_IMPACT_OPEN_ENDS,
  MAX_NETWORK_MODELS,
  MAX_NETWORK_RELATIONS,
  MAX_PATHS,
  MAX_REACHED,
  NetworkImpact,
  NetworkImpactQuery,
  NetworkPaths,
  NetworkPathsQuery,
  NetworkQuery,
  NetworkReadTooLarge,
  ProcessNetwork,
} from './network.ts';
import { CreateProjectBody, Project, ProjectPage, ProjectSummary } from './projects.ts';
import {
  FindingList,
  FindingQuery,
  NoLinkList,
  NoLinkQuery,
  Relation,
  RelationAssertion,
  RelationAssertionList,
  RelationPage,
  RelationQuery,
} from './relations.ts';
import {
  BulkDecisionBody,
  BulkDecisionResult,
  DecisionBody,
  DecisionResult,
  NoteBody,
  ProposeRelationBody,
  ProposeRelationResult,
} from './review.ts';
import {
  CreateValueChainBody,
  MAX_VALUE_CHAIN_DEPTH,
  MAX_VALUE_CHAIN_REV,
  SaveValueChainQuery,
  SaveValueChainResult,
  ValueChainDocument,
  ValueChainKey,
  ValueChainList,
  ValueChainRevisionPage,
} from './value-chains.ts';

const JSON_TYPE = 'application/json';

function json<T extends z.ZodType>(schema: T, description: string) {
  return { description, content: { [JSON_TYPE]: { schema } } };
}

/**
 * `Retry-After` of a 429 or 503 problem (owner decision 39): the seconds a
 * client waits before it sends the request again; nothing was done.
 */
const RETRY_AFTER = z.object({
  'Retry-After': z.string().meta({
    description: 'Seconds to wait before sending the request again (nothing was done)',
  }),
});

/** The statuses whose problems carry `Retry-After` (`RETRY_AFTER_CODES`). */
const RETRY_AFTER_STATUSES: ReadonlySet<number> = new Set(
  RETRY_AFTER_CODES.map((code) => PROBLEMS[code].status),
);

/**
 * Problem responses for the given codes (duplicates ignored), grouped by
 * HTTP status; 429 and 503 with their `Retry-After` header.
 */
function problems(...codes: ProblemCode[]) {
  const out: Record<
    number,
    {
      description: string;
      content: Record<string, { schema: typeof ApiProblem }>;
      headers?: typeof RETRY_AFTER;
    }
  > = {};
  for (const code of new Set(codes)) {
    const { status } = PROBLEMS[code];
    const prev = out[status];
    out[status] = {
      description: prev ? `${prev.description}, \`${code}\`` : `Problem: \`${code}\``,
      content: { [PROBLEM_CONTENT_TYPE]: { schema: ApiProblem } },
      ...(RETRY_AFTER_STATUSES.has(status) ? { headers: RETRY_AFTER } : {}),
    };
  }
  return out;
}

const projectParams = ProjectParam;
const modelParams = ProjectParam.extend({ model: ModelId });
const revisionParams = modelParams.extend({ revision: RevisionId });
const relationParams = ProjectParam.extend({ relation: RelationId });
const analysisParams = z.object({ analysis: AnalysisTaskId });
const chainParams = ProjectParam.extend({ key: ValueChainKey });
const chainRevisionParams = chainParams.extend({
  rev: z.coerce.number().int().min(1).max(MAX_VALUE_CHAIN_REV),
});
const stepParams = chainParams.extend({ elementId: z.string().min(1).max(128) });
const placementParams = chainParams.extend({ placement: PlacementId });
const projectAnalysisParams = ProjectParam.extend({ analysis: AnalysisTaskId });
const autoAcceptRuleParams = ProjectParam.extend({ rule: AutoAcceptRuleId });
const openQuestionParams = ProjectParam.extend(OpenQuestionParam.shape);
const openQuestionAnswerParams = ProjectParam.extend(OpenQuestionAnswerParam.shape);
const elementParams = modelParams.extend({ elementId: z.string().min(1).max(255) });
const amendmentParams = ProjectParam.extend({ amendment: ModelAmendmentId });

/**
 * Problems of the amendment writes (M6 §4.8 c): agents get
 * `human-decision-required` (with `reviewUrl`), a scope without `analyzr:write`
 * or `analyzr:review` `insufficient-scope`, a viewer `forbidden`.
 */
const AMENDMENT_WRITE_PROBLEMS = [
  'human-decision-required',
  'forbidden',
  'insufficient-scope',
] as const;

/**
 * The writes that rest on the open questions (owner decision 36, blind review
 * 14): refused while the server is too busy for the head's candidate pass.
 */
const BUSY_REFUSED =
  "While the server is too busy for the head's candidate pass, the answer is 503 " +
  '`server-busy` and nothing is written (the open questions rest on the candidates: without ' +
  'them, every process would look isolated); try again later. A landscape whose pass is too ' +
  'complex is answered as usual, without `isolated-process` items.';

/**
 * What the amendment routes answer where the server's parser refuses the
 * model's stored bytes now (owner decision 34): 422 `bpmn-invalid` with the
 * refusal's code as `reason` and the step as `step` (`BPMN_REFUSAL_STEPS`).
 */
const STORED_BYTES_REFUSED =
  'Where the server refuses to read the stored bytes of the model now (a limit stricter than ' +
  "when they were stored, the parse pool's CPU time or memory of one file, the request's " +
  "budget of CPU time for parsing, the parse pool's wall-clock backstop on a busy server), " +
  "the answer is 422 `bpmn-invalid` with the refusal's code as `reason` (`too-complex`, " +
  '`budget-exhausted`, `server-busy`, `too-many-elements`, `not-xml`, …) and the refused ' +
  'step as `step`: `read-stored` (reading the stored bytes for amendments) or ' +
  '`apply-amendments` (applying the live amendments to them). A corrected import of the ' +
  'model is the remedy, for `server-busy` trying again later, for `budget-exhausted` less ' +
  'work in one request. Withdrawing every amendment of the model at once (a human: ' +
  '`POST …/models/{model}/amendments/withdrawal`, ' +
  '`analyzr amendments withdraw --model <key> -p <project>`, or „Alle Ergänzungen dieses ' +
  "Modells zurücknehmen“ in the web) applies none and takes the uploaded revision's stored " +
  'facts (it reads the stored bytes only where those facts are of an earlier facts version), ' +
  'so it also ends a refusal at `apply-amendments` and one at `read-stored` of a withdrawal ' +
  "that leaves amendments, but for `server-busy` and `budget-exhausted`; the problem's " +
  '`detail` names it there.';

/**
 * The limit per caller (owner decision 39, „Anfragegrenzen“) on the routes
 * that parse BPMN, write models or save value chains: 429 beyond it. The
 * read routes count only while they read BPMN themselves (the owner's
 * „Nur echtes Parsen zählen“ of 2026-12-10), and a server with one parse
 * worker allows one fewer („Limit nach Kapazität“).
 */
const CALLER_LIMITED =
  'A caller (its principal: an agent token, or the owner on the web and the CLI alike) may ' +
  `have at most ${MAX_CALLER_REQUESTS} parse-heavy requests in flight at once (one fewer than the ` +
  'four parse workers a server has at most; a server with fewer allows one fewer than its ' +
  'workers and the places of its parse queue together, 2 with one worker): the PUT and the ' +
  "import of models and their dry runs, a model's deletion, amendments, withdrawals and their " +
  'dry runs, and the saves, dry runs and deletions of value chains count from their start; the ' +
  'amendable fields and the change list only once they start reading BPMN themselves (the same ' +
  'reading of a model version is shared between requests and kept a while: a request that ' +
  'waits for it or finds it counts not). Beyond them the answer is 429 `too-many-requests` ' +
  `(\`reason: ${CALLER_LIMIT_REASON}\`, \`limit\`) with \`Retry-After\` and nothing is done ` +
  '(owner decision 39).';

/**
 * The parse queue's bound and the deadline of a parse (owner decision 39):
 * 503 while the queue is full, `server-busy` past the deadline.
 */
const PARSE_QUEUE_LIMITED =
  "While the server's queue of BPMN to read is full, the answer is 503 `server-busy` " +
  `(\`reason: ${PARSE_QUEUE_FULL_REASON}\`) with \`Retry-After\` and nothing is written. A file ` +
  'whose reading waited for a worker and ran longer than 60 s in all is refused as ' +
  '`server-busy` (422 `bpmn-invalid`; try again later). A request whose client went away ' +
  'starts no further parse.';

/**
 * Reading outside the write's transaction (owner decision 39): the write
 * checks what the reading rests on, reads once more, then 409.
 */
const READ_AGAIN_ONCE =
  'The BPMN is read outside the transaction; the write checks under the project lock that ' +
  "the model's head and live amendments are still those it was read with. Where they changed, " +
  'it is read once more, and where they changed again meanwhile, the answer is 409 `conflict` ' +
  'and nothing is written (send it again).';

/**
 * A read outside the transaction (owner decision 39, blind review 17): a
 * read writes nothing stale, so it reads again, and past 12 readings 503.
 */
const READ_AGAIN =
  'The BPMN is read outside the transaction; where the model changes meanwhile, it is read ' +
  'again, and where it changed at each of 12 readings, the answer is 503 `server-busy` ' +
  `(\`reason: ${MODEL_CHANGING_REASON}\`) with \`Retry-After\`.`;

/** {@link READ_AGAIN} of a dry run, after the write's {@link READ_AGAIN_ONCE}. */
const DRY_RUN_READS_AGAIN =
  'A dry run writes nothing and reads again instead of answering 409 (past 12 readings 503 ' +
  `\`server-busy\`, \`reason: ${MODEL_CHANGING_REASON}\`).`;

/** {@link READ_AGAIN_ONCE} of an upload: only a model's live amendments count. */
const UPLOAD_READ_AGAIN_ONCE =
  "The files are read outside the transaction; where a model's live amendments change while " +
  'its file is read, it is read once more with them, and where they changed again meanwhile, ' +
  'the answer is 409 `conflict` and nothing is written (send it again).';

function jsonBody<T extends z.ZodType>(schema: T) {
  return { required: true, content: { [JSON_TYPE]: { schema } } };
}

/**
 * Problems of the pipeline routes (`/analyses/…`): the lease rules of
 * CONCEPT §3 (`lease-lost`, `task-cancelled`, `already-submitted`) on top of
 * the read problems.
 */
const LEASE_PROBLEMS = ['lease-lost', 'task-cancelled', 'already-submitted'] as const;

/**
 * Problems of the review routes: agents get `human-decision-required`
 * (with `reviewUrl`), a stale `version` or count gets `conflict`, a stale
 * `If-Match` `precondition-failed`.
 */
const REVIEW_PROBLEMS = [
  'human-decision-required',
  'forbidden',
  'conflict',
  'validation-failed',
] as const;
const BpmnXml = z.string().meta({ id: 'BpmnXml', description: 'BPMN 2.0 XML document (UTF-8).' });

/**
 * Problems of value chain writes (M4): agents get `human-decision-required`
 * with the value chain `reviewUrl`, a document that fails schema-model or the
 * analyzr rules `value-chain-invalid` (with `violations`), a newer schema
 * version `value-chain-unsupported-version`.
 */
const CHAIN_WRITE_PROBLEMS = [
  'human-decision-required',
  'forbidden',
  'value-chain-invalid',
  'value-chain-unsupported-version',
  'payload-too-large',
] as const;

/** ETag of a value chain revision: `"r<rev>"`. */
const REVISION_ETAG = z.object({ ETag: z.string().meta({ description: '`"r<rev>"`' }) });
/** ETag of an auto-accept rule's head revision: `"r<revision>"`. */
const RULE_ETAG = z.object({ ETag: z.string().meta({ description: '`"r<revision>"`' }) });
/**
 * Problems of the auto-accept rule routes (owner decision 19): owners on an
 * interactive client only (`forbidden` for agent tokens and editors). The
 * ledger is for every human reviewer instead (`human-decision-required` for
 * agent tokens, `forbidden` for viewers).
 */
const AUTO_ACCEPT_PROBLEMS = ['forbidden', 'validation-failed'] as const;
/** ETag of a placement version: `"<version>"`, for `If-Match` on decisions. */
const VERSION_ETAG = z.object({ ETag: z.string().meta({ description: '`"<version>"`' }) });

/** `If-None-Match` of a read that answers 304. */
const IF_NONE_MATCH = z.object({ 'if-none-match': z.string().max(200).optional() });

/** ETag and caching of the process network's answers (M5 §2.8). */
const NETWORK_ETAG = z.object({
  ETag: z.string().meta({
    description: '`"s<seq>-n<version>"`: the project\'s event seq and the projection\'s version',
  }),
  'Cache-Control': z.string().meta({ description: '`no-cache`' }),
});

/**
 * What every route of the process network shares (M5 §2.7, §2.8, §3.5): the read path, its
 * bounds, 404 for a process that is not in the network, the ETag.
 */
const NETWORK_READ =
  'Projected on read from stored head state: it parses no BPMN and never waits for a ' +
  `candidate pass. Past a read bound (more than ${MAX_NETWORK_MODELS} live models or ` +
  `${MAX_NETWORK_RELATIONS} non-obsolete relations) the answer is only the totals ` +
  '(`NetworkReadTooLarge`), and nothing is projected. A process ref that is not a process of a ' +
  'live model answers 404 `not-found`, a malformed one 422. `ETag: "s<seq>-n<version>"` changes ' +
  "with every event of the project and with the projection's version; `If-None-Match` with " +
  'it answers 304.';

/**
 * Problems of every route below `/projects/{project}`: no or a rejected
 * credential, a token without the scope, an unknown or foreign project or
 * resource, and malformed params or query (422 from the server's validation
 * hook).
 */
const READ_PROBLEMS = [
  'unauthorized',
  'insufficient-scope',
  'not-found',
  'validation-failed',
] as const;

/**
 * Methods a read-only demo (`ANALYZR_DEMO=readonly`, owner decision 20) serves; it answers
 * every other method with 403 `demo-readonly`, except on
 * {@link DEMO_WRITE_EXEMPT_OPERATIONS}.
 */
export const DEMO_SAFE_METHODS = ['get', 'head', 'options'] as const;

/**
 * The only write routes a read-only demo serves: opening and ending the
 * visitor's (viewer) session of the web UI.
 */
export const DEMO_WRITE_EXEMPT_OPERATIONS = ['createSession', 'deleteSession'] as const;

/**
 * Adds 403 `demo-readonly` to every route a read-only demo refuses (method
 * not GET, not a session route), in status order and merged into an existing
 * 403. Done once here, so a new write route can never miss it.
 */
function withDemoReadOnly<T extends Record<string, RouteConfig>>(routes: T): T {
  const exempt: readonly string[] = DEMO_WRITE_EXEMPT_OPERATIONS;
  const safe: readonly string[] = DEMO_SAFE_METHODS;
  const demo = problems('demo-readonly')[PROBLEMS['demo-readonly'].status];
  const out: Record<string, RouteConfig> = {};
  for (const [name, route] of Object.entries(routes)) {
    if (safe.includes(route.method) || exempt.includes(route.operationId ?? name) || !demo) {
      out[name] = route;
      continue;
    }
    const status = String(PROBLEMS['demo-readonly'].status);
    const responses: RouteConfig['responses'] = {};
    let placed = false;
    for (const [code, response] of Object.entries(route.responses)) {
      if (code === status) {
        const previous = response as { description: string };
        responses[code] = {
          ...response,
          description: `${previous.description}, \`demo-readonly\``,
        };
        placed = true;
        continue;
      }
      if (!placed && Number(code) > Number(status)) {
        responses[status] = demo;
        placed = true;
      }
      responses[code] = response;
    }
    if (!placed) responses[status] = demo;
    out[name] = { ...route, responses };
  }
  return out as T;
}

/**
 * Every REST route of the analyzr API (CONCEPT §5), as zod-to-openapi route
 * configs. The server mounts them with `@hono/zod-openapi`'s `createRoute`;
 * `buildOpenApiDocument()` turns them into the OpenAPI 3.1 document the client
 * is generated from. Paths are absolute (`/health`, `/api/v1/...`).
 *
 * `{project}` takes a project id or key. `{key}` in `models/by-key/{key}` is a
 * model key with `/` percent-encoded as `%2F`.
 *
 * Every route whose method is not GET, except the session routes, also
 * documents 403 `demo-readonly` ({@link withDemoReadOnly}): a read-only demo
 * (`ANALYZR_DEMO=readonly`, owner decision 20) refuses it before anything else runs.
 */
export const apiRoutes = withDemoReadOnly({
  getHealth: {
    method: 'get',
    path: '/health',
    operationId: 'getHealth',
    tags: ['system'],
    summary: 'Liveness and database ping',
    security: [],
    responses: { 200: json(Health, 'Server health'), 503: json(Health, 'Database unreachable') },
  },
  createSession: {
    method: 'post',
    path: `${API_PREFIX}/session`,
    operationId: 'createSession',
    tags: ['system'],
    summary: 'Local mode: open an owner session (HttpOnly cookie) for the web UI or the CLI',
    description:
      `Local mode only (\`ANALYZR_AUTH=local\`). Sets the \`${SESSION_COOKIE}\` cookie (HttpOnly, ` +
      'SameSite=Strict); requests carrying it act as the single owner on an interactive client. ' +
      'The server accepts it only from localhost (Host and Origin checks). On a read-only demo ' +
      '(`ANALYZR_DEMO=readonly`, `Health.demo`) the session is a viewer with scope `analyzr:read` ' +
      "instead, accepted from the demo's public origins. A body over " +
      `${MAX_SESSION_BODY_BYTES} bytes answers 413 \`payload-too-large\` before it is read.`,
    security: [],
    request: {
      body: { required: false, content: { [JSON_TYPE]: { schema: CreateSessionBody } } },
    },
    responses: {
      200: {
        ...json(Me, 'The owner'),
        headers: z.object({
          'Set-Cookie': z.string().meta({ description: `\`${SESSION_COOKIE}=…\`` }),
        }),
      },
      ...problems('forbidden', 'payload-too-large', 'unsupported-media-type', 'validation-failed'),
    },
  },
  deleteSession: {
    method: 'delete',
    path: `${API_PREFIX}/session`,
    operationId: 'deleteSession',
    tags: ['system'],
    summary: 'Local mode: end the owner session (clears the cookie)',
    security: [],
    responses: { 204: { description: 'Session cookie cleared' } },
  },
  getMe: {
    method: 'get',
    path: `${API_PREFIX}/me`,
    operationId: 'getMe',
    tags: ['system'],
    summary: 'The authenticated caller',
    responses: { 200: json(Me, 'The caller'), ...problems('unauthorized') },
  },

  listProjects: {
    method: 'get',
    path: `${API_PREFIX}/projects`,
    operationId: 'listProjects',
    tags: ['projects'],
    summary: 'Projects the caller is a member of',
    request: { query: PageQuery },
    responses: {
      200: json(ProjectPage, 'A page of projects'),
      ...problems('unauthorized', 'insufficient-scope', 'validation-failed'),
    },
  },
  createProject: {
    method: 'post',
    path: `${API_PREFIX}/projects`,
    operationId: 'createProject',
    tags: ['projects'],
    summary: 'Create a project; the caller becomes its owner',
    request: { body: { required: true, content: { [JSON_TYPE]: { schema: CreateProjectBody } } } },
    responses: {
      201: json(Project, 'The new project'),
      ...problems('unauthorized', 'forbidden', 'conflict', 'validation-failed'),
    },
  },
  getProject: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}`,
    operationId: 'getProject',
    tags: ['projects'],
    summary: 'One project',
    request: { params: projectParams },
    responses: { 200: json(Project, 'The project'), ...problems(...READ_PROBLEMS) },
  },
  getProjectSummary: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/summary`,
    operationId: 'getProjectSummary',
    tags: ['projects'],
    summary: "A project's open work and the time of its latest change (the projects list)",
    description:
      'The counts of the project tabs’ badges in one call: `reviewItems` (relations proposed, ' +
      'or accepted with an endpoint that changed or is missing), `openPlacements` (the same ' +
      'rule on the value chain, 0 without one) and `ask` (the open questions’ `totals.ask` of ' +
      '`state=open`), plus `lastEventAt` and `pairsToJudge` (about how many possible relations ' +
      'the agents’ next run will judge: those of the relations tasks an agent may claim now, ' +
      'each pair once, without judged and settled pairs; tasks an agent holds count not). ' +
      'Readable by every member (permission `read`); the web UI shows the badge counts only to ' +
      'roles that may decide (editor, owner), and `pairsToJudge` to every member beside the ' +
      'models waiting for an agent. An answer whose candidate pass was `server-busy` carries ' +
      '`Cache-Control: no-store`.',
    request: { params: projectParams },
    responses: {
      200: json(ProjectSummary, 'The project summary'),
      ...problems(...READ_PROBLEMS),
    },
  },

  listModels: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/models`,
    operationId: 'listModels',
    tags: ['models'],
    summary: 'Models of a project, optionally filtered by pipeline stage',
    request: { params: projectParams, query: PageQuery.extend({ stage: ModelStage.optional() }) },
    responses: { 200: json(ModelPage, 'A page of models'), ...problems(...READ_PROBLEMS) },
  },
  getModel: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/models/{model}`,
    operationId: 'getModel',
    tags: ['models'],
    summary: 'One model',
    request: { params: modelParams },
    responses: { 200: json(Model, 'The model'), ...problems(...READ_PROBLEMS) },
  },
  deleteModel: {
    method: 'delete',
    path: `${API_PREFIX}/projects/{project}/models/{model}`,
    operationId: 'deleteModel',
    tags: ['models'],
    summary: 'Delete a model; partner relations become `missing`',
    description: CALLER_LIMITED,
    request: { params: modelParams },
    responses: {
      204: { description: 'Deleted' },
      ...problems(...READ_PROBLEMS, 'forbidden', 'too-many-requests'),
    },
  },
  getModelDeletionImpact: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/models/{model}/deletion-impact`,
    operationId: 'getModelDeletionImpact',
    tags: ['models'],
    summary: 'What deleting a model would change (nothing is deleted)',
    description:
      'M6 §3.5: the impact of an import, computed with the model removed from the head facts: ' +
      'accepted relations whose end would go missing, rule stances withdrawn, findings added and ' +
      'resolved; `files` and `absentKeys` are empty. For an owner on an interactive client also ' +
      'the unique calls from derived models their auto-accept rules would accept ' +
      '(`autoAcceptedCalls`, M6 S2c-3). Permission `read`.',
    request: { params: modelParams },
    responses: {
      200: json(ImportImpact, 'The impact of the deletion'),
      ...problems(...READ_PROBLEMS),
    },
  },
  putModelByKey: {
    method: 'put',
    path: `${API_PREFIX}/projects/{project}/models/by-key/{key}`,
    operationId: 'putModelByKey',
    tags: ['models'],
    summary: 'Upload raw BPMN: 201 new model, 200 new revision or unchanged',
    description:
      "The optional header `Analyzr-Manifest` declares the file's provenance (M6 §3.2, §3.3): " +
      `the base64url of the UTF-8 JSON of an \`${IMPORT_MANIFEST_FORMAT}\` manifest that lists ` +
      'exactly this file (its `key`, if given, equal to `{key}`). The declared fields are stored ' +
      'on the uploaded revision; a checksum mismatch or a known tool id are `importWarnings`, ' +
      'the file is stored all the same. Identical bytes stay `unchanged` and keep the first ' +
      "revision's provenance and its trust class; the identity a manifest declares (system, " +
      "tool id, tool folder, link) is recorded for them too when it differs from the model's " +
      '(M6 S2b follow-up step 5; `provenance-kept` when the manifest declares another ' +
      'derivation, `trust-kept` when this request would classify the file differently, M6 ' +
      'S2c). `dryRun=true` (M6 §3.5) answers the would-be outcome ' +
      'with its warnings and the `impact` and writes nothing (permission `read`); it ' +
      'classifies the file by its own credential, so `impact.callsProposed` names the unique ' +
      'calls that would only be proposed, and for an owner on an interactive client ' +
      '`impact.autoAcceptedCalls` those of them their auto-accept rules would accept (M6 S2c-3). ' +
      `${UPLOAD_READ_AGAIN_ONCE} ${DRY_RUN_READS_AGAIN} ${CALLER_LIMITED} ${PARSE_QUEUE_LIMITED}`,
    request: {
      params: projectParams.extend({ key: ModelKey }),
      query: ImportDryRunQuery,
      headers: z.object({
        'analyzr-manifest': z
          .string()
          .max(MAX_MANIFEST_HEADER_CHARS)
          .optional()
          .meta({
            description: `base64url of the UTF-8 JSON of a one-file \`${IMPORT_MANIFEST_FORMAT}\` manifest`,
          }),
      }),
      body: {
        required: true,
        content: { 'application/xml': { schema: BpmnXml }, 'text/xml': { schema: BpmnXml } },
      },
    },
    responses: {
      200: json(
        z.union([PutModelResult, PutModelDryRunResult]),
        'New revision, `unchanged` for identical content, or a dry run',
      ),
      201: json(PutModelResult, 'New model'),
      ...problems(
        ...READ_PROBLEMS,
        'forbidden',
        'conflict',
        'payload-too-large',
        'unsupported-media-type',
        'bpmn-invalid',
        'validation-failed',
        'too-many-requests',
        'server-busy',
      ),
    },
  },
  listRevisions: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/models/{model}/revisions`,
    operationId: 'listRevisions',
    tags: ['models'],
    summary: 'Revisions of a model, newest first',
    request: { params: modelParams, query: PageQuery },
    responses: { 200: json(RevisionPage, 'A page of revisions'), ...problems(...READ_PROBLEMS) },
  },
  getRevisionContent: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/models/{model}/revisions/{revision}/content`,
    operationId: 'getRevisionContent',
    tags: ['models'],
    summary: 'The verbatim BPMN bytes of a revision',
    request: { params: revisionParams },
    responses: {
      200: { description: 'BPMN XML', content: { 'application/xml': { schema: BpmnXml } } },
      ...problems(...READ_PROBLEMS),
    },
  },
  getRevisionFacts: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/models/{model}/revisions/{revision}/facts`,
    operationId: 'getRevisionFacts',
    tags: ['models'],
    summary: 'Facts extracted from a revision',
    request: { params: revisionParams },
    responses: { 200: json(RevisionFacts, 'Facts'), ...problems(...READ_PROBLEMS) },
  },
  importModels: {
    method: 'post',
    path: `${API_PREFIX}/projects/{project}/imports`,
    operationId: 'importModels',
    tags: ['models'],
    summary: 'Import up to 50 BPMN files; the model key is the pinned or the slugified path',
    description:
      `An optional part \`manifest\` holds the JSON of an \`${IMPORT_MANIFEST_FORMAT}\` manifest ` +
      "(M6 §3.2; the CLI sends each batch's subset): a listed file gets the key it pins " +
      '(else its path decides) and the declared provenance on its uploaded revision. A ' +
      'checksum mismatch, a tool id another live key already has (`external-id-moved`) and a ' +
      "tool id that differs from the key's identity (its newest identity row, " +
      'M6 S2b follow-up step 5; `external-id-changed`) are ' +
      '`importWarnings`, and so is an unchanged file whose manifest entry declares another ' +
      'derivation than its revision keeps (`provenance-kept`) or that this request would give ' +
      'another trust class than the one analyzr keeps (`trust-kept`, M6 S2c); the file is ' +
      'imported all the same. Identical bytes keep their first provenance, but the identity ' +
      'their manifest entry declares (system, tool id, tool folder, link) is recorded as the ' +
      "model's when it differs from it (M6 S2b follow-up step 5): `identityUpdated` marks such " +
      'a file. An invalid manifest refuses the request (422 ' +
      '`validation-failed`, reason `invalid-manifest`). `dryRun=true` (M6 §3.5) answers the ' +
      'same outcomes and the `impact` and writes nothing: permission `read`, no project lock, ' +
      'so a read-only token can preview a bundle. A dry run classifies the files by its own ' +
      'credential (M6 S2c), so a read-only token previews them as agent uploads. For an owner ' +
      'on an interactive client the impact also names the unique calls from derived models ' +
      'their auto-accept rules would accept in the same write (`autoAcceptedCalls`, M6 S2c-3); ' +
      'nobody else gets it. One dry run covers one request; a call into a later batch shows as ' +
      'unresolved. The parts are counted while the body arrives: past 50 files, a second ' +
      '`manifest`, 64 parts in all or a part whose header block has more than 16 KiB the ' +
      'answer is 422 `validation-failed`, past 26 MiB 413 `payload-too-large`, before the rest ' +
      'is read. ' +
      `${UPLOAD_READ_AGAIN_ONCE} ${DRY_RUN_READS_AGAIN} ${CALLER_LIMITED} ${PARSE_QUEUE_LIMITED}`,
    request: {
      params: projectParams,
      query: ImportDryRunQuery,
      body: {
        required: true,
        content: {
          'multipart/form-data': {
            schema: z
              .object({
                files: z
                  .array(z.string().meta({ format: 'binary' }))
                  .min(1)
                  .meta({
                    description:
                      'BPMN files; each part’s filename is its path below the import root.',
                  }),
                manifest: z
                  .string()
                  .optional()
                  .meta({
                    description: `JSON of an \`${IMPORT_MANIFEST_FORMAT}\` manifest (\`analyzr-import.json\`) for these files.`,
                  }),
              })
              .meta({ id: 'ImportModelsBody' }),
          },
        },
      },
    },
    responses: {
      200: json(ImportResult, 'Outcome per file (with `impact` on a dry run)'),
      ...problems(
        ...READ_PROBLEMS,
        'forbidden',
        'conflict',
        'payload-too-large',
        'unsupported-media-type',
        'validation-failed',
        'too-many-requests',
        'server-busy',
      ),
    },
  },

  listExternalIds: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/external-ids`,
    operationId: 'listExternalIds',
    tags: ['models'],
    summary: 'The source-system identity of every live model (to rebuild a key map)',
    description:
      'M6 §3.4: per live model with a declared identity, its key, the system, the tool id ' +
      '(`null` when the manifest named none) and the tool folder from its newest identity row ' +
      '(M6 S2b follow-up step 5): what the newest import or PUT whose manifest listed it ' +
      'declared, also for unchanged bytes; an upload without a manifest leaves it as it was. ' +
      "Sorted by key; `system` keeps one system. The integrate skill rebuilds a lost workspace's " +
      '`keymap.json` from it.',
    request: { params: projectParams, query: ExternalIdQuery },
    responses: {
      200: json(ExternalIdList, 'The identities'),
      ...problems(...READ_PROBLEMS),
    },
  },

  getAmendable: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/models/{model}/elements/{elementId}/amendable`,
    operationId: 'getAmendable',
    tags: ['amendments'],
    summary: 'The fields of an element a model amendment can set (ETag `"r<headRev>"`)',
    description:
      'M6 §4.8 c: per field the element allows (call target, message or signal name, start or ' +
      'end name, process documentation), the value on the head and on the uploaded revision, ' +
      'whether it can be set and why not (`only-open-questions`: no open question names it, it ' +
      'is neither empty nor unresolved and no live amendment set it; `expression`, ' +
      '`cmmn-call`, …), its live amendment, the elements reading a message name and the ' +
      "suggestions (processes, names with their endpoints, labels), plus the element's " +
      'amendment history. An endpoint that references a message or signal yields the field of ' +
      'that message or signal (every endpoint referencing it changes with it); a pool resolves ' +
      'to its process. `ETag: "r<headRev>"` is what the save sends as `If-Match`. A deleted ' +
      'model, or an element the head has no fact and no amendable field for, is 404 ' +
      `\`not-found\`. ${STORED_BYTES_REFUSED} ${READ_AGAIN} ${CALLER_LIMITED} ${PARSE_QUEUE_LIMITED}`,
    request: { params: elementParams },
    responses: {
      200: {
        ...json(AmendableElement, 'The amendable fields'),
        headers: z.object({ ETag: z.string().meta({ description: '`"r<headRev>"`' }) }),
      },
      ...problems(...READ_PROBLEMS, 'bpmn-invalid', 'too-many-requests', 'server-busy'),
    },
  },
  amendModel: {
    method: 'post',
    path: `${API_PREFIX}/projects/{project}/models/{model}/amendments`,
    operationId: 'amendModel',
    tags: ['amendments'],
    summary:
      'Amend fields of a model: a new amended head (`If-Match: "r<headRev>"`; `?dryRun=true` first)',
    description:
      `Records up to ${MAX_AMENDMENT_ITEMS} amendments of one model (M6 §4.8 c) in one transaction ` +
      'under the project lock: the uploaded revision stays as it came, and analyzr writes an ' +
      'amended revision computed from its bytes by byte-preserving splices (never a ' +
      'bpmn-moddle round trip), checked by extracting it again; it becomes the head, with ' +
      '`source.kind: amendment`, its `upstream` and the plan of every live amendment. A new ' +
      'amendment of an element and op supersedes the live one. Events: `model.amended` (ids, ' +
      "elements and ops, no values), then the amended revision's `model.revised`. The new head " +
      'sets off what any change from the tool does (rules, endpoint states, the relations task, ' +
      'the placement input); a manual link from the call to the target it now calls, and one to ' +
      'a `partner` whose key-tier proposal the amendment accepts, is retired by a human ' +
      'rejection. Each item is `recorded`, `unchanged` (identical to its live amendment) or ' +
      '`not-applicable` with the reason; a request with a `not-applicable` item writes nothing ' +
      "(422 `validation-failed`, `reason: 'amendment-not-applicable'`, the items in `items`). " +
      'The answer carries the effect at the element and the cost (pairs to re-judge, a claimed ' +
      'relations task); `dryRun=true` computes the same and writes nothing. `If-Match: ' +
      '"r<headRev>"` is required (428 `precondition-required`) and checked under the lock (412 ' +
      '`revision-conflict` with `headRev`). Humans only and both permissions `review` and ' +
      '`write`: agent tokens get 403 `human-decision-required` with `reviewUrl`, a scope ' +
      `without both 403 \`insufficient-scope\`. A deleted model is 404 \`not-found\`. ${STORED_BYTES_REFUSED} ` +
      `${BUSY_REFUSED} So is the dry run (the fields an amendment may set rest on them). ` +
      `${READ_AGAIN_ONCE} ${DRY_RUN_READS_AGAIN} ${CALLER_LIMITED} ${PARSE_QUEUE_LIMITED}`,
    request: {
      params: modelParams,
      query: AmendModelQuery,
      headers: z.object({ 'if-match': z.string().max(200).optional() }),
      body: jsonBody(AmendModelBody),
    },
    responses: {
      200: json(AmendModelResult, 'A dry run, or `unchanged`'),
      201: json(AmendModelResult, 'The amendments were recorded'),
      ...problems(
        ...READ_PROBLEMS,
        ...AMENDMENT_WRITE_PROBLEMS,
        'conflict',
        'revision-conflict',
        'precondition-required',
        'bpmn-invalid',
        'too-many-requests',
        'server-busy',
      ),
    },
  },
  withdrawModelAmendments: {
    method: 'post',
    path: `${API_PREFIX}/projects/{project}/models/{model}/amendments/withdrawal`,
    operationId: 'withdrawModelAmendments',
    tags: ['amendments'],
    summary: 'Withdraw every live amendment of a model in one step (humans only)',
    description:
      '„Alle Ergänzungen dieses Modells zurücknehmen“ (M6 §4.8 c): one withdrawal row per live ' +
      'amendment (reason `withdrawn`, a `model.amendment_withdrawn` event each) and one ' +
      're-derivation from the uploaded revision, a new revision whose bytes equal the uploaded ' +
      "revision's. A deleted model keeps its amendments live until withdrawn; a withdrawal " +
      'there records its rows only and writes no revision. Nothing live answers 200 ' +
      '`unchanged`. `If-Match: "r<headRev>"` (optional) names the head the human saw and is ' +
      'checked under the project lock (412 `revision-conflict` with `headRev`), so an amendment ' +
      'recorded meanwhile is not withdrawn unseen. `dryRun=true` answers what would be ' +
      'withdrawn and the `cost` of the new head (pairs to re-judge, a claimed relations task) ' +
      `and writes nothing. Permissions \`review\` and \`write\`, humans only. ${STORED_BYTES_REFUSED} ` +
      `${READ_AGAIN_ONCE} ${DRY_RUN_READS_AGAIN} ${CALLER_LIMITED} ${PARSE_QUEUE_LIMITED}`,
    request: {
      params: modelParams,
      query: WithdrawAmendmentsQuery,
      headers: z.object({ 'if-match': z.string().max(200).optional() }),
    },
    responses: {
      200: json(WithdrawAmendmentsResult, 'A dry run, or nothing was live (`unchanged`)'),
      201: json(WithdrawAmendmentsResult, 'The amendments were withdrawn'),
      ...problems(
        ...READ_PROBLEMS,
        ...AMENDMENT_WRITE_PROBLEMS,
        'conflict',
        'revision-conflict',
        'bpmn-invalid',
        'too-many-requests',
        'server-busy',
      ),
    },
  },
  listAmendments: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/amendments`,
    operationId: 'listAmendments',
    tags: ['amendments'],
    summary: 'The model amendments of a project, oldest first, filtered by model and state',
    description:
      "Every amendment with its state: a live one's outcome on its model's head (`applied`, " +
      '`in-source`, `conflict` with its reason) or how it ended (`withdrawn`, `superseded`); ' +
      '`modelDeleted` marks those of a deleted model. `modelKey` matches a model or a folder.',
    request: { params: projectParams, query: AmendmentListQuery },
    responses: {
      200: json(ModelAmendmentList, 'The amendments'),
      ...problems(...READ_PROBLEMS),
    },
  },
  exportAmendments: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/amendments/export`,
    operationId: 'exportAmendments',
    tags: ['amendments'],
    summary: 'The change list for the source tool, as Markdown or CSV (`since=<seq>`)',
    description:
      'The amendments matching the filters, grouped per model (name and key), each with the ' +
      "pool or process and lane, the element's German type and name, the field, before → " +
      'after, who, when and the state; a call target names its process and model, marked ' +
      '„Ziel nicht mehr in der Landschaft“ when no head process has that id; a shared message ' +
      'lists every element referencing it. Every export names the seq it reflects („Stand: ' +
      'Ereignis …“), and `since` lists only what was recorded or ended after it. analyzr writes ' +
      'nothing back to the source tool (decision 7). CSV: UTF-8 with a byte order mark, ' +
      '`;`-separated, CRLF, every field quoted, formula-like cells escaped. ' +
      `${READ_AGAIN} ${CALLER_LIMITED} ${PARSE_QUEUE_LIMITED}`,
    request: { params: projectParams, query: AmendmentExportQuery },
    responses: {
      200: {
        description: 'The change list',
        headers: z.object({
          'Content-Disposition': z.string().meta({
            description:
              '`attachment; filename="ergaenzungen-<project key>.md"` (or `.csv`); with filters, ' +
              'their values as an ASCII slug before the extension',
          }),
        }),
        content: {
          'text/markdown': { schema: z.string() },
          'text/csv': { schema: z.string() },
        },
      },
      ...problems(...READ_PROBLEMS, 'too-many-requests', 'server-busy'),
    },
  },
  withdrawAmendment: {
    method: 'post',
    path: `${API_PREFIX}/projects/{project}/amendments/{amendment}/withdrawal`,
    operationId: 'withdrawAmendment',
    tags: ['amendments'],
    summary: 'Withdraw one amendment („Ergänzung zurücknehmen“; humans only)',
    description:
      'Records the withdrawal (reason `withdrawn`, a `model.amendment_withdrawn` event naming ' +
      'the id and op) and re-derives the head from the uploaded revision with the remaining ' +
      'live amendments: a new revision, with none left one whose bytes equal the uploaded ' +
      "revision's. On a deleted model only the row is recorded, no revision. An amendment that " +
      'ended before answers 200 `unchanged`. `If-Match: "r<headRev>"` (optional) names the ' +
      "head of the amendment's model the human saw and is checked under the project lock (412 " +
      '`revision-conflict` with `headRev`). `dryRun=true` answers the `cost` of the new head ' +
      '(pairs to re-judge, a claimed relations task) and writes nothing. Permissions `review` ' +
      `and \`write\`, humans only. ${STORED_BYTES_REFUSED} ` +
      `${READ_AGAIN_ONCE} ${DRY_RUN_READS_AGAIN} ${CALLER_LIMITED} ${PARSE_QUEUE_LIMITED}`,
    request: {
      params: amendmentParams,
      query: WithdrawAmendmentsQuery,
      headers: z.object({ 'if-match': z.string().max(200).optional() }),
    },
    responses: {
      200: json(
        WithdrawAmendmentsResult,
        'A dry run, or the amendment had ended before (`unchanged`)',
      ),
      201: json(WithdrawAmendmentsResult, 'The amendment was withdrawn'),
      ...problems(
        ...READ_PROBLEMS,
        ...AMENDMENT_WRITE_PROBLEMS,
        'conflict',
        'revision-conflict',
        'bpmn-invalid',
        'too-many-requests',
        'server-busy',
      ),
    },
  },

  getLandscape: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/landscape`,
    operationId: 'getLandscape',
    tags: ['relations'],
    summary: 'The project head: models, processes, relations, findings (ETag `"s<seq>"`)',
    description:
      "While the server is too busy for the head's candidate pass, the findings `claim-bound` " +
      'are missing and `claimBoundUnavailable` says so; that answer carries no `ETag` and ' +
      '`Cache-Control: no-store`, so no client keeps it (blind review 14).',
    request: { params: projectParams },
    responses: {
      200: {
        ...json(Landscape, 'The landscape'),
        headers: z.object({
          ETag: z
            .string()
            .optional()
            .meta({ description: '`"s<seq>"`; none with `claimBoundUnavailable`' }),
        }),
      },
      304: { description: 'Not modified (`If-None-Match` matched)' },
      ...problems(...READ_PROBLEMS),
    },
  },
  listRelations: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/relations`,
    operationId: 'listRelations',
    tags: ['relations'],
    summary: 'Relations, filtered by type, status, tier or model',
    request: { params: projectParams, query: RelationQuery },
    responses: { 200: json(RelationPage, 'A page of relations'), ...problems(...READ_PROBLEMS) },
  },
  getRelation: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/relations/{relation}`,
    operationId: 'getRelation',
    tags: ['relations'],
    summary: 'One relation',
    request: { params: relationParams },
    responses: { 200: json(Relation, 'The relation'), ...problems(...READ_PROBLEMS) },
  },
  listFindings: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/findings`,
    operationId: 'listFindings',
    tags: ['relations'],
    summary: 'Deterministic findings of the project head',
    description:
      'Each finding lists at most its first 100 refs, with `refCount` counting them all when it ' +
      'has more. `modelKey` keeps the findings with a ref in that model, and a finding with more ' +
      'than 100 refs then lists every ref of that model (so possibly more than 100), then the ' +
      "others' first refs up to 100 in all; `refCount` counts them all when some are left out. " +
      "While the server is too busy for the head's candidate pass, the findings `claim-bound` " +
      'are missing, `claimBoundUnavailable` says so and the answer carries `Cache-Control: ' +
      'no-store`.',
    request: { params: projectParams, query: FindingQuery },
    responses: { 200: json(FindingList, 'Findings'), ...problems(...READ_PROBLEMS) },
  },
  listNoLinks: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/no-links`,
    operationId: 'listNoLinks',
    tags: ['relations'],
    summary:
      "Agents' live, current no-links (pairs judged unrelated), also on pairs without a relation",
    description:
      'Every live no-link whose basis is still current (both models unchanged, the procedure ' +
      'claims name now; one a human note outdated stays listed until the pair is judged ' +
      'again), oldest first; `modelKey` keeps those with an endpoint in that model. ' +
      'A no-link on a pair that also has a relation shows there too (`Relation.noLinks`).',
    request: { params: projectParams, query: NoLinkQuery },
    responses: { 200: json(NoLinkList, 'No-links'), ...problems(...READ_PROBLEMS) },
  },

  getProcessNetwork: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/network`,
    operationId: 'getProcessNetwork',
    tags: ['network'],
    summary:
      'The process network: a node per process, an edge per (type, from, to) (ETag `"s<seq>-n<version>"`)',
    description:
      'One node per `bpmn:process` of a live model, one edge per directed `(type, from, to)` of ' +
      'the non-obsolete relations and the message flows between two processes of one file ' +
      '(`flow`), with counts, keys, the first members and open ends (M5 §2). `focus` (a process ' +
      `ref) answers the process, its direct neighbours and its edges. ${NETWORK_READ}`,
    request: { params: projectParams, query: NetworkQuery, headers: IF_NONE_MATCH },
    responses: {
      200: {
        ...json(
          z.union([ProcessNetwork, NetworkReadTooLarge]),
          '`ProcessNetwork`, or past a read bound `NetworkReadTooLarge`',
        ),
        headers: NETWORK_ETAG,
      },
      304: { description: 'Not modified (`If-None-Match` names the ETag)' },
      ...problems(...READ_PROBLEMS),
    },
  },
  getNetworkImpact: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/network/impact`,
    operationId: 'getNetworkImpact',
    tags: ['network'],
    summary:
      'What a change of a process can affect, or what it depends on (ETag `"s<seq>-n<version>"`)',
    description:
      '`dependents` („Betroffene“) walks „a change in u can affect v“: a call from the callee to ' +
      'the caller, every other type and an in-model flow along its arrow; `dependencies` walks ' +
      'it reversed. Breadth-first up to `depth`, with the reply rule (a shared service does not ' +
      'connect its askers, `withheldByReplyRule`) and two certainties: `holds` over accepted ' +
      'relations with endpoint state `ok` and in-model flows, `open` only with proposed or held ' +
      'relations or changed ends (`include=accepted`: the first only). At most ' +
      `${MAX_REACHED} processes and ${MAX_IMPACT_OPEN_ENDS} open ends, and at most 400,000 ` +
      `characters of JSON (\`truncated\`) (M5 §3.2). ${NETWORK_READ}`,
    request: { params: projectParams, query: NetworkImpactQuery, headers: IF_NONE_MATCH },
    responses: {
      200: {
        ...json(
          z.union([NetworkImpact, NetworkReadTooLarge]),
          '`NetworkImpact`, or past a read bound `NetworkReadTooLarge`',
        ),
        headers: NETWORK_ETAG,
      },
      304: { description: 'Not modified (`If-None-Match` names the ETag)' },
      ...problems(...READ_PROBLEMS),
    },
  },
  traceNetworkPaths: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/network/paths`,
    operationId: 'traceNetworkPaths',
    tags: ['network'],
    summary: 'End-to-end paths between two processes (ETag `"s<seq>-n<version>"`)',
    description:
      'Simple paths from `from` to `to` along the relations’ arrows (a call enters the callee; ' +
      'the reply rule holds for messages and in-model flows), breadth-first by hops up to ' +
      `\`maxHops\`: at most ${MAX_PATHS}, by hops, then their refs in UTF-16 code units; ` +
      '`pathCount` counts every path, a minimum when the search’s budget ran out ' +
      '(`complete: false`). Without a path `hint` says why (M5 §3.3). ' +
      NETWORK_READ,
    request: { params: projectParams, query: NetworkPathsQuery, headers: IF_NONE_MATCH },
    responses: {
      200: {
        ...json(
          z.union([NetworkPaths, NetworkReadTooLarge]),
          '`NetworkPaths`, or past a read bound `NetworkReadTooLarge`',
        ),
        headers: NETWORK_ETAG,
      },
      304: { description: 'Not modified (`If-None-Match` names the ETag)' },
      ...problems(...READ_PROBLEMS),
    },
  },

  listOpenQuestions: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/open-questions`,
    operationId: 'listOpenQuestions',
    tags: ['open-questions'],
    summary:
      'Open questions: the gaps that block links and placements, from every source and the gap signals',
    description:
      'Computed on read, never stored (M6 §4.2): relation and value chain findings, holds (note, ' +
      "question, label), agents' questions on proposals waiting for review, current unsure " +
      'placement verdicts, no-links coded `call-target`, `collaboration` or `missing-info`, the ' +
      'gaps agents reported (`missing-info`, M6 §4.6), the summaries of ' +
      'current submissions and the pairs they left unjudged, and the gap signals over the head ' +
      'facts. Questions first, then the value chain findings (`process-without-step`, ' +
      '`step-without-process`, `unresolved-link`), then informational items (`summary-note`, ' +
      '`descriptive-model`), each group ordered by `unlocks` (descending), then subject, kind ' +
      'and id. `modelKey` matches a model ' +
      'or a folder (`finanzen` matches `finanzen/mahnwesen`); `askWho` matches a lane, one of the ' +
      'step owners or the folder exactly. Each item carries its `actions` (M6 §4.8 a: at most ' +
      'one primary, German labels from code) and its `answers` (notes and outside marks); it is ' +
      '`answered` while a live outside mark names its id (M6 S5c-1), and `state` filters by it. ' +
      "An item whose call, coded end or pool flows a human, an owner's rule or the rule tier " +
      'linked by an accepted relation to another process leaves the list (R1), and so does a ' +
      'duplicated process id while no call towards its copies waits for a decision (R1b); ' +
      '`listFindings` keeps listing their findings. Since UX2a each item carries its `group` ' +
      '(`ask` „Zu klären“, `agent` „Fragen der Agenten“, `proposal` decided on the value chain, ' +
      '`info` „Zur Information“; a label and a filter, never a sort key) and its question first ' +
      '(`text`) with the reason apart (`detail`); `group` filters (repeat it for several), ' +
      '`totals` counts the items per group under every filter but `group`, and `askByModel` ' +
      'the distinct subjects of the `ask` items per model that are neither a relation nor a ' +
      "placement. One question per process: a process with a held placement, an agent's " +
      'question on one of its placements or an unsure verdict has no `process-without-step` ' +
      'item, and an undocumented process an agent found unclear (`process-unclear`) no ' +
      '`undocumented-process` item: the unsure item offers the amendment. While the ' +
      "head's candidate pass is unavailable, `candidatesUnavailable` says why " +
      'and no `isolated-process` item is listed (without candidates every process would look ' +
      'isolated, owner decision 36, blind review 14); with `server-busy` the answer carries ' +
      '`Cache-Control: no-store`.',
    request: { params: projectParams, query: OpenQuestionQuery },
    responses: {
      200: json(OpenQuestionPage, 'A page of open questions'),
      ...problems(...READ_PROBLEMS),
    },
  },
  exportOpenQuestions: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/open-questions/export`,
    operationId: 'exportOpenQuestions',
    tags: ['open-questions'],
    summary: 'The open questions as a Markdown or CSV download, with the filters of the list',
    description:
      'Every open question matching the filters, in list order, as an attachment. Without ' +
      '`group`, only the `ask` items („Zu klären“, UX2a: the customer is asked what needs ' +
      "clarifying, not the agents' questions), unless `kind` or `source` names " +
      'what to export (then every group); the file name stays `offene-fragen-<project key>` for ' +
      'that default. `markdown` (default): for the customer, in plain German: the date of the ' +
      "project's latest event („Stand 17.10.2026“) with the count of open and settled items, " +
      'grouped by the contact hint (step owners, else lanes, else „Ohne Ansprechpartner“; never ' +
      "the folder), per item its question and reason (an agent's verbatim reason after „Laut " +
      'Agent:“), „Betrifft“ with the element and the model by name, the contact hint (lanes and ' +
      "step owners), notes (a hold's as „Antwort“) and outside marks with their dates; the id " +
      'only as an HTML comment after the heading (`<!-- q-… -->`, invisible when rendered, the ' +
      'way back to `analyzr questions answer`); no refs, seqs, sources or handles. `csv`: the ' +
      'questions without the informational items (`summary-note`, ' +
      '`descriptive-model`, which ask nothing), UTF-8 with a byte order mark, `;`-separated (what ' +
      'German spreadsheet programs open directly), CRLF, every field quoted, the columns ' +
      `${OPEN_QUESTION_CSV_COLUMNS.map((c) => `\`${c}\``).join(', ')}; \`Frage\` holds the ` +
      'question, its reason as the second sentence and „Betrifft: …“; `Antwort` is empty for ' +
      "the customer to fill in, or holds the item's latest note (M6 S5c-1; read back, it is " +
      '`unchanged`); a sheet exported before UX2a names the contact column ' +
      '`Ansprechpartner-Hinweis` and reads all the same. A cell starting with `=`, ' +
      '`+`, `-`, `@`, a tab, a carriage return ' +
      "or their full-width forms (also after a run of `'`) gets a leading `'`, so spreadsheets " +
      'never run it as a formula. The file name carries the filters (`offene-fragen-<project ' +
      'key>-<filters>.csv`; `state=open` adds nothing, the name says „offene“ already). While ' +
      "the head's candidate pass is unavailable, the header `Analyzr-Candidates-Unavailable` " +
      'names why, the Markdown says so below its date, and no `isolated-process` item is ' +
      'exported (blind review 14).',
    request: { params: projectParams, query: OpenQuestionExportQuery },
    responses: {
      200: {
        description: 'The export',
        headers: z.object({
          'Content-Disposition': z.string().meta({
            description:
              '`attachment; filename="offene-fragen-<project key>.md"` (or `.csv`); with filters, ' +
              'their values as an ASCII slug before the extension, e.g. ' +
              '`offene-fragen-p-finanzen-black-box-partner.csv`',
          }),
          'Analyzr-Candidates-Unavailable': z
            .enum(['too-complex', 'server-busy'])
            .optional()
            .meta({
              description:
                "Why the head's candidate pass is missing (no `isolated-process` items); none " +
                'when it is there',
            }),
        }),
        content: {
          'text/markdown': { schema: z.string() },
          'text/csv': { schema: z.string() },
        },
      },
      ...problems(...READ_PROBLEMS),
    },
  },

  answerOpenQuestion: {
    method: 'post',
    path: `${API_PREFIX}/projects/{project}/open-questions/{question}/answers`,
    operationId: 'answerOpenQuestion',
    tags: ['open-questions'],
    summary: 'Add a note to an open question (humans only)',
    description:
      'Records the note („Notiz hinzufügen“, M6 §4.8 b) in the append-only ' +
      '`open_question_answer`; a note informs and leaves the item `open` (only an outside mark ' +
      "makes it `answered`, `actOnOpenQuestion`). The body is `{text}` only: S5a's `kind` is " +
      'gone and gets 422. Where the text lands: on a relation (held, ' +
      "or proposed with an agent's question) a human note as by `addRelationNote`, which has " +
      'agents judge again a pair they judged in an analysis (a hold stays until a human ' +
      'decides it); on a placement a ' +
      "human note as by `addPlacementNote` (on an agent's question the process becomes due and " +
      "the chain's task is queued; a held placement keeps homing its process, so nothing is " +
      'due until a human decides the hold); anything else stays with the answer, shown and ' +
      "exported with its question, for agents' read tokens too. On an element, a process or a " +
      'pool the claims of the models it touches show it too (`answers`), and the same transaction queues what agents judged without it (M6 S7): ' +
      'the pairs at the element, at the ends of the message flows of the pool or anywhere in ' +
      'the process, as far as a claim would assign them, and the model an agent reported a gap ' +
      'there for, which ends once an agent that read the note reports it no more, and the ' +
      "value chain's placement task where the process is still open. On `process-without-step` " +
      'and `placement-unsure` only the placement is judged again; where the item says ' +
      '`agentsNever`, and on a model, a step or the chain, no claim carries the note. A ' +
      'question an agent asked ends ' +
      'with its judgement: once agents judged again, it may be gone or a new item with a new id. ' +
      'A note identical to the ' +
      "id's latest note answers " +
      '200 `unchanged` and writes nothing (one from before claims carried answers stays so, ' +
      '`beforeAgents`: only another text gets into them). The text is compared and stored with LF line breaks ' +
      `and in Unicode NFC, trimmed; it has at most ${MAX_ANSWER_CHARS} characters; a ` +
      'deterministic check for e-mail ' +
      'addresses, phone numbers and IBANs returns `warnings` and never blocks. Owner or editor ' +
      'on an interactive client: agent tokens get 403 `human-decision-required` with ' +
      '`reviewUrl`. Where another question took over the one the id names (an unsure ' +
      "verdict, a hold or an agent's question on a placement the process's own, any item what " +
      "an agent's no-link or reported gap asks as well), the note is recorded on that " +
      'one, the `question` of the answer (`unchanged` when a note for that id says the same ' +
      'already). An id that names no current open question (its source changed, which ' +
      `changes the id) is 404 \`not-found\`. ${BUSY_REFUSED}`,
    request: { params: openQuestionParams, body: jsonBody(AnswerOpenQuestionBody) },
    responses: {
      200: json(AnswerOpenQuestionResult, 'An identical note was recorded earlier'),
      201: json(AnswerOpenQuestionResult, 'The note was recorded'),
      ...problems(...READ_PROBLEMS, 'human-decision-required', 'forbidden', 'server-busy'),
    },
  },
  answerOpenQuestions: {
    method: 'post',
    path: `${API_PREFIX}/projects/{project}/open-questions/answers`,
    operationId: 'answerOpenQuestions',
    tags: ['open-questions'],
    summary: 'Record the answers of a filled-in sheet (`?dryRun=true` first; humans only)',
    description:
      'The rows of the CSV the export wrote (`id`, `Antwort`; `readAnswerSheet` in ' +
      '`@analyzr/contracts/open-question-csv` reads them), each filled `Antwort` recorded as a ' +
      'note as by `answerOpenQuestion`, all in one transaction, each model and the chain ' +
      'queued once. A sheet exported before M6 ' +
      'S5c-1 still reads: its `Antwortart` „Liegt außerhalb der Landschaft“ ' +
      '(`outside-landscape`) records an outside mark with the text as its note, except on a ' +
      'relation or placement item (a note); „Antwort“, „Wird im Modell ergänzt“ and an empty ' +
      'cell record a note. An answer to a question another one took over is recorded on ' +
      'that one, as by `answerOpenQuestion`. Rows with an empty answer are ' +
      'ignored (counted only); an id that names no current open question (also one whose ' +
      'source changed since the export) is listed `unknown` and never stored; a row with a ' +
      `text over ${MAX_ANSWER_CHARS} characters, control characters, an unknown ` +
      '`Antwortart` or an id an earlier row answers is listed `invalid` and never stored; a ' +
      "note identical to the item's latest note (for a question another one took over: to any " +
      'note for it), or a mark on an item a live mark marks, is ' +
      '`unchanged`. `row` is the position in `rows`. ' +
      '`dryRun=true` lists the same, ' +
      `stores and queues nothing. At most ${MAX_ANSWER_SHEET_ROWS} rows and ` +
      `${MAX_ANSWER_SHEET_BODY_BYTES} bytes per call (413 \`payload-too-large\` above). ` +
      `${BUSY_REFUSED} So is the dry run.`,
    request: {
      params: projectParams,
      query: AnswerSheetQuery,
      body: jsonBody(AnswerSheetBody),
    },
    responses: {
      200: json(AnswerSheetResult, 'What the sheet stored or would store'),
      ...problems(
        ...READ_PROBLEMS,
        'human-decision-required',
        'forbidden',
        'payload-too-large',
        'server-busy',
      ),
    },
  },
  actOnOpenQuestion: {
    method: 'post',
    path: `${API_PREFIX}/projects/{project}/open-questions/{question}/actions`,
    operationId: 'actOnOpenQuestion',
    tags: ['open-questions'],
    summary: 'Act on an open question: link, place, choose the valid copy, mark outside (humans)',
    description:
      "Runs one of the item's `actions` (M6 §4.8 a) in one transaction under the project " +
      'lock, through the use cases that exist. `link`: per target a live typed relation ' +
      'between the anchor and the target (proposed or held: a rule-tier or key-tier proposal, ' +
      "an agent's) is accepted as the human's decision, else an accepted `manual` relation is " +
      "written (a pool's flows: one per anchor, directed like its flow); the rationale is " +
      'German and from code („Aus „Offene Fragen“: …“) plus the note. `place`: a manual ' +
      'placement, accepted at once. `choose-copy`: the calls towards the copies are accepted ' +
      'towards the valid copy and rejected towards the others, all or nothing with their ' +
      'versions (409 `conflict` otherwise); with `placeOthersOutside` the other copies without ' +
      'a home step go to `@outside`; the note is a note on the item. `outside`: an outside mark ' +
      '(an `open_question_answer` of kind `outside-landscape`, its text the note or null), which ' +
      'reaches agents as a note does (`answerOpenQuestion`); while it lives, nobody is asked for ' +
      'the partner of what it marks again, whatever the question, and the marked item stays ' +
      'listed so the mark can be withdrawn; ' +
      'while a live mark exists, 200 `unchanged`. The answer names the relations and ' +
      'placements written (`manual`: „Rückgängig“ rejects them through the decision routes) or ' +
      'decided, and the item as the list now shows it (`null` when the action took it off). ' +
      'An id that names no current item is 404 `not-found`; an action the item does not offer ' +
      "is 422 `validation-failed` with `reason: 'action-not-offered'`. Owner or editor on an " +
      'interactive client: agent tokens get 403 `human-decision-required` with `reviewUrl`. ' +
      BUSY_REFUSED,
    request: { params: openQuestionParams, body: jsonBody(OpenQuestionActionBody) },
    responses: {
      200: json(OpenQuestionActionResult, 'Nothing to write (`unchanged`)'),
      201: json(OpenQuestionActionResult, 'The action was applied'),
      ...problems(
        ...READ_PROBLEMS,
        'human-decision-required',
        'forbidden',
        'conflict',
        'server-busy',
      ),
    },
  },
  withdrawOpenQuestionAnswer: {
    method: 'post',
    path: `${API_PREFIX}/projects/{project}/open-questions/{question}/answers/{answer}/withdrawal`,
    operationId: 'withdrawOpenQuestionAnswer',
    tags: ['open-questions'],
    summary: 'Withdraw an outside mark („Rückgängig“; humans only)',
    description:
      'Ends an outside mark of the item (M6 §4.8 b) with a row in the append-only ' +
      '`open_question_answer_withdrawal` and an `open_question.answer_withdrawn` event; the ' +
      'mark no longer counts, and marking again records a new mark. `question` is the item as it ' +
      'was, `open` unless another live mark names it. The list asks it again at once while ' +
      'something raises it; where agents judged with the mark and nothing does any more, it ' +
      'leaves the list and comes back once an agent judged again and still misses the fact ' +
      '(M6 S7). Agents no longer see the mark: what they judged with it is queued to be judged ' +
      'again, and what only the mark had queued is taken back. ' +
      'A mark withdrawn before answers 200 `unchanged`. ' +
      'Only outside marks are withdrawn (a note is 422 `validation-failed` with `reason: ' +
      "'not-an-outside-mark'`); an id that names no current item, or an answer of another item, " +
      'is 404 `not-found`. Owner or editor on an interactive client: agent tokens get 403 ' +
      `\`human-decision-required\` with \`reviewUrl\`. ${BUSY_REFUSED}`,
    request: { params: openQuestionAnswerParams },
    responses: {
      200: json(WithdrawOpenQuestionAnswerResult, 'The mark was withdrawn before'),
      201: json(WithdrawOpenQuestionAnswerResult, 'The mark was withdrawn'),
      ...problems(...READ_PROBLEMS, 'human-decision-required', 'forbidden', 'server-busy'),
    },
  },

  getRelationAssertions: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/relations/{relation}/assertions`,
    operationId: 'getRelationAssertions',
    tags: ['relations'],
    summary: 'The history (timeline) of a relation: every assertion, oldest first',
    request: { params: relationParams },
    responses: {
      200: json(RelationAssertionList, 'The assertions'),
      ...problems(...READ_PROBLEMS),
    },
  },
  proposeRelation: {
    method: 'post',
    path: `${API_PREFIX}/projects/{project}/relations`,
    operationId: 'proposeRelation',
    tags: ['review'],
    summary:
      'Propose a relation ad hoc (analyzr:propose), or add an accepted manual relation (humans)',
    description:
      'Agents and humans propose `call`, `message`, `signal` and `trigger` relations; the server ' +
      'computes the tier. An invalid proposal (unknown ref, wrong endpoint kinds, same process) is ' +
      '422 with `reason`. `manual` relations are for humans only and are accepted at once; where ' +
      'agents proposed that the empty subprocess in `from` stands for the process in `to`, that ' +
      '`call` is accepted instead, and returned.',
    request: { params: projectParams, body: jsonBody(ProposeRelationBody) },
    responses: {
      200: json(ProposeRelationResult, 'The outcome and the relation'),
      ...problems(...READ_PROBLEMS, 'human-decision-required', 'forbidden'),
    },
  },
  withdrawProposal: {
    method: 'delete',
    path: `${API_PREFIX}/projects/{project}/relations/{relation}/proposal`,
    operationId: 'withdrawProposal',
    tags: ['review'],
    summary: "Withdraw the caller's own live proposal of a relation",
    request: { params: relationParams },
    responses: {
      200: json(Relation, 'The relation after the withdrawal'),
      ...problems(...READ_PROBLEMS, 'forbidden', 'conflict'),
    },
  },
  decideRelation: {
    method: 'post',
    path: `${API_PREFIX}/projects/{project}/relations/{relation}/decision`,
    operationId: 'decideRelation',
    tags: ['review'],
    summary: 'Decide a relation: accept, reject, hold or correct (humans only)',
    description:
      'Owner on an interactive client (local mode: the web UI or the CLI). Agent tokens get 403 ' +
      '`human-decision-required` with `reviewUrl`. `If-Match: "<version>"` (or `version` in the ' +
      'body) makes the decision conditional: 412 `precondition-failed` (409 `conflict` for the ' +
      'body field) if the relation changed.',
    request: {
      params: relationParams,
      headers: z.object({ 'if-match': z.string().max(100).optional() }),
      body: jsonBody(DecisionBody),
    },
    responses: {
      200: json(DecisionResult, 'The decided relation'),
      ...problems(...READ_PROBLEMS, ...REVIEW_PROBLEMS, 'precondition-failed'),
    },
  },
  decideRelations: {
    method: 'post',
    path: `${API_PREFIX}/projects/{project}/decisions`,
    operationId: 'decideRelations',
    tags: ['review'],
    summary: 'Bulk decision with ids, versions and expectedCount (all or nothing)',
    request: { params: projectParams, body: jsonBody(BulkDecisionBody) },
    responses: {
      200: json(BulkDecisionResult, 'The decided relations'),
      ...problems(...READ_PROBLEMS, ...REVIEW_PROBLEMS),
    },
  },
  addRelationNote: {
    method: 'post',
    path: `${API_PREFIX}/projects/{project}/relations/{relation}/notes`,
    operationId: 'addRelationNote',
    tags: ['review'],
    summary: 'Add a note to a relation, e.g. the answer to a held question (humans only)',
    description:
      'The note never changes the status or the version, and the next claim of either model ' +
      "shows it. It joins the basis of the pair's agent judgements from analyses (M6 S5b; an " +
      'ad-hoc proposal has none): one whose claim did not show it is no longer current, and the model whose analysis made it is queued in ' +
      'the same transaction (a claimed task gets a follow-up), so agents judge that pair ' +
      'again, the others not. Nothing is queued on a pair no agent judged, an accepted one, a ' +
      'rejected one with unchanged ends, one with a missing end, or an obsolete or manual ' +
      'relation; a judgement another version of a model or of the procedure outdated already ' +
      'waits for its own trigger.',
    request: { params: relationParams, body: jsonBody(NoteBody) },
    responses: {
      201: json(RelationAssertion, 'The note'),
      ...problems(...READ_PROBLEMS, ...REVIEW_PROBLEMS),
    },
  },

  listValueChains: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/value-chains`,
    operationId: 'listValueChains',
    tags: ['value-chains'],
    summary: 'The value chains of a project (M4: at most one, key `main`)',
    request: { params: projectParams },
    responses: { 200: json(ValueChainList, 'Value chains'), ...problems(...READ_PROBLEMS) },
  },
  createValueChain: {
    method: 'post',
    path: `${API_PREFIX}/projects/{project}/value-chains`,
    operationId: 'createValueChain',
    tags: ['value-chains'],
    summary: 'Create the value chain from a name or a document (humans only)',
    description:
      'Creates the chain `main` (the only key in M4) with its first revision: an empty document ' +
      'named `name`, or `content`, validated with schema-model and the analyzr rules. A deleted ' +
      'chain is revived (same id, `rev` continues, outcome `revived`). 409 `conflict` if a live ' +
      `chain has the key. ${CALLER_LIMITED}`,
    request: { params: projectParams, body: jsonBody(CreateValueChainBody) },
    responses: {
      201: { ...json(SaveValueChainResult, 'The new chain'), headers: REVISION_ETAG },
      ...problems(...READ_PROBLEMS, ...CHAIN_WRITE_PROBLEMS, 'conflict', 'too-many-requests'),
    },
  },
  getValueChain: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/value-chains/{key}`,
    operationId: 'getValueChain',
    tags: ['value-chains'],
    summary: 'The value chain: head structure (steps with kinds, ranks, owners), placements',
    request: { params: chainParams },
    responses: {
      200: json(ValueChainDetail, 'The chain with steps and placements'),
      ...problems(...READ_PROBLEMS),
    },
  },
  deleteValueChain: {
    method: 'delete',
    path: `${API_PREFIX}/projects/{project}/value-chains/{key}`,
    operationId: 'deleteValueChain',
    tags: ['value-chains'],
    summary: 'Delete the value chain; its placements turn `missing` (humans only)',
    description: CALLER_LIMITED,
    request: { params: chainParams },
    responses: {
      204: { description: 'Deleted' },
      ...problems(...READ_PROBLEMS, 'human-decision-required', 'forbidden', 'too-many-requests'),
    },
  },
  getValueChainContent: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/value-chains/{key}/content`,
    operationId: 'getValueChainContent',
    tags: ['value-chains'],
    summary: 'The head document: canonical `.vc.json` bytes (ETag `"r<rev>"`)',
    request: {
      params: chainParams,
      headers: z.object({ 'if-none-match': z.string().max(200).optional() }),
    },
    responses: {
      200: { ...json(ValueChainDocument, 'The canonical document'), headers: REVISION_ETAG },
      304: { description: 'Not modified (`If-None-Match` names the head revision)' },
      ...problems(...READ_PROBLEMS),
    },
  },
  putValueChainContent: {
    method: 'put',
    path: `${API_PREFIX}/projects/{project}/value-chains/{key}/content`,
    operationId: 'putValueChainContent',
    tags: ['value-chains'],
    summary:
      'Save a revision: `If-Match: "r<rev>"` required; `?dryRun=true` returns the impact only',
    description:
      'Saves the document as the next revision (humans only). `If-Match: "r<rev>"` must name the ' +
      'head revision: without it 428 `precondition-required`, a stale one 412 ' +
      '`revision-conflict` with `headRev`; content equal to the head answers 200 `unchanged` ' +
      'whatever the `If-Match`. `If-None-Match: *` creates (or revives) the chain instead: 201, ' +
      'or 412 `revision-conflict` if it exists. `dryRun=true` checks the same and returns the ' +
      'impact (removed and changed steps with their placements) without writing anything. The ' +
      'body is the `.vc.json` document as `application/json`, at most 2 MiB; its canonical ' +
      `form may have at most 1 MiB (\`document-too-large\`). ${CALLER_LIMITED}`,
    request: {
      params: chainParams,
      query: SaveValueChainQuery,
      headers: z.object({
        'if-match': z.string().max(200).optional(),
        'if-none-match': z.string().max(200).optional(),
      }),
      body: jsonBody(ValueChainDocument),
    },
    responses: {
      200: {
        ...json(SaveValueChainResult, '`revised`, `unchanged`, or a dry run'),
        headers: REVISION_ETAG,
      },
      201: {
        ...json(SaveValueChainResult, '`created` or `revived` (`If-None-Match: *`)'),
        headers: REVISION_ETAG,
      },
      ...problems(
        ...READ_PROBLEMS,
        ...CHAIN_WRITE_PROBLEMS,
        'revision-conflict',
        'precondition-required',
        'unsupported-media-type',
        'too-many-requests',
      ),
    },
  },
  listValueChainRevisions: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/value-chains/{key}/revisions`,
    operationId: 'listValueChainRevisions',
    tags: ['value-chains'],
    summary: 'Revisions of the value chain, newest first',
    request: { params: chainParams, query: PageQuery },
    responses: {
      200: json(ValueChainRevisionPage, 'A page of revisions'),
      ...problems(...READ_PROBLEMS),
    },
  },
  getValueChainRevisionContent: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/value-chains/{key}/revisions/{rev}/content`,
    operationId: 'getValueChainRevisionContent',
    tags: ['value-chains'],
    summary: 'The canonical document of one revision (ETag `"r<rev>"`)',
    request: { params: chainRevisionParams },
    responses: {
      200: { ...json(ValueChainDocument, 'The canonical document'), headers: REVISION_ETAG },
      ...problems(...READ_PROBLEMS),
    },
  },
  getValueChainStep: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/value-chains/{key}/steps/{elementId}`,
    operationId: 'getValueChainStep',
    tags: ['value-chains'],
    summary: `The drill-down of a step: breadcrumb, sub-steps (up to level ${MAX_VALUE_CHAIN_DEPTH}), processes`,
    request: { params: stepParams },
    responses: {
      200: json(ValueChainStepDetail, 'The step'),
      ...problems(...READ_PROBLEMS),
    },
  },
  getValueChainFindings: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/value-chains/{key}/findings`,
    operationId: 'getValueChainFindings',
    tags: ['value-chains'],
    summary:
      'Findings of the value chain: processes without a step, steps without a process, unresolved links',
    description:
      'Deterministic, recomputed on read, never blocking (M4 §3.4): `process-without-step` for a ' +
      'head process without an accepted placement on a live step (`@outside` counts), with ' +
      '`state` (pending or held) and the steps of accepted callers; `step-without-process` at ' +
      'the topmost step without an accepted placement on it or below it; `unresolved-link` for ' +
      'a link that is neither `analyzr:process/<ref>` of a head process nor an http(s) URL.',
    request: { params: chainParams },
    responses: {
      200: json(ValueChainFindingList, 'The findings'),
      ...problems(...READ_PROBLEMS),
    },
  },
  listUnplacedProcesses: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/value-chains/{key}/unplaced-processes`,
    operationId: 'listUnplacedProcesses',
    tags: ['value-chains'],
    summary: 'Processes without a home step and without a placement waiting for review, with hints',
    request: { params: chainParams, query: PageQuery },
    responses: {
      200: json(UnplacedProcessPage, 'A page of unplaced processes'),
      ...problems(...READ_PROBLEMS),
    },
  },
  listPlacements: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/value-chains/{key}/placements`,
    operationId: 'listPlacements',
    tags: ['value-chains'],
    summary: 'Placements, filtered by step, process, model, status, tier or endpoint state',
    request: { params: chainParams, query: PlacementQuery },
    responses: { 200: json(PlacementPage, 'A page of placements'), ...problems(...READ_PROBLEMS) },
  },
  postPlacements: {
    method: 'post',
    path: `${API_PREFIX}/projects/{project}/value-chains/{key}/placements`,
    operationId: 'postPlacements',
    tags: ['value-chains'],
    summary: 'Propose placements ad hoc (analyzr:propose), or add an accepted manual one (humans)',
    description:
      '`kind: "propose"`: up to 200 items, each answered `applied`, `duplicate`, `suppressed`, ' +
      '`reopened` or `invalid:<reason>`; the server computes the tier. `kind: "manual"`: a human ' +
      'accepts a process on a step at once (agents get `human-decision-required`).',
    request: { params: chainParams, body: jsonBody(PostPlacementsBody) },
    responses: {
      200: json(PostPlacementsResult, 'The outcome'),
      ...problems(...READ_PROBLEMS, 'human-decision-required', 'forbidden'),
    },
  },
  decidePlacements: {
    method: 'post',
    path: `${API_PREFIX}/projects/{project}/value-chains/{key}/placements/decisions`,
    operationId: 'decidePlacements',
    tags: ['value-chains'],
    summary: 'Bulk decision on placements with ids, versions and expectedCount (all or nothing)',
    request: { params: chainParams, body: jsonBody(BulkPlacementDecisionBody) },
    responses: {
      200: json(BulkPlacementDecisionResult, 'The decided placements'),
      ...problems(...READ_PROBLEMS, ...REVIEW_PROBLEMS),
    },
  },
  getPlacement: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/value-chains/{key}/placements/{placement}`,
    operationId: 'getPlacement',
    tags: ['value-chains'],
    summary: 'One placement (ETag `"<version>"`)',
    request: { params: placementParams },
    responses: {
      200: { ...json(Placement, 'The placement'), headers: VERSION_ETAG },
      ...problems(...READ_PROBLEMS),
    },
  },
  withdrawPlacementProposal: {
    method: 'delete',
    path: `${API_PREFIX}/projects/{project}/value-chains/{key}/placements/{placement}/proposal`,
    operationId: 'withdrawPlacementProposal',
    tags: ['value-chains'],
    summary: "Withdraw the caller's own live proposal of a placement",
    request: { params: placementParams },
    responses: {
      200: json(Placement, 'The placement after the withdrawal'),
      ...problems(...READ_PROBLEMS, 'forbidden', 'conflict'),
    },
  },
  decidePlacement: {
    method: 'post',
    path: `${API_PREFIX}/projects/{project}/value-chains/{key}/placements/{placement}/decision`,
    operationId: 'decidePlacement',
    tags: ['value-chains'],
    summary: 'Decide a placement: accept, reject, hold or correct (humans only)',
    description:
      'Agents get 403 `human-decision-required` with `reviewUrl`. `If-Match: "<version>"` (or ' +
      '`version` in the body) makes the decision conditional: 412 `precondition-failed` (409 ' +
      '`conflict` for the body field) if the placement changed. A placement on a removed step ' +
      'can only be rejected or corrected (422 `unknown-step`).',
    request: {
      params: placementParams,
      headers: z.object({ 'if-match': z.string().max(100).optional() }),
      body: jsonBody(PlacementDecisionBody),
    },
    responses: {
      200: { ...json(PlacementDecisionResult, 'The decided placement'), headers: VERSION_ETAG },
      ...problems(...READ_PROBLEMS, ...REVIEW_PROBLEMS, 'precondition-failed'),
    },
  },
  addPlacementNote: {
    method: 'post',
    path: `${API_PREFIX}/projects/{project}/value-chains/{key}/placements/{placement}/notes`,
    operationId: 'addPlacementNote',
    tags: ['value-chains'],
    summary: 'Add a note to a placement, e.g. the answer to a held question (humans only)',
    description:
      'The note never changes the status or the version. On a proposal whose process is still ' +
      "open it makes the process due and queues the chain's placement task in the same " +
      'transaction (M6 S5b; a claimed one gets a follow-up), whose claim shows it. Nothing is ' +
      'queued on a held, accepted or rejected placement, or one on a removed step.',
    request: { params: placementParams, body: jsonBody(NoteBody) },
    responses: {
      201: json(PlacementAssertion, 'The note'),
      ...problems(...READ_PROBLEMS, ...REVIEW_PROBLEMS),
    },
  },
  getPlacementAssertions: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/value-chains/{key}/placements/{placement}/assertions`,
    operationId: 'getPlacementAssertions',
    tags: ['value-chains'],
    summary: 'The history (timeline) of a placement: every assertion, oldest first',
    request: { params: placementParams },
    responses: {
      200: json(PlacementAssertionList, 'The assertions'),
      ...problems(...READ_PROBLEMS),
    },
  },

  claimAnalyses: {
    method: 'post',
    path: `${API_PREFIX}/analyses/claim`,
    operationId: 'claimAnalyses',
    tags: ['analyses'],
    summary: 'Claim up to 5 queued analysis tasks (15-minute lease, analyzr:propose)',
    description:
      'Claims queued tasks (and tasks whose lease expired with attempts left), oldest first, in ' +
      'the projects where the caller may propose (`projectId` narrows it), of the kinds the ' +
      'caller handles (`kinds`, default `["relations"]`), with `FOR UPDATE SKIP LOCKED`. Each ' +
      'item carries its `kind`, a lease token (shown once, bound to the task and the caller) and ' +
      'the compact claim input, rendered in the claim transaction. A `relations` item: the ' +
      'current agent judgements on pairs touching the model (`judged`) and the pairs a partner ' +
      'analysis judges (`skip`), both left out of `candidates`; the remaining `rule`, `key` and ' +
      '`lexical` candidates and the relations in neither list, accepted pairs, unchanged ' +
      'rejections and missing ends aside, are the task’s assignment, with the pairs in `again`, ' +
      'whose `missing-info` no-link somebody answered since or whose no-link rests on an outside ' +
      'mark withdrawn since; the other `compatible` candidates are the search space for missing ' +
      'partners. `answers` is what people said about the model and its partners’ ends (M6 S7). ' +
      'A `placement` item ' +
      '(`analyzr-claim-placement/1`): the chain’s steps, the open processes whose input changed ' +
      'since an agent last judged them (at most 50, `truncated` when more are due) with their ' +
      'proposals and the human decisions, and accepted placements as examples. ' +
      'Empty when nothing is claimable.',
    request: { body: jsonBody(ClaimAnalysisBody) },
    responses: {
      200: json(ClaimResult, 'The claimed tasks'),
      ...problems(...READ_PROBLEMS, 'forbidden'),
    },
  },
  getPendingAnalyses: {
    method: 'get',
    path: `${API_PREFIX}/analyses/pending`,
    operationId: 'getPendingAnalyses',
    tags: ['analyses'],
    summary: 'Claimable tasks per project; `wait=1..30` long-polls until work arrives',
    request: { query: PendingQuery },
    responses: {
      200: json(PendingAnalyses, 'Claimable tasks'),
      ...problems(...READ_PROBLEMS, 'forbidden'),
    },
  },
  submitAnalysis: {
    method: 'post',
    path: `${API_PREFIX}/analyses/{analysis}/submission`,
    operationId: 'submitAnalysis',
    tags: ['analyses'],
    summary: 'Submit the result of a claimed task (idempotent by submissionId)',
    description:
      'A `relations` task: validates every item (refs in the head facts, one endpoint in the ' +
      'task model, endpoint kinds, limits) and answers per relation `applied`, `duplicate`, ' +
      '`suppressed`, `reopened` or `invalid:<reason>`, per no-link `stored`, `duplicate` or ' +
      '`invalid:<reason>`, the assigned pairs left unjudged (`uncovered`), and per gap, when the ' +
      'submission sent `gaps`, `stored` (asked under „Offene Fragen“), `duplicate` (one per ' +
      'subject; a pool and its process are one) or `invalid:<reason>`. Earlier pipeline ' +
      'proposals and no-links on pairs touching the model that were judged on another version of ' +
      'the model are withdrawn, those judged under another procedure only where this submission ' +
      'judges their pair (a proposal also where the pair was assigned and left out, or an end is ' +
      'missing); so are those on a pair this submission judged with a human note or an answer ' +
      'they missed. Current judgements stay, and so do all proposals on a relation that a note ' +
      'or an answer reached since the claim, for the follow-up task the submission queues. A ' +
      '`placement` task (`kind: "placement"` in the result): per placement and unsure item an ' +
      'outcome (a `stored` unsure item with `warnings` where its kind or suggested step was not ' +
      'taken), the withdrawn stale or replaced pipeline proposals, the input processes left ' +
      'without a verdict (`skipped`) and whether a follow-up task was queued. 422 ' +
      '`wrong-task-kind` (items of the other kind; `gaps` on a placement task are refused per ' +
      'item instead); 409 `lease-lost` (another holder, a ' +
      'release, a wrong token), `task-cancelled` (new revision), `already-submitted` (another ' +
      'submissionId).',
    request: { params: analysisParams, body: jsonBody(SubmitAnalysisBody) },
    responses: {
      200: json(AnalysisSubmissionResult, 'The outcome per item'),
      ...problems(
        ...READ_PROBLEMS,
        'forbidden',
        'payload-too-large',
        'wrong-task-kind',
        ...LEASE_PROBLEMS,
      ),
    },
  },
  releaseAnalysis: {
    method: 'post',
    path: `${API_PREFIX}/analyses/{analysis}/release`,
    operationId: 'releaseAnalysis',
    tags: ['analyses'],
    summary: 'Hand a claimed task back; it is queued again',
    request: { params: analysisParams, body: jsonBody(ReleaseAnalysisBody) },
    responses: {
      200: json(ReleaseResult, 'The task is queued again'),
      ...problems(...READ_PROBLEMS, 'forbidden', ...LEASE_PROBLEMS),
    },
  },
  listAnalyses: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/analyses`,
    operationId: 'listAnalyses',
    tags: ['analyses'],
    summary: 'Analysis tasks of a project, newest first',
    request: { params: projectParams, query: AnalysisQuery },
    responses: { 200: json(AnalysisTaskPage, 'A page of tasks'), ...problems(...READ_PROBLEMS) },
  },
  requeueAnalyses: {
    method: 'post',
    path: `${API_PREFIX}/projects/{project}/analyses/requeue`,
    operationId: 'requeueAnalyses',
    tags: ['analyses'],
    summary:
      'Queue models again, e.g. after a procedure upgrade, or the value chain placement task (analyzr:write)',
    request: { params: projectParams, body: jsonBody(RequeueBody) },
    responses: {
      200: json(RequeueResult, 'Outcome per model'),
      ...problems(...READ_PROBLEMS, 'forbidden'),
    },
  },
  getAnalysisSubmission: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/analyses/{analysis}/submission`,
    operationId: 'getAnalysisSubmission',
    tags: ['analyses'],
    summary: 'The stored submission of a done task: verbatim payload and result',
    request: { params: projectAnalysisParams },
    responses: {
      200: json(AnalysisSubmission, 'The submission'),
      ...problems(...READ_PROBLEMS),
    },
  },

  listAgentTokens: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/agent-tokens`,
    operationId: 'listAgentTokens',
    tags: ['agent-tokens'],
    summary: "A project's agent tokens (owner only)",
    request: { params: projectParams },
    responses: {
      200: json(AgentTokenList, 'Agent tokens'),
      ...problems(...READ_PROBLEMS, 'forbidden'),
    },
  },
  createAgentToken: {
    method: 'post',
    path: `${API_PREFIX}/projects/{project}/agent-tokens`,
    operationId: 'createAgentToken',
    tags: ['agent-tokens'],
    summary: 'Create an agent token; the secret is shown once (owner, interactive client)',
    request: {
      params: projectParams,
      body: { required: true, content: { [JSON_TYPE]: { schema: CreateAgentTokenBody } } },
    },
    responses: {
      201: json(CreatedAgentToken, 'The new token with its secret'),
      ...problems(...READ_PROBLEMS, 'forbidden', 'validation-failed'),
    },
  },
  revokeAgentToken: {
    method: 'delete',
    path: `${API_PREFIX}/projects/{project}/agent-tokens/{token}`,
    operationId: 'revokeAgentToken',
    tags: ['agent-tokens'],
    summary: 'Revoke an agent token (owner, interactive client)',
    request: { params: projectParams.extend({ token: AgentTokenId }) },
    responses: { 204: { description: 'Revoked' }, ...problems(...READ_PROBLEMS, 'forbidden') },
  },

  listAutoAcceptRules: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/auto-accept-rules`,
    operationId: 'listAutoAcceptRules',
    tags: ['auto-accept'],
    summary: "The project's auto-accept rules with their statistics, and the system rule (owner)",
    request: { params: projectParams },
    responses: {
      200: json(AutoAcceptRuleList, 'The rules in creation order'),
      ...problems(...READ_PROBLEMS, ...AUTO_ACCEPT_PROBLEMS),
    },
  },
  createAutoAcceptRule: {
    method: 'post',
    path: `${API_PREFIX}/projects/{project}/auto-accept-rules`,
    operationId: 'createAutoAcceptRule',
    tags: ['auto-accept'],
    summary: 'Create an auto-accept rule (owner, interactive client; off unless `enabled`)',
    description:
      'Revision 1 of a new rule, authored by the caller: while it is enabled, agent proposals ' +
      'recorded afterwards that meet it are accepted as decisions of the author (never ' +
      'retroactive: open proposals need `apply`). With `proposedBy: rule` (M6 S2c-3) it ' +
      'accepts instead the rule tier’s proposals of unique calls from derived models whose ' +
      'caller declares `derivedKind` (`export`, `converted` with exactly this `converter`, or ' +
      '`none`); such a rule is a relation rule of tier `key`, type `call`, minimum 0.9, without ' +
      'agent, model or ad hoc, and never accepts a call of a revision uploaded with an agent ' +
      'token. 422 `validation-failed` with `reason` `unknown-agent` or `name-taken`; a draft ' +
      'the schema refuses (a tier of another kind, a type on a placement rule, a confidence ' +
      'outside 0.5–1, control characters, criteria a rule for derived calls may not name) is ' +
      '422 `validation-failed` with `errors` naming the fields instead.',
    request: { params: projectParams, body: jsonBody(AutoAcceptRuleDraft) },
    responses: {
      201: { ...json(SaveAutoAcceptRuleResult, 'The new rule'), headers: RULE_ETAG },
      ...problems(...READ_PROBLEMS, ...AUTO_ACCEPT_PROBLEMS),
    },
  },
  previewAutoAcceptRule: {
    method: 'post',
    path: `${API_PREFIX}/projects/{project}/auto-accept-rules/preview`,
    operationId: 'previewAutoAcceptRule',
    tags: ['auto-accept'],
    summary: 'What a rule (saved or not) would have accepted so far and would accept now',
    description:
      'Replays the project history: the agent proposals humans decided that the rule would ' +
      'have accepted, with the humans’ verdicts (an empirical precision; acceptances by ' +
      'auto-accept rules are no ground truth and counted apart), the open proposals it would ' +
      'accept now (what `apply` would do) with the blocked ones per reason, a curve over ' +
      'minimum confidences, and (relations) the unique calls from derived models per declared ' +
      'source (`derivedGroups`, M6 S2c-3). A rule for derived calls replays from the callers’ ' +
      'current declarations. Nothing is written.',
    request: { params: projectParams, body: jsonBody(AutoAcceptCriteria) },
    responses: {
      200: json(AutoAcceptPreview, 'The preview'),
      ...problems(...READ_PROBLEMS, ...AUTO_ACCEPT_PROBLEMS),
    },
  },
  getAutoAcceptRule: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/auto-accept-rules/{rule}`,
    operationId: 'getAutoAcceptRule',
    tags: ['auto-accept'],
    summary: 'One auto-accept rule with every revision (ETag `"r<revision>"`)',
    request: { params: autoAcceptRuleParams },
    responses: {
      200: { ...json(AutoAcceptRuleDetail, 'The rule'), headers: RULE_ETAG },
      ...problems(...READ_PROBLEMS, ...AUTO_ACCEPT_PROBLEMS),
    },
  },
  reviseAutoAcceptRule: {
    method: 'put',
    path: `${API_PREFIX}/projects/{project}/auto-accept-rules/{rule}`,
    operationId: 'reviseAutoAcceptRule',
    tags: ['auto-accept'],
    summary: 'Edit, enable or disable a rule: a new revision (`If-Match: "r<revision>"` required)',
    description:
      'Writes the draft as the next immutable revision, authored by the caller (decisions ' +
      'already recorded keep their revision). `If-Match` must name the head revision: without ' +
      'it 428 `precondition-required`, a stale one 412 `revision-conflict` with `headRev`. A ' +
      'draft equal to the head answers `unchanged`, unless the head’s author is no longer an ' +
      'owner: then the caller takes the rule over (a new revision with the same fields). The ' +
      'kind of a rule never changes, nor whose proposals it accepts (`proposedBy`; 422 ' +
      '`validation-failed` with `reason` `kind-changed`); ' +
      'otherwise the reasons and `errors` of the create route.',
    request: {
      params: autoAcceptRuleParams,
      headers: z.object({ 'if-match': z.string().max(200).optional() }),
      body: jsonBody(AutoAcceptRuleDraft),
    },
    responses: {
      200: { ...json(SaveAutoAcceptRuleResult, 'The rule'), headers: RULE_ETAG },
      ...problems(
        ...READ_PROBLEMS,
        ...AUTO_ACCEPT_PROBLEMS,
        'revision-conflict',
        'precondition-required',
      ),
    },
  },
  applyAutoAcceptRule: {
    method: 'post',
    path: `${API_PREFIX}/projects/{project}/auto-accept-rules/{rule}/apply`,
    operationId: 'applyAutoAcceptRule',
    tags: ['auto-accept'],
    summary: 'Apply an enabled rule to the open proposals (`?dryRun=true` first)',
    description:
      'Evaluates the head revision against every open proposal of its kind, with every ' +
      'safeguard. `dryRun=true` lists what it would accept and what is blocked. The real call ' +
      'needs the head `revision`, an enabled rule whose author is still an owner, and ' +
      '`expectedCount` equal to the fresh count: 409 `conflict` with `count`, `revision` and ' +
      '`reason` (`rule-disabled`, `author-not-owner`, `revision-changed`, `count-changed`) ' +
      'otherwise; 422 `validation-failed` with `reason` `expected-count-required` without ' +
      '`revision` and `expectedCount`. The result says whether the head is enabled and its ' +
      'author still an owner.',
    request: {
      params: autoAcceptRuleParams,
      query: AutoAcceptDryRunQuery,
      body: jsonBody(ApplyAutoAcceptBody),
    },
    responses: {
      200: json(ApplyAutoAcceptResult, 'What it did or would do'),
      ...problems(...READ_PROBLEMS, ...AUTO_ACCEPT_PROBLEMS, 'conflict'),
    },
  },
  revokeAutoAccepted: {
    method: 'post',
    path: `${API_PREFIX}/projects/{project}/auto-accept-revocations`,
    operationId: 'revokeAutoAccepted',
    tags: ['auto-accept'],
    summary: 'Revoke auto-acceptances by rule, agent, kind or ids (`?dryRun=true` first)',
    description:
      'Each acceptance still in force is withdrawn (a human withdrawal under the decision’s ' +
      'principal): its item returns to `proposed` while a live proposal remains, else it ' +
      'turns `obsolete` and the agents judge it again, as they do one a human noted since they ' +
      'judged it. Items a human decided since are never ' +
      'touched. The real call needs `expectedCount` equal to the fresh count (409 `conflict`; ' +
      '422 `validation-failed` with `reason` `expected-count-required` without it).',
    request: {
      params: projectParams,
      query: AutoAcceptDryRunQuery,
      body: jsonBody(AutoAcceptRevocationBody),
    },
    responses: {
      200: json(AutoAcceptRevocationResult, 'What it did or would do'),
      ...problems(...READ_PROBLEMS, ...AUTO_ACCEPT_PROBLEMS, 'conflict'),
    },
  },
  listAutoAccepted: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/auto-accepted`,
    operationId: 'listAutoAccepted',
    tags: ['auto-accept'],
    summary:
      'The auto-acceptances of the project and their state (every human reviewer: the review UI marks)',
    description:
      'One entry per acceptance an auto-accept rule recorded: the item, the rule’s name and ' +
      'revision, the decider, the triggering proposal (an agent’s, or for a rule for derived ' +
      'calls the rule tier’s, `proposedBy`) and the state (`in-force`, ' +
      '`revoked`, `human-decided`). Readable by editors and owners on an interactive client ' +
      '(permission `review`), so every reviewer sees which acceptances were made by a rule; ' +
      'agent tokens get 403 `human-decision-required`. The rules themselves stay owner-only.',
    request: { params: projectParams, query: AutoAcceptLedgerQuery },
    responses: {
      200: json(AutoAcceptLedger, 'The auto-acceptances, oldest first'),
      ...problems(...READ_PROBLEMS, ...AUTO_ACCEPT_PROBLEMS, 'human-decision-required'),
    },
  },

  listPreTrustCalls: {
    method: 'get',
    path: `${API_PREFIX}/projects/{project}/pre-trust-calls`,
    operationId: 'listPreTrustCalls',
    tags: ['auto-accept'],
    summary:
      'Unique calls accepted before the trust rule whose caller would be derived today (owner)',
    description:
      '„Vor der Vertrauensregel angenommen“ (M6 S2c-4, owner decisions 24.2 (a) and 28 (3)): ' +
      'per model, the call relations accepted resting on the rule tier’s decision alone whose ' +
      'caller’s uploaded revision was stored before the trust rule (no `source.trust`), is not ' +
      'reviewed yet, and would be derived from what it carries: no engine; uploaded with an ' +
      'agent token, or before S2a by a service principal; a declared kind other than `export`. ' +
      'A call whose target was set in analyzr counts as modelled and is not listed. Camunda ' +
      'models a human imported list nothing. Owners on an interactive client only (`forbidden` ' +
      'for agent tokens and editors); no MCP counterpart.',
    request: { params: projectParams },
    responses: {
      200: json(PreTrustList, 'The listed calls by model'),
      ...problems(...READ_PROBLEMS, ...AUTO_ACCEPT_PROBLEMS),
    },
  },
  reviewPreTrustCalls: {
    method: 'post',
    path: `${API_PREFIX}/projects/{project}/pre-trust-calls/review`,
    operationId: 'reviewPreTrustCalls',
    tags: ['auto-accept'],
    summary:
      'Send calls accepted before the trust rule back to review, or keep them (`?dryRun=true` first)',
    description:
      'Records the owner’s review of listed revisions, once per revision (append-only): ' +
      '`derived` („Zurück in die Prüfung“) makes the revision count as derived with the reasons ' +
      'it carries, so the recompute turns its listed calls into the rule tier’s proposals (tier ' +
      '`key`, 0.9), and an enabled auto-accept rule for derived calls may accept them again in ' +
      'the same write (`autoAcceptedCalls`); `modelled` („Behalten“) keeps them accepted, and ' +
      'the revision is never listed again. `dryRun=true` says what it would do and writes ' +
      'nothing. The real call needs `expectedCount` equal to the listed calls of the revisions ' +
      '(422 `validation-failed` with `reason` `expected-count-required` without it; 409 ' +
      '`conflict` with `count` and `reason` `count-changed`, or `not-listed` when a revision is ' +
      'not listed now, which the dry run answers too: list again). A revision the trust rule ' +
      'classified, or an amended one, is never ' +
      'reviewed (422 `validation-failed` with `reason` `revision-classified`); an id that names ' +
      'no revision of the project is 422 with `reason` `unknown-revision`. Event ' +
      '`revision.trust_reviewed` (revision ids, class and count). Owners on an interactive ' +
      'client only.',
    request: {
      params: projectParams,
      query: AutoAcceptDryRunQuery,
      body: jsonBody(PreTrustReviewBody),
    },
    responses: {
      200: json(PreTrustReviewResult, 'What it did or would do'),
      ...problems(...READ_PROBLEMS, ...AUTO_ACCEPT_PROBLEMS, 'conflict'),
    },
  },
} as const satisfies Record<string, RouteConfig>);

export type ApiRouteName = keyof typeof apiRoutes;
