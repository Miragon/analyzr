/**
 * BPMN is never parsed inside a transaction (owner decision 39,
 * „Anfragegrenzen“): a transaction of a request that asks the analysis to
 * read BPMN (`extract`, `amend`, `readAmendable`) it has not read yet in
 * this request ends there (rolled back, so it releases its connection and
 * the project lock), the BPMN is read outside it, and the transaction runs
 * again from its start, now finding what it asked for. A dry run thus waits
 * for its parse without a connection, and a slow parse of one project
 * blocks none of that project's writes.
 *
 * What the transaction reads it reads anew each time, and a parse is found
 * only by its exact input (the bytes and the amendments), so a transaction
 * never writes what it derived from another head or another set of
 * amendments: that is the version check. Where the input changed meanwhile
 * (a write came between two runs), it is read once more; where it changes
 * once more, the request answers 409 `conflict` and writes nothing. The
 * transaction functions run again from their start, as `withPasses` already
 * reruns them for a candidate pass.
 *
 * Infrastructure: the domain sees only its `AnalysisPort` and its store.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';

import type { MiddlewareHandler } from 'hono';

import { DomainError } from '../domain/errors.ts';
import type { AnalysisPort } from '../domain/ports.ts';

type ParseOp = 'extract' | 'amend' | 'readAmendable';

/** One run of a transaction: the parses it asked for, in order. */
interface Attempt {
  readonly keys: string[];
}

/** The parses of one request: their results by input, and the inputs each model was derived from. */
class RequestParses {
  readonly results = new Map<string, unknown>();
  /** `amend` per model: the inputs it was derived from in this request. */
  readonly derived = new Map<string, Set<string>>();
  /** Times what a transaction read changed while its BPMN was read. */
  changes = 0;
}

const requests = new AsyncLocalStorage<RequestParses>();
const attempts = new AsyncLocalStorage<Attempt>();

/** A transaction asked for a parse it does not have: it ends, the parse runs outside, it runs again. */
class ParseNeeded extends Error {
  override readonly name = 'ParseNeeded';
  readonly attempt: Attempt;
  readonly key: string;
  readonly derivation: string | undefined;
  readonly parse: () => Promise<void>;

  constructor(
    attempt: Attempt,
    key: string,
    derivation: string | undefined,
    parse: () => Promise<void>,
  ) {
    super('a transaction asked for BPMN it has not read yet; it is read outside the transaction');
    this.attempt = attempt;
    this.key = key;
    this.derivation = derivation;
    this.parse = parse;
  }
}

/** Runs of one transaction at most before it is refused as a conflict (a safety net). */
const MAX_ATTEMPTS = 12;

/** What a transaction read changed twice while its BPMN was read: 409, nothing written. */
function changedTwice(): DomainError {
  return new DomainError(
    'conflict',
    'the model changed twice while its BPMN was read (a write came between); nothing was ' +
      'written, send the request again',
  );
}

const hashes = new WeakMap<Uint8Array, string>();

function bytesHash(bytes: Uint8Array): string {
  let hash = hashes.get(bytes);
  if (hash === undefined) {
    hash = createHash('sha256').update(bytes).digest('base64url');
    hashes.set(bytes, hash);
  }
  return hash;
}

function keyOf(op: ParseOp, modelKey: string, xml: Uint8Array, amendments?: unknown): string {
  const extra =
    amendments === undefined
      ? ''
      : createHash('sha256').update(JSON.stringify(amendments)).digest('base64url');
  return `${op}\u0000${modelKey}\u0000${bytesHash(xml)}\u0000${extra}`;
}

/** Gives every request its parses ({@link parsesOutsideTransactions}, {@link runOutsideParses}). */
export function requestParses(): MiddlewareHandler {
  return (_c, next) => requests.run(new RequestParses(), next);
}

/** Runs `fn` as one request of its own ({@link requestParses}), for tests and tools. */
export function withRequestParses<T>(fn: () => T): T {
  return requests.run(new RequestParses(), fn);
}

/**
 * `analysis` whose parses inside a transaction of a request come from what
 * the request read before, or end the transaction to be read outside it
 * ({@link runOutsideParses}); outside a transaction, or outside a request,
 * it parses as `analysis` does. Every other member is `analysis`'s.
 */
