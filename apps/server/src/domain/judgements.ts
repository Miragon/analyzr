/**
 * Judge each pair once (procedure `analyzr-relations@0.2.0`, CONCEPT §3): the
 * agent judgements on a typed pair, their basis and currency, and who judges
 * a candidate or relation pair at a claim. Pure: the use cases pass the live
 * data in.
 *
 * An agent judgement is a live pipeline proposal stance (a proposal from a
 * submission) or a live no-link. Its basis is the `facts_hash` of both
 * endpoint models as the judging agent saw them plus the declared procedure,
 * the pair's human notes its claim showed (M6 S5b, owner decision 17) and the
 * answers to open questions it showed about the pair's ends (M6 S7): it is
 * current while both hashes equal the heads, the procedure is the one claims
 * name now, and the claim whose submission made it showed the last human note
 * on the pair's relation ({@link sawNotes}) and the answers that touch the
 * pair as they are now (`SubjectAnswers.missed`).
 */
import {
  CLAIM_PAIRS,
  parseRef,
  RelationType,
  type Candidate,
  type CandidateBasis,
  type ClaimSkip,
  type DeclaredProcedure,
  type PrincipalId,
  type Ref,
  type RelationId,
  type TypedPair,
} from '@analyzr/contracts';

import type {
  AssertionRecord,
  ClaimView,
  RelationRecord,
  StoredAssertion,
  StoredNoLink,
  SubmissionOrigin,
} from './ports.ts';
import { naturalKey } from './relation-state.ts';
import { currentStances, recomputeStatus, sameProcedure } from './status.ts';
import type { SubjectAnswers } from './subject-answers.ts';

export type LinkType = TypedPair['type'];

/** `type\0from\0to` of a typed pair (the natural key of its relation). */
export const pairKey = (p: { type: string; from: string; to: string }): string =>
  naturalKey(p.type as LinkType, p.from, p.to);

/** {@link pairKey} of a relation. */
const relationKey = (r: Pick<RelationRecord, 'type' | 'fromRef' | 'toRef'>): string =>
  naturalKey(r.type, r.fromRef, r.toRef);

/** The code of a no-link reason (`<code>: <sentence>`), lowercased; `null` without one. */
export function noLinkCode(reason: string): string | null {
  const m = /^\s*([A-Za-z][A-Za-z-]*)\s*:/.exec(reason);
  return m?.[1] ? m[1].toLowerCase() : null;
}

/**
 * The no-link codes „Offene Fragen“ asks people about: what the agent did not
 * know, so an answer to it takes the no-link's ground ({@link reopenedPairs}).
 */
export const ASKING_CODES: ReadonlySet<string> = new Set([
  'call-target',
  'collaboration',
  'missing-info',
]);

/** Deterministic, never `localeCompare`. */
const compareStrings = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** One agent judgement on a typed pair. */
export interface Judgement {
  kind: 'link' | 'no-link';
  /** The assertion or no-link id. */
  id: string;
  /** The relation of a link verdict. */
  relationId: RelationId | null;
  type: LinkType;
  from: Ref;
  to: Ref;
  /** Key of the analysed model whose submission made it. */
  origin: string;
  principalId: PrincipalId;
  handle: string;
  /** A no-link's reason. */
  reason: string | null;
  fromHash: string | null;
  toHash: string | null;
  procedure: DeclaredProcedure | null;
  /** What people had said that the claim behind it showed; none without a stored submission. */
  view: ClaimView | undefined;
  /** The claim behind it did not show the pair's last human note ({@link sawNotes}). */
  unseenNote: boolean;
  /**
   * Current but for the answers to open questions: its claim did not show
   * those that touch the pair now (`SubjectAnswers.missed`).
   */
  unseenAnswer: boolean;
  /**
   * Current on the facts and the procedure ({@link isCurrent}) and on what
   * people said: neither an unseen note nor an unseen answer.
   */
  current: boolean;
}

/** The model key of a ref. */
export const modelOf = (ref: string): string => parseRef(ref).modelKey;

/**
 * Current on the facts and the procedure: both basis hashes equal the head
 * `facts_hash` of their model (a deleted model has no head) and the
 * procedure is the one claims name. What people said is the other half of the
 * basis ({@link sawNotes}, `SubjectAnswers.missed`), kept apart: a no-link a
 * note or an answer outdated stays listed as an objection until the pair is
 * judged again.
 */
export function isCurrent(
  j: { from: string; to: string; fromHash: string | null; toHash: string | null },
  declared: DeclaredProcedure | null,
  heads: ReadonlyMap<string, string>,
  procedure: DeclaredProcedure,
): boolean {
  return (
    j.fromHash !== null &&
    j.toHash !== null &&
    heads.get(modelOf(j.from)) === j.fromHash &&
    heads.get(modelOf(j.to)) === j.toHash &&
    sameProcedure(declared, procedure)
  );
}

