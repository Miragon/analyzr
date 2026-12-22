// eval:network (M5 §6.1, S2): the readability check of the process network's layout.
//
//   pnpm eval:network                (from the repository root)
//   node src/network.ts [--dev] [--grid] [--placement <strategy>] [landscape ...]
//
// For every scored landscape: its split from landscape.yaml (loadLandscapeMeta), its models
// through loadModels and extractFacts (never loadLandscape, which parses expected.yaml), the
// network of the rule tier (runRules: the accepted calls and the key-tier proposals) through
// projectNetwork, laid out by the product's own code, @analyzr/contracts/network-layout, with
// elkjs in a worker thread (network-elk.ts). On nordwind-handel also the committed event-253
// fixture (packages/relations/test/fixtures), compared with the prototype's edge length; on every
// landscape but the holdout a stress variant with every generateCandidates pair as a proposal,
// reported and not gated, under a time limit of its own. Then synthetic landscapes at the overview
// cap's edges, which pin the layout time. Checks (gated): G1 to G6 and determinism; the three
// ratios of NETWORK_HEADLINES per landscape. Console only while M6 §7 freezes the committed
// reports. The console shows a holdout landscape (split `holdout`) as its headline view only
// (holdout.ts).
//
// Dev flags, never needed by the gate: `--dev` leaves out every holdout-split landscape (read
// from landscape.yaml before any model), `--grid` runs the synthetic grid the overview cap was
// derived from, `--placement` lays out with another ELK node placement (the comparison of M5 §11).
// Exit codes: 0 pass, 1 a gated check failed, 2 a usage error.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import type { Candidate, DerivedRelation, ProjectFacts, Tier } from '@analyzr/contracts';
import {
  EDGE_END_TOLERANCE,
  FOCUS_MIN_SCALE,
  FOCUS_READABLE_SHARE,
  NETWORK_OVERVIEW_CAP,
  NETWORK_VIEWPORTS,
  OVERVIEW_MIN_SCALE,
  aboveOverviewCap,
  edgeLength,
  edgesOffTheirBoxes,
  edgesThroughForeignBoxes,
  elkGraph,
  fitScale,
  networkGeometry,
  overlappingPairs,
  overviewFits,
  overviewGraph,
  readableFocusViews,
  type NetworkGeometry,
  type OverviewGraph,
} from '@analyzr/contracts/network-layout';
import {
  generateCandidates,
  networkTopology,
  projectNetwork,
  runRules,
  type NetworkFinding,
  type NetworkInput,
  type NetworkModel,
  type NetworkRelation,
  type ProcessNetworkBody,
} from '@analyzr/relations';

import { CORPUS_DIR, listScoredLandscapes, loadModels } from './corpus.ts';
import {
  NETWORK_HEADLINES,
  gateConsoleLines,
  isHoldout,
  networkHoldoutView,
  viewOf,
  type NetworkHoldoutView,
} from './holdout.ts';
import { extractLandscapeFacts, loadLandscapeMeta } from './landscape.ts';
import { ElkThread, LayoutTimeout } from './network-elk.ts';

export const USAGE =
  'usage: pnpm eval:network [--dev] [--grid] [--placement <strategy>] [landscape ...]\n';

// ------------------------------------------------------------------ thresholds (M5 §6.1, fixed before the first holdout run)

/**
 * G1's idle time (M5 §6.1): the largest gated landscape below the cap, the event-253 fixture (32
 * processes, 56 live edges), laid out as G1 measures it, the fastest of three tries after a
 * warm-up (107, 76 and 70 ms of CPU time on an idle 12-core VM, 2026-12-21).
 */
export const G1_IDLE_MS = 70;
/** G1's budget: at least ten times {@link G1_IDLE_MS} (decision 37), here about 14 times. */
export const G1_BUDGET_MS = 1_000;
/** Wall time a gated layout may take before it counts as failed G1 (its thread is terminated). */
export const GATED_LIMIT_MS = 60_000;
/** Wall time the stress variant may take; past it the console reports `too large`. */
export const STRESS_LIMIT_MS = 20_000;
/** Seeds per size of the grid the overview cap was derived from (`--grid`). */
export const GRID_SEEDS = 16;
/**
 * Seeds per gated synthetic size: the grid's 16 (M5 §9 "S4 as delivered" D1). With the cap at 60
 * edges (decision 46 (2)) the first 8 seeds of 24 / 60 have a median fit of 0.294, all 16 of
 * them 0.302, the figure the owner decided on.
 */
