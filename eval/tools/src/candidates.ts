// eval:candidates (CONCEPT §7, M1 item 5): the LLM-free gate over eval/corpus.
//
//   pnpm eval:candidates            (from the repository root)
//   node src/candidates.ts [--out <dir>] [--no-write] [landscape ...]
//
// For every scored landscape: extract the facts (@analyzr/bpmn-facts), run the
// rule tier, the candidate generation and baseline-label/1 (@analyzr/relations),
// score them against expected.yaml and write eval/reports/candidates.{md,json}.
// Gates per landscape: rule-tier precision 1.0, no must_not_link accepted,
// ≥ 98 % of must_link pairs among rules ∪ candidates, deterministic findings
// equal expected_findings (dangling-throw/unmatched-catch: all expected found,
// extras explained by a semantic link). Exit codes: 0 pass, 1 a gate failed.
// The gates and the exit code are decided on the full scores; the report and
// the console show a holdout landscape as its headline view only (holdout.ts).
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { CORPUS_DIR, listScoredLandscapes } from './corpus.ts';
import { CANDIDATES_HEADLINES, gateConsoleLines, isHoldout } from './holdout.ts';
import { runLandscape } from './landscape.ts';
import { renderMarkdown, reportView, type EvalReport, type EvalReportView } from './report.ts';
import { formatRatio, scoreLandscape } from './score.ts';

/** `eval/reports`. */
export const REPORTS_DIR = fileURLToPath(new URL('../../reports', import.meta.url));

/** Scores the given landscapes (default: every scored landscape of the corpus): the full scores. */
export async function evaluate(names?: readonly string[], corpusDir: string = CORPUS_DIR): Promise<EvalReport> {
  const landscapes = names && names.length > 0 ? [...names] : await listScoredLandscapes(corpusDir);
  const scores = [];
  for (const name of landscapes) {
    scores.push(scoreLandscape(await runLandscape(path.join(corpusDir, name))));
  }
  return { pass: scores.every((s) => s.pass), landscapes: scores };
}

/** The console lines of one landscape: a holdout landscape's gate status and headline ranges only. */
export function consoleLines(s: EvalReportView['landscapes'][number]): string[] {
  if (isHoldout(s)) return gateConsoleLines(s, CANDIDATES_HEADLINES);
  return [
    `${s.name} (${s.split}): ${s.pass ? 'pass' : 'FAIL'}`,
    ...s.gates.map((g) => `  ${g.pass ? 'ok  ' : 'FAIL'} ${g.title}: ${g.value} (target ${g.target})`),
    `       baseline-label/1: must_link recall ${formatRatio(s.systems.baseline.recall)}, ` +
      `precision ${formatRatio(s.systems.baseline.precision)}, ` +
      `${s.systems.baseline.mustNotLink} must_not_link hits`,
  ];
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    options: {
      out: { type: 'string', default: REPORTS_DIR },
      'no-write': { type: 'boolean', default: false },
    },
    allowPositionals: true,
  });
  const report = await evaluate(positionals);
  const view = reportView(report);
  for (const s of view.landscapes) console.log(consoleLines(s).join('\n'));
  if (!values['no-write']) {
    // Relative to where pnpm was started (INIT_CWD, the repository root), like eval:live and eval:replay.
    const cwd = process.env['INIT_CWD'] ?? process.cwd();
    const out = path.resolve(cwd, values.out);
    await mkdir(out, { recursive: true });
    await writeFile(path.join(out, 'candidates.md'), renderMarkdown(report));
    await writeFile(path.join(out, 'candidates.json'), `${JSON.stringify(view, null, 2)}\n`);
    console.log(`report: ${path.relative(cwd, path.join(out, 'candidates.md'))}`);
  }
  console.log(`eval:candidates: ${report.pass ? 'pass' : 'FAIL'}`);
  return report.pass ? 0 : 1;
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
