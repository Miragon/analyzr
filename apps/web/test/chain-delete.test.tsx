/**
 * „Mehr › Wertschöpfungskette löschen…“ (owner decision 57 (4)): who is offered it, what the
 * question names, and every way the deletion can end. Whatever happens, the page never deletes a
 * chain other than the one the question named, and says what became of it.
 */
import type { Placement, ValueChainDetail } from '@analyzr/client';
import { QueryClient } from '@tanstack/react-query';
import { createMemoryHistory } from '@tanstack/react-router';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from '../src/app';
import type {
  ChainCanvasHandle,
  ChainCanvasProps,
} from '../src/components/value-chain/chain-canvas-types';
import { healthQuery, keys, projectQuery } from '../src/lib/queries';
import { getToasts } from '../src/lib/toast';
import {
  deletionConsent,
  deletionFacts,
  deletionLosses,
  deletionReturn,
  forgetChain,
  isEmptyChain,
} from '../src/lib/value-chain-delete';
import { createAppRouter } from '../src/router';
import { chainDetail, placement, step } from './support/fixtures';
import { json, stubApi, type Call } from './support/render';

// The renderer needs a real browser (e2e/value-chain*.spec.ts); this page only has to be there.
vi.mock('@/components/value-chain/canvas/chain-canvas', async () => {
  const React = await import('react');
  function Stub(props: ChainCanvasProps, ref: React.ForwardedRef<ChainCanvasHandle>) {
    React.useImperativeHandle(
      ref,
      () =>
        ({
          exportCanonical: () => '',
          takePendingChange: () => false,
          canUndo: () => false,
          canRedo: () => false,
          elementIds: () => [],
          elementInfo: () => null,
          fit: () => undefined,
          focusElement: () => undefined,
        }) as unknown as ChainCanvasHandle,
    );
    const { onImported } = props;
    const { key } = props.document;
    // once per import, like the real canvas
    // eslint-disable-next-line react-hooks/exhaustive-deps
    React.useEffect(() => onImported({ key, warnings: 0 }), [key, props.mode]);
    return <div data-testid="vc-canvas" data-mode={props.mode} />;
  }
  return { default: React.forwardRef(Stub) };
});

const download = vi.hoisted(() => ({ files: [] as { name: string; text: string }[] }));
vi.mock('@/lib/download', async (original) => ({
  ...(await original<object>()),
  downloadText: (name: string, text: string) => void download.files.push({ name, text }),
}));

afterEach(() => {
  download.files = [];
  vi.restoreAllMocks();
});

const PROJECT = '/api/v1/projects/demo';
const CHAIN = `${PROJECT}/value-chains/main`;
const TEXT = '{"connections":[],"elements":[],"meta":{"name":"Demo"},"schemaVersion":1}\n';

const placed = (id: string, overrides: Partial<Placement> = {}) =>
  placement({ id, elementId: 's-1', process: `a/${id}#P`, ...overrides });
/** 3 accepted, one of them to confirm again; 2 proposed; 1 held; 1 rejected. */
const placements = [
  placed('a1', { status: 'accepted' }),
  placed('a2', { status: 'accepted' }),
  placed('a3', { status: 'accepted', endpointState: 'changed' }),
  placed('p1'),
  placed('p2'),
  placed('h1', { status: 'held' }),
  placed('r1', { status: 'rejected' }),
];
const steps = [
  step({ elementId: 's-1', name: 'Einkauf' }),
  step({ elementId: 's-2', name: 'Vertrieb' }),
];
const chain = chainDetail({ steps, placements });
const empty = chainDetail();
const rev = (detail: ValueChainDetail, headRev: number): ValueChainDetail => ({
  ...detail,
  valueChain: { ...detail.valueChain, headRev },
});
const notFound = () => json({ title: 'Not Found', status: 404, code: 'not-found' }, 404);
const problem = (status: number, code: string) => json({ title: 'x', status, code }, status);

interface Setup {
  detail?: ValueChainDetail | null;
  role?: 'owner' | 'editor' | 'viewer';
  demo?: boolean;
  path?: string;
  /** Answers `DELETE`; without it the chain goes. */
  remove?: (state: { detail: ValueChainDetail | null }) => Response | Promise<Response>;
  /** Answers `GET` of the chain in place of what `state.detail` is. */
  read?: (count: number) => Response | Promise<Response> | undefined;
}

