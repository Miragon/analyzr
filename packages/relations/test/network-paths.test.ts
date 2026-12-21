// tracePaths (M5 §3.3, §6.2): order, maxHops, the budget, the reachability
// search before the enumeration, the hints, the reply rule and the hops.
import { describe, expect, it } from 'vitest';

import { WALK_LIMITS, networkGraph, tracePaths } from '../src/index.ts';
import type { NetworkGraph, NetworkInput, NetworkPaths, PathsQuery } from '../src/index.ts';
import { NetworkBuilder } from './support/network.ts';

function graph(input: NetworkInput): NetworkGraph {
  const g = networkGraph(input);
  if (!('nodes' in g)) throw new Error('expected a graph');
  return g;
}

function trace(
  b: NetworkBuilder,
  from: string,
  to: string,
  query: Partial<PathsQuery> = {},
  limits = WALK_LIMITS,
) {
  const answer = tracePaths(
    graph(b.input()),
    { from: b.ref(from), to: b.ref(to), ...query },
    limits,
  );
  if (answer === null) throw new Error('unknown process');
  return answer;
}

/** Each path as `A -type-> B -type-> C`, with the process ids. */
function shown(answer: NetworkPaths): string[] {
  const id = (ref: string) => ref.slice(ref.indexOf('#P_') + 3);
  return answer.paths.map(
    (p) => `${id(p.hops[0]!.from)}${p.hops.map((h) => ` -${h.type}-> ${id(h.to)}`).join('')}`,
  );
}

function complete(n: number): NetworkBuilder {
  const b = new NetworkBuilder();
  const names = Array.from({ length: n }, (_, i) => `P${String(i).padStart(2, '0')}`);
  for (const name of names) b.process(name);
  for (const from of names) for (const to of names) if (from !== to) b.relation('signal', from, to);
  return b;
}