/** The last human note on a pair, as {@link lastHumanNotes} finds it. */
export interface HumanNote {
  seq: number;
  /**
   * Since then the relation was obsolete in these seq ranges (from
   * inclusive, to exclusive): a claim lists no obsolete relation, so one in
   * between did not show the note.
   */
  hidden: readonly (readonly [from: number, to: number])[];
}

/** The last note of a relation's history up to `upTo`, `null` without one. */
function lastNote(history: readonly AssertionRecord[], upTo: number): HumanNote | null {
  if (!history.some((a) => a.kind === 'note')) return null;
  const known = history.filter((a) => a.seq <= upTo).sort((a, b) => a.seq - b.seq);
  const note = known.findLast((a) => a.kind === 'note');
  if (!note) return null;
  const hidden: [number, number][] = [];
  let since: number | null = null;
  for (const [i, a] of known.entries()) {
    if (a.seq < note.seq) continue;
    const obsolete = recomputeStatus(known.slice(0, i + 1)).status === 'obsolete';
    if (obsolete) since ??= a.seq;
    else if (since !== null) {
      hidden.push([since, a.seq]);
      since = null;
    }
  }
  if (since !== null) hidden.push([since, Number.POSITIVE_INFINITY]);
  return { seq: note.seq, hidden };
}

/**
 * The last human note per pair (M6 S5b): the human input a judgement's claim
 * must have shown ({@link sawNotes}). Notes only: a decision settles the
 * pair or holds it, agents write no notes, and an auto-acceptance or its
 * revocation is none. Not on an obsolete relation, whose notes no claim
 * shows, nor on a `manual` one, which agents never judge (precedent:
 * `lastNonAgentSeqs` for placements).
 */
export function lastHumanNotes(
  relations: Iterable<Pick<RelationRecord, 'id' | 'type' | 'fromRef' | 'toRef' | 'status'>>,
  histories: ReadonlyMap<string, readonly AssertionRecord[]>,
): Map<string, HumanNote> {
  const out = new Map<string, HumanNote>();
  for (const r of relations) {
    if (r.type === 'manual' || r.status === 'obsolete') continue;
    const note = lastNote(histories.get(r.id) ?? [], Number.POSITIVE_INFINITY);
    if (note) out.set(relationKey(r), note);
  }
  return out;
}

/**
 * The {@link lastHumanNotes} a claim with this `claimed_seq` showed, on what
 * was known then.
 */
export function shownHumanNotes(
  relations: Iterable<Pick<RelationRecord, 'id' | 'type' | 'fromRef' | 'toRef'>>,
  histories: ReadonlyMap<string, readonly AssertionRecord[]>,
  claimedSeq: number | null,
): Map<string, HumanNote> {
  const out = new Map<string, HumanNote>();
  for (const r of relations) {
    if (r.type === 'manual') continue;
    const note = lastNote(histories.get(r.id) ?? [], claimedSeq ?? 0);
    if (note && sawNotes(claimedSeq, note)) out.set(relationKey(r), note);
  }
  return out;
}

/**
 * Whether a claim (`analysis_task.claimed_seq`) showed the last human note
 * on a pair (none: nothing to see): it is not older than the note, and the
 * relation was not obsolete at the time. A task without a recorded claim
 * showed none.
 */
export function sawNotes(claimedSeq: number | null, note: HumanNote | undefined): boolean {
  if (note === undefined) return true;
  const seq = claimedSeq ?? 0;
  return seq >= note.seq && !note.hidden.some(([from, to]) => from <= seq && seq < to);
}

/**
 * How a judgement touching `modelKey` is stale on that model's side: `facts`
 * when its hash there (both sides for an intra-model pair) differs from
 * `factsHash` or is missing, `procedure` when only the procedure is another,
 * `null` when neither. A submission ends the first kind at once: it speaks of
 * a version that is gone. The second kind judged the same facts, so it stands
 * until its pair is judged again (M6 S7).
 */
export function staleFor(
  modelKey: string,
  factsHash: string,
  procedure: DeclaredProcedure,
  j: {
    from: string;
    to: string;
    fromHash: string | null;
    toHash: string | null;
    procedure: DeclaredProcedure | null;
  },
): 'facts' | 'procedure' | null {
  const fromSide = modelOf(j.from) === modelKey;
  const toSide = modelOf(j.to) === modelKey;
  if (!fromSide && !toSide) return null;
  if ((fromSide && j.fromHash !== factsHash) || (toSide && j.toHash !== factsHash)) return 'facts';
  return sameProcedure(j.procedure, procedure) ? null : 'procedure';
}

/** The live pipeline proposals (from earlier submissions) of a relation, one per principal. */
export function livePipelineProposals<T extends AssertionRecord>(history: readonly T[]): T[] {
  return currentStances(history).filter((a) => a.kind === 'proposal' && a.submissionId !== null);
}

