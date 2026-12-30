/**
 * One-time steps a migration leaves to the server's next start
 * (`pending_start_step`): what needs the domain's code and must happen once
 * per project. Called by `main.ts` without a caller, so without a policy
 * check, and not in the read-only demo; the rule tier's system principal
 * records the events.
 */
import type { PrincipalId, ProjectId } from '@analyzr/contracts';

import { systemActor, type Actor } from '../actor.ts';
import { requeueAfterLoss } from '../ingest.ts';
import type { StartStep, Tx } from '../ports.ts';
import { requeueNotedRelations } from '../rejudge.ts';
import { queuePlacementTasks } from '../value-chain/queue.ts';
import { failExpiredTasks } from './analyses.ts';
import type { UseCaseDeps } from './deps.ts';

/** The number of projects a step was done for, and those where it failed. */
export interface StartStepOutcome {
  done: number;
  failed: { projectId: ProjectId; error: unknown }[];
}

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

  return {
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
