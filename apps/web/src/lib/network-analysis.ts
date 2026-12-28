import type { NetworkAnalysisMarks, NetworkMark } from '@/components/network/network-canvas-types';
import type {
  ImpactDirection,
  ImpactEntry,
  NetworkEdge,
  NetworkImpact,
  NetworkPaths,
  PathHint,
} from '@analyzr/client';

import { isGenericName } from './generic-names';
import { formatCount, viaEdgeKey } from './network';

/**
 * The impact and paths answers' texts and rules (M5 §4.8, S5), for the panel's answer views,
 * which the map loads only when one is asked for (`network-analysis-answers.tsx`): the bundle
 * guard keeps this out of what opening the map loads. The views render the REST answer as it
 * comes, in its order; this adds only what the browser reads from the network answer it holds.
 */

export const ANSWER_TEXTS = {
  explain:
    'Ein Aufruf wirkt auf den Aufrufer zurück; Nachrichten, Signale und Auslöser wirken auf den Empfänger.',
  generic: 'über einen allgemeinen Namen',
  morePaths: 'Mehr Wege als gezeigt.',
  truncated: 'Die Suche endete vorzeitig; es können mehr sein.',
  /** No path found, and the search stopped at its budget (§3.3): one may still exist. */
  noPathTruncated: 'Die Suche endete vorzeitig; es kann einen Weg geben.',
} as const;

/** Why no path was found (§3.3, §4.8). */
export const PATH_HINTS: Readonly<Record<PathHint, string>> = {
  'exists-with-open': 'Über geltende Relationen gibt es keinen Weg, über offene schon.',
  'reverse-exists': 'In Gegenrichtung gibt es einen Weg.',
  'rejected-only': 'Nur über abgelehnte Relationen.',
};

/** A group of reached processes: „Direkt“, „Abstand 2“, … („Schritt“ is a value chain step). */
export function distanceTitle(distance: number): string {
  return distance === 1 ? 'Direkt' : `Abstand ${distance}`;
}

/** The impact's lines under its groups (§4.8). */
export const impactLines = {
  depth: (depth: number) => `Tiefe: bis ${depth}`,
  withheld: (n: number) =>
    `Antworten an andere Anfragende zählen nicht weiter (${formatCount(n)}).`,
  openEnds: (n: number) =>
    `Hier endet das Wissen: ${formatCount(n)} ${n === 1 ? 'Relation' : 'Relationen'} ohne Endpunkt.`,
  none: (direction: ImpactDirection, depth: number) =>
    direction === 'dependents'
      ? `Eine Änderung betrifft bis Tiefe ${depth} keinen anderen Prozess.`
      : `Der Prozess hängt bis Tiefe ${depth} von keinem anderen ab.`,
};

/** The paths' lines (§4.8). */
export const pathLines = {
  hops: (n: number) => `Länge: bis ${formatCount(n)} ${n === 1 ? 'Verbindung' : 'Verbindungen'}`,
  /**
   * „3 Wege, der kürzeste über 2 Verbindungen“; past the search's budget the count is a minimum.
   */
  found: (count: number, shortest: number, complete = true) => {
    const via = `über ${formatCount(shortest)} ${shortest === 1 ? 'Verbindung' : 'Verbindungen'}`;
    const ways = count === 1 ? `1 Weg ${via}` : `${formatCount(count)} Wege, der kürzeste ${via}`;
    return complete ? ways : `Mindestens ${ways}`;
  },
  none: (from: string, to: string) => `Kein Weg von „${from}“ nach „${to}“.`,
};

/** An edge whose keys are all known and all generic (§4.3, `isGenericName`): „Antwort“. */
export function onlyGenericKeys(edge: Pick<NetworkEdge, 'keys' | 'keyCount'> | undefined): boolean {
  return (
    edge !== undefined &&
    edge.keys.length > 0 &&
    edge.keyCount === edge.keys.length &&
    edge.keys.every((k) => isGenericName(k))
  );
}

/** What a row's reason reads of its `via` edge in the network answer the browser holds. */
export type ViaEdge = Pick<NetworkEdge, 'keys' | 'keyCount' | 'relations' | 'relationCount'>;

/**
 * The readable name of a message's or signal's `via` edge (§4.8, §9 "S5 as delivered" D4): the
 * label of the sending element where every relation of the edge has the same one („Kreditprüfung
 * abgeschlossen“, as the edge view shows it), else the edge's one key, the BPMN message's or
 * signal's name („KreditpruefungAbgeschlossen“), else none. A flow has no relations: its key.
 */
