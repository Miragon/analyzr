// The process network (M5 §2, §3.2, §3.3): its input as one snapshot of
// stored head state, its answers and its bounds. Pure types and constants;
// the server maps the answers to its contracts (M5 S3).
import type {
  EndpointState,
  FactKind,
  Finding,
  FindingKind,
  MessageFlowInfo,
  ModelStage,
  ProcessInfo,
  Ref,
  RelationStatus,
  RelationType,
  Tier,
} from '@analyzr/contracts';

// ---------------------------------------------------------------- bounds (M5 §2.7, §3.2, §3.3)

/** Read bound: past it every answer is only {@link NetworkReadTooLarge}. */
export const MAX_NETWORK_MODELS = 5_000;
/** Read bound on the non-obsolete relations: past it every answer is only {@link NetworkReadTooLarge}. */
export const MAX_NETWORK_RELATIONS = 50_000;
/** Overview bound: past it the overview lists the first nodes without edges, with `tooLarge`. */
export const MAX_NETWORK_PROCESSES = 2_000;
/**
 * Overview bound on the edges: past it the overview lists the first nodes without edges, with
 * `tooLarge`. S3 lowered it from the proposed 5,000 so the overview's worst case at the caps
 * (456-character refs, 200-character labels and keys) stays below the network memo's 8 MiB per
 * entry: 7.58 MiB, pinned in apps/server/test/unit/network.test.ts (M5 §9 "S3 as delivered").
 */
export const MAX_NETWORK_EDGES = 1_000;
/** Edge members listed in one answer, in edge order; an edge past it carries its counts and keys only. */
export const MAX_NETWORK_MEMBERS = 2_000;
/** Members listed per edge; `relationCount` when an edge has more. */
export const MAX_EDGE_RELATIONS = 20;
/** Keys listed per edge; `keyCount` counts them all. */
export const MAX_EDGE_KEYS = 5;

/** The bounds of {@link projectNetwork}; tests pass smaller ones. */
export interface NetworkBounds {
  readonly models: number;
  readonly relations: number;
  readonly processes: number;
  readonly edges: number;
  readonly members: number;
  readonly edgeRelations: number;
  readonly edgeKeys: number;
}

export const NETWORK_BOUNDS: NetworkBounds = {
  models: MAX_NETWORK_MODELS,
  relations: MAX_NETWORK_RELATIONS,
  processes: MAX_NETWORK_PROCESSES,
  edges: MAX_NETWORK_EDGES,
  members: MAX_NETWORK_MEMBERS,
  edgeRelations: MAX_EDGE_RELATIONS,
  edgeKeys: MAX_EDGE_KEYS,
};

/** Impact's default depth (Q7's default until the owner decides: the reply rule, depth 3). */
export const DEFAULT_IMPACT_DEPTH = 3;
/** Impact's largest depth. */
export const MAX_IMPACT_DEPTH = 10;
/** Processes listed in an impact; `reachedCount` counts them all. */
export const MAX_REACHED = 500;
/** Open ends listed in an impact; `openEndCount` counts them all. */
export const MAX_IMPACT_OPEN_ENDS = 100;
/** Relation ids named by an impact entry's `via`. */
export const MAX_VIA_RELATIONS = 3;
/** Edges an impact examines in both walks together; past it the answer is `truncated`. */
export const MAX_WALK_EXPANSIONS = 200_000;
/** Paths' default largest hop count. */
export const DEFAULT_MAX_HOPS = 6;
/** Paths' largest hop count. */
export const MAX_PATH_HOPS = 10;
/** Paths listed; `pathCount` counts every path found. */
export const MAX_PATHS = 10;
/** Relation ids named per hop of a path. */
export const MAX_HOP_RELATIONS = 5;
/** Edges a path search examines (search, enumeration and hints); past it `complete: false`. */
export const MAX_PATH_EXPANSIONS = 100_000;
/**
 * The most characters of an impact's or a path search's JSON (`CLAIM_PAIR_BYTES`, below MCP's
 * `MAX_RESULT_SIZE_CHARS` of 500,000), counted with {@link ANSWER_RESERVE} for what the use case
 * adds (`seq`).
 */
