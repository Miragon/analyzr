/**
 * The analysis pipeline (CONCEPT §3 "Claim and lease", M2 items 1–3, M4b):
 * claim, submit, release, the pending long-poll, requeue and the task list,
 * for both task kinds: `relations` (a model revision) and `placement` (the
 * value chain, `placement-tasks.ts`). Claims and submissions need
 * `analyzr:propose` and the editor role in the task's project; the lease token
 * binds a claim to its task and principal.
 */
import {
  LEASE_MINUTES,
  MAX_ATTEMPTS,
  type CandidatePassState,
  MAX_SUBMISSION_BYTES,
  MAX_UNCOVERED_PAIRS,
  VALUE_CHAIN_KEY,
  capFindingRefs,
  isRef,
  newId,
  parseRef,
  type AnalysisKind,
  type AnalysisQuery,
  type AnalysisSubmission,
  type AnalysisSubmissionResult,
  type AnalysisTaskId,
  type AnalysisTaskPage,
  type Candidate,
  type ClaimAnalysisBody,
  type ClaimResult,
  type ClaimedRelationsAnalysis,
  type DeclaredProcedure,
  type NoLinkOutcome,
  type PendingAnalyses,
  type PendingQuery,
  type ProjectFacts,
  type ProjectId,
  type Ref,
  type ReleaseAnalysisBody,
  type ReleaseResult,
  type RequeueBody,
  type RequeueResult,
  type SubmissionItemResult,
  type SubmissionResult,
  type SubmitAnalysisBody,
  type TypedPair,
} from '@analyzr/contracts';

import { sourceKindOf, type Actor } from '../actor.ts';
import { autoAcceptRelations, type RelationTrigger } from '../auto-accept/apply.ts';
import { renderClaimInput, wholeAnswers, withAnswers, type ClaimModel } from '../claim-input.ts';
import { claimPairs } from '../claim-pairs.ts';
import { decodeCursor, toPage } from '../cursor.ts';
import { DomainError } from '../errors.ts';
import { visibleFindings } from '../findings.ts';
import { headFingerprints } from '../fingerprints.ts';
import { checkGaps, gapSubjects } from '../gaps.ts';
import { cancelTask, queueTask, type RelationsQueueReason } from '../ingest.ts';
import {
  currentlyJudged,
  heldAssignment,
  isAssignedRelation,
  isCurrent,
  lastHumanNotes,
  linkJudgements,
  livePipelineProposals,
  modelOf,
  noLinkJudgement,
  notedSince,
  overruledProposals,
  pairKey,
  planClaim,
  relationPair,
  reopenedPairs,
  sawNotes,
  settledPairs,
  shownHumanNotes,
  staleFor,
  type JudgementBasis,
  type PartnerTask,
} from '../judgements.ts';
import { leaseTokenHash, newLeaseToken, sameLeaseHash } from '../lease.ts';
import { touchRelations, validateNoLink } from '../no-links.ts';
import { jsonBytes, storablePayload } from '../payload.ts';
import { effectiveScopes, evaluate, policy } from '../policy.ts';
import {
  headLandscapeVersion,
  type AssertionRecord,
  type CandidatePassOutcome,
  type ChainTaskDetail,
  type ModelTaskDetail,
  type ModelTaskRecord,
  type NoLinkRecord,
  type ProjectRecord,
  type RelationRecord,
  type StoredAssertion,
  type StoredNoLink,
  type SubmissionOrigin,
  type TaskDetail,
  type Tx,
} from '../ports.ts';
import {
  applyProposal,
  validateProposal,
  withdrawStance,
  type ProposalContext,
} from '../proposals.ts';
import { byRelation, naturalKey } from '../relation-state.ts';
import { sameProcedure } from '../status.ts';
import { loadSubjectAnswers, type SubjectAnswers } from '../subject-answers.ts';
import { trustByModel } from '../trust.ts';
import {
  cancelPlacementTask,
  loadPipelineInputs,
  insertPlacementTask,
} from '../value-chain/queue.ts';
import { loadChainState } from '../value-chain/chain-state.ts';
import { toAnalysisTask } from '../views.ts';
import { ALL, type UseCaseDeps } from './deps.ts';
import { warmHeadPass } from './head-passes.ts';
import { renderPlacementClaim, submitPlacementAnalysis } from './placement-tasks.ts';

const MINUTE = 60_000;
/**
 * Claim rounds per call: a round after the first runs only when a placement
 * task had nothing left to judge (cancelled, freeing its slot), and a
 * cancelled chain task leaves no open task, so a few rounds always suffice.
 */
const CLAIM_ROUNDS = 10;

/**
 * The projects a claim or the pending count covers: the given one (policy
 * `propose`), else every project where the caller may propose (editor or
 * better, CONCEPT §3). A credential without `analyzr:propose` is refused even
 * without a project.
 */
async function eligibleProjects(
  tx: Tx,
  actor: Actor,
  projectRef: string | undefined,
): Promise<ProjectRecord[]> {
  if (projectRef !== undefined) {
    return [(await policy.require(tx, actor, 'propose', projectRef)).project];
  }
  if (!effectiveScopes(actor.scopes).has('analyzr:propose')) {
    throw new DomainError('insufficient-scope', 'requires scope analyzr:propose');
  }
  if (actor.binding) {
    const denial = evaluate(actor, 'propose', actor.binding.role);
    if (denial) throw new DomainError(denial.code, denial.detail);
    const project = await tx.projects.findByRef(actor.binding.projectId);
    return project ? [project] : [];
  }
  const rows = await tx.projects.listForPrincipal(actor.principalId, { limit: ALL });
  return rows.filter((p) => evaluate(actor, 'propose', p.role) === null);
}

/** Resolves a task id to its project (404 for unknown and foreign tasks) and checks `permission`. */
async function taskProject(
  tx: Tx,
  actor: Actor,
  taskId: AnalysisTaskId,
  permission: 'propose' | 'read',
): Promise<ProjectRecord> {
  const projectId = await tx.tasks.projectOf(taskId);
  if (!projectId) throw new DomainError('not-found', 'analysis task not found');
  return (await policy.require(tx, actor, permission, projectId)).project;
}

function leaseLost(): DomainError {
  return new DomainError(
    'lease-lost',
    'the lease is not yours any more (expired and claimed again, released, or a wrong token)',
  );
}

const touches = (r: RelationRecord, modelKey: string) =>
  r.fromRef.startsWith(`${modelKey}#`) || r.toRef.startsWith(`${modelKey}#`);

const touchesPair = (p: { from: string; to: string }, modelKey: string) =>
  p.from.startsWith(`${modelKey}#`) || p.to.startsWith(`${modelKey}#`);

type NoLinkEnds = Pick<StoredNoLink, 'type' | 'fromRef' | 'toRef'>;

const noLinkPair = (n: NoLinkEnds): TypedPair => ({ type: n.type, from: n.fromRef, to: n.toRef });

const noLinkKey = (n: NoLinkEnds) => pairKey(noLinkPair(n));

const relationKey = (r: Pick<RelationRecord, 'type' | 'fromRef' | 'toRef'>) =>
  naturalKey(r.type, r.fromRef, r.toRef);

/**
 * The pairs of a claim, by key, that people spoke about without its
 * submission knowing, so that a follow-up judges them: its assignment and the
 * assigned relations touching its model that no decision settled since. Of
 * those it judged (`answered`), every one with something it did not show; of
 * those it left out only what came during its lease, since a pair beyond a
 * claim's bound is in no claim of the model and would bring a follow-up each
 * time.
 *
 * @param noted the relations a human noted since the claim ({@link notedSince})
 */
function missedPairs(
  task: ModelTaskDetail,
  relations: readonly RelationRecord[],
  noted: ReadonlyMap<string, unknown>,
  answers: SubjectAnswers,
  answered: (key: string) => boolean,
): Map<string, TypedPair> {
  const own = new Map((task.assignment ?? []).map((p) => [pairKey(p), p]));
  for (const r of relations) {
    if (r.type === 'manual' || r.status === 'obsolete' || !touches(r, task.modelKey)) continue;
    if (isAssignedRelation(r)) own.set(relationKey(r), relationPair(r));
    else own.delete(relationKey(r));
  }
  for (const key of settledPairs(relations)) own.delete(key);
  return new Map(
    [...own].filter(([key, pair]) =>
      answered(key)
        ? noted.has(key) || answers.missed(task, pair)
        : answers.missedSince(task, pair),
    ),
  );
}

/**
 * The pairs each model's claim would name now, by the head's candidate pass at hand (`version`);
 * none without one: rather a follow-up that finds nothing than a pair nobody
 * judges.
 */
function namedNow(
  deps: Pick<UseCaseDeps, 'analysis'>,
  projectFacts: ProjectFacts,
  version: string,
  relations: Iterable<RelationRecord>,
): (modelKey: string) => readonly TypedPair[] {
  const pass = deps.analysis.cachedCandidatePass(version);
  if (pass === undefined) return () => [];
  const live = [...relations].filter((r) => r.status !== 'obsolete');
  const pairs = claimPairs(projectFacts, pass, live);
  return (modelKey) => pairs.named(modelKey);
}

