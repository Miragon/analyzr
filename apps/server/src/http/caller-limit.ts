/**
 * The limit per caller (owner decision 39, „Anfragegrenzen“): a principal
 * (an agent token, or the owner on the web and the CLI alike, or the read-only
 * demo's one visitor) may have at most `MAX_CALLER_REQUESTS` (3) requests in
 * flight at once on the routes that read BPMN, write models or save value
 * chains ({@link CALLER_LIMITED_ROUTES}), one fewer than the parse pool's
 * workers and queue places together where they are fewer
 * ({@link callerLimitFor}, the owner's „Limit nach Kapazität“ of
 * 2026-12-10: 2 with one worker). A write or a dry run takes its slot before
 * its body is read; one more answers 429 `too-many-requests` with
 * `Retry-After`, and nothing is done. A read route (a GET) takes one only
 * once it starts reading BPMN itself (the owner's „Nur echtes Parsen
 * zählen“): one that waits for the same parse of another request, or finds
 * it kept, takes none (`parse/shared.ts`). A request holds its slot until
 * its answer is built, its waits for a worker and for candidate passes
 * included (a read route's until every parse it started has ended too: one
 * whose client went away goes on while another request waits for it, blind
 * review 17): one caller's requests hold at most three of the parse pool's
 * workers and wait for at most three candidate passes at once (a pass whose
 * waiters gave up stays queued, owner decision 36). It bounds what one
 * caller runs at once, not its rate. Counted per process, in memory: the
 * server runs as one process.
 */
import { CALLER_LIMIT_REASON, MAX_CALLER_REQUESTS, apiRoutes } from '@analyzr/contracts';
import type { MiddlewareHandler } from 'hono';

import { DomainError } from '../domain/errors.ts';
import { admitParses } from '../parse/outside.ts';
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

/**
 * The limit per caller of a parse pool of `size` workers and `maxQueued`
 * places in its queue (no bound: `undefined`): `MAX_CALLER_REQUESTS`, but
 * one fewer than workers and places together, at least 1, so one caller's
 * requests never fill a small pool and its queue (owner decision 39,
 * „Limit nach Kapazität“).
 */
export function callerLimitFor(pool: { size: number; maxQueued?: number | undefined }): number {
  const places = pool.size + (pool.maxQueued ?? Number.POSITIVE_INFINITY);
  return Math.max(1, Math.min(MAX_CALLER_REQUESTS, places - 1));
}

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

function refusalDetail(limit: number): string {
  return (
    `you already have ${limit} requests in flight that read BPMN or write models or value ` +
    'chains; send this one again once one of them is answered'
  );
}

/**
 * Takes a slot of the request's caller for the request, or answers 429
 * `too-many-requests` (`reason: caller-limit`) with `Retry-After`
 * (`RETRY_AFTER_S`, 2 s: most such requests take less). `onParse`: the slot
 * is taken only once the request starts a parse of its own (a read route),
 * and refused there with the same 429 (a `DomainError`); it is held until
 * the request is answered and every parse it started has ended (one whose
 * client went away goes on while another request waits for it).
 */
export function limitCaller(
  limiter: CallerLimiter,
  options: { onParse?: boolean } = {},
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const actor = requireActor(c);
    if (options.onParse === true) {
      let held: (() => void) | undefined;
      // the parses this request started and that still run: one whose client went away goes on
      // while another request waits for it, and keeps the slot until it ends (blind review 17)
      let running = 0;
      let answered = false;
      const free = () => {
        if (answered && running === 0) held?.();
      };
      admitParses(() => {
        if (held === undefined) {
          held = limiter.tryAcquire(actor.principalId);
          if (held === undefined) {
            throw new DomainError('too-many-requests', refusalDetail(limiter.limit), {
              reason: CALLER_LIMIT_REASON,
              limit: limiter.limit,
            });
          }
        }
        running++;
        return () => {
          running--;
          free();
        };
      });
      try {
        await next();
        return undefined;
      } finally {
        answered = true;
        free();
      }
    }
    const release = limiter.tryAcquire(actor.principalId);
    if (release === undefined) {
      return problemResponse('too-many-requests', refusalDetail(limiter.limit), {
        reason: CALLER_LIMIT_REASON,
        limit: limiter.limit,
      });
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
 * the routes (and their body limits), so a refused request reads no body. A
 * read route (GET) takes its slot only once it starts a parse of its own.
 */
export function registerCallerLimit(app: App, limiter: CallerLimiter): void {
  const atStart = limitCaller(limiter);
  const onParse = limitCaller(limiter, { onParse: true });
  for (const route of CALLER_LIMITED_ROUTES) {
    app.on(
      route.method.toUpperCase(),
      toHonoPath(route.path),
      route.method === 'get' ? onParse : atStart,
    );
  }
}
