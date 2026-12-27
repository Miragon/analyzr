// projectNetwork, networkGraph and the layout input (M5 §2, §6.2).
import { extractFacts } from '@analyzr/bpmn-facts';
import type { Fact } from '@analyzr/contracts';
import { describe, expect, it } from 'vitest';

import {
  MAX_NETWORK_PROCESSES,
  NETWORK_LAYOUT_VERSION,
  impactOf,
  isNetworkStart,
  networkGraph,
  networkLayoutInput,
  networkOverview,
  networkReadTooLarge,
  networkTopology,
  projectNetwork,
  topologyKey,
  tracePaths,
} from '../src/index.ts';
import type {
  NetworkGraph,
  NetworkInput,
  ProcessNetworkBody,
  ProjectNetworkOptions,
} from '../src/index.ts';
import { NetworkBuilder, shuffledInput } from './support/network.ts';

function body(input: NetworkInput, options?: ProjectNetworkOptions): ProcessNetworkBody {
  const answer = projectNetwork(input, options);
  if (answer === null || !('nodes' in answer)) throw new Error('expected a network');
  return answer;
}

function graph(input: NetworkInput): NetworkGraph {
  const g = networkGraph(input);
  if (!('nodes' in g)) throw new Error('expected a graph');
  return g;
}

const edgeOf = (net: ProcessNetworkBody, type: string, from: string, to: string) =>
  net.edges.find((e) => e.type === type && e.from === from && e.to === to);

describe('projectNetwork: nodes', () => {
  it('gives two nodes for two pools, with pool names only then, and never an id as name', () => {
    const b = new NetworkBuilder();
    b.process('Kredit', { model: 'finanzen/kredit', pool: 'Kreditmanagement' });
    b.process('Auskunft', { model: 'finanzen/kredit', display: null, pool: 'Auskunftei' });
    b.process('Solo', { pool: 'Solo-Pool' });
    b.process('Nameless', { display: null, modelName: 'Ein Modell' });
    b.process('Keyonly', { display: '  ', model: 'm/keyonly' });
    b.emptyModel('m/empty');
    const net = body(b.input());
    expect(net.nodes.map((n) => [n.ref, n.name, n.poolName])).toEqual([
      ['finanzen/kredit#P_Auskunft', 'Auskunftei', 'Auskunftei'],
      ['finanzen/kredit#P_Kredit', 'Kredit', 'Kreditmanagement'],
      ['m/keyonly#P_Keyonly', 'm/keyonly', null],
      ['m/nameless#P_Nameless', 'Ein Modell', null],
      ['m/solo#P_Solo', 'Solo', null],
    ]);
    expect(net.nodes[0]!.model).toEqual({
      id: 'mdl_finanzen/kredit',
      key: 'finanzen/kredit',
      name: null,
      stage: 'incorporated',
    });
    expect(net.size).toMatchObject({ processes: 5, modelsWithoutProcess: 1, edges: 0 });
    expect(net.nodes.every((n) => !n.connected && n.degree.in === 0 && n.degree.out === 0)).toBe(
      true,
    );
  });

  it('maps a call to the callee process ref and the caller through its head fact', () => {
    const b = new NetworkBuilder();
    const a = b.process('A');
    const c = b.process('C');
    b.relation('call', 'A', 'C', { status: 'accepted', tier: 'rule', name: 'P_C' });
    const net = body(b.input());
    const edge = edgeOf(net, 'call', a, c)!;
    expect(edge).toMatchObject({ key: `call|${a}|${c}`, live: true, keys: ['P_C'], keyCount: 1 });
    expect(edge.counts).toEqual({ accepted: 1, proposed: 0, held: 0, rejected: 0, modelled: 0 });
    // A process end without a label reads as the process's name.
    expect(edge.relations[0]).toMatchObject({ fromLabel: 'A sends P_C', toLabel: 'C' });
    expect(net.nodes.map((n) => [n.degree, n.connected])).toEqual([
      [{ in: 0, out: 1 }, true],
      [{ in: 1, out: 0 }, true],
    ]);
  });
});

