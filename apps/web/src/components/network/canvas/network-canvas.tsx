import 'diagram-js/assets/diagram-js.css';
// diagram-js' own look, kept after the chain page loaded the renderer's global CD theme (M5 §5)
import './network-reset.css';
import './network-canvas.css';

import type { ProcessNetwork } from '@analyzr/client';
import { fitScale, type NetworkGeometry, type Viewport } from '@analyzr/contracts/network-layout';
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';

import { fitArea, freeViewport } from '../free-canvas';
import type {
  NetworkCanvasHandle,
  NetworkCanvasProps,
  NetworkSelection,
  NetworkViewportKind,
} from '../network-canvas-types';
import { createNetworkDiagram, type NetworkDiagram, type Picked } from './diagram';
import {
  boxAround,
  drawingState,
  drawnOverviewFits,
  focusDrawing,
  leastZoom,
  overviewDrawing,
  type Drawing,
  type DrawingState,
} from './drawing';
import { networkLayouter } from './elk';
import {
  LABEL_PX,
  LINE_FONT_CSS,
  NAME_FONT_CSS,
  OVERLAY_FONT_CSS,
  textMeasure,
  wrapName,
  type Measure,
} from './labels';
import { chooseFocusLayout } from './layout';

/**
 * The process network canvas (M5 §4.4), the lazy chunk the page loads with `React.lazy`: the
 * only module that imports diagram-js, elk-api, the ELK worker and the map's CSS
 * (`@analyzr/contracts/network-layout` also feeds the page's rules). It keeps the contract of
 * `../network-canvas-types.ts`:
 * - `overview`: S2's ELK layout in a worker (`elk.ts`), from the layout cache when `graphKey`,
 *   the elkjs version and `NETWORK_GEOMETRY_VERSION` are the same; drawn only when it fits the
 *   free canvas at 0.3 (`overviewFits`), else reported as not fitting and not drawn. A resize
 *   that makes a drawn overview fit only below 0.3 reports it again as not fitting (decision 46
 *   (2): an overview whenever it fits at 0.3); the page asks for it again when its area grows.
 * - `focus`: S2's `focusLayout`, no ELK, in three columns or the stacked column by the canvas
 *   (`chooseFocusLayout`).
 * Each view reports once (`onLaidOut` or `onLayoutFailed`); a new answer with the same
 * `graphKey`, or the strip „Ohne Verbindung im Netz“, draws again without moving the view.
 * Filters, the selection, the search, the selected process's impact or paths and the chosen step
 * only restyle (`drawingState`), never lay out again; a „Bereich“ is a view of its own (its
 * `graphKey`), whose neighbours dim as under a step, but readable (`data-area`). The zoom changes
 * only how the boxes show their names, the text rows' size and where the overlays sit
 * (`diagram.ts`, decisions 47 and 48). The overview never goes below 0.3, by a fit of its whole
 * („Einpassen“, and when it is first drawn; `fitViewbox`) or by hand (`leastZoom`): only the strip
 * „Ohne Verbindung im Netz“ can need less, and it then runs on below the canvas. A focus view stops
 * there too, or at its fit in a window so small that it needs less.
 */

/** The id of what is drawn: a new one reports again and fits the view. */
function identityOf(props: NetworkCanvasProps): string {
  const { view, viewport } = props;
  return view.kind === 'focus'
    ? `focus:${view.network.graphKey}:${view.process}:${viewport}`
    : `overview:${view.network.graphKey}:${viewport}`;
}

/** The size of the canvas element. */
function sizeOf(el: HTMLElement): Viewport {
  return { width: el.clientWidth, height: el.clientHeight };
}

/**
 * Waits (briefly) for the name's font, so the names wrap and cut, and the overlays are placed,
 * as they will render.
 */
async function fontsReady(): Promise<void> {
  const fonts = typeof document === 'undefined' ? undefined : document.fonts;
  if (typeof fonts?.load !== 'function') return;
  try {
    await Promise.race([
      Promise.all([
        fonts.load(NAME_FONT_CSS),
        fonts.load(LINE_FONT_CSS),
        fonts.load(OVERLAY_FONT_CSS),
      ]),
      new Promise((resolve) => setTimeout(resolve, 1000)),
    ]);
  } catch {
    // a font that does not load leaves the fallback font, measured as it renders
  }
}

