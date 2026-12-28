/**
 * The process network's reads (M5 §2.7, §2.8, §3.2, §3.3): `getProcessNetwork`,
 * `getNetworkImpact` and `traceNetworkPaths`. One REPEATABLE READ snapshot reads the stored head
 * state (no BPMN, no candidate pass); the pure core of `@analyzr/relations` projects it after the
 * snapshot has ended, and {@link NetworkMemo} keeps the result per project until its next event.
 */
import { createHash } from 'node:crypto';

import type {
  ImpactDirection,
  NetworkImpact,
  NetworkInclude,
  NetworkPaths,
  NetworkReadTooLarge,
  ProcessNetwork,
  ProjectId,
  Ref,
} from '@analyzr/contracts';
import {
  MAX_NETWORK_MODELS,
  MAX_NETWORK_RELATIONS,
  impactOf,
  networkLayoutInput,
  networkOverview,
  projectNetwork,
  tracePaths,
  type NetworkBounds,
  type NetworkFinding,
  type NetworkGraph,
  type NetworkInput,
} from '@analyzr/relations';

import type { Actor } from '../actor.ts';
import { DomainError } from '../errors.ts';
import { visibleFindings } from '../findings.ts';
import { policy } from '../policy.ts';
import type { ProjectRecord, Tx } from '../ports.ts';
import type { UseCaseDeps } from './deps.ts';

/**
 * Version of the network's projection: part of the memo key and of the ETag
 * (`"s<seq>-n<NETWORK_VERSION>"`, M5 §2.8). Bump it with every change that answers the same stored
 * state differently (`test/unit/network.test.ts` pins the answers on the event-253 fixture to
 * it), so a client's cached answer misses after the deploy.
 */
export const NETWORK_VERSION = 1;

/** Projects the memo keeps at most. */
export const NETWORK_MEMO_PROJECTS = 64;
/** Bytes the memo keeps at most, all entries together (counted as {@link NetworkEntry.bytes}). */
export const NETWORK_MEMO_BYTES = 64 * 1024 * 1024;
/** No entry above it: such a project's answers are computed per request and not kept. */
export const NETWORK_MEMO_ENTRY_BYTES = 8 * 1024 * 1024;

/** What a project's state projects to, once per `seq`. */
export interface NetworkEntry {
  /** `${seq} ${NETWORK_VERSION}`. */
  readonly key: string;
  readonly projectId: ProjectId;
  readonly seq: number;
  /** Past a read bound the only answer of every route; then the rest is `null`. */
  readonly readTooLarge: NetworkReadTooLarge | null;
  readonly overview: ProcessNetwork | null;
  /** The label-free graph `?focus=`, impact and paths walk. */
  readonly graph: NetworkGraph | null;
  /** The snapshot, for `?focus=`; `null` in a kept entry it would push past the entry bound. */
  readonly input: NetworkInput | null;
  /** The answer's and the input's JSON lengths plus the graph's bytes ({@link graphBytes}). */
  readonly bytes: number;
  readonly inputBytes: number;
}

/**
 * V8's sizes rounded up, for {@link graphBytes}: an object with its few fields, a `Map` entry
 * with its hash slot, an array slot, and a string's header (its characters count two bytes each).
 */
const OBJECT_BYTES = 64;
const MAP_ENTRY_BYTES = 48;
const SLOT_BYTES = 8;
const STRING_BYTES = 24;
/** Adjacencies a graph builds at most beside it: four orientations times three walk modes. */
const ADJACENCY_KINDS = 12;

const stringBytes = (s: string): number => STRING_BYTES + 2 * s.length;

/**
 * The bytes a {@link NetworkGraph} holds, counted from its parts (§9 "S1 as delivered" hands this
 * on: a JSON length sees neither its Maps nor the compressed adjacency in a WeakMap beside it):
 * its nodes and their index, its edges with their relation ids, its open ends and legs, and every
 * adjacency impact and paths may build, each an `Int32Array` of `nodes + 1` offsets and two of one
 * step per edge. An upper bound: ids shared with the input count again.
 */
export function graphBytes(graph: NetworkGraph): number {
  let bytes = 0;
  for (const node of graph.nodes) {
    bytes += OBJECT_BYTES + stringBytes(node.ref) + stringBytes(node.name) + MAP_ENTRY_BYTES;
  }
  for (const edge of graph.edges) {
    bytes += 5 * OBJECT_BYTES + stringBytes(edge.key);
    for (const ids of [edge.holdingIds, edge.liveIds, edge.rejectedIds]) {
      for (const id of ids) bytes += SLOT_BYTES + stringBytes(id);
    }
    bytes += SLOT_BYTES * edge.liveStatuses.length;
  }
  for (const end of graph.openEnds) bytes += OBJECT_BYTES + stringBytes(end.relationId);
  bytes += MAP_ENTRY_BYTES * graph.legs.size;
  const adjacency = 2 * OBJECT_BYTES + 4 * (graph.nodes.length + 1) + 8 * graph.edges.length;
  return bytes + ADJACENCY_KINDS * adjacency;
}

