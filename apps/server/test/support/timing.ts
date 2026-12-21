/**
 * Timing pins that hold on a loaded machine (docs/DEVELOPMENT.md, Tests, "Timing assertions
 * survive a loaded machine"): the gates of several agents at once put a load of 10 to 40 on 12
 * cores, and a fixed bound on the wall clock then fails a linear run while a quadratic one is
 * still far off. `packages/contracts/test/linear-time.ts` and `packages/relations/test/support/timing.ts`
 * hold the same helpers; keep them alike.
 */
import { expect } from 'vitest';

/**
 * A stopwatch for synchronous work: on reading, the CPU time this thread spent since it started
 * (ms, `process.threadCpuUsage()`). It leaves out the waits for a core, which a loaded machine
 * adds to the wall clock, and the garbage collector's helper threads. It does not leave out the
 * time the hypervisor steals from the virtual machine: a kernel without paravirtual steal
 * accounting (the dev VM's) counts that as the thread's own, so a run's CPU time grows on a busy
 * host too, and a pin holds by its margin, not by its clock.
 */
export function stopwatch(): () => number {
  const start = process.threadCpuUsage();
  return () => {
    const used = process.threadCpuUsage(start);
    return (used.user + used.system) / 1000;
  };
}

/**
 * Expects `run` done within `budget` ms ({@link stopwatch}) and returns its result: it runs up to
 * three times while it misses the budget, and the fastest time counts (a run four budgets over is
 * final), so a run slowed by the load beside it is tried again while a regression misses the
 * budget every time. `run` starts from scratch each time.
 */
export function within<T>(budget: number, run: () => T, what?: string): T {
  let ms = Number.POSITIVE_INFINITY;
  let result: T | undefined;
  for (let i = 0; i < 3 && ms >= budget; i++) {
    const read = stopwatch();
    result = run();
    const took = read();
    ms = Math.min(ms, took);
    if (took >= 4 * budget) break;
  }
  expect(ms, what).toBeLessThan(budget);
  return result as T;
}

/** How much larger the large input of {@link expectLinearTime} is than the small one, by default. */
export const GROWTH = 8;

/**
 * Expects `run` to take linear time and returns its result on the large input: on
 * `make(growth * n)` it may take at most growth^1.5 times as long as on `make(n)` (for the
 * default growth of 8 about 23: a linear run grows by about 8, a quadratic one by about 64), and
 * at most `capMs` ({@link stopwatch}).
 *
 * After a warm-up on the small input, a round times the large input once and then the small one
 * three times, and the fastest large and the fastest small time count: a load that comes and
 * goes, or a garbage collection, slows one run and not the fastest of several. The small runs
 * come after the large one: before the first large run, a quadratic run on the small input took
 * up to five times as long as after it (the heap not yet grown, the matches not yet compacted)
 * and hid its growth. Up to three rounds run while the growth or the cap fails; a large run four
 * caps over ends them, so a regression fails after one large run.
 *
 * `n` should make the small run take a few milliseconds (below 1 ms it counts as 1 ms; the clock
 * advances by the kernel's tick, a millisecond on the dev VM). Where the regression's linear part
 * still outweighs its quadratic one at `n`, or its time per step differs between the sizes (the
 * processor's cache), a larger `growth` lets the quadratic part show: the margin on either side
 * is growth^0.5. `capMs`, about ten times what the large run takes on an idle machine, backs the
 * growth up where a busy host blurs it.
 */
export function expectLinearTime<T, R>(
  make: (n: number) => T,
  run: (input: T) => R,
  options: { n: number; capMs: number; growth?: number; what?: string },
): R {
  const growth = options.growth ?? GROWTH;
  const limit = growth ** 1.5;
  const small = make(options.n);
  const large = make(growth * options.n);
  run(small);
  let fast = Number.POSITIVE_INFINITY;
  let slow = Number.POSITIVE_INFINITY;
  let result: R | undefined;
  for (let round = 0; round < 3; round++) {
    let read = stopwatch();
    result = run(large);
    const took = read();
    slow = Math.min(slow, took);
    for (let i = 0; i < 3; i++) {
      read = stopwatch();
      run(small);
      fast = Math.min(fast, read());
    }
    if (slow < limit * Math.max(fast, 1) && slow < options.capMs) break;
    if (took >= 4 * options.capMs) break;
  }
  const what = `${options.what ?? 'the run'}: ${fast.toFixed(1)} ms, on ${growth} times the input ${slow.toFixed(1)} ms`;
  expect(slow / Math.max(fast, 1), what).toBeLessThan(limit);
  expect(slow, what).toBeLessThan(options.capMs);
  return result as R;
}