describe('tracePaths: order and hops', () => {
  it('orders by hops, then the ref sequence, then the types', () => {
    const b = new NetworkBuilder();
    for (const p of ['A', 'B', 'C', 'D']) b.process(p);
    b.relation('signal', 'A', 'C');
    b.relation('signal', 'C', 'D');
    b.relation('signal', 'A', 'B');
    b.relation('message', 'A', 'B');
    b.relation('trigger', 'B', 'D');
    b.relation('trigger', 'A', 'D');
    const answer = trace(b, 'A', 'D');
    expect(shown(answer)).toEqual([
      'A -trigger-> D',
      'A -message-> B -trigger-> D',
      'A -signal-> B -trigger-> D',
      'A -signal-> C -signal-> D',
    ]);
    expect(answer).toMatchObject({ pathCount: 4, complete: true, hint: null, maxHops: 6 });
  });

  it('stays within maxHops', () => {
    const b = new NetworkBuilder();
    const chain = ['A', 'B', 'C', 'D'];
    for (const p of chain) b.process(p);
    for (let i = 0; i + 1 < chain.length; i++) b.relation('signal', chain[i]!, chain[i + 1]!);
    expect(trace(b, 'A', 'D', { maxHops: 2 })).toMatchObject({
      paths: [],
      pathCount: 0,
      complete: true,
      hint: null,
    });
    expect(shown(trace(b, 'A', 'D', { maxHops: 3 }))).toEqual([
      'A -signal-> B -signal-> C -signal-> D',
    ]);
    const g = graph(b.input());
    expect(() => tracePaths(g, { from: b.ref('A'), to: b.ref('D'), maxHops: 0 })).toThrow(
      RangeError,
    );
    expect(() => tracePaths(g, { from: b.ref('A'), to: b.ref('D'), maxHops: 11 })).toThrow(
      RangeError,
    );
    expect(tracePaths(g, { from: b.ref('A'), to: 'm/x#P_X' })).toBeNull();
    expect(tracePaths(g, { from: b.ref('A'), to: b.ref('A') })).toMatchObject({
      paths: [],
      pathCount: 0,
      complete: true,
    });
  });

  it('runs a call into the callee, never back out to its other callers', () => {
    const b = new NetworkBuilder();
    for (const p of ['A', 'B', 'S']) b.process(p);
    b.relation('call', 'A', 'S', { status: 'accepted' });
    b.relation('call', 'B', 'S', { status: 'accepted' });
    expect(shown(trace(b, 'A', 'S'))).toEqual(['A -call-> S']);
    expect(trace(b, 'A', 'B')).toMatchObject({ paths: [], hint: null });
  });

  it('counts every simple path within maxHops', () => {
    // From P00 to P11 of a complete graph of 12: 1 + 10 + 10·9 paths of up to three hops.
    const answer = trace(complete(12), 'P00', 'P11', { maxHops: 3 });
    expect(answer).toMatchObject({ pathCount: 101, complete: true });
    expect(answer.paths).toHaveLength(10);
    expect(shown(answer).slice(0, 3)).toEqual([
      'P00 -signal-> P11',
      'P00 -signal-> P01 -signal-> P11',
      'P00 -signal-> P02 -signal-> P11',
    ]);
  });

  it('gives each hop its strongest status, at most five ids, and says when a path needs open ones', () => {
    const b = new NetworkBuilder();
    b.process('A', { model: 'm/x' });
    b.process('B', { model: 'm/x' });
    for (const p of ['C', 'D', 'E']) b.process(p);
    b.flow('A', 'B');
    for (const status of [
      'held',
      'proposed',
      'accepted',
      'proposed',
      'held',
      'proposed',
      'held',
    ] as const) {
      b.relation('signal', 'B', 'C', { status });
    }
    b.relation('signal', 'C', 'D', { status: 'held' });
    b.relation('signal', 'C', 'D', { status: 'proposed' });
    b.relation('signal', 'D', 'E', { status: 'held' });
    b.relation('signal', 'D', 'E', { status: 'rejected' });
    const [path] = trace(b, 'A', 'E').paths;
    expect(path!.needsOpen).toBe(true);
    expect(
      path!.hops.map((h) => [h.type, h.strongestStatus, h.relationIds.length, h.relationCount]),
    ).toEqual([
      ['flow', 'modelled', 0, 0],
      ['signal', 'accepted', 5, 7],
      ['signal', 'proposed', 2, 2],
      ['signal', 'held', 1, 1],
    ]);
    expect(path!.hops[1]!.edgeKey).toBe(`signal|${b.ref('B')}|${b.ref('C')}`);
    const holding = trace(b, 'A', 'C', { include: 'accepted' });
    expect(
      holding.paths.map((p) => [
        p.needsOpen,
        p.hops.map((h) => [h.strongestStatus, h.relationCount]),
      ]),
    ).toEqual([
      [
        false,
        [
          ['modelled', 0],
          ['accepted', 1],
        ],
      ],
    ]);
  });
});

describe('tracePaths: budget', () => {
  it('reports complete: false on a complete graph of 12 processes, its count a minimum', () => {
    const answer = trace(complete(12), 'P00', 'P11', { maxHops: 10 });
    expect(answer.complete).toBe(false);
    expect(answer.paths).toHaveLength(10);
    expect(answer.pathCount).toBeGreaterThan(10);
    expect(shown(answer)[0]).toBe('P00 -signal-> P11');
    expect(answer.paths.slice(1).every((p) => p.hops.length === 2)).toBe(true);
  });

  it('searches reachability first, so an unreachable target costs no enumeration', () => {
    const b = complete(12);
    b.process('X');
    b.relation('signal', 'X', 'P00');
    const limits = { ...WALK_LIMITS, pathExpansions: 2_000 };
    // The enumeration from P00 alone would take more than 2,000 expansions (as above).
    expect(trace(b, 'P00', 'X', { maxHops: 10 }, limits)).toMatchObject({
      paths: [],
      complete: true,
      hint: 'reverse-exists',
    });
    expect(trace(b, 'P00', 'P11', { maxHops: 10 }, limits).complete).toBe(false);
  });

  it('is complete when the searches end on the budget’s last expansion', () => {
    const b = new NetworkBuilder();
    for (const p of ['A', 'B', 'C']) b.process(p);
    b.relation('signal', 'A', 'C');
    // The search from A examines A -> C (1), the one from B nothing, the one over every relation
    // A -> C again (2): all three end.
    for (const pathExpansions of [2, 3]) {
      expect(trace(b, 'A', 'B', {}, { ...WALK_LIMITS, pathExpansions })).toMatchObject({
        complete: true,
        hint: null,
      });
    }
    expect(trace(b, 'A', 'B', {}, { ...WALK_LIMITS, pathExpansions: 1 })).toMatchObject({
      complete: false,
      hint: null,
    });
  });
});