export const SYNTHETIC_SEEDS = GRID_SEEDS;
/**
 * The gated synthetic sizes: the cap's edges among 24, 36 and 48 processes (M5 §11 "Overview
 * cap"). The generator leaves some processes without an edge, so seeds 1 to 16 lay out 23 to 24,
 * 31 to 36 and 42 to 47 processes: the cap's process bound itself is not reached (the console
 * prints the range). G1 to G4 and determinism hold on every seed, G5 on the median of the seeds.
 */
export const SYNTHETIC_GATED: ReadonlyArray<{ processes: number; edges: number }> = [
  { processes: 24, edges: NETWORK_OVERVIEW_CAP.edges },
  { processes: 36, edges: NETWORK_OVERVIEW_CAP.edges },
  { processes: NETWORK_OVERVIEW_CAP.processes, edges: NETWORK_OVERVIEW_CAP.edges },
];
/** The prototype's edge length on event 253 (M5 §11), which the fixture is compared with. */
export const PROTOTYPE_EDGE_LENGTH = 15_603;

/** The committed event-253 fixture (M5 §6.2), `nordwind-handel` only. */
export const FIXTURE_FILE = fileURLToPath(
  new URL('../../../packages/relations/test/fixtures/nordwind-demo-253.json', import.meta.url),
);
/** The landscape the fixture was taken from. */
export const FIXTURE_LANDSCAPE = 'nordwind-handel';

// ------------------------------------------------------------------ inputs

/** The models of a landscape as the network reads them: one per model file, its processes from the facts. */
function modelsOf(facts: ProjectFacts): NetworkModel[] {
  return facts.models.map((m) => ({
    id: m.modelKey,
    key: m.modelKey,
    name: null,
    stage: 'waiting_for_review',
    processes: m.processes,
  }));
}

const TIERS: Readonly<Record<Candidate['basis'], Tier>> = {
  rule: 'rule',
  key: 'key',
  lexical: 'lexical',
  compatible: 'semantic',
};

/** A network input from the landscape's facts and the given relations (endpoint states `ok`). */
function inputOf(
  facts: ProjectFacts,
  relations: readonly NetworkRelation[],
  findings: readonly NetworkFinding[],
): NetworkInput {
  return {
    models: modelsOf(facts),
    relations,
    topology: networkTopology(facts, relations, findings),
    findings,
  };
}

/** The rule-tier variant (gated): the accepted calls and the key-tier proposals of `runRules`, and its findings. */
export function rulesInput(facts: ProjectFacts): NetworkInput {
  const rules = runRules(facts);
  const relations = rules.relations.map((r: DerivedRelation, i): NetworkRelation => ({
    id: `rule-${String(i).padStart(5, '0')}`,
    type: r.type,
    fromRef: r.from,
    toRef: r.to,
    status: r.status,
    endpointState: 'ok',
    tier: r.tier,
    confidence: r.confidence,
  }));
  return inputOf(
    facts,
    relations,
    rules.findings.map((f) => ({ kind: f.kind, refs: f.refs })),
  );
}

/** The stress variant (reported): every `generateCandidates` pair as a proposal. */
export function stressInput(facts: ProjectFacts): NetworkInput {
  const relations = generateCandidates(facts).map((c, i): NetworkRelation => ({
    id: `cand-${String(i).padStart(5, '0')}`,
    type: c.type,
    fromRef: c.from,
    toRef: c.to,
    status: 'proposed',
    endpointState: 'ok',
    tier: TIERS[c.basis],
    confidence: c.score,
  }));
  return inputOf(facts, relations, []);
}

/** The committed event-253 fixture as a network input. */
export async function fixtureInput(file: string = FIXTURE_FILE): Promise<NetworkInput> {
  const fixture = JSON.parse(await readFile(file, 'utf8')) as NetworkInput;
  return {
    models: fixture.models,
    relations: fixture.relations,
    topology: fixture.topology,
    findings: fixture.findings,
  };
}

