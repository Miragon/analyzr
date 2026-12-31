/**
 * The claim input (CONCEPT §3 "Claim and lease"), rendered compactly as
 * `analyzr-claim/1` (documented on `ClaimInput` in `@analyzr/contracts`). Pure:
 * everything comes in as arguments, so the size test can render every
 * corpus model.
 */
import {
  type ClaimBounds,
  CLAIM_ANSWER_BYTES,
  CLAIM_ANSWER_MIN_CHARS,
  CLAIM_DOC_CHARS,
  CLAIM_INPUT_FORMAT,
  CLAIM_REASON_CHARS,
  RELATION_ENDPOINT_KINDS,
  type Candidate,
  type ClaimAnswer,
  type ClaimCandidate,
  type ClaimDecision,
  type ClaimEndpoint,
  type ClaimFact,
  type ClaimInput,
  type ClaimJudged,
  type ClaimPartnerProcess,
  type ClaimRelation,
  type ClaimAgain,
  type ClaimSkip,
  type DerivedKind,
  type Engine,
  type Fact,
  type FactKind,
  type Finding,
  type PrincipalId,
  type ProcessInfo,
  type ProjectFacts,
  type RevisionId,
} from '@analyzr/contracts';
import type { ClaimPair, PairCost } from '@analyzr/relations';

import { sortJudgements, type Judgement } from './judgements.ts';
import type { RelationRecord, StoredAssertion } from './ports.ts';
import { currentStances, decisionsInForce } from './status.ts';
import type { CountingAnswer } from './subject-answers.ts';
import { basisOf } from './views.ts';
import { cutText } from './warnings.ts';

export interface ClaimModel {
  key: string;
  name: string | null;
  revisionId: RevisionId;
  rev: number;
  engine: Engine | null;
  /** The derivation its uploaded revision declared (`ModelTrust`). */
  derivedKind: DerivedKind | null;
  processes: readonly ProcessInfo[];
}

export interface ClaimInputSource {
  model: ClaimModel;
  /** Head facts of the project. */
  projectFacts: ProjectFacts;
  /** `generateCandidates(projectFacts, model.key)`. */
  candidates: readonly Candidate[];
  /** Non-obsolete relations touching the model, any order (the input sorts them by type and ends). */
  relations: readonly RelationRecord[];
  /** Assertions per relation id, any order. */
  histories: ReadonlyMap<string, readonly StoredAssertion[]>;
  /**
   * The project's findings as clients see them (`visibleFindings`), any
   * order; the input keeps those with a ref in the model.
   */
  findings: readonly Finding[];
  /** The current agent judgements on pairs touching the model (`planClaim`), any order. */
  judged?: readonly Judgement[];
  /** The candidate pairs partner analyses judge (`planClaim`). */
  skip?: readonly ClaimSkip[];
  /** The assigned pairs of the search space (`reopenedPairs`), sorted by pair. */
  again?: readonly ClaimAgain[];
  /** The claiming principal (`mine` on its own judgements). */
  claimant?: PrincipalId;
  /** What bounds left out (owner decision 36); listed only where it is not empty. */
  bounds?: ClaimBounds;
  /** {@link claimLandscape} of `projectFacts`, when the caller has it already. */
  landscape?: ClaimLandscape;
}

const round4 = (n: number) => Math.round(n * 10_000) / 10_000;

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

/** Deterministic, never `localeCompare` (its result depends on the runtime's ICU data). */
const compareStrings = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** `bpmn:documentation` cut to {@link CLAIM_DOC_CHARS}, or nothing. */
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

/**
 * The landscape as a claim input names other models' elements: the entries
 * of `partners` and `partnerProcesses`. Indexes the facts once, for every
 * model's claim and pair bound ({@link claimPairCost}).
 */
export interface ClaimLandscape {
  /**
   * The `partners` entry of an endpoint (any model's; the input lists only
   * other models' ones): its fact of one of `kinds` (`null`: any), else its
   * first; `undefined` without a fact or a process.
   */
  partner(ref: string, kinds: readonly FactKind[] | null): ClaimEndpoint | undefined;
  /** The `partnerProcesses` entry of a process ref. */
  process(ref: string): ClaimPartnerProcess;
}

