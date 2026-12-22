import { compareNames } from '@analyzr/contracts/network-layout';
import { cn } from 'cn';
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';

import type { NetworkCanvasHandle, NetworkCanvasProps } from '../network-canvas-types';

/**
 * PLACEHOLDER (M5 S4 stage 1): stands in for the process network canvas until
 * stage 2 builds the real one here (a diagram-js viewer with its own renderer,
 * the ELK worker through elk-api, the layout cache by `graphKey`, the focus
 * view of `focusLayout` and the map's CSS under `.analyzr-net`, M5 §4.4 and
 * §5). It keeps the contract of `../network-canvas-types.ts` only: the nodes
 * as buttons in name order, no geometry, no worker, and every view reported
 * as laid out and fitting at once. Nothing else may import this module; the
 * page loads it through `React.lazy`.
 */
const NetworkCanvas = forwardRef<NetworkCanvasHandle, NetworkCanvasProps>(
  function NetworkCanvas(props, ref) {
    const { view, onLaidOut, selection, hits, label, onSelect } = props;
    const reported = useRef<string | null>(null);

    useImperativeHandle(
      ref,
      (): NetworkCanvasHandle => ({
        fit: () => undefined,
        fitSelection: () => undefined,
        zoomIn: () => undefined,
        zoomOut: () => undefined,
        terminateWorker: () => undefined,
      }),
      [],
    );

    const identity =
      view.kind === 'focus'
        ? `focus:${view.network.graphKey}:${view.process}`
        : `overview:${view.network.graphKey}`;
    useEffect(() => {
      if (reported.current === identity) return;
      reported.current = identity;
      onLaidOut({ kind: view.kind, width: 0, height: 0, scale: 1, fits: true });
    }, [identity, onLaidOut, view.kind]);

    const shown = view.network.nodes.filter(
      (n) =>
        view.kind === 'focus' ||
        view.network.edges.some((e) => e.live && (e.from === n.ref || e.to === n.ref)),
    );
    const nodes = [...shown].sort((a, b) => compareNames(a.name, b.name));
    const selected = selection?.kind === 'process' ? selection.ref : null;
    return (
      <div
        role="group"
        aria-label={label}
        className="absolute inset-0 overflow-auto p-4 pt-40"
        onClick={(event) => {
          if (event.target === event.currentTarget) onSelect(null);
        }}
        data-testid="network-canvas-placeholder"
      >
        <div className="flex flex-wrap gap-2">
          {nodes.map((n) => (
            <button
              key={n.ref}
              type="button"
              aria-pressed={selected === n.ref}
              onClick={() => onSelect({ kind: 'process', ref: n.ref })}
              className={cn(
                'w-[220px] rounded-md border bg-card px-3 py-2 text-left text-sm',
                hits.has(n.ref) && 'outline-2 outline-offset-2 outline-primary',
                selected === n.ref && 'border-primary',
              )}
            >
              {n.name}
            </button>
          ))}
        </div>
      </div>
    );
  },
);

export default NetworkCanvas;
