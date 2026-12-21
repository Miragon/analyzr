// The network's bounded work (M5 §2.7, §3.2, §3.3, §6.2): the answers'
// characters at the caps with the longest refs and names, CPU time linear in
// the landscape (decision 37), and a hub of 300 relations in and 300 out.
import type { Ref } from '@analyzr/contracts';
import { describe, expect, it } from 'vitest';

import {
  ANSWER_RESERVE,
  MAX_IMPACT_OPEN_ENDS,
  MAX_PATHS,
  NETWORK_ANSWER_CHARS,
  impactOf,
  networkGraph,
  networkTopology,
  projectNetwork,
  tracePaths,
} from '../src/index.ts';
import type { NetworkGraph, NetworkInput } from '../src/index.ts';
import { NetworkBuilder } from './support/network.ts';
import { expectLinearTime, within } from './support/timing.ts';

function graph(input: NetworkInput): NetworkGraph {
  const g = networkGraph(input);
  if (!('nodes' in g)) throw new Error('expected a graph');
  return g;
}

/**
 * A process whose ref has 456 characters, the longest (a model key of 200, a process id of
 * 255), and whose name has 200; returns its name in the builder.
 */
function longProcess(b: NetworkBuilder, name: string): string {
  const id = `${name}_`.padEnd(253, 'x');
  b.process(id, {
    model: `m/${name.toLowerCase()}-`.padEnd(200, 'k'),
    display: `${name} `.padEnd(200, 'n'),
  });
  expect(b.ref(id)).toHaveLength(456);
  return id;
}

/** A relation id as long as a real one (`rel_` and a ULID). */
const relId = (i: number) => `rel_${String(i).padStart(26, '0')}`;

describe('answer size at the caps', () => {
  it('keeps an impact within its character bound with 456-character refs and 200-character names', () => {
    const b = new NetworkBuilder();
    const hub = longProcess(b, 'Hub');
    let n = 0;
    for (let i = 0; i < 600; i++) {
      const leaf = longProcess(b, `L${i}`);
      for (let k = 0; k < 3; k++) b.relation('signal', hub, leaf, { id: relId(n++) });
    }
    for (let i = 0; i < 150; i++) b.relation('message', hub, hub, { id: relId(n++), toAt: 'gone' });
    const answer = impactOf(graph(b.input()), { process: b.ref(hub) })!;
    const chars = JSON.stringify(answer).length;
    expect(chars + ANSWER_RESERVE).toBeLessThanOrEqual(NETWORK_ANSWER_CHARS);
    expect(answer.truncated).toBe(true);
    expect(answer.reachedCount).toBe(600);
    expect(answer.reached.length).toBeGreaterThan(250);
    expect(answer.reached.length).toBeLessThan(500);
    expect(answer.reached[0]!.via.relationIds).toHaveLength(3);
    expect(answer.openEnds).toHaveLength(MAX_IMPACT_OPEN_ENDS);
    expect(answer.openEndCount).toBe(150);
    // Without the bound the 500 entries and 100 open ends would take far more.
    const entry = JSON.stringify(answer.reached[0]).length;
    expect(500 * entry).toBeGreaterThan(NETWORK_ANSWER_CHARS);
  });

  it('keeps paths within the bound: ten paths of ten hops with five relations each', () => {
    const b = new NetworkBuilder();
    const from = longProcess(b, 'From');
    const to = longProcess(b, 'To');
    const fan = Array.from({ length: 10 }, (_, i) => longProcess(b, `A${i}`));
    const chain = Array.from({ length: 8 }, (_, i) => longProcess(b, `C${i}`));
    let n = 0;
    const edge = (x: string, y: string) => {
      for (let k = 0; k < 6; k++) b.relation('signal', x, y, { id: relId(n++) });
    };
    for (const a of fan) {
      edge(from, a);
      edge(a, chain[0]!);
    }
    for (let i = 0; i + 1 < chain.length; i++) edge(chain[i]!, chain[i + 1]!);
    edge(chain[chain.length - 1]!, to);
    const g = graph(b.input());
    const answer = tracePaths(g, { from: b.ref(from), to: b.ref(to), maxHops: 10 })!;
    expect(answer.paths).toHaveLength(MAX_PATHS);
    expect(answer.paths.every((p) => p.hops.length === 10)).toBe(true);
    expect(answer.paths[0]!.hops[0]!.relationIds).toHaveLength(5);
    expect(answer.paths[0]!.hops[0]!.relationCount).toBe(6);
    expect(JSON.stringify(answer).length + ANSWER_RESERVE).toBeLessThanOrEqual(
      NETWORK_ANSWER_CHARS,
    );
  });
});

