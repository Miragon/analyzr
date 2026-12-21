/**
 * Helpers of the process network's tests (M5 S3): the pure core's answers over a project's
 * stored state read without `headTopology` (the whole head facts through `networkTopology`), the
 * event-253 fixture of `@analyzr/relations`, and a way to put a fixture's relations and findings
 * in place of a project's own. Synthetic data and the dev landscape only.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import type { FindingKind, ProjectId, Ref } from '@analyzr/contracts';
import {
  networkGraph,
  networkLayoutInput,
  networkTopology,
  projectNetwork,
  type NetworkGraph,
  type NetworkInput,
  type NetworkRelation,
  type NetworkTopology,
} from '@analyzr/relations';

import type { Db } from '../../src/db/client.ts';
import { createStore } from '../../src/db/store.ts';
import { visibleFindings } from '../../src/domain/findings.ts';

/** The event-253 fixture of `@analyzr/relations` (`nordwind-handel` of the demo, M5 §6.2). */
export interface NordwindDemo253 extends NetworkInput {
  readonly seq: number;
}

export function loadNordwindDemo253(): NordwindDemo253 {
  const file = new URL(
    '../../../../packages/relations/test/fixtures/nordwind-demo-253.json',
    import.meta.url,
  );
  return JSON.parse(readFileSync(file, 'utf8')) as NordwindDemo253;
}

export const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

/** JSON's view of a value: what a client reads (no `undefined` members). */
export const asJson = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** A topology in one order, so two reads compare whatever order their rows came in. */
export function sortedTopology(t: NetworkTopology): NetworkTopology {
  const key = (row: object) => JSON.stringify(row);
  return {
    facts: [...t.facts].sort((a, b) => byText(key(a), key(b))),
    pools: [...t.pools].sort((a, b) => byText(key(a), key(b))),
    elements: [...t.elements].sort((a, b) => byText(key(a), key(b))),
    messageFlows: [...t.messageFlows].sort((a, b) => byText(key(a), key(b))),
  };
}

/** The ends `headTopology` gets: the relations' ends and the findings' refs. */
export function endsOf(input: Pick<NetworkInput, 'relations' | 'findings'>): string[] {
  const ends = new Set<string>();
  for (const r of input.relations) {
    ends.add(r.fromRef);
    ends.add(r.toRef);
  }
  for (const f of input.findings) for (const ref of f.refs) ends.add(ref);
  return [...ends];
}

export interface PureNetwork {
  projectId: ProjectId;
  seq: number;
  input: NetworkInput;
  graph: NetworkGraph;
  graphKey: string;
}

/**
 * A project's network input as the pure core reads it, without `headTopology`: the live models,
 * the non-obsolete relations, the visible findings but `claim-bound`, and `networkTopology` over
 * the whole head facts.
 */
export async function pureNetwork(db: Db, projectRef: string): Promise<PureNetwork> {
  const store = createStore(db);
  const { projectId, seq, input } = await store.read(async (tx) => {
    const project = await tx.projects.findByRef(projectRef);
    if (!project) throw new Error(`no project ${projectRef}`);
    const models = await tx.models.list(project.id, { limit: 100_000 });
    const relations = await tx.relations.list(project.id, {}, { limit: 100_000 });
    const findings = visibleFindings(await tx.findings.list(project.id), relations)
      .filter((f) => f.kind !== 'claim-bound')
      .map((f) => ({ kind: f.kind, refs: f.refs }));
    const projectFacts = await tx.facts.headProjectFacts(project.id);
    const input: NetworkInput = {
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
      topology: networkTopology(projectFacts, relations, findings),
      findings,
    };
    return { projectId: project.id, seq: project.lastSeq, input };
  });
  const graph = networkGraph(input);
  if (!('nodes' in graph)) throw new Error(`${projectRef} is past a read bound`);
  return { projectId, seq, input, graph, graphKey: sha256(networkLayoutInput(graph)) };
}

/** The overview (or with `focus` the focus view) the route must answer, as JSON. */
export function expectedNetwork(pure: PureNetwork, focus?: Ref): unknown {
  const body = projectNetwork(pure.input, focus === undefined ? {} : { focus });
  return asJson({ projectId: pure.projectId, seq: pure.seq, graphKey: pure.graphKey, ...body });
}

/**
 * Puts `relations` and `findings` in place of the project's own, written as stored rows without
 * an event (so call it before the project's network is read): a relation on the natural key of
 * one of the project's takes its row, every other row of the project becomes obsolete (assertions
 * are append-only), the rest are inserted with their ids.
 */
export async function replaceRelations(
  db: Db,
  projectId: ProjectId,
  relations: readonly NetworkRelation[],
  findings: readonly { kind: FindingKind; refs: readonly Ref[] }[],
): Promise<void> {
  await createStore(db).write(async (tx) => {
    const own = await tx.relations.all(projectId);
    const byKey = new Map(own.map((r) => [`${r.type}|${r.fromRef}|${r.toRef}`, r]));
    const taken = new Set<string>();
    const fresh: NetworkRelation[] = [];
    const patches = [];
    for (const r of relations) {
      const row = byKey.get(`${r.type}|${r.fromRef}|${r.toRef}`);
      if (row === undefined) {
        fresh.push(r);
        continue;
      }
      taken.add(row.id);
      const { status, endpointState, tier, confidence } = r;
      patches.push({ id: row.id, patch: { status, endpointState, tier, confidence } });
    }
    for (const r of own) {
      if (!taken.has(r.id)) patches.push({ id: r.id, patch: { status: 'obsolete' as const } });
    }
    for (const p of patches) await tx.relations.update(projectId, p.id, p.patch);
    await tx.relations.insertMany(
      fresh.map((r) => ({
        ...r,
        id: r.id as `rel_${string}`,
        projectId,
        version: 1,
        attrs: {},
        fromFp: null,
        toFp: null,
      })),
    );
    await tx.findings.replace(
      projectId,
      findings.map((f) => ({ kind: f.kind, refs: [...f.refs], detail: 'fixture' })),
    );
  });
}
