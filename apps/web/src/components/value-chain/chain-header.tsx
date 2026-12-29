import {
  ChevronDownIcon,
  FileDownIcon,
  FileUpIcon,
  ImageDownIcon,
  MoreHorizontalIcon,
  PencilIcon,
  Redo2Icon,
  SaveIcon,
  Trash2Icon,
  Undo2Icon,
} from 'lucide-react';
import { useState } from 'react';

import { CanvasHeader } from '@/components/canvas-header';
import { LightPopover, MENU_ITEM_CLASS } from '@/components/light-popover';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { formatDateTime } from '@/lib/labels';

/** „Exportieren“ (UX6): the chain's file and picture, with the labels of the hub on „Übersicht“. */
function ExportMenu({
  onFile,
  onSvg,
  size,
}: {
  onFile: () => void;
  onSvg: () => void;
  /** `icon-sm`: the phone's top bar, the label as the button's name. */
  size: 'sm' | 'icon-sm';
}) {
  const [open, setOpen] = useState(false);
  const item = (label: string, Icon: typeof FileDownIcon, run: () => void, testId: string) => (
    <button
      type="button"
      role="menuitem"
      className={MENU_ITEM_CLASS}
      onClick={() => {
        setOpen(false);
        run();
      }}
      data-testid={testId}
    >
      <Icon aria-hidden />
      {label}
    </button>
  );
  return (
    <LightPopover
      open={open}
      onOpenChange={setOpen}
      role="menu"
      label="Exportieren"
      testId="chain-export-menu"
      trigger={(props) =>
        size === 'icon-sm' ? (
          <Button
            variant="outline"
            size="icon-sm"
            aria-label="Exportieren"
            data-testid="chain-export"
            {...props}
          >
            <FileDownIcon />
          </Button>
        ) : (
          <Button variant="outline" size="sm" data-testid="chain-export" {...props}>
            <FileDownIcon data-icon="inline-start" />
            Exportieren
            <ChevronDownIcon data-icon="inline-end" />
          </Button>
        )
      }
    >
      <div className="flex flex-col p-1">
        {item('Datei (.vc.json)', FileDownIcon, onFile, 'export-chain-json')}
        {item('Bild (SVG)', ImageDownIcon, onSvg, 'export-chain-svg')}
      </div>
    </LightPopover>
  );
}

/**
 * „Mehr“, last in the header's view mode: „Wertschöpfungskette löschen…“ (owner decision 57 (4)),
 * which asks back first. Without an entry the header has no „Mehr“.
 */
function MoreMenu({ onDelete, compact }: { onDelete: () => void; compact: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <LightPopover
      open={open}
      onOpenChange={setOpen}
      role="menu"
      label="Mehr"
      testId="chain-more-menu"
      trigger={(props) =>
        compact ? (
          <Button
            variant="outline"
            size="icon-sm"
            aria-label="Mehr"
            data-testid="chain-more"
            {...props}
          >
            <MoreHorizontalIcon />
          </Button>
        ) : (
          <Button variant="outline" size="sm" data-testid="chain-more" {...props}>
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
            onDelete();
          }}
          data-testid="delete-chain"
        >
          <Trash2Icon aria-hidden />
          Wertschöpfungskette löschen…
        </button>
      </div>
    </LightPopover>
  );
}

/** The revision behind the chain's name (UX6): who saved it and when. */
function RevisionDisclosure({
  revision,
}: {
  revision: { rev: number; handle: string; at: string };
}) {
  const [open, setOpen] = useState(false);
  return (
    <LightPopover
      open={open}
      onOpenChange={setOpen}
      label="Stand der Kette"
      align="start"
      trigger={(props) => (
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Stand der Kette"
          title="Stand der Kette"
          data-testid="chain-revision"
          {...props}
        >
          <ChevronDownIcon />
        </Button>
      )}
    >
      <p className="p-2 text-sm whitespace-nowrap" data-testid="chain-revision-text">
        Revision {revision.rev} · gespeichert von{' '}
        <span className="font-mono">{revision.handle}</span> · {formatDateTime(revision.at)}
      </p>
    </LightPopover>
  );
}

export interface ChainHeaderProps {
  wide: boolean;
  project: string;
  projectName: string;
  /** Opened from „Offene Fragen“: the crumb leads back there. */
  fromQuestions?: boolean;
  mode: 'view' | 'edit';
  /** The chain's name (in edit mode the one on the canvas). */
  name: string;
  /** View mode: the head revision, who saved it and when. */
  revision: { rev: number; handle: string; at: string } | null;
  /** Edit mode: the revision the edit started from; 0 for a new chain. */
  editRev: number | null;
  dirty: boolean;
  /** „3 Prozesse ohne Schritt“; scrolls the panel to „Ohne Schritt“. */
  unplacedCount: number | null;
  onUnplaced: () => void;
  canReview: boolean;
  exists: boolean;
  /** „Bearbeiten“ waits for the head content. */
  canEdit: boolean;
  onEdit: () => void;
  onFile: () => void;
  onSvg: () => void;
  /** View mode: „Mehr › Wertschöpfungskette löschen…“; `null` for whoever is not offered it. */
  onDelete: (() => void) | null;
  /** Edit mode. */
  saving: boolean;
  history: { undo: boolean; redo: boolean };
  onSave: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onImport: () => void;
  onFinish: () => void;
}

