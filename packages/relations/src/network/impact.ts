// Impact (M5 §3.2): „Was betrifft eine Änderung?“ and „Wovon hängt der
// Prozess ab?“ over the network graph, per relation type, with the reply
// rule and two certainties. Pure; the walk state and adjacency are shared
// with the path search (paths.ts).
import { compareStrings } from '../order.ts';
import {
  ANSWER_RESERVE,
  DEFAULT_IMPACT_DEPTH,
  MAX_IMPACT_DEPTH,
  MAX_VIA_RELATIONS,
  WALK_LIMITS,
  type GraphEdge,
  type ImpactCertainty,
  type ImpactEntry,
  type ImpactOpenEnd,
  type ImpactQuery,
  type NetworkGraph,
  type NetworkImpact,
  type WalkLimits,
} from './types.ts';

// ---------------------------------------------------------------- adjacency

/**
 * Which way a walk follows an edge: `impact` along „a change in u can affect v“ (a call from
 * the callee to the caller, every other type along its arrow), `impact-reverse` against it,
 * `arrow` along the relation's arrow (paths), `arrow-reverse` against it.
 */
export type Orientation = 'impact' | 'impact-reverse' | 'arrow' | 'arrow-reverse';

/** Which edges a walk may take: `holds` the „gilt“ edges, `live` every live edge, `all` rejected ones too. */
export type WalkMode = 'holds' | 'live' | 'all';

/** Compressed adjacency: node `i`'s steps are `edges[k]`, `next[k]` for `offsets[i] ≤ k < offsets[i + 1]`. */
export interface Adjacency {
  readonly offsets: Int32Array;
  readonly edges: Int32Array;
  readonly next: Int32Array;
}

const adjacencies = new WeakMap<NetworkGraph, Map<string, Adjacency>>();

function takes(edge: GraphEdge, mode: WalkMode): boolean {
  return mode === 'all' || (mode === 'live' ? edge.live : edge.holds);
}

/** The ends of an edge in the walk's direction. */
function stepOf(edge: GraphEdge, orientation: Orientation): [number, number] {
  const against = edge.type === 'call';
  switch (orientation) {
    case 'arrow':
      return [edge.from, edge.to];
    case 'arrow-reverse':
      return [edge.to, edge.from];
    case 'impact':
      return against ? [edge.to, edge.from] : [edge.from, edge.to];
    case 'impact-reverse':
      return against ? [edge.from, edge.to] : [edge.to, edge.from];
  }
}

/**
 * The adjacency of a graph for one orientation and mode, built once per graph (kept beside it
 * while the graph lives). Each node's steps are in edge order, so every walk is deterministic.
 */
export function adjacency(
  graph: NetworkGraph,
  orientation: Orientation,
  mode: WalkMode,
): Adjacency {
  let byKind = adjacencies.get(graph);
  if (byKind === undefined) {
    byKind = new Map();
    adjacencies.set(graph, byKind);
  }
  const id = `${orientation} ${mode}`;
  const cached = byKind.get(id);
  if (cached !== undefined) return cached;
  const size = graph.nodes.length;
  const offsets = new Int32Array(size + 1);
  for (const edge of graph.edges) {
    if (!takes(edge, mode)) continue;
    offsets[stepOf(edge, orientation)[0] + 1]!++;
  }
  for (let i = 0; i < size; i++) offsets[i + 1]! += offsets[i]!;
  const fill = offsets.slice(0, size);
  const edges = new Int32Array(offsets[size]!);
  const next = new Int32Array(offsets[size]!);
  graph.edges.forEach((edge, e) => {
    if (!takes(edge, mode)) return;
    const [u, v] = stepOf(edge, orientation);
    const k = fill[u]!++;
    edges[k] = e;
    next[k] = v;
  });
  const built = { offsets, edges, next };
  byKind.set(id, built);
  return built;
}

// ---------------------------------------------------------------- the reply rule

/** A message or flow edge: a leg of a round trip. */
export function isLeg(edge: GraphEdge): boolean {
  return edge.type === 'message' || edge.type === 'flow';
}

/**
 * Whether `z` asks `s` (M5 §3.2): they have live message or flow legs both ways, and `z`'s leg
 * into `s` ends at a start event of `s` while `s`'s leg into `z` does not end at one of `z`;
 * where the models do not say (both legs or neither end at a start event), each asks the other.
 */
export function asks(graph: NetworkGraph, z: number, s: number): boolean {
  const size = graph.nodes.length;
  const into = graph.legs.get(z * size + s) ?? 0;
  const back = graph.legs.get(s * size + z) ?? 0;
  if ((into & 1) === 0 || (back & 1) === 0) return false;
  return (into & 2) !== 0 || (back & 2) === 0;
}

/** The expansions a request has left; one budget is shared by every walk of the request. */
export interface Budget {
  left: number;
}

