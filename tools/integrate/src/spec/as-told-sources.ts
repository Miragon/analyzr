/**
 * What the as-told checks read in a workspace (M6 S6 step 4, D2 steps 2–3, D7): below
 * `interviews/` only, the prepared transcripts transcript-prep wrote (`interviews/<id>/
 * transcript.json` and `prep.json`) and the records of clean scans
 * (`interviews/scans/<12 hex>.scan.json`); never anything outside `interviews/`, never the role
 * file or the key, so a check can test no guess against the name list.
 *
 * Every folder is entered by a pinned walk, as transcript-prep's (`src/transcript/workspace.ts`,
 * without its folder of raw transcripts): each folder on the way is lstat'ed (a folder, no
 * symbolic link), entered with `chdir` and checked to be the folder lstat'ed (device and inode),
 * and its files are opened by name there without following a link; a file must be regular and of
 * its own (no hard link), and is read to a limit. A folder or file that is a link, a corrupt or
 * foreign file: no prepared transcript, no record. Nothing read is ever put into a message (a
 * parser's message may quote the file). No network, no environment, no clock.
 */
import { createHash } from 'node:crypto';
import { constants, lstatSync, statSync } from 'node:fs';
import { open, readdir } from 'node:fs/promises';
import path from 'node:path';

import { TRANSCRIPT_PREP_VERSION } from '../version.ts';

import type { InterviewSources, NotPrepared, PreparedSource } from './as-told.ts';

/**
 * The constants of transcript-prep the checks share (`src/transcript/{workspace,prep,scan,roles}.ts`;
 * a test keeps them equal), kept apart so analyzr-spec bundles neither the masker nor the walk of
 * the raw transcripts.
 */
export const INTERVIEWS = 'interviews';
export const SCANS = 'scans';
export const TRANSCRIPT_FORMAT = 'analyzr-transcript/1';
export const PREP_FORMAT = 'analyzr-transcript-prep/1';
export const SCAN_FORMAT = 'analyzr-scan/1';
/** A source id transcript-prep writes: `src-` and groups of lower-case hex digits. */
export const OWN_SOURCE_ID = /^src-[0-9a-f]+(?:-[0-9a-f]+)*$/u;
export const OWN_SOURCE_ID_CHARS = 40;
export const SEGMENT_ID = /^T[1-9]\d{0,4}$/u;

/** A scan record's name: the first 12 hex digits of its content's sha256. */
const RECORD_NAME = /^([0-9a-f]{12})\.scan\.json$/u;
const SHA256 = /^[0-9a-f]{64}$/u;

/** The largest files read (bytes). */
export const MAX_TRANSCRIPT_JSON_BYTES = 32 * 1024 * 1024;
export const MAX_PREP_JSON_BYTES = 1024 * 1024;
export const MAX_RECORD_BYTES = 4 * 1024 * 1024;

/** Whether `id` is a source id transcript-prep writes (and so names a folder below `interviews/`). */
export function isOwnSourceId(id: string): boolean {
  return id.length <= OWN_SOURCE_ID_CHARS && OWN_SOURCE_ID.test(id);
}

/** Why a folder or file could not be used: missing, a link (or no folder, no regular file), or unreadable. */
type Unusable = 'missing' | 'link' | 'unreadable';

/**
 * Runs `fn` in `<workspace>/<segments>`, entered by the pinned walk (see the module comment),
 * and restores the working directory afterwards.
 */
async function within<T>(
  workspace: string,
  segments: readonly string[],
  fn: () => Promise<T>,
): Promise<T | Unusable> {
  let home: string;
  try {
    home = process.cwd();
  } catch {
    home = path.parse(workspace).root;
  }
  try {
    process.chdir(workspace);
    for (const s of segments) {
      const stat = lstatSync(s, { throwIfNoEntry: false });
      if (stat === undefined) return 'missing';
      if (!stat.isDirectory()) return 'link';
      try {
        process.chdir(s);
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        return code === 'ENOENT' || code === 'ENOTDIR' || code === 'ELOOP' ? 'link' : 'unreadable';
      }
      const here = statSync('.');
      if (here.dev !== stat.dev || here.ino !== stat.ino) return 'link';
    }
    return await fn();
  } catch {
    return 'unreadable';
  } finally {
    process.chdir(home);
  }
}

/**
 * The bytes of `name` in the current (pinned) folder: a regular file of its own, never through a
 * link, at most `max` bytes (a pipe or device is refused before anything is read).
 */
async function readHere(name: string, max: number): Promise<Uint8Array | Unusable> {
  let handle;
  try {
    handle = await open(name, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return 'missing';
    return code === 'ELOOP' || code === 'EMLINK' ? 'link' : 'unreadable';
  }
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.nlink > 1) return 'link';
    if (info.size > max) return 'unreadable';
    const chunks: Uint8Array[] = [];
    let length = 0;
    for (;;) {
      const chunk = new Uint8Array(64 * 1024);
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, null);
      if (bytesRead === 0) break;
      chunks.push(chunk.subarray(0, bytesRead));
      length += bytesRead;
      if (length > max) return 'unreadable';
    }
    return Buffer.concat(chunks, length);
  } finally {
    await handle.close();
  }
}

