import type { NetworkEdgeType, NetworkStatus, ProcessNetwork } from '@analyzr/client';

/**
 * The contract between the process network page and its lazy canvas chunk
 * (`canvas/network-canvas.tsx`, M5 §4.1): props in, events out, and an
 * imperative handle for the zoom buttons and the layout budget. Types only,
 * so the page never pulls diagram-js, elk-api, the ELK worker or the map's
 * CSS out of that chunk.
 */

/**
 * What the canvas draws (M5 §4.4):
 * - `overview`: the whole network, or a „Bereich“'s part of it with a
 *   `graphKey` of its own, laid out by ELK in a worker. The page sends one only
 *   within `NETWORK_OVERVIEW_CAP` and without `tooLarge`, so the canvas never
 *   lays out more than the cap.
 * - `focus`: `process` and its direct neighbours, the fixed layout of
 *   `focusLayout` (no ELK), over the `?focus=` answer.
 */
export type NetworkCanvasView =
  | { kind: 'overview'; network: ProcessNetwork }
  | { kind: 'focus'; network: ProcessNetwork; process: string };

/**
 * The page's breakpoint (`CANVAS_WIDE`, 1024 px): `desktop` draws the focus
 * view in three columns, `phone` in one stacked column (M5 §4.4, §4.7).
 */
export type NetworkViewportKind = 'desktop' | 'phone';

/**
 * The filters of „Status“ and „Art“ (M5 §4.5). They hide or dim and never
 * lay out again: the overview's layout covers every live edge. Abgelehnt
 * never draws (it applies in „Liste“ only), and „Im Modell“ edges follow
 * `types` alone.
 */
export interface NetworkCanvasFilters {
  statuses: ReadonlySet<NetworkStatus>;
  types: ReadonlySet<NetworkEdgeType>;
}

/**
 * How a process an analysis marks is reached (M5 §4.8): `holds` over „gilt“ (a solid outline),
 * `open` only over open relations (a tinted fill, never a dashed ring like a search hit). On a
 * path, `holds` where one of the paths through it needs no open relation.
 */
export type NetworkMarkLook = 'holds' | 'open';

export interface NetworkMark {
  /** The impact's distance, shown inside the box from zoom 0.3; `null` on a path. */
  distance: number | null;
  /** How it is reached; `null` for a path's target no path reaches („Kein Weg“). */
  look: NetworkMarkLook | null;
  /** The paths' target: „Ziel“ inside its box from zoom 0.3, a path found or not. */
  target: boolean;
}

/**
 * What the selected process's analysis marks (M5 §4.8), from its REST answer as the panel lists
 * it: the processes it reaches by ref, and the paths' target (the start, the selection, is never
 * one), and the edges it goes over by key (an impact's `via` edges, the paths' hops). The rest
 * of the drawing is dimmed, as the selection dims it.
 */
export interface NetworkAnalysisMarks {
  kind: 'impact' | 'paths';
  nodes: ReadonlyMap<string, NetworkMark>;
  edges: ReadonlySet<string>;
}

/** A selected process (its ref) or edge (its key `type|from|to`); `null` for none. */
export type NetworkSelection =
  { kind: 'process'; ref: string } | { kind: 'edge'; key: string } | null;

/** What a finished layout reports. */
export interface NetworkLaidOut {
  kind: NetworkCanvasView['kind'];
  /** The drawing's size at scale 1, in px. */
  width: number;
  height: number;
  /**
   * The scale at which the drawing fits the canvas element as it is now
   * (`fitScale` with `NETWORK_FIT_INSET`).
   */
  scale: number;
  /**
   * For `overview`: `overviewFits` on the canvas element's real size (S2's
   * rule, M5 §9 "S2 as delivered" D14). `false` makes the page show
   * „Das ganze Netz passt nicht in dieses Fenster. …“ instead of the drawing.
   * Always `true` for `focus`.
   */
  fits: boolean;
}

export interface NetworkCanvasProps {
  view: NetworkCanvasView;
  filters: NetworkCanvasFilters;
  selection: NetworkSelection;
  /**
   * The search hits (M5 §1.3, §4.5): refs of the processes, outlined and labelled below zoom
   * 0.3, and keys of the edges found by a message or signal name, drawn blue.
   */
  hits: ReadonlySet<string>;
  /**
   * „Prozesse ohne Verbindung zeigen“ (`?unconnected=1`): the overview's
   * processes with `connected` false as a strip below the drawing, „Ohne
   * Verbindung im Netz“, so the layout does not move (M5 §4.4).
   */
  unconnected: boolean;
  /** The selected process's impact or paths, while the panel shows them; else `null`. */
  analysis: NetworkAnalysisMarks | null;
  /**
   * „Schritt“ (M5 §4.5, S6): the refs of the processes the chosen step selects (an accepted,
   * proposed or held placement on it or on one of its sub-steps); `null` for „Alle Schritte“.
   * While `selection` is `null` the drawing dims every other process and every edge that touches
   * none of them, but no hit, without moving a node, and „Auswahl einpassen“ fits them; a
   * selection (the focus view and an analysis have one) dims by its own rule instead. A step hides
   * nothing: that the filters do. It adds no text and no overlay to the drawing.
   */
  step: ReadonlySet<string> | null;
  /**
   * `step` holds a „Bereich“'s processes instead of a step's (M5 §4.5): what it dims, the direct
   * neighbours around them, stays readable.
   */
  area: boolean;
  viewport: NetworkViewportKind;
  /** The drawing's accessible name: „Prozessnetz als Zeichnung; die Liste zeigt dasselbe“. */
  label: string;
  /** A click on a node or an edge, or on the empty canvas (`null`). */
  onSelect: (selection: NetworkSelection) => void;
  /**
   * The layout is drawn: once per `view` (a new answer with the same
   * `graphKey` keeps it). The page stops its layout budget here. A drawn
   * overview reports again, `fits` false, when a resize leaves it fitting
   * only below scale 0.3.
   */
  onLaidOut: (result: NetworkLaidOut) => void;
  /**
   * ELK rejected, or the drawing could not be built. The page shows the
   * danger toast and „Liste“ (M5 §4.9). Never called after `terminateWorker()`.
   */
  onLayoutFailed: (error: unknown) => void;
  /**
   * How many of the drawing's lines the filters hide of what the panel speaks of: the analysis's
   * edges, or the selected edge (0 or 1). At each change; a line the drawing never shows, as one to
   * a process behind „und n weitere“, is none.
   */
  onHidden: (lines: number) => void;
}

export interface NetworkCanvasHandle {
  /** „Einpassen“: the whole drawing in view. */
  fit(): void;
  /** „Auswahl einpassen“: the selection and its neighbours in view (no cut-off after `centerOn`). */
  fitSelection(): void;
  /** „+“ and „−“. */
  zoomIn(): void;
  zoomOut(): void;
  /**
   * elk-api's `terminateWorker()`: stops a layout still running. The page
   * calls it when the route unmounts and past `NETWORK_LAYOUT_BUDGET_MS`
   * (M5 §4.9); a layout's promise then never settles, so the canvas reports
   * neither `onLaidOut` nor `onLayoutFailed` for it. A later overview starts
   * a fresh worker.
   */
  terminateWorker(): void;
}