/** A live pipeline proposal on a typed relation with its origin and currency. */
interface LinkBasis<T extends AssertionRecord> {
  relation: RelationRecord & { type: LinkType };
  stance: T;
  origin: SubmissionOrigin | undefined;
  unseenNote: boolean;
  unseenAnswer: boolean;
  current: boolean;
}

const isTyped = (r: RelationRecord): r is RelationRecord & { type: LinkType } =>
  r.type !== 'manual';

function linkBases<T extends AssertionRecord>(
  relations: readonly RelationRecord[],
  histories: ReadonlyMap<string, readonly T[]>,
  origins: ReadonlyMap<string, SubmissionOrigin>,
  heads: ReadonlyMap<string, string>,
  procedure: DeclaredProcedure,
  answers: SubjectAnswers,
): LinkBasis<T>[] {
  const notes = lastHumanNotes(relations, histories);
  return relations.filter(isTyped).flatMap((relation) => {
    const pair = { from: relation.fromRef, to: relation.toRef };
    return livePipelineProposals(histories.get(relation.id) ?? []).map((stance) => {
      const origin = stance.submissionId === null ? undefined : origins.get(stance.submissionId);
      const unseenNote = !sawNotes(origin?.claimedSeq ?? null, notes.get(relationKey(relation)));
      const butAnswers =
        !unseenNote &&
        isCurrent(
          { ...pair, fromHash: stance.fromHash, toHash: stance.toHash },
          stance.declared?.procedure ?? null,
          heads,
          procedure,
        );
      const unseenAnswer = butAnswers && answers.missed(origin, pair);
      return {
        relation,
        stance,
        origin,
        unseenNote,
        unseenAnswer,
        current: butAnswers && !unseenAnswer,
      };
    });
  });
}

/**
 * The link judgements on `relations`: their live pipeline proposals, with
 * the origin (the analysed model of the submission) and currency.
 *
 * @param origins the origin of every stored submission (`submissions.origins`)
 * @param answers what people answered to open questions, on the same landscape as `heads`
 */
export function linkJudgements(
  relations: readonly RelationRecord[],
  histories: ReadonlyMap<string, readonly StoredAssertion[]>,
  origins: ReadonlyMap<string, SubmissionOrigin>,
  heads: ReadonlyMap<string, string>,
  procedure: DeclaredProcedure,
  answers: SubjectAnswers,
): Judgement[] {
  return linkBases(relations, histories, origins, heads, procedure, answers).map(
    ({ relation: r, stance: a, origin, unseenNote, unseenAnswer, current }) => ({
      kind: 'link',
      id: a.id,
      relationId: r.id,
      type: r.type,
      from: r.fromRef,
      to: r.toRef,
      origin: origin?.modelKey ?? '',
      principalId: a.principalId,
      handle: a.handle,
      reason: null,
      fromHash: a.fromHash,
      toHash: a.toHash,
      procedure: a.declared?.procedure ?? null,
      view: origin,
      unseenNote,
      unseenAnswer,
      current,
    }),
  );
}

/**
 * The pair keys with a current agent judgement on `relations`, link or
 * no-link, for a write that holds the histories without handles (a
 * submission, over what it recorded). Arguments as {@link linkJudgements}.
 *
 * @param noLinks the live no-links on the pairs the caller asks about
 */
export function currentlyJudged(
  relations: readonly RelationRecord[],
  noLinks: readonly StoredNoLink[],
  histories: ReadonlyMap<string, readonly AssertionRecord[]>,
  origins: ReadonlyMap<string, SubmissionOrigin>,
  heads: ReadonlyMap<string, string>,
  procedure: DeclaredProcedure,
  answers: SubjectAnswers,
): Set<string> {
  const notes = lastHumanNotes(relations, histories);
  return new Set([
    ...linkBases(relations, histories, origins, heads, procedure, answers)
      .filter((l) => l.current)
      .map((l) => relationKey(l.relation)),
    ...noLinks
      .map((n) => noLinkJudgement(n, origins, notes, answers))
      .filter((j) => j.current)
      .map(pairKey),
  ]);
}

/**
 * The live pipeline proposals on `relations` that a current, later no-link on
 * their pair leaves nothing of: outdated ones, and those of the same agent
 * from an analysis of the same model. The submission that stores a no-link withdraws
 * them, except on a pair people spoke about during its lease, which is left
 * to its follow-up (M6 S7). Once that word is taken back the no-link holds,
 * and no claim is assigned the pair: the model's next submission withdraws
 * them. Arguments as {@link linkJudgements}.
 *
 * @param noLinks the live no-links on the pairs of `relations`
 */
