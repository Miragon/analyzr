import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  openChoices,
  placingMark,
  stepChoices,
  stepMembers,
  stepRowNote,
  type StepPlacing,
} from '../src/lib/network-steps';
import { chainDetail, placement, step } from './support/fixtures';

/**
 * „Schritt“ on the process network map without a browser (M5 §4.5, S6): which processes each
 * live step selects (accepted, proposed and held placements on the step's live generation, its
 * sub-steps included, the strongest one per process), the marks, the picker's order; and on the
 * event-253 fixture's chain `main` (M5 §6.2), the join on real data that otherwise only the e2e
 * runs check.
 */

const steps = [
  step({ elementId: 's-personal', name: 'Personal', kind: 'support' }),
  step({
    elementId: 's-faktura',
    name: 'Fakturierung',
    parentId: 's-vertrieb',
    path: ['Vertrieb', 'Fakturierung'],
    rank: 1,
  }),
  step({ elementId: 's-logistik', name: 'Logistik', rank: 1 }),
  step({
    elementId: 's-auftrag',
    name: '  ',
    parentId: 's-vertrieb',
    path: ['Vertrieb', '  '],
  }),
  step({ elementId: 's-vertrieb', name: 'Vertrieb', childIds: ['s-auftrag', 's-faktura'] }),
];

const on = (
  id: string,
  elementId: string,
  process: string,
  status: 'accepted' | 'proposed' | 'held' | 'rejected' | 'obsolete',
  stepLive = true,
) => placement({ id, elementId, process, status, stepLive });

const detail = chainDetail({
  steps,
  placements: [
    on('p1', 's-auftrag', 'a#P', 'proposed'),
    on('p2', 's-faktura', 'a#P', 'accepted'),
    on('p3', 's-faktura', 'b#P', 'held'),
    on('p4', 's-auftrag', 'b#P', 'proposed'),
    on('p5', 's-auftrag', 'c#P', 'rejected'),
    on('p6', 's-auftrag', 'd#P', 'obsolete'),
    on('p7', 's-auftrag', 'e#P', 'accepted', false),
    on('p8', '@outside', 'f#P', 'accepted'),
    on('p9', 's-logistik', 'a#P', 'proposed'),
    on('p10', 's-gone', 'g#P', 'accepted'),
    on('p11', 's-auftrag', 'h#P', 'held'),
    on('p12', 's-faktura', 'h#P', 'accepted'),
  ],
});

const plain = (m: ReadonlyMap<string, StepPlacing> | undefined) =>
  Object.fromEntries([...(m ?? [])].sort(([x], [y]) => x.localeCompare(y)));

describe('stepMembers (M5 §4.5, S6)', () => {
  const members = stepMembers(detail);

  it('gives every live step an entry, an empty one without a process', () => {
    expect([...members.keys()].sort()).toEqual([
      's-auftrag',
      's-faktura',
      's-logistik',
      's-personal',
      's-vertrieb',
    ]);
    expect(members.get('s-personal')?.size).toBe(0);
  });

  it('counts accepted, proposed and held only, on the live generation, never @outside', () => {
    expect(plain(members.get('s-auftrag'))).toEqual({
      'a#P': 'proposed',
      'b#P': 'proposed',
      'h#P': 'held',
    });
    expect(plain(members.get('s-faktura'))).toEqual({
      'a#P': 'accepted',
      'b#P': 'held',
      'h#P': 'accepted',
    });
  });

  it('a step holds its sub-steps’ processes, each with its strongest placement there', () => {
    // accepted before held before proposed: a proposed and accepted, b proposed and held, h held
    // and accepted
    expect(plain(members.get('s-vertrieb'))).toEqual({
      'a#P': 'accepted',
      'b#P': 'held',
      'h#P': 'accepted',
    });
  });

  it('puts a process on several steps under each', () => {
    expect(plain(members.get('s-logistik'))).toEqual({ 'a#P': 'proposed' });
    expect(members.get('s-auftrag')?.has('a#P')).toBe(true);
  });

  it('never loops on a head whose parents form a cycle', () => {
    const loop = stepMembers(
      chainDetail({
        steps: [
          step({ elementId: 'x', name: 'X', parentId: 'y' }),
          step({ elementId: 'y', name: 'Y', parentId: 'x' }),
        ],
        placements: [on('p1', 'x', 'a#P', 'accepted')],
      }),
    );
    expect(plain(loop.get('x'))).toEqual({ 'a#P': 'accepted' });
    expect(plain(loop.get('y'))).toEqual({ 'a#P': 'accepted' });
  });
});

