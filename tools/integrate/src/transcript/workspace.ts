/**
 * Where `transcript-prep.mjs` reads and writes (M6 S6 §3.1, §3.8): a consultant's workspace (a
 * folder with `analyzr-workspace.json`, outside any analyzr checkout); it reads a transcript only
 * below `<workspace>/transcripts/` and the role file only at `transcripts/roles.yaml`, and
 * writes only below `<workspace>/interviews/` (and the role file's template and new labels, the
 * canary and the key in `transcripts/`).
 *
 * Every folder is entered by a **pinned walk**: from the workspace, each folder on the way is
 * lstat'ed (a folder, no symbolic link), entered with `chdir` and checked to be the folder
 * lstat'ed (device and inode); its files are then opened by their name in it. A folder swapped
 * for a link while the script runs therefore never leads a read or a write elsewhere (Node has no
 * `openat`; the entry runs as a process of its own, so `chdir` is the script's). A symbolic link
 * is never followed where the script opens a file (`O_NOFOLLOW`), a file it reads or replaces may
 * not be a hard link, a file it replaces is truncated only after its handle proved to be the file
 * lstat'ed, and a pipe or device is refused before anything is read. `EACCES`/`EPERM` below
 * `transcripts/` is `read-denied` (the sandbox of the interview guard may lock the script out
 * too: then the consultant runs it in a terminal of their own).
 */
import { createHash } from 'node:crypto';
import { constants, existsSync, lstatSync, realpathSync, statSync, type Stats } from 'node:fs';
import { mkdir, open } from 'node:fs/promises';
import path from 'node:path';

import { checkoutOf, resolvedPath, WORKSPACE_FILE } from '../guards.ts';

import { Refusal } from './refusal.ts';

export const TRANSCRIPTS = 'transcripts';
export const INTERVIEWS = 'interviews';
export const ROLES_FILE = 'roles.yaml';
export const ROLES_PATH = `${TRANSCRIPTS}/${ROLES_FILE}`;
/** The read lock's canary (`guard.ts`). */
export const CANARY = '.analyzr-guard';
/** The workspace's key (`key.ts`). */
export const KEY_FILE = '.analyzr-key';
/** The files of `transcripts/` that are never a transcript, whatever a path calls them. */
export const PROTECTED_FILES: readonly string[] = [ROLES_FILE, CANARY, KEY_FILE];

/**
 * The folders of `interviews/` the scripts and skills use themselves (`scan`: facts, scans;
 * `analyzr-interview.mjs`: guides, questions): never a source id.
 */
export const OWN_FOLDERS: readonly string[] = ['facts', 'scans', 'guides', 'questions'];

/** `/`-separated. */
export const posix = (p: string): string => p.split(path.sep).join('/');

/**
 * A file or folder name as a case-insensitive file system (APFS, NTFS, a casefold mount) may
 * resolve it: NFC, case-folded (`ſ` and `S` fold to `s`), without a `:` stream suffix and without
 * trailing dots and spaces (Windows drops them). A heuristic for comparing names only; the
 * identity of an opened file decides ({@link protectedFiles}).
 */
export function foldedName(name: string): string {
  return name
    .normalize('NFC')
    .toUpperCase()
    .toLowerCase()
    .replace(/:.*$/su, '')
    .replace(/[. ]+$/u, '');
}

/** The workspace's resolved folder. */
export function openWorkspace(dir: string): string {
  const resolved = resolvedPath(dir);
  const checkout = checkoutOf(resolved);
  if (checkout !== null) {
    throw new Refusal(
      'workspace-in-checkout',
      '--workspace lies inside an analyzr checkout: customer data stays outside it, in a workspace per customer',
    );
  }
  const marker = lstatSync(path.join(resolved, WORKSPACE_FILE), { throwIfNoEntry: false });
  if (marker?.isFile() !== true) {
    throw new Refusal(
      'no-workspace',
      `--workspace holds no ${WORKSPACE_FILE} (a regular file): open the workspace first`,
    );
  }
  return resolved;
}