export const NETWORK_ANSWER_CHARS = 400_000;
/** Characters an answer keeps free for the fields the use case adds: `"seq":9007199254740991,` is 23. */
export const ANSWER_RESERVE = 32;

/** The limits of {@link impactOf} and {@link tracePaths}; tests pass smaller ones. */
export interface WalkLimits {
  readonly reached: number;
  readonly openEnds: number;
  readonly expansions: number;
  readonly pathExpansions: number;
  readonly answerChars: number;
}

export const WALK_LIMITS: WalkLimits = {
  reached: MAX_REACHED,
  openEnds: MAX_IMPACT_OPEN_ENDS,
  expansions: MAX_WALK_EXPANSIONS,
  pathExpansions: MAX_PATH_EXPANSIONS,
  answerChars: NETWORK_ANSWER_CHARS,
};

/**
 * Version of the layout input ({@link networkLayoutInput}), part of `graphKey`: a change of
 * what the layout sees bumps it, so a cached layout is not reused.
 */
export const NETWORK_LAYOUT_VERSION = 1;

// ---------------------------------------------------------------- input (one snapshot, M5 §2.3, §2.7)

/** A live model with its stored `processes` (`models.list`). */
export interface NetworkModel {
  readonly id: string;
  readonly key: string;
  readonly name: string | null;
  readonly stage: ModelStage;
  readonly processes: readonly ProcessInfo[];
}

/** A non-obsolete relation, without its assertion history (`relations.list`, not `relationViews`). */
export interface NetworkRelation {
  readonly id: string;
  readonly type: RelationType;
  readonly fromRef: Ref;
  readonly toRef: Ref;
  /** `obsolete` relations are left out (the read does not return them). */
  readonly status: RelationStatus;
  readonly endpointState: EndpointState;
  readonly tier: Tier;
  readonly confidence: number | null;
}

/**
 * A head fact at the end of a relation, of a message flow or at a ref of a visible finding
 * (`FactRepo.headTopology`, M5 §2.3; {@link topologyFact} builds it from a whole fact). Its ref
 * is `<modelKey>#<elementId>`.
 */
export interface TopologyFact {
  readonly modelKey: string;
  readonly elementId: string;
  /** `null` outside every process (a `message_flow` fact). */
  readonly processId: string | null;
  readonly kind: FactKind;
  /** The element label, at most 200 characters; `''` without one. */
  readonly label: string;
  /** A start event in endpoint scope ({@link isNetworkStart}): the reply rule's „asked“ end. */
  readonly isStart: boolean;
  /**
   * The end's matching name ({@link topologyKey}): a call's static `calledElement`, a message's
   * or signal's name from a real ref; `null` otherwise. An edge's `keys` come from these.
   */
  readonly key: string | null;
}

/** The pool of a process: the `attrs.participantId` of its `process` fact. */
export interface TopologyPool {
  readonly modelKey: string;
  readonly processId: string;
  readonly participantId: string;
}

/**
 * A message flow's end without a head fact of its own that a head fact places in a process (M5
 * §2.3, the mapping's fourth step; §9 D17), as the open questions' `processOfRef` places it: an
 * embedded subprocess through its contents' `attrs.subprocessId`, a flow node through a lane's
 * `attrs.flowNodeRefs`, an activity through a boundary event's `attrs.attachedTo` or a data
 * store's `attrs.readBy` and `attrs.writtenBy`. bpmn-facts gives a subprocess no fact.
 */
export interface TopologyElement {
  readonly modelKey: string;
  readonly elementId: string;
  readonly processId: string;
}

/** What `headTopology` reads besides the models and relations (M5 §2.3). */
export interface NetworkTopology {
  readonly facts: readonly TopologyFact[];
  readonly pools: readonly TopologyPool[];
  /** The message flows' ends without a fact of their own that a head fact places in a process. */
  readonly elements: readonly TopologyElement[];
  /** The head revisions' `message_flows`; `from` and `to` are element or participant refs. */
  readonly messageFlows: readonly MessageFlowInfo[];
}

