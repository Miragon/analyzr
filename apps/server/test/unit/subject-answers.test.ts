/**
 * What an answer keeps of its question (M6 S7 step 1): `subjectVersion` per
 * subject type, what changes it and what must not, that it changes exactly
 * when a question that offers the outside mark is asked again under a new id,
 * and the cut of a long question. On two small models: a shipping process
 * with a call and a send task, whose file also holds a pool without a
 * process, and a second model beside it.
 *
 * What agents get to see of the answers (S7 step 7, `SubjectAnswers`): which
 * rows count, the pairs they touch, when an outside mark speaks no more, what
 * a claim missed, and what stays with people once a claim showed it.
 */
import {
  OpenQuestionKind,
  OpenQuestionSubjectType,
  type OpenQuestionSubject,
  type RelationType,
} from '@analyzr/contracts';
import { describe, expect, it } from 'vitest';

import { FactsIndex } from '../../src/domain/facts-index.ts';
import { OpenQuestionIndex } from '../../src/domain/open-questions/model.ts';
import { buildOpenQuestions } from '../../src/domain/open-questions/read-model.ts';
import type { RelationRecord } from '../../src/domain/ports.ts';
import {
  MAX_ASKED_CHARS,
  NO_ANSWERS,
  SubjectAnswers,
  askedText,
  subjectVersion,
  type AnswerRow,
} from '../../src/domain/subject-answers.ts';
import { AT, PROJECT, libraryInput, relationId } from '../support/open-questions.ts';
import { C7, DEFS, NOTIZ } from '../support/open-questions-synthetic.ts';

const VERSAND = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions ${DEFS} ${C7}>
  <bpmn:message id="Msg_Auftrag" name="Versandauftrag"/>
  <bpmn:message id="Msg_Status" name="Versandstatus"/>
  <bpmn:collaboration id="Collab_V">
    <bpmn:participant id="Pool_Versand" name="Lager" processRef="P_Versand"/>
    <bpmn:participant id="Pool_Spediteur" name="Spediteur"/>
    <bpmn:messageFlow id="Flow_1" name="Abholung" sourceRef="Task_Senden" targetRef="Pool_Spediteur"/>
    <bpmn:messageFlow id="Flow_2" sourceRef="Pool_Spediteur" targetRef="Task_Status" messageRef="Msg_Status"/>
  </bpmn:collaboration>
  <bpmn:process id="P_Versand" name="Versand" isExecutable="true">
    <bpmn:startEvent id="Start_V" name="Ware bereit"/>
    <bpmn:sendTask id="Task_Senden" name="Spediteur beauftragen"/>
    <bpmn:receiveTask id="Task_Status" name="Status abwarten"/>
    <bpmn:sendTask id="Task_Zoll" name="Zoll anmelden" messageRef="Msg_Auftrag"/>
    <bpmn:callActivity id="Call_Druck" name="Etikett drucken" calledElement="P_Druck"/>
    <bpmn:task id="Task_Packen" name="Ware packen"/>
    <bpmn:endEvent id="End_V" name="Ware versandt"/>
  </bpmn:process>
</bpmn:definitions>`;

const at = (id: string) => `logistik/versand#${id}`;
const gapAt = (id: string) => ({ subject: at(id), kind: 'other' }) as const;
const ref = (id: string): OpenQuestionSubject => ({ type: 'ref', id: at(id) });
const process = (id: string): OpenQuestionSubject => ({ type: 'process', id: at(id) });
const POOL = ref('Pool_Spediteur');

/** The landscape with replacements in the shipping file (each found exactly once) and `other` beside it. */
async function read(edits: readonly (readonly [string, string])[] = [], other = NOTIZ) {
  let xml = VERSAND;
  for (const [from, to] of edits) {
    expect(xml.split(from), from).toHaveLength(2);
    xml = xml.replace(from, to);
  }
  return libraryInput([
    { key: 'logistik/versand', bytes: xml },
    { key: 'archiv/notiz', bytes: other },
  ]);
}

/** A question about the subject whose kind changes nothing about the version. */
const about = (subject: OpenQuestionSubject) => ({ kind: 'missing-info' as const, subject });

async function version(
  subject: OpenQuestionSubject,
  ...edits: readonly (readonly [string, string])[]
): Promise<string | null> {
  return subjectVersion(new OpenQuestionIndex(await read(edits)), about(subject));
}

