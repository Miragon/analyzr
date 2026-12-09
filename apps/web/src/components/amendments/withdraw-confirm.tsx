import type { WithdrawAmendmentsResult } from '@analyzr/client';
import { useQuery } from '@tanstack/react-query';
import { TriangleAlertIcon, Undo2Icon } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';

import { ErrorText } from '@/components/error-text';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import {
  CLAIMED_WARNING,
  conflictHeadRev,
  postWithdrawal,
  useWithdraw,
  withdrawAllIntro,
  withdrawEffectSentence,
  withdrawnAllToast,
  type WithdrawTarget,
} from '@/lib/amendments';
import { errorOffersWithdrawAll, withdrawalRemedy } from '@/lib/api';
import { useProjectPermissions } from '@/lib/permissions';
import { WITHDRAW_ALL_LABEL } from '@/lib/problem-texts';
import { modelsQuery } from '@/lib/queries';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';

/**
 * The confirmation before a withdrawal (M6 §4.8 c): a withdrawal writes a new
 * head like a save, so it says the same before it runs, from the
 * withdrawal's dry run: the new revision without the amendment, the pairs
 * the agents judge again and the warning when an agent holds the model's
 * relations task. The confirmation sends `If-Match` with the head the dry
 * run read, so an amendment recorded meanwhile is never withdrawn unseen; a
 * 412 offers to check again. Escape or „Abbrechen“ closes it. Where the
 * server refuses one amendment's withdrawal because the model's other
 * amendments no longer apply to its file, or their reading of it is
 * refused (`withdrawalOffersWithdrawAll`), {@link WithdrawAllOffer} stands
 * next to the refusal.
 */
