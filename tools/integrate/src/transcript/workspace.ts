/**
 * Where `transcript-prep.mjs` reads and writes (M6 S6 §3.1, §3.8): a consultant's workspace (a
 * folder with `analyzr-workspace.json`, outside any analyzr checkout); it reads a transcript only
 * below `<workspace>/transcripts/` and the role file only at `transcripts/roles.yaml`, and
 * writes only below `<workspace>/interviews/` (and the role file's template and new labels). A
 * symbolic link is never followed where the script opens a file (`O_NOFOLLOW`), a folder it
 * uses may not be one, a file it reads or replaces may not be a hard link, and a pipe or device
 * is refused before anything is read. `EACCES`/`EPERM` below `transcripts/` is `read-denied`
 * (the sandbox of the interview guard may lock the script out too: then the consultant runs it
 * in a terminal of their own).
 */
import { createHash } from 'node:crypto';
import { constants, existsSync, lstatSync } from 'node:fs';
import { mkdir, open } from 'node:fs/promises';
import path from 'node:path';

import { checkoutOf, resolvedPath, WORKSPACE_FILE } from '../guards.ts';

import { Refusal } from './refusal.ts';

export const TRANSCRIPTS = 'transcripts';
export const INTERVIEWS = 'interviews';
export const ROLES_PATH = 'transcripts/roles.yaml';

/** `/`-separated. */
export const posix = (p: string): string => p.split(path.sep).join('/');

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

/** Path segments that mark a synced folder (iCloud, OneDrive, Dropbox, Google Drive …). */
const SYNCED =
  /^(?:Mobile Documents|iCloud Drive|OneDrive|Dropbox|Google Drive|CloudStorage|Nextcloud|ownCloud)/iu;

/**
 * Whether the workspace lies in a synced folder or a Git repository (`synced-folder`): the raw
 * transcripts would leave the machine or end up in a history.
 */
export function inSyncedFolder(workspace: string): boolean {
  if (workspace.split(path.sep).some((s) => SYNCED.test(s))) return true;
  for (let dir = workspace; ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, '.git'))) return true;
    if (path.dirname(dir) === dir) return false;
  }
}

/**
 * The workspace's folder `<segments>` (below the workspace), created when `create`; refused when
 * it or a folder on the way is a symbolic link or no folder. `null` when it does not exist and
 * is not created.
 */
export async function ownFolder(
  workspace: string,
  segments: readonly string[],
  create: boolean,
): Promise<string | null> {
  let dir = workspace;
  for (const s of segments) {
    dir = path.join(dir, s);
    const stat = lstatSync(dir, { throwIfNoEntry: false });
    if (stat === undefined) {
      if (!create) return null;
      // (the owner's alone: transcripts/ holds personal data, interviews/ customer data)
      await mkdir(dir, { mode: 0o700 });
      continue;
    }
    if (!stat.isDirectory()) {
      throw new Refusal(
        'link',
        `${posix(path.relative(workspace, dir))}/ is a symbolic link or no folder: make it a folder of its own`,
        { folder: posix(path.relative(workspace, dir)) },
      );
    }
  }
  return dir;
}

export interface ReadFile {
  bytes: Uint8Array;
  sha256: string;
}

/**
 * A file's bytes, read without following a symbolic link: a regular file of its own (no hard
 * link), at most `max` bytes. `what` names it in a refusal (never the file name, which may hold
 * a name); `private` says it lies below `transcripts/` (then `EACCES` is `read-denied`).
 */
export async function readOwnFile(
  file: string,
  max: number,
  what: string,
  isPrivate: boolean,
): Promise<ReadFile> {
  let handle;
  try {
    handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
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
 * Writes `content` to `file` without following a symbolic link: a new file (`'new'`: refused when
 * one appeared meanwhile), or a regular file of its own replaced (`'replace'`).
 */
export async function writeOwnFile(
  file: string,
  content: string,
  mode: 'new' | 'replace',
  what: string,
): Promise<void> {
  const existing = lstatSync(file, { throwIfNoEntry: false });
  if (existing !== undefined && (!existing.isFile() || existing.nlink > 1)) {
    throw new Refusal('link', `${what} is a symbolic link, a hard link or no regular file`);
  }
  if (existing !== undefined && mode === 'new') {
    throw new Refusal('exists', `${what} exists already: it is never overwritten`);
  }
  const flags =
    constants.O_WRONLY |
    constants.O_NOFOLLOW |
    (existing === undefined ? constants.O_CREAT | constants.O_EXCL : constants.O_TRUNC);
  let handle;
  try {
    handle = await open(file, flags, 0o600);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'EEXIST') throw new Refusal('exists', `${what} appeared meanwhile: run again`);
    if (code === 'ELOOP') throw new Refusal('link', `${what} is a symbolic link`);
    throw new Refusal('write-failed', `${what} could not be written (${code ?? 'error'})`);
  }
  try {
    await handle.writeFile(content, 'utf8');
  } finally {
    await handle.close();
  }
}

/**
 * The transcript `input` (as given) when it lies below `<workspace>/transcripts/`: its absolute
 * path and its path below `transcripts/` (`/`-separated), else `outside-transcripts`.
 */
export function transcriptPath(
  workspace: string,
  input: string,
): { absolute: string; below: string } {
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
  const absolute = path.resolve(input);
  const real = resolvedPath(absolute);
  const rel = path.relative(resolvedPath(folder), real);
  if (rel === '' || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new Refusal(
      'outside-transcripts',
      'the transcript lies outside <workspace>/transcripts/: the script reads transcripts only there',
    );
  }
  return { absolute, below: posix(rel) };
}
