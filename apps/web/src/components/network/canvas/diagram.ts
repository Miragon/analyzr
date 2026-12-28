import type { Box } from '@analyzr/contracts/network-layout';
import Diagram from 'diagram-js';
import type Canvas from 'diagram-js/lib/core/Canvas';
import type ElementFactory from 'diagram-js/lib/core/ElementFactory';
import type ElementRegistry from 'diagram-js/lib/core/ElementRegistry';
import type EventBus from 'diagram-js/lib/core/EventBus';
import type InteractionEvents from 'diagram-js/lib/features/interaction-events/InteractionEvents';
import OverlaysModule from 'diagram-js/lib/features/overlays';
import type Overlays from 'diagram-js/lib/features/overlays/Overlays';
import SelectionModule from 'diagram-js/lib/features/selection';
import type Selection from 'diagram-js/lib/features/selection/Selection';
import type { Element, ShapeLike } from 'diagram-js/lib/model/Types';
import MoveCanvasModule from 'diagram-js/lib/navigation/movecanvas';
import ZoomScrollModule from 'diagram-js/lib/navigation/zoomscroll';
import type ZoomScroll from 'diagram-js/lib/navigation/zoomscroll/ZoomScroll';

import type { Drawing, DrawingState } from './drawing';
import type { Measure } from './labels';
import { fitViewbox } from './layout';
import { createOverlayZoom } from './overlays';
import {
  NetworkRendererModule,
  createNameZoom,
  netOf,
  setLineStatus,
  type NetData,
} from './renderer';

/**
 * The map's diagram-js viewer (M5 §4.4): the renderer of `renderer.ts` and diagram-js' own
 * modules: overlays, `MoveCanvas` (drag to pan), `ZoomScroll` (wheel and the „+“ / „−“ steps)
 * and selection. diagram-js 15.30.1 has no touch pan and no pinch, and the map adds no touch
 * handling (§4.7): on a phone the drawing fits the screen and the zoom buttons are buttons.
 * Clicks are the map's own: a click on a process, an edge or its „2×“ picks it, one on the empty
 * canvas picks nothing; the page decides, and the selection comes back as `state.selected`. The
 * boxes' names follow the zoom (decisions 47 and 48, `createNameZoom`): two lines from 0.85, one line of
 * 11 px from 0.3 with the open ends as a tag inside the box, below it only the overlay labels of
 * the hits, the selection and its neighbours. The overlays are set again when the zoom crosses
 * 0.3 or 0.85: the tags and „2×“ at its places, „2 offen“ and „2×“ on its edge's middle, or that
 * „2×“ alone (`createOverlayZoom`).
 */

/** What a click picks: the element's id in the drawing (`node-<i>`, `edge-<i>`), or nothing. */
export type Picked = { kind: 'node' | 'edge'; id: string } | null;

export interface NetworkDiagram {
  /**
   * Replaces the drawing (no fit; see {@link fit}); `lineMeasure` measures a name on one line at
   * 11 px, `overlayMeasure` an overlay's text, a count tag's number and a text row's text, for
   * the zoom from 0.3 to 0.85, `nameMeasure` a name at 13 px (the two lines beside a distance tag).
   */
  draw(
    drawing: Drawing,
    lineMeasure: Measure,
    overlayMeasure: Measure,
    nameMeasure?: Measure,
  ): void;
  /**
   * Hidden, dimmed, hit and selected elements, what an analysis marks, the line statuses and
   * the overlays.
   */
  apply(state: DrawingState): void;
  /**
   * Fits `box` (in drawing coordinates) into `area` (in canvas px), never past scale 1 and
   * never below `min` (`fitViewbox`).
   */
  fit(box: Box, area: Box, min?: number): void;
  /** One of ZoomScroll's steps, around the canvas's centre, never below the least zoom. */
  zoom(direction: 1 | -1): void;
  /** The current zoom. */
  scale(): number;
  /** The container's size changed. */
  resized(): void;
  destroy(): void;
}

interface Services {
  canvas: Canvas;
  elementFactory: ElementFactory;
  elementRegistry: ElementRegistry;
  eventBus: EventBus;
  interactionEvents: InteractionEvents;
  overlays: Overlays;
  selection: Selection;
  zoomScroll: ZoomScroll;
}

type ModuleDeclaration = NonNullable<ConstructorParameters<typeof Diagram>[0]>['modules'];

/** A click this priority or above runs before diagram-js' own selection on click (1000). */
const CLICK_PRIORITY = 1500;

/**
 * Creates the viewer in `container`; `onPick` gets every click, `least` is the least zoom of what
 * is drawn (`leastZoom`).
 */
