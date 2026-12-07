/**
 * The **pinned walk** (M6 S6 §3.8), shared by `transcript-prep.mjs` and, from plugin 0.1.7, the
 * checks of `analyzr-interview.mjs facts` and `analyzr-spec.mjs bundle`: every folder below a
 * workspace is entered from the workspace, each one on the way lstat'ed (a folder, no symbolic
 * link), entered with `chdir` and checked to be the folder lstat'ed (device and inode); its files
 * are then opened by their name in it. A folder swapped for a link while the script runs
 * therefore never leads a read or a write elsewhere (Node has no `openat`; every entry runs as a
 * process of its own, so `chdir` is the script's). A symbolic link is never followed where the
 * script opens a file (`O_NOFOLLOW`), a file it reads or replaces may not be a hard link, a file
 * it replaces is truncated only after its handle proved to be the file lstat'ed, and a pipe or
 * device is refused before anything is read.
 *
 * It knows no folder by name: the caller names the folders and words the refusals that depend on
 * them (`transcript/workspace.ts` adds those of `transcripts/`), so a script that bundles this
 * module holds no path of a folder it never opens (D7).
 */
import { createHash } from 'node:crypto';
import { constants, lstatSync, statSync, type BigIntStats, type Stats } from 'node:fs';
import { mkdir, open } from 'node:fs/promises';
import path from 'node:path';

import { Refusal } from './transcript/refusal.ts';

/** `/`-separated. */
export const posix = (p: string): string => p.split(path.sep).join('/');

/** A step of a pinned walk, before it happens (tests swap a folder there). */
export type WalkHook = (step: { kind: 'folder' | 'open'; name: string }) => void | Promise<void>;

/** How a caller words the refusals of a walk. */
export interface WalkOptions {
  hook?: WalkHook;
  /**
   * The refusal of `segments[index]` when it is a symbolic link or no folder, or changed between
   * its check and its entry (default: `link`, naming the folder).
   */
  notAFolder?: (segments: readonly string[], index: number) => Error;
  /** The refusal when a folder may not be entered (`EACCES`, `EPERM`); else the error stays. */
  denied?: (code: string) => Error | null;
}

/** The default refusal of a folder on the way that is a link or no folder. */
function linkedFolder(segments: readonly string[], index: number): Refusal {
  const folder = segments.slice(0, index + 1).join('/');
  return new Refusal(
    'link',
    `${folder}/ is a symbolic link or no folder: make it a folder of its own`,
    { folder },
  );
}

/**
 * Runs `fn` in the workspace's folder `<segments>` (below the workspace), entered by the pinned
 * walk (see the module comment), with the working directory there; folders are created when
 * `create` (the owner's alone, mode 0700). Refused when a folder on the way is a symbolic link or
 * no folder, or changed between its check and its entry. `null` when a folder does not exist and
 * is not created. The working directory is restored afterwards; one that no longer exists
 * (deleted after the script started: every path the script uses is absolute by then) becomes the
 * root.
 */
export async function inPinnedFolder<T>(
  workspace: string,
  segments: readonly string[],
  create: boolean,
  fn: () => T | Promise<T>,
  options: WalkOptions = {},
): Promise<T | null> {
  const refuse = options.notAFolder ?? linkedFolder;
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
        try {
          await mkdir(s, { mode: 0o700 });
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
        }
        stat = lstatSync(s, { throwIfNoEntry: false });
      }
      if (stat === undefined || !stat.isDirectory()) throw refuse(segments, i);
      await options.hook?.({ kind: 'folder', name: s });
      try {
        process.chdir(s);
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'ELOOP') throw refuse(segments, i);
        if (code === 'EACCES' || code === 'EPERM') {
          const denied = options.denied?.(code);
          if (denied != null) throw denied;
        }
        throw err;
      }
      const here = statSync('.');
      if (here.dev !== stat.dev || here.ino !== stat.ino) throw refuse(segments, i);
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

/** How a read is checked and its refusals worded. */
export interface ReadOptions {
  /** Sees the opened file's stat before a byte is read and may refuse it. */
  check?: (info: Stats) => void;
  hook?: WalkHook;
  /** The refusal when the file may not be opened (`EACCES`, `EPERM`); else `read-failed`. */
  denied?: (code: string) => Error | null;
}

/**
 * A file's bytes, read by `name` in the current (pinned) folder without following a symbolic
 * link: a regular file of its own (no hard link), at most `max` bytes. `what` names it in a
 * refusal (never the file name, which may hold a name).
 */
export async function readPinned(
  name: string,
  max: number,
  what: string,
  options: ReadOptions = {},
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
    if (code === 'EACCES' || code === 'EPERM') {
      const denied = options.denied?.(code);
      if (denied != null) throw denied;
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

/**
 * {@link readPinned} of `name` in the workspace's folder `folder` (pinned); `not-found` without
 * the folder.
 */
export async function readPinnedFile(
  workspace: string,
  folder: readonly string[],
  name: string,
  max: number,
  what: string,
  options: ReadOptions & Pick<WalkOptions, 'notAFolder'> = {},
): Promise<ReadFile> {
  const read = await inPinnedFolder(
    workspace,
    folder,
    false,
    () => readPinned(name, max, what, options),
    options,
  );
  if (read === null) throw new Refusal('not-found', `${what} does not exist`);
  return read;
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

/**
 * The segments of `input` (made absolute) below the workspace as written, not resolved: the
 * first prefix of the path that is the workspace's folder (the same device and inode, links
 * followed) ends the part that may run through links (`/var` → `/private/var`), and what follows
 * is walked folder by folder. `null` when no prefix is the workspace (the path reaches it only
 * through a link inside it, or not at all) or a prefix cannot be looked up (it does not exist).
 * One walk down from the root, one `stat` per prefix, each found by position (round 5,
 * LEX-CUBIC: a `realpath` of every prefix looked up every folder above it again, cubic in the
 * depth).
 */
export function lexicalBelow(workspace: string, input: string): string[] | null {
  let ws: BigIntStats;
  try {
    ws = statSync(workspace, { bigint: true });
  } catch {
    return null;
  }
  const absolute = path.resolve(input);
  const { root } = path.parse(absolute);
  for (let end = root.length; ;) {
    let here: BigIntStats;
    try {
      here = statSync(absolute.slice(0, end), { bigint: true });
    } catch {
      return null;
    }
    if (here.dev === ws.dev && here.ino === ws.ino) {
      return absolute
        .slice(end)
        .split(path.sep)
        .filter((p) => p !== '');
    }
    if (end >= absolute.length) return null;
    const sep = absolute.indexOf(path.sep, end === root.length ? end : end + 1);
    end = sep === -1 ? absolute.length : sep;
  }
}
