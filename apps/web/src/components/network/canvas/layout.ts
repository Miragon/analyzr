import {
  FOCUS_GROUP_CAP,
  FOCUS_MIN_SCALE,
  NETWORK_FIT_INSET,
  NETWORK_GEOMETRY_VERSION,
  NETWORK_NODE_HEIGHT,
  NETWORK_NODE_WIDTH,
  fitScale,
  focusLayout,
  layoutNetwork,
  type Box,
  type ElkLayouter,
  type FocusLayout,
  type LayoutNetwork,
  type NetworkGeometry,
  type Viewport,
} from '@analyzr/contracts/network-layout';

import type { NetworkViewportKind } from '../network-canvas-types';

/**
 * The map's layout rules in the browser (M5 §4.4, §4.9, §2.8), without diagram-js and without
 * ELK itself (`elk.ts` passes elk-api in): the overview's layouter with its cache and
 * `terminateWorker()`, the focus view's choice of columns or the stacked column by the canvas,
 * the strip „Ohne Verbindung im Netz“ and the part of the canvas the floating chrome leaves free.
 * Every geometry comes from `@analyzr/contracts/network-layout` (S2).
 */

// ---------------------------------------------------------------- the overview's layouter

/** What the layouter needs of elk-api's `ELK`: a layout, and stopping its worker. */
export interface ElkWorker extends ElkLayouter {
  terminateWorker(): void;
}

/** An overview to lay out: the answer's nodes and edges with its `graphKey` (§2.8). */
export interface KeyedNetwork extends LayoutNetwork {
  readonly graphKey: string;
}

/**
 * The layout cache's key (§2.8, S2 D15): `graphKey` says what is laid out, the elkjs version and
 * `NETWORK_GEOMETRY_VERSION` how (ELK itself, its options, the node size, the input's order and
 * the step to absolute geometry). Only a change of one of them lays out again.
 */
export function layoutCacheKey(graphKey: string, elkjsVersion: string): string {
  return `${graphKey} elkjs@${elkjsVersion} geometry@${NETWORK_GEOMETRY_VERSION}`;
}

export interface OverviewLayouter {
  /**
   * The overview's geometry: from the cache, from a layout of the same key already running, or
   * from a new layout in the worker (started on first use). After {@link terminate} the
   * promise of a layout that was running never settles.
   */
  layout(network: KeyedNetwork): Promise<NetworkGeometry>;
  /** The cached geometry of `graphKey`, if any. */
  cached(graphKey: string): NetworkGeometry | undefined;
  /**
   * elk-api's `terminateWorker()` (§4.9): stops a layout still running, drops what was waiting
   * for it, and lets the next layout start a fresh worker. Cached geometries stay.
   */
  terminate(): void;
  /** Whether a worker is running (started and not terminated). */
  running(): boolean;
}

/** Overviews kept per page session: a project and a few of its earlier graphs. */
export const LAYOUT_CACHE_SIZE = 8;

/**
 * The overview's layouter over workers from `make` (elk-api with the ELK worker, `elk.ts`), with
 * a least-recently-used cache of {@link LAYOUT_CACHE_SIZE} geometries keyed by
 * {@link layoutCacheKey}. It lives in memory, in the module that creates it, so for the page
 * session: a reload, or a new tab, lays out again.
 */