/** A claimed task of this call, with its lease token. */
interface Claimed<T extends TaskDetail = TaskDetail> {
  task: T;
  token: string;
  project: ProjectRecord;
}

const isModelTask = (c: Claimed): c is Claimed<ModelTaskDetail> => c.task.subjectKind === 'model';
const isChainTask = (c: Claimed): c is Claimed<ChainTaskDetail> =>
  c.task.subjectKind === 'value_chain';

/**
 * The subject part of a task event's payload (`analysis.claimed`,
 * `analysis.released`, `analysis.failed`) and its subject ref: the model of a
 * relations task (unchanged since M2), the chain of a placement task.
 */
function taskSubject(task: TaskDetail): { subjectRef: string; payload: Record<string, unknown> } {
  return task.subjectKind === 'model'
    ? {
        subjectRef: task.modelKey,
        payload: {
          taskId: task.id,
          kind: task.kind,
          modelId: task.modelId,
          modelKey: task.modelKey,
        },
      }
    : {
        subjectRef: task.valueChainId,
        payload: {
          taskId: task.id,
          kind: task.kind,
          valueChainId: task.valueChainId,
          key: task.valueChainKey,
        },
      };
}

/**
 * `compatible` candidates a claim input lists at most (owner decision 36):
 * nobody's assignment, only the search space for missing partners, so beyond
 * this the lowest-ranked of each endpoint are left out. The candidates of
 * every other basis stay complete (the assignment, judged, skipped and
 * settled pairs). The largest claim on `nordwind-handel` lists 251
 * candidates of all bases.
 */
export const CLAIM_COMPATIBLE_CANDIDATES = 1000;

/**
 * The candidates in their order, of the `compatible` ones at most
 * {@link CLAIM_COMPATIBLE_CANDIDATES} (owner decision 36, „Alle beheben“):
 * shared out over the model's endpoints, a quota each, the best of each
 * first (round by round, each endpoint with compatible candidates left gets
 * its next best, endpoints by ref), so one endpoint with many partners does
 * not crowd out the others. `omitted`: how many were left out.
 *
 * @param modelKey the claimed model: a pair's endpoint in it (its `from`
 *   where both are) is the one whose quota the pair takes
 */
export function boundCompatible<T extends { basis: string; from: string; to: string }>(
  candidates: readonly T[],
  modelKey: string,
): { candidates: T[]; omitted: number } {
  const compatible = candidates.filter((c) => c.basis === 'compatible');
  if (compatible.length <= CLAIM_COMPATIBLE_CANDIDATES) {
    return { candidates: [...candidates], omitted: 0 };
  }
  const byEndpoint = new Map<string, T[]>();
  for (const c of compatible) {
    const own = modelOf(c.from) === modelKey ? c.from : c.to;
    const list = byEndpoint.get(own);
    if (list === undefined) byEndpoint.set(own, [c]);
    else list.push(c);
  }
  const queues = [...byEndpoint]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, list]) => list);
  const kept = new Set<T>();
  for (let round = 0; kept.size < CLAIM_COMPATIBLE_CANDIDATES; round++) {
    let any = false;
    for (const list of queues) {
      const next = list[round];
      if (next === undefined) continue;
      any = true;
      kept.add(next);
      if (kept.size === CLAIM_COMPATIBLE_CANDIDATES) break;
    }
    if (!any) break;
  }
  return {
    candidates: candidates.filter((c) => c.basis !== 'compatible' || kept.has(c)),
    omitted: compatible.length - kept.size,
  };
}

/** `ClaimBounds.candidates` of one model: the pass as its endpoints saw it. */
function modelPassState(pass: CandidatePassOutcome, modelKey: string): CandidatePassState {
  if (!pass.ok) return { state: 'unavailable', reason: pass.reason };
  const { partnersPerEndpoint, byModel } = pass.pass.bounds;
  const left = byModel.get(modelKey);
  return left === undefined
    ? { state: 'complete', partnersPerEndpoint }
    : { state: 'bounded', partnersPerEndpoint, models: 1, ...left };
}

/** Normalizes `kinds` of the pending query (one value or a list). */
function kindsOf(kinds: PendingQuery['kinds']): AnalysisKind[] {
  return Array.isArray(kinds) ? kinds : [kinds];
}

/**
 * Renders the inputs of freshly claimed tasks inside the claim transaction,
 * under the project lock (judge each pair once): the state at the claim's
 * `claimed_seq` is exactly what the input shows. Per task it lists the
 * current judgements and the skipped pairs, and stores the assignment, so a
 * later claim of a partner reads what this claim was told. The answers to
 * open questions it shows (M6 S7) are stored with the task, too: its
 * judgements rest on them. Tasks of one call are planned in order: a later
 * one sees the earlier ones' assignments and what they were shown.
 * A model's assigned relations and candidates of an assigned basis beyond
 * its pair bound (`claimPairs`, „Kappen, Rest als Befund“, the relations
 * first) are no candidates here and no relations it lists (unless judged),
 * so no assignment and never `uncovered`; `bounds.pairsOmitted` counts them
 * and the model's finding `claim-bound` names them (but not those only the
 * other model hints at, `claimBoundFinding`). Each project's candidate pass
 * is one at hand (`passes`, computed before the transaction): the claim
 * takes no relations task of a project without one.
 */
