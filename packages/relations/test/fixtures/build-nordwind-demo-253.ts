// Builds test/fixtures/nordwind-demo-253.json, the event-253 fixture of the
// process network (M5 §6.2), from the M5 prototype's data: the public demo's
// `nordwind-handel` read as the visitor at event 253 (M5 §11). It keeps only
// what the network reads, reduced: no rationales, no agent questions, no
// documentation, no attributes but the ones `headTopology` reads; plus the
// chain `main`'s steps (id, parent, rank) and placements (process, step,
// status) for the step filter (S6). It imports nothing from eval-tools.
//
//   node packages/relations/test/fixtures/build-nordwind-demo-253.ts <data dir> [graph.json]
//
// <data dir> holds landscape.json (`GET …/landscape`), facts/all.json (each
// model's head facts by model key), vc-main.json (`GET …/value-chains/main`)
// and placements.json (`GET …/value-chains/main/placements`). With the
// prototype's graph.json, every relation's processes and every placement are
// checked against it.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { ModelFacts, ProcessInfo, ProjectFacts, Ref } from '@analyzr/contracts';

import { compareStrings } from '../../src/order.ts';
import { networkTopology, projectNetwork } from '../../src/network/project.ts';
import type { NetworkInput, NetworkModel, NetworkRelation } from '../../src/network/types.ts';
import type { NordwindDemo253 } from './nordwind-demo-253.ts';

interface LandscapeJson {
  seq: number;
  models: (Omit<NetworkModel, 'processes'> & { processes: ProcessInfo[] })[];
  relations: (Omit<NetworkRelation, 'fromRef' | 'toRef'> & { from: Ref; to: Ref })[];
  findings: { kind: NetworkInput['findings'][number]['kind']; refs: Ref[] }[];
}

interface GraphJson {
  project: { key: string; seq: number };
  processes: { id: string; placements?: { stepId: string; status: string }[] }[];
  relations: { id: string; from: string; to: string }[];
}

const [dataDir, graphFile] = process.argv.slice(2);
if (dataDir === undefined) {
  console.error('usage: build-nordwind-demo-253.ts <data dir> [graph.json]');
  process.exit(2);
}
const read = <T>(file: string): T => JSON.parse(readFileSync(file, 'utf8')) as T;

const landscape = read<LandscapeJson>(path.join(dataDir, 'landscape.json'));
const facts = read<Record<string, { facts: ModelFacts }>>(path.join(dataDir, 'facts', 'all.json'));
const chain = read<{ steps: { elementId: string; parentId: string | null; rank: number }[] }>(
  path.join(dataDir, 'vc-main.json'),
);
const placements = read<{
  items: { process: Ref; elementId: string; status: 'accepted' | 'proposed' | 'held' }[];
  nextCursor: string | null;
}>(path.join(dataDir, 'placements.json'));
if (placements.nextCursor !== null) throw new Error('placements.json is only the first page');

const models: NetworkModel[] = landscape.models
  .map((m) => ({
    id: m.id,
    key: m.key,
    name: m.name,
    stage: m.stage,
    processes: m.processes
      .map((p) => ({
        ref: p.ref,
        processId: p.processId,
        name: p.name,
        participantName: p.participantName,
        isExecutable: p.isExecutable,
      }))
      .sort((a, b) => compareStrings(a.ref, b.ref)),
  }))
  .sort((a, b) => compareStrings(a.key, b.key));
const relations: NetworkRelation[] = landscape.relations
  .map((r) => ({
    id: r.id,
    type: r.type,
    fromRef: r.from,
    toRef: r.to,
    status: r.status,
    endpointState: r.endpointState,
    tier: r.tier,
    confidence: r.confidence,
  }))
  .sort((a, b) => compareStrings(a.id, b.id));
// `GET …/landscape` lists the stored findings as `visibleFindings` filters them, and `claim-bound`.
const findings = landscape.findings
  .filter((f) => f.kind !== 'claim-bound')
  .map((f) => ({ kind: f.kind, refs: [...f.refs].sort(compareStrings) }))
  .sort((a, b) => compareStrings(a.kind, b.kind) || compareStrings(a.refs[0]!, b.refs[0]!));

