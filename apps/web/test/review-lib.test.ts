import type { Fact } from '@analyzr/client';
import { UNSEEN_DERIVATIONS as CONTRACT_UNSEEN_DERIVATIONS } from '@analyzr/contracts';
import { describe, expect, it } from 'vitest';

import { ApiError } from '../src/lib/api';
import { correctionCandidates, endpointRole, labelSimilarity } from '../src/lib/endpoints';
import {
  bulkFlags,
  genericFlags,
  isGenericName,
  nameKey,
  nameUsage,
  nameWords,
  type GenericFlag,
} from '../src/lib/generic-names';
import { procedureText, provenanceOf } from '../src/lib/labels';
import { MAX_BULK_DECISIONS } from '../src/lib/limits';
import {
  answersSinceHold,
  conflictOf,
  currentProposal,
  derivedCallSource,
  evidenceItems,
  finishesModels,
  heldList,
  bulkPreselection,
  isBulkCall,
  isDerivedCall,
  neighbours,
  parseQueueFilters,
  isReviewItem,
  proposalsByTier,
  reviewQueue,
  someOutsideUnseenModels,
  stageCounts,
  UNSEEN_DERIVATIONS,
  unseenModelKeys,
} from '../src/lib/review';
import { assertion, fact, model, noLink, provenance, relation } from './support/fixtures';

const models = [
  model({ key: 'a', stage: 'waiting_for_review', openItems: 3 }),
  model({ key: 'b', stage: 'waiting_for_review', openItems: 1 }),
  model({ key: 'c', stage: 'incorporated', openItems: 0 }),
  model({ key: 'd', stage: 'waiting_for_clarification', openItems: 1 }),
];

const r = (
  id: string,
  from: string,
  to: string,
  extra: Parameters<typeof relation>[0] | object = {},
) => relation({ id, from, to, ...extra });

