import { useQuery } from '@tanstack/react-query';
import { Link, Outlet, createRoute, useRouterState } from '@tanstack/react-router';
import { cn } from 'cn';
import { ChevronLeftIcon, ChevronRightIcon, SettingsIcon, UploadIcon } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import { ErrorText } from '@/components/error-text';
import { LightPopover, MENU_ITEM_CLASS } from '@/components/light-popover';
import { PageShell } from '@/components/page-shell';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiError } from '@/lib/api';
import { useProjectPermissions } from '@/lib/permissions';
import { useProjectCounts } from '@/lib/project-counts';
import { commonSourceLine } from '@/lib/provenance';
import { projectQuery } from '@/lib/queries';

import { rootRoute } from './root';

export const projectRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/projects/$project',
  component: ProjectLayout,
});

type TabPath =
  | '/projects/$project'
  | '/projects/$project/network'
  | '/projects/$project/review'
  | '/projects/$project/open-questions'
  | '/projects/$project/value-chain';

/**
 * One of the object tabs (UX-SIMPLIFICATION.md §2.2, owner decisions 26 and
 * 56): its badge counts that object's open work, never 0 (P7), and
 * „Prozessnetz“ has none, since its open work is the relations'; `active` is
 * decided by the layout, since „Relationen“ covers `/review` and `/relations`.
 */
function TabLink({
  to,
  children,
  count,
  hint,
  incomplete,
  active,
}: {
  to: TabPath;
  children: ReactNode;
  count?: number | undefined;
  /** What the count counts, for screen readers. */
  hint?: string;
  /** Why the count may be too low (blind review 15): shown as „+“ after it, said as its hint. */
  incomplete?: string | undefined;
  active: boolean;
}) {
  const { project } = projectRoute.useParams();
  return (
    <Link
      to={to}
      params={{ project }}
      activeOptions={{ exact: true, includeSearch: false }}
      aria-current={active ? 'page' : undefined}
      data-status={active ? 'active' : undefined}
      className="relative inline-flex shrink-0 items-center gap-1.5 rounded-md px-1 pt-1 pb-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none data-[status=active]:text-foreground data-[status=active]:after:absolute data-[status=active]:after:inset-x-0 data-[status=active]:after:-bottom-px data-[status=active]:after:h-0.5 data-[status=active]:after:bg-primary"
    >
      {children}
      {count === undefined || (count === 0 && incomplete === undefined) ? null : (
        <span
          className="rounded-sm bg-muted px-1.5 text-xs tabular-nums"
          title={incomplete}
          data-incomplete={incomplete === undefined ? undefined : true}
        >
          {count}
          {incomplete === undefined ? null : <span aria-hidden>+</span>}
          {hint ? <span className="sr-only"> {hint}</span> : null}
          {incomplete === undefined ? null : <span className="sr-only">. {incomplete}</span>}
        </span>
      )}
    </Link>
  );
}

/**
 * The menu „Einstellungen“: „Agent verbinden“ and „Annahmeregeln“ for owners
 * (Q1), and in a project without a value chain „Wertschöpfungskette anlegen“
 * for whoever may (owner decision 56): its empty page, to draw or import one.
 * Without an entry no gear. While the menu is open its entries stay: a chain
 * that appears meanwhile (made elsewhere) does not take the focused one away.
 */
