/**
 * What agents found missing in the models as questions (M6 §4.6, S7): the
 * texts and ids of the reported gaps and of the no-links coded
 * `missing-info`, the items they join, what ends them and the actions they
 * offer. The synthetic landscape of the open-questions tests plus an inquiry
 * process with an unnamed start, a message start nobody sends to, a nameless
 * message and a call to a duplicated process id.
 */
import { GAP_KINDS, OpenQuestion, type GapKind, type Ref } from '@analyzr/contracts';
import { describe, expect, it } from 'vitest';

import type { ReportedGap } from '../../src/domain/gaps.ts';
import { linkPlan, linkSteps } from '../../src/domain/open-questions/actions.ts';
import { checkSheet } from '../../src/domain/open-questions/answers.ts';
import { detailText } from '../../src/domain/open-questions/export.ts';
import { gapQuestions } from '../../src/domain/open-questions/gap-questions.ts';
import { openQuestionId, type OpenQuestionInput } from '../../src/domain/open-questions/model.ts';
import { buildOpenQuestions, openQuestions } from '../../src/domain/open-questions/read-model.ts';
import type { RelationRecord, StoredOpenQuestionAnswer } from '../../src/domain/ports.ts';
import { subjectVersion } from '../../src/domain/subject-answers.ts';
import { AT, PROJECT, assertion, relationId } from '../support/open-questions.ts';
import {
  A,
  C7,
  CALL,
  DEFS,
  HUMAN,
  N,
  R,
  START_RECHNUNG,
  STORNO,
  TASK_NOTIZ,
  noLink,
  synthetic,
} from '../support/open-questions-synthetic.ts';

const ANFRAGE = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions ${DEFS} ${C7}>
  <bpmn:message id="Msg_Anfrage" name="AnfrageGestellt"/>
  <bpmn:message id="Msg_RA" name="RechnungAngefordert"/>
  <bpmn:message id="Msg_Ausdruck" name="=bescheid"/>
  <bpmn:process id="P_Anfrage" name="Anfragebearbeitung" isExecutable="true">
    <bpmn:documentation>Bearbeitet Anfragen.</bpmn:documentation>
    <bpmn:startEvent id="Start_Anfrage" name="Anfrage eingegangen">
      <bpmn:messageEventDefinition id="MED_Anfrage" messageRef="Msg_Anfrage"/>
    </bpmn:startEvent>
    <bpmn:startEvent id="Start_Leer"/>
    <bpmn:userTask id="Task_Pruefen" name="Anfrage prüfen"/>
    <bpmn:callActivity id="Call_Freigabe" name="Freigabe einholen" calledElement="P_Freigabe"/>
    <bpmn:sendTask id="Task_Rechnung" name="Rechnung veranlassen" messageRef="Msg_RA"/>
    <bpmn:sendTask id="Task_Info" name="Info senden"/>
    <bpmn:sendTask id="Task_Ausdruck" name="Bescheid senden" messageRef="Msg_Ausdruck"/>
    <bpmn:dataStoreReference id="Store_Akten" name="Akten"/>
    <bpmn:endEvent id="End_Anfrage" name="Anfrage erledigt"/>
  </bpmn:process>
</bpmn:definitions>`;

const FREIGABE = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions ${DEFS} ${C7}>
  <bpmn:process id="P_Freigabe" name="Freigabe" isExecutable="true">
    <bpmn:documentation>Gibt frei.</bpmn:documentation>
    <bpmn:startEvent id="Start_Freigabe" name="Freigabe angefordert"/>
    <bpmn:endEvent id="End_Freigabe" name="Freigegeben"/>
  </bpmn:process>
</bpmn:definitions>`;

const EXTRA = [
  { key: 'service/anfrage', bytes: ANFRAGE },
  { key: 'einkauf/freigabe', bytes: FREIGABE },
  { key: 'einkauf/archiv/freigabe-alt', bytes: FREIGABE },
];

const P = 'service/anfrage#P_Anfrage' as Ref;
const START = 'service/anfrage#Start_Anfrage' as Ref;
const START_LEER = 'service/anfrage#Start_Leer' as Ref;
const TASK = 'service/anfrage#Task_Pruefen' as Ref;
const SEND = 'service/anfrage#Task_Rechnung' as Ref;
const CALL_FREIGABE = 'service/anfrage#Call_Freigabe' as Ref;
const NAMELESS = 'service/anfrage#Task_Info' as Ref;
const EXPRESSION = 'service/anfrage#Task_Ausdruck' as Ref;
const STORE = 'service/anfrage#Store_Akten' as Ref;
const END = 'service/anfrage#End_Anfrage' as Ref;
const START_AUFTRAG = 'vertrieb/auftrag#Start_Auftrag' as Ref;
const FREI = 'einkauf/freigabe#P_Freigabe' as Ref;
const BANK = 'archiv/notiz#Participant_Bank' as Ref;

const gap = (subject: Ref, kind: GapKind, text = 'Das fehlt.', seq = 300): ReportedGap => ({
  modelKey: subject.split('#')[0] ?? '',
  subject,
  kind,
  text,
  handle: 'agent:claude',
  seq,
  view: { claimedSeq: seq - 1, shownAnswers: null },
});

const landscape = (): Promise<OpenQuestionInput> => synthetic(EXTRA);

/** The `missing-info` items of the input. */
const missing = (input: OpenQuestionInput): OpenQuestion[] =>
  openQuestions(input).filter((q) => q.kind === 'missing-info');

const label = (q: OpenQuestion | undefined): string[] =>
  (q?.actions ?? []).map((a) => `${a.type}${a.primary ? '*' : ''} ${a.label}`);

