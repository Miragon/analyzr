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
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

/** The file that marks a consultant's workspace (skill step 0). */
export const WORKSPACE_FILE = 'analyzr-workspace.json';
/** Its format, as the skills write it (with the project's key and name). */
export const WORKSPACE_FORMAT = 'analyzr-workspace/1';
/** The largest workspace file read (bytes): a project, a URL, the CLI, the systems. */
export const MAX_WORKSPACE_FILE_BYTES = 1024 * 1024;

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

/**
 * An absolute path taken apart once: its root, its segments (none empty: `path.resolve` leaves no
 * `.`, `..` or doubled separator) and where each prefix ends, so a walk over its folders slices
 * the string instead of joining or resolving it again per segment (SEC-3b: a path argument may be
 * long, and work per segment on the whole string is quadratic).
 */
interface PathParts {
  absolute: string;
  root: string;
  segments: string[];
  /** `absolute.slice(0, ends[i])` is the root and the first `i` segments. */
  ends: number[];
}

function partsOf(absolute: string): PathParts {
  const { root } = path.parse(absolute);
  const tail = absolute.slice(root.length);
  const segments = tail === '' ? [] : tail.split(path.sep);
  const ends = [root.length];
  let end = root.length;
  for (let i = 0; i < segments.length; i++) {
    end += (i === 0 ? 0 : 1) + (segments[i]?.length ?? 0);
    ends.push(end);
  }
  return { absolute, root, segments, ends };
}

/** The root and the first `i` segments of `parts`. */
const prefixOf = (parts: PathParts, i: number): string =>
  parts.absolute.slice(0, parts.ends[i] ?? parts.absolute.length);

/** How a lookup of a path's prefix failed: missing (nothing below it exists either) or unknown. */
function lookupFailure(err: unknown): 'missing' | 'unknown' {
  const code = (err as NodeJS.ErrnoException).code;
  return code === 'ENOENT' || code === 'ENOTDIR' ? 'missing' : 'unknown';
}

/**
 * `below` (segments of an absolute path as `path.resolve` leaves them: none empty, `.` or `..`)
 * appended to the absolute folder `dir`, as `path.join` would, without normalizing the whole
 * string again.
 */
function appended(dir: string, below: string): string {
  if (below === '') return dir;
  return dir.endsWith(path.sep) ? `${dir}${below}` : `${dir}${path.sep}${below}`;
}

/**
 * `p` made absolute and split where its existing part ends: `existing` is that part with its
 * symbolic links resolved (should `realpath` refuse a folder that exists, the part from it on
 * is appended to its parent's real path as written), `missing` the segments below it that do
 * not exist, as written. Walks down from the root with one lookup (`stat`, links followed) per
 * existing folder and one more, finding each segment's end with `indexOf`: a long path that
 * names nothing costs one lookup and is never split, and the folders that exist are as many as
 * the system lets a path be long. Linear in the length of `p`.
 */
function resolvedParts(p: string): { existing: string; missing: string } {
  const absolute = path.resolve(p);
  const { root } = path.parse(absolute);
  /** Where the segment after the prefix ending at `end` starts. */
  const startAfter = (end: number): number => (end === root.length ? end : end + 1);
  // the ends of the prefixes that exist: the root, then one per existing folder
  const ends = [root.length];
  for (let end = root.length; end < absolute.length;) {
    const sep = absolute.indexOf(path.sep, startAfter(end));
    const next = sep === -1 ? absolute.length : sep;
    try {
      statSync(absolute.slice(0, next));
    } catch {
      break;
    }
    ends.push(next);
    end = next;
  }
  const depthEnd = ends[ends.length - 1] ?? root.length;
  const missing = absolute.slice(startAfter(depthEnd));
  for (let d = ends.length - 1; d >= 0; d--) {
    const end = ends[d] ?? root.length;
    let real: string;
    try {
      real = realpathSync(absolute.slice(0, end));
    } catch {
      continue;
    }
    const unresolved = end === depthEnd ? '' : absolute.slice(startAfter(end), depthEnd);
    return { existing: appended(real, unresolved), missing };
  }
  return { existing: absolute.slice(0, depthEnd), missing };
}

/**
 * `p` made absolute, with the symbolic links of its existing part resolved. Linear in the
 * length of `p`: the existing part is found walking down from the root, never by resolving
 * the whole string once per missing segment.
 */
export function resolvedPath(p: string): string {
  const { existing, missing } = resolvedParts(p);
  return appended(existing, missing);
}

