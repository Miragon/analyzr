/**
 * Processes named exactly like an empty subprocess, a pool without a process
 * or a call without a target (M6 §3.12, step 2): what is asked, what the
 * question offers first, and that a name alone links nothing.
 */
import path from 'node:path';

import {
  NO_PROCESS_LABEL,
  OpenQuestion,
  type GapKind,
  type OpenQuestionKind,
  type Ref,
} from '@analyzr/contracts';
import { landscapeVariants } from '@analyzr/eval-tools/descriptive';
import { describe, expect, it, vi } from 'vitest';

import { actionRationale, linkPlan, linkSteps } from '../../src/domain/open-questions/actions.ts';
import { toOpenQuestionAnswer } from '../../src/domain/open-questions/answers.ts';
import { buildOpenQuestions } from '../../src/domain/open-questions/read-model.ts';
import {
  OpenQuestionIndex,
  openQuestionId,
  type OpenQuestionInput,
} from '../../src/domain/open-questions/model.ts';
import { FactsIndex } from '../../src/domain/facts-index.ts';
import type { RelationRecord, StoredOpenQuestionAnswer } from '../../src/domain/ports.ts';
import { SubjectAnswers, subjectVersion } from '../../src/domain/subject-answers.ts';
import { CORPUS_DIR } from '../support/corpus.ts';
import { AT, PROJECT, libraryInput, relationId, withoutBoxes } from '../support/open-questions.ts';
import { C7, DEFS, HUMAN } from '../support/open-questions-synthetic.ts';

const SALES = 'vertrieb/verkauf';
const SALES_P = `${SALES}#Verkauf` as Ref;
const SUB = `${SALES}#Sub` as Ref;

/** A sales process with whichever of an empty subprocess, a customer's pool and a call. */
const sales = ({
  sub,
  pool,
  call,
  inside = '',
  flowTo = 'Pool',
  lane = false,
  tasks = 1,
  partner = '',
}: {
  sub?: string;
  pool?: string;
  call?: string;
  inside?: string;
  flowTo?: string;
  /** Whether a lane lists the subprocess. */
  lane?: boolean;
  /** How many tasks send to the flow's end. */
  tasks?: number;
  /** The other end's process: „Kunde“ with one task, whose pool the flow leaves. */
  partner?: string;
}) => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions ${DEFS} ${C7}>
  <bpmn:collaboration id="Collab">
    <bpmn:participant id="Pool_Vertrieb" name="Vertrieb" processRef="Verkauf"/>
    ${pool === undefined ? '' : `<bpmn:participant id="Pool" name="${pool}"/>`}
    ${pool === undefined && flowTo === 'Pool' ? '' : `<bpmn:messageFlow id="Flow" name="Angebot" sourceRef="${partner === '' ? 'Task' : partner}" targetRef="${flowTo}"/>`}
    ${tasks < 2 ? '' : `<bpmn:messageFlow id="Flow2" name="Absage" sourceRef="Task2" targetRef="${flowTo}"/>`}
    ${partner === 'Order' ? '<bpmn:participant id="Pool_Kunde" name="Kunde" processRef="Kauf"/>' : partner === 'Shop' ? '<bpmn:participant id="Shop" name="Laden"/>' : ''}
  </bpmn:collaboration>
  ${partner === 'Order' ? '<bpmn:process id="Kauf" name="Kauf"><bpmn:task id="Order" name="Bestellen"/></bpmn:process>' : ''}
  <bpmn:process id="Verkauf" name="Verkauf" isExecutable="true">
    ${lane ? '<bpmn:laneSet id="Lanes"><bpmn:lane id="Lane" name="Innendienst"><bpmn:flowNodeRef>Sub</bpmn:flowNodeRef></bpmn:lane></bpmn:laneSet>' : ''}
    <bpmn:task id="Task" name="Angebot schreiben"/>
    ${tasks < 2 ? '' : '<bpmn:task id="Task2" name="Absagen"/>'}
    ${sub === undefined ? '' : `<bpmn:subProcess id="Sub" name="${sub}">${inside}</bpmn:subProcess>`}
    ${call === undefined ? '' : `<bpmn:callActivity id="Call" name="${call}"/>`}
  </bpmn:process>
</bpmn:definitions>`;

/** A process with a name of its own, its pool's and its file's (the model's). */
const other = (id: string, name: string, pool?: string) => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions ${DEFS}>
  ${pool === undefined ? '' : `<bpmn:collaboration id="C_${id}"><bpmn:participant id="Pool_${id}" name="${pool}" processRef="${id}"/></bpmn:collaboration>`}
  <bpmn:process id="${id}" name="${name}"><bpmn:task id="Task_${id}" name="Etwas tun"/></bpmn:process>
</bpmn:definitions>`;

const DUNNING = { key: 'finanzen/mahnwesen', bytes: other('Mahnwesen', 'Mahnwesen') };
const DUNNING_P = 'finanzen/mahnwesen#Mahnwesen' as Ref;

const read = (
  bytes: string,
  ...others: { key: string; bytes: string }[]
): Promise<OpenQuestionInput> => libraryInput([{ key: SALES, bytes }, ...others]);

/** Gives models names of their own, as an upload does. */
const named = (input: OpenQuestionInput, names: Record<string, string>): OpenQuestionInput => ({
  ...input,
  models: new Map(
    [...input.models].map(([key, head]) => [key, { ...head, name: names[key] ?? head.name }]),
  ),
});

