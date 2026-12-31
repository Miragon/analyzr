import type { DecisionBody, DecisionResult, Fact, Relation, Verdict } from '@analyzr/client';
import {
  BookmarkIcon,
  CheckIcon,
  PenLineIcon,
  RefreshCwIcon,
  TriangleAlertIcon,
  XIcon,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Kbd } from '@/components/ui/kbd';
import { errorMessage } from '@/lib/api';
import type { RefResolver } from '@/lib/refs';
import { conflictOf, pairText, type Conflict } from '@/lib/review';
import { useDecide } from '@/lib/review-actions';
import { toast } from '@/lib/toast';
import { useShortcuts } from '@/lib/use-shortcuts';

import { CorrectDialog, type Correction } from './correct-dialog';
import { HoldForm, RejectForm } from './decision-forms';

type Form = 'reject' | 'hold' | 'correct' | null;

/** What a decision did, for the caller (e.g. to move on to the next proposal). */
export type DecisionOutcome = Verdict | 'correct';

export interface DecisionPanelProps {
  project: string;
  relation: Relation;
  resolve: RefResolver;
  /** Head facts of the project, for the correction candidates. */
  facts: readonly Fact[];
  /**
   * Single-key shortcuts A, R, H, C, shown on the buttons (off while another
   * view owns the keyboard, or where many items share the page).
   */
  shortcuts?: boolean;
  onDecided?: (outcome: DecisionOutcome, result: DecisionResult) => void;
  /** Reloads the relation after a conflict. */
  onReload?: () => void;
  /**
   * A held relation's answer in the decision grid instead of „Vormerken“ (UX5,
   * UX-SIMPLIFICATION.md §3.7 item 3): the note dialog of „Offene Fragen“.
   */
  holdAnswer?: ReactNode;
  /** A form opened (reject, hold, correct): the phone's sheet expands to show it (UX5). */
  onFormOpen?: () => void;
}

const TOAST_TITLES: Record<DecisionOutcome, string> = {
  accept: 'Angenommen',
  reject: 'Abgelehnt',
  hold: 'Vorgemerkt',
  correct: 'Korrigiert',
};

/**
 * What a correction accepted: the relation the pair had already (its type
 * stays; it may have been accepted before), else a manual one. That one is not
 * always new either, an earlier correction may have added it, and the answer
 * does not tell: so what holds now, not what was created.
 */
function correctedText(pair: Relation, name: (ref: string) => string): string {
  return `Es gilt die ${pair.type === 'manual' ? 'manuelle' : 'vorhandene'} Relation ${pairText(pair, name)}.`;
}

function labelText(resolve: RefResolver) {
  return (ref: string) => {
    const l = resolve(ref);
    return l.label ?? l.elementId;
  };
}

/**
 * The reviewer's actions on one relation (CONCEPT §3): accept, reject with a
 * reason, hold with a note (question and label optional), or correct by
 * picking another endpoint. Every decision carries the relation version the
 * reviewer saw; a 409 says what happened instead of overwriting the newer
 * state, which is reloaded at once, so the reviewer checks it and decides
 * again. Another relation starts with a clean panel.
 */
export function DecisionPanel(props: DecisionPanelProps) {
  return <Panel key={props.relation.id} {...props} />;
}

