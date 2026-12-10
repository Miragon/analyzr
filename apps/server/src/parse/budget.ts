/**
 * The CPU time one request may spend parsing BPMN in all (owner decisions of
 * 2026-12-08, „CPU-Zeit 20 s“): an import of 50 files or a PUT that parses
 * several times (an amended model up to 4 times) gets so much, not one task's
 * limit per parse. The HTTP layer opens a budget per request
 * ({@link parseBudget}); the parse pool gives each task what is left of it
 * and charges the CPU time the task's worker thread spent on it, not the time
 * it waited. Work outside a request has no budget, only each task's own
 * limits. The budget also carries its request's abort signal (owner decision
 * 39): once the client went away, the pool starts none of its tasks.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

import type { MiddlewareHandler } from 'hono';

export class ParseBudget {
  readonly totalMs: number;
  /** Aborts once the request's client went away (owner decision 39). */
  readonly signal: AbortSignal | undefined;
  /** What was spent, shared with every {@link withSignal} view of this budget. */
  private readonly account: { spentMs: number };

  constructor(
    totalMs: number,
    signal?: AbortSignal,
    account: { spentMs: number } = { spentMs: 0 },
  ) {
    this.totalMs = totalMs;
    this.signal = signal;
    this.account = account;
  }

  get remainingMs(): number {
    return this.totalMs - this.account.spentMs;
  }

  charge(ms: number): void {
    this.account.spentMs += ms;
  }

  /**
   * This budget with another abort signal: what either spends, both have
   * spent. A parse several requests wait for (`parse/shared.ts`) runs on
   * its starter's budget, but ends only once every request waiting for it
   * went away.
   */
  withSignal(signal: AbortSignal): ParseBudget {
    return new ParseBudget(this.totalMs, signal, this.account);
  }
}

const current = new AsyncLocalStorage<ParseBudget>();

/** The budget of the request this runs in, if any. */
export function currentParseBudget(): ParseBudget | undefined {
  return current.getStore();
}

/** Runs `fn` with a budget of its own. */
export function withParseBudget<T>(budget: ParseBudget, fn: () => T): T {
  return current.run(budget, fn);
}

/**
 * Gives every request a budget of `totalMs` for parsing BPMN, with the
 * request's abort signal (it aborts once the client went away).
 */
export function parseBudget(totalMs: number): MiddlewareHandler {
  return (c, next) => withParseBudget(new ParseBudget(totalMs, c.req.raw.signal), next);
}