/** A stored finding as `visibleFindings` lets it through; only its kind and refs are read. */
export type NetworkFinding = Pick<Finding, 'kind' | 'refs'>;

/** One snapshot of a project's head state: the whole input of the network. */
export interface NetworkInput {
  readonly models: readonly NetworkModel[];
  readonly relations: readonly NetworkRelation[];
  readonly topology: NetworkTopology;
  /** The stored findings as `visibleFindings` filters them; `claim-bound` is left out. */
  readonly findings: readonly NetworkFinding[];
}

// ---------------------------------------------------------------- the network (M5 §2.1, §2.2, §2.6)

/** An edge's type: a relation type, or `flow` for a message flow between two processes of one file. */
export type NetworkEdgeType = RelationType | 'flow';

/** A relation status that can appear in the network. */
export type NetworkStatus = Exclude<RelationStatus, 'obsolete'>;

/** What a node's open ends count: the stored findings' kinds but `claim-bound`, and endpoint issues. */
export type NetworkOpenEndKind =
  Exclude<FindingKind, 'claim-bound'> | 'endpoint-missing' | 'endpoint-changed';

export interface NetworkNode {
  /** `<modelKey>#<processId>`. */
  readonly ref: Ref;
  readonly processId: string;
  /** The process name, else the pool's, else the model's, else the model key; never an id. */
  readonly name: string;
  /** The pool's name, only when the model has more than one process. */
  readonly poolName: string | null;
  readonly model: {
    readonly id: string;
    readonly key: string;
    readonly name: string | null;
    readonly stage: ModelStage;
  };
  readonly openEnds: {
    readonly total: number;
    readonly byKind: Partial<Record<NetworkOpenEndKind, number>>;
  };
  /**
   * Live relations and in-model flows into and out of the process on its edges, the lines of the
   * drawing (M5 §9 D16): a self loop, a relation with a gone end or one with an end outside every
   * process draws no line and counts in neither.
   */
  readonly degree: { readonly in: number; readonly out: number };
  /** Whether a live relation or an in-model flow joins it with another process (§2.5, §9 D16). */
  readonly connected: boolean;
}

/** A relation of an edge as the answer lists it; provenance, question and rationale stay out. */
export interface NetworkMember {
  readonly id: string;
  readonly status: NetworkStatus;
  readonly endpointState: EndpointState;
  readonly tier: Tier;
  readonly confidence: number | null;
  /** The element label of the end, else (a process end) the process's name; never an id. */
  readonly fromLabel: string | null;
  readonly toLabel: string | null;
}

export interface NetworkEdge {
  /** `type|from|to`. */
  readonly key: string;
  readonly type: NetworkEdgeType;
  readonly from: Ref;
  readonly to: Ref;
  /** `false` when every relation of the edge is rejected: never laid out, walked or counted. */
  readonly live: boolean;
  readonly counts: {
    readonly accepted: number;
    readonly proposed: number;
    readonly held: number;
    readonly rejected: number;
    /** In-model message flows (`flow` edges only). */
    readonly modelled: number;
  };
  /** Members whose stored endpoint state is `changed` or `missing`. */
  readonly endpointIssues: { readonly changed: number; readonly missing: number };
  /** At most {@link MAX_EDGE_KEYS} of the call targets, message or signal names behind the edge. */
  readonly keys: readonly string[];
  readonly keyCount: number;
  /**
   * At most {@link MAX_EDGE_RELATIONS} members in natural key order (`from`, `to` of the
   * relation, then its id); none on a `flow` edge and none on an edge past
   * {@link MAX_NETWORK_MEMBERS} (the panel loads them through `?focus=`).
   */
  readonly relations: readonly NetworkMember[];
  /** The edge's relations, when `relations` lists fewer than all. */
  readonly relationCount?: number;
}