export function messageName(edge: ViaEdge | undefined): string | undefined {
  if (edge === undefined) return undefined;
  const listed = edge.relations.length;
  const labels = new Set(edge.relations.map((r) => r.fromLabel?.trim() ?? ''));
  const [label] = labels;
  const all = listed > 0 && (edge.relationCount ?? listed) === listed;
  if (all && labels.size === 1 && label) return label;
  return edge.keyCount === 1 ? edge.keys[0] : undefined;
}

/**
 * An impact row's reason (§4.8): „ruft „Kreditprüfung“ auf“, „empfängt „Kreditprüfung
 * abgeschlossen““. A message's or signal's one name comes from the `via` edge of the network
 * answer the browser holds ({@link messageName}, with its sender past distance 1); without it the
 * process it came from.
 */
export function impactReason(
  direction: ImpactDirection,
  entry: Pick<ImpactEntry, 'distance' | 'via'>,
  edge: ViaEdge | undefined,
  nameOf: (ref: string) => string,
): string {
  const other = `„${nameOf(entry.via.from)}“`;
  const key = messageName(edge);
  const dependents = direction === 'dependents';
  const named = (verb: string, what: string, unnamed: string) =>
    key === undefined
      ? `${verb} ${unnamed} ${dependents ? 'von' : 'an'} ${other}`
      : `${verb} ${what}„${key}“${entry.distance > 1 ? ` ${dependents ? 'von' : 'an'} ${other}` : ''}`;
  switch (entry.via.type) {
    case 'call':
      return dependents ? `ruft ${other} auf` : `wird von ${other} aufgerufen`;
    case 'message':
      return named(dependents ? 'empfängt' : 'sendet', '', 'eine Nachricht');
    case 'flow':
      return `${named(dependents ? 'empfängt' : 'sendet', '', 'eine Nachricht')} im Modell`;
    case 'signal':
      return named(dependents ? 'fängt' : 'sendet', 'das Signal ', 'ein Signal');
    case 'trigger':
      return dependents ? `startet, wenn ${other} endet` : `sein Ende startet ${other}`;
    case 'manual':
      return 'über eine manuelle Relation';
  }
}

/** The reached processes the panel lists, grouped by distance, and the count of the rest. */
export function impactGroups(
  answer: Pick<NetworkImpact, 'reached' | 'reachedCount'>,
  shown: number,
): { groups: { distance: number; entries: ImpactEntry[] }[]; rest: number } {
  const listed = answer.reached.slice(0, shown);
  const groups: { distance: number; entries: ImpactEntry[] }[] = [];
  for (const entry of listed) {
    const last = groups.at(-1);
    if (last?.distance === entry.distance) last.entries.push(entry);
    else groups.push({ distance: entry.distance, entries: [entry] });
  }
  return { groups, rest: Math.max(0, answer.reachedCount - listed.length) };
}

/** What an impact marks on the drawing: every process it lists, and their `via` edges. */
export function impactMarks(answer: NetworkImpact): NetworkAnalysisMarks {
  return {
    kind: 'impact',
    nodes: new Map(
      answer.reached.map(
        (e) => [e.ref, { distance: e.distance, look: e.certainty, target: false }] as const,
      ),
    ),
    edges: new Set(answer.reached.map((e) => viaEdgeKey(answer.direction, e))),
  };
}

/**
 * What the paths mark on the drawing: the processes after the start, „gilt“ where a path through
 * one needs no open relation, else open; the target, also without a path („Kein Weg“, §4.8); and
 * the hops' edges.
 */
export function pathMarks(answer: NetworkPaths): NetworkAnalysisMarks {
  const nodes = new Map<string, NetworkMark>();
  for (const path of answer.paths)
    for (const hop of path.hops) {
      if (hop.to === answer.from.ref) continue;
      const holds = !path.needsOpen || nodes.get(hop.to)?.look === 'holds';
      nodes.set(hop.to, {
        distance: null,
        look: holds ? 'holds' : 'open',
        target: hop.to === answer.to.ref,
      });
    }
  if (!nodes.has(answer.to.ref))
    nodes.set(answer.to.ref, { distance: null, look: null, target: true });
  return {
    kind: 'paths',
    nodes,
    edges: new Set(answer.paths.flatMap((p) => p.hops.map((h) => h.edgeKey))),
  };
}
