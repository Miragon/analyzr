// The event-253 fixture (M5 §2.10, §3.2, §6.2): `nordwind-handel` of the
// public demo at event 253, built by fixtures/build-nordwind-demo-253.ts from
// the prototype's data. The concept's pins, and impact's full numbers at the
// default depth (M5 §9 "S1 as delivered").
import type { Ref } from '@analyzr/contracts';
import { describe, expect, it } from 'vitest';

import { asks } from '../src/network/impact.ts';
import { compareStrings } from '../src/order.ts';
import { impactOf, networkGraph, projectNetwork, tracePaths } from '../src/index.ts';
import type { NetworkGraph, ProcessNetworkBody } from '../src/index.ts';
import { loadNordwindDemo253 } from './fixtures/nordwind-demo-253.ts';

const fixture = loadNordwindDemo253();
const net = projectNetwork(fixture) as ProcessNetworkBody;
const graph = networkGraph(fixture) as NetworkGraph;

function refOf(name: string): Ref {
  const [node, ...more] = net.nodes.filter((n) => n.name === name);
  if (node === undefined || more.length > 0) throw new Error(`no single process ${name}`);
  return node.ref;
}

const nameOf = (ref: string) => net.nodes.find((n) => n.ref === ref)!.name;

describe('the event-253 fixture: the network', () => {
  it('holds the demo at event 253, reduced', () => {
    expect(fixture.seq).toBe(253);
    expect(fixture.models).toHaveLength(31);
    expect(fixture.relations).toHaveLength(57);
    expect(fixture.findings).toHaveLength(8);
    expect(fixture.topology.messageFlows).toHaveLength(17);
    expect(new Set(fixture.topology.messageFlows.map((f) => f.ref.split('#')[0])).size).toBe(7);
    expect(fixture.valueChain.steps).toHaveLength(34);
    expect(fixture.valueChain.steps.filter((s) => s.parent === null)).toHaveLength(12);
    expect(fixture.valueChain.placements).toHaveLength(29);
    expect(fixture.valueChain.placements.every((p) => p.status === 'proposed')).toBe(true);
    expect(new Set(fixture.valueChain.placements.map((p) => p.process)).size).toBe(29);
  });

  it('gives 32 nodes, 54 relation edges (three with two relations) and 2 flow edges', () => {
    expect(net.nodes).toHaveLength(32);
    expect(net.size).toEqual({
      processes: 32,
      edges: 56,
      relations: 57,
      flows: 2,
      modelsWithoutProcess: 0,
      unresolvedRelations: 0,
      endsOutsideProcess: 0,
      selfLoops: 0,
    });
    const relationEdges = net.edges.filter((e) => e.type !== 'flow');
    expect(relationEdges).toHaveLength(54);
    expect(
      relationEdges
        .filter((e) => e.relations.length === 2)
        .map(
          (e) =>
            `${nameOf(e.from)} > ${nameOf(e.to)} ${e.relations
              .map((m) => m.tier)
              .sort(compareStrings)
              .join(',')}`,
        ),
    ).toEqual([
      'Parcel shipping > Rechnungsstellung key,lexical',
      'Parcel shipping > Kundenbenachrichtigung Lieferverzug key,lexical',
      'Marketplace order import > Order handling key,lexical',
    ]);
    expect(relationEdges.every((e) => e.relations.length <= 2 && e.live)).toBe(true);
    const pairs = new Set(relationEdges.map((e) => `${e.from}>${e.to}`));
    const bothWays = [...pairs].filter((p) => {
      const [from, to] = p.split('>');
      return pairs.has(`${to}>${from}`);
    });
    expect(bothWays).toHaveLength(10);
    expect(
      net.edges
        .filter((e) => e.type === 'flow')
        .map((e) => `${nameOf(e.from)} > ${nameOf(e.to)} ${e.keys.join(',')}`),
    ).toEqual([
      'Auskunftei-Schnittstelle > Kreditprüfung Antwort',
      'Kreditprüfung > Auskunftei-Schnittstelle Auskunftsanfrage',
    ]);
  });

  it('leaves most processes without a line when only accepted relations count', () => {
    const touched = (edges: typeof net.edges) => new Set(edges.flatMap((e) => [e.from, e.to])).size;
    const accepted = net.edges.filter((e) => e.counts.accepted > 0);
    expect([accepted.length, touched(accepted)]).toEqual([9, 11]);
    const holding = net.edges.filter((e) => e.counts.accepted > 0 || e.counts.modelled > 0);
    expect([holding.length, touched(holding), 32 - touched(holding)]).toEqual([11, 13, 19]);
    expect(net.nodes.every((n) => n.connected)).toBe(true);
  });

  it('counts the degree with the flows, and 9 findings on 8 processes', () => {
    const top = [...net.nodes]
      .map((n) => [n.name, n.degree.in + n.degree.out] as const)
      .sort((a, b) => b[1] - a[1] || compareStrings(a[0], b[0]))
      .slice(0, 4);
    expect(top).toEqual([
      ['Order handling', 10],
      ['Bestellanforderung', 7],
      ['Kreditprüfung', 7],
      ['Rechnungsstellung', 7],
    ]);
    const withEnds = net.nodes.filter((n) => n.openEnds.total > 0);
    expect(withEnds).toHaveLength(8);
    expect(withEnds.reduce((sum, n) => sum + n.openEnds.total, 0)).toBe(9);
    expect(net.nodes.some((n) => n.openEnds.byKind['endpoint-missing'] !== undefined)).toBe(false);
    expect(net.nodes.find((n) => n.name === 'Forderungsmanagement')!.openEnds).toEqual({
      total: 2,
      byKind: { 'unmatched-catch': 1, 'unresolved-call': 1 },
    });
  });

  it('names the pools of the model with two processes', () => {
    expect(net.nodes.filter((n) => n.poolName !== null).map((n) => [n.name, n.poolName])).toEqual([
      ['Auskunftei-Schnittstelle', 'Auskunftei-Schnittstelle'],
      ['Kreditprüfung', 'Nordwind Handel – Kreditmanagement'],
    ]);
  });
});

