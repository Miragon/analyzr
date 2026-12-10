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
 * amendments: that is the version check. Where the input of a write changed
 * meanwhile (a write came between two runs), it is read once more; where it
 * changes once more, the request answers 409 `conflict` and writes nothing.
 * A read (a transaction of the store's `read`: a read route, a dry run)
 * writes nothing it could have read stale, so it simply reads again, up to
 * {@link MAX_ATTEMPTS} runs (then 503 `server-busy`, reason
 * `model-changing`). The transaction functions run again from their start,
 * as `withPasses` already reruns them for a candidate pass.
 *
 * Parses of the same input are shared between requests and kept for a while
 * (`parse/shared.ts`, the owner's answer of 2026-12-10 „Nur echtes Parsen
 * zählen“): only a request that starts a parse of its own is admitted first
 * ({@link admitParses}, the limit per caller on the read routes).
 *
 * Infrastructure: the domain sees only its `AnalysisPort` and its store.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';

import { MODEL_CHANGING_REASON } from '@analyzr/contracts';
import type { MiddlewareHandler } from 'hono';

import { DomainError } from '../domain/errors.ts';
import type { AnalysisPort } from '../domain/ports.ts';
import { SharedParses, type AdmitParse } from './shared.ts';

type ParseOp = 'extract' | 'amend' | 'readAmendable';

/** One run of a transaction: the parses it asked for, in order. */
interface Attempt {
  readonly keys: string[];
  /** The models whose `amend` it asked for (found or not). */
  readonly derivations: Set<string>;
}

/** The parses of one request: their results by input, and the inputs each model was derived from. */
class RequestParses {
  readonly results = new Map<string, unknown>();
  /** `amend` per model: the inputs it was derived from in this request. */
  readonly derived = new Map<string, Set<string>>();
  /** Times what a write's transaction read changed while its BPMN was read. */
  changes = 0;
  /**
   * Lets the request start a parse of its own (not one it waits for or
   * finds kept), or throws where it may not ({@link admitParses}).
   */
  admit: AdmitParse | undefined;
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

/**
 * Runs of one transaction at most: a write past them is refused as a
 * conflict (a safety net: it asks for at most three parses per model it
 * derives), a read as `server-busy` (what it reads kept changing).
 */
export const MAX_ATTEMPTS = 12;

/** What a write's transaction read changed twice while its BPMN was read: 409, nothing written. */
function changedTwice(): DomainError {
  return new DomainError(
    'conflict',
    'the model changed twice while its BPMN was read (a write came between); nothing was ' +
      'written, send the request again',
  );
}

/** What a read's transaction read kept changing while its BPMN was read: 503, send it again. */
function changingWhileRead(): DomainError {
  return new DomainError(
    'server-busy',
    `the model changed again and again while its BPMN was read (${MAX_ATTEMPTS} times); send ` +
      'the request again',
    { reason: MODEL_CHANGING_REASON },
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

function keyOf(
  factsVersion: string,
  op: ParseOp,
  modelKey: string,
  xml: Uint8Array,
  amendments?: unknown,
): string {
  const extra =
    amendments === undefined
      ? ''
      : createHash('sha256').update(JSON.stringify(amendments)).digest('base64url');
  return `${factsVersion}\u0000${op}\u0000${modelKey}\u0000${bytesHash(xml)}\u0000${extra}`;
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
 * Lets the current request start a parse of its own only once `admit`
 * returns (it throws where the request may not: the limit per caller on
 * the read routes, owner decision 39), and calls what it returns once that
 * parse has ended; waiting for another request's parse of the same input,
 * or finding it kept, needs no admission. Outside a request, nothing.
 */
export function admitParses(admit: AdmitParse): void {
  const request = requests.getStore();
  if (request !== undefined) request.admit = admit;
}

/** The parse failures of the pool's limits ({@link parseShares}): no document's own refusal. */
const OWN_REFUSALS: ReadonlySet<string> = new Set(['budget-exhausted', 'server-busy']);

/**
 * Whether an answer of the analysis is everyone's ({@link SharedParses}): a
 * document read, or refused for what it is (the library's refusals, and
 * `too-complex`: its CPU time or memory); not a refusal for the starter's
 * request (`budget-exhausted`) or for the server's load (`server-busy`, its
 * deadline).
 */
export function parseShares(value: unknown): boolean {
  const outcome = value as { ok?: boolean; error?: { code?: string } } | undefined;
  if (outcome?.ok !== false) return true;
  return !OWN_REFUSALS.has(outcome.error?.code ?? '');
}

/**
 * `analysis` whose parses inside a transaction of a request come from what
 * the request read before, or end the transaction to be read outside it
 * ({@link runOutsideParses}); outside a transaction it parses as `analysis`
 * does. Within a request every parse goes through `shared`: one of the same
 * input another request reads now or read before is not read again.
 * Outside a request it parses as `analysis` does. Every other member is
 * `analysis`'s.
 */
export function parsesOutsideTransactions(
  analysis: AnalysisPort,
  shared: SharedParses = new SharedParses(parseShares),
): AnalysisPort {
  function memoized<R>(
    op: ParseOp,
    modelKey: string,
    xml: Uint8Array,
    amendments: unknown,
    call: () => Promise<R>,
  ): Promise<R> {
    const request = requests.getStore();
    if (request === undefined) return call();
    const key = keyOf(analysis.factsVersion, op, modelKey, xml, amendments);
    const parse = () => shared.run(key, xml.byteLength, call, request.admit);
    const attempt = attempts.getStore();
    const derivation = op === 'amend' ? modelKey : undefined;
    if (attempt === undefined) {
      // outside a transaction: parsed, and kept for the request's transactions; a derivation is
      // noted for the version check
      if (derivation !== undefined) noteDerivation(request, derivation, key);
      if (request.results.has(key)) return Promise.resolve(request.results.get(key) as R);
      return parse().then((result) => {
        request.results.set(key, result);
        return result;
      });
    }
    attempt.keys.push(key);
    if (derivation !== undefined) attempt.derivations.add(derivation);
    if (request.results.has(key)) return Promise.resolve(request.results.get(key) as R);
    return Promise.reject(
      new ParseNeeded(attempt, key, derivation, async () => {
        request.results.set(key, await parse());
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
 * The parses of the previous run are no prefix of this run's: what the
 * transaction read changed in between.
 */
function diverged(previous: readonly string[], current: readonly string[]): boolean {
  if (current.length < previous.length) return true;
  for (let i = 0; i < previous.length; i++) if (previous[i] !== current[i]) return true;
  return false;
}

/**
 * Runs the transaction `body` through `open` (the store's `read` or
 * `write`, `mode`): where it asks for a parse the request has not read
 * ({@link parsesOutsideTransactions}), the transaction ends (rolled back),
 * the parse runs outside it, and `body` runs again in a new one.
 *
 * A write counts the changes of what it read: a run whose parses differ
 * from the previous run's, or one that derives a model, for the first time
 * in this transaction, from other inputs than the request derived it from
 * before (outside the transaction, or in an earlier one). One change is the
 * cause of every difference it makes in the runs after it: a model derived
 * again in a later run of this transaction counts only where its run
 * differs from the one before. At the first change it runs once more; at a
 * second it is refused with 409 `conflict`. A read never counts: it runs
 * again until it has what it asked for. Outside a request, or nested in
 * such a transaction, `open(body)` alone.
 *
 * @throws {DomainError} `conflict` where what a write read changed twice;
 *   `server-busy` (reason `model-changing`) where a read ran {@link MAX_ATTEMPTS} times
 */
export async function runOutsideParses<C, T>(
  open: (body: (conn: C) => Promise<T>) => Promise<T>,
  body: (conn: C) => Promise<T>,
  mode: 'read' | 'write' = 'write',
): Promise<T> {
  const request = requests.getStore();
  if (request === undefined || attempts.getStore() !== undefined) return open(body);
  let previous: string[] | undefined;
  /** Models an earlier run of this transaction derived: a change of theirs shows in {@link diverged}. */
  const derivedHere = new Set<string>();
  for (let run = 1; ; run++) {
    const attempt: Attempt = { keys: [], derivations: new Set() };
    try {
      return await open((conn) => attempts.run(attempt, () => body(conn)));
    } catch (err) {
      if (!(err instanceof ParseNeeded) || err.attempt !== attempt) throw err;
      const other =
        err.derivation !== undefined && noteDerivation(request, err.derivation, err.key);
      const rederived = other && err.derivation !== undefined && !derivedHere.has(err.derivation);
      for (const model of attempt.derivations) derivedHere.add(model);
      if (mode === 'write') {
        if ((previous !== undefined && diverged(previous, attempt.keys)) || rederived) {
          request.changes++;
          if (request.changes > 1) throw changedTwice();
        }
        if (run >= MAX_ATTEMPTS) throw changedTwice();
      } else if (run >= MAX_ATTEMPTS) {
        throw changingWhileRead();
      }
      previous = attempt.keys;
      await err.parse();
    }
  }
}
