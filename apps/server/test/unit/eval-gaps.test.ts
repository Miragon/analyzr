/**
 * The gap scorer of eval/tools (M6 §4.7) knows two of the server's rules by
 * heart, since eval/tools must not depend on the server: which subject a gap
 * stands for (`gapSubjects`) and which gap repeats a question code asks
 * (`askedAlready` in the open-questions read model). Both are compared here
 * for every subject of nordwind-handel and nordwind-gaps in every kind.
 */
import path from 'node:path';

import { GAP_KINDS, parseRef } from '@analyzr/contracts';
import { askedByCode, gapSubjectsOf } from '@analyzr/eval-tools';
import { describe, expect, it } from 'vitest';

import { gapSubjects } from '../../src/domain/gaps.ts';
import { buildOpenQuestions } from '../../src/domain/open-questions/read-model.ts';
import { CORPUS_DIR, corpusFiles } from '../support/corpus.ts';
import { libraryInput } from '../support/open-questions.ts';

const GAPS_DIR = path.join(CORPUS_DIR, '../gaps');

describe.each([
  ['nordwind-handel', CORPUS_DIR],
  ['nordwind-gaps', GAPS_DIR],
])('the gap scorer on %s', (landscape, root) => {
  it('gives every ref the subject the server gives it', async () => {
    const { projectFacts } = await libraryInput(await corpusFiles(landscape, root));
    const ours = gapSubjectsOf(projectFacts);
    const servers = new Map(projectFacts.models.flatMap((m) => [...gapSubjects(m)]));
    expect(ours).toEqual(servers);
    expect(ours.size).toBeGreaterThan(200);
  });

  it.each(GAP_KINDS)('tells a %s gap that repeats a question as the server does', async (kind) => {
    const input = await libraryInput(await corpusFiles(landscape, root));
    const subjects = [...new Set(gapSubjectsOf(input.projectFacts).values())];
    const { items } = buildOpenQuestions({
      ...input,
      // A message or trigger found at a subject ends the gaps there; what code asks does not hang on it.
      relations: input.relations.filter((r) => r.type === 'call' && r.status === 'proposed'),
      gaps: subjects.map((subject, i) => ({
        modelKey: parseRef(subject).modelKey,
        subject,
        kind,
        text: `<${i}>`,
        handle: 'agent:test',
        seq: 1000 + i,
        view: { claimedSeq: 0, shownAnswers: null },
      })),
    });
    // The item that asks it already takes over the gap's words.
    const asking = items
      .filter((q) => q.kind !== 'missing-info')
      .map((q) => q.detail ?? '')
      .join('\n');
    const repeats = askedByCode({ ...input, facts: input.projectFacts });
    expect(subjects.filter((s) => repeats(kind, s))).toEqual(
      subjects.filter((_, i) => asking.includes(`<${i}>`)),
    );
  });
});