describe('the event-253 fixture: the reply rule', () => {
  it('tells all six round trips apart by their start events', () => {
    const size = graph.nodes.length;
    const trips: string[] = [];
    for (let a = 0; a < size; a++) {
      for (let b = 0; b < size; b++) {
        if (a !== b && asks(graph, a, b))
          trips.push(`${graph.nodes[a]!.name} asks ${graph.nodes[b]!.name}`);
      }
    }
    expect(trips.sort(compareStrings)).toEqual([
      'Dealer onboarding asks Kreditprüfung',
      'Kreditprüfung asks Auskunftei-Schnittstelle',
      'Lieferantenrechnung prüfen asks Zahlungslauf Kreditoren',
      'Order handling asks Kreditprüfung',
      'Reklamationsbearbeitung asks Gutschrift erstellen',
      'Returns asks Gutschrift erstellen',
    ]);
  });

  it('keeps „Dealer onboarding“ out of the dependents of „Order handling“, „Auskunftei-Schnittstelle“ in', () => {
    const answer = impactOf(graph, { process: refOf('Order handling') })!;
    const names = answer.reached.map((r) => r.name);
    expect(names).not.toContain('Dealer onboarding');
    expect(names).toContain('Auskunftei-Schnittstelle');
    expect(
      answer.reached.map((r) => `${r.name} ${r.distance} ${r.certainty} ${r.via.type}`),
    ).toEqual([
      'Kreditprüfung 1 open message',
      'Auskunftei-Schnittstelle 2 open flow',
      'Bestellanforderung 3 open message',
    ]);
    expect(answer.withheldByReplyRule).toBe(1);
  });

  it('reaches „Kreditprüfung“ from „Marketplace order import“ at distance 2', () => {
    const answer = impactOf(graph, { process: refOf('Marketplace order import') })!;
    expect(answer.reached.find((r) => r.name === 'Kreditprüfung')).toMatchObject({
      distance: 2,
      certainty: 'open',
      via: { from: refOf('Order handling'), type: 'message' },
    });
  });

  it('gives „Kreditprüfung“ its two askers (open) and „Auskunftei-Schnittstelle“ (holds) at distance 1', () => {
    const answer = impactOf(graph, { process: refOf('Kreditprüfung') })!;
    expect(
      answer.reached.filter((r) => r.distance === 1).map((r) => `${r.name} ${r.certainty}`),
    ).toEqual(['Auskunftei-Schnittstelle holds', 'Dealer onboarding open', 'Order handling open']);
    // Entered again over a request at depth 2, „Kreditprüfung“ withholds its replies to both
    // askers, but both are listed at distance 1: nothing was held back (D10).
    expect(answer.withheldByReplyRule).toBe(0);
    expect(
      impactOf(graph, { process: refOf('Kreditprüfung'), include: 'accepted' })!.reached,
    ).toEqual([
      expect.objectContaining({
        name: 'Auskunftei-Schnittstelle',
        distance: 1,
        certainty: 'holds',
      }),
    ]);
  });

  it('lets „Order handling“ depend on its accepted callees first', () => {
    const answer = impactOf(graph, {
      process: refOf('Order handling'),
      direction: 'dependencies',
    })!;
    expect(
      answer.reached
        .filter((r) => r.distance === 1)
        .map((r) => `${r.name} ${r.certainty} ${r.via.type}`),
    ).toEqual([
      'Kommissionierung und Verpackung holds call',
      'Parcel shipping holds call',
      'Kreditprüfung open message',
      'Rechnungsstellung open message',
      'Zahlungseingang open message',
      'Zahlungslauf Kreditoren open message',
      'Produktrückruf open signal',
      'Marketplace order import open message',
    ]);
  });

  it('records impact at the default depth for every process', () => {
    // `dependents reached, of them „gilt“, withheld | dependencies reached, „gilt“, withheld`.
    const numbers = Object.fromEntries(
      graph.nodes.map((n) => {
        const cell = (direction: 'dependents' | 'dependencies') => {
          const a = impactOf(graph, { process: n.ref, direction })!;
          expect(a.truncated).toBe(false);
          const holds = a.reached.filter((r) => r.certainty === 'holds').length;
          return `${a.reachedCount} ${holds} ${a.withheldByReplyRule}`;
        };
        return [n.ref, `${cell('dependents')} | ${cell('dependencies')}`];
      }),
    );
    expect(numbers).toEqual({
      'controlling/management-reporting#Process_ManagementReporting': '0 0 0 | 1 0 0',
      'einkauf/archiv/bestellfreigabe-2019#Process_Bestellfreigabe': '4 0 0 | 0 0 0',
      'einkauf/bestellanforderung#Process_Bestellanforderung': '4 0 0 | 14 0 1',
      'einkauf/bestellfreigabe#Process_Bestellfreigabe': '4 0 0 | 0 0 0',
      'einkauf/lieferantenanlage#Process_Lieferantenanlage': '0 0 0 | 9 0 0',
      'finanzen/briefversand#Process_Briefversand': '8 3 0 | 0 0 0',
      'finanzen/e-rechnung-versand#Process_ERechnungVersand': '4 0 0 | 0 0 0',
      'finanzen/forderungsmanagement#Process_Forderungsmanagement': '0 0 0 | 12 2 0',
      'finanzen/gutschrift#Process_Gutschrift': '9 0 0 | 8 1 0',
      'finanzen/kreditpruefung#Process_AuskunfteiAdapter': '7 1 0 | 13 1 0',
      'finanzen/kreditpruefung#Process_Kreditpruefung': '6 1 0 | 18 1 1',
      'finanzen/lieferantenrechnung#Process_Lieferantenrechnung': '6 0 0 | 11 0 0',
      'finanzen/mahnwesen#Process_Mahnwesen': '2 1 0 | 6 1 0',
      'finanzen/monatsabschluss#Process_Monatsabschluss': '12 0 0 | 0 0 0',
      'finanzen/rechnungsstellung#Process_Rechnungsstellung': '4 0 1 | 6 0 0',
      'finanzen/zahlungseingang#Process_Zahlungseingang': '8 0 1 | 0 0 0',
      'finanzen/zahlungslauf#Process_Zahlungslauf': '7 0 1 | 6 0 0',
      'lager/bestandsueberwachung#Process_Bestandsueberwachung': '4 0 0 | 0 0 0',
      'lager/kommissionierung#Process_Kommissionierung': '12 3 1 | 1 0 0',
      'lager/wareneingang#Process_Wareneingang': '5 0 0 | 10 1 0',
      'logistik/shipping#Process_Shipping': '11 3 1 | 0 0 0',
      'logistik/speditionsversand#Process_Speditionsversand': '5 0 0 | 2 0 0',
      'partner/customer-account-lock#Process_CustomerAccountLock': '0 0 0 | 5 0 0',
      'partner/partner-onboarding#Process_PartnerOnboarding': '3 0 1 | 5 0 1',
      'qualitaet/produktrueckruf#Process_Produktrueckruf': '11 0 1 | 0 0 0',
      'qualitaet/wareneingangspruefung#Process_Wareneingangspruefung': '3 1 0 | 0 0 0',
      'service/ersatzlieferung#Process_Ersatzlieferung': '10 1 0 | 3 2 0',
      'service/kundenbenachrichtigung#Process_Kundenbenachrichtigung': '0 0 0 | 4 0 0',
      'service/reklamation#Process_Reklamation': '10 0 0 | 7 3 1',
      'service/returns#Process_Returns': '1 0 1 | 8 0 0',
      'vertrieb/marketplace-order-import#Process_MarketplaceOrderImport': '3 0 1 | 0 0 0',
      'vertrieb/order-handling#Process_OrderHandling': '3 0 1 | 17 2 1',
    });
  });
});

describe('the event-253 fixture: paths', () => {
  it('runs from „Order handling“ to „Rechnungsstellung“ over a call and a proposed message', () => {
    const answer = tracePaths(graph, {
      from: refOf('Order handling'),
      to: refOf('Rechnungsstellung'),
    })!;
    expect(answer).toMatchObject({ pathCount: 2, complete: true, hint: null });
    expect(
      answer.paths.map((p) => [
        p.needsOpen,
        p.hops.map((h) => `${h.type} ${h.strongestStatus} ${nameOf(h.to)}`),
      ]),
    ).toEqual([
      [true, ['call accepted Parcel shipping', 'message proposed Rechnungsstellung']],
      [
        true,
        [
          'call accepted Kommissionierung und Verpackung',
          'message proposed Speditionsversand (Paletten)',
          'message proposed Rechnungsstellung',
        ],
      ],
    ]);
    expect(
      tracePaths(graph, {
        from: refOf('Order handling'),
        to: refOf('Rechnungsstellung'),
        include: 'accepted',
      }),
    ).toMatchObject({ paths: [], hint: 'exists-with-open' });
  });
});