/** The input with one more relation (a `message` accepted by default). */
function related(
  input: OpenQuestionInput,
  fromRef: Ref,
  toRef: Ref,
  over: Partial<RelationRecord> = {},
): OpenQuestionInput {
  const [base] = input.relations;
  if (!base) throw new Error('no relation');
  const relation: RelationRecord = {
    ...base,
    id: relationId(95),
    type: 'message',
    status: 'accepted',
    endpointState: 'ok',
    attrs: {},
    fromRef,
    toRef,
    ...over,
  };
  return { ...input, relations: [...input.relations, relation] };
}

/** The input without the relations at a ref: nothing answers there yet. */
const unlinked = (input: OpenQuestionInput, ref: Ref): OpenQuestionInput => ({
  ...input,
  relations: input.relations.filter((r) => r.fromRef !== ref && r.toRef !== ref),
});

describe('a gap as a question', () => {
  it('asks from code per kind, with the agent’s words as the detail, in the group of the agents', async () => {
    const input = unlinked(await landscape(), SEND);
    const texts = (subject: Ref, kind: GapKind) => {
      const [q, ...rest] = missing({ ...input, gaps: [gap(subject, kind, 'Das fehlt.')] });
      expect(rest).toEqual([]);
      return q?.text;
    };
    expect(texts(TASK, 'missing-partner')).toBe(
      'Mit welchem Prozess arbeitet „Anfrage prüfen“ zusammen?',
    );
    expect(texts(SEND, 'missing-partner')).toBe('Wer empfängt, was „Rechnung veranlassen“ sendet?');
    expect(texts(START_RECHNUNG, 'unknown-trigger')).toBe('Was löst „Rechnung angefordert“ aus?');
    expect(texts(R, 'unknown-trigger')).toBe('Was startet „Rechnungsstellung“?');
    expect(texts(TASK, 'unknown-call-target')).toBe('Welchen Prozess ruft „Anfrage prüfen“ auf?');
    expect(texts(SEND, 'external-party-unclear')).toBe(
      'Ist der Partner von „Rechnung veranlassen“ extern, oder fehlt sein Modell?',
    );
    expect(texts(P, 'missing-documentation')).toBe('Was leistet „Anfragebearbeitung“?');
    expect(texts(TASK, 'missing-documentation')).toBe('Was geschieht in „Anfrage prüfen“?');
    expect(texts(TASK, 'ambiguous-name')).toBe('Was ist mit „Anfrage prüfen“ gemeint?');
    expect(texts(A, 'possible-duplicate')).toBe('Ist „Auftragsabwicklung“ doppelt modelliert?');
    expect(texts(TASK, 'other')).toBe('Was fehlt bei „Anfrage prüfen“?');
    // A pool without a process is named on the card; the text, which an answer keeps for the
    // agents, says where it is, never its id.
    expect(texts(BANK, 'ambiguous-name')).toBe('Was ist mit dem Pool in „Notizen“ gemeint?');
    expect(texts(BANK, 'other')).toBe('Was fehlt beim Pool in „Notizen“?');
    expect(missing({ ...input, gaps: [gap(BANK, 'other')] })[0]?.subjectLabel).toBe(
      'Pool „Bank“ in „Notizen“',
    );

    const [q] = missing({ ...input, gaps: [gap(TASK, 'other', 'Wer prüft hier was?')] });
    expect(OpenQuestion.parse(q)).toMatchObject({
      source: 'gap',
      group: 'agent',
      subject: { type: 'ref', id: TASK },
      subjectLabel: '„Anfrage prüfen“',
      modelKeys: ['service/anfrage'],
      detail: 'Wer prüft hier was?',
      raisedBy: { sourceKind: 'agent', handle: 'agent:claude', seq: 300 },
      state: 'open',
    });
    expect(q && detailText(q)).toBe('Laut Agent: Wer prüft hier was?');
    expect(missing({ ...input, gaps: [gap(P, 'other')] })[0]?.subject.type).toBe('process');
  });

  it('keeps its id across re-judgements, and gives each kind on a subject its own', async () => {
    const input = await landscape();
    const id = (g: ReportedGap, on = input) => missing({ ...on, gaps: [g] })[0]?.id;
    const first = id(gap(TASK, 'other', 'So gesagt.', 300));
    expect(first).toMatch(/^q-/);
    expect(id(gap(TASK, 'other', 'Anders gesagt.', 400))).toBe(first);
    expect(id(gap(TASK, 'ambiguous-name', 'So gesagt.', 300))).not.toBe(first);
    // The element changed: another question.
    const renamed = await synthetic([
      { key: 'service/anfrage', bytes: ANFRAGE.replace('Anfrage prüfen', 'Anfrage ablehnen') },
    ]);
    expect(id(gap(TASK, 'other'), renamed)).not.toBe(first);
  });
});