/**
 * A synthetic landscape (M5 §11 "Scaling"): `processes` models of one process each and `edges`
 * proposed relations between them, seeded and random, 15 % of them into five hubs, of the types
 * call, message and signal, never a self loop and never two of one `(type, from, to)`.
 */
export function syntheticInput(processes: number, edges: number, seed: number): NetworkInput {
  if (edges > 3 * processes * (processes - 1))
    throw new RangeError(`${edges} edges do not fit ${processes} processes`);
  let state = seed * 7919 + 12345;
  const random = () => (state = (state * 1103515245 + 12345) % 2147483648) / 2147483648;
  const keyOf = (i: number) => `synthetic/p${String(i).padStart(4, '0')}`;
  const models: NetworkModel[] = Array.from({ length: processes }, (_, i) => ({
    id: keyOf(i),
    key: keyOf(i),
    name: `Prozess ${i}`,
    stage: 'waiting_for_review',
    processes: [
      {
        ref: `${keyOf(i)}#Process`,
        processId: 'Process',
        name: `Prozess ${i}`,
        participantName: null,
        isExecutable: true,
      },
    ],
  }));
  const types = ['call', 'message', 'signal'] as const;
  const relations: NetworkRelation[] = [];
  const seen = new Set<string>();
  while (relations.length < edges) {
    const from = Math.floor(random() * processes);
    const to =
      random() < 0.15
        ? Math.floor(random() * Math.min(5, processes))
        : Math.floor(random() * processes);
    if (from === to) continue;
    const type = types[Math.floor(random() * types.length)] ?? 'call';
    const key = `${type}|${from}|${to}`;
    if (seen.has(key)) continue;
    seen.add(key);
    relations.push({
      id: `syn-${String(relations.length).padStart(5, '0')}`,
      type,
      fromRef: `${keyOf(from)}#Process`,
      toRef: `${keyOf(to)}#Process`,
      status: 'proposed',
      endpointState: 'ok',
      tier: 'key',
      confidence: 1,
    });
  }
  return {
    models,
    relations,
    topology: { facts: [], pools: [], elements: [], messageFlows: [] },
    findings: [],
  };
}

/** The network answer of an input (the overview, default bounds). */
export function networkOf(input: NetworkInput): ProcessNetworkBody {
  const answer = projectNetwork(input);
  if (answer === null || !('nodes' in answer)) throw new Error('the network is past a read bound');
  return answer;
}

// ------------------------------------------------------------------ checks

export type CheckId = 'G1' | 'G2' | 'G3' | 'G4' | 'G5' | 'G6' | 'determinism';

/** The checks' titles: no numbers, so a holdout's console shows them as they are. */
export const CHECK_TITLES: Readonly<Record<CheckId, string>> = {
  G1: 'G1 layout CPU time within the budget',
  G2: 'G2 no two node boxes overlap',
  G3: 'G3 every edge ends on its own two boxes',
  G4: 'G4 no edge crosses a foreign node box',
  G5: 'G5 the overview fits the desktop canvas, or is above the cap',
  G6: 'G6 focus views readable on desktop and phone',
  determinism: 'two layouts give byte-identical geometry',
};

export interface NetworkCheck {
  id: CheckId;
  title: string;
  pass: boolean;
  /** The measured value, for dev landscapes only (a holdout's view never shows it). */
  value: string;
}

/** A layout measured as G1 measures it: up to three tries, the fastest counting. */
export interface MeasuredLayout {
  geometry: NetworkGeometry;
  /** Each try's CPU time (ms). */
  cpuMs: number[];
  /** Every try gave the same geometry, byte for byte (at least two tries). */
  deterministic: boolean;
}

export type VariantName = 'rules' | 'fixture' | 'stress' | 'synthetic';

/** One laid-out network: its sizes, its drawing's numbers and its checks. */
export interface VariantNetwork {
  variant: VariantName;
  /** A gated variant's failed check fails the run; the stress variant is reported only. */
  gated: boolean;
  /** Processes of the answer, and what the overview lays out. */
  processes: number;
  overview: { processes: number; edges: number };
  aboveCap: boolean;
  /** Past its time limit (`too large`); no drawing. */
  timedOut: boolean;
  drawing: null | {
    width: number;
    height: number;
    fitDesktop: number;
    fitPhone: number;
    edgeLength: number;
    bends: number;
    cpuMs: number[];
    overlaps: number;
    offEnds: number;
    crossing: number;
    deterministic: boolean;
  };
  focus: {
    desktop: { readable: number; processes: number };
    phone: { readable: number; processes: number };
  };
  checks: NetworkCheck[];
  pass: boolean;
}

