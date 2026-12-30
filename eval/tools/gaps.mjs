#!/usr/bin/env node
// Generates the gap landscapes of eval/gaps (M6 §4.7) from their base in
// eval/corpus and their expected-gaps.yaml: models/, landscape.yaml and
// expected.yaml.
//
//   node gaps.mjs [<landscape-dir>...] [--check]
//
// Without a directory: every one. The generator owns every file but
// expected-gaps.yaml and README.md and removes what it does not make.
// --check writes nothing and exits 1 when a file is missing, out of date or
// not generated.
import path from 'node:path';

import { generateGapLandscape } from './lib/gaps.mjs';
import { GAPS_DIR } from './src/corpus.ts';
import { listGapDirs } from './src/gap-truth.ts';

const args = process.argv.slice(2);
const check = args.includes('--check');
const unknown = args.filter((a) => a.startsWith('--') && a !== '--check');
if (unknown.length > 0) {
  console.error(`unknown option ${unknown.join(', ')}\nusage: node gaps.mjs [<landscape-dir>...] [--check]`);
  process.exit(2);
}
const targets = args.filter((a) => !a.startsWith('--')).map((a) => path.resolve(a));

let failed = false;
for (const dir of targets.length > 0 ? targets : await listGapDirs(GAPS_DIR)) {
  try {
    const { name, files, counts, problems } = await generateGapLandscape(dir, { check });
    const summary = check
      ? `${counts.unchanged} in sync`
      : `${counts.written} written, ${counts.unchanged} unchanged, ${counts.removed} removed`;
    console.log(`${name}: ${files} generated file(s); ${summary}${problems.length ? `; ${problems.length} problem(s)` : ''}`);
    for (const p of problems) console.log(`  ${p}`);
    if (problems.length) failed = true;
  } catch (err) {
    console.log(`${path.basename(dir)}: ${err instanceof Error ? err.message : String(err)}`);
    failed = true;
  }
}
process.exit(failed ? 1 : 0);
