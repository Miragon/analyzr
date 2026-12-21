import { OpenAPIHono } from '@hono/zod-openapi';
import {
  MAX_CALLER_REQUESTS,
  OPENAPI_PATH,
  apiRoutes,
  type DeclaredProcedure,
  type InteractiveClient,
} from '@analyzr/contracts';
import { getProcedure } from '@analyzr/procedures';

import { poolAnalysis, sharedWorkerPasses } from './analysis.ts';
import { authenticate, requireAuthentication } from './auth/authenticate.ts';
import { localRequestGuard } from './auth/local-guard.ts';
import { publicRequestGuard } from './auth/public-guard.ts';
import { ownerKeyVerifier } from './auth/owner-key.ts';
import { createSessionCodec, type SessionCodec } from './auth/session.ts';
import { CANDIDATE_WAIT_MS, candidateWait } from './candidate-passes.ts';
import type { Config } from './config.ts';
import type { Database } from './db/client.ts';
import { createStore } from './db/store.ts';
import type { AnalysisPort, Clock, Notifier } from './domain/ports.ts';
import { createUseCases, type UseCases } from './domain/use-cases/index.ts';
import { CallerLimiter, callerLimitFor, registerCallerLimit } from './http/caller-limit.ts';
import type { AppEnv } from './http/context.ts';
import { demoReadOnlyGuard } from './http/demo-guard.ts';
import { problemFromError, problemResponse, validationHook } from './http/problem.ts';
import { registerAgentTokenRoutes } from './http/routes/agent-tokens.ts';
import { registerAmendmentRoutes } from './http/routes/amendments.ts';
import { registerAnalysisRoutes } from './http/routes/analyses.ts';
import { registerAutoAcceptRoutes } from './http/routes/auto-accept.ts';
import { registerModelRoutes } from './http/routes/models.ts';
import { registerPlacementRoutes } from './http/routes/placements.ts';
import { mountNotImplementedRoutes } from './http/routes/not-implemented.ts';
import { registerProjectRoutes } from './http/routes/projects.ts';
import { registerOpenQuestionRoutes } from './http/routes/open-questions.ts';
import { registerNetworkRoutes } from './http/routes/network.ts';
import { registerRelationRoutes } from './http/routes/relations.ts';
import { registerReviewRoutes } from './http/routes/review.ts';
import { registerSessionRoutes } from './http/routes/session.ts';
import { registerSystemRoutes } from './http/routes/system.ts';
import { registerValueChainRoutes } from './http/routes/value-chains.ts';
import { securityHeaders } from './http/security-headers.ts';
import { mountWebUi } from './http/web-ui.ts';
import { MCP_PATH, mountMcp } from './mcp/http.ts';
import { parseBudget } from './parse/budget.ts';
import { parseShares, parsesOutsideTransactions, requestParses } from './parse/outside.ts';
import { PARSE_LIMITS, sharedParsePool, type ParsePool } from './parse/pool.ts';
import { SharedParses } from './parse/shared.ts';
import { ANALYZR_VERSION } from './version.ts';

