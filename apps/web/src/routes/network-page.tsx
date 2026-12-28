import type {
  NetworkEdge,
  NetworkImpact,
  NetworkNode,
  NetworkPaths,
  NetworkReadTooLarge,
} from '@analyzr/client';
import { NETWORK_LAYOUT_BUDGET_MS, overviewFits } from '@analyzr/contracts/network-layout';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { Link, useLocation } from '@tanstack/react-router';
import { cn } from 'cn';
import { MaximizeIcon, NetworkIcon, ScanSearchIcon, ZoomInIcon, ZoomOutIcon } from 'lucide-react';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { CanvasPanel } from '@/components/canvas-panel';
import { ErrorText } from '@/components/error-text';
// the canvas less the page's chrome, as the canvas decides `fits` (pure, outside the canvas chunk)
import { freeViewport } from '@/components/network/free-canvas';
import { loadOnce } from '@/components/network/load-once';
import {
  AnalysisActions,
  NetworkImpactView,
  NetworkPathsView,
  useAnswers,
  type AnalysisResult,
} from '@/components/network/network-analysis';
import type {
  NetworkAnalysisMarks,
  NetworkCanvasHandle,
  NetworkCanvasView,
  NetworkLaidOut,
  NetworkSelection,
} from '@/components/network/network-canvas-types';
import {
  NetworkHeader,
  NetworkMore,
  StatusChip,
  TypeChip,
  ViewSwitch,
} from '@/components/network/network-header';
import { NetworkList } from '@/components/network/network-list';
import {
  NetworkEdgeView,
  NetworkOverview,
  NetworkProcess,
  NetworkSearchBox,
  Section,
} from '@/components/network/network-panel';
import type * as StepsModule from '@/components/network/network-steps';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Spinner } from '@/components/ui/spinner';
import { ApiError } from '@/lib/api';
import { useCanvasSheet } from '@/lib/canvas-sheet';
import { DEFAULT_IMPACT_DEPTH, DEFAULT_MAX_HOPS } from '@/lib/limits';
import {
  DEFAULT_STATUSES,
  EDGE_TYPE_ORDER,
  analysisKey,
  NETWORK_STATUS_ORDER,
  NO_FILTERS,
  edgeSummary,
  edgeTotal,
  filtersOf,
  formatCount,
  hiddenText,
  answers,
  areaNote,
  areasOf,
  edgePasses,
  impactQuery,
  isReadTooLarge,
  listParam,
  listRows,
  networkCounts,
  networkQuery,
  nodeName,
  nothingFits,
  overviewPart,
  pathsQuery,
  presentTypes,
  processCount,
  readTooLargeText,
  searchNetwork,
  sharedNames,
  shownNetwork,
  sortNodes,
  type ImpactQuery,
  type NetworkFilters,
  type PathsQuery,
  type Tagged,
} from '@/lib/network';
import { ANALYSIS_KEYS, mapStateOf, type NetworkSearch } from '@/lib/network-search';
import { useProjectPermissions } from '@/lib/permissions';
import { projectQuery, projectSummaryQuery, valueChainQuery } from '@/lib/queries';
import { toast } from '@/lib/toast';

import { networkRoute } from './network';

const NetworkCanvas = lazy(() => import('@/components/network/canvas/network-canvas'));
/** „Schritt“ (S6): a chunk of its own, loaded once the chain `main` is there. */
const { useModule: useSteps } = loadOnce(
  (): Promise<typeof StepsModule> => import('@/components/network/network-steps'),
);

/** The drawing's accessible name (M5 §4.6). */
export const CANVAS_LABEL = 'Prozessnetz als Zeichnung; die Liste zeigt dasselbe';

/** M5 §4.9's texts, but for the card in place of an overview ({@link NO_DRAWING}). */
export const NETWORK_TEXTS = {
  loading: 'Netz wird angeordnet …',
  empty:
    'Noch keine Verbindungen zwischen Prozessen. Sobald Relationen gelten oder vorgeschlagen sind, siehst du sie hier.',
  noProcess:
    'Noch keine Prozesse. Sobald Modelle hochgeladen sind, siehst du hier, wie sie zusammenhängen.',
  failed: 'Das Netz ließ sich nicht anordnen. Die Liste zeigt dieselben Verbindungen.',
  goneProcess: '1 Prozess aus dem Link gibt es nicht mehr.',
  goneEdge: '1 Verbindung aus dem Link gibt es nicht mehr.',
  goneStep: '1 Schritt aus dem Link gibt es nicht mehr.',
  goneArea: '1 Bereich aus dem Link gibt es nicht mehr.',
  areaEmpty: 'In diesem Bereich hat kein Prozess eine Verbindung.',
  /** The card above a phone's open sheet: with the sheet closed the area may well fit. */
  areaNoRoom: 'Hier ist gerade kein Platz für die Zeichnung.',
  /** Under an area, what its drawing leaves out of what the panel shows. */
  areaLacks: {
    process: 'Nicht jede Verbindung steht in der Zeichnung des Bereichs.',
    edge: 'Diese Verbindung steht nicht in der Zeichnung des Bereichs.',
    analysis: 'Nicht alles davon steht in der Zeichnung des Bereichs.',
    /** The process itself is not on it: the drawing is its focus view. */
    focus: 'Der Prozess steht nicht in der Zeichnung des Bereichs; du siehst sein Umfeld.',
  },
  focusFailed: 'Umfeld konnte nicht geladen werden',
  /** Toasts on a phone: „Ganzes Netz“ or „Zum Bereich“ refused. */
  wholeTooWide: 'Das ganze Netz passt nicht auf diesen Bildschirm.',
  areaTooWide: 'Dieser Bereich passt nicht auf diesen Bildschirm.',
} as const;

/**
 * The card in place of an overview (M5 §4.9): `big` above its cap, `window` too wide for the
 * window, `screen` for a phone's. By what „Bereich“ offers: nothing (`network`), areas to choose
 * from (`areas`), or one is chosen (`area`).
 */
export const NO_DRAWING = {
  network: {
    big: 'Das Netz ist zu groß für die Gesamtansicht. Such einen Prozess, dann zeigen wir sein Umfeld.',
    window:
      'Das ganze Netz passt nicht in dieses Fenster. Mach es größer, such einen Prozess oder nimm die Liste.',
    screen:
      'Das ganze Netz passt nicht auf diesen Bildschirm. Such einen Prozess oder nimm die Liste.',
  },
  areas: {
    big: 'Das Netz ist zu groß für die Gesamtansicht. Wähl einen Bereich oder such einen Prozess, dann zeigen wir sein Umfeld.',
    window:
      'Das ganze Netz passt nicht in dieses Fenster. Mach es größer, such einen Prozess, wähl einen Bereich oder nimm die Liste.',
    screen:
      'Das ganze Netz passt nicht auf diesen Bildschirm. Such einen Prozess, wähl einen Bereich oder nimm die Liste.',
  },
  area: {
    big: 'Dieser Bereich ist mit seinen Verbindungen zu groß für eine Zeichnung. Wähl einen kleineren Bereich oder such einen Prozess, dann zeigen wir sein Umfeld.',
    window:
      'Dieser Bereich passt nicht in dieses Fenster. Mach es größer, such einen Prozess, wähl einen kleineren Bereich oder nimm die Liste.',
    screen:
      'Dieser Bereich passt nicht auf diesen Bildschirm. Such einen Prozess, wähl einen kleineren Bereich oder nimm die Liste.',
  },
} as const;

