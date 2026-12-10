import { z } from 'zod';

/** Media type of RFC 9457 problem responses. */
export const PROBLEM_CONTENT_TYPE = 'application/problem+json';

/** Base of analyzr problem type URIs: `urn:analyzr:problem:<code>`. */
export const PROBLEM_TYPE_BASE = 'urn:analyzr:problem:';

/**
 * Problem codes (CONCEPT §5) plus generic HTTP ones. The code is the last
 * segment of the problem `type` and is repeated as the `code` extension member.
 * M4 (value chain): `value-chain-invalid` (422, with `violations` and
 * `truncated`), `value-chain-unsupported-version` (422, with `schemaVersion`
 * and `supported`), `revision-conflict` (412, with `headRev` and `etag`) and
 * `precondition-required` (428, a content save without `If-Match`); M4b:
 * `wrong-task-kind` (422, a submission with items of the other task kind).
 * Owner decision 20: `demo-readonly` (403, any write to a read-only demo,
 * `ANALYZR_DEMO=readonly`). Owner decision 36 (blind review 14):
 * `server-busy` (503, a write that rests on the open questions while the
 * server is too busy for the head's candidate pass; nothing is written, try
 * again later). Owner decision 39 („Anfragegrenzen“): `too-many-requests`
 * (429, a caller already has as many parse-heavy requests in flight as it
 * may, {@link CALLER_LIMIT_REASON}) and `server-busy` with
 * {@link PARSE_QUEUE_FULL_REASON} (503, the server's queue of BPMN to read is
 * full) or {@link MODEL_CHANGING_REASON} (503, a read found the model changed
 * every time); both with `Retry-After` and nothing done.
 */
export const ProblemCode = z
  .enum([
    'validation-failed',
    'bpmn-invalid',
    'unauthorized',
    'insufficient-scope',
    'forbidden',
    'human-decision-required',
    'demo-readonly',
    'not-found',
    'method-not-allowed',
    'conflict',
    'precondition-failed',
    'precondition-required',
    'revision-conflict',
    'value-chain-invalid',
    'value-chain-unsupported-version',
    'lease-lost',
    'task-cancelled',
    'already-submitted',
    'wrong-task-kind',
    'payload-too-large',
    'unsupported-media-type',
    'too-many-requests',
    'server-busy',
    'internal',
    'not-implemented',
  ])
  .meta({ id: 'ProblemCode', description: 'Machine-readable problem code.' });
export type ProblemCode = z.infer<typeof ProblemCode>;

/**
 * Where the server refused a model's BPMN (owner decision 34): the `step`
 * member of a 422 `bpmn-invalid` next to its `reason`, so a client can name
 * the remedy. `read-upload`: reading a file uploaded or imported in this
 * request; `read-stored`: reading a model's stored file again for its
 * amendments (its amendable fields, an amendment, a withdrawal or its dry
 * run that leaves amendments; one that leaves none only where the stored
 * facts are of an earlier facts version, else it reads nothing);
 * `apply-amendments`: applying a model's amendments to its file (an
 * amendment, a withdrawal that leaves amendments, an upload or import of a
 * model with live amendments, the uploaded file read for them included).
 * Withdrawing all of the model's amendments at once ends a refusal at
 * `apply-amendments`, and one at `read-stored` of a withdrawal that leaves
 * amendments, unless it is `server-busy` or `budget-exhausted`.
 */
export const BPMN_REFUSAL_STEPS = ['read-upload', 'read-stored', 'apply-amendments'] as const;
export type BpmnRefusalStep = (typeof BPMN_REFUSAL_STEPS)[number];

/**
 * The `reason` of a 429 `too-many-requests` (owner decision 39): the caller
 * (its principal: an agent token, or the owner on the web and the CLI alike)
 * has as many parse-heavy requests in flight as it may; nothing was done.
 */
export const CALLER_LIMIT_REASON = 'caller-limit';

/**
 * The `reason` of a 503 `server-busy` where the server's queue of BPMN to
 * read is full (owner decision 39); nothing was written.
 */
export const PARSE_QUEUE_FULL_REASON = 'parse-queue-full';

/**
 * The `reason` of a 503 `server-busy` where a read (a read route or a dry
 * run) found the model changed every time it read its BPMN again (owner
 * decision 39, blind review 17): nothing was written, send it again.
 */
