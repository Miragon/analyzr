/**
 * The CPU time one request may spend parsing BPMN in all (owner decisions of
 * 2026-12-08, „CPU-Zeit 20 s“): an import of 50 files or a PUT that parses
 * several times (an amended model up to 4 times) gets so much, not one task's
 * limit per parse. The HTTP layer opens a budget per request
 * ({@link parseBudget}); the parse pool gives each task what is left of it
 * and charges the CPU time the task's worker thread spent on it, not the time
 * it waited. Work outside a request has no budget, only each task's own
 * limits.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

import type { MiddlewareHandler } from 'hono';

export class ParseBudget {
  readonly totalMs: number;
  private spentMs = 0;

  constructor(totalMs: number) {
    this.totalMs = totalMs;
  }

  get remainingMs(): number {
    return this.totalMs - this.spentMs;
  }

  charge(ms: number): void {
    this.spentMs += ms;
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

/** Gives every request a budget of `totalMs` for parsing BPMN. */
export function parseBudget(totalMs: number): MiddlewareHandler {
  return (_c, next) => withParseBudget(new ParseBudget(totalMs), next);
}