/** What narrows „Liste“, the area or the step, and its processes on the map. */
type Narrowed = { name: string; count: number } | null;
/**
 * The phone's collapsed sheet under a chosen area or step (S6), so what narrows „Liste“ shows
 * without the sheet open: „Bereich „finanzen“: 12 Prozesse“, „Schritt „Vertrieb“: 4 Prozesse“, both
 * „Bereich „finanzen“, Schritt „Vertrieb““; `''` without either.
 */
function sheetSummary(area: Narrowed, step: Narrowed): string {
  const names = [
    ...(area ? [`Bereich „${area.name}“`] : []),
    ...(step ? [`Schritt „${step.name.trim() || 'Ohne Namen'}“`] : []),
  ].join(', ');
  const only = area && step ? null : (area ?? step);
  return only ? `${names}: ${processCount(only.count)}` : names;
}

/** A layout's outcome, per drawing (`canvasId`); none yet: pending. */
type LayoutState = 'shown' | 'too-wide' | 'failed';

/** How long the area's size must hold before a too-wide overview is tried again (ms). */
const REFIT_DELAY_MS = 200;

/**
 * Calls `grown` once `el` has grown (wider or taller) beyond its size at the first observation
 * and kept that size for {@link REFIT_DELAY_MS}. A window that is widened while the overview is
 * too wide for it lets the page check the overview again; shrinking cannot make it fit.
 */
function useGrowth(el: HTMLElement | null, active: boolean, grown: () => void): void {
  useEffect(() => {
    if (!el || !active || typeof ResizeObserver === 'undefined') return;
    let first: { width: number; height: number } | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new ResizeObserver(() => {
      const now = { width: el.clientWidth, height: el.clientHeight };
      first ??= now;
      clearTimeout(timer);
      if (now.width > first.width || now.height > first.height) {
        timer = setTimeout(grown, REFIT_DELAY_MS);
      }
    });
    observer.observe(el);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, [el, active, grown]);
}

type Patch = { [K in keyof NetworkSearch]?: NetworkSearch[K] | undefined };

/** `prev` with `patch` laid over it; an `undefined` drops the parameter. */
function withPatch(prev: NetworkSearch, patch: Patch): NetworkSearch {
  const next: Record<string, unknown> = { ...prev, ...patch };
  for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key];
  return next;
}

/** Every analysis parameter dropped: the analysis goes with its process (M5 §3.4). */
const NO_ANALYSIS: Patch = Object.fromEntries(ANALYSIS_KEYS.map((key) => [key, undefined]));

/** A link's process or target is gone (404) or no process ref at all (422, or a 400 before it). */
const isMissing = (error: unknown) =>
  error instanceof ApiError &&
  (error.status === 404 || error.status === 422 || error.status === 400);

/**
 * An analysis's query as the panel shows it (§4.9's patterns): never an answer to another
 * process, direction, depth, target or include than `query` asks for (`answers`).
 */
function resultOf<T extends NetworkImpact | NetworkPaths>(
  q: UseQueryResult<Tagged<T | NetworkReadTooLarge>>,
  query: ImpactQuery | PathsQuery,
): AnalysisResult<T> {
  if (q.isError && !isMissing(q.error)) return { status: 'failed', error: q.error };
  const answer = q.data?.answer;
  if (answer === undefined || q.isError) return { status: 'pending' };
  if (isReadTooLarge(answer)) return { status: 'too-large', totals: answer.tooLarge };
  return answers(answer, query) ? { status: 'ok', answer } : { status: 'pending' };
}

const BACKDROP =
  'relative h-app-viewport w-full overflow-hidden bg-paper bg-[radial-gradient(var(--cd-linie)_1px,transparent_1px)] [background-size:16px_16px]';

/** A centred card over the drawing area: a state of §4.9. */
function StateCard({ children, testId }: { children: ReactNode; testId: string }) {
  return (
    <div className="absolute inset-0 z-20 grid grid-cols-1 place-items-center overflow-y-auto p-4 pt-36">
      <div
        className="flex w-[min(480px,100%)] flex-col gap-3 rounded-xl border bg-card p-4 text-sm shadow-sm"
        data-testid={testId}
      >
        {children}
      </div>
    </div>
  );
}

/** A failed `?focus=` request (not a gone process): where the focus view would be. */
function FocusError({ error }: { error: unknown }) {
  return (
    <Alert variant="destructive" data-testid="network-focus-failed">
      <AlertTitle>{NETWORK_TEXTS.focusFailed}</AlertTitle>
      <AlertDescription>
        <ErrorText error={error} />
      </AlertDescription>
    </Alert>
  );
}

function Loading() {
  return (
    <div
      className="absolute inset-0 z-20 grid place-items-center"
      role="status"
      data-testid="network-loading"
    >
      <span className="flex items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm shadow-sm">
        <Spinner />
        {NETWORK_TEXTS.loading}
      </span>
    </div>
  );
}

/**
 * The process network map (M5 §4): the drawing or „Liste“, the panel with the
 * overview, a process or an edge, the search, „Status“ and „Art“, and every
 * state of §4.9. All state lives in the URL (§3.4). The page decides what the
 * canvas draws: the overview, of the whole network or of the chosen „Bereich“
 * (`overviewPart`), only within `NETWORK_OVERVIEW_CAP`, without `tooLarge`
 * and while the canvas reports that it fits (`overviewFits`); the focus view
 * of a process on request, and on its own where the overview cannot be drawn
 * or, under an area, does not hold the process. It stops a layout past
 * `NETWORK_LAYOUT_BUDGET_MS` and when the route unmounts (`terminateWorker()`).
 * The same map for every role: only „Prüfen“ against „Ansehen“ and the work
 * link follow the permissions, and nothing on it writes.
 */