export function overruledProposals<T extends AssertionRecord>(
  relations: readonly RelationRecord[],
  noLinks: readonly StoredNoLink[],
  histories: ReadonlyMap<string, readonly T[]>,
  origins: ReadonlyMap<string, SubmissionOrigin>,
  heads: ReadonlyMap<string, string>,
  procedure: DeclaredProcedure,
  answers: SubjectAnswers,
): { relation: RelationRecord; stance: T }[] {
  const notes = lastHumanNotes(relations, histories);
  const denied = new Map<string, StoredNoLink[]>();
  for (const n of noLinks) {
    const j = noLinkJudgement(n, origins, notes, answers);
    if (j.current) denied.set(pairKey(j), [...(denied.get(pairKey(j)) ?? []), n]);
  }
  if (denied.size === 0) return [];
  return linkBases(
    relations.filter((r) => denied.has(relationKey(r))),
    histories,
    origins,
    heads,
    procedure,
    answers,
  ).filter(({ relation, stance, origin, current }) =>
    (denied.get(relationKey(relation)) ?? []).some(
      (n) =>
        n.seq > stance.seq &&
        (!current || (n.principalId === stance.principalId && n.origin === origin?.modelKey)),
    ),
  );
}

/**
 * A live no-link as a judgement. `StoredNoLink.current` is the facts and the
 * procedure; the notes and the answers come on top here.
 *
 * @param notes the last human note per pair ({@link lastHumanNotes})
 */
export function noLinkJudgement(
  n: StoredNoLink,
  origins: ReadonlyMap<string, SubmissionOrigin>,
  notes: ReadonlyMap<string, HumanNote>,
  answers: SubjectAnswers,
): Judgement {
  const pair = { type: n.type, from: n.fromRef, to: n.toRef };
  const view = origins.get(n.submissionId);
  const unseenNote = !sawNotes(view?.claimedSeq ?? null, notes.get(pairKey(pair)));
  const butAnswers = n.current && !unseenNote;
  const unseenAnswer = butAnswers && answers.missed(view, pair);
  return {
    kind: 'no-link',
    id: n.id,
    relationId: null,
    type: n.type,
    from: n.fromRef,
    to: n.toRef,
    origin: n.origin,
    principalId: n.principalId,
    handle: n.handle,
    reason: n.reason,
    fromHash: n.fromHash,
    toHash: n.toHash,
    procedure: n.declared.procedure,
    view,
    unseenNote,
    unseenAnswer,
    current: butAnswers && !unseenAnswer,
  };
}

/** Sorted by pair, then link before no-link, origin, principal and id. */
export function sortJudgements<T extends Judgement>(list: readonly T[]): T[] {
  return [...list].sort(
    (a, b) =>
      compareStrings(a.from, b.from) ||
      compareStrings(a.to, b.to) ||
      compareStrings(a.type, b.type) ||
      compareStrings(a.kind, b.kind) ||
      compareStrings(a.origin, b.origin) ||
      compareStrings(a.handle, b.handle) ||
      compareStrings(a.id, b.id),
  );
}

/**
 * A pair a decision settles, which the procedure has agents leave alone
 * (CONCEPT §3): an accepted relation (by a human or the rule tier), or a
 * rejected one whose endpoints are unchanged. No claim is assigned it, so
 * `uncovered` lists only what an agent left out. Held pairs and rejections
 * with a changed endpoint are judged again.
 */
export function settles(r: Pick<RelationRecord, 'status' | 'endpointState'>): boolean {
  return r.status === 'accepted' || (r.status === 'rejected' && r.endpointState === 'ok');
}

/** The types agents judge. */
export const JUDGED_TYPES = RelationType.exclude(['manual']).options;

/**
 * The keys of the pairs decisions settle ({@link settles}): the relation's own
 * and, for a `manual` link a person drew and that is in force, its two ends in
 * every type and direction. Nobody judges again what a person linked by hand.
 */
export function settledPairs(
  relations: Iterable<
    Pick<RelationRecord, 'type' | 'fromRef' | 'toRef' | 'status' | 'endpointState'>
  >,
): Set<string> {
  const out = new Set<string>();
  for (const r of relations) {
    if (!settles(r)) continue;
    if (r.type !== 'manual') {
      out.add(relationKey(r));
    } else if (r.status === 'accepted') {
      for (const type of JUDGED_TYPES) {
        out.add(naturalKey(type, r.fromRef, r.toRef)).add(naturalKey(type, r.toRef, r.fromRef));
      }
    }
  }
  return out;
}

/**
 * A relation a claim assigns like a systematic candidate, whatever its pair's
 * basis (procedure §4 "your pairs": the relations in neither `judged` nor
 * `skip`): not `manual` (humans made it), not obsolete, not settled
 * ({@link settles}) and with both endpoints in the head (a `missing` end can
 * take neither a proposal nor a no-link).
 */