export interface WalkResult {
  /** Per node: its smallest distance, `-1` when not reached; the start has 0. */
  readonly distance: Int32Array;
  /** Per node: the edge and predecessor of its smallest `(type, from)` hop at its distance. */
  readonly viaEdge: Int32Array;
  readonly viaFrom: Int32Array;
  /** Withheld hops `from * size + to`. */
  readonly withheld: ReadonlySet<number>;
  /** The budget ran out before the walk ended. */
  readonly exhausted: boolean;
}

/**
 * Breadth-first over the walk states of the reply rule (M5 §3.2), up to `depth` hops. The
 * concept's state is `(process, partner)`: entering z over a leg from s gives `(z, s)` when s
 * asks z, else `(z, none)`; from `(S, P)` a message or flow hop back to P is a return and opens
 * no state, one to another process that asks S is withheld, every other hop is followed.
 *
 * Every partner state of S makes the same hops: P asks S, so the return to P is a hop to an asker
 * of S as well. The walk therefore keeps `(process, asked)`, `asked` when it entered over a leg
 * from a process that asks it: the same processes, distances and predecessors, at most two states
 * per process, so a shared service with k askers costs its edges twice, not k times.
 *
 * A withheld hop counts (M5 §9 D10) when it would have reached a process the walk did not reach,
 * or reached later: a hop from the asked state of S, first expanded at depth d, to an asker z
 * that has no distance or one above d + 1. The partner states count the same: a partner of S was
 * reached before S, so its return never counts, and S's first partner state lies at depth d.
 *
 * Every step examined costs one expansion; `stopAt` ends the walk once that node is reached.
 */
export function walkStates(
  graph: NetworkGraph,
  adj: Adjacency,
  start: number,
  depth: number,
  budget: Budget,
  stopAt = -1,
): WalkResult {
  const size = graph.nodes.length;
  const distance = new Int32Array(size).fill(-1);
  const viaEdge = new Int32Array(size).fill(-1);
  const viaFrom = new Int32Array(size).fill(-1);
  /** The hops withheld, as `from, depth of from, to` triples. */
  const held: number[] = [];
  const seen = new Uint8Array(2 * size);
  distance[start] = 0;
  seen[2 * start] = 1;
  let frontier = [start, 0];
  let exhausted = false;
  walk: for (let d = 0; d < depth && frontier.length > 0; d++) {
    const nextFrontier: number[] = [];
    for (let i = 0; i < frontier.length; i += 2) {
      const s = frontier[i]!;
      const asked = frontier[i + 1] === 1;
      for (let k = adj.offsets[s]!; k < adj.offsets[s + 1]!; k++) {
        if (budget.left <= 0) {
          exhausted = true;
          break walk;
        }
        budget.left--;
        const e = adj.edges[k]!;
        const z = adj.next[k]!;
        const edge = graph.edges[e]!;
        const leg = isLeg(edge);
        if (asked && leg && asks(graph, z, s)) {
          held.push(s, d, z);
          continue;
        }
        if (distance[z] === -1) {
          distance[z] = d + 1;
          viaEdge[z] = e;
          viaFrom[z] = s;
        } else if (distance[z] === d + 1) {
          const best = graph.edges[viaEdge[z]!]!;
          const order =
            compareStrings(edge.type, best.type) ||
            compareStrings(graph.nodes[s]!.ref, graph.nodes[viaFrom[z]!]!.ref);
          if (order < 0) {
            viaEdge[z] = e;
            viaFrom[z] = s;
          }
        }
        if (z === stopAt) break walk;
        const entersAsked = leg && asks(graph, s, z);
        const key = 2 * z + (entersAsked ? 1 : 0);
        if (seen[key] === 1) continue;
        seen[key] = 1;
        nextFrontier.push(z, entersAsked ? 1 : 0);
      }
    }
    frontier = nextFrontier;
  }
  const withheld = new Set<number>();
  for (let i = 0; i < held.length; i += 3) {
    const z = held[i + 2]!;
    if (distance[z] === -1 || distance[z]! > held[i + 1]! + 1) withheld.add(held[i]! * size + z);
  }
  return { distance, viaEdge, viaFrom, withheld, exhausted };
}

// ---------------------------------------------------------------- impact

function ordered(a: ImpactEntry, b: ImpactEntry): number {
  return (
    a.distance - b.distance ||
    (a.certainty === b.certainty ? 0 : a.certainty === 'holds' ? -1 : 1) ||
    compareStrings(a.ref, b.ref)
  );
}

/**
 * The processes a change of `query.process` affects (`dependents`, along the impact edges: a
 * call from the callee to its callers, every other type along its arrow) or that it depends on
 * (`dependencies`, against them), up to `depth`, with the reply rule (M5 §3.2). Two walks: over
 * „gilt“ edges (accepted relations with endpoint state `ok`, and flows), then over every live
 * edge; a process carries `holds` with its distance in the first, else `open` with its distance
 * in the second (`include=accepted`: the first only). Message and flow legs of round trips count
 * from every live relation in both walks. One budget of {@link WalkLimits.expansions} serves
 * both walks; past it, or where `reached` stops at {@link WalkLimits.answerChars}, the answer is
 * `truncated`. The open ends are the relations with a gone end at the start or at a process
 * reached below the depth, where the walk would go on towards the gone end (§9 D9). `null` when
 * the process is not a node of the graph.
 * @throws {RangeError} for a depth outside 1 to {@link MAX_IMPACT_DEPTH}
 */