describe('a gap an item asks already joins it', () => {
  /** The item of this kind and subject with the gap, which must leave no item of its own. */
  const joined = (input: OpenQuestionInput, g: ReportedGap, kind: string, subject: string) => {
    const before = openQuestions(input);
    const after = openQuestions({ ...input, gaps: [g] });
    expect(after.map((q) => q.id)).toEqual(before.map((q) => q.id));
    const at = (list: OpenQuestion[]) =>
      list.find((q) => q.kind === kind && q.subject.id === subject);
    return { before: at(before), after: at(after) };
  };
  const expectAppended = ({ before, after }: ReturnType<typeof joined>) => {
    expect(before).toBeDefined();
    expect(after?.detail).toBe(`${before?.detail}\nLaut Agent: Das fehlt.`);
    expect(after?.actions).toEqual(before?.actions);
  };

  it('an unknown call target the finding on the call, else the no-link coded call-target', async () => {
    const input = await landscape();
    // The agent's own proposal at the call answers the gap: without it, the finding asks.
    const open = unlinked(input, CALL);
    expectAppended(joined(open, gap(CALL, 'unknown-call-target'), 'call-target-unknown', CALL));
    const noFinding = {
      ...open,
      findings: open.findings.filter((f) => f.kind !== 'unresolved-call'),
    };
    const { after } = joined(
      noFinding,
      gap(CALL, 'unknown-call-target'),
      'call-target-unknown',
      CALL,
    );
    expect(after?.source).toBe('no-link');
    // Its whole reason is the agents': attributed once, by the client.
    expect(after?.detail).toContain('\nDas fehlt.');
    expect(after && detailText(after)?.match(/Laut Agent/g)).toHaveLength(1);
  });

  it('a partner question the finding on the endpoint, the pool, the no-link or the lonely process', async () => {
    const input = await landscape();
    for (const kind of ['missing-partner', 'external-party-unclear'] as const) {
      expect(
        joined(input, gap(STORNO, kind), 'message-partner-missing', STORNO).after?.detail,
      ).toMatch(/\nLaut Agent: Das fehlt\.$/);
      expectAppended(joined(input, gap(TASK_NOTIZ, kind), 'black-box-partner', BANK));
      expectAppended(joined(input, gap(BANK, kind), 'black-box-partner', BANK));
    }
    const coded = { ...input, noLinks: [noLink(9, TASK, N, 'collaboration: Extern.')] };
    expect(
      joined(coded, gap(TASK, 'external-party-unclear'), 'external-partner', TASK).after?.detail,
    ).toBe('collaboration: Extern.\nDas fehlt.');
    expectAppended(joined(input, gap(N, 'missing-partner'), 'isolated-process', N));
    // An endpoint with a finding of its own at a pool's flow: the endpoint's question.
    const both: OpenQuestionInput = {
      ...input,
      findings: [
        ...input.findings,
        { kind: 'dangling-throw', refs: [TASK_NOTIZ], detail: 'Nachricht ohne Empfänger' },
      ],
    };
    expectAppended(
      joined(both, gap(TASK_NOTIZ, 'missing-partner'), 'message-partner-missing', TASK_NOTIZ),
    );
    // Whether a partner is external is not what an isolated process is asked.
    expect(missing({ ...input, gaps: [gap(N, 'external-party-unclear')] })).toHaveLength(1);
  });

  it('a trigger or a name the unnamed start, or the message start nobody sends to', async () => {
    const input = await landscape();
    for (const subject of [P, START_LEER]) {
      expectAppended(joined(input, gap(subject, 'unknown-trigger'), 'unlabelled-boundary', P));
    }
    expectAppended(joined(input, gap(START_LEER, 'ambiguous-name'), 'unlabelled-boundary', P));
    expectAppended(joined(input, gap(START, 'unknown-trigger'), 'message-partner-missing', START));
    // Only the end is unnamed there: what starts the process, no item asks.
    expect(missing({ ...input, gaps: [gap(R, 'unknown-trigger')] })).toHaveLength(1);
    // Who receives a thrown message says nothing about its trigger.
    expect(missing({ ...input, gaps: [gap(STORNO, 'unknown-trigger')] })).toHaveLength(1);
  });

  it('a name the partner question that offers to enter it', async () => {
    const input = await landscape();
    const join = (at: Ref) =>
      joined(input, gap(at, 'ambiguous-name'), 'message-partner-missing', at);
    // Nameless, entering the name is the card's first action; a named one offers to change it.
    expectAppended(join(NAMELESS));
    expect(label(join(NAMELESS).after)[0]).toBe('amend* Nachrichtennamen im Modell eintragen …');
    expect(join(STORNO).after?.detail).toMatch(/\nLaut Agent: Das fehlt\.$/);
    // Over an expression (FEEL, whatever the engine) the card offers none: asked on its own.
    const items = openQuestions({ ...input, gaps: [gap(EXPRESSION, 'ambiguous-name')] });
    expect(items.filter((q) => q.subject.id === EXPRESSION).map((q) => [q.kind, q.detail])).toEqual(
      [
        ['message-partner-missing', expect.not.stringContaining('Laut Agent')],
        ['missing-info', 'Das fehlt.'],
      ],
    );
  });

  it('missing documentation the undocumented process, a duplicate the copied process id', async () => {
    const input = await landscape();
    expectAppended(joined(input, gap(N, 'missing-documentation'), 'undocumented-process', N));
    const { before, after } = joined(
      input,
      gap(FREI, 'possible-duplicate'),
      'duplicate-process-id',
      'einkauf/archiv/freigabe-alt#P_Freigabe',
    );
    expect(after?.detail).toBe(`${before?.detail}\nLaut Agent: Das fehlt.`);
  });

  it('missing documentation the unsure item that stands in for the undocumented process', async () => {
    const input = await landscape();
    const [verdict] = input.chain?.unsure ?? [];
    if (!input.chain || !verdict) throw new Error('no unsure verdict');
    const unclear: OpenQuestionInput = {
      ...input,
      chain: {
        ...input.chain,
        unsure: [{ ...verdict, process: N, unsureKind: 'process-unclear', suggestedStep: null }],
      },
    };
    const g = gap(N, 'missing-documentation');
    // The whole reason is an agent's there, so the words join it without another „Laut Agent“.
    const { before, after } = joined(unclear, g, 'placement-unsure', N);
    expect(after?.detail).toBe(`${before?.detail}\nDas fehlt.`);
    expect(after?.actions).toEqual(before?.actions);
    // Both ask what the process does: a note sent to the gap keeps the gap's question under the
    // documentation's id, as one on the unsure item, so it returns there once the verdict lapses.
    const documentation = openQuestions(input).find(
      (q) => q.kind === 'undocumented-process' && q.subject.id === N,
    );
    const { index, places } = buildOpenQuestions({ ...unclear, gaps: [g] });
    const [own] = gapQuestions(index);
    if (!own) throw new Error('no gap');
    const place = places.get(openQuestionId(own.kind, own.subject, own.version));
    expect(place?.question.id).toBe(after?.id);
    expect(place?.noteUnder).toEqual({
      id: documentation?.id,
      kind: 'missing-info',
      text: own.text,
      subject: { type: 'process', id: N },
    });
  });

  it('a duplicate only a listed card, and ends once a person decided about the copies', async () => {
    const input = await landscape();
    const OLD = 'einkauf/archiv/freigabe-alt#P_Freigabe' as Ref;
    const asked = (on: OpenQuestionInput) =>
      openQuestions({ ...on, gaps: [gap(FREI, 'possible-duplicate')] })
        .filter((q) => q.kind === 'duplicate-process-id' || q.kind === 'missing-info')
        .map((q) => q.kind);
    expect(asked(input)).toEqual(['duplicate-process-id']);
    // Nobody calls either copy: no card is listed (R1b), so the gap asks itself.
    const uncalled = unlinked(input, CALL_FREIGABE);
    expect(asked(uncalled)).toEqual(['missing-info']);
    const decided = (
      over: Partial<Parameters<typeof assertion>[0]>,
      endpointState: RelationRecord['endpointState'] = 'ok',
    ) => {
      const histories = new Map(input.histories);
      const relations = input.relations.map((r): RelationRecord => {
        if (r.fromRef !== CALL_FREIGABE) return r;
        const verdict = r.toRef === FREI ? 'accept' : 'reject';
        histories.set(r.id, [
          assertion({
            relationId: r.id,
            seq: 400,
            kind: 'decision',
            verdict,
            sourceKind: 'human',
            principalId: HUMAN,
            ...over,
          }),
        ]);
        return { ...r, status: verdict === 'accept' ? 'accepted' : 'rejected', endpointState };
      });
      expect(relations.filter((r) => r.toRef === OLD || r.toRef === FREI)).toHaveLength(2);
      return { ...input, relations, histories };
    };
    expect(asked(decided({}))).toEqual([]);
    // An owner's rule or the rule tier accepted: nobody said which copy is valid.
    expect(asked(decided({ autoAcceptRuleId: `aar_${'0'.repeat(26)}` }))).toEqual(['missing-info']);
    expect(asked(decided({ sourceKind: 'rule' }))).toEqual(['missing-info']);
    // The other copy alone, rejected („Gültige Kopie wählen …“ without a call to the valid one),
    // until an end of that call changes.
    const rejected = (on: OpenQuestionInput) =>
      asked({ ...on, relations: on.relations.filter((r) => r.toRef !== FREI) });
    expect(rejected(decided({}))).toEqual([]);
    expect(rejected(decided({}, 'changed'))).toEqual(['missing-info']);
  });

  it('a pool or a call whose question an accepted link ended: the gap ends as far as it answers', async () => {
    const input = await landscape();
    // Linked along the pool's flow: the pool's question and the gap on it go.
    const linked = related(input, TASK_NOTIZ, R);
    expect(openQuestions(linked).some((q) => q.kind === 'black-box-partner')).toBe(false);
    expect(missing({ ...linked, gaps: [gap(BANK, 'missing-partner')] })).toEqual([]);
    // A message from the call takes its card off the list (R1), yet names no call target.
    const messaged = related(unlinked(input, CALL), CALL, R);
    expect(openQuestions(messaged).some((q) => q.kind === 'call-target-unknown')).toBe(false);
    expect(missing({ ...messaged, gaps: [gap(CALL, 'unknown-call-target')] })).toHaveLength(1);
  });

  it('with its notes, but not with a live outside mark of its own', async () => {
    const input = await landscape();
    const g = gap(STORNO, 'missing-partner');
    const alone = missing({ ...input, findings: [], noLinks: [], gaps: [g] })[0];
    if (!alone) throw new Error('no item of its own');
    const answer = (over: Partial<StoredOpenQuestionAnswer>): StoredOpenQuestionAnswer => ({
      id: `oqa_${'1'.padStart(26, '0')}`,
      projectId: PROJECT,
      questionId: alone.id,
      kind: 'answer',
      subjectType: 'ref',
      subjectId: STORNO,
      text: 'Das macht der Versand.',
      answerText: 'Das macht der Versand.',
      noteAssertionId: null,
      sourceKind: 'human',
      principalId: HUMAN,
      seq: 500,
      handle: 'owner',
      createdAt: AT,
      questionKind: 'missing-info',
      questionText: alone.text,
      subjectVersion: null,
      withdrawal: null,
      ...over,
    });
    const noted = openQuestions({ ...input, gaps: [g], answers: [answer({})] });
    expect(noted.find((q) => q.id === alone.id)).toBeUndefined();
    expect(
      noted
        .find((q) => q.kind === 'message-partner-missing' && q.subject.id === STORNO)
        ?.answers.map((a) => a.text),
    ).toEqual(['Das macht der Versand.']);
    const marked = openQuestions({
      ...input,
      gaps: [g],
      answers: [answer({ kind: 'outside-landscape', text: null, answerText: null })],
    });
    expect(marked.find((q) => q.id === alone.id)?.state).toBe('answered');
  });
});

