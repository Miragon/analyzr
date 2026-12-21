// The network projection (M5 §2): one node per process of a live model's
// head, one edge per directed (type, from, to) of the relations and the
// in-model message flows, with counts, keys, members, open ends and the
// walkable graph. Pure; deterministic for any input order (decision 38).
import type { Fact, ProjectFacts, Ref, RelationStatus } from '@analyzr/contracts';

import { inEndpointScope } from '../endpoints.ts';
import { compareStrings } from '../order.ts';
import {
  NETWORK_BOUNDS,
  NETWORK_LAYOUT_VERSION,
  type GraphEdge,
  type GraphNode,
  type GraphOpenEnd,
  type NetworkBounds,
  type NetworkEdge,
  type NetworkEdgeType,
  type NetworkFinding,
  type NetworkGraph,
  type NetworkInput,
  type NetworkMember,
  type NetworkModel,
  type NetworkNode,
  type NetworkOpenEndKind,
  type NetworkReadTooLarge,
  type NetworkRelation,
  type NetworkSize,
  type NetworkStatus,
  type NetworkTopology,
  type ProcessNetworkBody,
  type TopologyElement,
  type TopologyFact,
  type TopologyPool,
} from './types.ts';

const LIVE: ReadonlySet<RelationStatus> = new Set(['accepted', 'proposed', 'held']);

// ---------------------------------------------------------------- topology rows

/**
 * Whether a fact is a start event in endpoint scope: `elementType` `bpmn:StartEvent` and
 * {@link inEndpointScope} (directly in a process, or the typed start of an event subprocess).
 * The kind does not say it: `msg_catch` also covers boundary and intermediate events and receive
 * tasks. `headTopology` computes it in SQL from `elementType`, `scope` and `event_def`, as
 * {@link inEndpointScope} reads them.
 */
export function isNetworkStart(fact: Fact): boolean {
  return fact.attrs.elementType === 'bpmn:StartEvent' && inEndpointScope(fact);
}

/**
 * The matching name of a fact as an edge key: a call's static `calledElement`, the name of a
 * real message or signal ref; `null` for an expression, a key that is only the label, and any
 * other kind (as `endpoints.ts` names endpoints, without the process id of a call's target).
 */
export function topologyKey(fact: Fact): string | null {
  if (fact.attrs.dynamic === true) return null;
  switch (fact.kind) {
    case 'call':
      return fact.keyRaw.trim() === '' ? null : fact.keyRaw;
    case 'msg_throw':
    case 'msg_catch':
      return fact.attrs.messageName ?? null;
    case 'sig_throw':
    case 'sig_catch':
      return fact.attrs.signalName ?? null;
    default:
      return null;
  }
}

/** The topology row of a head fact, as `headTopology` reads it (M5 §2.3). */
export function topologyFact(fact: Fact): TopologyFact {
  return {
    modelKey: fact.modelKey,
    elementId: fact.elementId,
    processId: fact.processId,
    kind: fact.kind,
    label: fact.label,
    isStart: isNetworkStart(fact),
    key: topologyKey(fact),
  };
}

/**
 * The element ids a head fact places in its process without being their fact, as the open
 * questions' `processOfRef` reads them: the embedded subprocess of a fact inside it, a lane's flow
 * nodes, a boundary event's host, and the activities that read or write a data store.
 */
function placedIds(fact: Fact): string[] {
  const { subprocessId, flowNodeRefs, attachedTo, readBy, writtenBy } = fact.attrs;
  return [
    ...(subprocessId === undefined ? [] : [subprocessId]),
    ...(flowNodeRefs ?? []),
    ...(attachedTo === undefined ? [] : [attachedTo]),
    ...(readBy ?? []),
    ...(writtenBy ?? []),
  ];
}

