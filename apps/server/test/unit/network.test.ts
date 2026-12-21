/**
 * The process network's use case without a database (M5 S3): the contracts' wire bounds equal
 * the pure core's, the network memo's bounds (projects, bytes in all, bytes per entry, an entry
 * without its snapshot), the overview's worst case at the caps (456-character refs, 200-character
 * labels and keys) below the memo's entry bound, and `NETWORK_VERSION` pinned to the answers on
 * the event-253 fixture.
 */
import * as contracts from '@analyzr/contracts';
import {
  impactOf,
  tracePaths,
  type NetworkInput,
  type NetworkRelation,
  type TopologyFact,
} from '@analyzr/relations';
import * as relations from '@analyzr/relations';
import { describe, expect, it } from 'vitest';

import {
  NETWORK_MEMO_BYTES,
  NETWORK_MEMO_ENTRY_BYTES,
  NETWORK_MEMO_PROJECTS,
  NETWORK_VERSION,
  NetworkMemo,
  graphBytes,
  projectSnapshot,
  type NetworkEntry,
} from '../../src/domain/use-cases/network.ts';
import { loadNordwindDemo253, sha256 } from '../support/network.ts';
import { expectLinearTime } from '../support/timing.ts';

const PROJECT = 'prj_01J9Z3N4X5Q6R7S8T9V0W1X2Y3' as const;

describe('the wire bounds', () => {
  it('equal the pure core’s', () => {
    for (const name of [
      'MAX_NETWORK_MODELS',
      'MAX_NETWORK_RELATIONS',
      'MAX_NETWORK_PROCESSES',
      'MAX_NETWORK_EDGES',
      'MAX_NETWORK_MEMBERS',
      'MAX_EDGE_RELATIONS',
      'MAX_EDGE_KEYS',
      'MAX_IMPACT_DEPTH',
      'DEFAULT_IMPACT_DEPTH',
      'MAX_REACHED',
      'MAX_IMPACT_OPEN_ENDS',
      'MAX_VIA_RELATIONS',
      'MAX_PATH_HOPS',
      'DEFAULT_MAX_HOPS',
      'MAX_PATHS',
      'MAX_HOP_RELATIONS',
    ] as const) {
      expect(contracts[name], name).toBe(relations[name]);
    }
  });
});

/** An entry of `bytes`, `inputBytes` of them its snapshot's. */
function entry(project: string, seq: number, bytes: number, inputBytes = 0): NetworkEntry {
  return {
    key: `${seq} ${NETWORK_VERSION}`,
    projectId: project as `prj_${string}`,
    seq,
    readTooLarge: null,
    overview: null,
    graph: null,
    input: inputBytes > 0 ? ({} as NetworkInput) : null,
    bytes,
    inputBytes,
  };
}

