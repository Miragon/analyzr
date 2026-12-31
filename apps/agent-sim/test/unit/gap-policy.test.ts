/**
 * What the simulation agent says a model lacks (`gap-policy.ts`): one case per
 * rule and per reason to stay quiet, on hand-built claims of an invented
 * university (no corpus data).
 */
import {
  CLAIM_INPUT_FORMAT,
  ClaimAnswer,
  ClaimInput,
  GapItem,
  MAX_GAP_TEXT_CHARS,
  MAX_SUBMISSION_GAPS,
  newId,
} from '@analyzr/contracts';
import { describe, expect, it } from 'vitest';

import { MISSING_INFO, receiverOf, type Gap } from '../../src/gap-policy.ts';
import { decide } from '../../src/policy.ts';

const MODEL = 'pruefungsamt/abschlussarbeit';
const own = (id: string) => `${MODEL}#${id}`;
const PROCESS = own('Process_Abschlussarbeit');
const PARTNER = 'bibliothek/ausleihe';
const PARTNER_PROCESS = `${PARTNER}#Process_Ausleihe`;

type Input = Record<string, unknown>;
type FactInput = Record<string, unknown> & { ref: string };

const process = (doc?: string): FactInput => ({
  ref: PROCESS,
  kind: 'process',
  label: 'Abschlussarbeit',
  key: 'Process_Abschlussarbeit',
  ...(doc === undefined ? {} : { doc }),
});
const fact = (id: string, kind: string, label: string, extra: Input = {}): FactInput => ({
  ref: own(id),
  kind,
  label,
  process: 'Process_Abschlussarbeit',
  ...(kind.startsWith('evt_') ? { eventDef: 'none' } : {}),
  ...extra,
});
const finding = (kind: string, id: string) => ({ kind, refs: [own(id)], detail: 'x' });
const relation = (type: string, from: string, to: string, extra: Input = {}) => ({
  id: newId('relation'),
  type,
  from,
  to,
  status: 'proposed',
  tier: 'lexical',
  confidence: 0.6,
  source: 'agent',
  endpointState: 'ok',
  ...extra,
});

/** A claim whose process is documented and lacks nothing, but for what `facts` and `extra` say. */
function claim(facts: FactInput[], extra: Input = {}, model: Input = {}): ClaimInput {
  return ClaimInput.parse({
    format: CLAIM_INPUT_FORMAT,
    model: {
      key: MODEL,
      name: 'Abschlussarbeit',
      revisionId: newId('revision'),
      rev: 1,
      engine: 'c8',
      processes: [
        {
          processId: 'Process_Abschlussarbeit',
          name: 'Abschlussarbeit betreuen',
          participantName: null,
        },
      ],
      ...model,
    },
    facts: [process('Betreut die Arbeit von der Anmeldung bis zur Note.'), ...facts],
    candidates: [],
    partners: {},
    relations: [],
    ...extra,
  });
}

const gapsOf = (input: ClaimInput): Gap[] => decide(input).gaps;
/** People's answers to an open question about each subject. */
const answersOn = (...subjects: string[]) =>
  subjects.map((subject) =>
    ClaimAnswer.parse({
      subject,
      question: 'Wer bekommt das?',
      text: 'Das Archiv.',
      at: '2026-10-01T10:00:00.000Z',
    }),
  );
const kinds = (input: ClaimInput) =>
  gapsOf(input).map((g) => [g.kind, g.subject.slice(g.subject.indexOf('#') + 1)]);