describe('the marks and the picker (S6)', () => {
  it('marks a proposal „vorgeschlagen“ and a held placement „vorgemerkt“, nothing else', () => {
    expect(placingMark('proposed')).toBe('vorgeschlagen');
    expect(placingMark('held')).toBe('vorgemerkt');
    expect(placingMark('accepted')).toBeNull();
    expect(placingMark(undefined)).toBeNull();
  });

  it('names a row’s ends that lie on the step proposed or held, once each', () => {
    const placed = new Map<string, StepPlacing>([
      ['a#P', 'proposed'],
      ['b#P', 'held'],
      ['c#P', 'accepted'],
    ]);
    const name = (ref: string) => ref.slice(0, 1).toUpperCase();
    expect(stepRowNote({ from: 'a#P', to: 'b#P' }, placed, name)).toBe(
      'Auf dem Schritt: A vorgeschlagen, B vorgemerkt',
    );
    expect(stepRowNote({ from: 'a#P', to: 'a#P' }, placed, name)).toBe(
      'Auf dem Schritt: A vorgeschlagen',
    );
    expect(stepRowNote({ from: 'c#P', to: 'x#P' }, placed, name)).toBeNull();
  });

  it('lists the steps in tree order by path, sub-steps under their parent', () => {
    expect(stepChoices(steps)).toEqual([
      { elementId: 's-vertrieb', name: 'Vertrieb', path: 'Vertrieb', depth: 0, parentId: null },
      {
        elementId: 's-auftrag',
        name: 'Ohne Namen',
        path: 'Vertrieb › Ohne Namen',
        depth: 1,
        parentId: 's-vertrieb',
      },
      {
        elementId: 's-faktura',
        name: 'Fakturierung',
        path: 'Vertrieb › Fakturierung',
        depth: 1,
        parentId: 's-vertrieb',
      },
      { elementId: 's-logistik', name: 'Logistik', path: 'Logistik', depth: 0, parentId: null },
      { elementId: 's-personal', name: 'Personal', path: 'Personal', depth: 0, parentId: null },
    ]);
  });

  it('lists the top level without a search, and the way down to the chosen step with its sub-steps', () => {
    const choices = stepChoices([
      ...steps.map((s) => (s.elementId === 's-faktura' ? { ...s, childIds: ['s-tief'] } : s)),
      step({
        elementId: 's-tief',
        name: 'Tief',
        parentId: 's-faktura',
        path: ['Vertrieb', 'Fakturierung', 'Tief'],
      }),
    ]);
    const ids = (chosen: string | null) => openChoices(choices, chosen).map((c) => c.elementId);
    const top = ['s-vertrieb', 's-logistik', 's-personal'];
    expect(ids(null)).toEqual(top);
    expect(ids('s-logistik')).toEqual(top);
    // a step the chain has no more: as „Alle Schritte“
    expect(ids('s-weg')).toEqual(top);
    expect(ids('s-vertrieb')).toEqual(['s-vertrieb', 's-auftrag', 's-faktura', ...top.slice(1)]);
    const all = ['s-vertrieb', 's-auftrag', 's-faktura', 's-tief', ...top.slice(1)];
    expect(ids('s-faktura')).toEqual(all);
    expect(ids('s-tief')).toEqual(all);
  });
});

