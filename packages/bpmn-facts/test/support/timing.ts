/**
 * Time budgets that hold on a loaded machine (docs/DEVELOPMENT.md, Tests, "Timing assertions
 * survive a loaded machine"): the gates of several agents at once put a load of 10 to 40 on 12
 * cores, and a fixed bound on the wall clock then fails a linear run while a quadratic one is
 * still far off. The stopwatch and `within` are the ones of `packages/contracts/test/linear-time.ts`.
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