function setup({
  detail = chain,
  role = 'owner',
  demo = false,
  path = '/projects/demo/value-chain',
  remove,
  read,
}: Setup = {}) {
  const state = { detail, reads: 0 };
  const project = {
    id: 'prj_01DEMO',
    key: 'demo',
    name: 'Demo',
    role,
    lastSeq: 1,
    createdAt: '2026-10-07T09:00:00.000Z',
  };
  const calls = stubApi({
    [`GET ${PROJECT}`]: () => json(project),
    [`GET ${PROJECT}/models`]: () => json({ items: [], nextCursor: null }),
    [`GET ${PROJECT}/landscape`]: () =>
      json({ projectId: 'prj_01DEMO', seq: 1, models: [], relations: [], findings: [] }),
    [`GET ${CHAIN}`]: () => {
      state.reads += 1;
      return read?.(state.reads) ?? (state.detail ? json(state.detail) : notFound());
    },
    [`GET ${CHAIN}/content`]: () =>
      state.detail
        ? new Response(TEXT, {
            status: 200,
            headers: {
              'content-type': 'application/json',
              etag: `"r${state.detail.valueChain.headRev}"`,
            },
          })
        : notFound(),
    [`GET ${CHAIN}/placements`]: () =>
      state.detail ? json({ items: placements, nextCursor: null }) : notFound(),
    [`GET ${CHAIN}/unplaced-processes`]: () =>
      state.detail ? json({ items: [], nextCursor: null }) : notFound(),
    [`GET ${CHAIN}/revisions`]: () =>
      state.detail ? json({ items: [], nextCursor: null }) : notFound(),
    [`DELETE ${CHAIN}`]: () => {
      if (remove) return remove(state);
      state.detail = null;
      return new Response(null, { status: 204 });
    },
  });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 10_000 } },
  });
  queryClient.setQueryData(healthQuery.queryKey, {
    status: 'ok',
    version: '0.1.0-test',
    db: 'ok',
    ...(demo ? { demo: 'readonly' as const } : {}),
  });
  queryClient.setQueryData(projectQuery('demo').queryKey, project);
  const history = createMemoryHistory({ initialEntries: ['/projects/demo', path] });
  const router = createAppRouter({ queryClient, history });
  render(<App queryClient={queryClient} router={router} />);
  const deletions = () => calls.filter((c: Call) => c.method === 'DELETE').length;
  return { calls, state, router, queryClient, deletions, user: userEvent.setup() };
}

/** The page's first render loads its lazy chunks, which takes long under several gates at once. */
const page = () => screen.findByTestId('chain-export', {}, { timeout: 15_000 });
const more = () => screen.getByTestId('chain-more');
const dialog = () => screen.getByTestId('delete-chain-dialog');
const confirm = () => screen.getByTestId<HTMLButtonElement>('delete-chain-confirm');
const text = (el: HTMLElement) => el.textContent.replaceAll('\u00a0', ' ');
const toasts = () => getToasts().map((t) => t.title);

async function ask(user: ReturnType<typeof userEvent.setup>) {
  await page();
  await user.click(await screen.findByTestId('chain-more'));
  await user.click(screen.getByRole('menuitem', { name: 'Wertschöpfungskette löschen…' }));
  return screen.findByTestId('delete-chain-dialog');
}
/** … and ticks the box, once the question has looked at the chain itself. */
async function sure(s: ReturnType<typeof setup>) {
  const before = s.state.reads;
  await ask(s.user);
  await waitFor(() => expect(s.state.reads).toBeGreaterThan(before));
  await s.user.click(screen.getByRole('checkbox'));
}

