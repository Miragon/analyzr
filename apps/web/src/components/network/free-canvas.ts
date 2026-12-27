import { NETWORK_FIT_INSET, type Box, type Viewport } from '@analyzr/contracts/network-layout';

import type { NetworkViewportKind } from './network-canvas-types';

/**
 * The part of the map's canvas the page's floating chrome leaves free (M5 §4.4, §4.9): the page
 * and the lazy canvas both decide by it whether an overview fits (`overviewFits` on
 * {@link freeViewport}), the canvas also where a fit centres the drawing ({@link fitArea}). Pure
 * and outside `canvas/`, so the page imports nothing of the canvas chunk but its lazy module.
 */

/**
 * Room the page's floating chrome takes over the canvas (px), beyond `NETWORK_FIT_INSET`: from
 * 1024 px the header card at the top left and the zoom buttons at the bottom right; below, the
 * header bar, the zoom buttons and „Ganzes Netz“ at the bottom left (`network-page.tsx`).
 */
export const CANVAS_CHROME: Readonly<
  Record<NetworkViewportKind, { top: number; right: number; bottom: number; left: number }>
> = {
  desktop: { top: 150, right: 48, bottom: 32, left: 0 },
  phone: { top: 76, right: 48, bottom: 40, left: 0 },
};

/** The part of a canvas `size` the chrome leaves free: where the drawing fits (with its inset). */
export function freeViewport(size: Viewport, viewport: NetworkViewportKind): Viewport {
  const c = CANVAS_CHROME[viewport];
  return {
    width: Math.max(0, size.width - c.left - c.right),
    height: Math.max(0, size.height - c.top - c.bottom),
  };
}

/** The free part's box in the canvas, inset by `NETWORK_FIT_INSET`: what a fit centres in. */
export function fitArea(size: Viewport, viewport: NetworkViewportKind): Box {
  const c = CANVAS_CHROME[viewport];
  const free = freeViewport(size, viewport);
  return {
    x: c.left + NETWORK_FIT_INSET,
    y: c.top + NETWORK_FIT_INSET,
    width: Math.max(1, free.width - 2 * NETWORK_FIT_INSET),
    height: Math.max(1, free.height - 2 * NETWORK_FIT_INSET),
  };
}