/**
 * The network per project (M5 §2.8): a least-recently-used map of {@link NETWORK_MEMO_PROJECTS}
 * projects, keyed like `SummaryMemo` by `lastSeq` (every write appends an event, so a hit is
 * exact) and the projection's version, bounded to {@link NETWORK_MEMO_BYTES} in all and
 * {@link NETWORK_MEMO_ENTRY_BYTES} per entry. An entry that the snapshot would push past its bound
 * is kept without it (`?focus=` then reads again); one past it without the snapshot is not kept.
 */
export class NetworkMemo {
  private readonly entries = new Map<ProjectId, NetworkEntry>();
  private readonly projects: number;
  private readonly maxBytes: number;
  private readonly maxEntryBytes: number;
  private held = 0;

  constructor(limits: { projects?: number; bytes?: number; entryBytes?: number } = {}) {
    this.projects = limits.projects ?? NETWORK_MEMO_PROJECTS;
    this.maxBytes = limits.bytes ?? NETWORK_MEMO_BYTES;
    this.maxEntryBytes = limits.entryBytes ?? NETWORK_MEMO_ENTRY_BYTES;
  }

  /** The bytes the kept entries count. */
  get bytes(): number {
    return this.held;
  }

  /** The projects kept. */
  get size(): number {
    return this.entries.size;
  }

  get(projectId: ProjectId, key: string): NetworkEntry | undefined {
    const hit = this.entries.get(projectId);
    if (hit?.key !== key) return undefined;
    this.entries.delete(projectId);
    this.entries.set(projectId, hit);
    return hit;
  }

  /**
   * Keeps the entry (or it without its snapshot) when it fits, in place of the project's older
   * one; returns what was kept. A request that read an older seq than the kept entry's keeps
   * nothing: requests finish in any order.
   */
  set(entry: NetworkEntry): NetworkEntry | null {
    const newer = this.entries.get(entry.projectId);
    if (newer !== undefined && newer.seq > entry.seq) return null;
    this.drop(entry.projectId);
    let kept: NetworkEntry | null = entry;
    if (entry.bytes > this.maxEntryBytes) {
      const bare = { ...entry, input: null, bytes: entry.bytes - entry.inputBytes, inputBytes: 0 };
      kept = bare.bytes > this.maxEntryBytes ? null : bare;
    }
    if (kept === null) return null;
    this.entries.set(entry.projectId, kept);
    this.held += kept.bytes;
    while (this.entries.size > this.projects || this.held > this.maxBytes) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.drop(oldest);
    }
    return this.entries.get(entry.projectId) ?? null;
  }

  private drop(projectId: ProjectId): void {
    const old = this.entries.get(projectId);
    if (old === undefined) return;
    this.held -= old.bytes;
    this.entries.delete(projectId);
  }
}

/** What one snapshot read: the totals past a read bound, else the whole input. */
export type NetworkSnapshot =
  | { readonly project: SnapshotProject; readonly totals: { models: number; relations: number } }
  | { readonly project: SnapshotProject; readonly input: NetworkInput };
type SnapshotProject = Pick<ProjectRecord, 'id' | 'lastSeq'>;

/**
 * M5 §2.7's reads, each with a row bound: the live models and the non-obsolete relations one row
 * past their bounds (past either, both totals from a count and nothing else), then the stored
 * findings as `visibleFindings` lets them through (`claim-bound` left out, §9 D3) and
 * `headTopology` for the relations' ends and the findings' refs.
 */
async function readSnapshot(tx: Tx, project: ProjectRecord): Promise<NetworkSnapshot> {
  const models = await tx.models.list(project.id, { limit: MAX_NETWORK_MODELS + 1 });
  const relations =
    models.length > MAX_NETWORK_MODELS
      ? []
      : await tx.relations.list(project.id, {}, { limit: MAX_NETWORK_RELATIONS + 1 });
  if (models.length > MAX_NETWORK_MODELS || relations.length > MAX_NETWORK_RELATIONS) {
    const totals = {
      models: await tx.models.count(project.id),
      relations: await tx.relations.countLive(project.id),
    };
    return { project, totals };
  }
  const findings: NetworkFinding[] = visibleFindings(await tx.findings.list(project.id), relations)
    .filter((f) => f.kind !== 'claim-bound')
    .map((f) => ({ kind: f.kind, refs: f.refs }));
  const ends = new Set<string>();
  for (const r of relations) {
    ends.add(r.fromRef);
    ends.add(r.toRef);
  }
  for (const f of findings) for (const ref of f.refs) ends.add(ref);
  const topology = await tx.facts.headTopology(project.id, [...ends]);
  return {
    project,
    input: {
      models: models.map((m) => ({
        id: m.id,
        key: m.key,
        name: m.name,
        stage: m.stage,
        processes: m.processes,
      })),
      relations: relations.map((r) => ({
        id: r.id,
        type: r.type,
        fromRef: r.fromRef,
        toRef: r.toRef,
        status: r.status,
        endpointState: r.endpointState,
        tier: r.tier,
        confidence: r.confidence,
      })),
      topology,
      findings,
    },
  };
}

