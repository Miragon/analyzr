import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from '@tanstack/react-router';
import { render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { vi } from 'vitest';

import type {
  NetworkCanvasHandle,
  NetworkCanvasProps,
} from '../../src/components/network/network-canvas-types';
import { Toaster } from '../../src/components/toaster';

export function renderWithQuery(ui: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return {
    queryClient,
    ...render(
      <QueryClientProvider client={queryClient}>
        {ui}
        <Toaster />
      </QueryClientProvider>,
    ),
  };
}

/**
 * Renders `ui` as the only page of a throwaway router, for components with
 * `Link`s (hrefs are built from the route path and params).
 */
export async function renderWithRouter(ui: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const rootRoute = createRootRoute({
    component: () => (
      <>
        {ui}
        <Toaster />
      </>
    ),
  });
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });
  await router.load();
  return {
    queryClient,
    router,
    ...render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    ),
  };
}

export interface Call {
  method: string;
  path: string;
  body: unknown;
  /** The query string (`?dryRun=true`), `''` without one. */
  search: string;
  /** Request headers, lowercased names. */
  headers: Record<string, string>;
  /** A multipart import's part `manifest` (UX8), when it has one. */
  manifest?: string;
  /** The request's abort signal: aborted once the caller cancels it. */
  signal: AbortSignal;
}

type Handler = (call: Call) => Response | Promise<Response>;

/** Replaces `fetch` with a tiny router; returns the recorded calls. */
export function stubApi(routes: Record<string, Handler>): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const url = new URL(request.url);
      let body: unknown;
      let manifest: string | undefined;
      if (request.headers.get('content-type')?.startsWith('multipart/form-data')) {
        const form = await request.formData();
        body = form.getAll('files').map((part) => (part as File).name);
        const part = form.get('manifest');
        if (typeof part === 'string') manifest = part;
      } else if (request.method !== 'GET') {
        const text = await request.text();
        body = text === '' ? undefined : (JSON.parse(text) as unknown);
      }
      const call: Call = {
        method: request.method,
        path: url.pathname,
        body,
        search: url.search,
        headers: Object.fromEntries(request.headers.entries()),
        ...(manifest === undefined ? {} : { manifest }),
        signal: request.signal,
      };
      const handler = routes[`${request.method} ${url.pathname}`];
      // The owner session is opened before the first API request; answer it unless a test cares.
      if (!handler && call.method === 'POST' && call.path === '/api/v1/session') {
        return json({ principalId: 'prn_1', kind: 'user', handle: 'owner', authMode: 'local' });
      }
      calls.push(call);
      // The model view marks its elements from its findings (`GET …/findings?modelKey=`) and
      // shows a failing request as a load error: none unless a test cares.
      if (
        !handler &&
        call.method === 'GET' &&
        /^\/api\/v1\/projects\/[^/]+\/findings$/.test(call.path)
      ) {
        return json({ items: [] });
      }
      if (!handler) return json({ title: 'Not Found', status: 404, code: 'not-found' }, 404);
      return handler(call);
    }),
  );
  return calls;
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': status >= 400 ? 'application/problem+json' : 'application/json' },
  });
}

/**
 * The toast with `text`, once it takes clicks. Radix also announces toasts in a live region, so
 * the plain text can appear twice; the toast itself is unique. react-toast 1.3 (radix-ui 1.8)
 * counts a new toast in a transition, and until that commits its region keeps
 * `pointer-events: none`: on a loaded machine a click on the toast's action came too early.
 */
export function findToast(text: string): Promise<HTMLElement> {
  return waitFor(() => {
    const toast = screen.queryAllByTestId('toast').find((t) => t.textContent.includes(text));
    if (!toast) throw new Error(`no toast with "${text}"`);
    if (pointerEvents(toast) === 'none') throw new Error(`the toast "${text}" takes no clicks yet`);
    return toast;
  });
}

/** The pointer-events an element declares or inherits, read as user-event reads them. */
function pointerEvents(element: HTMLElement): string | undefined {
  for (let el: HTMLElement | null = element; el; el = el.parentElement) {
    const value = getComputedStyle(el).pointerEvents;
    if (value && value !== 'inherit' && value !== 'unset') return value;
  }
  return undefined;
}

/**
 * What the mocked process network canvas records and how it answers (M5 §6.4): diagram-js and
 * the ELK worker need a real browser (`e2e/network*.spec.ts`). Create it in `vi.hoisted` and
 * mock the canvas module with {@link networkCanvasModule}:
 *
 * ```ts
 * const net = vi.hoisted((): NetworkCanvasStub => ({ props: null, outcome: 'fits', calls: [] }));
 * vi.mock('@/components/network/canvas/network-canvas', async () =>
 *   (await import('./support/render')).networkCanvasModule(net),
 * );
 * ```
 */
