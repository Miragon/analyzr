import {
  bpmnSuffixOf,
  comparePaths,
  isHiddenPath,
  modelKeyFromPath,
} from '@analyzr/contracts/paths';

import type { Drop } from './upload';

/** What the names of dropped folders do to the keys, before the import (owner decision 57 (4)). */
export interface FolderNames {
  /** The folders' names as the keys carry them: `lager`, `vertrieb`. */
  names: string[];
  /** One file's key both ways. */
  example: { named: string; bare: string };
  /**
   * Keys of the project's models that the drop would get with the other choice and misses with
   * this one: they would arise a second time instead of getting a new revision.
   */
  missed: string[];
}

/**
 * Whether the names of the dropped folders are a question, and what they do.
 * Several folders (or folders beside loose files) always are one. A folder
 * alone only when a file ends up without any folder (`Vertrieb/auftrag.bpmn`
 * as `auftrag`), or when the project has a model under the folder's name
 * (uploaded side by side with others before) and none without it. `null`:
 * nothing to say, also when no name changes a key.
 */
export function folderNames(
  { files, alone }: Drop,
  named: boolean,
  modelKeys: ReadonlySet<string>,
): FolderNames | null {
  const both = files
    .flatMap(({ path, folder }) => {
      if (folder === null || bpmnSuffixOf(path) === null || isHiddenPath(path)) return [];
      const [full, bare] = [path, path.slice(folder.length + 1)].map(modelKeyFromPath);
      return full && bare && full !== bare ? [{ named: full, bare }] : [];
    })
    .sort((a, b) => comparePaths(a.named, b.named));
  const known = both.filter((k) => modelKeys.has(k.named) !== modelKeys.has(k.bare));
  const example = known[0] ?? both[0];
  if (
    !example ||
    (alone && both.every((k) => k.bare.includes('/')) && !known.some((k) => modelKeys.has(k.named)))
  )
    return null;
  const [now, other] = named ? (['named', 'bare'] as const) : (['bare', 'named'] as const);
  return {
    names: [...new Set(both.map((k) => k.named.slice(0, k.named.indexOf('/'))))],
    example,
    missed: [...new Set(known.filter((k) => !modelKeys.has(k[now])).map((k) => k[other]))],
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

/** The warning for models the project has under their other key ({@link FolderNames.missed}); `null` for none. */
export function missedModelsText(missed: readonly string[], named: boolean): string | null {
  const [first] = missed;
  if (first === undefined) return null;
  const [there, here] = named ? ['ohne', 'Mit'] : ['mit', 'Ohne'];
  return missed.length === 1
    ? `„${first}“ gibt es schon ${there} Ordnernamen. ${here} Ordnernamen wird daraus ein neues Modell statt einer neuen Revision.`
    : `${missed.length.toLocaleString('de-DE')} Modelle gibt es schon ${there} Ordnernamen, z.\u00a0B. „${first}“. ${here} Ordnernamen werden daraus neue Modelle statt neuer Revisionen.`;
}