describe('review queue', () => {
  const relations = [
    r('rel_low', 'a#x', 'c#y', { confidence: 0.4, tier: 'lexical' }),
    r('rel_key_a', 'a#m', 'c#n', { confidence: 1, tier: 'key' }),
    r('rel_key_b', 'a#k', 'b#l', { confidence: 1, tier: 'key' }),
    r('rel_mid', 'a#p', 'c#q', { confidence: 0.7, tier: 'semantic' }),
    r('rel_accepted', 'a#z', 'c#z', { status: 'accepted', tier: 'rule' }),
    r('rel_held', 'a#h', 'd#h', { status: 'held', tier: 'lexical' }),
  ];

  it('sorts open proposals by confidence, then by models a decision finishes', () => {
    const queue = reviewQueue(relations, models);
    expect(queue.map((q) => q.relation.id)).toEqual([
      'rel_key_b', // 1.0 and finishes model b (its only open item)
      'rel_key_a',
      'rel_mid',
      'rel_low',
    ]);
    expect(queue[0]!.finishes).toBe(1);
    expect(queue[1]!.finishes).toBe(0);
  });

  it('includes accepted relations whose endpoint changed or is missing, never in bulk', () => {
    const withChanged = [
      ...relations,
      r('rel_changed', 'a#c', 'b#c', { status: 'accepted', endpointState: 'changed', tier: 'key' }),
      r('rel_missing', 'a#g', 'x#g', {
        status: 'accepted',
        endpointState: 'missing',
        tier: 'lexical',
        confidence: 0.3,
      }),
    ];
    expect(isReviewItem(withChanged[4]!)).toBe(false);
    expect(isReviewItem(withChanged[5]!)).toBe(false);
    expect(isReviewItem(withChanged[6]!)).toBe(true);
    const queue = reviewQueue(withChanged, models);
    expect(queue.map((q) => q.relation.id)).toEqual([
      'rel_changed', // 1.0, finishes b like rel_key_b, and a#c sorts before a#k
      'rel_key_b',
      'rel_key_a',
      'rel_mid',
      'rel_low',
      'rel_missing',
    ]);
    expect(proposalsByTier(queue).map((g) => [g.tier, g.items.map((x) => x.id)])).toEqual([
      ['key', ['rel_key_b', 'rel_key_a']],
      ['lexical', ['rel_low']],
      ['semantic', ['rel_mid']],
    ]);
  });

  it('filters by tier, model and the stage of either model', () => {
    expect(reviewQueue(relations, models, { tier: 'key' }).map((q) => q.relation.id)).toEqual([
      'rel_key_b',
      'rel_key_a',
    ]);
    expect(reviewQueue(relations, models, { model: 'b' }).map((q) => q.relation.id)).toEqual([
      'rel_key_b',
    ]);
    // every proposal touches model a (waiting for review); none touches only incorporated models
    expect(reviewQueue(relations, models, { stage: 'incorporated' })).toHaveLength(3);
    expect(reviewQueue(relations, models, { stage: 'agent_failed' })).toHaveLength(0);
  });

  it('keeps held relations in their own list, oldest hold first', () => {
    const held = [
      r('rel_h2', 'a#1', 'b#1', {
        status: 'held',
        provenance: provenance({ kind: 'decision', verdict: 'hold', at: '2026-10-08T10:00:00Z' }),
      }),
      r('rel_h1', 'a#2', 'b#2', {
        status: 'held',
        provenance: provenance({ kind: 'decision', verdict: 'hold', at: '2026-10-07T10:00:00Z' }),
      }),
      ...relations,
    ];
    // without provenance the update time counts (09:00, before both holds)
    expect(heldList(held, models).map((x) => x.id)).toEqual(['rel_held', 'rel_h1', 'rel_h2']);
    expect(heldList(held, models, { stage: 'waiting_for_clarification' }).map((x) => x.id)).toEqual(
      ['rel_held'],
    );
  });

  it('counts models per stage, every stage present', () => {
    expect(stageCounts(models)).toEqual({
      waiting_for_agent: 0,
      agent_working: 0,
      agent_failed: 0,
      waiting_for_review: 2,
      waiting_for_clarification: 1,
      incorporated: 1,
    });
  });

  it('groups proposals per tier for the bulk actions', () => {
    const groups = proposalsByTier(reviewQueue(relations, models));
    expect(groups.map((g) => [g.tier, g.items.length])).toEqual([
      ['key', 2],
      ['lexical', 1],
      ['semantic', 1],
    ]);
  });

  it('finds the neighbours in the queue; outside of it, next is the first item', () => {
    const queue = reviewQueue(relations, models);
    expect(neighbours(queue, 'rel_key_a')).toMatchObject({
      index: 1,
      previous: { id: 'rel_key_b' },
      next: { id: 'rel_mid' },
    });
    expect(neighbours(queue, 'rel_low').next).toBeNull();
    expect(neighbours(queue, 'rel_held')).toMatchObject({
      index: -1,
      previous: null,
      next: { id: 'rel_key_b' },
    });
  });

  it('counts a model as finished only when the relation is its last open item', () => {
    const open = new Map([
      ['a', 1],
      ['b', 1],
    ]);
    expect(finishesModels({ from: 'a#1', to: 'b#1' }, open)).toBe(2);
    expect(finishesModels({ from: 'a#1', to: 'a#2' }, open)).toBe(1);
    expect(finishesModels({ from: 'c#1', to: 'b#1' }, open)).toBe(1);
  });

  it('parses only known filter values from the URL', () => {
    expect(
      parseQueueFilters({ stage: 'agent_failed', tier: 'key', model: 'x/y', other: 1 }),
    ).toEqual({ stage: 'agent_failed', tier: 'key', model: 'x/y' });
    expect(parseQueueFilters({ stage: 'nope', tier: 7, model: '' })).toEqual({});
  });
});

describe('evidence, proposals and answers', () => {
  it('turns refs into known models into clickable items, everything else stays text', () => {
    expect(
      evidenceItems(
        ['a#Task_1', 'unbekannt/modell#X', 'Laut Fachkonzept 4.2', '<b>a#y</b>'],
        new Set(['a']),
      ),
    ).toEqual([
      { kind: 'ref', text: 'a#Task_1', modelKey: 'a', elementId: 'Task_1' },
      { kind: 'text', text: 'unbekannt/modell#X' },
      { kind: 'text', text: 'Laut Fachkonzept 4.2' },
      { kind: 'text', text: '<b>a#y</b>' },
    ]);
  });

  it('takes the proposal the status rests on, else the latest proposal', () => {
    const history = [
      assertion({ id: 'ast_1', rationale: 'alt' }),
      assertion({ id: 'ast_2', rationale: 'neu' }),
      assertion({ id: 'ast_3', kind: 'decision', verdict: 'hold', sourceKind: 'human' }),
    ];
    expect(currentProposal({ provenance: provenance({ assertionId: 'ast_1' }) }, history)?.id).toBe(
      'ast_1',
    );
    expect(currentProposal({ provenance: provenance({ assertionId: 'ast_3' }) }, history)?.id).toBe(
      'ast_2',
    );
    expect(currentProposal({ provenance: null }, [])).toBeNull();
  });

  it('lists the notes given after the current hold', () => {
    const history = [
      assertion({ id: 'ast_n0', kind: 'note', sourceKind: 'human', rationale: 'vorher' }),
      assertion({ id: 'ast_hold', kind: 'decision', verdict: 'hold', sourceKind: 'human' }),
      assertion({ id: 'ast_n1', kind: 'note', sourceKind: 'human', rationale: 'Antwort' }),
    ];
    const held = { provenance: provenance({ assertionId: 'ast_hold' }) };
    expect(answersSinceHold(held, history).map((a) => a.id)).toEqual(['ast_n1']);
  });
});

