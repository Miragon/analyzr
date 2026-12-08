/**
 * Linear-time pins that hold on a loaded machine (docs/DEVELOPMENT.md, Tests, "Timing
 * assertions"): the gates of several agents at once put a load of 10 to 40 on 12 cores, and a
 * fixed bound in milliseconds then fails a linear run while a quadratic one is still far off.
 * The stopwatch is the one of `tools/integrate/test/support.ts`.
 */
import { expect } from 'vitest';

/**
 * A stopwatch for work in this process: on reading, the smaller of the wall time and the CPU time
 * the process spent since it started (ms). On a loaded machine a run waits for a core, which the
 * wall time counts and the CPU time does not; helper threads (garbage collection) count in the
 * CPU time and not in the wall time.
 */
export function stopwatch(): () => number {
  const wall = performance.now();
  const cpu = process.cpuUsage();
  return () => {
    const used = process.cpuUsage(cpu);
    return Math.min(performance.now() - wall, (used.user + used.system) / 1000);
  };
}

/** How much larger the large input of {@link expectLinearTime} is than the small one. */
export const GROWTH = 8;

/** The most the time may grow by: GROWTH^1.5, about 23 (a linear run grows by about 8, a quadratic one by about 64). */
const LIMIT = GROWTH ** 1.5;

/**
 * Expects `run` to take linear time and returns its result on the large input: on
 * `make(GROWTH * n)` it may take at most GROWTH^1.5 (about 23) times as long as on `make(n)`.
 * After a warm-up both inputs run in turn, up to three times while the growth is over the limit,
 * and the fastest time of each counts ({@link stopwatch}): a loaded machine slows both alike, and
 * a run that waits for a core counts only its CPU time. `n` should make the small run take a few
 * milliseconds (below 1 ms it counts as 1 ms, the clocks' resolution), and be large enough that
 * the regression is quadratic there already.
 *
 * `capMs`, if given, also bounds the fastest large run: far above what a linear run takes on a
 * loaded machine and far below the regression, it fails the regression where an overloaded
 * machine (steal time, every core busy) slows the small run more than the large one and hides
 * the growth.
 */
export function expectLinearTime<T, R>(
  make: (n: number) => T,
  run: (input: T) => R,
  options: { n: number; what?: string; capMs?: number },
): R {
  const small = make(options.n);
  const large = make(GROWTH * options.n);
  run(small);
  let fast = Number.POSITIVE_INFINITY;
  let slow = Number.POSITIVE_INFINITY;
  let result: R | undefined;
  for (let i = 0; i < 3 && !(slow < LIMIT * Math.max(fast, 1)); i++) {
    let read = stopwatch();
    run(small);
    fast = Math.min(fast, read());
    read = stopwatch();
    result = run(large);
    slow = Math.min(slow, read());
  }
  const what = `${options.what ?? 'the run'}: ${fast.toFixed(1)} ms, on ${GROWTH} times the input ${slow.toFixed(1)} ms`;
  expect(slow / Math.max(fast, 1), what).toBeLessThan(LIMIT);
  if (options.capMs !== undefined) expect(slow, what).toBeLessThan(options.capMs);
  return result as R;
}
