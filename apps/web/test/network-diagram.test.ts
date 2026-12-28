import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createNetworkDiagram,
  type NetworkDiagram,
  type Picked,
} from '@/components/network/canvas/diagram';
import { drawingState, overviewDrawing } from '@/components/network/canvas/drawing';
import { filtersOf } from '@/lib/network';

import { networkEdge, networkMember, networkNode, processNetwork } from './support/fixtures';
import { withSvgGeometry } from './support/svg-geometry';

/**
 * The map's viewer with diagram-js itself (M5 §4.4), on the geometry `withSvgGeometry` adds to
 * jsdom: how far „−“ and the wheel zoom out, and what a press on „2×“ does. What shows, and where,
 * `e2e/network.spec.ts` checks in a browser.
 */

withSvgGeometry();

const [a, b] = [networkNode({ ref: 'a#P', name: 'A' }), networkNode({ ref: 'b#P', name: 'B' })];
const network = processNetwork(
  [a, b],
  [
    networkEdge({
      type: 'message',
      from: a.ref,
      to: b.ref,
      relations: ['rel_1', 'rel_2'].map((id) => networkMember({ id })),
    }),
  ],
);
const box = (ref: string, x: number) => ({ ref, x, y: 0, width: 220, height: 52 });
const drawing = overviewDrawing(
  network,
  {
    width: 640,
    height: 52,
    nodes: [box(a.ref, 0), box(b.ref, 420)],
    edges: [
      {
        key: network.edges[0]!.key,
        points: [
          { x: 220, y: 26 },
          { x: 420, y: 26 },
        ],
      },
    ],
  } as never,
  false,
  (name) => [name],
);

let least = 0.3;
let picked: Picked[] = [];
let diagram: NetworkDiagram;
let container: HTMLElement;
beforeEach(() => {
  least = 0.3;
  picked = [];
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800);
  container = document.createElement('div');
  document.body.append(container);
  diagram = createNetworkDiagram(
    container,
    (p) => picked.push(p),
    () => least,
  );
  const measure = (text: string) => text.length * 6;
  diagram.draw(drawing, measure, measure);
  diagram.apply(
    drawingState(drawing, network, { filters: filtersOf({}), selection: null, hits: new Set() }),
  );
});
afterEach(() => {
  diagram.destroy();
  container.remove();
  vi.restoreAllMocks();
});

const matrix = () => container.querySelector('.viewport')!.getAttribute('transform');
const count = () => container.querySelector<HTMLElement>('.analyzr-net-count')!;
const mouse = (on: EventTarget, type: string, x: number, y: number) =>
  on.dispatchEvent(
    new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y }),
  );

describe('the map’s viewer (§4.4)', () => {
  it('stops „−“ and the wheel at the drawing’s least zoom, diagram-js’ own 0.2 or not (N1)', () => {
    for (let i = 0; i < 12; i++) diagram.zoom(-1);
    expect(diagram.scale()).toBe(0.3);
    diagram.zoom(1);
    expect(diagram.scale()).toBeGreaterThan(0.3);
    const wheel = new WheelEvent('wheel', { deltaY: 900, ctrlKey: true, bubbles: true });
    for (let i = 0; i < 12; i++) container.querySelector('.djs-container')!.dispatchEvent(wheel);
    expect(diagram.scale()).toBe(0.3);
    // the least zoom of the moment: a focus view in a window that needs less
    least = 0.24;
    for (let i = 0; i < 4; i++) diagram.zoom(-1);
    expect(diagram.scale()).toBe(0.24);
  });

  it('picks „2×“’s edge on a click, and pans with a drag that starts on it (M6)', () => {
    expect(count().textContent).toBe('2×');
    mouse(count(), 'mousedown', 300, 300);
    mouse(count(), 'mouseup', 300, 300);
    mouse(count(), 'click', 300, 300);
    expect(picked).toEqual([{ kind: 'edge', id: 'edge-0' }]);
    expect(matrix()).toBeNull();

    // no text selection, which the browser would drag in place of the drawing from then on
    expect(mouse(count(), 'mousedown', 300, 300)).toBe(false);
    mouse(document, 'mousemove', 340, 330);
    mouse(document, 'mouseup', 340, 330);
    expect(matrix()).toBe('matrix(1,0,0,1,40,30)');
    // the pointer is still on „2×“, which moved along: the click after a drag picks nothing
    mouse(count(), 'click', 340, 330);
    expect(picked).toHaveLength(1);
    mouse(count(), 'click', 340, 330);
    expect(picked).toHaveLength(2);
  });
});
