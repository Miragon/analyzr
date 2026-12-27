import type {
  ImpactDirection,
  NetworkEdge,
  NetworkImpact,
  NetworkNode,
  NetworkPaths,
  NetworkReadTooLarge,
} from '@analyzr/client';
import { GitForkIcon, GitMergeIcon, RouteIcon } from 'lucide-react';
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';

import { ErrorText } from '@/components/error-text';
import { PickerList } from '@/components/picker-list';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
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

/**
 * Options the „Nach …“ picker shows at once, within UX9's 60 controls (M5 §4.6): beside the
 * drawing 20; beside „Liste“ three, as a full page of 40 rows is there too and the process
 * view's lists fold while the picker is open (§9 "S5 as delivered" D10). The search narrows the
 * rest.
 */
const TARGETS_SHOWN = { net: 20, list: 3 } as const;

type Answers = typeof AnswersModule;
let loaded: Answers | null = null;
let loading: Promise<Answers> | null = null;

/** Loads the answers' chunk once; a load that failed is tried again on the next call. */
function loadAnswers(): Promise<Answers> {
  loading ??= import('./network-analysis-answers').then(
    (module) => (loaded = module),
    (error: unknown) => {
      loading = null;
      throw error;
    },
  );
  return loading;
}

/** The answers' chunk once it is there (`null` before), or the error its load failed with. */
function useAnswers(): { answers: Answers | null; error: unknown } {
  const [state, setState] = useState<{ answers: Answers | null; error: unknown }>({
    answers: loaded,
    error: null,
  });
  useEffect(() => {
    if (state.answers !== null) return;
    let live = true;
    loadAnswers().then(
      (answers) => live && setState({ answers, error: null }),
      (error: unknown) => live && setState({ answers: null, error }),
    );
    return () => {
      live = false;
    };
  }, [state.answers]);
  return state;
}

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
 * picker over the network's other processes (search folded as „Prozess suchen …“ folds it).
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
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  // the answers' chunk, so an answer shows as soon as it arrives
  useEffect(() => {
    loadAnswers().catch(() => undefined);
  }, []);
  // the targets whose own name fits the search first, as „Prozess suchen …“ lists its hits
  const targets = useMemo(
    () =>
      sortNodes(
        nodes.filter((n) => n.ref !== node.ref),
        search,
      ),
    [nodes, node.ref, search],
  );
  const close = () => {
    setPicking(false);
    setPicked(null);
    toggle.current?.focus();
  };
  // The arrow keys move the choice in the list (Radix checks the option they reach): Enter on an
  // option or „Wege zeigen“ asks for the paths; Esc closes the list, neither the process view nor
  // a phone's sheet, whose Escape would leave the focus in its inert content.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!picking) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    const option =
      event.key === 'Enter' && event.target instanceof Element
        ? event.target.closest('[role="radio"]')
        : null;
    const value = option?.getAttribute('data-value');
    if (value) {
      event.preventDefault();
      onPath(value);
    }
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
      {picking ? (
        <>
          <PickerList
            items={targets}
            valueOf={(n) => n.ref}
            searchText={(n) =>
              [n.name, n.poolName ?? '', n.model.name ?? '', n.model.key].join(' ')
            }
            render={(n) => <span className="min-w-0 truncate">{nodeTitle(n, shared)}</span>}
            value={picked}
            onChange={setPicked}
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
          <Button
            size="sm"
            className="self-start"
            disabled={picked === null}
            onClick={() => picked !== null && onPath(picked)}
            data-testid="network-paths-go"
          >
            {ANALYSIS_TEXTS.go}
          </Button>
        </>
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
  /** The connections of the answer that „Status“ and „Art“ take off the drawing. */
  hidden: number;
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
      {hidden > 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="network-analysis-hidden">
          {ANALYSIS_TEXTS.hidden(hidden)}
        </p>
      ) : null}
      {children}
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
  const { answers, error } = useAnswers();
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
  const { answers, error } = useAnswers();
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