/** Lays `overview` out up to three times (at least twice, for determinism), as G1 measures it. */
export async function measureLayout(
  elk: ElkThread,
  overview: OverviewGraph,
  options: {
    budgetMs?: number;
    limitMs?: number;
    layoutOptions?: Readonly<Record<string, string>>;
  } = {},
): Promise<MeasuredLayout> {
  const budget = options.budgetMs ?? G1_BUDGET_MS;
  const graph = elkGraph(overview, options.layoutOptions);
  const cpuMs: number[] = [];
  const geometries: string[] = [];
  let geometry: NetworkGeometry | null = null;
  for (let i = 0; i < 3; i++) {
    const run = await elk.run(graph, options.limitMs);
    cpuMs.push(run.cpuMs);
    geometry = networkGeometry(overview, run.result);
    geometries.push(JSON.stringify(geometry));
    const fastest = Math.min(...cpuMs);
    if (i >= 1 && (fastest < budget || run.cpuMs >= 4 * budget)) break;
  }
  if (geometry === null) throw new Error('no layout');
  return { geometry, cpuMs, deterministic: geometries.every((g) => g === geometries[0]) };
}

const ratio = (n: number, d: number) =>
  d === 0 ? '–' : `${n}/${d} (${((100 * n) / d).toFixed(1)} %)`;
const ms = (n: number) => `${n.toFixed(0)} ms`;

/**
 * Lays one variant out and checks it. A gated variant above the overview cap is not laid out
 * (the map draws no overview there): G1 to G5 hold. The stress variant ignores the cap.
 */
