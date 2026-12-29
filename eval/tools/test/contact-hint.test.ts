// Calibration of the hint on contact data in agents' texts (M6 S7 step 4): the
// contracts' personal-data check, which the web and the CLI run over them, on
// every string of every recorded submission on the dev landscape
// nordwind-handel, simulated and live. The landscape and its models hold no
// contact data, so a hit is a false positive of the pattern, or an agent that
// made one up. Most strings are refs, step ids and types; the basis is the
// agents' own words and their evidence, counted apart below.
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

/** The fields in an agent's own words; `evidence` holds quotes and refs. */
const WORDS = ['rationale', 'question', 'reason', 'summary'];

/** Every string in a submission with its field's name, so a later field is checked, too. */
function strings(value: unknown, field = ''): { field: string; text: string }[] {
  if (typeof value === 'string') return [{ field, text: value }];
  if (Array.isArray(value)) return value.flatMap((v) => strings(v, field));
  if (typeof value === 'object' && value !== null) return Object.entries(value).flatMap(([k, v]) => strings(v, k));
  return [];
}

test('finds no contact data in the recorded agent texts on nordwind-handel', async () => {
  const files = await recordingFiles();
  const procedures = new Set(files.map((f) => f.split('@')[0]));
  assert.deepEqual([...procedures].sort(), ['analyzr-placements', 'analyzr-relations']);
  const counts = new Map<string, number>();
  const hits: string[] = [];
  for (const file of files) {
    const recording = parseRecording(file, await readFile(path.join(RECORDINGS_DIR, file), 'utf8'));
    for (const line of recording.lines) {
      for (const { field, text } of strings(line.submission)) {
        counts.set(field, (counts.get(field) ?? 0) + 1);
        for (const w of personalDataWarnings(text)) hits.push(`${file}: ${w.kind} ${JSON.stringify(text.slice(w.start, w.end))}`);
      }
    }
  }
  assert.deepEqual(hits, []);
  // The basis on 2026-12-29, eight recordings: 1,195 texts in the agents' words (290 rationales, 51
  // questions, 726 reasons, 128 summaries) and 636 evidence entries. The other 2,917 of the 4,748
  // strings are refs, step ids and types.
  const basis = `${files.length} recordings: ${JSON.stringify(Object.fromEntries(counts))}`;
  for (const field of [...WORDS, 'evidence']) assert.ok(counts.get(field), `no ${field} in ${basis}`);
  assert.ok(WORDS.reduce((n, field) => n + counts.get(field)!, 0) >= 1000, basis);
  assert.ok(counts.get('evidence')! >= 500, basis);
});
