/**
 * The project shell's tab row and its menu „Einstellungen“ (owner decision 56): processes and the
 * network built from them are the standard, a value chain is not. The tab „Wertschöpfungskette“
 * comes last and only where the project has a chain; without one the way to create it is an entry
 * of the menu, for whoever may, and nothing else on the page names a chain. A refetch, which in a
 * project without a chain is a 404 each time, moves neither.
 */
import type { Model, Project, ValueChainDetail } from '@analyzr/client';
import { QueryClient } from '@tanstack/react-query';
import { createMemoryHistory } from '@tanstack/react-router';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from '../src/app';
import { healthQuery, landscapeQuery, projectQuery, valueChainQuery } from '../src/lib/queries';
import { createAppRouter } from '../src/router';
import { agentToken, chainDetail, model, placement, step } from './support/fixtures';
import { json, stubApi } from './support/render';

const PROJECT = '/api/v1/projects/demo';
const CHAIN = `GET ${PROJECT}/value-chains/main`;
const CHAIN_TAB = /^Wertschöpfungskette/;

const project = (role: Project['role']): Project => ({
  id: 'prj_01DEMO',
  key: 'demo',
  name: 'Demo',
  role,
  lastSeq: 7,
  createdAt: '2026-10-07T09:00:00.000Z',
});
const withChain = chainDetail({
  steps: [step({ elementId: 's-1', name: 'Einkauf' })],
  placements: [
    placement({ id: 'plc_01A', elementId: 's-1', process: 'a/x#P' }),
    placement({ id: 'plc_01B', elementId: 's-1', process: 'a/y#P' }),
  ],
});
const none = () => json({ title: 'Not Found', status: 404, code: 'not-found' }, 404);
const broken = () => json({ title: 'Kaputt', status: 500, code: 'internal' }, 500);