export async function evaluateVariant(
  elk: ElkThread,
  variant: VariantName,
  network: ProcessNetworkBody,
  options: {
    gated: boolean;
    limitMs: number;
    budgetMs?: number;
    layoutOptions?: Readonly<Record<string, string>>;
  },
): Promise<VariantNetwork> {
  const budget = options.budgetMs ?? G1_BUDGET_MS;
  const overview = overviewGraph(network);
  const aboveCap = aboveOverviewCap(overview);
  const focus = {
    desktop: readableFocusViews(network, 'desktop'),
    phone: readableFocusViews(network, 'phone'),
  };
  let drawing: VariantNetwork['drawing'] = null;
  let timedOut = false;
  if (!(options.gated && aboveCap) && overview.edges.length > 0) {
    try {
      const measured = await measureLayout(elk, overview, {
        budgetMs: budget,
        limitMs: options.limitMs,
        layoutOptions: options.layoutOptions,
      });
      const g = measured.geometry;
      const { length, bends } = edgeLength(g.edges);
      drawing = {
        width: g.width,
        height: g.height,
        fitDesktop: fitScale(g, NETWORK_VIEWPORTS.desktop),
        fitPhone: fitScale(g, NETWORK_VIEWPORTS.phone),
        edgeLength: length,
        bends,
        cpuMs: measured.cpuMs,
        overlaps: overlappingPairs(g.nodes).length,
        offEnds: edgesOffTheirBoxes(g.edges, g.nodes).length,
        crossing: edgesThroughForeignBoxes(g.edges, g.nodes).length,
        deterministic: measured.deterministic,
      };
    } catch (err) {
      if (!(err instanceof LayoutTimeout)) throw err;
      timedOut = true;
    }
  }
  const notDrawn = drawing === null && !timedOut;
  const why = timedOut
    ? `too large, past ${ms(options.limitMs)}`
    : aboveCap
      ? 'above the overview cap, not drawn'
      : 'no live edge, not drawn';
  const fastest = drawing === null ? null : Math.min(...drawing.cpuMs);
  const readableShare = (r: { readable: number; processes: number }) =>
    r.processes === 0 || r.readable / r.processes >= FOCUS_READABLE_SHARE;
  const checks: NetworkCheck[] = [
    {
      id: 'G1',
      pass: notDrawn || (fastest !== null && fastest <= budget),
      value:
        fastest === null
          ? why
          : `${ms(fastest)} (budget ${ms(budget)}; tries ${drawing?.cpuMs.map(ms).join(', ')})`,
    },
    {
      id: 'G2',
      pass: !timedOut && (drawing?.overlaps ?? 0) === 0,
      value: drawing === null ? why : `${drawing.overlaps} overlapping pairs`,
    },
    {
      id: 'G3',
      pass: !timedOut && (drawing?.offEnds ?? 0) === 0,
      value:
        drawing === null
          ? why
          : `${drawing.offEnds} edges with an end more than ${EDGE_END_TOLERANCE} px off its box`,
    },
    {
      id: 'G4',
      pass: !timedOut && (drawing?.crossing ?? 0) === 0,
      value: drawing === null ? why : `${drawing.crossing} edges through a foreign box`,
    },
    {
      id: 'G5',
      pass: aboveCap || (!timedOut && (drawing === null || overviewFits(drawing))),
      value: aboveCap
        ? `above the overview cap (${overview.nodes.length} processes, ${overview.edges.length} edges)`
        : drawing === null
          ? why
          : `fit ${drawing.fitDesktop.toFixed(3)} (at least ${OVERVIEW_MIN_SCALE}) on ${NETWORK_VIEWPORTS.desktop.width} × ${NETWORK_VIEWPORTS.desktop.height}`,
    },
    {
      id: 'G6',
      pass: readableShare(focus.desktop) && readableShare(focus.phone),
      value: `at scale ${FOCUS_MIN_SCALE}: desktop ${ratio(focus.desktop.readable, focus.desktop.processes)}, phone ${ratio(focus.phone.readable, focus.phone.processes)}`,
    },
    {
      id: 'determinism',
      pass: !timedOut && (drawing?.deterministic ?? true),
      value:
        drawing === null
          ? why
          : drawing.deterministic
            ? `${drawing.cpuMs.length} layouts identical`
            : 'layouts differ',
    },
  ].map((c) => ({ ...c, id: c.id as CheckId, title: CHECK_TITLES[c.id as CheckId] }));
  return {
    variant,
    gated: options.gated,
    processes: network.nodes.length,
    overview: { processes: overview.nodes.length, edges: overview.edges.length },
    aboveCap,
    timedOut,
    drawing,
    focus,
    checks,
    pass: checks.every((c) => c.pass),
  };
}

// ------------------------------------------------------------------ landscapes

/** A scored landscape's variants: the rule tier on every one, the fixture on nordwind-handel, stress but on the holdout. */
export interface LandscapeNetwork {
  name: string;
  split: 'dev' | 'holdout';
  variants: VariantNetwork[];
  /** Every gated variant passed. */
  pass: boolean;
}

/** Synthetic landscapes of one size, one per seed: G1 pinned on each, G5 by the median fit. */
export interface SyntheticNetwork {
  processes: number;
  edges: number;
  seeds: VariantNetwork[];
  /** The processes the seeds' overviews lay out, fewest and most: those with an edge. */
  laidOut: { min: number; max: number };
  fit: { min: number; median: number; max: number } | null;
  /** Each seed's fastest layout (ms), the slowest of them. */
  maxCpuMs: number | null;
  checks: NetworkCheck[];
  pass: boolean;
}

export interface NetworkReport {
  landscapes: LandscapeNetwork[];
  /** At the cap's edges (gated), and with `--grid` the grid the cap was derived from (reported). */
  synthetic: SyntheticNetwork[];
  pass: boolean;
}

export interface NetworkOptions {
  corpusDir?: string;
  /** Leave out every landscape whose landscape.yaml says split `holdout` (development). */
  dev?: boolean;
  /** Run the synthetic grid besides the cap (development). */
  grid?: boolean;
  /** ELK options over the product's (the node placement comparison). */
  layoutOptions?: Readonly<Record<string, string>>;
  /** G1's budget (tests). */
  budgetMs?: number;
  /** Gated synthetic sizes (tests); default {@link SYNTHETIC_GATED}. */
  syntheticSizes?: ReadonlyArray<{ processes: number; edges: number }>;
}

