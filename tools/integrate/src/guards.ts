/**
 * Where the scripts may write (M6 §3.1, skill ground rules 4 and 6): never
 * into the customer's export and never into an analyzr checkout (customer
 * data stays in the consultant's workspace); `analyzr-read.mjs`, which runs
 * without a confirmation, only files of its own kind in the workspace's
 * `reports/`. And where they may not look (M6 S6 D7, R57): only
 * transcript-prep opens anything below a workspace's `transcripts/`, so the
 * other scripts skip that folder in an export (`listExport`) and refuse a
 * path below it, to read or to write, without naming the path
 * ({@link inTranscripts}).
 */
import { existsSync, lstatSync, readdirSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

/** The file that marks a consultant's workspace (skill step 0). */
export const WORKSPACE_FILE = 'analyzr-workspace.json';

/**
 * The workspace's folder of interview transcripts and notes with names, next to
 * {@link WORKSPACE_FILE}: only transcript-prep opens anything below it (M6 S6 D7).
 */
export const TRANSCRIPTS_FOLDER = 'transcripts';

/**
 * Why a path below a workspace's `transcripts/` is refused, after the option
 * or "the path" that names it: never the path itself, since a transcript's
 * file name may hold a person's name.
 */
export const TRANSCRIPTS_REFUSAL =
  "lies below a workspace's transcripts/, which only transcript-prep opens";

/**
 * A file or folder name as a case-insensitive file system (APFS, NTFS, a casefold mount) may
 * resolve it: NFC, case-folded (`ſ` and `S` fold to `s`), without a `:` stream suffix and without
 * trailing dots and spaces (Windows drops them). A heuristic for comparing names only: where a
 * file is opened, the identity of the opened file decides (transcript-prep's `protectedFiles`).
 * Linear in the name (a path argument may be long): the suffix and the trailing characters are
 * cut by position, never by a regular expression that backtracks over a run of dots or spaces.
 */
export function foldedName(name: string): string {
  const folded = name.normalize('NFC').toUpperCase().toLowerCase();
  const colon = folded.indexOf(':');
  const stem = colon === -1 ? folded : folded.slice(0, colon);
  let end = stem.length;
  // (0x2e '.', 0x20 ' ')
  while (end > 0 && (stem.charCodeAt(end - 1) === 0x2e || stem.charCodeAt(end - 1) === 0x20)) {
    end--;
  }
  return stem.slice(0, end);
}

/** `p` made absolute, with the symbolic links of its existing part resolved. */
export function resolvedPath(p: string): string {
  let current = path.resolve(p);
  const rest: string[] = [];
  for (;;) {
    try {
      return path.join(realpathSync(current), ...rest.reverse());
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return path.resolve(p);
      rest.push(path.basename(current));
      current = parent;
    }
  }
}

/** True if `child` is `parent` or lies below it. */
export function isInside(child: string, parent: string): boolean {
  const rel = path.relative(resolvedPath(parent), resolvedPath(child));
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

/** The analyzr checkout `p` lies in (a folder at or above it holds `packages/bpmn-facts/`), or `null`. */
export function checkoutOf(p: string): string | null {
  for (let dir = resolvedPath(p); ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, 'packages', 'bpmn-facts'))) return dir;
    if (path.dirname(dir) === dir) return null;
  }
}

/** Thrown for a target the scripts must not write to (or, below a workspace's `transcripts/`, open at all). */
export class PathGuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PathGuardError';
  }
}

/**
 * Whether the folder `dir` holds the workspace file, also in another spelling a
 * case-insensitive file system takes; a folder that cannot be listed counts as one
 * that does (refused rather than guessed).
 */
function holdsWorkspaceFile(dir: string): boolean {
  try {
    if (lstatSync(path.join(dir, WORKSPACE_FILE), { throwIfNoEntry: false }) !== undefined) {
      return true;
    }
    return readdirSync(dir).some((name) => foldedName(name) === WORKSPACE_FILE);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code !== 'ENOENT' && code !== 'ENOTDIR';
  }
}

/** Whether a segment of the absolute `p` folds to `transcripts` right below a folder holding the workspace file. */
function transcriptsOnTheWay(p: string): boolean {
  for (let child = p, dir = path.dirname(p); dir !== child; child = dir, dir = path.dirname(dir)) {
    if (foldedName(path.basename(child)) === TRANSCRIPTS_FOLDER && holdsWorkspaceFile(dir)) {
      return true;
    }
  }
  return false;
}