export function WithdrawConfirm({
  project,
  target,
  model,
  intro,
  confirmLabel,
  onDone,
  onCancel,
  onAllWithdrawn,
}: {
  project: string;
  target: WithdrawTarget;
  /** The amendment's model, for „Alle Ergänzungen dieses Modells zurücknehmen“ at a refusal. */
  model?: { id: string; key: string };
  /** What the withdrawal does, in German, before the effect sentence. */
  intro?: string;
  /** The confirming button's label („Zurücknehmen“, „Wert aus dem Quellsystem übernehmen“). */
  confirmLabel: string;
  onDone: (result: WithdrawAmendmentsResult) => void;
  onCancel: () => void;
  /** Every amendment of the model was withdrawn from the refusal's offer (else `onCancel`). */
  onAllWithdrawn?: () => void;
}) {
  const effectId = useId();
  const claimedId = useId();
  const targetKey = 'amendment' in target ? target.amendment : target.modelId;
  const dry = useQuery({
    // Not under the project's key: the withdrawal refreshes the project, not its own check.
    queryKey: ['withdraw-dry-run', project, targetKey] as const,
    queryFn: () => postWithdrawal(project, target, { dryRun: true }),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const withdraw = useWithdraw(project);
  const [stale, setStale] = useState<number | null | undefined>(undefined);
  const busy = withdraw.isPending;
  const panel = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  // The panel takes the focus at once (Escape works while the dry run loads), the
  // confirming button once the effect is known.
  useEffect(() => {
    panel.current?.focus();
  }, []);
  const ready = dry.data !== undefined;
  useEffect(() => {
    if (ready) button.current?.focus();
  }, [ready]);

  async function confirm() {
    if (!dry.data) return;
    const rev = dry.data.model?.headRev;
    try {
      const result = await withdraw.mutateAsync({
        target,
        ...(rev === undefined ? {} : { rev }),
      });
      onDone(result);
    } catch (error) {
      const head = conflictHeadRev(error);
      if (head !== undefined) {
        setStale(head);
        void dry.refetch();
      } else {
        setStale(undefined);
      }
    }
  }

  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape' && !busy) {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    }
  }

  const live = dry.data?.amendments.filter((a) => a.withdrawal === null).length ?? 0;
  const claimed = dry.data?.cost?.taskClaimed === true;
  // One amendment's withdrawal reads the file for the others and applies them again; all of
  // them at once reads nothing.
  const refusal = (error: unknown) =>
    model && 'amendment' in target && errorOffersWithdrawAll(error, { withdrawal: true }) ? (
      <>
        <ErrorText error={error} more={withdrawalRemedy(error)} />
        <WithdrawAllOffer
          project={project}
          modelId={model.id}
          modelKey={model.key}
          onDone={onAllWithdrawn ?? onCancel}
        />
      </>
    ) : (
      <ErrorText error={error} />
    );
  return (
    <div
      ref={panel}
      tabIndex={-1}
      className="flex flex-col gap-3 outline-none"
      onKeyDown={keyDown}
      data-testid="withdraw-confirm"
    >
      {dry.isPending ? (
        <Skeleton className="h-10" />
      ) : dry.isError ? (
        <Alert variant="destructive">
          <AlertTitle>Nicht geprüft</AlertTitle>
          <AlertDescription>{refusal(dry.error)}</AlertDescription>
        </Alert>
      ) : (
        <>
          <p className="text-sm" id={effectId} data-testid="withdraw-effect">
            {intro ? `${intro} ` : ''}
            {dry.data.result === 'unchanged'
              ? 'Die Ergänzung gilt schon nicht mehr; es ändert sich nichts.'
              : withdrawEffectSentence(dry.data, live)}
          </p>
          {claimed ? (
            <Alert variant="destructive" id={claimedId} data-testid="withdraw-claimed">
              <TriangleAlertIcon />
              <AlertTitle>{CLAIMED_WARNING}</AlertTitle>
              <AlertDescription>
                Die neue Revision bricht seine Analyse ab; sie wird danach neu eingeplant.
              </AlertDescription>
            </Alert>
          ) : null}
        </>
      )}
      {stale !== undefined ? (
        <Alert variant="destructive" data-testid="withdraw-stale">
          <AlertTitle>Das Modell hat sich inzwischen geändert</AlertTitle>
          <AlertDescription>
            {stale !== null ? `Es ist jetzt r${stale}. ` : ''}
            Prüf die Wirkung oben noch einmal; nichts zurückgenommen.
          </AlertDescription>
        </Alert>
      ) : withdraw.isError ? (
        <Alert variant="destructive">
          <AlertTitle>Nicht zurückgenommen</AlertTitle>
          <AlertDescription>{refusal(withdraw.error)}</AlertDescription>
        </Alert>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2">
        {/* `button`, not `submit`: the confirmation can sit in the amend form (a refusal's offer). */}
        <Button type="button" variant="outline" size="sm" onClick={onCancel} disabled={busy}>
          Abbrechen
        </Button>
        <Button
          type="button"
          variant={claimed ? 'destructive' : 'default'}
          size="sm"
          onClick={() => void confirm()}
          disabled={busy || !dry.data || dry.data.result === 'unchanged' || dry.isFetching}
          ref={button}
          aria-describedby={claimed ? `${effectId} ${claimedId}` : effectId}
          data-testid="withdraw-confirm-button"
        >
          {busy ? <Spinner data-icon="inline-start" /> : <Undo2Icon data-icon="inline-start" />}
          {confirmLabel}
        </Button>
      </div>
    </div>
  );
}

/**
 * „Alle Ergänzungen von „…“ sind zurückgenommen.“, with what to do next
 * (`after`): it takes the focus as it appears, since the button that had it
 * is gone, so a screen reader reads it and the keyboard goes on from there.
 */
export function WithdrawnAllStatus({
  modelKey,
  after,
  className,
}: {
  modelKey: string;
  after?: string | undefined;
  className?: string | undefined;
}) {
  const status = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    status.current?.focus();
  }, []);
  return (
    <p
      ref={status}
      role="status"
      tabIndex={-1}
      className={cn('text-sm text-foreground outline-none', className)}
      data-testid="withdraw-all-done"
    >
      Alle Ergänzungen von „{modelKey}“ sind zurückgenommen.{after ? ` ${after}` : ''}
    </p>
  );
}

/**
 * „Alle Ergänzungen dieses Modells zurücknehmen“ right next to a refusal it
 * ends (owner decision „Knopf beim Fehler“, `offersWithdrawAll`: the server
 * could not apply the model's amendments to its file at an amendment, a
 * withdrawal or an import, or read it for the amendments a withdrawal
 * leaves): the button opens {@link WithdrawConfirm} for every amendment of
 * the model, with the dry run's effect and `If-Match` like the open
 * question's action. Humans only, with `review` and `write` (the route's
 * rules): nothing for a viewer, on the read-only demo or while the role
 * loads, nor where the model cannot be identified (an import's file names
 * its key, which the project's models resolve). Once done it says so in
 * its place, with what to do next (`after`), and takes the focus
 * ({@link WithdrawnAllStatus}); with `onDone` the caller does both, where
 * it stays (the refusal that offered it goes once the caller checks
 * again).
 */
export function WithdrawAllOffer({
  project,
  modelId,
  modelKey,
  after,
  onDone,
}: {
  project: string;
  /** The model; without it, the model of `modelKey` among the project's models. */
  modelId?: string | undefined;
  modelKey: string;
  /** What to do once withdrawn, after the sentence that says so („Importier die Datei jetzt erneut.“). */
  after?: string;
  /** Every amendment was withdrawn: the caller says so and moves the focus. */
  onDone?: () => void;
}) {
  const can = useProjectPermissions(project);
  const models = useQuery({ ...modelsQuery(project), enabled: modelId === undefined });
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(false);
  const panelId = useId();
  const button = useRef<HTMLButtonElement>(null);
  const id = modelId ?? models.data?.find((m) => m.key === modelKey)?.id;
  // Before the role and the models, which the withdrawal's refresh loads again.
  if (done)
    return onDone ? null : (
      <WithdrawnAllStatus modelKey={modelKey} after={after} className="mt-2" />
    );
  if (!can.canReview || !can.canWrite || id === undefined) return null;
  return (
    <div className="mt-2 flex flex-col gap-2" data-testid="withdraw-all-offer">
      <div>
        <Button
          ref={button}
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          // only while the panel is there to point at
          aria-controls={open ? panelId : undefined}
          data-testid="withdraw-all-offer-button"
        >
          <Undo2Icon data-icon="inline-start" />
          {WITHDRAW_ALL_LABEL} …
        </Button>
      </div>
      {open ? (
        <div id={panelId} className="rounded-lg border bg-card p-2.5 text-foreground">
          <WithdrawConfirm
            project={project}
            target={{ modelId: id }}
            intro={withdrawAllIntro(modelKey)}
            confirmLabel={WITHDRAW_ALL_LABEL}
            onCancel={() => {
              setOpen(false);
              requestAnimationFrame(() => button.current?.focus());
            }}
            onDone={(result) => {
              toast(withdrawnAllToast(result, modelKey));
              setOpen(false);
              setDone(true);
              onDone?.();
            }}
          />
        </div>
      ) : null}
    </div>
  );
}