/** Evaluates one landscape; an error on a holdout fails it without a message. */
export async function evaluateLandscape(
  dir: string,
  elk: ElkThread,
  stressElk: ElkThread,
  options: NetworkOptions = {},
): Promise<LandscapeNetwork> {
  const meta = await loadLandscapeMeta(dir);
  const holdout = meta.split === 'holdout';
  try {
    const { facts } = await extractLandscapeFacts(meta.name, await loadModels(dir));
    const gated = {
      gated: true,
      limitMs: GATED_LIMIT_MS,
      budgetMs: options.budgetMs,
      layoutOptions: options.layoutOptions,
    };
    const variants = [await evaluateVariant(elk, 'rules', networkOf(rulesInput(facts)), gated)];
    if (!holdout && meta.name === FIXTURE_LANDSCAPE) {
      variants.push(await evaluateVariant(elk, 'fixture', networkOf(await fixtureInput()), gated));
    }
    if (!holdout) {
      variants.push(
        await evaluateVariant(stressElk, 'stress', networkOf(stressInput(facts)), {
          gated: false,
          limitMs: STRESS_LIMIT_MS,
          budgetMs: options.budgetMs,
          layoutOptions: options.layoutOptions,
        }),
      );
    }
    return {
      name: meta.name,
      split: meta.split,
      variants,
      pass: variants.every((v) => !v.gated || v.pass),
    };
  } catch (err) {
    // A holdout's error might quote its models: it fails the landscape without a message (its view shows FAIL only).
    if (!holdout) throw err;
    return { name: meta.name, split: meta.split, variants: [], pass: false };
  }
}

/** The synthetic landscapes of one size; `gated` ones pin G1 to G4 and determinism on every seed, and G5 by the median fit. */
export async function evaluateSynthetic(
  elk: ElkThread,
  processes: number,
  edges: number,
  options: {
    gated: boolean;
    seeds?: number;
    budgetMs?: number;
    layoutOptions?: Readonly<Record<string, string>>;
  },
): Promise<SyntheticNetwork> {
  const seeds: VariantNetwork[] = [];
  for (let seed = 1; seed <= (options.seeds ?? SYNTHETIC_SEEDS); seed++) {
    // The grid lays out sizes above the cap too: as the stress variant, it ignores the cap.
    seeds.push(
      await evaluateVariant(elk, 'synthetic', networkOf(syntheticInput(processes, edges, seed)), {
        gated: false,
        limitMs: options.gated ? GATED_LIMIT_MS : STRESS_LIMIT_MS,
        budgetMs: options.budgetMs,
        layoutOptions: options.layoutOptions,
      }),
    );
  }
  const fits = seeds
    .flatMap((s) => (s.drawing === null ? [] : [s.drawing.fitDesktop]))
    .sort((a, b) => a - b);
  const fit =
    fits.length === 0 ? null : { min: fits[0] ?? 0, median: median(fits), max: fits.at(-1) ?? 0 };
  const laid = seeds.map((s) => s.overview.processes);
  const laidOut = { min: Math.min(...laid), max: Math.max(...laid) };
  const fastest = seeds.flatMap((s) => (s.drawing === null ? [] : [Math.min(...s.drawing.cpuMs)]));
  const maxCpuMs = fastest.length === 0 ? null : Math.max(...fastest);
  const all = (id: CheckId) => seeds.every((s) => s.checks.find((c) => c.id === id)?.pass === true);
  const fitted = fit !== null && fits.length === seeds.length && fit.median >= OVERVIEW_MIN_SCALE;
  const checks: NetworkCheck[] = (['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'determinism'] as const).map(
    (id) => ({
      id,
      title: CHECK_TITLES[id],
      pass: id === 'G5' ? fitted : all(id),
      value:
        id === 'G1'
          ? `slowest seed ${maxCpuMs === null ? '–' : ms(maxCpuMs)} (budget ${ms(options.budgetMs ?? G1_BUDGET_MS)})`
          : id === 'G5'
            ? `median fit ${fit === null ? '–' : fit.median.toFixed(3)} (min ${fit?.min.toFixed(3) ?? '–'}, max ${fit?.max.toFixed(3) ?? '–'}; ` +
              `${fits.filter((f) => f >= OVERVIEW_MIN_SCALE).length} of ${seeds.length} seeds at ${OVERVIEW_MIN_SCALE} or more)`
            : `${seeds.filter((s) => s.checks.find((c) => c.id === id)?.pass === true).length} of ${seeds.length} seeds`,
    }),
  );
  return {
    processes,
    edges,
    seeds,
    laidOut,
    fit,
    maxCpuMs,
    checks,
    pass: !options.gated || checks.every((c) => c.pass),
  };
}

function median(sorted: readonly number[]): number {
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] ?? 0)
    : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

