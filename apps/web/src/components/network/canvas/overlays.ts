import type Overlays from 'diagram-js/lib/features/overlays/Overlays';
import type { Element } from 'diagram-js/lib/model/Types';

import { edgeLabelPoint, type Drawing, type DrawingState } from './drawing';

/**
 * The map's text overlays (M5 §4.4), `textContent` only as the chain's overlays do: „2×“ on an
 * edge that carries several relations under the filters, „2 offen“ on a process with open ends
 * (never 0), and below zoom 0.3 the names of the search hits, the selection and its neighbours
 * at 11 px (the boxes show no name there, decision 47; `network-canvas.css` shows these labels
 * only below 0.3). They keep their size at every zoom. A dimmed element has none: dimmed, 11 px
 * text would fall below 4.5:1, and the selection's own overlays are what the drawing is about
 * then. „2 offen“ comes after the name so it is drawn above it, and below 0.45 it sits fully
 * above the box, clear of the name on one line and of the label.
 */

/** The overlay type of the map, removed as a whole before every new state. */
export const OVERLAY_TYPE = 'analyzr-net';

function span(className: string, text: string): HTMLElement {
  const el = document.createElement('span');
  el.className = className;
  el.textContent = text;
  return el;
}

/** „2 offen“: open ends are counted, never shown as 0. */
export function openEndsText(count: number): string | null {
  return count > 0 ? `${count} offen` : null;
}

/** „2×“ on an edge with two or more relations under the filters. */
export function countText(count: number): string | null {
  return count >= 2 ? `${count}×` : null;
}

/** Adds the overlays of `state` to the drawn elements (`elementOf(id)`); returns the cleanup. */
export function applyOverlays(
  overlays: Overlays,
  drawing: Drawing,
  state: DrawingState,
  elementOf: (id: string) => Element | undefined,
): () => void {
  for (const node of drawing.nodes) {
    const element = elementOf(node.id);
    if (!element || state.dimmed.has(node.id)) continue;
    if (state.labelled.has(node.id)) {
      overlays.add(element, OVERLAY_TYPE, {
        position: { top: node.box.height / 2, left: node.box.width / 2 },
        html: span('analyzr-net-far-label', node.name),
        scale: false,
      });
    }
    const open = openEndsText(node.openEnds);
    if (open !== null) {
      overlays.add(element, OVERLAY_TYPE, {
        position: { top: 0, left: node.box.width - 8 },
        html: span('analyzr-net-badge', open),
        scale: false,
      });
    }
  }
  for (const edge of drawing.edges) {
    if (state.hidden.has(edge.id) || state.dimmed.has(edge.id)) continue;
    const text = countText(state.counts.get(edge.id) ?? 0);
    const at = edgeLabelPoint(edge.points);
    const element = elementOf(edge.id);
    if (text === null || at === null || !element) continue;
    // An overlay on a connection is placed from the top left of its waypoints' box.
    const left = at.x - Math.min(...edge.points.map((p) => p.x));
    const top = at.y - Math.min(...edge.points.map((p) => p.y));
    overlays.add(element, OVERLAY_TYPE, {
      position: { top, left },
      html: span('analyzr-net-count', text),
      scale: false,
    });
  }
  return () => overlays.remove({ type: OVERLAY_TYPE });
}
