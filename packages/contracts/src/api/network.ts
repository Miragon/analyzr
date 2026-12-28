import { z } from 'zod';

import { FindingKind } from '../findings.ts';
import { ModelId, ProjectId, RelationId } from '../ids.ts';
import { ElementId, ModelKey, Ref } from '../refs.ts';
import { EndpointState, RelationType, Tier } from '../relations.ts';
import { orNull } from '../zod-utils.ts';
import { Sha256Hex } from './common.ts';
import { ModelStage } from './models.ts';

// The process network (M5 §2.6, §3.2, §3.3, §3.5): the answers of
// `GET …/network`, `…/network/impact` and `…/network/paths`. They map the
// answers of `@analyzr/relations`' network core (`projectNetwork`,
// `impactOf`, `tracePaths`), which the contracts cannot import. The bounds
// below are the core's own: it imports them from here, so they are defined
// once; `apps/server/test/unit/network.test.ts` ("the wire bounds") pins the
// text bounds to bpmn-facts' `MAX_LABEL_LENGTH` and `MAX_KEY_LENGTH`.

/** Read bound on the live models: past it every answer is only {@link NetworkReadTooLarge}. */
export const MAX_NETWORK_MODELS = 5_000;
/** Read bound on the non-obsolete relations: past it every answer is only {@link NetworkReadTooLarge}. */
export const MAX_NETWORK_RELATIONS = 50_000;
/** Overview bound: past it the overview lists the first nodes without edges, with `tooLarge`. */
export const MAX_NETWORK_PROCESSES = 2_000;
/**
 * Overview bound on the edges: past it the overview lists the first nodes without edges, with
 * `tooLarge`. 1,000, not M5 §2.7's proposed 5,000: §2.7 lowers a cap whose answer passes the
 * network memo's 8 MiB per entry, and the overview's worst case at the caps (456-character refs,
 * 200-character labels and keys) is 7.58 MiB at 1,000 edges and 19.36 MiB at 5,000 (M5 §9 "S3 as
 * delivered" D1).
 */
export const MAX_NETWORK_EDGES = 1_000;
/** Edge members listed in one answer, in edge order; an edge past it carries its counts and keys only. */
export const MAX_NETWORK_MEMBERS = 2_000;
/** Members listed per edge; `relationCount` when an edge has more. */
export const MAX_EDGE_RELATIONS = 20;
/** Keys listed per edge; `keyCount` counts them all. */
export const MAX_EDGE_KEYS = 5;
/** Impact's largest depth. */
export const MAX_IMPACT_DEPTH = 10;
/** Impact's default depth (Q7, decided by the owner: decision 49). */
export const DEFAULT_IMPACT_DEPTH = 3;
/** Processes listed in an impact; `reachedCount` counts them all. */
export const MAX_REACHED = 500;
/** Open ends listed in an impact; `openEndCount` counts them all. */
export const MAX_IMPACT_OPEN_ENDS = 100;
/** Relation ids named by an impact entry's `via`. */
export const MAX_VIA_RELATIONS = 3;
/** Paths' largest hop count. */
export const MAX_PATH_HOPS = 10;
/** Paths' default largest hop count. */
export const DEFAULT_MAX_HOPS = 6;
/** Paths listed; `pathCount` counts every path found. */
export const MAX_PATHS = 10;
/** Relation ids named per hop of a path. */
export const MAX_HOP_RELATIONS = 5;
/** A label or name of the network: at most 200 characters (`MAX_LABEL_LENGTH` of bpmn-facts). */
export const MAX_NETWORK_TEXT_CHARS = 200;
/** A call target, message or signal name: at most 1,000 characters (`MAX_KEY_LENGTH` of bpmn-facts). */
export const MAX_NETWORK_KEY_CHARS = 1_000;

const count = () => z.number().int().min(0);
const text = () => z.string().max(MAX_NETWORK_TEXT_CHARS);
/** `type|from|to`: the longest type (7), two refs and two separators. */
const EdgeKey = z.string().max(7 + 2 * (200 + 1 + 255) + 2);

/** An edge's type: a relation type, or `flow` for a message flow between two processes of one file. */
export const NetworkEdgeType = z.enum([...RelationType.options, 'flow']).meta({
  id: 'NetworkEdgeType',
  description: 'A relation type, or `flow` (a message flow „Im Modell“).',
});
export type NetworkEdgeType = z.infer<typeof NetworkEdgeType>;

