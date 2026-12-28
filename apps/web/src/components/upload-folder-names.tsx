import { useQuery } from '@tanstack/react-query';
import { useId, useMemo } from 'react';

import { modelsQuery } from '@/lib/queries';
import type { Drop } from '@/lib/upload';
import {
  clashingModelsText,
  folderListText,
  folderNames,
  missedModelsText,
  sharedModelsText,
} from '@/lib/upload-folders';

/**
 * The names of the dropped folders in the „Kurznamen“, chosen before the
 * import (owner decision 57 (4)): which names, one example each way, and what
 * becomes of the models the project has under a key of the drop. Choosing
 * previews the drop anew. Renders nothing when the names are no question
 * (`folderNames`). A chunk of its own, loaded for a dropped folder.
 */
export default function UploadFolderNames({
  project,
  drop,
  named,
  onNamed,
}: {
  project: string;
  drop: Drop;
  named: boolean;
  onNamed: (named: boolean) => void;
}) {
  const id = useId();
  // The panel has read them for the preview: a failure stays one, said below, until the next preview.
  const models = useQuery({ ...modelsQuery(project), retryOnMount: false });
  const unsure = models.isError;
  const found = useMemo(
    () => folderNames(drop, named, new Set(models.data?.map((m) => m.key)), unsure),
    [drop, named, models.data, unsure],
  );
  if (!found) return null;
  const shared = sharedModelsText(found.shared);
  const warnings = [
    unsure
      ? 'Ob es diese Modelle schon unter dem anderen Kurznamen gibt, ließ sich nicht prüfen.'
      : null,
    missedModelsText(found.missed, named),
    clashingModelsText(found.clashing),
  ].filter((text) => text !== null);
  const option = (value: boolean, label: string, example: string | null, none: string) => (
    <label className="flex cursor-pointer items-start gap-2.5">
      <input
        type="radio"
        name={`${id}-names`}
        checked={named === value}
        onChange={() => onNamed(value)}
        className="mt-0.5 size-4 shrink-0 accent-primary"
        data-testid={value ? 'folders-named' : 'folders-bare'}
      />
      <span className="flex min-w-0 flex-wrap gap-x-2">
        <span className="min-w-0 wrap-anywhere">{label}</span>
        <span className="break-all text-muted-foreground">
          {example === null ? (
            none
          ) : (
            <>
              z.&nbsp;B. <code className="font-mono text-xs">{example}</code>
            </>
          )}
        </span>
      </span>
    </label>
  );
  return (
    <div
      role="radiogroup"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-notes`}
      className="flex flex-col items-start gap-2 rounded-xl border bg-card px-4 py-3 text-sm"
      data-testid="upload-folders"
    >
      <p id={`${id}-title`} className="font-medium">
        Kurznamen – nach dem Import bleiben sie fest
      </p>
      {option(
        true,
        `Mit Ordnernamen (${folderListText(found.names)})`,
        found.example.named,
        'zu lang, höchstens 200 Zeichen',
      )}
      {option(false, 'Ohne Ordnernamen', found.example.bare, 'kein Kurzname')}
      {/* Always there, so a note that comes or goes with the choice is announced. */}
      <div
        id={`${id}-notes`}
        role="status"
        className="flex flex-col gap-1 wrap-anywhere empty:-mt-2"
        data-testid="folders-notes"
      >
        {warnings.map((text) => (
          <p key={text} className="flex items-start gap-1.5">
            <span aria-hidden className="mt-1.5 size-1.5 shrink-0 rounded-full bg-warning" />
            <span className="min-w-0">{text}</span>
          </p>
        ))}
        {shared ? <p className="text-muted-foreground">{shared}</p> : null}
      </div>
    </div>
  );
}