/** The grid the overview cap was derived from (`--grid`, reported): 12 to 80 processes at 48 to 64 edges, and §11's 100 / 175. */
export const SYNTHETIC_GRID: ReadonlyArray<{ processes: number; edges: number }> = [
  ...[48, 56, 60, 64].flatMap((e) =>
    [12, 16, 24, 32, 36, 40, 48, 64, 80].map((p) => ({ processes: p, edges: e })),
  ),
  { processes: 100, edges: 175 },
];

/** Runs eval:network over the given landscapes (default: every scored landscape): the full results. */
export async function evaluateNetwork(
  names: readonly string[] = [],
  options: NetworkOptions = {},
): Promise<NetworkReport> {
  const corpusDir = options.corpusDir ?? CORPUS_DIR;
  let landscapes = names.length > 0 ? [...names] : await listScoredLandscapes(corpusDir);
  if (options.dev) {
    const metas = await Promise.all(
      landscapes.map((name) => loadLandscapeMeta(path.join(corpusDir, name))),
    );
    landscapes = landscapes.filter((_, i) => metas[i]?.split !== 'holdout');
  }
  const elk = new ElkThread(GATED_LIMIT_MS);
  const stressElk = new ElkThread(STRESS_LIMIT_MS);
  try {
    const results: LandscapeNetwork[] = [];
    for (const name of landscapes)
      results.push(await evaluateLandscape(path.join(corpusDir, name), elk, stressElk, options));
    const synthetic: SyntheticNetwork[] = [];
    for (const size of options.syntheticSizes ?? SYNTHETIC_GATED) {
      synthetic.push(
        await evaluateSynthetic(elk, size.processes, size.edges, {
          gated: true,
          budgetMs: options.budgetMs,
          layoutOptions: options.layoutOptions,
        }),
      );
    }
    if (options.grid) {
      for (const size of SYNTHETIC_GRID) {
        synthetic.push(
          await evaluateSynthetic(stressElk, size.processes, size.edges, {
            gated: false,
            seeds: GRID_SEEDS,
            budgetMs: options.budgetMs,
            layoutOptions: options.layoutOptions,
          }),
        );
      }
    }
    return {
      landscapes: results,
      synthetic,
      pass: results.every((l) => l.pass) && synthetic.every((s) => s.pass),
    };
  } finally {
    await Promise.all([elk.close(), stressElk.close()]);
  }
}

// ------------------------------------------------------------------ console

const n = (x: number) => x.toLocaleString('en-US', { maximumFractionDigits: 0 });

const VARIANT_TITLES: Readonly<Record<VariantName, string>> = {
  rules: 'rule tier',
  fixture: 'event-253 fixture',
  stress: 'stress, every candidate pair (reported, not gated)',
  synthetic: 'synthetic',
};

function checkLines(checks: readonly NetworkCheck[], gated: boolean, indent: string): string[] {
  return checks.map(
    (c) => `${indent}${c.pass ? 'ok  ' : gated ? 'FAIL' : 'no  '} ${c.title}: ${c.value}`,
  );
}