async function renderClaims(
  tx: Tx,
  deps: UseCaseDeps,
  actor: Actor,
  claimed: readonly Claimed<ModelTaskDetail>[],
  passes: ReadonlyMap<ProjectId, CandidatePassOutcome>,
  now: Date,
  leaseUntil: Date,
): Promise<ClaimedRelationsAnalysis[]> {
  const procedure = deps.expectedProcedure();
  const result: ClaimedRelationsAnalysis[] = [];
  const byProject = new Map<ProjectId, Claimed<ModelTaskDetail>[]>();
  for (const c of claimed) byProject.set(c.project.id, [...(byProject.get(c.project.id) ?? []), c]);
  for (const [projectId, group] of byProject) {
    const projectFacts = await tx.facts.headProjectFacts(projectId);
    const relations = (await tx.relations.all(projectId)).filter((r) => r.status !== 'obsolete');
    const histories = byRelation<StoredAssertion>(await tx.assertions.listForProject(projectId));
    // As `GET …/findings` lists them; the input keeps those touching the model.
    const findings = visibleFindings(await tx.findings.list(projectId), relations);
    const heads = await tx.revisions.headHashes(projectId);
    const origins = await tx.submissions.origins(projectId);
    // What the upload behind each head declared: an amended head's own source does not say.
    const trust = trustByModel(await tx.revisions.headTrustRows(projectId));
    const notes = lastHumanNotes(relations, histories);
    const answers = await loadSubjectAnswers(tx, projectId, { projectFacts, relations });
    const links = linkJudgements(relations, histories, origins, heads, procedure, answers);
    const settled = settledPairs(relations);
    // Open relations tasks by model key; this call's tasks are claimed already, without
    // assignment. Placement tasks judge no pairs.
    const open = new Map<string, ModelTaskDetail>();
    for (const state of ['queued', 'claimed'] as const) {
      for (const t of await tx.tasks.list(
        projectId,
        { state, kind: 'relations' },
        { limit: ALL },
      )) {
        if (t.subjectKind === 'model') open.set(t.modelKey, t);
      }
    }
    // The landscape's candidate pass, once per version (owner decision 36), computed before
    // this transaction: at hand, or `too-complex` and the claims say so.
    const pass = passes.get(projectId);
    if (pass === undefined)
      throw new Error(`claimed a relations task of ${projectId} without its pass`);
    // The pairs a claim names („Kappen, Rest als Befund“): a model's assigned relations (assigned
    // like systematic candidates, whatever their pair's basis) and candidates of an assigned
    // basis, the relations first (blind review 14); those beyond its bound are no candidate and
    // no assignment of its claim, as the pairs to judge count them.
    const pairs = claimPairs(projectFacts, pass, relations);
    const around = (modelKey: string): readonly Candidate[] => {
      if (!pass.ok) return [];
      const beyond = pairs.beyond(modelKey);
      const all = pass.pass.around(modelKey);
      return beyond.size === 0 ? all : all.filter((c) => !beyond.has(pairKey(c)));
    };
    // What a partner's claim would assign (rule 2 stays symmetric), within its bound.
    const partnerCandidates = new Map<string, ReadonlySet<string>>();
    const candidatesOf = (modelKey: string) => {
      let keys = partnerCandidates.get(modelKey);
      if (!keys) {
        keys = new Set(pairs.named(modelKey).map(pairKey));
        partnerCandidates.set(modelKey, keys);
      }
      return keys;
    };
    // What no claim names and yet somebody judges again, for what people said (M6 S7).
    const reopened = answers.none
      ? []
      : reopenedPairs({
          judgements: (await tx.noLinks.listLive(projectId, {}, procedure)).map((n) =>
            noLinkJudgement(n, origins, notes, answers),
          ),
          named: (modelKey) => pairs.named(modelKey),
          heads,
          procedure,
          answers,
        });

    for (const { task, token, project } of group) {
      const model = await claimModel(tx, task, trust.get(task.modelKey)?.derivedKind ?? null);
      const head = await tx.revisions.findInProject(projectId, task.modelId, model.revisionId);
      const partners = new Map<string, PartnerTask>();
      for (const t of open.values()) {
        if (t.modelKey === task.modelKey) continue;
        if (t.state === 'queued') {
          partners.set(t.modelKey, {
            state: 'queued',
            live: false,
            assignment: new Set(),
            sawClaimant: false,
          });
          continue;
        }
        const assignment = new Set(heldAssignment(t, notes, answers).map(pairKey));
        const live = t.leaseUntil !== null && t.leaseUntil > now;
        partners.set(t.modelKey, {
          state: 'claimed',
          live,
          assignment,
          sawClaimant:
            live && assignment.size > 0 && (await sawModel(tx, projectId, t, task, head?.seq)),
        });
      }
      const candidates = around(task.modelKey);
      const noLinks = await tx.noLinks.listLive(
        projectId,
        { touchingModelKey: task.modelKey },
        procedure,
      );
      const plan = planClaim({
        modelKey: task.modelKey,
        candidates,
        relations: pairs.relations(task.modelKey),
        judgements: [
          ...links.filter((j) => touchesPair(j, task.modelKey)),
          ...noLinks.map((n) => noLinkJudgement(n, origins, notes, answers)),
        ],
        settled,
        partners,
        partnerCandidates: candidatesOf,
        reopened,
      });
      await tx.tasks.setAssignment(projectId, task.id, plan.assignment);
      // Each pair is listed once: a judged or skipped pair only in `judged` or `skip`,
      // so `candidates` holds what is left to judge (the assignment, the `compatible`
      // search space, bounded, and settled pairs) and a late claim stays small.
      const listed = new Set([...plan.judged, ...plan.skip].map(pairKey));
      // The search space this claim judges again is in it whatever the bounds leave out, also a
      // pair an agent found with a tool, which is no candidate.
      const assigned = new Set(plan.assignment.map(pairKey));
      const again = reopened.filter(
        (r) => r.origin === task.modelKey && assigned.has(pairKey(r.pair)),
      );
      const unranked = new Map<string, Candidate>(
        again.map(({ pair }) => [
          pairKey(pair),
          { ...pair, basis: 'compatible', score: 0, signals: {} },
        ]),
      );
      const unlisted = candidates.filter((c) => !listed.has(pairKey(c)));
      const bounded = boundCompatible(
        unlisted.filter((c) => !unranked.has(pairKey(c))),
        task.modelKey,
      );
      const kept = new Set(bounded.candidates);
      const inOrder = unlisted.filter((c) => kept.has(c) || unranked.has(pairKey(c)));
      for (const c of inOrder) unranked.delete(pairKey(c));
      const passState = modelPassState(pass, task.modelKey);
      const beyond = new Set([...pairs.beyond(task.modelKey)].filter((key) => !assigned.has(key)));
      const pairsOmitted = beyond.size;
      const bound = pairs.finding(task.modelKey);
      const input = renderClaimInput({
        model,
        projectFacts,
        landscape: pairs.landscape(),
        candidates: [...inOrder, ...unranked.values()],
        bounds: {
          ...(passState.state === 'complete' ? {} : { candidates: passState }),
          ...(bounded.omitted > 0 ? { compatibleOmitted: bounded.omitted } : {}),
          ...(pairsOmitted > 0 ? { pairsOmitted } : {}),
        },
        // Every relation touching the model but those its bound leaves out: the procedure judges
        // each listed one in neither `judged` nor `skip` (blind review 14).
        relations: relations.filter(
          (r) =>
            touches(r, task.modelKey) &&
            !(
              r.type !== 'manual' &&
              isAssignedRelation(r) &&
              beyond.has(pairKey(relationPair(r))) &&
              !listed.has(pairKey(relationPair(r)))
            ),
        ),
        histories,
        // As `GET …/findings` lists them: the model's `claim-bound` too.
        findings: bound === null ? findings : [...findings, bound],
        judged: plan.judged,
        skip: plan.skip,
        again: again.map(({ pair, reason }) => ({ ...pair, reason })),
        claimant: actor.principalId,
      });
      // The model's `claim-bound` with at most MAX_FINDING_REFS refs, counting them all (blind
      // review 12): a model of thousands of endpoints names thousands.
      if (input.findings) {
        input.findings = input.findings.map((f) =>
          f.kind === 'claim-bound' ? capFindingRefs(f) : f,
        );
      }
      // The partners' ends include the `compatible` candidates': a link found there would be
      // judged again for an answer this claim did not show.
      const shown = answers.forClaim(task.modelKey, [
        ...Object.keys(input.partners),
        ...[...plan.judged, ...plan.skip].flatMap((p) => [p.from, p.to]),
      ]);
      const answered = withAnswers(input, shown);
      const shownAnswers = shown.map((a) => a.id);
      const whole = wholeAnswers(shown, answered.answers);
      if (shown.length > 0) {
        await tx.tasks.setShownAnswers(projectId, task.id, shownAnswers, whole);
      }
      // Before the next task of this call is planned: it leaves this one's pairs to it.
      open.set(task.modelKey, {
        ...task,
        assignment: plan.assignment,
        shownAnswers,
        wholeAnswers: whole,
      });
      result.push({
        kind: 'relations',
        taskId: task.id,
        projectId: project.id,
        projectKey: project.key,
        modelId: task.modelId,
        modelKey: task.modelKey,
        revisionId: task.revisionId,
        attempt: task.attempts,
        leaseToken: token,
        leaseUntil: leaseUntil.toISOString(),
        procedure,
        input: answered,
      });
    }
  }
  // In claim order.
  return claimed
    .map((c) => result.find((i) => i.taskId === c.task.id))
    .filter((i) => i !== undefined);
}

/**
 * Whether the claim of `partner` saw the model of `task` as it is now: the
 * model's revision at the partner's `claimed_seq` has the task's facts (no
 * newer revision, or only layout changes since).
 *
 * @param headSeq seq of the model's head revision
 */
async function sawModel(
  tx: Tx,
  projectId: ProjectId,
  partner: ModelTaskDetail,
  task: ModelTaskDetail,
  headSeq: number | undefined,
): Promise<boolean> {
  if (partner.claimedSeq === null) return false;
  if (headSeq !== undefined && headSeq <= partner.claimedSeq) return true;
  const at = await tx.revisions.hashesAt(projectId, [task.modelKey], partner.claimedSeq);
  return at.get(task.modelKey) === task.factsHash;
}

const TASK_STATES = ['queued', 'claimed', 'done', 'failed', 'cancelled'] as const;

/**
 * Turns claimed tasks whose lease expired at the last attempt into `failed`
 * (with `analysis.failed`, noticed by `actor`). Nothing runs on a timer
 * (CONCEPT §3): the claim, the pending count, a requeue and the step that
 * offers a release (`offerRelease`) call this inside their writing
 * transaction, after locking the projects.
 */
export async function failExpiredTasks(
  tx: Tx,
  actor: Actor,
  projectIds: readonly ProjectId[],
  now: Date,
): Promise<void> {
  const failed = await tx.tasks.failExpired(
    projectIds,
    now,
    MAX_ATTEMPTS,
    `lease expired ${MAX_ATTEMPTS} times`,
  );
  for (const t of failed) {
    const subject = taskSubject(t);
    await tx.events.append(t.projectId, {
      type: 'analysis.failed',
      principalId: actor.principalId,
      clientId: actor.clientId,
      subjectRef: subject.subjectRef,
      payload: { ...subject.payload, attempts: t.attempts, reason: t.lastError },
    });
  }
}

/**
 * Why a failed task may no longer take its holder's late submit: a newer
 * task of the model exists (requeue, new facts), or the model changed or was
 * deleted after the task failed. A late submit would otherwise supersede the
 * newer analysis with proposals from an older input. `null`: still current.
 */
async function supersededFailure(tx: Tx, task: TaskDetail): Promise<string | null> {
  if (task.subjectKind === 'value_chain') {
    const latest = await tx.tasks.latestForChain(task.projectId, task.valueChainId, TASK_STATES);
    if (latest && latest.seq > task.seq) {
      return 'superseded by a newer analysis task of the value chain';
    }
    const chain = await tx.valueChains.findInProject(task.projectId, task.valueChainId);
    if (!chain) return 'the value chain was deleted after the task failed';
    return null;
  }
  const latest = await tx.tasks.latest(task.projectId, task.modelId, TASK_STATES);
  if (latest && latest.seq > task.seq) return 'superseded by a newer analysis task of the model';
  const model = await tx.models.findInProject(task.projectId, task.modelId);
  const head =
    model && model.deletedSeq === null && model.headRevisionId
      ? await tx.revisions.findInProject(task.projectId, model.id, model.headRevisionId)
      : null;
  if (!head) return 'the model was deleted after the task failed';
  if (head.factsHash !== task.factsHash) return 'the model changed after the task failed';
  return null;
}