describe('what the question names', () => {
  const plain = (s: string) => s.replaceAll('\u00a0', ' ');

  it('counts each placement once, open ones as the tab’s badge does', () => {
    const facts = deletionFacts(chain);
    expect(facts).toMatchObject({
      steps: 2,
      accepted: 2,
      open: 3,
      held: 1,
      rejected: 1,
      decided: 5,
      agentAtWork: false,
    });
    expect(deletionLosses(facts).map(plain)).toEqual([
      'die Zeichnung mit 2 Schritten',
      '7 Platzierungen: 2 angenommen, 3 offen, 1 vorgemerkt, 1 abgelehnt',
      'die Fragen zur Kette unter „Offene Fragen“ und der Filter „Schritt“ im Prozessnetz',
    ]);
    expect(plain(deletionReturn(facts))).toBe(
      'Die Platzierungen stehen nicht darin: Die Prozesse werden dann neu zugeordnet. Die 5 schon entschiedenen stehen danach unter „Auf entfernten Schritten“.',
    );
    expect(plain(deletionConsent(facts))).toBe(
      'Ja, die Kette mit 2 Schritten und 7 Platzierungen löschen',
    );
  });

  it('speaks of one in the singular and leaves out what is not there', () => {
    const one = deletionFacts(
      chainDetail({ steps: [steps[0]!], placements: [placed('a1', { status: 'accepted' })] }),
    );
    expect(deletionLosses(one).map(plain).slice(0, 2)).toEqual([
      'die Zeichnung mit 1 Schritt',
      '1 angenommene Platzierung',
    ]);
    expect(deletionReturn(one)).toContain('Die eine schon entschiedene steht');
    expect(plain(deletionConsent(one))).toBe(
      'Ja, die Kette mit 1 Schritt und 1 Platzierung löschen',
    );
    const drawn = deletionFacts(chainDetail({ steps }));
    expect(deletionLosses(drawn).join()).not.toContain('Platzierung');
    expect(deletionReturn(drawn)).not.toContain('entschieden');
    expect(plain(deletionConsent(drawn))).toBe('Ja, die Kette mit 2 Schritten löschen');
  });

  it('names an agent’s work on the chain, but not a task nobody has taken', () => {
    const task = (state: 'queued' | 'claimed') => {
      const base = chainDetail();
      return deletionFacts({
        ...base,
        pipeline: { ...base.pipeline, task: { id: 'ana_01', state } as never },
      });
    };
    expect(deletionLosses(task('claimed'))).toContain(
      'die Arbeit des Agenten, der gerade Prozesse zuordnet',
    );
    expect(deletionLosses(task('queued')).join()).not.toContain('Agent');
    expect(isEmptyChain(task('claimed'))).toBe(false);
    expect(isEmptyChain(task('queued'))).toBe(true);
  });
});

describe('who is offered it', () => {
  it('an owner, behind „Mehr“, and not while editing', async () => {
    const { user } = setup();
    await page();
    expect(await screen.findByTestId('chain-more')).toBeTruthy();
    expect(screen.queryByText(/löschen/)).toBeNull();
    await user.click(screen.getByTestId('edit-chain'));
    await screen.findByTestId('finish-edit');
    expect(screen.queryByTestId('chain-more')).toBeNull();
  }, 30_000);

  it.each([
    ['an editor', { role: 'editor' }],
    ['a viewer', { role: 'viewer' }],
    ['an owner of the read-only demo', { demo: true }],
  ] as [string, Setup][])(
    'not %s',
    async (_who, options) => {
      setup(options);
      await page();
      // the role is known: what it allows is there, or the summary that needs no role
      await screen.findByTestId('chain-overview');
      expect(screen.queryByTestId('chain-more')).toBeNull();
    },
    30_000,
  );

  it('nobody in a project without a chain', async () => {
    setup({ detail: null });
    await screen.findByTestId('empty-chain', {}, { timeout: 15_000 });
    expect(screen.queryByTestId('chain-more')).toBeNull();
  }, 30_000);
});