describe('conflicts', () => {
  const problem = (extras: Record<string, unknown>, code = 'conflict', status = 409) =>
    new ApiError(
      { type: `urn:analyzr:problem:${code}`, title: 'Conflict', status, code, ...extras } as never,
      status,
    );

  it('names the versions of a single decision', () => {
    const c = conflictOf(problem({ version: 5, detail: 'the relation is at version 5' }), 3);
    expect(c?.title).toBe('Die Relation wurde inzwischen geändert');
    expect(c?.description).toContain('Version 5');
    expect(c?.description).toContain('du hast Version 3 gesehen');
    expect(c?.description).toContain('nicht gespeichert');
    expect(conflictOf(problem({ version: 4 }, 'precondition-failed', 412))?.title).toBe(
      'Die Relation wurde inzwischen geändert',
    );
  });

  it('explains bulk mismatches and obsolete relations', () => {
    expect(
      conflictOf(problem({ mismatches: [{ id: 'rel_1', reason: 'version' }, { id: 'rel_2' }] }))
        ?.description,
    ).toContain('2 Relationen haben sich');
    expect(conflictOf(problem({ expectedCount: 3, received: 2 }))?.title).toBe(
      'Die Liste hat sich geändert',
    );
    expect(
      conflictOf(problem({ detail: 'an obsolete relation cannot be decided' }))?.description,
    ).toContain('an obsolete relation cannot be decided');
  });

  it('ignores everything that is not a conflict', () => {
    expect(conflictOf(problem({}, 'validation-failed', 422))).toBeNull();
    expect(conflictOf(new Error('offline'))).toBeNull();
  });
});

