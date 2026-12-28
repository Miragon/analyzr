import type {
  ImpactCertainty,
  ImpactEntry,
  NetworkEdge,
  NetworkImpact,
  NetworkPaths,
} from '@analyzr/client';
import { CircleCheckIcon, CircleDashedIcon, InfoIcon } from 'lucide-react';
import { Fragment, useId, useMemo, type ReactNode } from 'react';

import { ErrorText } from '@/components/error-text';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { RELATION_STATUSES } from '@/lib/labels';
import {
  ANALYSIS_TEXTS,
  CERTAINTY_LABEL,
  edgeTypeLabel,
  formatCount,
  readTooLargeText,
  viaEdgeKey,
} from '@/lib/network';
import {
  ANSWER_TEXTS,
  PATH_HINTS,
  distanceTitle,
  impactGroups,
  impactLines,
  impactReason,
  onlyGenericKeys,
  pathLines,
} from '@/lib/network-analysis';

import { EDGE_TYPE_ICONS } from './edge-icons';
import type { AnalysisResult } from './network-analysis';
import { Section } from './network-panel';

/**
 * The impact and paths answers in the panel (M5 §4.8), a chunk the map loads when one is asked
 * for (`network-analysis.tsx` frames them). Both render the REST answer as it comes, in its
 * order; the browser adds only what it reads from the network answer it holds (the name of a
 * row's message or signal, „über einen allgemeinen Namen“) and the names of the paths' processes.
 */

/**
 * Rows the impact view lists before „und n weitere“, within UX9's 60 controls (M5 §4.6): beside
 * the drawing 20; beside „Liste“ eight, as a full page of 40 rows is there too (§9 "S5 as
 * delivered" D10).
 */
const IMPACT_ROWS_SHOWN = { net: 20, list: 8 } as const;

/**
 * „und n weitere“ under the impact's rows (§4.8); beside „Liste“ also where the rest is listed,
 * as the view „Netz“ lists up to 20 (§9 "S5 as delivered" D10).
 */
function impactRest(rest: number, reached: number, list: boolean): string {
  const more = `und ${formatCount(rest)} weitere`;
  if (!list) return more;
  const there = Math.min(reached, IMPACT_ROWS_SHOWN.net) - IMPACT_ROWS_SHOWN.list;
  return there >= rest
    ? `${more} in der Ansicht „Netz“`
    : `${more}, ${formatCount(there)} davon in der Ansicht „Netz“`;
}

/** Open ends of the impact listed under „Hier endet das Wissen …“ before „und n weitere“. */
const OPEN_ENDS_SHOWN = 3;

const CERTAINTY_ICONS = { holds: CircleCheckIcon, open: CircleDashedIcon } as const;

/** A name in a path's chain: a long one without spaces breaks inside the panel. */
const CHAIN_NAME = 'min-w-0 [overflow-wrap:anywhere]';

/** „gilt“ or „nur über offene Relationen“, as an icon and text (§4.8). */
function Certainty({ certainty }: { certainty: ImpactCertainty }) {
  const Icon = CERTAINTY_ICONS[certainty];
  return (
    <span className="inline-flex items-center gap-1" data-testid="network-certainty">
      <Icon className="size-3.5 shrink-0" aria-hidden />
      {CERTAINTY_LABEL[certainty]}
    </span>
  );
}

/** The answer's states but loading (§4.9's patterns): a failure, past a read bound, the answer. */
function Body<T>({
  result,
  children,
}: {
  result: Exclude<AnalysisResult<T>, { status: 'pending' }>;
  children: (answer: T) => ReactNode;
}) {
  if (result.status === 'failed')
    return (
      <Alert variant="destructive" data-testid="network-analysis-failed">
        <AlertTitle>{ANALYSIS_TEXTS.failed}</AlertTitle>
        <AlertDescription>
          <ErrorText error={result.error} />
        </AlertDescription>
      </Alert>
    );
  if (result.status === 'too-large')
    return (
      <p className="text-sm" data-testid="network-analysis-too-large">
        {readTooLargeText(result.totals)}
      </p>
    );
  return <>{children(result.answer)}</>;
}

