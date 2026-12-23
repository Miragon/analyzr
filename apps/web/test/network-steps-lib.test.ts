import { describe, expect, it } from 'vitest';

import {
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
 * sub-steps included, the strongest one per process), the marks, the picker's order.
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
      { elementId: 's-vertrieb', name: 'Vertrieb', path: 'Vertrieb', depth: 0 },
      {
        elementId: 's-auftrag',
        name: 'Ohne Namen',
        path: 'Vertrieb › Ohne Namen',
        depth: 1,
      },
      {
        elementId: 's-faktura',
        name: 'Fakturierung',
        path: 'Vertrieb › Fakturierung',
        depth: 1,
      },
      { elementId: 's-logistik', name: 'Logistik', path: 'Logistik', depth: 0 },
      { elementId: 's-personal', name: 'Personal', path: 'Personal', depth: 0 },
    ]);
  });
});
