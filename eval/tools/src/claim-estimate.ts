// The claim input size estimate of eval:descriptive: a relations task's input
// (`analyzr-claim/1`) as the server's `renderClaimInput`
// (apps/server/src/domain/claim-input.ts) renders it for a freshly imported
// project, from the libraries alone: the model's head facts, the candidates
// of `generateCandidates(facts, model)` (those of basis `rule`, `key` and
// `lexical` within the claim's pair bounds, `CLAIM_PAIRS`, `CLAIM_PAIR_BYTES`,
// `claimPairItems` and `claimPairQuota` as the server's `claimPairs` reads
// them, owner decision 36, „Kappen, Rest als Befund“, the rule tier's
// proposed and held relations first, blind review 14, hinted ends last; the `compatible` ones
// all but a relation's pair beyond the bound), the partner endpoints and
// processes they name, the rule tier's relations touching the model (source
// `rule`, endpoints `ok`; not those the bound leaves out), the visible
// findings with a ref in the model, the model's `claim-bound` among them,
// and `bounds.pairsOmitted`. It
// leaves out the judge-once lists (`judged`, `skip`), which depend on the
// order tasks are claimed in, what only a used project has (`answers`, a
// declared `model.derived`), and the server's bound on `compatible`
// candidates (no corpus model comes near it). Ids are fixed placeholders of
// the real length. The server's unit test `claim-estimate.test.ts` requires
// the same input from `renderClaimInput` for every model of nordwind-handel
// and of a small landscape whose `name-fan-out` spans three models (each
// claim with its own refs only), so the two cannot drift apart.
import {
  CLAIM_DOC_CHARS,
  CLAIM_INPUT_FORMAT,
  CLAIM_PAIR_BYTES,
  CLAIM_PAIRS,
  RELATION_ENDPOINT_KINDS,
  type Candidate,
  capFindingRefs,
  type ClaimCandidate,
  type ClaimEndpoint,
  type ClaimFact,
  type ClaimInput,
  type ClaimPartnerProcess,
  type ClaimRelation,
  type DerivedRelation,
  type Fact,
  type FactKind,
  type Finding,
  type ProcessInfo,
  type ProjectFacts,
  type RelationId,
  type RevisionId,
} from '@analyzr/contracts';
import {
  claimBoundFinding,
  claimPairItems,
  claimPairQuota,
  claimPairTier,
  generateCandidates,
  hintedPairs,
  type ClaimPair,
  type PairCost,
  type RuleResult,
} from '@analyzr/relations';

/** A claim's pair bounds, as the server's `claimPairs` applies them. */
const PAIR_BUDGET = { pairs: CLAIM_PAIRS, bytes: CLAIM_PAIR_BYTES };

/** The relations claim input budget (CONCEPT §3 "≤ ~100 KB"; the server's claim-input-size test). */
export const CLAIM_BUDGET_BYTES = 100 * 1024;

/** Placeholder revision id of every estimated input (`rev_` + 26 characters, as a real one). */
export const ESTIMATE_REVISION_ID: RevisionId = `rev_${'0'.repeat(26)}`;

/** Placeholder id of the rule relation at `index` in `RuleResult.relations`. */
export function estimateRelationId(index: number): RelationId {
  return `rel_${String(index).padStart(26, '0')}`;
}

/** The model's name as the server stores it at ingest: the first process's pool name, else its name. */
export function modelNameOf(processes: readonly ProcessInfo[]): string | null {
  const first = processes[0];
  return first?.participantName ?? first?.name ?? null;
}

const LIVE = new Set(['proposed', 'accepted', 'held']);

/** The statuses of a rule relation a claim assigns (all of a fresh import's endpoints are `ok`). */
const ASSIGNED = new Set(['proposed', 'held']);

const pairKeyOf = (p: { type: string; from: string; to: string }): string => `${p.type} ${p.from} ${p.to}`;

/**
 * Findings as the server shows them (`visibleFindings`): `dangling-throw` and
 * `unmatched-catch` whose endpoints a live relation connects are hidden.
 */
export function visibleRuleFindings(findings: readonly Finding[], relations: readonly DerivedRelation[]): Finding[] {
  const connected = new Set<string>();
  for (const r of relations) {
    if (!LIVE.has(r.status)) continue;
    connected.add(r.from);
    connected.add(r.to);
  }
  return findings.filter(
    (f) => (f.kind !== 'dangling-throw' && f.kind !== 'unmatched-catch') || !f.refs.every((ref) => connected.has(ref)),
  );
}