/** A relation status that can appear in the network: every one but `obsolete`. */
export const NetworkStatus = z
  .enum(['proposed', 'accepted', 'rejected', 'held'])
  .meta({ id: 'NetworkStatus', description: 'A relation status but `obsolete`.' });
export type NetworkStatus = z.infer<typeof NetworkStatus>;

/** What a node's open ends count: the stored findings' kinds but `claim-bound`, and endpoint issues. */
export const NetworkOpenEndKind = z
  .enum([...FindingKind.exclude(['claim-bound']).options, 'endpoint-missing', 'endpoint-changed'])
  .meta({
    id: 'NetworkOpenEndKind',
    description: 'A finding kind but `claim-bound`, or an accepted relation’s endpoint issue.',
  });
export type NetworkOpenEndKind = z.infer<typeof NetworkOpenEndKind>;

export const NetworkNode = z
  .object({
    /** `<modelKey>#<processId>`. */
    ref: Ref,
    processId: ElementId,
    /** The process name, else the pool's, else the model's, else the model key; never an id. */
    name: text(),
    /** The pool's name, only when the model has more than one process. */
    poolName: orNull(text()),
    model: z.object({ id: ModelId, key: ModelKey, name: orNull(text()), stage: ModelStage }),
    openEnds: z.object({
      total: count(),
      byKind: z.partialRecord(NetworkOpenEndKind, z.number().int().min(1)),
    }),
    /** Live relations and in-model flows into and out of the process on its edges (M5 §9 S1 D16). */
    degree: z.object({ in: count(), out: count() }),
    /** Whether a live relation or an in-model flow joins it with another process (M5 §2.5). */
    connected: z.boolean(),
  })
  .meta({
    id: 'NetworkNode',
    description: 'A process of the network: one per `bpmn:process` of a live model.',
  });
export type NetworkNode = z.infer<typeof NetworkNode>;

export const NetworkMember = z
  .object({
    id: RelationId,
    status: NetworkStatus,
    endpointState: EndpointState,
    tier: Tier,
    confidence: z.number().min(0).max(1).nullable(),
    /** The element label of the end, else (a process end) the process's name; never an id. */
    fromLabel: orNull(text()),
    toLabel: orNull(text()),
  })
  .meta({
    id: 'NetworkMember',
    description:
      'A relation of an edge; provenance, question and rationale come from `GET …/relations/{relation}`.',
  });
export type NetworkMember = z.infer<typeof NetworkMember>;

export const NetworkEdge = z
  .object({
    /** `type|from|to`. */
    key: EdgeKey,
    type: NetworkEdgeType,
    from: Ref,
    to: Ref,
    /** `false` when every relation of the edge is rejected: never laid out, walked or counted. */
    live: z.boolean(),
    counts: z.object({
      accepted: count(),
      proposed: count(),
      held: count(),
      rejected: count(),
      /** In-model message flows (`flow` edges only). */
      modelled: count(),
    }),
    /** Members whose stored endpoint state is `changed` or `missing`. */
    endpointIssues: z.object({ changed: count(), missing: count() }),
    /** Call targets, message or signal names behind the edge, in UTF-16 code unit order. */
    keys: z.array(z.string().max(MAX_NETWORK_KEY_CHARS)).max(MAX_EDGE_KEYS),
    keyCount: count(),
    /**
     * Members in natural key order; none on a `flow` edge and none on an edge past
     * {@link MAX_NETWORK_MEMBERS} members in the answer (its source's `?focus=` lists them).
     */
    relations: z.array(NetworkMember).max(MAX_EDGE_RELATIONS),
    /** The edge's relations, when `relations` lists fewer than all. */
    relationCount: count().optional(),
  })
  .meta({
    id: 'NetworkEdge',
    description:
      'One edge per directed `(type, from, to)`: the relations and in-model flows behind it.',
  });
export type NetworkEdge = z.infer<typeof NetworkEdge>;

export const NetworkSize = z
  .object({
    /** Nodes, all of them (also past an overview bound). */
    processes: count(),
    /** Edges, live or not, relation and flow edges. */
    edges: count(),
    /** Non-obsolete relations. */
    relations: count(),
    /** In-model message flows between two processes. */
    flows: count(),
    modelsWithoutProcess: count(),
    /** Relations neither of whose ends maps to a process or a head fact. */
    unresolvedRelations: count(),
    /** Relations with an end on a head fact outside every process: no edge, no open end. */
    endsOutsideProcess: count(),
    /** Relations whose two ends lie in one process. */
    selfLoops: count(),
  })
  .meta({ id: 'NetworkSize', description: 'The whole network’s sizes, also with `?focus=`.' });