describe('an answer to a gap that joined a card', () => {
  /** The note as the use case stores it: what the place says, with its subject's version. */
  const answerTo = (input: OpenQuestionInput, g: ReportedGap, text: string, n = 1) => {
    const { index, places } = buildOpenQuestions({ ...input, gaps: [g] });
    const [own] = gapQuestions(index);
    const id = own ? openQuestionId(own.kind, own.subject, own.version) : '';
    const place = places.get(id);
    if (!own || !place) throw new Error('no place for the gap');
    const asked = place.noteUnder;
    const row: StoredOpenQuestionAnswer = {
      id: `oqa_${String(n).padStart(26, '0')}`,
      projectId: PROJECT,
      questionId: asked.id,
      questionKind: asked.kind,
      questionText: asked.text,
      subjectType: asked.subject.type,
      subjectId: asked.subject.id,
      subjectVersion: subjectVersion(index, asked.subject),
      kind: 'answer',
      text,
      answerText: text,
      noteAssertionId: null,
      sourceKind: 'human',
      principalId: HUMAN,
      seq: 500 + n,
      handle: 'owner',
      createdAt: AT,
      withdrawal: null,
    };
    return { own, id, card: place.question, row };
  };
  const texts = (q: OpenQuestion | undefined) => q?.answers.map((a) => a.text);

  it('keeps the gap’s question and element, under the id of the card', async () => {
    const input = await landscape();
    // The card may be about another element: the other copy, the process of an unnamed start.
    for (const g of [gap(FREI, 'possible-duplicate'), gap(START_LEER, 'ambiguous-name')]) {
      const { own, card, row } = answerTo(input, g, 'Ja.');
      expect(card.kind).not.toBe('missing-info');
      expect(card.subject.id).not.toBe(g.subject);
      expect(row).toMatchObject({
        questionId: card.id,
        questionKind: 'missing-info',
        questionText: own.text,
        subjectId: g.subject,
      });
      expect(row.subjectVersion).not.toBeNull();
      const after = openQuestions({ ...input, gaps: [g], answers: [row] });
      expect(texts(after.find((q) => q.id === card.id))).toEqual(['Ja.']);
      // The agent's gap goes, the card and the person's note on it stay.
      const without = openQuestions({ ...input, answers: [row] });
      expect(texts(without.find((q) => q.id === card.id))).toEqual(['Ja.']);
    }
  });

  it('given on the card of nameless starts and ends, reaches the gaps that join it, no others', async () => {
    const events = `
      <bpmn:startEvent id="Start_Leer"/>
      <bpmn:startEvent id="Start_Name" name="Anruf"/>
      <bpmn:startEvent id="Start_Zeit"><bpmn:timerEventDefinition id="T"/></bpmn:startEvent>
      <bpmn:task id="Task" name="Anruf annehmen"/>
      <bpmn:subProcess id="Sub" name="Rückfrage"><bpmn:startEvent id="Start_Innen"/></bpmn:subProcess>
      <bpmn:endEvent id="End_Leer"/>`;
    const RAND = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions ${DEFS} ${C7}>
  <bpmn:process id="P_Beides" name="Annahme" isExecutable="true">${events}</bpmn:process>
  <bpmn:process id="P_Ende" name="Ablage" isExecutable="true">
    <bpmn:startEvent id="Start_Ablage" name="Akte da"/>
    <bpmn:endEvent id="End_Ablage"/>
  </bpmn:process>
</bpmn:definitions>`;
    const input = await synthetic([{ key: 'service/rand', bytes: RAND }]);
    const at = (id: string) => `service/rand#${id}` as Ref;
    const elements = [
      ...['Start_Leer', 'Start_Name', 'Start_Zeit', 'Task', 'Start_Innen', 'End_Leer'],
      ...['Start_Ablage', 'End_Ablage'],
    ];
    const gaps = elements.flatMap((id) => GAP_KINDS.map((kind) => gap(at(id), kind)));
    const joins: Record<string, string[]> = {};
    for (const process of ['P_Beides', 'P_Ende']) {
      const { index, items } = buildOpenQuestions(input);
      const card = items.find(
        (q) => q.kind === 'unlabelled-boundary' && q.subject.id === at(process),
      );
      if (!card) throw new Error(`no card for ${process}`);
      const row = {
        ...answerTo(input, gap(START_LEER, 'other'), 'Der Vertrieb.').row,
        questionId: card.id,
        questionKind: card.kind,
        questionText: card.text,
        subjectType: card.subject.type,
        subjectId: card.subject.id,
        subjectVersion: subjectVersion(index, card.subject),
      };
      const named = (list: ReportedGap[]) =>
        list.map((g) => `${g.kind} ${g.subject.replace('service/rand#', '')}`);
      const joined = gaps.filter((g) =>
        openQuestions({ ...input, gaps: [g] })
          .find((q) => q.id === card.id)
          ?.detail?.includes('Laut Agent'),
      );
      const { heard } = buildOpenQuestions({ ...input, answers: [row] }).index;
      expect(named(gaps.filter((g) => heard.unseenAtGap(g.view, g)))).toEqual(named(joined));
      joins[process] = named(joined);
    }
    expect(joins).toEqual({
      P_Beides: [
        'unknown-trigger Start_Leer',
        'ambiguous-name Start_Leer',
        'unknown-trigger End_Leer',
        'ambiguous-name End_Leer',
      ],
      P_Ende: ['ambiguous-name End_Ablage'],
    });
  });

  it('given on a pool’s card, reaches the partner gaps of the process its flow joins', async () => {
    const AMT = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions ${DEFS} ${C7}>
  <bpmn:collaboration id="Collab_Amt">
    <bpmn:participant id="Participant_Antrag" name="Antrag" processRef="P_Antrag"/>
    <bpmn:participant id="Participant_Amt" name="Amt"/>
    <bpmn:messageFlow id="Flow_Amt" name="Bescheid" sourceRef="Participant_Amt" targetRef="Participant_Antrag"/>
  </bpmn:collaboration>
  <bpmn:process id="P_Antrag" name="Antrag" isExecutable="true">
    <bpmn:startEvent id="Start_Antrag" name="Antrag gestellt"/>
  </bpmn:process>
</bpmn:definitions>`;
    const input = await synthetic([{ key: 'service/amt', bytes: AMT }]);
    const process = 'service/amt#P_Antrag' as Ref;
    const { index, items } = buildOpenQuestions(input);
    const card = items.find((q) => q.subject.id === 'service/amt#Participant_Amt');
    if (!card) throw new Error('no card for the pool');
    const row = {
      ...answerTo(input, gap(START_LEER, 'other'), 'Das Bauamt.').row,
      questionId: card.id,
      questionKind: card.kind,
      questionText: card.text,
      subjectType: card.subject.type,
      subjectId: card.subject.id,
      subjectVersion: subjectVersion(index, card.subject),
    };
    const { heard } = buildOpenQuestions({ ...input, answers: [row] }).index;
    const joined = GAP_KINDS.filter((kind) =>
      openQuestions({ ...input, gaps: [gap(process, kind)] })
        .find((q) => q.id === card.id)
        ?.detail?.includes('Laut Agent'),
    );
    expect(joined).toEqual(['missing-partner', 'external-party-unclear']);
    const reached = GAP_KINDS.filter((kind) => {
      const g = gap(process, kind);
      return heard.unseenAtGap(g.view, g);
    });
    expect(reached).toEqual(joined);
  });

  it('shows on the gap once the card is gone', async () => {
    const input = await landscape();
    const coded = { ...input, noLinks: [noLink(9, TASK, N, 'collaboration: Extern.')] };
    const cases: [
      string,
      OpenQuestionInput,
      ReportedGap,
      (i: OpenQuestionInput) => OpenQuestionInput,
    ][] = [
      [
        'no call to the copies',
        input,
        gap(FREI, 'possible-duplicate'),
        (i) => unlinked(i, CALL_FREIGABE),
      ],
      [
        'a message from the call',
        unlinked(input, CALL),
        gap(CALL, 'unknown-call-target'),
        (i) => related(i, CALL, R),
      ],
      [
        'the no-link withdrawn',
        coded,
        gap(TASK, 'external-party-unclear'),
        (i) => ({ ...i, noLinks: [] }),
      ],
    ];
    for (const [name, on, g, gone] of cases) {
      const { id, card, row } = answerTo(on, g, 'Das weiß der Einkauf.');
      const after = openQuestions(gone({ ...on, gaps: [g], answers: [row] }));
      expect(
        after.some((q) => q.id === card.id),
        name,
      ).toBe(false);
      expect(texts(after.find((q) => q.id === id)), name).toEqual(['Das weiß der Einkauf.']);
      // Not once the element changed since: then it answers another question.
      const stale = { ...row, subjectVersion: 'f'.repeat(64) };
      const changed = openQuestions(gone({ ...on, gaps: [g], answers: [stale] }));
      expect(texts(changed.find((q) => q.id === id)), name).toEqual([]);
    }
  });

  it('counts per gap: the same words for two gaps on one card are two answers', async () => {
    const input = await landscape();
    const [name, trigger] = [gap(START_LEER, 'ambiguous-name'), gap(P, 'unknown-trigger')];
    const both = { ...input, gaps: [name, trigger] };
    const { index } = buildOpenQuestions(both);
    const ids = gapQuestions(index).map((d) => openQuestionId(d.kind, d.subject, d.version));
    const sheet = ids.map((id) => ({ id, text: 'Der Vertrieb.', kind: '' }));
    const first = checkSheet(sheet, buildOpenQuestions(both).places);
    expect(first.counts).toMatchObject({ recorded: 2, unchanged: 0 });
    expect(new Set(first.record.map(({ draft }) => draft.question.id)).size).toBe(1);
    const one = answerTo(input, name, 'Der Vertrieb.').row;
    const second = checkSheet(sheet, buildOpenQuestions({ ...both, answers: [one] }).places);
    expect(second.counts).toMatchObject({ recorded: 1, unchanged: 1 });
    const other = answerTo(input, trigger, 'Der Vertrieb.', 2).row;
    const third = checkSheet(sheet, buildOpenQuestions({ ...both, answers: [one, other] }).places);
    expect(third.counts).toMatchObject({ recorded: 0, unchanged: 2 });
  });
});

describe('what ends a gap', () => {
  it('a relation at the subject of a partner or call gap, also while it waits for a decision', async () => {
    const input = await landscape();
    const g = gap(SEND, 'missing-partner');
    const relation = input.relations.find((r) => r.fromRef === SEND);
    if (!relation) throw new Error('no key pair at the send task');
    const as = (over: Partial<typeof relation>, on: ReportedGap = g) =>
      missing({
        ...input,
        relations: [
          ...input.relations.filter((r) => r.id !== relation.id),
          { ...relation, ...over },
        ],
        gaps: [on],
      }).length;
    for (const status of ['proposed', 'held', 'accepted'] as const) {
      expect(as({ status }), status).toBe(0);
    }
    expect(as({ type: 'manual', status: 'accepted' })).toBe(0);
    // Rejected, with a lost end, from a call or into its own process: still asked.
    expect(as({ status: 'rejected' })).toBe(1);
    expect(as({ status: 'accepted', endpointState: 'missing' })).toBe(1);
    expect(as({ status: 'accepted', type: 'call' })).toBe(1);
    expect(as({ status: 'accepted', toRef: START })).toBe(1);
    // In either direction.
    expect(as({ status: 'accepted', fromRef: N, toRef: SEND })).toBe(0);
    // A call target: a call or a link that leaves the call, nothing that arrives at it.
    const call = gap(TASK, 'unknown-call-target');
    for (const type of ['call', 'manual'] as const) {
      expect(as({ status: 'proposed', type, fromRef: TASK, toRef: N }, call), type).toBe(0);
      expect(as({ status: 'accepted', type, fromRef: N, toRef: TASK }, call), type).toBe(1);
    }
    expect(as({ status: 'accepted', fromRef: TASK, toRef: N }, call)).toBe(1);
    // No relation says what a name means.
    expect(as({ status: 'accepted' }, gap(SEND, 'ambiguous-name'))).toBe(1);
  });

  it('a relation that arrives at a start event or a data store', async () => {
    const input = await landscape();
    for (const [at, type] of [
      [START_AUFTRAG, 'trigger'],
      [STORE, 'manual'],
    ] as const) {
      for (const kind of ['missing-partner', 'external-party-unclear'] as const) {
        const gaps = [gap(at, kind, 'Wer bestellt?')];
        expect(missing({ ...input, gaps }), at).toHaveLength(1);
        expect(missing({ ...related(input, R, at, { type }), gaps }), at).toEqual([]);
      }
    }
  });

  it('for a process a relation at any of its elements, instead of a card of its own', async () => {
    const input = await landscape();
    const partner = { ...input, gaps: [gap(N, 'missing-partner')] };
    const cards = (on: OpenQuestionInput) =>
      openQuestions(on)
        .filter((q) => q.subject.id === N)
        .map((q) => q.kind)
        .filter((k) => k === 'isolated-process' || k === 'missing-info');
    // Alone it stands in the lonely process's card, which any relation at an element ends.
    expect(cards(partner)).toEqual(['isolated-process']);
    for (const status of ['proposed', 'held', 'accepted'] as const) {
      expect(cards(related(partner, TASK_NOTIZ, START_RECHNUNG, { status })), status).toEqual([]);
      expect(cards(related(partner, STORNO, TASK_NOTIZ, { status })), status).toEqual([]);
    }
    expect(cards(related(partner, N, R))).toEqual([]);
    expect(cards(related(partner, R, N))).toEqual([]);
    expect(cards(related(partner, TASK_NOTIZ, R, { status: 'rejected' }))).toEqual([
      'missing-info',
    ]);
    // Within the process, or a call: no partner.
    expect(cards(related(partner, TASK_NOTIZ, N))).toEqual(['missing-info']);
    expect(cards(related(partner, CALL, N, { type: 'call' }))).toEqual(['missing-info']);

    // What a process calls: its elements' calls, not their messages, nor who calls it.
    const calls = { ...unlinked(input, CALL_FREIGABE), gaps: [gap(P, 'unknown-call-target')] };
    expect(calls.relations.some((r) => r.fromRef === SEND)).toBe(true);
    expect(missing(calls)).toHaveLength(1);
    expect(missing(related(calls, CALL, P, { type: 'call' }))).toHaveLength(1);
    expect(missing(related(calls, CALL_FREIGABE, FREI, { type: 'call' }))).toEqual([]);
    expect(missing(related(calls, TASK, N, { type: 'manual' }))).toEqual([]);
  });
});

/** What the link of the gap's item writes for a target: from → to, or what else it does. */
function plan(on: OpenQuestionInput, g: ReportedGap, target: Ref) {
  const { index, items } = buildOpenQuestions({ ...on, gaps: [g] });
  const q = items.find((x) => x.kind === 'missing-info');
  const action = q?.actions.find((a) => a.type === 'link');
  if (!q || !action) throw new Error('no link');
  const pairs = linkPlan(index, q, action, { targets: [target] });
  if (!pairs.ok) return pairs.reason;
  return linkSteps(index, q, action, pairs.pairs).map((s) =>
    s.kind === 'manual' ? [s.pair.from, s.pair.to] : s.kind,
  );
}

describe('the actions of a gap', () => {
  it('link and outside for a partner, link alone for a call, a note for the rest', async () => {
    const input = unlinked(await landscape(), SEND);
    const actions = (subject: Ref, kind: GapKind) =>
      label(missing({ ...input, gaps: [gap(subject, kind)] })[0]);
    const NOTE = 'note Notiz hinzufügen';
    expect(actions(SEND, 'missing-partner')).toEqual([
      'link* Verknüpfen mit …',
      'outside Liegt außerhalb der Landschaft',
      NOTE,
    ]);
    expect(actions(SEND, 'external-party-unclear')).toEqual([
      'outside* Liegt außerhalb der Landschaft',
      'link Verknüpfen mit …',
      NOTE,
    ]);
    expect(actions(TASK, 'unknown-call-target')).toEqual(['link* Verknüpfen mit …', NOTE]);
    for (const kind of GAP_KINDS) {
      if (['missing-partner', 'external-party-unclear', 'unknown-call-target'].includes(kind)) {
        continue;
      }
      // A documented process: its documentation is not empty, so no amendment.
      expect(actions(P, kind).slice(-1), kind).toEqual(
        kind === 'unknown-trigger' ? [] : ['note* Notiz hinzufügen'],
      );
    }
  });

  it('link from the subject, or towards an end that receives', async () => {
    const input = await landscape();
    const catching = { ...unlinked(input, START_RECHNUNG), findings: [] };
    expect(plan(catching, gap(START_RECHNUNG, 'missing-partner'), N)).toEqual([
      [N, START_RECHNUNG],
    ]);
    // A start event only ever receives (`trigger`), a data store has both.
    expect(plan(input, gap(START_AUFTRAG, 'missing-partner'), N)).toEqual([[N, START_AUFTRAG]]);
    expect(plan(input, gap(START_AUFTRAG, 'external-party-unclear'), N)).toEqual([
      [N, START_AUFTRAG],
    ]);
    expect(plan(input, gap(END, 'missing-partner'), N)).toEqual([[END, N]]);
    expect(plan(input, gap(STORE, 'missing-partner'), N)).toEqual([[STORE, N]]);
    expect(plan(input, gap(TASK, 'missing-partner'), N)).toEqual([[TASK, N]]);
    expect(plan(input, gap(N, 'external-party-unclear'), R)).toEqual([[N, R]]);
    expect(plan(input, gap(TASK, 'missing-partner'), P)).toBe('same-process');
    // A call leaves its subject, whatever that is.
    expect(plan(input, gap(TASK, 'unknown-call-target'), FREI)).toEqual([[TASK, FREI]]);
    expect(plan(input, gap(START_AUFTRAG, 'unknown-call-target'), FREI)).toEqual([
      [START_AUFTRAG, FREI],
    ]);
  });

  it('link beside a live proposal that answers something else: neither suggested nor accepted', async () => {
    const input = await landscape();
    const live = (type: 'call' | 'message') =>
      related(input, TASK, N, { type, status: 'proposed' });
    for (const [on, g] of [
      [live('call'), gap(TASK, 'missing-partner')],
      [live('call'), gap(TASK, 'external-party-unclear')],
      [live('message'), gap(TASK, 'unknown-call-target')],
    ] as const) {
      const [q] = missing({ ...on, gaps: [g] });
      const action = q?.actions.find((a) => a.type === 'link');
      expect(action?.suggested, g.kind).toEqual([]);
      expect(action, g.kind).not.toHaveProperty('proposals');
      expect(plan(on, g, N), g.kind).toEqual([[TASK, N]]);
    }
  });
});

describe('no-links coded missing-info', () => {
  const WHY = 'missing-info: Was „Rechnung“ enthält, steht in keinem der beiden Modelle.';
  const OTHER = 'Missing-Info: Wer das auslöst, steht nirgends.';

  it('ask one question per `from` end, the pairs to pick from as the primary action', async () => {
    const input = { ...(await landscape()), findings: [] };
    const one = missing({ ...input, noLinks: [noLink(1, STORNO, START_RECHNUNG, WHY)] });
    expect(one).toHaveLength(1);
    expect(one[0]).toMatchObject({
      source: 'no-link',
      group: 'agent',
      subject: { type: 'ref', id: STORNO },
      text: 'Gehören „Auftrag storniert“ in „Auftragsabwicklung“ und „Rechnung angefordert“ in „Rechnungsstellung“ zusammen?',
      detail: WHY,
      refs: [START_RECHNUNG, STORNO].sort(),
      modelKeys: ['finanzen/rechnung', 'vertrieb/auftrag'],
      raisedBy: { sourceKind: 'agent', handle: 'agent:claude', seq: 201 },
    });
    expect(label(one[0])).toEqual(['link* Paar verknüpfen …', 'note Notiz hinzufügen']);
    expect(one[0]?.actions[0]).toMatchObject({
      pick: 'pair',
      pairs: [{ type: 'message', from: STORNO, to: START_RECHNUNG }],
    });

    const targets = [START_RECHNUNG, START, TASK_NOTIZ, TASK, SEND, CALL_FREIGABE, START_LEER];
    const text = (n: number) => {
      const items = missing({
        ...input,
        noLinks: targets.slice(0, n).map((t, i) => noLink(i, STORNO, t, i % 2 ? OTHER : WHY)),
      });
      expect(items).toHaveLength(1);
      expect(items[0]?.actions[0]?.pairs).toHaveLength(n);
      // The same question for more pairs of its end: notes stay with it.
      expect(items[0]?.id).toBe(one[0]?.id);
      return items[0]?.text;
    };
    expect(text(2)).toBe(
      'Gehört „Auftrag storniert“ in „Auftragsabwicklung“ mit „Rechnung angefordert“ in ' +
        '„Rechnungsstellung“ oder „Anfrage eingegangen“ in „Anfragebearbeitung“ zusammen?',
    );
    expect(text(6)).toMatch(/ oder einem weiteren zusammen\?$/);
    expect(text(7)).toMatch(/ oder einem von 2 weiteren zusammen\?$/);
  });

  it('end with the pair: linked either way, decided or held, not while only proposed', async () => {
    const input = { ...(await landscape()), findings: [] };
    const noLinks = [noLink(1, STORNO, START_RECHNUNG, WHY)];
    const base = input.relations[0];
    if (!base) throw new Error('no relation');
    const withRelation = (over: Partial<typeof base>) =>
      missing({
        ...input,
        noLinks,
        relations: [
          ...input.relations,
          {
            ...base,
            id: relationId(95),
            type: 'message',
            fromRef: STORNO,
            toRef: START_RECHNUNG,
            ...over,
          },
        ],
      }).length;
    expect(withRelation({ status: 'accepted', type: 'manual' })).toBe(0);
    expect(
      withRelation({
        status: 'accepted',
        type: 'manual',
        fromRef: START_RECHNUNG,
        toRef: STORNO,
      }),
    ).toBe(0);
    expect(withRelation({ status: 'rejected' })).toBe(0);
    expect(withRelation({ status: 'held' })).toBe(0);
    expect(withRelation({ status: 'proposed' })).toBe(1);
    // An end the head facts do not know, on either side.
    const GONE = 'finanzen/rechnung#Weg' as Ref;
    for (const [from, to] of [
      [STORNO, GONE],
      [GONE, STORNO],
    ] as const) {
      expect(missing({ ...input, noLinks: [noLink(1, from, to, WHY)] })).toEqual([]);
    }
    // Only the open pair stays asked and offered.
    const two = missing({
      ...input,
      noLinks: [...noLinks, noLink(2, STORNO, START, OTHER)],
      relations: [
        ...input.relations,
        {
          ...base,
          id: relationId(95),
          type: 'message',
          status: 'rejected',
          fromRef: STORNO,
          toRef: START_RECHNUNG,
        },
      ],
    });
    expect(two.map((q) => [q.detail, q.actions[0]?.pairs?.map((p) => p.to)])).toEqual([
      [OTHER, [START]],
    ]);
  });

  it('stand beside a gap on the same element: another question, another id', async () => {
    const input = { ...(await landscape()), findings: [] };
    const items = missing({
      ...input,
      noLinks: [noLink(1, STORNO, START_RECHNUNG, WHY)],
      gaps: [gap(STORNO, 'other')],
    });
    expect(items.map((q) => q.source).sort()).toEqual(['gap', 'no-link']);
    expect(new Set(items.map((q) => q.id)).size).toBe(2);
  });
});
