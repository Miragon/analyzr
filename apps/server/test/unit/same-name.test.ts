/**
 * Processes named exactly like an empty subprocess, a pool without a process
 * or a call without a target (M6 §3.12, step 2): what is asked, what the
 * question offers first, and that a name alone links nothing.
 */
import path from 'node:path';

import { OpenQuestion, type OpenQuestionKind, type Ref } from '@analyzr/contracts';
import { landscapeVariants } from '@analyzr/eval-tools/descriptive';
import { describe, expect, it } from 'vitest';

import { linkPlan, linkSteps } from '../../src/domain/open-questions/actions.ts';
import { buildOpenQuestions } from '../../src/domain/open-questions/read-model.ts';
import type { OpenQuestionInput } from '../../src/domain/open-questions/model.ts';
import type { RelationRecord } from '../../src/domain/ports.ts';
import { CORPUS_DIR } from '../support/corpus.ts';
import { AT, PROJECT, libraryInput, relationId } from '../support/open-questions.ts';
import { C7, DEFS } from '../support/open-questions-synthetic.ts';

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
}: {
  sub?: string;
  pool?: string;
  call?: string;
  inside?: string;
  flowTo?: string;
}) => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions ${DEFS} ${C7}>
  <bpmn:collaboration id="Collab">
    <bpmn:participant id="Pool_Vertrieb" name="Vertrieb" processRef="Verkauf"/>
    ${pool === undefined ? '' : `<bpmn:participant id="Pool" name="${pool}"/>`}
    ${pool === undefined && flowTo === 'Pool' ? '' : `<bpmn:messageFlow id="Flow" name="Angebot" sourceRef="Task" targetRef="${flowTo}"/>`}
  </bpmn:collaboration>
  <bpmn:process id="Verkauf" name="Verkauf" isExecutable="true">
    <bpmn:task id="Task" name="Angebot schreiben"/>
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

const at = (input: OpenQuestionInput, kind: OpenQuestionKind) =>
  buildOpenQuestions(input).items.filter((q) => q.kind === kind);
const asked = (input: OpenQuestionInput) => at(input, 'same-name-process');
function one(input: OpenQuestionInput, kind: OpenQuestionKind = 'same-name-process'): OpenQuestion {
  const found = at(input, kind);
  expect(found, kind).toHaveLength(1);
  return OpenQuestion.parse(found[0]);
}
const lines = (q: OpenQuestion) =>
  q.actions.map(
    (a) =>
      `${a.type}${a.primary ? '*' : ''} ${a.label}` +
      (a.target ? ` → ${a.target}` : '') +
      (a.sameName ? ` [${a.sameName.join(' ')}]` : ''),
  );

describe('an empty subprocess named like a process', () => {
  it('is asked about, with one link that needs no picker, another and a no', async () => {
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
        'Diagramm. Genauso heißt der Prozess „Mahnwesen“.',
      modelKeys: [DUNNING.key, SALES],
      refs: [DUNNING_P, SUB],
      // Agents know nothing of the subprocess, so no answer about it reaches them.
      agentsNever: true,
    });
    expect(lines(q)).toEqual([
      `link* Ja, verknüpfen → ${DUNNING_P} [${DUNNING_P}]`,
      `link Mit anderem Prozess verknüpfen … [${DUNNING_P}]`,
      'outside Nein, steht für keinen Prozess',
      'note Notiz hinzufügen',
    ]);
    expect(q.actions[0]?.exclude).toEqual([SALES_P]);
  });

  it('links its process, not the subprocess, to the other', async () => {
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
        pair: expect.objectContaining({ from: SALES_P, to: DUNNING_P }) as unknown,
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

  it('is found by the name of the process, its pool or its model, however written', async () => {
    const text = async (name: string, ...others: { key: string; bytes: string }[]) =>
      asked(await read(sales({ sub: name }), ...others)).map((q) => q.text);
    const key = 'finanzen/p';
    expect(await text('MAHN-WESEN', { key, bytes: other('P', 'Mahn wesen') })).toEqual([
      'Steht der Teilprozess für den Prozess „Mahn wesen“?',
    ]);
    expect(await text('Mahnwesen', { key, bytes: other('P', 'Process_1', 'Mahnwesen') })).toEqual([
      'Steht der Teilprozess für den Prozess „Mahnwesen“?',
    ]);
    // Part of a name is no name.
    expect(await text('Mahnwesen', { key, bytes: other('P', 'Mahnwesen Ausland') })).toEqual([]);

    const model = named(await read(sales({ sub: 'Mahnwesen' }), { key, bytes: other('P', 'P1') }), {
      [key]: 'Mahnwesen',
    });
    expect(one(model).text).toBe('Steht der Teilprozess für den Prozess „Mahnwesen“?');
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
      'Genauso heißen 2 Prozesse in den Modellen „Mahnwesen Inland“ und „Mahnwesen Ausland“.',
    );
    const both = 'land-1/mahnwesen#Mahnwesen_1 land-2/mahnwesen#Mahnwesen_2';
    expect(lines(q)).toEqual([
      `link* Verknüpfen mit … [${both}]`,
      'outside Nein, steht für keinen Prozess',
      'note Notiz hinzufügen',
    ]);
    expect(
      one(await read(sales({ sub: 'Mahnwesen' }), copy(1), copy(2), copy(3))).detail,
    ).toContain('Genauso heißen 3 Prozesse.');
    expect(
      asked(await read(sales({ sub: 'Mahnwesen' }), copy(1), copy(2), copy(3), copy(4))),
    ).toEqual([]);
  });

  it('is asked again when another process takes the name', async () => {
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
    const unread = {
      models: input.projectFacts.models.map((m) => ({ ...m, emptyBoxes: null })),
    };
    expect(asked({ ...input, projectFacts: unread })).toEqual([]);
  });

  it('that a message flow ends at is asked about once, as a box without content', async () => {
    const input = await read(sales({ sub: 'Mahnwesen', flowTo: 'Sub' }), DUNNING);
    const { items } = buildOpenQuestions(input);
    expect(items.filter((q) => q.subject.id === SUB).map((q) => q.kind)).toEqual([
      'black-box-partner',
    ]);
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
        'Modell fehlt. Genauso heißt der Prozess „Mahnwesen“. Nachrichtenflüsse: „Angebot“ von ' +
        '„Angebot schreiben“.',
    );
    // The words of the question stay: answers keep them, claims show them.
    const plain = one(await read(sales({ pool: 'Kunde' }), DUNNING), 'black-box-partner');
    expect(q.text).toBe(plain.text);
    expect(q.id).toBe(plain.id);
    expect(plain.detail).not.toContain('Genauso');
    expect(lines(plain)).toEqual([
      'outside* Liegt außerhalb der Landschaft',
      'link Verknüpfen mit …',
      'note Notiz hinzufügen',
    ]);
  });

  it('leaves the choice where an agent proposes another process', async () => {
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
    expect(lines(q)).toEqual([
      `link* Verknüpfen mit … [${DUNNING_P}]`,
      'outside Liegt außerhalb der Landschaft',
      'note Notiz hinzufügen',
    ]);
  });
});

describe('a call without a target named like a process', () => {
  it('names it for the picker and in the question’s reason', async () => {
    const q = one(await read(sales({ call: 'Mahnwesen' }), DUNNING), 'call-target-unknown');
    expect(q.detail).toBe(
      'Im Modell ist kein Ziel eingetragen. Genauso heißt der Prozess „Mahnwesen“.',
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
      if (name === 'baseline' || name === 'pools')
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
  });
});