export function impactOf(
  graph: NetworkGraph,
  query: ImpactQuery,
  limits: WalkLimits = WALK_LIMITS,
): NetworkImpact | null {
  const start = graph.nodeIndex.get(query.process);
  if (start === undefined) return null;
  const direction = query.direction ?? 'dependents';
  const depth = query.depth ?? DEFAULT_IMPACT_DEPTH;
  const include = query.include ?? 'open';
  if (!Number.isInteger(depth) || depth < 1 || depth > MAX_IMPACT_DEPTH) {
    throw new RangeError(`depth must be 1 to ${MAX_IMPACT_DEPTH}, not ${depth}`);
  }
  const orientation = direction === 'dependents' ? 'impact' : 'impact-reverse';
  const budget: Budget = { left: limits.expansions };
  const holding = walkStates(graph, adjacency(graph, orientation, 'holds'), start, depth, budget);
  const open =
    include === 'open'
      ? walkStates(graph, adjacency(graph, orientation, 'live'), start, depth, budget)
      : null;

  const entryOf = (node: number, walk: WalkResult, certainty: ImpactCertainty): ImpactEntry => {
    const edge = graph.edges[walk.viaEdge[node]!]!;
    const ids = certainty === 'holds' ? edge.holdingIds : edge.liveIds;
    return {
      ref: graph.nodes[node]!.ref,
      name: graph.nodes[node]!.name,
      distance: walk.distance[node]!,
      certainty,
      via: {
        from: graph.nodes[walk.viaFrom[node]!]!.ref,
        type: edge.type,
        relationIds: ids.slice(0, MAX_VIA_RELATIONS),
      },
    };
  };
  const entries: ImpactEntry[] = [];
  const shown = new Int32Array(graph.nodes.length).fill(-1);
  shown[start] = 0;
  for (let node = 0; node < graph.nodes.length; node++) {
    if (node === start) continue;
    if (holding.distance[node]! > 0) entries.push(entryOf(node, holding, 'holds'));
    else if (open !== null && open.distance[node]! > 0) entries.push(entryOf(node, open, 'open'));
    else continue;
    shown[node] = entries[entries.length - 1]!.distance;
  }
  entries.sort(ordered);

  // The walk goes on from a process it reached below the depth (in either walk, the start too).
  const goesOn = (node: number) => {
    const holds = holding.distance[node]!;
    const any = open?.distance[node] ?? -1;
    return (holds >= 0 && holds < depth) || (any >= 0 && any < depth);
  };
  const ends = graph.openEnds.filter((end) => {
    if (shown[end.atProcess] === -1 || !goesOn(end.atProcess)) return false;
    if (include === 'accepted' && end.status !== 'accepted') return false;
    // The end that maps is the impact edge's source when the walk would leave it towards the gone end.
    const sourceIsFrom = end.type !== 'call';
    const mappedIsSource = (end.side === 'from') === sourceIsFrom;
    return direction === 'dependents' ? mappedIsSource : !mappedIsSource;
  });
  ends.sort(
    (a, b) =>
      shown[a.atProcess]! - shown[b.atProcess]! ||
      a.atProcess - b.atProcess ||
      compareStrings(a.relationId, b.relationId),
  );
  const openEnds: ImpactOpenEnd[] = ends.slice(0, limits.openEnds).map((end) => ({
    relationId: end.relationId,
    type: end.type,
    status: end.status,
    atProcess: graph.nodes[end.atProcess]!.ref,
  }));

  const withheld = new Set(holding.withheld);
  for (const hop of open?.withheld ?? []) withheld.add(hop);
  const answer: NetworkImpact = {
    process: { ref: graph.nodes[start]!.ref, name: graph.nodes[start]!.name },
    direction,
    depth,
    include,
    reached: [],
    reachedCount: entries.length,
    openEnds,
    openEndCount: ends.length,
    withheldByReplyRule: withheld.size,
    truncated: false,
  };
  // `false` is longer than `true`, so the base holds whatever `truncated` becomes.
  let chars = JSON.stringify(answer).length + ANSWER_RESERVE;
  const reached: ImpactEntry[] = [];
  let cut = false;
  for (const entry of entries) {
    if (reached.length === limits.reached) break;
    const more = JSON.stringify(entry).length + (reached.length > 0 ? 1 : 0);
    if (chars + more > limits.answerChars) {
      cut = true;
      break;
    }
    chars += more;
    reached.push(entry);
  }
  return {
    ...answer,
    reached,
    truncated: cut || holding.exhausted || open?.exhausted === true,
  };
}