export interface NetworkCanvasStub {
  /** The props of the last render. */
  props: NetworkCanvasProps | null;
  /**
   * What each new view's layout reports: drawn and fitting, drawn but too wide for an overview
   * (`overviewFits` false; a focus view always fits), rejected, or nothing at all (a layout still
   * running, which only the budget ends).
   */
  outcome: 'fits' | 'too-wide' | 'fails' | 'hangs';
  /** The handle's calls, by name: `fit`, `fitSelection`, `zoomIn`, `zoomOut`, `terminateWorker`. */
  calls: string[];
  /** The size an overview's layout reports (scale 1); 1000 × 600 when not set. */
  size?: { width: number; height: number };
  /** When set, every view the canvas is given in turn (`overview` or `focus`), each change once. */
  views?: string[];
}

/**
 * The module `@/components/network/canvas/network-canvas` for `vi.mock`: a stand-in that lists
 * the drawn processes as buttons (a click selects, as a click on a box does), shows its props as
 * data attributes, reports each view once as `stub.outcome` says and records the handle's calls. It
 * draws every live connection, so what the filters hide of the panel's (`onHidden`) is counted
 * over them all.
 */
export async function networkCanvasModule(stub: NetworkCanvasStub) {
  const React = await import('react');
  const { edgePasses } = await import('../../src/lib/network');
  function NetworkCanvasStub(
    props: NetworkCanvasProps,
    ref: React.ForwardedRef<NetworkCanvasHandle>,
  ) {
    stub.props = props;
    React.useImperativeHandle(
      ref,
      (): NetworkCanvasHandle => ({
        fit: () => void stub.calls.push('fit'),
        fitSelection: () => void stub.calls.push('fitSelection'),
        zoomIn: () => void stub.calls.push('zoomIn'),
        zoomOut: () => void stub.calls.push('zoomOut'),
        terminateWorker: () => void stub.calls.push('terminateWorker'),
      }),
      [],
    );
    const { view, onLaidOut, onLayoutFailed } = props;
    if (stub.views && stub.views.at(-1) !== view.kind) stub.views.push(view.kind);
    const id =
      view.kind === 'focus'
        ? `focus:${view.network.graphKey}:${view.process}`
        : `overview:${view.network.graphKey}`;
    React.useEffect(() => {
      if (stub.outcome === 'fails') onLayoutFailed(new Error('ELK: layout failed'));
      else if (stub.outcome !== 'hangs')
        onLaidOut({
          kind: view.kind,
          width: view.kind === 'overview' ? (stub.size?.width ?? 1000) : 1000,
          height: view.kind === 'overview' ? (stub.size?.height ?? 600) : 600,
          scale: 1,
          fits: view.kind === 'focus' || stub.outcome === 'fits',
        });
      // once per view, like the real canvas
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [id]);
    const { selection: picked, analysis, filters, onHidden } = props;
    const told = (key: string) =>
      picked?.kind === 'edge' ? picked.key === key : analysis?.edges.has(key) === true;
    const hidden = view.network.edges.filter(
      (e) => e.live && told(e.key) && !edgePasses(e, filters, false),
    ).length;
    React.useEffect(() => onHidden(hidden), [onHidden, hidden]);
    const drawn = view.network.nodes.filter((n) =>
      view.kind === 'focus'
        ? true
        : view.network.edges.some((e) => e.live && (e.from === n.ref || e.to === n.ref)),
    );
    const selection = props.selection
      ? props.selection.kind === 'process'
        ? props.selection.ref
        : props.selection.key
      : '';
    return (
      <div
        role="group"
        aria-label={props.label}
        data-testid="network-canvas"
        data-view={view.kind}
        data-process={view.kind === 'focus' ? view.process : ''}
        data-selection={selection}
        data-hits={[...props.hits].join(',')}
        data-viewport={props.viewport}
        data-unconnected={String(props.unconnected)}
        data-statuses={[...props.filters.statuses].join(',')}
        data-types={[...props.filters.types].join(',')}
        data-step={props.step ? [...props.step].sort().join(',') : undefined}
        data-area={props.area ? '' : undefined}
        data-analysis={
          props.analysis
            ? `${props.analysis.kind}:${[...props.analysis.nodes]
                .map(
                  ([ref, m]) => `${ref}=${m.distance ?? ''}${m.look ?? ''}${m.target ? '>' : ''}`,
                )
                .join(',')}|${[...props.analysis.edges].join(',')}`
            : ''
        }
      >
        {drawn.map((n) => (
          <button
            key={n.ref}
            type="button"
            onClick={() => props.onSelect({ kind: 'process', ref: n.ref })}
          >
            {n.name}
          </button>
        ))}
      </div>
    );
  }
  return { default: React.forwardRef(NetworkCanvasStub) };
}