describe('subjectVersion', () => {
  it('is a digest for an element, a process and a black box, null for every other subject type', async () => {
    const ix = new OpenQuestionIndex(await read());
    const ids: Record<OpenQuestionSubjectType, string> = {
      ref: at('Call_Druck'),
      process: at('P_Versand'),
      model: 'logistik/versand',
      relation: `rel_${'0'.repeat(26)}`,
      placement: `plc_${'0'.repeat(26)}`,
      step: 'step-versand',
      'value-chain': 'main',
    };
    const versioned = OpenQuestionSubjectType.options.filter(
      (type) => subjectVersion(ix, about({ type, id: ids[type] })) !== null,
    );
    expect(versioned).toEqual(['ref', 'process']);
    const digests = [ref('Call_Druck'), ref('Task_Zoll'), process('P_Versand'), POOL].map((s) =>
      subjectVersion(ix, about(s)),
    );
    for (const digest of digests) expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(new Set(digests).size).toBe(digests.length);
  });

  it("changes with an element's name, target, message, kind and scope", async () => {
    const call = await version(ref('Call_Druck'));
    const zoll = await version(ref('Task_Zoll'));
    expect(await version(ref('Call_Druck'), ['Etikett drucken', 'Beleg drucken'])).not.toBe(call);
    expect(await version(ref('Call_Druck'), ['="P_Druck"', '="P_Etikett"'])).not.toBe(call);
    expect(await version(ref('Task_Zoll'), ['name="Versandauftrag"', 'name="Zoll"'])).not.toBe(
      zoll,
    );
    expect(
      await version(ref('Task_Zoll'), [
        '<bpmn:sendTask id="Task_Zoll"',
        '<bpmn:receiveTask id="Task_Zoll"',
      ]),
    ).not.toBe(zoll);
    const inSubprocess = await version(
      ref('Call_Druck'),
      ['<bpmn:callActivity', '<bpmn:subProcess id="Sub"><bpmn:callActivity'],
      ['calledElement="P_Druck"/>', 'calledElement="P_Druck"/></bpmn:subProcess>'],
    );
    expect(inSubprocess).toMatch(/^[0-9a-f]{64}$/);
    expect(inSubprocess).not.toBe(call);
  });

  it('keeps an element through its documentation, its spelling and any change elsewhere', async () => {
    const call = await version(ref('Call_Druck'));
    expect(
      await version(ref('Call_Druck'), [
        'calledElement="P_Druck"/>',
        'calledElement="P_Druck"><bpmn:documentation>Läuft nachts.</bpmn:documentation></bpmn:callActivity>',
      ]),
    ).toBe(call);
    expect(await version(ref('Call_Druck'), ['Etikett drucken', ' Etikett  DRUCKEN '])).toBe(call);
    expect(
      await version(ref('Call_Druck'), ['Zoll anmelden', 'Ausfuhr anmelden'], ['"Versand"', '"V"']),
    ).toBe(call);
    const other = await read([], NOTIZ.replace('Notiz schreiben', 'Notiz ablegen'));
    expect(subjectVersion(new OpenQuestionIndex(other), about(ref('Call_Druck')))).toBe(call);
  });

  it("changes with a process's name, never with its content or documentation", async () => {
    const own = await version(process('P_Versand'));
    expect(await version(process('P_Versand'), ['name="Versand"', 'name="Retoure"'])).not.toBe(own);
    expect(
      await version(
        process('P_Versand'),
        ['Ware packen', 'Ware verpacken'],
        ['<bpmn:startEvent id="Start_V" name="Ware bereit"/>', ''],
        ['isExecutable="true"', 'isExecutable="false"'],
      ),
    ).toBe(own);
    expect(
      await version(process('P_Versand'), [
        '<bpmn:startEvent id="Start_V"',
        '<bpmn:documentation>Verschickt Ware.</bpmn:documentation><bpmn:startEvent id="Start_V"',
      ]),
    ).toBe(own);
    // A process without a name goes by its pool's.
    const unnamed = ['id="P_Versand" name="Versand"', 'id="P_Versand"'] as const;
    expect(await version(process('P_Versand'), unnamed, ['name="Lager"', 'name="Werk"'])).not.toBe(
      await version(process('P_Versand'), unnamed),
    );
  });

  it("changes with a black box's message flows, their names and their other ends", async () => {
    const pool = await version(POOL);
    const second =
      '<bpmn:messageFlow id="Flow_3" sourceRef="Task_Zoll" targetRef="Pool_Spediteur"/>';
    for (const edit of [
      // The flow's name, the message it carries, its direction, its other end, that end's name.
      ['name="Abholung"', 'name="Lieferung"'],
      ['name="Versandstatus"', 'name="Zustellung"'],
      [
        'sourceRef="Task_Senden" targetRef="Pool_Spediteur"',
        'sourceRef="Pool_Spediteur" targetRef="Task_Senden"',
      ],
      ['sourceRef="Task_Senden"', 'sourceRef="Task_Packen"'],
      ['Spediteur beauftragen', 'Rechnung senden'],
      // One flow more, one fewer.
      ['</bpmn:collaboration>', `${second}</bpmn:collaboration>`],
      [
        '<bpmn:messageFlow id="Flow_1" name="Abholung" sourceRef="Task_Senden" targetRef="Pool_Spediteur"/>',
        '',
      ],
    ] as const) {
      const changed = await version(POOL, edit);
      expect(changed, edit[1]).toMatch(/^[0-9a-f]{64}$/);
      expect(changed, edit[1]).not.toBe(pool);
    }
  });

  it("keeps a black box through its flows' ids and order and any change elsewhere", async () => {
    const pool = await version(POOL);
    expect(await version(POOL, ['id="Flow_1"', 'id="Flow_9"'])).toBe(pool);
    expect(await version(POOL, ['Zoll anmelden', 'Ausfuhr anmelden'], ['"Versand"', '"V"'])).toBe(
      pool,
    );
    // A flow between two other ends.
    const elsewhere =
      '<bpmn:messageFlow id="Flow_3" sourceRef="Task_Zoll" targetRef="Pool_Versand"/>';
    expect(
      await version(POOL, ['</bpmn:collaboration>', `${elsewhere}</bpmn:collaboration>`]),
    ).toBe(pool);
  });

  it('is null once the head no longer tells what the subject is', async () => {
    // The element, the process, the model gone.
    expect(await version(ref('Call_Weg'))).toBeNull();
    expect(await version(process('P_Weg'))).toBeNull();
    const ix = new OpenQuestionIndex(await read());
    expect(subjectVersion(ix, about({ type: 'ref', id: 'weg/weg#Task' }))).toBeNull();
    // The pool without its flows, or with a process by now: no black box any more.
    const flow1 = ['targetRef="Pool_Spediteur"', 'targetRef="Pool_Versand"'] as const;
    const flow2 = ['sourceRef="Pool_Spediteur"', 'sourceRef="Pool_Versand"'] as const;
    expect(await version(POOL, flow1, flow2)).toBeNull();
    expect(
      await version(
        POOL,
        ['name="Spediteur"/>', 'name="Spediteur" processRef="P_Fahrt"/>'],
        ['</bpmn:definitions>', '<bpmn:process id="P_Fahrt" name="Fahrt"/></bpmn:definitions>'],
      ),
    ).toBeNull();
    // A pool with a process and its flows, a message a name amendment writes: neither ever has one.
    expect(await version(ref('Pool_Versand'))).toBeNull();
    expect(await version(ref('Msg_Auftrag'))).toBeNull();
  });

  it('changes exactly when a question that offers the outside mark is asked again', async () => {
    const asked = async (...edits: readonly (readonly [string, string])[]) => {
      const { index, items } = buildOpenQuestions(await read(edits));
      return new Map(
        items
          .filter((q) => q.actions.some((a) => a.type === 'outside'))
          .map((q) => [`${q.kind} ${q.subject.id}`, [q.id, subjectVersion(index, q)]]),
      );
    };
    const before = await asked();
    expect([...before.keys()].sort()).toEqual([
      'black-box-partner archiv/notiz#Participant_Bank',
      `black-box-partner ${at('Pool_Spediteur')}`,
      `call-target-unknown ${at('Call_Druck')}`,
      'isolated-process archiv/notiz#Notizablage',
      `isolated-process ${at('P_Versand')}`,
      `message-partner-missing ${at('Task_Zoll')}`,
    ]);
    const changed = async (...edits: readonly (readonly [string, string])[]) => {
      const after = await asked(...edits);
      const out: string[] = [];
      for (const [key, [id, own]] of before) {
        const now = after.get(key);
        if (now === undefined) throw new Error(`${key} is gone`);
        expect(own, key).not.toBeNull();
        expect(now[1] === own, key).toBe(now[0] === id);
        if (now[0] !== id) out.push(key);
      }
      return out;
    };
    expect(await changed()).toEqual([]);
    expect(await changed(['Ware packen', 'Ware verpacken'])).toEqual([]);
    expect(await changed(['Etikett drucken', 'Beleg drucken'])).toEqual([
      `call-target-unknown ${at('Call_Druck')}`,
    ]);
    expect(await changed(['"Versandauftrag"', '"Ausfuhr"'])).toEqual([
      `message-partner-missing ${at('Task_Zoll')}`,
    ]);
    expect(await changed(['name="Versand"', 'name="Retoure"'])).toEqual([
      `isolated-process ${at('P_Versand')}`,
    ]);
    for (const edit of [
      ['name="Abholung"', 'name="Lieferung"'],
      ['Status abwarten', 'Zustellung abwarten'],
    ] as const) {
      expect(await changed(edit)).toEqual([`black-box-partner ${at('Pool_Spediteur')}`]);
    }
  });

  it("leaves a black box's item the id its recorded answers name", async () => {
    const { items } = buildOpenQuestions(await read());
    const bank = items.find((q) => q.subject.id === 'archiv/notiz#Participant_Bank');
    expect(bank).toMatchObject({ kind: 'black-box-partner', id: 'q-58a0fa6eafdbad60' });
  });
});

