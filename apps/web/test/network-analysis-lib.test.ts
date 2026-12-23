import type { ImpactEntry, NetworkEdgeType } from '@analyzr/client';
import { describe, expect, it } from 'vitest';

import {
  CERTAINTY_LABEL,
  NEIGHBOURS_SHOWN_LIST,
  answers,
  impactTitle,
  neighboursShown,
  pathsTitle,
  viaEdgeKey,
} from '../src/lib/network';
import {
  PATH_HINTS,
  distanceTitle,
  impactGroups,
  impactLines,
  impactReason,
  onlyGenericKeys,
  pathLines,
} from '../src/lib/network-analysis';

/**
 * The impact and paths texts and rules of the map's panel (M5 §3.2, §4.8, S5), without a page:
 * the `via` edge's key by the core's orientation, the reasons per type and direction, the
 * groups and their cap, the lines, and the check that keeps a stale answer off the panel.
 */

const entry = (
  type: NetworkEdgeType,
  distance = 1,
  from = 'u#P',
): Pick<ImpactEntry, 'ref' | 'distance' | 'via'> => ({
  ref: 'v#P',
  distance,
  via: { from, type, relationIds: [] },
});
const names: Record<string, string> = { 'u#P': 'Kreditprüfung', 'w#P': 'Order handling' };
const nameOf = (ref: string) => names[ref] ?? ref;
const one = (key: string) => ({ keys: [key], keyCount: 1 });

describe('the edge an impact entry was reached over (§3.2)', () => {
  it('runs a call against its arrow for dependents and along it for dependencies, others the other way', () => {
    // the core's `stepOf`: impact walks a call [to, from], every other type [from, to]; the
    // reverse walk the other way round; `via.from` is where the step started
    const types: NetworkEdgeType[] = ['call', 'message', 'signal', 'trigger', 'manual', 'flow'];
    expect(types.map((t) => viaEdgeKey('dependents', entry(t)))).toEqual([
      'call|v#P|u#P',
      'message|u#P|v#P',
      'signal|u#P|v#P',
      'trigger|u#P|v#P',
      'manual|u#P|v#P',
      'flow|u#P|v#P',
    ]);
    expect(types.map((t) => viaEdgeKey('dependencies', entry(t)))).toEqual([
      'call|u#P|v#P',
      'message|v#P|u#P',
      'signal|v#P|u#P',
      'trigger|v#P|u#P',
      'manual|v#P|u#P',
      'flow|v#P|u#P',
    ]);
  });
});

