import type { FullResult, Reporter, TestCase, TestResult } from '@playwright/test/reporter';

/** Tests that skip themselves by design where the whole suite runs, by their title. */
const EXPECTED: ReadonlySet<string> = new Set([
  'an extra chain from ANALYZR_E2E_VC_EXTRA (counts only)',
]);

/**
 * Fails a run of the whole suite (`e2e:all`) in which a test was skipped: the
 * specs skip themselves where no server answers or the landscape is missing,
 * which must not pass for a green run.
 */
export default class NoSkips implements Reporter {
  private readonly skipped: string[] = [];
  private ran = 0;

  onTestEnd(test: TestCase, result: TestResult): void {
    if (result.status !== 'skipped') this.ran += 1;
    else if (!EXPECTED.has(test.title)) {
      this.skipped.push(`${test.location.file.split('/').at(-1)}: ${test.title}`);
    }
  }

  onEnd(result: FullResult): Promise<{ status: FullResult['status'] } | undefined> {
    if (this.skipped.length === 0 && this.ran > 0) return Promise.resolve(undefined);
    console.log(`\n  ${this.ran} tests ran; skipped, though the whole suite was to run:`);
    for (const title of this.skipped) console.log(`    ${title}`);
    return Promise.resolve({ status: result.status === 'passed' ? 'failed' : result.status });
  }
}