describe('askedText', () => {
  it('keeps the question as shown and cuts one longer than an answer may be', () => {
    expect(askedText({ text: 'Welchen Prozess ruft „Etikett drucken“ auf?' })).toBe(
      'Welchen Prozess ruft „Etikett drucken“ auf?',
    );
    expect(askedText({ text: 'x'.repeat(MAX_ASKED_CHARS) })).toHaveLength(MAX_ASKED_CHARS);
    const cut = askedText({ text: `${'x'.repeat(MAX_ASKED_CHARS)}y` });
    expect(cut).toHaveLength(MAX_ASKED_CHARS);
    expect(cut.endsWith('x…')).toBe(true);
  });
});

// ------------------------------------------- what agents get to see

const DRUCK = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions ${DEFS} ${C7}>
  <bpmn:process id="P_Druck" name="Druck" isExecutable="true">
    <bpmn:startEvent id="Start_D" name="Druckauftrag"/>
    <bpmn:sendTask id="Task_Melden" name="Druck melden"/>
    <bpmn:endEvent id="End_D" name="Gedruckt"/>
  </bpmn:process>
</bpmn:definitions>`;
const druck = (id: string) => `werk/druck#${id}`;
const kopie = (id: string) => `werk/kopie#${id}`;

/** The shipping model, the notes and, on request, the printing process once or twice. */
async function landscape(
  copies: 0 | 1 | 2 = 0,
  edits: readonly (readonly [string, string])[] = [],
): Promise<FactsIndex> {
  let xml = VERSAND;
  for (const [from, to] of edits) xml = xml.replace(from, to);
  const { projectFacts } = await libraryInput([
    { key: 'logistik/versand', bytes: xml },
    { key: 'archiv/notiz', bytes: NOTIZ },
    ...['werk/druck', 'werk/kopie'].slice(0, copies).map((key) => ({ key, bytes: DRUCK })),
  ]);
  return new FactsIndex(projectFacts);
}