export type NetworkSize = z.infer<typeof NetworkSize>;

export const NetworkTooLarge = z
  .object({ models: count(), relations: count(), processes: count(), edges: count() })
  .meta({
    id: 'NetworkTooLarge',
    description:
      `Past an overview bound (${MAX_NETWORK_PROCESSES} processes or ${MAX_NETWORK_EDGES} ` +
      'edges): the totals; the answer lists its first nodes and no edge.',
  });
export type NetworkTooLarge = z.infer<typeof NetworkTooLarge>;

/** The process network of a project's head (M5 §2.6), or with `?focus=` a process and its neighbours. */
export const ProcessNetwork = z
  .object({
    projectId: ProjectId,
    /** Event sequence number the network reflects. */
    seq: count(),
    /**
     * SHA-256 of the canonical layout input (the live node refs, the live edge keys and the
     * layout version): a cached layout is reused while it stays the same.
     */
    graphKey: Sha256Hex,
    /** In ref order. */
    nodes: z.array(NetworkNode).max(MAX_NETWORK_PROCESSES),
    /** In `(type, from, to)` order. */
    edges: z.array(NetworkEdge).max(MAX_NETWORK_EDGES),
    size: NetworkSize,
    tooLarge: NetworkTooLarge.optional(),
    /** With `?focus=`: the process; the answer holds it, its direct neighbours and its edges. */
    focus: z.object({ process: Ref }).optional(),
  })
  .meta({ id: 'ProcessNetwork', description: 'The process network of a project (M5).' });
export type ProcessNetwork = z.infer<typeof ProcessNetwork>;

/**
 * Past a read bound (more than {@link MAX_NETWORK_MODELS} live models or
 * {@link MAX_NETWORK_RELATIONS} non-obsolete relations): every route of the network answers
 * only the totals, and nothing is projected.
 */
export const NetworkReadTooLarge = z
  .object({
    projectId: ProjectId,
    seq: count(),
    tooLarge: z.object({ models: count(), relations: count() }),
  })
  .meta({
    id: 'NetworkReadTooLarge',
    description:
      `Past a read bound (${MAX_NETWORK_MODELS} models or ${MAX_NETWORK_RELATIONS} relations): ` +
      'the totals, nothing projected.',
  });
export type NetworkReadTooLarge = z.infer<typeof NetworkReadTooLarge>;

/** `dependents`: what a change of the process can affect; `dependencies`: what it depends on. */
export const ImpactDirection = z
  .enum(['dependents', 'dependencies'])
  .meta({ id: 'ImpactDirection', description: '„Betroffene“ or „Abhängigkeiten“.' });
export type ImpactDirection = z.infer<typeof ImpactDirection>;

/** `open`: accepted and open relations; `accepted`: the „gilt“ walk only. */
export const NetworkInclude = z.enum(['open', 'accepted']).meta({
  id: 'NetworkInclude',
  description:
    '`accepted`: accepted relations with endpoint state `ok` and in-model flows („gilt“); ' +
    '`open`: proposed and held relations and changed ends too.',
});
export type NetworkInclude = z.infer<typeof NetworkInclude>;

export const ImpactCertainty = z.enum(['holds', 'open']).meta({
  id: 'ImpactCertainty',
  description: '`holds`: reached over „gilt“; `open`: only with open relations.',
});
export type ImpactCertainty = z.infer<typeof ImpactCertainty>;

export const ImpactEntry = z
  .object({
    ref: Ref,
    name: text(),
    distance: z.number().int().min(1).max(MAX_IMPACT_DEPTH),
    certainty: ImpactCertainty,
    /** The smallest `(distance, type, from)` predecessor. */
    via: z.object({
      from: Ref,
      type: NetworkEdgeType,
      relationIds: z.array(RelationId).max(MAX_VIA_RELATIONS),
    }),
  })
  .meta({ id: 'ImpactEntry', description: 'A process an impact reaches.' });
export type ImpactEntry = z.infer<typeof ImpactEntry>;

export const ImpactOpenEnd = z
  .object({ relationId: RelationId, type: RelationType, status: NetworkStatus, atProcess: Ref })
  .meta({
    id: 'ImpactOpenEnd',
    description: 'A live relation with a gone end where the walk would go on („Endpunkt fehlt“).',
  });
export type ImpactOpenEnd = z.infer<typeof ImpactOpenEnd>;