interface Drawn {
  drawing: Drawing;
  network: ProcessNetwork;
  identity: string;
  viewport: NetworkViewportKind;
  /** An overview's ELK geometry, without the strip: whether it fits is decided on it alone. */
  geometry: NetworkGeometry | null;
}

const NetworkCanvas = forwardRef<NetworkCanvasHandle, NetworkCanvasProps>(
  function NetworkCanvas(props, ref) {
    const { view, filters, selection, hits, analysis, step, area } = props;
    const { unconnected, viewport, label } = props;
    const host = useRef<HTMLDivElement>(null);
    const diagram = useRef<NetworkDiagram | null>(null);
    const latest = useRef(props);
    useEffect(() => {
      latest.current = props;
    });
    const [drawn, setDrawn] = useState<Drawn | null>(null);
    const drawnRef = useRef<Drawn | null>(null);
    const stateRef = useRef<DrawingState | null>(null);
    /** The view that has reported (`onLaidOut` or `onLayoutFailed`). */
    const reported = useRef<string | null>(null);
    const measure = useRef<Measure | null>(null);
    /** A name on one line at 11 px, for the zoom from 0.3 to 0.85 (decisions 47 and 48). */
    const lineMeasure = useRef<Measure | null>(null);
    /** An overlay's text, to place „2×“ and size the count tags from 0.3 to 0.85. */
    const overlayMeasure = useRef<Measure | null>(null);
    /** Moves when a resize changes the focus view's layout (columns against the column). */
    const [relayout, setRelayout] = useState(0);
    const identity = identityOf(props);
    /** The least zoom of what is drawn, on the canvas as it is now. */
    const least = useCallback(() => {
      const el = host.current;
      const current = drawnRef.current;
      if (!el || !current) return 0;
      return leastZoom(current.drawing, freeViewport(sizeOf(el), current.viewport));
    }, []);
    /** Styles what is drawn by the filters, the selection, the search and the analysis now. */
    const restyle = useCallback(({ drawing, network }: Drawn) => {
      const state = drawingState(drawing, network, latest.current);
      stateRef.current = state;
      diagram.current?.apply(state);
      latest.current.onHidden(state.lacking);
    }, []);

    // One viewer per mount; clicks go to the page as a selection.
    useEffect(() => {
      const el = host.current;
      if (!el) return;
      const pick = (picked: Picked) => {
        const current = drawnRef.current?.drawing;
        let next: NetworkSelection = null;
        if (picked?.kind === 'node') {
          const node = current?.nodes.find((n) => n.id === picked.id);
          if (node) next = { kind: 'process', ref: node.ref };
        } else if (picked?.kind === 'edge') {
          const edge = current?.edges.find((e) => e.id === picked.id);
          if (edge) next = { kind: 'edge', key: edge.key };
        }
        latest.current.onSelect(next);
      };
      const created = createNetworkDiagram(el, pick, least);
      diagram.current = created;
      return () => {
        created.destroy();
        diagram.current = null;
      };
    }, [least]);

    // Lay out (overview) or place (focus), draw, and report once per view.
    useEffect(() => {
      let cancelled = false;
      const run = async () => {
        await fontsReady();
        const el = host.current;
        const d = diagram.current;
        if (cancelled || !el || !d) return;
        measure.current ??= textMeasure();
        lineMeasure.current ??= textMeasure(LINE_FONT_CSS, LABEL_PX);
        overlayMeasure.current ??= textMeasure(OVERLAY_FONT_CSS, LABEL_PX);
        const m = measure.current;
        const wrap = (name: string) => wrapName(name, m);
        const first = reported.current !== identity;
        let drawing: Drawing;
        let free: Viewport;
        let laidOut: NetworkGeometry | null = null;
        if (view.kind === 'overview') {
          const geometry = await networkLayouter.layout(view.network);
          laidOut = geometry;
          if (cancelled) return;
          // after the wait: the panel's sheet may have closed or opened meanwhile
          free = freeViewport(sizeOf(el), viewport);
          drawing = overviewDrawing(view.network, geometry, unconnected, wrap);
          if (!drawnOverviewFits(geometry, free)) {
            // not drawn: the page shows „Das Netz ist zu groß …“ instead
            if (first) {
              reported.current = identity;
              latest.current.onLaidOut({
                kind: 'overview',
                width: geometry.width,
                height: geometry.height,
                scale: fitScale(geometry, free),
                fits: false,
              });
            }
            return;
          }
        } else {
          free = freeViewport(sizeOf(el), viewport);
          const chosen = chooseFocusLayout(view.network, view.process, viewport, free);
          if (chosen === null) throw new Error('Den Prozess gibt es im Umfeld nicht.');
          drawing = focusDrawing(view.network, chosen.layout, chosen.rule, wrap);
        }
        d.draw(drawing, lineMeasure.current, overlayMeasure.current, m);
        const next = { drawing, network: view.network, identity, viewport, geometry: laidOut };
        drawnRef.current = next;
        // at once: no frame shows a line the filters hide
        restyle(next);
        setDrawn(next);
        if (first) {
          d.fit(
            { x: 0, y: 0, width: drawing.width, height: drawing.height },
            fitArea(sizeOf(el), viewport),
            least(),
          );
          reported.current = identity;
          latest.current.onLaidOut({
            kind: drawing.kind,
            width: drawing.width,
            height: drawing.height,
            scale: fitScale(drawing, free),
            fits: true,
          });
        }
      };
      run().catch((error: unknown) => {
        if (cancelled || reported.current === identity) return;
        reported.current = identity;
        latest.current.onLayoutFailed(error);
      });
      return () => {
        cancelled = true;
      };
      // `view` is read with its identity and its answer (`view.network`)
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [identity, view.network, unconnected, relayout]);

    // Filters, the selection, the search, an analysis and a step restyle what is drawn.
    useEffect(() => {
      if (drawn) restyle(drawn);
    }, [restyle, drawn, filters, selection, hits, analysis, step, area]);

    // The container changes size with the window and the panel's sheet: diagram-js must know, a
    // focus view may switch between three columns and the stacked column, and an overview that
    // now fits only below 0.3 is reported as not fitting (its geometry is at hand: no layout).
    useEffect(() => {
      const el = host.current;
      if (!el || typeof ResizeObserver === 'undefined') return;
      let size: string | null = null;
      const observer = new ResizeObserver(() => {
        const now = sizeOf(el);
        const next = `${now.width}x${now.height}`;
        const changed = size !== null && next !== size;
        size = next;
        if (!changed) return;
        diagram.current?.resized();
        const current = drawnRef.current;
        const { view: v } = latest.current;
        if (
          current?.geometry &&
          v.kind === 'overview' &&
          current.identity === identityOf(latest.current)
        ) {
          const free = freeViewport(now, current.viewport);
          if (!drawnOverviewFits(current.geometry, free)) {
            latest.current.onLaidOut({
              kind: 'overview',
              width: current.geometry.width,
              height: current.geometry.height,
              scale: fitScale(current.geometry, free),
              fits: false,
            });
          }
          return;
        }
        if (current?.drawing.kind !== 'focus' || v.kind !== 'focus') return;
        const rule = chooseFocusLayout(
          v.network,
          v.process,
          current.viewport,
          freeViewport(now, current.viewport),
        )?.rule;
        if (rule !== undefined && rule !== current.drawing.rule) setRelayout((n) => n + 1);
      });
      observer.observe(el);
      return () => observer.disconnect();
    }, []);

    useImperativeHandle(ref, (): NetworkCanvasHandle => {
      const fitTo = (box: { x: number; y: number; width: number; height: number } | null) => {
        const el = host.current;
        const d = diagram.current;
        const current = drawnRef.current;
        if (!el || !d || !current) return;
        const whole = { x: 0, y: 0, width: current.drawing.width, height: current.drawing.height };
        d.fit(box ?? whole, fitArea(sizeOf(el), current.viewport), box ? 0 : least());
      };
      return {
        fit: () => fitTo(null),
        fitSelection: () => {
          const current = drawnRef.current;
          const state = stateRef.current;
          fitTo(current && state ? boxAround(current.drawing, state.around) : null);
        },
        zoomIn: () => diagram.current?.zoom(1),
        zoomOut: () => diagram.current?.zoom(-1),
        terminateWorker: () => networkLayouter.terminate(),
      };
    }, [least]);

    return (
      <div
        ref={host}
        className="analyzr-net absolute inset-0"
        role="group"
        aria-label={label}
        data-testid="network-canvas"
        data-view={view.kind}
        data-area={area ? '' : undefined}
        data-drawn={drawn?.identity === identity ? 'true' : 'false'}
        data-rule={drawn?.drawing.rule ?? undefined}
      />
    );
  },
);

export default NetworkCanvas;
