import type { NetworkEdge, NetworkNode } from '@analyzr/client';
import { Link } from '@tanstack/react-router';
import { cn } from 'cn';
import { ChevronDownIcon } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { RELATION_PAGE } from '@/lib/relation-filters';
import {
  GENERIC_FLAG,
  edgeIsGeneric,
  edgeStatusText,
  edgeTypeLabel,
  formatCount,
  memberPreview,
  nodeTitle,
  shownCount,
  type NetworkFilters,
} from '@/lib/network';

import { EDGE_TYPE_ICONS } from './edge-icons';

/** Processes without a connection listed before „und n weitere“, within the page's controls. */
const UNCONNECTED_SHOWN = 20;

/**
 * „Liste“ (M5 §4.6): the table „Verbindungen“ (Von | Art | Nach | Status |
 * Anzahl) under the page's filters, each edge with a second line of its first
 * members' element labels („+n“ for the rest), „Allgemeiner Name“ and, under a
 * step, which of its ends lie there proposed or held (S6); the
 * first `RELATION_PAGE` rows, then „Weitere … anzeigen“ (`?shown=`); then
 * „Prozesse ohne Verbindung“, closed until asked for, so a full page stays
 * within UX9's 60 controls whatever the project holds. Below 1024 px the rows
 * are stacked (P8): „Von → Nach“ as the row's button, then „Art · Status ·
 * n×“ and the labels, so nothing is cut off at the side. The accessible
 * equivalent of the drawing, and its fallback when the layout fails.
 */
export function NetworkList({
  project,
  stacked,
  rows,
  filters,
  nameOf,
  shown,
  onShownChange,
  selectedKey,
  onSelectEdge,
  unconnected,
  shared,
  onSelectProcess,
  notice,
  empty,
  noteOf,
}: {
  project: string;
  /** Below 1024 px: stacked rows instead of the table's columns. */
  stacked: boolean;
  rows: readonly NetworkEdge[];
  /** „Status“ and „Art“: „Status“ and „Anzahl“ count only the relations they show. */
  filters: NetworkFilters;
  nameOf: (ref: string) => string;
  /** Rows shown (`?shown=`), {@link RELATION_PAGE} without. */
  shown: number | undefined;
  onShownChange: (shown: number) => void;
  selectedKey: string | null;
  onSelectEdge: (key: string) => void;
  /** „Prozesse ohne Verbindung“, in German name order. */
  unconnected: readonly NetworkNode[];
  /** The names several processes carry (`nodeTitle`). */
  shared: ReadonlySet<string>;
  onSelectProcess: (ref: string) => void;
  /** Above the table: the layout failure, or a state of the page. */
  notice?: ReactNode;
  /** Instead of an empty table. */
  empty: string;
  /** Under a step (S6): which of a row's ends lie there proposed or held, as a line of text. */
  noteOf?: ((edge: NetworkEdge) => string | null) | undefined;
}) {
  const limit = shown ?? RELATION_PAGE;
  const visible = rows.slice(0, limit);
  const rest = rows.length - visible.length;
  return (
    <div className="flex flex-col gap-4" data-testid="network-list">
      {notice}
      <section aria-labelledby="network-list-title" className="flex flex-col gap-2">
        <h2 id="network-list-title" className="text-base font-semibold">
          Verbindungen
          <span className="ml-1.5 font-normal text-muted-foreground tabular-nums">
            {formatCount(rows.length)}
          </span>
        </h2>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground" data-testid="network-list-empty">
            {empty}
          </p>
        ) : stacked ? (
          <ul
            aria-labelledby="network-list-title"
            className="flex flex-col divide-y rounded-xl border bg-card"
          >
            {visible.map((e) => (
              <StackedRow
                key={e.key}
                edge={e}
                filters={filters}
                nameOf={nameOf}
                selected={e.key === selectedKey}
                onSelect={onSelectEdge}
                note={noteOf?.(e) ?? null}
              />
            ))}
          </ul>
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-labelledby="network-list-title">
              <TableHeader>
                <TableRow>
                  <TableHead>Von</TableHead>
                  <TableHead>Art</TableHead>
                  <TableHead>Nach</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Anzahl</TableHead>
                </TableRow>
              </TableHeader>
              {visible.map((e) => {
                const Icon = EDGE_TYPE_ICONS[e.type];
                const selected = e.key === selectedKey;
                const preview = memberPreview(e, filters);
                const generic = edgeIsGeneric(e);
                const note = noteOf?.(e);
                return (
                  <TableBody
                    key={e.key}
                    className={cn(selected && 'bg-accent')}
                    data-testid="network-row"
                    data-selected={selected ? 'true' : undefined}
                  >
                    <TableRow className="border-0">
                      <TableCell className="max-w-56 align-top wrap-anywhere whitespace-normal">
                        <button
                          type="button"
                          className="text-left font-medium text-link hover:underline"
                          aria-label={`${nameOf(e.from)} – ${edgeTypeLabel(e.type)} – ${nameOf(e.to)}`}
                          aria-pressed={selected}
                          onClick={() => onSelectEdge(e.key)}
                        >
                          {nameOf(e.from)}
                        </button>
                      </TableCell>
                      <TableCell className="align-top">
                        <span className="inline-flex items-center gap-1.5">
                          <Icon className="size-4 text-muted-foreground" aria-hidden />
                          {edgeTypeLabel(e.type)}
                        </span>
                      </TableCell>
                      <TableCell className="max-w-56 align-top wrap-anywhere whitespace-normal">
                        {nameOf(e.to)}
                      </TableCell>
                      <TableCell className="align-top whitespace-normal">
                        {edgeStatusText(e, { filters, list: true })}
                      </TableCell>
                      <TableCell className="text-right align-top tabular-nums">
                        {formatCount(shownCount(e, filters, true))}
                      </TableCell>
                    </TableRow>
                    {preview || generic || note ? (
                      <TableRow>
                        <TableCell
                          colSpan={5}
                          className="pt-0 text-xs wrap-anywhere whitespace-normal text-muted-foreground"
                        >
                          {preview}
                          {generic ? (
                            <span className="ml-1.5 font-medium text-foreground">
                              {GENERIC_FLAG}
                            </span>
                          ) : null}
                          {note ? <span className="block">{note}</span> : null}
                        </TableCell>
                      </TableRow>
                    ) : null}
                  </TableBody>
                );
              })}
            </Table>
          </div>
        )}
        {rest > 0 ? (
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            onClick={() => onShownChange(limit + RELATION_PAGE)}
            data-testid="network-list-more"
          >
            {`Weitere ${Math.min(RELATION_PAGE, rest)} anzeigen (${formatCount(rest)} übrig)`}
          </Button>
        ) : null}
      </section>
      {unconnected.length > 0 ? (
        <Unconnected
          project={project}
          nodes={unconnected}
          shared={shared}
          onSelect={onSelectProcess}
        />
      ) : null}
    </div>
  );
}