/** JSON of UTF-8 bytes, `undefined` when it is none (the parser's message is never kept). */
function jsonOf(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown;
  } catch {
    return undefined;
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** The prepared transcript of `transcript.json`'s value, or `null` when it is not one of `id`. */
function preparedOf(value: unknown, id: string): PreparedSource | null {
  if (!isRecord(value)) return null;
  if (value['format'] !== TRANSCRIPT_FORMAT || value['sourceId'] !== id) return null;
  const tokens = value['tokens'];
  const segments = value['segments'];
  if (!Array.isArray(tokens) || !tokens.every((t) => typeof t === 'string')) return null;
  if (!Array.isArray(segments)) return null;
  const out: PreparedSource['segments'][number][] = [];
  for (const s of segments as unknown[]) {
    if (!isRecord(s)) return null;
    const { id: segment, text, omitted } = s;
    if (typeof segment !== 'string' || !SEGMENT_ID.test(segment) || typeof text !== 'string') {
      return null;
    }
    if (omitted !== undefined && omitted !== true) return null;
    out.push({ id: segment, text, omitted: omitted === true });
  }
  return { sourceId: id, tokens, segments: out };
}

/** `interviews/<id>/` as transcript-prep prepared it, or why it is none. */
async function prepared(workspace: string, id: string): Promise<PreparedSource | NotPrepared> {
  if (!isOwnSourceId(id)) return 'missing';
  return within(workspace, [INTERVIEWS, id], async () => {
    const transcript = await readHere('transcript.json', MAX_TRANSCRIPT_JSON_BYTES);
    if (!(transcript instanceof Uint8Array)) return transcript;
    const prep = await readHere('prep.json', MAX_PREP_JSON_BYTES);
    if (!(prep instanceof Uint8Array)) return prep === 'missing' ? 'unreadable' : prep;
    const source = preparedOf(jsonOf(transcript), id);
    const counts = jsonOf(prep);
    if (
      source === null ||
      !isRecord(counts) ||
      counts['format'] !== PREP_FORMAT ||
      counts['sourceId'] !== id ||
      counts['segments'] !== source.segments.length
    ) {
      return 'unreadable';
    }
    return source;
  });
}

/**
 * The names below `interviews/` that may be prepared transcripts (source ids transcript-prep
 * writes, of any kind of entry, sorted), `[]` without `interviews/`, `'unreadable'` when it is a
 * link, no folder or cannot be listed.
 */
async function preparedIds(workspace: string): Promise<string[] | 'unreadable'> {
  const names = await within(workspace, [INTERVIEWS], () => readdir('.'));
  if (names === 'missing') return [];
  if (typeof names === 'string') return 'unreadable';
  return names.filter(isOwnSourceId).sort();
}

/** The `path` and `sha256` pairs of a record's content, or `null` when it is no clean scan's record. */
function recordFiles(bytes: Uint8Array, hex: string): string[] | null {
  if (createHash('sha256').update(bytes).digest('hex').slice(0, 12) !== hex) return null;
  const value = jsonOf(bytes);
  if (!isRecord(value) || Object.keys(value).join() !== 'format,prepVersion,files') return null;
  const { format, prepVersion, files } = value;
  if (format !== SCAN_FORMAT || prepVersion !== TRANSCRIPT_PREP_VERSION || !Array.isArray(files)) {
    return null;
  }
  const out: string[] = [];
  for (const f of files as unknown[]) {
    if (!isRecord(f) || Object.keys(f).join() !== 'path,sha256') return null;
    if (typeof f['path'] !== 'string' || typeof f['sha256'] !== 'string') return null;
    if (!SHA256.test(f['sha256'])) return null;
    out.push(`${f['path'].normalize('NFC')}\0${f['sha256']}`);
  }
  // as the scan writes it, byte for byte
  const canonical = `${JSON.stringify({ format, prepVersion, files }, null, 2)}\n`;
  return new TextDecoder().decode(bytes) === canonical ? out : null;
}

/**
 * Whether a record of a clean scan lists each of `files` (path below the workspace,
 * `/`-separated) with its sha256: a regular file of its own in `interviews/scans/`, named by its
 * content, written by this transcript-prep version, as the scan writes it.
 */
async function scanned(
  workspace: string,
  files: readonly { file: string; sha256: string }[],
): Promise<boolean[]> {
  const wanted = files.map((f) => `${f.file.normalize('NFC')}\0${f.sha256}`);
  const found = new Set<string>();
  await within(workspace, [INTERVIEWS, SCANS], async () => {
    const names = (await readdir('.')).sort();
    for (const name of names) {
      if (wanted.every((w) => found.has(w))) break;
      const hex = RECORD_NAME.exec(name)?.[1];
      if (hex === undefined) continue;
      const bytes = await readHere(name, MAX_RECORD_BYTES);
      if (!(bytes instanceof Uint8Array)) continue;
      for (const entry of recordFiles(bytes, hex) ?? []) found.add(entry);
    }
  });
  return wanted.map((w) => found.has(w));
}

/** The readers of a workspace's `interviews/` (the pinned walk above). */
export const LOCAL_SOURCES: InterviewSources = { prepared, preparedIds, scanned };
