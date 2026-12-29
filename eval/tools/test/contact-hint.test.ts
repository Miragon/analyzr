// Calibration of the hint on contact data in agents' texts (M6 S7 step 4): the
// contracts' personal-data check, which the web and the CLI run over them, on
// every text of every recorded submission on the dev landscape nordwind-handel,
// simulated and live. The landscape and its models hold no contact data, so a
// hit is a false positive of the pattern, or an agent that made one up.
//
// Only files named exactly nordwind-handel.jsonl are opened; the test asks for
// that name in each folder, so it neither reads nor names another landscape's
// recording (holdout hygiene, AGENTS.md).
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

import { personalDataWarnings } from '@analyzr/contracts';

import { RECORDINGS_DIR, parseRecording } from '../src/recordings.ts';

const FILE = 'nordwind-handel.jsonl';

/** `<procedure>@<version>/<agent>/<llmModel>` folders with a recording on the landscape. */
async function recordingFiles(): Promise<string[]> {
  let folders = [''];
  for (let depth = 0; depth < 3; depth++) {
    const below = await Promise.all(
      folders.map(async (folder) =>
        (await readdir(path.join(RECORDINGS_DIR, folder), { withFileTypes: true }))
          .filter((e) => e.isDirectory())
          .map((e) => (folder === '' ? e.name : `${folder}/${e.name}`)),
      ),
    );
    folders = below.flat();
  }
  return folders
    .map((folder) => `${folder}/${FILE}`)
    .filter((file) => existsSync(path.join(RECORDINGS_DIR, file)))
    .sort();
}

/** Every string in a submission: rationales, questions, evidence, reasons, the summary, and refs. */
function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(strings);
  return [];
}

test('finds no contact data in the recorded agent texts on nordwind-handel', async () => {
  const files = await recordingFiles();
  const procedures = new Set(files.map((f) => f.split('@')[0]));
  assert.deepEqual([...procedures].sort(), ['analyzr-placements', 'analyzr-relations']);
  let texts = 0;
  const hits: string[] = [];
  for (const file of files) {
    const recording = parseRecording(file, await readFile(path.join(RECORDINGS_DIR, file), 'utf8'));
    for (const line of recording.lines) {
      for (const text of strings(line.submission)) {
        texts++;
        for (const w of personalDataWarnings(text)) hits.push(`${file}: ${w.kind} ${JSON.stringify(text.slice(w.start, w.end))}`);
      }
    }
  }
  assert.deepEqual(hits, []);
  // eight recordings with 4,748 texts on 2026-12-29: the check ran over what agents really wrote
  assert.ok(texts > 4000, `${texts} texts in ${files.length} recordings`);
});
