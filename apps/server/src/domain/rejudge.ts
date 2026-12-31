/**
 * What people say makes agents judge a pair again (M6 S5b, §4.5, owner
 * decision 17; S7): a note on a relation and an answer to an open question
 * about one of its ends are part of the basis of the pair's agent judgements
 * (`judgements.ts`), so the models whose analyses judged the pair without it
 * are queued, in the transaction that stores it. Used by the note route, the
 * answers to open questions, the revocation of auto-acceptances and the
 * one-time step for notes written before S5b. An answer about a process is
 * part of its placement's basis, too: {@link requeueAnswered} queues the
 * chain's task with the models' (`queueAnsweredProcesses`); for a note on a
 * placement that is `queueNotedPlacements` (`value-chain/queue.ts`).
 */
import type { DeclaredProcedure, ProjectFacts, ProjectId, TypedPair } from '@analyzr/contracts';

import type { Actor } from './actor.ts';
import { claimPairs } from './claim-pairs.ts';
import { gapsBack, reportedGaps, type ReportedGap } from './gaps.ts';
import { cancelTask, requeueAfterLoss, type RelationsQueueReason } from './ingest.ts';
import {
  currentlyJudged,
  isAssignedRelation,
  lastHumanNotes,
  linkJudgements,
  missingHumanInput,
  modelOf,
  noLinkJudgement,
  overruledProposals,
  pairKey,
  pairsToJudge,
  relationPair,
  reopenedPairs,
  settledPairs,
  withReopened,
  type Judgement,
} from './judgements.ts';
import {
  headLandscapeVersion,
  type AnalysisPort,
  type CurrentAnalysis,
  type RelationRecord,
  type StoredAssertion,
  type StoredNoLink,
  type SubmissionOrigin,
  type Tx,
} from './ports.ts';
import { byRelation, naturalKey } from './relation-state.ts';
import { loadSubjectAnswers, subjectAnswers, type SubjectAnswers } from './subject-answers.ts';
import {
  queueAnsweredProcesses,
  takeBackPlacementTask,
  type KnownHead,
} from './value-chain/queue.ts';

/**
 * From this many relations on, their histories are read with the project's:
 * a read by id binds one parameter each, and PostgreSQL takes 65,535 (the
 * one-time step and a revocation may bring every relation of a project).
 */
const READ_BY_ID_MAX = 1000;

/** The assertions on `relations`, maybe of others too, by relation. */
async function historiesOf(
  tx: Tx,
  projectId: ProjectId,
  relations: readonly RelationRecord[],
): Promise<Map<string, StoredAssertion[]>> {
  const ids = relations.map((r) => r.id);
  return byRelation<StoredAssertion>(
    await (ids.length > READ_BY_ID_MAX
      ? tx.assertions.listForProject(projectId)
      : tx.assertions.listForRelations(projectId, ids)),
  );
}

/**
 * Queues the origin model of every agent judgement on `relations` that a
 * human note outdated, or an answer to an open question about one of its ends
 * (M6 S7: one given while a decision settled the pair waits until the pair is
 * open again): one that is current on the facts and the procedure
 * ({@link missingHumanInput}). Nothing for a pair no agent judged, for one a
 * decision settles, a person's own link between the two ends included
 * ({@link settledPairs}), or whose end is gone ({@link isAssignedRelation}):
 * no claim would be assigned it; nor for an obsolete or manual relation. A
 * model with a queued task keeps it, a claimed one gets a follow-up.
 */
export async function requeueNotedRelations(
  tx: Tx,
  actor: Actor,
  projectId: ProjectId,
  relations: readonly RelationRecord[],
  procedure: DeclaredProcedure,
  reason: Extract<RelationsQueueReason, 'human note' | 'server start'> = 'human note',
): Promise<void> {
  const open = relations.filter(isAssignedRelation);
  if (open.length === 0) return;
  const histories = await historiesOf(tx, projectId, open);
  const notes = lastHumanNotes(open, histories);
  const answers = await loadSubjectAnswers(tx, projectId);
  const noted = answers.none ? open.filter((r) => notes.has(pairKey(relationPair(r)))) : open;
  if (noted.length === 0) return;
  const origins = await tx.submissions.origins(projectId);
  const heads = await tx.revisions.headHashes(projectId);
  const noLinks = await tx.noLinks.listLive(
    projectId,
    { pairs: noted.map(relationPair) },
    procedure,
  );
  const outdated = missingHumanInput(
    [
      ...linkJudgements(noted, histories, origins, heads, procedure, answers),
      ...noLinks.map((n) => noLinkJudgement(n, origins, notes, answers)),
    ],
    heads,
    procedure,
    answers,
  );
  if (outdated.length === 0) return;
  // Read last: hardly any note comes this far, and a project has few links drawn by hand.
  const byHand = settledPairs(
    await tx.relations.list(
      projectId,
      { type: 'manual', status: 'accepted' },
      { limit: Number.MAX_SAFE_INTEGER },
    ),
  );
  await requeueAfterLoss(
    tx,
    actor,
    projectId,
    outdated.filter((j) => !byHand.has(pairKey(j))).map((j) => j.origin),
    reason,
  );
}