export interface NetworkSize {
  /** Nodes, all of them (also past the overview bound). */
  readonly processes: number;
  /** Edges, live or not, relation and flow edges. */
  readonly edges: number;
  /**
   * Non-obsolete relations. A rejected relation with a gone end counts here only: it has no
   * edge, and open ends are live relations' (§9 D8).
   */
  readonly relations: number;
  /** In-model message flows between two processes. */
  readonly flows: number;
  readonly modelsWithoutProcess: number;
  /** Relations neither of whose ends maps to a process or a head fact. */
  readonly unresolvedRelations: number;
  /** Relations with an end on a head fact outside every process: no edge, no open end. */
  readonly endsOutsideProcess: number;
  /** Relations whose two ends lie in one process. */
  readonly selfLoops: number;
}

/** Past an overview bound: the totals; the answer lists the first nodes and no edge. */
export interface NetworkTooLarge {
  readonly models: number;
  readonly relations: number;
  readonly processes: number;
  readonly edges: number;
}

/** The network as the use case answers it, before it adds `projectId`, `seq` and `graphKey`. */
export interface ProcessNetworkBody {
  /** In ref order. */
  readonly nodes: readonly NetworkNode[];
  /** In `(type, from, to)` order. */
  readonly edges: readonly NetworkEdge[];
  readonly size: NetworkSize;
  readonly tooLarge?: NetworkTooLarge;
  /** With `?focus=`: the process; the answer holds it, its direct neighbours and its edges. */
  readonly focus?: { readonly process: Ref };
}

/** Past a read bound (M5 §2.7): every answer of the network is only this; nothing is projected. */
export interface NetworkReadTooLarge {
  readonly tooLarge: { readonly models: number; readonly relations: number };
}

// ---------------------------------------------------------------- the walkable graph (M5 §2.8)

/** A process of the graph. */
export interface GraphNode {
  readonly ref: Ref;
  readonly name: string;
}

/** An edge of the graph, label-free; members in natural key order. */
export interface GraphEdge {
  readonly key: string;
  readonly type: NetworkEdgeType;
  /** Node indices. */
  readonly from: number;
  readonly to: number;
  /** Ids of the accepted relations with endpoint state `ok` (the „gilt“ walk). */
  readonly holdingIds: readonly string[];
  /** Ids of the live relations, each with its status. */
  readonly liveIds: readonly string[];
  readonly liveStatuses: readonly NetworkStatus[];
  /** Ids of the rejected relations. */
  readonly rejectedIds: readonly string[];
  readonly flows: number;
  /** In the „gilt“ walk: an accepted relation with endpoint state `ok`, or a flow. */
  readonly holds: boolean;
  /** A live relation or a flow. */
  readonly live: boolean;
}

/** A live relation with one end on a process and the other gone. */
export interface GraphOpenEnd {
  readonly relationId: string;
  readonly type: RelationType;
  readonly status: NetworkStatus;
  readonly endpointState: EndpointState;
  /** Node index of the end that maps. */
  readonly atProcess: number;
  /** Which end of the relation maps. */
  readonly side: 'from' | 'to';
}

/**
 * The label-free graph of all edges that `?focus=`, impact and paths walk, and the layout
 * input: what the use case's memo keeps besides the answer.
 */
export interface NetworkGraph {
  /** In ref order. */
  readonly nodes: readonly GraphNode[];
  readonly nodeIndex: ReadonlyMap<string, number>;
  /** In `(type, from, to)` order, live or not. */
  readonly edges: readonly GraphEdge[];
  readonly openEnds: readonly GraphOpenEnd[];
  /**
   * Message and flow legs per ordered process pair, `from * nodes.length + to`: bit 1 a live
   * leg, bit 2 one that ends at a start event of `to`.
   */
  readonly legs: ReadonlyMap<number, number>;
}

// ---------------------------------------------------------------- impact (M5 §3.2)

export type ImpactDirection = 'dependents' | 'dependencies';

/** `open`: both walks; `accepted`: the „gilt“ walk only. */
export type NetworkInclude = 'open' | 'accepted';

/** `holds`: reached over „gilt“ (accepted, endpoint `ok`, or modelled flows); `open`: only with open relations. */
export type ImpactCertainty = 'holds' | 'open';

