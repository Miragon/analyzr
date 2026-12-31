/**
 * What an answer to an open question keeps of its question (M6 S7 step 1):
 * the question's text and the state of its subject when it was answered. The
 * item's id is a one-way hash, and the item goes when its source changes, so
 * without these a stored „Ja, macht DHL“ says neither what it answers nor
 * whether its element is still the one that was asked about.
 *
 * Since the release (S7 step 7) agents judge on these answers:
 * {@link SubjectAnswers} says which ones count, what they touch and what a
 * claim missed. Pure but for {@link loadSubjectAnswers}.
 */
import { createHash } from 'node:crypto';

import {
  MAX_ANSWER_CHARS,
  NO_PROCESS_LABEL,
  parseRef,
  type GapKind,
  type OpenQuestion,
  type OpenQuestionKind,
  type OpenQuestionSubject,
  type ProjectFacts,
  type ProjectId,
  type Ref,
} from '@analyzr/contracts';

import { FactsIndex, isUnnamedBoundary, type ProcessEntry } from './facts-index.ts';
import { linkFacts, partnerThere, type LinkFacts, type LinkRelation } from './partner-links.ts';
import type { ClaimView, StoredOpenQuestionAnswer, Tx } from './ports.ts';
import { cutText } from './warnings.ts';

/** Longest stored question text: as long as an answer's (a pool's question names all its messages). */
export const MAX_ASKED_CHARS = MAX_ANSWER_CHARS;

/**
 * The item's question as the lists show it, cut to {@link MAX_ASKED_CHARS}.
 * Without the `detail`: it says why the question is asked now (agents'
 * reasons, how many proposals wait) and may change while the question stays.
 */
export function askedText(question: Pick<OpenQuestion, 'text'>): string {
  return cutText(question.text, MAX_ASKED_CHARS);
}

/** What the version of an answer's subject goes by: the question it answers. */
type Asked = Pick<OpenQuestion, 'kind' | 'subject'>;

/**
 * The version of an answer's subject, from the subject, the kind of its
 * question and the head facts alone, so it can be computed again later: an
 * answer holds for the subject as long as its stored version is the head's
 * ({@link stillHolds}).
 *
 * It is the version the items about the subject have (M6 §4.2), hashed: an
 * element's or process's kinds and fingerprints (its name, the name or target
 * it refers to, its event definition and scope; not its documentation, its
 * layout or anything elsewhere in the model), and for a black box, which has
 * no fact, its message flows' ends with their facts and the flows' names. So
 * it changes exactly when a question that offers the outside mark gets a new
 * id and is asked again. A question that only goes (its partner was imported,
 * a link accepted) leaves it as it is, and it leaves out what a kind reads
 * beyond its subject (the other copies of a duplicated process id, a
 * process's unnamed events, the processes a subprocess is named like). A
 * subprocess without content has its own fact's, but for the question who is
 * behind the flows drawn at it, which goes by these.
 *
 * `null` for every other subject type, which has no facts of its own, and
 * where the head facts do not say what the subject is: an element or process
 * they lack, a pool that lost its flows or has a process by now, a `message`
 * a name amendment writes. Nothing tells whether such an answer still holds,
 * so `null` never equals a version, not even another `null`.
 */
export function subjectVersion(ix: FactsIndex, { kind, subject }: Asked): string | null {
  const { type, id } = subject;
  if (type !== 'ref' && type !== 'process') return null;
  if (ix.factsAt(id).length > 0) return hashed(ix.factVersion([id]));
  if (kind !== 'black-box-partner' && ix.subprocessAt(id) !== undefined) {
    return hashed(ix.elementVersion(id));
  }
  return flowsVersion(ix, id);
}

const hashed = (version: string): string =>
  createHash('sha256').update(version, 'utf8').digest('hex');

/** The version of a black box by the flows drawn at it; `null` without one. */
function flowsVersion(ix: FactsIndex, box: string): string | null {
  const flows = ix.isBlackBox(box) ? ix.messageFlowsAt(box) : [];
  return flows.length === 0 ? null : hashed(ix.boxVersion(box, flows));
}

/**
 * Whether an answer given for `version` of its subject still holds:
 * {@link subjectVersion} is the same, or, for one from before an empty
 * subprocess had a fact (M6 §3.12), its flows are the same, which was its
 * version then.
 */