describe('the question', () => {
  it('opens on „Abbrechen“ and needs the box; Escape and „Abbrechen“ delete nothing and lead back to „Mehr“', async () => {
    const { user, deletions } = setup();
    await ask(user);
    const cancel = within(dialog()).getByRole('button', { name: 'Abbrechen' });
    await waitFor(() => expect(document.activeElement).toBe(cancel));
    expect(text(dialog())).toContain('„Demo – Wertschöpfungskette“ (Revision 3) verschwindet');
    expect(text(dialog())).toContain('7 Platzierungen: 2 angenommen, 3 offen');
    expect(text(dialog())).toContain('Rückgängig machen kannst du es nicht');
    expect(confirm().disabled).toBe(true);
    // the box is reached and ticked by keyboard, which frees the button; unticked, it locks again
    screen.getByRole('checkbox').focus();
    await user.keyboard(' ');
    expect(confirm().disabled).toBe(false);
    await user.keyboard(' ');
    expect(confirm().disabled).toBe(true);

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('delete-chain-dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(more()));
    await ask(user);
    // a new question starts anew
    expect(screen.getByRole('checkbox').getAttribute('aria-checked')).toBe('false');
    await user.click(within(dialog()).getByRole('button', { name: 'Abbrechen' }));
    await waitFor(() => expect(document.activeElement).toBe(more()));
    expect(deletions()).toBe(0);
    expect(getToasts()).toEqual([]);
  }, 30_000);

  it('offers the file first, with its name, and says when it cannot be had', async () => {
    const s = setup();
    await ask(s.user);
    await s.user.click(screen.getByTestId('delete-chain-download'));
    await waitFor(() => expect(download.files).toHaveLength(1));
    expect(download.files[0]?.text).toBe(TEXT);
    expect(download.files[0]?.name).toMatch(/r3\.vc\.json$/);
    expect(text(dialog())).toContain(`Heruntergeladen: ${download.files[0]?.name}`);
    s.state.detail = null;
    await s.user.click(screen.getByTestId('delete-chain-download'));
    await waitFor(() => expect(text(dialog())).toContain('Nicht heruntergeladen'));
    expect(download.files).toHaveLength(1);
    expect(s.deletions()).toBe(0);
  }, 30_000);

  it('asks no more than once about an empty chain: no box, no file', async () => {
    const { user, router, deletions } = setup({ detail: empty });
    await ask(user);
    expect(text(dialog())).toContain('Sie ist leer: Außer ihr selbst geht nichts verloren.');
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByTestId('delete-chain-download')).toBeNull();
    await user.click(confirm());
    await waitFor(() => expect(router.state.location.pathname).toBe('/projects/demo'));
    expect(deletions()).toBe(1);
  }, 30_000);

  it('shows the chain’s own numbers when the page’s were older, before anything is ticked', async () => {
    const newer = rev(chainDetail({ steps: [steps[0]!], placements }), 4);
    const { user, deletions } = setup({ read: (n) => (n > 1 ? json(newer) : undefined) });
    await ask(user);
    await waitFor(() => expect(text(dialog())).toContain('(Revision 4)'));
    expect(text(dialog())).toContain('die Zeichnung mit 1 Schritt');
    // nothing was confirmed yet, so nothing is announced
    expect(screen.queryByTestId('delete-chain-notice')).toBeNull();
    expect(deletions()).toBe(0);
  }, 30_000);
});