/** A separator and what follows it, kept on one line: no line ends with a dangling „·“. */
function Then({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-x-1.5 whitespace-nowrap">
      <span aria-hidden>·</span>
      {children}
    </span>
  );
}

function ImpactRow({
  entry,
  reason,
  generic,
  onSelect,
}: {
  entry: ImpactEntry;
  reason: string;
  generic: boolean;
  onSelect: (ref: string) => void;
}) {
  const id = useId();
  return (
    <li className="flex min-w-0 flex-col gap-0.5" data-testid="network-impact-row">
      <button
        type="button"
        className="min-w-0 truncate text-left text-sm text-link hover:underline"
        title={entry.name}
        aria-describedby={id}
        onClick={() => onSelect(entry.ref)}
      >
        {entry.name}
      </button>
      <p id={id} className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
        <span className="min-w-0 [overflow-wrap:anywhere]" data-testid="network-impact-reason">
          {reason}
        </span>
        <Then>
          <Certainty certainty={entry.certainty} />
        </Then>
        {generic ? (
          <Then>
            <span className="font-medium text-foreground" data-testid="network-impact-generic">
              {ANSWER_TEXTS.generic}
            </span>
          </Then>
        ) : null}
      </p>
    </li>
  );
}

/**
 * The impact's answer (§4.8): „Tiefe: bis 3“, the reached processes grouped „Direkt“, „Abstand
 * 2“, … in the answer's order, each with its reason and certainty and „über einen allgemeinen
 * Namen“ where its `via` edge has only generic names, „und n weitere“, the reply rule's count,
 * „Hier endet das Wissen …“, and the explanation.
 */
export function ImpactAnswer({
  result,
  edges,
  nameOf,
  list,
  onSelect,
}: {
  result: Exclude<AnalysisResult<NetworkImpact>, { status: 'pending' }>;
  edges: readonly NetworkEdge[];
  /** Beside „Liste“: fewer rows before „und n weitere“. */
  list: boolean;
  nameOf: (ref: string) => string;
  onSelect: (ref: string) => void;
}) {
  const byKey = useMemo(() => new Map(edges.map((e) => [e.key, e])), [edges]);
  return (
    <>
      <Body result={result}>
        {(answer) => {
          const names = new Map([
            [answer.process.ref, answer.process.name],
            ...answer.reached.map((e) => [e.ref, e.name] as const),
          ]);
          const nameIn = (ref: string) => names.get(ref) ?? nameOf(ref);
          const { groups, rest } = impactGroups(
            answer,
            list ? IMPACT_ROWS_SHOWN.list : IMPACT_ROWS_SHOWN.net,
          );
          return (
            <>
              <p className="text-sm" data-testid="network-impact-depth">
                {impactLines.depth(answer.depth)}
              </p>
              {answer.reachedCount === 0 ? (
                <p className="text-sm text-muted-foreground" data-testid="network-impact-none">
                  {impactLines.none(answer.direction, answer.depth)}
                </p>
              ) : null}
              {groups.map((g) => (
                <Section key={g.distance} title={distanceTitle(g.distance)}>
                  <ul className="flex flex-col gap-2" data-testid="network-impact-group">
                    {g.entries.map((e) => {
                      const edge = byKey.get(viaEdgeKey(answer.direction, e));
                      return (
                        <ImpactRow
                          key={e.ref}
                          entry={e}
                          reason={impactReason(answer.direction, e, edge, nameIn)}
                          generic={onlyGenericKeys(edge)}
                          onSelect={onSelect}
                        />
                      );
                    })}
                  </ul>
                </Section>
              ))}
              {rest > 0 ? (
                <p className="text-sm text-muted-foreground" data-testid="network-impact-more">
                  {impactRest(rest, answer.reachedCount, list)}
                </p>
              ) : null}
              {answer.truncated ? (
                <p className="text-sm text-muted-foreground">{ANSWER_TEXTS.truncated}</p>
              ) : null}
              {answer.withheldByReplyRule > 0 ? (
                <p className="text-sm" data-testid="network-impact-withheld">
                  {impactLines.withheld(answer.withheldByReplyRule)}
                </p>
              ) : null}
              {answer.openEndCount > 0 ? (
                <div className="flex flex-col gap-1" data-testid="network-impact-open-ends">
                  <p className="text-sm">{impactLines.openEnds(answer.openEndCount)}</p>
                  <ul className="flex flex-col gap-0.5 text-xs text-muted-foreground">
                    {answer.openEnds.slice(0, OPEN_ENDS_SHOWN).map((end) => (
                      <li key={end.relationId}>
                        {`${edgeTypeLabel(end.type)}, ${RELATION_STATUSES[end.status].label}, bei „${nameIn(end.atProcess)}“`}
                      </li>
                    ))}
                    {answer.openEndCount > OPEN_ENDS_SHOWN ? (
                      <li>{`und ${formatCount(answer.openEndCount - OPEN_ENDS_SHOWN)} weitere`}</li>
                    ) : null}
                  </ul>
                </div>
              ) : null}
            </>
          );
        }}
      </Body>
      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <InfoIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        {ANSWER_TEXTS.explain}
      </p>
    </>
  );
}