function relation(
  n: number,
  from: Ref,
  to: Ref,
  over: Partial<RelationRecord> = {},
): RelationRecord {
  return {
    id: relationId(500 + n),
    projectId: PROJECT,
    type: 'manual',
    fromRef: from,
    toRef: to,
    status: 'accepted',
    endpointState: 'ok',
    tier: 'manual',
    confidence: null,
    version: 1,
    attrs: {},
    fromFp: null,
    toFp: null,
    createdAt: AT,
    updatedAt: AT,
    ...over,
  };
}
const withRelations = (input: OpenQuestionInput, ...more: RelationRecord[]) => ({
  ...input,
  relations: [...input.relations, ...more],
});

/** An agent's no-link from the subprocess to the dunning process. */
const noLink = (reason: string) =>
  ({
    id: `nlk_${'0'.repeat(25)}1`,
    projectId: PROJECT,
    type: 'call',
    fromRef: SUB,
    toRef: DUNNING_P,
    reason,
    handle: 'agent:claude',
    seq: 301,
  }) as unknown as OpenQuestionInput['noLinks'][number];

/** What an agent found missing, at the subprocess or elsewhere. */
const gap = (kind: GapKind, subject: Ref = SUB, text = 'Unklar.') => ({
  modelKey: SALES,
  subject,
  kind,
  text,
  handle: 'agent:claude',
  seq: 300,
  view: { claimedSeq: 299, shownAnswers: null },
});

const at = (input: OpenQuestionInput, kind: OpenQuestionKind) =>
  buildOpenQuestions(input).items.filter((q) => q.kind === kind);
const asked = (input: OpenQuestionInput) => at(input, 'same-name-process');
function one(input: OpenQuestionInput, kind: OpenQuestionKind = 'same-name-process'): OpenQuestion {
  const found = at(input, kind);
  expect(found, kind).toHaveLength(1);
  return OpenQuestion.parse(found[0]);
}
/** The no (or a note) of a person to an item, as the server stores it. */
const answered = (
  input: OpenQuestionInput,
  q: OpenQuestion,
  over: Partial<StoredOpenQuestionAnswer> = {},
): OpenQuestionInput => ({
  ...input,
  answers: [
    ...input.answers,
    {
      id: `oqa_${'0'.repeat(25)}1`,
      projectId: PROJECT,
      questionId: q.id,
      subjectType: q.subject.type,
      subjectId: q.subject.id,
      questionKind: q.kind,
      questionText: q.text,
      subjectVersion: subjectVersion(new FactsIndex(input.projectFacts), q),
      kind: 'outside-landscape',
      text: null,
      noteAssertionId: null,
      principalId: HUMAN,
      sourceKind: 'human',
      seq: 1000,
      answerText: null,
      handle: 'owner',
      createdAt: AT,
      withdrawal: null,
      ...over,
    },
  ],
});
const lines = (q: OpenQuestion) =>
  q.actions.map(
    (a) =>
      `${a.type}${a.primary ? '*' : ''} ${a.label}` +
      (a.target ? ` → ${a.target}` : '') +
      (a.sameName ? ` [${a.sameName.join(' ')}]` : ''),
  );

