/**
 * What an answer keeps of its question (M6 S7 step 1): `subjectVersion` per
 * subject type, what changes it and what must not, that it changes exactly
 * when a question that offers the outside mark is asked again under a new id,
 * and the cut of a long question. On two small models: a shipping process
 * with a call and a send task, whose file also holds a pool without a
 * process, and a second model beside it.
 */
import { OpenQuestionSubjectType, type OpenQuestionSubject } from '@analyzr/contracts';
import { describe, expect, it } from 'vitest';

import { OpenQuestionIndex } from '../../src/domain/open-questions/model.ts';
import { buildOpenQuestions } from '../../src/domain/open-questions/read-model.ts';
import { MAX_ASKED_CHARS, askedText, subjectVersion } from '../../src/domain/subject-answers.ts';
import { libraryInput } from '../support/open-questions.ts';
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

async function version(
  subject: OpenQuestionSubject,
  ...edits: readonly (readonly [string, string])[]
): Promise<string | null> {
  return subjectVersion(new OpenQuestionIndex(await read(edits)), subject);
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
      (type) => subjectVersion(ix, { type, id: ids[type] }) !== null,
    );
    expect(versioned).toEqual(['ref', 'process']);
    const digests = [ref('Call_Druck'), ref('Task_Zoll'), process('P_Versand'), POOL].map((s) =>
      subjectVersion(ix, s),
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
    expect(subjectVersion(new OpenQuestionIndex(other), ref('Call_Druck'))).toBe(call);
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
    expect(subjectVersion(ix, { type: 'ref', id: 'weg/weg#Task' })).toBeNull();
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
          .map((q) => [`${q.kind} ${q.subject.id}`, [q.id, subjectVersion(index, q.subject)]]),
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
