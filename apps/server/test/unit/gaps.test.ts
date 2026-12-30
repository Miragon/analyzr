/**
 * Gaps (M6 §4.6, S7), the pure checks: a submission's `gaps` item by item
 * with their reasons in order, and which stored ones are asked (the newest
 * per subject, none of a revoked token, none that ended with an answer), a
 * pool and its process being one subject. The questions they become are in `gap-questions.test.ts`.
 */
import {
  GAP_KINDS,
  MAX_GAP_TEXT_CHARS,
  type OpenQuestionAnswerId,
  type Ref,
} from '@analyzr/contracts';
import { describe, expect, it } from 'vitest';

import {
  checkGaps,
  gapSubjects,
  gapsBack,
  refuseGaps,
  reportedGaps,
} from '../../src/domain/gaps.ts';
import type { CurrentAnalysis } from '../../src/domain/ports.ts';
import {
  NO_ANSWERS,
  subjectAnswers,
  type SubjectAnswers,
} from '../../src/domain/subject-answers.ts';
import { libraryInput } from '../support/open-questions.ts';
import { N, NOTIZ, TASK_NOTIZ } from '../support/open-questions-synthetic.ts';
import { answerRows, answersAt, factsOf, type TestAnswer } from '../support/subject-answers.ts';
import { expectLinearTime } from '../support/timing.ts';

const BANK = 'archiv/notiz#Participant_Bank';
const POOL = 'archiv/notiz#Participant_Notiz';

/** The notes model: the pool of a process (`POOL`, `N`) and one without (`BANK`). */
const notes = async () =>
  (await libraryInput([{ key: 'archiv/notiz', bytes: NOTIZ }])).projectFacts;

/** Subjects each asked where they are named. */
const itself = (...refs: Ref[]): ReadonlyMap<string, Ref> => new Map(refs.map((r) => [r, r]));

describe('the checks of a gap', () => {
  const subjects = itself('a/m#E', 'a/m#P');
  const check = (...items: Parameters<typeof checkGaps>[0]) =>
    checkGaps(items, 'a/m', subjects).items.map((i) => i.result);

  it('names every reason, in the contracts’ order', () => {
    const ok = { subject: 'a/m#E', kind: 'other', text: 'Was fehlt?' };
    const one = (over: Partial<typeof ok>) => check({ ...ok, ...over })[0];
    expect(one({})).toBe('stored');
    expect(one({ kind: 'question', subject: 'kein Ref', text: '' })).toBe(
      'invalid:kind-not-allowed',
    );
    expect(one({ subject: 'kein Ref', text: '' })).toBe('invalid:malformed-ref');
    // The model key is no element.
    expect(one({ subject: 'a/m' })).toBe('invalid:malformed-ref');
    expect(one({ subject: 'b/n#E', text: '' })).toBe('invalid:outside-task-model');
    expect(one({ subject: 'a/m#Weg', text: '' })).toBe('invalid:unknown-ref');
    expect(one({ text: ' \n' })).toBe('invalid:text-required');
    expect(one({ text: 'x'.repeat(MAX_GAP_TEXT_CHARS) })).toBe('stored');
    expect(one({ text: '\u0007'.repeat(MAX_GAP_TEXT_CHARS + 1) })).toBe('invalid:text-too-long');
    expect(one({ text: 'Ein\u0007Ton' })).toBe('invalid:control-characters');
    expect(one({ text: 'Zwei\nZeilen,\tein Tabulator' })).toBe('stored');
    for (const kind of GAP_KINDS) expect(one({ kind })).toBe('stored');
  });

  it('takes one gap per subject, whatever its kind, and counts', () => {
    const items = [
      { subject: 'a/m#E', kind: 'falsch', text: 'x' },
      { subject: 'a/m#E', kind: 'other', text: 'x' },
      { subject: 'a/m#E', kind: 'missing-partner', text: 'y' },
      { subject: 'a/m#P', kind: 'other', text: 'x' },
    ];
    // An invalid item takes no subject.
    expect(checkGaps(items, 'a/m', subjects)).toEqual({
      items: [
        { index: 0, result: 'invalid:kind-not-allowed' },
        { index: 1, result: 'stored' },
        { index: 2, result: 'duplicate' },
        { index: 3, result: 'stored' },
      ],
      counts: { stored: 2, duplicate: 1, invalid: 1 },
    });
    expect(checkGaps([], 'a/m', subjects)).toEqual({
      items: [],
      counts: { stored: 0, duplicate: 0, invalid: 0 },
    });
  });

  it('knows the elements, the processes and the pools, a process’s pool as the process', async () => {
    const [model] = (await notes()).models;
    const known = gapSubjects(model);
    for (const ref of [N, TASK_NOTIZ, BANK]) expect(known.get(ref), ref).toBe(ref);
    expect(known.get(POOL)).toBe(N);
    expect(known.has('archiv/notiz#Weg')).toBe(false);
    expect(gapSubjects(undefined).size).toBe(0);

    const results = (...on: [string, string][]) =>
      checkGaps(
        on.map(([subject, kind]) => ({ subject, kind, text: 'x' })),
        'archiv/notiz',
        known,
      ).items.map((i) => i.result);
    expect(results([POOL, 'other'], [N, 'other'], [BANK, 'other'])).toEqual([
      'stored',
      'duplicate',
      'stored',
    ]);
    expect(results([N, 'other'], [POOL, 'ambiguous-name'])).toEqual(['stored', 'duplicate']);
  });

  it('refuses each gap of a placement submission', () => {
    expect(refuseGaps(2)).toEqual({
      items: [
        { index: 0, result: 'invalid:wrong-task-kind' },
        { index: 1, result: 'invalid:wrong-task-kind' },
      ],
      counts: { stored: 0, duplicate: 0, invalid: 2 },
    });
  });
});