/**
 * What `headTopology` reads, from a project's whole head facts (the eval and the tests; the
 * server reads only these rows):
 * - the facts at an end of a non-obsolete relation or of a message flow, or at a ref of a
 *   finding but `claim-bound`, of any kind. Findings come one per unmatched throw or catch, and a
 *   `name-fan-out` names every end of its name, so these rows grow with the findings' refs as the
 *   read of the findings does (M5 §9 D2);
 * - the pool of every process;
 * - the message flows' ends without a fact of their own that a head fact places in a process
 *   (an embedded subprocess; M5 §9 D17);
 * - every message flow.
 */
export function networkTopology(
  projectFacts: ProjectFacts,
  relations: readonly Pick<NetworkRelation, 'fromRef' | 'toRef' | 'status'>[],
  findings: readonly NetworkFinding[],
): NetworkTopology {
  const wanted = new Set<string>();
  for (const r of relations) {
    if (r.status === 'obsolete') continue;
    wanted.add(r.fromRef);
    wanted.add(r.toRef);
  }
  for (const f of findings) {
    if (f.kind === 'claim-bound') continue;
    for (const ref of f.refs) wanted.add(ref);
  }
  const messageFlows = projectFacts.models.flatMap((m) => m.messageFlows);
  const flowEnds = new Set<string>();
  for (const flow of messageFlows) {
    wanted.add(flow.from);
    wanted.add(flow.to);
    flowEnds.add(flow.from);
    flowEnds.add(flow.to);
  }
  const facts: TopologyFact[] = [];
  const pools: TopologyPool[] = [];
  const elements: TopologyElement[] = [];
  for (const model of projectFacts.models) {
    const factRefs = new Set<string>(model.facts.map((f) => f.ref));
    const placed = new Set<string>();
    for (const fact of model.facts) {
      const participantId = fact.attrs.participantId;
      if (fact.kind === 'process' && typeof participantId === 'string') {
        pools.push({ modelKey: fact.modelKey, processId: fact.elementId, participantId });
      }
      if (wanted.has(fact.ref)) facts.push(topologyFact(fact));
      if (fact.kind === 'process' || fact.processId === null) continue;
      for (const elementId of placedIds(fact)) {
        const ref = `${fact.modelKey}#${elementId}`;
        const row = `${ref} ${fact.processId}`;
        if (!flowEnds.has(ref) || factRefs.has(ref) || placed.has(row)) continue;
        placed.add(row);
        elements.push({ modelKey: fact.modelKey, elementId, processId: fact.processId });
      }
    }
  }
  return { facts, pools, elements, messageFlows };
}

// ---------------------------------------------------------------- read bounds

/**
 * The answer past a read bound (M5 §2.7): more models or non-obsolete relations than
 * {@link NetworkBounds} allow. The use case reads one row past each bound and counts the totals
 * when it gets it; `null` within the bounds.
 */
export function networkReadTooLarge(
  totals: { models: number; relations: number },
  bounds: Pick<NetworkBounds, 'models' | 'relations'> = NETWORK_BOUNDS,
): NetworkReadTooLarge | null {
  return totals.models > bounds.models || totals.relations > bounds.relations
    ? { tooLarge: { models: totals.models, relations: totals.relations } }
    : null;
}

// ---------------------------------------------------------------- resolution

const OUTSIDE = 'outside';
const MISSING = 'missing';
/** Where a ref lies: a node index, a head fact outside every process, or nowhere. */
type End = number | typeof OUTSIDE | typeof MISSING;

interface EndFact {
  processId: string | null;
  label: string;
  isStart: boolean;
  keys: string[];
}

interface NodeDraft {
  ref: Ref;
  processId: string;
  name: string;
  poolName: string | null;
  model: NetworkModel;
}

interface MemberDraft {
  relation: NetworkRelation;
  status: NetworkStatus;
  startTo: boolean;
}

interface EdgeDraft {
  type: NetworkEdgeType;
  from: number;
  to: number;
  key: string;
  members: MemberDraft[];
  flows: number;
  flowStartTo: boolean;
  keys: Set<string>;
}