/** The procedures claims name, by what an answer to an open question has judged again. */
export interface JudgingProcedures {
  relations: DeclaredProcedure;
  placements: DeclaredProcedure;
}

/** What {@link requeueAnswered} reads of a project, as the write leaves it. */
export interface AnsweredLandscape {
  projectFacts: ProjectFacts;
  /** Every live model with its head's facts hash. */
  models: ReadonlyMap<string, { factsHash: string }>;
  /** The relations that are not obsolete. */
  relations: readonly RelationRecord[];
  histories: ReadonlyMap<string, readonly StoredAssertion[]>;
  origins: ReadonlyMap<string, SubmissionOrigin>;
  /** The live no-links that are current on the facts and the procedure. */
  noLinks: readonly StoredNoLink[];
  /** The gaps asked now, and before the write. */
  gaps: readonly ReportedGap[];
  gapsBefore: readonly ReportedGap[];
  /** The models with an analysis of their head under the procedure ({@link analysedModels}). */
  analysed: ReadonlySet<string>;
  subjectAnswers: SubjectAnswers;
  /** The pairs a model's claim names (`claimPairs`); `null` where the candidates are not at hand. */
  named: ((modelKey: string) => readonly TypedPair[]) | null;
}

/** The models of {@link AnsweredLandscape.analysed}: not by a principal whose token was revoked. */
export const analysedModels = (analyses: readonly CurrentAnalysis[]): Set<string> =>
  new Set(analyses.filter((a) => !a.revoked).map((a) => a.modelKey));

/**
 * The pairs a model's claim judges on this landscape: those it names and
 * those of the search space it judges again ({@link reopenedPairs}); `null`
 * where the candidates are not at hand.
 */
function judgedAgain(
  on: AnsweredLandscape,
  judgements: readonly Judgement[],
  heads: ReadonlyMap<string, string>,
  procedure: DeclaredProcedure,
): ((modelKey: string) => readonly TypedPair[]) | null {
  const { named, subjectAnswers: answers } = on;
  if (named === null) return null;
  return withReopened(named, reopenedPairs({ judgements, named, heads, procedure, answers }));
}

/** The live agent judgements. */
function judgementsOn(
  on: AnsweredLandscape,
  heads: ReadonlyMap<string, string>,
  procedure: DeclaredProcedure,
): Judgement[] {
  const { relations, histories, origins, subjectAnswers: answers } = on;
  const notes = lastHumanNotes(relations, histories);
  return [
    ...linkJudgements(relations, histories, origins, heads, procedure, answers),
    ...on.noLinks.map((n) => noLinkJudgement(n, origins, notes, answers)),
  ];
}

/** Those on pairs the answers `changed` touch. */
function touchedBy(
  on: AnsweredLandscape,
  changed: ReadonlySet<string>,
  judgements: () => readonly Judgement[],
): Judgement[] {
  const ends = new Set([...changed].flatMap((id) => [...on.subjectAnswers.touches(id)]));
  return ends.size === 0 ? [] : judgements().filter((j) => ends.has(j.from) || ends.has(j.to));
}

/**
 * The models agents have to analyse again for the answers `changed`, given
 * or withdrawn: per judgement those outdate ({@link missingHumanInput}) on a
 * pair a claim would be assigned, its origin model, or the pair's other model
 * where only that one's claim names the pair; and each model an agent
 * reported a gap on at an answered subject, or whose gap a withdrawn mark had
 * ended, where something else was said that no claim showed. Nothing for a pair no agent
 * judged, for one a decision settles, nor for one that is only search space,
 * unless its no-link lost its ground ({@link reopenedPairs}): its origin.
 */
