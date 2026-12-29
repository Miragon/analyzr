import { act, render, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import NetworkCanvas from '../src/components/network/canvas/network-canvas';
import type {
  NetworkCanvasHandle,
  NetworkCanvasProps,
} from '../src/components/network/network-canvas-types';
import { networkEdge, networkMember, networkNode, processNetwork } from './support/fixtures';

/**
 * The canvas chunk's own logic with a stand-in diagram and a stand-in ELK (diagram-js needs a
 * browser's SVG geometry, the worker a browser): each view reports once, an overview that does
 * not fit is reported and not drawn, a failing layout reports as failed, a new answer redraws
 * without fitting again, filters restyle without a new layout, a click selects, and the
 * handle's `terminateWorker` ends the worker so its layout never settles (M5 §4.4, §4.7).
 */

interface FakeDiagram {
  draws: { kind: string; nodes: number }[];
  fits: number;
  /** Each fit's least scale (`min`). */
  floors: number[];
  /** The least zoom by hand, asked at each zoom. */
  least: () => number;
  applies: number;
  /** The last state's `pale`. */
  pale: boolean;
  zooms: number[];
  destroyed: boolean;
  pick: (picked: { kind: 'node' | 'edge'; id: string } | null) => void;
}

const fake = vi.hoisted(() => ({
  diagrams: [] as FakeDiagram[],
  /** The worker's answers, held until released. */
  gates: [] as (() => void)[],
  hold: false,
  fail: false,
  /** What reached the diagram, and where the task that drew ended. */
  log: [] as string[],
  layouts: 0,
  terminated: 0,
}));

vi.mock('diagram-js/assets/diagram-js.css', () => ({}));
vi.mock('../src/components/network/canvas/diagram', () => ({
  createNetworkDiagram: (
    _el: HTMLElement,
    onPick: FakeDiagram['pick'],
    least: FakeDiagram['least'],
  ) => {
    const d: FakeDiagram = {
      draws: [],
      fits: 0,
      floors: [],
      least,
      applies: 0,
      pale: false,
      zooms: [],
      destroyed: false,
      pick: onPick,
    };
    fake.diagrams.push(d);
    return {
      draw: (drawing: { kind: string; nodes: unknown[] }) => {
        d.draws.push({ kind: drawing.kind, nodes: drawing.nodes.length });
        fake.log.push('draw');
        queueMicrotask(() => fake.log.push('drawn'));
      },
      apply: (state: { hidden: ReadonlySet<string>; pale: boolean }) => {
        d.applies += 1;
        d.pale = state.pale;
        fake.log.push(`apply, ${state.hidden.size} hidden`);
      },
      fit: (_box: unknown, _area: unknown, min = 0) => {
        d.fits += 1;
        d.floors.push(min);
      },
      zoom: (dir: number) => void d.zooms.push(dir),
      scale: () => 1,
      resized: () => undefined,
      destroy: () => void (d.destroyed = true),
    };
  },
}));
vi.mock('../src/components/network/canvas/elk', async () => {
  const { createLayouter } = await import('../src/components/network/canvas/layout');
  const ELK = (await import('elkjs')).default;
  const elk = new ELK();
  return {
    ELKJS_VERSION: '0.12.2',
    networkLayouter: createLayouter(
      () => ({
        layout: async (graph) => {
          fake.layouts += 1;
          if (fake.hold) await new Promise<void>((r) => fake.gates.push(r));
          if (fake.fail) throw new Error('ELK: layout failed');
          return elk.layout(graph as Parameters<typeof elk.layout>[0]);
        },
        terminateWorker: () => void (fake.terminated += 1),
      }),
      '0.12.2',
    ),
  };
});

const nodes = [
  networkNode({ ref: 'a#P', name: 'Auftrag' }),
  networkNode({ ref: 'b#P', name: 'Bonität' }),
  networkNode({ ref: 'c#P', name: 'Calls' }),
];
const edges = [
  networkEdge({
    type: 'call',
    from: 'a#P',
    to: 'b#P',
    relations: [networkMember({ id: 'rel_1', status: 'accepted' })],
  }),
  networkEdge({
    type: 'message',
    from: 'b#P',
    to: 'c#P',
    relations: [networkMember({ id: 'rel_2', status: 'proposed' })],
  }),
];
let graphCounter = 0;
/** A network with a graphKey of its own, so no test reads another's cached layout. */
const fresh = () => processNetwork(nodes, edges, { graphKey: `g${++graphCounter}` });

function props(overrides: Partial<NetworkCanvasProps> = {}): NetworkCanvasProps {
  return {
    view: { kind: 'overview', network: fresh() },
    filters: { statuses: new Set(['accepted', 'proposed']), types: new Set(['call', 'message']) },
    selection: null,
    hits: new Set(),
    analysis: null,
    step: null,
    area: false,
    unconnected: false,
    viewport: 'desktop',
    label: 'Prozessnetz',
    onSelect: vi.fn(),
    onLaidOut: vi.fn(),
    onLayoutFailed: vi.fn(),
    onHidden: vi.fn(),
    ...overrides,
  };
}

let size = { width: 1018, height: 900 };
beforeEach(() => {
  size = { width: 1018, height: 900 };
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => size.width);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => size.height);
});
afterEach(async () => {
  // the layouter lives as long as the page session; each test starts without a worker
  (await import('../src/components/network/canvas/elk')).networkLayouter.terminate();
  vi.restoreAllMocks();
  fake.diagrams.length = 0;
  fake.gates.length = 0;
  fake.hold = false;
  fake.fail = false;
  fake.layouts = 0;
  fake.terminated = 0;
});