describe('generic names', () => {
  it('splits camelCase, folds umlauts and drops punctuation', () => {
    expect(nameWords('ZahlungZugeordnet')).toEqual(['zahlung', 'zugeordnet']);
    expect(nameWords('Großstörung beendet!')).toEqual(['grossstoerung', 'beendet']);
    expect(nameKey('Ware_versandbereit')).toBe(nameKey('WareVersandbereit'));
  });

  it('flags names made of generic words only', () => {
    expect(isGenericName('Antwort erhalten')).toBe(true);
    expect(isGenericName('Daten aktualisiert')).toBe(true);
    expect(isGenericName('Antwort')).toBe(true);
    expect(isGenericName('Rueckmeldung')).toBe(true);
    expect(isGenericName('Die Daten wurden aktualisiert')).toBe(false); // "wurden" is not a stop word
    expect(isGenericName('Rechnung erstellt')).toBe(false);
    expect(isGenericName('LieferungVersendet')).toBe(false);
    expect(isGenericName('')).toBe(false);
  });

  it('flags generic message names, and no name for its number of processes alone', () => {
    const facts = [
      fact({
        modelKey: 'a',
        elementId: 'T',
        kind: 'msg_throw',
        processId: 'P_a',
        label: 'Antwort senden',
        attrs: { messageName: 'Antwort' },
      }),
      fact({
        modelKey: 'b',
        elementId: 'C',
        kind: 'msg_catch',
        processId: 'P_b',
        label: 'Antwort erhalten',
        attrs: { messageName: 'Antwort' },
      }),
      fact({
        modelKey: 'c',
        elementId: 'C',
        kind: 'msg_catch',
        processId: 'P_c',
        label: 'Antwort da',
        attrs: { messageName: 'antwort' },
      }),
      fact({
        modelKey: 'a',
        elementId: 'R',
        kind: 'msg_throw',
        processId: 'P_a',
        label: 'Rechnung versenden',
        attrs: { messageName: 'RechnungVersendet' },
      }),
      fact({
        modelKey: 'b',
        elementId: 'R',
        kind: 'msg_catch',
        processId: 'P_b',
        label: 'Rechnung erhalten',
        attrs: { messageName: 'RechnungVersendet' },
      }),
    ];
    const usage = nameUsage(facts);
    const labels = new Map(facts.map((f) => [f.ref, f.label]));
    const labelOf = (ref: string) => labels.get(ref) ?? null;

    const generic = genericFlags(
      relation({ id: 'rel_1', from: 'a#T', to: 'b#C', attrs: { messageName: 'Antwort' } }),
      labelOf,
      usage,
    );
    expect(generic.map((f) => [f.kind, f.text])).toEqual([
      ['generic-word', 'Antwort'],
      ['generic-word', 'Antwort senden'],
      ['generic-word', 'Antwort erhalten'],
    ]);

    expect(
      genericFlags(
        relation({
          id: 'rel_2',
          from: 'a#R',
          to: 'b#R',
          attrs: { messageName: 'RechnungVersendet' },
        }),
        labelOf,
        usage,
      ),
    ).toEqual([]);
  });

  it('flags a name only when several processes send it and several receive it (owner decision 68)', () => {
    /** The flags of the first sender's pair with the first receiver, by who throws and catches. */
    const flagsOf = (
      senders: string[],
      receivers: string[],
      family: 'message' | 'signal' = 'message',
    ) => {
      const name = 'Zahlung zugeordnet';
      const [throws, catches] =
        family === 'message'
          ? (['msg_throw', 'msg_catch'] as const)
          : (['sig_throw', 'sig_catch'] as const);
      const attrs = family === 'message' ? { messageName: name } : { signalName: name };
      const end = (kind: Fact['kind'], elementId: string) => (key: string) =>
        fact({ modelKey: key, elementId, kind, processId: `P_${key}`, label: name, attrs });
      const facts = [...senders.map(end(throws, 'Throw')), ...receivers.map(end(catches, 'Catch'))];
      return genericFlags(
        relation({
          id: 'rel_1',
          type: family,
          from: `${senders[0]!}#Throw`,
          to: `${receivers[0]!}#Catch`,
          attrs,
        }),
        () => name,
        nameUsage(facts),
      );
    };
    // Whoever waits for the one sender belongs to it, and the other way round.
    expect(flagsOf(['a'], ['b', 'c', 'd'])).toEqual([]);
    expect(flagsOf(['a'], ['b', 'c', 'd'], 'signal')).toEqual([]);
    expect(flagsOf(['a', 'b', 'c'], ['d'])).toEqual([]);
    // Two processes that both send and wait have only each other.
    expect(flagsOf(['a', 'b'], ['b', 'a'])).toEqual([]);

    const detail =
      '„Zahlung zugeordnet“ senden 2 Prozesse und empfangen 3; prüfe, ob genau dieses Paar zusammengehört.';
    const flag = { kind: 'shared-name', text: 'Zahlung zugeordnet', detail };
    expect(flagsOf(['a', 'b'], ['c', 'd', 'e'])).toEqual([
      { ...flag, short: '2 senden, 3 empfangen' },
    ]);
    expect(flagsOf(['a', 'b'], ['c', 'd', 'e'], 'signal')).toEqual([
      { ...flag, short: '2 senden, 3 empfangen' },
    ]);
    // A process may do both; three of them leave it open again.
    expect(flagsOf(['a', 'b'], ['b', 'c']).map((f) => f.short)).toEqual(['2 senden, 2 empfangen']);
  });
});

describe('bulk accept flags', () => {
  const none = () => null;
  const usage = nameUsage([]);

  it('adds an open agent question, cut for the preview', () => {
    const long = `Gilt das ${'auch für Teillieferungen und '.repeat(10)}Rücksendungen?`;
    const flags = bulkFlags(
      relation({
        id: 'rel_q',
        from: 'a#T',
        to: 'b#C',
        attrs: { messageName: 'RechnungVersendet' },
        provenance: provenance({ question: long }),
      }),
      none,
      usage,
    );
    expect(flags.map((f) => f.kind)).toEqual(['agent-question']);
    expect(flags[0]!.text).toBe(long);
    expect(flags[0]!.detail.startsWith('Der Agent fragt nach: „Gilt das auch')).toBe(true);
    expect(flags[0]!.detail.endsWith('…“')).toBe(true);
    expect(flags[0]!.detail.length).toBeLessThan(200);
  });

  it('adds one flag per agent no-link, its reason cut for the preview', () => {
    const long = `no-evidence: ${'Die Prozesse teilen nur das Wort Rechnung. '.repeat(8)}`;
    const flags = bulkFlags(
      relation({
        id: 'rel_n',
        from: 'a#T',
        to: 'b#C',
        attrs: { messageName: 'RechnungVersendet' },
        provenance: provenance({ question: 'Auch bei Gutschriften?' }),
        noLinks: [
          noLink({ id: 'nlk_1', handle: 'agent:claude code', reason: long }),
          noLink({ id: 'nlk_2', handle: 'agent:codex', reason: '  ' }),
        ],
      }),
      none,
      usage,
    );
    expect(flags.map((f) => [f.kind, f.text])).toEqual([
      ['agent-question', 'Auch bei Gutschriften?'],
      ['agent-no-link', 'nlk_1'],
      ['agent-no-link', 'nlk_2'],
    ]);
    expect(
      flags[1]!.detail.startsWith('agent:claude code sieht keinen Zusammenhang: „no-evidence: Die'),
    ).toBe(true);
    expect(flags[1]!.detail.endsWith('…“')).toBe(true);
    expect(flags[1]!.detail.length).toBeLessThan(220);
    expect(flags[2]!.detail).toBe('agent:codex sieht keinen Zusammenhang.');
  });

  it('adds an ambiguous call target, and nothing for a plain pair', () => {
    const call = relation({
      id: 'rel_c',
      type: 'call',
      from: 'a#Call',
      to: 'b#P',
      attrs: { match: 'duplicate-process-id', calledElement: 'P' },
    });
    expect(bulkFlags(call, none, usage).map((f) => [f.kind, f.text])).toEqual([
      ['ambiguous-target', 'P'],
    ]);
    expect(
      bulkFlags(
        { ...call, attrs: { calledElement: 'P' }, provenance: provenance({ question: '  ' }) },
        none,
        usage,
      ),
    ).toEqual([]);
  });
});

