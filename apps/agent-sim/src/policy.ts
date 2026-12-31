/**
 * The simulation agent's decision policy (`sim-policy-1`): deterministic and
 * LLM-free, a function of the claim input alone (`analyzr-claim/1`, CONCEPT §3).
 *
 * Every candidate `[type, from, to, basis, score]` gets one verdict:
 *
 * - **skip** when a relation for the pair is already decided: accepted (by
 *   the rule tier or a human), rejected by a human (unless an endpoint
 *   changed since, `endpointState: changed`, which the policy judges again)
 *   or held for clarification;
 * - **propose** when `score ≥ proposeAt` (default 0.65): identical message
 *   or signal names and unique call targets (`key`/`rule`, score 1.0), and
 *   labels that are lexically close;
 * - **ask**, i.e. propose with a question for the reviewer, when
 *   `askAt ≤ score < proposeAt` (default 0.5): the borderline cases, such
 *   as near-miss labels or a call target defined in two models (score 0.5);
 *   and, whatever the score, where the models only hint at the link (a
 *   subprocess without content, a task that talks to a pool, a call without a
 *   target): the server takes those as a question at
 *   {@link MAX_HINTED_CONFIDENCE} or less only;
 * - **no-link** for `key`, `rule` and `lexical` candidates below `askAt`:
 *   judged and found unrelated, recorded in `noLinks`;
 * - **no-link** too, whatever the score, for a pair with an end a person
 *   marked „Liegt außerhalb der Landschaft“ (`answers`, M6 S7), coded
 *   `other-context` as the procedure asks (§7 step 3);
 * - **not judged** for `compatible` candidates below `askAt` (type-compatible
 *   endpoints without lexical evidence; semantic judgement is what an LLM
 *   agent adds), but for the pairs in `again`, which are this task's to judge
 *   and get a no-link. The claim assigns another `compatible` pair only when
 *   it is a relation without a current judgement (in the simulation's runs
 *   only its own proposals, already judged, make such relations), so these
 *   never count as `uncovered`.
 *
 * The verdict depends on the score, never on the basis, so a pair would be
 * judged the same way in the tasks of both its models; since
 * `analyzr-relations@0.2.0` the server leaves the pairs in `judged` and `skip`
 * out of the candidates (judge each pair once), so only one of them judges
 * it. Confidence is the score rounded to two decimals; the rationale names
 * the basis, the score and both endpoints (label, kind, process, model);
 * evidence is both refs. No-links carry the relation type the pair was
 * judged for (the procedure requires it). The thresholds were set on the
 * dev landscape (`nordwind-handel`) only.
 *
 * Beside the verdicts it reports what the model lacks (`gap-policy.ts`): the
 * `gaps`, and `missing-info` as the reason of a no-link one missing fact would
 * decide. Neither changes a verdict or a confidence, so the policy keeps its
 * id: under one id the same input always gives the same pairs.
 */
import {
  MAX_HINTED_CONFIDENCE,
  MAX_QUESTION_CHARS,
  MAX_RATIONALE_CHARS,
  MAX_SUBMISSION_NO_LINKS,
  MAX_SUBMISSION_RELATIONS,
  MAX_SUMMARY_CHARS,
  RELATION_ENDPOINT_KINDS,
  type ClaimCandidate,
  type ClaimInput,
  type ClaimRelation,
  type FactKind,
} from '@analyzr/contracts';

import { MISSING_INFO, missingFacts, type Gap } from './gap-policy.ts';
import { clip, normalizeLabel, quoteDe } from './text.ts';

/** Declared as `llmModel` by the simulation agent: the policy stands in for the model. */
export const SIM_POLICY = 'sim-policy-1';

export interface PolicyOptions {
  /** Propose without a question at or above this score. */
  proposeAt: number;
  /** Propose with a question at or above this score (and below `proposeAt`). */
  askAt: number;
}

export const DEFAULT_POLICY: Readonly<PolicyOptions> = { proposeAt: 0.65, askAt: 0.5 };

export type LinkType = ClaimCandidate[0];
export { normalizeLabel };

/** A proposed relation, as sent in `submit_analysis`. */
export interface Proposal {
  type: LinkType;
  from: string;
  to: string;
  confidence: number;
  rationale: string;
  evidence: string[];
  question: string | null;
}

/** A typed pair judged unrelated, as sent in `submit_analysis` (`noLinks`). */
export interface NoLink {
  type: LinkType;
  from: string;
  to: string;
  reason: string;
}

