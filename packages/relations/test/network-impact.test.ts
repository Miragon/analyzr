// impactOf (M5 §3.2, §6.2): the rules per type, the reply rule, the
// certainties, the caps and the budget.
import type { RelationType } from '@analyzr/contracts';
import { describe, expect, it } from 'vitest';

import { WALK_LIMITS, impactOf, networkGraph } from '../src/index.ts';
import { type Adjacency, adjacency, asks, isLeg, walkStates } from '../src/network/impact.ts';
import type { ImpactQuery, NetworkGraph, NetworkImpact, NetworkInput } from '../src/index.ts';
import { NetworkBuilder } from './support/network.ts';

function graph(input: NetworkInput): NetworkGraph {
  const g = networkGraph(input);
  if (!('nodes' in g)) throw new Error('expected a graph');
  return g;
}

function impact(g: NetworkGraph, query: ImpactQuery, limits = WALK_LIMITS): NetworkImpact {
  const answer = impactOf(g, query, limits);
  if (answer === null) throw new Error('unknown process');
  return answer;
}

/** `name distance certainty` of every reached process, in answer order. */
function reached(
  b: NetworkBuilder,
  g: NetworkGraph,
  name: string,
  query: Partial<ImpactQuery> = {},
) {
  return impact(g, { process: b.ref(name), ...query }).reached.map(
    (r) => `${r.name} ${r.distance} ${r.certainty}`,
  );
}

describe('impactOf: the rules per type', () => {
  const types: RelationType[] = ['message', 'signal', 'trigger', 'manual'];

  it('lets a callee affect its callers, never the callee another caller', () => {
    const b = new NetworkBuilder();
    for (const p of ['A', 'B', 'S']) b.process(p);
    b.relation('call', 'A', 'S', { status: 'accepted' });
    b.relation('call', 'B', 'S', { status: 'accepted' });
    const g = graph(b.input());
    expect(reached(b, g, 'S')).toEqual(['A 1 holds', 'B 1 holds']);
    expect(reached(b, g, 'A')).toEqual([]);
    expect(reached(b, g, 'A', { direction: 'dependencies' })).toEqual(['S 1 holds']);
    expect(reached(b, g, 'S', { direction: 'dependencies' })).toEqual([]);
  });

  it.each(types)('lets the sender of a %s affect its receiver', (type) => {
    const b = new NetworkBuilder();
    for (const p of ['A', 'B']) b.process(p);
    b.relation(type, 'A', 'B', { status: 'accepted' });
    const g = graph(b.input());
    expect(reached(b, g, 'A')).toEqual(['B 1 holds']);
    expect(reached(b, g, 'B')).toEqual([]);
    expect(reached(b, g, 'B', { direction: 'dependencies' })).toEqual(['A 1 holds']);
    expect(reached(b, g, 'A', { direction: 'dependencies' })).toEqual([]);
  });

  it('lets an in-model flow act as a message that holds', () => {
    const b = new NetworkBuilder();
    b.process('A', { model: 'm/x' });
    b.process('B', { model: 'm/x' });
    b.flow('A', 'B');
    const g = graph(b.input());
    expect(reached(b, g, 'A')).toEqual(['B 1 holds']);
    expect(reached(b, g, 'B', { direction: 'dependencies' })).toEqual(['A 1 holds']);
    const [entry] = impact(g, { process: b.ref('A') }).reached;
    expect(entry!.via).toEqual({ from: b.ref('A'), type: 'flow', relationIds: [] });
  });

  it('walks up to the depth, with distances', () => {
    const b = new NetworkBuilder();
    const chain = ['A', 'B', 'C', 'D', 'E'];
    for (const p of chain) b.process(p);
    for (let i = 0; i + 1 < chain.length; i++) b.relation('signal', chain[i]!, chain[i + 1]!);
    const g = graph(b.input());
    expect(reached(b, g, 'A')).toEqual(['B 1 open', 'C 2 open', 'D 3 open']);
    expect(reached(b, g, 'A', { depth: 1 })).toEqual(['B 1 open']);
    expect(reached(b, g, 'A', { depth: 10 })).toHaveLength(4);
    expect(() => impactOf(g, { process: b.ref('A'), depth: 0 })).toThrow(RangeError);
    expect(() => impactOf(g, { process: b.ref('A'), depth: 11 })).toThrow(RangeError);
    expect(() => impactOf(g, { process: b.ref('A'), depth: 1.5 })).toThrow(RangeError);
    expect(impactOf(g, { process: 'm/x#P_X' })).toBeNull();
  });

  it('never walks rejected relations', () => {
    const b = new NetworkBuilder();
    for (const p of ['A', 'B']) b.process(p);
    b.relation('message', 'A', 'B', { status: 'rejected' });
    expect(reached(b, graph(b.input()), 'A')).toEqual([]);
  });
});