/** The shell over stubbed routes; `chain` answers `GET …/value-chains/main` and can change. */
function setup(
  chain: () => Response | Promise<Response>,
  {
    role = 'owner',
    demo = false,
    path = '/projects/demo',
    stage = 'incorporated',
  }: { role?: Project['role']; demo?: boolean; path?: string; stage?: Model['stage'] } = {},
) {
  const demoModel = model({ key: 'a/x', stage });
  const landscape = () =>
    json({ projectId: 'prj_01DEMO', seq: 7, models: [demoModel], relations: [], findings: [] });
  const server: Record<'chain' | 'landscape', () => Response | Promise<Response>> = {
    chain,
    landscape,
  };
  const calls = stubApi({
    [`GET ${PROJECT}`]: () => json(project(role)),
    [`GET ${PROJECT}/models`]: () => json({ items: [demoModel], nextCursor: null }),
    [`GET ${PROJECT}/landscape`]: () => server.landscape(),
    [`GET ${PROJECT}/agent-tokens`]: () =>
      json({ items: [agentToken({ id: 'agt_01SIM', name: 'sim' })], nextCursor: null }),
    [CHAIN]: () => server.chain(),
  });
  // as in main.tsx, so a refetch behaves as in the app; without its retries
  const queryClient = new QueryClient({
    defaultOptions: { queries: { staleTime: 10_000, retry: false } },
  });
  queryClient.setQueryData(healthQuery.queryKey, {
    status: 'ok',
    version: '0.1.0-test',
    db: 'ok',
    ...(demo ? { demo: 'readonly' as const } : {}),
  });
  queryClient.setQueryData(projectQuery('demo').queryKey, project(role));
  const router = createAppRouter({
    queryClient,
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  render(<App queryClient={queryClient} router={router} />);
  return { calls, queryClient, router, server, user: userEvent.setup() };
}

const STANDARD = ['Übersicht', 'Prozessnetz', 'Relationen', 'Offene Fragen'];
const nav = () => screen.getByRole('navigation', { name: 'Projektbereiche' });
const tabs = () =>
  within(nav())
    .getAllByRole('link')
    .map((l) => l.textContent.replace(/\d+.*/, '').trim());
const chainTab = () => within(nav()).queryByRole('link', { name: CHAIN_TAB });
/** The chain's request is answered. */
const settled = (queryClient: QueryClient) =>
  waitFor(() => {
    const state = queryClient.getQueryState(valueChainQuery('demo').queryKey);
    expect(state?.fetchStatus).toBe('idle');
    expect((state?.dataUpdateCount ?? 0) + (state?.errorUpdateCount ?? 0)).toBeGreaterThan(0);
  });
/** Every state the tab row and the menu's button take from now on. */
function watch() {
  const seen = new Set<string>();
  const look = () =>
    seen.add(
      [...tabs(), screen.queryByRole('button', { name: 'Einstellungen' }) ? '⚙' : '-'].join(' '),
    );
  look();
  const observer = new MutationObserver(look);
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  return () => {
    observer.disconnect();
    return [...seen];
  };
}

describe('the tab row (owner decision 56)', () => {
  it('shows a project with a chain its tab last, with the open placements', async () => {
    const { queryClient } = setup(() => json(withChain));
    await screen.findByRole('navigation', { name: 'Projektbereiche' });
    await waitFor(() => expect(tabs()).toEqual([...STANDARD, 'Wertschöpfungskette']));
    await settled(queryClient);
    expect(chainTab()?.textContent).toBe('Wertschöpfungskette2 Platzierungen zu prüfen');
    expect(chainTab()?.getAttribute('href')).toBe('/projects/demo/value-chain');
    // „Prozessnetz“ leads to the map, a page of its own, and counts nothing (its open work is the
    // relations')
    const map = within(nav()).getByRole('link', { name: 'Prozessnetz' });
    expect(map.getAttribute('href')).toBe('/projects/demo/network');
    expect(map.textContent).toBe('Prozessnetz');
    expect(map.getAttribute('aria-current')).toBeNull();
  });

  it('shows a project without one the four standard tabs only', async () => {
    const { queryClient } = setup(none);
    await screen.findByTestId('next-step');
    await settled(queryClient);
    expect(tabs()).toEqual(STANDARD);
    expect(document.body.textContent).not.toContain('Wertschöpfungskette');
  });

  it('waits for the first answer, then adds the tab after the others', async () => {
    let answer: (r: Response) => void = () => undefined;
    setup(() => new Promise<Response>((resolve) => (answer = resolve)));
    await screen.findByRole('navigation', { name: 'Projektbereiche' });
    await waitFor(() => expect(within(nav()).getAllByRole('link')).toHaveLength(4));
    expect(tabs()).toEqual(STANDARD);
    const before = within(nav()).getAllByRole('link');
    answer(json(withChain));
    await waitFor(() => expect(chainTab()).not.toBeNull());
    // no other tab moved or was replaced
    expect(within(nav()).getAllByRole('link').slice(0, 4)).toEqual(before);
  });

  it('shows the tab when asking for the chain failed, also while it asks again', async () => {
    const { queryClient, server } = setup(broken);
    await waitFor(() => expect(chainTab()).not.toBeNull());
    expect(tabs()).toEqual([...STANDARD, 'Wertschöpfungskette']);
    expect(chainTab()?.textContent).toBe('Wertschöpfungskette');
    const seen = watch();
    await queryClient.refetchQueries({ queryKey: valueChainQuery('demo').queryKey });
    expect(seen()).toEqual([`${STANDARD.join(' ')} Wertschöpfungskette ⚙`]);
    server.chain = none;
    await queryClient.refetchQueries({ queryKey: valueChainQuery('demo').queryKey });
    await waitFor(() => expect(chainTab()).toBeNull());
  });

  it('drops the tab once the chain is deleted, and brings it with the next one', async () => {
    const { queryClient, server } = setup(() => json(withChain));
    await waitFor(() => expect(chainTab()).not.toBeNull());
    server.chain = none;
    await queryClient.refetchQueries({ queryKey: valueChainQuery('demo').queryKey });
    await waitFor(() => expect(tabs()).toEqual(STANDARD));
    server.chain = () => json(withChain);
    await queryClient.refetchQueries({ queryKey: valueChainQuery('demo').queryKey });
    await waitFor(() => expect(tabs()).toEqual([...STANDARD, 'Wertschöpfungskette']));
  });

  it('keeps the tabs, the menu and the numbers through a refetch without a chain', async () => {
    const { calls, queryClient } = setup(none, { role: 'editor' });
    await screen.findByRole('button', { name: 'Einstellungen' });
    await waitFor(() => expect(screen.queryByTestId('next-step-loading')).toBeNull());
    const asked = calls.filter((c) => `${c.method} ${c.path}` === CHAIN).length;
    const seen = watch();
    let loading = false;
    const observer = new MutationObserver(() => {
      loading ||= screen.queryByTestId('next-step-loading') !== null;
    });
    observer.observe(document.body, { childList: true, subtree: true });
    // what every write in the project does
    await queryClient.invalidateQueries({ queryKey: projectQuery('demo').queryKey });
    await queryClient.refetchQueries({ queryKey: valueChainQuery('demo').queryKey });
    observer.disconnect();
    expect(calls.filter((c) => `${c.method} ${c.path}` === CHAIN).length).toBeGreaterThan(asked);
    expect(seen()).toEqual([`${STANDARD.join(' ')} ⚙`]);
    expect(loading).toBe(false);
  });

  it('keeps „Als Nächstes“ while a failed request is asked again', async () => {
    const { queryClient, server } = setup(none);
    server.landscape = broken;
    await waitFor(() => expect(screen.queryByTestId('next-step-loading')).toBeNull());
    await queryClient.resetQueries({ queryKey: landscapeQuery('demo').queryKey });
    await waitFor(() => expect(screen.queryByTestId('next-step-loading')).toBeNull());
    expect(queryClient.getQueryState(landscapeQuery('demo').queryKey)?.status).toBe('error');
    server.landscape = () => new Promise<Response>(() => undefined);
    void queryClient.refetchQueries({ queryKey: landscapeQuery('demo').queryKey });
    await waitFor(() =>
      expect(queryClient.getQueryState(landscapeQuery('demo').queryKey)?.fetchStatus).toBe(
        'fetching',
      ),
    );
    // the page renders the refetch's state in a task of its own
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByTestId('next-step-loading')).toBeNull();
  });

  it.each([
    ['/relations', 'incorporated', 'relations-agent-start'],
    ['/review', 'waiting_for_agent', 'review-agent-start'],
  ] as const)('starts the agent from %s without the placements', async (path, stage, start) => {
    const { queryClient, user } = setup(none, { path: `/projects/demo${path}`, stage });
    const button = await screen.findByTestId(start);
    await settled(queryClient);
    await user.click(button);
    const text = screen.getByTestId('agent-start').textContent;
    expect(text).toContain('/analyzr:relations demo');
    expect(text).not.toContain('/analyzr:placements');
    expect(text).not.toContain('Wertschöpfungskette');
  });

  it.each([
    ['with a chain', () => json(withChain)],
    ['without one', none],
    ['while it is asked for', () => new Promise<Response>(() => undefined)],
    ['when asking failed', broken],
  ])('marks the chain’s tab on its step views %s', async (_, chain) => {
    setup(chain, { path: '/projects/demo/value-chain/steps/s-1', role: 'viewer' });
    await waitFor(() => expect(chainTab()?.getAttribute('aria-current')).toBe('page'));
    expect(tabs()).toEqual([...STANDARD, 'Wertschöpfungskette']);
    expect(nav().querySelectorAll('[aria-current]')).toHaveLength(1);
  });

  it.each([
    ['', 'Übersicht'],
    ['/review', 'Relationen'],
    ['/relations', 'Relationen'],
    ['/open-questions', 'Offene Fragen'],
  ])('marks %s as „%s“, without a chain too', async (path, name) => {
    setup(none, { path: `/projects/demo${path}` });
    await screen.findByRole('navigation', { name: 'Projektbereiche' });
    await waitFor(() =>
      expect(
        within(nav())
          .getAllByRole('link')
          .filter((l) => l.getAttribute('aria-current') === 'page')
          .map((l) => l.textContent.replace(/\d+.*/, '')),
      ).toEqual([name]),
    );
  });
});

describe('the tab row on a phone (§3.1 item 5)', () => {
  /** A layout for jsdom, which has none: a row of 320 px with tabs of 100 px. */
  const ROW = 320;
  const TAB = 100;
  const own = (prop: string, get: (el: HTMLElement) => number) =>
    vi.spyOn(HTMLElement.prototype, prop as 'clientWidth', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return get(this);
    });
  function layout() {
    const isRow = (el: Element) => el.getAttribute('aria-label') === 'Projektbereiche';
    // jsdom has both on Element only
    for (const prop of ['clientWidth', 'scrollWidth'])
      Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get: () => 0 });
    own('clientWidth', (el) => (isRow(el) ? ROW : 0));
    own('scrollWidth', (el) => (isRow(el) ? el.children.length * TAB : 0));
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      const row = this.parentElement;
      if (isRow(this)) return new DOMRect(0, 0, ROW, 40);
      if (row && isRow(row))
        return new DOMRect([...row.children].indexOf(this) * TAB - row.scrollLeft, 0, TAB, 40);
      return new DOMRect();
    });
  }
  afterEach(() => {
    vi.restoreAllMocks();
    for (const prop of ['clientWidth', 'scrollWidth'])
      Reflect.deleteProperty(HTMLElement.prototype, prop);
  });
  const more = () => [
    screen.queryByTestId('tabs-more-left') !== null,
    screen.queryByTestId('tabs-more-right') !== null,
  ];

  it('says on which side more tabs lie, a sign for the eye only', async () => {
    layout();
    const { queryClient } = setup(() => json(withChain));
    await waitFor(() => expect(chainTab()).not.toBeNull());
    await settled(queryClient);
    await waitFor(() => expect(more()).toEqual([false, true]));
    expect(screen.getByTestId('tabs-more-right').getAttribute('aria-hidden')).toBe('true');
    expect(nav().contains(screen.getByTestId('tabs-more-right'))).toBe(false);
    nav().scrollLeft = 60;
    act(() => void nav().dispatchEvent(new Event('scroll')));
    expect(more()).toEqual([true, true]);
    nav().scrollLeft = 5 * TAB - ROW;
    act(() => void nav().dispatchEvent(new Event('scroll')));
    expect(more()).toEqual([true, false]);
  });

  it('says so too when the chain’s tab is what makes the row too long', async () => {
    layout();
    own('clientWidth', (el) => (el.getAttribute('aria-label') === 'Projektbereiche' ? 420 : 0));
    let answer: (r: Response) => void = () => undefined;
    const { queryClient } = setup(() => new Promise<Response>((resolve) => (answer = resolve)));
    await screen.findByRole('button', { name: 'Einstellungen' });
    await waitFor(() => expect(tabs()).toEqual(STANDARD));
    expect(more()).toEqual([false, false]);
    // a failed read: the tab comes without a badge, so no number of the row changes with it
    answer(broken());
    await settled(queryClient);
    await waitFor(() => expect(more()).toEqual([false, true]));
  });

  it.each([
    // the tab's box is 200 to 300 and 300 to 400 of the row, 48 px of the next one beside it
    ['/review', 'Relationen', 200 + TAB + 48 - ROW],
    ['/open-questions', 'Offene Fragen', 300 + TAB + 48 - ROW],
  ])('scrolls %s into view with a bit of the next tab', async (path, name, left) => {
    layout();
    const { queryClient } = setup(() => json(withChain), { path: `/projects/demo${path}` });
    await waitFor(() => expect(chainTab()).not.toBeNull());
    await settled(queryClient);
    expect(within(nav()).getByRole('link', { current: 'page' }).textContent).toContain(name);
    await waitFor(() => expect(nav().scrollLeft).toBe(left));
  });
});

