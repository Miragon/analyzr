import type { NetworkNode, ValueChainStep } from '@analyzr/client';
import { ChevronDownIcon } from 'lucide-react';
import { useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';

import { PickerList } from '@/components/picker-list';
import { Button } from '@/components/ui/button';
import { formatCount, nodeTitle, sortNodes } from '@/lib/network';
import { placingMark, stepChoices, type StepChoice, type StepPlacing } from '@/lib/network-steps';

import { Section, type Picking } from './network-panel';

// eslint-disable-next-line react-refresh/only-export-components -- the lazy chunk's join for the page
export { stepMembers, stepRowNote } from '@/lib/network-steps';

/**
 * The step filter „Schritt“ in the panel's overview (M5 §4.5, S6), a chunk of its own that the
 * page loads once the chain `main` is there (`loadOnce`), so opening the map loads none of it
 * on a project without a chain and the map-only code keeps its 30 KB (M5 §5). A button names the
 * choice („Alle Schritte“ or the step's path) and opens a `PickerList` of the live steps by path,
 * sub-steps under their parent, each with the map's processes it selects; the arrow keys only
 * move the choice, Enter, a click on an option or „Schritt zeigen“ chooses, Esc closes the list
 * (as S5's „Nach …“ with „Wege zeigen“; the button serves a screen reader whose activation of an
 * option comes without a pointer). A chosen step lists its processes with „vorgeschlagen“ or
 * „vorgemerkt“ where their placement there is one.
 */

/** „Alle Schritte“ in the picker: no element id can be it (`@` as `@outside`). */
const ALL = '@all';

/**
 * Options the picker shows at once, and the chosen step's processes listed before „und n
 * weitere“: beside the drawing 20 and 10; beside „Liste“, where a full page of 40 rows leaves the
 * overview ten controls of UX9's 60 (M5 §4.6) and „Am stärksten verbunden“ and „Offene Enden“
 * fold, five options (with the search box, the button, its own search, „Schritt zeigen“ and the
 * work link) and seven processes (with the search box, the button and the work link).
 */
const SHOWN = { net: { options: 20, processes: 10 }, list: { options: 5, processes: 7 } };

/** The map's processes `placed` names, in German name order, and how many it names off the map. */
function onTheMap(
  placed: ReadonlyMap<string, StepPlacing> | undefined,
  nodeOf: (ref: string) => NetworkNode | undefined,
): { nodes: NetworkNode[]; off: number } {
  const refs = [...(placed?.keys() ?? [])];
  const nodes = refs.flatMap((ref) => nodeOf(ref) ?? []);
  return { nodes: sortNodes(nodes), off: refs.length - nodes.length };
}

const processes = (n: number) => `${formatCount(n)} ${n === 1 ? 'Prozess' : 'Prozesse'}`;

/** The option an event happened in, by its value. */
const optionOf = (target: EventTarget) =>
  target instanceof Element
    ? target.closest('[role="radio"]')?.getAttribute('data-value')
    : undefined;

export function StepFilter({
  steps,
  members,
  value,
  nodeOf,
  list,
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
  /** Beside „Liste“: fewer options and processes at once. */
  list: boolean;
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
  const all: StepChoice = {
    elementId: ALL,
    name: 'Alle Schritte',
    path: 'Alle Schritte',
    depth: 0,
  };
  const chosen = choices.find((c) => c.elementId === value);
  const shown = list ? SHOWN.list : SHOWN.net;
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
  // so only Enter or a pointer's click chooses; Esc closes the list.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    const option = event.key === 'Enter' ? optionOf(event.target) : undefined;
    if (option) {
      event.preventDefault();
      choose(option);
    }
  };
  const onClick = (event: MouseEvent<HTMLDivElement>) => {
    const option = event.detail > 0 ? optionOf(event.target) : undefined;
    if (option) choose(option);
  };
  const here = onTheMap(value === null ? undefined : members.get(value), nodeOf);
  const placed = value === null ? undefined : members.get(value);
  const marks = here.nodes.map((n) => placingMark(placed?.get(n.ref)));
  const count = (mark: string) => marks.filter((m) => m === mark).length;
  return (
    <Section title="Schritt">
      <div className="flex flex-col gap-2" data-testid="network-step">
        <Button
          ref={toggle}
          variant="outline"
          size="sm"
          className="min-w-0 justify-between"
          aria-expanded={open}
          aria-label={`Schritt: ${chosen?.path ?? all.name}`}
          onClick={() => {
            if (open) return close();
            setPicked(value ?? ALL);
            onOpen(true);
          }}
          data-testid="network-step-toggle"
        >
          <span className="truncate">{chosen?.path ?? all.name}</span>
          <ChevronDownIcon data-icon="inline-end" className={open ? 'rotate-180' : undefined} />
        </Button>
        {open ? (
          <div onKeyDown={onKeyDown} onClick={onClick}>
            <PickerList
              items={[all, ...choices]}
              valueOf={(c) => c.elementId}
              searchText={(c) => c.path}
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
                        {processes(n.nodes.length)}
                      </span>
                    ) : null}
                  </span>
                );
              }}
              value={picked}
              onChange={setPicked}
              search={search}
              onSearch={setSearch}
              searchLabel="Schritt suchen"
              placeholder="Schritt suchen …"
              label="Schritt wählen"
              emptyText="Die Kette hat keinen Schritt."
              testId="network-step-option"
              autoFocus
              shown={shown.options}
            />
            <Button
              size="sm"
              className="mt-2"
              onClick={() => choose(picked)}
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
                  : `${processes(here.nodes.length)} auf diesem Schritt`,
                ...['vorgeschlagen', 'vorgemerkt'].flatMap((m) =>
                  count(m) > 0 ? [`${formatCount(count(m))} ${m}`] : [],
                ),
              ].join(', ')}
              {here.off > 0 ? `; ${processes(here.off)} nicht im Netz` : ''}.
            </p>
            {here.nodes.length > 0 ? (
              <ul className="flex flex-col gap-1" data-testid="network-step-processes">
                {here.nodes.slice(0, shown.processes).map((n, i) => (
                  <li
                    key={n.ref}
                    className="flex min-w-0 items-center justify-between gap-2 text-sm"
                  >
                    {/* the mark in the button's name too, for a screen reader's Tab */}
                    <button
                      type="button"
                      className="min-w-0 truncate text-left text-link hover:underline"
                      title={nodeTitle(n)}
                      aria-label={marks[i] ? `${nodeTitle(n)}, ${marks[i]}` : undefined}
                      onClick={() => onSelect(n.ref)}
                      data-focus-key={n.ref}
                    >
                      {nodeTitle(n)}
                    </button>
                    {marks[i] ? (
                      <span className="shrink-0 text-muted-foreground">{marks[i]}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
            {here.nodes.length > shown.processes ? (
              <p className="text-xs text-muted-foreground" data-testid="network-step-more">
                {`und ${formatCount(here.nodes.length - shown.processes)} weitere; „Prozess suchen …“ findet jeden.`}
              </p>
            ) : null}
            <p className="text-xs text-muted-foreground">
              {list
                ? '„Liste“ zeigt nur ihre Verbindungen. „Am stärksten verbunden“ und „Offene Enden“ stehen in der Ansicht „Netz“.'
                : 'Blass ist, was nicht auf dem Schritt liegt, solange kein Prozess gewählt ist.'}
            </p>
          </>
        )}
      </div>
    </Section>
  );
}

/**
 * Where the selected process lies on the chosen step, in the process view: the selection's
 * neighbours, the focus view or an analysis dim the drawing instead of the step (S6).
 */
export function StepNote({
  name,
  placing,
  list,
}: {
  /** The chosen step's name. */
  name: string;
  placing: StepPlacing | undefined;
  list: boolean;
}) {
  const mark = placingMark(placing);
  const step = `dem Schritt „${name.trim() || 'Ohne Namen'}“`;
  return (
    <p className="text-sm break-words" data-testid="network-step-note">
      {placing ? `Auf ${step}${mark ? `, ${mark}` : ''}.` : `Nicht auf ${step}.`}
      {list ? null : ' Die Zeichnung zeigt sein Umfeld statt des Schritts.'}
    </p>
  );
}