export function parsesOutsideTransactions(analysis: AnalysisPort): AnalysisPort {
  function memoized<R>(
    op: ParseOp,
    modelKey: string,
    xml: Uint8Array,
    amendments: unknown,
    call: () => Promise<R>,
  ): Promise<R> {
    const request = requests.getStore();
    if (request === undefined) return call();
    const attempt = attempts.getStore();
    const derivation = op === 'amend' ? `${modelKey}` : undefined;
    if (attempt === undefined) {
      // outside a transaction: parsed as before, and kept for the request's transactions; a
      // derivation is noted for the version check
      const key = keyOf(op, modelKey, xml, amendments);
      if (derivation !== undefined) noteDerivation(request, derivation, key);
      if (request.results.has(key)) return Promise.resolve(request.results.get(key) as R);
      return call().then((result) => {
        request.results.set(key, result);
        return result;
      });
    }
    const key = keyOf(op, modelKey, xml, amendments);
    attempt.keys.push(key);
    if (request.results.has(key)) return Promise.resolve(request.results.get(key) as R);
    return Promise.reject(
      new ParseNeeded(attempt, key, derivation, async () => {
        request.results.set(key, await call());
      }),
    );
  }
  const extract: AnalysisPort['extract'] = (xml, modelKey) =>
    memoized('extract', modelKey, xml, undefined, () => analysis.extract(xml, modelKey));
  const amend: AnalysisPort['amend'] = (xml, amendments, modelKey) =>
    memoized('amend', modelKey, xml, amendments, () => analysis.amend(xml, amendments, modelKey));
  const readAmendable: AnalysisPort['readAmendable'] = (xml, modelKey) =>
    memoized('readAmendable', modelKey, xml, undefined, () =>
      analysis.readAmendable(xml, modelKey),
    );
  return new Proxy(analysis, {
    get(target, prop, receiver) {
      if (prop === 'extract') return extract;
      if (prop === 'amend') return amend;
      if (prop === 'readAmendable') return readAmendable;
      return Reflect.get(target, prop, receiver) as unknown;
    },
  });
}

/** Notes that the request derived `model` from `key`; true where it derived it from other inputs before. */
function noteDerivation(request: RequestParses, model: string, key: string): boolean {
  const seen = request.derived.get(model) ?? new Set<string>();
  const other = seen.size > 0 && !seen.has(key);
  seen.add(key);
  request.derived.set(model, seen);
  return other;
}

/**
 * The parses of the previous run, but for its last (the one it lacked), are
 * no prefix of this run's: what the transaction read changed in between.
 */
function diverged(previous: readonly string[], current: readonly string[]): boolean {
  if (current.length < previous.length) return true;
  for (let i = 0; i < previous.length; i++) if (previous[i] !== current[i]) return true;
  return false;
}

/**
 * Runs the transaction `body` through `open` (the store's `read` or
 * `write`): where it asks for a parse the request has not read
 * ({@link parsesOutsideTransactions}), the transaction ends (rolled back),
 * the parse runs outside it, and `body` runs again in a new one. Where what
 * it read changed between two runs (its parses differ, or it derives a model
 * from other inputs than the request did before), it runs once more; at a
 * second such change it is refused with 409 `conflict`. Outside a request,
 * or nested in such a transaction, `open(body)` alone.
 *
 * @throws {DomainError} `conflict` where what it read changed twice
 */
export async function runOutsideParses<C, T>(
  open: (body: (conn: C) => Promise<T>) => Promise<T>,
  body: (conn: C) => Promise<T>,
): Promise<T> {
  const request = requests.getStore();
  if (request === undefined || attempts.getStore() !== undefined) return open(body);
  let previous: string[] | undefined;
  for (let run = 1; ; run++) {
    const attempt: Attempt = { keys: [] };
    try {
      return await open((conn) => attempts.run(attempt, () => body(conn)));
    } catch (err) {
      if (!(err instanceof ParseNeeded) || err.attempt !== attempt) throw err;
      const rederived =
        err.derivation !== undefined && noteDerivation(request, err.derivation, err.key);
      if ((previous !== undefined && diverged(previous, attempt.keys)) || rederived) {
        request.changes++;
        if (request.changes > 1) throw changedTwice();
      }
      if (run >= MAX_ATTEMPTS) throw changedTwice();
      previous = attempt.keys;
      await err.parse();
    }
  }
}
