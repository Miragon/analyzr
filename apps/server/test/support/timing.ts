/**
 * Time budgets that hold on a loaded machine (docs/DEVELOPMENT.md, Tests, "Timing assertions"):
 * the gates of several agents at once put a load of 10 to 40 on 12 cores, and the wall clock then
 * counts mostly the waits for a core. The stopwatch is the one of `tools/integrate/test/support.ts`.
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

/**
 * Expects `run` done within `budget` ms ({@link stopwatch}) and returns its result: it runs up to
 * three times while it misses the budget, and the fastest time counts (a run four budgets over is
 * final), so a run slowed by the load beside it is tried again while a regression misses the
 * budget every time. `run` starts from scratch each time; the budget leaves ten times the idle
 * time as headroom.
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