/** A row of „Liste“ below 1024 px: „Von → Nach“, then „Art · Status · n×“ and the labels. */
function StackedRow({
  edge,
  filters,
  nameOf,
  selected,
  onSelect,
  note,
}: {
  edge: NetworkEdge;
  filters: NetworkFilters;
  nameOf: (ref: string) => string;
  selected: boolean;
  onSelect: (key: string) => void;
  note: string | null;
}) {
  const Icon = EDGE_TYPE_ICONS[edge.type];
  const preview = memberPreview(edge, filters);
  const generic = edgeIsGeneric(edge);
  const count = shownCount(edge, filters, true);
  return (
    <li
      className={cn('flex flex-col gap-1 p-3 text-sm wrap-anywhere', selected && 'bg-accent')}
      data-testid="network-row"
      data-selected={selected ? 'true' : undefined}
    >
      <button
        type="button"
        className="text-left font-medium text-link hover:underline"
        aria-label={`${nameOf(edge.from)} – ${edgeTypeLabel(edge.type)} – ${nameOf(edge.to)}`}
        aria-pressed={selected}
        onClick={() => onSelect(edge.key)}
      >
        {`${nameOf(edge.from)} → ${nameOf(edge.to)}`}
      </button>
      <p className="flex flex-wrap items-center gap-x-1.5 text-muted-foreground">
        <Icon className="size-4" aria-hidden />
        {`${edgeTypeLabel(edge.type)} · ${edgeStatusText(edge, { filters, list: true })} · ${formatCount(count)}×`}
      </p>
      {preview || generic ? (
        <p className="text-xs text-muted-foreground">
          {preview}
          {generic ? (
            <span className="ml-1.5 font-medium text-foreground">{GENERIC_FLAG}</span>
          ) : null}
        </p>
      ) : null}
      {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
    </li>
  );
}

/**
 * „Prozesse ohne Verbindung (n)“ (M5 §2.5, §4.6): closed, one control; open, the first
 * {@link UNCONNECTED_SHOWN} as buttons that select the process, and the link to „Offene
 * Fragen“ for the stricter signal (no relation in any status, no candidate).
 */
function Unconnected({
  project,
  nodes,
  shared,
  onSelect,
}: {
  project: string;
  nodes: readonly NetworkNode[];
  shared: ReadonlySet<string>;
  onSelect: (ref: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <section className="flex flex-col gap-2" data-testid="network-list-unconnected">
      <h2 className="text-base font-semibold">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((o) => !o)}
          className="inline-flex items-center gap-1.5 text-left"
          data-testid="network-list-unconnected-toggle"
        >
          Prozesse ohne Verbindung
          <span className="font-normal text-muted-foreground tabular-nums">
            {formatCount(nodes.length)}
          </span>
          <ChevronDownIcon className={cn('size-4', open && 'rotate-180')} aria-hidden />
        </button>
      </h2>
      <div id={id} hidden={!open} className="flex flex-col gap-2">
        <ul className="flex flex-col gap-1 rounded-xl border bg-card p-3 text-sm">
          {open
            ? nodes.slice(0, UNCONNECTED_SHOWN).map((n) => (
                <li key={n.ref}>
                  <button
                    type="button"
                    className="text-left wrap-anywhere text-link hover:underline"
                    onClick={() => onSelect(n.ref)}
                  >
                    {nodeTitle(n, shared)}
                  </button>
                </li>
              ))
            : null}
        </ul>
        <p className="text-xs text-muted-foreground">
          {nodes.length > UNCONNECTED_SHOWN
            ? `und ${formatCount(nodes.length - UNCONNECTED_SHOWN)} weitere; „Prozess suchen …“ findet jeden. `
            : ''}
          {'Was keine Relation in irgendeinem Status hat, nennt '}
          <Link
            to="/projects/$project/open-questions"
            params={{ project }}
            search={{ kind: 'isolated-process' }}
            className="text-link underline-offset-4 hover:underline"
          >
            Offene Fragen
          </Link>
          .
        </p>
      </div>
    </section>
  );
}