/**
 * A contract type as the pure core gives it: every field `readonly`, and its typed ids plain
 * strings (the core reads them from the store as such).
 */
type Core<T> = T extends `${'prj' | 'mdl' | 'rel'}_${string}`
  ? string
  : T extends readonly (infer U)[]
    ? readonly Core<U>[]
    : T extends object
      ? { readonly [K in keyof T]: Core<T[K]> }
      : T;

/**
 * An answer of the pure core as the contract's type: checked field by field, but for the ids'
 * prefixes, which the store's ids carry (the schemas' parse in the route tests checks them).
 */
const wire = <T>(value: Core<T>): T => value as T;

/** SHA-256 of the canonical layout input (M5 §2.8): the web reuses a layout while it stays. */
function graphKeyOf(graph: NetworkGraph): string {
  return createHash('sha256').update(networkLayoutInput(graph)).digest('hex');
}

/**
 * Projects a snapshot: the CPU work after the snapshot has ended (M5 §2.7 step 3), the overview
 * and the graph from one resolution. `bounds`: tests lift the overview's.
 */
export function projectSnapshot(
  snapshot: NetworkSnapshot,
  bounds?: Partial<NetworkBounds>,
): NetworkEntry {
  const { project } = snapshot;
  const key = `${project.lastSeq} ${NETWORK_VERSION}`;
  const base = { key, projectId: project.id, seq: project.lastSeq };
  if ('totals' in snapshot) {
    const readTooLarge = { projectId: project.id, seq: project.lastSeq, tooLarge: snapshot.totals };
    const bytes = JSON.stringify(readTooLarge).length;
    return {
      ...base,
      readTooLarge,
      overview: null,
      graph: null,
      input: null,
      bytes,
      inputBytes: 0,
    };
  }
  const { input } = snapshot;
  const projected = networkOverview(input, bounds);
  // The snapshot's reads stop one row past the read bounds, so it never answers past one here.
  if (!('overview' in projected)) {
    throw new Error('network: a snapshot within the read bounds projected past one');
  }
  const { overview: body, graph } = projected;
  const overview = wire<ProcessNetwork>({
    projectId: project.id,
    seq: project.lastSeq,
    graphKey: graphKeyOf(graph),
    ...body,
  });
  const inputBytes = JSON.stringify(input).length;
  const bytes = JSON.stringify(overview).length + graphBytes(graph) + inputBytes;
  return { ...base, readTooLarge: null, overview, graph, input, bytes, inputBytes };
}

function notInNetwork(ref: Ref): DomainError {
  return new DomainError('not-found', `no process of a live model has the ref ${ref}`);
}

/** The project's entry, and the snapshot `?focus=` projects from when it was asked for. */
interface Projection {
  readonly entry: NetworkEntry;
  readonly input: NetworkInput | null;
}

/** A cold read in flight: requests that read the same `seq` wait for it (M5 §9 "S3" D10). */
interface Flight {
  readonly key: string;
  readonly projection: Promise<Projection>;
}