export function analysisUseCases(deps: UseCaseDeps) {
  /** Claimable counts per project, now. */
  async function claimable(
    projects: readonly ProjectRecord[],
    kinds: readonly AnalysisKind[],
  ): Promise<PendingAnalyses> {
    const counts = await deps.store.read((tx) =>
      tx.tasks.countClaimable(
        projects.map((p) => p.id),
        deps.clock.now(),
        MAX_ATTEMPTS,
        kinds,
      ),
    );
    const items = projects.map((p) => ({
      projectId: p.id,
      projectKey: p.key,
      pending: counts.get(p.id) ?? 0,
    }));
    return { total: items.reduce((n, i) => n + i.pending, 0), items };
  }

  /**
   * Fails tasks whose last lease expired, so their models show
   * `agent_failed` (and can be requeued) even when nobody claims in the
   * project: a cheap read first, a short write only when there is one.
   */
  async function failExpiredIn(actor: Actor, projects: readonly ProjectRecord[]): Promise<void> {
    const now = deps.clock.now();
    const ids = projects.map((p) => p.id);
    const any = await deps.store.read((tx) => tx.tasks.hasExpired(ids, now, MAX_ATTEMPTS));
    if (!any) return;
    await deps.store.write(async (tx) => {
      const ordered = [...ids].sort();
      for (const id of ordered) await tx.projects.lockForWrite(id);
      await failExpiredTasks(tx, actor, ordered, now);
    });
  }

  return {
    /**
     * `claim_analysis` (CONCEPT §3): one transaction locks the projects,
     * fails tasks whose lease expired at the last attempt, claims up to
     * `max` tasks of the caller's `kinds` with `FOR UPDATE SKIP LOCKED`,
     * sets a hashed lease token and `claimed_seq` per task, and renders the
     * inputs: relations tasks with their assignments ({@link renderClaims}),
     * placement tasks at the chain's head (`renderPlacementClaim`). A
     * placement task with nothing left to judge is cancelled, and the free
     * slots are claimed again (bounded). If an input cannot be built, the
     * tasks are handed back at once (the caller never sees their tokens).
     * The candidate passes of the projects whose relations tasks it will
     * take (`upcoming`) are computed before the transaction, and only
     * theirs, each waiting for room where the passes' queue is full (the
     * owner's „Server wartet auch dann“, blind review 18) within the
     * request's one wait for passes (30 s from its first wait, holding no
     * connection, transaction or lock meanwhile, and ended when its client
     * goes away); a project whose pass is not at hand in it keeps its relations
     * tasks queued (blind review 12). Where that left the claim with room,
     * the passes of those projects whose tasks would fill the room are
     * computed after the transaction, outside any transaction, and the claim
     * runs again for the room left, round after round (the owner's „Server
     * wartet, versucht neu“, blind review 14; repeated since blind review
     * 15): until the claim is full, no project is deferred, or a round gets
     * none of its passes (the request's wait for passes is spent or the
     * heads moved); only a project whose pass is still
     * missing then is named in `deferred`. Each claim transaction takes its
     * own time for its leases. A later round that fails leaves the tasks of
     * the rounds before with the caller: the claim answers them.
     *
     * @throws {DomainError} `insufficient-scope`, `forbidden`, `not-found`
     */
    async claimAnalyses(actor: Actor, body: ClaimAnalysisBody): Promise<ClaimResult> {
      const leaseEnd = (now: Date) => new Date(now.getTime() + LEASE_MINUTES * MINUTE);
      const query = (projectIds: readonly ProjectId[], limit: number, now: Date) => ({
        projectIds,
        kinds: body.kinds,
        modelKey: body.modelKey,
        principalId: actor.principalId,
        now,
        leaseUntil: leaseEnd(now),
        maxAttempts: MAX_ATTEMPTS,
        limit,
      });
      // The candidate passes of the projects whose relations tasks the claim will take, before
      // its transaction locks them (owner decision 36, blind review 12): a pass not computed
      // yet may take minutes in its worker. Only those projects', at once, each waiting in the
      // passes' bounded queue, and for room in it where it is full (blind review 18).
      const warmed = new Map<string, CandidatePassOutcome>();
      /**
       * Computes the head passes of the projects whose relations tasks a claim of `slots` takes
       * next (of `only`, if given), and gives their outcomes.
       */
      const warm = async (
        only: readonly ProjectId[] | null,
        slots: number,
      ): Promise<CandidatePassOutcome[]> => {
        const upcoming = await deps.store.read(async (tx) => {
          const projects = await eligibleProjects(tx, actor, body.projectId);
          const ids = projects.map((p) => p.id).filter((id) => only === null || only.includes(id));
          return tx.tasks.upcoming({
            ...query(ids, slots, deps.clock.now()),
            ...(only === null ? {} : { kinds: ['relations'] as const }),
          });
        });
        const projectIds = new Set(
          upcoming.filter((t) => t.kind === 'relations').map((t) => t.projectId),
        );
        const outcomes: CandidatePassOutcome[] = [];
        for (const { version, outcome } of await Promise.all(
          [...projectIds].map((id) => warmHeadPass(deps, id)),
        )) {
          warmed.set(version, outcome);
          outcomes.push(outcome);
        }
        return outcomes;
      };
      if (body.kinds.includes('relations')) await warm(null, body.max);
      const first = await claimOnce(body.max);
      if ('failure' in first) throw first.failure;
      const items = [...first.items];
      let deferred = first.deferred;
      // „Server wartet, versucht neu“ (blind review 14, repeated since blind review 15): a
      // project whose pass was not at hand (the claims before took the tasks the warm-up foresaw,
      // or its head moved) gets its pass now, outside any transaction, for as many tasks as the
      // claim has room for, and the claim runs again for that room; where other claims took
      // those tasks first, the next round computes the passes of the projects deferred then.
      // Agents whose procedure stops at an empty claim get a task while one is claimable.
      try {
        while (items.length < body.max && deferred.length > 0) {
          const room = body.max - items.length;
          const outcomes = await warm(
            deferred.map((d) => d.projectId),
            room,
          );
          // Their tasks were taken meanwhile: nothing is deferred any more.
          if (outcomes.length === 0) {
            deferred = [];
            break;
          }
          // None of their passes came (the request's wait for passes is spent, also while it
          // waited for room in the full queue, or their heads moved): they stay deferred.
          if (!outcomes.some((o) => o.ok || o.reason === 'too-complex')) break;
          const next = await claimOnce(room);
          if ('failure' in next) throw next.failure;
          items.push(...next.items);
          deferred = next.deferred;
        }
      } catch (err) {
        // The tasks of the rounds before are the caller's already (their transactions committed):
        // a later round that fails, by an input that could not be built or a thrown error (the
        // database, a lock, the caller's role), does not lose them.
        if (items.length === 0) throw err;
      }
      return answer(items, deferred);

      /** `deferred` only where the claim has room left for the tasks that stayed queued. */
      function answer(
        items: ClaimResult['items'],
        deferred: NonNullable<ClaimResult['deferred']>,
      ): ClaimResult {
        return items.length < body.max && deferred.length > 0 ? { items, deferred } : { items };
      }

      /**
       * One claim transaction of up to `max` tasks, its leases from its own start: the passes at
       * hand are those kept or `warmed`; a project whose pass is not keeps its relations tasks
       * queued and is `deferred`.
       */
      async function claimOnce(
        max: number,
      ): Promise<
        | { items: ClaimResult['items']; deferred: NonNullable<ClaimResult['deferred']> }
        | { failure: unknown }
      > {
        return deps.store.write(async (tx) => {
          // Each claim transaction's own time: a later round's leases run their full length.
          const now = deps.clock.now();
          const leaseUntil = leaseEnd(now);
          const projects = await eligibleProjects(tx, actor, body.projectId);
          if (projects.length === 0) return { items: [], deferred: [] };
          // Writers lock the project first (ingest does too): no lock-order deadlocks.
          const ordered = [...projects].sort((a, b) => (a.id < b.id ? -1 : 1));
          for (const p of ordered) await tx.projects.lockForWrite(p.id);
          const ids = ordered.map((p) => p.id);

          await failExpiredTasks(tx, actor, ids, now);

          // Per project with relations tasks this claim could take (its own filter: a model narrows
          // them, blind review 14), its head's pass at hand: computed above or kept. Where it is not
          // (or the server was too busy for it), its relations tasks stay queued, so no claim hands
          // one out without its candidates; `too-complex` is final, and the claim says so in its
          // input.
          const passes = new Map<ProjectId, CandidatePassOutcome>();
          const deferred: NonNullable<ClaimResult['deferred']> = [];
          if (body.kinds.includes('relations')) {
            const counts = await tx.tasks.countClaimableFor({
              ...query(ids, max, now),
              kinds: ['relations'],
            });
            for (const p of ordered) {
              const tasks = counts.get(p.id) ?? 0;
              if (tasks === 0) continue;
              const version = await headLandscapeVersion(tx, p.id);
              // The cache first: a pass the warm-up was refused (`server-busy`) may be kept by now.
              const pass = deps.analysis.cachedCandidatePass(version) ?? warmed.get(version);
              if (pass === undefined || (!pass.ok && pass.reason === 'server-busy')) {
                deferred.push({ projectId: p.id, projectKey: p.key, tasks, reason: 'server-busy' });
              } else {
                passes.set(p.id, pass);
              }
            }
          }
          const skipRelationsIn = deferred.map((d) => d.projectId);

          const all: Claimed[] = [];
          const items: ClaimResult['items'] = [];
          let slots = max;
          try {
            // Each round claims, then renders; only a cancelled placement task frees a slot for
            // another round, and a cancelled chain task leaves no open task behind.
            for (let round = 0; round < CLAIM_ROUNDS && slots > 0; round++) {
              const tasks = await tx.tasks.claim({ ...query(ids, slots, now), skipRelationsIn });
              if (tasks.length === 0) break;
              const batch: Claimed[] = [];
              for (const task of tasks) {
                const token = newLeaseToken();
                await tx.tasks.setLeaseHash(
                  task.projectId,
                  task.id,
                  leaseTokenHash(task.id, actor.principalId, token),
                );
                const subject = taskSubject(task);
                const claimedSeq = await tx.events.append(task.projectId, {
                  type: 'analysis.claimed',
                  principalId: actor.principalId,
                  clientId: actor.clientId,
                  subjectRef: subject.subjectRef,
                  payload: {
                    ...subject.payload,
                    ...(task.subjectKind === 'model' ? { revisionId: task.revisionId } : {}),
                    attempt: task.attempts,
                    leaseUntil: leaseUntil.toISOString(),
                  },
                });
                await tx.tasks.setClaimedSeq(task.projectId, task.id, claimedSeq);
                const project = projects.find((p) => p.id === task.projectId);
                if (!project)
                  throw new Error(`claimed a task of an unexpected project ${task.projectId}`);
                batch.push({ task: { ...task, claimedSeq }, token, project });
              }
              all.push(...batch);
              const rendered = new Map<string, ClaimResult['items'][number]>();
              const relations = batch.filter(isModelTask);
              if (relations.length > 0) {
                for (const item of await renderClaims(
                  tx,
                  deps,
                  actor,
                  relations,
                  passes,
                  now,
                  leaseUntil,
                )) {
                  rendered.set(item.taskId, item);
                }
              }
              let cancelled = 0;
              for (const c of batch.filter(isChainTask)) {
                const item = await renderPlacementClaim(
                  tx,
                  deps.expectedPlacementProcedure(),
                  actor,
                  c,
                  leaseUntil,
                );
                if (item) {
                  rendered.set(item.taskId, item);
                  continue;
                }
                await cancelPlacementTask(
                  tx,
                  actor,
                  {
                    id: c.task.valueChainId,
                    key: c.task.valueChainKey,
                    projectId: c.task.projectId,
                  },
                  c.task,
                  'nothing left to judge',
                );
                all.splice(all.indexOf(c), 1);
                cancelled++;
              }
              // In claim order.
              for (const c of batch) {
                const item = rendered.get(c.task.id);
                if (item) items.push(item);
              }
              slots -= batch.length - cancelled;
              if (cancelled === 0) break;
            }
            return { items, deferred };
          } catch (failure) {
            // The caller never sees the lease tokens: hand the tasks back at once.
            for (const { task } of all) {
              await tx.tasks.release(task.projectId, task.id, 'the claim input could not be built');
              const subject = taskSubject(task);
              await tx.events.append(task.projectId, {
                type: 'analysis.released',
                principalId: actor.principalId,
                clientId: actor.clientId,
                subjectRef: subject.subjectRef,
                payload: { ...subject.payload, reason: 'the claim input could not be built' },
              });
            }
            return { failure };
          }
        });
      }
    },

    /**
     * `submit_analysis` (CONCEPT §3, judge each pair once), in one
     * transaction: validates and records the proposals with their basis
     * (the task's facts for this model, a partner as the claim showed it),
     * validates the no-links, withdraws the live judgements on pairs touching
     * the model that were made on another version of it, those made under
     * another procedure or without what people said where it judges their pair
     * (step 3 has the exceptions) and the caller's own judgements of this
     * model's analyses that a new one replaces, reports the assigned pairs left
     * unjudged, marks the task done, stores the submission and the new
     * no-links, and queues a follow-up task when a judgement the claim relied
     * on was withdrawn meanwhile (`requeue_after`).
     *
     * A late submit passes while the token and principal match and the task
     * was neither claimed again nor cancelled (also after the task failed).
     * Replaying the `submissionId` returns the stored result. A placement
     * task's submission is recorded by `submitPlacementAnalysis`; items of
     * the other kind are 422 `wrong-task-kind`.
     *
     * @param raw the request as received (stored verbatim minus the lease token, U+0000 as U+FFFD); defaults to `body`
     * @throws {DomainError} `payload-too-large` (stored payload over 1 MB), `lease-lost`, `task-cancelled`, `already-submitted`, `wrong-task-kind`, `not-found`, policy errors
     */
    async submitAnalysis(
      actor: Actor,
      taskId: AnalysisTaskId,
      body: SubmitAnalysisBody,
      raw?: unknown,
    ): Promise<AnalysisSubmissionResult> {
      // Stored as received minus the lease token; one limit for REST and MCP.
      const { leaseToken: _secret, ...verbatim } = (
        raw !== null && typeof raw === 'object' ? raw : body
      ) as Record<string, unknown>;
      const payload = storablePayload(verbatim);
      if (jsonBytes(payload) > MAX_SUBMISSION_BYTES) {
        throw new DomainError(
          'payload-too-large',
          `a submission may have at most ${MAX_SUBMISSION_BYTES} bytes`,
        );
      }
      return deps.store.write(async (tx) => {
        const project = await taskProject(tx, actor, taskId, 'propose');
        await tx.projects.lockForWrite(project.id);
        const task = await tx.tasks.findInProject(project.id, taskId, { forUpdate: true });
        if (!task) throw new DomainError('not-found', 'analysis task not found');
        const holder =
          task.claimedBy === actor.principalId &&
          sameLeaseHash(
            task.leaseTokenHash,
            leaseTokenHash(task.id, actor.principalId, body.leaseToken),
          );

        if (task.state === 'done' && holder) {
          const stored = await tx.submissions.findByTask(project.id, task.id);
          if (stored?.clientSubmissionId === body.submissionId) {
            return { ...stored.result, replayed: true };
          }
          throw new DomainError('already-submitted', 'this task already has another submission', {
            submissionId: stored?.clientSubmissionId,
          });
        }
        if (task.state === 'cancelled') {
          throw new DomainError('task-cancelled', task.lastError ?? 'the task was cancelled');
        }
        if (!holder || (task.state !== 'claimed' && task.state !== 'failed')) throw leaseLost();
        if (task.state === 'failed') {
          const superseded = await supersededFailure(tx, task);
          if (superseded) throw new DomainError('task-cancelled', superseded);
        }
        if (task.subjectKind === 'value_chain') {
          return submitPlacementAnalysis({
            tx,
            actor,
            project,
            task,
            body,
            payload,
            submissionId: newId('submission'),
            procedure: deps.expectedPlacementProcedure(),
            now: deps.clock.now(),
          });
        }
        if ((body.placements?.length ?? 0) > 0 || (body.unsure?.length ?? 0) > 0) {
          throw new DomainError(
            'wrong-task-kind',
            'this is a relations task: submit relations and noLinks, not placements or unsure',
            { kind: 'relations' },
          );
        }

        const procedure = deps.expectedProcedure();
        const submissionId = newId('submission');
        const projectFacts = await tx.facts.headProjectFacts(project.id);
        const assess = deps.analysis.pairAssessor(projectFacts);
        const relations = new Map<string, RelationRecord>();
        for (const r of await tx.relations.all(project.id)) {
          relations.set(naturalKey(r.type, r.fromRef, r.toRef), r);
        }
        const heads = await tx.revisions.headHashes(project.id);
        // The basis the agent saw: this model as the task analyses it, a partner as
        // it was at the claim, or as it is now if it had no head then (created or
        // revived after the claim and found through a tool).
        const partnerKeys = new Set<string>();
        for (const i of [...body.relations, ...body.noLinks]) {
          for (const ref of [i.from, i.to]) {
            if (isRef(ref) && parseRef(ref).modelKey !== task.modelKey) {
              partnerKeys.add(parseRef(ref).modelKey);
            }
          }
        }
        const atClaim =
          task.claimedSeq === null
            ? new Map<string, string>()
            : await tx.revisions.hashesAt(project.id, [...partnerKeys], task.claimedSeq);
        const hashOf = (ref: Ref): string => {
          const key = modelOf(ref);
          const hash =
            key === task.modelKey ? task.factsHash : (atClaim.get(key) ?? heads.get(key));
          if (hash === undefined) throw new Error(`no head of ${key} for a validated ref`);
          return hash;
        };
        const histories = byRelation<AssertionRecord>(
          await tx.assertions.listForProject(project.id),
        );
        // What this claim showed of what people said, the notes by pair (M6 S5b) and the answers
        // to open questions (S7): a judgement whose own claim missed some of it rests on less
        // than this submission's.
        const { modelKey, claimedSeq, shownAnswers } = task;
        const origins = new Map<string, SubmissionOrigin>([
          ...(await tx.submissions.origins(project.id)),
          [submissionId, { modelKey, claimedSeq, shownAnswers }],
        ]);
        const answers = await loadSubjectAnswers(tx, project.id, {
          projectFacts,
          relations: relations.values(),
        });
        const shown = shownHumanNotes(relations.values(), histories, task.claimedSeq);
        const missedInput = (id: string | null, pair: TypedPair): boolean => {
          const view = id === null ? undefined : origins.get(id);
          return (
            !sawNotes(view?.claimedSeq ?? null, shown.get(pairKey(pair))) ||
            answers.missed(view, pair, task)
          );
        };
        const ctx: ProposalContext = {
          tx,
          projectId: project.id,
          actor,
          fps: headFingerprints(projectFacts),
          relations,
          histories,
          declared: { procedure: body.procedure, llmModel: body.llmModel },
          submissionId,
          basisOf: (from, to) => ({ fromHash: hashOf(from), toHash: hashOf(to) }),
          missedInput,
        };
        const by = { principalId: actor.principalId, clientId: actor.clientId };

        // 1. Relation items.
        const items: SubmissionItemResult[] = [];
        const seen = new Set<string>();
        // Those with a judgement of the caller now: a suppressed item records none.
        const judgedLinks = new Set<string>();
        const recorded: RelationTrigger[] = [];
        for (const [index, item] of body.relations.entries()) {
          const valid = validateProposal(
            {
              type: item.type,
              from: item.from,
              to: item.to,
              confidence: item.confidence,
              rationale: item.rationale,
              evidence: item.evidence,
              question: item.question,
            },
            assess,
            task.modelKey,
          );
          if (!valid.ok) {
            items.push({
              index,
              result: `invalid:${valid.reason}`,
              relationId: null,
              status: null,
            });
            continue;
          }
          const key = naturalKey(valid.value.type, valid.value.from, valid.value.to);
          if (seen.has(key)) {
            items.push({
              index,
              result: 'duplicate',
              relationId: relations.get(key)?.id ?? null,
              status: null,
            });
            continue;
          }
          seen.add(key);
          const { effect, relation, assertion } = await applyProposal(ctx, valid.value);
          if (assertion) recorded.push({ relation, assertion });
          if (effect !== 'suppressed') judgedLinks.add(key);
          items.push({ index, result: effect, relationId: relation.id, status: null });
        }

        // 2. No-links: `duplicate` against the caller's live, current no-link on the typed pair,
        //    unless its claim missed a note or an answer this one showed.
        const ownCurrent = new Set(
          (await tx.noLinks.listLive(project.id, { principalId: actor.principalId }, procedure))
            .filter((n) => n.current && !missedInput(n.submissionId, noLinkPair(n)))
            .map(noLinkKey),
        );
        const noLinkItems: { index: number; result: NoLinkOutcome }[] = [];
        const judgedNoLinks = new Set<string>();
        const fresh: Omit<NoLinkRecord, 'seq'>[] = [];
        const sourceKind = sourceKindOf(actor);
        for (const [index, item] of body.noLinks.entries()) {
          const valid = validateNoLink(item, assess, task.modelKey);
          if (!valid.ok) {
            noLinkItems.push({ index, result: `invalid:${valid.reason}` });
            continue;
          }
          const key = pairKey(valid.value);
          if (seen.has(key)) {
            noLinkItems.push({ index, result: 'invalid:also-proposed' });
            continue;
          }
          if (judgedNoLinks.has(key) || ownCurrent.has(key)) {
            judgedNoLinks.add(key);
            noLinkItems.push({ index, result: 'duplicate' });
            continue;
          }
          judgedNoLinks.add(key);
          fresh.push({
            id: newId('noLink'),
            projectId: project.id,
            type: valid.value.type,
            fromRef: valid.value.from,
            toRef: valid.value.to,
            fromModel: modelOf(valid.value.from),
            toModel: modelOf(valid.value.to),
            fromHash: hashOf(valid.value.from),
            toHash: hashOf(valid.value.to),
            reason: valid.value.reason,
            sourceKind,
            principalId: actor.principalId,
            clientId: actor.clientId,
            declared: { procedure: body.procedure, llmModel: body.llmModel },
            submissionId,
            modelId: task.modelId,
          });
          noLinkItems.push({ index, result: 'stored' });
        }
        const freshKeys = new Set(fresh.map(noLinkKey));
        // The gaps judge no pair (M6 §4.6): checked per item, they touch nothing below.
        const subjects = gapSubjects(projectFacts.models.find((m) => m.modelKey === task.modelKey));
        const gaps =
          body.gaps === undefined ? undefined : checkGaps(body.gaps, task.modelKey, subjects);

        // 3. Supersession: live judgements on pairs touching the model that are stale on
        //    its side, any origin and principal; current ones stay. Replacement: the
        //    caller's own judgement from an analysis of this model that a judgement of
        //    this submission replaces: its proposal by a valid no-link item (stored or
        //    duplicate), its no-link by a valid proposal item or a stored no-link.
        //    A judgement on a pair this submission judged on something it missed of what people
        //    said (a note, M6 S5b; an answer to an open question, S7) is stale, too. A relation
        //    noted since this claim keeps its proposals: the verdict missed the note, and without
        //    them the relation would leave the review list with it; the follow-up below judges
        //    the pair with the note. So does one an answer touches that was given or taken back
        //    since this claim: with a no-link the relation would be gone, and no claim would be
        //    assigned a `compatible` pair again. And so does a noted relation this submission did
        //    not judge (a partner has the pair, or the agent left it out): obsolete, its note
        //    would reach no claim, while an answer lives at its element. Whoever judges the pair
        //    then withdraws what is not current on it. A relation with a missing end goes: no
        //    claim gets it.
        //    What is stale by its procedure only (S7) stands until its pair is judged again: a
        //    no-link until a submission answers the pair, so a disputed pair never gets easier to
        //    accept because another one was analysed first. A proposal goes with an answer, too,
        //    and when the pair was this claim's to judge and the agent left it out; on a pair a
        //    partner has it stays, else the relation were obsolete before anybody judged it, and
        //    a `compatible` pair would be assigned to nobody again. Nor does the caller's own go
        //    that this submission repeats: a claim from before a release confirms it so.
        const noted = notedSince(relations.values(), histories, task.claimedSeq);
        const heardSince = (relation: RelationRecord): boolean =>
          isAssignedRelation(relation) &&
          (noted.has(pairKey(relationPair(relation))) ||
            answers.missedSince(task, relationPair(relation)));
        const notes = lastHumanNotes(relations.values(), histories);
        let deferred = false;
        const answered = (key: string): boolean => judgedLinks.has(key) || judgedNoLinks.has(key);
        const assigned = new Set((task.assignment ?? []).map(pairKey));
        const stale = (j: Parameters<typeof staleFor>[3]) =>
          staleFor(task.modelKey, task.factsHash, procedure, j);
        const touching = await tx.noLinks.listLive(
          project.id,
          { touchingModelKey: task.modelKey },
          procedure,
        );
        // Those a no-link has overruled that an earlier submission left to its follow-up, for an
        // answer taken back since: the no-link holds, and no claim is assigned the pair any more.
        const overruled = new Set(
          overruledProposals(
            [...relations.values()].filter((r) => touches(r, task.modelKey)),
            touching,
            histories,
            origins,
            heads,
            procedure,
            answers,
          ).map(({ stance }) => stance.id),
        );
        let withdrawn = 0;
        // Open beside a link a person drew: no claim is assigned the pair, so nobody judged it, and
        // obsolete a `compatible` pair would be nobody's once that link is taken back. Taken back
        // since this claim, its follow-up judges the pair. What a no-link overruled goes all the same.
        const byHand = settledPairs(relations.values());
        const freed = settledPairs(
          [...relations.values()]
            .filter((r) => r.type === 'manual' && r.status !== 'accepted')
            .filter((r) =>
              (histories.get(r.id) ?? []).some(
                (a) => a.kind === 'decision' && a.seq > (task.claimedSeq ?? Infinity),
              ),
            )
            .map((r) => ({ ...r, status: 'accepted' as const })),
        );
        for (const relation of [...relations.values()]) {
          if (relation.type === 'manual' || !touches(relation, task.modelKey)) continue;
          const pair = relationPair(relation);
          const key = pairKey(pair);
          const beside =
            isAssignedRelation(relation) &&
            !answered(key) &&
            (byHand.has(key) || (freed.has(key) && !assigned.has(key)));
          const spokenOf = notes.has(key) || answers.ofPair(pair).length > 0;
          let current = relation;
          for (const stance of livePipelineProposals(histories.get(relation.id) ?? [])) {
            if (stance.submissionId === submissionId) continue;
            const basis = {
              from: relation.fromRef,
              to: relation.toRef,
              fromHash: stance.fromHash,
              toHash: stance.toHash,
              procedure: stance.declared?.procedure ?? null,
            };
            const how = stale(basis);
            const missed = answered(key) && missedInput(stance.submissionId, pair);
            // Repeated word for word (`duplicate`): this is the caller's judgement of now.
            const repeated =
              stance.principalId === actor.principalId && judgedLinks.has(key) && !missed;
            const superseded =
              how === 'facts' ||
              missed ||
              (!repeated &&
                ((how === 'procedure' &&
                  (answered(key) || assigned.has(key) || relation.endpointState === 'missing')) ||
                  (answered(key) &&
                    spokenOf &&
                    !isCurrent(basis, basis.procedure, heads, procedure))));
            const replaced =
              stance.principalId === actor.principalId &&
              stance.submissionId !== null &&
              origins.get(stance.submissionId)?.modelKey === task.modelKey &&
              judgedNoLinks.has(key);
            const settledSince = !answered(key) && overruled.has(stance.id);
            if (beside && !settledSince) continue;
            if (!superseded && !replaced && !settledSince) continue;
            if (heardSince(relation)) {
              deferred = true;
              continue;
            }
            if (
              notes.has(key) &&
              relation.status === 'proposed' &&
              isAssignedRelation(relation) &&
              !answered(key) &&
              !settledSince
            ) {
              continue;
            }
            current = await withdrawStance(
              ctx,
              current,
              stance,
              replaced && !superseded
                ? `replaced by a no-link of submission ${body.submissionId}`
                : `superseded by submission ${body.submissionId}`,
              by,
            );
            withdrawn++;
          }
        }
        const supersededNoLinks: StoredNoLink[] = [];
        const replacedNoLinks: StoredNoLink[] = [];
        for (const n of touching) {
          const key = noLinkKey(n);
          const how = stale({
            from: n.fromRef,
            to: n.toRef,
            fromHash: n.fromHash,
            toHash: n.toHash,
            procedure: n.declared.procedure,
          });
          if (
            how === 'facts' ||
            (answered(key) && (how === 'procedure' || missedInput(n.submissionId, noLinkPair(n))))
          ) {
            supersededNoLinks.push(n);
          } else if (
            n.principalId === actor.principalId &&
            n.origin === task.modelKey &&
            (seen.has(key) || freshKeys.has(key))
          ) {
            replacedNoLinks.push(n);
          }
        }

        // 4. The assigned pairs this submission left without a judgement.
        const covered = new Set([
          ...seen,
          ...judgedNoLinks,
          ...currentlyJudged(
            [...relations.values()].filter((r) => touches(r, task.modelKey)),
            touching,
            histories,
            origins,
            heads,
            procedure,
            answers,
          ),
        ]);
        const unjudged = (task.assignment ?? []).filter((p) => !covered.has(pairKey(p)));

        const byId = new Map([...relations.values()].map((r) => [r.id, r]));
        for (const item of items) {
          if (item.relationId) item.status = byId.get(item.relationId)?.status ?? null;
        }
        const count = (r: string) => items.filter((i) => i.result === r).length;
        const noLinkCount = (r: string) => noLinkItems.filter((i) => i.result === r).length;
        const withdrawnNoLinks = supersededNoLinks.length + replacedNoLinks.length;
        const result: SubmissionResult = {
          taskId: task.id,
          submissionId: body.submissionId,
          replayed: false,
          items,
          counts: {
            applied: count('applied'),
            duplicate: count('duplicate'),
            suppressed: count('suppressed'),
            reopened: count('reopened'),
            invalid: items.filter((i) => i.result.startsWith('invalid:')).length,
          },
          withdrawn,
          noLinks: {
            items: noLinkItems,
            counts: {
              stored: noLinkCount('stored'),
              duplicate: noLinkCount('duplicate'),
              invalid: noLinkItems.filter((i) => i.result.startsWith('invalid:')).length,
            },
          },
          withdrawnNoLinks,
          uncovered: {
            count: unjudged.length,
            pairs: unjudged.slice(0, MAX_UNCOVERED_PAIRS),
          },
          ...(gaps ? { gaps } : {}),
        };

        await tx.tasks.setState(project.id, task.id, 'done');
        const seq = await tx.events.append(project.id, {
          type: 'analysis.done',
          principalId: actor.principalId,
          clientId: actor.clientId,
          subjectRef: task.modelKey,
          payload: {
            taskId: task.id,
            kind: task.kind,
            modelId: task.modelId,
            modelKey: task.modelKey,
            submissionId: body.submissionId,
            storedSubmissionId: submissionId,
            procedure: body.procedure,
            llmModel: body.llmModel,
            late:
              task.state === 'failed' ||
              (task.leaseUntil !== null && task.leaseUntil < deps.clock.now()),
            counts: result.counts,
            withdrawn,
            noLinks: result.noLinks?.counts,
            withdrawnNoLinks,
            uncovered: unjudged.length,
            // Counts only: a gap's text stays in the submission.
            ...(gaps ? { gaps: gaps.counts } : {}),
          },
        });
        for (const [list, reason] of [
          [supersededNoLinks, `superseded by submission ${body.submissionId}`],
          [replacedNoLinks, `replaced by submission ${body.submissionId}`],
        ] as const) {
          if (list.length === 0) continue;
          await tx.noLinks.withdraw(
            project.id,
            list.map((n) => n.id),
            { seq, principalId: actor.principalId, reason },
          );
        }
        await tx.submissions.insert({
          id: submissionId,
          projectId: project.id,
          taskId: task.id,
          clientSubmissionId: body.submissionId,
          principalId: actor.principalId,
          clientId: actor.clientId,
          declared: { procedure: body.procedure, llmModel: body.llmModel },
          payload,
          result,
          seq,
        });
        await tx.noLinks.insertMany(fresh.map((n) => ({ ...n, seq })));
        // A relation's no-links are part of what a reviewer decides on: move its version.
        await touchRelations(
          tx,
          project.id,
          [...freshKeys, ...[...supersededNoLinks, ...replacedNoLinks].map(noLinkKey)],
          relations,
        );
        // 5. The owner's auto-accept rules (owner decision 19) on the proposals just recorded;
        //    the result above reports the state before them.
        await autoAcceptRelations(ctx, recorded, { procedure, heads, answers, view: task });
        // 6. A follow-up where this claim relied on a judgement lost or outdated meanwhile
        //    (`requeue_after`), or missed what people said about a pair of its own that nobody
        //    judged with it since, or about a gap it reports: its claim shows it.
        const settled = settledPairs(relations.values());
        const missed = missedPairs(
          task,
          [...relations.values()],
          notedSince(relations.values(), histories, task.claimedSeq),
          answers,
          answered,
        );
        // Nor does a no-link on a pair no claim names stand that what they said meanwhile left
        // without ground: this model judges it again.
        let named: ((key: string) => readonly TypedPair[]) | undefined;
        const version = fresh.length > 0 ? await headLandscapeVersion(tx, project.id) : '';
        const own = fresh.map((n): JudgementBasis => ({
          kind: 'no-link',
          ...noLinkPair(n),
          origin: task.modelKey,
          reason: n.reason,
          fromHash: n.fromHash,
          toHash: n.toHash,
          procedure: body.procedure,
          view: task,
          unseenNote: false,
        }));
        for (const { pair } of reopenedPairs({
          judgements: own,
          named: (key) =>
            (named ??= namedNow(deps, projectFacts, version, relations.values()))(key),
          heads,
          procedure,
          answers,
        })) {
          if (!settled.has(pairKey(pair))) missed.set(pairKey(pair), pair);
        }
        const judgedSince = currentlyJudged(
          [...relations.values()].filter((r) => missed.has(relationKey(r))),
          missed.size === 0
            ? []
            : await tx.noLinks.listLive(project.id, { pairs: [...missed.values()] }, procedure),
          histories,
          origins,
          heads,
          procedure,
          answers,
        );
        // Nor is a gap settled that somebody answered while the agent wrote it down.
        const gapAnswered = (body.gaps ?? []).some(
          (gap, i) =>
            gaps?.items[i]?.result === 'stored' &&
            answers.unseenAtGap(task, {
              ...gap,
              subject: subjects.get(gap.subject) ?? gap.subject,
            }),
        );
        const late =
          deferred || gapAnswered || [...missed.keys()].some((key) => !judgedSince.has(key));
        if (task.requeueAfter || late) {
          const followUp = await queueFollowUp(
            tx,
            actor,
            project.id,
            task,
            late
              ? 'human note'
              : sameProcedure(body.procedure, procedure)
                ? 'judgement withdrawn'
                : 'procedure release',
          );
          // Both: withdrawing the mark must not cancel what the other cause needs. Where the
          // answer alone had set the flag, that costs a run that finds nothing.
          if (task.requeueAfter && late && followUp) {
            await tx.tasks.setRequeueAfter(project.id, followUp.id);
          }
        }
        return result;
      });
    },

    /**
     * `release_analysis`: hands a claimed task back; it is queued again and
     * the attempt is given back.
     *
     * @throws {DomainError} `lease-lost`, `task-cancelled`, `not-found`, policy errors
     */
    async releaseAnalysis(
      actor: Actor,
      taskId: AnalysisTaskId,
      body: ReleaseAnalysisBody,
    ): Promise<ReleaseResult> {
      return deps.store.write(async (tx) => {
        const project = await taskProject(tx, actor, taskId, 'propose');
        await tx.projects.lockForWrite(project.id);
        const task = await tx.tasks.findInProject(project.id, taskId, { forUpdate: true });
        if (!task) throw new DomainError('not-found', 'analysis task not found');
        if (task.state === 'cancelled') {
          throw new DomainError('task-cancelled', task.lastError ?? 'the task was cancelled');
        }
        const holder =
          task.claimedBy === actor.principalId &&
          sameLeaseHash(
            task.leaseTokenHash,
            leaseTokenHash(task.id, actor.principalId, body.leaseToken),
          );
        if (!holder || task.state !== 'claimed') throw leaseLost();
        await tx.tasks.release(project.id, task.id, body.reason);
        const subject = taskSubject(task);
        await tx.events.append(project.id, {
          type: 'analysis.released',
          principalId: actor.principalId,
          clientId: actor.clientId,
          subjectRef: subject.subjectRef,
          payload: { ...subject.payload, reason: body.reason },
        });
        return { taskId: task.id, state: 'queued' };
      });
    },

    /**
     * `GET /analyses/pending`: claimable tasks per project. With `wait`, a
     * long-poll: when nothing is claimable it waits (at most `wait` seconds)
     * for a task to be queued in one of the projects (Postgres LISTEN), then
     * counts again. Lease expiries are not announced; the bounded wait and
     * the recount cover them.
     */
    async pendingAnalyses(
      actor: Actor,
      query: PendingQuery,
      signal?: AbortSignal,
    ): Promise<PendingAnalyses> {
      const projects = await deps.store.read((tx) => eligibleProjects(tx, actor, query.projectId));
      if (projects.length === 0) return { total: 0, items: [] };
      await failExpiredIn(actor, projects);
      const kinds = kindsOf(query.kinds);
      if (query.wait === 0) return claimable(projects, kinds);
      // Subscribe before counting, so a task queued in between still wakes us.
      const subscription = await deps.notifier.subscribe(
        projects.map((p) => p.id),
        actor.principalId,
      );
      try {
        const first = await claimable(projects, kinds);
        if (first.total > 0 || signal?.aborted) return first;
        await subscription.wait(query.wait * 1000, signal);
        return await claimable(projects, kinds);
      } finally {
        subscription.close();
      }
    },

    async listAnalyses(
      actor: Actor,
      projectRef: string,
      query: AnalysisQuery,
    ): Promise<AnalysisTaskPage> {
      const beforeSeq = query.cursor ? decodeCursor(query.cursor, ['number'])[0] : undefined;
      return deps.store.read(async (tx) => {
        const { project } = await policy.require(tx, actor, 'read', projectRef);
        const rows = await tx.tasks.list(
          project.id,
          { state: query.state, kind: query.kind, modelKey: query.modelKey },
          { beforeSeq, limit: query.limit + 1 },
        );
        const page = toPage(rows, query.limit, (t) => [t.seq]);
        return { items: page.items.map(toAnalysisTask), nextCursor: page.nextCursor };
      });
    },

    /**
     * `POST …/analyses/requeue` (CONCEPT §3, e.g. after a procedure
     * upgrade): a new queued task per live model without an open one, even
     * if its facts were analysed already. A task that is queued already stays,
     * also when the mark that had queued it is taken back (`requeue_after`).
     * One whose lease expired is not open: at the last attempt it fails
     * first, otherwise it is cancelled; either way a new task is queued.
     * With `valueChain: true` (M4b): the chain's placement task, queued only
     * when an open process is due (judge each process once: a requeue never
     * judges an unchanged input again; a procedure release changes every
     * input hash).
     */
    async requeueAnalyses(
      actor: Actor,
      projectRef: string,
      body: RequeueBody,
    ): Promise<RequeueResult> {
      const now = deps.clock.now();
      return deps.store.write(async (tx) => {
        const { project } = await policy.require(tx, actor, 'write', projectRef);
        await tx.projects.lockForWrite(project.id);
        await failExpiredTasks(tx, actor, [project.id], now);
        if (body.valueChain) {
          return {
            items: [],
            valueChain: await requeueChain(
              tx,
              actor,
              project.id,
              now,
              deps.expectedPlacementProcedure(),
            ),
          };
        }
        const keys =
          body.modelKeys ?? (await tx.models.list(project.id, { limit: ALL })).map((m) => m.key);
        const items: RequeueResult['items'] = [];
        for (const key of [...new Set(keys)]) {
          const model = await tx.models.findByKey(project.id, key);
          const head =
            model && model.deletedSeq === null && model.headRevisionId
              ? await tx.revisions.findInProject(project.id, model.id, model.headRevisionId)
              : null;
          if (!model || !head) {
            items.push({ modelKey: key, outcome: 'not-found', taskId: null });
            continue;
          }
          const open = await tx.tasks.latest(project.id, model.id, ['queued', 'claimed']);
          if (open) {
            const lease = await tx.tasks.findInProject(project.id, open.id);
            const expired =
              open.state === 'claimed' && lease?.leaseUntil != null && lease.leaseUntil < now;
            if (!expired) {
              if (open.state === 'queued') await tx.tasks.setRequeueAfter(project.id, open.id);
              items.push({ modelKey: key, outcome: 'open', taskId: open.id });
              continue;
            }
            await cancelTask(tx, actor, project.id, model, open, 'lease expired; requeued');
          }
          const task = await queueTask(tx, actor, project.id, model, head, 'requeue');
          items.push({ modelKey: key, outcome: 'queued', taskId: task.id });
        }
        return { items };
      });
    },

    /** The stored submission of a task: verbatim payload and result. */
    async getAnalysisSubmission(
      actor: Actor,
      projectRef: string,
      taskId: AnalysisTaskId,
    ): Promise<AnalysisSubmission> {
      return deps.store.read(async (tx) => {
        const { project } = await policy.require(tx, actor, 'read', projectRef);
        const task = await tx.tasks.findInProject(project.id, taskId);
        if (!task) throw new DomainError('not-found', 'analysis task not found');
        const s = await tx.submissions.findByTask(project.id, task.id);
        if (!s) throw new DomainError('not-found', 'the task has no submission');
        return {
          id: s.id,
          taskId: s.taskId,
          submissionId: s.clientSubmissionId,
          principalId: s.principalId,
          handle: s.handle,
          clientId: s.clientId,
          procedure: s.declared.procedure,
          llmModel: s.declared.llmModel,
          payload: s.payload,
          result: s.result,
          createdAt: s.createdAt.toISOString(),
        };
      });
    },
  };
}