describe('the menu „Einstellungen“ (owner decision 56)', () => {
  const OWNERS = [
    ['Agent verbinden', '/projects/demo/agents'],
    ['Annahmeregeln', '/projects/demo/rules'],
  ];
  const CREATE = ['Wertschöpfungskette anlegen', '/projects/demo/value-chain'];
  const chain = (detail: ValueChainDetail | null) => (detail ? () => json(detail) : none);

  it.each([
    ['an owner', 'owner', null, [...OWNERS, CREATE]],
    ['an owner', 'owner', withChain, OWNERS],
    ['an editor', 'editor', null, [CREATE]],
  ] as const)('offers %s (%s, chain %o) what they may do', async (_, role, detail, entries) => {
    const { queryClient, user } = setup(chain(detail), { role });
    await screen.findByRole('navigation', { name: 'Projektbereiche' });
    await settled(queryClient);
    const gear = await screen.findByRole('button', { name: 'Einstellungen' });
    await user.click(gear);
    const menu = screen.getByRole('menu', { name: 'Einstellungen' });
    const items = within(menu).getAllByRole('menuitem');
    expect(items.map((i) => [i.textContent, i.getAttribute('href')])).toEqual(entries);
    expect(document.activeElement).toBe(items[0]);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(gear);
  });

  it.each([
    ['an editor of a project with a chain', { role: 'editor' as const }, withChain],
    ['a viewer of one without', { role: 'viewer' as const }, null],
    ['the read-only demo without one', { role: 'viewer' as const, demo: true }, null],
    ['a viewer of one with a chain', { role: 'viewer' as const }, withChain],
  ])('is not there for %s', async (_, who, detail) => {
    const { queryClient } = setup(chain(detail), who);
    await screen.findByTestId('next-step');
    await settled(queryClient);
    expect(screen.queryByRole('button', { name: 'Einstellungen' })).toBeNull();
    // whoever cannot create a chain reads of none (D9)
    if (detail === null) expect(document.body.textContent).not.toContain('Wertschöpfungskette');
  });

  it('does not offer to create a chain while it is not known whether there is one', async () => {
    const { user } = setup(broken);
    await user.click(await screen.findByRole('button', { name: 'Einstellungen' }));
    await waitFor(() => expect(chainTab()).not.toBeNull());
    expect(
      within(screen.getByRole('menu', { name: 'Einstellungen' }))
        .getAllByRole('menuitem')
        .map((i) => i.textContent),
    ).toEqual(OWNERS.map(([name]) => name));
  });

  it('stands left of „Hochladen“, so its appearance does not move that button', async () => {
    let answer: (r: Response) => void = () => undefined;
    setup(() => new Promise<Response>((resolve) => (answer = resolve)), { role: 'editor' });
    const upload = await screen.findByRole('link', { name: 'Hochladen' });
    expect(screen.queryByRole('button', { name: 'Einstellungen' })).toBeNull();
    answer(none());
    const gear = await screen.findByRole('button', { name: 'Einstellungen' });
    expect(gear.compareDocumentPosition(upload) & Node.DOCUMENT_POSITION_FOLLOWING).toBeGreaterThan(
      0,
    );
    expect(upload.nextElementSibling).toBeNull();
  });

  it('keeps its entries and the focus while it is open, also when a chain appears meanwhile', async () => {
    const { queryClient, server, user } = setup(none, { role: 'editor' });
    await user.click(await screen.findByRole('button', { name: 'Einstellungen' }));
    const entry = screen.getByRole('menuitem', { name: 'Wertschöpfungskette anlegen' });
    expect(document.activeElement).toBe(entry);
    server.chain = () => json(withChain);
    await act(() => queryClient.refetchQueries({ queryKey: valueChainQuery('demo').queryKey }));
    await waitFor(() => expect(chainTab()).not.toBeNull());
    expect(document.activeElement).toBe(entry);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Einstellungen' })).toBeNull());
  });

  it('leads an editor to the page that draws or imports one', async () => {
    const { router, user } = setup(none, { role: 'editor' });
    await user.click(await screen.findByRole('button', { name: 'Einstellungen' }));
    await user.click(screen.getByRole('menuitem', { name: 'Wertschöpfungskette anlegen' }));
    const empty = await screen.findByTestId('empty-chain', {}, { timeout: 15_000 });
    expect(router.state.location.pathname).toBe('/projects/demo/value-chain');
    expect(within(empty).getByTestId('create-chain')).toBeTruthy();
    expect(within(empty).getByTestId('import-chain')).toBeTruthy();
    expect(within(empty).getByTestId('push-command')).toBeTruthy();
  }, 30_000);
});