export interface AppDeps {
  config: Pick<Config, 'authMode' | 'webDist'> &
    Partial<Pick<Config, 'originPorts' | 'sessionSecret' | 'demo'>>;
  database: Database;
  /** Defaults to {@link ANALYZR_VERSION}. */
  version?: string;
  /**
   * Fact extraction and rules; defaults to the libraries, with every parse of
   * BPMN in the process's parse pool and every candidate pass in its
   * candidate pool (`poolAnalysis`, `parse/pool.ts`). Tests inject doubles.
   */
  analysis?: AnalysisPort;
  /**
   * The CPU time one request may spend parsing BPMN in all, in ms; defaults
   * to `PARSE_LIMITS.requestBudgetMs`.
   */
  parseBudgetMs?: number;
  /**
   * How long one request waits for candidate passes in all, in ms, from its
   * first wait (`candidateWait`); defaults to `CANDIDATE_WAIT_MS`.
   */
  candidateWaitMs?: number;
  /**
   * The parse pool behind `analysis` (owner decision 39, „Limit nach
   * Kapazität“): its workers and queue set the limit per caller
   * (`callerLimitFor`). Defaults to the process's pool where `analysis` is
   * not given (then `analysis` parses in it); with an injected `analysis`
   * and no pool, the limit is `MAX_CALLER_REQUESTS`.
   */
  parsePool?: ParsePool;
  /**
   * The requests one caller may have in flight on the parse-heavy routes
   * (owner decision 39, `CALLER_LIMITED_ROUTES`); defaults to
   * `callerLimitFor` of the parse pool: `MAX_CALLER_REQUESTS` (3), 2 with
   * one worker.
   */
  callerLimit?: number;
  clock?: Clock;
  /** Wake-ups of the pending long-poll; defaults to the database's LISTEN connection. */
  notifier?: Notifier;
  /** Session cookie codec; defaults to one keyed by `config.sessionSecret` or a random key. */
  sessions?: SessionCodec;
  /**
   * The local owner key (`analyzr_ok_…`, see `auth/owner-key.ts`) the CLI
   * presents as bearer on REST; `null`/absent: owner only via the session.
   */
  ownerKey?: string | null;
  /**
   * The procedure relations claims name; defaults to {@link relationsProcedure}.
   * Tests inject another version to play a procedure release.
   */
  expectedProcedure?: () => DeclaredProcedure;
  /**
   * The procedure placement claims name (M4b); defaults to
   * {@link placementsProcedure}. Tests inject another version to play a release.
   */
  expectedPlacementProcedure?: () => DeclaredProcedure;
}

export interface AnalyzrApp {
  app: OpenAPIHono<AppEnv>;
  useCases: UseCases;
  sessions: SessionCodec;
  /**
   * The parses shared between requests and kept a while (owner decision 39,
   * „Nur echtes Parsen zählen“; `parse/shared.ts`): their counts, for tests
   * and measurements.
   */
  sharedParses: SharedParses;
  /** The limit per caller (owner decision 39): its slots, for tests and measurements. */
  callerLimiter: CallerLimiter;
  /**
   * Operation ids of contract routes without a handler, which answer 501
   * (`mountNotImplementedRoutes`, a safety net); empty when every route of
   * `@analyzr/contracts` is implemented.
   */
  placeholders: string[];
}

/** Detail of the 401 for any credential the read-only demo is sent. */
export const DEMO_NO_CREDENTIALS =
  'the read-only demo accepts no credentials (no agent tokens, no owner key); open the web UI';

/**
 * Builds the analyzr HTTP application: `/health`, REST `/api/v1` (routes from
 * `@analyzr/contracts`), MCP `/mcp`, and the web UI. Pure wiring, no I/O;
 * `main.ts` serves it. {@link createApp} returns just the Hono app.
 *
 * With `config.demo` (the read-only demo, `ANALYZR_DEMO=readonly`, owner decision 20):
 * the public Host/Origin guard instead of the local one, `/mcp` answers 404,
 * every write answers 403 `demo-readonly` before authentication
 * ({@link demoReadOnlyGuard}), sessions are the viewer
 * (`demoVisitorActor`), credentials are refused with 401 and the owner key
 * is ignored. The routes stay the same: the guard alone refuses writes.
 */
