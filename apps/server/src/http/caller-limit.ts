/**
 * The limit per caller (owner decision 39, „Anfragegrenzen“): a principal
 * (an agent token, or the owner on the web and the CLI alike, or the read-only
 * demo's one visitor) may have at most `MAX_CALLER_REQUESTS` (3) requests in
 * flight at once on the routes that read BPMN, write models or save value
 * chains ({@link CALLER_LIMITED_ROUTES}); one more answers 429
 * `too-many-requests` with `Retry-After` before its body is read, and nothing
 * is done. A request holds its slot until its answer is built, its waits
 * for a worker and for candidate passes included: one caller's requests
 * hold at most three of the parse pool's workers and wait for at most three
 * candidate passes at once (a pass whose waiters gave up stays queued,
 * owner decision 36). It bounds what one caller runs at once, not its rate.
 * Counted per process, in memory: the server runs as one process.
 */
import { CALLER_LIMIT_REASON, MAX_CALLER_REQUESTS, apiRoutes } from '@analyzr/contracts';
import type { MiddlewareHandler } from 'hono';

import { requireActor, type App, type AppEnv } from './context.ts';
import { problemResponse } from './problem.ts';
import { toHonoPath } from './routes/not-implemented.ts';

/** The routes the limit per caller covers (owner decision 39); each declares 429 in the contracts. */
export const CALLER_LIMITED_ROUTES = [
  apiRoutes.putModelByKey,
  apiRoutes.importModels,
  apiRoutes.deleteModel,
  apiRoutes.getAmendable,
  apiRoutes.amendModel,
  apiRoutes.withdrawModelAmendments,
  apiRoutes.withdrawAmendment,
  apiRoutes.exportAmendments,
  apiRoutes.createValueChain,
  apiRoutes.putValueChainContent,
  apiRoutes.deleteValueChain,
] as const;

/** The requests in flight per principal, in this process. */
export class CallerLimiter {
  /** Requests one principal may have in flight at once. */
  readonly limit: number;
  private readonly inFlight = new Map<string, number>();

  constructor(limit: number = MAX_CALLER_REQUESTS) {
    if (!Number.isInteger(limit) || limit < 1) throw new Error(`invalid caller limit ${limit}`);
    this.limit = limit;
  }

  /** Requests of `principal` in flight now. */
  inFlightOf(principal: string): number {
    return this.inFlight.get(principal) ?? 0;
  }

  /**
   * A slot of `principal`, or `undefined` where it already has
   * {@link limit} requests in flight. The release frees it once.
   */
  tryAcquire(principal: string): (() => void) | undefined {
    const held = this.inFlightOf(principal);
    if (held >= this.limit) return undefined;
    this.inFlight.set(principal, held + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const now = this.inFlightOf(principal) - 1;
      if (now > 0) this.inFlight.set(principal, now);
      else this.inFlight.delete(principal);
    };
  }
}

/** `Retry-After` of a 429 `too-many-requests`, in seconds: most such requests take less. */
export const CALLER_RETRY_AFTER_S = 2;

/**
 * Takes a slot of the request's caller for the request, or answers 429
 * `too-many-requests` (`reason: caller-limit`) with `Retry-After`.
 */
export function limitCaller(limiter: CallerLimiter): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const actor = requireActor(c);
    const release = limiter.tryAcquire(actor.principalId);
    if (release === undefined) {
      return problemResponse(
        'too-many-requests',
        `you already have ${limiter.limit} requests in flight that read BPMN or write models or ` +
          'value chains; send this one again once one of them is answered',
        { reason: CALLER_LIMIT_REASON, limit: limiter.limit },
        { 'retry-after': String(CALLER_RETRY_AFTER_S) },
      );
    }
    try {
      await next();
      return undefined;
    } finally {
      release();
    }
  };
}

/**
 * Puts {@link limitCaller} in front of every route of
 * {@link CALLER_LIMITED_ROUTES}: register it after authentication and before
 * the routes (and their body limits), so a refused request reads no body.
 */
export function registerCallerLimit(app: App, limiter: CallerLimiter): void {
  const middleware = limitCaller(limiter);
  for (const route of CALLER_LIMITED_ROUTES) {
    app.on(route.method.toUpperCase(), toHonoPath(route.path), middleware);
  }
}