/** Path segments that start the name of a synced folder (iCloud, OneDrive, Dropbox, Google Drive …). */
const SYNCED =
  /^(?:Mobile Documents|iCloud Drive|OneDrive|Dropbox|Google Drive|GoogleDrive|CloudStorage|Nextcloud|ownCloud)/iu;
/**
 * Path segments that are a sync client's root as a whole (iCloud for Windows, Google Drive for
 * desktop on Windows in English and German, Box, pCloud, Synology, MEGA, Seafile, Syncthing's
 * default, Tresorit, Proton Drive): whole names only, so „Boxen“ or „synchronisation“ stay.
 */
const SYNCED_NAMES =
  /^(?:iCloudDrive|My Drive|Meine Ablage|Shared drives|Geteilte Ablagen|Box|Box Sync|pCloudDrive|pCloud Drive|SynologyDrive|MEGA|MEGAsync|Seafile|Sync|Tresorit|Proton Drive)$/iu;
/** Files or folders a sync client keeps in the folder it syncs (Dropbox, Syncthing, Resilio). */
const SYNC_MARKERS: readonly string[] = ['.dropbox', '.stfolder', '.sync'];
/** macOS iCloud „Schreibtisch und Dokumente“: these folders of a home sync when iCloud holds them. */
const ICLOUD_HOME_FOLDERS: readonly string[] = ['Desktop', 'Documents'];

/**
 * Whether the workspace lies in a synced folder or a Git repository (`synced-folder`): the raw
 * transcripts would leave the machine or end up in a history. Decided from the path and from
 * markers on the way up only (no environment, no file outside the workspace read): a sync root by
 * its name, a sync client's marker (`.dropbox`, `.stfolder`, `.sync`), a `.git`, and `Desktop` or
 * `Documents` of a macOS home whose iCloud Drive holds that folder. Not recognisable: a SharePoint
 * or Teams library OneDrive syncs under the organisation's name (the skill asks the consultant).
 */
export function inSyncedFolder(workspace: string): boolean {
  const segments = workspace.split(path.sep);
  if (segments.some((s) => SYNCED.test(s) || SYNCED_NAMES.test(s))) return true;
  for (let dir = workspace; ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, '.git'))) return true;
    if (SYNC_MARKERS.some((m) => existsSync(path.join(dir, m)))) return true;
    const first = path.relative(dir, workspace).split(path.sep)[0] ?? '';
    if (
      ICLOUD_HOME_FOLDERS.includes(first) &&
      existsSync(path.join(dir, 'Library', 'Mobile Documents', 'com~apple~CloudDocs', first))
    ) {
      return true;
    }
    if (path.dirname(dir) === dir) return false;
  }
}

/** A step of a pinned walk, before it happens (tests swap a folder there). */
export type WalkHook = (step: { kind: 'folder' | 'open'; name: string }) => void | Promise<void>;

/** The refusal of a folder that is a link or no folder (a folder below `transcripts/` unnamed). */
function folderRefusal(segments: readonly string[], index: number): Refusal {
  const named = !(segments[0] === TRANSCRIPTS && index > 0);
  const folder = segments.slice(0, index + 1).join('/');
  return named
    ? new Refusal(
        'link',
        `${folder}/ is a symbolic link or no folder: make it a folder of its own`,
        { folder },
      )
    : new Refusal(
        'link',
        'a folder below transcripts/ is a symbolic link or no folder: name the file by its own path below transcripts/',
      );
}

/**
 * Runs `fn` in the workspace's folder `<segments>` (below the workspace), entered by the pinned
 * walk (see the module comment), with the working directory there; folders are created when
 * `create` (the owner's alone). Refused `link` when a folder on the way is a symbolic link or no
 * folder, or changed between its check and its entry. `null` when a folder does not exist and is
 * not created. The working directory is restored afterwards; one that no longer exists (deleted
 * after the script started: every path the script uses is absolute by then) becomes the root.
 */