const round4 = (n: number): number => Math.round(n * 10_000) / 10_000;
const tupleOf = (c: Candidate): ClaimCandidate => [c.type, c.from, c.to, c.basis, round4(c.score)];
const jsonBytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value), 'utf8');
const truncate = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1)}…`);
const compareStrings = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function docOf(f: Fact): { doc?: string } {
  const doc = f.attrs.documentation;
  return doc ? { doc: truncate(doc, CLAIM_DOC_CHARS) } : {};
}

function compactFact(f: Fact): ClaimFact {
  const { sourceRef, targetRef, sourcePool, targetPool } = f.attrs;
  return {
    ref: f.ref,
    kind: f.kind,
    ...(f.eventDef === null ? {} : { eventDef: f.eventDef }),
    label: f.label,
    // A call without one has no target.
    ...(f.keyRaw === '' || (f.keyRaw === f.label && f.kind !== 'call') ? {} : { key: f.keyRaw }),
    ...(f.scope === 'process' ? {} : { scope: f.scope }),
    ...(f.processId === null ? {} : { process: f.processId }),
    ...(f.kind === 'message_flow' && sourceRef !== undefined ? { from: sourceRef } : {}),
    ...(f.kind === 'message_flow' && targetRef !== undefined ? { to: targetRef } : {}),
    ...(sourcePool === undefined ? {} : { fromPool: sourcePool }),
    ...(targetPool === undefined ? {} : { toPool: targetPool }),
    ...docOf(f),
  };
}

export interface ClaimEstimateSource {
  projectFacts: ProjectFacts;
  /** `runRules(projectFacts)`. */
  rules: RuleResult;
  modelKey: string;
  engine: 'c7' | 'c8' | null;
}

/** The estimated input of the model's relations task (see the file header). */
export function estimateClaimInput(src: ClaimEstimateSource): ClaimInput {
  const { projectFacts, rules, modelKey } = src;
  const prefix = `${modelKey}#`;
  const own = projectFacts.models.find((m) => m.modelKey === modelKey);
  const factsByRef = new Map<string, Fact[]>();
  const processNames = new Map<string, string | null>();
  /** The pools without a process each element's message flows join. */
  const pools = new Map<string, Set<string>>();
  const talks = (ref: string | undefined, pool: string | undefined): void => {
    if (ref === undefined || pool === undefined) return;
    pools.set(ref, (pools.get(ref) ?? new Set<string>()).add(pool));
  };
  for (const m of projectFacts.models) {
    for (const f of m.facts) {
      const list = factsByRef.get(f.ref) ?? [];
      list.push(f);
      factsByRef.set(f.ref, list);
      talks(f.attrs.sourceRef, f.attrs.targetPool);
      talks(f.attrs.targetRef, f.attrs.sourcePool);
    }
    for (const p of m.processes) processNames.set(p.ref, p.name ?? p.participantName);
  }
  const processFact = (ref: string): Fact | undefined => factsByRef.get(ref)?.find((f) => f.kind === 'process');
  const partnerEntry = (ref: string, kinds: readonly FactKind[] | null): ClaimEndpoint | undefined => {
    const facts = factsByRef.get(ref);
    const fact = facts?.find((f) => kinds === null || kinds.includes(f.kind)) ?? facts?.[0];
    if (!fact || fact.processId === null) return undefined;
    const processRef = `${fact.modelKey}#${fact.processId}`;
    const c = compactFact(fact);
    const processName = processNames.get(processRef);
    return {
      kind: c.kind,
      ...(c.eventDef === undefined ? {} : { eventDef: c.eventDef }),
      label: c.label,
      ...(c.key === undefined ? {} : { key: c.key }),
      ...(c.scope === undefined ? {} : { scope: c.scope }),
      process: processRef as ClaimEndpoint['process'],
      ...(processName ? { processName } : {}),
      ...(pools.has(ref) ? { pools: [...(pools.get(ref) ?? [])].sort(compareStrings) } : {}),
      ...(c.doc === undefined ? {} : { doc: c.doc }),
    };
  };
  const processEntry = (ref: string): ClaimPartnerProcess => {
    const name = processNames.get(ref);
    const fact = processFact(ref);
    return { ...(name ? { name } : {}), ...(fact ? docOf(fact) : {}) };
  };

  const partners: Record<string, ClaimEndpoint> = {};
  const addPartner = (ref: string, kinds: readonly FactKind[] | null): void => {
    if (ref.startsWith(prefix) || partners[ref] !== undefined) return;
    const entry = partnerEntry(ref, kinds);
    if (entry !== undefined) partners[ref] = entry;
  };

  // The claim's pair bound, with the bytes this rendering gives (the server's `claimPairCost`).
  const cost = (c: ClaimPair<Candidate>, seen: ReadonlySet<string>): PairCost => {
    let bytes = c.candidate === null ? 0 : jsonBytes(tupleOf(c.candidate)) + 1;
    const adds: string[] = [];
    const kinds = RELATION_ENDPOINT_KINDS[c.type];
    for (const [ref, allowed] of [
      [c.from, kinds.from],
      [c.to, kinds.to],
    ] as const) {
      const key = `partner ${ref}`;
      if (ref.startsWith(prefix) || seen.has(key) || adds.includes(key)) continue;
      const entry = partnerEntry(ref, allowed);
      if (entry === undefined) continue;
      adds.push(key);
      bytes += jsonBytes(ref) + 1 + jsonBytes(entry) + 1;
      const process = `process ${entry.process}`;
      if (seen.has(process) || adds.includes(process)) continue;
      adds.push(process);
      bytes += jsonBytes(entry.process) + 1 + jsonBytes(processEntry(entry.process)) + 1;
    }
    return { bytes, adds };
  };
  const all = generateCandidates(projectFacts, modelKey);
  // The relations a claim assigns (the server's `isAssignedRelation`): of a fresh import's rule
  // tier, the proposed and held ones; they count into the bound first.
  const touching = (r: { from: string; to: string }): boolean => r.from.startsWith(prefix) || r.to.startsWith(prefix);
  const assigned = rules.relations.filter((r) => ASSIGNED.has(r.status) && touching(r));
  const hinted = hintedPairs(projectFacts);
  const quota = claimPairQuota(
    claimPairItems(
      all.filter((c) => c.basis !== 'compatible'),
      assigned.map((r) => ({ type: r.type, from: r.from, to: r.to })),
    ),
    modelKey,
    cost,
    PAIR_BUDGET,
    claimPairTier(hinted),
  );
  const beyond = new Set(quota.beyond.map(pairKeyOf));
  const candidates: ClaimCandidate[] = all
    .filter((c) => !beyond.has(pairKeyOf(c)))
    .map((c) => {
      addPartner(c.from, RELATION_ENDPOINT_KINDS[c.type].from);
      addPartner(c.to, RELATION_ENDPOINT_KINDS[c.type].to);
      return tupleOf(c);
    });

  const relations: ClaimRelation[] = [];
  rules.relations.forEach((r, i) => {
    if (!touching(r)) return;
    // A relation its bound leaves out is not listed: the agent would judge it.
    if (ASSIGNED.has(r.status) && beyond.has(pairKeyOf(r))) return;
    addPartner(r.from, RELATION_ENDPOINT_KINDS[r.type].from);
    addPartner(r.to, RELATION_ENDPOINT_KINDS[r.type].to);
    relations.push({
      id: estimateRelationId(i),
      type: r.type,
      from: r.from,
      to: r.to,
      status: r.status,
      tier: r.tier,
      confidence: r.confidence,
      source: 'rule',
      endpointState: 'ok',
    });
  });

  const partnerProcesses: Record<string, ClaimPartnerProcess> = {};
  const processRefs = [...new Set(Object.values(partners).map((p) => p.process))];
  for (const ref of processRefs.sort(compareStrings)) partnerProcesses[ref] = processEntry(ref);

  const bound = claimBoundFinding(quota, modelKey, PAIR_BUDGET, hinted);
  // A name-fan-out with the model's own refs only, as the server's claim input (owner decision 35).
  const findings = [...visibleRuleFindings(rules.findings, rules.relations), ...(bound === null ? [] : [bound])]
    .filter((f) => f.refs.some((ref) => ref.startsWith(prefix)))
    .map((f) => ({
      kind: f.kind,
      refs: f.kind === 'name-fan-out' ? f.refs.filter((ref) => ref.startsWith(prefix)) : [...f.refs],
      detail: f.detail,
    }))
    .sort(
      (a, b) =>
        compareStrings(a.kind, b.kind) ||
        compareStrings(a.refs.join(' '), b.refs.join(' ')) ||
        compareStrings(a.detail, b.detail),
    );

  const processes = own?.processes ?? [];
  return {
    format: CLAIM_INPUT_FORMAT,
    model: {
      key: modelKey,
      name: modelNameOf(processes),
      revisionId: ESTIMATE_REVISION_ID,
      rev: 1,
      engine: src.engine,
      processes: processes.map((p) => ({
        processId: p.processId,
        name: p.name,
        participantName: p.participantName,
        isExecutable: p.isExecutable,
      })),
    },
    facts: (own?.facts ?? []).map(compactFact),
    candidates,
    partners,
    ...(processRefs.length > 0 ? { partnerProcesses } : {}),
    relations,
    // Its `claim-bound` with at most MAX_FINDING_REFS refs, as the server's claim (blind review 12).
    ...(findings.length > 0
      ? { findings: findings.map((f) => (f.kind === 'claim-bound' ? capFindingRefs(f) : f)) }
      : {}),
    ...(quota.beyond.length > 0 ? { bounds: { pairsOmitted: quota.beyond.length } } : {}),
  };
}

/** Size of an input in bytes (UTF-8 JSON), as an agent receives it (the server's `claimInputBytes`). */
export function claimBytes(input: ClaimInput): number {
  return Buffer.byteLength(JSON.stringify(input), 'utf8');
}