/** The console lines of one variant of a dev landscape: every number. */
export function variantLines(v: VariantNetwork): string[] {
  const head =
    `  ${VARIANT_TITLES[v.variant]}: ${v.processes} processes, ${v.overview.processes} laid out with ${v.overview.edges} live edges` +
    (v.timedOut
      ? `; too large (past ${n(v.variant === 'stress' ? STRESS_LIMIT_MS : GATED_LIMIT_MS)} ms)`
      : v.drawing === null
        ? `; ${v.aboveCap ? 'above the overview cap' : 'nothing to lay out'}`
        : `; ${n(v.drawing.width)} × ${n(v.drawing.height)} px, fit ${v.drawing.fitDesktop.toFixed(3)} desktop, ${v.drawing.fitPhone.toFixed(3)} phone; ` +
          `edges ${n(v.drawing.edgeLength)} px${v.variant === 'fixture' ? ` (prototype ${n(PROTOTYPE_EDGE_LENGTH)} px)` : ''}, ${v.drawing.bends} bends`);
  const clear =
    v.drawing === null ? '–' : ratio(v.overview.edges - v.drawing.crossing, v.overview.edges);
  return [
    head,
    ...checkLines(v.checks, v.gated, '    '),
    `         edgesClear ${clear}, focusReadableDesktop ${ratio(v.focus.desktop.readable, v.focus.desktop.processes)}, ` +
      `focusReadablePhone ${ratio(v.focus.phone.readable, v.focus.phone.processes)}`,
  ];
}

/** The console lines of one landscape: a holdout's headline view only (holdout.ts), a dev landscape's every number. */
export function consoleLines(l: LandscapeNetwork | NetworkHoldoutView): string[] {
  if (isHoldout(l)) return gateConsoleLines(l, NETWORK_HEADLINES);
  return [
    `${l.name} (${l.split}): ${l.pass ? 'pass' : 'FAIL'}`,
    ...l.variants.flatMap(variantLines),
  ];
}

/** The console lines of one synthetic size. */
export function syntheticLines(s: SyntheticNetwork, gated: boolean): string[] {
  const laid =
    s.laidOut.min === s.laidOut.max ? `${s.laidOut.min}` : `${s.laidOut.min} to ${s.laidOut.max}`;
  return [
    `synthetic ${s.processes} processes, ${s.edges} edges (${s.seeds.length} seeds, ${laid} processes laid out${gated ? ', at the overview cap’s edges' : ', grid'}): ${gated ? (s.pass ? 'pass' : 'FAIL') : 'reported'}`,
    ...checkLines(s.checks, gated, '  '),
  ];
}

export interface NetworkIo {
  stdout(text: string): void;
  stderr(text: string): void;
}

const processIo: NetworkIo = {
  stdout: (t) => process.stdout.write(t),
  stderr: (t) => process.stderr.write(t),
};

/** Runs eval:network; returns the exit code (0 pass, 1 a gated check failed or an error, 2 a usage error). */
export async function runNetwork(
  argv: readonly string[],
  io: NetworkIo = processIo,
  options: NetworkOptions = {},
): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      options: {
        dev: { type: 'boolean', default: false },
        grid: { type: 'boolean', default: false },
        placement: { type: 'string' },
      },
      allowPositionals: true,
    });
  } catch (err) {
    io.stderr(`eval:network: ${err instanceof Error ? err.message : String(err)}\n${USAGE}`);
    return 2;
  }
  const { values, positionals } = parsed;
  const placement = values.placement;
  if (
    placement !== undefined &&
    !['BRANDES_KOEPF', 'NETWORK_SIMPLEX', 'LINEAR_SEGMENTS', 'SIMPLE'].includes(placement)
  ) {
    io.stderr(`eval:network: unknown node placement ${placement}\n${USAGE}`);
    return 2;
  }
  let report: NetworkReport;
  try {
    report = await evaluateNetwork(positionals, {
      ...options,
      dev: values.dev || options.dev,
      grid: values.grid || options.grid,
      layoutOptions:
        placement === undefined
          ? options.layoutOptions
          : { ...options.layoutOptions, 'elk.layered.nodePlacement.strategy': placement },
    });
  } catch (err) {
    io.stderr(`eval:network: ${err instanceof Error ? err.message : String(err)}\n`);
    return 1;
  }
  for (const l of report.landscapes)
    io.stdout(`${consoleLines(viewOf(l, networkHoldoutView)).join('\n')}\n`);
  for (const [i, s] of report.synthetic.entries())
    io.stdout(
      `${syntheticLines(s, i < (options.syntheticSizes ?? SYNTHETIC_GATED).length).join('\n')}\n`,
    );
  io.stdout(
    `eval:network: ${report.pass ? 'pass' : 'FAIL'} (console only; no report file while M6 §7 freezes the reports)\n`,
  );
  return report.pass ? 0 : 1;
}

if (
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  process.exitCode = await runNetwork(process.argv.slice(2));
}