export function stillHolds(ix: FactsIndex, asked: Asked, version: string | null): boolean {
  if (version === null) return false;
  const { id } = asked.subject;
  return (
    subjectVersion(ix, asked) === version ||
    (ix.subprocessAt(id) !== undefined && flowsVersion(ix, id) === version)
  );
}

/**
 * What a mark says to agents where it is not „outside the landscape“: the no
 * to a `same-name-process` item, before its note. Its partner may well be in
 * the landscape under another name.
 */
const spokenNo = (kind: OpenQuestionKind, note: string | null): string | null =>
  kind !== 'same-name-process' ? null : `${NO_PROCESS_LABEL}.${note === null ? '' : ` ${note}`}`;

// ------------------------------------------- what agents get to see (M6 S7, the release)

/** What {@link SubjectAnswers} reads of a stored answer. */
export type AnswerRow = Pick<
  StoredOpenQuestionAnswer,
  | 'id'
  | 'subjectType'
  | 'subjectId'
  | 'questionKind'
  | 'questionText'
  | 'subjectVersion'
  | 'kind'
  | 'answerText'
  | 'seq'
  | 'createdAt'
  | 'withdrawal'
>;

/**
 * An answer agents take into account: a note, or a live outside mark (whose
 * note is optional; the no to a `same-name-process` item reads as a note).
 */
export interface CountingAnswer {
  id: string;
  /** An element or process, or a pool without a process. */
  subject: Ref;
  questionKind: OpenQuestionKind;
  question: string;
  text: string | null;
  /** „Liegt außerhalb der Landschaft“. */
  outside: boolean;
  seq: number;
  at: Date;
}

/**
 * Kinds that ask where a process belongs on the chain: an answer says nothing
 * about its relations, so it reaches placements only.
 */
export const PLACEMENT_ONLY: ReadonlySet<OpenQuestionKind> = new Set([
  'process-without-step',
  'placement-unsure',
]);

/**
 * Kinds that ask what a process as a whole does, and nothing else. The note
 * that answers one tells agents more about it and decides no pair, so an
 * owner's rule accepts again what an agent proposed with it in view (owner
 * decision 68, 2026-12-31). Whatever else is asked about a process has an
 * answer that may rule on a pair or a step, and no rule can read which:
 * - `isolated-process`: how it hangs together with the rest, so its partners;
 * - `unlabelled-boundary`: what starts it and how it ends, asked to find the
 *   processes that trigger it and those it triggers;
 * - `duplicate-process-id`: which copy counts;
 * - `process-without-step`, `placement-unsure`: its step on the chain, also
 *   where the agent placed it nowhere since it found the process unclear;
 * - `missing-info`: any gap an agent reported, also a partner, a trigger or a
 *   copy, and the row does not keep which;
 * - `amendment-conflict`: which of two values holds, on a process that of its
 *   documentation; until somebody enters it, the claim shows the other one.
 *
 * A kind that is not here leaves its pairs to people, a new one, too.
 */
export const DESCRIBES_PROCESS: ReadonlySet<OpenQuestionKind> = new Set(['undocumented-process']);

/** What the answers read of a gap an agent reported: where, and what it lacks there. */
export interface GapAt {
  subject: string;
  /** A `GapKind`; a submission's item has it as text. */
  kind: string;
}

/** A row whose element is the one that was asked about: it counts, or is a mark taken back. */
interface HeldRow {
  answer: CountingAnswer;
  /** Seq of the mark's withdrawal; `null` while the row counts. */
  withdrawnSeq: number | null;
  placementOnly: boolean;
  /** A note that only describes the process it is about ({@link DESCRIBES_PROCESS}). */
  describes: boolean;
  /** The processes the answer is about: the subject itself, or each copy of a duplicated id. */
  processes: readonly string[];
  /** The refs whose pairs it touches. */
  ends: ReadonlySet<string>;
  /** The processes it is about or whose elements it touches: whose placement it may bear on. */
  places: ReadonlySet<string>;
  /** The other ends of its subject's message flows, where one of the two is a pool without a process. */
  across: readonly string[];
  /** The gaps elsewhere that join the card it was given on ({@link boundaryGaps}, {@link PARTNER_GAPS}). */
  joined: readonly GapAt[];
}

const NOTHING: ReadonlySet<string> = new Set();

