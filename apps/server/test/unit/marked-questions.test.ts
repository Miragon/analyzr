/**
 * What an outside mark („Liegt außerhalb der Landschaft“) does to the other
 * questions once agents judge with it (M6 S7, the release): no second question
 * for a partner it names, and a card of its own for as long as it has an
 * effect, so „Rückgängig“ has somewhere to stand.
 */
import type { OpenQuestion, OpenQuestionKind, Ref } from '@analyzr/contracts';
import { describe, expect, it } from 'vitest';

import type { ReportedGap } from '../../src/domain/gaps.ts';
import type { OpenQuestionInput } from '../../src/domain/open-questions/model.ts';
import { buildOpenQuestions, openQuestions } from '../../src/domain/open-questions/read-model.ts';
import type { StoredOpenQuestionAnswer } from '../../src/domain/ports.ts';
import { subjectVersion } from '../../src/domain/subject-answers.ts';
import { AT, PROJECT, relationId } from '../support/open-questions.ts';
import {
  A,
  HUMAN,
  N,
  R,
  START_RECHNUNG,
  STORNO,
  TASK_NOTIZ,
  noLink,
  synthetic,
} from '../support/open-questions-synthetic.ts';

const BANK = 'archiv/notiz#Participant_Bank' as Ref;

const gap = (subject: Ref, kind: ReportedGap['kind'], seq = 300): ReportedGap => ({
  modelKey: subject.split('#')[0] ?? '',
  subject,
  kind,
  text: 'Das fehlt.',
  handle: 'agent:claude',
  seq,
  view: { claimedSeq: seq - 1, shownAnswers: null },
});

const at = (items: readonly OpenQuestion[], subject: Ref) =>
  items.filter((q) => q.subject.id === subject);
const kindsAt = (input: OpenQuestionInput, subject: Ref) =>
  at(openQuestions(input), subject).map((q) => `${q.kind} ${q.state}`);

/** The input with a live mark on the open question of this kind, as the action stores it. */
function marked(
  input: OpenQuestionInput,
  kind: OpenQuestionKind,
  subject: Ref,
  over: Partial<StoredOpenQuestionAnswer> = {},
): OpenQuestionInput & { mark: StoredOpenQuestionAnswer } {
  const { index, items } = buildOpenQuestions(input);
  const question = at(items, subject).find((q) => q.kind === kind);
  if (!question) throw new Error(`no ${kind} at ${subject}`);
  const mark: StoredOpenQuestionAnswer = {
    id: `oqa_${String(input.answers.length + 1).padStart(26, '0')}`,
    projectId: PROJECT,
    questionId: question.id,
    questionKind: kind,
    questionText: question.text,
    subjectType: question.subject.type,
    subjectId: subject,
    subjectVersion: subjectVersion(index, question.subject),
    kind: 'outside-landscape',
    text: null,
    answerText: null,
    noteAssertionId: null,
    sourceKind: 'human',
    principalId: HUMAN,
    seq: 500 + input.answers.length,
    handle: 'owner',
    createdAt: AT,
    withdrawal: null,
    ...over,
  };
  return { ...input, answers: [...input.answers, mark], mark };
}

const withdrawn = { principalId: HUMAN, handle: 'owner', seq: 600, createdAt: AT };

describe('a partner an outside mark names', () => {
  it('is not asked for again at the same element, whatever question carries the mark', async () => {
    const base = { ...(await synthetic()), noLinks: [] };
    const coded = [noLink(9, STORNO, START_RECHNUNG, 'collaboration: Geht an den Zoll.')];
    // The finding has the mark; the agent judged with it and says „extern“ again.
    const input = marked(base, 'message-partner-missing', STORNO);
    expect(kindsAt({ ...input, noLinks: coded }, STORNO)).toEqual([
      'message-partner-missing answered',
    ]);
    for (const kind of ['missing-partner', 'external-party-unclear'] as const) {
      expect(kindsAt({ ...input, gaps: [gap(STORNO, kind)] }, STORNO), kind).toEqual([
        'message-partner-missing answered',
      ]);
    }
    // The other way round: a gap has it, the finding goes.
    const onGap = marked(
      { ...base, findings: [], gaps: [gap(STORNO, 'missing-partner')] },
      'missing-info',
      STORNO,
    );
    expect(kindsAt({ ...onGap, findings: base.findings, noLinks: coded }, STORNO)).toEqual([
      'missing-info answered',
    ]);
    // Taken back, the element is asked about again.
    const back = { ...onGap, answers: [{ ...onGap.mark, withdrawal: withdrawn }] };
    expect(kindsAt({ ...back, findings: base.findings }, STORNO)).toEqual([
      'message-partner-missing open',
    ]);
  });

  it('covers the elements a marked pool talks to, whose own card keeps the agents’ words', async () => {
    const base = { ...(await synthetic()), noLinks: [] };
    const pool = marked(base, 'black-box-partner', BANK);
    expect(
      kindsAt({ ...pool, gaps: [gap(TASK_NOTIZ, 'external-party-unclear')] }, TASK_NOTIZ),
    ).toEqual([]);
    const items = openQuestions({
      ...pool,
      noLinks: [noLink(9, TASK_NOTIZ, A, 'collaboration: Geht an die Bank.')],
    });
    expect(at(items, TASK_NOTIZ)).toEqual([]);
    const [card] = at(items, BANK);
    expect(card?.state).toBe('answered');
    expect(card?.detail).toContain('Laut Agent: collaboration: Geht an die Bank.');
  });

  it('leaves everything else at the element asked, on a card of its own', async () => {
    const base = { ...(await synthetic()), noLinks: [] };
    const input = marked(base, 'message-partner-missing', STORNO);
    // Without the mark the name joins the finding, which offers to enter it.
    const noted = { ...input, answers: [], gaps: [gap(STORNO, 'ambiguous-name')] };
    expect(kindsAt(noted, STORNO)).toEqual(['message-partner-missing open']);
    const other = marked(
      { ...base, findings: [], gaps: [gap(STORNO, 'missing-partner')] },
      'missing-info',
      STORNO,
    );
    const now = { ...other, findings: base.findings, gaps: [gap(STORNO, 'ambiguous-name', 400)] };
    expect(kindsAt(now, STORNO).sort()).toEqual(['missing-info answered', 'missing-info open']);
  });
});