let rowNumber = 0;
/** A stored answer on a subject as it is in `ix`; `over` sets the rest. */
function row(
  ix: FactsIndex,
  subject: OpenQuestionSubject,
  questionKind: OpenQuestionKind | null,
  over: Partial<AnswerRow> = {},
): AnswerRow {
  rowNumber++;
  return {
    id: `oqa_${String(rowNumber).padStart(26, '0')}`,
    subjectType: subject.type,
    subjectId: subject.id,
    questionKind,
    questionText: questionKind === null ? null : 'Frage?',
    subjectVersion: subjectVersion(ix, { kind: questionKind ?? 'missing-info', subject }),
    kind: 'answer',
    answerText: 'Antwort.',
    seq: rowNumber,
    createdAt: AT,
    withdrawal: null,
    ...over,
  };
}
const mark = { kind: 'outside-landscape', answerText: null } as const;
const withdrawn = (seq: number) =>
  ({
    withdrawal: { seq, principalId: `prn_${'0'.repeat(26)}`, handle: 'du', createdAt: AT },
  }) as const;

let relationNumber = 0;
function relation(
  type: RelationType,
  from: string,
  to: string,
  over: Partial<RelationRecord> = {},
): RelationRecord {
  return {
    id: relationId(++relationNumber),
    projectId: PROJECT,
    type,
    fromRef: from as RelationRecord['fromRef'],
    toRef: to as RelationRecord['toRef'],
    status: 'accepted',
    endpointState: 'ok',
    tier: 'semantic',
    confidence: 0.9,
    version: 1,
    attrs: {},
    fromFp: null,
    toFp: null,
    createdAt: AT,
    updatedAt: AT,
    ...over,
  };
}

/** The ids that count and touch the pairs ending at a ref. */
const idsAt = (answers: SubjectAnswers, at: string) => answers.at(at).map((a) => a.id);
/** A claim that showed these, uncut. */
const view = (shownAnswers: readonly string[] | null, claimedSeq = 0) => ({
  claimedSeq,
  shownAnswers,
  wholeAnswers: shownAnswers,
});

describe('the answers that count', () => {
  it('are notes and live marks on what the head still holds, oldest first', async () => {
    const ix = await landscape();
    const call = ref('Call_Druck');
    const later = row(ix, call, 'call-target-unknown', { answerText: 'Doch nicht.', seq: 900 });
    const note = row(ix, call, 'call-target-unknown');
    const outside = row(ix, POOL, 'black-box-partner', mark);
    const gone = row(ix, call, 'call-target-unknown', { ...mark, ...withdrawn(800) });
    const rows = [
      later,
      note,
      outside,
      gone,
      // From before migration 0026: given on the promise that it stays with the export.
      row(ix, call, null, { subjectVersion: null }),
      row(ix, call, null),
      // The element is not the one that was asked about, or is unknown.
      row(ix, call, 'call-target-unknown', { subjectVersion: 'f'.repeat(64) }),
      row(ix, ref('Msg_Auftrag'), 'amendment-conflict'),
      row(ix, ref('Call_Weg'), 'call-target-unknown'),
      // Notes S5b reads at the relation or placement, and what reaches no agent.
      row(ix, { type: 'relation', id: `rel_${'0'.repeat(26)}` }, 'held'),
      row(ix, { type: 'placement', id: `plc_${'0'.repeat(26)}` }, 'held'),
      row(ix, { type: 'model', id: 'logistik/versand' }, 'descriptive-model'),
      row(ix, { type: 'step', id: 'step-versand' }, 'step-without-process'),
      row(ix, { type: 'value-chain', id: 'main' }, 'extractor-loss'),
    ];
    const answers = new SubjectAnswers(ix, rows, []);
    expect(answers.counting.map((a) => a.id)).toEqual([note.id, outside.id, later.id]);
    expect(answers.counting[0]).toEqual({
      id: note.id,
      subject: at('Call_Druck'),
      questionKind: 'call-target-unknown',
      question: 'Frage?',
      text: 'Antwort.',
      outside: false,
      seq: note.seq,
      at: AT,
    });
    expect(answers.counting[1]).toMatchObject({ outside: true, text: null });
    expect(NO_ANSWERS.counting).toEqual([]);
    expect(NO_ANSWERS.missed(undefined, { from: at('Call_Druck'), to: at('End_V') })).toBe(false);
  });

  it('end with a change of their element and hold again when it is undone', async () => {
    const before = await landscape();
    const rows = [row(before, ref('Call_Druck'), 'call-target-unknown')];
    const changed = await landscape(0, [['Etikett drucken', 'Beleg drucken']]);
    expect(new SubjectAnswers(changed, rows, []).counting).toEqual([]);
    const elsewhere = await landscape(0, [['Ware packen', 'Ware verpacken']]);
    expect(new SubjectAnswers(elsewhere, rows, []).counting).toHaveLength(1);
    expect(new SubjectAnswers(await landscape(), rows, []).counting).toHaveLength(1);
  });
});