interface Resolved {
  nodes: NodeDraft[];
  nodeIndex: Map<string, number>;
  facts: Map<string, EndFact>;
  /** In `(type, from, to)` order, members in natural key order. */
  edges: EdgeDraft[];
  openEnds: GraphOpenEnd[];
  findingCounts: Map<number, Map<NetworkOpenEndKind, number>>;
  size: NetworkSize;
  models: number;
  relations: number;
}

function nonEmpty(value: string | null | undefined): string | null {
  return value === null || value === undefined || value.trim() === '' ? null : value;
}

function modelKeyOf(ref: string): string {
  return ref.slice(0, ref.indexOf('#'));
}

function nodesOf(models: readonly NetworkModel[]): NodeDraft[] {
  const nodes: NodeDraft[] = [];
  const seen = new Set<string>();
  const sorted = [...models].sort((a, b) => compareStrings(a.key, b.key));
  for (const model of sorted) {
    const several = model.processes.length > 1;
    const processes = [...model.processes].sort((a, b) => compareStrings(a.ref, b.ref));
    for (const p of processes) {
      if (seen.has(p.ref)) continue;
      seen.add(p.ref);
      nodes.push({
        ref: p.ref,
        processId: p.processId,
        name: nonEmpty(p.name) ?? nonEmpty(p.participantName) ?? nonEmpty(model.name) ?? model.key,
        poolName: several ? nonEmpty(p.participantName) : null,
        model,
      });
    }
  }
  return nodes.sort((a, b) => compareStrings(a.ref, b.ref));
}

function factsOf(rows: readonly TopologyFact[]): Map<string, EndFact> {
  const sorted = [...rows].sort(
    (a, b) =>
      compareStrings(a.modelKey, b.modelKey) ||
      compareStrings(a.elementId, b.elementId) ||
      compareStrings(a.kind, b.kind),
  );
  const facts = new Map<string, EndFact>();
  for (const row of sorted) {
    const ref = `${row.modelKey}#${row.elementId}`;
    let fact = facts.get(ref);
    if (fact === undefined) {
      fact = { processId: row.processId, label: row.label, isStart: false, keys: [] };
      facts.set(ref, fact);
    }
    if (fact.processId === null) fact.processId = row.processId;
    if (fact.label === '') fact.label = row.label;
    fact.isStart ||= row.isStart;
    if (row.key !== null) fact.keys.push(row.key);
  }
  return facts;
}