/**
 * A shared service S asked by Z1 and Z2 (each request ends at S's start event, each reply at an
 * intermediate catch), S asks T while it handles a request, and S calls C.
 */
function sharedService(init: { replyAt?: 'intermediate' | 'boundary' | 'receive' | 'start' } = {}) {
  const b = new NetworkBuilder();
  for (const p of ['C', 'S', 'T', 'Z1', 'Z2']) b.process(p);
  const replyAt = init.replyAt ?? 'intermediate';
  b.relation('message', 'Z1', 'S', { toAt: 'start' });
  b.relation('message', 'S', 'Z1', { toAt: replyAt });
  b.relation('message', 'Z2', 'S', { toAt: 'start' });
  b.relation('message', 'S', 'Z2', { toAt: replyAt });
  b.relation('message', 'S', 'T', { toAt: 'start' });
  b.relation('message', 'T', 'S', { toAt: 'intermediate' });
  b.relation('call', 'S', 'C', { status: 'accepted' });
  return b;
}

describe('impactOf: the reply rule', () => {
  it('withholds the replies of a shared service to its other askers', () => {
    const b = sharedService();
    const g = graph(b.input());
    const z1 = impact(g, { process: b.ref('Z1') });
    expect(z1.reached.map((r) => `${r.name} ${r.distance}`)).toEqual(['S 1', 'T 2']);
    expect(z1.withheldByReplyRule).toBe(1);
    // From S itself every hop is followed: both askers and T are affected.
    expect(reached(b, g, 'S')).toEqual(['T 1 open', 'Z1 1 open', 'Z2 1 open']);
    // T answers S, which asked it: back at S, Z1's and Z2's replies follow (S has no partner).
    expect(reached(b, g, 'T')).toEqual(['S 1 open', 'Z1 2 open', 'Z2 2 open']);
  });

  it('holds on the reversed walk: an asker does not depend on another asker of its service', () => {
    const b = sharedService();
    const g = graph(b.input());
    const z1 = impact(g, { process: b.ref('Z1'), direction: 'dependencies' });
    expect(z1.reached.map((r) => `${r.name} ${r.distance}`)).toEqual(['S 1', 'C 2', 'T 2']);
    expect(z1.withheldByReplyRule).toBe(1);
  });

  it('counts each side as asking the other when the models do not say', () => {
    // Both legs end at start events: each side asks the other, so Z2 is still another asker.
    const both = sharedService({ replyAt: 'start' });
    expect(reached(both, graph(both.input()), 'Z1').map((r) => r.split(' ')[0])).toEqual([
      'S',
      'T',
    ]);
    const neither = new NetworkBuilder();
    for (const p of ['S', 'Z1', 'Z2']) neither.process(p);
    for (const z of ['Z1', 'Z2']) {
      neither.relation('message', z, 'S', { toAt: 'intermediate' });
      neither.relation('message', 'S', z, { toAt: 'intermediate' });
    }
    const g = graph(neither.input());
    // Neither leg at a start event: each asks the other, the walk's direction decides.
    expect(reached(neither, g, 'Z1')).toEqual(['S 1 open']);
    expect(reached(neither, g, 'S')).toEqual(['Z1 1 open', 'Z2 1 open']);
  });

  it('takes a boundary or intermediate event or a receive task for no start', () => {
    for (const replyAt of ['boundary', 'intermediate', 'receive'] as const) {
      const b = sharedService({ replyAt });
      expect(reached(b, graph(b.input()), 'Z1').map((r) => r.split(' ')[0])).toEqual(['S', 'T']);
    }
    // A request that ends at an intermediate event and a reply at a start event turn the roles.
    const b = new NetworkBuilder();
    for (const p of ['S', 'Z1', 'Z2']) b.process(p);
    for (const z of ['Z1', 'Z2']) {
      b.relation('message', z, 'S', { toAt: 'boundary' });
      b.relation('message', 'S', z, { toAt: 'start' });
    }
    // Here S asks Z1 and Z2 (its legs end at their start events): entered from Z1, which does
    // not ask it, S has no partner, and its message to Z2 is followed.
    const g = graph(b.input());
    expect(reached(b, g, 'Z1')).toEqual(['S 1 open', 'Z2 2 open']);
    expect(reached(b, g, 'S')).toEqual(['Z1 1 open', 'Z2 1 open']);
  });

  it('follows a one-way message into a shared service', () => {
    const b = sharedService();
    b.process('W');
    b.relation('message', 'W', 'S', { toAt: 'start' });
    const g = graph(b.input());
    expect(reached(b, g, 'W').map((r) => r.split(' ')[0])).toEqual(['S', 'T', 'Z1', 'Z2']);
  });

  it('counts a withheld hop only where it held a process back (D10)', () => {
    // Z1 asks S and also signals it: S is entered both as asked and not, and from the latter its
    // reply to Z2 is followed. The withheld reply to Z2 held nothing back.
    const b = new NetworkBuilder();
    for (const p of ['S', 'T', 'Z1', 'Z2']) b.process(p);
    for (const z of ['Z1', 'Z2']) {
      b.relation('message', z, 'S', { toAt: 'start' });
      b.relation('message', 'S', z, { toAt: 'intermediate' });
    }
    const signal = b.relation('signal', 'Z1', 'S');
    const g = graph(b.input());
    const z1 = impact(g, { process: b.ref('Z1') });
    expect(z1.reached.map((r) => `${r.name} ${r.distance}`)).toEqual(['S 1', 'Z2 2']);
    expect(z1.withheldByReplyRule).toBe(0);
    // Reached later than the withheld hop would have reached it: S -signal-> T -signal-> Z2.
    b.relations.splice(b.relations.indexOf(signal), 1);
    b.relation('signal', 'S', 'T');
    b.relation('signal', 'T', 'Z2');
    const later = impact(graph(b.input()), { process: b.ref('Z1') });
    expect(later.reached.map((r) => `${r.name} ${r.distance}`)).toEqual(['S 1', 'T 2', 'Z2 3']);
    expect(later.withheldByReplyRule).toBe(1);
  });

  it('recognises round trips over every live relation in the „gilt“ walk too', () => {
    const b = new NetworkBuilder();
    for (const p of ['S', 'Z1', 'Z2']) b.process(p);
    b.relation('message', 'Z1', 'S', { toAt: 'start', status: 'accepted' });
    b.relation('message', 'S', 'Z1', { toAt: 'intermediate' });
    b.relation('message', 'Z2', 'S', { toAt: 'start' });
    b.relation('message', 'S', 'Z2', { toAt: 'intermediate', status: 'accepted' });
    const answer = impact(graph(b.input()), { process: b.ref('Z1') });
    expect(answer.reached.map((r) => `${r.name} ${r.distance} ${r.certainty}`)).toEqual([
      'S 1 holds',
    ]);
    expect(answer.withheldByReplyRule).toBe(1);
  });
});