export function NetworkPage() {
  const { project } = networkRoute.useParams();
  const search = networkRoute.useSearch();
  const navigate = networkRoute.useNavigate();
  const sheet = useCanvasSheet();
  const { wide } = sheet;
  const viewport = wide ? 'desktop' : 'phone';
  const href = useLocation({ select: (location) => location.href });
  const info = useQuery(projectQuery(project));
  const can = useProjectPermissions(project);

  const go = useCallback(
    (patch: Patch, replace = false) =>
      void navigate({ search: (prev) => withPatch(prev, patch), replace }),
    [navigate],
  );

  // ------------------------------------------------------------ the data
  const overviewQ = useQuery(networkQuery(project, null));
  const answer = overviewQ.data?.answer;
  const readTooLarge = answer !== undefined && isReadTooLarge(answer) ? answer : null;
  const net = answer !== undefined && !isReadTooLarge(answer) ? answer : null;
  const pastMax = net?.tooLarge !== undefined;

  // ------------------------------------------------------------ „Bereich“ (M5 §4.5)
  // from the loaded answer; past an overview bound that carries no connection to draw
  const areas = useMemo(
    () => (net && !pastMax ? areasOf(net.nodes, search.area) : []),
    [net, pastMax, search.area],
  );
  /** The chosen folder, `''` for „Alle Bereiche“ and for one the map does not have. */
  const folder = areas.find(([id]) => id === search.area)?.[0] ?? '';
  /** What the overview counts, lists and draws. */
  const part = useMemo(() => (net ? overviewPart(net, folder) : null), [net, folder]);
  /** The area's processes, `null` without one. */
  const areaRefs = part?.inside ?? null;
  const graph = part?.graph ?? null;
  /** What the overview's drawing holds, but for the strip: refs and connection keys. */
  const onGraph = useMemo(
    () => new Set([...(graph?.nodes ?? []), ...(graph?.edges ?? []).map((e) => e.key)]),
    [graph],
  );
  const aboveCap = part?.aboveCap ?? false;
  const unconnected = useMemo(
    () => sortNodes((part?.nodes ?? []).filter((n) => !n.connected)),
    [part],
  );

  const empty = net !== null && !pastMax && graph !== null && graph.edges.length === 0;
  /** Nothing to filter, list or explain: before the first process only the card shows, no panel. */
  const bare = net === null || net.size.processes === 0;
  const overviewId = part ? `overview:${part.network.graphKey}:${viewport}` : null;

  const [layout, setLayout] = useState<Readonly<Record<string, LayoutState>>>({});
  const overviewState = overviewId ? layout[overviewId] : undefined;
  /** The overview cannot be drawn: past an overview bound, above the cap, or too wide. */
  const tooBig = net !== null && (pastMax || aboveCap || overviewState === 'too-wide');
  const overviewDrawable = net !== null && !tooBig && !empty;

  const process = search.process ?? null;
  const edgeKey = search.edge ?? null;
  const inOverview = (ref: string) => net?.nodes.some((n) => n.ref === ref) ?? false;
  const listAsked =
    search.view === 'list' || (search.view === undefined && !wide && search.focus !== 1);
  /**
   * Under an area: the selected process is not on its drawing, so its focus view shows, with
   * nothing written to the URL. One of the area without a connection keeps the drawing, as it
   * does the whole network's.
   */
  const offDrawing =
    areaRefs !== null &&
    process !== null &&
    !onGraph.has(process) &&
    !unconnected.some((n) => n.ref === process);
  /**
   * The focus view „Ganzes Netz“ left: its process and „Netz | Liste“. When the overview then
   * turns out too wide on this viewport (a phone, a window below about 1,230 px), the page goes
   * back to that focus view and says why the button is gone („Das ganze Netz passt nicht auf
   * diesen Bildschirm.“), so the process the user looked at stays. Choosing a process clears it.
   */
  const [wholeAsked, setWholeAsked] = useState<{
    process: string;
    view: NetworkSearch['view'];
  } | null>(null);
  const wholeRefused =
    wholeAsked !== null && wholeAsked.process === process && overviewState === 'too-wide';
  const focusWanted =
    net !== null &&
    process !== null &&
    (search.focus === 1 || (offDrawing && !listAsked) || (tooBig && !wholeRefused)) &&
    (pastMax || inOverview(process));
  const focusQ = useQuery({ ...networkQuery(project, process), enabled: focusWanted });
  const focusAnswer = focusWanted ? focusQ.data?.answer : undefined;
  const focusNet = focusAnswer !== undefined && !isReadTooLarge(focusAnswer) ? focusAnswer : null;
  const focusStatus = focusWanted && focusQ.error instanceof ApiError ? focusQ.error.status : null;
  /** The link's process is gone (404) or is no process ref at all (422, or a 400 before it). */
  const focusMissing = focusStatus === 404 || focusStatus === 422 || focusStatus === 400;
  /** Any other failure of `?focus=`: said where the focus view would be, never an empty area. */
  const focusFailed = focusWanted && focusQ.isError && !focusMissing;

  const nodes = useMemo(() => {
    const map = new Map<string, NetworkNode>();
    for (const n of net?.nodes ?? []) map.set(n.ref, n);
    for (const n of focusNet?.nodes ?? []) if (!map.has(n.ref)) map.set(n.ref, n);
    return map;
  }, [net, focusNet]);
  /** Two processes of one name: each reads with its „Kurzname“ in the panel and „Liste“. */
  const shared = useMemo(() => sharedNames(nodes.values()), [nodes]);
  const nameOf = useCallback(
    (ref: string) => {
      const n = nodes.get(ref);
      return n ? nodeName(n, shared) : 'unbekannter Prozess';
    },
    [nodes, shared],
  );
  /** The edges the panel and the list know: the overview's, past an overview bound the focus answer's. */
  const edges: readonly NetworkEdge[] = useMemo(
    () => (pastMax ? (focusNet?.edges ?? []) : (net?.edges ?? [])),
    [pastMax, focusNet, net],
  );

  // ------------------------------------------------------------ the step (S6, M5 §4.5)
  // The chain `main` once per page, cached per project; `null`: no chain, no „Schritt“.
  const chainQ = useQuery(valueChainQuery(project));
  const chain = chainQ.data;
  const hasSteps = !!chain;
  const steps = useSteps(hasSteps);
  const stepsCode = steps.module;
  /** The chain or the chunk failed: „Schritt“ says why, `?step=` stays but marks nothing. */
  const stepsFailed = (chainQ.isError && chain === undefined) || steps.error !== null;
  const members = useMemo(
    () => (stepsCode && chain ? stepsCode.stepMembers(chain) : null),
    [stepsCode, chain],
  );
  const chosen = chain?.steps.find((s) => s.elementId === search.step) ?? null;
  /** The chosen step's processes and how each lies there; `null` for none or before it is known. */
  const placed = (chosen && members?.get(chosen.elementId)) || null;
  const stepRefs = useMemo(() => (placed ? new Set(placed.keys()) : null), [placed]);
  // decided on a settled answer: a cached chain may lack a step added since (a refetch runs)
  const stepGone =
    search.step !== undefined && !chainQ.isFetching && chain !== undefined && !chosen;
  useEffect(() => {
    if (!stepGone) return;
    toast({ tone: 'info', title: NETWORK_TEXTS.goneStep });
    go({ step: undefined, from: undefined }, true);
  }, [stepGone, go]);

  // ------------------------------------------------------------ filters and search
  const filters = useMemo(
    () =>
      filtersOf({
        ...(search.status ? { status: search.status } : {}),
        ...(search.types ? { types: search.types } : {}),
      }),
    [search.status, search.types],
  );
  // „Art“ offers the types present in the data; past an overview bound the overview carries no
  // edge, so which types the network holds is unknown there and every type is offered.
  const types = useMemo(
    () => (pastMax ? [...EDGE_TYPE_ORDER] : presentTypes(net?.edges ?? [])),
    [net, pastMax],
  );
  const q = search.q ?? '';
  const hits = useMemo(
    () => searchNetwork(net?.nodes ?? [], net?.edges ?? [], q, shared),
    [net, q, shared],
  );
  /** The canvas's hits: the processes' refs and the keys of the edges found by a name. */
  const drawnHits = useMemo(() => new Set([...hits.refs, ...hits.edges]), [hits]);

  // ------------------------------------------------------------ what is drawn
  const canvasView: NetworkCanvasView | null = focusWanted
    ? focusNet && process !== null
      ? { kind: 'focus', network: focusNet, process }
      : null
    : overviewDrawable && part
      ? { kind: 'overview', network: part.network }
      : null;
  const canvasId = canvasView
    ? canvasView.kind === 'focus'
      ? `focus:${canvasView.network.graphKey}:${canvasView.process}:${viewport}`
      : overviewId
    : null;
  const canvasState = canvasId ? layout[canvasId] : undefined;
  const failed = canvasState === 'failed' || overviewState === 'failed';
  const listMode = (failed && !focusWanted) || canvasState === 'failed' || listAsked;
  const drawing = !listMode && canvasView !== null;
  const drawingKind = drawing ? canvasView.kind : null;
  const layingOut = drawing && canvasState === undefined;

  // ------------------------------------------------------------ the canvas and its budget
  const canvas = useRef<NetworkCanvasHandle | null>(null);
  /** The last handle the canvas gave: still there when the route unmounts. */
  const lastCanvas = useRef<NetworkCanvasHandle | null>(null);
  const [canvasReady, setCanvasReady] = useState(false);
  /** The lines of the analysis, or the selected edge's, that the filters hide (`onHidden`). */
  const [hiddenLines, setHiddenLines] = useState(0);
  const canvasRef = useCallback((handle: NetworkCanvasHandle | null) => {
    canvas.current = handle;
    if (handle) lastCanvas.current = handle;
    setCanvasReady(handle !== null);
    if (!handle) setHiddenLines(0);
  }, []);
  useEffect(() => {
    const last = lastCanvas;
    return () => last.current?.terminateWorker();
  }, []);

  const fail = useCallback((id: string, description: string, error?: unknown) => {
    setLayout((l) => ({ ...l, [id]: 'failed' }));
    toast({
      tone: 'danger',
      title: 'Das Netz ließ sich nicht anordnen',
      description,
      ...(error === undefined ? {} : { error }),
    });
  }, []);
  useEffect(() => {
    if (!layingOut || drawingKind !== 'overview' || !canvasReady || canvasId === null) return;
    const id = canvasId;
    const last = lastCanvas;
    const timer = setTimeout(() => {
      last.current?.terminateWorker();
      fail(
        id,
        `Die Anordnung dauerte länger als ${NETWORK_LAYOUT_BUDGET_MS / 1000} Sekunden und wurde abgebrochen. Die Liste zeigt dieselben Verbindungen.`,
      );
    }, NETWORK_LAYOUT_BUDGET_MS);
    return () => clearTimeout(timer);
  }, [layingOut, drawingKind, canvasReady, canvasId, fail]);

  /** The size (at scale 1) of each overview reported too wide: its cached ELK layout's. */
  const tooWideSize = useRef<Record<string, { width: number; height: number }>>({});
  const onLaidOut = useCallback(
    (result: NetworkLaidOut) => {
      if (canvasId === null) return;
      const state: LayoutState = result.kind === 'overview' && !result.fits ? 'too-wide' : 'shown';
      if (state === 'too-wide')
        tooWideSize.current[canvasId] = { width: result.width, height: result.height };
      // once per drawing; a drawn overview again when a resize leaves it too wide (decision 46 (2))
      setLayout((l) =>
        l[canvasId] === undefined || (l[canvasId] === 'shown' && state === 'too-wide')
          ? { ...l, [canvasId]: state }
          : l,
      );
    },
    [canvasId],
  );
  // A too-wide overview is tried again when the area grows enough for it: the page checks
  // `overviewFits` with the size the canvas reported on the grown area first, so a window still
  // too narrow keeps the card or the focus view instead of flashing the overview that does not
  // fit; the layouter's cache has its geometry, so ELK does not run again, and the canvas decides
  // the fit on the new size.
  const [area, setArea] = useState<HTMLDivElement | null>(null);
  const refit = useCallback(() => {
    if (overviewId === null) return;
    const size = tooWideSize.current[overviewId];
    if (size && area) {
      const free = freeViewport({ width: area.clientWidth, height: area.clientHeight }, viewport);
      if (!overviewFits(size, free)) return;
    }
    setLayout((l) => {
      if (l[overviewId] !== 'too-wide') return l;
      const { [overviewId]: _, ...rest } = l;
      return rest;
    });
  }, [overviewId, area, viewport]);
  useGrowth(area, overviewState === 'too-wide', refit);
  const onLayoutFailed = useCallback(
    (error: unknown) => {
      if (canvasId === null) return;
      fail(canvasId, 'Die Liste zeigt dieselben Verbindungen.', error);
    },
    [canvasId, fail],
  );

  // ------------------------------------------------------------ a link to what is gone
  // decided on a settled overview: a cached one may lack what came since (a refetch runs)
  const settled = net !== null && !overviewQ.isFetching;
  const missingProcess = settled && !pastMax && process !== null && !inOverview(process);
  const missingEdge =
    edgeKey !== null &&
    (pastMax ? focusNet !== null : settled) &&
    !edges.some((e) => e.key === edgeKey);
  const areaGone = settled && !pastMax && search.area !== undefined && folder === '';
  useEffect(() => {
    if (!areaGone) return;
    toast({ tone: 'info', title: NETWORK_TEXTS.goneArea });
    go({ area: undefined }, true);
  }, [areaGone, go]);
  useEffect(() => {
    if (missingProcess || focusMissing) {
      toast({ tone: 'info', title: NETWORK_TEXTS.goneProcess });
      go({ process: undefined, focus: undefined, edge: undefined, ...NO_ANALYSIS }, true);
    } else if (missingEdge) {
      toast({ tone: 'info', title: NETWORK_TEXTS.goneEdge });
      go({ edge: undefined }, true);
    }
  }, [missingProcess, focusMissing, missingEdge, go]);

  // ------------------------------------------------------------ selection
  const chooseProcess = (ref: string) => {
    setWholeAsked(null);
    go(
      wide
        ? { process: ref, edge: undefined, ...NO_ANALYSIS }
        : { process: ref, edge: undefined, focus: 1, view: undefined, ...NO_ANALYSIS },
    );
    if (!wide) sheet.setExpanded(false);
  };
  const chooseEdge = (key: string) => {
    go({ edge: key });
    if (!wide) sheet.setExpanded(true);
  };
  const onCanvasSelect = (picked: NetworkSelection) => {
    if (picked === null) {
      if (edgeKey) go({ edge: undefined });
      else if (process && !focusWanted) go({ process: undefined, ...NO_ANALYSIS });
    } else if (picked.kind === 'process') {
      setWholeAsked(null);
      // the analysis's own process again keeps it; another one takes it along
      go(
        picked.ref === process
          ? { edge: undefined }
          : { process: picked.ref, edge: undefined, ...NO_ANALYSIS },
      );
    } else go({ edge: picked.key });
  };
  const toWhole = () => {
    if (process !== null) setWholeAsked({ process, view: search.view });
    go({ focus: undefined, view: wide ? undefined : 'net' });
  };
  // once per „Ganzes Netz“ refused: `wholeAsked` is a new object each time it is asked for
  useEffect(() => {
    if (!wholeRefused || wholeAsked === null) return;
    toast({
      tone: 'info',
      title: folder ? NETWORK_TEXTS.areaTooWide : NETWORK_TEXTS.wholeTooWide,
    });
    go({ focus: 1, view: wholeAsked.view }, true);
  }, [wholeRefused, wholeAsked, folder, go]);
  /** The way back from a focus view to the overview: the whole network's, or the area's. */
  const whole = folder ? 'Zum Bereich' : 'Ganzes Netz';
  const wholeOffered =
    net !== null &&
    !offDrawing &&
    !pastMax &&
    !aboveCap &&
    overviewState !== 'too-wide' &&
    overviewState !== 'failed' &&
    !empty;

  // ------------------------------------------------------------ the analysis (§3.2, §3.3, §4.8)
  const node = process ? nodes.get(process) : undefined;
  const include = search.include ?? 'open';
  const impactAsked: ImpactQuery | null = useMemo(
    () =>
      process !== null && search.impact
        ? {
            process,
            direction: search.impact,
            depth: search.depth ?? DEFAULT_IMPACT_DEPTH,
            include,
          }
        : null,
    [process, search.impact, search.depth, include],
  );
  const pathsAsked: PathsQuery | null = useMemo(
    () =>
      process !== null && search.to !== undefined
        ? { from: process, to: search.to, maxHops: search.maxHops ?? DEFAULT_MAX_HOPS, include }
        : null,
    [process, search.to, search.maxHops, include],
  );
  // asked once the process is known on the map, so a gone one is said once, by the map
  const impactQ = useQuery({
    ...impactQuery(
      project,
      impactAsked ?? { process: '', direction: 'dependents', depth: 1, include },
    ),
    enabled: impactAsked !== null && node !== undefined,
  });
  const pathsQ = useQuery({
    ...pathsQuery(project, pathsAsked ?? { from: '', to: '', maxHops: 1, include }),
    enabled: pathsAsked !== null && node !== undefined,
  });
  const impact = impactAsked ? resultOf(impactQ, impactAsked) : null;
  const paths = pathsAsked ? resultOf(pathsQ, pathsAsked) : null;
  /** The path's target is not on the map, or the server knows it no more. */
  const missingTarget =
    pathsAsked !== null &&
    ((settled && !pastMax && !inOverview(pathsAsked.to)) ||
      (pathsQ.isError && isMissing(pathsQ.error)));
  const impactGone = impactAsked !== null && impactQ.isError && isMissing(impactQ.error);
  useEffect(() => {
    if (impactGone) {
      // the process itself is gone: the map's next answer drops it
      toast({ tone: 'info', title: NETWORK_TEXTS.goneProcess });
      go({ process: undefined, focus: undefined, edge: undefined, ...NO_ANALYSIS }, true);
    } else if (missingTarget) {
      toast({ tone: 'info', title: NETWORK_TEXTS.goneProcess });
      go({ to: undefined, maxHops: undefined, include: undefined }, true);
    }
  }, [impactGone, missingTarget, go]);
  /**
   * What the drawing marks: the answer the panel shows, while it shows it (`resultOf`), by the
   * answers' chunk, without which the panel shows none either.
   */
  const impactData = impactQ.isError ? undefined : impactQ.data?.answer;
  const pathsData = pathsQ.isError ? undefined : pathsQ.data?.answer;
  const { module: marks } = useAnswers(impactAsked !== null || pathsAsked !== null);
  const analysisMarks: NetworkAnalysisMarks | null = useMemo(() => {
    if (edgeKey !== null || marks === null) return null;
    if (impactAsked && impactData && !isReadTooLarge(impactData))
      return answers(impactData, impactAsked) ? marks.impactMarks(impactData) : null;
    if (pathsAsked && pathsData && !isReadTooLarge(pathsData))
      return answers(pathsData, pathsAsked) ? marks.pathMarks(pathsData) : null;
    return null;
  }, [edgeKey, impactAsked, impactData, pathsAsked, pathsData, marks]);
  /** What „Status“ and „Art“ take off the drawing of what the panel shows: the panel says so. */
  const hidden =
    drawing && hiddenLines > 0 ? hiddenText(hiddenLines, edgeKey !== null, wide) : null;
  const allNodes = useMemo(() => [...nodes.values()], [nodes]);
  const backFromAnalysis = () => go(NO_ANALYSIS);
  const onInclude = (accepted: boolean) => go({ include: accepted ? 'accepted' : undefined }, true);

  // ------------------------------------------------------------ the parts
  /**
   * The panel's process view is in sight, with its own „Ganzes Netz“: no floating one then. The
   * impact and paths views have none: the floating one stays.
   */
  const panelOffersWhole =
    node !== undefined &&
    edgeKey === null &&
    impactAsked === null &&
    pathsAsked === null &&
    (wide || sheet.expanded);
  const listedEdge = edgeKey ? edges.find((e) => e.key === edgeKey) : undefined;
  // An edge of an overview past MAX_NETWORK_MEMBERS lists no member: `?focus=` of its source
  // lists them (M5 §2.2).
  const needsMembers =
    listedEdge !== undefined &&
    listedEdge.type !== 'flow' &&
    listedEdge.relations.length === 0 &&
    edgeTotal(listedEdge) > 0;
  const membersQ = useQuery({
    ...networkQuery(project, listedEdge?.from ?? null),
    enabled: needsMembers,
  });
  const membersAnswer = needsMembers ? membersQ.data?.answer : undefined;
  const edge =
    membersAnswer && !isReadTooLarge(membersAnswer)
      ? (membersAnswer.edges.find((e) => e.key === edgeKey) ?? listedEdge)
      : listedEdge;

  // The panel's view changed and took the focused button with it (a row, „Zur Übersicht“): the
  // focus goes to the row of what was left when going back (to the process it was left from, or to
  // the overview), else to the new view's heading, so a keyboard user goes on in the panel instead
  // of at the top of the page.
  const panelView = edge
    ? `edge:${edge.key}`
    : node
      ? impactAsked
        ? `analysis:${analysisKey(impactAsked.direction, node.ref)}`
        : pathsAsked
          ? `analysis:${analysisKey('paths', node.ref)}`
          : `process:${node.ref}`
      : 'overview';
  const panelBody = useRef<HTMLDivElement>(null);
  const lastView = useRef<{ view: string; process: string | null } | null>(null);
  useEffect(() => {
    const before = lastView.current;
    lastView.current = { view: panelView, process };
    const body = panelBody.current;
    if (before === null || before.view === panelView || !body) return;
    const active = document.activeElement;
    if (active !== null && active !== document.body && active.isConnected) return;
    const left = before.view.slice(before.view.indexOf(':') + 1);
    const back = process === null || process === before.process;
    const row = [...body.querySelectorAll<HTMLElement>('[data-focus-key]')].find(
      (el) => back && el.dataset['focusKey'] === left,
    );
    (row ?? body.querySelector<HTMLElement>('[data-panel-heading]'))?.focus();
  }, [panelView, process]);
  // „Vorschläge prüfen (n)“ counts what the badge „Relationen“ counts (the project summary's
  // relations waiting for a decision), so the number is the same on every screen and does not
  // vanish past an overview bound, where the overview carries no edge.
  const summaryQ = useQuery({ ...projectSummaryQuery(project), enabled: can.canReview });
  const proposals = summaryQ.data?.reviewItems ?? 0;
  const shownNet = useMemo(
    () => (part ? shownNetwork(part.touching, filters, listMode) : null),
    [part, filters, listMode],
  );
  // „Liste“ under an area and a step keeps the connections touching a process of each (and the
  // search's)
  const rowsOf = useCallback(
    (f: NetworkFilters) =>
      listRows(edges, f, nameOf, q.trim() ? hits : undefined).filter((e) =>
        [areaRefs, stepRefs].every((refs) => !refs || refs.has(e.from) || refs.has(e.to)),
      ),
    [edges, nameOf, q, hits, areaRefs, stepRefs],
  );
  const rows = useMemo(() => rowsOf(filters), [rowsOf, filters]);

  const searchBox = (testId?: string, folded = false) => (
    <NetworkSearchBox
      value={q}
      onChange={(value) => {
        go({ q: value === '' ? undefined : value, shown: undefined }, true);
        // a phone's „Liste“: the hits show above it, folded while the sheet is expanded
        if (listMode) sheet.setExpanded(false);
      }}
      hits={hits}
      shared={shared}
      onPick={chooseProcess}
      pastMax={pastMax}
      list={listMode}
      within={[...(areaRefs ? ['im Bereich'] : []), ...(stepRefs ? ['auf dem Schritt'] : [])].join(
        ' und ',
      )}
      folded={folded || (listMode && !wide && sheet.expanded)}
      {...(testId ? { testId } : {})}
    />
  );
  const tooBigCard = !listMode && tooBig && !focusWanted;
  /**
   * „Bereich“ and the search stand in the panel; on a phone in the card in place of a drawing, but
   * only while the sheet is closed: an open one covers the card, and may be what leaves the drawing
   * no room.
   */
  const inPanel = wide || !tooBigCard || sheet.expanded;
  /**
   * An area chosen in the card takes the card away and „Bereich“ with it: its focus goes to the
   * sheet's handle, which names the area.
   */
  const inCard = useCallback(
    (select: HTMLSelectElement) => () => {
      if (document.activeElement === select)
        panelBody.current?.closest('aside')?.querySelector('button')?.focus();
    },
    [],
  );
  /** „Bereich“, `null` where no folder divides the processes. */
  const areaSelect =
    areas.length > 0 ? (
      <NativeSelect
        ref={inPanel ? null : inCard}
        size="sm"
        className="w-full"
        aria-label="Bereich"
        value={folder}
        onChange={(event) => {
          const next = event.target.value;
          // „Zurück“ leads from an area to the whole network and back; from one area to another
          // it replaces, as the arrow keys go through them all
          go({ area: next || undefined, shown: undefined }, folder !== '' && next !== '');
        }}
        data-testid="network-area-select"
      >
        <NativeSelectOption value="">Alle Bereiche</NativeSelectOption>
        {areas.map(([id, count]) => (
          <NativeSelectOption key={id} value={id}>
            {`${id}/ (${formatCount(count)})`}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    ) : null;
  const statusChip = (
    <StatusChip
      key="status"
      selected={filters.statuses}
      onChange={(next) =>
        go(
          { status: listParam(next, NETWORK_STATUS_ORDER, DEFAULT_STATUSES), shown: undefined },
          true,
        )
      }
    />
  );
  const typeChip = (
    <TypeChip
      key="types"
      types={types}
      selected={filters.types}
      onChange={(next) =>
        go({ types: listParam(next, EDGE_TYPE_ORDER, EDGE_TYPE_ORDER), shown: undefined }, true)
      }
    />
  );
  const viewSwitch = (
    <ViewSwitch
      key="view"
      list={listMode}
      netDisabled={failed && !focusWanted}
      onChange={(list) => go({ view: list ? 'list' : wide ? undefined : 'net' })}
    />
  );
  const chips = bare ? [] : wide ? [statusChip, typeChip, viewSwitch] : [viewSwitch];
  const more = bare ? null : (
    <NetworkMore
      link={new URL(href, window.location.origin).href}
      compact={!wide}
      unconnected={search.unconnected === 1}
      onUnconnected={
        overviewDrawable && !listMode && unconnected.length > 0
          ? (show) => go({ unconnected: show ? 1 : undefined }, true)
          : null
      }
    />
  );

  const cardText =
    folder && overviewState === 'too-wide' && !wide && sheet.expanded
      ? NETWORK_TEXTS.areaNoRoom
      : NO_DRAWING[folder ? 'area' : areaSelect ? 'areas' : 'network'][
          overviewState !== 'too-wide' ? 'big' : wide ? 'window' : 'screen'
        ];
  const emptyCard = empty && !focusWanted;
  const emptyText = bare
    ? NETWORK_TEXTS.noProcess
    : folder
      ? NETWORK_TEXTS.areaEmpty
      : NETWORK_TEXTS.empty;
  /** Beside a drawing, there or on its way: „Schritt“ and its notes speak of it only then. */
  const drawn = !listMode && (focusWanted ? !focusFailed : overviewDrawable);
  /** A process on the overview's drawing, on the strip only while it shows. */
  const onDrawing = (ref: string) =>
    onGraph.has(ref) || (search.unconnected === 1 && unconnected.some((n) => n.ref === ref));
  /** The step's processes on the map. */
  const stepOnMap = [...(stepRefs ?? [])].filter((ref) => nodes.has(ref));
  /**
   * The step has a process on the drawing, which „Schritt einpassen“ fits; the step applies only
   * while nothing is selected.
   */
  const stepDrawn = stepOnMap.some(onDrawing);
  /** An area's drawing without one of the step's processes keeps the area's look, not the step's. */
  const stepShows = drawn && (areaRefs === null || stepDrawn);
  const note =
    part && areaRefs && !listMode && overviewDrawable
      ? areaNote(part, hits.refs, stepOnMap, onDrawing, filters)
      : '';
  /**
   * What is selected on the drawing. A connection that an area's drawing lacks is not: the area
   * keeps its look, where every box would stand lit without it.
   */
  const selection: NetworkSelection = edgeKey
    ? areaRefs && !stepDrawn && drawingKind === 'overview' && !onGraph.has(edgeKey)
      ? null
      : { kind: 'edge', key: edgeKey }
    : process
      ? { kind: 'process', ref: process }
      : null;
  const fitLabel = selection === null && stepRefs ? 'Schritt einpassen' : 'Auswahl einpassen';
  const searchInPanel = inPanel && (wide || !listMode);
  const loading =
    overviewQ.isPending || (focusWanted && focusQ.isPending) || (drawing && layingOut);

  const counts =
    net === null || shownNet === null
      ? ''
      : networkCounts(areaRefs?.size ?? net.size.processes, shownNet);
  /** Under an area: what of the panel's view its drawing leaves out, `null` for nothing. */
  const areaLack = (): string | null => {
    if (!areaRefs || !drawing || !overviewDrawable) return null;
    const texts = NETWORK_TEXTS.areaLacks;
    if (drawingKind === 'focus')
      return offDrawing && search.focus !== 1 && !edgeKey ? texts.focus : null;
    if (edgeKey) return listedEdge?.live && !onGraph.has(edgeKey) ? texts.edge : null;
    // every process an answer reaches is an end of its connections, of which „Kein Weg“ has none
    if (impactAsked || pathsAsked)
      return [...(analysisMarks?.edges ?? [])].every((key) => onGraph.has(key))
        ? null
        : texts.analysis;
    // the connections the panel lists beside the drawing
    const lacking = edges.some(
      (e) =>
        (e.from === process || e.to === process) &&
        edgePasses(e, filters, false) &&
        !onGraph.has(e.key),
    );
    return lacking ? texts.process : null;
  };
  /**
   * In a process, edge or analysis view: where it lies on the chosen step, which gives way to it on
   * the drawing, and what an area's drawing leaves out of it.
   */
  const notes = (...refs: string[]) => {
    const lack = areaLack();
    return (
      <>
        {stepsCode && chosen && placed ? (
          <stepsCode.StepNote
            name={chosen.name}
            placed={placed}
            refs={refs}
            nameOf={nameOf}
            drawn={stepShows}
          />
        ) : null}
        {lack ? (
          <p className="text-sm" data-testid="network-area-lack">
            {lack}
          </p>
        ) : null}
      </>
    );
  };

  const panel =
    bare || shownNet === null ? null : (
      <CanvasPanel
        sheet={sheet}
        label="Prozessnetz: Details"
        summary={
          edge
            ? edgeSummary(edge, nameOf)
            : node
              ? node.name
              : // the collapsed sheet names the area and the step that narrow „Liste“ (S6)
                sheetSummary(
                  areaRefs && { name: folder, count: areaRefs.size },
                  chosen && placed && { name: chosen.name, count: stepOnMap.length },
                ) || counts
        }
        size="wide"
        testId="network-panel"
      >
        <div ref={panelBody} className="contents">
          {edge ? (
            <NetworkEdgeView
              project={project}
              edge={edge}
              nameOf={nameOf}
              nodeOf={(ref) => nodes.get(ref)}
              canReview={can.canReview}
              hidden={hidden}
              backLabel={node ? `Zurück zu „${node.name}“` : 'Zur Übersicht'}
              onBack={() => go({ edge: undefined })}
              onSelect={chooseProcess}
              process={search.process}
              map={mapStateOf(search)}
              note={notes(edge.from, edge.to)}
            />
          ) : node && impactAsked && impact ? (
            <NetworkImpactView
              node={node}
              direction={impactAsked.direction}
              include={include === 'accepted'}
              result={impact}
              edges={edges}
              nameOf={nameOf}
              list={listMode}
              hidden={hidden}
              note={notes(node.ref)}
              steps={hasSteps}
              onInclude={onInclude}
              onSelect={chooseProcess}
              onBack={backFromAnalysis}
            />
          ) : node && pathsAsked && paths ? (
            <NetworkPathsView
              node={node}
              to={pathsAsked.to}
              include={include === 'accepted'}
              result={paths}
              nameOf={nameOf}
              list={listMode}
              hidden={hidden}
              note={notes(node.ref)}
              steps={hasSteps}
              onInclude={onInclude}
              onBack={backFromAnalysis}
            />
          ) : node ? (
            <NetworkProcess
              // another process starts the view afresh: „Weg suchen“ closed, its search empty
              key={node.ref}
              actions={(picking) => (
                <AnalysisActions
                  node={node}
                  nodes={allNodes}
                  shared={shared}
                  list={listMode}
                  picking={picking}
                  onImpact={(direction) =>
                    go({ impact: direction, to: undefined, maxHops: undefined })
                  }
                  onPath={(to) => go({ to, impact: undefined, depth: undefined })}
                />
              )}
              project={project}
              node={node}
              note={notes(node.ref)}
              steps={hasSteps}
              map={mapStateOf(search)}
              edges={edges}
              filters={filters}
              list={listMode}
              nameOf={nameOf}
              focus={focusWanted && search.focus === 1}
              onFocus={tooBig || offDrawing || listMode ? null : () => go({ focus: 1 })}
              onWhole={wholeOffered ? toWhole : null}
              whole={whole}
              onSelectEdge={chooseEdge}
              onBack={() =>
                go({ process: undefined, edge: undefined, focus: undefined, ...NO_ANALYSIS })
              }
            />
          ) : (
            <NetworkOverview
              project={project}
              search={searchInPanel ? (folded) => searchBox(undefined, folded) : null}
              area={
                areaSelect && inPanel ? (
                  <Section title="Bereich">
                    {areaSelect}
                    {note ? (
                      <p className="text-xs text-muted-foreground" data-testid="network-area-note">
                        {note}
                      </p>
                    ) : null}
                  </Section>
                ) : null
              }
              steps={hasSteps}
              stepChosen={placed !== null}
              step={
                stepsFailed
                  ? () => (
                      <Section title="Schritt">
                        <div className="text-sm" data-testid="network-step-error">
                          <ErrorText error={chainQ.error ?? steps.error} />
                        </div>
                      </Section>
                    )
                  : stepsCode && chain
                    ? (picking) => (
                        <stepsCode.StepFilter
                          steps={chain.steps}
                          members={members ?? new Map()}
                          value={placed ? (search.step ?? null) : null}
                          nodeOf={(ref) => nodes.get(ref)}
                          shared={shared}
                          list={listMode}
                          drawn={stepShows}
                          folded={listMode && wide && hits.processes.length > 0}
                          picking={picking}
                          onChoose={(id) =>
                            go(
                              {
                                step: id ?? undefined,
                                from: id === search.step ? search.from : undefined,
                                shown: undefined,
                              },
                              true,
                            )
                          }
                          onSelect={chooseProcess}
                        />
                      )
                    : null
              }
              counts={counts}
              shown={shownNet}
              nodes={part?.nodes ?? []}
              shared={shared}
              proposals={proposals}
              canReview={can.canReview}
              unconnected={unconnected.length}
              list={listMode}
              hits={searchInPanel && hits.processes.length > 0}
              onSelect={chooseProcess}
            />
          )}
        </div>
      </CanvasPanel>
    );

  const listEmpty =
    net !== null && net.edges.length === 0 && !pastMax
      ? NETWORK_TEXTS.empty
      : pastMax && !focusNet
        ? 'Wähl einen Prozess, dann zeigt die Liste seine Verbindungen.'
        : nothingFits({
            search: q.trim() !== '',
            area: areaRefs !== null,
            step: stepRefs !== null,
            filters: rows.length === 0 && rowsOf(NO_FILTERS).length > 0,
          });

  return (
    <div className={BACKDROP} data-testid="network-page" data-view={listMode ? 'list' : 'net'}>
      <div
        ref={setArea}
        className={cn('absolute inset-x-0 top-0 isolate', wide && !bare && 'right-[468px]')}
        style={{ bottom: bare ? 0 : sheet.inset }}
        data-testid="network-area"
      >
        {overviewQ.isError ? (
          <StateCard testId="network-error">
            <Alert variant="destructive">
              <AlertTitle>Prozessnetz konnte nicht geladen werden</AlertTitle>
              <AlertDescription>
                <ErrorText error={overviewQ.error} />
              </AlertDescription>
            </Alert>
          </StateCard>
        ) : readTooLarge ? (
          <StateCard testId="network-read-too-large">
            <p>{readTooLargeText(readTooLarge.tooLarge)}</p>
            <p className="flex flex-wrap gap-3">
              <Link
                to="/projects/$project"
                params={{ project }}
                className="text-link hover:underline"
              >
                Übersicht
              </Link>
              <Link
                to="/projects/$project/relations"
                params={{ project }}
                className="text-link hover:underline"
              >
                Relationen
              </Link>
            </p>
          </StateCard>
        ) : listMode && !bare ? (
          <div
            className={cn('absolute inset-0 overflow-y-auto px-4 pb-6', wide ? 'pt-36' : 'pt-28')}
          >
            <div className="mx-auto flex max-w-5xl flex-col gap-4">
              {wide ? null : (
                <div className="flex flex-col gap-2" data-testid="network-phone-search">
                  {searchBox('network-search-top')}
                  <div className="flex flex-wrap gap-1.5">
                    {statusChip}
                    {typeChip}
                  </div>
                </div>
              )}
              <NetworkList
                project={project}
                stacked={!wide}
                rows={rows}
                filters={filters}
                nameOf={nameOf}
                shown={search.shown}
                onShownChange={(shown) => go({ shown }, true)}
                selectedKey={edgeKey}
                onSelectEdge={chooseEdge}
                unconnected={
                  stepRefs ? unconnected.filter((n) => stepRefs.has(n.ref)) : unconnected
                }
                shared={shared}
                onSelectProcess={chooseProcess}
                empty={listEmpty}
                noteOf={
                  stepsCode && placed ? (e) => stepsCode.stepRowNote(e, placed, nameOf) : undefined
                }
                notice={
                  failed ? (
                    <Alert data-testid="network-failed">
                      <AlertDescription>{NETWORK_TEXTS.failed}</AlertDescription>
                    </Alert>
                  ) : focusFailed ? (
                    <FocusError error={focusQ.error} />
                  ) : tooBig && pastMax && !focusNet ? (
                    <Alert>
                      <AlertDescription>{cardText}</AlertDescription>
                    </Alert>
                  ) : null
                }
              />
            </div>
          </div>
        ) : (
          <>
            {canvasView && drawing ? (
              <Suspense fallback={null}>
                <NetworkCanvas
                  ref={canvasRef}
                  view={canvasView}
                  filters={filters}
                  selection={selection}
                  hits={drawnHits}
                  analysis={analysisMarks}
                  step={areaRefs && !stepDrawn ? areaRefs : stepRefs}
                  area={areaRefs !== null && !stepDrawn && selection === null}
                  unconnected={search.unconnected === 1}
                  viewport={viewport}
                  label={CANVAS_LABEL}
                  onSelect={onCanvasSelect}
                  onLaidOut={onLaidOut}
                  onLayoutFailed={onLayoutFailed}
                  onHidden={setHiddenLines}
                />
              </Suspense>
            ) : null}
            {focusFailed ? (
              <StateCard testId="network-focus-error">
                <FocusError error={focusQ.error} />
              </StateCard>
            ) : null}
            {emptyCard ? (
              <StateCard testId="network-empty">
                <p>{emptyText}</p>
                {bare && can.canWrite ? (
                  <Link
                    to="/projects/$project/upload"
                    params={{ project }}
                    className="self-start text-link hover:underline"
                  >
                    Modelle hochladen
                  </Link>
                ) : null}
              </StateCard>
            ) : null}
            {tooBigCard ? (
              <StateCard testId="network-too-big">
                <p>{cardText}</p>
                {overviewState === 'too-wide' ? (
                  <button
                    type="button"
                    className="self-start text-link hover:underline"
                    onClick={() => go({ view: 'list' })}
                  >
                    Liste zeigen
                  </button>
                ) : null}
                {inPanel ? null : areaSelect}
                {inPanel ? null : searchBox('network-search-card')}
              </StateCard>
            ) : null}
            {drawing && !layingOut ? (
              <>
                <div
                  className="absolute right-4 bottom-4 z-30 flex flex-col gap-1 rounded-lg border bg-card p-1 shadow-sm"
                  role="group"
                  aria-label="Zoom"
                >
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Vergrößern"
                    onClick={() => canvas.current?.zoomIn()}
                  >
                    <ZoomInIcon />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Verkleinern"
                    onClick={() => canvas.current?.zoomOut()}
                  >
                    <ZoomOutIcon />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Einpassen"
                    title="Einpassen"
                    onClick={() => canvas.current?.fit()}
                  >
                    <MaximizeIcon />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={fitLabel}
                    title={fitLabel}
                    disabled={selection === null && !stepDrawn}
                    onClick={() => canvas.current?.fitSelection()}
                  >
                    <ScanSearchIcon />
                  </Button>
                </div>
                {drawingKind === 'focus' && wholeOffered && !panelOffersWhole ? (
                  <Button
                    variant="outline"
                    size="sm"
                    className="absolute bottom-4 left-4 z-30 bg-card"
                    onClick={toWhole}
                    data-testid="network-whole-floating"
                  >
                    <NetworkIcon data-icon="inline-start" />
                    {whole}
                  </Button>
                ) : null}
              </>
            ) : null}
          </>
        )}
        {loading && !overviewQ.isError ? <Loading /> : null}
      </div>

      <NetworkHeader
        wide={wide}
        project={project}
        projectName={info.data?.name ?? project}
        {...(search.from && search.step
          ? {
              area: {
                label: chosen?.name.trim() || 'Schritt',
                to: '/projects/$project/value-chain/steps/$elementId',
                elementId: search.step,
              },
            }
          : {})}
        chips={chips}
        more={more}
      />
      {panel}
      {/* what „Bereich“ shows, for a screen reader, beside the overview: its note, or the card */}
      <p className="sr-only" aria-live="polite" data-testid="network-area-status">
        {areaSelect && !listMode && panelView === 'overview'
          ? tooBigCard
            ? cardText
            : emptyCard
              ? emptyText
              : note
          : null}
      </p>
    </div>
  );
}
