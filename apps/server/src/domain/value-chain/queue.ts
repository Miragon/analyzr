/**
 * Queueing of the value chain's `placement` task (M4 §3.2, judge each
 * process once). At most one placement task per chain is open (a partial
 * unique index backs this up), so no two claims ever judge the same process.
 * A task is queued only when an open process is due (its input hash differs
 * from the agent's last verdict); a trigger that arrives while a task is
 * claimed sets `requeue_after`, so the submission queues the follow-up and a
 * save never cancels an agent's work. Human decisions never queue: they make
 * processes due for the next task; a note on an open proposal does both
 * (M6 S5b, {@link queueNotedPlacements}), and so does an answer to an open
 * question about an open process (S7, {@link queueAnsweredProcesses}). Runs
 * inside the caller's transaction, which holds the project lock.
 */
import {
  newId,
  type DeclaredProcedure,
  type Fact,
  type PlacementId,
  type ProjectFacts,
  type ProjectId,
} from '@analyzr/contracts';

import type { Actor } from '../actor.ts';
import { headFactOrder } from '../fact-order.ts';
import type {
  ChainTaskRecord,
  PlacementRecord,
  RelationRecord,
  StoredPlacementAssertion,
  StoredPlacementInput,
  Tx,
  ValueChainRecord,
  ValueChainRevisionRecord,
} from '../ports.ts';
import { loadSubjectAnswers, type SubjectAnswers } from '../subject-answers.ts';
import { loadChainState, type ChainState } from './chain-state.ts';
import {
  chainInputDigest,
  dueDigest,
  dueProcesses,
  lastNonAgentSeqs,
  openProcesses,
  placementInputHash,
  processInputDigest,
  type DueProcess,
  type InputHashContext,
} from './pipeline.ts';
import { byPlacement } from './placement-state.ts';
import type { ChainStructure } from './structure.ts';
import { acceptedNeighbours, acceptedSteps, processOfRefs } from './tiers.ts';
import { factsByProcess, processOwnFields, type OwnFact } from './unplaced.ts';

/** Why a placement task is queued (the `reason` of `analysis.queued`). */
export type PlacementQueueReason =
  | 'value chain saved'
  | 'models changed'
  | 'judgement withdrawn'
  /**
   * A human noted an open proposal (M6 S5b, {@link queueNotedPlacements}) or answered an open
   * question about an open process (S7, {@link queueAnsweredProcesses}).
   */
  | 'human note'
  | 'follow-up'
  | 'requeue'
  | 'server start'
  /** The one-time step after S7's migration: the chain under the release's procedure. */
  | 'procedure release';

/** Triggers that a claimed task defers to its submission (`requeue_after`). */
const DEFERRED: ReadonlySet<PlacementQueueReason> = new Set([
  'value chain saved',
  'models changed',
  'judgement withdrawn',
  'human note',
  'procedure release',
]);

/** What tells which open processes are due ({@link pipelineInputs}), pure. */
export interface DueInputs<F> {
  /** The facts of each process, by process ref (`factsByProcess`). */
  byProcess: Map<string, F[]>;
  hashContext: InputHashContext;
  /** The current input hash of a process. */
  hashOf(processRef: string): string;
  /**
   * Whether a verdict still says why its process is open: its input is
   * unchanged but for what people answered to open questions since its claim
   * (M6 S7). Such a process is due, but until an agent has judged it with the
   * answer, the doubt a person answered stays on their list.
   */
  verdictStands(
    row: Pick<StoredPlacementInput, 'processRef' | 'inputHash' | 'shownAnswers'>,
  ): boolean;
  /** Open processes, by ref. */
  open: string[];
  /** Due processes, by ref, with their input hashes. */
  due: DueProcess[];
}

/** What the pipeline needs to know about a live chain to tell which processes are due. */
export interface PipelineInputs extends DueInputs<Fact> {
  state: ChainState;
  /** Every placement of the chain, obsolete ones included. */
  placements: PlacementRecord[];
  histories: Map<PlacementId, StoredPlacementAssertion[]>;
  /** Every head fact of the project, as `facts.head` lists them. */
  facts: Fact[];
  /** The project's relations; obsolete ones are missing where the caller had read the others. */
  relations: readonly RelationRecord[];
  /** What people answered to open questions, on the head (M6 S7). */
  answers: SubjectAnswers;
  /** The agent's last verdict per process. */
  rows: Map<string, StoredPlacementInput>;
}

/**
 * {@link chainInputDigest} of a chain state: its steps as a claim lists them
 * (links resolved against the head processes) and its live generations.
 */