describe('impactOf: certainty', () => {
  it('gives „gilt“ with its distance there, else the open distance', () => {
    const b = new NetworkBuilder();
    for (const p of ['A', 'B', 'C', 'D', 'E']) b.process(p);
    b.relation('signal', 'A', 'B', { status: 'accepted' });
    b.relation('signal', 'B', 'C', { status: 'accepted' });
    b.relation('signal', 'A', 'C', { status: 'proposed' });
    b.relation('signal', 'A', 'D', { status: 'accepted', endpointState: 'changed' });
    b.relation('signal', 'A', 'E', { status: 'held' });
    const g = graph(b.input());
    expect(reached(b, g, 'A')).toEqual(['B 1 holds', 'D 1 open', 'E 1 open', 'C 2 holds']);
    expect(reached(b, g, 'A', { include: 'accepted' })).toEqual(['B 1 holds', 'C 2 holds']);
    const answer = impact(g, { process: b.ref('A'), include: 'accepted' });
    expect(answer.include).toBe('accepted');
  });

  it('names the smallest (type, from) predecessor with at most three relation ids', () => {
    const b = new NetworkBuilder();
    for (const p of ['A', 'B', 'C', 'D']) b.process(p);
    b.relation('signal', 'A', 'B');
    b.relation('signal', 'A', 'C');
    b.relation('trigger', 'B', 'D');
    b.relation('signal', 'C', 'D');
    for (let i = 0; i < 4; i++) b.relation('message', 'C', 'D', { id: `rel_m${i}` });
    const g = graph(b.input());
    const d = impact(g, { process: b.ref('A') }).reached.find((r) => r.name === 'D')!;
    expect(d.via).toEqual({
      from: b.ref('C'),
      type: 'message',
      relationIds: ['rel_m0', 'rel_m1', 'rel_m2'],
    });
  });
});