function resolve(input: NetworkInput): Resolved {
  const nodes = nodesOf(input.models);
  const nodeIndex = new Map<string, number>(nodes.map((n, i) => [n.ref, i]));
  const facts = factsOf(input.topology.facts);
  const pools = new Map<string, number>();
  const sortedPools = [...input.topology.pools].sort(
    (a, b) =>
      compareStrings(a.modelKey, b.modelKey) ||
      compareStrings(a.participantId, b.participantId) ||
      compareStrings(a.processId, b.processId),
  );
  for (const pool of sortedPools) {
    const node = nodeIndex.get(`${pool.modelKey}#${pool.processId}`);
    const ref = `${pool.modelKey}#${pool.participantId}`;
    if (node !== undefined && !pools.has(ref)) pools.set(ref, node);
  }
  const elements = new Map<string, number>();
  const sortedElements = [...input.topology.elements].sort(
    (a, b) =>
      compareStrings(a.modelKey, b.modelKey) ||
      compareStrings(a.elementId, b.elementId) ||
      compareStrings(a.processId, b.processId),
  );
  for (const element of sortedElements) {
    const node = nodeIndex.get(`${element.modelKey}#${element.processId}`);
    const ref = `${element.modelKey}#${element.elementId}`;
    if (node !== undefined && !elements.has(ref)) elements.set(ref, node);
  }
  // M5 §2.3's order: a process ref, the process of its head fact, a participant's pool.
  const endOf = (ref: string): End => {
    const node = nodeIndex.get(ref);
    if (node !== undefined) return node;
    const fact = facts.get(ref);
    if (fact !== undefined) {
      if (fact.processId === null) return OUTSIDE;
      return nodeIndex.get(`${modelKeyOf(ref)}#${fact.processId}`) ?? OUTSIDE;
    }
    return pools.get(ref) ?? MISSING;
  };
  // A message flow's end may also lie on a flow node without a fact, an embedded subprocess (D17).
  const flowEndOf = (ref: string): End => {
    const end = endOf(ref);
    return end === MISSING ? (elements.get(ref) ?? MISSING) : end;
  };

  const drafts = new Map<string, EdgeDraft>();
  const edgeOf = (type: NetworkEdgeType, from: number, to: number): EdgeDraft => {
    const key = `${type}|${nodes[from]!.ref}|${nodes[to]!.ref}`;
    let edge = drafts.get(key);
    if (edge === undefined) {
      edge = {
        type,
        from,
        to,
        key,
        members: [],
        flows: 0,
        flowStartTo: false,
        keys: new Set(),
      };
      drafts.set(key, edge);
    }
    return edge;
  };
  const addKeys = (edge: EdgeDraft, ref: string) => {
    for (const key of facts.get(ref)?.keys ?? []) edge.keys.add(key);
  };

  let relations = 0;
  let unresolvedRelations = 0;
  let endsOutsideProcess = 0;
  let selfLoops = 0;
  const openEnds: GraphOpenEnd[] = [];
  for (const relation of input.relations) {
    const status = relation.status;
    if (status === 'obsolete') continue;
    relations++;
    const from = endOf(relation.fromRef);
    const to = endOf(relation.toRef);
    if (from === OUTSIDE || to === OUTSIDE) {
      endsOutsideProcess++;
      continue;
    }
    if (from === MISSING && to === MISSING) {
      unresolvedRelations++;
      continue;
    }
    if (from === MISSING || to === MISSING) {
      const atProcess = from === MISSING ? to : from;
      if (LIVE.has(status) && typeof atProcess === 'number') {
        openEnds.push({
          relationId: relation.id,
          type: relation.type,
          status,
          endpointState: relation.endpointState,
          atProcess,
          side: from === MISSING ? 'to' : 'from',
        });
      }
      continue;
    }
    if (from === to) {
      selfLoops++;
      continue;
    }
    const edge = edgeOf(relation.type, from, to);
    edge.members.push({
      relation,
      status,
      startTo: facts.get(relation.toRef)?.isStart === true,
    });
    addKeys(edge, relation.fromRef);
    addKeys(edge, relation.toRef);
  }

  let flows = 0;
  for (const flow of input.topology.messageFlows) {
    const from = flowEndOf(flow.from);
    const to = flowEndOf(flow.to);
    if (typeof from !== 'number' || typeof to !== 'number' || from === to) continue;
    flows++;
    const edge = edgeOf('flow', from, to);
    edge.flows++;
    edge.flowStartTo ||= facts.get(flow.to)?.isStart === true;
    if (flow.messageName !== null) edge.keys.add(flow.messageName);
    addKeys(edge, flow.from);
    addKeys(edge, flow.to);
  }

  const edges = [...drafts.values()].sort(
    (a, b) => compareStrings(a.type, b.type) || a.from - b.from || a.to - b.to,
  );
  for (const edge of edges) {
    edge.members.sort(
      (a, b) =>
        compareStrings(a.relation.fromRef, b.relation.fromRef) ||
        compareStrings(a.relation.toRef, b.relation.toRef) ||
        compareStrings(a.relation.id, b.relation.id),
    );
  }
  openEnds.sort((a, b) => a.atProcess - b.atProcess || compareStrings(a.relationId, b.relationId));

  const findingCounts = new Map<number, Map<NetworkOpenEndKind, number>>();
  const count = (node: number, kind: NetworkOpenEndKind) => {
    let byKind = findingCounts.get(node);
    if (byKind === undefined) {
      byKind = new Map();
      findingCounts.set(node, byKind);
    }
    byKind.set(kind, (byKind.get(kind) ?? 0) + 1);
  };
  for (const finding of input.findings) {
    const kind = finding.kind;
    if (kind === 'claim-bound') continue;
    const processes = new Set<number>();
    for (const ref of finding.refs) {
      const end = endOf(ref);
      if (typeof end === 'number') processes.add(end);
    }
    for (const node of processes) count(node, kind);
  }
  for (const end of openEnds) count(end.atProcess, 'endpoint-missing');
  for (const edge of edges) {
    for (const m of edge.members) {
      if (m.status !== 'accepted' || m.relation.endpointState === 'ok') continue;
      const kind = m.relation.endpointState === 'changed' ? 'endpoint-changed' : 'endpoint-missing';
      count(edge.from, kind);
      count(edge.to, kind);
    }
  }

  return {
    nodes,
    nodeIndex,
    facts,
    edges,
    openEnds,
    findingCounts,
    size: {
      processes: nodes.length,
      edges: edges.length,
      relations,
      flows,
      modelsWithoutProcess: input.models.filter((m) => m.processes.length === 0).length,
      unresolvedRelations,
      endsOutsideProcess,
      selfLoops,
    },
    models: input.models.length,
    relations,
  };
}

