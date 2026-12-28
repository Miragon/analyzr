import type { ValueChainDetail } from '@analyzr/client';
import { useQueryClient } from '@tanstack/react-query';
import { DownloadIcon, Trash2Icon, TriangleAlertIcon } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

import { ErrorText } from '@/components/error-text';
import { PlainText } from '@/components/review/plain-text';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Spinner } from '@/components/ui/spinner';
import { errorMessage } from '@/lib/api';
import { downloadText } from '@/lib/download';
import { keys, valueChainContentQuery } from '@/lib/queries';
import { toast } from '@/lib/toast';
import { documentFileName } from '@/lib/value-chain';
import {
  DeletionUnclearError,
  deleteSeenChain,
  deletionConsent,
  deletionFacts,
  deletionLosses,
  deletionUndo,
  forgetChain,
  isEmptyChain,
  lookAtChain,
  sameFacts,
  type DeletionFacts,
} from '@/lib/value-chain-delete';

/** What stands above the buttons after an attempt, or once the chain changed under the question. */
type Notice = { kind: 'changed' } | { kind: 'failed'; error: unknown };

const failedTitle = (error: unknown): string =>
  error instanceof DeletionUnclearError
    ? error.chainThere
      ? 'Wertschöpfungskette noch nicht gelöscht'
      : 'Unklar, ob die Wertschöpfungskette gelöscht ist'
    : 'Wertschöpfungskette nicht gelöscht';

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <p className="font-medium text-foreground">{title}</p>
      {children}
    </div>
  );
}