/**
 * The paths' answer (§4.8): „3 Wege, der kürzeste über 2 Verbindungen“, each path a numbered
 * chain of names with type icons and its certainty, „Mehr Wege als gezeigt.“; without a path
 * „Kein Weg von „A“ nach „B“.“ with the hint the answer gives.
 */
export function PathsAnswer({
  result,
  nameOf,
}: {
  result: Exclude<AnalysisResult<NetworkPaths>, { status: 'pending' }>;
  nameOf: (ref: string) => string;
}) {
  return (
    <Body result={result}>
      {(answer) => {
        const names = new Map([
          [answer.from.ref, answer.from.name],
          [answer.to.ref, answer.to.name],
        ]);
        const nameIn = (ref: string) => names.get(ref) ?? nameOf(ref);
        const first = answer.paths[0];
        return (
          <>
            <p className="text-sm" data-testid="network-paths-hops">
              {pathLines.hops(answer.maxHops)}
            </p>
            {first === undefined ? (
              <div className="flex flex-col gap-1 text-sm" data-testid="network-no-path">
                <p>{pathLines.none(answer.from.name, answer.to.name)}</p>
                {answer.hint ? (
                  <p data-testid="network-path-hint">{PATH_HINTS[answer.hint]}</p>
                ) : null}
                {answer.complete ? null : (
                  <p className="text-muted-foreground" data-testid="network-paths-truncated">
                    {ANSWER_TEXTS.noPathTruncated}
                  </p>
                )}
              </div>
            ) : (
              <>
                <p className="text-sm" data-testid="network-paths-found">
                  {pathLines.found(answer.pathCount, first.hops.length, answer.complete)}
                </p>
                <ol className="flex list-decimal flex-col gap-2 pl-5" data-testid="network-paths">
                  {answer.paths.map((path, i) => (
                    <li key={i} className="text-sm" data-testid="network-path">
                      <span className="inline-flex min-w-0 flex-wrap items-center gap-x-1 gap-y-0.5">
                        <span className={CHAIN_NAME}>
                          {nameIn(path.hops[0]?.from ?? answer.from.ref)}
                        </span>
                        {path.hops.map((hop, k) => {
                          const Icon = EDGE_TYPE_ICONS[hop.type];
                          return (
                            <Fragment key={k}>
                              <Icon
                                role="img"
                                aria-label={edgeTypeLabel(hop.type)}
                                className="size-3.5 shrink-0 text-muted-foreground"
                              />
                              <span className={CHAIN_NAME}>{nameIn(hop.to)}</span>
                            </Fragment>
                          );
                        })}
                      </span>
                      <span className="mt-0.5 flex text-xs text-muted-foreground">
                        <Certainty certainty={path.needsOpen ? 'open' : 'holds'} />
                      </span>
                    </li>
                  ))}
                </ol>
                {answer.pathCount > answer.paths.length ? (
                  <p className="text-sm text-muted-foreground" data-testid="network-paths-more">
                    {ANSWER_TEXTS.morePaths}
                  </p>
                ) : answer.complete ? null : (
                  <p
                    className="text-sm text-muted-foreground"
                    data-testid="network-paths-truncated"
                  >
                    {ANSWER_TEXTS.truncated}
                  </p>
                )}
              </>
            )}
          </>
        );
      }}
    </Body>
  );
}
