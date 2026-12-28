import type {
  ImpactDirection,
  NetworkEdge,
  NetworkImpact,
  NetworkNode,
  NetworkPaths,
  NetworkReadTooLarge,
} from '@analyzr/client';
import { GitForkIcon, GitMergeIcon, RouteIcon } from 'lucide-react';
import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';

import { ErrorText } from '@/components/error-text';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Spinner } from '@/components/ui/spinner';
import { ANALYSIS_TEXTS, analysisKey, impactTitle, pathsTitle } from '@/lib/network';
import { backOnEscape } from '@/lib/use-shortcuts';

import { loadOnce } from './load-once';
import type * as AnswersModule from './network-analysis-answers';
import { BackButton, NetworkLegend, type Picking } from './network-panel';

/**
 * The selected process's analyses in the panel (M5 §4.3, §4.8): the three questions below
 * „Offene Enden“ and the frame of their answers (the way back, the heading, „Nur über geltende
 * Relationen“). The answers themselves (`network-analysis-answers.tsx`) are a chunk of their own,
 * so opening the map loads none of them (the bundle guard's 32 KB): the process view loads it
 * once a process is selected, a link's answer view at once, and the view shows an answer as soon
 * as both are there, without a Suspense fallback whose reveal React holds 300 ms (§9 "S5 as
 * delivered" D12).
 */

/** An analysis's answer as the panel shows it (§4.9's patterns). */
export type AnalysisResult<T> =
  | { status: 'pending' }
  | { status: 'failed'; error: unknown }
  | { status: 'too-large'; totals: NetworkReadTooLarge['tooLarge'] }
  | { status: 'ok'; answer: T };

/** The answers' chunk, loaded once (`loadOnce`); the page takes the drawing's marks from it. */
// eslint-disable-next-line react-refresh/only-export-components -- the chunk's hook, no component
export const { useModule: useAnswers } = loadOnce(
  (): Promise<typeof AnswersModule> => import('./network-analysis-answers'),
);

/** „Wird berechnet …“: an answer on its way, or its chunk. */
function Pending() {
  return (
    <p
      className="flex items-center gap-2 text-sm"
      role="status"
      data-testid="network-analysis-pending"
    >
      <Spinner />
      {ANALYSIS_TEXTS.pending}
    </p>
  );
}

/** The answers' chunk on its way („Wird berechnet …“), or its load failed. */
function Loading({ error }: { error: unknown }) {
  if (error === null) return <Pending />;
  return (
    <Alert variant="destructive" data-testid="network-analysis-failed">
      <AlertTitle>{ANALYSIS_TEXTS.failed}</AlertTitle>
      <AlertDescription>
        <ErrorText error={error} />
      </AlertDescription>
    </Alert>
  );
}

/**
 * „Was betrifft eine Änderung?“, „Wovon hängt der Prozess ab?“ and „Weg suchen“ with its „Nach …“
 * picker (`PathTargets`, in the answers' chunk).
 */
export function AnalysisActions({
  node,
  nodes,
  shared,
  list,
  picking: { open: picking, onOpen: setPicking },
  onImpact,
  onPath,
}: {
  node: NetworkNode;
  /** The processes the map knows: the picker's targets. */
  nodes: readonly NetworkNode[];
  /** The names several processes carry (`nodeTitle`). */
  shared: ReadonlySet<string>;
  /** Beside „Liste“: fewer options at once. */
  list: boolean;
  /** The picker open or not, which the process view folds its lists by beside „Liste“. */
  picking: Picking;
  onImpact: (direction: ImpactDirection) => void;
  onPath: (to: string) => void;
}) {
  const toggle = useRef<HTMLButtonElement>(null);
  // the answers' chunk, which holds „Nach …“ too, so both show as soon as they are asked for
  const { module: answers, error } = useAnswers();
  const close = () => {
    setPicking(false);
    toggle.current?.focus();
  };
  const question = (direction: ImpactDirection, icon: ReactNode) => (
    <Button
      variant="outline"
      size="sm"
      className="justify-start"
      onClick={() => onImpact(direction)}
      data-focus-key={analysisKey(direction, node.ref)}
      data-testid={`network-${direction}`}
    >
      {icon}
      {ANALYSIS_TEXTS[direction]}
    </Button>
  );
  // Esc closes the list, also from the button „Weg suchen“: neither the process view nor a
  // phone's sheet, whose Escape would leave the focus in its inert content.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!picking || event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    close();
  };
  return (
    <div
      className="flex flex-col gap-1.5"
      data-testid="network-analysis-actions"
      onKeyDown={onKeyDown}
    >
      {question('dependents', <GitForkIcon data-icon="inline-start" />)}
      {question('dependencies', <GitMergeIcon data-icon="inline-start" />)}
      <Button
        ref={toggle}
        variant="outline"
        size="sm"
        className="justify-start"
        aria-expanded={picking}
        onClick={() => (picking ? close() : setPicking(true))}
        data-focus-key={analysisKey('paths', node.ref)}
        data-testid="network-paths-open"
      >
        <RouteIcon data-icon="inline-start" />
        {ANALYSIS_TEXTS.paths}
      </Button>
      {!picking ? null : answers ? (
        <answers.PathTargets
          node={node}
          nodes={nodes}
          shared={shared}
          list={list}
          onPath={onPath}
        />
      ) : (
        <Loading error={error} />
      )}
    </div>
  );
}