export async function inFolder<T>(
  workspace: string,
  segments: readonly string[],
  create: boolean,
  fn: () => T | Promise<T>,
  hook?: WalkHook,
): Promise<T | null> {
  let home: string;
  try {
    home = process.cwd();
  } catch {
    home = path.parse(workspace).root;
  }
  try {
    process.chdir(workspace);
    for (const [i, s] of segments.entries()) {
      let stat = lstatSync(s, { throwIfNoEntry: false });
      if (stat === undefined) {
        if (!create) return null;
        // (the owner's alone: transcripts/ holds personal data, interviews/ customer data)
        try {
          await mkdir(s, { mode: 0o700 });
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
        }
        stat = lstatSync(s, { throwIfNoEntry: false });
      }
      if (stat === undefined || !stat.isDirectory()) throw folderRefusal(segments, i);
      await hook?.({ kind: 'folder', name: s });
      try {
        process.chdir(s);
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'ELOOP') {
          throw folderRefusal(segments, i);
        }
        if (segments[0] === TRANSCRIPTS && (code === 'EACCES' || code === 'EPERM')) {
          throw new Refusal(
            'read-denied',
            `transcripts/ may not be read here (${code}): the sandbox may lock transcripts/; run the command in a terminal of your own`,
          );
        }
        throw err;
      }
      const here = statSync('.');
      if (here.dev !== stat.dev || here.ino !== stat.ino) throw folderRefusal(segments, i);
    }
    return await fn();
  } finally {
    process.chdir(home);
  }
}

export interface ReadFile {
  bytes: Uint8Array;
  sha256: string;
}

/**
 * A file's bytes, read by `name` in the current (pinned) folder without following a symbolic
 * link: a regular file of its own (no hard link), at most `max` bytes. `what` names it in a
 * refusal (never the file name, which may hold a name); `isPrivate` says it lies below
 * `transcripts/` (then `EACCES` is `read-denied`); `check` sees the opened file's stat before a
 * byte is read and may refuse it.
 */
export async function readHere(
  name: string,
  max: number,
  what: string,
  isPrivate: boolean,
  options: { check?: (info: Stats) => void; hook?: WalkHook } = {},
): Promise<ReadFile> {
  await options.hook?.({ kind: 'open', name });
  let handle;
  try {
    handle = await open(name, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ELOOP' || code === 'EMLINK') {
      throw new Refusal('link', `${what} is a symbolic link: name the file itself`);
    }
    if (code === 'ENOENT') throw new Refusal('not-found', `${what} does not exist`);
    if (isPrivate && (code === 'EACCES' || code === 'EPERM')) {
      throw new Refusal(
        'read-denied',
        `${what} may not be read here (${code}): the sandbox may lock transcripts/; run the command in a terminal of your own`,
      );
    }
    throw new Refusal('read-failed', `${what} could not be opened (${code ?? 'error'})`);
  }
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.nlink > 1) {
      throw new Refusal(
        'link',
        `${what} is a hard link or no regular file: name a file of its own`,
      );
    }
    options.check?.(info);
    if (info.size > max) {
      throw new Refusal('too-large', `${what} has ${info.size} bytes; at most ${max} are read`, {
        bytes: info.size,
      });
    }
    // to its end, even if it grew since: never more than one byte over the limit
    const chunks: Uint8Array[] = [];
    let length = 0;
    for (;;) {
      const chunk = new Uint8Array(64 * 1024);
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, null);
      if (bytesRead === 0) break;
      chunks.push(chunk.subarray(0, bytesRead));
      length += bytesRead;
      if (length > max) {
        throw new Refusal('too-large', `${what} has more than ${max} bytes`, { bytes: length });
      }
    }
    const bytes = new Uint8Array(length);
    let at = 0;
    for (const c of chunks) {
      bytes.set(c, at);
      at += c.length;
    }
    return { bytes, sha256: createHash('sha256').update(bytes).digest('hex') };
  } finally {
    await handle.close();
  }
}

