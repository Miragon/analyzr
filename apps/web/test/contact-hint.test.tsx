/**
 * The hint on likely contact data in agents' texts (M6 S7 step 4): the
 * component's words per kind, and every place that shows an agent's text (the
 * open-question card with „Warum?“ closed and open, „Zur Information“, the
 * review details with their history, „Kein Zusammenhang laut Agent“, the
 * placement card, „Ohne Schritt“, the customer export's count and where it
 * sends the reader). Texts from analyzr's code and from humans never get one,
 * whatever they hold.
 */
import type { NoLink, OpenQuestion, Placement, Relation, RelationAssertion } from '@analyzr/client';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { ContactHint } from '../src/components/contact-hint';
import CustomerExportDialog from '../src/components/open-questions/customer-export-dialog';
import { InfoItem, QuestionItem } from '../src/components/open-questions/question-item';
import { NoLinkList } from '../src/components/review/no-link-list';
import { ReviewDetails } from '../src/components/review/review-details';
import { PlacementCard } from '../src/components/value-chain/placement-card';
import { UnplacedList } from '../src/components/value-chain/unplaced-list';
import {
  exportContactText,
  exportContacts,
  type OpenQuestionFilters,
} from '../src/lib/open-questions';
import { bareResolver } from '../src/lib/refs';
import type { UnplacedItem } from '../src/lib/value-chain';
import {
  assertion,
  noLink,
  openQuestion,
  openQuestionPage,
  placement,
  placementAssertion,
  provenance,
  relation,
} from './support/fixtures';
import { json, renderWithRouter, stubApi } from './support/render';

const MAIL = 'service@nordwind.example';
const PHONE = '+49 30 1234567';
const IBAN = 'DE89 3704 0044 0532 0130 00';
const hintOf = (what: string) =>
  `Enthält vermutlich ${what}. Prüf das, bevor du den Text weitergibst.`;
const EMAIL_HINT = hintOf('eine E-Mail-Adresse');
const PHONE_HINT = hintOf('eine Telefonnummer');
const IBAN_HINT = hintOf('eine IBAN');

const hints = (within_: HTMLElement = document.body) =>
  within(within_)
    .queryAllByTestId('contact-hint')
    .map((h) => h.textContent);

