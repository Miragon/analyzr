/**
 * What an update leaves to the server's next start, since it needs the
 * domain's code: one-time steps a migration lists per project
 * (`pending_start_step`), and reading stored models for what an older
 * version did not read (`readEmptyBoxes`). Called by `main.ts` without a
 * caller, so without a policy check, and not in the read-only demo; the rule
 * tier's system principal records the events.
 */
import type { EmptyBox, PrincipalId, ProjectId } from '@analyzr/contracts';

import { systemActor, type Actor } from '../actor.ts';
import { requeueAfterLoss } from '../ingest.ts';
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

/** The stored files `readEmptyBoxes` reads side by side. */
const FILES_AT_ONCE = 4;

/** How long `readEmptyBoxes` waits before each further try at a file the server had no room for. */
const RETRY_PAUSES_MS: readonly number[] = [1_000, 2_000, 4_000, 8_000];

/** Its timer keeps the process alive: the start waits for it, and nothing else may be open. */
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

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
   * The empty boxes of a stored revision, as stored or read from its bytes;
   * what keeps them unread as text. A refusal of the file is an answer. What
   * throws (a full parse queue, the database) may pass, so it is tried again
   * after each of `pauses`.
   */
  async function boxesOf(of: UnreadBoxes, pauses: readonly number[]): Promise<EmptyBox[] | string> {
    if (of.boxes !== null) return of.boxes;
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

  /** Adds a revision's boxes to it (`RevisionRepo.addBoxes`); `false` where it has them already. */
  async function addBoxes(tx: Tx, of: UnreadBoxes, boxes: readonly EmptyBox[]): Promise<boolean> {
    const { projectId, modelId, modelKey, revisionId } = of;
    const stored = await tx.revisions.facts(projectId, modelId, revisionId);
    if (stored === null) return false;
    const facts = deps.analysis.withEmptyBoxes(modelKey, stored.facts, boxes);
    const hash = deps.analysis.factsHash(facts);
    return tx.revisions.addBoxes(projectId, revisionId, boxes, facts, hash);
  }

  return {
    /**
     * Gives stored models what their empty boxes say (M6 §3.12, migrations
     * 0029 and 0030), as an upload does: heads and the uploaded revisions
     * behind amended heads whose facts lack it. The boxes come from the
     * revision, or from its bytes where a version stored it that did not
     * read them; they are added to its facts, and no other fact and no
     * `facts_hash` changes, so every judgement and answer stays what it was.
     * A model with a box is offered to agents once more, for the pairs its
     * boxes add; each project's are stored in one transaction, with one event
     * where a box was found (else nothing a reader sees changed).
     *
     * For the server's start, before it answers anything: a claim made
     * meanwhile would lack the boxes, and so would a candidate pass kept from
     * before. There is no list to work off: what lacks them is what is left,
     * so a crash loses at most a project's turn, a file that cannot be read
     * now is tried at the next start, and what an older version stored in
     * between gets its boxes then.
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
        const read = new Map<UnreadBoxes, EmptyBox[]>();
        for (let i = 0; i < unread.length; i += FILES_AT_ONCE) {
          const files = unread.slice(i, i + FILES_AT_ONCE);
          const boxes = await Promise.all(files.map((of) => boxesOf(of, pauses)));
          for (const [j, of] of files.entries()) {
            const found = boxes[j];
            if (Array.isArray(found)) read.set(of, found);
            else outcome.failed.push({ projectId, modelKey: of.modelKey, error: found ?? '' });
          }
        }
        if (read.size === 0) continue;
        try {
          const stored = await deps.store.write(async (tx) => {
            await tx.projects.lockForWrite(projectId);
            let count = 0;
            let withBoxes = 0;
            const offered = new Set<string>();
            for (const [of, boxes] of read) {
              if (!(await addBoxes(tx, of, boxes))) continue;
              count++;
              if (boxes.length === 0) continue;
              withBoxes++;
              offered.add(of.modelKey);
            }
            if (withBoxes > 0) {
              await tx.events.append(projectId, {
                type: 'project.empty_boxes_read',
                principalId: actor.principalId,
                clientId: actor.clientId,
                subjectRef: null,
                payload: { revisions: withBoxes },
              });
              await requeueAfterLoss(tx, actor, projectId, offered, 'procedure release');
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
