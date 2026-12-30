/**
 * What an update leaves to the server's next start, since it needs the
 * domain's code: one-time steps a migration lists per project
 * (`pending_start_step`), and reading stored models for what an older
 * version did not read (`readEmptyBoxes`). Called by `main.ts` without a
 * caller, so without a policy check, and not in the read-only demo; the rule
 * tier's system principal records the events.
 */
import type { EmptyBox, PrincipalId, ProjectId, RevisionId } from '@analyzr/contracts';

import { systemActor, type Actor } from '../actor.ts';
import { afterHeadChange, requeueAfterLoss, type HeadChange } from '../ingest.ts';
import type { StartStep, Tx, UnreadBoxes } from '../ports.ts';
import { requeueNotedRelations } from '../rejudge.ts';
import { queuePlacementTasks } from '../value-chain/queue.ts';
import { failExpiredTasks } from './analyses.ts';
import type { UseCaseDeps } from './deps.ts';

/** The number of projects a step was done for, and those where it failed. */
export interface StartStepOutcome {
  done: number;
  failed: { projectId: ProjectId; error: unknown }[];
}

/** What {@link startStepUseCases}' `readEmptyBoxes` did: revisions read, and what it could not read. */
export interface EmptyBoxesOutcome {
  revisions: number;
  projects: number;
  /** `modelKey`: the file of that model; without it the project's write failed. */
  failed: { projectId: ProjectId; modelKey?: string; error: string }[];
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** How long `readEmptyBoxes` waits before each further try at a file the server had no room for. */
const RETRY_PAUSES_MS: readonly number[] = [1_000, 2_000, 4_000, 8_000];

const pause = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms).unref();
  });