/**
 * The chain `main` of `nordwind-handel` at event 253 (M5 §6.2, S6's review): its 34 steps (id,
 * parent, rank) and 29 placements (process, step, status), as `packages/relations` holds them.
 */
const FIXTURE = JSON.parse(
  readFileSync(
    resolve(
      import.meta.dirname,
      '../../../packages/relations/test/fixtures/nordwind-demo-253.json',
    ),
    'utf8',
  ),
) as {
  valueChain: {
    steps: { id: string; parent: string | null; rank: number }[];
    placements: { process: string; step: string; status: 'accepted' | 'proposed' | 'held' }[];
  };
};

describe('stepMembers on the event-253 fixture (M5 §6.2, S6)', () => {
  const { steps: raw, placements: placedRaw } = FIXTURE.valueChain;
  const demo = chainDetail({
    steps: raw.map((s) =>
      step({
        elementId: s.id,
        name: s.id.replace(/^step-/, ''),
        parentId: s.parent,
        rank: s.rank,
        childIds: raw.filter((c) => c.parent === s.id).map((c) => c.id),
        path: [...(s.parent ? [s.parent.replace(/^step-/, '')] : []), s.id.replace(/^step-/, '')],
      }),
    ),
    placements: placedRaw.map((p, i) => on(`plc_${i}`, p.step, p.process, p.status)),
  });
  const members = stepMembers(demo);
  const sizes = (ids: readonly string[]) =>
    Object.fromEntries(ids.map((id) => [id, members.get(id)?.size]));

  it('selects what the REST answer on `analyzr-m5` selects, sub-steps included', () => {
    expect(raw).toHaveLength(34);
    expect(placedRaw).toHaveLength(29);
    const top = raw.filter((s) => s.parent === null).map((s) => s.id);
    expect(sizes(top)).toEqual({
      'step-beschaffung': 5,
      'step-fakturierung': 4,
      'step-it-services': 1,
      'step-kundenservice': 3,
      'step-lagerhaltung': 4,
      'step-personal': 0,
      'step-qualitaetsmanagement': 0,
      'step-rechnungswesen': 3,
      'step-unternehmenssteuerung': 0,
      'step-versand': 5,
      'step-vertrieb': 4,
      'step-zentrale-dienste': 0,
    });
    // the sub-steps network.spec chooses: „Mahnwesen“ with one process, „Vertrieb“'s from two
    expect(sizes(['step-mahnwesen', 'step-auftragsabwicklung', 'step-partnermanagement'])).toEqual({
      'step-mahnwesen': 1,
      'step-auftragsabwicklung': 2,
      'step-partnermanagement': 2,
    });
    expect(demo.placements.filter((p) => p.elementId === 'step-vertrieb')).toEqual([]);
  });

  it('puts each of the 29 processes under one top-level step, every one „vorgeschlagen“', () => {
    const top = raw.filter((s) => s.parent === null).map((s) => s.id);
    const under = top.flatMap((id) => [...(members.get(id)?.entries() ?? [])]);
    expect(under).toHaveLength(29);
    expect(new Set(under.map(([ref]) => ref)).size).toBe(29);
    expect(new Set(under.map(([, placing]) => placingMark(placing)))).toEqual(
      new Set(['vorgeschlagen']),
    );
  });

  it('lists the 34 steps with every sub-step right under its parent or a sibling', () => {
    const listed = stepChoices(demo.steps);
    expect(listed).toHaveLength(34);
    const parentOf = new Map(raw.map((s) => [s.id, s.parent]));
    listed.forEach((c, i) => {
      const parent = parentOf.get(c.elementId);
      if (parent == null) return expect(c.depth).toBe(0);
      const before = listed[i - 1]!.elementId;
      expect([before, parentOf.get(before)]).toContain(parent);
      expect(c.depth).toBe(1);
    });
  });
});