describe('the gaps that are asked', () => {
  const submitted = (
    seq: number,
    items: { subject: string; kind: string; text: string }[],
    over: Partial<CurrentAnalysis> = {},
  ): CurrentAnalysis => ({
    modelKey: 'a/m',
    principalId: `prn_${'0'.repeat(26)}`,
    handle: `agent:${seq}`,
    revoked: false,
    seq,
    claimedSeq: seq - 1,
    shownAnswers: null,
    items,
    outcomes: checkGaps(items, 'a/m', itself('a/m#E', 'a/m#F')),
    ...over,
  });
  const E = { subject: 'a/m#E', kind: 'other', text: ' Alt. ' };
  const F = { subject: 'a/m#F', kind: 'other', text: 'Bleibt.' };

  it('are the stored items, the newest per subject: a follow-up only adds or replaces', () => {
    const newer = { subject: 'a/m#E', kind: 'missing-partner', text: 'Neu.' };
    const bad = { subject: 'a/m#F', kind: 'falsch', text: 'Ungültig.' };
    // In any order of the rows.
    expect(
      reportedGaps([submitted(9, [bad, newer]), submitted(5, [E, F])], [], NO_ANSWERS),
    ).toEqual([
      {
        modelKey: 'a/m',
        subject: 'a/m#E',
        kind: 'missing-partner',
        text: 'Neu.',
        handle: 'agent:9',
        seq: 9,
        view: { claimedSeq: 8, shownAnswers: null },
      },
      {
        modelKey: 'a/m',
        subject: 'a/m#F',
        kind: 'other',
        text: 'Bleibt.',
        handle: 'agent:5',
        seq: 5,
        view: { claimedSeq: 4, shownAnswers: null },
      },
    ]);
    expect(
      reportedGaps([submitted(5, [E]), submitted(9, [])], [], NO_ANSWERS).map((g) => g.text),
    ).toEqual(['Alt.']);
  });

  it('are one at a process and its pool, the newer of both, whichever it names', async () => {
    const { models } = await notes();
    const at = (seq: number, subject: string, kind: string, text: string) => {
      const items = [{ subject, kind, text }];
      const outcomes = checkGaps(items, 'archiv/notiz', gapSubjects(models[0]));
      return submitted(seq, items, { modelKey: 'archiv/notiz', outcomes });
    };
    for (const kind of ['other', 'ambiguous-name']) {
      for (const [older, newer] of [
        [POOL, N],
        [N, POOL],
      ] as const) {
        const gaps = reportedGaps(
          [at(9, newer, kind, 'Neu.'), at(5, older, 'other', 'Alt.')],
          models,
          NO_ANSWERS,
        );
        expect(gaps.map((g) => [g.subject, g.kind, g.text])).toEqual([[N, kind, 'Neu.']]);
      }
    }
    // A pool without a process is a subject of its own.
    expect(
      reportedGaps(
        [at(5, BANK, 'other', 'Bank.'), at(9, POOL, 'other', 'Ablage.')],
        models,
        NO_ANSWERS,
      ).map((g) => g.subject),
    ).toEqual([BANK, N]);
  });

  it('leave out a revoked token’s, whose older counterpart is asked again', () => {
    const revoked = submitted(9, [{ ...E, text: 'Zurückgezogen.' }, F], { revoked: true });
    expect(
      reportedGaps([submitted(5, [E]), revoked], [], NO_ANSWERS).map((g) => [g.subject, g.text]),
    ).toEqual([['a/m#E', 'Alt.']]);
  });

  describe('and what people said about their subjects', () => {
    const E = 'a/m#E';
    const say = (over: Partial<TestAnswer> = {}) => answersAt({ id: 'oqa_1', ref: E, ...over });
    const reported = submitted(5, [{ subject: E, kind: 'missing-partner', text: 'Wer?' }]);
    const shown = { shownAnswers: ['oqa_1' as OpenQuestionAnswerId] };
    const asked = (answers: SubjectAnswers, ...later: CurrentAnalysis[]) =>
      reportedGaps([...later, reported], [], answers).map((g) => g.seq);

    it('end once a later claim showed an answer the gap’s own claim did not, and nobody names it', () => {
      const silent = submitted(9, [], shown);
      expect(asked(say(), silent)).toEqual([]);
      // Without gaps in its submission at all, too.
      expect(asked(say(), { ...silent, items: null, outcomes: null })).toEqual([]);
      // Nothing shown, or something about another element.
      expect(asked(say(), submitted(9, []))).toEqual([5]);
      expect(asked(say({ ref: 'a/m#F' }), silent)).toEqual([5]);
    });

    it('stay when the later agent names it again, or its token was revoked', () => {
      const again = submitted(9, [{ subject: E, kind: 'other', text: 'Fehlt noch.' }], shown);
      expect(asked(say(), again)).toEqual([9]);
      expect(asked(say(), submitted(9, [], { ...shown, revoked: true }))).toEqual([5]);
    });

    it('stay when the gap’s own claim had shown the answer: that agent knew it', () => {
      const knew = { ...reported, ...shown };
      expect(reportedGaps([submitted(9, [], shown), knew], [], say()).map((g) => g.seq)).toEqual([
        5,
      ]);
    });

    it('come back once the mark that ended them is taken back', () => {
      const silent = submitted(9, [], shown);
      expect(asked(say({ outside: {} }), silent)).toEqual([]);
      expect(asked(say({ outside: { withdrawn: 12 } }), silent)).toEqual([5]);
      const before = reportedGaps([reported, silent], [], say({ outside: {} }));
      const after = reportedGaps([reported, silent], [], say({ outside: { withdrawn: 12 } }));
      expect(gapsBack(before, after)).toEqual(after);
      expect(gapsBack(after, after)).toEqual([]);
    });

    it('end by their own model’s analyses only: a partner’s says nothing about them', () => {
      expect(asked(say(), submitted(9, [], { ...shown, modelKey: 'b/m' }))).toEqual([5]);
    });

    it('keep their order whichever of them end, those that come back last', () => {
      const [F, G] = ['a/m#F', 'a/m#G'];
      const answers = answersAt({ id: 'oqa_1', ref: E }, { id: 'oqa_2', ref: G });
      const at = (seq: number, refs: string[], over: Partial<CurrentAnalysis> = {}) => {
        const items = refs.map((subject) => ({ subject, kind: 'other', text: 'Was fehlt?' }));
        const outcomes = checkGaps(items, 'a/m', itself(...([E, F, G] as Ref[])));
        return submitted(seq, items, { outcomes, ...over });
      };
      const partner = { ...submitted(6, []), modelKey: 'b/m' };
      const order = (...later: CurrentAnalysis[]) =>
        reportedGaps([at(5, [E, F, G]), partner, ...later], [], answers).map((g) => g.subject);
      expect(order()).toEqual([E, F, G]);
      expect(order(at(9, [F], shown))).toEqual([F, G]);
      expect(order(at(9, [E], shown))).toEqual([F, G, E]);
      expect(order(at(8, [], shown), at(9, [G, E]))).toEqual([F, G, E]);
    });

    // Compared with every answer, for each later analysis again, they took seconds under the
    // project's lock: 2,400 gaps and as many answers in 240 models of four analyses took 7 s.
    it('are read in linear time over the models, their answers and their analyses', () => {
      const landscape = (n: number) => {
        const models = Array.from({ length: n / 10 }, (_, m) => {
          const modelKey = `ordner/modell-${m}`;
          const refs = Array.from({ length: 10 }, (_, e) => `${modelKey}#E${e}` as Ref);
          return { modelKey, refs, ids: refs.map((_, e) => `oqa_${m}_${e}`) };
        });
        const analyses = models.flatMap(({ modelKey, refs, ids }, m) => {
          const items = refs.map((subject) => ({ subject, kind: 'other', text: 'Was fehlt?' }));
          const outcomes = checkGaps(items, modelKey, itself(...refs));
          // The last agent of every second model read the answers.
          const read = { modelKey, shownAnswers: m % 2 === 0 ? ids : [] };
          return [
            submitted(m, items, { modelKey, outcomes }),
            submitted(n + m, [], { modelKey }),
            submitted(2 * n + m, [], { modelKey }),
            submitted(3 * n + m, [], read),
          ];
        });
        const given = models.flatMap(({ refs, ids }) =>
          refs.map((ref, e) => ({ id: ids[e] ?? '', ref })),
        );
        return { analyses, facts: factsOf(given.map((a) => a.ref)), rows: answerRows(given) };
      };
      const open = expectLinearTime(
        landscape,
        ({ analyses, facts, rows }) => {
          const answers = subjectAnswers(facts, rows, []);
          return reportedGaps(analyses, facts.models, answers).filter((g) =>
            answers.unseenAtGap(g.view, g.subject),
          );
        },
        { n: 300, capMs: 500, what: 'the gaps beside the answers' },
      );
      expect(open).toHaveLength(1200);
    }, 30_000);
  });
});