export function claimLandscape(projectFacts: ProjectFacts): ClaimLandscape {
  // Facts by ref (an element may carry several, e.g. a message and a signal definition).
  const factsByRef = new Map<string, Fact[]>();
  const processNames = new Map<string, string | null>();
  /** The pools without a process each element's message flows join. */
  const pools = new Map<string, Set<string>>();
  const talks = (ref: string | undefined, pool: string | undefined) => {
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
  return {
    partner(ref, kinds) {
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
    },
    process(ref) {
      const name = processNames.get(ref);
      const fact = factsByRef.get(ref)?.find((f) => f.kind === 'process');
      return {
        ...(name ? { name } : {}),
        ...(fact ? docOf(fact) : {}),
      };
    },
  };
}

/** A candidate as the input's `candidates` list it. */
export function candidateTuple(c: Candidate): ClaimCandidate {
  return [c.type, c.from, c.to, c.basis, round4(c.score)];
}

const jsonBytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value), 'utf8');

/**
 * What a pair adds to the claim input of `modelKey`, for its pair bound
 * (`CLAIM_PAIR_BYTES`, owner decision 36, „Kappen, Rest als Befund“), in
 * UTF-8 JSON bytes as {@link renderClaimInput} renders it, a separator each:
 * its candidate's tuple in `candidates` (none for a relation whose pair is no
 * candidate of an assigned basis), and the first time a pair names them, the
 * partner endpoints in `partners` and their processes in `partnerProcesses`
 * (keys `partner <ref>` and `process <ref>` in `seen`). A relation's entry
 * in `relations` counts into no bound: the input lists every relation
 * touching the model that a claim does not leave out, settled ones too.
 */
export function claimPairCost(
  landscape: ClaimLandscape,
  modelKey: string,
): (c: ClaimPair<Candidate>, seen: ReadonlySet<string>) => PairCost {
  const prefix = `${modelKey}#`;
  return (c, seen) => {
    let bytes = c.candidate === null ? 0 : jsonBytes(candidateTuple(c.candidate)) + 1;
    const adds: string[] = [];
    const kinds = RELATION_ENDPOINT_KINDS[c.type];
    for (const [ref, allowed] of [
      [c.from, kinds.from],
      [c.to, kinds.to],
    ] as const) {
      const key = `partner ${ref}`;
      if (ref.startsWith(prefix) || seen.has(key) || adds.includes(key)) continue;
      const entry = landscape.partner(ref, allowed);
      if (entry === undefined) continue;
      adds.push(key);
      bytes += jsonBytes(ref) + 1 + jsonBytes(entry) + 1;
      const process = `process ${entry.process}`;
      if (seen.has(process) || adds.includes(process)) continue;
      adds.push(process);
      bytes += jsonBytes(entry.process) + 1 + jsonBytes(landscape.process(entry.process)) + 1;
    }
    return { bytes, adds };
  };
}

/** A judgement as `judged` lists it: link verdicts by relation id, no-links with the pair. */
function compactJudgement(j: Judgement, claimant: PrincipalId | undefined): ClaimJudged {
  const mine = j.principalId === claimant ? { mine: true as const } : {};
  if (j.kind === 'link' && j.relationId !== null) {
    return { relation: j.relationId, origin: j.origin, by: j.handle, ...mine };
  }
  return {
    type: j.type,
    from: j.from,
    to: j.to,
    origin: j.origin,
    by: j.handle,
    ...mine,
    reason: truncate(j.reason ?? '', CLAIM_REASON_CHARS),
  };
}

/**
 * A finding as the claim of the model whose refs start with `prefix` shows
 * it: a `name-fan-out` (owner decision 35) with only the model's own refs,
 * its detail still counting every sender, receiver and pair; any other kind
 * with all its refs. A name a partner shares reaches the partner's ends only
 * in the partner's task (`analyzr-relations` §4: a finding about a
 * partner's name appears only in the partner's task), and a claim never
 * carries the thousands of ends other models give one name (review of
 * 2026-12-08, „4 fixen“).
 */