describe('impactOf: open ends', () => {
  it('lists the relations without an endpoint where the walk would go on', () => {
    const b = new NetworkBuilder();
    for (const p of ['A', 'B']) b.process(p);
    b.relation('signal', 'A', 'B', { status: 'accepted' });
    b.relation('message', 'B', 'B', { id: 'rel_out', toAt: 'gone' });
    b.relation('message', 'A', 'A', { id: 'rel_in', fromAt: 'gone' });
    b.relation('call', 'B', 'B', {
      id: 'rel_callee',
      toAt: 'gone',
      status: 'accepted',
      endpointState: 'missing',
    });
    const g = graph(b.input());
    const dependents = impact(g, { process: b.ref('A') });
    expect(dependents.openEnds).toEqual([
      { relationId: 'rel_out', type: 'message', status: 'proposed', atProcess: b.ref('B') },
    ]);
    const dependencies = impact(g, { process: b.ref('B'), direction: 'dependencies' });
    expect(dependencies.openEnds.map((e) => e.relationId)).toEqual(['rel_callee', 'rel_in']);
    expect(dependencies.openEndCount).toBe(2);
    const accepted = impact(g, {
      process: b.ref('B'),
      direction: 'dependencies',
      include: 'accepted',
    });
    expect(accepted.openEnds.map((e) => e.relationId)).toEqual(['rel_callee']);
  });

  it('leaves out the open ends of a process reached at the depth, where the walk ends (D9)', () => {
    const b = new NetworkBuilder();
    for (const p of ['A', 'B']) b.process(p);
    b.relation('signal', 'A', 'B', { status: 'accepted' });
    b.relation('message', 'B', 'B', { id: 'rel_out', toAt: 'gone' });
    b.relation('message', 'A', 'A', { id: 'rel_start', toAt: 'gone' });
    const g = graph(b.input());
    const shallow = impact(g, { process: b.ref('A'), depth: 1 });
    expect(shallow.reached.map((r) => r.name)).toEqual(['B']);
    expect(shallow.openEnds.map((e) => e.relationId)).toEqual(['rel_start']);
    expect(shallow.openEndCount).toBe(1);
    const deeper = impact(g, { process: b.ref('A'), depth: 2 });
    expect(deeper.openEnds.map((e) => e.relationId)).toEqual(['rel_start', 'rel_out']);
  });
});

