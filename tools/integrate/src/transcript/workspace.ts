/**
 * Where `transcript-prep.mjs` reads and writes (M6 S6 §3.1, §3.8): a consultant's workspace (a
 * folder with `analyzr-workspace.json`, outside any analyzr checkout); it reads a transcript only
 * below `<workspace>/transcripts/` and the role file only at `transcripts/roles.yaml`, and
 * writes only below `<workspace>/interviews/` (and the role file's template and new labels, the
 * canary and the key in `transcripts/`).
 *
 * Every folder is entered by the **pinned walk** of `../pinned.ts` (each folder on the way
 * lstat'ed, entered and checked to be the folder lstat'ed; no symbolic link followed, no hard
 * link read or replaced, a pipe or device refused before anything is read); this module adds what
 * depends on `transcripts/`: a folder below it is never named in a refusal, and `EACCES`/`EPERM`
 * below it is `read-denied`. The read lock's sandbox locks the script out too when Claude Code
 * runs it inside: on macOS with `EPERM`, on Linux by an empty file system over `transcripts/`,
 * which {@link assertNotMasked} refuses as `sandboxed` before anything is read or written there.
 */
import { existsSync, lstatSync, readdirSync, statfsSync, type Stats } from 'node:fs';
import path from 'node:path';

import { checkoutOf, resolvedPath, TRANSCRIPTS_FOLDER, WORKSPACE_FILE } from '../guards.ts';
import {
  assertWritableHere,
  inPinnedFolder,
  lexicalBelow,
  posix,
  readPinned,
  writeHere,
  type ReadFile,
  type WalkHook,
} from '../pinned.ts';

import { Refusal } from './refusal.ts';

/** The other scripts skip it and refuse a path below it (`guards.ts`, `files.ts`). */
export const TRANSCRIPTS = TRANSCRIPTS_FOLDER;
export const INTERVIEWS = 'interviews';
export const ROLES_FILE = 'roles.yaml';
export const ROLES_PATH = `${TRANSCRIPTS}/${ROLES_FILE}`;
/** The read lock's canary (`guard.ts`). */
export const CANARY = '.analyzr-guard';
/** The workspace's key (`key.ts`). */
export const KEY_FILE = '.analyzr-key';
/** The files of `transcripts/` that are never a transcript, whatever a path calls them. */
export const PROTECTED_FILES: readonly string[] = [ROLES_FILE, CANARY, KEY_FILE];

export { assertWritableHere, lexicalBelow, posix, writeHere, type ReadFile, type WalkHook };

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

/**
 * What lets this script out of the sandbox, as every refusal of a locked `transcripts/` says it:
 * the rule Claude Code compares with the command as it was typed (measured in the live session,
 * plugin 0.1.13).
 */
export const SANDBOX_CAUSE =
  'the read lock is on and this command ran inside Claude Code\'s sandbox: no pattern of sandbox.excludedCommands in .claude/settings.json matches the command as typed (node "<absolute path of transcript-prep.mjs, without ..>" *); compare the two and run it again, or the consultant runs it in a terminal of their own';

/** What {@link isMask} looks at: `transcripts/` and the workspace it lies in. */
export interface MountFacts {
  /** The devices of the workspace and of `transcripts/`. */
  workspaceDev: number;
  dev: number;
  /** `transcripts/`'s file system type (`statfs`), and how many entries it holds. */
  type: number;
  entries: number;
}

/** `statfs` type of a tmpfs (Linux). */
const TMPFS = 0x01021994;

/**
 * Whether `transcripts/` is the empty tmpfs bubblewrap mounts over a folder the sandbox may not
 * read: a file system of its own, in memory, with nothing in it. Reads see an empty folder there
 * and writes succeed and vanish with the command, so nothing the script reports would hold. An
 * encrypted volume of the consultant's is no tmpfs, and one in memory is empty only until the
 * first transcript lies in it.
 */
export const isMask = (m: MountFacts): boolean =>
  m.dev !== m.workspaceDev && m.type === TMPFS && m.entries === 0;

/**
 * Refuses `sandboxed` when the sandbox masks `transcripts/` ({@link isMask}).
 *
 * @throws {Refusal}
 */
export function assertNotMasked(workspace: string): void {
  const folder = path.join(workspace, TRANSCRIPTS);
  let masked = false;
  try {
    const stat = lstatSync(folder);
    const workspaceDev = lstatSync(workspace).dev;
    if (stat.isDirectory() && stat.dev !== workspaceDev) {
      const entries = readdirSync(folder).length;
      masked = isMask({ workspaceDev, dev: stat.dev, type: statfsSync(folder).type, entries });
    }
  } catch {
    // (missing or not to be read: the walk says so)
    return;
  }
  if (masked) {
    throw new Refusal(
      'sandboxed',
      `transcripts/ is masked here, so nothing was read or written: ${SANDBOX_CAUSE}`,
    );
  }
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

/** `read-denied`: `transcripts/` (or a file there) locked for the script by the sandbox. */
const readDenied = (what: string) => (code: string) =>
  new Refusal(
    'read-denied',
    `${what} may not be read here (${code}). If its own permissions are right: ${SANDBOX_CAUSE}`,
  );

/**
 * Runs `fn` in the workspace's folder `<segments>` (below the workspace), entered by the pinned
 * walk ({@link inPinnedFolder}), with the working directory there; folders are created when
 * `create` (the owner's alone: transcripts/ holds personal data, interviews/ customer data).
 * Refused `link` when a folder on the way is a symbolic link or no folder (one below
 * `transcripts/` unnamed), `read-denied` when `transcripts/` or a folder below it may not be
 * entered. `null` when a folder does not exist and is not created.
 */
export async function inFolder<T>(
  workspace: string,
  segments: readonly string[],
  create: boolean,
  fn: () => T | Promise<T>,
  hook?: WalkHook,
): Promise<T | null> {
  return inPinnedFolder(workspace, segments, create, fn, {
    ...(hook === undefined ? {} : { hook }),
    notAFolder: folderRefusal,
    ...(segments[0] === TRANSCRIPTS ? { denied: readDenied('transcripts/') } : {}),
  });
}

/**
 * A file's bytes, read by `name` in the current (pinned) folder ({@link readPinned}): `what`
 * names it in a refusal (never the file name, which may hold a name); `isPrivate` says it lies
 * below `transcripts/` (then `EACCES` is `read-denied`); `check` sees the opened file's stat
 * before a byte is read and may refuse it.
 */
export async function readHere(
  name: string,
  max: number,
  what: string,
  isPrivate: boolean,
  options: { check?: (info: Stats) => void; hook?: WalkHook } = {},
): Promise<ReadFile> {
  return readPinned(name, max, what, {
    ...options,
    ...(isPrivate ? { denied: readDenied(what) } : {}),
  });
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