describe('what an answer touches', () => {
  it('is an element, the inner ends of a pool, a process with all its elements', async () => {
    const ix = await landscape();
    const element = row(ix, ref('Task_Zoll'), 'message-partner-missing');
    const pool = row(ix, POOL, 'black-box-partner');
    const whole = row(ix, process('P_Versand'), 'undocumented-process');
    const answers = new SubjectAnswers(ix, [element, pool, whole], []);
    expect(idsAt(answers, at('Task_Zoll'))).toEqual([element.id, whole.id]);
    expect(idsAt(answers, at('Task_Senden'))).toEqual([pool.id, whole.id]);
    expect(idsAt(answers, at('Task_Status'))).toEqual([pool.id, whole.id]);
    expect(idsAt(answers, at('P_Versand'))).toEqual([whole.id]);
    expect(idsAt(answers, 'archiv/notiz#Notizablage')).toEqual([]);
    // Either end, and an answer that touches both once.
    const zoll = { from: at('Task_Zoll'), to: 'archiv/notiz#Notizablage' };
    expect(answers.ofPair(zoll).map((a) => a.id)).toEqual([element.id, whole.id]);
    expect(answers.ofPair({ from: zoll.to, to: zoll.from }).map((a) => a.id)).toEqual([
      element.id,
      whole.id,
    ]);
    expect(answers.ofPair({ from: at('Start_V'), to: at('End_V') })).toHaveLength(1);
    expect(answers.ofModel('logistik/versand')).toHaveLength(3);
    expect(answers.ofModel('archiv/notiz')).toEqual([]);
    expect(answers.ofProcess(at('P_Versand')).map((a) => a.id)).toEqual([
      element.id,
      pool.id,
      whole.id,
    ]);
    // So each bears on where the process belongs.
    expect(answers.idsByProcess()).toEqual(
      new Map([[at('P_Versand'), [element.id, pool.id, whole.id]]]),
    );
    for (const r of [element, pool, whole]) {
      expect([...answers.processesOf([r.id])], r.subjectId).toEqual([at('P_Versand')]);
    }
    expect(answers.touchingProcess(at('P_Versand'))).toBe(true);
    expect(answers.touchingProcess('archiv/notiz#P_Notiz')).toBe(false);
  });

  it('leaves the pairs alone where the question asks for a step', async () => {
    const ix = await landscape();
    const p = process('P_Versand');
    const rows = [row(ix, p, 'process-without-step'), row(ix, p, 'placement-unsure', mark)];
    const answers = new SubjectAnswers(ix, rows, []);
    expect(answers.counting).toHaveLength(2);
    expect(answers.at(at('Task_Zoll'))).toEqual([]);
    expect(answers.at(at('P_Versand'))).toEqual([]);
    expect(answers.ofModel('logistik/versand')).toEqual([]);
    for (const r of rows) expect(answers.touches(r.id).size).toBe(0);
    expect(answers.ofProcess(at('P_Versand'))).toHaveLength(2);
    expect([...answers.processesOf(rows.map((r) => r.id))]).toEqual([at('P_Versand')]);
    // Nor do they answer what an agent found missing at the same process.
    expect(answers.unseenAtGap(undefined, gapAt('P_Versand'))).toBe(false);
  });

  it('is every copy where the question is which copy counts', async () => {
    const ix = await landscape(2);
    const first: OpenQuestionSubject = { type: 'process', id: druck('P_Druck') };
    const which = row(ix, first, 'duplicate-process-id');
    const answers = new SubjectAnswers(ix, [which], []);
    for (const end of [druck('P_Druck'), druck('Task_Melden'), kopie('P_Druck'), kopie('End_D')]) {
      expect(idsAt(answers, end), end).toEqual([which.id]);
    }
    expect(answers.ofModel('werk/kopie')).toHaveLength(1);
    expect(answers.ofProcess(kopie('P_Druck'))).toHaveLength(1);
    // Another question about the first copy is about that one alone.
    const own = new SubjectAnswers(ix, [row(ix, first, 'undocumented-process')], []);
    expect(own.at(kopie('Task_Melden'))).toEqual([]);
    expect(own.ofModel('werk/kopie')).toEqual([]);
  });

  it('is known for a withdrawn mark, too, but not for a row that does not hold', async () => {
    const ix = await landscape();
    const back = row(ix, POOL, 'black-box-partner', { ...mark, ...withdrawn(700) });
    const old = row(ix, POOL, 'black-box-partner', { ...mark, subjectVersion: 'f'.repeat(64) });
    const answers = new SubjectAnswers(ix, [back, old], []);
    expect(answers.counting).toEqual([]);
    expect(answers.touches(back.id).has(at('Task_Senden'))).toBe(true);
    expect(answers.touches(old.id).size).toBe(0);
    // Its process, too, which no answer bears on any more, but did before the withdrawal.
    expect([...answers.processesOf([back.id])]).toEqual([at('P_Versand')]);
    expect(answers.processesOf([old.id]).size).toBe(0);
    expect(answers.idsByProcess().size).toBe(0);
    expect(answers.touchingProcess(at('P_Versand'))).toBe(false);
    expect(
      [back.seq - 1, back.seq, 699, 700].map((seq) =>
        answers.processBlockedAt(undefined, at('P_Versand'), seq),
      ),
    ).toEqual([false, true, true, false]);
  });
});