describe('gaps', () => {
  it('reports nothing where nothing is missing', () => {
    expect(
      gapsOf(
        claim([
          fact('Start_Anmeldung', 'evt_start', 'Anmeldung eingereicht'),
          fact('End_Note', 'evt_end', 'Note verbucht'),
          fact('Call_Plagiat', 'call', 'Plagiate suchen', { key: 'Process_Plagiat' }),
          fact('Event_Einladung', 'msg_throw', 'Einladung versendet', { key: 'Einladung' }),
        ]),
      ),
    ).toEqual([]);
  });

  it('reports a call whose target no model has, or that names none', () => {
    const facts = [
      fact('Call_Plagiat', 'call', 'Plagiate suchen', { key: 'Process_Plagiat' }),
      fact('Call_Druck', 'call', 'Arbeit drucken'),
    ];
    const findings = [
      finding('unresolved-call', 'Call_Plagiat'),
      finding('unresolved-call', 'Call_Druck'),
    ];
    // Sorted by subject, whatever the order of the findings.
    expect(gapsOf(claim(facts, { findings }))).toEqual([
      {
        subject: own('Call_Druck'),
        kind: 'unknown-call-target',
        text: '„Arbeit drucken“ nennt keinen Prozess, den ein Modell enthält, und die Bezeichnung allein legt keinen fest.',
      },
      {
        subject: own('Call_Plagiat'),
        kind: 'unknown-call-target',
        text: 'Als Ziel nennt „Plagiate suchen“ den Prozess „Process_Plagiat“, und kein Modell enthält ihn.',
      },
    ]);
    // A drawing without an engine: a call without a target is normal there, a wrong one is not.
    expect(kinds(claim(facts, { findings }, { engine: null }))).toEqual([
      ['unknown-call-target', 'Call_Plagiat'],
    ]);
    // An executable process of an unknown engine runs, so its call has to name a target.
    const runs = {
      engine: null,
      processes: [
        {
          processId: 'Process_Abschlussarbeit',
          name: 'Abschlussarbeit betreuen',
          participantName: null,
          isExecutable: true,
        },
      ],
    };
    expect(gapsOf(claim(facts, { findings }, runs))).toHaveLength(2);
    // Linked by hand meanwhile.
    const linked = relation('manual', own('Call_Plagiat'), PARTNER_PROCESS, { status: 'accepted' });
    expect(kinds(claim(facts, { findings, relations: [linked] }))).toEqual([
      ['unknown-call-target', 'Call_Druck'],
    ]);
  });

  it('reports a runtime target only where the call has no documentation, which may name it', () => {
    const findings = [finding('dynamic-call', 'Call_Form')];
    const call = (extra: Input) =>
      claim([fact('Call_Form', 'call', 'Prüfung abnehmen', { key: '=form', ...extra })], {
        findings,
      });
    expect(gapsOf(call({}))).toEqual([
      {
        subject: own('Call_Form'),
        kind: 'unknown-call-target',
        text: 'Das Ziel von „Prüfung abnehmen“ steht erst zur Laufzeit fest, und keine Dokumentation am Aufruf nennt es.',
      },
    ]);
    expect(gapsOf(call({ doc: 'form ist Process_Klausur.' }))).toEqual([]);
  });

  it('reports a message or signal end without a partner, not one of an outside party', () => {
    const facts = [
      fact('Event_Bescheid', 'msg_throw', 'Bescheid versendet', { key: 'BescheidVersendet' }),
      fact('Start_Antrag', 'msg_catch', 'Antrag eingegangen'),
      fact('Event_Sperre', 'sig_throw', 'Konto gesperrt', { key: 'Sperre' }),
      fact('Start_Ende', 'sig_catch', 'Vorlesungszeit beendet'),
      // The label or the message name speaks of an outside party.
      fact('Task_Bank', 'msg_throw', 'Datei übermitteln', { key: 'ZahlungsdateiBank' }),
      fact('Start_Behoerde', 'msg_catch', 'Bescheid der Behörde eingegangen'),
    ];
    const findings = [
      finding('dangling-throw', 'Event_Bescheid'),
      finding('dangling-throw', 'Event_Sperre'),
      finding('dangling-throw', 'Task_Bank'),
      finding('unmatched-catch', 'Start_Antrag'),
      finding('unmatched-catch', 'Start_Behoerde'),
      finding('unmatched-catch', 'Start_Ende'),
    ];
    expect(gapsOf(claim(facts, { findings })).map((g) => g.text)).toEqual([
      'Kein Modell empfängt die Nachricht „BescheidVersendet“, die „Bescheid versendet“ sendet.',
      'Kein Modell fängt das Signal „Sperre“, das „Konto gesperrt“ wirft.',
      'Kein Modell sendet die Nachricht, auf die „Antrag eingegangen“ wartet.',
      'Kein Modell wirft das Signal, auf das „Vorlesungszeit beendet“ wartet.',
    ]);
    expect(gapsOf(claim(facts, { findings })).every((g) => g.kind === 'missing-partner')).toBe(
      true,
    );
  });

  it('leaves out an end it proposes, one with a live relation and one a person answered', () => {
    const facts = [fact('Event_Bescheid', 'msg_throw', 'Bescheid versendet', { key: 'Bescheid' })];
    const findings = [finding('dangling-throw', 'Event_Bescheid')];
    const partner = `${PARTNER}#Start_Bescheid`;
    const partners = {
      [partner]: {
        kind: 'msg_catch',
        eventDef: 'message',
        label: 'Bescheid erhalten',
        process: PARTNER_PROCESS,
      },
    };
    const partnerProcesses = { [PARTNER_PROCESS]: { name: 'Ausleihe', doc: 'Verleiht Bücher.' } };
    const base = { findings, partners, partnerProcesses };
    const pair = (score: number) => ({
      ...base,
      candidates: [['message', own('Event_Bescheid'), partner, 'lexical', score]],
    });
    expect(kinds(claim(facts, pair(0.4)))).toEqual([['missing-partner', 'Event_Bescheid']]);
    // With or without a question.
    expect(gapsOf(claim(facts, pair(0.55)))).toEqual([]);
    expect(gapsOf(claim(facts, pair(0.9)))).toEqual([]);
    const live = (extra: Input) =>
      claim(facts, {
        ...base,
        relations: [relation('message', own('Event_Bescheid'), partner, extra)],
      });
    expect(gapsOf(live({ status: 'held' }))).toEqual([]);
    expect(kinds(live({ status: 'rejected' }))).toEqual([['missing-partner', 'Event_Bescheid']]);
    expect(kinds(live({ endpointState: 'missing' }))).toEqual([
      ['missing-partner', 'Event_Bescheid'],
    ]);
    const answers = answersOn(own('Event_Bescheid'));
    expect(gapsOf({ ...claim(facts, base), answers })).toEqual([]);
  });

  it('searches no end the claim could not name', () => {
    const facts = [
      fact('Event_Bescheid', 'msg_throw', 'Bescheid versendet', { key: 'Bescheid' }),
      fact('End_Archiv', 'evt_end', 'Arbeit an Archiv übergeben'),
      fact('Call_Plagiat', 'call', 'Plagiate suchen', { key: 'Process_Plagiat' }),
    ];
    const findings = [
      finding('dangling-throw', 'Event_Bescheid'),
      finding('unresolved-call', 'Call_Plagiat'),
    ];
    const bound = { kind: 'claim-bound', refs: [own('Event_Bescheid')], detail: 'x' };
    expect(kinds(claim(facts, { findings }))).toEqual([
      ['unknown-call-target', 'Call_Plagiat'],
      ['missing-partner', 'Event_Bescheid'],
      ['missing-partner', 'End_Archiv'],
    ]);
    expect(kinds(claim(facts, { findings: [...findings, bound] }))).toEqual([
      ['unknown-call-target', 'Call_Plagiat'],
      ['missing-partner', 'End_Archiv'],
    ]);
    // More ends were cut than the finding lists, or there are no candidates at all: only the call.
    const call = [['unknown-call-target', 'Call_Plagiat']];
    expect(kinds(claim(facts, { findings: [...findings, { ...bound, refCount: 150 }] }))).toEqual(
      call,
    );
    const bounds = { candidates: { state: 'unavailable', reason: 'too-complex' } };
    expect(kinds(claim(facts, { findings, bounds }))).toEqual(call);
  });

  it('reports a pool without a process whose id names no outside party', () => {
    const pool = (id: string, extra: Input = {}, model: Input = {}) =>
      claim(
        [
          fact('Event_Anmeldung', 'msg_throw', 'Anmeldung weitergeleitet', { key: 'Anmeldung' }),
          {
            ref: own('Flow_1'),
            kind: 'message_flow',
            label: 'Anmeldung zur Prüfung',
            from: own('Event_Anmeldung'),
            to: own(id),
          },
        ],
        extra,
        model,
      );
    expect(gapsOf(pool('Participant_Studiendekanat'))).toEqual([
      {
        subject: own('Participant_Studiendekanat'),
        kind: 'external-party-unclear',
        text: 'Der Pool zur Nachricht „Anmeldung zur Prüfung“ hat keinen Prozess, und kein Modell passt als Partner von „Anmeldung weitergeleitet“.',
      },
    ]);
    // A department whose name starts like a party is none.
    expect(kinds(pool('Participant_CustomerCommunications'))).toEqual([
      ['external-party-unclear', 'Participant_CustomerCommunications'],
    ]);
    expect(gapsOf(pool('Participant_Bank'))).toEqual([]);
    // Nor one whose name says what its id does not, nor one only tasks talk to.
    const drawn = (id: string, end: string, toPool: string) =>
      claim([
        fact(end, end.startsWith('Task') ? 'task' : 'msg_throw', 'Anmeldung weiterleiten'),
        {
          ref: own('Flow_1'),
          kind: 'message_flow',
          label: '',
          from: own(end),
          to: own(id),
          toPool,
        },
      ]);
    expect(gapsOf(drawn('Participant_Kontakt', 'Event_1', 'Kunde'))).toEqual([]);
    expect(gapsOf(drawn('Participant_Kontakt', 'Event_1', 'Prüfungsamt'))).toHaveLength(1);
    expect(gapsOf(drawn('Participant_Kontakt', 'Task_1', 'Prüfungsamt'))).toEqual([]);
    // An id that spells no name: only the XML could tell.
    expect(gapsOf(pool('Participant_0x3k2jq'))).toEqual([]);
    // With two processes the pool may be the other's: the claim does not say so.
    const two = ['Process_Abschlussarbeit', 'Process_Zweitgutachten'].map((processId) => ({
      processId,
      name: null,
      participantName: null,
    }));
    expect(gapsOf(pool('Participant_Studiendekanat', {}, { processes: two }))).toEqual([]);
    const linked = relation('message', own('Event_Anmeldung'), `${PARTNER}#Start_X`);
    expect(gapsOf(pool('Participant_Studiendekanat', { relations: [linked] }))).toEqual([]);
  });

  it('reports a handover to somebody no process or call is named after', () => {
    const facts = [
      fact('End_Archiv', 'evt_end', 'Arbeit an Archiv übergeben'),
      fact('End_Ausleihe', 'evt_end', 'An die Ausleihe weitergeleitet'),
      fact('End_Druck', 'evt_end', 'Handed over to the print shop'),
      fact('End_Bank', 'evt_end', 'Referred to bank'),
      fact('End_Note', 'evt_end', 'Note verbucht'),
      fact('End_Teil', 'evt_end', 'Entwurf an Betreuung gemeldet', { scope: 'subprocess' }),
      fact('Call_Druck', 'call', 'Print copies', { key: 'Process_PrintShop' }),
    ];
    const partnerProcesses = { [PARTNER_PROCESS]: { name: 'Ausleihe (Bibliothek)' } };
    expect(gapsOf(claim(facts, { partnerProcesses }))).toEqual([
      {
        subject: own('End_Archiv'),
        kind: 'missing-partner',
        text: '„Arbeit an Archiv übergeben“ übergibt an „Archiv“, und kein Modell schließt dort an.',
      },
    ]);
    expect(receiverOf('Antrag an das Dekanat übergeben')).toBe('Dekanat');
    expect(receiverOf('Case escalated to the dean')).toBe('dean');
    expect(receiverOf('Antrag angenommen')).toBeNull();
    expect(receiverOf(`Antrag ${'an '.repeat(100)}Dekanat übergeben`)).toBeNull();
  });

  it('reports a start that does not say what starts a process no one calls', () => {
    const start = (label: string, extra: Input = {}) =>
      claim([fact('StartEvent_1', 'evt_start', label)], extra);
    expect(gapsOf(start(''))).toEqual([
      {
        subject: own('StartEvent_1'),
        kind: 'unknown-trigger',
        text: 'Das Startereignis hat keine Bezeichnung, und kein Modell ruft „Abschlussarbeit betreuen“ auf.',
      },
    ]);
    expect(gapsOf(start('Start')).map((g) => g.text)).toEqual([
      'Das Startereignis heißt nur „Start“, und kein Modell ruft „Abschlussarbeit betreuen“ auf.',
    ]);
    expect(gapsOf(start('Anmeldung eingereicht'))).toEqual([]);
    const called = relation('call', `${PARTNER}#Call_1`, PROCESS, { status: 'accepted' });
    expect(gapsOf(start('', { relations: [called] }))).toEqual([]);
    const timer = fact('Start_Frist', 'evt_start', '', { eventDef: 'timer' });
    const inner = fact('Start_Teil', 'evt_start', '', { scope: 'subprocess' });
    expect(gapsOf(claim([timer, inner]))).toEqual([]);
  });

  it('reports a missing documentation only where a pair could only be asked about', () => {
    const end = own('Event_Bescheid');
    const partner = `${PARTNER}#Start_Mahnung`;
    const input = (score: number, extra: Input = {}, doc?: string): ClaimInput => {
      const base = claim(
        [fact('Event_Bescheid', 'msg_throw', 'Bescheid versendet', { key: 'Bescheid' })],
        {
          candidates: [['message', end, partner, 'lexical', score]],
          partners: {
            [partner]: {
              kind: 'msg_catch',
              eventDef: 'message',
              label: 'Mahnung versendet',
              key: 'Mahnung',
              process: PARTNER_PROCESS,
            },
          },
          partnerProcesses: { [PARTNER_PROCESS]: { name: 'Ausleihe', doc: 'Verleiht Bücher.' } },
          ...extra,
        },
      );
      return {
        ...base,
        facts: [ClaimInput.shape.facts.element.parse(process(doc)), ...base.facts.slice(1)],
      };
    };
    const gap = {
      subject: PROCESS,
      kind: 'missing-documentation',
      text: '„Abschlussarbeit betreuen“ hat keine Dokumentation; ob „Bescheid versendet“ und „Mahnung versendet“ dasselbe Ereignis sind, entscheiden die Bezeichnungen allein nicht.',
    };
    expect(gapsOf(input(0.55))).toEqual([gap]);
    // Decided without it, or documented: nothing held the agent up.
    expect(gapsOf(input(0.9))).toEqual([]);
    expect(gapsOf(input(0.3))).toEqual([]);
    expect(gapsOf(input(0.55, {}, 'Betreut die Arbeit.'))).toEqual([]);
    // The partner's task asked about the pair; a note answers it.
    const asked = (extra: Input) =>
      input(0.55, {
        candidates: [],
        relations: [relation('message', end, partner, { question: 'Dasselbe?', ...extra })],
      });
    expect(gapsOf(asked({}))).toEqual([gap]);
    expect(gapsOf(asked({ notes: [{ text: 'Nein.', at: '2026-10-01T10:00:00.000Z' }] }))).toEqual(
      [],
    );
    expect(gapsOf({ ...input(0.55), answers: answersOn(PROCESS) })).toEqual([]);
  });

  it('sends at most 20 gaps, one per subject, valid whatever the labels hold', () => {
    const odd = `Zeile „eins“\n${'x'.repeat(400)}`;
    const ids = Array.from({ length: 30 }, (_, i) => `Event_${String(i).padStart(2, '0')}`);
    const input = claim(
      ids.map((id) => fact(id, 'msg_throw', odd, { key: `${odd}${id}` })),
      {
        findings: ids.flatMap((id) => [
          finding('dangling-throw', id),
          finding('dangling-throw', id),
        ]),
      },
    );
    const gaps = gapsOf(input);
    expect(gaps.map((g) => g.subject)).toEqual(ids.slice(0, MAX_SUBMISSION_GAPS).map(own));
    for (const g of gaps) {
      expect(GapItem.parse(g)).toEqual(g);
      expect(g.text.length).toBeLessThanOrEqual(MAX_GAP_TEXT_CHARS);
      expect(g.text).not.toMatch(/\p{Cc}/u);
      expect(g.text).not.toContain('?');
      expect(g.text).toContain('„Zeile ‚eins‘ xxx');
      expect(g.text).toMatch(/\.$/);
    }
    expect(gapsOf(input)).toEqual(gaps);
  });
});