/**
 * `requeue {valueChain: true}`: the chain's open placement task stays, unless
 * its lease expired (then it is cancelled); a new one is queued when an open
 * process is due.
 */
async function requeueChain(
  tx: Tx,
  actor: Actor,
  projectId: ProjectId,
  now: Date,
  procedure: DeclaredProcedure,
): Promise<NonNullable<RequeueResult['valueChain']>> {
  const chain = await tx.valueChains.findByKey(projectId, VALUE_CHAIN_KEY);
  if (!chain || chain.deletedSeq !== null || chain.headRevisionId === null) {
    return { outcome: 'not-found', taskId: null };
  }
  const open = await tx.tasks.latestForChain(projectId, chain.id, ['queued', 'claimed']);
  if (open) {
    const lease = await tx.tasks.findInProject(projectId, open.id);
    const expired = open.state === 'claimed' && lease?.leaseUntil != null && lease.leaseUntil < now;
    if (!expired) return { outcome: 'open', taskId: open.id };
    await cancelPlacementTask(tx, actor, chain, open, 'lease expired; requeued');
  }
  const inputs = await loadPipelineInputs(tx, await loadChainState(tx, chain), procedure);
  if (inputs.due.length === 0) return { outcome: 'nothing-due', taskId: null };
  const task = await insertPlacementTask(
    tx,
    actor,
    chain,
    inputs.state.head,
    inputs.due,
    'requeue',
  );
  return { outcome: 'queued', taskId: task.id };
}