describe('what an owner’s rule leaves to people', () => {
  const zoll = { from: at('Task_Zoll'), to: 'archiv/notiz#Notizablage' };
  /** Whether each view leaves the pair, and the process's placement, to people. */
  const left = (answers: SubjectAnswers, ...shown: (readonly string[] | null)[]) =>
    shown.map((ids) => [
      answers.blocks(view(ids), zoll),
      answers.blocksProcess(view(ids), at('P_Versand')),
    ]);

  it('is no pair of a process somebody described, once the claim showed the note', async () => {
    const ix = await landscape();
    const first = row(ix, process('P_Versand'), 'undocumented-process');
    const answers = new SubjectAnswers(ix, [first], []);
    expect(left(answers, null, ['oqa_other'], [first.id])).toEqual([
      [true, true],
      [true, true],
      [false, false],
    ]);
    // Shown, but cut to size: nobody judged with the rest. Unknown for a claim from before.
    for (const wholeAnswers of [[], null, undefined]) {
      const cut = { ...view([first.id]), wholeAnswers };
      expect(answers.blocks(cut, zoll)).toBe(true);
      expect(answers.blocksProcess(cut, at('P_Versand'))).toBe(true);
      expect(answers.blockedAt(cut, zoll, first.seq)).toBe(true);
      expect(answers.processBlockedAt(cut, at('P_Versand'), first.seq)).toBe(true);
      // It was shown all the same: nobody has to judge the pair again.
      expect(answers.missed(cut, zoll)).toBe(false);
    }
    // No claim: an ad-hoc proposal, or the rule tier's.
    expect(answers.blocks(undefined, zoll)).toBe(true);
    expect(answers.blocksProcess(undefined, at('P_Versand'))).toBe(true);
    // What another agent proposes without a claim is still one more word to be judged with.
    expect(answers.touchingProcess(at('P_Versand'))).toBe(true);
    expect(answers.describes(zoll)).toBe(true);
    expect(answers.describesProcess(at('P_Versand'))).toBe(true);
    // A later one counts as well, until a claim showed both.
    const second = row(ix, process('P_Versand'), 'undocumented-process', { seq: 900 });
    const both = new SubjectAnswers(ix, [first, second], []);
    expect(left(both, [first.id], [second.id], [first.id, second.id])).toEqual([
      [true, true],
      [true, true],
      [false, false],
    ]);
    // As it was before the second one was given, and after.
    const seen = view([first.id]);
    expect([899, 900].map((seq) => both.blockedAt(seen, zoll, seq))).toEqual([false, true]);
    expect([899, 900].map((seq) => both.processBlockedAt(seen, at('P_Versand'), seq))).toEqual([
      false,
      true,
    ]);
    expect(both.blockedAt(undefined, zoll, first.seq)).toBe(true);
    expect(both.blockedAt(undefined, zoll, first.seq - 1)).toBe(false);
  });

  it('is every other answer, also one the claim showed', async () => {
    const ix = await landscape();
    const element = row(ix, ref('Task_Zoll'), 'message-partner-missing');
    const pool = row(ix, POOL, 'black-box-partner');
    const outside = row(ix, process('P_Versand'), 'undocumented-process', mark);
    for (const r of [element, outside]) {
      const answers = new SubjectAnswers(ix, [r], []);
      expect(left(answers, [r.id]), r.subjectId).toEqual([[true, true]]);
      expect(answers.describes(zoll), r.subjectId).toBe(false);
    }
    const atPool = new SubjectAnswers(ix, [pool], []);
    expect(atPool.blocks(view([pool.id]), { from: at('Task_Senden'), to: zoll.to })).toBe(true);
    expect(atPool.blocksProcess(view([pool.id]), at('P_Versand'))).toBe(true);
    // Beside a description the claim showed, too.
    const whole = row(ix, process('P_Versand'), 'undocumented-process');
    const answers = new SubjectAnswers(ix, [element, whole], []);
    expect(left(answers, [element.id, whole.id])).toEqual([[true, true]]);
  });

  it('is about a process whatever asks for more than what it does', async () => {
    const ix = await landscape();
    const passes = OpenQuestionKind.options.filter((kind) => {
      const r = row(ix, process('P_Versand'), kind);
      const answers = new SubjectAnswers(ix, [r], []);
      expect(answers.blocksProcess(view(null), at('P_Versand')), kind).toBe(true);
      return !answers.blocksProcess(view([r.id]), at('P_Versand'));
    });
    expect(passes).toEqual(['undocumented-process']);
    // Nor what the question asks of an element.
    const r = row(ix, ref('Task_Zoll'), 'undocumented-process');
    expect(new SubjectAnswers(ix, [r], []).blocks(view([r.id]), zoll)).toBe(true);
  });

  it('is nothing once an answer is withdrawn or its process changed', async () => {
    const ix = await landscape();
    const back = row(ix, ref('Task_Zoll'), 'message-partner-missing', {
      ...mark,
      ...withdrawn(700),
    });
    const whole = row(ix, process('P_Versand'), 'undocumented-process');
    expect(left(new SubjectAnswers(ix, [back], []), null, [back.id])).toEqual([
      [false, false],
      [false, false],
    ]);
    const renamed = await landscape(0, [['name="Versand"', 'name="Retoure"']]);
    const answers = new SubjectAnswers(renamed, [whole], []);
    expect(left(answers, null)).toEqual([[false, false]]);
    expect(answers.describes(zoll)).toBe(false);
  });
});

