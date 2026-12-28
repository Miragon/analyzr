import type { NetworkEdgeType, NetworkStatus } from '@analyzr/client';
import { cn } from 'cn';
import { CheckIcon, ChevronDownIcon, LinkIcon, MoreHorizontalIcon } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';

import { CanvasHeader, type CanvasArea } from '@/components/canvas-header';
import { LightPopover, MENU_ITEM_CLASS } from '@/components/light-popover';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { RELATION_STATUSES } from '@/lib/labels';
import { DEFAULT_STATUSES, NETWORK_STATUS_ORDER, edgeTypeLabel } from '@/lib/network';
import { toast } from '@/lib/toast';

/**
 * A chip with a popover of checkboxes: „Status“ or „Art“ (M5 §4.5). It reads „Status (2)“ only
 * where the choice differs from the default, so the default never looks like a filter.
 */
function CheckChip<T extends string>({
  label,
  options,
  selected,
  defaults,
  onChange,
  hint,
  testId,
}: {
  label: string;
  options: readonly { value: T; label: string; note?: string }[];
  selected: ReadonlySet<T>;
  /** The choice without a parameter: every option where not given. */
  defaults?: readonly T[];
  onChange: (next: Set<T>) => void;
  hint?: string;
  testId: string;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const on = options.filter((o) => selected.has(o.value));
  const standard = defaults ?? options.map((o) => o.value);
  const plain = on.length === standard.length && standard.every((v) => selected.has(v));
  return (
    <LightPopover
      open={open}
      onOpenChange={setOpen}
      label={label}
      align="start"
      testId={`${testId}-popover`}
      trigger={(props) => (
        <Button variant="outline" size="xs" data-testid={testId} {...props}>
          {plain ? label : `${label} (${on.length})`}
          <ChevronDownIcon data-icon="inline-end" />
        </Button>
      )}
    >
      <fieldset className="flex w-60 flex-col gap-2 p-3">
        <legend className="sr-only">{label}</legend>
        {options.map((o) => {
          const checked = selected.has(o.value);
          // the last one stays: no filter at all would show nothing
          const last = checked && on.length === 1;
          return (
            <label
              key={o.value}
              htmlFor={`${id}-${o.value}`}
              className="flex items-start gap-2 text-sm"
            >
              <Checkbox
                id={`${id}-${o.value}`}
                checked={checked}
                disabled={last}
                className="mt-0.5"
                onCheckedChange={(value) => {
                  const next = new Set(selected);
                  if (value === true) next.add(o.value);
                  else next.delete(o.value);
                  onChange(next);
                }}
              />
              <span className="flex flex-col">
                {o.label}
                {o.note ? <span className="text-xs text-muted-foreground">{o.note}</span> : null}
              </span>
            </label>
          );
        })}
        {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      </fieldset>
    </LightPopover>
  );
}

export function StatusChip({
  selected,
  onChange,
}: {
  selected: ReadonlySet<NetworkStatus>;
  onChange: (next: Set<NetworkStatus>) => void;
}) {
  return (
    <CheckChip
      label="Status"
      options={NETWORK_STATUS_ORDER.map((s) => ({
        value: s,
        label: RELATION_STATUSES[s].label,
        ...(s === 'rejected' ? { note: 'nur in der Liste' } : {}),
      }))}
      selected={selected}
      defaults={DEFAULT_STATUSES}
      onChange={onChange}
      hint="„Im Modell“ hat keinen Status und folgt nur „Art“."
      testId="network-status-chip"
    />
  );
}

export function TypeChip({
  types,
  selected,
  onChange,
}: {
  /** The types present in the data: only these are offered. */
  types: readonly NetworkEdgeType[];
  selected: ReadonlySet<NetworkEdgeType>;
  onChange: (next: Set<NetworkEdgeType>) => void;
}) {
  return (
    <CheckChip
      label="Art"
      options={types.map((t) => ({ value: t, label: edgeTypeLabel(t) }))}
      selected={selected}
      onChange={onChange}
      testId="network-type-chip"
    />
  );
}

/** „Netz | Liste“, a toggle group as the review's „Von | Nach“: the active one stands out. */
export function ViewSwitch({
  list,
  onChange,
  netDisabled,
}: {
  list: boolean;
  onChange: (list: boolean) => void;
  /** The layout failed: the drawing is not offered. */
  netDisabled: boolean;
}) {
  return (
    <ToggleGroup
      type="single"
      variant="outline"
      size="sm"
      spacing={0}
      value={list ? 'list' : 'net'}
      aria-label="Darstellung"
      onValueChange={(value) => {
        if (value === 'list' || value === 'net') onChange(value === 'list');
      }}
    >
      <ToggleGroupItem value="net" disabled={netDisabled} data-testid="network-view-net">
        Netz
      </ToggleGroupItem>
      <ToggleGroupItem value="list" data-testid="network-view-list">
        Liste
      </ToggleGroupItem>
    </ToggleGroup>
  );
}

/**
 * „Mehr“: „Link kopieren“ and „Prozesse ohne Verbindung zeigen“ (M5 §4.3, §3.4); the latter only
 * where it does something: the overview is drawn and some process has no connection.
 */
export function NetworkMore({
  link,
  unconnected,
  onUnconnected,
  compact,
}: {
  /** The map's URL with its state (M5 §3.4: a view is a link). */
  link: string;
  unconnected: boolean;
  /** `null` where the strip is not drawn or no process is unconnected. */
  onUnconnected: ((show: boolean) => void) | null;
  /** A phone's top bar: an icon button. */
  compact: boolean;
}) {
  const [open, setOpen] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      toast({ tone: 'success', title: 'Link kopiert' });
    } catch {
      toast({
        tone: 'danger',
        title: 'Kopieren hat nicht geklappt',
        description:
          'Der Browser erlaubt keinen Zugriff auf die Zwischenablage. Kopiere die Adresse aus der Adresszeile.',
      });
    }
  };
  return (
    <LightPopover
      open={open}
      onOpenChange={setOpen}
      role="menu"
      label="Mehr"
      testId="network-more-menu"
      trigger={(props) =>
        compact ? (
          <Button
            variant="outline"
            size="icon-sm"
            aria-label="Mehr"
            data-testid="network-more"
            {...props}
          >
            <MoreHorizontalIcon />
          </Button>
        ) : (
          <Button variant="outline" size="xs" data-testid="network-more" {...props}>
            Mehr
            <ChevronDownIcon data-icon="inline-end" />
          </Button>
        )
      }
    >
      <div className="flex flex-col p-1">
        <button
          type="button"
          role="menuitem"
          className={MENU_ITEM_CLASS}
          onClick={() => {
            setOpen(false);
            void copy();
          }}
          data-testid="network-copy-link"
        >
          <LinkIcon aria-hidden />
          Link kopieren
        </button>
        {onUnconnected ? (
          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={unconnected}
            className={MENU_ITEM_CLASS}
            onClick={() => {
              setOpen(false);
              onUnconnected(!unconnected);
            }}
            data-testid="network-show-unconnected"
          >
            <CheckIcon aria-hidden className={cn(!unconnected && 'invisible')} />
            Prozesse ohne Verbindung zeigen
          </button>
        ) : null}
      </div>
    </LightPopover>
  );
}

/**
 * The map's header (M5 §4.3): the project as the way back, as on the chain's page (owner decision
 * 56; opened from a step view, the step, S6), the title „Prozessnetz“, the chips „Status“, „Art“
 * and „Netz | Liste“ (on a phone only the first chip shows, so it is „Netz | Liste“ there and the
 * filters sit above the list), and „Mehr“.
 */
export function NetworkHeader({
  wide,
  project,
  projectName,
  area,
  chips,
  more,
}: {
  wide: boolean;
  project: string;
  projectName: string;
  area?: CanvasArea;
  chips: readonly ReactNode[];
  more: ReactNode;
}) {
  return (
    <CanvasHeader
      wide={wide}
      project={project}
      projectName={projectName}
      {...(area ? { area } : {})}
      title="Prozessnetz"
      chips={chips}
      more={more}
      size="wide"
      testId="network-header"
    />
  );
}