export function modelsToAsk(
  on: AnsweredLandscape,
  changed: ReadonlySet<string>,
  procedure: DeclaredProcedure,
): Set<string> {
  const heads = headHashes(on);
  const settled = settledPairs(on.relations);
  let all: readonly Judgement[] = [];
  const outdated = missingHumanInput(
    touchedBy(on, changed, () => (all = judgementsOn(on, heads, procedure))),
    heads,
    procedure,
    on.subjectAnswers,
  );
  const judges = judgedAgain(on, all, heads, procedure);
  const names = new Map<string, ReadonlySet<string>>();
  const namesPair = (modelKey: string, key: string): boolean => {
    // Without the candidates: rather a run that finds nothing than an answer nobody reads.
    if (judges === null) return true;
    let keys = names.get(modelKey);
    if (keys === undefined) {
      keys = new Set(judges(modelKey).map(pairKey));
      names.set(modelKey, keys);
    }
    return keys.has(key);
  };
  const out = new Set<string>();
  for (const j of outdated) {
    const key = pairKey(j);
    if (settled.has(key)) continue;
    const asker = [j.origin, modelOf(j.from), modelOf(j.to)].find((m) => namesPair(m, key));
    if (asker !== undefined) out.add(asker);
  }
  const back = new Set(gapsBack(on.gapsBefore, on.gaps));
  for (const gap of on.gaps) {
    const among = back.has(gap) ? undefined : changed;
    if (on.subjectAnswers.unseenAtGap(gap.view, gap, among)) out.add(gap.modelKey);
  }
  return out;
}

const headOf = ({ projectFacts, relations, subjectAnswers }: AnsweredLandscape): KnownHead => ({
  projectFacts,
  relations,
  answers: subjectAnswers,
});

const headHashes = (on: AnsweredLandscape): Map<string, string> =>
  new Map([...on.models].map(([key, m]) => [key, m.factsHash]));

/**
 * Queues {@link modelsToAsk} in the transaction that stored or withdrew the
 * answers `changed`, once for all of them; a model with a queued task keeps
 * it, a claimed one gets a follow-up (its submission queues one more where its
 * own claim did not show the answer). Then the value chain's task, for the
 * open processes the answers are about (`queueAnsweredProcesses`), by the same
 * rules. `on` is the project as the write leaves it.
 */
export async function requeueAnswered(
  tx: Tx,
  actor: Actor,
  projectId: ProjectId,
  on: AnsweredLandscape,
  changed: ReadonlySet<string>,
  procedures: JudgingProcedures,
): Promise<void> {
  const models = modelsToAsk(on, changed, procedures.relations);
  if (models.size > 0) await requeueAfterLoss(tx, actor, projectId, models, 'human note');
  await queueAnsweredProcesses(tx, actor, projectId, headOf(on), changed, procedures.placements);
}

/**
 * Cancels the queued work the withdrawn marks `changed` caused: of the models
 * whose pairs or gaps they touch, a queued relations task that was queued for
 * what somebody said and has nothing left to judge, neither a pair nor a gap
 * an answer waits at, nor a proposal to withdraw that an agent denied while
 * the mark came ({@link overruledProposals}). Not one something else needs,
 * too: a person queued it by hand, or a judgement was lost meanwhile
 * (`requeue_after`). Nor one that is the first analysis of its head: it is
 * the model's only offer. Likewise the value chain's queued task, with no
 * process left to judge (`takeBackPlacementTask`). A follow-up a running
 * claim already owes stays; it may have other causes and may then find
 * nothing.
 */