export function createNetworkDiagram(
  container: HTMLElement,
  onPick: (picked: Picked) => void,
  least: () => number,
): NetworkDiagram {
  const modules = [
    NetworkRendererModule,
    OverlaysModule,
    SelectionModule,
    MoveCanvasModule,
    ZoomScrollModule,
  ] as unknown as ModuleDeclaration;
  const diagram = new Diagram<Services>({ canvas: { container }, modules });
  const canvas = diagram.get('canvas');
  const registry = diagram.get('elementRegistry');
  const factory = diagram.get('elementFactory');
  const eventBus = diagram.get('eventBus');
  const interaction = diagram.get('interactionEvents');
  const overlays = diagram.get('overlays');
  const selection = diagram.get('selection');
  const zoomScroll = diagram.get('zoomScroll');

  let drawn: Drawing | null = null;
  let destroyed = false;

  // „−“ and the wheel both end in `canvas.zoom`: diagram-js stops them at 0.2, the map at the
  // drawing's own least zoom
  const zoomTo = canvas.zoom.bind(canvas);
  canvas.zoom = (scale, centre) =>
    zoomTo(typeof scale === 'number' ? Math.max(least(), scale) : scale, centre);

  // every change of the viewbox reports its scale
  const names = createNameZoom(container, (id) => registry.getGraphics(id) ?? undefined);
  const shown = createOverlayZoom(
    overlays,
    (id) => registry.get(id) as Element,
    (event, element) => interaction.triggerMouseEvent(event.type, event, element),
  );
  eventBus.on<{ viewbox: { scale: number } }>('canvas.viewbox.changed', ({ viewbox }) => {
    names.zoomed(viewbox.scale);
    shown.zoomed(viewbox.scale);
  });
  // The map's own clicks: before diagram-js' selection, which would toggle a selected element off.
  eventBus.on<{ element: Element }>('element.click', CLICK_PRIORITY, ({ element }) => {
    const data: NetData | undefined = netOf(element);
    if (element === canvas.getRootElement()) onPick(null);
    else if (data?.kind === 'node') onPick({ kind: 'node', id: element.id });
    else if (data?.kind === 'edge') onPick({ kind: 'edge', id: element.id });
    return false;
  });

  const markers = [
    'analyzr-net-hidden',
    'analyzr-net-dim',
    'analyzr-net-hit',
    'analyzr-net-holds',
    'analyzr-net-open',
    'analyzr-net-way',
  ] as const;

  return {
    draw(drawing, lineMeasure, measure, nameMeasure) {
      shown.drawn(drawing, measure);
      diagram.clear();
      const root = canvas.getRootElement();
      const shapes = new Map<string, ShapeLike>();
      for (const row of drawing.texts) {
        const shape = factory.createShape({
          id: row.id,
          ...row.box,
          net: { kind: 'text', text: row },
        });
        canvas.addShape(shape, root);
      }
      for (const node of drawing.nodes) {
        const shape = factory.createShape({
          id: node.id,
          ...node.box,
          net: { kind: 'node', node },
        });
        shapes.set(node.ref, canvas.addShape(shape, root));
      }
      for (const edge of drawing.edges) {
        const source = shapes.get(edge.from);
        const target = shapes.get(edge.to);
        if (!source || !target) continue;
        const connection = factory.createConnection({
          id: edge.id,
          waypoints: edge.points.map((p) => ({ x: p.x, y: p.y })),
          source: source as unknown as Element,
          target: target as unknown as Element,
          net: { kind: 'edge', edge, status: edge.status },
        });
        canvas.addConnection(connection, root);
      }
      drawn = drawing;
      names.drawn(drawing.nodes, drawing.texts, lineMeasure, measure, nameMeasure);
    },
    apply(next) {
      if (drawn === null) return;
      for (const element of registry.getAll() as ShapeLike[]) {
        const id = element.id;
        const data = netOf(element);
        if (data === undefined) continue;
        const look = next.marks.get(id)?.look;
        const on = {
          'analyzr-net-hidden': next.hidden.has(id),
          'analyzr-net-dim': next.dimmed.has(id),
          'analyzr-net-hit': next.hits.has(id),
          'analyzr-net-holds': look === 'holds',
          'analyzr-net-open': look === 'open',
          'analyzr-net-way': next.ways.has(id),
        };
        for (const marker of markers) {
          if (on[marker]) canvas.addMarker(element, marker);
          else canvas.removeMarker(element, marker);
        }
        if (data.kind === 'edge') {
          const status = next.status.get(id);
          if (status !== undefined && status !== data.status) {
            (element as unknown as { net: NetData }).net = { ...data, status };
            setLineStatus(registry.getGraphics(element).querySelector('.analyzr-net-line'), status);
          }
        }
      }
      const target = next.selected === null ? undefined : registry.get(next.selected);
      if (target) selection.select(target);
      else selection.select(null);
      names.marked(next.marks, next.analysed);
      shown.applied(next);
    },
    fit(box, area, min = 0) {
      if (box.width <= 0 && box.height <= 0) return;
      const { x, y, width, height } = fitViewbox(box, area, canvas.getSize(), min);
      canvas.viewbox({ x, y, width, height });
    },
    zoom(direction) {
      const { width, height } = canvas.getSize();
      zoomScroll.stepZoom(direction, { x: width / 2, y: height / 2 });
    },
    scale() {
      return canvas.viewbox().scale;
    },
    resized() {
      if (!destroyed) canvas.resized();
    },
    destroy() {
      destroyed = true;
      shown.clear();
      diagram.destroy();
    },
  };
}