/** The refusal of a file the script would write through that is a link or no regular file. */
const notOwnFile = (what: string) =>
  new Refusal('link', `${what} is a symbolic link, a hard link or no regular file`);

/**
 * Whether `name` in the current (pinned) folder may be written: missing, or a regular file of its
 * own; refused `link` otherwise. A caller writing several files checks them all first, so a
 * refusal leaves no folder half rewritten.
 */
export function assertWritableHere(name: string, what: string): void {
  const existing = lstatSync(name, { throwIfNoEntry: false });
  if (existing !== undefined && (!existing.isFile() || existing.nlink > 1)) {
    throw notOwnFile(what);
  }
}

/**
 * Writes `content` to `name` in the current (pinned) folder without following a symbolic link: a
 * new file (`'new'`: refused when one exists or appeared meanwhile), or a regular file of its own
 * replaced (`'replace'`, created when missing). A replaced file is opened without truncating it,
 * proved by its handle to be the file lstat'ed (same device and inode, one link), and only then
 * truncated, so a file swapped in meanwhile is never clobbered.
 */
export async function writeHere(
  name: string,
  content: string,
  mode: 'new' | 'replace',
  what: string,
  hook?: WalkHook,
): Promise<void> {
  const existing = lstatSync(name, { throwIfNoEntry: false });
  if (existing !== undefined && (!existing.isFile() || existing.nlink > 1)) {
    throw notOwnFile(what);
  }
  if (existing !== undefined && mode === 'new') {
    throw new Refusal('exists', `${what} exists already: it is never overwritten`);
  }
  await hook?.({ kind: 'open', name });
  const flags =
    constants.O_WRONLY |
    constants.O_NOFOLLOW |
    constants.O_NONBLOCK |
    (existing === undefined ? constants.O_CREAT | constants.O_EXCL : 0);
  let handle;
  try {
    handle = await open(name, flags, 0o600);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'EEXIST') throw new Refusal('exists', `${what} appeared meanwhile: run again`);
    if (code === 'ELOOP') throw new Refusal('link', `${what} is a symbolic link`);
    throw new Refusal('write-failed', `${what} could not be written (${code ?? 'error'})`);
  }
  try {
    if (existing !== undefined) {
      const info = await handle.stat();
      if (
        !info.isFile() ||
        info.nlink !== 1 ||
        info.dev !== existing.dev ||
        info.ino !== existing.ino
      ) {
        throw notOwnFile(what);
      }
      await handle.truncate(0);
    }
    await handle.writeFile(content, 'utf8');
  } finally {
    await handle.close();
  }
}

/** The lstat of `name` in the workspace's folder `folder`, `undefined` when either is missing. */
export async function statOwn(
  workspace: string,
  folder: readonly string[],
  name: string,
): Promise<Stats | undefined> {
  const stat = await inFolder(workspace, folder, false, () =>
    lstatSync(name, { throwIfNoEntry: false }),
  );
  return stat ?? undefined;
}

/** {@link readHere} of `name` in the workspace's folder `folder` (pinned); `not-found` without it. */
export async function readOwnFile(
  workspace: string,
  folder: readonly string[],
  name: string,
  max: number,
  what: string,
  isPrivate: boolean,
  options: { check?: (info: Stats) => void; hook?: WalkHook } = {},
): Promise<ReadFile> {
  const read = await inFolder(
    workspace,
    folder,
    false,
    () => readHere(name, max, what, isPrivate, options),
    options.hook,
  );
  if (read === null) throw new Refusal('not-found', `${what} does not exist`);
  return read;
}

