import type {
  ImpactDirection,
  NetworkEdge,
  NetworkImpact,
  NetworkNode,
  NetworkPaths,
  NetworkReadTooLarge,
} from '@analyzr/client';
import { GitForkIcon, GitMergeIcon, RouteIcon } from 'lucide-react';
import { lazy, Suspense, useId, useMemo, useState, type ReactNode } from 'react';

import { PickerList } from '@/components/picker-list';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Spinner } from '@/components/ui/spinner';
import {
  ANALYSIS_TEXTS,
  analysisKey,
  impactTitle,
  nodeTitle,
  pathsTitle,
  sortNodes,
} from '@/lib/network';
import { backOnEscape } from '@/lib/use-shortcuts';

import { BackButton, NetworkLegend, type Picking } from './network-panel';

/**
 * The selected process's analyses in the panel (M5 §4.3, §4.8): the three questions below
 * „Offene Enden“ and the frame of their answers (the way back, the heading, „Nur über geltende
 * Relationen“). The answers themselves (`network-analysis-answers.tsx`) are a chunk of their own,
 * loaded when one is asked for, so opening the map loads none of them (the bundle guard's 30 KB).
 */

/** An analysis's answer as the panel shows it (§4.9's patterns). */
export type AnalysisResult<T> =
  | { status: 'pending' }
  | { status: 'failed'; error: unknown }
  | { status: 'too-large'; totals: NetworkReadTooLarge['tooLarge'] }
  | { status: 'ok'; answer: T };

/**
 * Options the „Nach …“ picker shows at once: with the shell and the process view, whose lists
 * fold while it is open, it stays within UX9's 60 controls (M5 §4.6); beside „Liste“ four, as a
 * full page of 40 rows is there too (§9 "S5 as delivered" D10). The search narrows the rest.
 */
const TARGETS_SHOWN = { net: 20, list: 4 } as const;

const ImpactAnswer = lazy(() =>
  import('./network-analysis-answers').then((m) => ({ default: m.ImpactAnswer })),
);
const PathsAnswer = lazy(() =>
  import('./network-analysis-answers').then((m) => ({ default: m.PathsAnswer })),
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

/**
 * „Was betrifft eine Änderung?“, „Wovon hängt der Prozess ab?“ and „Weg suchen“ with its „Nach …“
 * picker over the network's other processes (search folded as „Prozess suchen …“ folds it).
 */
export function AnalysisActions({
  node,
  nodes,
  list,
  picking: { open: picking, onOpen: setPicking },
  onImpact,
  onPath,
}: {
  node: NetworkNode;
  /** The processes the map knows: the picker's targets. */
  nodes: readonly NetworkNode[];
  /** Beside „Liste“: fewer options at once. */
  list: boolean;
  /** The picker open or not, which the process view folds its lists by. */
  picking: Picking;
  onImpact: (direction: ImpactDirection) => void;
  onPath: (to: string) => void;
}) {
  const [search, setSearch] = useState('');
  const targets = useMemo(
    () => sortNodes(nodes.filter((n) => n.ref !== node.ref)),
    [nodes, node.ref],
  );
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
  return (
    <div className="flex flex-col gap-1.5" data-testid="network-analysis-actions">
      {question('dependents', <GitForkIcon data-icon="inline-start" />)}
      {question('dependencies', <GitMergeIcon data-icon="inline-start" />)}
      <Button
        variant="outline"
        size="sm"
        className="justify-start"
        aria-expanded={picking}
        onClick={() => setPicking(!picking)}
        data-focus-key={analysisKey('paths', node.ref)}
        data-testid="network-paths-open"
      >
        <RouteIcon data-icon="inline-start" />
        {ANALYSIS_TEXTS.paths}
      </Button>
      {picking ? (
        <PickerList
          items={targets}
          valueOf={(n) => n.ref}
          searchText={(n) => [n.name, n.poolName ?? '', n.model.name ?? '', n.model.key].join(' ')}
          render={(n) => <span className="min-w-0 truncate">{nodeTitle(n)}</span>}
          value={null}
          onChange={onPath}
          search={search}
          onSearch={setSearch}
          searchLabel={ANALYSIS_TEXTS.to}
          placeholder="Prozess suchen …"
          label="Ziel des Wegs"
          emptyText="Kein anderer Prozess im Netz."
          testId="network-path-target"
          autoFocus
          shown={list ? TARGETS_SHOWN.list : TARGETS_SHOWN.net}
        />
      ) : null}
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
  onInclude: (accepted: boolean) => void;
  onBack: () => void;
}

/** The frame both answers share: the way back, the heading, „Nur über geltende Relationen“. */
function Frame({
  testId,
  title,
  node,
  include,
  list,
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
      <div className="flex items-center gap-2 text-sm">
        <Checkbox
          id={id}
          checked={include}
          onCheckedChange={(checked) => onInclude(checked === true)}
          data-testid="network-include"
        />
        <label htmlFor={id}>{ANALYSIS_TEXTS.include}</label>
      </div>
      <Suspense fallback={<Pending />}>{children}</Suspense>
      {list ? null : <NetworkLegend />}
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
  return (
    <Frame testId="network-impact" title={impactTitle(direction, frame.node.name)} {...frame}>
      {result.status === 'pending' ? (
        <Pending />
      ) : (
        <ImpactAnswer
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
  const target = result.status === 'ok' ? result.answer.to.name : frame.nameOf(to);
  return (
    <Frame testId="network-paths-view" title={pathsTitle(frame.node.name, target)} {...frame}>
      {result.status === 'pending' ? (
        <Pending />
      ) : (
        <PathsAnswer result={result} nameOf={frame.nameOf} />
      )}
    </Frame>
  );
}