export type Verdict =
  'propose' | 'ask' | 'no-link' | 'not-judged' | 'skip-accepted' | 'skip-rejected' | 'skip-held';

export interface Judgement {
  type: LinkType;
  from: string;
  to: string;
  basis: ClaimCandidate[3];
  score: number;
  verdict: Verdict;
}

export interface Decision {
  relations: Proposal[];
  noLinks: NoLink[];
  /** The facts the model lacks; empty is a normal result. */
  gaps: Gap[];
  summary: string;
  /** Every distinct candidate with its verdict, in input order. */
  judgements: Judgement[];
  counts: Record<Verdict, number>;
}

/** What the input says about one endpoint. */
interface EndpointInfo {
  ref: string;
  kind: FactKind;
  eventDef: string | null;
  label: string;
  /** Matching key (message or signal name, `calledElement`, process id) if it differs from the label. */
  key: string | null;
  modelKey: string;
  processName: string | null;
}

const KIND_TEXT: Readonly<Record<FactKind, string>> = {
  process: 'process',
  call: 'call activity',
  msg_throw: 'message throw',
  msg_catch: 'message catch',
  sig_throw: 'signal throw',
  sig_catch: 'signal catch',
  evt_start: 'start event',
  evt_end: 'end event',
  data_store: 'data store',
  message_flow: 'message flow',
  lane: 'lane',
  task: 'task',
  subprocess: 'subprocess without content',
};

const pairKey = (type: string, from: string, to: string) => `${type}|${from}|${to}`;
const round2 = (n: number) => Math.round(n * 100) / 100;
const fmt = (n: number) => n.toFixed(2);

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Looks up endpoints in the model's facts and the partners of the input. */
function endpointIndex(input: ClaimInput) {
  const processNames = new Map(
    input.model.processes.map((p) => [p.processId, p.name ?? p.participantName]),
  );
  const own = new Map<string, EndpointInfo[]>();
  for (const f of input.facts) {
    const list = own.get(f.ref) ?? [];
    list.push({
      ref: f.ref,
      kind: f.kind,
      eventDef: f.eventDef ?? null,
      label: f.label,
      key: f.key ?? null,
      modelKey: input.model.key,
      processName: f.process === undefined ? null : (processNames.get(f.process) ?? null),
    });
    own.set(f.ref, list);
  }
  return (ref: string, kinds: readonly FactKind[] | null): EndpointInfo => {
    const mine = own.get(ref);
    if (mine) return mine.find((e) => kinds === null || kinds.includes(e.kind)) ?? mine[0]!;
    const p = input.partners[ref];
    const modelKey = ref.slice(0, ref.indexOf('#'));
    if (p) {
      return {
        ref,
        kind: p.kind,
        eventDef: p.eventDef ?? null,
        label: p.label,
        key: p.key ?? null,
        modelKey,
        processName: p.processName ?? null,
      };
    }
    // Not described in the input (never happens for candidates): the ref alone.
    const id = ref.slice(ref.indexOf('#') + 1);
    return {
      ref,
      kind: kinds?.[0] ?? 'task',
      eventDef: null,
      label: id,
      key: null,
      modelKey,
      processName: null,
    };
  };
}

function describe(e: EndpointInfo): string {
  const base = KIND_TEXT[e.kind];
  // The event definition only where it adds something: "timer start event", not "message message throw".
  const def =
    e.eventDef && e.eventDef !== 'none' && !base.startsWith(e.eventDef) ? e.eventDef : null;
  const kind = def ? `${def} ${base}` : base;
  const where = e.processName ? `process "${e.processName}" in ${e.modelKey}` : e.modelKey;
  return `"${e.label}" (${kind}, ${where})`;
}

function basisPhrase(
  type: LinkType,
  basis: ClaimCandidate[3],
  score: number,
  from: EndpointInfo,
  to: EndpointInfo,
): string {
  const s = fmt(score);
  if (type === 'call' && (basis === 'key' || basis === 'rule')) {
    if (score >= 1) return `The call target "${from.key ?? from.label}" is the id of this process`;
    if (basis === 'key') {
      return `The call target "${from.key ?? from.label}" is the id of ${Math.round(1 / score)} processes, this one among them (score ${s})`;
    }
    return `The call target matches this process by file stem or name, not by id (rule tier, score ${s})`;
  }
  if (basis === 'key') {
    return `Same ${type} name "${from.key ?? from.label}" on both ends (key tier, score ${s})`;
  }
  if (basis === 'rule') return `Matched by the rule tier (score ${s})`;
  const same = normalizeLabel(from.label) === normalizeLabel(to.label);
  if (basis === 'lexical') {
    return same ? `Identical labels (lexical score ${s})` : `Similar labels (lexical score ${s})`;
  }
  return `Compatible endpoints with little lexical overlap (score ${s})`;
}

