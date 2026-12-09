import type { Finding } from '@analyzr/client';
import { CircleCheckIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import { Endpoint } from '@/components/relation-table';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import { groupFindings } from '@/lib/findings';
import { FINDING_KINDS } from '@/lib/labels';
import type { RefResolver } from '@/lib/refs';

/**
 * The refs a finding shows; a `name-fan-out` finding names every end of a
 * name with too many pairs, a `claim-bound` every endpoint of a model with
 * pairs a claim leaves out (owner decision 36), thousands in a hostile
 * model, so the rest is a count (owner decision 35): of all its refs,
 * `refCount` when the answer lists only the first 100 (`MAX_FINDING_REFS`),
 * else as many as it lists.
 */
const FINDING_REFS_SHOWN = 12;

/** How many refs a finding has: its `refCount` when the answer cut its refs. */
const refTotal = (f: Finding): number => f.refCount ?? f.refs.length;

/**
 * The findings of one kind, each with a React key that stays unique. Two findings can list the
 * same refs: an answer cuts each to its first 100, so the calls of one target by process id and
 * by file name list the same 100 processes before their callers. The key takes the count and the
 * detail too, and the order of findings alike in all of these.
 */
function keyed(items: readonly Finding[]): [string, Finding][] {
  const seen = new Map<string, number>();
  return items.map((f) => {
    const key = JSON.stringify([f.refs, f.refCount ?? null, f.detail]);
    const before = seen.get(key) ?? 0;
    seen.set(key, before + 1);
    return [before === 0 ? key : `${key}#${before}`, f];
  });
}

/** Deterministic findings of the project head, grouped by kind. */
export function FindingsView({
  findings,
  resolve,
  renderRefAction,
}: {
  findings: readonly Finding[];
  resolve: RefResolver;
  /** E.g. a link that shows the element in the model view. */
  renderRefAction?: (ref: string) => ReactNode;
}) {
  if (findings.length === 0) {
    return (
      <Empty className="border bg-card">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <CircleCheckIcon />
          </EmptyMedia>
          <EmptyTitle>Keine Befunde</EmptyTitle>
          <EmptyDescription>
            Alle Aufrufe treffen genau einen Prozess, und jede Nachricht hat einen Gegenpart.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      {groupFindings(findings).map(([kind, items]) => (
        <section key={kind} aria-labelledby={`finding-${kind}`} className="flex flex-col gap-2">
          <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h2 id={`finding-${kind}`} className="text-base font-semibold">
              {FINDING_KINDS[kind].label}{' '}
              <span className="font-normal text-muted-foreground tabular-nums">
                ({items.length})
              </span>
            </h2>
            <p className="text-sm text-muted-foreground">{FINDING_KINDS[kind].hint}</p>
          </header>
          <ul className="flex flex-col divide-y rounded-xl border bg-card">
            {keyed(items).map(([key, f]) => (
              <li key={key} className="flex flex-col gap-2 px-4 py-3" data-testid="finding">
                <div className="flex flex-wrap items-start gap-x-6 gap-y-2">
                  {f.refs.slice(0, FINDING_REFS_SHOWN).map((ref) => (
                    <div key={ref} className="flex min-w-0 items-center gap-2">
                      <Endpoint label={resolve(ref)} />
                      {renderRefAction?.(ref)}
                    </div>
                  ))}
                  {refTotal(f) > FINDING_REFS_SHOWN ? (
                    <p className="self-center text-sm text-muted-foreground">
                      und {(refTotal(f) - FINDING_REFS_SHOWN).toLocaleString('de-DE')} weitere
                    </p>
                  ) : null}
                </div>
                {f.detail ? <p className="text-sm text-muted-foreground">{f.detail}</p> : null}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