describe('the deletion', () => {
  it('leaves the project without a chain: „Übersicht“, no tab, „anlegen“ in the menu, nothing cached, no way back to it', async () => {
    const s = setup();
    await page();
    // other pages of the session hold more of the chain
    s.queryClient.setQueryData(['project', 'demo', 'value-chain', 'step', 's-1'], { old: true });
    s.queryClient.setQueryData(keys.openQuestions('demo'), { old: true });
    await sure(s);
    await s.user.click(confirm());
    await waitFor(() => expect(s.router.state.location.pathname).toBe('/projects/demo'));
    expect(s.deletions()).toBe(1);
    expect(toasts()).toEqual(['Wertschöpfungskette gelöscht']);
    expect(getToasts()[0]?.tone).toBe('success');
    const tabs = await screen.findByRole('navigation', { name: 'Projektbereiche' });
    expect(within(tabs).queryByRole('link', { name: /^Wertschöpfungskette/ })).toBeNull();
    await s.user.click(screen.getByRole('button', { name: 'Einstellungen' }));
    expect(screen.getByRole('menuitem', { name: 'Wertschöpfungskette anlegen' })).toBeTruthy();
    expect(s.queryClient.getQueryData(keys.valueChain('demo'))).toBeNull();
    expect(
      s.queryClient
        .getQueryCache()
        .findAll({ queryKey: keys.chain('demo') })
        .filter((q) => q.state.data)
        .map((q) => q.queryKey),
    ).toEqual([]);
    expect(s.queryClient.getQueryData(keys.openQuestions('demo'))).toBeUndefined();
    // „Zurück“ leads to what was before the chain's page
    act(() => s.router.history.back());
    await waitFor(() => expect(s.router.state.location.pathname).toBe('/projects/demo'));
    expect(screen.queryByTestId('value-chain-page')).toBeNull();
  }, 30_000);

  it('a read nobody waits for any more does not bring the chain back either', async () => {
    const queryClient = new QueryClient();
    let late: (detail: ValueChainDetail) => void = () => undefined;
    const reading = queryClient.fetchQuery({
      queryKey: keys.valueChain('demo'),
      queryFn: () => new Promise<ValueChainDetail>((resolve) => (late = resolve)),
    });
    const ended = reading.catch(() => undefined);
    await forgetChain(queryClient, 'demo');
    late(chain);
    await ended;
    expect(queryClient.getQueryData(keys.valueChain('demo'))).toBeNull();
  });

  it('a read that began before the deletion does not bring the chain back', async () => {
    const s = setup();
    await sure(s);
    let late: (r: Response) => void = () => undefined;
    const original = globalThis.fetch;
    let hold = true;
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      if (hold && request.method === 'GET' && request.url.endsWith('/value-chains/main')) {
        hold = false;
        return new Promise<Response>((resolve) => (late = resolve));
      }
      return original(input, init);
    });
    void s.queryClient.refetchQueries({ queryKey: keys.valueChain('demo') });
    await waitFor(() => expect(hold).toBe(false));
    await s.user.click(confirm());
    await waitFor(() => expect(s.router.state.location.pathname).toBe('/projects/demo'));
    await act(async () => {
      late(json(chain));
      await Promise.resolve();
    });
    expect(s.queryClient.getQueryData(keys.valueChain('demo'))).toBeNull();
  }, 30_000);

  it.each([
    ['saved', rev(chain, 4), '(Revision 4)'],
    [
      'decided on',
      chainDetail({ steps, placements: placements.slice(0, 6) }),
      '6 Platzierungen: 2 angenommen',
    ],
  ])(
    'deletes nothing when the chain was %s meanwhile: the new numbers, the box empty, the message focused',
    async (_what, newer, shown) => {
      const s = setup();
      await sure(s);
      s.state.detail = newer;
      await s.user.click(confirm());
      const notice = await screen.findByTestId('delete-chain-notice');
      expect(text(notice)).toContain('Gelöscht ist nichts.');
      await waitFor(() => expect(document.activeElement).toBe(notice));
      expect(text(dialog())).toContain(shown);
      expect(screen.getByRole('checkbox').getAttribute('aria-checked')).toBe('false');
      expect(confirm().disabled).toBe(true);
      expect(s.deletions()).toBe(0);
      // confirmed as it is now, it goes
      await s.user.click(screen.getByRole('checkbox'));
      await s.user.click(confirm());
      await waitFor(() => expect(s.router.state.location.pathname).toBe('/projects/demo'));
      expect(s.deletions()).toBe(1);
    },
    30_000,
  );

  it('a chain that is gone already counts as deleted, and nothing is sent', async () => {
    const s = setup();
    await sure(s);
    s.state.detail = null;
    await s.user.click(confirm());
    await waitFor(() => expect(s.router.state.location.pathname).toBe('/projects/demo'));
    expect(toasts()).toEqual(['Die Wertschöpfungskette gab es schon nicht mehr']);
    expect(s.deletions()).toBe(0);
  }, 30_000);

  it('one deleted between the look and the deletion too (404)', async () => {
    const s = setup({
      remove: (state) => {
        state.detail = null;
        return notFound();
      },
    });
    await sure(s);
    await s.user.click(confirm());
    await waitFor(() => expect(s.router.state.location.pathname).toBe('/projects/demo'));
    expect(toasts()).toEqual(['Die Wertschöpfungskette gab es schon nicht mehr']);
  }, 30_000);

  it.each([
    ['refused', () => problem(403, 'forbidden')],
    ['failed', () => problem(500, 'internal')],
    ['lost on the way', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])(
    '%s: the chain stays, the question says so and can be answered again',
    async (_how, remove) => {
      let first = true;
      const s = setup({
        remove: (state) => {
          if (first) {
            first = false;
            return remove();
          }
          state.detail = null;
          return new Response(null, { status: 204 });
        },
      });
      await sure(s);
      await s.user.click(confirm());
      const notice = await screen.findByTestId('delete-chain-notice');
      expect(text(notice)).toContain('Wertschöpfungskette nicht gelöscht');
      await waitFor(() => expect(document.activeElement).toBe(notice));
      expect(s.router.state.location.pathname).toBe('/projects/demo/value-chain');
      expect(getToasts()).toEqual([]);
      await s.user.click(confirm());
      await waitFor(() => expect(s.router.state.location.pathname).toBe('/projects/demo'));
      expect(s.deletions()).toBe(2);
    },
    30_000,
  );

  it.each([
    ['no answer', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['a gateway’s 502', () => problem(502, 'internal')],
  ])(
    '%s although the chain went: it looks again and says deleted',
    async (_how, lost) => {
      const s = setup({
        remove: (state) => {
          state.detail = null;
          return lost();
        },
      });
      await sure(s);
      await s.user.click(confirm());
      await waitFor(() => expect(s.router.state.location.pathname).toBe('/projects/demo'));
      expect(toasts()).toEqual(['Wertschöpfungskette gelöscht']);
      expect(s.deletions()).toBe(1);
    },
    30_000,
  );

  it('no answer and no way to look: says that it is unclear, and the next try looks first', async () => {
    let down = false;
    const s = setup({
      remove: (state) => {
        state.detail = null;
        down = true;
        return Promise.reject(new TypeError('Failed to fetch'));
      },
      read: () => (down ? Promise.reject(new TypeError('Failed to fetch')) : undefined),
    });
    await sure(s);
    await s.user.click(confirm());
    expect(text(await screen.findByTestId('delete-chain-notice'))).toContain(
      'Unklar, ob die Wertschöpfungskette gelöscht ist',
    );
    down = false;
    await s.user.click(confirm());
    await waitFor(() => expect(s.router.state.location.pathname).toBe('/projects/demo'));
    expect(s.deletions()).toBe(1);
  }, 30_000);

  it('offline: says so at once and does not delete later, when the network is back', async () => {
    let offline = false;
    const s = setup({
      read: () => (offline ? Promise.reject(new TypeError('Failed to fetch')) : undefined),
    });
    await sure(s);
    offline = true;
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    act(() => void window.dispatchEvent(new Event('offline')));
    await s.user.click(confirm());
    const notice = await screen.findByTestId('delete-chain-notice');
    expect(text(notice)).toContain('Der analyzr-Server ist nicht erreichbar');
    expect(s.deletions()).toBe(0);
    offline = false;
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    act(() => void window.dispatchEvent(new Event('online')));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(s.deletions()).toBe(0);
    expect(s.state.detail).not.toBeNull();
  }, 30_000);

  it('runs once, and the question stays until it has ended', async () => {
    let answer: () => void = () => undefined;
    const s = setup({
      remove: (state) =>
        new Promise((resolve) => {
          answer = () => {
            state.detail = null;
            resolve(new Response(null, { status: 204 }));
          };
        }),
    });
    await sure(s);
    await s.user.dblClick(confirm());
    await waitFor(() => expect(s.deletions()).toBe(1));
    expect(confirm().disabled).toBe(true);
    expect(
      within(dialog()).getByRole<HTMLButtonElement>('button', { name: 'Abbrechen' }).disabled,
    ).toBe(true);
    await s.user.keyboard('{Escape}');
    expect(dialog()).toBeTruthy();
    answer();
    await waitFor(() => expect(s.router.state.location.pathname).toBe('/projects/demo'));
    expect(s.deletions()).toBe(1);
  }, 30_000);

  it('left while it ran: the outcome comes as a message, and the page left for stays', async () => {
    let answer: (r: Response) => void = () => undefined;
    const s = setup({ remove: () => new Promise((resolve) => (answer = resolve)) });
    await sure(s);
    await s.user.click(confirm());
    await waitFor(() => expect(s.deletions()).toBe(1));
    await act(() => s.router.navigate({ to: '/' }));
    await act(async () => {
      answer(problem(403, 'forbidden'));
      await Promise.resolve();
    });
    await waitFor(() => expect(toasts()).toEqual(['Wertschöpfungskette nicht gelöscht']));
    expect(getToasts()[0]?.tone).toBe('danger');
    expect(s.router.state.location.pathname).toBe('/');
  }, 30_000);
});