interface FrameProps {
  node: NetworkNode;
  /** `include=accepted`: both analyses over „gilt“ only. */
  include: boolean;
  nameOf: (ref: string) => string;
  /** Beside „Liste“: no legend, as in the other views. */
  list: boolean;
  /** What „Status“ and „Art“ take off the drawing of the answer (`hiddenText`), if anything. */
  hidden: string | null;
  /** Under the heading: where the process lies on the chosen step (S6), if one is chosen. */
  note?: ReactNode;
  /** For `NetworkLegend`. */
  steps: boolean;
  onInclude: (accepted: boolean) => void;
  onBack: () => void;
}

/**
 * The frame both answers share: the way back, the heading, „Nur über geltende Relationen“, and how
 * many of the answer's connections the filters hide, as the drawing then shows a way with gaps.
 */
function Frame({
  testId,
  title,
  node,
  include,
  list,
  hidden,
  note,
  steps,
  onInclude,
  onBack,
  children,
}: FrameProps & { testId: string; title: string; children: ReactNode }) {
  const id = useId();
  return (
    <div
      className="flex flex-col gap-4"
      data-testid={testId}
      onKeyDown={(e) => backOnEscape(e, onBack)}
    >
      <BackButton onBack={onBack} label={`Zurück zu „${node.name}“`} />
      <h2
        className="text-base font-semibold break-words outline-none"
        tabIndex={-1}
        data-panel-heading
        data-testid="network-analysis-title"
      >
        {title}
      </h2>
      {note}
      <div className="flex items-center gap-2 text-sm">
        <Checkbox
          id={id}
          checked={include}
          onCheckedChange={(checked) => onInclude(checked === true)}
          data-testid="network-include"
        />
        <label htmlFor={id}>{ANALYSIS_TEXTS.include}</label>
      </div>
      {hidden ? (
        <p className="text-sm text-muted-foreground" data-testid="network-analysis-hidden">
          {hidden}
        </p>
      ) : null}
      {children}
      {list ? null : <NetworkLegend steps={steps} />}
    </div>
  );
}

/**
 * The impact view (§4.8): „Ändert sich „Kreditprüfung“, betrifft das:“ (or „„Order handling“
 * hängt ab von:“) over the answer (`ImpactAnswer`). A row selects its process on the map.
 */
export function NetworkImpactView({
  direction,
  result,
  edges,
  onSelect,
  ...frame
}: FrameProps & {
  direction: ImpactDirection;
  result: AnalysisResult<NetworkImpact>;
  /** The edges the panel knows (the overview's, or the focus answer's past an overview bound). */
  edges: readonly NetworkEdge[];
  onSelect: (ref: string) => void;
}) {
  const { module: answers, error } = useAnswers();
  return (
    <Frame testId="network-impact" title={impactTitle(direction, frame.node.name)} {...frame}>
      {answers === null ? (
        <Loading error={error} />
      ) : result.status === 'pending' ? (
        <Pending />
      ) : (
        <answers.ImpactAnswer
          result={result}
          edges={edges}
          nameOf={frame.nameOf}
          list={frame.list}
          onSelect={onSelect}
        />
      )}
    </Frame>
  );
}

/** The paths view (§4.8): „Von „A“ nach „B““ over the answer (`PathsAnswer`). */
export function NetworkPathsView({
  to,
  result,
  ...frame
}: FrameProps & {
  /** The target's ref. */
  to: string;
  result: AnalysisResult<NetworkPaths>;
}) {
  const { module: answers, error } = useAnswers();
  const target = result.status === 'ok' ? result.answer.to.name : frame.nameOf(to);
  return (
    <Frame testId="network-paths-view" title={pathsTitle(frame.node.name, target)} {...frame}>
      {answers === null ? (
        <Loading error={error} />
      ) : result.status === 'pending' ? (
        <Pending />
      ) : (
        <answers.PathsAnswer result={result} nameOf={frame.nameOf} />
      )}
    </Frame>
  );
}