export function isAssignedRelation(
  r: Pick<RelationRecord, 'type' | 'status' | 'endpointState'>,
): boolean {
  return (
    r.type !== 'manual' && r.status !== 'obsolete' && !settles(r) && r.endpointState !== 'missing'
  );
}

/** The typed pair of a relation ({@link isAssignedRelation} excludes `manual` ones). */
export function relationPair(
  r: Pick<RelationRecord, 'id' | 'type' | 'fromRef' | 'toRef'>,
): TypedPair {
  if (r.type === 'manual') throw new Error(`a manual relation is no typed pair: ${r.id}`);
  return { type: r.type, from: r.fromRef, to: r.toRef };
}

/**
 * The relations agents still judge ({@link isAssignedRelation}) whose last
 * human note a claim did not show, by pair key: its submission missed it.
 */
export function notedSince(
  relations: Iterable<RelationRecord>,
  histories: ReadonlyMap<string, readonly AssertionRecord[]>,
  claimedSeq: number | null,
): Map<string, RelationRecord> {
  const assigned = new Map(
    [...relations].filter(isAssignedRelation).map((r) => [relationKey(r), r]),
  );
  const notes = lastHumanNotes(assigned.values(), histories);
  return new Map([...assigned].filter(([key]) => !sawNotes(claimedSeq, notes.get(key))));
}

/**
 * The candidate bases a claim assigns: the systematic ones (`rule`, `key`,
 * `lexical`; decisions normally settle `rule` pairs). `compatible`
 * candidates are the search space of the partner search: never assigned
 * (unless the pair is an assigned relation, {@link isAssignedRelation}, or
 * one of {@link reopenedPairs}), never counted in `uncovered`; an agent that examines one records a
 * verdict, so partners skip it later.
 */
const ASSIGNED_BASES: ReadonlySet<CandidateBasis> = new Set(['rule', 'key', 'lexical']);

/** A candidate a claim assigns ({@link ASSIGNED_BASES}). */
export const isAssigned = (c: Pick<Candidate, 'basis'>): boolean => ASSIGNED_BASES.has(c.basis);

/**
 * The pairs of a claim's assignment it will judge on what is known now
 * (M6 S5b): without those a human noted, or an answer to an open question
 * touched (M6 S7), since the claim, whose judgement will miss it, so another
 * claim takes them ({@link planClaim}'s rule 1, {@link heldPairs}).
 */
export function heldAssignment(
  claim: ClaimView & { assignment: readonly TypedPair[] | null },
  notes: ReadonlyMap<string, HumanNote>,
  answers: SubjectAnswers,
): TypedPair[] {
  return (claim.assignment ?? []).filter(
    (p) => sawNotes(claim.claimedSeq, notes.get(pairKey(p))) && !answers.missed(claim, p),
  );
}

/** An open task of another model, as a claim sees it. */
export interface PartnerTask {
  state: 'queued' | 'claimed';
  /** Claimed: the lease has not expired. */
  live: boolean;
  /** Claimed: the pair keys its claim must judge, on the notes known now ({@link heldAssignment}). */
  assignment: ReadonlySet<string>;
  /**
   * Claimed: its claim saw the claimant's model as it is now (the
   * claimant's revision at the partner's `claimed_seq` has the head's
   * `facts_hash`), so its judgements will be current.
   */
  sawClaimant: boolean;
}

export interface ClaimPlan {
  /**
   * Every current judgement on a pair touching the model, and those only an
   * answer to an open question outdated on a pair no claim judges again.
   */
  judged: Judgement[];
  /** Candidate and relation pairs a partner analysis judges. */
  skip: ClaimSkip[];
  /**
   * The pairs this claim must judge: candidates in candidate order, then
   * the assigned relations that are no candidate, sorted by pair, then the
   * pairs of the search space it judges again that are neither.
   */
  assignment: TypedPair[];
}

const comparePairs = (a: TypedPair, b: TypedPair) =>
  compareStrings(a.from, b.from) || compareStrings(a.to, b.to) || compareStrings(a.type, b.type);

