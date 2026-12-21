// End-to-end paths (M5 §3.3): „Weg suchen“ and `trace_landscape_path`.
// Simple paths along the relations' arrows over the walk states of the reply
// rule, a reachability search first, then a breadth-first enumeration, all
// within one expansion budget. Pure.
import { compareStrings } from '../order.ts';
import {
  type Adjacency,
  type Budget,
  type WalkMode,
  adjacency,
  asks,
  isLeg,
  walkStates,
} from './impact.ts';
import {
  DEFAULT_MAX_HOPS,
  MAX_HOP_RELATIONS,
  MAX_PATHS,
  MAX_PATH_HOPS,
  WALK_LIMITS,
  type GraphEdge,
  type HopStatus,
  type NetworkGraph,
  type NetworkHop,
  type NetworkInclude,
  type NetworkPaths,
  type PathHint,
  type PathsQuery,
  type WalkLimits,
} from './types.ts';

/** A partial path of the enumeration: its last node, the walk state there and how it came. */
interface Step {
  readonly parent: Step | null;
  readonly node: number;
  /** Entered over a message or flow leg from a process that asks it (the reply rule's state). */
  readonly asked: boolean;
  /** The edge into `node`; `-1` at the start. */
  readonly edge: number;
}

/** A path found: its nodes and edges. */
interface Found {
  readonly nodes: number[];
  readonly edges: number[];
}

const STATUS_RANK: Readonly<Record<HopStatus, number>> = {
  accepted: 0,
  proposed: 1,
  held: 2,
  modelled: 3,
};

function onPath(step: Step, node: number): boolean {
  for (let s: Step | null = step; s !== null; s = s.parent) if (s.node === node) return true;
  return false;
}

function foundOf(step: Step, edge: number, to: number): Found {
  const nodes = [to];
  const edges = [edge];
  for (let s: Step | null = step; s !== null; s = s.parent) {
    nodes.push(s.node);
    if (s.edge !== -1) edges.push(s.edge);
  }
  return { nodes: nodes.reverse(), edges: edges.reverse() };
}

function comparePaths(graph: NetworkGraph, a: Found, b: Found): number {
  if (a.edges.length !== b.edges.length) return a.edges.length - b.edges.length;
  for (let i = 0; i < a.nodes.length; i++) {
    if (a.nodes[i] !== b.nodes[i]) return a.nodes[i]! - b.nodes[i]!; // node order is ref order
  }
  for (let i = 0; i < a.edges.length; i++) {
    const order = compareStrings(graph.edges[a.edges[i]!]!.type, graph.edges[b.edges[i]!]!.type);
    if (order !== 0) return order;
  }
  return 0;
}

/**
 * The plain distances to `target` against the arrows, up to `maxHops`: a lower bound for every
 * walk state, so the enumeration drops a partial path that cannot reach the target in time.
 */
function distancesTo(
  graph: NetworkGraph,
  adj: Adjacency,
  target: number,
  maxHops: number,
  budget: Budget,
): Int32Array | null {
  const distance = new Int32Array(graph.nodes.length).fill(-1);
  distance[target] = 0;
  let frontier = [target];
  for (let d = 0; d < maxHops && frontier.length > 0; d++) {
    const next: number[] = [];
    for (const v of frontier) {
      for (let k = adj.offsets[v]!; k < adj.offsets[v + 1]!; k++) {
        if (budget.left <= 0) return null;
        budget.left--;
        const u = adj.next[k]!;
        if (distance[u] !== -1) continue;
        distance[u] = d + 1;
        next.push(u);
      }
    }
    frontier = next;
  }
  return distance;
}

function hopOf(graph: NetworkGraph, edge: GraphEdge, include: NetworkInclude): NetworkHop {
  let strongest: HopStatus = 'modelled';
  let ids: readonly string[] = [];
  if (edge.type !== 'flow') {
    if (include === 'accepted') {
      strongest = 'accepted';
      ids = edge.holdingIds;
    } else {
      ids = edge.liveIds;
      strongest = edge.liveStatuses.reduce<HopStatus>(
        (best, status) =>
          status !== 'rejected' && STATUS_RANK[status] < STATUS_RANK[best] ? status : best,
        'modelled',
      );
    }
  }
  return {
    from: graph.nodes[edge.from]!.ref,
    to: graph.nodes[edge.to]!.ref,
    type: edge.type,
    edgeKey: edge.key,
    strongestStatus: strongest,
    relationIds: ids.slice(0, MAX_HOP_RELATIONS),
    relationCount: ids.length,
  };
}

/** What one search for simple paths found. */
interface Search {
  /** At most {@link MAX_PATHS}, best first. */
  readonly best: Found[];
  readonly count: number;
  /** The budget ran out before the search ended. */
  readonly exhausted: boolean;
}

/**
 * The simple paths from `from` to `to` along the arrows of `mode`'s edges, up to `maxHops`, over
 * the walk states of the reply rule: a reachability search over the walk states first (every
 * simple path is such a walk, so without it there is none), then the plain distances to `to` as a
 * lower bound, then the enumeration, breadth-first by hop count. `first` ends it at the first
 * path, so a hint names only a path that exists (§9 D18).
 */
