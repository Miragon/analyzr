import { useQuery } from '@tanstack/react-query';
import { useId, useMemo } from 'react';

import { modelsQuery } from '@/lib/queries';
import type { Drop } from '@/lib/upload';
import { folderListText, folderNames, missedModelsText } from '@/lib/upload-folders';

/**
 * The names of the dropped folders in the „Kurznamen“, chosen before the
 * import (owner decision 57 (4)): which names, one example each way, and the
 * models the project has under their other key, which would arise a second
 * time. Choosing previews the drop anew. Renders nothing when the names are
 * no question (`folderNames`). A chunk of its own, loaded for a dropped folder.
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
  const models = useQuery(modelsQuery(project));
  const found = useMemo(
    () => folderNames(drop, named, new Set(models.data?.map((m) => m.key))),
    [drop, named, models.data],
  );
  if (!found) return null;
  const warning = models.isLoadingError
    ? 'Ob es diese Modelle schon unter dem anderen Kurznamen gibt, ließ sich nicht prüfen.'
    : missedModelsText(found.missed, named);
  const option = (value: boolean, label: string, example: string) => (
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
        <span>{label}</span>
        <span className="break-all text-muted-foreground">
          z.&nbsp;B. <code className="font-mono text-xs">{example}</code>
        </span>
      </span>
    </label>
  );
  return (
    <div
      role="radiogroup"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-missed`}
      className="flex flex-col items-start gap-2 rounded-xl border bg-card px-4 py-3 text-sm"
      data-testid="upload-folders"
    >
      <p id={`${id}-title`} className="font-medium">
        Kurznamen – nach dem Import bleiben sie fest
      </p>
      {option(true, `Mit Ordnernamen (${folderListText(found.names)})`, found.example.named)}
      {option(false, 'Ohne Ordnernamen', found.example.bare)}
      {/* Always there, so a warning that comes or goes with the choice is announced. */}
      <p
        id={`${id}-missed`}
        role="status"
        className="flex items-start gap-1.5 empty:-mt-2"
        data-testid="folders-missed"
      >
        {warning ? (
          <>
            <span aria-hidden className="mt-1.5 size-1.5 shrink-0 rounded-full bg-warning" />
            {warning}
          </>
        ) : null}
      </p>
    </div>
  );
}