describe('an impact row’s reason (§4.8)', () => {
  it('words each type for dependents, with the one name of a message or signal', () => {
    const reason = (type: NetworkEdgeType, edge?: { keys: string[]; keyCount: number }, d = 1) =>
      impactReason('dependents', entry(type, d), edge, nameOf);
    expect(reason('call')).toBe('ruft „Kreditprüfung“ auf');
    expect(reason('message', one('Kreditprüfung abgeschlossen'))).toBe(
      'empfängt „Kreditprüfung abgeschlossen“',
    );
    // past distance 1 the sender, which is not the start
    expect(reason('message', one('Kreditprüfung abgeschlossen'), 2)).toBe(
      'empfängt „Kreditprüfung abgeschlossen“ von „Kreditprüfung“',
    );
    // several names or none known: the sender
    expect(reason('message', { keys: ['A', 'B'], keyCount: 2 })).toBe(
      'empfängt eine Nachricht von „Kreditprüfung“',
    );
    expect(reason('message')).toBe('empfängt eine Nachricht von „Kreditprüfung“');
    expect(reason('signal', one('Zahlung eingegangen'))).toBe(
      'fängt das Signal „Zahlung eingegangen“',
    );
    expect(reason('signal')).toBe('fängt ein Signal von „Kreditprüfung“');
    expect(reason('trigger')).toBe('startet, wenn „Kreditprüfung“ endet');
    expect(reason('manual')).toBe('über manuelle Relation');
    expect(reason('flow', one('Versandauftrag'))).toBe('empfängt „Versandauftrag“ im Modell');
  });

  it('words each type for dependencies, the other way', () => {
    const reason = (type: NetworkEdgeType, edge?: { keys: string[]; keyCount: number }, d = 1) =>
      impactReason('dependencies', entry(type, d), edge, nameOf);
    expect(reason('call')).toBe('wird von „Kreditprüfung“ aufgerufen');
    expect(reason('message', one('Bestellung'))).toBe('sendet „Bestellung“');
    expect(reason('message', one('Bestellung'), 3)).toBe('sendet „Bestellung“ an „Kreditprüfung“');
    expect(reason('signal', one('Alarm'))).toBe('sendet das Signal „Alarm“');
    expect(reason('trigger')).toBe('startet mit seinem Ende „Kreditprüfung“');
    expect(reason('manual')).toBe('über manuelle Relation');
    expect(reason('flow')).toBe('sendet eine Nachricht an „Kreditprüfung“ im Modell');
  });

  it('flags a `via` edge whose names are all generic, never one with a business name', () => {
    expect(onlyGenericKeys({ keys: ['Antwort erhalten'], keyCount: 1 })).toBe(true);
    expect(onlyGenericKeys({ keys: ['Antwort', 'Rückmeldung'], keyCount: 2 })).toBe(true);
    expect(onlyGenericKeys({ keys: ['Antwort', 'Kreditprüfung abgeschlossen'], keyCount: 2 })).toBe(
      false,
    );
    // names not all listed, none at all, no edge: no flag
    expect(onlyGenericKeys({ keys: ['Antwort'], keyCount: 7 })).toBe(false);
    expect(onlyGenericKeys({ keys: [], keyCount: 0 })).toBe(false);
    expect(onlyGenericKeys(undefined)).toBe(false);
  });
});

describe('the impact view’s groups and lines (§4.8)', () => {
  const reached = (distances: number[]) =>
    distances.map((distance, i) => ({
      ref: `p${i}#P`,
      name: `P${i}`,
      distance,
      certainty: 'holds' as const,
      via: { from: 'u#P', type: 'call' as const, relationIds: [] },
    }));

  it('groups in the answer’s order, capped, and counts the rest from the total', () => {
    const answer = { reached: reached([1, 1, 2, 3, 3, 3]), reachedCount: 9 };
    const { groups, rest } = impactGroups(answer, 4);
    expect(groups.map((g) => [g.distance, g.entries.map((e) => e.name)])).toEqual([
      [1, ['P0', 'P1']],
      [2, ['P2']],
      [3, ['P3']],
    ]);
    expect(rest).toBe(5);
    expect(impactGroups(answer, 20).rest).toBe(3);
    expect(impactGroups({ reached: [], reachedCount: 0 }, 20)).toEqual({ groups: [], rest: 0 });
    // „Schritt“ is a value chain step: distances are „Abstand“
    expect([1, 2, 10].map(distanceTitle)).toEqual(['Direkt', 'Abstand 2', 'Abstand 10']);
  });

  it('says §4.8’s texts', () => {
    expect(impactTitle('dependents', 'Kreditprüfung')).toBe(
      'Ändert sich „Kreditprüfung“, betrifft das:',
    );
    expect(impactTitle('dependencies', 'Order handling')).toBe('„Order handling“ hängt ab von:');
    expect(impactLines.depth(3)).toBe('Tiefe: bis 3');
    expect(impactLines.withheld(1200)).toBe(
      'Antworten an andere Anfragende zählen nicht weiter (1.200).',
    );
    expect(impactLines.openEnds(2)).toBe('Hier endet das Wissen: 2 Relationen ohne Endpunkt.');
    expect(impactLines.openEnds(1)).toBe('Hier endet das Wissen: 1 Relation ohne Endpunkt.');
    expect(CERTAINTY_LABEL).toEqual({ holds: 'gilt', open: 'nur über offene Relationen' });
    expect(pathLines.found(3, 2)).toBe('3 Wege, der kürzeste über 2 Verbindungen');
    expect(pathLines.found(1, 1)).toBe('1 Weg über 1 Verbindung');
    expect(pathLines.found(12, 4, false)).toBe(
      'Mindestens 12 Wege, der kürzeste über 4 Verbindungen',
    );
    expect(pathLines.none('A', 'B')).toBe('Kein Weg von „A“ nach „B“.');
    expect(pathsTitle('A', 'B')).toBe('Von „A“ nach „B“');
    expect(pathLines.hops(6)).toBe('Länge: bis 6 Verbindungen');
    expect(PATH_HINTS).toEqual({
      'exists-with-open': 'Über geltende Relationen gibt es keinen Weg, über offene schon.',
      'reverse-exists': 'In Gegenrichtung gibt es einen Weg.',
      'rejected-only': 'Nur über abgelehnte Relationen.',
    });
  });
});