/**
 * Who judges each candidate pair and each assigned relation
 * ({@link isAssignedRelation}) of `modelKey` that has no current agent
 * judgement and that no decision settles ({@link settles}; CONCEPT §3
 * "judge each pair once"):
 * 1. the partner model's claimed task with a live lease whose assignment
 *    holds the pair and whose claim saw this model as it is now (`skip`,
 *    `claimed`), whatever the pair's basis here;
 * 2. else, for an assigned pair (a candidate of an assigned basis,
 *    {@link isAssigned}, or an assigned relation), the partner's queued
 *    task, when the partner's key sorts first and the pair is among its
 *    assigned pairs (`skip`, `queued`): it judges the pair at its claim,
 *    where 1 and 3 apply symmetrically;
 * 3. else, for an assigned pair, this claim (the assignment). Intra-model
 *    pairs always go to it.
 *
 * A `compatible` pair that is no assigned relation and that rule 1 does not
 * skip is nobody's assignment: it stays among the candidates as the search
 * space (a basis is per focus model, so the partner may assign the pair at
 * its own claim). So a judgement on a pair no claim assigns stays judged when
 * an answer to an open question touches it (M6 S7): nobody would judge it
 * again, and the search space would lose what an agent already found out.
 *
 * Except the pairs `reopened` ({@link reopenedPairs}): each is assigned to the
 * claims of the models it names, by the rules above, and to no other claim:
 * the other model's skips it while such a model's task is queued, whatever
 * their keys, else it is search space there.
 *
 * @param relations the pairs of the assigned relations touching the model
 * @param judgements the live judgements on pairs touching the model
 * @param settled the keys of the pairs decisions settle ({@link settledPairs})
 * @param partners open tasks of other models by model key
 * @param partnerCandidates pair keys a partner's claim would assign: the
 *   assigned candidates of `generateCandidates(facts, partner)` within the
 *   partner's pair bound (`claimPairs`) and the assigned relations touching
 *   the partner; of the model itself, those this claim would assign
 * @param reopened the project's {@link reopenedPairs}; none when left out
 */
export function planClaim(src: {
  modelKey: string;
  candidates: readonly Candidate[];
  relations: readonly TypedPair[];
  judgements: readonly Judgement[];
  settled: ReadonlySet<string>;
  partners: ReadonlyMap<string, PartnerTask>;
  partnerCandidates: (modelKey: string) => ReadonlySet<string>;
  reopened?: readonly ReopenedPair[];
}): ClaimPlan {
  const reopened = (src.reopened ?? []).filter((r) =>
    [modelOf(r.pair.from), modelOf(r.pair.to)].includes(src.modelKey),
  );
  const againBy = new Map<string, Set<string>>();
  for (const { pair, origin } of reopened) {
    againBy.set(pairKey(pair), (againBy.get(pairKey(pair)) ?? new Set()).add(origin));
  }
  const isAsked = (key: string, pair: { from: string; to: string }) =>
    !src.settled.has(key) &&
    (againBy.has(key) ||
      [modelOf(pair.from), modelOf(pair.to)].some((m) => src.partnerCandidates(m).has(key)));
  const judged = sortJudgements(
    src.judgements.filter((j) => j.current || (j.unseenAnswer && !isAsked(pairKey(j), j))),
  );
  const judgedKeys = new Set(judged.map(pairKey));
  const relationKeys = new Set(src.relations.map(pairKey));
  const seen = new Set<string>();
  const skip: ClaimSkip[] = [];
  const assignment: TypedPair[] = [];
  const plan = (pair: TypedPair, named: boolean) => {
    const key = pairKey(pair);
    if (seen.has(key)) return;
    seen.add(key);
    if (judgedKeys.has(key) || src.settled.has(key)) return;
    const again = againBy.get(key);
    const assigned = named || again?.has(src.modelKey) === true;
    const fromModel = modelOf(pair.from);
    const partner = fromModel === src.modelKey ? modelOf(pair.to) : fromModel;
    const task = partner === src.modelKey ? undefined : src.partners.get(partner);
    if (task?.state === 'claimed' && task.live && task.sawClaimant && task.assignment.has(key)) {
      skip.push({ ...pair, model: partner, reason: 'claimed' });
    } else if (
      task?.state === 'queued' &&
      (assigned ? compareStrings(partner, src.modelKey) < 0 : again !== undefined) &&
      (again?.has(partner) === true || src.partnerCandidates(partner).has(key))
    ) {
      skip.push({ ...pair, model: partner, reason: 'queued' });
    } else if (assigned) {
      assignment.push(pair);
    }
  };
  for (const c of src.candidates) {
    plan({ type: c.type, from: c.from, to: c.to }, isAssigned(c) || relationKeys.has(pairKey(c)));
  }
  for (const r of [...src.relations].sort(comparePairs)) {
    plan({ type: r.type, from: r.from, to: r.to }, true);
  }
  for (const { pair } of reopened) plan(pair, false);
  skip.sort(comparePairs);
  return { judged, skip, assignment };
}

// ------------------------------------------------- the dry runs' cost (M6 S2b follow-up)

/**
 * What currency reads of a judgement: its pair and its basis; and what
 * {@link reopenedPairs} reads besides: its kind, its reason and its origin.
 */
export type JudgementBasis = Pick<
  Judgement,
  | 'kind'
  | 'type'
  | 'from'
  | 'to'
  | 'origin'
  | 'reason'
  | 'fromHash'
  | 'toHash'
  | 'procedure'
  | 'view'
  | 'unseenNote'
>;