describe('NetworkCanvas', () => {
  it('lays the overview out, draws and fits it, and reports it once', async () => {
    const p = props();
    const { rerender, getByTestId } = render(<NetworkCanvas {...p} />);
    await waitFor(() => expect(p.onLaidOut).toHaveBeenCalledTimes(1));
    expect(p.onLaidOut).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'overview', fits: true }),
    );
    const d = fake.diagrams[0]!;
    expect(d.draws).toEqual([{ kind: 'overview', nodes: 3 }]);
    expect(d.fits).toBe(1);
    await waitFor(() => expect(getByTestId('network-canvas').dataset['drawn']).toBe('true'));
    expect(getByTestId('network-canvas').getAttribute('aria-label')).toBe('Prozessnetz');
    expect(getByTestId('network-canvas').classList.contains('analyzr-net')).toBe(true);

    // filters restyle only: no new layout, no new draw
    const applies = d.applies;
    rerender(
      <NetworkCanvas
        {...p}
        filters={{ statuses: new Set(['accepted']), types: new Set(['call']) }}
      />,
    );
    await waitFor(() => expect(d.applies).toBeGreaterThan(applies));
    expect(d.draws).toHaveLength(1);
    expect(fake.layouts).toBe(1);

    // the strip draws again without fitting or reporting again
    rerender(<NetworkCanvas {...p} unconnected />);
    await waitFor(() => expect(d.draws).toHaveLength(2));
    expect(d.fits).toBe(1);
    expect(p.onLaidOut).toHaveBeenCalledTimes(1);
    expect(fake.layouts).toBe(1);
  });

  it('styles a drawing with the filters of the moment as it draws it, not a frame later', async () => {
    fake.log = [];
    const p = props({
      filters: { statuses: new Set(['accepted']), types: new Set(['message']) },
    });
    render(<NetworkCanvas {...p} />);
    await waitFor(() => expect(p.onLaidOut).toHaveBeenCalled());
    expect(fake.log.slice(0, 3)).toEqual(['draw', `apply, ${edges.length} hidden`, 'drawn']);
  });

  it('reports how many lines of the selected edge or the analysis the filters hide', async () => {
    const p = props({ selection: { kind: 'edge', key: edges[1]!.key } });
    const { rerender } = render(<NetworkCanvas {...p} />);
    await waitFor(() => expect(p.onHidden).toHaveBeenLastCalledWith(0));
    const accepted = { ...p.filters, statuses: new Set(['accepted' as const]) };
    rerender(<NetworkCanvas {...p} filters={accepted} />);
    expect(p.onHidden).toHaveBeenLastCalledWith(1);
    rerender(
      <NetworkCanvas
        {...p}
        filters={{ ...p.filters, types: new Set(['signal']) }}
        selection={{ kind: 'process', ref: 'b#P' }}
        analysis={{
          kind: 'impact',
          nodes: new Map(),
          edges: new Set([...edges.map((e) => e.key), 'call|x#P|b#P']),
        }}
      />,
    );
    expect(p.onHidden).toHaveBeenLastCalledWith(2);
  });

  it('fits and zooms no drawing below 0.3 but a focus view whose fit needs less, a selection freely', async () => {
    const p = props({ unconnected: true });
    const ref = createRef<NetworkCanvasHandle>();
    const { rerender } = render(<NetworkCanvas ref={ref} {...p} />);
    await waitFor(() => expect(p.onLaidOut).toHaveBeenCalledTimes(1));
    const d = fake.diagrams[0]!;
    // decision 47: the overview opens with names; only the strip can need less than 0.3
    expect(d.floors).toEqual([0.3]);
    act(() => ref.current!.fit());
    // „Auswahl einpassen“ without a selection fits the whole as well, with one its box
    act(() => ref.current!.fitSelection());
    // a step restyles without a new layout or draw, and „Auswahl einpassen“ fits its box (S6)
    const applies = d.applies;
    rerender(<NetworkCanvas ref={ref} {...p} step={new Set(['c#P'])} />);
    await waitFor(() => expect(d.applies).toBeGreaterThan(applies));
    expect([d.draws.length, fake.layouts]).toEqual([1, 1]);
    act(() => ref.current!.fitSelection());
    expect(d.floors).toEqual([0.3, 0.3, 0.3, 0]);
    rerender(<NetworkCanvas ref={ref} {...p} selection={{ kind: 'process', ref: 'b#P' }} />);
    await waitFor(() => expect(d.applies).toBeGreaterThan(applies + 1));
    act(() => ref.current!.fitSelection());
    expect(d.floors).toEqual([0.3, 0.3, 0.3, 0, 0]);
    rerender(
      <NetworkCanvas ref={ref} {...p} view={{ kind: 'focus', network: fresh(), process: 'b#P' }} />,
    );
    await waitFor(() => expect(p.onLaidOut).toHaveBeenCalledTimes(2));
    act(() => ref.current!.fit());
    expect(d.floors).toEqual([0.3, 0.3, 0.3, 0, 0, 0.3, 0.3]);
    expect(d.least()).toBe(0.3);
    // a small window (400 % browser zoom): its fit, on the canvas as it is now
    size = { width: 300, height: 300 };
    expect(d.least()).toBeGreaterThan(0);
    expect(d.least()).toBeLessThan(0.3);
  });

  it('a „Bereich“ dims as a step does, marked for the stylesheet; its part of the network is a view of its own', async () => {
    const p = props();
    const { rerender, getByTestId } = render(<NetworkCanvas {...p} />);
    await waitFor(() => expect(p.onLaidOut).toHaveBeenCalledTimes(1));
    expect(getByTestId('network-canvas').hasAttribute('data-area')).toBe(false);
    expect(fake.diagrams.at(-1)!.pale).toBe(false);
    const layouts = fake.layouts;
    const area = { step: new Set(['a#P', 'b#P']), area: true };
    rerender(<NetworkCanvas {...p} {...area} />);
    expect(getByTestId('network-canvas').hasAttribute('data-area')).toBe(true);
    expect(fake.diagrams.at(-1)!.pale).toBe(true);
    // the marking alone restyles; the area's network has a graphKey of its own and is laid out
    expect(fake.layouts).toBe(layouts);
    const view = { kind: 'overview' as const, network: fresh() };
    rerender(<NetworkCanvas {...p} {...area} view={view} />);
    await waitFor(() => expect(p.onLaidOut).toHaveBeenCalledTimes(2));
    expect(fake.layouts).toBe(layouts + 1);
  });

  it('reports an overview that does not fit, and draws nothing', async () => {
    size = { width: 200, height: 300 };
    const p = props({ viewport: 'phone' });
    render(<NetworkCanvas {...p} />);
    await waitFor(() => expect(p.onLaidOut).toHaveBeenCalledTimes(1));
    expect(p.onLaidOut).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'overview', fits: false }),
    );
    expect(fake.diagrams[0]!.draws).toEqual([]);
  });

  it.each([
    ['grown meanwhile (the sheet closed): it fits', [200, 300], [1400, 900], true],
    ['shrunk meanwhile (the sheet opened): it does not', [1400, 900], [200, 300], false],
  ] as const)(
    'decides the fit on the size after the layout, %s',
    async (_, before, after, fits) => {
      fake.hold = true;
      size = { width: before[0], height: before[1] };
      const p = props();
      render(<NetworkCanvas {...p} />);
      await waitFor(() => expect(fake.layouts).toBe(1));
      size = { width: after[0], height: after[1] };
      act(() => fake.gates.splice(0).forEach((g) => g()));
      await waitFor(() => expect(p.onLaidOut).toHaveBeenCalledTimes(1));
      expect(p.onLaidOut).toHaveBeenCalledWith(expect.objectContaining({ kind: 'overview', fits }));
      expect(fake.diagrams[0]!.draws).toHaveLength(fits ? 1 : 0);
    },
  );

  it('reports a drawn overview again as not fitting when a resize leaves it below 0.3', async () => {
    // a resize observer the test drives: the first call sets the size, later ones resize
    const observers: { cb: ResizeObserverCallback; el: Element | null }[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        private entry: { cb: ResizeObserverCallback; el: Element | null };
        constructor(cb: ResizeObserverCallback) {
          this.entry = { cb, el: null };
          observers.push(this.entry);
        }
        observe(el: Element) {
          this.entry.el = el;
        }
        unobserve() {}
        disconnect() {}
      },
    );
    const p = props();
    const { getByTestId } = render(<NetworkCanvas {...p} />);
    await waitFor(() => expect(p.onLaidOut).toHaveBeenCalledTimes(1));
    expect(p.onLaidOut).toHaveBeenLastCalledWith(expect.objectContaining({ fits: true }));
    const host = getByTestId('network-canvas');
    const resize = () =>
      act(() => {
        for (const o of observers) if (o.el === host) o.cb([], {} as ResizeObserver);
      });
    resize();
    // still fitting: nothing to report
    size = { width: 1000, height: 880 };
    resize();
    expect(p.onLaidOut).toHaveBeenCalledTimes(1);
    // too small for 0.3 now: reported again, from the geometry at hand (no new layout)
    size = { width: 300, height: 400 };
    resize();
    expect(p.onLaidOut).toHaveBeenCalledTimes(2);
    expect(p.onLaidOut).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: 'overview', fits: false }),
    );
    expect(fake.layouts).toBe(1);
  });

  it('reports a failing layout as failed', async () => {
    fake.fail = true;
    const p = props();
    render(<NetworkCanvas {...p} />);
    await waitFor(() => expect(p.onLayoutFailed).toHaveBeenCalledTimes(1));
    expect(p.onLaidOut).not.toHaveBeenCalled();
  });

  it('places a focus view without ELK and picks its layout by the canvas', async () => {
    const network = fresh();
    const p = props({ view: { kind: 'focus', network, process: 'b#P' } });
    const { getByTestId } = render(<NetworkCanvas {...p} />);
    await waitFor(() => expect(p.onLaidOut).toHaveBeenCalledTimes(1));
    expect(p.onLaidOut).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'focus', fits: true, width: 948 }),
    );
    expect(fake.layouts).toBe(0);
    // no worker either: ELK loads when the whole network opens (§4.7)
    const { networkLayouter } = await import('../src/components/network/canvas/elk');
    expect(networkLayouter.running()).toBe(false);
    await waitFor(() => expect(getByTestId('network-canvas').dataset['rule']).toBe('columns'));
  });

  it('turns a click into a selection by ref or edge key, never by element id', async () => {
    const p = props();
    render(<NetworkCanvas {...p} />);
    await waitFor(() => expect(p.onLaidOut).toHaveBeenCalled());
    const d = fake.diagrams[0]!;
    act(() => d.pick({ kind: 'node', id: 'node-1' }));
    expect(p.onSelect).toHaveBeenLastCalledWith({ kind: 'process', ref: 'b#P' });
    act(() => d.pick({ kind: 'edge', id: 'edge-0' }));
    expect(p.onSelect).toHaveBeenLastCalledWith({ kind: 'edge', key: 'call|a#P|b#P' });
    act(() => d.pick(null));
    expect(p.onSelect).toHaveBeenLastCalledWith(null);
  });

  it('ends the worker through the handle: the running layout never reports', async () => {
    fake.hold = true;
    const p = props();
    const ref = createRef<NetworkCanvasHandle>();
    const { unmount } = render(<NetworkCanvas ref={ref} {...p} />);
    await waitFor(() => expect(fake.layouts).toBe(1));
    act(() => ref.current!.terminateWorker());
    expect(fake.terminated).toBe(1);
    fake.terminated = 0;
    fake.gates.splice(0).forEach((g) => g());
    await new Promise((r) => setTimeout(r, 50));
    expect(p.onLaidOut).not.toHaveBeenCalled();
    expect(p.onLayoutFailed).not.toHaveBeenCalled();
    act(() => {
      ref.current!.zoomIn();
      ref.current!.zoomOut();
      ref.current!.fit();
      ref.current!.fitSelection();
    });
    expect(fake.diagrams[0]!.zooms).toEqual([1, -1]);
    unmount();
    expect(fake.diagrams[0]!.destroyed).toBe(true);
  });
});