describe('an outside mark whose partner is in the landscape after all', () => {
  /** Whether a mark on the subject still counts beside these relations. */
  const counts = (
    ix: FactsIndex,
    subject: OpenQuestionSubject,
    kind: OpenQuestionKind,
    relations: RelationRecord[],
  ) => new SubjectAnswers(ix, [row(ix, subject, kind, mark)], relations).counting.length === 1;
  const other = druck('Task_Melden');

  it('speaks no more, on neither side of the comparison; a note still does', async () => {
    const ix = await landscape(1);
    const linked = [relation('message', at('Task_Zoll'), other)];
    const own = row(ix, ref('Task_Zoll'), 'message-partner-missing', mark);
    const pair = { from: at('Task_Zoll'), to: at('End_V') };
    expect(new SubjectAnswers(ix, [own], []).missed(view(null), pair)).toBe(true);
    const after = new SubjectAnswers(ix, [own], linked);
    expect(after.counting).toEqual([]);
    expect(after.missed(view(null), pair)).toBe(false);
    expect(after.missed(view([own.id]), pair)).toBe(false);
    const note = row(ix, ref('Task_Zoll'), 'message-partner-missing');
    expect(new SubjectAnswers(ix, [note], linked).counting).toHaveLength(1);
  });

  it('needs an accepted relation to another process, in the direction asked about', async () => {
    const ix = await landscape(1);
    const zoll = ref('Task_Zoll');
    const kind = 'message-partner-missing';
    expect(counts(ix, zoll, kind, [relation('message', at('Task_Zoll'), other)])).toBe(false);
    for (const r of [
      relation('message', at('Task_Zoll'), other, { status: 'proposed' }),
      relation('message', at('Task_Zoll'), other, { status: 'held' }),
      relation('message', at('Task_Zoll'), other, { endpointState: 'missing' }),
      relation('message', other, at('Task_Zoll')),
      relation('message', at('Task_Zoll'), at('Task_Status')),
      relation('call', at('Task_Zoll'), druck('P_Druck')),
    ]) {
      expect(counts(ix, zoll, kind, [r]), JSON.stringify(r)).toBe(true);
    }
  });

  it("needs every flow of a pool linked, and no parent's call for a partner", async () => {
    const ix = await landscape(1);
    const out = relation('message', at('Task_Senden'), other);
    const back = relation('message', other, at('Task_Status'));
    expect(counts(ix, POOL, 'black-box-partner', [out])).toBe(true);
    expect(counts(ix, POOL, 'black-box-partner', [back])).toBe(true);
    expect(counts(ix, POOL, 'black-box-partner', [out, back])).toBe(false);
    const whole = process('P_Versand');
    const parent = relation('call', other, at('P_Versand'));
    expect(counts(ix, whole, 'missing-info', [parent])).toBe(true);
    expect(counts(ix, whole, 'missing-info', [out])).toBe(false);
    // „Wie hängt es zusammen?“: a call answers that, too.
    expect(counts(ix, whole, 'isolated-process', [parent])).toBe(false);
  });

  it('is found by a call target a head process has, imported since', async () => {
    const call = ref('Call_Druck');
    expect(counts(await landscape(0), call, 'call-target-unknown', [])).toBe(true);
    expect(counts(await landscape(1), call, 'call-target-unknown', [])).toBe(false);
    const called = relation('call', at('Call_Druck'), 'archiv/notiz#Notizablage');
    expect(counts(await landscape(0), call, 'call-target-unknown', [called])).toBe(false);
    expect(counts(await landscape(0), call, 'missing-info', [called])).toBe(false);
  });

  it('does not end a mark on a question about something else', async () => {
    const ix = await landscape(1);
    const linked = [
      relation('message', at('Task_Senden'), other),
      relation('call', other, at('P_Versand')),
    ];
    for (const kind of ['undocumented-process', 'unlabelled-boundary'] as const) {
      expect(counts(ix, process('P_Versand'), kind, linked), kind).toBe(true);
    }
  });
});