const projectFacts: ProjectFacts = {
  models: models.map((m) => {
    const model = facts[m.key]?.facts;
    if (model === undefined) throw new Error(`no facts for ${m.key}`);
    return model;
  }),
};
const topology = networkTopology(projectFacts, relations, findings);
const input: NetworkInput = {
  models,
  relations,
  topology: {
    facts: [...topology.facts].sort(
      (a, b) =>
        compareStrings(a.modelKey, b.modelKey) ||
        compareStrings(a.elementId, b.elementId) ||
        compareStrings(a.kind, b.kind),
    ),
    pools: [...topology.pools].sort(
      (a, b) => compareStrings(a.modelKey, b.modelKey) || compareStrings(a.processId, b.processId),
    ),
    elements: [...topology.elements].sort(
      (a, b) =>
        compareStrings(a.modelKey, b.modelKey) ||
        compareStrings(a.elementId, b.elementId) ||
        compareStrings(a.processId, b.processId),
    ),
    messageFlows: [...topology.messageFlows].sort((a, b) => compareStrings(a.ref, b.ref)),
  },
  findings,
};

const fixture: NordwindDemo253 = {
  about:
    'nordwind-handel of the public demo at event 253, read as the visitor (M5 §11); built by ' +
    'build-nordwind-demo-253.ts, do not edit',
  seq: landscape.seq,
  ...input,
  valueChain: {
    steps: chain.steps
      .map((s) => ({ id: s.elementId, parent: s.parentId, rank: s.rank }))
      .sort((a, b) => compareStrings(a.id, b.id)),
    placements: placements.items
      .map((p) => ({ process: p.process, step: p.elementId, status: p.status }))
      .sort((a, b) => compareStrings(a.process, b.process) || compareStrings(a.step, b.step)),
  },
};

if (graphFile !== undefined) {
  const graph = read<GraphJson>(graphFile);
  if (graph.project.key !== 'nordwind-handel' || graph.project.seq !== landscape.seq) {
    throw new Error('graph.json is not nordwind-handel at the same event');
  }
  const network = projectNetwork(input);
  if (network === null || !('nodes' in network)) throw new Error('no network');
  const ends = new Map<string, string>();
  for (const edge of network.edges) {
    for (const m of edge.relations) ends.set(m.id, `${edge.from} > ${edge.to}`);
  }
  const wrong = graph.relations.filter((r) => ends.get(r.id) !== `${r.from} > ${r.to}`);
  if (wrong.length > 0 || graph.relations.length !== relations.length) {
    throw new Error(`relations differ from graph.json: ${wrong.map((r) => r.id).join(', ')}`);
  }
  const expected = graph.processes
    .flatMap((p) => (p.placements ?? []).map((pl) => `${p.id} ${pl.stepId} ${pl.status}`))
    .sort(compareStrings);
  const actual = fixture.valueChain.placements
    .map((p) => `${p.process} ${p.step} ${p.status}`)
    .sort(compareStrings);
  if (JSON.stringify(expected) !== JSON.stringify(actual)) {
    throw new Error('placements differ from graph.json');
  }
  console.log(
    `checked against graph.json: ${relations.length} of ${graph.relations.length} relations, ` +
      `${actual.length} of ${expected.length} placements`,
  );
}

const out = fileURLToPath(new URL('nordwind-demo-253.json', import.meta.url));
writeFileSync(out, `${JSON.stringify(fixture, null, 2)}\n`);
console.log(
  `${out}: ${models.length} models, ${relations.length} relations, ` +
    `${input.topology.facts.length} topology facts, ` +
    `${input.topology.elements.length} placed elements, ` +
    `${input.topology.messageFlows.length} message flows, ` +
    `${findings.length} findings, ${fixture.valueChain.steps.length} steps, ` +
    `${fixture.valueChain.placements.length} placements`,
);