describe('tracePaths: hints', () => {
  it('says when a path exists over open relations only', () => {
    const b = new NetworkBuilder();
    for (const p of ['A', 'B', 'C']) b.process(p);
    b.relation('signal', 'A', 'B', { status: 'accepted' });
    b.relation('signal', 'B', 'C', { status: 'proposed' });
    expect(trace(b, 'A', 'C', { include: 'accepted' })).toMatchObject({
      paths: [],
      hint: 'exists-with-open',
      include: 'accepted',
    });
    expect(trace(b, 'A', 'C').paths).toHaveLength(1);
  });

  it('says when a path runs the other way', () => {
    const b = new NetworkBuilder();
    for (const p of ['A', 'B']) b.process(p);
    b.relation('signal', 'A', 'B');
    expect(trace(b, 'B', 'A')).toMatchObject({ paths: [], hint: 'reverse-exists' });
  });

  it('says when only rejected relations join them', () => {
    const b = new NetworkBuilder();
    for (const p of ['A', 'B']) b.process(p);
    b.relation('signal', 'A', 'B', { status: 'rejected' });
    expect(trace(b, 'A', 'B')).toMatchObject({ paths: [], hint: 'rejected-only' });
  });

  it('names only a hint a simple path confirms, though a walk reaches the target (D18)', () => {
    // A and T both ask S, and S calls X, which calls S back. The walk A > S > X > S > T reaches T,
    // re-entering S without the request, but no simple path does, nor one from T to A.
    const shared = (status: 'accepted' | 'proposed', before: string[] = []) => {
      const b = new NetworkBuilder();
      for (const p of ['A', 'S', 'T', 'X', ...before]) b.process(p);
      for (const z of ['T', before.length > 0 ? 'P' : 'A']) {
        b.relation('message', z, 'S', { toAt: 'start', status });
        b.relation('message', 'S', z, { toAt: 'intermediate', status });
      }
      b.relation('call', 'S', 'X', { status });
      b.relation('call', 'X', 'S', { status });
      if (before.length > 0) b.relation('signal', 'A', 'P', { status });
      return b;
    };
    const accepted = shared('accepted');
    for (const include of ['accepted', 'open'] as const) {
      for (const [from, to] of [
        ['A', 'T'],
        ['T', 'A'],
      ] as const) {
        expect(trace(accepted, from, to, { maxHops: 4, include })).toMatchObject({
          paths: [],
          pathCount: 0,
          complete: true,
          hint: null,
        });
      }
    }
    // Through P, which asks S in A's place: no relation is rejected, so no `rejected-only`.
    const proposed = shared('proposed', ['P']);
    for (const maxHops of [5, 10]) {
      expect(trace(proposed, 'A', 'T', { maxHops })).toMatchObject({ pathCount: 0, hint: null });
    }
    expect(trace(proposed, 'T', 'A', { maxHops: 5 })).toMatchObject({ pathCount: 0, hint: null });
  });

  it('says nothing when nothing joins them', () => {
    const b = new NetworkBuilder();
    for (const p of ['A', 'B']) b.process(p);
    expect(trace(b, 'A', 'B')).toMatchObject({
      paths: [],
      pathCount: 0,
      complete: true,
      hint: null,
    });
  });
});

describe('tracePaths: the reply rule', () => {
  it('never runs from one asker through the shared service to another', () => {
    const b = new NetworkBuilder();
    for (const p of ['S', 'T', 'Z1', 'Z2']) b.process(p);
    for (const z of ['Z1', 'Z2']) {
      b.relation('message', z, 'S', { toAt: 'start' });
      b.relation('message', 'S', z, { toAt: 'intermediate' });
    }
    b.relation('message', 'S', 'T', { toAt: 'start' });
    expect(trace(b, 'Z1', 'Z2')).toMatchObject({ paths: [], hint: null });
    expect(shown(trace(b, 'Z1', 'T'))).toEqual(['Z1 -message-> S -message-> T']);
    expect(shown(trace(b, 'S', 'Z2'))).toEqual(['S -message-> Z2']);
  });
});