export function chainDigestOf(state: {
  structure: ChainStructure;
  live: ReadonlyMap<string, number>;
  processFacts: readonly Pick<Fact, 'ref'>[];
}): string {
  return chainInputDigest(
    state.structure,
    new Set(state.processFacts.map((f) => f.ref)),
    state.live,
  );
}

/**
 * The input hashes and the open and due processes of a live chain, pure:
 * from its structure, live generations and head processes, its placements
 * with their histories, every head fact (in the order `facts.head` lists
 * them: a process's first start and end labels count), every relation (the
 * accepted ones give the neighbours), the agent's last verdicts and what
 * people answered to open questions. The write and claim paths call it over
 * what they read
 * ({@link loadPipelineInputs}); a dry run (S2b follow-up) over the head and
 * over the would-be head.
 *
 * @param answers the ids of the answers per process (`SubjectAnswers.idsByProcess`)
 * @param procedure the procedure placement claims name
 */
export function pipelineInputs<F extends Pick<Fact, 'ref' | 'modelKey' | 'processId'> & OwnFact>(
  state: {
    structure: ChainStructure;
    live: ReadonlyMap<string, number>;
    processFacts: readonly Pick<Fact, 'ref' | 'label' | 'attrs'>[];
  },
  placements: readonly Pick<
    PlacementRecord,
    'id' | 'elementId' | 'generation' | 'processRef' | 'status'
  >[],
  histories: Parameters<typeof lastNonAgentSeqs>[1],
  facts: readonly F[],
  relations: readonly Pick<RelationRecord, 'status' | 'fromRef' | 'toRef'>[],
  rows: ReadonlyMap<string, Pick<StoredPlacementInput, 'inputHash'>>,
  answers: ReadonlyMap<string, readonly string[]>,
  procedure: DeclaredProcedure,
): DueInputs<F> {
  const byProcess = factsByProcess(facts);
  const hashContext: InputHashContext = {
    procedure,
    chainDigest: chainDigestOf(state),
    processDigests: new Map(
      state.processFacts.map((f) => [
        f.ref,
        processInputDigest(processOwnFields(f, byProcess.get(f.ref) ?? [])),
      ]),
    ),
    neighbours: acceptedNeighbours(relations, processOfRefs(facts)),
    acceptedSteps: acceptedSteps(placements, state.live),
    lastNonAgentSeq: lastNonAgentSeqs(placements, histories),
    answers,
  };
  const memo = new Map<string, string>();
  const hashOf = (ref: string): string => {
    let hash = memo.get(ref);
    if (hash === undefined) {
      hash = placementInputHash(hashContext, ref);
      memo.set(ref, hash);
    }
    return hash;
  };
  const open = openProcesses(
    state.processFacts.map((f) => f.ref),
    placements,
    state.live,
  );
  const due = dueProcesses(open, new Map(open.map((ref) => [ref, hashOf(ref)])), rows);
  return {
    byProcess,
    hashContext,
    hashOf,
    verdictStands: (row) =>
      row.inputHash === hashOf(row.processRef) ||
      row.inputHash === placementInputHash(hashContext, row.processRef, row.shownAnswers),
    open,
    due,
  };
}

/**
 * What a caller has read of the project's head, as its transaction leaves it:
 * on a landscape of hundreds of models the facts and relations are what a read
 * costs.
 */
export interface KnownHead {
  projectFacts: ProjectFacts;
  /** All that are not obsolete at least. */
  relations: readonly RelationRecord[];
  /** What people answered to open questions, on the head. */
  answers: SubjectAnswers;
}

/**
 * Loads what the input hashes rest on and computes the open and due
 * processes of a live chain ({@link pipelineInputs}).
 *
 * @param procedure the procedure placement claims name
 * @param known what the caller has read already
 */
export async function loadPipelineInputs(
  tx: Tx,
  state: ChainState,
  procedure: DeclaredProcedure,
  known?: KnownHead,
): Promise<PipelineInputs> {
  const projectId = state.chain.projectId;
  const placements = await tx.placements.forChain(projectId, state.chain.id);
  const histories = byPlacement(
    await tx.placementAssertions.listForChain(projectId, state.chain.id),
  );
  const projectFacts = known?.projectFacts ?? (await tx.facts.headProjectFacts(projectId));
  const facts = headFactOrder(projectFacts);
  const relations = known?.relations ?? (await tx.relations.all(projectId));
  const rows = new Map(
    (await tx.placementInputs.forChain(projectId, state.chain.id)).map((r) => [r.processRef, r]),
  );
  const answers =
    known?.answers ?? (await loadSubjectAnswers(tx, projectId, { projectFacts, relations }));
  return {
    state,
    placements,
    histories,
    facts,
    relations,
    answers,
    rows,
    ...pipelineInputs(
      state,
      placements,
      histories,
      facts,
      relations,
      rows,
      answers.idsByProcess(),
      procedure,
    ),
  };
}