/**
 * The pair keys ({@link pairKey}) with a judgement that is current with `heads`.
 *
 * @param answers what people answered to open questions, on the landscape of `heads`
 */
export function currentPairs(
  judgements: readonly JudgementBasis[],
  heads: ReadonlyMap<string, string>,
  procedure: DeclaredProcedure,
  answers: SubjectAnswers,
): Set<string> {
  const out = new Set<string>();
  for (const j of judgements) {
    if (
      !j.unseenNote &&
      isCurrent(j, j.procedure, heads, procedure) &&
      !answers.missed(j.view, j)
    ) {
      out.add(pairKey(j));
    }
  }
  return out;
}

/**
 * The judgements people outdated: current on the facts and the procedure, but
 * made by a claim that did not show the pair's last note (M6 S5b) or the
 * answers to open questions that touch the pair now (M6 S7). Their origin
 * models judge the pair again; a judgement stale for another reason has its
 * own trigger (a new head, a procedure's requeue).
 */
export function missingHumanInput<T extends JudgementBasis>(
  judgements: readonly T[],
  heads: ReadonlyMap<string, string>,
  procedure: DeclaredProcedure,
  answers: SubjectAnswers,
): T[] {
  return judgements.filter(
    (j) =>
      (j.unseenNote || answers.missed(j.view, j)) && isCurrent(j, j.procedure, heads, procedure),
  );
}

/** A pair no claim names that a model's agents judge again ({@link reopenedPairs}). */
export interface ReopenedPair {
  pair: TypedPair;
  /** The model whose claim is assigned it: the one whose analysis ruled the pair out. */
  origin: string;
  /** The reason of the no-link that lost its ground. */
  reason: string;
}

/**
 * The pairs of the search space agents judge again (M6 S7). No claim names
 * them (`named`), so a judgement there normally stays, whatever people say.
 * But a no-link that is current but for what they said ({@link missingHumanInput})
 * has lost its ground, and its agent's model judges the pair once more, when
 * - its code raised a question to people ({@link ASKING_CODES}), and somebody
 *   answered at one of the pair's ends; or
 * - its claim showed an outside mark there that was withdrawn since: the
 *   no-link may rest on nothing else, and a link the mark ended would be lost.
 *
 * Only as many per model as its claim has room for beside the pairs it names
 * ({@link CLAIM_PAIRS}, what one submission can answer), by pair; a no-link
 * beyond stays judged. Everyone who asks what a claim judges reads the same
 * pairs: the claim ({@link planClaim}), whom an answer queues
 * (`modelsToAsk`), and the counts of pairs to judge ({@link withReopened}).
 *
 * @param judgements the live agent judgements of the project
 * @param named the pairs a model's claim names (`claimPairs`' `named`)
 * @param answers what people answered to open questions, on the landscape of `heads`
 */
export function reopenedPairs(src: {
  judgements: readonly JudgementBasis[];
  named: (modelKey: string) => readonly TypedPair[];
  heads: ReadonlyMap<string, string>;
  procedure: DeclaredProcedure;
  answers: SubjectAnswers;
}): ReopenedPair[] {
  const { answers } = src;
  if (answers.none) return [];
  const groundless = missingHumanInput(src.judgements, src.heads, src.procedure, answers).filter(
    (j) =>
      j.kind === 'no-link' &&
      !j.unseenNote &&
      (ASKING_CODES.has(noLinkCode(j.reason ?? '') ?? '') || answers.takenBack(j.view, j)),
  );
  const names = new Map<string, Set<string>>();
  const namesOf = (modelKey: string): Set<string> => {
    let keys = names.get(modelKey);
    if (keys === undefined) names.set(modelKey, (keys = new Set(src.named(modelKey).map(pairKey))));
    return keys;
  };
  const byOrigin = new Map<string, Map<string, ReopenedPair>>();
  for (const j of [...groundless].sort(comparePairs)) {
    const key = pairKey(j);
    if ([modelOf(j.from), modelOf(j.to)].some((m) => namesOf(m).has(key))) continue;
    const own = byOrigin.get(j.origin) ?? new Map<string, ReopenedPair>();
    if (namesOf(j.origin).size + own.size >= CLAIM_PAIRS) continue;
    const pair = { type: j.type, from: j.from, to: j.to };
    byOrigin.set(j.origin, own.set(key, { pair, origin: j.origin, reason: j.reason ?? '' }));
  }
  return [...byOrigin.values()].flatMap((pairs) => [...pairs.values()]);
}

/** The pairs each model's claim judges: those it names, then the {@link reopenedPairs} it takes. */
export function withReopened(
  named: (modelKey: string) => readonly TypedPair[],
  reopened: readonly ReopenedPair[],
): (modelKey: string) => readonly TypedPair[] {
  if (reopened.length === 0) return named;
  return (modelKey) => [
    ...named(modelKey),
    ...reopened.filter((r) => r.origin === modelKey).map((r) => r.pair),
  ];
}

