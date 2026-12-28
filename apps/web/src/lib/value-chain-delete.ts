import { deleteValueChain, type ValueChainDetail } from '@analyzr/client';
import type { QueryClient } from '@tanstack/react-query';

import { ApiError, api, unwrap } from './api';
import { VALUE_CHAIN_KEY } from './limits';
import { keys, readValueChain } from './queries';
import { isOpenPlacement } from './value-chain';

/**
 * „Wertschöpfungskette löschen“ (owner decision 57 (4)): what the question
 * back says is lost, and the deletion itself. The route takes no `If-Match`,
 * so the chain is read again right before it is deleted: one that is no
 * longer what the question named is shown again, not deleted. The requests
 * go past React Query, which keeps one started offline and sends it once the
 * network is back, long after the question.
 */

/** What the question back rests on; the deletion goes ahead only while all of it still holds. */
export interface DeletionFacts {
  name: string;
  rev: number;
  steps: number;
  /** Nothing is drawn, no org unit either. */
  blank: boolean;
  /** Accepted and in force; one to confirm again is open, as at the tab's badge. */
  accepted: number;
  /** Open placements (`isOpenPlacement`): the number at the tab „Wertschöpfungskette“. */
  open: number;
  held: number;
  rejected: number;
  /** With a human's or a rule's decision, open ones to confirm again too: these are kept. */
  decided: number;
  /** An agent holds the placement task, which the deletion cancels. */
  agentAtWork: boolean;
}

export function deletionFacts(detail: ValueChainDetail): DeletionFacts {
  const count = (status: 'accepted' | 'held' | 'rejected') =>
    detail.placements.filter((p) => p.status === status && !isOpenPlacement(p)).length;
  return {
    name: detail.valueChain.name,
    rev: detail.valueChain.headRev,
    steps: detail.steps.length,
    blank: detail.steps.length === 0 && detail.orgUnits.length === 0,
    accepted: count('accepted'),
    open: detail.placements.filter(isOpenPlacement).length,
    held: count('held'),
    rejected: count('rejected'),
    decided: detail.placements.filter((p) => ['accepted', 'held', 'rejected'].includes(p.status))
      .length,
    agentAtWork: detail.pipeline.task?.state === 'claimed',
  };
}

export const sameFacts = (a: DeletionFacts, b: DeletionFacts): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

const placementTotal = (f: DeletionFacts): number => f.accepted + f.open + f.held + f.rejected;

/** Nothing drawn and nothing placed, as in a chain saved by mistake: nothing to lose but itself. */
export const isEmptyChain = (f: DeletionFacts): boolean =>
  f.blank && !f.agentAtWork && placementTotal(f) === 0;

/** „1 Schritt“, „34 Schritten“; the number and its word stay on one line. */
const counted = (n: number, one: string, many: string) => `${n}\u00a0${n === 1 ? one : many}`;

/** „29 Platzierungen: 18 angenommen, 8 offen“, „1 offene Platzierung“; `null` without one. */
function placementLoss(f: DeletionFacts): string | null {
  const parts = (
    [
      [f.accepted, 'angenommen'],
      [f.open, 'offen'],
      [f.held, 'vorgemerkt'],
      [f.rejected, 'abgelehnt'],
    ] as const
  ).filter(([n]) => n > 0);
  const [only] = parts;
  if (!only) return null;
  if (parts.length === 1)
    return counted(only[0], `${only[1]}e Platzierung`, `${only[1]}e Platzierungen`);
  return `${counted(placementTotal(f), '', 'Platzierungen')}: ${parts.map(([n, word]) => counted(n, word, word)).join(', ')}`;
}

/**
 * What becomes of the placements, which the drawing's file does not hold: a chain made anew has
 * the same key, so the old decisions come back with it, on steps that count as removed even if
 * the same drawing is imported (M4 §2: decisions stay, a deleted step never comes back).
 */