/**
 * The chain page's header (UX6, UX-SIMPLIFICATION.md §3.8 item 5) on the
 * shared canvas header: „‹ <Projekt>“ as the way back (from „Offene Fragen“
 * the crumb „<Projekt> › Offene Fragen“), the chain's name with
 * its revision behind a disclosure, the chip „3 Prozesse ohne Schritt“,
 * „Bearbeiten“, „Exportieren“ („Datei (.vc.json)“, „Bild (SVG)“) and, for
 * owners, „Mehr“ („Wertschöpfungskette löschen…“); on a phone, view-first,
 * only „Exportieren“ and „Mehr“ as icons beside the name. In edit
 * mode the revision and „Ungespeichert“ sit beside the name and the toolbar
 * below: „Speichern“, undo, redo, „Exportieren“, „Importieren“, „Fertig“.
 */
export function ChainHeader(props: ChainHeaderProps) {
  const { wide, mode, canReview, exists } = props;
  const titleExtra =
    mode === 'edit' ? (
      <span className="flex shrink-0 items-center gap-1.5">
        {props.editRev !== null ? (
          <Badge variant="outline" data-testid="chain-rev">
            {props.editRev > 0 ? `r${props.editRev}` : 'neu'}
          </Badge>
        ) : null}
        {props.dirty ? (
          <Badge
            variant="outline"
            className="border-warning bg-warning-soft text-foreground"
            data-testid="unsaved"
          >
            Ungespeichert
          </Badge>
        ) : null}
      </span>
    ) : props.revision ? (
      <RevisionDisclosure revision={props.revision} />
    ) : null;
  const chip =
    mode === 'view' && props.unplacedCount !== null && props.unplacedCount > 0 ? (
      <button
        key="unplaced"
        type="button"
        onClick={props.onUnplaced}
        className="rounded-sm bg-warning-soft px-1.5 text-xs text-foreground hover:underline"
        data-testid="unplaced-chip"
      >
        {props.unplacedCount === 1
          ? '1 Prozess ohne Schritt'
          : `${props.unplacedCount} Prozesse ohne Schritt`}
      </button>
    ) : null;
  // On a phone the chain is view-first (P8): no editing, „Exportieren“ as an icon.
  const more =
    mode === 'view' && exists ? (
      <span className="flex items-center gap-1">
        {canReview && wide ? (
          <Button
            size="sm"
            onClick={props.onEdit}
            disabled={!props.canEdit}
            data-testid="edit-chain"
          >
            <PencilIcon data-icon="inline-start" />
            Bearbeiten
          </Button>
        ) : null}
        <ExportMenu onFile={props.onFile} onSvg={props.onSvg} size={wide ? 'sm' : 'icon-sm'} />
        {props.onDelete ? <MoreMenu onDelete={props.onDelete} compact={!wide} /> : null}
      </span>
    ) : null;
  const toolbar =
    mode === 'edit' ? (
      <div className="flex flex-wrap items-center gap-1">
        <Button size="sm" onClick={props.onSave} disabled={props.saving} data-testid="save-chain">
          {props.saving ? (
            <Spinner data-icon="inline-start" />
          ) : (
            <SaveIcon data-icon="inline-start" />
          )}
          Speichern
        </Button>
        <Button
          variant="outline"
          size="icon-sm"
          aria-label="Rückgängig"
          title="Rückgängig (Strg+Z)"
          disabled={!props.history.undo}
          onClick={props.onUndo}
        >
          <Undo2Icon />
        </Button>
        <Button
          variant="outline"
          size="icon-sm"
          aria-label="Wiederholen"
          title="Wiederholen (Strg+Y)"
          disabled={!props.history.redo}
          onClick={props.onRedo}
        >
          <Redo2Icon />
        </Button>
        <ExportMenu onFile={props.onFile} onSvg={props.onSvg} size="sm" />
        {canReview ? (
          <Button variant="ghost" size="sm" onClick={props.onImport} data-testid="import-chain">
            <FileUpIcon data-icon="inline-start" />
            Importieren
          </Button>
        ) : null}
        <Button variant="outline" size="sm" data-testid="finish-edit" onClick={props.onFinish}>
          Fertig
        </Button>
      </div>
    ) : null;
  return (
    <CanvasHeader
      wide={wide}
      project={props.project}
      projectName={props.projectName}
      {...(props.fromQuestions
        ? { area: { label: 'Offene Fragen', to: '/projects/$project/open-questions' as const } }
        : {})}
      title={<span data-testid="chain-name">{props.name}</span>}
      titleExtra={titleExtra}
      chips={chip ? [chip] : []}
      more={more}
      below={toolbar}
      size="wide"
      testId="chain-header"
    />
  );
}