/** „Was betrifft eine Änderung?“ and „Wovon hängt der Prozess ab?“ (M5 §3.2). */
export const NetworkImpact = z
  .object({
    /** Event sequence number the answer reflects. */
    seq: count(),
    process: z.object({ ref: Ref, name: text() }),
    direction: ImpactDirection,
    depth: z.number().int().min(1).max(MAX_IMPACT_DEPTH),
    include: NetworkInclude,
    /** By distance, „gilt“ first, then ref in UTF-16 code units. */
    reached: z.array(ImpactEntry).max(MAX_REACHED),
    reachedCount: count(),
    openEnds: z.array(ImpactOpenEnd).max(MAX_IMPACT_OPEN_ENDS),
    openEndCount: count(),
    /** Hops the reply rule withheld that would have reached a process not reached, or later. */
    withheldByReplyRule: count(),
    /** The walk's budget ran out, or `reached` stopped before 400,000 characters of JSON. */
    truncated: z.boolean(),
  })
  .meta({ id: 'NetworkImpact', description: 'The impact of a change of a process (M5 §3.2).' });
export type NetworkImpact = z.infer<typeof NetworkImpact>;

export const HopStatus = z.enum(['accepted', 'proposed', 'held', 'modelled']).meta({
  id: 'HopStatus',
  description: 'The strongest status among a hop’s relations; `modelled` for an in-model flow.',
});
export type HopStatus = z.infer<typeof HopStatus>;

export const NetworkHop = z
  .object({
    from: Ref,
    to: Ref,
    type: NetworkEdgeType,
    edgeKey: EdgeKey,
    strongestStatus: HopStatus,
    relationIds: z.array(RelationId).max(MAX_HOP_RELATIONS),
    relationCount: count(),
  })
  .meta({ id: 'NetworkHop', description: 'One hop of a path, along an edge’s arrow.' });
export type NetworkHop = z.infer<typeof NetworkHop>;

export const NetworkPath = z
  .object({
    hops: z.array(NetworkHop).min(1).max(MAX_PATH_HOPS),
    /** Some hop has no „gilt“ relation. */
    needsOpen: z.boolean(),
  })
  .meta({ id: 'NetworkPath', description: 'A simple path between two processes.' });
export type NetworkPath = z.infer<typeof NetworkPath>;

export const PathHint = z.enum(['exists-with-open', 'reverse-exists', 'rejected-only']).meta({
  id: 'PathHint',
  description:
    'Why no path was found: one over open relations only (with `include=accepted`), one from ' +
    'the target to the start, or one over rejected relations only.',
});
export type PathHint = z.infer<typeof PathHint>;

/** „Weg suchen“ (M5 §3.3). */
export const NetworkPaths = z
  .object({
    /** Event sequence number the answer reflects. */
    seq: count(),
    from: z.object({ ref: Ref, name: text() }),
    to: z.object({ ref: Ref, name: text() }),
    maxHops: z.number().int().min(1).max(MAX_PATH_HOPS),
    include: NetworkInclude,
    /** By hops, then their ref sequence, then their types. */
    paths: z.array(NetworkPath).max(MAX_PATHS),
    /** Every simple path found within `maxHops`; a minimum when not `complete`. */
    pathCount: count(),
    /** `false` when the search's budget ran out. */
    complete: z.boolean(),
    hint: orNull(PathHint),
  })
  .meta({ id: 'NetworkPaths', description: 'End-to-end paths between two processes (M5 §3.3).' });
export type NetworkPaths = z.infer<typeof NetworkPaths>;

/** Query of `GET …/network`. */
export const NetworkQuery = z.object({
  /** A process ref: the process, its direct neighbours and its edges. */
  focus: Ref.optional(),
});
export type NetworkQuery = z.infer<typeof NetworkQuery>;

/** Query of `GET …/network/impact`. */
export const NetworkImpactQuery = z.object({
  process: Ref,
  direction: ImpactDirection.default('dependents'),
  depth: z.coerce.number().int().min(1).max(MAX_IMPACT_DEPTH).default(DEFAULT_IMPACT_DEPTH),
  include: NetworkInclude.default('open'),
});
export type NetworkImpactQuery = z.infer<typeof NetworkImpactQuery>;

/** Query of `GET …/network/paths`. */
export const NetworkPathsQuery = z.object({
  from: Ref,
  to: Ref,
  maxHops: z.coerce.number().int().min(1).max(MAX_PATH_HOPS).default(DEFAULT_MAX_HOPS),
  include: NetworkInclude.default('open'),
});
export type NetworkPathsQuery = z.infer<typeof NetworkPathsQuery>;
