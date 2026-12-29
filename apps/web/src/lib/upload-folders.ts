import { comparePaths, isHiddenPath, modelKeyFromPath } from '@analyzr/contracts/paths';

import { planUpload, uploadEntries, type Drop } from './upload';

/** What the names of dropped folders do to the keys, before the import (owner decision 57 (4)). */
export interface FolderNames {
  /** The folders' names as the keys carry them: `lager`, `vertrieb`. */
  names: string[];
  /**
   * One file's key both ways, a file the warnings name where there is one. `null`: no key at all,
   * with the name as it gets too long, without it as nothing is left.
   */
  example: { named: string | null; bare: string | null };
  /**
   * Keys of the project's models that the drop would get with the other choice and misses with
   * this one: a new model would arise beside each.
   */
  missed: string[];
  /**
   * Keys of the project's models that several files of the drop have without their folders' names:
   * neither choice reaches those models.
   */
  clashing: string[];
  /**
   * One folder alone: keys of the project's models that its files have without its name. Nobody
   * can say whether they are this folder's or another one's of that name, so both ways are said.
   */
  shared: string[];
}

/** Each file that is sent, with its key: a duplicate, a sidecar or a file that is too large is not. */
function sentKeys(drop: Drop, named: boolean): Map<File, string> {
  return new Map(
    planUpload(uploadEntries(drop, named))
      .batches.flat()
      .map(({ path, file }) => [file, modelKeyFromPath(path) ?? '']),
  );
}

/**
 * Whether the names of the dropped folders are a question, and what they do.
 * Several folders (or folders beside loose files) always are one. A folder
 * alone only when a file ends up without any folder (`Vertrieb/auftrag.bpmn`
 * as `auftrag`), when the project has a model under the folder's name
 * (uploaded side by side with others before) and none without it, or once it
 * is in the keys; also when the project's models could not be read
 * (`unsure`). `null`: nothing to say, also when no name changes a key.
 */
export function folderNames(
  drop: Drop,
  named: boolean,
  modelKeys: ReadonlySet<string>,
  unsure = false,
): FolderNames | null {
  const [withNames, without] = [sentKeys(drop, true), sentKeys(drop, false)];
  const files = drop.files
    .flatMap(({ path, file, folder }) => {
      // Sent neither way: no model, whatever its name. A hidden folder's name would hide its files.
      if (folder === null || isHiddenPath(path) || !(withNames.has(file) || without.has(file)))
        return [];
      const both = {
        named: modelKeyFromPath(path),
        bare: modelKeyFromPath(path.slice(folder.length + 1)),
      };
      return both.named === both.bare ? [] : [{ file, folder, ...both }];
    })
    .sort((a, b) => comparePaths(a.named ?? '', b.named ?? ''));
  const has = (key: string | null) => key !== null && modelKeys.has(key);
  if (
    files.length === 0 ||
    (drop.alone &&
      !named &&
      !unsure &&
      files.every((f) => f.bare?.includes('/') && !(has(f.named) && !has(f.bare))))
  )
    return null;

  const [now, other] = named ? [withNames, without] : [without, withNames];
  const sentNow = new Set(now.values());
  const sentNamed = new Set(withNames.values());
  const shared = files.filter((f) => drop.alone && has(f.bare) && without.has(f.file));
  const missed = files.filter(({ file }) => {
    const [here, there] = [now.get(file), other.get(file)];
    return here && there && !has(here) && has(there) && !sentNow.has(there);
  });
  const clashing = files.filter(
    (f) => has(f.bare) && !has(f.named) && !without.has(f.file) && !sentNamed.has(f.bare!),
  );
  const keysOf = (some: typeof files, key: 'named' | 'bare') => [
    ...new Set(some.map((f) => f[key] ?? '')),
  ];
  const example =
    shared[0] ?? missed[0] ?? clashing[0] ?? files.find((f) => f.named && f.bare) ?? files[0]!;
  return {
    names: [
      ...new Set(files.map((f) => modelKeyFromPath(`${f.folder}/x`)?.slice(0, -2) ?? f.folder)),
    ].sort(comparePaths),
    example: { named: example.named, bare: example.bare },
    // With the name of one folder alone, what it misses is what it shares: said both ways.
    missed: drop.alone && named ? [] : keysOf(missed, named ? 'bare' : 'named'),
    clashing: keysOf(clashing, 'bare'),
    shared: keysOf(shared, 'bare'),
  };
}

/** Folder names the choice lists before „und N weitere“. */
const NAMED_FOLDERS = 3;

/** „lager, vertrieb“, from the fourth on „lager, versand, vertrieb und 2 weitere“. */
export function folderListText(names: readonly string[]): string {
  const more = names.length - NAMED_FOLDERS;
  const listed = names.slice(0, NAMED_FOLDERS).join(', ');
  return more > 0 ? `${listed} und ${more} weitere` : listed;
}

const count = (n: number) => n.toLocaleString('de-DE');

/** The warning for models the project has under their other key ({@link FolderNames.missed}); `null` for none. */
export function missedModelsText(missed: readonly string[], named: boolean): string | null {
  const [first] = missed;
  if (first === undefined) return null;
  const [there, here] = named ? ['ohne', 'Mit'] : ['mit', 'Ohne'];
  return missed.length === 1
    ? `„${first}“ gibt es schon ${there} Ordnernamen. ${here} Ordnernamen entsteht daneben ein neues Modell, keine neue Revision.`
    : `${count(missed.length)} Modelle gibt es schon ${there} Ordnernamen, z.\u00a0B. „${first}“. ${here} Ordnernamen entstehen daneben neue Modelle, keine neuen Revisionen.`;
}

/** The warning for models no choice reaches, and the way to revise them ({@link FolderNames.clashing}). */
export function clashingModelsText(clashing: readonly string[]): string | null {
  const [first] = clashing;
  if (first === undefined) return null;
  return clashing.length === 1
    ? `„${first}“ gibt es schon, kommt hier aber aus mehreren Ordnern. Für eine neue Revision leg den passenden Ordner allein ab.`
    : `${count(clashing.length)} Modelle gibt es schon, kommen hier aber aus mehreren Ordnern, z.\u00a0B. „${first}“. Für neue Revisionen leg die passenden Ordner einzeln ab.`;
}

/** What each choice means for models one folder alone may share with another ({@link FolderNames.shared}). */
export function sharedModelsText(shared: readonly string[]): string | null {
  const [first] = shared;
  if (first === undefined) return null;
  return shared.length === 1
    ? `„${first}“ gibt es schon: Ohne Ordnernamen gehört die Datei zu diesem Modell, mit Ordnernamen zu einem eigenen.`
    : `${count(shared.length)} Modelle gibt es schon, z.\u00a0B. „${first}“: Ohne Ordnernamen gehören die Dateien zu diesen Modellen, mit Ordnernamen zu eigenen.`;
}