/**
 * The follow-up of a task whose claim relied on a judgement that was
 * withdrawn or outdated by a human note meanwhile (`requeue_after`), that
 * judged a pair without a note written since, or that was made under the
 * procedure of an earlier release (S7): a new queued task for the model's
 * head, whose claim judges those pairs; `null` where the model is gone.
 */
async function queueFollowUp(
  tx: Tx,
  actor: Actor,
  projectId: ProjectId,
  task: ModelTaskDetail,
  reason: RelationsQueueReason,
): Promise<ModelTaskRecord | null> {
  const model = await tx.models.findInProject(projectId, task.modelId);
  if (!model?.headRevisionId) return null;
  const head = await tx.revisions.findInProject(projectId, model.id, model.headRevisionId);
  return head ? queueTask(tx, actor, projectId, model, head, reason) : null;
}

/** The model of a claimed task: its head, or (deleted meanwhile) the task's revision. */
async function claimModel(
  tx: Tx,
  task: ModelTaskDetail,
  derivedKind: ClaimModel['derivedKind'],
): Promise<ClaimModel> {
  const view = await tx.models.view(task.projectId, task.modelId);
  if (view) {
    return {
      key: view.key,
      name: view.name,
      revisionId: view.headRevisionId,
      rev: view.headRev,
      engine: view.engine,
      derivedKind,
      processes: view.processes,
    };
  }
  const revision = await tx.revisions.findInProject(task.projectId, task.modelId, task.revisionId);
  const facts = await tx.revisions.facts(task.projectId, task.modelId, task.revisionId);
  return {
    key: task.modelKey,
    name: null,
    revisionId: task.revisionId,
    rev: revision?.rev ?? 1,
    engine: revision?.engine ?? null,
    derivedKind,
    processes: facts?.processes ?? [],
  };
}