describe('the card of a mark', () => {
  it('stays when its question is not raised any more, until the mark is withdrawn', async () => {
    const base = { ...(await synthetic()), noLinks: [], findings: [] };
    const input = marked(
      { ...base, gaps: [gap(STORNO, 'missing-partner')] },
      'missing-info',
      STORNO,
    );
    // The agent saw the mark and did not repeat its gap.
    const ended = { ...input, gaps: [] };
    const { items, places } = buildOpenQuestions(ended);
    const [card, ...more] = at(items, STORNO);
    expect(more).toEqual([]);
    expect(card).toMatchObject({
      id: input.mark.questionId,
      kind: 'missing-info',
      state: 'answered',
      text: input.mark.questionText,
      detail: null,
      modelKeys: ['vertrieb/auftrag'],
      refs: [STORNO],
      raisedBy: { sourceKind: 'human', handle: 'owner', seq: input.mark.seq },
      answers: [{ id: input.mark.id }],
    });
    // A note finds it, too.
    expect(places.get(input.mark.questionId)?.question.id).toBe(card?.id);
    const back = { ...ended, answers: [{ ...input.mark, withdrawal: withdrawn }] };
    expect(kindsAt(back, STORNO)).toEqual([]);
  });

  it('is there while a proposal hides the question, not once a person linked the partner', async () => {
    const base = { ...(await synthetic()), noLinks: [], findings: [] };
    const input = marked(
      { ...base, gaps: [gap(STORNO, 'missing-partner')] },
      'missing-info',
      STORNO,
    );
    const [relation] = input.relations;
    if (!relation) throw new Error('no relation');
    const linked = (status: 'proposed' | 'accepted') => ({
      ...input,
      relations: [
        ...input.relations,
        {
          ...relation,
          id: relationId(95),
          type: 'message' as const,
          fromRef: STORNO,
          toRef: START_RECHNUNG,
          status,
        },
      ],
    });
    expect(kindsAt(linked('proposed'), STORNO)).toEqual(['missing-info answered']);
    expect(kindsAt(linked('accepted'), STORNO)).toEqual([]);
  });

  it('goes with an element that changed, and never was one before agents saw answers', async () => {
    const base = { ...(await synthetic()), noLinks: [], findings: [] };
    const input = marked(
      { ...base, gaps: [gap(STORNO, 'missing-partner')] },
      'missing-info',
      STORNO,
    );
    for (const over of [{ subjectVersion: 'f'.repeat(64) }, { questionKind: null }]) {
      const row = { ...input.mark, ...over };
      expect(kindsAt({ ...input, gaps: [], answers: [row] }, STORNO)).toEqual([]);
    }
  });

  it('is none for a mark that does nothing now: the process has its step, or its documentation', async () => {
    const input = await synthetic();
    if (!input.chain) throw new Error('no chain');
    const { unsure } = input.chain;
    const chain = { ...input.chain, placements: [], histories: new Map(), unsure: [] };
    const step = marked({ ...input, chain }, 'process-without-step', R);
    // The agent is unsure about the process: one question about it, and the mark's card.
    const onStep = (on: OpenQuestionInput) =>
      kindsAt(on, R).filter((k) => /^(placement|process-without-step)/.test(k));
    expect(onStep({ ...step, chain: { ...chain, unsure } }).sort()).toEqual([
      'placement-unsure open',
      'process-without-step answered',
    ]);
    const placed = { ...chain, findings: [], open: chain.open.filter((p) => p !== R) };
    expect(onStep({ ...step, chain: placed })).toEqual([]);

    const documented = marked(input, 'undocumented-process', N);
    const facts = input.projectFacts.models.map((m) => ({
      ...m,
      facts: m.facts.map((f) =>
        f.kind === 'process' && f.ref === N
          ? { ...f, attrs: { ...f.attrs, documentation: 'Legt Notizen ab.' } }
          : f,
      ),
    }));
    const now = openQuestions({ ...documented, projectFacts: { models: facts } });
    expect(at(now, N).some((q) => q.kind === 'undocumented-process')).toBe(false);
    // Signals off, as while the question is not computed: it keeps its card.
    const quiet = buildOpenQuestions(documented, { signals: [] }).items;
    expect(at(quiet, N).find((q) => q.kind === 'undocumented-process')?.state).toBe('answered');
  });
});