describe('impactOf: caps and budget', () => {
  function star(leaves: number): { b: NetworkBuilder; g: NetworkGraph } {
    const b = new NetworkBuilder();
    b.process('Hub');
    for (let i = 0; i < leaves; i++) {
      const name = `L${String(i).padStart(3, '0')}`;
      b.process(name);
      b.relation('signal', 'Hub', name);
    }
    return { b, g: graph(b.input()) };
  }

  it('lists at most the cap and counts them all', () => {
    const { b, g } = star(12);
    const answer = impact(
      g,
      { process: b.ref('Hub') },
      { ...WALK_LIMITS, reached: 5, openEnds: 1 },
    );
    expect(answer.reached).toHaveLength(5);
    expect(answer.reachedCount).toBe(12);
    expect(answer.truncated).toBe(false);
  });

  it('truncates past the expansion budget, withheld hops included', () => {
    const { b, g } = star(12);
    const answer = impact(g, { process: b.ref('Hub') }, { ...WALK_LIMITS, expansions: 7 });
    expect(answer.truncated).toBe(true);
    expect(answer.reachedCount).toBe(7);
    // Both walks share one budget: the „gilt“ walk takes no edge here, the open walk 7.
    const exact = impact(g, { process: b.ref('Hub') }, { ...WALK_LIMITS, expansions: 12 });
    expect(exact).toMatchObject({ truncated: false, reachedCount: 12 });
  });

  it('stops listing before the answer passes its character bound', () => {
    const { b, g } = star(40);
    const full = impact(g, { process: b.ref('Hub') });
    const chars = JSON.stringify(full).length;
    const answer = impact(g, { process: b.ref('Hub') }, { ...WALK_LIMITS, answerChars: chars });
    expect(answer.truncated).toBe(true);
    expect(answer.reached.length).toBeLessThan(40);
    expect(JSON.stringify(answer).length + 32).toBeLessThanOrEqual(chars);
    expect(answer.reached).toEqual(full.reached.slice(0, answer.reached.length));
  });
});

describe('impactOf: a subset of type-blind reachability', () => {
  /** A seeded linear congruential generator, so each run sees the same graphs. */
  function random(seed: number): () => number {
    let s = seed;
    return () => {
      s = (s * 1_103_515_245 + 12_345) % 2_147_483_648;
      return s / 2_147_483_648;
    };
  }
  const types: RelationType[] = ['call', 'message', 'signal', 'trigger', 'manual'];

  it.each([1, 2, 3, 4, 5, 6, 7, 8])('holds on a random graph (seed %i)', (seed) => {
    const next = random(seed);
    const b = new NetworkBuilder();
    const names = Array.from({ length: 14 }, (_, i) => `N${i}`);
    for (const name of names) b.process(name);
    const pick = () => names[Math.floor(next() * names.length)]!;
    const undirected = new Map<string, Set<string>>(names.map((n) => [n, new Set()]));
    for (let i = 0; i < 30; i++) {
      const from = pick();
      const to = pick();
      if (from === to) continue;
      const status = (['accepted', 'proposed', 'held', 'rejected'] as const)[
        Math.floor(next() * 4)
      ]!;
      const type = types[Math.floor(next() * types.length)]!;
      const toAt = next() < 0.5 ? 'start' : 'intermediate';
      b.relation(type, from, to, { status, ...(type === 'call' ? {} : { toAt }) });
      if (status === 'rejected') continue;
      undirected.get(from)!.add(to);
      undirected.get(to)!.add(from);
    }
    const g = graph(b.input());
    for (const name of names) {
      for (const direction of ['dependents', 'dependencies'] as const) {
        const depth = 1 + Math.floor(next() * 4);
        const blind = new Map<string, number>([[name, 0]]);
        let frontier = [name];
        for (let d = 1; d <= depth; d++) {
          const nextFrontier: string[] = [];
          for (const v of frontier) {
            for (const w of undirected.get(v)!) {
              if (blind.has(w)) continue;
              blind.set(w, d);
              nextFrontier.push(w);
            }
          }
          frontier = nextFrontier;
        }
        for (const r of impact(g, { process: b.ref(name), direction, depth }).reached) {
          const id = r.ref.slice(r.ref.indexOf('#P_') + 3);
          expect(blind.get(id), `${name} ${direction} ${depth}: ${id}`).toBeLessThanOrEqual(
            r.distance,
          );
        }
      }
    }
  });
});