describe('unique calls from derived models (M6 S2c)', () => {
  const call = relation({
    id: 'rel_d',
    type: 'call',
    from: 'a#Call_Pruefen',
    to: 'b#Process_Daten',
    confidence: 0.9,
    attrs: { calledElement: 'Process_Daten', match: 'derived-caller' },
  });

  it('isDerivedCall: an open key-tier call proposal with the trust rule’s marker', () => {
    expect(isDerivedCall(call)).toBe(true);
    expect(isDerivedCall({ ...call, status: 'accepted' })).toBe(false);
    expect(isDerivedCall({ ...call, status: 'held' })).toBe(false);
    expect(isDerivedCall({ ...call, tier: 'semantic' })).toBe(false);
    expect(isDerivedCall({ ...call, type: 'message' })).toBe(false);
    expect(isDerivedCall({ ...call, attrs: { calledElement: 'Process_Daten' } })).toBe(false);
    expect(
      isDerivedCall({ ...call, attrs: { calledElement: 'P', match: 'duplicate-process-id' } }),
    ).toBe(false);
  });

  it('gets no name flag (its target is named by id), but an agent’s question or no-link', () => {
    // „Daten prüfen“ → „Daten“: generic words only, which would flag a message pair
    const label = (ref: string) => (ref.endsWith('Call_Pruefen') ? 'Daten prüfen' : 'Daten');
    expect(bulkFlags(call, label, nameUsage([]))).toEqual([]);
    expect(
      bulkFlags({ ...call, type: 'call', attrs: { calledElement: 'P' } }, label, nameUsage([])).map(
        (f) => f.kind,
      ),
    ).toEqual(['generic-word', 'generic-word']);
    expect(
      bulkFlags(
        {
          ...call,
          provenance: provenance({ question: 'Ist das der richtige Prozess?' }),
          noLinks: [noLink({ id: 'nlk_1' })],
        },
        label,
        nameUsage([]),
      ).map((f) => f.kind),
    ).toEqual(['agent-question', 'agent-no-link']);
  });

  it('isBulkCall: such a call without a bulk flag, the numbers behind „Gesammelt annehmen“ (S2c-2)', () => {
    const asked = {
      ...call,
      provenance: provenance({ question: 'Ist das der richtige Prozess?' }),
    };
    const blank = { ...call, provenance: provenance({ question: '  ' }) };
    const objected = { ...call, noLinks: [noLink({ id: 'nlk_1' })] };
    const cases = [call, asked, blank, objected, { ...call, status: 'accepted' as const }];
    expect(cases.map(isBulkCall)).toEqual([true, false, true, false, false]);
    // exactly the derived calls the bulk dialog leaves unflagged, whatever the names
    const label = () => 'Daten';
    for (const r of cases)
      expect(isBulkCall(r), r.id).toBe(
        isDerivedCall(r) && bulkFlags(r, label, nameUsage([])).length === 0,
      );
  });

  it('bulkPreselection: every unflagged pair, or from `?bulk=calls` the unflagged calls, at most 500', () => {
    const key = relation({ id: 'rel_k', from: 'a#S', to: 'b#C', tier: 'key', confidence: 1 });
    const many = Array.from({ length: MAX_BULK_DECISIONS + 1 }, (_, i) => ({
      relation: { ...call, id: `rel_d${i}` },
      flags: [],
    }));
    const rows = [
      { relation: key, flags: [] },
      {
        relation: { ...call, id: 'rel_asked' },
        flags: [{ kind: 'agent-question' } as GenericFlag],
      },
      ...many,
    ];
    expect([...bulkPreselection(rows, 'unflagged')]).toEqual([
      'rel_k',
      ...many.map((r) => r.relation.id),
    ]);
    expect([...bulkPreselection(rows, 'calls')]).toEqual(
      many.slice(0, MAX_BULK_DECISIONS).map((r) => r.relation.id),
    );
  });

  it('names the source most callers declare that a rule can name (M6 S2c-3)', () => {
    const trust = (
      derivedKind: 'export' | 'converted' | 'reconstructed' | null,
      converter: string | null = null,
      reasons: ('no-engine' | 'agent-upload' | 'converted' | 'reconstructed')[] = ['no-engine'],
    ) => ({ class: 'derived' as const, reasons, derivedKind, converter });
    const models = [
      model({ key: 'a', trust: trust('export') }),
      model({ key: 'b', trust: trust('converted', 'x@1', ['converted']) }),
      model({ key: 'c', trust: trust('export', null, ['no-engine', 'agent-upload']) }),
      model({ key: 'd', trust: trust('reconstructed', null, ['reconstructed']) }),
      model({ key: 'e', trust: trust('converted', null, ['converted']) }),
      model({ key: 'f', trust: trust(null) }),
      model({
        key: 'g',
        trust: { class: 'modelled', reasons: [], derivedKind: null, converter: null },
      }),
    ];
    const from = (...keys: string[]) => keys.map((k) => ({ from: `${k}#Call`, to: 'g#P' }));
    expect(derivedCallSource(from('a', 'b', 'b'), models)).toEqual({
      derivedKind: 'converted',
      converter: 'x@1',
    });
    expect(derivedCallSource(from('a', 'b'), models)).toEqual({
      derivedKind: 'export',
      converter: null,
    });
    expect(derivedCallSource(from('f'), models)).toEqual({ derivedKind: 'none', converter: null });
    // agent uploads, reconstructed, a conversion without converter, modelled, unknown: nothing
    expect(derivedCallSource(from('c', 'c', 'd', 'e', 'g', 'z'), models)).toBeNull();
    expect(derivedCallSource(from('a', 'c', 'c'), models)).toEqual({
      derivedKind: 'export',
      converter: null,
    });
    // calls into a callee declared reconstructed or as told: no rule accepts them (decision 30 (2))
    const callees = [
      ...models,
      model({ key: 'r', source: { system: 'images', derived: 'reconstructed', exportedAt: null } }),
      model({ key: 't', source: { system: 'interview', derived: 'as-told', exportedAt: null } }),
    ];
    const into = (to: string, ...keys: string[]) => keys.map((k) => ({ from: `${k}#Call`, to }));
    expect(derivedCallSource([...into('r#P', 'b', 'b'), ...into('g#P', 'a')], callees)).toEqual({
      derivedKind: 'export',
      converter: null,
    });
    expect(derivedCallSource([...into('r#P', 'a'), ...into('t#P', 'b')], callees)).toBeNull();
  });

  it('names the models no auto-accept rule accepts anything on, as the contracts do (decision 30 (2))', () => {
    expect(UNSEEN_DERIVATIONS).toEqual([...CONTRACT_UNSEEN_DERIVATIONS]);
    const source = (derived: 'export' | 'converted' | 'reconstructed' | 'as-told' | null) => ({
      system: 'signavio',
      derived,
      exportedAt: null,
    });
    const models = [
      model({ key: 'bild', source: source('reconstructed') }),
      model({ key: 'interview', source: source('as-told') }),
      model({ key: 'export', source: source('export') }),
      model({ key: 'konvertiert', source: source('converted') }),
      model({ key: 'ohne', source: source(null) }),
      model({ key: 'hochgeladen', source: null }),
    ];
    expect([...unseenModelKeys(models)]).toEqual(['bild', 'interview']);
    const pair = (from: string, to: string) => ({ from: `${from}#A`, to: `${to}#B` });
    // either end counts
    expect(
      someOutsideUnseenModels([pair('bild', 'export'), pair('ohne', 'interview')], models),
    ).toBe(false);
    expect(
      someOutsideUnseenModels([pair('bild', 'export'), pair('konvertiert', 'hochgeladen')], models),
    ).toBe(true);
    expect(someOutsideUnseenModels([], models)).toBe(false);
    // models not loaded yet: offered as before
    expect(someOutsideUnseenModels([pair('bild', 'export')], [])).toBe(true);
  });
});