describe('projectNetwork: edges', () => {
  it('maps message, signal and trigger ends, and manual ends on a task, a lane and a process ref', () => {
    const b = new NetworkBuilder();
    for (const p of ['A', 'B', 'C', 'D']) b.process(p);
    b.relation('message', 'A', 'B');
    b.relation('signal', 'A', 'C');
    b.relation('trigger', 'B', 'C');
    b.relation('manual', 'A', 'D', { fromAt: 'task', toAt: 'lane', tier: 'manual' });
    b.relation('manual', 'D', 'B', { fromAt: 'process', toAt: 'task', tier: 'manual' });
    const net = body(b.input());
    expect(net.edges.map((e) => e.key)).toEqual([
      `manual|${b.ref('A')}|${b.ref('D')}`,
      `manual|${b.ref('D')}|${b.ref('B')}`,
      `message|${b.ref('A')}|${b.ref('B')}`,
      `signal|${b.ref('A')}|${b.ref('C')}`,
      `trigger|${b.ref('B')}|${b.ref('C')}`,
    ]);
    expect(net.size).toMatchObject({ edges: 5, relations: 5, unresolvedRelations: 0 });
  });

  it('draws no edge and no open end for a manual end on a message flow fact', () => {
    const b = new NetworkBuilder();
    b.process('A');
    b.process('B');
    b.relation('manual', 'A', 'B', { toAt: 'flow-fact', tier: 'manual' });
    const net = body(b.input());
    expect(net.edges).toEqual([]);
    expect(net.size).toMatchObject({ endsOutsideProcess: 1, unresolvedRelations: 0 });
    expect(net.nodes.every((n) => n.openEnds.total === 0 && !n.connected)).toBe(true);
  });

  it('aggregates parallel relations per (type, from, to) and keeps both directions apart', () => {
    const b = new NetworkBuilder();
    const a = b.process('A');
    const s = b.process('S');
    b.relation('message', 'A', 'S', { id: 'rel_2', name: 'Zweite', tier: 'lexical' });
    b.relation('message', 'A', 'S', { id: 'rel_1', name: 'Erste' });
    b.relation('message', 'S', 'A', { id: 'rel_3', toAt: 'intermediate', name: 'Antwort' });
    b.relation('signal', 'A', 'S', { id: 'rel_4' });
    const net = body(b.input());
    expect(net.edges.map((e) => [e.key, e.relations.length])).toEqual([
      [`message|${a}|${s}`, 2],
      [`message|${s}|${a}`, 1],
      [`signal|${a}|${s}`, 1],
    ]);
    const pair = edgeOf(net, 'message', a, s)!;
    // Members in natural key order (the relations' from and to refs), keys sorted.
    expect(pair.relations.map((m) => m.id)).toEqual(['rel_2', 'rel_1']);
    expect(pair.keys).toEqual(['Erste', 'Zweite']);
    expect(pair.relationCount).toBeUndefined();
    expect(net.nodes.find((n) => n.ref === a)!.degree).toEqual({ in: 1, out: 3 });
  });

  it('draws in-model message flows through elements and pools, not to black-box pools', () => {
    const b = new NetworkBuilder();
    const k = b.process('K', { model: 'm/kp', pool: 'Kredit' });
    const x = b.process('X', { model: 'm/kp', pool: 'Auskunft' });
    b.flow('K', 'X', { toAt: 'start', messageName: 'Anfrage' });
    b.flow('X', 'K', { fromAt: 'pool', toAt: 'pool', messageName: null });
    b.rawFlow('m/kp', k, 'm/kp#Participant_BlackBox');
    b.rawFlow('m/kp', 'm/kp#Participant_BlackBox', 'm/kp#Pool_K');
    const net = body(b.input());
    expect(net.edges.map((e) => [e.key, e.counts.modelled, e.keys, e.live])).toEqual([
      [`flow|${k}|${x}`, 1, ['Anfrage'], true],
      [`flow|${x}|${k}`, 1, [], true],
    ]);
    expect(net.size).toMatchObject({ flows: 2, edges: 2, relations: 0 });
    expect(net.edges[0]!.relations).toEqual([]);
    expect(net.nodes.every((n) => n.connected)).toBe(true);
  });

  it('makes a gone end an open end on the side that maps, and marks changed accepted ends', () => {
    const b = new NetworkBuilder();
    const a = b.process('A');
    const c = b.process('C');
    b.relation('message', 'A', 'C', { toAt: 'gone', status: 'accepted', endpointState: 'missing' });
    b.relation('call', 'C', 'A', { fromAt: 'gone', toAt: 'gone' });
    b.relation('signal', 'A', 'C', { status: 'accepted', endpointState: 'changed' });
    b.relation('trigger', 'C', 'A', { endpointState: 'changed' });
    b.relation('message', 'C', 'A', { toAt: 'gone', status: 'rejected' });
    const net = body(b.input());
    expect(net.size).toMatchObject({ relations: 5, unresolvedRelations: 1, edges: 2 });
    const nodeA = net.nodes.find((n) => n.ref === a)!;
    const nodeC = net.nodes.find((n) => n.ref === c)!;
    expect(nodeA.openEnds).toEqual({
      total: 2,
      byKind: { 'endpoint-changed': 1, 'endpoint-missing': 1 },
    });
    // The proposed trigger with a changed end is open work already; only accepted ones count.
    expect(nodeC.openEnds).toEqual({ total: 1, byKind: { 'endpoint-changed': 1 } });
    expect(edgeOf(net, 'signal', a, c)!.endpointIssues).toEqual({ changed: 1, missing: 0 });
    expect(edgeOf(net, 'trigger', c, a)!.endpointIssues).toEqual({ changed: 1, missing: 0 });
  });

  it('leaves obsolete relations out, counts rejected ones and lists an all-rejected edge as not live', () => {
    const b = new NetworkBuilder();
    const a = b.process('A');
    const c = b.process('C');
    b.relation('message', 'A', 'C', { status: 'obsolete' });
    b.relation('signal', 'A', 'C', { status: 'rejected' });
    b.relation('trigger', 'A', 'C', { status: 'rejected' });
    b.relation('trigger', 'A', 'C', { status: 'held' });
    const net = body(b.input());
    expect(net.size).toMatchObject({ relations: 3, edges: 2 });
    expect(edgeOf(net, 'message', a, c)).toBeUndefined();
    expect(edgeOf(net, 'signal', a, c)).toMatchObject({
      live: false,
      counts: { accepted: 0, proposed: 0, held: 0, rejected: 1, modelled: 0 },
    });
    expect(edgeOf(net, 'trigger', a, c)).toMatchObject({
      live: true,
      counts: { accepted: 0, proposed: 0, held: 1, rejected: 1, modelled: 0 },
    });
    expect(net.nodes.map((n) => n.degree)).toEqual([
      { in: 0, out: 1 },
      { in: 1, out: 0 },
    ]);
    // A process joined only by rejected relations has no connection in the network.
    const lone = new NetworkBuilder();
    lone.process('A');
    lone.process('C');
    lone.relation('signal', 'A', 'C', { status: 'rejected' });
    expect(body(lone.input()).nodes.map((n) => n.connected)).toEqual([false, false]);
  });

  it('counts a relation within one process as a self loop', () => {
    const b = new NetworkBuilder();
    b.process('A');
    b.relation('message', 'A', 'A');
    const net = body(b.input());
    expect(net.edges).toEqual([]);
    expect(net.size.selfLoops).toBe(1);
    expect(net.nodes[0]!.connected).toBe(false);
  });

  it('gives degree and connection only for lines: no self loop, gone or outside end (D16)', () => {
    const b = new NetworkBuilder();
    for (const p of ['Dangling', 'Loop', 'Outside']) b.process(p);
    b.relation('message', 'Loop', 'Loop', { status: 'accepted' });
    b.relation('message', 'Dangling', 'Dangling', {
      status: 'accepted',
      toAt: 'gone',
      endpointState: 'missing',
    });
    b.relation('manual', 'Outside', 'Outside', { status: 'accepted', toAt: 'flow-fact' });
    const net = body(b.input());
    expect(net.size).toMatchObject({ selfLoops: 1, endsOutsideProcess: 1, edges: 0 });
    expect(net.nodes.map((n) => [n.name, n.connected, n.degree, n.openEnds.total])).toEqual([
      ['Dangling', false, { in: 0, out: 0 }, 1],
      ['Loop', false, { in: 0, out: 0 }, 0],
      ['Outside', false, { in: 0, out: 0 }, 0],
    ]);
  });

  it('counts a rejected relation with a gone end only among the relations (D8)', () => {
    const b = new NetworkBuilder();
    b.process('A');
    b.relation('signal', 'A', 'A', { status: 'rejected', toAt: 'gone' });
    const net = body(b.input());
    expect(net.size).toMatchObject({
      relations: 1,
      edges: 0,
      unresolvedRelations: 0,
      endsOutsideProcess: 0,
      selfLoops: 0,
    });
    expect(net.nodes[0]!.openEnds).toEqual({ total: 0, byKind: {} });
    expect(graph(b.input()).openEnds).toEqual([]);
  });

  it('maps a message flow to an embedded subprocess through its contents (D17)', async () => {
    // bpmn-facts gives a subprocess no fact: its start event and task carry `subprocessId`.
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="t">
  <bpmn:message id="Msg" name="Bestellung"/>
  <bpmn:collaboration id="C">
    <bpmn:participant id="Pool_A" name="Vertrieb" processRef="Process_A"/>
    <bpmn:participant id="Pool_B" name="Lager" processRef="Process_B"/>
    <bpmn:participant id="Pool_X" name="Kunde"/>
    <bpmn:messageFlow id="F1" sourceRef="Send_A" targetRef="Sub_B" messageRef="Msg"/>
    <bpmn:messageFlow id="F2" sourceRef="Sub_B" targetRef="Task_A"/>
    <bpmn:messageFlow id="F3" sourceRef="Pool_X" targetRef="Sub_B"/>
  </bpmn:collaboration>
  <bpmn:process id="Process_A" name="Bestellung">
    <bpmn:sendTask id="Send_A" name="Bestellen" messageRef="Msg"/>
    <bpmn:userTask id="Task_A" name="Bestätigung lesen"/>
  </bpmn:process>
  <bpmn:process id="Process_B" name="Kommissionierung">
    <bpmn:subProcess id="Sub_B" name="Packen">
      <bpmn:startEvent id="Sub_Start"/>
      <bpmn:task id="Sub_Task" name="Packen"/>
    </bpmn:subProcess>
  </bpmn:process>
</bpmn:definitions>`;
    const facts = await extractFacts(xml, { modelKey: 'm/two' });
    expect(facts.facts.some((f) => f.elementId === 'Sub_B')).toBe(false);
    const topology = networkTopology({ models: [facts] }, [], []);
    expect(topology.elements).toEqual([
      { modelKey: 'm/two', elementId: 'Sub_B', processId: 'Process_B' },
    ]);
    const input: NetworkInput = {
      models: [
        { id: 'mdl', key: 'm/two', name: null, stage: 'incorporated', processes: facts.processes },
      ],
      relations: [],
      topology,
      findings: [],
    };
    const net = body(input);
    expect(net.edges.map((e) => [e.key, e.keys])).toEqual([
      ['flow|m/two#Process_A|m/two#Process_B', ['Bestellung']],
      ['flow|m/two#Process_B|m/two#Process_A', []],
    ]);
    // The flow from the black-box pool still draws nothing.
    expect(net.size).toMatchObject({ flows: 2, edges: 2 });
    expect(net.nodes.map((n) => n.connected)).toEqual([true, true]);
  });
});

describe('projectNetwork: findings', () => {
  it('counts findings per process and kind, on every process a finding names, without claim-bound', () => {
    const b = new NetworkBuilder();
    const a = b.process('A');
    const c = b.process('C');
    b.finding('duplicate-process-id', a, c);
    b.finding('dangling-throw', b.element('A'));
    b.finding('unmatched-catch', b.element('A'), b.element('A'));
    b.finding('claim-bound', b.element('C'));
    b.finding('unresolved-call', 'm/c#Gone');
    const net = body(b.input());
    expect(net.nodes.map((n) => n.openEnds)).toEqual([
      {
        total: 3,
        byKind: { 'dangling-throw': 1, 'duplicate-process-id': 1, 'unmatched-catch': 1 },
      },
      { total: 1, byKind: { 'duplicate-process-id': 1 } },
    ]);
  });
});

describe('projectNetwork: bounds', () => {
  it('lists at most 20 members and 5 keys per edge, with their counts', () => {
    const b = new NetworkBuilder();
    b.process('A');
    b.process('C');
    for (let i = 0; i < 23; i++) {
      b.relation('message', 'A', 'C', { name: `M${String(i).padStart(2, '0')}` });
    }
    const [edge] = body(b.input()).edges;
    expect(edge!.relations).toHaveLength(20);
    expect(edge!.relationCount).toBe(23);
    expect(edge!.keys).toEqual(['M00', 'M01', 'M02', 'M03', 'M04']);
    expect(edge!.keyCount).toBe(23);
  });

  it('lists members in edge order up to the bound in all, then counts and keys only', () => {
    const b = new NetworkBuilder();
    for (const p of ['A', 'B', 'C', 'D']) b.process(p);
    b.relation('message', 'A', 'B');
    b.relation('message', 'A', 'B');
    b.relation('message', 'A', 'C');
    b.relation('message', 'A', 'C');
    b.relation('message', 'A', 'D');
    const net = body(b.input(), { bounds: { members: 3 } });
    expect(net.edges.map((e) => [e.relations.length, e.relationCount, e.keyCount])).toEqual([
      [2, undefined, 1],
      [0, 2, 1],
      [0, 1, 1],
    ]);
  });

  it('answers past an overview bound with the totals and the first nodes, without edges', () => {
    const b = new NetworkBuilder();
    for (const p of ['A', 'B', 'C']) b.process(p);
    b.relation('message', 'A', 'B');
    b.relation('message', 'B', 'C');
    const byProcesses = body(b.input(), { bounds: { processes: 2 } });
    expect(byProcesses.tooLarge).toEqual({ models: 3, relations: 2, processes: 3, edges: 2 });
    expect(byProcesses.nodes.map((n) => n.ref)).toEqual([b.ref('A'), b.ref('B')]);
    expect(byProcesses.edges).toEqual([]);
    expect(byProcesses.size.edges).toBe(2);
    const byEdges = body(b.input(), { bounds: { edges: 1 } });
    expect(byEdges.tooLarge).toEqual({ models: 3, relations: 2, processes: 3, edges: 2 });
    expect(byEdges.nodes).toHaveLength(3);
    expect(body(b.input()).tooLarge).toBeUndefined();
  });

  it('keeps a bound given as undefined at its default', () => {
    const b = new NetworkBuilder();
    for (let i = 0; i <= MAX_NETWORK_PROCESSES; i++) b.process(`P${i}`);
    const configured: number | undefined = undefined;
    const net = body(b.input(), { bounds: { processes: configured, models: configured } });
    expect(net.tooLarge).toMatchObject({ processes: MAX_NETWORK_PROCESSES + 1 });
    expect(net.nodes).toHaveLength(MAX_NETWORK_PROCESSES);
  });

  it('answers past a read bound with the totals only, and so does the graph', () => {
    const b = new NetworkBuilder();
    for (const p of ['A', 'B', 'C']) b.process(p);
    b.relation('message', 'A', 'B');
    b.relation('message', 'B', 'C');
    b.relation('message', 'C', 'A', { status: 'obsolete' });
    expect(projectNetwork(b.input(), { bounds: { models: 2 } })).toEqual({
      tooLarge: { models: 3, relations: 2 },
    });
    expect(projectNetwork(b.input(), { bounds: { relations: 1 } })).toEqual({
      tooLarge: { models: 3, relations: 2 },
    });
    expect(networkGraph(b.input(), { models: 5_000, relations: 1 })).toEqual({
      tooLarge: { models: 3, relations: 2 },
    });
    expect(networkReadTooLarge({ models: 5_000, relations: 50_000 })).toBeNull();
    expect(networkReadTooLarge({ models: 5_001, relations: 0 })).toEqual({
      tooLarge: { models: 5_001, relations: 0 },
    });
    expect(networkReadTooLarge({ models: 0, relations: 50_001 })).not.toBeNull();
  });
});

describe('networkOverview', () => {
  it('answers what projectNetwork and networkGraph answer, from one resolution (S3)', () => {
    const b = new NetworkBuilder();
    b.process('A');
    b.process('B', { model: 'm/bc' });
    b.process('C', { model: 'm/bc' });
    b.process('D');
    b.relation('message', 'A', 'B', { toAt: 'start' });
    b.relation('message', 'B', 'A');
    b.relation('call', 'A', 'C');
    b.relation('signal', 'C', 'D', { status: 'rejected' });
    b.relation('message', 'D', 'A', { status: 'obsolete' });
    b.flow('B', 'C', {});
    const input = b.input();
    for (const bounds of [undefined, { edges: 1 }, { members: 1 }]) {
      const both = networkOverview(input, bounds);
      if (!('overview' in both)) throw new Error('expected the overview');
      expect(JSON.stringify(both.overview)).toBe(
        JSON.stringify(projectNetwork(input, bounds === undefined ? {} : { bounds })),
      );
      expect(networkLayoutInput(both.graph)).toBe(networkLayoutInput(graph(input)));
      const query = { process: b.ref('A'), depth: 10 };
      expect(JSON.stringify(impactOf(both.graph, query))).toBe(
        JSON.stringify(impactOf(graph(input), query)),
      );
      expect(both.graph).toEqual(graph(input));
    }
    expect(networkOverview(input, { relations: 1 })).toEqual({
      tooLarge: { models: 3, relations: 4 },
    });
  });
});

describe('projectNetwork: focus', () => {
  it('answers the process, its direct neighbours and its edges', () => {
    const b = new NetworkBuilder();
    for (const p of ['A', 'B', 'C', 'D']) b.process(p);
    b.relation('message', 'A', 'B');
    b.relation('call', 'C', 'A');
    b.relation('signal', 'A', 'B', { status: 'rejected' });
    b.relation('message', 'B', 'D');
    const net = body(b.input(), { focus: b.ref('A') });
    expect(net.focus).toEqual({ process: b.ref('A') });
    expect(net.nodes.map((n) => n.ref)).toEqual([b.ref('A'), b.ref('B'), b.ref('C')]);
    expect(net.edges.map((e) => e.type)).toEqual(['call', 'message', 'signal']);
    // Degrees and sizes are those of the whole network.
    expect(net.nodes[1]!.degree).toEqual({ in: 1, out: 1 });
    expect(net.size.edges).toBe(4);
    expect(projectNetwork(b.input(), { focus: 'm/x#P_X' })).toBeNull();
  });

  it('lists a neighbour joined only by rejected relations, its edge not live (D13)', () => {
    const b = new NetworkBuilder();
    for (const p of ['A', 'B']) b.process(p);
    b.relation('signal', 'A', 'B', { status: 'rejected' });
    const net = body(b.input(), { focus: b.ref('A') });
    expect(net.nodes.map((n) => [n.name, n.connected])).toEqual([
      ['A', false],
      ['B', false],
    ]);
    expect(net.edges.map((e) => [e.type, e.live])).toEqual([['signal', false]]);
  });
});

describe('projectNetwork: order', () => {
  it('orders by UTF-16 code units and gives identical JSON for shuffled input', () => {
    const b = new NetworkBuilder();
    // localeCompare would put „ä“ before „b“ and „a“ before „B“.
    for (const p of ['b', 'B', 'ä', 'a', 'Z'])
      b.process(p, { model: `m/${p === 'ä' ? 'ae' : p.toLowerCase()}${p}` });
    for (const name of ['a', 'B', 'ä', 'b']) b.relation('message', 'Z', name);
    b.relation('message', 'ä', 'Z', { toAt: 'intermediate' });
    b.relation('call', 'a', 'B');
    b.flow('Z', 'Z', {});
    const input = b.input();
    const net = body(input);
    const refs = net.nodes.map((n) => n.ref);
    expect(refs).toEqual([...refs].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0)));
    const keys = net.edges.map((e) => [e.type, e.from, e.to].join(' '));
    expect(keys).toEqual([...keys].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0)));
    const shuffled = shuffledInput(input);
    expect(JSON.stringify(body(shuffled))).toBe(JSON.stringify(net));
    expect(JSON.stringify(body(shuffled, { focus: b.ref('Z') }))).toBe(
      JSON.stringify(body(input, { focus: b.ref('Z') })),
    );
    expect(networkLayoutInput(graph(shuffled))).toBe(networkLayoutInput(graph(input)));
    const query = { process: b.ref('ä'), depth: 10 };
    expect(JSON.stringify(impactOf(graph(shuffled), query))).toBe(
      JSON.stringify(impactOf(graph(input), query)),
    );
    const paths = { from: b.ref('ä'), to: b.ref('B') };
    expect(JSON.stringify(tracePaths(graph(shuffled), paths))).toBe(
      JSON.stringify(tracePaths(graph(input), paths)),
    );
  });
});

describe('networkLayoutInput (graphKey)', () => {
  function landscape(change?: (b: NetworkBuilder) => void): NetworkInput {
    const b = new NetworkBuilder();
    for (const p of ['A', 'B', 'C']) b.process(p);
    b.relation('message', 'A', 'B', { id: 'rel_ab' });
    b.relation('call', 'B', 'C', { id: 'rel_bc', status: 'accepted' });
    b.relation('signal', 'C', 'A', { id: 'rel_ca', status: 'rejected' });
    change?.(b);
    return b.input();
  }
  const keyOf = (input: NetworkInput) => networkLayoutInput(graph(input));
  const base = keyOf(landscape());

  it('names the version, the live nodes and the live edges', () => {
    expect(JSON.parse(base)).toEqual({
      version: NETWORK_LAYOUT_VERSION,
      nodes: ['m/a#P_A', 'm/b#P_B', 'm/c#P_C'],
      edges: ['call|m/b#P_B|m/c#P_C', 'message|m/a#P_A|m/b#P_B'],
    });
  });

  it('stays when the graph stays: a decision keeping an edge live, a second relation, findings', () => {
    const decided = landscape((b) => {
      b.relations[0] = { ...b.relations[0]!, status: 'accepted', endpointState: 'changed' };
    });
    expect(keyOf(decided)).toBe(base);
    expect(keyOf(landscape((b) => b.relation('message', 'A', 'B', { id: 'rel_ab2' })))).toBe(base);
    expect(keyOf(landscape((b) => b.finding('dynamic-call', b.element('A'))))).toBe(base);
    expect(keyOf(landscape((b) => b.relation('signal', 'C', 'A', { status: 'rejected' })))).toBe(
      base,
    );
    expect(keyOf(landscape((b) => b.relation('message', 'C', 'C')))).toBe(base);
    const relabelled = landscape();
    const facts = relabelled.topology.facts.map((f) => ({ ...f, label: `${f.label}!` }));
    expect(keyOf({ ...relabelled, topology: { ...relabelled.topology, facts } })).toBe(base);
    const holding = landscape((b) => {
      b.relation('message', 'A', 'B', { id: 'rel_ab3', status: 'rejected' });
    });
    expect(keyOf(holding)).toBe(base);
  });

  it('moves when the live nodes or edges move', () => {
    expect(keyOf(landscape((b) => b.process('D')))).not.toBe(base);
    expect(keyOf(landscape((b) => b.relation('message', 'B', 'A')))).not.toBe(base);
    expect(
      keyOf(landscape((b) => b.relation('signal', 'C', 'A', { status: 'proposed' }))),
    ).not.toBe(base);
    const rejected = landscape((b) => {
      b.relations[0] = { ...b.relations[0]!, status: 'rejected' };
    });
    expect(keyOf(rejected)).not.toBe(base);
  });
});

describe('topology rows', () => {
  const start = (attrs: Partial<Fact>): Fact => ({
    modelKey: 'm',
    ref: 'm#E',
    kind: 'msg_catch',
    elementId: 'E',
    processId: 'P',
    scope: 'process',
    eventDef: 'message',
    label: 'E',
    keyRaw: 'Nachricht',
    keyNorm: 'nachricht',
    fingerprint: '000000000000',
    attrs: { elementType: 'bpmn:StartEvent', messageName: 'Nachricht' },
    ...attrs,
  });

  it('takes a start event in endpoint scope as a start, nothing else', () => {
    expect(isNetworkStart(start({}))).toBe(true);
    expect(isNetworkStart(start({ scope: 'event_subprocess' }))).toBe(true);
    expect(isNetworkStart(start({ scope: 'subprocess' }))).toBe(false);
    for (const elementType of [
      'bpmn:BoundaryEvent',
      'bpmn:IntermediateCatchEvent',
      'bpmn:ReceiveTask',
    ]) {
      expect(isNetworkStart(start({ attrs: { elementType, messageName: 'Nachricht' } }))).toBe(
        false,
      );
    }
  });

  it('keys a call by its static target and a message or signal by its real name', () => {
    expect(topologyKey(start({}))).toBe('Nachricht');
    expect(topologyKey(start({ attrs: { elementType: 'bpmn:StartEvent' } }))).toBeNull();
    expect(
      topologyKey(
        start({ kind: 'call', keyRaw: 'P_Ziel', attrs: { elementType: 'bpmn:CallActivity' } }),
      ),
    ).toBe('P_Ziel');
    expect(
      topologyKey(
        start({
          kind: 'call',
          keyRaw: '${ziel}',
          attrs: { elementType: 'bpmn:CallActivity', dynamic: true },
        }),
      ),
    ).toBeNull();
    expect(
      topologyKey(
        start({ kind: 'sig_catch', attrs: { elementType: 'bpmn:StartEvent', signalName: 'S' } }),
      ),
    ).toBe('S');
    expect(topologyKey(start({ kind: 'process', keyRaw: 'P' }))).toBeNull();
  });
});