/**
 * Inserts a queued placement task for `due` (its `input_hash` is their
 * digest, its revision the head) and records `analysis.queued`.
 */
export async function insertPlacementTask(
  tx: Tx,
  actor: Actor,
  chain: ValueChainRecord,
  head: Pick<ValueChainRevisionRecord, 'id' | 'rev'>,
  due: readonly DueProcess[],
  reason: PlacementQueueReason,
): Promise<ChainTaskRecord> {
  const id = newId('analysisTask');
  const inputHash = dueDigest(due);
  const seq = await tx.events.append(chain.projectId, {
    type: 'analysis.queued',
    principalId: actor.principalId,
    clientId: actor.clientId,
    subjectRef: chain.id,
    payload: {
      taskId: id,
      kind: 'placement',
      valueChainId: chain.id,
      key: chain.key,
      revisionId: head.id,
      rev: head.rev,
      inputHash,
      due: due.length,
      reason,
    },
  });
  const task: ChainTaskRecord = {
    id,
    projectId: chain.projectId,
    subjectKind: 'value_chain',
    kind: 'placement',
    valueChainId: chain.id,
    valueChainRevisionId: head.id,
    inputHash,
    state: 'queued',
    seq,
  };
  await tx.tasks.insert(task);
  return task;
}

/** What {@link queuePlacementTask} did. */
export type QueueOutcome =
  | { outcome: 'queued'; task: ChainTaskRecord }
  /** A task is queued (its claim renders the head) or claimed (`deferred`: it got `requeue_after`). */
  | { outcome: 'open' | 'deferred'; task: ChainTaskRecord }
  | { outcome: 'nothing-due'; task: null };

/**
 * Queues the chain's placement task when an open process is due. A queued
 * task is left alone (its claim renders the head); a claimed one gets
 * `requeue_after` for the triggers that arrive during a lease (a save, a
 * model change, a lost judgement, a note or answer), so its submission queues
 * the follow-up.
 *
 * @param known the chain's inputs, where the caller has just loaded them
 */
export async function queuePlacementTask(
  tx: Tx,
  actor: Actor,
  chain: ValueChainRecord,
  reason: PlacementQueueReason,
  procedure: DeclaredProcedure,
  known?: PipelineInputs,
): Promise<QueueOutcome> {
  const open = await tx.tasks.latestForChain(chain.projectId, chain.id, ['queued', 'claimed']);
  if (open?.state === 'queued') return { outcome: 'open', task: open };
  if (open) {
    if (!DEFERRED.has(reason)) return { outcome: 'open', task: open };
    await tx.tasks.setRequeueAfter(chain.projectId, open.id);
    return { outcome: 'deferred', task: open };
  }
  if (chain.deletedSeq !== null || chain.headRevisionId === null) {
    return { outcome: 'nothing-due', task: null };
  }
  const inputs =
    known ?? (await loadPipelineInputs(tx, await loadChainState(tx, chain), procedure));
  if (inputs.due.length === 0) return { outcome: 'nothing-due', task: null };
  return {
    outcome: 'queued',
    task: await insertPlacementTask(tx, actor, chain, inputs.state.head, inputs.due, reason),
  };
}

/** {@link queuePlacementTask} for every live chain of the project (M4: at most `main`). */
export async function queuePlacementTasks(
  tx: Tx,
  actor: Actor,
  projectId: ProjectId,
  reason: PlacementQueueReason,
  procedure: DeclaredProcedure,
): Promise<void> {
  for (const chain of await tx.valueChains.list(projectId)) {
    if (chain.headRevisionId === null) continue;
    await queuePlacementTask(tx, actor, chain, reason, procedure);
  }
}

/**
 * Queues the chain's placement task after human notes on `noted` (M6 S5b):
 * a note on a proposed placement makes its process due (`lastNonAgentSeqs`),
 * and since S5b it queues the task, too. Only for a proposal a claim shows
 * (on the live step) of a process still open: a held or accepted placement
 * homes its process, so nothing is due; and other due processes, which
 * human decisions leave to a reviewer, must not start with it.
 */
