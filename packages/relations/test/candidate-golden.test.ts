// The candidates of the corpus landscapes, pinned by digest to those of the
// unbounded generation (29628bc, before owner decision 36): the whole-project
// candidates, each focus model's own of a basis other than `compatible` from
// the same pass, and each focus model's candidates. Only pairs both of whose
// ends the models state: those of the inferred ends (M6 §3.12) came later and
// must leave these as they were. The holdout is compared by digest only, so a
// failure shows no ref of it (AGENTS.md "Holdout hygiene").
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { FACTS_VERSION, extractFacts } from '@analyzr/bpmn-facts';
import type { Candidate, ProjectFacts } from '@analyzr/contracts';
import { describe, expect, it } from 'vitest';

import { generateCandidates, projectCandidates } from '../src/index.ts';

/** Reads `models/` only: never the holdout's expected relations, README or spec. */
async function corpusFacts(name: string): Promise<ProjectFacts> {
  const dir = fileURLToPath(new URL(`../../../eval/corpus/${name}/models`, import.meta.url));
  const files = (await readdir(dir, { recursive: true })).filter((f) => f.endsWith('.bpmn')).sort();
  const models = await Promise.all(
    files.map(async (f) => {
      const modelKey = f.slice(0, -'.bpmn'.length).split(path.sep).join('/');
      const r = await extractFacts(await readFile(path.join(dir, f)), { modelKey });
      return {
        modelKey,
        factsVersion: FACTS_VERSION,
        processes: r.processes,
        facts: r.facts,
        messageFlows: r.messageFlows,
      };
    }),
  );
  return { models };
}

function digest(facts: ProjectFacts): string {
  const inferred = new Set(
    facts.models
      .flatMap((m) => m.facts)
      .filter((f) => f.kind === 'task' || f.kind === 'subprocess')
      .map((f) => f.ref),
  );
  const stated = (list: readonly Candidate[]) =>
    list.filter((c) => !inferred.has(c.from) && !inferred.has(c.to));
  const all = stated(generateCandidates(facts));
  const byFocus = [...projectCandidates(facts).byFocus].map(([key, list]) => [key, stated(list)]);
  const own = facts.models.map((m) => [m.modelKey, stated(generateCandidates(facts, m.modelKey))]);
  return createHash('sha256')
    .update(JSON.stringify([all, byFocus, own]))
    .digest('hex');
}

const PINNED: ReadonlyArray<[name: string, sha256: string]> = [
  ['_sample', '342beadc6054ff51cd6694d52602ecf72bbd3e56f5ab742627b5a8cbbb9e5b6a'],
  ['nordwind-handel', 'b07a4e071610f2fdd88be8d0bf5fa59b5f2bc9be368f90fd2cd91f1146f8a10e'],
  ['stadtwerke-auental', 'd37c5853d5a2bbe6e354c9b0a85f91b7c5aaac95428a65c1df603d85be5675e1'],
];

describe('the corpus candidates under the scoring bounds (owner decision 36)', () => {
  it.each(PINNED)(
    '%s: byte for byte those of the unbounded generation',
    async (name, sha256) => {
      expect(digest(await corpusFacts(name))).toBe(sha256);
    },
    30_000,
  );

  it('nordwind-handel keeps its 1,806 candidates', async () => {
    expect(generateCandidates(await corpusFacts('nordwind-handel'))).toHaveLength(1806);
  }, 30_000);
});
