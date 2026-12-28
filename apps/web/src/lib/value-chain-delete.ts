import { deleteValueChain, getProject, type ValueChainDetail } from '@analyzr/client';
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
  /** Decided by a human or a rule, open ones to confirm again too: a chain made anew has them. */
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

/**
 * Nothing drawn, not in an earlier revision either, and nothing placed, as in a chain saved by
 * mistake: nothing to lose but itself.
 */
export const isEmptyChain = (f: DeletionFacts): boolean =>
  f.blank && f.rev === 1 && !f.agentAtWork && placementTotal(f) === 0;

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
 * What can be kept, and what a chain made anew brings back: it has the same key, so the old
 * decisions are there again, but on removed generations, `@outside`'s too, even if the same
 * drawing is imported (M4 §2). The accepted ones are open work then, to reject or to correct.
 */
export function deletionUndo(f: DeletionFacts): string {
  const kept = f.blank
    ? `Eine Datei zum Aufheben gibt es nicht: Die Zeichnung ist leer${f.rev > 1 ? ', und frühere Revisionen kannst du hier nicht herunterladen' : ''}.`
    : 'Nur die Zeichnung kannst du behalten: Lade sie als Datei herunter, dann kannst du sie später wieder importieren. Die Platzierungen stehen nicht darin: Die Prozesse werden dann neu zugeordnet.';
  if (f.decided === 0) return kept;
  const accepted =
    f.accepted === 0
      ? ''
      : f.accepted === 1
        ? ': Die eine angenommene Platzierung ist wieder offen, und du kannst sie nur ablehnen oder korrigieren'
        : `: Die ${counted(f.accepted, '', 'angenommenen Platzierungen')} sind wieder offen, und du kannst sie nur ablehnen oder korrigieren`;
  return `${kept} Was schon entschieden ist, steht auch in einer neuen Kette, gilt dort aber nicht mehr${accepted}.`;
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
  const drawing =
    f.steps === 0
      ? 'die Zeichnung (ohne Schritt)'
      : `die Zeichnung mit ${counted(f.steps, 'Schritt', 'Schritten')}`;
  return [
    f.rev > 1 ? `${drawing}, auch in ihren früheren Revisionen` : drawing,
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

/**
 * The deletion was sent and may still take effect: no answer came, or a gateway's. `chainThere`:
 * the chain was still there right after it; otherwise nobody could be asked.
 */
export class DeletionUnclearError extends Error {
  readonly chainThere: boolean;
  constructor(chainThere: boolean, cause: unknown) {
    super(
      chainThere
        ? 'Der Server hat auf das Löschen nicht geantwortet, und noch gibt es die Kette. Vielleicht löscht er sie gleich noch. Versuch es sonst noch einmal: analyzr sieht zuerst nach, ob es sie noch gibt.'
        : 'Der Server hat auf das Löschen nicht geantwortet, und analyzr kann gerade nicht nachsehen. Versuch es noch einmal: analyzr sieht zuerst nach, ob es die Kette noch gibt.',
      { cause },
    );
    this.name = 'DeletionUnclearError';
    this.chainThere = chainThere;
  }
}

/** analyzr itself said no (its 503 `server-busy` too), so nothing is still on its way. */
const isRefusal = (error: unknown): boolean =>
  error instanceof ApiError &&
  (![502, 503, 504].includes(error.status) || error.problem.code === 'server-busy');

/**
 * The chain as it is now; `null` once it is gone.
 *
 * @throws also when the project is not there (any more) for this user: its 404 is no chain's end
 */
export async function lookAtChain(project: string): Promise<ValueChainDetail | null> {
  const detail = await readValueChain(project);
  if (detail !== null) return detail;
  try {
    await unwrap(getProject({ client: api, path: { project } }));
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 404)) throw error;
    throw new Error(
      'Das Projekt ist für dich nicht mehr erreichbar. Vielleicht wurde dir der Zugriff genommen.',
      { cause: error },
    );
  }
  return null;
}

/**
 * Deletes the chain if it still is what the user confirmed (`seen`).
 *
 * @throws a refusal or a failure after which the chain is still there;
 *   {@link DeletionUnclearError} when that is not certain
 */
export async function deleteSeenChain(
  project: string,
  seen: DeletionFacts,
): Promise<DeletionOutcome> {
  const now = await lookAtChain(project);
  if (now === null) return { kind: 'gone' };
  const facts = deletionFacts(now);
  if (!sameFacts(facts, seen)) return { kind: 'changed', facts };
  try {
    await unwrap(deleteValueChain({ client: api, path: { project, key: VALUE_CHAIN_KEY } }));
    return { kind: 'deleted' };
  } catch (error) {
    const status = error instanceof ApiError ? error.status : null;
    if (status !== null && status < 500 && status !== 404) throw error;
    // Gone already, or no answer, or a gateway's: the deletion may have arrived all the same.
    let after: ValueChainDetail | null;
    try {
      after = await lookAtChain(project);
    } catch (blind) {
      if (status === 404) throw blind;
      throw new DeletionUnclearError(false, error);
    }
    if (after === null) return { kind: status === 404 ? 'gone' : 'deleted' };
    throw isRefusal(error) ? error : new DeletionUnclearError(true, error);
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