export function createAnalyzrApp(deps: AppDeps): AnalyzrApp {
  const version = deps.version ?? ANALYZR_VERSION;
  const parsePool = deps.parsePool ?? (deps.analysis === undefined ? sharedParsePool() : undefined);
  // owner decision 39: the same parse is shared between requests and kept a while
  const sharedParses = new SharedParses(parseShares);
  const callerLimiter = new CallerLimiter(
    deps.callerLimit ??
      (parsePool === undefined ? MAX_CALLER_REQUESTS : callerLimitFor(parsePool.options)),
  );
  const useCases = createUseCases({
    store: createStore(deps.database.db),
    // owner decision 39: BPMN is read outside transactions (`parse/outside.ts`)
    analysis: parsesOutsideTransactions(
      deps.analysis ?? poolAnalysis(parsePool ?? sharedParsePool(), sharedWorkerPasses()),
      sharedParses,
    ),
    clock: deps.clock ?? { now: () => new Date() },
    notifier: deps.notifier ?? deps.database.notifier,
    expectedProcedure: deps.expectedProcedure ?? relationsProcedure,
    expectedPlacementProcedure: deps.expectedPlacementProcedure ?? placementsProcedure,
  });
  const sessions = deps.sessions ?? createSessionCodec(deps.config.sessionSecret ?? undefined);
  const app = new OpenAPIHono<AppEnv>({ defaultHook: validationHook });

  const demo = deps.config.demo ?? null;
  app.use('*', parseBudget(deps.parseBudgetMs ?? PARSE_LIMITS.requestBudgetMs));
  app.use('*', requestParses());
  app.use('*', candidateWait(deps.candidateWaitMs ?? CANDIDATE_WAIT_MS));
  app.use('*', securityHeaders(demo ? { hsts: demo.publicOrigins.every(isHttps) } : {}));
  if (demo) {
    app.use('*', publicRequestGuard(demo.publicOrigins));
    app.all(MCP_PATH, demoMcpOff);
    app.all(`${MCP_PATH}/*`, demoMcpOff);
    app.use('*', demoReadOnlyGuard());
  } else if (deps.config.authMode === 'local') {
    app.use(
      '*',
      localRequestGuard(deps.config.originPorts ? { originPorts: deps.config.originPorts } : {}),
    );
  }
  const ownerKey = !demo && deps.ownerKey ? ownerKeyVerifier(deps.ownerKey) : null;
  const sessionActor = (client: InteractiveClient) =>
    demo ? useCases.demoVisitorActor(client) : useCases.localOwnerActor(client);
  app.use(
    '/api/*',
    authenticate({
      useCases,
      sessions,
      allowOwner: true,
      ownerKey,
      sessionActor,
      rejectCredentials: demo ? DEMO_NO_CREDENTIALS : null,
    }),
  );
  app.use(
    '/api/*',
    requireAuthentication(
      Object.values(apiRoutes).map((r) => r.path),
      [OPENAPI_PATH, apiRoutes.createSession.path, apiRoutes.deleteSession.path],
    ),
  );
  // owner decision 39: before the routes and their body limits, so a refused request reads no body
  registerCallerLimit(app, callerLimiter);

  registerSystemRoutes(app, { database: deps.database, version, demo });
  registerSessionRoutes(app, {
    useCases,
    sessions,
    sessionActor,
    secureCookie: demo !== null && demo.publicOrigins.every(isHttps),
  });
  registerProjectRoutes(app, useCases);
  registerModelRoutes(app, useCases);
  registerAmendmentRoutes(app, useCases);
  registerRelationRoutes(app, useCases);
  registerNetworkRoutes(app, useCases);
  registerOpenQuestionRoutes(app, useCases);
  registerReviewRoutes(app, useCases);
  registerAnalysisRoutes(app, useCases);
  registerAgentTokenRoutes(app, useCases);
  registerValueChainRoutes(app, useCases);
  registerPlacementRoutes(app, useCases);
  registerAutoAcceptRoutes(app, useCases);

  if (!demo) mountMcp(app, { version, useCases, auth: { sessions } });
  const placeholders = mountNotImplementedRoutes(app);
  if (deps.config.webDist) mountWebUi(app, deps.config.webDist);

  app.notFound((c) => problemResponse('not-found', `no route for ${c.req.method} ${c.req.path}`));
  app.onError((err, c) => problemFromError(err, new URL(c.req.url).origin));
  return { app, useCases, sessions, sharedParses, callerLimiter, placeholders };
}

function isHttps(origin: string): boolean {
  return origin.startsWith('https://');
}

/** `/mcp` on the read-only demo: not mounted; agents have nothing to do there. */
function demoMcpOff(): Response {
  return problemResponse(
    'not-found',
    'MCP is off in the read-only demo: agents cannot connect here (run analyzr locally to connect one)',
  );
}

/** The procedure a claim names: `analyzr-relations` at its current version (`@analyzr/procedures`). */
export function relationsProcedure(): DeclaredProcedure {
  const p = getProcedure('analyzr-relations');
  if (!p) throw new Error('the analyzr-relations procedure is missing');
  return { id: p.id, version: p.version };
}

/** The procedure a placement claim names: `analyzr-placements` at its current version (`@analyzr/procedures`). */
export function placementsProcedure(): DeclaredProcedure {
  const p = getProcedure('analyzr-placements');
  if (!p) throw new Error('the analyzr-placements procedure is missing');
  return { id: p.id, version: p.version };
}

/** The Hono app of {@link createAnalyzrApp}. */
export function createApp(deps: AppDeps): OpenAPIHono<AppEnv> {
  return createAnalyzrApp(deps).app;
}