describe('what a claim missed', () => {
  const pair = { from: at('Task_Zoll'), to: 'archiv/notiz#Notizablage' };

  it('is every counting answer it did not show; null shows none', async () => {
    const ix = await landscape();
    const a = row(ix, ref('Task_Zoll'), 'message-partner-missing');
    const b = row(ix, process('P_Versand'), 'undocumented-process');
    const answers = new SubjectAnswers(ix, [a, b], []);
    expect(answers.missed(view([a.id, b.id]), pair)).toBe(false);
    expect(answers.missed(view([b.id]), pair)).toBe(true);
    expect(answers.missed(view(null), pair)).toBe(true);
    expect(answers.missed(undefined, pair)).toBe(true);
    // Whatever its seq: a claim of an older server is newer than the answer and showed none.
    expect(answers.missed(view(null, 1_000_000), pair)).toBe(true);
    // Another element's answer is no matter of this pair.
    const elsewhere = new SubjectAnswers(ix, [row(ix, POOL, 'black-box-partner')], []);
    expect(elsewhere.missed(view(null), pair)).toBe(false);
  });

  it('is a mark it showed that was withdrawn since, never one withdrawn before', async () => {
    const ix = await landscape();
    const kind = 'message-partner-missing';
    const gone = row(ix, ref('Task_Zoll'), kind, { ...mark, ...withdrawn(500) });
    const answers = new SubjectAnswers(ix, [gone], []);
    expect(answers.missed(view([gone.id]), pair)).toBe(true);
    expect(answers.missed(view(null), pair)).toBe(false);
    // Set again it is a new answer.
    const again = row(ix, ref('Task_Zoll'), kind, { ...mark, seq: 501 });
    const both = new SubjectAnswers(ix, [gone, again], []);
    expect(both.missed(view([gone.id]), pair)).toBe(true);
    expect(both.missed(view([again.id]), pair)).toBe(false);
    // An answer whose element changed is judged again for its facts.
    const old = { ...gone, subjectVersion: 'f'.repeat(64) };
    expect(new SubjectAnswers(ix, [old], []).missed(view([gone.id]), pair)).toBe(false);
  });

  it('is, against another claim, only what that one knew', async () => {
    const ix = await landscape();
    const kind = 'message-partner-missing';
    const known = row(ix, ref('Task_Zoll'), kind);
    const late = row(ix, ref('Task_Zoll'), kind);
    const gone = row(ix, ref('Task_Zoll'), kind, { ...mark, ...withdrawn(500) });
    const answers = new SubjectAnswers(ix, [known, late, gone], []);
    expect(answers.missed(view(null), pair, view([known.id]))).toBe(true);
    expect(answers.missed(view([known.id]), pair, view([known.id]))).toBe(false);
    expect(answers.missed(view([known.id, gone.id]), pair, view([known.id]))).toBe(true);
    expect(answers.missed(view([known.id]), pair, view([known.id, gone.id]))).toBe(false);
  });

  it('is, for its lease, only what was said or withdrawn after it', async () => {
    const ix = await landscape();
    const kind = 'message-partner-missing';
    const note = row(ix, ref('Task_Zoll'), kind, { seq: 300 });
    const gone = row(ix, ref('Task_Zoll'), kind, { ...mark, seq: 301, ...withdrawn(500) });
    const answers = new SubjectAnswers(ix, [note, gone], []);
    expect(answers.missedSince(view(null, 299), pair)).toBe(true);
    // Not shown for another reason, a pair beyond the claim's bound: nothing new.
    expect(answers.missedSince(view(null, 300), pair)).toBe(false);
    expect(answers.missedSince(view([note.id, gone.id], 400), pair)).toBe(true);
    expect(answers.missedSince(view([note.id], 400), pair)).toBe(false);
  });

  it('is, at a gap, what people say at its subject or across a message flow of its pool', async () => {
    const ix = await landscape();
    const inside = row(ix, ref('Task_Senden'), 'missing-info');
    const answers = new SubjectAnswers(ix, [inside], []);
    expect(answers.unseenAtGap(view(null), gapAt('Task_Senden'))).toBe(true);
    expect(answers.unseenAtGap(view(null), gapAt('Pool_Spediteur'))).toBe(true);
    expect(answers.unseenAtGap(view([inside.id]), gapAt('Task_Senden'))).toBe(false);
    for (const elsewhere of ['Task_Status', 'P_Versand', 'Task_Packen']) {
      expect(answers.unseenAtGap(view(null), gapAt(elsewhere)), elsewhere).toBe(false);
    }
    const pool = row(ix, POOL, 'black-box-partner', mark);
    const marked = new SubjectAnswers(ix, [pool], []);
    expect(marked.unseenAtGap(view(null), gapAt('Task_Status'))).toBe(true);
    expect(marked.shownAtGap(view([pool.id]), view(null), gapAt('Task_Status'))).toBe(true);
    expect(marked.shownAtGap(view([pool.id]), view([pool.id]), gapAt('Task_Status'))).toBe(false);
    expect(marked.shownAtGap(view(null), view(null), gapAt('Task_Status'))).toBe(false);
    const back = new SubjectAnswers(ix, [{ ...pool, ...withdrawn(900) }], []);
    expect(back.shownAtGap(view([pool.id]), view(null), gapAt('Task_Status'))).toBe(false);
    expect(back.unseenAtGap(view([pool.id]), gapAt('Task_Status'))).toBe(true);
  });
});