export async function takeBackQueued(
  tx: Tx,
  actor: Actor,
  projectId: ProjectId,
  on: AnsweredLandscape,
  changed: ReadonlySet<string>,
  procedures: JudgingProcedures,
): Promise<void> {
  const { subjectAnswers: answers } = on;
  await takeBackPlacementTask(tx, actor, projectId, headOf(on), changed, procedures.placements);
  const procedure = procedures.relations;
  const heads = headHashes(on);
  const judgements = judgementsOn(on, heads, procedure);
  const judges = judgedAgain(on, judgements, heads, procedure);
  if (judges === null) return;
  const touched = new Set([
    ...[...changed].flatMap((id) => [...answers.touches(id)].map(modelOf)),
    ...touchedBy(on, changed, () => judgements).flatMap((j) => [
      j.origin,
      modelOf(j.from),
      modelOf(j.to),
    ]),
  ]);
  const judged = new Set(judgements.filter((j) => j.current).map(pairKey));
  const overruled = overruledProposals(
    on.relations,
    on.noLinks,
    on.histories,
    on.origins,
    heads,
    procedure,
    answers,
  ).map(({ relation }) => relation);
  for (const key of [...touched].filter((k) => on.analysed.has(k)).sort()) {
    const model = await tx.models.findByKey(projectId, key);
    const task = model === null ? null : await tx.tasks.latest(projectId, model.id, ['queued']);
    if (model === null || task === null) continue;
    const [queued] = await tx.events.list(projectId, { afterSeq: task.seq - 1, limit: 1 });
    if (queued?.payload['reason'] !== ('human note' satisfies RelationsQueueReason)) continue;
    if ((await tx.tasks.findInProject(projectId, task.id))?.requeueAfter) continue;
    if (on.gaps.some((g) => g.modelKey === key && answers.unseenAtGap(g.view, g))) continue;
    const left = pairsToJudge({ models: [key], namedOf: judges, relations: on.relations, judged });
    if (left.size > 0) continue;
    if (overruled.some((r) => modelOf(r.fromRef) === key || modelOf(r.toRef) === key)) continue;
    await cancelTask(tx, actor, projectId, model, task, 'nothing left to judge');
  }
}

/**
 * Queues agents for the pairs decisions settled ({@link settledPairs}) until
 * this write took them back (a link drawn by hand rejected, an accepted
 * relation held), where no agent judgement is current: nobody was assigned
 * such a pair while it was settled, so nothing else brings it a task. Per
 * pair one model whose claim is assigned it, one with a queued task first; of
 * the search space that is a no-link that lost its ground meanwhile
 * ({@link reopenedPairs}). A pair no claim is assigned queues nothing, nor does
 * a revoked auto-acceptance, which leaves the open proposal that had set the
 * rule off.
 *
 * @param before the relations as they were
 */
export async function requeueUnsettled(
  tx: Tx,
  deps: { analysis: Pick<AnalysisPort, 'cachedCandidatePass'> },
  actor: Actor,
  projectId: ProjectId,
  before: readonly RelationRecord[],
  procedure: DeclaredProcedure,
): Promise<void> {
  const was = settledPairs(before);
  if (was.size === 0) return;
  const relations = (await tx.relations.all(projectId)).filter((r) => r.status !== 'obsolete');
  const settled = settledPairs(relations);
  const freed = new Set([...was].filter((key) => !settled.has(key)));
  if (freed.size === 0) return;
  const pass = deps.analysis.cachedCandidatePass(await headLandscapeVersion(tx, projectId));
  const gone = before.filter((r) => [...settledPairs([r])].some((key) => freed.has(key)));
  const ends = [...new Set(gone.flatMap((r) => [modelOf(r.fromRef), modelOf(r.toRef)]))].sort();
  if (pass === undefined) {
    // Rather a run that finds nothing than a pair nobody judges.
    await requeueAfterLoss(tx, actor, projectId, ends, 'human note');
    return;
  }
  const heads = await tx.revisions.headHashes(projectId);
  const projectFacts = await tx.facts.headProjectFacts(projectId);
  const pairs = claimPairs(projectFacts, pass, relations);
  const named = (modelKey: string): readonly TypedPair[] => pairs.named(modelKey);
  const answers = await loadSubjectAnswers(tx, projectId, { projectFacts, relations });
  const origins = await tx.submissions.origins(projectId);
  // A pair of the search space has no relation, so no note either.
  const noLinks = answers.none ? [] : await tx.noLinks.listLive(projectId, {}, procedure);
  const judgements = noLinks.map((n) => noLinkJudgement(n, origins, new Map(), answers));
  const claimed = withReopened(
    named,
    reopenedPairs({ judgements, named, heads, procedure, answers }),
  );
  const judges = new Map<string, { pair: TypedPair; models: string[] }>();
  for (const modelKey of ends) {
    for (const pair of claimed(modelKey)) {
      const key = pairKey(pair);
      if (!freed.has(key)) continue;
      const entry = judges.get(key) ?? { pair, models: [] };
      entry.models.push(modelKey);
      judges.set(key, entry);
    }
  }
  if (judges.size === 0) return;
  const own = relations.filter((r) => judges.has(naturalKey(r.type, r.fromRef, r.toRef)));
  const judged = currentlyJudged(
    own,
    await tx.noLinks.listLive(
      projectId,
      { pairs: [...judges.values()].map(({ pair }) => pair) },
      procedure,
    ),
    await historiesOf(tx, projectId, own),
    origins,
    heads,
    procedure,
    answers,
  );
  const due = [...judges].filter(([key]) => !judged.has(key)).map(([, { models }]) => models);
  const queued = new Set<string>();
  for (const key of new Set(due.flat())) {
    const model = await tx.models.findByKey(projectId, key);
    if (model && (await tx.tasks.latest(projectId, model.id, ['queued']))) queued.add(key);
  }
  const models = due.flatMap((of) => of.find((key) => queued.has(key)) ?? of.slice(0, 1));
  await requeueAfterLoss(tx, actor, projectId, models, 'human note');
}