/**
 * True if `p` is a workspace's `transcripts/` folder or lies below it: a segment
 * whose folded name ({@link foldedName}) is `transcripts`, right below a folder
 * holding `analyzr-workspace.json`; on the path as given (made absolute), then
 * with its symbolic links resolved. It lists only the folders above such a
 * segment, never anything below it, and the path as given is decided before
 * any of it is resolved.
 */
export function inTranscripts(p: string): boolean {
  const absolute = path.resolve(p);
  if (transcriptsOnTheWay(absolute)) return true;
  const resolved = resolvedPath(p);
  return resolved !== absolute && transcriptsOnTheWay(resolved);
}

/**
 * Refuses a file or folder a script would open (`option` names it: `--existing`,
 * `<in.bpmn>`, …) that is or lies below a workspace's `transcripts/`, without
 * naming the path.
 *
 * @throws {PathGuardError} `<option> lies below a workspace's transcripts/, …`
 */
export function assertOutsideTranscripts(target: string, option: string): void {
  if (inTranscripts(target)) throw new PathGuardError(`${option} ${TRANSCRIPTS_REFUSAL}`);
}

/**
 * Refuses a folder or file to write that lies below a workspace's
 * `transcripts/` (unnamed), inside the export or inside an analyzr checkout.
 *
 * @throws {PathGuardError} naming the option and the reason
 */
export function assertWritable(target: string, option: string, exportPath: string): void {
  assertOutsideTranscripts(target, option);
  if (isInside(target, exportPath)) {
    throw new PathGuardError(
      `${option} ${target} lies inside the export ${exportPath}: the export stays untouched; write into the workspace (bundles/, inventory/, reports/)`,
    );
  }
  const checkout = checkoutOf(target);
  if (checkout !== null) {
    throw new PathGuardError(
      `${option} ${target} lies inside the analyzr checkout ${checkout}: customer data stays outside it, in a workspace per customer`,
    );
  }
}

/**
 * Refuses a file `analyzr-read.mjs` would write (`--json-out`) unless its
 * name, also with its symbolic links resolved, ends in `suffix`
 * (`.models.json`, …) and it lies in an existing `reports/` folder next to
 * `analyzr-workspace.json`: a run that needs no confirmation can create or
 * replace only a file of the script's own kind in the workspace's reports,
 * never a settings file, `keymap.json`, a file of the consultant's or one
 * below `exports/`, and creates no folder. The file itself may not be a
 * symbolic link (also a dangling one, which the write would follow) or a
 * hard link (the write would change the other name's file too), and the
 * script opens it without following one. Never inside `bundle` (it is
 * imported as it is) or inside an analyzr checkout (customer data stays
 * outside it).
 *
 * @throws {PathGuardError} naming the option and the reason
 */
export function assertOutputFile(
  target: string,
  option: string,
  suffix: string,
  bundle?: string,
): void {
  const resolved = resolvedPath(target);
  const refused = (why: string) => new PathGuardError(`${option} ${target} is refused: ${why}`);
  if (
    !target.endsWith(suffix) ||
    !resolved.endsWith(suffix) ||
    path.basename(resolved) === suffix
  ) {
    throw refused(`it names a file <name>${suffix} in the workspace's reports/, and nothing else`);
  }
  const existing = lstatSync(target, { throwIfNoEntry: false });
  if (existing !== undefined && (!existing.isFile() || existing.nlink > 1)) {
    throw refused(
      `it is a symbolic link, a hard link or no regular file; name a new file in the workspace's reports/`,
    );
  }
  if (bundle !== undefined && isInside(target, bundle)) {
    throw new PathGuardError(
      `${option} ${target} lies inside the bundle ${bundle}: the bundle is imported as it is; write into the workspace's reports/`,
    );
  }
  const checkout = checkoutOf(target);
  if (checkout !== null) {
    throw new PathGuardError(
      `${option} ${target} lies inside the analyzr checkout ${checkout}: customer data stays outside it, in a workspace per customer`,
    );
  }
  const folder = path.dirname(resolved);
  if (
    path.basename(folder) !== 'reports' ||
    statSync(folder, { throwIfNoEntry: false })?.isDirectory() !== true ||
    statSync(path.join(path.dirname(folder), WORKSPACE_FILE), {
      throwIfNoEntry: false,
    })?.isFile() !== true
  ) {
    throw refused(
      `it lies in no workspace's reports/ folder (an existing reports/ next to ${WORKSPACE_FILE}); write <workspace>/reports/<name>${suffix}`,
    );
  }
}