describe('the hint', () => {
  it.each([
    [`Laut ${MAIL}.`, EMAIL_HINT],
    [`Ruf ${PHONE} an.`, PHONE_HINT],
    [`Zahlung auf ${IBAN}.`, IBAN_HINT],
    [`${MAIL}, ${PHONE}`, hintOf('eine E-Mail-Adresse und eine Telefonnummer')],
    [
      `${MAIL}, versand@nordwind.example\n${PHONE}\n${IBAN}`,
      hintOf('2 E-Mail-Adressen, eine Telefonnummer und eine IBAN'),
    ],
  ])('names what %j holds, in words beside a decorative icon', async (text, expected) => {
    await renderWithRouter(<ContactHint text={text} />);
    const hint = await screen.findByRole('note');
    expect(hint.textContent).toBe(expected);
    expect(hint.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    // never repeats the data itself, and the status colour stays on the icon
    expect(hint.className).toContain('text-foreground');
  });

  it('is absent without a match and without a text', async () => {
    await renderWithRouter(
      <>
        <ContactHint text="Rechnung 0090001234 vom 01.10.2026, Version 0.2.1" />
        <ContactHint text={null} />
        <ContactHint text="" />
        <ContactHint text={MAIL} />
      </>,
    );
    await screen.findByTestId('contact-hint');
    expect(hints()).toEqual([EMAIL_HINT]);
  });
});

const agent = { sourceKind: 'agent' as const, handle: 'agent:sim', seq: 9 };
const human = { sourceKind: 'human' as const, handle: 'owner', seq: 9 };

/** Items whose agent's text holds contact data: behind „Warum?“, or as the question itself. */
const unsure = openQuestion({
  id: 'q-0000000000000001',
  kind: 'placement-unsure',
  source: 'unsure',
  subject: { type: 'process', id: 'a/order#Process_Order' },
  text: 'Auf welchen Schritt der Wertschöpfungskette gehört „Auftrag“?',
  detail: `Laut Dokumentation bei ${MAIL} zu erfragen.`,
  raisedBy: agent,
});
const coded = openQuestion({
  id: 'q-0000000000000002',
  kind: 'external-partner',
  source: 'no-link',
  text: 'Ist der Partner von „Ware melden“ extern, oder fehlt sein Modell?',
  detail: `collaboration: Der Spediteur (${PHONE}) hat kein Modell.`,
  raisedBy: agent,
});
/** A finding a coded no-link joined: only the attributed line is the agent's. */
const merged = openQuestion({
  id: 'q-0000000000000003',
  detail:
    'Das eingetragene Ziel „Pay“ gibt es in keinem Modell.\n' +
    `Laut Agent: call-target: Zahlung auf ${IBAN}.`,
});
const asked = openQuestion({
  id: 'q-0000000000000004',
  kind: 'agent-question',
  source: 'agent-question',
  group: 'agent',
  subject: { type: 'relation', id: 'rel_01ASKED' },
  text: `Gilt ${MAIL} auch für Teillieferungen?`,
  raisedBy: agent,
});
/** Texts from the code and from humans, each with contact data. */
const fromCode = openQuestion({
  id: 'q-0000000000000005',
  kind: 'black-box-partner',
  source: 'signal',
  text: `Ist „${MAIL}“ ein externer Partner, oder fehlt sein Modell?`,
  detail: `Der Pool „${MAIL}“ hat im Modell keinen Prozess.`,
});
const unsureClean = openQuestion({
  ...unsure,
  id: 'q-0000000000000006',
  text: `Auf welchen Schritt der Wertschöpfungskette gehört „Post an ${MAIL}“?`,
  detail: 'Passt zu zwei Schritten.',
});
const held = openQuestion({
  id: 'q-0000000000000007',
  kind: 'held',
  source: 'hold',
  subject: { type: 'relation', id: 'rel_01HELD' },
  text: `Weiß ${MAIL}, wer die Rechnung verschickt?`,
  context: `Ruf ${PHONE} an.`,
  raisedBy: human,
});

const card = (id: string) =>
  screen.getAllByTestId('open-question').find((r) => r.dataset['questionId'] === id)!;

describe('the open-question card', () => {
  const list = (items: readonly OpenQuestion[], compact = false) =>
    renderWithRouter(
      <ul>
        {items.map((q) => (
          <QuestionItem key={q.id} q={q} project="demo" resolve={bareResolver} compact={compact} />
        ))}
      </ul>,
    );

  it.each([false, true])(
    'shows it on the card itself, with „Warum?“ closed and open (compact: %s)',
    async (compact) => {
      stubApi({});
      await list([unsure, coded, merged, asked], compact);
      const expected: [string, string][] = [
        [unsure.id, EMAIL_HINT],
        [coded.id, PHONE_HINT],
        [merged.id, IBAN_HINT],
        [asked.id, EMAIL_HINT],
      ];
      await screen.findAllByTestId('contact-hint');
      for (const [id, text] of expected) expect(hints(card(id)), id).toEqual([text]);
      const user = userEvent.setup();
      for (const q of [unsure, coded, merged]) {
        const why = within(card(q.id)).getByTestId('question-why');
        const hint = within(card(q.id)).getByTestId('contact-hint');
        expect(why.hasAttribute('open')).toBe(false);
        expect(why.contains(hint)).toBe(false);
        await user.click(within(why).getByText('Warum?'));
        expect(why.hasAttribute('open')).toBe(true);
      }
      for (const [id, text] of expected) expect(hints(card(id)), id).toEqual([text]);
    },
  );

  it('shows none for texts from the code or from a human', async () => {
    stubApi({});
    await list([fromCode, unsureClean, held, unsure]);
    // the last card's hint is there, so the others were checked
    await within(card(unsure.id)).findByTestId('contact-hint');
    for (const q of [fromCode, unsureClean, held]) expect(hints(card(q.id)), q.id).toEqual([]);
  });

  it('shows it at an agent’s summary in „Zur Information“, closed and open', async () => {
    stubApi({});
    const summary = openQuestion({
      id: 'q-0000000000000008',
      kind: 'summary-note',
      source: 'summary',
      group: 'info',
      subject: { type: 'model', id: 'a/order' },
      text: `Der Ansprechpartner ${MAIL} fehlt als Modell.`,
      raisedBy: agent,
    });
    const descriptive = openQuestion({
      id: 'q-0000000000000009',
      kind: 'descriptive-model',
      source: 'signal',
      group: 'info',
      text: `„${MAIL}“ hat keinen ausführbaren Prozess.`,
    });
    await renderWithRouter(
      <ul>
        <InfoItem q={descriptive} project="demo" />
        <InfoItem q={summary} project="demo" />
      </ul>,
    );
    await screen.findByTestId('contact-hint');
    expect(hints(card(summary.id))).toEqual([EMAIL_HINT]);
    expect(hints(card(descriptive.id))).toEqual([]);
    await userEvent.setup().click(screen.getByText('Zusammenfassung des Agenten anzeigen'));
    expect(hints(card(summary.id))).toEqual([EMAIL_HINT]);
  });
});

describe('the review details', () => {
  const show = (assertions: readonly RelationAssertion[], overrides: Partial<Relation> = {}) => {
    stubApi({});
    return renderWithRouter(
      <ReviewDetails
        project="demo"
        relation={relation({
          id: 'rel_01',
          from: 'a/order#Send',
          to: 'b/billing#Catch',
          tier: 'semantic',
          provenance: provenance({ assertionId: 'asr_2' }),
          ...overrides,
        })}
        assertions={assertions}
        resolve={bareResolver}
        modelKeys={new Set(['a/order', 'b/billing'])}
      />,
    );
  };

  it('shows it at the question, each no-link’s reason, the rationale, the evidence and an earlier proposal', async () => {
    await show(
      [
        assertion({ id: 'asr_1', seq: 1, rationale: `Früher: ${PHONE}.` }),
        assertion({
          id: 'asr_2',
          seq: 2,
          rationale: `Rückfrage an ${MAIL}.`,
          question: `Gilt ${PHONE} noch?`,
          evidence: ['a/order#Send', `Handbuch, Konto ${IBAN}`],
        }),
      ],
      {
        noLinks: [
          noLink({ id: 'nlk_1', reason: `no-evidence: ${MAIL} meint etwas anderes.` }),
          noLink({ id: 'nlk_2' }),
        ],
      },
    );
    await screen.findAllByTestId('contact-hint');
    expect(hints(screen.getByTestId('agent-question'))).toEqual([PHONE_HINT]);
    const [first, second] = screen.getAllByTestId('agent-no-link');
    expect(hints(first)).toEqual([EMAIL_HINT]);
    expect(hints(second)).toEqual([]);
    expect(hints(screen.getByRole('region', { name: 'Begründung' }))).toEqual([EMAIL_HINT]);
    expect(hints(screen.getByRole('region', { name: 'Belege' }))).toEqual([IBAN_HINT]);
    // „Verlauf“ repeats no text of the proposal shown above, so only the earlier one has a hint
    expect(hints(screen.getByTestId('review-history'))).toEqual([PHONE_HINT]);
  });

  it('shows none for a human’s hold, answer and proposal', async () => {
    const byOwner = { sourceKind: 'human' as const, handle: 'owner', tier: null, confidence: null };
    await show(
      [
        assertion({
          id: 'asr_1',
          seq: 1,
          ...byOwner,
          rationale: `Von Hand, siehe ${MAIL}.`,
          evidence: [MAIL],
        }),
        assertion({
          id: 'asr_2',
          seq: 2,
          ...byOwner,
          kind: 'decision',
          verdict: 'hold',
          rationale: `Ruf ${PHONE} an.`,
          question: `Weiß ${MAIL} das?`,
        }),
        assertion({ id: 'asr_3', seq: 3, ...byOwner, kind: 'note', rationale: `Ja, ${MAIL}.` }),
      ],
      {
        status: 'held',
        provenance: provenance({
          assertionId: 'asr_2',
          kind: 'decision',
          verdict: 'hold',
          sourceKind: 'human',
          rationale: `Ruf ${PHONE} an.`,
          question: `Weiß ${MAIL} das?`,
        }),
        noLinks: [noLink({ reason: `no-evidence: ${PHONE} ist die Zentrale.` })],
      },
    );
    // the agent's no-link has its hint, so the humans' texts around it were passed over
    await screen.findByTestId('contact-hint');
    expect(screen.getByTestId('hold-answer-latest').textContent).toContain(MAIL);
    expect(hints(screen.getByTestId('agent-no-links'))).toEqual([PHONE_HINT]);
    expect(hints()).toEqual([PHONE_HINT]);
  });
});

describe('„Kein Zusammenhang laut Agent“', () => {
  it('shows it at each reason with contact data, also on a pair without a relation', async () => {
    const item = (id: string, reason: string): NoLink => ({
      ...noLink({ id, reason }),
      type: 'message',
      from: 'a/order#Send',
      to: 'b/billing#Catch',
    });
    await renderWithRouter(
      <NoLinkList
        items={[
          item('nlk_1', `no-evidence: Laut ${MAIL} nicht verbunden.`),
          item('nlk_2', 'no-evidence: Die Ereignisse betreffen verschiedene Vorgänge.'),
          item('nlk_3', `generic-name: Beide nennen ${PHONE}.`),
        ]}
        resolve={bareResolver}
        filtered={false}
      />,
    );
    await screen.findAllByTestId('contact-hint');
    expect(screen.getAllByTestId('no-link-item').map((i) => hints(i))).toEqual([
      [EMAIL_HINT],
      [],
      [PHONE_HINT],
    ]);
  });
});

describe('„Ohne Schritt“', () => {
  it('shows it at the agent’s reason, none at a process’s name', async () => {
    const item = (process: string, reason: string | null, name = process): UnplacedItem => ({
      process,
      name,
      modelKey: 'a/order',
      hints: [],
      unsure:
        reason === null
          ? null
          : {
              process,
              name,
              reason,
              by: 'agent:sim',
              at: '2026-10-09T08:30:00.000Z',
              current: true,
            },
    });
    await renderWithRouter(
      <UnplacedList
        project="demo"
        items={[
          item('a/order#P_1', `Laut ${MAIL} zwei Schritte möglich.`),
          item('a/order#P_2', 'Passt zu zwei Schritten.', `Post an ${MAIL}`),
          item('a/order#P_3', null, `Anruf bei ${PHONE}`),
        ]}
        steps={[]}
        canReview={false}
        onSelectStep={() => undefined}
      />,
    );
    await screen.findAllByTestId('contact-hint');
    expect(screen.getAllByTestId('unplaced-process').map((i) => hints(i))).toEqual([
      [EMAIL_HINT],
      [],
      [],
    ]);
  });
});

describe('the placement card', () => {
  const show = (p: Placement, items: ReturnType<typeof placementAssertion>[]) => {
    stubApi({
      [`GET /api/v1/projects/demo/value-chains/main/placements/${p.id}/assertions`]: () =>
        json({ items, nextCursor: null }),
    });
    return renderWithRouter(
      <PlacementCard
        project="demo"
        placement={p}
        modelKeys={new Set(['a/order'])}
        stepOptions={[]}
        active
        canReview={false}
        shortcuts={false}
        onActivate={() => undefined}
        onSelectStep={() => undefined}
        onDecided={() => undefined}
        onReload={() => undefined}
      />,
    );
  };
  const base = placement({ id: 'plc_01', elementId: 's-1', process: 'a/order#P' });
  const prov = base.provenance!;

  it('shows it at the agent’s rationale, question and evidence', async () => {
    const rationale = `Rückfrage an ${MAIL}.`;
    const question = `Gilt ${PHONE} noch?`;
    await show({ ...base, provenance: { ...prov, rationale, question } }, [
      placementAssertion({
        id: 'pas_01PROPOSAL',
        rationale,
        question,
        evidence: [`Konto ${IBAN}`],
      }),
    ]);
    await screen.findAllByTestId('contact-hint');
    expect(hints()).toEqual([EMAIL_HINT, PHONE_HINT]);
    expect(hints(screen.getByTestId('placement-question'))).toEqual([PHONE_HINT]);
    await userEvent.setup().click(screen.getByText('Details'));
    await waitFor(() =>
      expect(hints(screen.getByTestId('placement-details'))).toEqual([IBAN_HINT]),
    );
  });

  it('shows none for a human’s decision, only at the agent’s proposal in „Verlauf“', async () => {
    const rationale = `Mit ${MAIL} geklärt.`;
    await show(
      {
        ...base,
        status: 'rejected',
        provenance: {
          ...prov,
          assertionId: 'pas_2',
          kind: 'decision',
          verdict: 'reject',
          sourceKind: 'human',
          handle: 'owner',
          rationale,
        },
      },
      [
        placementAssertion({ id: 'pas_1', seq: 1, rationale: `Passt laut ${PHONE}.` }),
        placementAssertion({
          id: 'pas_2',
          seq: 2,
          kind: 'decision',
          verdict: 'reject',
          sourceKind: 'human',
          handle: 'owner',
          rationale,
        }),
      ],
    );
    await userEvent.setup().click(await screen.findByText('Details'));
    await screen.findByTestId('contact-hint');
    expect(screen.getByTestId('placement-card').textContent).toContain(rationale);
    expect(hints()).toEqual([PHONE_HINT]);
    expect(hints(screen.getByTestId('placement-details'))).toEqual([PHONE_HINT]);
  });

  it('shows none for a human’s hold: its note, question and answer', async () => {
    const hold = {
      kind: 'decision' as const,
      verdict: 'hold' as const,
      sourceKind: 'human' as const,
      handle: 'owner',
      rationale: `Ruf ${PHONE} an.`,
      question: `Weiß ${MAIL} das?`,
    };
    await show(
      { ...base, status: 'held', provenance: { ...prov, ...hold, assertionId: 'pas_2' } },
      [
        placementAssertion({ id: 'pas_1', seq: 1, evidence: [`Konto ${IBAN}`] }),
        placementAssertion({ id: 'pas_2', seq: 2, ...hold }),
        placementAssertion({
          id: 'pas_3',
          seq: 3,
          kind: 'note',
          sourceKind: 'human',
          handle: 'owner',
          rationale: `Ja, ${MAIL}.`,
        }),
      ],
    );
    await userEvent.setup().click(await screen.findByText('Details'));
    // the agent's evidence has its hint (under „Belege“ and in „Verlauf“), so the hold's texts
    // above were passed over
    await screen.findAllByTestId('contact-hint');
    expect(screen.getByTestId('placement-question').textContent).toContain(MAIL);
    expect((await screen.findByTestId('placement-answer')).textContent).toContain(MAIL);
    expect(hints(screen.getByTestId('placement-question'))).toEqual([]);
    expect(hints()).toEqual([IBAN_HINT, IBAN_HINT]);
    expect(hints(screen.getByTestId('placement-details'))).toEqual([IBAN_HINT, IBAN_HINT]);
  });

  it.each(['rule', 'human'] as const)(
    'shows none at the evidence of a proposal by a %s, only at an agent’s earlier one',
    async (sourceKind) => {
      const by = {
        sourceKind,
        handle: sourceKind === 'human' ? 'owner' : 'rule:analyzr',
        rationale: `Der Schritt nennt ${MAIL}.`,
      };
      const evidence = [`Handbuch, Konto ${IBAN}`];
      await show({ ...base, provenance: { ...prov, ...by, assertionId: 'pas_2' } }, [
        placementAssertion({ id: 'pas_1', seq: 1, rationale: `Passt laut ${PHONE}.` }),
        placementAssertion({ id: 'pas_2', seq: 2, ...by, evidence }),
      ]);
      await userEvent.setup().click(await screen.findByText('Details'));
      // the agent's earlier proposal has its hint, so the evidence above was passed over
      await screen.findAllByTestId('contact-hint');
      expect(screen.getAllByRole('list', { name: 'Belege' })[0]?.textContent).toBe(evidence[0]);
      expect(hints()).toEqual([PHONE_HINT]);
    },
  );
});

describe('the customer export’s dialog', () => {
  const LIST = 'GET /api/v1/projects/demo/open-questions';
  const line = () => screen.getByTestId('customer-export-contacts');
  /** With both kinds in the choice, the line also says where the agents' questions are. */
  const text = (questions: string, withAgents = false) =>
    `${questions} im Text eines Agenten vermutlich Kontaktdaten (E-Mail-Adresse, Telefonnummer ` +
    'oder IBAN). Prüf das, bevor du die Datei weitergibst: Der Hinweis steht auf der Karte in ' +
    '„Offene Fragen“.' +
    (withAgents ? ' Fragen der Agenten findest du dort unter der Art „Frage eines Agenten“.' : '');
  const open = (filters: OpenQuestionFilters = {}, agentQuestions = 1) =>
    renderWithRouter(
      <CustomerExportDialog
        project="demo"
        open
        onOpenChange={() => undefined}
        filters={filters}
        agentQuestions={agentQuestions}
      />,
    );
  const elsewhere = openQuestion({ ...coded, id: 'q-000000000000000a', modelKeys: ['c/shipping'] });
  const marked = openQuestion({ ...unsure, id: 'q-000000000000000b', state: 'answered' });
  const all = [unsure, elsewhere, asked, marked, fromCode, unsureClean, held];
  const serve = (items: readonly OpenQuestion[]) =>
    stubApi({ [LIST]: (call) => json(openQuestionPage(items, call.search)) });

  it('counts the questions the current choice exports, before the download', async () => {
    serve(all);
    await open();
    // „Zu klären“, open: the unsure verdict and the no-link; not the marked item, not analyzr's
    // own or a human's text, and the agents' question only once the box is ticked
    await waitFor(() => expect(line().textContent).toBe(text('2 der Fragen enthalten')));
    expect(line().getAttribute('role')).toBe('status');
    expect(line().querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    const download = screen.getByTestId('customer-export-download');
    expect(download.getAttribute('aria-describedby')).toBe(line().id);
    expect(download).toHaveProperty('disabled', false);
    const box = screen.getByRole('checkbox', { name: /Auch Fragen der Agenten/ });
    await userEvent.setup().click(box);
    expect(line().textContent).toBe(text('3 der Fragen enthalten', true));
    await userEvent.setup().click(box);
    expect(line().textContent).toBe(text('2 der Fragen enthalten'));
  });

  it('names only the kinds of the agents’ questions that have a hint', () => {
    const missing = openQuestion({
      ...asked,
      id: 'q-000000000000000c',
      kind: 'missing-info',
      source: 'gap',
      group: 'agent',
      detail: `Frag ${MAIL}.`,
    });
    const said = (items: OpenQuestion[], withAgents = true) =>
      exportContactText(exportContacts(items, {}, withAgents), withAgents);
    expect(said([unsure, missing])).toMatch(/ dort unter der Art „Angabe fehlt“\.$/);
    expect(said([missing, asked])).toMatch(
      / dort unter den Arten „Angabe fehlt“ und „Frage eines Agenten“\.$/,
    );
    // Ticked, but the agents' questions have none: nothing to look up elsewhere.
    expect(said([unsure, { ...missing, detail: 'Nichts.' }])).toMatch(/„Offene Fragen“\.$/);
    expect(said([missing], false)).toBeNull();
  });

  it('counts under the list’s filters, and the agents’ questions while „Art“ shows them', async () => {
    serve(all);
    const { unmount } = await open({ model: 'c' });
    await waitFor(() => expect(line().textContent).toBe(text('Eine der Fragen enthält')));
    unmount();
    await open({ kind: 'agent-question' }, 0);
    await waitFor(() => expect(line().textContent).toBe(text('Eine der Fragen enthält')));
  });

  it('says nothing without a match, and says when it does not know (yet)', async () => {
    let answer: (response: Response) => void = () => undefined;
    stubApi({ [LIST]: () => new Promise<Response>((resolve) => (answer = resolve)) });
    const { unmount } = await open();
    await waitFor(() =>
      expect(line().textContent).toBe(
        'Die Texte der Agenten werden noch auf Kontaktdaten geprüft …',
      ),
    );
    // it never keeps anyone from downloading
    expect(screen.getByTestId('customer-export-download')).toHaveProperty('disabled', false);
    answer(json(openQuestionPage([fromCode, unsureClean, held], '')));
    await waitFor(() => expect(line().textContent).toBe(''));
    unmount();
    stubApi({});
    await open();
    await waitFor(() =>
      expect(line().textContent).toBe(
        'Ob Texte von Agenten Kontaktdaten enthalten, ließ sich nicht prüfen.',
      ),
    );
    expect(screen.getByTestId('customer-export-download')).toHaveProperty('disabled', false);
  });
});