function nonObsolete(relations: readonly NetworkRelation[]): number {
  let n = 0;
  for (const r of relations) if (r.status !== 'obsolete') n++;
  return n;
}

function liveMembers(edge: EdgeDraft): number {
  let n = 0;
  for (const m of edge.members) if (LIVE.has(m.status)) n++;
  return n;
}

function holds(edge: EdgeDraft): boolean {
  return (
    edge.flows > 0 ||
    edge.members.some((m) => m.status === 'accepted' && m.relation.endpointState === 'ok')
  );
}

function isLive(edge: EdgeDraft): boolean {
  return edge.flows > 0 || liveMembers(edge) > 0;
}

// ---------------------------------------------------------------- the answer

/** Options of {@link projectNetwork}. */
export interface ProjectNetworkOptions {
  /**
   * `?focus=`: the process, its direct neighbours and the edges between them (M5 §2.6), live or
   * not, so a neighbour joined only by rejected relations is listed too (§9 D13).
   */
  readonly focus?: Ref;
  readonly bounds?: Partial<NetworkBounds>;
}

/** The bounds with the given ones in place: a bound given as `undefined` keeps its default. */
function boundsOf(given: Partial<NetworkBounds> | undefined): NetworkBounds {
  const pick = (key: keyof NetworkBounds) => given?.[key] ?? NETWORK_BOUNDS[key];
  return {
    models: pick('models'),
    relations: pick('relations'),
    processes: pick('processes'),
    edges: pick('edges'),
    members: pick('members'),
    edgeRelations: pick('edgeRelations'),
    edgeKeys: pick('edgeKeys'),
  };
}

/**
 * The network of one snapshot (M5 §2.6): every node in ref order, every edge in `(type, from,
 * to)` order with its counts, keys and members, the sizes; with `focus` the process, its direct
 * neighbours and its edges. Past a read bound only {@link NetworkReadTooLarge}; past an overview
 * bound (the nodes or edges of the answer) `tooLarge` with the totals, the first nodes and no
 * edge. `null` when `focus` names no node of the network (the route's 404).
 */
export function projectNetwork(
  input: NetworkInput,
  options: ProjectNetworkOptions = {},
): ProcessNetworkBody | NetworkReadTooLarge | null {
  const bounds = boundsOf(options.bounds);
  const readTooLarge = networkReadTooLarge(
    { models: input.models.length, relations: nonObsolete(input.relations) },
    bounds,
  );
  if (readTooLarge !== null) return readTooLarge;
  return bodyOf(resolve(input), bounds, options.focus);
}

/**
 * The overview and the graph of one snapshot from one resolution, for the use case's projection
 * after its snapshot (M5 §2.7 step 3): what {@link projectNetwork} without `focus` and
 * {@link networkGraph} answer, for the cost of one. Past a read bound only
 * {@link NetworkReadTooLarge}.
 */