/**
 * Whether the models only hint at a link of these ends (procedure §8.11). A
 * call's `key` is also missing where it equals the label; then a candidate of
 * basis `rule` or `key` tells that it has a target.
 */
const isHinted = (
  [type, , , basis]: ClaimCandidate,
  from: EndpointInfo,
  to: EndpointInfo,
): boolean =>
  from.kind === 'subprocess' ||
  from.kind === 'task' ||
  to.kind === 'task' ||
  (type === 'call' && from.key === null && basis !== 'rule' && basis !== 'key');

function questionFor(
  type: LinkType,
  score: number,
  from: EndpointInfo,
  to: EndpointInfo,
  hinted: boolean,
): string {
  const s = fmt(score);
  if (hinted) {
    return type === 'call'
      ? `Does "${from.label}" in ${from.modelKey} stand for the process "${to.processName ?? to.label}" (${to.ref})? The model names no target (score ${s}).`
      : `Do "${from.label}" (${from.modelKey}) and "${to.label}" (${to.modelKey}) hand over the same message? A model shows only a pool on the other side (score ${s}).`;
  }
  if (type === 'call') {
    return `Is "${to.processName ?? to.label}" (${to.ref}) the process that the call "${from.label}" in ${from.modelKey} starts? The target is not unique (score ${s}).`;
  }
  return `"${from.label}" (${from.modelKey}) and "${to.label}" (${to.modelKey}) are similar (score ${s}) but not the same wording. Do both mean the same business event?`;
}

/**
 * The refs a person's outside mark speaks about: its subject and, where that
 * is a pool, the element at the other end of each of the pool's flows.
 */
function markedOutside(input: ClaimInput): Set<string> {
  const marked = new Set<string>(
    (input.answers ?? []).filter((a) => a.outside).map((a) => a.subject),
  );
  // Flows join elements to pools or to each other; only a pool has no fact of its own.
  const elements = new Set<string>(input.facts.map((f) => f.ref));
  const pools = new Set([...marked].filter((ref) => !elements.has(ref)));
  const joined = input.facts.flatMap((f) => {
    if (f.kind !== 'message_flow' || f.from === undefined || f.to === undefined) return [];
    return [pools.has(f.from) ? f.to : null, pools.has(f.to) ? f.from : null];
  });
  return new Set([...marked, ...joined.filter((ref) => ref !== null)]);
}

/**
 * Decides on a claim input: proposals (some with questions), no-links, gaps and
 * a summary, ready for `submit_analysis`. Pure and deterministic.
 */