describe('a stale answer (§4.8, S5)', () => {
  const impact = {
    seq: 1,
    process: { ref: 'a#P', name: 'A' },
    direction: 'dependents' as const,
    depth: 3,
    include: 'open' as const,
    reached: [],
    reachedCount: 0,
    openEnds: [],
    openEndCount: 0,
    withheldByReplyRule: 0,
    truncated: false,
  };
  const paths = {
    seq: 1,
    from: { ref: 'a#P', name: 'A' },
    to: { ref: 'b#P', name: 'B' },
    maxHops: 6,
    include: 'open' as const,
    paths: [],
    pathCount: 0,
    complete: true,
    hint: null,
  };
  const asked = {
    process: 'a#P',
    direction: 'dependents' as const,
    depth: 3,
    include: 'open' as const,
  };
  const askedPath = { from: 'a#P', to: 'b#P', maxHops: 6, include: 'open' as const };

  it('is only the answer to the question asked: process, direction, depth, target, include', () => {
    expect(answers(impact, asked)).toBe(true);
    expect(answers(impact, { ...asked, process: 'b#P' })).toBe(false);
    expect(answers(impact, { ...asked, direction: 'dependencies' })).toBe(false);
    expect(answers(impact, { ...asked, depth: 2 })).toBe(false);
    expect(answers(impact, { ...asked, include: 'accepted' })).toBe(false);
    expect(answers(paths, asked)).toBe(false);
    expect(answers(paths, askedPath)).toBe(true);
    expect(answers(paths, { ...askedPath, from: 'c#P' })).toBe(false);
    expect(answers(paths, { ...askedPath, to: 'c#P' })).toBe(false);
    expect(answers(paths, { ...askedPath, maxHops: 5 })).toBe(false);
    expect(answers(paths, { ...askedPath, include: 'accepted' })).toBe(false);
    expect(answers(impact, askedPath)).toBe(false);
  });
});

describe('neighbours beside „Liste“ (M5 §9 S5 D10)', () => {
  it('shows five in all, each way its share while the other has rows', () => {
    expect(NEIGHBOURS_SHOWN_LIST).toBe(5);
    const shown = (out: number, into: number) => neighboursShown(out, into, NEIGHBOURS_SHOWN_LIST);
    expect(shown(10, 3)).toEqual({ outgoing: 3, incoming: 2 });
    expect(shown(10, 1)).toEqual({ outgoing: 4, incoming: 1 });
    expect(shown(1, 9)).toEqual({ outgoing: 1, incoming: 4 });
    expect(shown(7, 0)).toEqual({ outgoing: 5, incoming: 0 });
    expect(shown(0, 9)).toEqual({ outgoing: 0, incoming: 5 });
    expect(shown(2, 2)).toEqual({ outgoing: 2, incoming: 2 });
    expect(shown(0, 0)).toEqual({ outgoing: 0, incoming: 0 });
    for (let out = 0; out < 12; out++)
      for (let into = 0; into < 12; into++) {
        const s = shown(out, into);
        expect(s.outgoing + s.incoming).toBe(Math.min(5, out + into));
      }
  });
});