describe('NetworkMemo', () => {
  it('keeps 64 projects, 64 MiB in all, at most 8 MiB per entry', () => {
    expect([NETWORK_MEMO_PROJECTS, NETWORK_MEMO_BYTES, NETWORK_MEMO_ENTRY_BYTES]).toEqual([
      64,
      64 * 1024 * 1024,
      8 * 1024 * 1024,
    ]);
  });

  it('hits on the same seq and version only, and drops the least recently used project', () => {
    const memo = new NetworkMemo({ projects: 2 });
    memo.set(entry('a', 1, 10));
    memo.set(entry('b', 1, 10));
    expect(memo.get('a' as never, `1 ${NETWORK_VERSION}`)?.seq).toBe(1);
    expect(memo.get('a' as never, `2 ${NETWORK_VERSION}`)).toBeUndefined();
    expect(memo.get('a' as never, `1 ${NETWORK_VERSION + 1}`)).toBeUndefined();
    // `a` was read last, so `b` goes.
    memo.set(entry('c', 1, 10));
    expect(memo.get('b' as never, `1 ${NETWORK_VERSION}`)).toBeUndefined();
    expect(memo.get('a' as never, `1 ${NETWORK_VERSION}`)).toBeDefined();
    expect([memo.size, memo.bytes]).toEqual([2, 20]);
    // A new seq replaces the project's entry.
    memo.set(entry('a', 2, 15));
    expect(memo.get('a' as never, `1 ${NETWORK_VERSION}`)).toBeUndefined();
    expect([memo.size, memo.bytes]).toEqual([2, 25]);
    // A request that read an older seq finishes later: the newer entry stays.
    expect(memo.set(entry('a', 1, 10))).toBeNull();
    expect(memo.get('a' as never, `2 ${NETWORK_VERSION}`)?.seq).toBe(2);
  });

  it('keeps its bytes in all and per entry, an entry past it without the snapshot', () => {
    const memo = new NetworkMemo({ bytes: 100, entryBytes: 60 });
    memo.set(entry('a', 1, 50));
    memo.set(entry('b', 1, 40));
    memo.set(entry('c', 1, 30));
    // 120 > 100: the oldest goes.
    expect(memo.get('a' as never, `1 ${NETWORK_VERSION}`)).toBeUndefined();
    expect(memo.bytes).toBe(70);
    // 80 with its snapshot of 30: kept without it, at 50, and `b` goes (120 > 100).
    const bare = memo.set(entry('d', 1, 80, 30));
    expect(bare).toMatchObject({ input: null, bytes: 50, inputBytes: 0 });
    expect(memo.get('d' as never, `1 ${NETWORK_VERSION}`)?.input).toBeNull();
    expect(memo.get('b' as never, `1 ${NETWORK_VERSION}`)).toBeUndefined();
    expect([memo.size, memo.bytes]).toEqual([2, 80]);
    // 90 with 20: 70 without it, past the entry bound: not kept, and its older entry goes.
    expect(memo.set(entry('d', 2, 90, 20))).toBeNull();
    expect(memo.get('d' as never, `1 ${NETWORK_VERSION}`)).toBeUndefined();
    expect([memo.size, memo.bytes]).toEqual([1, 30]);
  });
});

/**
 * The overview's worst case at the caps (M5 §2.7): `MAX_NETWORK_PROCESSES` processes, two per
 * model so each has a pool name, every finding kind and both endpoint issues on each, and
 * `MAX_NETWORK_EDGES` edges of five relations each (so `MAX_NETWORK_MEMBERS` members are listed),
 * with 456-character refs (200-character model keys, 255-character element ids), 200-character
 * names, labels and keys, and the longest ids, stage, tier and confidence.
 */
function worstCase(): NetworkInput {
  const pad = (s: string, n: number, c: string) => (s + c.repeat(n)).slice(0, n);
  const models: NetworkInput['models'][number][] = [];
  const refs: `${string}#${string}`[] = [];
  for (let m = 0; m < relations.MAX_NETWORK_PROCESSES / 2; m++) {
    const key = pad(`m${m}/`, 200, 'k');
    const processes = [0, 1].map((i) => {
      const processId = pad(`P${m}_${i}_`, 255, 'p');
      const ref = `${key}#${processId}` as const;
      refs.push(ref);
      return {
        ref,
        processId,
        name: pad(`Prozess ${m} ${i} `, 200, 'n'),
        participantName: pad(`Pool ${m} ${i} `, 200, 'q'),
        isExecutable: true,
      };
    });
    models.push({
      id: `mdl_01J9Z3N4X5Q6R7S8T9V0W${String(m).padStart(5, '0')}`,
      key,
      name: pad(`Modell ${m} `, 200, 'M'),
      stage: 'waiting_for_clarification',
      processes,
    });
  }
  const facts: TopologyFact[] = [];
  const list: NetworkRelation[] = [];
  const count = refs.length;
  for (let e = 0; e < relations.MAX_NETWORK_EDGES; e++) {
    const from = refs[e % count] ?? refs[0]!;
    const to = refs[(e + 1 + Math.floor(e / count)) % count] ?? refs[0]!;
    const [fromKey, fromProcess] = from.split('#') as [string, string];
    const [toKey, toProcess] = to.split('#') as [string, string];
    for (let r = 0; r < 5; r++) {
      const throwId = pad(`T${e}_${r}_`, 255, 't');
      const catchId = pad(`C${e}_${r}_`, 255, 'c');
      const name = pad(`Nachricht ${e} ${r} `, 200, 'x');
      facts.push(
        {
          modelKey: fromKey,
          elementId: throwId,
          processId: fromProcess,
          kind: 'msg_throw',
          label: pad(`Sende ${e} ${r} `, 200, 'l'),
          isStart: false,
          key: name,
        },
        {
          modelKey: toKey,
          elementId: catchId,
          processId: toProcess,
          kind: 'msg_catch',
          label: pad(`Empfange ${e} ${r} `, 200, 'r'),
          isStart: true,
          key: name,
        },
      );
      list.push({
        id: `rel_01J9Z3N4X5Q6R7S8T${String(e * 5 + r).padStart(9, '0')}`,
        type: 'message',
        fromRef: `${fromKey}#${throwId}`,
        toRef: `${toKey}#${catchId}`,
        status: 'accepted',
        endpointState: r === 0 ? 'missing' : 'changed',
        tier: 'semantic',
        confidence: 0.123456789,
      });
    }
  }
  const kinds = [
    'unresolved-call',
    'dynamic-call',
    'duplicate-process-id',
    'dangling-throw',
    'unmatched-catch',
    'name-fan-out',
  ] as const;
  return {
    models,
    relations: list,
    topology: { facts, pools: [], elements: [], messageFlows: [] },
    findings: kinds.map((kind) => ({ kind, refs })),
  };
}

