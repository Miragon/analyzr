import type { NetworkEdge, NetworkEdgeType, NetworkNode, NetworkMember } from '@analyzr/client';
import { compareNames } from '@analyzr/contracts/network-layout';
import { useQueries } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import {
  ArrowLeftIcon,
  ChevronDownIcon,
  InfoIcon,
  ExternalLinkIcon,
  FocusIcon,
  LocateIcon,
  NetworkIcon,
  SearchIcon,
} from 'lucide-react';
import { useId, useState, type KeyboardEvent, type ReactNode } from 'react';

import { StageBadge, StatusBadge } from '@/components/badges';
import { PlainText } from '@/components/review/plain-text';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Kbd } from '@/components/ui/kbd';
import {
  ENDPOINT_STATES,
  FINDING_KINDS,
  RELATION_STATUSES,
  TIERS,
  TIER_FIELD_LABEL,
  formatConfidence,
} from '@/lib/labels';
import {
  EDGE_TYPE_ORDER,
  edgePasses,
  edgeStatusText,
  edgeNoun,
  edgeTypeLabel,
  formatCount,
  memberFlagLine,
  memberLine,
  mostConnected,
  NEIGHBOURS_SHOWN_LIST,
  neighboursShown,
  nodeTitle,
  openEndNodes,
  shownCount,
  type NetworkFilters,
  type SearchHits,
  type ShownNetwork,
} from '@/lib/network';
import type { MapOrigin, MapState } from '@/lib/network-search';
import { MAX_NETWORK_PROCESSES } from '@/lib/limits';
import { relationQuery } from '@/lib/queries';
import { backOnEscape } from '@/lib/use-shortcuts';

import { EDGE_TYPE_ICONS } from './edge-icons';
import { LINE_DASH, THIN_TYPES, edgeGlyphs, pathOf, type Glyph } from './edge-style';

const LINK = 'text-link underline-offset-4 hover:underline';

