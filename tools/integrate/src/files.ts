/**
 * The files of an export: every regular file below a folder (or one file),
 * with `/`-separated paths below it, sorted by UTF-16 code units as analyzr's
 * CLI and web sort an import (`comparePaths`). Hidden files and folders (a
 * segment starting with `.`, e.g. `.DS_Store`, `__MACOSX/._x`) and symbolic
 * links are left out and counted. So is a workspace's `transcripts/` (M6 S6
 * D7, R57: only transcript-prep opens anything below it): the walk never
 * looks into it, and a target below it is refused without being named, so
 * inspect, normalize-bpmn, analyzr-spec and analyzr-convert never list,
 * read or echo a transcript, also when given the workspace itself.
 */
import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';

import { comparePaths, isHiddenPath } from '@analyzr/contracts/paths';

import {
  foldedName,
  inTranscripts,
  TRANSCRIPTS_FOLDER,
  TRANSCRIPTS_REFUSAL,
  WORKSPACE_FILE,
} from './guards.ts';

export interface ExportFile {
  /** Path below the export folder with `/` separators (the file name for a single file). */
  path: string;
  /** Absolute path on disk. */
  absolute: string;
  size: number;
}

export interface ExportListing {
  files: ExportFile[];
  /** Hidden files and folders left out (a folder counts once). */
  hidden: number;
  /** Symbolic links left out. */
  symlinks: number;
  /**
   * Workspaces' `transcripts/` left out unopened: an entry whose folded name is
   * `transcripts` in a folder holding `analyzr-workspace.json` (also spelled
   * otherwise, as a case-insensitive file system takes both names).
   */
  transcripts: number;
}

/**
 * Thrown when the export path does not exist, is neither a file nor a folder,
 * or lies below a workspace's `transcripts/` (then without naming it).
 */
export class ExportPathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExportPathError';
  }
}

/**
 * Lists the export at `target` (a folder, or a single file).
 *
 * @throws {ExportPathError} for a target that is missing, a link or neither a
 *   file nor a folder, or (unnamed) one below a workspace's `transcripts/`
 */
export async function listExport(target: string): Promise<ExportListing> {
  // decided before anything of the target is looked at
  if (inTranscripts(target)) throw new ExportPathError(`the path ${TRANSCRIPTS_REFUSAL}`);
  const absolute = path.resolve(target);
  const info = await lstat(absolute).catch(() => null);
  if (info === null) throw new ExportPathError(`${target} does not exist`);
  if (info.isSymbolicLink()) throw new ExportPathError(`${target} is a symbolic link`);
  if (info.isFile()) {
    return {
      files: [{ path: path.basename(absolute).normalize('NFC'), absolute, size: info.size }],
      hidden: 0,
      symlinks: 0,
      transcripts: 0,
    };
  }
  if (!info.isDirectory()) throw new ExportPathError(`${target} is neither a file nor a folder`);

  const files: ExportFile[] = [];
  let hidden = 0;
  let symlinks = 0;
  let transcripts = 0;
  async function walk(rel: string): Promise<void> {
    const entries = await readdir(path.join(absolute, rel), { withFileTypes: true });
    // a workspace: its transcripts/ is skipped by its name, before any lstat or readdir of it
    const workspace = entries.some((e) => foldedName(e.name) === WORKSPACE_FILE);
    for (const e of entries) {
      const child = rel === '' ? e.name : `${rel}/${e.name}`;
      if (workspace && foldedName(e.name) === TRANSCRIPTS_FOLDER) {
        transcripts++;
      } else if (isHiddenPath(e.name) || e.name === '__MACOSX') {
        hidden++;
      } else if (e.isSymbolicLink()) {
        symlinks++;
      } else if (e.isDirectory()) {
        await walk(child);
      } else if (e.isFile()) {
        const abs = path.join(absolute, child);
        // NFC, so a path reads the same on macOS and Linux (keys, tool paths, the manifest).
        files.push({ path: child.normalize('NFC'), absolute: abs, size: (await lstat(abs)).size });
      }
    }
  }
  await walk('');
  files.sort((a, b) => comparePaths(a.path, b.path));
  return { files, hidden, symlinks, transcripts };
}