export function networkOverview(
  input: NetworkInput,
  bounds?: Partial<NetworkBounds>,
): { readonly overview: ProcessNetworkBody; readonly graph: NetworkGraph } | NetworkReadTooLarge {
  const all = boundsOf(bounds);
  const readTooLarge = networkReadTooLarge(
    { models: input.models.length, relations: nonObsolete(input.relations) },
    all,
  );
  if (readTooLarge !== null) return readTooLarge;
  const resolved = resolve(input);
  // Without a focus there is always an answer.
  const overview = bodyOf(resolved, all, undefined)!;
  return { overview, graph: graphOf(resolved) };
}

/** {@link projectNetwork} of a resolution: `null` when `focusRef` names no node. */
function bodyOf(
  resolved: Resolved,
  bounds: NetworkBounds,
  focusRef: Ref | undefined,
): ProcessNetworkBody | null {
  const { nodes, edges, facts } = resolved;

  // Over the edges only, the lines of the drawing (D16): a self loop, a relation with a gone end
  // or with an end outside every process draws none.
  const degree = nodes.map(() => ({ in: 0, out: 0, connected: false }));
  for (const edge of edges) {
    const n = liveMembers(edge) + edge.flows;
    degree[edge.from]!.out += n;
    degree[edge.to]!.in += n;
    if (n > 0) {
      degree[edge.from]!.connected = true;
      degree[edge.to]!.connected = true;
    }
  }

  let shownNodes: number[];
  let shownEdges: EdgeDraft[];
  let focus: { process: Ref } | undefined;
  if (focusRef === undefined) {
    shownNodes = nodes.map((_, i) => i);
    shownEdges = edges;
  } else {
    const at = resolved.nodeIndex.get(focusRef);
    if (at === undefined) return null;
    shownEdges = edges.filter((e) => e.from === at || e.to === at);
    const set = new Set<number>([at]);
    for (const e of shownEdges) {
      set.add(e.from);
      set.add(e.to);
    }
    shownNodes = [...set].sort((a, b) => a - b);
    focus = { process: focusRef };
  }

  const nodeOut = (i: number): NetworkNode => {
    const node = nodes[i]!;
    const byKind: Partial<Record<NetworkOpenEndKind, number>> = {};
    let total = 0;
    const counts = resolved.findingCounts.get(i);
    if (counts !== undefined) {
      for (const kind of [...counts.keys()].sort(compareStrings)) {
        const n = counts.get(kind)!;
        byKind[kind] = n;
        total += n;
      }
    }
    const d = degree[i]!;
    return {
      ref: node.ref,
      processId: node.processId,
      name: node.name,
      poolName: node.poolName,
      model: {
        id: node.model.id,
        key: node.model.key,
        name: node.model.name,
        stage: node.model.stage,
      },
      openEnds: { total, byKind },
      degree: { in: d.in, out: d.out },
      connected: d.connected,
    };
  };

  if (shownNodes.length > bounds.processes || shownEdges.length > bounds.edges) {
    return {
      nodes: shownNodes.slice(0, bounds.processes).map(nodeOut),
      edges: [],
      size: resolved.size,
      tooLarge: {
        models: resolved.models,
        relations: resolved.relations,
        processes: shownNodes.length,
        edges: shownEdges.length,
      },
      ...(focus === undefined ? {} : { focus }),
    };
  }

  const labelOf = (ref: string): string | null => {
    const label = nonEmpty(facts.get(ref)?.label);
    if (label !== null) return label;
    const node = resolved.nodeIndex.get(ref);
    return node === undefined ? null : nodes[node]!.name;
  };
  let listed = 0;
  let membersLeft = true;
  const edgeOut = (edge: EdgeDraft): NetworkEdge => {
    const counts = { accepted: 0, proposed: 0, held: 0, rejected: 0, modelled: edge.flows };
    const endpointIssues = { changed: 0, missing: 0 };
    for (const m of edge.members) {
      counts[m.status]++;
      if (m.relation.endpointState !== 'ok') endpointIssues[m.relation.endpointState]++;
    }
    const keys = [...edge.keys].sort(compareStrings);
    const total = edge.members.length;
    let take = Math.min(total, bounds.edgeRelations);
    if (membersLeft && listed + take > bounds.members) membersLeft = false;
    if (!membersLeft) take = 0;
    listed += take;
    const relations: NetworkMember[] = edge.members.slice(0, take).map((m) => ({
      id: m.relation.id,
      status: m.status,
      endpointState: m.relation.endpointState,
      tier: m.relation.tier,
      confidence: m.relation.confidence,
      fromLabel: labelOf(m.relation.fromRef),
      toLabel: labelOf(m.relation.toRef),
    }));
    return {
      key: edge.key,
      type: edge.type,
      from: nodes[edge.from]!.ref,
      to: nodes[edge.to]!.ref,
      live: isLive(edge),
      counts,
      endpointIssues,
      keys: keys.slice(0, bounds.edgeKeys),
      keyCount: keys.length,
      relations,
      ...(take < total ? { relationCount: total } : {}),
    };
  };

  return {
    nodes: shownNodes.map(nodeOut),
    edges: shownEdges.map(edgeOut),
    size: resolved.size,
    ...(focus === undefined ? {} : { focus }),
  };
}

