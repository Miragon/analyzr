import type { NetworkNode, ValueChainStep } from '@analyzr/client';
import { ChevronDownIcon } from 'lucide-react';
import { useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';

import { PickerList } from '@/components/picker-list';
import { Button } from '@/components/ui/button';
import { matchesName } from '@/lib/generic-names';
import { formatCount, nodeTitle, processCount, sortNodes } from '@/lib/network';
import {
  named,
  openChoices,
  placingMark,
  stepChoices,
  type StepChoice,
  type StepPlacing,
} from '@/lib/network-steps';

import { Section, type Picking } from './network-panel';

// eslint-disable-next-line react-refresh/only-export-components -- the page's join, in this chunk
export { stepMembers, stepRowNote } from '@/lib/network-steps';

/**
 * The step filter „Schritt“ in the panel's overview (M5 §4.5, S6), a chunk of its own that the
 * page loads once the chain `main` is there (`loadOnce`), so opening the map loads none of it
 * on a project without a chain and the map-only code keeps its budget (M5 §5). A button names the
 * choice („Alle Schritte“ or the step's path) and opens a `PickerList` of the live steps by path,
 * each with the map's processes it selects: every top-level step and, under the chosen one, its
 * sub-steps (`openChoices`); the search finds every step. The arrow keys only move the choice,
 * Enter, a click on an option or „Schritt zeigen“ chooses, Esc closes the list (as S5's „Nach …“
 * with „Wege zeigen“; the button serves a screen reader whose activation of an option comes
 * without a pointer). Typing checks the first match when the search hides the checked option, so
 * „Schritt zeigen“ and Enter in the search box choose a step the list shows. A chosen step lists
 * its processes with „vorgeschlagen“ or „vorgemerkt“ where their placement there is one.
 */

/** „Alle Schritte“ in the picker: no element id can be it (`@` as `@outside`). */
const ALL = '@all';
const ALL_STEPS: StepChoice = {
  elementId: ALL,
  name: 'Alle Schritte',
  path: 'Alle Schritte',
  depth: 0,
  parentId: null,
};
const pathOf = (c: StepChoice) => c.path;

/** The matches of a search the picker shows at once (every word in the path). */
const MATCHES_SHOWN = 12;

/**
 * The chosen step's processes listed before „und n weitere“: beside the drawing ten; beside
 * „Liste“, where a full page of 40 rows leaves the overview ten controls of UX9's 60 (M5 §4.6) and
 * „Am stärksten verbunden“ and „Offene Enden“ fold, seven with the search box, the button and the
 * work link. The open picker is over the 60 there: it lists every top-level step (M5 §9 "S6 as
 * delivered" D18).
 */
const PROCESSES_SHOWN = { net: 10, list: 7 };

/** The map's processes `placed` names, in German name order, and how many it names off the map. */
function onTheMap(
  placed: ReadonlyMap<string, StepPlacing> | undefined,
  nodeOf: (ref: string) => NetworkNode | undefined,
): { nodes: NetworkNode[]; off: number } {
  const refs = [...(placed?.keys() ?? [])];
  const nodes = refs.flatMap((ref) => nodeOf(ref) ?? []);
  return { nodes: sortNodes(nodes), off: refs.length - nodes.length };
}

/** The option an event happened in, by its value. */
const optionOf = (target: EventTarget) =>
  target instanceof Element
    ? target.closest('[role="radio"]')?.getAttribute('data-value')
    : undefined;

/**
 * The open list from 37 px above the checked option, the height of an option of one line: with
 * every top-level step in it the chosen step and its sub-steps may stand below what its box shows
 * at once. Not from its own height above it: a long path wraps and ends in the step's own name,
 * which would stand below the box's end.
 */
function showChecked(picker: HTMLDivElement | null) {
  const option = picker?.querySelector<HTMLElement>('[aria-checked=true]');
  const box = option?.parentElement;
  if (box) box.scrollTop = option.offsetTop - box.offsetTop - 37;
}

/**
 * The list's box: from 1024 px a good half of the window, at 900 px thirteen options of one line
 * („Alle Schritte“ and a chain's twelve top-level steps); in a phone's sheet six and a half, so the
 * cut option says that more follow and „Schritt zeigen“ stays in sight.
 */
const BOX = '[&>[role=radiogroup]]:max-h-60 lg:[&>[role=radiogroup]]:max-h-[54dvh]';

export function StepFilter({
  steps,
  members,
  value,
  nodeOf,
  shared,
  list,
  drawn,
  folded,
  picking: { open, onOpen },
  onChoose,
  onSelect,
}: {
  /** The chain's live steps (`ValueChainDetail.steps`). */
  steps: readonly ValueChainStep[];
  /** What each step selects (`stepMembers`). */
  members: ReadonlyMap<string, ReadonlyMap<string, StepPlacing>>;
  /** The chosen step's element id; `null` for „Alle Schritte“. */
  value: string | null;
  nodeOf: (ref: string) => NetworkNode | undefined;
  /** The names several processes carry (`nodeTitle`). */
  shared: ReadonlySet<string>;
  /** Beside „Liste“: fewer processes at once. */
  list: boolean;
  /** Beside a drawing: neither „Liste“ nor the card of a network the window cannot show. */
  drawn: boolean;
  /** The chosen step's processes not listed: beside „Liste“ the search's hits take their place. */
  folded: boolean;
  /** The picker open or not, which the overview folds its lists by beside „Liste“. */
  picking: Picking;
  /** `null`: „Alle Schritte“. */
  onChoose: (elementId: string | null) => void;
  onSelect: (ref: string) => void;
}) {
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<string>(value ?? ALL);
  const toggle = useRef<HTMLButtonElement>(null);
  const choices = useMemo(() => stepChoices(steps), [steps]);
  const items = useMemo(() => [ALL_STEPS, ...choices], [choices]);
  const chosen = choices.find((c) => c.elementId === value);
  const path = chosen?.path ?? ALL_STEPS.path;
  /** Where the path's last „ › “ stands: what is above the chosen step ends there. */
  const own = Math.max(0, path.lastIndexOf(' › '));
  const limit = PROCESSES_SHOWN[list ? 'list' : 'net'];
  /** The options a search leaves, and those of them the list shows. */
  const optionsFor = (text: string) => {
    if (text.trim() === '')
      return { all: items, shown: [ALL_STEPS, ...openChoices(choices, value)] };
    const all = items.filter((c) => matchesName(c.path, text));
    return { all, shown: all.slice(0, MATCHES_SHOWN) };
  };
  const options = optionsFor(search);
  /** Steps, so without „Alle Schritte“. */
  const stepsIn = (list: readonly StepChoice[]) => list.filter((c) => c !== ALL_STEPS).length;
  /** The checked option while the list shows it; `null` when it does not (or shows nothing). */
  const listed = options.shown.some((c) => c.elementId === picked) ? picked : null;
  const onSearch = (next: string) => {
    setSearch(next);
    // the search hid the checked option, or left it past the cap: the first match takes its
    // place; without a search the chosen step, which the list always shows
    const { shown } = optionsFor(next);
    if (shown[0] && !shown.some((c) => c.elementId === picked))
      setPicked(next.trim() === '' ? (value ?? ALL) : shown[0].elementId);
  };
  const close = () => {
    onOpen(false);
    setSearch('');
    toggle.current?.focus();
  };
  const choose = (id: string) => {
    onChoose(id === ALL ? null : id);
    close();
  };
  // Radix checks the option the arrow keys reach (and clicks it, without a pointer: `detail` 0),
  // so only Enter or a pointer's click chooses, Enter in the search box the checked match; Esc
  // closes the list, not a phone's sheet (whose Escape would leave the focus in inert content).
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== 'Enter') return;
    const option =
      optionOf(event.target) ?? (event.target instanceof HTMLInputElement ? listed : null);
    if (option) {
      event.preventDefault();
      choose(option);
    }
  };
  const onClick = (event: MouseEvent<HTMLDivElement>) => {
    const option = event.detail > 0 ? optionOf(event.target) : undefined;
    if (option) choose(option);
  };
  const placed = members.get(value ?? ALL);
  const here = onTheMap(placed, nodeOf);
  const marks = here.nodes.map((n) => placingMark(placed?.get(n.ref)));
  /** With „ohne Verbindung“: on the drawing only with the strip, in „Liste“ below the table. */
  const noted = [...marks, ...here.nodes.map((n) => (n.connected ? null : 'ohne Verbindung'))];
  const count = (note: string) => noted.filter((m) => m === note).length;
  return (
    <Section title="Schritt">
      <div className="flex flex-col gap-2" data-testid="network-step">
        <Button
          ref={toggle}
          variant="outline"
          size="sm"
          className="min-w-0 justify-between"
          aria-expanded={open}
          aria-label={`Schritt: ${path}`}
          title={path}
          onClick={() => {
            if (open) return close();
            setPicked(value ?? ALL);
            onOpen(true);
          }}
          data-testid="network-step-toggle"
        >
          {/* where the path is too long, the steps above are cut before the step's own name */}
          <span className="flex min-w-0 whitespace-pre">
            {own > 0 ? (
              <span className="overflow-hidden text-ellipsis">{path.slice(0, own)}</span>
            ) : null}
            <span className="max-w-[calc(100%-1.25rem)] shrink-0 overflow-hidden text-ellipsis first:max-w-full">
              {path.slice(own)}
            </span>
          </span>
          <ChevronDownIcon data-icon="inline-end" className={open ? 'rotate-180' : undefined} />
        </Button>
        {open ? (
          <div ref={showChecked} onKeyDown={onKeyDown} onClick={onClick}>
            <PickerList
              items={options.shown}
              valueOf={(c) => c.elementId}
              searchText={pathOf}
              render={(c) => {
                const n = c.elementId === ALL ? null : onTheMap(members.get(c.elementId), nodeOf);
                return (
                  <span
                    className="flex min-w-0 flex-1 items-baseline justify-between gap-2"
                    style={{ paddingLeft: `${c.depth * 0.75}rem` }}
                  >
                    <span className="min-w-0 break-words">{c.path}</span>
                    {n ? (
                      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                        {processCount(n.nodes.length)}
                      </span>
                    ) : null}
                  </span>
                );
              }}
              value={picked}
              onChange={setPicked}
              search={search}
              onSearch={onSearch}
              searchLabel="Schritt suchen"
              placeholder="Schritt suchen …"
              label="Schritt wählen"
              className={BOX}
              emptyText="Nichts passt zur Suche."
              testId="network-step-option"
              autoFocus
              shown={Infinity}
            />
            {options.shown.length < options.all.length ? (
              <p
                className="mt-2 text-xs text-muted-foreground"
                data-testid="network-step-options-shown"
              >
                {`${stepsIn(options.shown)} von ${stepsIn(options.all)} gezeigt; die Suche ${
                  search.trim() === '' ? 'findet auch die Unterschritte' : 'grenzt weiter ein'
                }.`}
              </p>
            ) : null}
            <Button
              size="sm"
              className="mt-2"
              disabled={listed === null}
              onClick={() => listed !== null && choose(listed)}
              data-testid="network-step-go"
            >
              Schritt zeigen
            </Button>
          </div>
        ) : value === null ? null : (
          <>
            <p className="text-sm" data-testid="network-step-count">
              {[
                here.nodes.length === 0
                  ? 'Auf diesem Schritt liegt kein Prozess im Netz'
                  : `${processCount(here.nodes.length)} auf diesem Schritt`,
                ...['vorgeschlagen', 'vorgemerkt', 'ohne Verbindung'].flatMap((m) =>
                  count(m) > 0 ? [`${formatCount(count(m))} ${m}`] : [],
                ),
              ].join(', ')}
              {here.off > 0 ? `; ${processCount(here.off)} nicht im Netz` : ''}.
            </p>
            {here.nodes.length > 0 && !folded ? (
              <ul className="flex flex-col gap-1" data-testid="network-step-processes">
                {here.nodes.slice(0, limit).map((n, i) => (
                  <li
                    key={n.ref}
                    className="flex min-w-0 items-center justify-between gap-2 text-sm"
                  >
                    {/* the mark in the button's name too, for a screen reader's Tab */}
                    <button
                      type="button"
                      className="min-w-0 truncate text-left text-link hover:underline"
                      title={nodeTitle(n, shared)}
                      aria-label={marks[i] ? `${nodeTitle(n, shared)}, ${marks[i]}` : undefined}
                      onClick={() => onSelect(n.ref)}
                      data-focus-key={n.ref}
                    >
                      {nodeTitle(n, shared)}
                    </button>
                    {/* said once: the button's name carries it for a screen reader */}
                    {marks[i] ? (
                      <span className="shrink-0 text-muted-foreground" aria-hidden>
                        {marks[i]}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
            {here.nodes.length > limit && !folded ? (
              <p className="text-xs text-muted-foreground" data-testid="network-step-more">
                {`und ${formatCount(here.nodes.length - limit)} weitere; „Prozess suchen …“ findet jeden.`}
              </p>
            ) : null}
            <p className="text-xs text-muted-foreground">
              {drawn
                ? 'Blass ist, was nicht auf dem Schritt liegt und kein Treffer der Suche ist, solange nichts gewählt ist.'
                : `„Liste“ zeigt nur ihre Verbindungen.${list ? ' „Am stärksten verbunden“ und „Offene Enden“ stehen in der Ansicht „Netz“.' : ''}`}
            </p>
          </>
        )}
      </div>
    </Section>
  );
}

/**
 * Where the view's process, or an edge's ends, lie on the chosen step, in the process, impact,
 * paths and edge views: a selection, the focus view or an analysis dims the drawing instead of the
 * step, also while the filters hide what is selected, so beside a drawing the note says that it
 * does not show the step (S6; S5's hand-over: never unexplained). Not when it will: a window too
 * narrow for the overview draws focus views only, so never the step.
 */
export function StepNote({
  name,
  placed,
  refs,
  nameOf,
  drawn,
}: {
  /** The chosen step's name. */
  name: string;
  /** The step's processes and how each lies there (`stepMembers`). */
  placed: ReadonlyMap<string, StepPlacing>;
  /** The view's process, or an edge's two ends. */
  refs: readonly string[];
  nameOf: (ref: string) => string;
  /** Beside a drawing (as `StepFilter`'s). */
  drawn: boolean;
}) {
  const step = `dem Schritt „${named(name)}“`;
  const ends = [...new Set(refs)];
  const on = ends.filter((ref) => placed.has(ref));
  const mark = (ref: string, before: string) => {
    const m = placingMark(placed.get(ref));
    return m ? `${before}${m}` : '';
  };
  return (
    <p className="text-sm break-words" data-testid="network-step-note">
      {on.length === 0
        ? `Nicht auf ${step}.`
        : ends.length === 1
          ? `Auf ${step}${mark(on[0]!, ', ')}.`
          : `Auf ${step}: ${on.map((ref) => `${nameOf(ref)}${mark(ref, ' ')}`).join(', ')}.`}
      {drawn ? ' Solange etwas gewählt ist, zeigt die Zeichnung den Schritt nicht.' : null}
    </p>
  );
}