describe('impactOf: the walk state', () => {
  /**
   * The concept's walk over `(process, partner)` states, as a reference (M5 §3.2). A withheld hop
   * counts when it would have reached its process first or sooner, from any state (§9 D10).
   */
  function partnerWalk(g: NetworkGraph, adj: Adjacency, start: number, depth: number) {
    const size = g.nodes.length;
    const distance = new Int32Array(size).fill(-1);
    const via = new Map<number, string>();
    /** Each withheld hop with the smallest depth it was withheld at. */
    const held = new Map<number, number>();
    const seen = new Set<string>([`${start} -1`]);
    distance[start] = 0;
    let frontier: [number, number][] = [[start, -1]];
    for (let d = 0; d < depth && frontier.length > 0; d++) {
      const next: [number, number][] = [];
      for (const [s, partner] of frontier) {
        for (let k = adj.offsets[s]!; k < adj.offsets[s + 1]!; k++) {
          const e = adj.edges[k]!;
          const z = adj.next[k]!;
          const leg = isLeg(g.edges[e]!);
          if (leg && partner !== -1) {
            if (z === partner) continue;
            if (asks(g, z, s)) {
              const hop = s * size + z;
              if (!held.has(hop)) held.set(hop, d + 1);
              continue;
            }
          }
          const hop = `${g.edges[e]!.type} ${g.nodes[s]!.ref}`;
          if (distance[z] === -1) {
            distance[z] = d + 1;
            via.set(z, hop);
          } else if (distance[z] === d + 1 && hop < via.get(z)!) via.set(z, hop);
          const entered = leg && asks(g, s, z) ? s : -1;
          if (seen.has(`${z} ${entered}`)) continue;
          seen.add(`${z} ${entered}`);
          next.push([z, entered]);
        }
      }
      frontier = next;
    }
    const withheld = [...held]
      .filter(([hop, at]) => {
        const z = hop % size;
        return distance[z] === -1 || distance[z]! > at;
      })
      .map(([hop]) => hop);
    return {
      distance: [...distance],
      via: [...via].sort((a, b) => a[0] - b[0]),
      withheld: withheld.sort((a, b) => a - b),
    };
  }

  it.each([11, 12, 13, 14, 15, 16])(
    'equals the partner states on a graph of shared services (seed %i)',
    (seed) => {
      let s = seed;
      const next = () => (s = (s * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648;
      const b = new NetworkBuilder();
      const names = Array.from({ length: 12 }, (_, i) => `N${String(i).padStart(2, '0')}`);
      for (const name of names) b.process(name);
      const pick = () => names[Math.floor(next() * names.length)]!;
      const status = () => (next() < 0.3 ? 'accepted' : 'proposed');
      // Three shared services, each asked by several processes: a request at the service's start
      // event and a reply, at a start event now and then (where the models do not say).
      for (const name of names.slice(3)) {
        for (const service of names.slice(0, 3)) {
          if (next() < 0.5) continue;
          b.relation('message', name, service, { toAt: 'start', status: status() });
          b.relation('message', service, name, {
            toAt: next() < 0.2 ? 'start' : 'intermediate',
            status: status(),
          });
        }
      }
      for (let i = 0; i < 15; i++) {
        const from = pick();
        const to = pick();
        if (from === to) continue;
        const type = (['call', 'message', 'signal'] as const)[Math.floor(next() * 3)]!;
        const toAt = next() < 0.5 ? 'start' : 'intermediate';
        b.relation(type, from, to, type === 'call' ? {} : { toAt, status: status() });
      }
      const g = graph(b.input());
      let withheld = 0;
      for (const orientation of ['impact', 'impact-reverse', 'arrow'] as const) {
        for (const mode of ['holds', 'live'] as const) {
          const adj = adjacency(g, orientation, mode);
          for (let start = 0; start < names.length; start++) {
            for (const depth of [1, 2, 3, 6]) {
              const merged = walkStates(g, adj, start, depth, { left: 1_000_000 });
              const reference = partnerWalk(g, adj, start, depth);
              const via = [...merged.distance.keys()]
                .filter((z) => merged.distance[z]! > 0)
                .map((z) => [
                  z,
                  `${g.edges[merged.viaEdge[z]!]!.type} ${g.nodes[merged.viaFrom[z]!]!.ref}`,
                ]);
              expect({
                distance: [...merged.distance],
                via,
                withheld: [...merged.withheld].sort((a, b) => a - b),
              }).toEqual(reference);
              withheld += merged.withheld.size;
            }
          }
        }
      }
      expect(withheld).toBeGreaterThan(0);
    },
  );
});
