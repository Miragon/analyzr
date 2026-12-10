/**
 * Parses shared between requests (owner decision 39, the owner's answer of
 * 2026-12-10 „Nur echtes Parsen zählen“): a parse is found by its exact input
 * (the version check's key: the operation, the model key, the sha256 of the
 * bytes and of the amendments, the facts version), so requests that need the
 * same parse at the same time wait for one flight, and a parse that answered
 * is kept, in a bounded cache, for the requests after them. Twenty field
 * loads of one model thus read it once, and in the unchanging public demo
 * only a model's first view reads it. Joining a flight or finding a kept
 * parse starts nothing: only a request that starts a parse of its own is
 * admitted first (`admit`, the limit per caller on the read routes), and is
 * told when that parse has ended, which may be after its own answer where
 * its client went away and another request still waits for it.
 *
 * A flight runs on its starter's parse budget, but it ends early (its
 * request's client gone, owner decision 39) only once every request waiting
 * for it went away. Each request gets its own copy of the answer
 * (`structuredClone`), so no request changes what another one reads. An
 * answer tied to the starter's own request (its budget spent, its deadline
 * passed) is neither kept nor shared: whoever waited for it reads the BPMN
 * itself; neither is a flight that failed (a full queue, a client gone, a
 * bug).
 */
import { currentParseBudget, withParseBudget } from './budget.ts';
import { ParseAborted } from './pool.ts';

/**
 * Lets a request start a parse of its own, or throws where it may not; what
 * it returns is called once the parse it starts has ended (the limit per
 * caller keeps the request's slot until then: owner decision 39).
 */
export type AdmitParse = () => (() => void) | undefined;

/** The bounds of the kept parses. */
export interface SharedParseLimits {
  /** Parses kept at most. */
  maxEntries: number;
  /**
   * Bytes of input the kept parses may have read in all (a parse's answer
   * takes a small multiple of its input in memory); a parse of more is not
   * kept.
   */
  maxBytes: number;
}

/**
 * The server's bounds: 64 parses of 8 MiB of BPMN in all, the newest used
 * kept (a demo's or a project's models of usual size several times over;
 * one model may have 5 MiB).
 */
export const SHARED_PARSE_LIMITS: Readonly<SharedParseLimits> = Object.freeze({
  maxEntries: 64,
  maxBytes: 8 * 1024 * 1024,
});

type Settled =
  | { readonly ok: true; readonly value: unknown; readonly shared: boolean }
  | { readonly ok: false; readonly error: unknown };

interface Flight {
  readonly key: string;
  readonly controller: AbortController;
  done: Promise<Settled>;
  /** Requests waiting for it now. */
  waiting: number;
  settled: boolean;
}

/** Counts since the start, for tests and measurements. */
export interface SharedParseStats {
  /** Parses started. */
  started: number;
  /** Requests that waited for a parse another one started. */
  joined: number;
  /** Requests that found a kept parse. */
  found: number;
  /** Parses kept now. */
  kept: number;
  /** Bytes of input of the parses kept now. */
  keptBytes: number;
}

export class SharedParses {
  readonly limits: Readonly<SharedParseLimits>;
  private readonly shares: (value: unknown) => boolean;
  private readonly flights = new Map<string, Flight>();
  private readonly kept = new Map<string, { value: unknown; bytes: number }>();
  private keptBytes = 0;
  private counts = { started: 0, joined: 0, found: 0 };

  /**
   * @param shares whether an answer is everyone's (kept, and handed to the
   *   requests waiting for it) rather than its starter's alone
   */
  constructor(
    shares: (value: unknown) => boolean,
    limits: Readonly<SharedParseLimits> = SHARED_PARSE_LIMITS,
  ) {
    this.shares = shares;
    this.limits = limits;
  }

  get stats(): SharedParseStats {
    return { ...this.counts, kept: this.kept.size, keptBytes: this.keptBytes };
  }

  /**
   * Forgets every kept parse, as a restart does: for tests whose analysis
   * double answers otherwise from now on (a new library version comes with
   * a new process).
   */
  clear(): void {
    this.kept.clear();
    this.keptBytes = 0;
  }