describe('an empty subprocess named like a process', () => {
  it('is asked about, with a yes that needs no picker and a no', async () => {
    const input = await read(sales({ sub: 'Mahnwesen' }), DUNNING);
    const q = one(input);
    expect(q).toMatchObject({
      source: 'signal',
      group: 'ask',
      state: 'open',
      subject: { type: 'ref', id: SUB },
      subjectLabel: 'Teilprozess „Mahnwesen“ in „Vertrieb“',
      text: 'Steht der Teilprozess für den Prozess „Mahnwesen“?',
      detail:
        'Der Teilprozess hat im Modell keinen Inhalt; oft steht so einer für ein anderes ' +
        'Diagramm. Der Prozess „Mahnwesen“ heißt genauso wie der Teilprozess.',
      modelKeys: [DUNNING.key, SALES],
      refs: [DUNNING_P, SUB],
    });
    // Agents see the subprocess, so they get to see what people say about it.
    expect(q).not.toHaveProperty('agentsNever');
    expect(lines(q)).toEqual([
      `link* Ja, verknüpfen → ${DUNNING_P} [${DUNNING_P}]`,
      'outside Nein, steht nicht dafür',
      'note Notiz hinzufügen',
    ]);
    expect(q.actions[0]?.exclude).toEqual([SALES_P]);
  });

  it('links the subprocess itself to the other', async () => {
    const input = await read(sales({ sub: 'Mahnwesen' }), DUNNING);
    const { index, items } = buildOpenQuestions(input);
    const q = items.find((x) => x.kind === 'same-name-process');
    const action = q?.actions[0];
    if (!q || !action) throw new Error('not asked');
    const plan = linkPlan(index, q, action, { targets: [DUNNING_P] });
    if (!plan.ok) throw new Error(plan.message);
    expect(linkSteps(index, q, action, plan.pairs)).toEqual([
      {
        kind: 'manual',
        pair: expect.objectContaining({ from: SUB, to: DUNNING_P }) as unknown,
      },
    ]);
  });

  it('is not asked about once its process leads to the other', async () => {
    const input = await read(sales({ sub: 'Mahnwesen' }), DUNNING);
    const inDunning = 'finanzen/mahnwesen#Task_Mahnwesen' as Ref;
    for (const r of [
      relation(1, SALES_P, DUNNING_P),
      // From and to whichever elements, of whichever type.
      relation(2, `${SALES}#Task` as Ref, inDunning, { type: 'trigger' }),
    ])
      expect(asked(withRelations(input, r))).toEqual([]);
    for (const r of [
      relation(1, SALES_P, DUNNING_P, { status: 'proposed' }),
      relation(1, SALES_P, DUNNING_P, { status: 'rejected' }),
      relation(1, SALES_P, DUNNING_P, { endpointState: 'missing' }),
      relation(1, DUNNING_P, SALES_P),
    ])
      expect(asked(withRelations(input, r))).toHaveLength(1);
  });

  it('is found by the name of the process, its pool or its model, and names the process', async () => {
    const texts = (input: OpenQuestionInput) =>
      asked(input).map((q) => [q.text, q.detail?.split('Diagramm. ')[1]]);
    const text = async (name: string, ...others: { key: string; bytes: string }[]) =>
      texts(named(await read(sales({ sub: name }), ...others), { [key]: 'Einkauf' }));
    const key = 'finanzen/p';
    expect(await text('MAHN-WESEN', { key, bytes: other('P', 'Mahn wesen') })).toEqual([
      [
        'Steht der Teilprozess für den Prozess „Mahn wesen“?',
        'Der Prozess „Mahn wesen“ im Modell „Einkauf“ heißt genauso wie der Teilprozess.',
      ],
    ]);
    // By the name people read of it everywhere, not by the one that matches.
    expect(await text('Mahnwesen', { key, bytes: other('P', 'Mahnung', 'Mahnwesen') })).toEqual([
      [
        'Steht der Teilprozess für den Prozess „Mahnung“?',
        'Der Pool des Prozesses „Mahnung“ im Modell „Einkauf“ heißt genauso wie der Teilprozess.',
      ],
    ]);
    // Part of a name is no name.
    expect(await text('Mahnwesen', { key, bytes: other('P', 'Mahnwesen Ausland') })).toEqual([]);

    const model = named(await read(sales({ sub: 'Mahnwesen' }), { key, bytes: other('P', 'P1') }), {
      [key]: 'Mahnwesen',
    });
    expect(texts(model)).toEqual([
      [
        'Steht der Teilprozess für den Prozess „P1“?',
        'Das Modell des Prozesses „P1“ heißt genauso wie der Teilprozess.',
      ],
    ]);
    // Two processes in the file: its name is neither's.
    const two = other('P', 'P1').replace(
      '</bpmn:definitions>',
      '<bpmn:process id="P2" name="P2"><bpmn:task id="T2"/></bpmn:process></bpmn:definitions>',
    );
    expect(
      asked(
        named(await read(sales({ sub: 'Mahnwesen' }), { key, bytes: two }), { [key]: 'Mahnwesen' }),
      ),
    ).toEqual([]);
  });

  it('is asked about with a picker where two or three have the name, not where more do', async () => {
    const copy = (n: number) => ({
      key: `land-${n}/mahnwesen`,
      bytes: other(`Mahnwesen_${n}`, 'Mahnwesen'),
    });
    const two = named(await read(sales({ sub: 'Mahnwesen' }), copy(1), copy(2)), {
      'land-1/mahnwesen': 'Mahnwesen Inland',
      'land-2/mahnwesen': 'Mahnwesen Ausland',
    });
    const q = one(two);
    expect(q.text).toBe('Steht der Teilprozess für einen der gleichnamigen Prozesse?');
    expect(q.detail).toContain(
      '2 Prozesse in den Modellen „Mahnwesen Inland“ und „Mahnwesen Ausland“ heißen genauso wie ' +
        'der Teilprozess.',
    );
    const both = 'land-1/mahnwesen#Mahnwesen_1 land-2/mahnwesen#Mahnwesen_2';
    expect(lines(q)).toEqual([
      `link* Ja, verknüpfen mit … [${both}]`,
      'outside Nein, steht nicht dafür',
      'note Notiz hinzufügen',
    ]);
    expect(
      one(await read(sales({ sub: 'Mahnwesen' }), copy(1), copy(2), copy(3))).detail,
    ).toContain('3 Prozesse heißen genauso wie der Teilprozess.');
    expect(
      asked(await read(sales({ sub: 'Mahnwesen' }), copy(1), copy(2), copy(3), copy(4))),
    ).toEqual([]);
  });

  it('is asked again when the processes of the name change or it gets another name', async () => {
    const first = one(await read(sales({ sub: 'Mahnwesen' }), DUNNING));
    const moved = one(
      await read(sales({ sub: 'Mahnwesen', call: 'Etwas anderes' }), DUNNING, {
        key: 'lager/versand',
        bytes: other('Versand', 'Versand'),
      }),
    );
    expect(moved.id).toBe(first.id);
    const more = one(
      await read(sales({ sub: 'Mahnwesen' }), DUNNING, {
        key: 'land/mahnwesen',
        bytes: other('Mahnwesen_2', 'Mahnwesen'),
      }),
    );
    expect(more.id).not.toBe(first.id);
    // Another name of the same process.
    const pooled = { ...DUNNING, bytes: other('Mahnwesen', 'Mahnwesen', 'Inkasso') };
    const [before, renamed] = [
      one(await read(sales({ sub: 'Mahnwesen' }), pooled)),
      one(await read(sales({ sub: 'Inkasso' }), pooled)),
    ];
    expect(renamed.actions[0]?.target).toBe(before.actions[0]?.target);
    expect(renamed.id).not.toBe(before.id);
  });

  it('links no other process, and accepts no proposal unseen', async () => {
    const COLLECT = 'finanzen/inkasso#Inkasso' as Ref;
    const input = await read(sales({ sub: 'Mahnwesen' }), DUNNING, {
      key: 'finanzen/inkasso',
      bytes: other('Inkasso', 'Inkasso'),
    });
    const { index, items } = buildOpenQuestions(input);
    const q = items.find((x) => x.kind === 'same-name-process');
    const action = q?.actions[0];
    if (!q || !action) throw new Error('not asked');
    expect(linkPlan(index, q, action, { targets: [COLLECT] })).toMatchObject({
      ok: false,
      reason: 'action-not-offered',
    });

    // An agent's proposal of another process changes nothing here, and a yes leaves it open.
    const proposed = { type: 'call', tier: 'semantic', confidence: 0.6 } as const;
    const elsewhere = relation(1, SUB, COLLECT, { ...proposed, status: 'proposed' });
    const beside = withRelations(input, elsewhere);
    expect(one(beside).actions[0]).toEqual(action);
    const again = buildOpenQuestions(beside);
    const plan = linkPlan(again.index, q, action, { targets: [DUNNING_P] });
    if (!plan.ok) throw new Error(plan.message);
    expect(linkSteps(again.index, q, action, plan.pairs)).toMatchObject([{ kind: 'manual' }]);
    // One of this process is decided with the agent's reason in view, not here.
    for (const status of ['proposed', 'held', 'accepted'] as const)
      expect(
        asked(withRelations(input, relation(2, SUB, DUNNING_P, { ...proposed, status }))),
      ).toEqual([]);
    // A person's no to it is the answer, until an end changes; with two of the name, to the one.
    const rejected = { ...proposed, status: 'rejected' } as const;
    expect(asked(withRelations(input, relation(2, SUB, DUNNING_P, rejected)))).toEqual([]);
    const since = relation(2, SUB, DUNNING_P, { ...rejected, endpointState: 'changed' });
    expect(asked(withRelations(input, since))).toHaveLength(1);
    const two = await read(sales({ sub: 'Mahnwesen' }), DUNNING, {
      key: 'land/mahnwesen',
      bytes: other('Mahnwesen_2', 'Mahnwesen'),
    });
    const left = one(withRelations(two, relation(2, SUB, DUNNING_P, rejected)));
    expect(left.id).toBe(one(two).id);
    expect(lines(left)[0]).toBe(
      'link* Ja, verknüpfen → land/mahnwesen#Mahnwesen_2 [land/mahnwesen#Mahnwesen_2]',
    );
    expect(left.refs).not.toContain(DUNNING_P);
    // What it stands for is settled once somebody accepted any process for it.
    expect(asked(withRelations(input, relation(3, SUB, COLLECT, { ...proposed })))).toEqual([]);
  });

  it('asks what an agent reported on it in one item, until a person says no to the name', async () => {
    const input: OpenQuestionInput = {
      ...(await read(sales({ sub: 'Mahnwesen' }), DUNNING)),
      gaps: [
        {
          modelKey: SALES,
          subject: SUB,
          kind: 'unknown-call-target',
          text: 'Die Beschreibung verweist auf ein Diagramm, das hier fehlt.',
          handle: 'agent:claude',
          seq: 300,
          view: { claimedSeq: 299, shownAnswers: null },
        },
      ],
    };
    const q = one(input);
    expect(q.detail).toContain('Laut Agent: Die Beschreibung verweist auf ein Diagramm');
    expect(at(input, 'missing-info')).toEqual([]);
    const no = answered(input, q);
    expect(asked(no).filter((x) => x.state === 'open')).toEqual([]);
    expect(at(no, 'missing-info')).toMatchObject([
      { text: 'Für welchen Prozess steht der Teilprozess „Mahnwesen“?', state: 'open' },
    ]);
  });

  it('tells agents a no in words, never that the partner lies outside', async () => {
    const input = await read(sales({ sub: 'Mahnwesen' }), DUNNING);
    const q = one(input);
    const spoken = (over?: Partial<StoredOpenQuestionAnswer>) => {
      const { projectFacts, answers } = answered(input, q, over);
      return new SubjectAnswers(new FactsIndex(projectFacts), answers, []);
    };
    const no = spoken();
    expect(no.counting).toMatchObject([
      { subject: SUB, question: q.text, text: `${NO_PROCESS_LABEL}.`, outside: false },
    ]);
    expect(spoken({ answerText: 'Das ist das Inkasso.' }).counting).toMatchObject([
      { text: `${NO_PROCESS_LABEL}. Das ist das Inkasso.`, outside: false },
    ]);
    // It touches the pairs of the subprocess, so what agents judged without it is out of date.
    const pair = { from: SUB, to: DUNNING_P };
    expect(no.ofPair(pair)).toHaveLength(1);
    expect(no.missed({ claimedSeq: 999, shownAnswers: null }, pair)).toBe(true);
    expect(no.ofPair({ from: `${SALES}#Task`, to: DUNNING_P })).toEqual([]);
    // One given while agents never saw the subprocess has no version: it stays with the export.
    expect(spoken({ subjectVersion: null }).counting).toEqual([]);
  });

  it('keeps a no that can be taken back for as long as agents hear it', async () => {
    const input = await read(sales({ sub: 'Mahnwesen' }), DUNNING);
    const q = one(input);
    // Another process of the name: asked again, the old no stays on a card of its own.
    const no = answered(input, q);
    const more = answered(
      await read(sales({ sub: 'Mahnwesen' }), DUNNING, {
        key: 'land/mahnwesen',
        bytes: other('Mahnwesen_2', 'Mahnwesen'),
      }),
      q,
    );
    expect(asked(more).map((x) => [x.id === q.id, x.state])).toEqual(
      expect.arrayContaining([
        [true, 'answered'],
        [false, 'open'],
      ]),
    );
    // Once a person says what the subprocess stands for, the no says nothing any more.
    const heard = (r: RelationRecord) => {
      const { projectFacts, answers, relations } = withRelations(no, r);
      return new SubjectAnswers(new FactsIndex(projectFacts), answers, relations).counting;
    };
    const links = { type: 'call', tier: 'semantic' } as const;
    expect(heard(relation(1, SUB, DUNNING_P, { ...links, status: 'proposed' }))).toHaveLength(1);
    expect(heard(relation(1, SUB, DUNNING_P, links))).toEqual([]);
    expect(asked(withRelations(no, relation(1, SUB, DUNNING_P, links)))).toEqual([]);
  });

  it('asks about another name anew where an agent reported a gap or a no-link', async () => {
    const reported = async (sub: string) => {
      const input = await read(sales({ sub }), DUNNING);
      const said = { handle: 'agent:claude', seq: 300 };
      return buildOpenQuestions({
        ...input,
        gaps: [
          {
            ...said,
            modelKey: SALES,
            subject: SUB,
            kind: 'ambiguous-name',
            text: 'Unklar.',
            view: { claimedSeq: 299, shownAnswers: null },
          },
        ],
        noLinks: [noLink('call-target: nicht genannt.')],
      }).items.filter((q) => q.subject.id === SUB);
    };
    const [before, after] = [await reported('Packen'), await reported('Versand')];
    expect(before.map((q) => [q.kind, q.text])).toEqual(
      expect.arrayContaining([
        ['call-target-unknown', 'Für welchen Prozess steht der Teilprozess „Packen“?'],
        ['missing-info', 'Was ist mit „Packen“ gemeint?'],
      ]),
    );
    expect(after).toHaveLength(before.length);
    const ids = new Set(before.map((q) => q.id));
    expect(after.filter((q) => ids.has(q.id))).toEqual([]);
    // Named like a process, the no-link joins the question about the name.
    const named = await reported('Mahnwesen');
    expect(named.map((q) => q.kind).sort()).toEqual(['missing-info', 'same-name-process']);
  });

  it('is no partner to look for once it is known what it stands for', async () => {
    const input = await read(sales({ sub: 'Packen', flowTo: 'Sub', partner: 'Order' }), DUNNING);
    const q = one(input, 'black-box-partner');
    expect(q.subjectLabel).toBe('Teilprozess „Packen“ in „Vertrieb“');
    expect(buildOpenQuestions(input).index.concerns(q)).toBe(q.subjectLabel);
    const links = { type: 'call', tier: 'semantic' } as const;
    const stands = relation(1, SUB, DUNNING_P, links);
    expect(at(withRelations(input, stands), 'black-box-partner')).toEqual([]);
    expect(
      at(withRelations(input, { ...stands, status: 'proposed' }), 'black-box-partner'),
    ).toHaveLength(1);
  });

  it('keeps a no as long as its card, whatever is drawn at it', async () => {
    const drawn = (flow: string) =>
      sales({ sub: 'Mahnwesen', flowTo: 'Sub', partner: 'Shop' }).replace('"Angebot"', `"${flow}"`);
    const input = await read(drawn('Angebot'), DUNNING);
    const q = one(input);
    const later = await read(drawn('Anfrage'), DUNNING);
    const none = await read(sales({ sub: 'Mahnwesen' }), DUNNING);
    /** What the lists say of the answer, and whether agents hear it. */
    const after = (now: OpenQuestionInput, from: OpenQuestionInput) => {
      const all = { ...now, answers: from.answers };
      const { counting } = new SubjectAnswers(new FactsIndex(now.projectFacts), all.answers, []);
      return [one(all).id === q.id, one(all).state, counting.length];
    };
    const no = answered(input, q);
    for (const now of [input, later, none]) expect(after(now, no)).toEqual([true, 'answered', 1]);
    // Who is behind the flows is another question once these change.
    const box = at(input, 'black-box-partner').find((x) => x.subject.id === SUB);
    if (!box) throw new Error('no card of the box');
    const outside = answered(input, box);
    const heard = (now: OpenQuestionInput) =>
      new SubjectAnswers(new FactsIndex(now.projectFacts), outside.answers, []).counting.length;
    expect([heard(input), heard(later)]).toEqual([1, 0]);
    // One given before the subprocess was a fact went by the flows as well.
    const { projectFacts } = input;
    const before = subjectVersion(new FactsIndex(projectFacts), {
      ...q,
      kind: 'black-box-partner',
    });
    const former = answered(input, q, { subjectVersion: before });
    expect(after(input, former)).toEqual([true, 'answered', 1]);
  });

  it('says of an answer from before agents heard them, and of no other, that they do not', async () => {
    const input = await read(sales({ sub: 'Mahnwesen' }), DUNNING);
    const early = (over: Partial<StoredOpenQuestionAnswer>) => {
      const [row] = answered(input, one(input), over).answers;
      return row === undefined ? undefined : toOpenQuestionAnswer(row).beforeAgents;
    };
    expect(early({})).toBeUndefined();
    expect(early({ subjectVersion: null })).toBe(true);
    expect(early({ questionKind: null, questionText: null, subjectVersion: null })).toBe(true);
    // Of an element the models lack, however new it is: agents never hear it, reworded or not.
    expect(early({ questionKind: 'amendment-conflict', subjectVersion: null })).toBeUndefined();
  });

  it('keeps what was said to a gap at it before it was a fact, while that holds', async () => {
    const reported = (input: OpenQuestionInput) => ({ ...input, gaps: [gap('ambiguous-name')] });
    const drawn = sales({ sub: 'Packen', flowTo: 'Sub', partner: 'Shop' });
    const input = reported(await read(drawn, DUNNING));
    const now = one(input, 'missing-info');
    const { projectFacts } = input;
    const former = openQuestionId('missing-info', now.subject, `gap:ambiguous-name|${SUB}=-`);
    const version = subjectVersion(new FactsIndex(projectFacts), {
      ...now,
      kind: 'black-box-partner',
    });
    const said = {
      questionId: former,
      subjectVersion: version,
      answerText: 'Das Kommissionieren.',
    };
    const noted = one(answered(input, now, { ...said, kind: 'answer' }), 'missing-info');
    expect(noted).toMatchObject({ id: former, state: 'open', text: now.text });
    expect(noted.answers.map((a) => a.text)).toEqual(['Das Kommissionieren.']);
    // Drawn otherwise since: the note is about what was there, and the question has its new id.
    const other = reported(await read(drawn.replace('"Angebot"', '"Anfrage"'), DUNNING));
    const { answers } = answered(input, now, { ...said, kind: 'answer' });
    expect(one({ ...other, answers }, 'missing-info')).toMatchObject({ id: now.id, answers: [] });
  });

  it('shows a note to that gap nothing dates, and takes what is sent to its former id', async () => {
    const reported = (input: OpenQuestionInput) => ({ ...input, gaps: [gap('ambiguous-name')] });
    for (const lane of [false, true]) {
      const drawn = sales({ sub: 'Packen', flowTo: 'Sub', partner: 'Shop', lane });
      const input = reported(await read(drawn, DUNNING));
      const now = one(input, 'missing-info');
      const former = openQuestionId('missing-info', now.subject, `gap:ambiguous-name|${SUB}=-`);
      const { places } = buildOpenQuestions(input);
      expect(places.get(former), `lane ${lane}`).toMatchObject({
        question: { id: now.id },
        noteUnder: { id: now.id },
      });
      // A lane that listed the subprocess left the note without a version.
      const said = { questionId: former, subjectVersion: null, answerText: 'Das Kommissionieren.' };
      const noted = one(answered(input, now, { ...said, kind: 'answer' }), 'missing-info');
      expect(noted, `lane ${lane}`).toMatchObject({ id: now.id, state: 'open' });
      expect(noted.answers.map((a) => a.text)).toEqual(['Das Kommissionieren.']);
    }
  });

  it('leaves what an agent said of a pool it talks to when it is known what it stands for', async () => {
    // Its id sorts after the subprocess's, so the box at the flow's other end comes first.
    const pool = `${SALES}#Zoll` as Ref;
    const drawn = sales({ sub: 'Packen', pool: 'Zollamt', partner: 'Sub' });
    const input: OpenQuestionInput = {
      ...(await read(drawn.replaceAll('"Pool"', '"Zoll"'), DUNNING)),
      gaps: [gap('external-party-unclear', pool, 'Ist das Zollamt eine Abteilung hier?')],
    };
    const stands = relation(1, SUB, DUNNING_P, { type: 'call', tier: 'semantic' });
    for (const [now, subjects] of [
      [input, [SUB, pool]],
      [withRelations(input, stands), [pool]],
    ] as const) {
      const cards = at(now, 'black-box-partner');
      expect(cards.map((q) => q.subject.id).sort()).toEqual(subjects);
      const own = cards.find((q) => q.subject.id === pool);
      expect(own?.detail).toContain('Laut Agent: Ist das Zollamt eine Abteilung hier?');
      expect(at(now, 'missing-info')).toEqual([]);
    }
  });

  it('leaves what an agent said of a task that talks to it to the other box the task talks to', async () => {
    const pool = `${SALES}#Zoll` as Ref;
    const drawn = sales({ sub: 'Packen', pool: 'Zollamt', tasks: 2 })
      .replace('sourceRef="Task2" targetRef="Pool"', 'sourceRef="Task" targetRef="Sub"')
      .replaceAll('"Pool"', '"Zoll"');
    const input: OpenQuestionInput = {
      ...(await read(drawn, DUNNING)),
      gaps: [gap('external-party-unclear', `${SALES}#Task` as Ref, 'Wer bekommt das Angebot?')],
    };
    const stands = relation(1, SUB, DUNNING_P, { type: 'call', tier: 'semantic' });
    const told = (now: OpenQuestionInput) => [
      ...at(now, 'black-box-partner')
        .filter((q) => q.detail?.includes('Wer bekommt das Angebot?'))
        .map((q) => q.subject.id),
      ...at(now, 'missing-info').map((q) => q.kind),
    ];
    expect(told(input)).toEqual([SUB]);
    expect(told(withRelations(input, stands))).toEqual([pool]);
  });

  it('has no open partner question once it is known what it stands for', async () => {
    const plain = await read(sales({ sub: 'Packen' }), DUNNING);
    const stands = relation(1, SUB, DUNNING_P, { type: 'call', tier: 'semantic' });
    const elsewhere = {
      ...noLink('collaboration: extern.'),
      toRef: 'finanzen/mahnwesen#Task_Mahnwesen',
      type: 'message',
    } as OpenQuestionInput['noLinks'][number];
    for (const [kind, input] of [
      ['missing-info', { ...plain, gaps: [gap('missing-partner')] }],
      ['missing-info', { ...plain, gaps: [gap('external-party-unclear')] }],
      ['external-partner', { ...plain, noLinks: [elsewhere] }],
    ] as const) {
      const q = one(input, kind);
      expect(at(withRelations(input, stands), kind), q.text).toEqual([]);
      // So does a mark that its partner lies outside, for agents too.
      const mark = answered(input, q);
      const heard = (...links: RelationRecord[]) =>
        new SubjectAnswers(new FactsIndex(input.projectFacts), mark.answers, links).counting;
      expect(heard()).toMatchObject([{ outside: true }]);
      expect(heard(stands)).toEqual([]);
    }
    // The call of a call activity says nothing of whom it exchanges messages with.
    const call = `${SALES}#Call` as Ref;
    const calls: OpenQuestionInput = {
      ...(await read(sales({ call: 'Packen' }), DUNNING)),
      gaps: [gap('missing-partner', call)],
    };
    const made = relation(1, call, DUNNING_P, { type: 'call', tier: 'semantic' });
    expect(at(withRelations(calls, made), 'missing-info')).toHaveLength(1);
  });

  it('is not offered a process again that a person rejected for it', async () => {
    const input: OpenQuestionInput = {
      ...(await read(sales({ sub: 'Mahnwesen' }), DUNNING)),
      noLinks: [{ ...noLink('call-target: nicht genannt.'), toRef: `${DUNNING_P}_2` as Ref }],
    };
    const rejected = relation(1, SUB, DUNNING_P, {
      type: 'call',
      tier: 'semantic',
      status: 'rejected',
    });
    const q = one(withRelations(input, rejected), 'call-target-unknown');
    expect(q.actions.find((a) => a.type === 'link')).toBeDefined();
    expect(q.actions.flatMap((a) => a.sameName ?? [])).toEqual([]);
  });

  it('names whom to ask by the step its process is on', async () => {
    const input = await read(sales({ sub: 'Mahnwesen' }), DUNNING);
    const { index, items } = buildOpenQuestions(input);
    const q = items.find((x) => x.kind === 'same-name-process');
    expect(q?.askWho).toEqual({ lanes: [], stepOwners: [], folder: 'vertrieb' });
    // The steps processes are on, by process.
    const { homes: onSteps } = index as unknown as { homes: Map<string, readonly string[]> };
    const homes = vi.spyOn(onSteps, 'get');
    index.askWho({ ...(q as OpenQuestion), version: '', anchors: { refs: [SUB] } });
    expect(homes.mock.calls).toEqual([[SALES_P]]);
  });

  it('is told in the rationale of its relation', async () => {
    const input = await read(sales({ sub: 'Mahnwesen', pool: 'Mahnwesen' }), DUNNING);
    expect(actionRationale(one(input), 'Seit 2025.')).toBe(
      'Aus „Offene Fragen“: Der Teilprozess steht für diesen Prozess.\n\nSeit 2025.',
    );
    expect(actionRationale(one(input, 'black-box-partner'), null)).toBe(
      'Aus „Offene Fragen“: Pool ohne Prozess – Externer Partner oder fehlendes Modell? ' +
        'Nachrichten: „Angebot“.',
    );
  });

  it('is not asked about with content, without a name, or named like its own process', async () => {
    for (const bytes of [
      sales({ sub: 'Mahnwesen', inside: '<bpmn:task id="In" name="Mahnen"/>' }),
      sales({ sub: '' }),
      sales({ sub: 'Verkauf' }),
      sales({ sub: 'Vertrieb' }),
    ])
      expect(asked(await read(bytes, DUNNING))).toEqual([]);
    // Models read before the names were stored.
    const input = await read(sales({ sub: 'Mahnwesen' }), DUNNING);
    expect(asked(withoutBoxes(input))).toEqual([]);
  });

  it('that a message flow ends at is asked about itself where its box item cannot link', async () => {
    const at = async (bytes: string) => {
      const { items } = buildOpenQuestions(await read(bytes, DUNNING));
      return items
        .filter((q) => q.subject.id === SUB)
        .map((q) => [q.kind, q.actions[0]?.target ?? null])
        .sort();
    };
    // Its item as a box without content offers the process, linked from the flow's other end.
    expect(await at(sales({ sub: 'Mahnwesen', flowTo: 'Sub', partner: 'Order' }))).toEqual([
      ['black-box-partner', DUNNING_P],
    ]);
    // The other end carries no relation: the item cannot, so the subprocess is asked about itself.
    expect(await at(sales({ sub: 'Mahnwesen', flowTo: 'Sub', partner: 'Shop' }))).toEqual([
      ['black-box-partner', null],
      ['same-name-process', DUNNING_P],
    ]);
    // In a lane it is an element of its process, and no box is asked about.
    expect(
      await at(sales({ sub: 'Mahnwesen', flowTo: 'Sub', partner: 'Order', lane: true })),
    ).toEqual([['same-name-process', DUNNING_P]]);
  });

  it('is looked up fast where thousands of processes share a name', () => {
    const many = Array.from({ length: 20_000 }, (_, i) => ({
      ref: `m/${i}#P`,
      modelKey: `m/${i}`,
      info: { processId: 'P', name: 'Vertrieb', participantName: null },
    }));
    const index = Object.create(OpenQuestionIndex.prototype) as OpenQuestionIndex;
    Object.assign(index, {
      processes: new Map(many.map((p) => [p.ref, p])),
      input: { models: new Map() },
    });
    const started = performance.now();
    for (let i = 0; i < 20_000; i++) expect(index.processesNamed('Vertrieb', [])).toEqual([]);
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});

describe('a pool without a process named like a process', () => {
  it('offers the link to it first, and tells of it', async () => {
    const q = one(await read(sales({ pool: 'Mahnwesen' }), DUNNING), 'black-box-partner');
    expect(lines(q)).toEqual([
      `link* Mit dem gleichnamigen Prozess verknüpfen → ${DUNNING_P} [${DUNNING_P}]`,
      `link Mit anderem Prozess verknüpfen … [${DUNNING_P}]`,
      'outside Liegt außerhalb der Landschaft',
      'note Notiz hinzufügen',
    ]);
    expect(q.detail).toBe(
      'Der Pool hat im Modell keinen Prozess: ein externer Partner, oder ein Prozess, dessen ' +
        'Modell fehlt. Der Prozess „Mahnwesen“ heißt genauso wie der Pool. Nachrichtenflüsse: „Angebot“ von ' +
        '„Angebot schreiben“.',
    );
    // The words of the question stay: answers keep them, claims show them.
    const plain = one(await read(sales({ pool: 'Kunde' }), DUNNING), 'black-box-partner');
    expect(q.text).toBe(plain.text);
    expect(q.id).toBe(plain.id);
    expect(plain.detail).not.toContain('genauso');
    expect(lines(plain)).toEqual([
      'outside* Liegt außerhalb der Landschaft',
      'link Verknüpfen mit …',
      'note Notiz hinzufügen',
    ]);
  });

  it('leaves the choice where a proposal or another partner would go unseen', async () => {
    const input = await read(sales({ pool: 'Mahnwesen' }), DUNNING, {
      key: 'finanzen/inkasso',
      bytes: other('Inkasso', 'Inkasso'),
    });
    const target = 'finanzen/inkasso#Inkasso' as Ref;
    const q = one(
      withRelations(
        input,
        relation(1, `${SALES}#Task` as Ref, target, {
          type: 'message',
          status: 'proposed',
          tier: 'semantic',
          confidence: 0.6,
        }),
      ),
      'black-box-partner',
    );
    expect(q.actions[0]?.suggested).toEqual([target]);
    const choice = [
      `link* Verknüpfen mit … [${DUNNING_P}]`,
      'outside Liegt außerhalb der Landschaft',
      'note Notiz hinzufügen',
    ];
    expect(lines(q)).toEqual(choice);
    // A click would accept it without a word.
    const own = relation(2, `${SALES}#Task` as Ref, DUNNING_P, {
      type: 'message',
      status: 'proposed',
    });
    expect(lines(one(withRelations(input, own), 'black-box-partner'))).toEqual(choice);
    // One of two flows has its partner already: a click would give it a second.
    const both = await read(sales({ pool: 'Mahnwesen', tasks: 2 }), DUNNING, {
      key: 'finanzen/inkasso',
      bytes: other('Inkasso', 'Inkasso'),
    });
    expect(lines(one(both, 'black-box-partner'))[0]).toContain(' → ');
    const there = relation(3, `${SALES}#Task` as Ref, target, { type: 'message' });
    expect(lines(one(withRelations(both, there), 'black-box-partner'))).toEqual(choice);
    const right = relation(3, `${SALES}#Task` as Ref, DUNNING_P, { type: 'message' });
    expect(lines(one(withRelations(both, right), 'black-box-partner'))[0]).toContain(' → ');
  });
});

describe('a call without a target named like a process', () => {
  it('names it for the picker and in the question’s reason', async () => {
    const q = one(await read(sales({ call: 'Mahnwesen' }), DUNNING), 'call-target-unknown');
    expect(q.detail).toBe(
      'Im Modell ist kein Ziel eingetragen. Der Prozess „Mahnwesen“ heißt genauso wie die ' +
        'Aufrufaktivität.',
    );
    expect(q.actions.find((a) => a.type === 'link')).toMatchObject({ sameName: [DUNNING_P] });
    expect(q.actions.find((a) => a.type === 'link')?.target).toBeUndefined();
    const plain = one(await read(sales({ call: 'Versand' }), DUNNING), 'call-target-unknown');
    expect(plain.detail).toBe('Im Modell ist kein Ziel eingetragen.');
    expect(plain.actions.find((a) => a.type === 'link')?.sameName).toBeUndefined();
  });
});

describe('nordwind-handel as drawings without calls or messages', () => {
  it('names the right process wherever it names one', async () => {
    const { variants } = await landscapeVariants(path.join(CORPUS_DIR, 'nordwind-handel'));
    const inputs = new Map<string, OpenQuestionInput>();
    for (const [name, models] of variants) {
      if (name === 'baseline' || name === 'pools' || name === 'own-words')
        inputs.set(name, await libraryInput(models.map((m) => ({ key: m.key, bytes: m.xml }))));
    }
    const [baseline, drawn] = [inputs.get('baseline'), inputs.get('pools')];
    if (!baseline || !drawn) throw new Error('variant missing');
    // What the executable models say of the same landscape, by process.
    const { index } = buildOpenQuestions(baseline);
    const process = (ref: Ref) => index.processOf(ref) ?? ref;
    const calls = new Set<string>();
    const either = new Set<string>();
    for (const r of baseline.relations) {
      const pair = [process(r.fromRef), process(r.toRef)];
      if (r.type === 'call') calls.add(pair.join(' '));
      either.add(pair.join(' ')).add(pair.reverse().join(' '));
    }
    const right = (kind: OpenQuestionKind, known: ReadonlySet<string>) => {
      const offered = at(drawn, kind).flatMap((q) => q.actions.find((a) => a.sameName) ?? []);
      return {
        named: offered.length,
        oneClick: offered.filter((a) => a.target).length,
        right: offered.filter((a) =>
          (a.exclude ?? []).some((own) => a.sameName?.some((ref) => known.has(`${own} ${ref}`))),
        ).length,
      };
    };
    // Eleven calls, one of them to a process of another name; one name is two processes'.
    expect(calls.size).toBe(11);
    expect(right('same-name-process', calls)).toEqual({ named: 10, oneClick: 9, right: 10 });
    expect(right('black-box-partner', either)).toEqual({ named: 37, oneClick: 37, right: 37 });

    // Drawn in people's own words nothing is named exactly like a process: no help, and no wrong name
    // for the 31 subprocesses that stand for nothing.
    const own = inputs.get('own-words');
    if (!own) throw new Error('variant missing');
    expect(own.projectFacts.models.flatMap((m) => m.emptyBoxes ?? [])).toHaveLength(76);
    expect(buildOpenQuestions(own).items.filter((q) => q.actions.some((a) => a.sameName))).toEqual(
      [],
    );
  });
});