function claimFinding(f: Finding, prefix: string): Finding {
  return {
    kind: f.kind,
    refs: f.kind === 'name-fan-out' ? f.refs.filter((ref) => ref.startsWith(prefix)) : [...f.refs],
    detail: f.detail,
  };
}

/**
 * Renders the input of a `relations` task: the model's head facts, the
 * candidates as tuples, the partner endpoints they name and their
 * processes, the existing relations with human decisions, questions and
 * notes, the current judgements and skipped pairs, and the findings
 * touching the model.
 */
export function renderClaimInput(src: ClaimInputSource): ClaimInput {
  const { model } = src;
  const prefix = `${model.key}#`;
  const own = src.projectFacts.models.find((m) => m.modelKey === model.key);
  const landscape = src.landscape ?? claimLandscape(src.projectFacts);

  const partners: Record<string, ClaimEndpoint> = {};
  const addPartner = (ref: string, kinds: readonly FactKind[] | null) => {
    if (ref.startsWith(prefix) || partners[ref] !== undefined) return;
    const entry = landscape.partner(ref, kinds);
    if (entry !== undefined) partners[ref] = entry;
  };

  const candidates: ClaimCandidate[] = src.candidates.map((c) => {
    addPartner(c.from, RELATION_ENDPOINT_KINDS[c.type].from);
    addPartner(c.to, RELATION_ENDPOINT_KINDS[c.type].to);
    return candidateTuple(c);
  });

  // Sorted by type and both ends (owner decision 27): the store reads relations in physical row
  // order, which moves with updates and vacuum; two runs of one landscape see one order.
  const sorted = [...src.relations].sort(
    (a, b) =>
      compareStrings(a.type, b.type) ||
      compareStrings(a.fromRef, b.fromRef) ||
      compareStrings(a.toRef, b.toRef),
  );
  const relations: ClaimRelation[] = sorted.map((r) => {
    addPartner(r.fromRef, RELATION_ENDPOINT_KINDS[r.type].from);
    addPartner(r.toRef, RELATION_ENDPOINT_KINDS[r.type].to);
    const history = [...(src.histories.get(r.id) ?? [])].sort((a, b) => a.seq - b.seq);
    const stances = currentStances(history);
    const human = decisionsInForce(history)
      .filter((a) => a.sourceKind === 'human')
      .at(-1);
    const asked = stances
      .filter((a) => a.kind === 'proposal' && a.question !== null && a.question !== '')
      .at(-1);
    const notes = history
      .filter((a) => a.kind === 'note' && a.rationale)
      .map((a) => ({ text: a.rationale ?? '', at: a.createdAt.toISOString() }));
    const decision: ClaimDecision | undefined =
      human?.verdict == null
        ? undefined
        : {
            verdict: human.verdict,
            ...(human.rationale ? { note: human.rationale } : {}),
            ...(human.question ? { question: human.question } : {}),
            ...(human.label ? { label: human.label } : {}),
            at: human.createdAt.toISOString(),
          };
    return {
      id: r.id,
      type: r.type,
      from: r.fromRef,
      to: r.toRef,
      status: r.status,
      tier: r.tier,
      confidence: r.confidence,
      source: basisOf(history)?.sourceKind ?? null,
      endpointState: r.endpointState,
      ...(decision ? { decision } : {}),
      ...(asked?.question ? { question: asked.question } : {}),
      ...(notes.length > 0 ? { notes } : {}),
    };
  });

  const partnerProcesses: Record<string, ClaimPartnerProcess> = {};
  const processRefs = [...new Set(Object.values(partners).map((p) => p.process))];
  for (const ref of processRefs.sort(compareStrings)) {
    partnerProcesses[ref] = landscape.process(ref);
  }

  const findings = src.findings
    .filter((f) => f.refs.some((ref) => ref.startsWith(prefix)))
    .map((f) => claimFinding(f, prefix))
    .sort(
      (a, b) =>
        compareStrings(a.kind, b.kind) ||
        compareStrings(a.refs.join(' '), b.refs.join(' ')) ||
        compareStrings(a.detail, b.detail),
    );

  const judged = sortJudgements(src.judged ?? []).map((j) => compactJudgement(j, src.claimant));
  const skip = [...(src.skip ?? [])];
  const again = (src.again ?? []).map((a) => ({
    ...a,
    reason: truncate(a.reason, CLAIM_REASON_CHARS),
  }));

  return {
    format: CLAIM_INPUT_FORMAT,
    model: {
      key: model.key,
      name: model.name,
      revisionId: model.revisionId,
      rev: model.rev,
      engine: model.engine,
      ...(model.derivedKind === null ? {} : { derived: { kind: model.derivedKind } }),
      processes: model.processes.map((p) => ({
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
    ...(judged.length > 0 ? { judged } : {}),
    ...(skip.length > 0 ? { skip } : {}),
    ...(again.length > 0 ? { again } : {}),
    ...(findings.length > 0 ? { findings } : {}),
    ...(src.bounds !== undefined && Object.keys(src.bounds).length > 0
      ? { bounds: src.bounds }
      : {}),
  };
}

const compactAnswer = (a: CountingAnswer, max: number): ClaimAnswer => ({
  subject: a.subject,
  question: cutText(a.question, max),
  ...(a.text === null ? {} : { text: cutText(a.text, max) }),
  ...(a.outside ? { outside: true as const } : {}),
  at: a.at.toISOString(),
});

/**
 * A claim's `answers`: whole, unless together they take more than `budget`
 * bytes. Then the longest texts and questions are cut first, all to one
 * length, the largest with which they fit, but never below
 * {@link CLAIM_ANSWER_MIN_CHARS}: every answer is listed, since one a claim
 * does not show would have its pairs judged again.
 *
 * @param longest no text or question is longer, whatever the budget leaves (a placement claim)
 */
export function claimAnswers(
  answers: readonly CountingAnswer[],
  budget: number = CLAIM_ANSWER_BYTES,
  longest: number = Infinity,
): ClaimAnswer[] {
  const cut = (max: number) => answers.map((a) => compactAnswer(a, max));
  const fits = (list: readonly ClaimAnswer[]) => jsonBytes(list) <= budget;
  let over = Math.min(
    longest,
    Math.max(0, ...answers.map((a) => Math.max(a.question.length, a.text?.length ?? 0))),
  );
  const whole = cut(over);
  if (fits(whole) || over <= CLAIM_ANSWER_MIN_CHARS) return whole;
  let max = CLAIM_ANSWER_MIN_CHARS;
  while (over - max > 1) {
    const middle = Math.floor((max + over) / 2);
    if (fits(cut(middle))) max = middle;
    else over = middle;
  }
  return cut(max);
}

/**
 * The ids of the answers whose text a claim shows uncut, for what it stores
 * (`ClaimView.wholeAnswers`): a word an agent never got is none it judged with.
 *
 * @param shown {@link claimAnswers} of `answers`
 */
export function wholeAnswers(
  answers: readonly CountingAnswer[],
  shown: readonly ClaimAnswer[] = [],
): string[] {
  return answers.filter((a, i) => (shown[i]?.text ?? null) === a.text).map((a) => a.id);
}

/** A rendered input with what people answered to open questions, in the contract's place. */
export function withAnswers(input: ClaimInput, answers: readonly CountingAnswer[]): ClaimInput {
  if (answers.length === 0) return input;
  const { findings, bounds, ...before } = input;
  return {
    ...before,
    answers: claimAnswers(answers),
    ...(findings === undefined ? {} : { findings }),
    ...(bounds === undefined ? {} : { bounds }),
  };
}

/** Size of the rendered input in bytes (UTF-8 JSON), as an agent receives it. */
export function claimInputBytes(input: ClaimInput): number {
  return Buffer.byteLength(JSON.stringify(input), 'utf8');
}