describe('endpoints for corrections', () => {
  it('mirrors the endpoint roles of @analyzr/relations', () => {
    const f = (o: Partial<Parameters<typeof fact>[0]>) =>
      endpointRole(fact({ modelKey: 'm', elementId: 'e', kind: 'msg_catch', ...o }));
    expect(f({ kind: 'msg_catch', eventDef: 'message' })).toEqual({ type: 'message', side: 'to' });
    expect(f({ kind: 'msg_throw', eventDef: null })).toEqual({ type: 'message', side: 'from' });
    expect(f({ kind: 'sig_throw', eventDef: 'signal' })).toEqual({ type: 'signal', side: 'from' });
    expect(f({ kind: 'sig_catch', eventDef: null })).toBeNull();
    expect(f({ kind: 'call', eventDef: null })).toEqual({ type: 'call', side: 'from' });
    expect(f({ kind: 'process', eventDef: null })).toEqual({ type: 'call', side: 'to' });
    // trigger: labelled none ends and starts directly in a process
    expect(
      f({
        kind: 'evt_end',
        eventDef: 'none',
        label: 'Fertig',
        attrs: { elementType: 'bpmn:EndEvent' },
      }),
    ).toEqual({ type: 'trigger', side: 'from' });
    expect(f({ kind: 'evt_end', eventDef: 'none', label: '' })).toBeNull();
    expect(f({ kind: 'evt_end', eventDef: 'terminate', label: 'Ende' })).toBeNull();
    expect(f({ kind: 'evt_start', eventDef: 'timer', label: 'Täglich' })).toBeNull();
    expect(
      f({ kind: 'evt_start', eventDef: 'none', label: 'Los', scope: 'subprocess' }),
    ).toBeNull();
    // scope rule: no starts/ends inside embedded subprocesses, no ends in event subprocesses
    expect(
      f({
        kind: 'msg_catch',
        eventDef: 'message',
        scope: 'subprocess',
        attrs: { elementType: 'bpmn:StartEvent' },
      }),
    ).toBeNull();
    expect(
      f({
        kind: 'msg_catch',
        eventDef: 'message',
        scope: 'event_subprocess',
        attrs: { elementType: 'bpmn:StartEvent' },
      }),
    ).toEqual({ type: 'message', side: 'to' });
    expect(
      f({
        kind: 'msg_throw',
        eventDef: 'message',
        scope: 'event_subprocess',
        attrs: { elementType: 'bpmn:EndEvent' },
      }),
    ).toBeNull();
    expect(
      f({
        kind: 'msg_catch',
        eventDef: 'message',
        scope: 'subprocess',
        attrs: { elementType: 'bpmn:IntermediateCatchEvent' },
      }),
    ).toEqual({ type: 'message', side: 'to' });
    expect(f({ kind: 'task' })).toBeNull();
  });

  const facts = [
    fact({
      modelKey: 'shop',
      elementId: 'Throw',
      kind: 'msg_throw',
      eventDef: 'message',
      processId: 'P_shop',
      label: 'Ware versandbereit',
    }),
    fact({
      modelKey: 'billing',
      elementId: 'Wrong',
      kind: 'msg_catch',
      eventDef: 'message',
      processId: 'P_bill',
      label: 'Zahlung eingegangen',
    }),
    fact({
      modelKey: 'billing',
      elementId: 'Right',
      kind: 'msg_catch',
      eventDef: 'message',
      processId: 'P_bill',
      label: 'Ware ist versandbereit',
    }),
    fact({
      modelKey: 'shipping',
      elementId: 'Other',
      kind: 'msg_catch',
      eventDef: 'message',
      processId: 'P_ship',
      label: 'Versand starten',
    }),
    fact({
      modelKey: 'shop',
      elementId: 'Own',
      kind: 'msg_catch',
      eventDef: 'message',
      processId: 'P_shop',
      label: 'Ware versandbereit',
    }),
    fact({
      modelKey: 'billing',
      elementId: 'Sig',
      kind: 'sig_catch',
      eventDef: 'signal',
      processId: 'P_bill',
      label: 'Ware versandbereit',
    }),
    fact({
      modelKey: 'billing',
      elementId: 'P_bill',
      kind: 'process',
      processId: 'P_bill',
      label: 'Rechnung',
    }),
  ];

  it('offers compatible elements in other processes, the most similar first', () => {
    const rel = { type: 'message' as const, from: 'shop#Throw', to: 'billing#Wrong' };
    const withMore = [
      ...facts,
      fact({
        modelKey: 'accounting',
        elementId: 'Mahnung',
        kind: 'msg_catch',
        eventDef: 'message',
        processId: 'P_acc',
        label: 'Mahnung erhalten',
      }),
    ];
    const ranked = correctionCandidates(rel, 'to', withMore);
    // "Ware ist versandbereit" shares words with the sender that stays; the rest by model key
    expect(ranked.map((c) => c.fact.ref)).toEqual([
      'billing#Right',
      'accounting#Mahnung',
      'shipping#Other',
    ]);
    expect(ranked[0]!.score).toBeGreaterThan(0);
    // replacing the sender: only throws, never in the receiver's process
    expect(correctionCandidates(rel, 'from', facts).map((c) => c.fact.ref)).toEqual([]);
  });

  it('allows any endpoint for a manual relation', () => {
    const rel = { type: 'manual' as const, from: 'shop#Throw', to: 'billing#Wrong' };
    const refs = correctionCandidates(rel, 'to', facts).map((c) => c.fact.ref);
    expect(refs).toContain('billing#Sig');
    expect(refs).toContain('billing#P_bill');
    expect(refs).not.toContain('shop#Own');
    expect(refs).not.toContain('billing#Wrong');
  });

  it('offers what a drawing shows in place of a call or a message', () => {
    const flow = (id: string, attrs: Record<string, string>) =>
      fact({ modelKey: 'shop', elementId: id, kind: 'message_flow', processId: null, attrs });
    const drawn = [
      fact({
        modelKey: 'shop',
        elementId: 'Sub',
        kind: 'subprocess',
        processId: 'P',
        label: 'Mahnen',
      }),
      fact({ modelKey: 'shop', elementId: 'Tells', kind: 'task', processId: 'P' }),
      fact({ modelKey: 'shop', elementId: 'Hears', kind: 'task', processId: 'P' }),
      fact({ modelKey: 'shop', elementId: 'Plain', kind: 'task', processId: 'P' }),
      flow('F1', { sourceRef: 'shop#Tells', targetPool: 'Inkasso' }),
      flow('F2', { sourcePool: 'Inkasso', targetRef: 'shop#Hears' }),
      // To a pool whose process is in the file: the flow joins the two already.
      flow('F3', { sourceRef: 'shop#Plain', targetRef: 'shop#Pool' }),
    ];
    const at = (type: 'call' | 'message' | 'signal' | 'manual', side: 'from' | 'to') =>
      correctionCandidates({ type, from: 'x#A', to: 'y#B' }, side, drawn).map((c) => c.fact.ref);
    expect(at('call', 'from')).toEqual(['shop#Sub']);
    expect(at('call', 'to')).toEqual([]);
    expect(at('message', 'from')).toEqual(['shop#Tells']);
    expect(at('message', 'to')).toEqual(['shop#Hears']);
    expect(at('signal', 'from')).toEqual([]);
    expect(at('manual', 'to')).toEqual(['shop#Hears', 'shop#Sub', 'shop#Tells']);
  });

  it('measures label similarity by shared words', () => {
    expect(labelSimilarity('Ware versandbereit', 'Ware ist versandbereit')).toBeCloseTo(2 / 3);
    expect(labelSimilarity('Ware', '')).toBe(0);
  });
});

