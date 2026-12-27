/**
 * The process network's use case without a database (M5 S3): the wire bounds (the core's, read
 * from the contracts, and the text bounds bpmn-facts cuts to), the network memo's bounds
 * (projects, bytes in all, bytes per entry, an entry without its snapshot), the overview's worst
 * case at the caps (456-character refs, 200-character labels and keys) below the memo's entry
 * bound, the projection's cost (linear, and at the read bounds), and `NETWORK_VERSION` pinned to
 * the answers on the event-253 fixture.
 */
import { MAX_KEY_LENGTH, MAX_LABEL_LENGTH } from '@analyzr/bpmn-facts';
import * as contracts from '@analyzr/contracts';
import {
  impactOf,
  tracePaths,
  type NetworkBounds,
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
import { expectLinearTime, within } from '../support/timing.ts';

const PROJECT = 'prj_01J9Z3N4X5Q6R7S8T9V0W1X2Y3' as const;

describe('the wire bounds', () => {
  it('are the core’s, and bound the texts as bpmn-facts cuts them', () => {
    // The core reads its bounds from the contracts (S3 D15), so they are defined once.
    expect(relations.NETWORK_BOUNDS).toEqual({
      models: contracts.MAX_NETWORK_MODELS,
      relations: contracts.MAX_NETWORK_RELATIONS,
      processes: contracts.MAX_NETWORK_PROCESSES,
      edges: contracts.MAX_NETWORK_EDGES,
      members: contracts.MAX_NETWORK_MEMBERS,
      edgeRelations: contracts.MAX_EDGE_RELATIONS,
      edgeKeys: contracts.MAX_EDGE_KEYS,
    });
    expect(relations.WALK_LIMITS).toMatchObject({
      reached: contracts.MAX_REACHED,
      openEnds: contracts.MAX_IMPACT_OPEN_ENDS,
    });
    // A label or name (facts' labels, process, pool and model names) and a key (a call target,
    // a message or signal name) as bpmn-facts cuts them.
    expect(contracts.MAX_NETWORK_TEXT_CHARS).toBe(MAX_LABEL_LENGTH);
    expect(contracts.MAX_NETWORK_KEY_CHARS).toBe(MAX_KEY_LENGTH);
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
 * `edges` edges of five relations each (so `MAX_NETWORK_MEMBERS` members are listed), with
 * 456-character refs (200-character model keys, 255-character element ids), 200-character names
 * and labels, `keyChars`-character keys, and the longest ids, stage, tier and confidence.
 */
function worstCase(edges = relations.MAX_NETWORK_EDGES, keyChars = 200): NetworkInput {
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
  for (let e = 0; e < edges; e++) {
    const from = refs[e % count] ?? refs[0]!;
    const to = refs[(e + 1 + Math.floor(e / count)) % count] ?? refs[0]!;
    const [fromKey, fromProcess] = from.split('#') as [string, string];
    const [toKey, toProcess] = to.split('#') as [string, string];
    for (let r = 0; r < 5; r++) {
      const throwId = pad(`T${e}_${r}_`, 255, 't');
      const catchId = pad(`C${e}_${r}_`, 255, 'c');
      const name = pad(`Nachricht ${e} ${r} `, keyChars, 'x');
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
  it('answers below 8 MiB, though the memo keeps no such entry (D1)', () => {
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
    // With its graph, even without its snapshot, the entry is past the bound: computed per
    // request and not kept (§2.8), as any entry past 8 MiB (S3 D1).
    expect(entry.bytes - entry.inputBytes).toBeGreaterThan(NETWORK_MEMO_ENTRY_BYTES);
    expect(new NetworkMemo().set(entry)).toBeNull();
  });

  it('passes 8 MiB at the proposed 5,000 edges, and with keys of 1,000 characters (D1)', () => {
    const at = (edges: number, keyChars: number) => {
      const { overview } = projectSnapshot(
        {
          project: { id: PROJECT, lastSeq: Number.MAX_SAFE_INTEGER },
          input: worstCase(edges, keyChars),
        },
        { edges },
      );
      if (overview === null) throw new Error('no overview');
      expect(overview.edges).toHaveLength(edges);
      return JSON.stringify(overview).length;
    };
    // M5 §2.7 lowers a cap whose answer passes the memo's entry bound: 19.36 MiB at 5,000.
    expect(at(5_000, 200)).toBe(20_296_720);
    // A key may hold 1,000 characters (bpmn-facts' MAX_KEY_LENGTH): 11.39 MiB, computed per
    // request; the five keys an edge lists dominate.
    expect(at(relations.MAX_NETWORK_EDGES, MAX_KEY_LENGTH)).toBe(11_944_761);
  });
});

/**
 * `n` synthetic models of two processes each, chained: per model `perModel / 2` messages from its
 * first process to the second of the models after it and as many calls from its second to the
 * first of the models seven on, each relation with its two facts and on an edge of its own, and a
 * finding per tenth model.
 */
function synthetic(n: number, perModel = 2): NetworkInput {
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
    for (let j = 0; j < perModel / 2; j++) {
      const to = (k: number) => (m + k + j) % n;
      relate('message', [m, 'P0', 'msg_throw'], [to(1), 'P1', 'msg_catch'], `Auftrag ${m} ${j}`);
      relate('call', [m, 'P1', 'call'], [to(7), 'P0', 'process'], `Prozess ${m} ${j}`);
    }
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

/** The overview's bounds lifted, so every size projects its edges (as S1's pin, §9 D19). */
const UNBOUNDED: Partial<NetworkBounds> = {
  processes: Number.POSITIVE_INFINITY,
  edges: Number.POSITIVE_INFINITY,
};

describe('the projection’s cost', () => {
  // M5 §2.7 in CPU time, the projection after the snapshot (the graph and the overview from one
  // resolution, graphKey and the entry's bytes): 250 against 4,000 synthetic models with
  // `growth: 16`, as S1's pin (§9 D19), not 100 against 400 with `growth: 4`, whose ratio reached
  // 8.3 of the 8 allowed when linear (the large run's garbage collection). The overview's bounds
  // are lifted, so both runs project every edge (S3 D7). `capMs` about ten times the large run.
  it('grows linearly with the models and relations', { timeout: 30_000 }, () => {
    const entry = expectLinearTime(
      synthetic,
      (input) => projectSnapshot({ project: { id: PROJECT, lastSeq: 1 }, input }, UNBOUNDED),
      { n: 250, growth: 16, capMs: 1_500, what: 'projectSnapshot' },
    );
    expect(entry.graph?.nodes).toHaveLength(8_000);
    expect(entry.graph?.edges).toHaveLength(8_000);
    expect(entry.overview?.tooLarge).toBeUndefined();
    expect(entry.overview?.edges).toHaveLength(8_000);
  });

  // At the read bounds, where no entry fits the memo and every request projects (S3 D16): idle
  // about 0.5 s of CPU, the budget ten times that (decision 37).
  it('stays within 5 s of CPU at the read bounds', { timeout: 120_000 }, () => {
    const perModel = relations.MAX_NETWORK_RELATIONS / relations.MAX_NETWORK_MODELS;
    const input = synthetic(relations.MAX_NETWORK_MODELS, perModel);
    expect([input.models.length, input.relations.length]).toEqual([
      relations.MAX_NETWORK_MODELS,
      relations.MAX_NETWORK_RELATIONS,
    ]);
    const entry = within(
      5_000,
      () => projectSnapshot({ project: { id: PROJECT, lastSeq: 1 }, input }),
      'projectSnapshot at the read bounds',
    );
    expect(entry.readTooLarge).toBeNull();
    expect(entry.overview?.tooLarge).toEqual({
      models: relations.MAX_NETWORK_MODELS,
      relations: relations.MAX_NETWORK_RELATIONS,
      processes: 2 * relations.MAX_NETWORK_MODELS,
      edges: relations.MAX_NETWORK_RELATIONS,
    });
    expect(new NetworkMemo().set(entry)).toBeNull();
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