// ---------------------------------------------------------------- the graph

/**
 * The label-free graph of every edge (live or not) with the open ends and the message and flow
 * legs of the reply rule (M5 §3.2): what `?focus=`, impact and paths walk, and the layout input.
 * Past a read bound only {@link NetworkReadTooLarge}.
 */
export function networkGraph(
  input: NetworkInput,
  bounds: Pick<NetworkBounds, 'models' | 'relations'> = NETWORK_BOUNDS,
): NetworkGraph | NetworkReadTooLarge {
  const readTooLarge = networkReadTooLarge(
    { models: input.models.length, relations: nonObsolete(input.relations) },
    bounds,
  );
  if (readTooLarge !== null) return readTooLarge;
  return graphOf(resolve(input));
}

/** {@link networkGraph} of a resolution. */
function graphOf(resolved: Resolved): NetworkGraph {
  const nodes: GraphNode[] = resolved.nodes.map((n) => ({ ref: n.ref, name: n.name }));
  const size = nodes.length;
  const legs = new Map<number, number>();
  const edges: GraphEdge[] = resolved.edges.map((edge) => {
    const live = edge.members.filter((m) => LIVE.has(m.status));
    if ((edge.type === 'message' || edge.type === 'flow') && isLive(edge)) {
      const pair = edge.from * size + edge.to;
      const start = edge.flowStartTo || live.some((m) => m.startTo);
      legs.set(pair, (legs.get(pair) ?? 0) | 1 | (start ? 2 : 0));
    }
    return {
      key: edge.key,
      type: edge.type,
      from: edge.from,
      to: edge.to,
      holdingIds: edge.members
        .filter((m) => m.status === 'accepted' && m.relation.endpointState === 'ok')
        .map((m) => m.relation.id),
      liveIds: live.map((m) => m.relation.id),
      liveStatuses: live.map((m) => m.status),
      rejectedIds: edge.members.filter((m) => m.status === 'rejected').map((m) => m.relation.id),
      flows: edge.flows,
      holds: holds(edge),
      live: isLive(edge),
    };
  });
  return { nodes, nodeIndex: resolved.nodeIndex, edges, openEnds: resolved.openEnds, legs };
}

/**
 * The canonical layout input that `graphKey` hashes (M5 §2.8): {@link NETWORK_LAYOUT_VERSION},
 * the live node refs in ref order and the live edge keys in `(type, from, to)` order. Only a
 * change of the live nodes or edges changes it: a process added or removed, a relation on a new
 * edge, the last live relation of an edge rejected; not a decision that keeps an edge live, a
 * second relation on an edge, labels, findings or placements.
 */
export function networkLayoutInput(graph: NetworkGraph): string {
  return JSON.stringify({
    version: NETWORK_LAYOUT_VERSION,
    nodes: graph.nodes.map((n) => n.ref),
    edges: graph.edges.filter((e) => e.live).map((e) => e.key),
  });
}