function SettingsMenu({
  project,
  owner,
  createChain,
}: {
  project: string;
  owner: boolean;
  createChain: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [offered, setOffered] = useState(createChain);
  if (!open && offered !== createChain) setOffered(createChain);
  const close = () => setOpen(false);
  if (!owner && !offered) return null;
  return (
    <LightPopover
      open={open}
      onOpenChange={setOpen}
      role="menu"
      label="Einstellungen"
      testId="settings-menu"
      trigger={(props) => (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Einstellungen"
          title="Einstellungen"
          data-testid="settings"
          {...props}
        >
          <SettingsIcon />
        </Button>
      )}
    >
      {owner ? (
        <>
          <Link
            role="menuitem"
            to="/projects/$project/agents"
            params={{ project }}
            className={MENU_ITEM_CLASS}
            onClick={close}
          >
            Agent verbinden
          </Link>
          <Link
            role="menuitem"
            to="/projects/$project/rules"
            params={{ project }}
            className={MENU_ITEM_CLASS}
            onClick={close}
          >
            Annahmeregeln
          </Link>
        </>
      ) : null}
      {offered ? (
        <Link
          role="menuitem"
          to="/projects/$project/value-chain"
          params={{ project }}
          className={MENU_ITEM_CLASS}
          onClick={close}
        >
          Wertschöpfungskette anlegen
        </Link>
      ) : null}
    </LightPopover>
  );
}

/** What shows beside the active tab in the scrolling row (px): its badge clear of {@link RowEdge}. */
const TAB_PEEK = 48;

/**
 * The tab row on a phone (§3.1 item 5): it scrolls sideways, so the active
 * tab is scrolled into it on every route change, with a bit of its neighbour,
 * and {@link RowEdge} says on which sides more lies (`before`, `after`).
 * `row` is what widens or narrows it: the badges, whether the chain's tab
 * shows and what stands beside the row.
 */
function useTabRow(active: string, row: string) {
  const ref = useRef<HTMLElement>(null);
  const [before, setBefore] = useState(false);
  const [after, setAfter] = useState(false);
  useEffect(() => {
    const nav = ref.current;
    if (!nav) return;
    const tab = nav.querySelector<HTMLElement>('[aria-current=page]');
    if (tab && nav.scrollWidth > nav.clientWidth) {
      const view = nav.getBoundingClientRect();
      const box = tab.getBoundingClientRect();
      const right = box.right + TAB_PEEK - view.right;
      const left = view.left + TAB_PEEK - box.left;
      if (right > 0) nav.scrollLeft += right;
      else if (left > 0) nav.scrollLeft -= left;
    }
    const update = () => {
      setBefore(nav.scrollLeft > 1);
      setAfter(nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 1);
    };
    update();
    nav.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      nav.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [active, row]);
  return [ref, before, after] as const;
}

/**
 * More tabs lie on this side of the scrolling row: a chevron on a fade, so it
 * shows also where the row ends between two tabs. A sign only, not a button.
 */
function RowEdge({ side }: { side: 'left' | 'right' }) {
  const Icon = side === 'left' ? ChevronLeftIcon : ChevronRightIcon;
  return (
    <span
      aria-hidden
      data-testid={`tabs-more-${side}`}
      className={cn(
        'pointer-events-none absolute top-0 bottom-px flex w-8 items-center from-background from-50% to-transparent pb-1 text-muted-foreground',
        side === 'left' ? 'left-0 bg-linear-to-r' : 'right-0 justify-end bg-linear-to-l',
      )}
    >
      <Icon className="size-4" />
    </span>
  );
}

/** Pages of the project without a tab of their own: their crumb names them. */
const SECTIONS: Record<string, string> = {
  upload: 'Hochladen',
  agents: 'Agent verbinden',
  rules: 'Annahmeregeln',
  findings: 'Befunde',
};

/**
 * The project shell (UX-SIMPLIFICATION.md §2.2, §3.1): the project's name with
 * its key, the object tabs „Übersicht“, „Prozessnetz“, „Relationen“ and
 * „Offene Fragen“, then „Wertschöpfungskette“ where there is one (owner
 * decision 56: processes and their network are the standard, a chain is not;
 * last, so no other tab moves when it appears), each badge from
 * `useProjectCounts`, and pinned at the right, outside the scrolling part, the
 * menu „Einstellungen“ (owners; editors while it lets them create a chain) and
 * the button „Hochladen“ (editors and owners), the button last, so the menu's
 * appearance does not move it. The map and the chain
 * are pages of their own outside this shell; the chain's step views are in it.
 * The URLs stay: `/review` and `/relations` are both „Relationen“, `/upload`,
 * `/agents`, `/rules` and `/findings` name themselves in the crumb.
 */
function ProjectLayout() {
  const { project } = projectRoute.useParams();
  const info = useQuery(projectQuery(project));
  const counts = useProjectCounts(project);
  const can = useProjectPermissions(project);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const notFound = info.error instanceof ApiError && info.error.status === 404;
  const base = `/projects/${project}`;
  const rest = pathname.startsWith(`${base}/`) ? pathname.slice(base.length + 1) : '';
  const section = SECTIONS[rest.split('/')[0] ?? ''];
  const name = info.data?.name ?? project;
  // Every model from one system (UX8, §3.1 item 3): „Aus Signavio · exportiert am 14.10.2026“.
  const origin = counts.models ? commonSourceLine(counts.models) : null;
  const onChain = rest.startsWith('value-chain');
  const chainTab = onChain || counts.chainTab;
  const createChain = can.canReview && counts.chain === null;
  const [rowRef, tabsBefore, tabsAfter] = useTabRow(
    rest.split('/')[0] ?? '',
    [
      counts.reviewItems,
      counts.openPlacements,
      counts.ask,
      counts.askIncomplete,
      chainTab,
      can.canWrite,
      can.isOwner || createChain,
    ].join(),
  );

  return (
    <PageShell
      crumbs={
        <>
          <ChevronRightIcon className="size-4 shrink-0" aria-hidden />
          {section ? (
            <>
              <Link
                to="/projects/$project"
                params={{ project }}
                className="truncate hover:text-foreground"
              >
                {name}
              </Link>
              <ChevronRightIcon className="size-4 shrink-0" aria-hidden />
              <span className="shrink-0 text-foreground" aria-current="page">
                {section}
              </span>
            </>
          ) : (
            <span className="truncate text-foreground" aria-current="page">
              {name}
            </span>
          )}
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-0.5">
        {info.isPending ? (
          <Skeleton className="h-9 w-64" />
        ) : (
          <h1 className="text-[28px] leading-tight font-bold break-words">{name}</h1>
        )}
        <p className="flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
          <span className="font-mono" data-testid="project-key">
            {project}
          </span>
          {origin ? (
            <>
              <span aria-hidden>·</span>
              <span data-testid="project-source">{origin}</span>
            </>
          ) : null}
        </p>
      </div>
      {info.isError ? (
        <Alert variant="destructive">
          <AlertTitle>
            {notFound ? 'Projekt nicht gefunden' : 'Projekt konnte nicht geladen werden'}
          </AlertTitle>
          <AlertDescription>
            {notFound ? (
              `Es gibt kein Projekt „${project}“, oder du hast keinen Zugriff.`
            ) : (
              <ErrorText error={info.error} />
            )}
          </AlertDescription>
        </Alert>
      ) : (
        <>
          <div className="-mt-2 flex min-w-0 items-end gap-2 border-b" data-testid="project-tabs">
            <div className="relative -mb-px flex min-w-0 flex-1">
              <nav
                ref={rowRef}
                aria-label="Projektbereiche"
                className="flex min-w-0 flex-1 scroll-px-12 gap-5 overflow-x-auto whitespace-nowrap [scrollbar-width:none]"
              >
                <TabLink to="/projects/$project" active={rest === ''}>
                  Übersicht
                </TabLink>
                <TabLink to="/projects/$project/network" active={false}>
                  Prozessnetz
                </TabLink>
                <TabLink
                  to="/projects/$project/review"
                  active={rest.startsWith('review') || rest.startsWith('relations')}
                  count={counts.reviewItems}
                  hint="zu prüfen"
                >
                  Relationen
                </TabLink>
                <TabLink
                  to="/projects/$project/open-questions"
                  active={rest.startsWith('open-questions')}
                  count={counts.ask}
                  hint="zu klären"
                  incomplete={counts.askIncomplete}
                >
                  Offene Fragen
                </TabLink>
                {chainTab ? (
                  <TabLink
                    to="/projects/$project/value-chain"
                    active={onChain}
                    count={counts.openPlacements}
                    hint="Platzierungen zu prüfen"
                  >
                    Wertschöpfungskette
                  </TabLink>
                ) : null}
              </nav>
              {tabsBefore ? <RowEdge side="left" /> : null}
              {tabsAfter ? <RowEdge side="right" /> : null}
            </div>
            {/* Write entries only for whoever may use them (never on the read-only demo). */}
            {can.canWrite || can.isOwner ? (
              <div className="flex shrink-0 items-center gap-1 pb-1.5">
                <SettingsMenu project={project} owner={can.isOwner} createChain={createChain} />
                {can.canWrite ? (
                  <Button
                    asChild
                    variant={section === 'Hochladen' ? 'secondary' : 'outline'}
                    size="sm"
                  >
                    <Link
                      to="/projects/$project/upload"
                      params={{ project }}
                      aria-label="Hochladen"
                    >
                      <UploadIcon data-icon="inline-start" />
                      <span className="hidden sm:inline">Hochladen</span>
                    </Link>
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
          <Outlet />
        </>
      )}
    </PageShell>
  );
}