/** True if `child` is `parent` or lies below it. */
export function isInside(child: string, parent: string): boolean {
  const rel = path.relative(resolvedPath(parent), resolvedPath(child));
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

/**
 * The nearest folder at or above `p` (its symbolic links resolved) for which `holds` is true, or
 * `null`. Only folders that exist are asked (one that does not holds nothing), so the walk is
 * as long as the existing part of `p`, never one lookup per segment of a long argument.
 */
export function nearestFolder(p: string, holds: (dir: string) => boolean): string | null {
  for (let dir = resolvedParts(p).existing; ; dir = path.dirname(dir)) {
    if (holds(dir)) return dir;
    if (path.dirname(dir) === dir) return null;
  }
}

/**
 * Every folder at or above `p` (its symbolic links resolved) for which `holds` is true, the
 * nearest first; as {@link nearestFolder}, only folders that exist are asked.
 */
export function foldersAbove(p: string, holds: (dir: string) => boolean): string[] {
  const out: string[] = [];
  for (let dir = resolvedParts(p).existing; ; dir = path.dirname(dir)) {
    if (holds(dir)) out.push(dir);
    if (path.dirname(dir) === dir) return out;
  }
}

/**
 * The workspaces `p` lies in (folders at or above it holding {@link WORKSPACE_FILE}), the
 * nearest first: one for a path of a workspace, none outside any, more for a workspace inside
 * another (which no script takes: round 3, SEC-6b-nested).
 */
export function workspacesAbove(p: string): string[] {
  return foldersAbove(p, (dir) => existsSync(path.join(dir, WORKSPACE_FILE)));
}

/**
 * The project the workspace file of the folder `dir` names, or `null` when it holds none as the
 * skills write it: a regular file of at most {@link MAX_WORKSPACE_FILE_BYTES}, JSON, format
 * {@link WORKSPACE_FORMAT}, a project with a key and a name (as `analyzr-interview.mjs` reads it).
 */
export function workspaceProject(dir: string): { key: string; name: string } | null {
  const file = path.join(dir, WORKSPACE_FILE);
  try {
    const info = statSync(file);
    if (!info.isFile() || info.size > MAX_WORKSPACE_FILE_BYTES) return null;
    const value = JSON.parse(readFileSync(file, 'utf8')) as {
      format?: unknown;
      project?: { key?: unknown; name?: unknown } | null;
    } | null;
    const project = value?.project;
    if (
      value?.format !== WORKSPACE_FORMAT ||
      typeof project?.key !== 'string' ||
      typeof project.name !== 'string'
    ) {
      return null;
    }
    return { key: project.key, name: project.name };
  } catch {
    // (never the parser's message: it quotes the input)
    return null;
  }
}

/**
 * Refuses an export to read as a tool's (`normalize-bpmn plan` and `bundle`; `option` names it)
 * that lies in a workspace but below no workspace's `exports/` (the workspaces at or above it,
 * links followed): the customer's exports go there (skill step 0.6), and anything else of a
 * workspace (a render of `analyzr-spec`, the specs, the bundles, the interviews) is no tool's
 * export and would take the derivation `export` past the checks of its own path (round 3,
 * RENDER-NB). A copy of a workspace inside an export stays an export; an export outside every
 * workspace is the consultant's to place.
 *
 * @throws {PathGuardError}
 */
export function assertExportPlace(exportPath: string, option: string): void {
  const workspaces = workspacesAbove(exportPath);
  if (workspaces.length === 0) return;
  const resolved = resolvedPath(exportPath);
  const below = (workspace: string): boolean => {
    const exports = path.join(workspace, 'exports');
    return isInside(resolved, exports) && resolved !== resolvedPath(exports);
  };
  if (!workspaces.some(below)) {
    throw new PathGuardError(
      `${option} ${exportPath} lies in the workspace ${workspaces[0] ?? ''} but not below its exports/: a tool's export goes into exports/<YYYY-MM-DD>-<system>/ (copied there, never moved); specs and their renders are bundled with analyzr-spec bundle`,
    );
  }
}

/** The analyzr checkout `p` lies in (a folder at or above it holds `packages/bpmn-facts/`), or `null`. */
export function checkoutOf(p: string): string | null {
  return nearestFolder(p, (dir) => existsSync(path.join(dir, 'packages', 'bpmn-facts')));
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

/**
 * Whether a segment of the absolute `p` folds to `transcripts` right below a folder holding the
 * workspace file. Walks down from the root: each such segment's folder is asked before anything
 * below the segment is looked up, and the walk ends at the last such segment or at the first
 * folder that does not exist (nothing below it holds anything; below one that cannot be looked
 * up, a later such segment is refused rather than guessed). Linear in the length of `p`.
 */
function transcriptsOnTheWay(p: string): boolean {
  const parts = partsOf(p);
  const named = new Set<number>();
  let last = -1;
  for (const [i, segment] of parts.segments.entries()) {
    // (compared in a condition, so the bundles inline the folder's name where the fence is)
    if (foldedName(segment) === TRANSCRIPTS_FOLDER) {
      named.add(i);
      last = i;
    }
  }
  for (let i = 0; i <= last; i++) {
    // (the folder of segment i exists here: the root, or looked up below)
    if (named.has(i)) {
      if (holdsWorkspaceFile(prefixOf(parts, i))) return true;
      if (i === last) return false;
    }
    try {
      statSync(prefixOf(parts, i + 1));
    } catch (err) {
      return lookupFailure(err) === 'unknown';
    }
  }
  return false;
}

/**
 * True if `p` is a workspace's `transcripts/` folder or lies below it: a segment
 * whose folded name ({@link foldedName}) is `transcripts`, right below a folder
 * holding `analyzr-workspace.json`; on the path as given (made absolute), then
 * with its symbolic links resolved. It lists only the folders above such a
 * segment and looks up only the folders on the way down to it, never anything
 * below a workspace's `transcripts/` (as given), and the path as given is
 * decided before any of it is resolved. Linear in the length of `p`.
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