function DeleteBody({
  project,
  detail,
  onClose,
  onDeleted,
  onBusy,
}: {
  project: string;
  detail: ValueChainDetail;
  onClose: () => void;
  onDeleted: () => void;
  onBusy: (busy: boolean) => void;
}) {
  const id = useId();
  const queryClient = useQueryClient();
  /** What the question names: not the page's live data, so nothing changes under a ticked box. */
  const [facts, setFacts] = useState(() => deletionFacts(detail));
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [download, setDownload] = useState<
    { file: string; rev: number } | { error: unknown } | null
  >(null);
  const noticeBox = useRef<HTMLDivElement>(null);
  const mounted = useRef(true);
  /** For the read that starts with the dialog and ends after later renders: the box now. */
  const ticked = useRef(sure);
  useEffect(() => {
    ticked.current = sure;
  });
  /** Confirmed at least once: from then on only the confirmation's own reads count. */
  const asked = useRef(false);
  /** A deletion of ours was sent whose end is not known: a chain gone after it is our doing. */
  const sent = useRef(false);
  // The button that had the focus is disabled by now: the keyboard goes on from what happened.
  useEffect(() => {
    if (notice) noticeBox.current?.focus();
  }, [notice]);

  const show = (next: DeletionFacts, told: boolean) => {
    setFacts(next);
    setSure(false);
    if (told) setNotice({ kind: 'changed' });
  };

  const working = (now: boolean) => {
    setBusy(now);
    onBusy(now);
  };

  const done = async (gone: boolean) => {
    working(true);
    await forgetChain(queryClient, project);
    toast(
      gone
        ? {
            tone: 'info',
            title: 'Die Wertschöpfungskette gab es schon nicht mehr',
            description: 'Jemand hat sie vorher gelöscht, vielleicht du in einem anderen Fenster.',
          }
        : {
            tone: 'success',
            title: 'Wertschöpfungskette gelöscht',
            description:
              'Eine neue legst du unter „Einstellungen › Wertschöpfungskette anlegen“ an.',
          },
    );
    if (mounted.current) onDeleted();
  };

  // The page's numbers may be older than the chain: look once as the question opens. An answer
  // later than the confirmation is dropped: that one read the chain after it.
  useEffect(() => {
    mounted.current = true;
    const look = async () => {
      const now = await lookAtChain(project);
      if (!mounted.current || asked.current) return;
      if (now === null) {
        await done(true);
        return;
      }
      const fresh = deletionFacts(now);
      if (!sameFacts(fresh, facts)) show(fresh, ticked.current);
    };
    // Failed: the deletion reads the chain again, and says why it cannot.
    look().catch(() => undefined);
    return () => {
      mounted.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per question
  }, []);

  async function confirm() {
    if (busy) return;
    asked.current = true;
    working(true);
    setNotice(null);
    try {
      const outcome = await deleteSeenChain(project, facts);
      if (outcome.kind !== 'changed') {
        await done(outcome.kind === 'gone' && !sent.current);
        return;
      }
      show(outcome.facts, true);
    } catch (error) {
      if (error instanceof DeletionUnclearError) sent.current = true;
      if (mounted.current) setNotice({ kind: 'failed', error });
      else
        toast({
          tone: 'danger',
          title: failedTitle(error),
          description: errorMessage(error),
          error,
        });
    }
    // The page behind catches up: with the new chain, or with a role that no longer allows this.
    void queryClient.invalidateQueries({ queryKey: keys.project(project) });
    working(false);
  }

  async function save() {
    try {
      const { text, rev } = await queryClient.fetchQuery({
        ...valueChainContentQuery(project),
        staleTime: 0,
        networkMode: 'always',
      });
      const file = documentFileName(project, rev, false);
      downloadText(file, text, 'application/json');
      setDownload({ file, rev });
    } catch (error) {
      setDownload({ error });
    }
  }

  const empty = isEmptyChain(facts);
  return (
    <>
      <AlertDialogHeader className="place-items-start text-left">
        <AlertDialogTitle>Wertschöpfungskette löschen?</AlertDialogTitle>
        <AlertDialogDescription asChild>
          <div className="flex min-w-0 flex-col gap-3" data-testid="delete-chain-facts">
            <p>
              „<PlainText as="span" className="break-words" text={facts.name} />“ (Revision&nbsp;
              {facts.rev}) verschwindet für alle, die das Projekt sehen.
              {empty ? ' Sie ist leer: Außer ihr selbst geht nichts verloren.' : null}
            </p>
            {empty ? null : (
              <Part title="Verloren gehen">
                <ul className="list-disc pl-5">
                  {deletionLosses(facts).map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </Part>
            )}
            <Part title="Es bleiben">
              <p>
                alle Modelle, Relationen und Annahmeregeln, das Prozessnetz und die übrigen offenen
                Fragen.
              </p>
            </Part>
            {empty ? null : (
              <Part title="Rückgängig machen kannst du es nicht">
                <p>{deletionUndo(facts)}</p>
              </Part>
            )}
          </div>
        </AlertDialogDescription>
      </AlertDialogHeader>
      {facts.blank ? null : (
        <div className="flex flex-col items-start gap-1.5">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void save()}
            disabled={busy}
            data-testid="delete-chain-download"
          >
            <DownloadIcon data-icon="inline-start" />
            Datei (.vc.json) herunterladen
          </Button>
          <div role="status" className="min-w-0 text-xs text-muted-foreground">
            {download === null ? null : 'file' in download ? (
              <>
                <p className="break-all">Heruntergeladen: {download.file}</p>
                {download.rev < facts.rev ? (
                  <p className="font-medium text-foreground">
                    Darin steht der alte Stand (Revision&nbsp;{download.rev}). Lade die Datei noch
                    einmal herunter, wenn du den neuen behalten willst.
                  </p>
                ) : null}
              </>
            ) : (
              <>
                <p className="font-medium text-destructive">Nicht heruntergeladen</p>
                <ErrorText error={download.error} />
              </>
            )}
          </div>
        </div>
      )}
      {notice ? (
        <Alert
          ref={noticeBox}
          tabIndex={-1}
          variant={notice.kind === 'failed' ? 'destructive' : 'default'}
          className="outline-none"
          data-testid="delete-chain-notice"
          data-kind={notice.kind}
        >
          <TriangleAlertIcon />
          {notice.kind === 'changed' ? (
            <>
              <AlertTitle>Die Kette hat sich gerade geändert</AlertTitle>
              <AlertDescription>
                Gelöscht ist nichts. Oben steht der neue Stand; prüf ihn und bestätige noch einmal.
              </AlertDescription>
            </>
          ) : (
            <>
              <AlertTitle>{failedTitle(notice.error)}</AlertTitle>
              <AlertDescription>
                <ErrorText error={notice.error} />
              </AlertDescription>
            </>
          )}
        </Alert>
      ) : null}
      {empty ? null : (
        <div className="flex items-start gap-2.5 text-sm">
          <Checkbox
            id={`${id}-sure`}
            className="mt-0.5"
            checked={sure}
            disabled={busy}
            onCheckedChange={(on) => setSure(on === true)}
            data-testid="delete-chain-sure"
          />
          <label htmlFor={`${id}-sure`}>{deletionConsent(facts)}</label>
        </div>
      )}
      <AlertDialogFooter>
        <AlertDialogCancel onClick={onClose} disabled={busy}>
          Abbrechen
        </AlertDialogCancel>
        <Button
          variant="destructive"
          onClick={() => void confirm()}
          disabled={busy || (!empty && !sure)}
          data-testid="delete-chain-confirm"
        >
          {busy ? <Spinner data-icon="inline-start" /> : <Trash2Icon data-icon="inline-start" />}
          Endgültig löschen
        </Button>
      </AlertDialogFooter>
    </>
  );
}

/**
 * The question back before „Wertschöpfungskette löschen“ (owner decision 57
 * (4)): what goes and what stays, with the chain's numbers, that there is no
 * way back but the drawing's file, offered here, and a box to tick, but for
 * an empty chain. It opens on „Abbrechen“. The numbers are read again as it
 * opens and right before the deletion: a chain that changed meanwhile is
 * shown anew, nothing deleted; one already gone counts as deleted. While the
 * deletion runs the dialog stays.
 */
export function DeleteChainDialog({
  project,
  detail,
  onClose,
  onDeleted,
  returnFocus,
}: {
  project: string;
  /** The chain as the page shows it when the question opens; `null`: closed. */
  detail: ValueChainDetail | null;
  onClose: () => void;
  /** The chain is gone, also from the cache: leave its page. */
  onDeleted: () => void;
  /** The menu that opened the question closed as it did: the focus goes to its button. */
  returnFocus: () => HTMLElement | null;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <AlertDialog open={detail !== null} onOpenChange={(open) => !open && !busy && onClose()}>
      <AlertDialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto data-[size=default]:sm:max-w-lg"
        data-testid="delete-chain-dialog"
        onCloseAutoFocus={(event) => {
          const target = returnFocus();
          if (!target) return;
          event.preventDefault();
          target.focus();
        }}
      >
        {detail ? (
          <DeleteBody
            project={project}
            detail={detail}
            onClose={onClose}
            onDeleted={onDeleted}
            onBusy={setBusy}
          />
        ) : null}
      </AlertDialogContent>
    </AlertDialog>
  );
}