export function startStepUseCases(deps: UseCaseDeps & { rulesPrincipal(): Promise<PrincipalId> }) {
  /**
   * Runs `work` for every project on the step's list, each in one
   * transaction with its row there, so a crash repeats it and a restart does
   * nothing; one that fails stays on the list and keeps no other from its
   * turn.
   */
  async function runStep(
    step: StartStep,
    work: (tx: Tx, actor: Actor, projectId: ProjectId) => Promise<void>,
  ): Promise<StartStepOutcome> {
    const failed: StartStepOutcome['failed'] = [];
    const projects = await deps.store.read((tx) => tx.startSteps.pending(step));
    if (projects.length === 0) return { done: 0, failed };
    const actor = systemActor(await deps.rulesPrincipal());
    let done = 0;
    for (const projectId of projects) {
      try {
        const ran = await deps.store.write(async (tx) => {
          await tx.projects.lockForWrite(projectId);
          if (!(await tx.startSteps.finish(projectId, step))) return false;
          await work(tx, actor, projectId);
          return true;
        });
        if (ran) done++;
      } catch (error) {
        failed.push({ projectId, error });
      }
    }
    return { done, failed };
  }

  /**
   * The empty boxes of a stored revision, read from its bytes; what keeps
   * them unread as text. A refusal of the file is an answer. What throws (a
   * full parse queue, the database) may pass, so it is tried again after
   * each of `pauses`.
   */
  async function boxesOf(of: UnreadBoxes, pauses: readonly number[]): Promise<EmptyBox[] | string> {
    for (let tries = 0; ; tries++) {
      try {
        const xml = await deps.store.read((tx) =>
          tx.revisions.content(of.projectId, of.modelId, of.revisionId),
        );
        if (xml === null) return 'its revision is gone';
        const read = await deps.analysis.extract(xml, of.modelKey);
        return read.ok
          ? (read.value.emptyBoxes ?? [])
          : `${read.error.code}: ${read.error.message}`;
      } catch (error) {
        const wait = pauses[tries];
        if (wait === undefined) return messageOf(error);
        await pause(wait);
      }
    }
  }

  /**
   * Stores a revision's boxes and what they add to its facts
   * (`withEmptyBoxes`); `false` where it has its boxes already.
   */
  async function storeBoxes(tx: Tx, of: UnreadBoxes, boxes: readonly EmptyBox[]): Promise<boolean> {
    const { projectId, modelId, modelKey, revisionId } = of;
    if (!(await tx.revisions.setEmptyBoxes(projectId, revisionId, boxes))) return false;
    if (boxes.length === 0) return true;
    const stored = await tx.revisions.facts(projectId, modelId, revisionId);
    if (stored === null) return true;
    const facts = deps.analysis.withEmptyBoxes(modelKey, stored.facts, boxes);
    await tx.revisions.setBoxFacts(projectId, revisionId, facts, deps.analysis.factsHash(facts));
    return true;
  }

  /** The live models whose head facts are others than `before`, as changed heads. */
  async function headsChanged(
    tx: Tx,
    projectId: ProjectId,
    before: ReadonlyMap<string, string>,
  ): Promise<HeadChange[]> {
    const out: HeadChange[] = [];
    for (const [key, factsHash] of await tx.revisions.headHashes(projectId)) {
      const previousFactsHash = before.get(key) ?? null;
      if (previousFactsHash === factsHash) continue;
      const model = await tx.models.findByKey(projectId, key);
      const revision =
        model?.headRevisionId &&
        (await tx.revisions.findInProject(projectId, model.id, model.headRevisionId));
      if (model && revision) out.push({ model, revision, previousFactsHash });
    }
    return out;
  }

  return {
    /**
     * Reads models stored before their facts had what empty boxes say (M6
     * §3.12, migrations 0029 and 0030) once more for them: heads and the
     * uploaded revisions behind amended heads. It adds the boxes and their
     * facts and changes no other fact; a model that has some then has another
     * `facts_hash`, so agents judge its pairs again, as after an upload that
     * changed it. The files are parsed
     * outside a transaction, one after the other, so a request waits for at
     * most one of them, and only where the server has a single parse worker
     * (one or two CPUs); each project's are then stored in one transaction,
     * with one event where a box was found (else nothing a reader sees
     * changed). There is no list to work off: a revision without boxes is
     * what is left, so a crash loses at most a project's turn, a file that
     * cannot be read now is tried at the next start, and so is what an older
     * version stored in between.
     */
    async readEmptyBoxes(pauses = RETRY_PAUSES_MS): Promise<EmptyBoxesOutcome> {
      const outcome: EmptyBoxesOutcome = { revisions: 0, projects: 0, failed: [] };
      const byProject = new Map<ProjectId, UnreadBoxes[]>();
      for (const of of await deps.store.read((tx) => tx.revisions.unreadBoxes())) {
        byProject.set(of.projectId, [...(byProject.get(of.projectId) ?? []), of]);
      }
      if (byProject.size === 0) return outcome;
      const actor = systemActor(await deps.rulesPrincipal());
      for (const [projectId, unread] of byProject) {
        const read = new Map<RevisionId, EmptyBox[]>();
        for (const of of unread) {
          const boxes = await boxesOf(of, pauses);
          if (typeof boxes !== 'string') read.set(of.revisionId, boxes);
          else outcome.failed.push({ projectId, modelKey: of.modelKey, error: boxes });
        }
        if (read.size === 0) continue;
        try {
          const stored = await deps.store.write(async (tx) => {
            await tx.projects.lockForWrite(projectId);
            const before = await tx.revisions.headHashes(projectId);
            let count = 0;
            let withBoxes = 0;
            for (const of of unread) {
              const boxes = read.get(of.revisionId);
              if (boxes === undefined || !(await storeBoxes(tx, of, boxes))) continue;
              count++;
              if (boxes.length > 0) withBoxes++;
            }
            if (withBoxes > 0) {
              await tx.events.append(projectId, {
                type: 'project.empty_boxes_read',
                principalId: actor.principalId,
                clientId: actor.clientId,
                subjectRef: null,
                payload: { revisions: withBoxes },
              });
              await afterHeadChange(
                tx,
                deps,
                actor,
                projectId,
                actor.principalId,
                await headsChanged(tx, projectId, before),
              );
            }
            return count;
          });
          outcome.revisions += stored;
          if (stored > 0) outcome.projects++;
        } catch (error) {
          outcome.failed.push({ projectId, error: messageOf(error) });
        }
      }
      return outcome;
    },

    /**
     * M6 S5b made a pair's human notes part of its judgements' basis
     * (migration 0025): the origin models of the judgements that earlier
     * notes outdated are queued once (reason `server start`), since nothing
     * else would queue them. Notes on placements made their processes due
     * when they were written; those wait for the next trigger or a requeue,
     * as before.
     */
    requeueNotedPairs(): Promise<StartStepOutcome> {
      return runStep('requeue-noted-pairs', async (tx, actor, projectId) =>
        requeueNotedRelations(
          tx,
          actor,
          projectId,
          await tx.relations.all(projectId),
          deps.expectedProcedure(),
          'server start',
        ),
      );
    },

    /**
     * M6 S7 brings procedures under which no stored judgement is current,
     * and a new version queues nothing by itself (migration 0028): every
     * live model and every chain with a due process is offered once (reason
     * `procedure release`). A queued task stays, a claim is made under the
     * new version anyway; a task claimed before the update keeps the version
     * its claim named and gets one follow-up. One whose last lease has run
     * out fails first, else it would stay the model's open task, fail at the
     * next claim and never be offered again.
     */
    offerRelease(): Promise<StartStepOutcome> {
      return runStep('offer-release', async (tx, actor, projectId) => {
        await failExpiredTasks(tx, actor, [projectId], deps.clock.now());
        const models = (await tx.revisions.headHashes(projectId)).keys();
        await requeueAfterLoss(tx, actor, projectId, models, 'procedure release');
        await queuePlacementTasks(
          tx,
          actor,
          projectId,
          'procedure release',
          deps.expectedPlacementProcedure(),
        );
      });
    },
  };
}