describe('the overview’s worst case at the caps', () => {
  it('stays below the memo’s 8 MiB per entry', () => {
    const entry = projectSnapshot({
      project: { id: PROJECT, lastSeq: Number.MAX_SAFE_INTEGER },
      input: worstCase(),
    });
    const overview = entry.overview;
    if (overview === null) throw new Error('no overview');
    expect(overview.nodes).toHaveLength(relations.MAX_NETWORK_PROCESSES);
    expect(overview.edges).toHaveLength(relations.MAX_NETWORK_EDGES);
    expect(overview.tooLarge).toBeUndefined();
    expect(overview.edges.reduce((n, e) => n + e.relations.length, 0)).toBe(
      relations.MAX_NETWORK_MEMBERS,
    );
    const node = overview.nodes[0];
    expect(Object.keys(node?.openEnds.byKind ?? {})).toHaveLength(8);
    expect(contracts.ProcessNetwork.safeParse(overview).error).toBeUndefined();
    const chars = JSON.stringify(overview).length;
    expect(chars).toBe(7_944_761);
    expect(chars).toBeLessThan(NETWORK_MEMO_ENTRY_BYTES);
    // With its graph and snapshot the entry is past the bound: computed per request, not kept.
    expect(entry.bytes).toBeGreaterThan(NETWORK_MEMO_ENTRY_BYTES);
    expect(new NetworkMemo().set(entry)).toBeNull();
  });
});

/**
 * `n` synthetic models of two processes each, chained: a message from each model's first process
 * to the next model's second and a call from its second to the first of the model seven on, each
 * relation with its two facts, and a finding per tenth model.
 */
function synthetic(n: number): NetworkInput {
  const key = (m: number) => `bereich-${m % 10}/modell-${m}`;
  const models: NetworkInput['models'][number][] = [];
  for (let m = 0; m < n; m++) {
    models.push({
      id: `mdl_${String(m).padStart(26, '0')}`,
      key: key(m),
      name: `Modell ${m}`,
      stage: m % 3 === 0 ? 'incorporated' : 'waiting_for_clarification',
      processes: [0, 1].map((i) => ({
        ref: `${key(m)}#P${i}` as const,
        processId: `P${i}`,
        name: `Prozess ${m}.${i}`,
        participantName: null,
        isExecutable: true,
      })),
    });
  }
  const facts: TopologyFact[] = [];
  const list: NetworkRelation[] = [];
  const relate = (
    type: NetworkRelation['type'],
    [from, fromProcess, fromKind]: [number, string, TopologyFact['kind']],
    [to, toProcess, toKind]: [number, string, TopologyFact['kind']],
    name: string,
  ) => {
    const id = list.length;
    facts.push(
      {
        modelKey: key(from),
        elementId: `T${id}`,
        processId: fromProcess,
        kind: fromKind,
        label: `Sende ${name}`,
        isStart: false,
        key: name,
      },
      {
        modelKey: key(to),
        elementId: `C${id}`,
        processId: toProcess,
        kind: toKind,
        label: `Empfange ${name}`,
        isStart: toKind !== 'call',
        key: name,
      },
    );
    list.push({
      id: `rel_${String(id).padStart(26, '0')}`,
      type,
      fromRef: `${key(from)}#T${id}`,
      toRef: `${key(to)}#C${id}`,
      status: id % 4 === 0 ? 'proposed' : 'accepted',
      endpointState: 'ok',
      tier: 'key',
      confidence: 0.9,
    });
  };
  for (let m = 0; m < n; m++) {
    relate('message', [m, 'P0', 'msg_throw'], [(m + 1) % n, 'P1', 'msg_catch'], `Auftrag ${m}`);
    relate('call', [m, 'P1', 'call'], [(m + 7) % n, 'P0', 'process'], `Prozess ${m}`);
  }
  const findings = models
    .filter((_, m) => m % 10 === 0)
    .map((model) => ({ kind: 'dangling-throw' as const, refs: [model.processes[0]!.ref] }));
  return {
    models,
    relations: list,
    topology: { facts, pools: [], elements: [], messageFlows: [] },
    findings,
  };
}