function Panel({
  project,
  relation,
  resolve,
  facts,
  shortcuts = true,
  onDecided,
  onReload,
  holdAnswer,
  onFormOpen,
}: DecisionPanelProps) {
  const [form, setFormState] = useState<Form>(null);
  const setForm = (next: Form) => {
    setFormState(next);
    if (next !== null) onFormOpen?.();
  };
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const decide = useDecide(project);

  const obsolete = relation.status === 'obsolete';
  const busy = decide.isPending;

  function run(outcome: DecisionOutcome, body: DecisionBody) {
    if (busy) return;
    setConflict(null);
    // `mutateAsync`, not `mutate`'s callbacks: those are dropped when the panel unmounts
    // first (a decided item may leave its list with the refetch).
    decide.mutateAsync({ relationId: relation.id, body }).then(
      (result) => {
        setForm(null);
        const pair = result.corrected ?? result.relation;
        toast({
          tone: 'success',
          title: TOAST_TITLES[outcome],
          description:
            outcome === 'correct'
              ? correctedText(pair, labelText(resolve))
              : pairText(pair, labelText(resolve)),
        });
        onDecided?.(outcome, result);
      },
      (error: unknown) => {
        const c = conflictOf(error, relation.version);
        if (c) {
          setConflict(c);
          setForm(null);
        } else {
          toast({
            tone: 'danger',
            title: 'Entscheidung nicht gespeichert',
            description: errorMessage(error),
            error,
          });
        }
      },
    );
  }

  const version = relation.version;
  const accept = () => run('accept', { verdict: 'accept', version });
  // An accepted relation whose endpoint changed is an open item: accepting it
  // again anchors the decision on the current endpoints. A missing endpoint
  // cannot be anchored; reject or correct it.
  const reconfirm = relation.status === 'accepted' && relation.endpointState === 'changed';
  const can = {
    accept: !obsolete && (relation.status !== 'accepted' || reconfirm),
    reject: !obsolete && relation.status !== 'rejected',
    hold: !obsolete,
    correct: !obsolete,
  };

  useShortcuts(
    {
      a: () => can.accept && accept(),
      r: () => can.reject && setForm('reject'),
      h: () => can.hold && setForm('hold'),
      c: () => can.correct && setForm('correct'),
    },
    shortcuts && form === null && conflict === null,
  );

  return (
    <section aria-label="Entscheidung" className="flex flex-col gap-3" data-testid="decision-panel">
      {conflict ? (
        <Alert data-testid="decision-conflict" className="border-warning bg-warning-soft">
          <TriangleAlertIcon className="text-warning" />
          <AlertTitle>{conflict.title}</AlertTitle>
          <AlertDescription className="text-foreground">
            <p>{conflict.description}</p>
            <Button
              size="sm"
              variant="outline"
              className="mt-2"
              onClick={() => {
                setConflict(null);
                onReload?.();
              }}
            >
              <RefreshCwIcon data-icon="inline-start" />
              Neuen Stand prüfen
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {!obsolete &&
      form === null &&
      relation.status === 'accepted' &&
      relation.endpointState !== 'ok' ? (
        <p className="text-sm text-muted-foreground" data-testid="reconfirm-hint">
          {reconfirm
            ? 'Angenommen, aber ein Endpunkt hat sich seitdem geändert. Prüfe die Endpunkte und nimm erneut an, oder lehne ab.'
            : 'Angenommen, aber ein Endpunkt fehlt im aktuellen Modell. Lehne ab oder korrigiere die Relation.'}
        </p>
      ) : null}

      {obsolete ? (
        <p className="text-sm text-muted-foreground">
          Veraltet: Kein Vorschlag steht mehr dahinter, es gibt nichts zu entscheiden.
        </p>
      ) : form === 'reject' ? (
        <RejectForm
          pending={busy}
          onCancel={() => setForm(null)}
          onSubmit={(reason) => run('reject', { verdict: 'reject', reason, version })}
        />
      ) : form === 'hold' ? (
        <HoldForm
          pending={busy}
          onCancel={() => setForm(null)}
          onSubmit={(hold) => run('hold', { verdict: 'hold', ...hold, version })}
        />
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <Button onClick={accept} disabled={!can.accept || busy} className="justify-between">
            <span className="inline-flex items-center gap-1.5">
              <CheckIcon />
              {reconfirm ? 'Erneut annehmen' : 'Annehmen'}
            </span>
            {shortcuts ? (
              <Kbd className="border-transparent bg-white/20 text-current">A</Kbd>
            ) : null}
          </Button>
          <Button
            variant="outline"
            onClick={() => setForm('reject')}
            disabled={!can.reject || busy}
            className="justify-between"
          >
            <span className="inline-flex items-center gap-1.5">
              <XIcon />
              Ablehnen
            </span>
            {shortcuts ? <Kbd>R</Kbd> : null}
          </Button>
          {relation.status === 'held' && holdAnswer ? (
            holdAnswer
          ) : (
            <Button
              variant="outline"
              onClick={() => setForm('hold')}
              disabled={!can.hold || busy}
              className="justify-between"
            >
              <span className="inline-flex items-center gap-1.5">
                <BookmarkIcon />
                Vormerken
              </span>
              {shortcuts ? <Kbd>H</Kbd> : null}
            </Button>
          )}
          <Button
            variant="outline"
            onClick={() => setForm('correct')}
            disabled={!can.correct || busy}
            className="justify-between"
          >
            <span className="inline-flex items-center gap-1.5">
              <PenLineIcon />
              Korrigieren
            </span>
            {shortcuts ? <Kbd>C</Kbd> : null}
          </Button>
        </div>
      )}

      <CorrectDialog
        open={form === 'correct'}
        onOpenChange={(open) => setForm(open ? 'correct' : null)}
        relation={relation}
        facts={facts}
        resolve={resolve}
        pending={busy}
        onSubmit={(c: Correction) =>
          run('correct', { verdict: 'correct', from: c.from, to: c.to, note: c.note, version })
        }
      />
    </section>
  );
}