/**
 * The answers to open questions as part of what agents judge on (M6 S7, §8
 * "S7's plan" item 7): notes and outside marks on elements, processes and
 * pools without a process, on the facts and relations of one landscape. A
 * dry run asks a second one over the would-be landscape.
 *
 * A row counts while it holds: it keeps its question (one from before
 * migration 0026 was given on the promise that it stays with the export), and
 * its subject still has the version it was given for. Its own question and
 * subject count, never the id it is stored under (`recordedUnder`). An
 * outside mark counts until it is withdrawn, and not while its partner is in
 * the landscape after all ({@link partnerThere}): then what a claim showed of
 * it does not matter either, so accepting the link outdates nothing.
 *
 * Answers on a model, a step or the chain enter no claim; one on a relation
 * or placement is the note S5b reads there (`lastHumanNotes`), so it is not
 * counted here again.
 */
export class SubjectAnswers {
  /** The answers that count, oldest first. */
  readonly counting: readonly CountingAnswer[];
  private readonly rows = new Map<string, HeldRow>();
  /** By each ref the rows about relations touch. */
  private readonly rowsAt = new Map<string, HeldRow[]>();
  /** By each process whose placement they may bear on, the rows of every kind. */
  private readonly rowsOfProcess = new Map<string, HeldRow[]>();
  /**
   * The rows about relations that speak of a gap: by its subject for gaps of any kind, by
   * {@link gapKey} where only some kinds join the card.
   */
  private readonly rowsAtGap = new Map<string, HeldRow[]>();
  /** Where a counting outside mark stands ({@link markedOutside}). */
  private readonly outside = new Set<string>();

  constructor(
    ix: FactsIndex | null,
    rows: readonly AnswerRow[],
    relations: Iterable<LinkRelation>,
  ) {
    let links: LinkFacts | undefined;
    for (const row of ix === null ? [] : [...rows].sort((a, b) => a.seq - b.seq)) {
      const held =
        ix === null ? null : heldRow(ix, row, () => (links ??= linkFacts(ix, relations)));
      if (held === null) continue;
      this.rows.set(row.id, held);
      const { subject, outside } = held.answer;
      for (const process of held.places) addTo(this.rowsOfProcess, process, held);
      if (outside && held.withdrawnSeq === null) {
        for (const ref of [subject, ...(ix?.isBlackBox(subject) ? held.across : [])]) {
          this.outside.add(ref);
        }
      }
      if (held.placementOnly) continue;
      for (const ref of held.ends) addTo(this.rowsAt, ref, held);
      const gaps = new Set([subject, ...held.processes, ...held.across]);
      for (const ref of gaps) addTo(this.rowsAtGap, ref, held);
      for (const gap of held.joined) addTo(this.rowsAtGap, gapKey(gap), held);
    }
    this.counting = countingOf(this.rows.values());
  }

  /** Whether no row holds: nothing a claim shows, nothing it could have shown. */
  get none(): boolean {
    return this.rows.size === 0;
  }

  /**
   * The refs whose pairs a row touches, also of a mark that was withdrawn:
   * its element; for a pool the inner ends of its message flows; for a
   * process itself and its elements (the owner's decision: all its open
   * pairs), of every copy for an answer to which copy counts. Empty for a row
   * that does not hold, and for one about the chain.
   */
  touches(id: string): ReadonlySet<string> {
    const row = this.rows.get(id);
    return row === undefined || row.placementOnly ? NOTHING : row.ends;
  }

  /** The counting answers that touch the pairs ending at a ref. */
  at(ref: string): CountingAnswer[] {
    return countingOf(this.rowsAt.get(ref) ?? []);
  }

  /** The counting answers that touch a pair. */
  ofPair(pair: { from: string; to: string }): CountingAnswer[] {
    return countingOf(this.rowsOf(pair));
  }

  /**
   * Whether an answer leaves a proposal on a pair to people: one that counts
   * touches the pair, unless it only describes a process
   * ({@link DESCRIBES_PROCESS}) and the claim the proposal comes from showed
   * its whole text.
   *
   * @param view what that claim showed; none for an ad-hoc proposal and the
   *   rule tier's, since nothing tells whether anybody judged with the answer
   */
  blocks(view: ClaimView | undefined, pair: { from: string; to: string }): boolean {
    return this.rowsOf(pair).some((row) => row.withdrawnSeq === null && !weighed(view, row));
  }

  /**
   * {@link blocks} as it was at a seq, for what a rule would have done then:
   * of the answers that hold now, those given by then and not withdrawn yet.
   */
  blockedAt(view: ClaimView | undefined, pair: { from: string; to: string }, seq: number): boolean {
    return this.rowsOf(pair).some((row) => heldAt(row, seq) && !weighed(view, row));
  }