export function createLayouter(
  make: () => ElkWorker,
  elkjsVersion: string,
  capacity: number = LAYOUT_CACHE_SIZE,
): OverviewLayouter {
  const done = new Map<string, NetworkGeometry>();
  const pending = new Map<string, Promise<NetworkGeometry>>();
  let worker: ElkWorker | null = null;
  /** Moves on with every `terminate()`: a layout of an earlier generation never settles. */
  let generation = 0;

  const remember = (key: string, geometry: NetworkGeometry) => {
    done.delete(key);
    done.set(key, geometry);
    while (done.size > capacity) {
      const oldest = done.keys().next().value;
      if (oldest === undefined) break;
      done.delete(oldest);
    }
  };

  return {
    layout(network) {
      const key = layoutCacheKey(network.graphKey, elkjsVersion);
      const hit = done.get(key);
      if (hit) {
        remember(key, hit);
        return Promise.resolve(hit);
      }
      const running = pending.get(key);
      if (running) return running;
      try {
        worker ??= make();
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
      const elk = worker;
      const started = generation;
      const promise = new Promise<NetworkGeometry>((resolve, reject) => {
        layoutNetwork(elk, network).then(
          (geometry) => {
            if (started !== generation) return;
            pending.delete(key);
            remember(key, geometry);
            resolve(geometry);
          },
          (error: unknown) => {
            if (started !== generation) return;
            pending.delete(key);
            reject(error instanceof Error ? error : new Error(String(error)));
          },
        );
      });
      pending.set(key, promise);
      return promise;
    },
    cached(graphKey) {
      return done.get(layoutCacheKey(graphKey, elkjsVersion));
    },
    terminate() {
      generation += 1;
      pending.clear();
      worker?.terminateWorker();
      worker = null;
    },
    running() {
      return worker !== null;
    },
  };
}

// ---------------------------------------------------------------- the free canvas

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

// ---------------------------------------------------------------- the focus view

/** Which focus layout a canvas got (M5 §9 "S4 as delivered"). */
export type FocusRule = 'columns' | 'stacked' | 'stacked-capped';

/**
 * The focus view of `process` for a canvas (M5 §4.4; S2's hand-over): below 1024 px the stacked
 * column with its cap of 4 per group. From 1024 px the first of these that fits the free canvas
 * at `FOCUS_MIN_SCALE` (0.8): three columns with the cap of 10; the stacked column with the cap
 * of 10; else the stacked column with the cap of 4, the most compact one (G6 holds it at 0.8 on
 * 390 × 700). Three full columns are 948 px wide and need a window of about 1230 px beside the
 * panel; a narrower one gets a readable column instead of three columns at 0.58. `null` when
 * `process` is not in the answer.
 */
export function chooseFocusLayout(
  network: LayoutNetwork,
  process: string,
  viewport: NetworkViewportKind,
  free: Viewport,
): { layout: FocusLayout; rule: FocusRule } | null {
  if (viewport === 'phone') {
    const layout = focusLayout(network, process, 'phone', FOCUS_GROUP_CAP.phone);
    return layout ? { layout, rule: 'stacked-capped' } : null;
  }
  const columns = focusLayout(network, process, 'desktop', FOCUS_GROUP_CAP.desktop);
  if (columns === null) return null;
  if (fitScale(columns, free) >= FOCUS_MIN_SCALE) return { layout: columns, rule: 'columns' };
  const stacked = focusLayout(network, process, 'phone', FOCUS_GROUP_CAP.desktop);
  if (stacked && fitScale(stacked, free) >= FOCUS_MIN_SCALE) {
    return { layout: stacked, rule: 'stacked' };
  }
  const capped = focusLayout(network, process, 'phone', FOCUS_GROUP_CAP.phone);
  return capped ? { layout: capped, rule: 'stacked-capped' } : null;
}

// ---------------------------------------------------------------- the strip

/** Spacing of the strip „Ohne Verbindung im Netz“ (px), as ELK's padding and node spacing. */
export const STRIP_SPACING = { padding: 24, gap: 18, header: 24, section: 32 } as const;

export interface StripLayout {
  /** The header row „Ohne Verbindung im Netz“. */
  readonly header: Box;
  /** One box per process, in the order given, rows from the left. */
  readonly boxes: readonly Box[];
  /** The drawing's height with the strip. */
  readonly bottom: number;
  /** The drawing's width with the strip. */
  readonly width: number;
}

/**
 * The strip of `count` processes without a connection below a drawing `size` (M5 §4.4): rows as
 * wide as the drawing (at least one box), below it, so the drawing above does not move.
 */
export function stripLayout(size: Viewport, count: number): StripLayout {
  const s = STRIP_SPACING;
  const step = NETWORK_NODE_WIDTH + s.gap;
  const perRow = Math.max(1, Math.floor((size.width - 2 * s.padding + s.gap) / step));
  const top = size.height + (size.height > 0 ? s.section : s.padding);
  const header = { x: s.padding, y: top, width: NETWORK_NODE_WIDTH, height: s.header };
  const first = top + s.header + 12;
  const boxes = Array.from({ length: count }, (_, i) => ({
    x: s.padding + (i % perRow) * step,
    y: first + Math.floor(i / perRow) * (NETWORK_NODE_HEIGHT + s.gap),
    width: NETWORK_NODE_WIDTH,
    height: NETWORK_NODE_HEIGHT,
  }));
  const rows = Math.ceil(count / perRow);
  const bottom =
    (count === 0 ? top + s.header : first + rows * NETWORK_NODE_HEIGHT + (rows - 1) * s.gap) +
    s.padding;
  const width = Math.max(size.width, s.padding * 2 + Math.min(count, perRow) * step - s.gap);
  return { header, boxes, bottom, width };
}