export function decide(input: ClaimInput, options: PolicyOptions = DEFAULT_POLICY): Decision {
  const { proposeAt, askAt } = options;
  if (!(askAt >= 0 && askAt <= proposeAt && proposeAt <= 1)) {
    throw new RangeError(
      `thresholds must satisfy 0 ≤ askAt ≤ proposeAt ≤ 1 (got ${askAt}, ${proposeAt})`,
    );
  }
  const endpoint = endpointIndex(input);
  const lacks = missingFacts(input, askAt / 2);
  const outside = markedOutside(input);
  const existing = new Map<string, ClaimRelation>(
    input.relations.map((r) => [pairKey(r.type, r.from, r.to), r]),
  );
  // A link a person drew settles every pair of its two ends.
  const byHand = new Set(
    input.relations
      .filter((r) => r.type === 'manual' && r.status === 'accepted')
      .flatMap((r) => [`${r.from}\0${r.to}`, `${r.to}\0${r.from}`]),
  );
  const again = new Set((input.again ?? []).map((a) => pairKey(a.type, a.from, a.to)));
  const counts: Record<Verdict, number> = {
    propose: 0,
    ask: 0,
    'no-link': 0,
    'not-judged': 0,
    'skip-accepted': 0,
    'skip-rejected': 0,
    'skip-held': 0,
  };
  const judgements: Judgement[] = [];
  const relations: Array<Proposal & { score: number }> = [];
  const noLinks: Array<NoLink & { score: number }> = [];
  const seen = new Set<string>();

  for (const candidate of input.candidates) {
    const [type, from, to, basis, score] = candidate;
    const key = pairKey(type, from, to);
    if (seen.has(key)) continue;
    seen.add(key);
    const rel = existing.get(key);
    let verdict: Verdict;
    if (rel?.status === 'accepted' || byHand.has(`${from}\0${to}`)) verdict = 'skip-accepted';
    else if (rel?.status === 'held') verdict = 'skip-held';
    else if (rel?.status === 'rejected' && rel.endpointState !== 'changed')
      verdict = 'skip-rejected';
    else if (score < askAt && basis === 'compatible' && !again.has(key)) verdict = 'not-judged';
    else if (outside.has(from) || outside.has(to) || score < askAt) verdict = 'no-link';
    else verdict = score >= proposeAt ? 'propose' : 'ask';
    const kinds = RELATION_ENDPOINT_KINDS[type];
    const a = endpoint(from, kinds.from);
    const b = endpoint(to, kinds.to);
    const hinted = isHinted(candidate, a, b);
    if (verdict === 'propose' && hinted) verdict = 'ask';
    counts[verdict]++;
    judgements.push({ type, from, to, basis, score, verdict });

    if (verdict !== 'propose' && verdict !== 'ask' && verdict !== 'no-link') continue;
    if (verdict === 'no-link') {
      const marked = [a, b].find((e) => outside.has(e.ref));
      noLinks.push({
        type,
        from,
        to,
        // Short: no-links are numerous (the endpoints are in the refs).
        reason: marked
          ? `other-context: Den Partner von ${quoteDe(marked.label.trim() || marked.ref.slice(marked.ref.indexOf('#') + 1))} hat ein Mensch als außerhalb der Landschaft markiert.`
          : (lacks.missingInfo({ type, from, to }, score) ??
            `Score ${fmt(score)} below ${fmt(askAt)}: "${a.label}" and "${b.label}" share too little.`),
        score,
      });
      continue;
    }
    const parts = [`${basisPhrase(type, basis, score, a, b)}: ${describe(a)} → ${describe(b)}.`];
    if (hinted) parts.push('The model only hints at this link, so a person decides it.');
    else if (verdict === 'ask')
      parts.push(`Borderline: below the proposal threshold ${fmt(proposeAt)}.`);
    if (rel?.status === 'rejected') {
      parts.push('An endpoint changed since a reviewer rejected this pair, so it is judged again.');
    }
    relations.push({
      type,
      from,
      to,
      confidence: round2(hinted ? Math.min(score, MAX_HINTED_CONFIDENCE) : score),
      rationale: clip(parts.join(' '), MAX_RATIONALE_CHARS),
      evidence: [from, to],
      question:
        verdict === 'ask' ? clip(questionFor(type, score, a, b, hinted), MAX_QUESTION_CHARS) : null,
      score,
    });
  }

  const byScore = (
    x: { score: number; type: string; from: string; to: string },
    y: { score: number; type: string; from: string; to: string },
  ) =>
    y.score - x.score || compare(x.type, y.type) || compare(x.from, y.from) || compare(x.to, y.to);
  relations.sort(byScore);
  noLinks.sort(byScore);
  const kept = relations.slice(0, MAX_SUBMISSION_RELATIONS);
  const keptNoLinks = noLinks.slice(0, MAX_SUBMISSION_NO_LINKS);
  const gaps = lacks.gaps(kept, keptNoLinks);
  const undecided = keptNoLinks.filter((n) => n.reason.startsWith(`${MISSING_INFO}:`)).length;
  const skipped = counts['skip-accepted'] + counts['skip-rejected'] + counts['skip-held'];
  const summary = clip(
    `${SIM_POLICY} (propose at ≥ ${fmt(proposeAt)}, ask at ≥ ${fmt(askAt)}): ` +
      `${kept.length} proposed, ${kept.filter((r) => r.question !== null).length} of them with a question; ` +
      `${keptNoLinks.length} no-links, ${undecided} of them for want of a fact; ${gaps.length} gaps; ${skipped} skipped (accepted, rejected or held); ` +
      `${counts['not-judged']} compatible candidates not judged.`,
    MAX_SUMMARY_CHARS,
  );
  return {
    relations: kept.map(({ score: _score, ...p }) => p),
    noLinks: keptNoLinks.map(({ score: _score, ...n }) => n),
    gaps,
    summary,
    judgements,
    counts,
  };
}