  /** Whether {@link blocks} depends on the claim's view: a note that only describes a process touches the pair. */
  describes(pair: { from: string; to: string }): boolean {
    return this.rowsOf(pair).some((row) => row.describes);
  }

  /** The counting answers on elements, processes and pools of a model, none about the chain. */
  ofModel(modelKey: string): CountingAnswer[] {
    return countingOf(
      [...this.rows.values()].filter(
        (row) =>
          !row.placementOnly &&
          [row.answer.subject, ...row.processes].some((ref) => modelOf(ref) === modelKey),
      ),
    );
  }

  /**
   * What a claim of a model shows: {@link ofModel}, and what touches the ends
   * its pairs name (`refs`), where the partner's people spoke.
   */
  forClaim(modelKey: string, refs: Iterable<string>): CountingAnswer[] {
    const shown = new Set(this.ofModel(modelKey));
    for (const ref of refs) for (const answer of this.at(ref)) shown.add(answer);
    return [...shown].sort((a, b) => a.seq - b.seq);
  }

  /**
   * The counting answers on a process, its elements and the pools it talks to,
   * of every kind: what a placement claim shows of it.
   */
  ofProcess(processRef: string): CountingAnswer[] {
    return countingOf(this.rowsOfProcess.get(processRef) ?? []);
  }

  /** The ids of {@link ofProcess} for every process that has some. */
  idsByProcess(): Map<string, string[]> {
    const out = new Map<string, string[]>();
    for (const process of this.rowsOfProcess.keys()) {
      const ids = this.ofProcess(process).map((a) => a.id);
      if (ids.length > 0) out.set(process, ids);
    }
    return out;
  }

  /** The processes whose placement these rows may bear on, also of a mark that was withdrawn. */
  processesOf(ids: Iterable<string>): Set<string> {
    return new Set([...ids].flatMap((id) => [...(this.rows.get(id)?.places ?? [])]));
  }

  /** Whether a counting answer bears on the placement of a process, whoever judged with it. */
  touchingProcess(processRef: string): boolean {
    return (this.rowsOfProcess.get(processRef) ?? []).some((row) => row.withdrawnSeq === null);
  }

  /** {@link blocks} for the placement of a process. */
  blocksProcess(view: ClaimView | undefined, processRef: string): boolean {
    return (this.rowsOfProcess.get(processRef) ?? []).some(
      (row) => row.withdrawnSeq === null && !weighed(view, row),
    );
  }

  /** {@link blockedAt} for the placement of a process. */
  processBlockedAt(view: ClaimView | undefined, processRef: string, seq: number): boolean {
    return (this.rowsOfProcess.get(processRef) ?? []).some(
      (row) => heldAt(row, seq) && !weighed(view, row),
    );
  }

  /** {@link describes} for the placement of a process. */
  describesProcess(processRef: string): boolean {
    return (this.rowsOfProcess.get(processRef) ?? []).some((row) => row.describes);
  }

  /**
   * Whether a judgement on a pair is out of date by what people said: an
   * answer that touches the pair counts, but its claim (`view`) did not show
   * it, or the claim showed a mark that was withdrawn since. A mark withdrawn
   * before any claim showed it leaves no trace.
   *
   * @param base compares with what this claim showed instead of what counts
   *   now: only the answers it showed can be missing, and only the marks it
   *   no longer showed can be taken back
   */
  missed(
    view: ClaimView | undefined,
    pair: { from: string; to: string },
    base?: ClaimView,
  ): boolean {
    return this.rowsOf(pair).some(
      (row) => unseen(view, row) && (base === undefined || !unseen(base, row)),
    );
  }

  /** {@link missed} by what was said or taken back after the claim: during its lease. */
  missedSince(view: ClaimView, pair: { from: string; to: string }): boolean {
    return this.rowsOf(pair).some(
      (row) => unseen(view, row) && (row.withdrawnSeq ?? row.answer.seq) > (view.claimedSeq ?? 0),
    );
  }

  /** Whether a claim showed a mark that touches the pair and was withdrawn since. */
  takenBack(view: ClaimView | undefined, pair: { from: string; to: string }): boolean {
    return this.rowsOf(pair).some(
      (row) => row.withdrawnSeq !== null && showed(view, row.answer.id),
    );
  }