describe('topology rows', () => {
  it('grow with the relations, flows and findings, not with models at the parse limit', () => {
    const b = new NetworkBuilder();
    for (const name of ['Big1', 'Big2', 'Big3']) {
      b.process(name);
      // 50,000 elements per file (DEFAULT_PARSE_LIMITS), none at an end.
      for (let i = 0; i < 50_000; i++) b.element(name);
    }
    b.process('Small');
    b.relation('message', 'Big1', 'Big2');
    b.relation('signal', 'Big2', 'Big3', { status: 'rejected' });
    b.relation('call', 'Big3', 'Small', { status: 'obsolete' });
    b.flow('Big1', 'Big1');
    b.finding('dangling-throw', b.element('Big3'));
    const relations = b.input().relations;
    const topology = networkTopology(b.projectFacts(), relations, b.input().findings);
    // Two ends of each non-obsolete relation, two of the flow, the finding's ref.
    expect(topology.facts).toHaveLength(2 * 2 + 2 + 1);
    expect(topology.pools).toHaveLength(4);
    expect(topology.messageFlows).toHaveLength(1);
  });
});

/**
 * A synthetic landscape of `n` models (every tenth with a second pool and two in-model flows):
 * a ring of requests with replies, accepted calls, signals, rejected and gone ends, findings.
 */
function synthetic(n: number): { input: NetworkInput; first: Ref; last: Ref } {
  const b = new NetworkBuilder();
  const names = Array.from({ length: n }, (_, i) => `N${String(i).padStart(5, '0')}`);
  names.forEach((name, i) => {
    b.process(name);
    if (i % 10 === 0) {
      b.process(`${name}x`, { model: `m/${name.toLowerCase()}` });
      b.flow(name, `${name}x`);
      b.flow(`${name}x`, name, { toAt: 'intermediate' });
    }
  });
  names.forEach((name, i) => {
    const next = names[(i + 1) % n]!;
    if (i + 1 < n) {
      b.relation('message', name, next, { toAt: 'start' });
      b.relation('message', next, name, { toAt: 'intermediate' });
    }
    b.relation('call', name, names[(i * 7 + 3) % n]!, { status: 'accepted' });
    b.relation('signal', name, names[(i * 13 + 5) % n]!, {
      status: i % 3 === 0 ? 'held' : 'proposed',
    });
    if (i % 5 === 0) b.relation('trigger', name, names[(i * 3 + 1) % n]!, { status: 'rejected' });
    if (i % 7 === 0) b.relation('message', name, name, { toAt: 'gone' });
    if (i % 4 === 0) b.finding('dangling-throw', b.element(name));
  });
  // A target that nothing reaches: the path search ends after its reachability search.
  b.process('Zlast');
  b.relation('signal', 'Zlast', names[0]!);
  return { input: b.input(), first: b.ref(names[0]!), last: b.ref('Zlast') };
}

function everything(s: { input: NetworkInput; first: Ref; last: Ref }): number {
  const net = projectNetwork(s.input);
  const g = graph(s.input);
  const dependents = impactOf(g, { process: s.first, depth: 10 })!;
  const dependencies = impactOf(g, { process: s.first, direction: 'dependencies', depth: 10 })!;
  const paths = tracePaths(g, { from: s.first, to: s.last, maxHops: 10 })!;
  return (
    (net !== null && 'nodes' in net ? net.edges.length : 0) +
    dependents.reachedCount +
    dependencies.reachedCount +
    paths.pathCount
  );
}

describe('CPU time (decision 37)', () => {
  it('projects, walks and searches in time linear in the landscape', () => {
    const result = expectLinearTime(synthetic, everything, {
      n: 100,
      growth: 4,
      capMs: 2_000,
      what: 'network of 100 and 400 models',
    });
    expect(result).toBeGreaterThan(400);
  });

  it('bounds impact and paths around a hub of 300 relations in and 300 out', () => {
    const b = new NetworkBuilder();
    b.process('Hub');
    const ins = Array.from({ length: 300 }, (_, i) => `I${String(i).padStart(3, '0')}`);
    const outs = Array.from({ length: 300 }, (_, i) => `O${String(i).padStart(3, '0')}`);
    for (const p of [...ins, ...outs]) b.process(p);
    ins.forEach((name, i) => {
      b.relation('message', name, 'Hub', { toAt: 'start' });
      // Half the askers get a reply: 150 round trips, so 150 walk states at the hub.
      if (i % 2 === 0) b.relation('message', 'Hub', name, { toAt: 'intermediate' });
    });
    outs.forEach((name, i) => {
      b.relation(i % 2 === 0 ? 'message' : 'signal', 'Hub', name, { toAt: 'start' });
      b.relation('signal', name, ins[i]!);
    });
    const g = graph(b.input());
    const heap = process.memoryUsage().heapUsed;
    const reached = within(
      500,
      () => {
        let total = 0;
        for (const name of ['Hub', 'I000', 'I001', 'O000']) {
          for (const direction of ['dependents', 'dependencies'] as const) {
            const answer = impactOf(g, { process: b.ref(name), direction, depth: 10 })!;
            expect(answer.truncated).toBe(false);
            total += answer.reachedCount;
          }
        }
        for (const [from, to] of [
          ['I000', 'O299'],
          ['I001', 'I002'],
          ['O000', 'O001'],
          ['I000', 'I002'],
        ] as const) {
          total += tracePaths(g, { from: b.ref(from), to: b.ref(to), maxHops: 10 })!.pathCount;
        }
        return total;
      },
      'impact and paths around the hub',
    );
    expect(reached).toBeGreaterThan(4_000);
    expect(process.memoryUsage().heapUsed - heap).toBeLessThan(64 * 1024 * 1024);
  });
});