/** {@link writeHere} of `name` in the workspace's folder `folder` (pinned, created when missing). */
export async function writeOwnFile(
  workspace: string,
  folder: readonly string[],
  name: string,
  content: string,
  mode: 'new' | 'replace',
  what: string,
  hook?: WalkHook,
): Promise<void> {
  await inFolder(workspace, folder, true, () => writeHere(name, content, mode, what, hook), hook);
}

/**
 * The identities (device, inode) of `transcripts/`'s role file, canary and key as they are now,
 * and a check for {@link readHere} that refuses `not-a-transcript` when the opened file is one of
 * them: on a case-insensitive file system „Roles.yaml“, „roleſ.yaml“ or an 8.3 alias open the
 * role file under another name, which no name comparison catches for sure.
 */
export async function protectedFiles(workspace: string): Promise<(info: Stats) => void> {
  const known =
    (await inFolder(workspace, [TRANSCRIPTS], false, () =>
      PROTECTED_FILES.flatMap((name) => {
        const stat = lstatSync(name, { throwIfNoEntry: false });
        return stat === undefined ? [] : [{ dev: stat.dev, ino: stat.ino }];
      }),
    )) ?? [];
  return (info) => {
    if (known.some((k) => k.dev === info.dev && k.ino === info.ino)) {
      throw new Refusal(
        'not-a-transcript',
        'transcripts/roles.yaml, the canary, the key and hidden files are no transcripts: name the transcript file',
      );
    }
  };
}

/**
 * The segments of `input` (made absolute) below the workspace as written, not resolved: the
 * first prefix of the path whose real path is the workspace ends the part that may run through
 * links (`/var` → `/private/var`), and what follows is walked folder by folder. `null` when no
 * prefix is the workspace (the path reaches it only through a link inside it, or not at all).
 */
export function lexicalBelow(workspace: string, input: string): string[] | null {
  const absolute = path.resolve(input);
  const root = path.parse(absolute).root;
  const parts = absolute
    .slice(root.length)
    .split(path.sep)
    .filter((p) => p !== '');
  for (let i = 0; i <= parts.length; i++) {
    let real: string;
    try {
      real = realpathSync(path.join(root, ...parts.slice(0, i)));
    } catch {
      return null;
    }
    if (real === workspace) return parts.slice(i);
  }
  return null;
}

/** A transcript's place: its folder below the workspace (`transcripts`, …), its name. */
export interface TranscriptPlace {
  folder: string[];
  name: string;
  /** Its path below `transcripts/` (`/`-separated, as given: no link on the way). */
  below: string;
}

/**
 * The transcript `input` (as given) when it lies below `<workspace>/transcripts/`, else
 * `outside-transcripts`; `link` when its path below the workspace runs through a symbolic link.
 */
export function transcriptPath(workspace: string, input: string): TranscriptPlace {
  const folder = path.join(workspace, TRANSCRIPTS);
  const stat = lstatSync(folder, { throwIfNoEntry: false });
  if (stat === undefined || !stat.isDirectory()) {
    throw new Refusal(
      stat === undefined ? 'outside-transcripts' : 'link',
      stat === undefined
        ? 'the workspace has no transcripts/ folder: put the transcript into <workspace>/transcripts/'
        : 'transcripts/ is a symbolic link or no folder: make it a folder of its own',
    );
  }
  const real = resolvedPath(path.resolve(input));
  const rel = path.relative(resolvedPath(folder), real);
  if (rel === '' || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new Refusal(
      'outside-transcripts',
      'the transcript lies outside <workspace>/transcripts/: the script reads transcripts only there',
    );
  }
  const segments = lexicalBelow(workspace, input);
  if (segments === null || segments[0] !== TRANSCRIPTS || segments.length < 2) {
    throw new Refusal(
      'link',
      'the path to the transcript runs through a symbolic link: name the file by its own path below <workspace>/transcripts/',
    );
  }
  return {
    folder: segments.slice(0, -1),
    name: segments.at(-1) as string,
    below: segments.slice(1).join('/'),
  };
}