export function deletionReturn(f: DeletionFacts): string {
  const decided =
    f.decided === 0
      ? ''
      : f.decided === 1
        ? ' Die eine schon entschiedene steht danach unter „Auf entfernten Schritten“.'
        : ` Die ${counted(f.decided, '', 'schon entschiedenen')} stehen danach unter „Auf entfernten Schritten“.`;
  return `Die Platzierungen stehen nicht darin: Die Prozesse werden dann neu zugeordnet.${decided}`;
}

/** The box to tick: „Ja, die Kette mit 34 Schritten und 29 Platzierungen löschen“. */
export function deletionConsent(f: DeletionFacts): string {
  const total = placementTotal(f);
  const what = [
    ...(f.steps > 0 ? [counted(f.steps, 'Schritt', 'Schritten')] : []),
    ...(total > 0 ? [counted(total, 'Platzierung', 'Platzierungen')] : []),
  ].join(' und ');
  return `Ja, die Kette ${what ? `mit ${what} ` : ''}löschen`;
}

/** What goes with the chain, one line each (not for an empty one). */
export function deletionLosses(f: DeletionFacts): string[] {
  const placements = placementLoss(f);
  return [
    f.steps === 0
      ? 'die Zeichnung (noch ohne Schritt)'
      : `die Zeichnung mit ${counted(f.steps, 'Schritt', 'Schritten')}`,
    ...(placements ? [placements] : []),
    ...(f.agentAtWork ? ['die Arbeit des Agenten, der gerade Prozesse zuordnet'] : []),
    'die Fragen zur Kette unter „Offene Fragen“ und der Filter „Schritt“ im Prozessnetz',
  ];
}

export type DeletionOutcome =
  | { kind: 'deleted' }
  /** Deleted by someone else, or in another window, before. */
  | { kind: 'gone' }
  /** No longer what the question named: nothing deleted. */
  | { kind: 'changed'; facts: DeletionFacts };

/** The deletion was sent, no answer came, and the server cannot be asked what became of it. */
export class DeletionUnclearError extends Error {
  constructor(cause: unknown) {
    super(
      'Der Server hat auf das Löschen nicht geantwortet und ist nicht erreichbar. Versuch es noch einmal: analyzr sieht zuerst nach, ob es die Kette noch gibt.',
      { cause },
    );
    this.name = 'DeletionUnclearError';
  }
}

/**
 * Deletes the chain if it still is what the user confirmed (`seen`).
 *
 * @throws a refusal or a failure after which the chain is still there;
 *   {@link DeletionUnclearError} when that is not known
 */
export async function deleteSeenChain(
  project: string,
  seen: DeletionFacts,
): Promise<DeletionOutcome> {
  const now = await readValueChain(project);
  if (now === null) return { kind: 'gone' };
  const facts = deletionFacts(now);
  if (!sameFacts(facts, seen)) return { kind: 'changed', facts };
  try {
    await unwrap(deleteValueChain({ client: api, path: { project, key: VALUE_CHAIN_KEY } }));
    return { kind: 'deleted' };
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return { kind: 'gone' };
    if (error instanceof ApiError && error.status < 500) throw error;
    // No answer, or a gateway's: the deletion may have arrived all the same.
    let after: ValueChainDetail | null;
    try {
      after = await readValueChain(project);
    } catch {
      throw new DeletionUnclearError(error);
    }
    if (after === null) return { kind: 'deleted' };
    throw error;
  }
}

/**
 * Takes the deleted chain out of the session: no answer still on its way
 * brings it back, no page shows it from the cache, and everything of the
 * project is read again.
 */
export async function forgetChain(queryClient: QueryClient, project: string): Promise<void> {
  await queryClient.cancelQueries({ queryKey: keys.project(project) });
  const detail = JSON.stringify(keys.valueChain(project));
  queryClient.removeQueries({
    queryKey: keys.chain(project),
    predicate: (q) => JSON.stringify(q.queryKey) !== detail,
  });
  // Counts with the chain's part in them, which a page would show until they are read again.
  for (const queryKey of [keys.questions(project), keys.projectSummary(project)])
    queryClient.removeQueries({ queryKey, type: 'inactive' });
  queryClient.setQueryData(keys.valueChain(project), null);
  void queryClient.invalidateQueries({ queryKey: keys.project(project) });
}
