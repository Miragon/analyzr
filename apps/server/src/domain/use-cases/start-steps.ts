/**
 * One-time steps a migration leaves to the server's next start
 * (`pending_start_step`): what needs the domain's code and must happen once
 * per project. Called by `main.ts` without a caller, so without a policy
 * check, and not in the read-only demo; the rule tier's system principal
 * records the events.
 */
import type { PrincipalId, ProjectId } from '@analyzr/contracts';

import { systemActor } from '../actor.ts';
import { requeueNotedRelations } from '../rejudge.ts';
import type { UseCaseDeps } from './deps.ts';

export function startStepUseCases(deps: UseCaseDeps & { rulesPrincipal(): Promise<PrincipalId> }) {
  return {
    /**
     * M6 S5b made a pair's human notes part of its judgements' basis
     * (migration 0025): the origin models of the judgements that earlier
     * notes outdated are queued once (reason `server start`), since nothing
     * else would queue them. Each project in one transaction with its row on
     * the list, so a crash repeats it and a restart queues nothing; one that
     * fails stays on the list and keeps no other from its turn. Notes on
     * placements made their processes due when they were written; those wait
     * for the next trigger or a requeue, as before.
     *
     * @returns the number of projects done, and those that failed
     */
    async requeueNotedPairs(): Promise<{
      done: number;
      failed: { projectId: ProjectId; error: unknown }[];
    }> {
      const failed: { projectId: ProjectId; error: unknown }[] = [];
      const projects = await deps.store.read((tx) => tx.startSteps.pending('requeue-noted-pairs'));
      if (projects.length === 0) return { done: 0, failed };
      const actor = systemActor(await deps.rulesPrincipal());
      let done = 0;
      for (const projectId of projects) {
        try {
          const ran = await deps.store.write(async (tx) => {
            await tx.projects.lockForWrite(projectId);
            if (!(await tx.startSteps.finish(projectId, 'requeue-noted-pairs'))) return false;
            await requeueNotedRelations(
              tx,
              actor,
              projectId,
              await tx.relations.all(projectId),
              deps.expectedProcedure(),
              'server start',
            );
            return true;
          });
          if (ran) done++;
        } catch (error) {
          failed.push({ projectId, error });
        }
      }
      return { done, failed };
    },
  };
}