export function networkUseCases(deps: UseCaseDeps, memo = new NetworkMemo()) {
  const flights = new Map<ProjectId, Flight>();

  /**
   * The project's entry: one snapshot with the policy check and the project row first, which on a
   * memo hit is all it reads. `withInput`: `?focus=` needs the snapshot, which an entry past the
   * entry bound does not keep, so it reads the snapshot again then and projects nothing but the
   * focus. A cold read of a project and `seq` runs once: a request that finds one in flight waits
   * for it, outside its transaction, so a burst of requests (a new `seq`, a project whose entry
   * the memo does not keep) costs one snapshot and one projection.
   */
  async function projectionFor(
    actor: Actor,
    projectRef: string,
    withInput: boolean,
  ): Promise<Projection> {
    let lead: (Flight & { projectId: ProjectId } & PromiseWithResolvers<Projection>) | undefined;
    try {
      const read = await deps.store.read(
        async (
          tx,
        ): Promise<
          | { hit: NetworkEntry }
          | { wait: Promise<Projection> }
          | { snapshot: NetworkSnapshot; bare: NetworkEntry | undefined }
        > => {
          const { project } = await policy.require(tx, actor, 'read', projectRef);
          const key = `${project.lastSeq} ${NETWORK_VERSION}`;
          const hit = memo.get(project.id, key);
          if (
            hit !== undefined &&
            (!withInput || hit.input !== null || hit.readTooLarge !== null)
          ) {
            return { hit };
          }
          const flying = flights.get(project.id);
          if (flying !== undefined && flying.key === key && flying !== lead) {
            return { wait: flying.projection };
          }
          if (lead === undefined) {
            const resolvers = Promise.withResolvers<Projection>();
            // Nobody may wait for it; its error reaches the leading request anyway.
            resolvers.promise.catch(() => undefined);
            lead = { ...resolvers, key, projection: resolvers.promise, projectId: project.id };
          }
          flights.set(project.id, lead);
          return { snapshot: await readSnapshot(tx, project), bare: hit };
        },
      );
      if ('hit' in read) return { entry: read.hit, input: read.hit.input };
      if ('wait' in read) return await read.wait;
      if (lead === undefined) throw new Error('network: a snapshot without its flight');
      const { snapshot, bare } = read;
      let projection: Projection;
      if (bare !== undefined && 'input' in snapshot) {
        // The kept entry without its snapshot: the same seq, so only the snapshot is new.
        projection = { entry: bare, input: snapshot.input };
      } else {
        const entry = projectSnapshot(snapshot);
        memo.set(entry);
        projection = { entry, input: entry.input };
      }
      lead.resolve(projection);
      return projection;
    } catch (error) {
      lead?.reject(error);
      throw error;
    } finally {
      if (lead !== undefined && flights.get(lead.projectId) === lead) {
        flights.delete(lead.projectId);
      }
    }
  }

  return {
    /**
     * The process network (M5 §2.6), or with `focus` a process, its direct neighbours and its
     * edges; past a read bound only the totals. 404 when `focus` is not a process of a live model.
     */
    async getProcessNetwork(
      actor: Actor,
      projectRef: string,
      query: { focus?: Ref | undefined } = {},
    ): Promise<ProcessNetwork | NetworkReadTooLarge> {
      const { focus } = query;
      const { entry, input } = await projectionFor(actor, projectRef, focus !== undefined);
      if (entry.readTooLarge !== null) return entry.readTooLarge;
      const { overview } = entry;
      if (overview === null) throw new Error('network: an entry without its overview');
      if (focus === undefined) return overview;
      if (input === null) throw new Error('network: a focus without the snapshot');
      const body = projectNetwork(input, { focus });
      if (body === null) throw notInNetwork(focus);
      if (!('nodes' in body)) throw new Error('network: a focus past a read bound');
      return wire<ProcessNetwork>({
        projectId: entry.projectId,
        seq: entry.seq,
        graphKey: overview.graphKey,
        ...body,
      });
    },

    /** „Betroffene“ and „Abhängigkeiten“ of a process (M5 §3.2); 404 for an unknown one. */
    async getNetworkImpact(
      actor: Actor,
      projectRef: string,
      query: { process: Ref; direction: ImpactDirection; depth: number; include: NetworkInclude },
    ): Promise<NetworkImpact | NetworkReadTooLarge> {
      const { entry } = await projectionFor(actor, projectRef, false);
      if (entry.readTooLarge !== null) return entry.readTooLarge;
      if (entry.graph === null) throw new Error('network: an entry without a graph');
      const impact = impactOf(entry.graph, query);
      if (impact === null) throw notInNetwork(query.process);
      return wire<NetworkImpact>({ seq: entry.seq, ...impact });
    },

    /** „Weg suchen“ (M5 §3.3); 404 when `from` or `to` is not a process of a live model. */
    async traceNetworkPaths(
      actor: Actor,
      projectRef: string,
      query: { from: Ref; to: Ref; maxHops: number; include: NetworkInclude },
    ): Promise<NetworkPaths | NetworkReadTooLarge> {
      const { entry } = await projectionFor(actor, projectRef, false);
      if (entry.readTooLarge !== null) return entry.readTooLarge;
      const { graph } = entry;
      if (graph === null) throw new Error('network: an entry without a graph');
      const paths = tracePaths(graph, query);
      if (paths === null) {
        throw notInNetwork(graph.nodeIndex.has(query.from) ? query.to : query.from);
      }
      return wire<NetworkPaths>({ seq: entry.seq, ...paths });
    },
  };
}