describe('missing-info', () => {
  const sent = own('Event_Bescheid');
  const waits = `${PARTNER}#Task_AufBescheidWarten`;
  const input = (over: {
    score?: number;
    type?: string;
    key?: string;
    partnerDoc?: string;
    flow?: boolean;
    basis?: string;
  }): ClaimInput => {
    const base = claim(
      [
        fact('Event_Bescheid', 'msg_throw', 'Bescheid erstellt', { key: 'BescheidErstellt' }),
        ...(over.flow
          ? [
              {
                ref: own('Flow_1'),
                kind: 'message_flow',
                label: 'Bescheid',
                from: sent,
                to: own('Participant_Kunde'),
              },
            ]
          : []),
      ],
      {
        candidates: [
          [over.type ?? 'message', sent, waits, over.basis ?? 'lexical', over.score ?? 0.3],
        ],
        partners: {
          [waits]: {
            kind: 'msg_catch',
            label: 'Auf Nachricht warten',
            ...(over.key === undefined ? {} : { key: over.key }),
            process: PARTNER_PROCESS,
          },
        },
        partnerProcesses: {
          [PARTNER_PROCESS]: {
            name: 'Ausleihe',
            ...(over.partnerDoc === undefined ? {} : { doc: over.partnerDoc }),
          },
        },
      },
    );
    return base;
  };
  const reason = (i: ClaimInput) => decide(i).noLinks[0]?.reason ?? '';

  it('names the missing fact of a pair neither a name nor a documentation decides', () => {
    expect(decide(input({})).noLinks).toEqual([
      {
        type: 'message',
        from: sent,
        to: waits,
        reason:
          'missing-info: Ob „Auf Nachricht warten“ auf „Bescheid erstellt“ wartet, sagt keines der beiden Modelle: ' +
          'Kein gemeinsamer Nachrichtenname verbindet sie, und „Ausleihe“ ist nicht dokumentiert.',
      },
    ]);
    expect(decide(input({})).summary).toContain('1 no-links, 1 of them for want of a fact');
  });

  it('is no answer to doubt: a name, a text, a local flow, a weak or an unassigned pair', () => {
    for (const other of [
      input({ key: 'Mahnung' }),
      input({ partnerDoc: 'Verleiht Bücher.' }),
      input({ flow: true }),
      input({ score: 0.24 }),
      input({ type: 'trigger' }),
    ]) {
      expect(reason(other)).toMatch(/^Score 0\.\d\d below 0\.50: /);
    }
    expect(decide(input({ basis: 'compatible' })).noLinks).toEqual([]);
  });

  it('replaces no proposal, and no gap repeats it', () => {
    for (const score of [0.5, 0.64, 0.65, 1]) {
      const d = decide(input({ score }));
      expect([d.relations.length, d.noLinks.length], String(score)).toEqual([1, 0]);
    }
    const findings = [finding('dangling-throw', 'Event_Bescheid')];
    expect(gapsOf({ ...input({}), findings: ClaimInput.shape.findings.parse(findings) })).toEqual(
      [],
    );
    // Written in the partner's task: `judged` shows it, cut.
    const judged = {
      type: 'message' as const,
      from: sent,
      to: waits,
      origin: PARTNER,
      by: 'agent:agent-sim',
      reason: `${MISSING_INFO}: Ob …`,
    };
    const later = claim(
      [fact('Event_Bescheid', 'msg_throw', 'Bescheid erstellt', { key: 'BescheidErstellt' })],
      { findings },
    );
    expect(gapsOf(later)).toHaveLength(1);
    expect(gapsOf(ClaimInput.parse({ ...later, judged: [judged] }))).toEqual([]);
    expect(
      gapsOf(ClaimInput.parse({ ...later, judged: [{ ...judged, reason: 'near-miss: x' }] })),
    ).toHaveLength(1);
  });
});