export interface ImpactQuery {
  readonly process: Ref;
  readonly direction?: ImpactDirection;
  /** 1 to {@link MAX_IMPACT_DEPTH}; default {@link DEFAULT_IMPACT_DEPTH}. */
  readonly depth?: number;
  readonly include?: NetworkInclude;
}

export interface ImpactEntry {
  readonly ref: Ref;
  readonly name: string;
  readonly distance: number;
  readonly certainty: ImpactCertainty;
  /** The smallest `(distance, type, from)` predecessor, with at most {@link MAX_VIA_RELATIONS} relation ids. */
  readonly via: {
    readonly from: Ref;
    readonly type: NetworkEdgeType;
    readonly relationIds: readonly string[];
  };
}

export interface ImpactOpenEnd {
  readonly relationId: string;
  readonly type: RelationType;
  readonly status: NetworkStatus;
  readonly atProcess: Ref;
}

/** The impact as the use case answers it, before it adds `seq`. */
export interface NetworkImpact {
  readonly process: { readonly ref: Ref; readonly name: string };
  readonly direction: ImpactDirection;
  readonly depth: number;
  readonly include: NetworkInclude;
  /** At most {@link MAX_REACHED}, by distance, „gilt“ first, then ref. */
  readonly reached: readonly ImpactEntry[];
  readonly reachedCount: number;
  /** At most {@link MAX_IMPACT_OPEN_ENDS}. */
  readonly openEnds: readonly ImpactOpenEnd[];
  readonly openEndCount: number;
  /**
   * Distinct hops `(from, to)` the reply rule withheld that would have reached a process the walk
   * did not reach, or reached later (M5 §9 D10): a reply to an asker the answer lists as near, or
   * to the start, does not count.
   */
  readonly withheldByReplyRule: number;
  /** The expansion budget ran out, or `reached` stopped at {@link NETWORK_ANSWER_CHARS}. */
  readonly truncated: boolean;
}

// ---------------------------------------------------------------- paths (M5 §3.3)

export interface PathsQuery {
  readonly from: Ref;
  readonly to: Ref;
  /** 1 to {@link MAX_PATH_HOPS}; default {@link DEFAULT_MAX_HOPS}. */
  readonly maxHops?: number;
  readonly include?: NetworkInclude;
}

/** The strongest status among a hop's relations in the walk; `modelled` for a flow. */
export type HopStatus = 'accepted' | 'proposed' | 'held' | 'modelled';

export interface NetworkHop {
  readonly from: Ref;
  readonly to: Ref;
  readonly type: NetworkEdgeType;
  readonly edgeKey: string;
  readonly strongestStatus: HopStatus;
  /** At most {@link MAX_HOP_RELATIONS} of the hop's relations in the walk. */
  readonly relationIds: readonly string[];
  readonly relationCount: number;
}

export interface NetworkPath {
  readonly hops: readonly NetworkHop[];
  /** Some hop has no „gilt“ relation (accepted with endpoint `ok`, or a flow). */
  readonly needsOpen: boolean;
}

/**
 * Why no path was found: `exists-with-open` (with `include=accepted`, one over open relations),
 * `reverse-exists` (one from the target to the start), `rejected-only` (only over rejected
 * relations), or `null`.
 */
export type PathHint = 'exists-with-open' | 'reverse-exists' | 'rejected-only';

/** The paths as the use case answers them, before it adds `seq`. */
export interface NetworkPaths {
  readonly from: { readonly ref: Ref; readonly name: string };
  readonly to: { readonly ref: Ref; readonly name: string };
  readonly maxHops: number;
  readonly include: NetworkInclude;
  /** At most {@link MAX_PATHS}, by hops, then their ref sequence, then their types. */
  readonly paths: readonly NetworkPath[];
  /** Every simple path found within `maxHops`; a minimum when not `complete`. */
  readonly pathCount: number;
  /** `false` when the expansion budget ran out. */
  readonly complete: boolean;
  readonly hint: PathHint | null;
}