describe('provenance from the API', () => {
  const base = { tier: 'semantic' as const, type: 'message' as const, attrs: {} };

  it('shows the agent handle with declared procedure and model', () => {
    expect(provenanceOf({ ...base, provenance: provenance() })).toEqual({
      source: 'agent',
      label: 'agent:claude code',
      detail: 'analyzr-relations@0.1.0 · claude-sonnet-5-5',
    });
  });

  it('shows the rule tier as analyzr-rules/1.0.0 and human decisions with their verdict', () => {
    expect(
      provenanceOf({
        tier: 'key',
        type: 'message',
        attrs: {},
        provenance: provenance({
          sourceKind: 'rule',
          handle: 'analyzr-rules',
          clientId: null,
          procedure: { id: 'analyzr-rules', version: '1.0.0' },
          llmModel: null,
        }),
      }),
    ).toEqual({ source: 'rule', label: 'analyzr-rules/1.0.0', detail: 'gleicher Nachrichtenname' });
    const human = provenance({
      sourceKind: 'human',
      handle: 'owner',
      kind: 'decision',
      verdict: 'reject',
      procedure: null,
      llmModel: null,
    });
    expect(provenanceOf({ ...base, provenance: human })).toEqual({
      source: 'human',
      label: 'owner',
      detail: 'abgelehnt',
    });
    expect(
      provenanceOf({ ...base, tier: 'manual', provenance: { ...human, verdict: 'accept' } }).detail,
    ).toBe('manuell angelegt');
  });

  it('writes procedures like the concept does', () => {
    expect(procedureText({ id: 'analyzr-rules', version: '1.0.0' })).toBe('analyzr-rules/1.0.0');
    expect(procedureText({ id: 'analyzr-relations', version: '0.1.0' })).toBe(
      'analyzr-relations@0.1.0',
    );
    expect(procedureText(null)).toBeNull();
  });
});