/** Something about the landscape as it is and as a write would leave it. */
export interface Sides<T> {
  before: T;
  after: T;
}

/**
 * The typed pairs a head change leaves without a current agent judgement
 * (M6 S2b follow-up; the amendment cost, M6 §4.8 c): pairs with a judgement
 * current with `before` (the head hashes now) and none current with `after`
 * (the would-be head hashes; a deleted model has none). A judgement under
 * another procedure is never current, so never lost; a revert that makes a
 * stale judgement current again loses nothing on its pair. An answer to an
 * open question may hold on one side only (its element changes), so each side
 * has its own. Pair keys.
 */
export function judgementShift(src: {
  judgements: readonly JudgementBasis[];
  before: ReadonlyMap<string, string>;
  after: ReadonlyMap<string, string>;
  procedure: DeclaredProcedure;
  answers: Sides<SubjectAnswers>;
}): Set<string> {
  const { judgements, procedure, answers } = src;
  const before = currentPairs(judgements, src.before, procedure, answers.before);
  const after = currentPairs(judgements, src.after, procedure, answers.after);
  return new Set([...before].filter((key) => !after.has(key)));
}

/** A relation as the pairs to judge read it: its pair and what settles or assigns it. */
export type RelationState = Pick<
  RelationRecord,
  'type' | 'fromRef' | 'toRef' | 'status' | 'endpointState'
>;

/**
 * The typed pairs agents judge around `models` (the dry runs' cost, S2b
 * follow-up), as one set: per model the pairs its claim names (`namedOf`:
 * its assigned relations, {@link isAssignedRelation}, and candidates of an
 * assigned basis, {@link isAssigned}, within its pair bound, and what it
 * judges again of the search space, {@link withReopened}), without a
 * current agent judgement (`judged`) or a settling decision
 * ({@link settles}), what {@link planClaim} assigns before its partner
 * rules. Those rules only decide which claim judges a pair, so among the
 * claims of `models` the union stays; but they may give a pair to an open
 * task of a model outside `models` (a claimed one that holds it, a queued
 * one whose key sorts first), so this is an upper bound of what the claims
 * of `models` are assigned, and while such tasks wait it counts pairs they
 * would judge anyway. Telling them apart needs every such partner's
 * candidates, too slow for a preview. With every claimable task's model in
 * `models` and the pairs live claims hold for them in `judged`
 * ({@link heldPairs}), it is exactly the union of their claims (the
 * summary's pairs to judge, M6 S2b follow-up step 3b).
 *
 * @param namedOf the pairs a model's claim names (`claimPairs`' `named`,
 *   owner decision 36, „Kappen, Rest als Befund“, over `relations`): a pair
 *   beyond its bound is no pair to judge unless its partner's claim names it
 *   (blind review 14: a relation too)
 * @param relations every relation as it will be when the claims run (after
 *   the write's recompute): those a decision settles
 * @param judged pair keys with a current agent judgement then
 */
export function pairsToJudge(src: {
  models: Iterable<string>;
  namedOf: (modelKey: string) => readonly TypedPair[];
  relations: Iterable<RelationState>;
  judged: ReadonlySet<string>;
}): Map<string, TypedPair> {
  const settled = settledPairs(src.relations);
  const out = new Map<string, TypedPair>();
  for (const modelKey of [...new Set(src.models)].sort(compareStrings)) {
    for (const pair of src.namedOf(modelKey)) {
      const key = pairKey(pair);
      if (!src.judged.has(key) && !settled.has(key)) out.set(key, pair);
    }
  }
  return out;
}

// ------------------------------------------------- the agents' next run (M6 S2b follow-up step 3b)

/** A claimed `relations` task as {@link heldPairs} reads it. */
export interface HeldClaim {
  modelKey: string;
  /** The pairs its claim holds ({@link heldAssignment}; `null` before the claim rendered). */
  assignment: readonly TypedPair[] | null;
}

/**
 * The pairs claimed tasks with a live lease hold for the models of `waiting`
 * ({@link planClaim}'s rule 1; the caller passes the live claims only): the
 * pairs of a claim's assignment whose other end lies in such a model the
 * claim saw as it is now (`saw`), which that model's claim then skips. Pair
 * keys.
 */
export function heldPairs<T extends HeldClaim>(
  claimed: Iterable<T>,
  waiting: ReadonlySet<string>,
  saw: (claim: T, modelKey: string) => boolean,
): Set<string> {
  const out = new Set<string>();
  for (const claim of claimed) {
    for (const pair of claim.assignment ?? []) {
      for (const end of [modelOf(pair.from), modelOf(pair.to)]) {
        if (end !== claim.modelKey && waiting.has(end) && saw(claim, end)) out.add(pairKey(pair));
      }
    }
  }
  return out;
}