export function Section({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

/** A process as a button that selects it: its name, and a number at the right or a note below. */
function ProcessRow({
  node,
  shared,
  onSelect,
  extra,
  note,
}: {
  node: NetworkNode;
  /** The names several processes carry (`nodeTitle`). */
  shared: ReadonlySet<string>;
  onSelect: (ref: string) => void;
  extra?: ReactNode;
  note?: string | undefined;
}) {
  const title = nodeTitle(node, shared);
  return (
    <li className="flex min-w-0 flex-col text-sm">
      <span className="flex items-center justify-between gap-2">
        <button
          type="button"
          className="min-w-0 truncate text-left text-link hover:underline"
          title={title}
          onClick={() => onSelect(node.ref)}
          data-focus-key={node.ref}
        >
          {title}
        </button>
        {extra === undefined ? null : (
          <span className="shrink-0 text-muted-foreground tabular-nums">{extra}</span>
        )}
      </span>
      {note ? <span className="text-xs text-muted-foreground">{note}</span> : null}
    </li>
  );
}

// ---------------------------------------------------------------- search

/**
 * Hits listed under the search before „und n weitere“; beside „Liste“ five, in place of „Am
 * stärksten verbunden“, so a full page stays within UX9's 60 controls (M5 §4.6).
 */
const HITS_SHOWN = { net: 8, list: 5 } as const;

/**
 * „Prozess suchen …“ (M5 §4.5): the counter „3 Treffer“, the first hits as
 * buttons, those by their own name first, any other with what matched, Enter
 * selects the first; without a hit „Kein Prozess passt“ with „Alle zeigen“.
 * Past `MAX_NETWORK_PROCESSES` it says that the search sees the first 2,000
 * processes. Beside „Liste“ the table shows only the connections the hits
 * touch.
 */
export function NetworkSearchBox({
  value,
  onChange,
  hits: { processes: hits, reasons },
  shared,
  onPick,
  pastMax,
  list,
  folded,
  testId = 'network-search',
}: {
  value: string;
  onChange: (value: string) => void;
  hits: SearchHits;
  shared: ReadonlySet<string>;
  onPick: (ref: string) => void;
  pastMax: boolean;
  /** Beside „Liste“, which shows the hits' connections. */
  list: boolean;
  /** No hits listed: a phone's expanded sheet covers „Liste“ then. */
  folded: boolean;
  testId?: string;
}) {
  const shown = folded ? 0 : HITS_SHOWN[list ? 'list' : 'net'];
  const statusId = useId();
  const searching = value.trim() !== '';
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const first = hits[0];
    if (event.key === 'Enter' && first) {
      event.preventDefault();
      onPick(first.ref);
    }
  };
  return (
    <div className="flex flex-col gap-1.5">
      <div className="relative">
        <SearchIcon
          className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          type="search"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Prozess suchen …"
          aria-label="Prozess suchen"
          aria-describedby={statusId}
          className="pl-8"
          data-testid={testId}
        />
      </div>
      <div
        id={statusId}
        aria-live="polite"
        className="flex flex-col gap-1.5 text-xs text-muted-foreground"
      >
        {searching && hits.length === 0 ? (
          <div
            className="flex items-center justify-between gap-2 text-sm text-foreground"
            data-testid="network-no-hit"
          >
            <span>Kein Prozess passt</span>
            <Button variant="outline" size="xs" onClick={() => onChange('')}>
              Alle zeigen
            </Button>
          </div>
        ) : null}
        {searching && hits.length > 0 ? (
          <span data-testid="network-hit-count">
            {`${formatCount(hits.length)} Treffer`}
            {list ? '; die Liste zeigt ihre Verbindungen' : ''}
          </span>
        ) : null}
        {pastMax ? (
          <p>{`Die Suche sieht die ersten ${formatCount(MAX_NETWORK_PROCESSES)} Prozesse.`}</p>
        ) : null}
      </div>
      {searching && hits.length > 0 && shown > 0 ? (
        <ul className="flex flex-col gap-1" data-testid="network-hits">
          {hits.slice(0, shown).map((n) => (
            <ProcessRow
              key={n.ref}
              node={n}
              shared={shared}
              onSelect={onPick}
              note={reasons.get(n.ref)}
            />
          ))}
          {hits.length > shown ? (
            <li className="text-xs text-muted-foreground">
              {`und ${formatCount(hits.length - shown)} weitere – such genauer`}
            </li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- legend

const LINE_ENDS: { type: NetworkEdgeType; text: string }[] = [
  { type: 'call', text: 'gefüllter Pfeil' },
  { type: 'message', text: 'offener Pfeil ab einem kleinen Kreis' },
  { type: 'signal', text: 'hohler Pfeil' },
  { type: 'trigger', text: 'Punkt' },
  { type: 'manual', text: 'Querstrich' },
  { type: 'flow', text: 'dünner offener Pfeil' },
];
const LINE_STYLES = [
  { label: RELATION_STATUSES.accepted.label, text: 'durchgezogen', dash: LINE_DASH.accepted },
  { label: RELATION_STATUSES.proposed.label, text: 'gestrichelt', dash: LINE_DASH.proposed },
  { label: RELATION_STATUSES.held.label, text: 'gepunktet', dash: LINE_DASH.held },
];

/** A glyph of the canvas (`edge-style.ts`) in the text's colour, the hollow one on the paper. */
function GlyphShape({ glyph }: { glyph: Glyph }) {
  const fill =
    glyph.paint === 'solid' ? 'currentColor' : glyph.paint === 'stroke' ? 'none' : undefined;
  const className = glyph.paint === 'hollow' ? 'fill-background' : undefined;
  return glyph.shape === 'circle' ? (
    <circle cx={glyph.cx} cy={glyph.cy} r={glyph.r} fill={fill} className={className} />
  ) : (
    <path d={glyph.d} fill={fill} className={className} />
  );
}

/** The line end of `type` as the canvas draws it, on a short line. */
function LineEndSwatch({ type }: { type: NetworkEdgeType }) {
  const glyphs = edgeGlyphs(type, [
    { x: 2, y: 7 },
    { x: 34, y: 7 },
  ]);
  if (glyphs === null) return null;
  return (
    <svg
      width="36"
      height="14"
      aria-hidden
      className="shrink-0 text-muted-foreground"
      stroke="currentColor"
      strokeWidth={THIN_TYPES.has(type) ? 1 : 1.5}
      strokeLinejoin="round"
    >
      <path d={pathOf(glyphs.line)} fill="none" />
      {glyphs.start ? <GlyphShape glyph={glyphs.start} /> : null}
      <GlyphShape glyph={glyphs.end} />
    </svg>
  );
}

/** „Legende“ (M5 §4.3), collapsible inside the panel: line ends, line styles, the overlays. */
export function NetworkLegend() {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <section className="flex flex-col gap-1.5">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-1 self-start text-xs font-medium text-muted-foreground hover:text-foreground"
        data-testid="network-legend-toggle"
      >
        Legende
        <ChevronDownIcon className={open ? 'size-3.5 rotate-180' : 'size-3.5'} aria-hidden />
      </button>
      <div id={id} hidden={!open} className="flex flex-col gap-2 text-xs">
        <ul className="flex flex-col gap-1">
          {LINE_ENDS.map(({ type, text }) => (
            <li key={type} className="flex items-center gap-1.5">
              <LineEndSwatch type={type} />
              <span className="font-medium">{edgeTypeLabel(type)}</span>
              <span className="text-muted-foreground">{text}</span>
            </li>
          ))}
        </ul>
        <ul className="flex flex-col gap-1">
          {LINE_STYLES.map(({ label, text, dash }) => (
            <li key={label} className="flex items-center gap-1.5">
              <svg width="28" height="8" aria-hidden className="text-muted-foreground">
                <line
                  x1="0"
                  y1="4"
                  x2="28"
                  y2="4"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeDasharray={dash ?? undefined}
                />
              </svg>
              <span className="font-medium">{label}</span>
              <span className="text-muted-foreground">{text}</span>
            </li>
          ))}
        </ul>
        <p className="text-muted-foreground">
          „2×“: mehrere Relationen auf einer Linie. „2 offen“ oder eine Zahl rechts im Kasten:
          offene Enden eines Prozesses. Kräftig blau: die Auswahl. Blau gestrichelt umrandet: ein
          Treffer der Suche; eine blaue Linie: eine Verbindung, deren Nachricht oder Signal die
          Suche findet. Abgelehnte Relationen zeigt nur die Liste. Bei „Was betrifft eine Änderung?“
          und „Wovon hängt der Prozess ab?“ steht rechts im Kasten statt der offenen Enden der
          Abstand, in einem blauen Feld; blau umrandet, was gilt, blau hinterlegt, was nur über
          offene Relationen erreicht wird; dunkle Linien: worüber. Ein gefundener Weg: ebenso
          umrandet oder hinterlegt, dunkle Linien, „Ziel“ im Kasten des Ziels.
        </p>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- overview

/**
 * Processes with open ends listed before „und n weitere“: beside the drawing ten; beside „Liste“
 * three, so a full page of 40 rows stays within the 60 controls of UX9 (M5 §4.6) with the
 * shell, the search, the work link, the top 5 and „Prozesse ohne Verbindung“.
 */
const OPEN_ENDS_SHOWN = { net: 10, list: 3 } as const;

/**
 * The panel's overview (M5 §4.3): the search, the counts as text, the work
 * link for reviewers, „Am stärksten verbunden“, „Offene Enden“, „Ohne
 * Verbindung im Netz: n“ and the legend. Beside „Liste“ the legend is left out (it explains the
 * drawing's line ends, dashes and overlays, which „Liste“ names in words), and so is „Ohne
 * Verbindung im Netz: n“, which „Liste“ shows as its own section; while the search has hits there,
 * they take the place of „Am stärksten verbunden“. The counts follow „Status“ and „Art“.
 */
export function NetworkOverview({
  project,
  search,
  counts,
  shown,
  nodes,
  shared,
  proposals,
  canReview,
  unconnected,
  list,
  hits,
  onSelect,
}: {
  project: string;
  /** The search box, or `null` where it sits on top of the page (a phone's list). */
  search: ReactNode;
  /** „32 Prozesse, 11 von 56 Verbindungen“ (`networkCounts`). */
  counts: string;
  /** What the filters show: each process's relations there. */
  shown: ShownNetwork;
  nodes: readonly NetworkNode[];
  shared: ReadonlySet<string>;
  /** The relations waiting for a decision, as the badge „Relationen“ counts: „Vorschläge prüfen (n)“. */
  proposals: number;
  canReview: boolean;
  /** Processes without a live relation or flow (`connected` false). */
  unconnected: number;
  /** Beside „Liste“: no legend, no line „Ohne Verbindung im Netz“, fewer open ends. */
  list: boolean;
  /** The search in {@link search} lists hits. */
  hits: boolean;
  onSelect: (ref: string) => void;
}) {
  const top = list && hits ? [] : mostConnected(nodes, shown);
  const open = openEndNodes(nodes);
  const openShown = list ? OPEN_ENDS_SHOWN.list : OPEN_ENDS_SHOWN.net;
  return (
    <div className="flex flex-col gap-4" data-testid="network-overview">
      {search}
      <p
        className="text-sm outline-none"
        tabIndex={-1}
        data-panel-heading
        data-testid="network-counts"
      >
        {counts}
      </p>
      {canReview && proposals > 0 ? (
        <Link
          to="/projects/$project/review"
          params={{ project }}
          className={`self-start text-sm ${LINK}`}
          data-testid="network-review-link"
        >
          {`Vorschläge prüfen (${formatCount(proposals)})`}
        </Link>
      ) : null}
      {top.length > 0 ? (
        <Section title="Am stärksten verbunden">
          <ul className="flex flex-col gap-1" data-testid="network-top">
            {top.map((n) => (
              <ProcessRow
                key={n.ref}
                node={n}
                shared={shared}
                onSelect={onSelect}
                extra={formatCount(shown.degrees.get(n.ref) ?? 0)}
              />
            ))}
          </ul>
        </Section>
      ) : null}
      {open.length > 0 ? (
        <Section title="Offene Enden">
          <ul className="flex flex-col gap-1" data-testid="network-open-ends">
            {open.slice(0, openShown).map((n) => (
              <ProcessRow
                key={n.ref}
                node={n}
                shared={shared}
                onSelect={onSelect}
                extra={`${formatCount(n.openEnds.total)} offen`}
              />
            ))}
          </ul>
          {open.length > openShown ? (
            <p className="text-xs text-muted-foreground" data-testid="network-open-ends-more">
              {`und ${formatCount(open.length - openShown)} weitere Prozesse mit offenen Enden`}
              {list ? null : (
                <>
                  {', alle in '}
                  <Link
                    to="/projects/$project/open-questions"
                    params={{ project }}
                    className={LINK}
                  >
                    Offene Fragen
                  </Link>
                </>
              )}
            </p>
          ) : null}
        </Section>
      ) : null}
      {unconnected > 0 && !list ? (
        <p
          className="flex flex-wrap items-center gap-x-2 text-sm"
          data-testid="network-unconnected"
        >
          {`Ohne Verbindung im Netz: ${formatCount(unconnected)}`}
          <Link
            to="/projects/$project/open-questions"
            params={{ project }}
            search={{ kind: 'isolated-process' }}
            className={LINK}
          >
            Offene Fragen
          </Link>
        </p>
      ) : null}
      {list ? null : <NetworkLegend />}
    </div>
  );
}

// ---------------------------------------------------------------- process

function OpenEnds({ node }: { node: NetworkNode }) {
  const entries = Object.entries(node.openEnds.byKind).filter(([, n]) => (n ?? 0) > 0);
  if (entries.length === 0) return null;
  const label = (kind: string) =>
    kind === 'endpoint-missing'
      ? ENDPOINT_STATES.missing.label
      : kind === 'endpoint-changed'
        ? ENDPOINT_STATES.changed.label
        : (FINDING_KINDS[kind as keyof typeof FINDING_KINDS]?.label ?? kind);
  return (
    <Section title="Offene Enden">
      <ul className="flex flex-col gap-1 text-sm" data-testid="network-process-open-ends">
        {entries.map(([kind, n]) => (
          <li key={kind} className="flex justify-between gap-2">
            <span>{label(kind)}</span>
            <span className="text-muted-foreground tabular-nums">{formatCount(n ?? 0)}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/**
 * „Ausgehend (n)“ or „Eingehend (n)“, grouped by type; a row selects its edge. n counts the
 * connections listed (a neighbour joined by two types counts twice), each row its relations as
 * „2×“ under the filters. Past `limit` rows (beside „Liste“) the rest is „und n weitere“.
 */
function Neighbours({
  title,
  edges,
  shown,
  side,
  nameOf,
  onSelectEdge,
  testId,
  limit = Infinity,
}: {
  title: string;
  edges: readonly NetworkEdge[];
  shown: { filters: NetworkFilters; list: boolean };
  side: 'from' | 'to';
  nameOf: (ref: string) => string;
  onSelectEdge: (key: string) => void;
  testId: string;
  limit?: number;
}) {
  if (edges.length === 0) return null;
  // grouped by type, by name within a type; the first `limit` of that order are listed
  const ordered = EDGE_TYPE_ORDER.flatMap((type) =>
    edges
      .filter((e) => e.type === type)
      .sort((a, b) => compareNames(nameOf(a[side]), nameOf(b[side]))),
  );
  const listed = ordered.slice(0, limit);
  const groups = EDGE_TYPE_ORDER.map((type) => ({
    type,
    edges: listed.filter((e) => e.type === type),
  })).filter((g) => g.edges.length > 0);
  const rest = edges.length - listed.length;
  return (
    <Section title={`${title} (${formatCount(edges.length)})`}>
      <div className="flex flex-col gap-2" data-testid={testId}>
        {groups.map((g) => {
          const Icon = EDGE_TYPE_ICONS[g.type];
          return (
            <div key={g.type} className="flex flex-col gap-1">
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Icon className="size-3.5" aria-hidden />
                {edgeTypeLabel(g.type)}
              </p>
              <ul className="flex flex-col gap-1">
                {g.edges.map((e) => (
                  <li key={e.key} className="flex min-w-0 items-center justify-between gap-2">
                    <button
                      type="button"
                      className="min-w-0 truncate text-left text-sm text-link hover:underline"
                      onClick={() => onSelectEdge(e.key)}
                      data-focus-key={e.key}
                    >
                      {nameOf(e[side])}
                    </button>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {shownCount(e, shown.filters, shown.list) > 1
                        ? `${formatCount(shownCount(e, shown.filters, shown.list))}× · `
                        : ''}
                      {edgeStatusText(e, shown)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
        {rest > 0 ? (
          <p className="text-sm text-muted-foreground" data-testid={`${testId}-more`}>
            {`und ${formatCount(rest)} weitere in der Ansicht „Netz“`}
          </p>
        ) : null}
      </div>
    </Section>
  );
}

/** „Weg suchen“'s picker, open or not: beside „Liste“ the process view folds its lists then. */
export interface Picking {
  open: boolean;
  onOpen: (open: boolean) => void;
}

/**
 * The panel's process view (M5 §4.3): the name, „Modell: …“, the pool and the
 * phase, „Im Modell öffnen“, „Nur Umfeld zeigen“ or „Ganzes Netz“,
 * „Ausgehend (n)“ and „Eingehend (n)“ grouped by type, „Offene Enden“. The
 * lists hold what the drawing draws under the filters (beside „Liste“, with
 * Abgelehnt where it is chosen), so „und n weitere“ of the focus view points
 * at rows that are there. Beside „Liste“ they list {@link NEIGHBOURS_SHOWN_LIST} neighbours in
 * all, then „und n weitere in der Ansicht „Netz““, where they are whole, and while „Weg suchen“'s
 * „Nach …“ list is open they fold, so its options take their place (S5 D10).
 */
export function NetworkProcess({
  project,
  node,
  edges,
  filters,
  list,
  nameOf,
  focus,
  onFocus,
  onWhole,
  onSelectEdge,
  onBack,
  map,
  actions,
}: {
  project: string;
  node: NetworkNode;
  /** „Was betrifft eine Änderung?“, „Wovon hängt der Prozess ab?“ and „Weg suchen“ (M5 §4.8). */
  actions?: (picking: Picking) => ReactNode;
  /** The map's state but `process`, for the way back from the screens the links open. */
  map: MapState | undefined;
  /** The edges the panel knows: the overview's, or the focus answer's past an overview bound. */
  edges: readonly NetworkEdge[];
  /** „Status“ and „Art“: the lists show what they let through. */
  filters: NetworkFilters;
  /** Beside „Liste“: Abgelehnt counts where it is chosen; beside the drawing only live edges. */
  list: boolean;
  nameOf: (ref: string) => string;
  /** The focus view of this process is shown. */
  focus: boolean;
  /** „Nur Umfeld zeigen“; `null` where it is not offered (the drawing is not shown). */
  onFocus: (() => void) | null;
  /** „Ganzes Netz“; `null` where the overview cannot be drawn. */
  onWhole: (() => void) | null;
  onSelectEdge: (key: string) => void;
  onBack: () => void;
}) {
  const [picking, setPicking] = useState(false);
  const shown = { filters, list };
  const own = edges.filter((e) => e.from !== e.to && edgePasses(e, filters, list));
  const outgoing = own.filter((e) => e.from === node.ref);
  const incoming = own.filter((e) => e.to === node.ref);
  const limit = list
    ? neighboursShown(outgoing.length, incoming.length, NEIGHBOURS_SHOWN_LIST)
    : { outgoing: Infinity, incoming: Infinity };
  return (
    <div
      className="flex flex-col gap-4"
      data-testid="network-process"
      onKeyDown={(e) => backOnEscape(e, onBack)}
    >
      <BackButton onBack={onBack} label="Zur Übersicht" />
      <div className="flex flex-col gap-1">
        <h2
          className="text-base font-semibold break-words outline-none"
          tabIndex={-1}
          data-panel-heading
          data-testid="network-process-name"
        >
          {node.name}
        </h2>
        <p className="text-sm break-words">{`Modell: ${node.model.name ?? node.model.key}`}</p>
        {node.poolName && node.poolName !== node.name ? (
          <p className="text-sm break-words">{`Pool: ${node.poolName}`}</p>
        ) : null}
        <span className="flex items-center gap-1.5 text-sm">
          Phase: <StageBadge stage={node.model.stage} />
        </span>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" asChild>
          <Link
            to="/projects/$project/models/$"
            params={{ project, _splat: node.model.key }}
            search={{ element: node.processId, ...linkOrigin(node.ref, map) }}
            data-testid="network-open-model"
          >
            <ExternalLinkIcon data-icon="inline-start" />
            Im Modell öffnen
          </Link>
        </Button>
        {focus && onWhole ? (
          <Button variant="outline" size="sm" onClick={onWhole} data-testid="network-whole">
            <NetworkIcon data-icon="inline-start" />
            Ganzes Netz
          </Button>
        ) : null}
        {!focus && onFocus ? (
          <Button variant="outline" size="sm" onClick={onFocus} data-testid="network-focus">
            <FocusIcon data-icon="inline-start" />
            Nur Umfeld zeigen
          </Button>
        ) : null}
      </div>
      {picking && list ? null : (
        <>
          <Neighbours
            title="Ausgehend"
            edges={outgoing}
            shown={shown}
            side="to"
            nameOf={nameOf}
            onSelectEdge={onSelectEdge}
            testId="network-outgoing"
            limit={limit.outgoing}
          />
          <Neighbours
            title="Eingehend"
            edges={incoming}
            shown={shown}
            side="from"
            nameOf={nameOf}
            onSelectEdge={onSelectEdge}
            testId="network-incoming"
            limit={limit.incoming}
          />
          {outgoing.length === 0 && incoming.length === 0 ? (
            <p className="text-sm text-muted-foreground">Keine Verbindung im Netz.</p>
          ) : null}
          <OpenEnds node={node} />
        </>
      )}
      {actions?.({ open: picking, onOpen: setPicking })}
      {list ? null : <NetworkLegend />}
    </div>
  );
}

// ---------------------------------------------------------------- the way back

/**
 * The panel's way back (M5 §4.3), as the chain's „Zur Übersicht“: the button, and Escape
 * anywhere in the view where it means nothing else.
 */
export function BackButton({ onBack, label }: { onBack: () => void; label: string }) {
  return (
    <Button
      variant="ghost"
      size="xs"
      // a long name („Zurück zu „…““) wraps inside the panel
      className="h-auto min-h-6 max-w-full self-start text-left whitespace-normal"
      onClick={onBack}
      aria-keyshortcuts="Escape"
      data-testid="network-back"
    >
      <ArrowLeftIcon data-icon="inline-start" />
      <span className="min-w-0 break-words">{label}</span>
      <Kbd className="ml-1 shrink-0" aria-hidden>
        Esc
      </Kbd>
    </Button>
  );
}

// ---------------------------------------------------------------- edge

/**
 * A link out of the map (M5 §4.2): `from=network`, the process the way back selects and the rest
 * of the map's state, so „Prozessnetz“ there returns to the view, edge, search, filters and rows
 * the link was followed from.
 */
function linkOrigin(process: string, map: MapState | undefined): MapOrigin {
  return { from: 'network', process, ...(map ? { map } : {}) };
}

/** One relation of an edge (M5 §4.3). */
function MemberRow({
  project,
  edge,
  member,
  fromModel,
  back,
  canReview,
  question,
}: {
  project: string;
  edge: NetworkEdge;
  member: NetworkMember;
  fromModel: string | null;
  /** The way back of the links: the process to select and the rest of the map's state. */
  back: MapOrigin;
  canReview: boolean;
  question: string | null;
}) {
  const decide = canReview && (member.status === 'proposed' || member.status === 'held');
  const flags = memberFlagLine(edge, member);
  return (
    <li className="flex flex-col gap-1 rounded-lg border p-2" data-testid="network-member">
      <div className="flex flex-wrap items-center gap-1.5">
        <StatusBadge status={member.status} />
        {flags ? (
          <span className="text-xs font-medium" data-testid="network-generic">
            {flags}
          </span>
        ) : null}
      </div>
      <PlainText as="span" text={memberLine(member)} className="text-sm" />
      <p className="text-xs text-muted-foreground">
        {`${TIER_FIELD_LABEL}: ${TIERS[member.tier].label} · Konfidenz ${formatConfidence(member.confidence)}`}
        {member.endpointState === 'ok' ? '' : ` · ${ENDPOINT_STATES[member.endpointState].label}`}
      </p>
      {question ? (
        <p className="text-xs" data-testid="network-question">
          <span className="font-medium">Frage des Agenten: </span>
          <PlainText as="span" text={question} />
        </p>
      ) : null}
      <div className="flex flex-wrap gap-1.5">
        <Button variant={decide ? 'default' : 'outline'} size="xs" asChild>
          <Link
            to="/projects/$project/review/$relation"
            params={{ project, relation: member.id }}
            search={back}
            data-testid="network-member-review"
          >
            {decide ? 'Prüfen' : 'Ansehen'}
          </Link>
        </Button>
        {fromModel ? (
          <Button variant="ghost" size="xs" asChild>
            <Link
              to="/projects/$project/models/$"
              params={{ project, _splat: fromModel }}
              search={{ relation: member.id, ...back }}
              data-testid="network-member-model"
            >
              <LocateIcon data-icon="inline-start" />
              Im Modell
            </Link>
          </Button>
        ) : null}
      </div>
    </li>
  );
}

/**
 * The panel's edge view (M5 §4.3): the summary line, whose names lead to their processes, so a
 * way through the network goes on from here, whether the filters hide its line, one row per
 * relation with its status, labels, „Grundlage“, confidence, „Prüfen“ or „Ansehen“ and
 * „Im Modell“, a proposal's question from `getRelation`, „Allgemeiner Name“,
 * and the last line. An in-model flow lists its names and opens its model.
 */
export function NetworkEdgeView({
  project,
  edge,
  nameOf,
  nodeOf,
  canReview,
  hidden,
  onBack,
  backLabel,
  onSelect,
  process,
  map,
}: {
  project: string;
  edge: NetworkEdge;
  nameOf: (ref: string) => string;
  nodeOf: (ref: string) => NetworkNode | undefined;
  canReview: boolean;
  /** That „Status“ or „Art“ take its line off the drawing (`hiddenText`), if they do. */
  hidden: string | null;
  onBack: () => void;
  backLabel: string;
  /** One of the edge's two processes, by its name in the summary line. */
  onSelect: (ref: string) => void;
  /** The map's selected process, if any: the way back selects it, else the edge's source. */
  process: string | undefined;
  /** The map's state but `process`, for the way back from the screens the links open. */
  map: MapState | undefined;
}) {
  const from = nodeOf(edge.from);
  const back = linkOrigin(process ?? edge.from, map);
  const proposals = edge.relations.filter((m) => m.status === 'proposed');
  const questions = useQueries({
    queries: proposals.map((m) => relationQuery(project, m.id)),
  });
  const questionOf = new Map(
    proposals.map((m, i) => [m.id, questions[i]?.data?.provenance?.question?.trim() || null]),
  );
  // in the answer's order: by the relations' ends, then id (natural key order, M5 §2.2)
  const listed = edge.relations;
  const total = edge.relationCount ?? edge.relations.length;
  const Icon = EDGE_TYPE_ICONS[edge.type];
  const end = (ref: string) => (
    <button
      type="button"
      className="text-left text-link hover:underline"
      onClick={() => onSelect(ref)}
    >
      „{nameOf(ref)}“
    </button>
  );
  return (
    <div
      className="flex flex-col gap-4 break-words"
      data-testid="network-edge"
      onKeyDown={(e) => backOnEscape(e, onBack)}
    >
      <BackButton onBack={onBack} label={backLabel} />
      <h2
        className="flex items-start gap-1.5 text-base font-semibold outline-none"
        tabIndex={-1}
        data-panel-heading
      >
        <Icon className="mt-1 size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 wrap-anywhere" data-testid="network-edge-summary">
          {edgeNoun(edge)} von {end(edge.from)} an {end(edge.to)}
        </span>
      </h2>
      {hidden ? (
        <p className="text-sm text-muted-foreground" data-testid="network-edge-hidden">
          {hidden}
        </p>
      ) : null}
      {edge.type === 'flow' ? (
        <div className="flex flex-col gap-2 text-sm">
          <p>Ein Nachrichtenfluss im selben Modell, ohne Relation und ohne Status.</p>
          {edge.keys.length > 0 ? (
            <ul className="list-disc pl-5" data-testid="network-flow-names">
              {edge.keys.map((k) => (
                <li key={k}>{k}</li>
              ))}
            </ul>
          ) : null}
          {from ? (
            <Button variant="outline" size="xs" className="self-start" asChild>
              <Link
                to="/projects/$project/models/$"
                params={{ project, _splat: from.model.key }}
                search={{ element: from.processId, ...back }}
              >
                <ExternalLinkIcon data-icon="inline-start" />
                Im Modell öffnen
              </Link>
            </Button>
          ) : null}
        </div>
      ) : (
        <>
          <ul className="flex flex-col gap-2" data-testid="network-members">
            {listed.map((m) => (
              <MemberRow
                key={m.id}
                project={project}
                edge={edge}
                member={m}
                fromModel={from?.model.key ?? null}
                back={back}
                canReview={canReview}
                question={questionOf.get(m.id) ?? null}
              />
            ))}
          </ul>
          {total > listed.length ? (
            <p className="text-sm text-muted-foreground">
              {`und ${formatCount(total - listed.length)} weitere Relationen, die `}
              <Link to="/projects/$project/relations" params={{ project }} className={LINK}>
                Relationen
              </Link>
              {' zeigt'}
            </p>
          ) : null}
        </>
      )}
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <InfoIcon className="size-3.5 shrink-0" aria-hidden />
        Entscheiden kannst du in der Prüfung; das Netz zeigt nur.
      </p>
    </div>
  );
}