/**
 * Queues what outside marks outdate that count again because a decision or
 * a revocation took their partner away (M6 S7): while a relation at a marked
 * element was accepted, the mark spoke no more (`partnerThere`), and agents
 * judged the element's other pairs without it. For the write that takes
 * relations out of `accepted`, in its transaction; the processes at such an
 * element, too, where their placement was judged meanwhile. An upload or a
 * deletion that takes a relation away queues only the models it queues anyway.
 * Without a live mark in a model of these relations it reads no more than the
 * answers.
 *
 * @param before the relations as they were, only the accepted ones matter
 */
export async function requeueMarksBack(
  tx: Tx,
  deps: { analysis: Pick<AnalysisPort, 'cachedCandidatePass'> },
  actor: Actor,
  projectId: ProjectId,
  before: readonly RelationRecord[],
  procedures: JudgingProcedures,
): Promise<void> {
  const procedure = procedures.relations;
  const was = new Map(before.filter((r) => r.status === 'accepted').map((r) => [r.id, r]));
  if (was.size === 0) return;
  const rows = await tx.openQuestionAnswers.list(projectId);
  // A mark is silenced only by a relation at an element of its own model (`partnerThere`).
  const ends = new Set([...was.values()].flatMap((r) => [modelOf(r.fromRef), modelOf(r.toRef)]));
  const near = rows.some(
    (r) =>
      r.kind === 'outside-landscape' &&
      r.withdrawal === null &&
      (r.subjectType === 'ref' || r.subjectType === 'process') &&
      ends.has(modelOf(r.subjectId)),
  );
  if (!near) return;
  const projectFacts = await tx.facts.headProjectFacts(projectId);
  const all = await tx.relations.all(projectId);
  const relations = all.filter((r) => r.status !== 'obsolete');
  const answers = subjectAnswers(projectFacts, rows, relations);
  const counted = subjectAnswers(
    projectFacts,
    rows,
    all.map((r) => was.get(r.id) ?? r),
  );
  const silent = new Set(counted.counting.map((a) => a.id));
  const back = answers.counting.filter((a) => !silent.has(a.id)).map((a) => a.id);
  if (back.length === 0) return;
  const heads = await tx.revisions.headHashes(projectId);
  const pass = deps.analysis.cachedCandidatePass(await headLandscapeVersion(tx, projectId));
  const pairs = pass === undefined ? null : claimPairs(projectFacts, pass, relations);
  const analyses = await tx.submissions.currentAnalyses(projectId, procedure);
  await requeueAnswered(
    tx,
    actor,
    projectId,
    {
      projectFacts,
      models: new Map([...heads].map(([key, factsHash]) => [key, { factsHash }])),
      relations,
      histories: byRelation<StoredAssertion>(await tx.assertions.listForProject(projectId)),
      origins: await tx.submissions.origins(projectId),
      noLinks: (await tx.noLinks.listLive(projectId, {}, procedure)).filter((n) => n.current),
      gaps: reportedGaps(analyses, projectFacts.models, answers),
      gapsBefore: reportedGaps(analyses, projectFacts.models, counted),
      analysed: analysedModels(analyses),
      subjectAnswers: answers,
      named: pairs === null ? null : (modelKey) => pairs.named(modelKey),
    },
    new Set(back),
    procedures,
  );
}