function simplePaths(
  graph: NetworkGraph,
  mode: WalkMode,
  from: number,
  to: number,
  maxHops: number,
  budget: Budget,
  first: boolean,
): Search {
  const forward = adjacency(graph, 'arrow', mode);
  const reach = walkStates(graph, forward, from, maxHops, budget, to);
  if (reach.distance[to] === -1) return { best: [], count: 0, exhausted: reach.exhausted };
  const lowerBound = distancesTo(
    graph,
    adjacency(graph, 'arrow-reverse', mode),
    to,
    maxHops,
    budget,
  );
  if (lowerBound === null) return { best: [], count: 0, exhausted: true };
  const best: Found[] = [];
  let count = 0;
  let level: Step[] = [{ parent: null, node: from, asked: false, edge: -1 }];
  for (let hops = 0; hops < maxHops && level.length > 0; hops++) {
    const next: Step[] = [];
    for (const step of level) {
      const s = step.node;
      for (let k = forward.offsets[s]!; k < forward.offsets[s + 1]!; k++) {
        if (budget.left <= 0) return { best, count, exhausted: true };
        budget.left--;
        const e = forward.edges[k]!;
        const z = forward.next[k]!;
        if (onPath(step, z)) continue;
        const leg = isLeg(graph.edges[e]!);
        // The return to the partner is ruled out above: a simple path never comes back.
        if (leg && step.asked && asks(graph, z, s)) continue;
        if (z === to) {
          count++;
          const path = foundOf(step, e, to);
          if (best.length < MAX_PATHS || comparePaths(graph, path, best[best.length - 1]!) < 0) {
            best.push(path);
            best.sort((a, b) => comparePaths(graph, a, b));
            if (best.length > MAX_PATHS) best.pop();
          }
          if (first) return { best, count, exhausted: false };
          continue;
        }
        const left = lowerBound[z]!;
        if (left === -1 || hops + 1 + left > maxHops) continue;
        next.push({ parent: step, node: z, asked: leg && asks(graph, s, z), edge: e });
      }
    }
    level = next;
  }
  return { best, count, exhausted: false };
}

/**
 * Simple paths from `query.from` to `query.to` along the relations' arrows (a call enters the
 * callee; its return is implicit), up to `maxHops`, over the walk states of the reply rule (M5
 * §3.2). A reachability search over the walk states comes first; only if it reaches the target
 * are paths enumerated, breadth-first by hop count: at most {@link MAX_PATHS}, by hops, then
 * their ref sequence, then their types, and `pathCount` counts every path found. One budget of
 * {@link WalkLimits.pathExpansions} edges examined serves the search, the enumeration and the
 * hints; past it `complete` is `false` and `pathCount` a minimum. Without a path `hint` says why
 * (`exists-with-open`, `reverse-exists`, `rejected-only`), each confirmed by a simple path, or is
 * `null`. `null` when either end is not a node of the graph.
 * @throws {RangeError} for `maxHops` outside 1 to {@link MAX_PATH_HOPS}
 */
export function tracePaths(
  graph: NetworkGraph,
  query: PathsQuery,
  limits: WalkLimits = WALK_LIMITS,
): NetworkPaths | null {
  const from = graph.nodeIndex.get(query.from);
  const to = graph.nodeIndex.get(query.to);
  if (from === undefined || to === undefined) return null;
  const maxHops = query.maxHops ?? DEFAULT_MAX_HOPS;
  const include = query.include ?? 'open';
  if (!Number.isInteger(maxHops) || maxHops < 1 || maxHops > MAX_PATH_HOPS) {
    throw new RangeError(`maxHops must be 1 to ${MAX_PATH_HOPS}, not ${maxHops}`);
  }
  const base = {
    from: { ref: graph.nodes[from]!.ref, name: graph.nodes[from]!.name },
    to: { ref: graph.nodes[to]!.ref, name: graph.nodes[to]!.name },
    maxHops,
    include,
  };
  const answer = (
    found: Found[],
    pathCount: number,
    complete: boolean,
    hint: PathHint | null,
  ): NetworkPaths => ({
    ...base,
    paths: found.map((path) => {
      const edges = path.edges.map((e) => graph.edges[e]!);
      return {
        hops: edges.map((edge) => hopOf(graph, edge, include)),
        needsOpen: edges.some((edge) => !edge.holds),
      };
    }),
    pathCount,
    complete,
    hint,
  });
  if (from === to) return answer([], 0, true, null);

  const mode: WalkMode = include === 'open' ? 'live' : 'holds';
  const budget: Budget = { left: limits.pathExpansions };
  const main = simplePaths(graph, mode, from, to, maxHops, budget, false);
  if (main.count > 0 || main.exhausted) {
    return answer(main.best, main.count, !main.exhausted, null);
  }
  // No path: the hints, each a search for one simple path within the same budget.
  const hints: [PathHint, WalkMode, number, number][] = [];
  if (include === 'accepted') hints.push(['exists-with-open', 'live', from, to]);
  hints.push(['reverse-exists', mode, to, from], ['rejected-only', 'all', from, to]);
  for (const [hint, hintMode, a, b] of hints) {
    const found = simplePaths(graph, hintMode, a, b, maxHops, budget, true);
    if (found.count > 0) return answer([], 0, true, hint);
    if (found.exhausted) return answer([], 0, false, null);
  }
  return answer([], 0, true, null);
}