export const MODEL_CHANGING_REASON = 'model-changing';

/**
 * The parse-heavy requests one caller may have in flight at once (owner
 * decision 39): one fewer than the four parse workers a server has at most,
 * so one caller never holds them all there. A server with fewer workers
 * allows at most one fewer than its workers and its queue's places
 * together (the owner's „Limit nach Kapazität“ of 2026-12-10: 2 with one
 * worker and two places), so one place stays free for the others.
 */
export const MAX_CALLER_REQUESTS = 3;

/** The problem codes an answer may carry `Retry-After` with (seconds), owner decision 39. */
export const RETRY_AFTER_CODES = [
  'too-many-requests',
  'server-busy',
] as const satisfies readonly ProblemCode[];

/** HTTP status and title per problem code. */
export const PROBLEMS = {
  'validation-failed': { status: 422, title: 'Validation failed' },
  'bpmn-invalid': { status: 422, title: 'BPMN invalid' },
  unauthorized: { status: 401, title: 'Unauthorized' },
  'insufficient-scope': { status: 403, title: 'Insufficient scope' },
  forbidden: { status: 403, title: 'Forbidden' },
  'human-decision-required': { status: 403, title: 'Human decision required' },
  'demo-readonly': { status: 403, title: 'Read-only demo' },
  'not-found': { status: 404, title: 'Not found' },
  'method-not-allowed': { status: 405, title: 'Method not allowed' },
  conflict: { status: 409, title: 'Conflict' },
  'precondition-failed': { status: 412, title: 'Precondition failed' },
  'precondition-required': { status: 428, title: 'Precondition required' },
  'revision-conflict': { status: 412, title: 'Revision conflict' },
  'value-chain-invalid': { status: 422, title: 'Value chain invalid' },
  'value-chain-unsupported-version': {
    status: 422,
    title: 'Value chain schema version unsupported',
  },
  'lease-lost': { status: 409, title: 'Lease lost' },
  'task-cancelled': { status: 409, title: 'Task cancelled' },
  'already-submitted': { status: 409, title: 'Already submitted' },
  'wrong-task-kind': { status: 422, title: 'Wrong task kind' },
  'payload-too-large': { status: 413, title: 'Payload too large' },
  'unsupported-media-type': { status: 415, title: 'Unsupported media type' },
  'too-many-requests': { status: 429, title: 'Too many requests' },
  'server-busy': { status: 503, title: 'Server busy' },
  internal: { status: 500, title: 'Internal server error' },
  'not-implemented': { status: 501, title: 'Not implemented' },
} as const satisfies Record<ProblemCode, { status: number; title: string }>;

/** `urn:analyzr:problem:<code>`. */
export function problemType(code: ProblemCode): string {
  return `${PROBLEM_TYPE_BASE}${code}`;
}

export const ProblemFieldError = z
  .object({
    /** JSON path of the offending value, e.g. `body.scopes[0]`. */
    path: z.string(),
    message: z.string(),
  })
  .meta({ id: 'ProblemFieldError', description: 'One validation error.' });
export type ProblemFieldError = z.infer<typeof ProblemFieldError>;

/** RFC 9457 problem details; extension members are allowed. */
export const ApiProblem = z
  .looseObject({
    type: z.string(),
    title: z.string(),
    status: z.number().int().min(400).max(599),
    detail: z.string().optional(),
    instance: z.string().optional(),
    code: ProblemCode,
    errors: z.array(ProblemFieldError).optional(),
  })
  .meta({ id: 'ApiProblem', description: 'RFC 9457 problem details.' });
export type ApiProblem = z.infer<typeof ApiProblem>;

/**
 * Builds a problem object for `code`.
 * @param extras extension members (e.g. `errors`, `reviewUrl`), merged last but never overriding `type`, `status` or `code`
 */
export function createProblem(
  code: ProblemCode,
  detail?: string,
  extras: Record<string, unknown> = {},
): ApiProblem {
  const { status, title } = PROBLEMS[code];
  return {
    title,
    ...extras,
    type: problemType(code),
    status,
    code,
    ...(detail === undefined ? {} : { detail }),
  };
}