describe('the projection’s cost', () => {
  // M5 §2.7 in CPU time, the projection after the snapshot (the graph, the overview, graphKey
  // and the entry's bytes): 250 against 4,000 synthetic models with `growth: 16`, as S1's pin
  // (§9 D19), not 100 against 400 with `growth: 4`, whose ratio reached 8.3 of the 8 allowed
  // when linear (the large run's garbage collection). The large landscape is past the overview's
  // bounds, as such a project's is; S1's pin covers the overview's edges with its bounds lifted.
  // Idle 6 and 200 ms, a ratio of about 30 of the 64 allowed; `capMs` ten times the large run.
  it('grows linearly with the models and relations', { timeout: 20_000 }, () => {
    const entry = expectLinearTime(
      synthetic,
      (input) => projectSnapshot({ project: { id: PROJECT, lastSeq: 1 }, input }),
      { n: 250, growth: 16, capMs: 2_000, what: 'projectSnapshot' },
    );
    expect(entry.graph?.nodes).toHaveLength(8_000);
    expect(entry.graph?.edges).toHaveLength(8_000);
    expect(entry.overview?.tooLarge).toEqual({
      models: 4_000,
      relations: 8_000,
      processes: 8_000,
      edges: 8_000,
    });
  });
});

describe('NETWORK_VERSION', () => {
  /**
   * The answers on the event-253 fixture, hashed: when the projection answers the same stored
   * state differently, bump `NETWORK_VERSION` (the ETag's `-n` part and the memo key) and add the
   * new hash under it, so clients' cached answers miss after the deploy.
   */
  const ANSWERS: Readonly<Record<number, string>> = {
    1: 'b813ba250c0282e7352ec320a018538ddee47a94418d580fdf3b1f6091179c5a',
  };

  it('is pinned to the answers on the event-253 fixture', () => {
    const fixture = loadNordwindDemo253();
    const entry = projectSnapshot({
      project: { id: PROJECT, lastSeq: fixture.seq },
      input: fixture,
    });
    const graph = entry.graph;
    const input = entry.input;
    if (graph === null || input === null) throw new Error('no graph');
    const refs = graph.nodes.map((n) => n.ref);
    const answers: unknown[] = [entry.overview];
    for (const ref of refs) {
      answers.push(relations.projectNetwork(input, { focus: ref }));
      for (const direction of ['dependents', 'dependencies'] as const) {
        for (const include of ['open', 'accepted'] as const) {
          answers.push(impactOf(graph, { process: ref, direction, include }));
        }
      }
      for (const to of refs) {
        if (to !== ref) answers.push(tracePaths(graph, { from: ref, to }));
      }
    }
    expect({ [NETWORK_VERSION]: sha256(JSON.stringify(answers)) }).toEqual({
      [NETWORK_VERSION]: ANSWERS[NETWORK_VERSION],
    });
  });

  it('bounds a graph’s bytes from its parts', () => {
    const fixture = loadNordwindDemo253();
    const entry = projectSnapshot({
      project: { id: PROJECT, lastSeq: fixture.seq },
      input: fixture,
    });
    if (entry.graph === null) throw new Error('no graph');
    const bytes = graphBytes(entry.graph);
    // Its refs and names alone take more than their characters twice.
    const strings = entry.graph.nodes.reduce((n, x) => n + x.ref.length + x.name.length, 0);
    expect(bytes).toBeGreaterThan(2 * strings);
    expect(entry.bytes).toBe(
      JSON.stringify(entry.overview).length + bytes + JSON.stringify(entry.input).length,
    );
  });
});