  /**
   * The answer of the parse `key` (of `bytes` bytes of input): kept, or of
   * the flight that reads it now, or of a flight `start` starts, after
   * `admit` let this request start one (it throws where it may not, and
   * nothing starts; what it returns is called once that flight has ended).
   * The request's client going away (its parse budget's `signal`) ends its
   * wait with {@link ParseAborted}; the flight goes on while another request
   * waits for it.
   *
   * @throws {ParseAborted} where the request's client went away
   * @throws what `admit` or the flight it started throws
   */
  async run<R>(
    key: string,
    bytes: number,
    start: () => Promise<R>,
    admit?: AdmitParse,
  ): Promise<R> {
    const signal = currentParseBudget()?.signal;
    for (;;) {
      if (signal?.aborted === true) throw new ParseAborted();
      const kept = this.kept.get(key);
      if (kept !== undefined) {
        // the newest used is kept longest
        this.kept.delete(key);
        this.kept.set(key, kept);
        this.counts.found++;
        return structuredClone(kept.value) as R;
      }
      const flight = this.flights.get(key);
      if (flight !== undefined) {
        this.counts.joined++;
        const outcome = await this.wait(flight, signal);
        if (outcome.ok && outcome.shared) return structuredClone(outcome.value) as R;
        // the starter's own trouble: read it ourselves (or wait for whoever does)
        continue;
      }
      const ended = admit?.();
      const started = this.begin(key, bytes, start);
      if (ended !== undefined) void started.done.then(ended);
      const outcome = await this.wait(started, signal);
      if (!outcome.ok) throw outcome.error;
      return structuredClone(outcome.value) as R;
    }
  }

  private begin<R>(key: string, bytes: number, start: () => Promise<R>): Flight {
    const controller = new AbortController();
    const budget = currentParseBudget()?.withSignal(controller.signal);
    const flight: Flight = {
      key,
      controller,
      done: Promise.resolve({ ok: false, error: undefined }),
      waiting: 0,
      settled: false,
    };
    this.counts.started++;
    this.flights.set(key, flight);
    flight.done = Promise.resolve()
      .then(() => (budget === undefined ? start() : withParseBudget(budget, start)))
      .then(
        (value): Settled => {
          const shared = this.shares(value);
          if (shared) this.keep(key, value, bytes);
          return { ok: true, value, shared };
        },
        (error: unknown): Settled => ({ ok: false, error }),
      )
      .finally(() => {
        flight.settled = true;
        this.forget(flight);
      });
    return flight;
  }

  /** Waits for `flight`, as one more request; its abort ends its wait, and the flight once nobody waits. */
  private wait(flight: Flight, signal: AbortSignal | undefined): Promise<Settled> {
    flight.waiting++;
    let left = false;
    const leave = () => {
      if (left) return;
      left = true;
      flight.waiting--;
      if (flight.waiting === 0 && !flight.settled) {
        // nobody waits any more: the parse ends, and the next request starts a new one
        flight.controller.abort();
        this.forget(flight);
      }
    };
    if (signal === undefined) return flight.done.finally(leave);
    if (signal.aborted) {
      leave();
      return Promise.reject(new ParseAborted());
    }
    return new Promise<Settled>((resolve, reject) => {
      const onAbort = () => {
        leave();
        reject(new ParseAborted());
      };
      signal.addEventListener('abort', onAbort, { once: true });
      void flight.done.then((settled) => {
        signal.removeEventListener('abort', onAbort);
        leave();
        resolve(settled);
      });
    });
  }

  private forget(flight: Flight): void {
    if (this.flights.get(flight.key) === flight) this.flights.delete(flight.key);
  }

  private keep(key: string, value: unknown, bytes: number): void {
    const { maxEntries, maxBytes } = this.limits;
    if (bytes > maxBytes || maxEntries < 1) return;
    const old = this.kept.get(key);
    if (old !== undefined) {
      this.kept.delete(key);
      this.keptBytes -= old.bytes;
    }
    this.kept.set(key, { value, bytes });
    this.keptBytes += bytes;
    // the least recently used go first
    for (const [k, entry] of this.kept) {
      if (this.kept.size <= maxEntries && this.keptBytes <= maxBytes) break;
      this.kept.delete(k);
      this.keptBytes -= entry.bytes;
    }
  }
}