  /**
   * {@link missed} for the placement of a process, by the answers its claim
   * showed on it (`PlacementClaim`).
   */
  missedOfProcess(shown: readonly string[] | undefined, processRef: string): boolean {
    const view = { claimedSeq: null, shownAnswers: shown ?? null };
    return (this.rowsOfProcess.get(processRef) ?? []).some((row) => unseen(view, row));
  }

  /**
   * Whether a claim did not show what people say now where an agent reported
   * a gap: at its subject, for a pool at the inner end of one of its flows
   * and the other way round, or on the card of its process's nameless starts
   * and ends where the gap joined that ({@link boundaryGaps}). By
   * {@link missed}'s rule, for the gap instead of a pair.
   *
   * @param among only these answers count
   */
  unseenAtGap(view: ClaimView | undefined, gap: GapAt, among?: ReadonlySet<string>): boolean {
    return this.atGap(gap).some(
      (row) => unseen(view, row) && (among === undefined || among.has(row.answer.id)),
    );
  }

  /**
   * Whether `later`, a claim after the one that reported a gap (`own`), showed
   * an answer there that counts now and that the gap's own claim did not.
   */
  shownAtGap(later: ClaimView, own: ClaimView, gap: GapAt): boolean {
    return this.atGap(gap).some(
      ({ answer, withdrawnSeq }) =>
        withdrawnSeq === null && showed(later, answer.id) && !showed(own, answer.id),
    );
  }

  /**
   * Whether an outside mark that counts stands at an element, process or pool,
   * or at the pool one of its message flows joins: whoever is out there has
   * been named, whatever question the mark answered.
   */
  markedOutside(subject: string): boolean {
    return this.outside.has(subject);
  }

  private rowsOf({ from, to }: { from: string; to: string }): readonly HeldRow[] {
    const a = this.rowsAt.get(from) ?? [];
    const b = from === to ? [] : (this.rowsAt.get(to) ?? []);
    return b.length === 0 ? a : a.length === 0 ? b : [...new Set([...a, ...b])];
  }

  private atGap(gap: GapAt): readonly HeldRow[] {
    const about = this.rowsAtGap.get(gap.subject) ?? [];
    const card = this.rowsAtGap.get(gapKey(gap)) ?? [];
    return card.length === 0 ? about : [...about, ...card];
  }
}

/** No ref: one has no blank. */
const gapKey = ({ subject, kind }: GapAt): string => `${kind} ${subject}`;

/**
 * The gaps at a process's nameless starts and ends that join its card „Start
 * oder Ende ohne Namen“ (`askedAlready` of the open questions): what the event
 * is called, and what triggers the process where the card asks about a start.
 * An answer on that card is one about the process, so its subject alone would
 * not say that it answers them.
 */
function boundaryGaps(ix: FactsIndex, process: ProcessEntry): GapAt[] {
  const events = [...process.refs].flatMap((ref) => ix.factsAt(ref)).filter(isUnnamedBoundary);
  const kinds: GapKind[] = ['ambiguous-name'];
  if (events.some((f) => f.kind === 'evt_start')) kinds.push('unknown-trigger');
  return events.flatMap((f) => kinds.map((kind) => ({ subject: f.ref, kind })));
}

/**
 * The gaps that join the card of a pool without a process where one of its
 * message flows ends (`askedAlready`): also at a process whose pool the flow
 * joins, which none of the flow's ends names.
 */
const PARTNER_GAPS = ['missing-partner', 'external-party-unclear'] as const satisfies GapKind[];

const modelOf = (ref: string): string => parseRef(ref).modelKey;

function addTo<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** Whether a row counted at a seq: given by then and not withdrawn yet. */
const heldAt = ({ answer, withdrawnSeq }: HeldRow, seq: number): boolean =>
  answer.seq <= seq && (withdrawnSeq ?? Infinity) > seq;

const showed = (view: ClaimView | undefined, id: string): boolean =>
  view?.shownAnswers?.includes(id) ?? false;

/** An answer the claim did not show, or a mark it showed that was withdrawn since. */
const unseen = (view: ClaimView | undefined, { answer, withdrawnSeq }: HeldRow): boolean =>
  showed(view, answer.id) === (withdrawnSeq !== null);

/**
 * Whether an answer only describes a process and the claim showed all of it: whoever judged had
 * read it. Not one the claim cut to size: people write the decisive word at the end.
 */
const weighed = (view: ClaimView | undefined, { answer, describes }: HeldRow): boolean =>
  describes && (view?.wholeAnswers?.includes(answer.id) ?? false);