export async function queueNotedPlacements(
  tx: Tx,
  actor: Actor,
  chain: ValueChainRecord,
  noted: readonly Pick<PlacementRecord, 'elementId' | 'generation' | 'processRef' | 'status'>[],
  procedure: DeclaredProcedure,
): Promise<void> {
  const proposed = noted.filter((p) => p.status === 'proposed');
  if (proposed.length === 0 || chain.deletedSeq !== null || chain.headRevisionId === null) return;
  const state = await loadChainState(tx, chain);
  const open = new Set(
    openProcesses(
      state.processFacts.map((f) => f.ref),
      await tx.placements.forChain(chain.projectId, chain.id),
      state.live,
    ),
  );
  const waits = proposed.some(
    (p) => state.live.get(p.elementId) === p.generation && open.has(p.processRef),
  );
  if (waits) await queuePlacementTask(tx, actor, chain, 'human note', procedure);
}

/**
 * Queues the placement task after answers to open questions (M6 S7): the
 * answers `changed`, given or withdrawn, may bear on where a process belongs
 * (its own, those of its elements and of the pools it talks to). Only when
 * such a process is open and due with them: one on a homed process, or a
 * mark taken back before any claim showed it, leaves nothing to judge, and
 * other due processes must not start with it (as for
 * {@link queueNotedPlacements}). A mark taken back while an agent works with
 * it makes nothing due yet either: its submission brings the follow-up
 * (`submitPlacementAnalysis`).
 *
 * @param on the head with every answer on it, as the write leaves them
 */
export async function queueAnsweredProcesses(
  tx: Tx,
  actor: Actor,
  projectId: ProjectId,
  on: KnownHead,
  changed: ReadonlySet<string>,
  procedure: DeclaredProcedure,
): Promise<void> {
  const touched = on.answers.processesOf(changed);
  if (touched.size === 0) return;
  for (const chain of await tx.valueChains.list(projectId)) {
    if (chain.headRevisionId === null) continue;
    const state = await loadChainState(tx, chain);
    const inputs = await loadPipelineInputs(tx, state, procedure, on);
    if (!inputs.due.some((d) => touched.has(d.process))) continue;
    await queuePlacementTask(tx, actor, chain, 'human note', procedure, inputs);
  }
}

/**
 * Cancels a queued placement task that the withdrawn marks `changed` leave
 * with nothing due (M6 S7), whatever queued it: its claim would cancel it as
 * well, but until then the chain would wait for an agent without need.
 *
 * @param on the head with every answer on it, as the write leaves them
 */
export async function takeBackPlacementTask(
  tx: Tx,
  actor: Actor,
  projectId: ProjectId,
  on: KnownHead,
  changed: ReadonlySet<string>,
  procedure: DeclaredProcedure,
): Promise<void> {
  if (on.answers.processesOf(changed).size === 0) return;
  for (const chain of await tx.valueChains.list(projectId)) {
    if (chain.headRevisionId === null) continue;
    const queued = await tx.tasks.latestForChain(projectId, chain.id, ['queued']);
    if (!queued) continue;
    const state = await loadChainState(tx, chain);
    const { due } = await loadPipelineInputs(tx, state, procedure, on);
    if (due.length > 0) continue;
    await cancelPlacementTask(tx, actor, chain, queued, 'nothing left to judge');
  }
}

/** Cancels a chain's placement task and records `analysis.cancelled`. */
export async function cancelPlacementTask(
  tx: Tx,
  actor: Actor,
  chain: Pick<ValueChainRecord, 'id' | 'key' | 'projectId'>,
  task: Pick<ChainTaskRecord, 'id'>,
  reason: string,
): Promise<void> {
  await tx.tasks.setState(chain.projectId, task.id, 'cancelled', reason);
  await tx.events.append(chain.projectId, {
    type: 'analysis.cancelled',
    principalId: actor.principalId,
    clientId: actor.clientId,
    subjectRef: chain.id,
    payload: { taskId: task.id, kind: 'placement', valueChainId: chain.id, key: chain.key, reason },
  });
}

/** Cancels the chain's open placement task, if any (the chain's deletion). */
export async function cancelOpenPlacementTask(
  tx: Tx,
  actor: Actor,
  chain: Pick<ValueChainRecord, 'id' | 'key' | 'projectId'>,
  reason: string,
): Promise<void> {
  const open = await tx.tasks.latestForChain(chain.projectId, chain.id, ['queued', 'claimed']);
  if (open) await cancelPlacementTask(tx, actor, chain, open, reason);
}