const countingOf = (rows: Iterable<HeldRow>): CountingAnswer[] =>
  [...rows]
    .filter((row) => row.withdrawnSeq === null)
    .map((row) => row.answer)
    .sort((a, b) => a.seq - b.seq);

/** Whether a row can count at all, whatever the head facts say. */
const canCount = (row: AnswerRow): boolean =>
  row.questionKind !== null &&
  row.questionText !== null &&
  row.subjectVersion !== null &&
  (row.subjectType === 'ref' || row.subjectType === 'process');

function heldRow(ix: FactsIndex, row: AnswerRow, links: () => LinkFacts): HeldRow | null {
  const { questionKind, questionText } = row;
  if (!canCount(row) || questionKind === null || questionText === null) return null;
  const subject: OpenQuestionSubject = { type: row.subjectType, id: row.subjectId };
  if (!stillHolds(ix, { kind: questionKind, subject }, row.subjectVersion)) return null;
  const mark = row.kind === 'outside-landscape';
  const no = mark ? spokenNo(questionKind, row.answerText) : null;
  const outside = mark && no === null;
  // Only a mark that stands: one withdrawn stays the reason to judge again what a claim that
  // showed it led to, whatever is linked by then.
  const standing = mark && row.withdrawal === null;
  if (standing && partnerThere(links(), { kind: questionKind, subject })) return null;
  const own = ix.processes.get(row.subjectId);
  const processes =
    own === undefined
      ? []
      : questionKind === 'duplicate-process-id'
        ? [...ix.processes.values()].filter((p) => p.info.processId === own.info.processId)
        : [own];
  const box = ix.isBlackBox(row.subjectId);
  const flows = box ? ix.boxFlows(row.subjectId) : [];
  const inside = flows.flatMap((f) => f.anchor ?? []);
  return {
    answer: {
      id: row.id,
      subject: row.subjectId as Ref,
      questionKind,
      question: questionText,
      text: no ?? row.answerText,
      outside,
      seq: row.seq,
      at: row.createdAt,
    },
    withdrawnSeq: row.withdrawal?.seq ?? null,
    placementOnly: PLACEMENT_ONLY.has(questionKind),
    describes: !mark && own !== undefined && DESCRIBES_PROCESS.has(questionKind),
    processes: processes.map((p) => p.ref),
    ends: new Set([row.subjectId, ...processes.flatMap((p) => [...p.refs]), ...inside]),
    places: new Set(
      own === undefined
        ? [row.subjectId, ...inside].flatMap((ref) => ix.processOf(ref) ?? [])
        : processes.map((p) => p.ref),
    ),
    across: ix
      .messageFlowsAt(row.subjectId)
      .flatMap((f) => [f.from, f.to])
      .filter((end) => ix.isBlackBox(end) !== box),
    joined: [
      ...(questionKind === 'unlabelled-boundary' && own !== undefined ? boundaryGaps(ix, own) : []),
      ...inside.flatMap((ref) => PARTNER_GAPS.map((kind) => ({ subject: ref, kind }))),
    ],
  };
}

/** No answers: a project where nobody answered a question about an element, process or pool. */
export const NO_ANSWERS = new SubjectAnswers(null, [], []);

/**
 * The {@link SubjectAnswers} of these rows on a landscape, the head or what a
 * write would leave; indexes its facts only when a row can count.
 */
export function subjectAnswers(
  projectFacts: ProjectFacts,
  rows: readonly AnswerRow[],
  relations: Iterable<LinkRelation>,
): SubjectAnswers {
  const possible = rows.filter(canCount);
  if (possible.length === 0) return NO_ANSWERS;
  return new SubjectAnswers(new FactsIndex(projectFacts), possible, relations);
}

/**
 * The project's {@link SubjectAnswers} on its head. Reads the rows first, so a
 * project where none can count pays one query; the facts and relations only
 * where the caller has none.
 */
export async function loadSubjectAnswers(
  tx: Tx,
  projectId: ProjectId,
  known: { projectFacts?: ProjectFacts; relations?: Iterable<LinkRelation> } = {},
): Promise<SubjectAnswers> {
  const rows = (await tx.openQuestionAnswers.list(projectId)).filter(canCount);
  if (rows.length === 0) return NO_ANSWERS;
  const projectFacts = known.projectFacts ?? (await tx.facts.headProjectFacts(projectId));
  const relations = known.relations ?? (await tx.relations.all(projectId));
  return subjectAnswers(projectFacts, rows, relations);
}
