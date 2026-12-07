/**
 * The sources an interview's checks resolve (M6 S6 step 4, D2; plugin 0.1.7): a citation
 * `src:<sourceId>#T<n>`, the prepared transcripts `prep` wrote below `interviews/<sourceId>/`
 * (`prep.json`, `transcript.json`, format `analyzr-transcript/1`) and the records of clean scans
 * `interviews/scans/<12 hex>.scan.json` that `facts` (`analyzr-interview.mjs`) and `bundle`
 * (`analyzr-spec.mjs`) require for a file's current bytes.
 *
 * Every read goes through the pinned walk (`../pinned.ts`) below `interviews/`, and nothing
 * else is opened: never `transcripts/`, its role file or the workspace's key, so a check cannot
 * test a guess against the name list (the scan's gate stays the only one, `transcript/scan.ts`).
 * No network, environment or clock. A refusal names its code, the workspace-relative path of the
 * script's own folder and a source id (`src-` and hex digits, so it holds no name), never a text
 * of a transcript or a parser's message (Node's `JSON.parse` quotes its input).
 *
 * A scan record is accepted only as `../scan-record.ts` reads it: named by its content's sha256,
 * exactly the bytes `scan` writes, of the current `TRANSCRIPT_PREP_VERSION`, with the role file's
 * HMAC (a record of an earlier role file is deleted by the next `prep` or `scan`). That stops a
 * record written or edited by hand, not a deliberate forgery by whoever may write
 * `interviews/scans/` (the skill offers deny rules for it).
 */
import { createHash } from 'node:crypto';
import type { Dirent } from 'node:fs';
import { readdir } from 'node:fs/promises';

import { inPinnedFolder, readPinned, type ReadFile } from '../pinned.ts';
import { readScanRecord, SCAN_RECORD_NAME } from '../scan-record.ts';
import { isOwnSourceId, PREP_FORMAT, SEGMENT_ID, TRANSCRIPT_FORMAT } from '../transcript/format.ts';
import { Refusal } from '../transcript/refusal.ts';
import { decodeUtf8 } from '../yaml.ts';

/** The workspace's folder of interviews (questions, guides, facts, prepared transcripts, scans). */
export const INTERVIEWS = 'interviews';
/** The scan records' folder below {@link INTERVIEWS}. */
export const SCANS = 'scans';

/** Largest `prep.json` read (bytes): counts only. */
export const MAX_PREP_BYTES = 1024 * 1024;
/** Largest `transcript.json` read (bytes), as `prep` reads it back. */
export const MAX_TRANSCRIPT_BYTES = 64 * 1024 * 1024;
/** Largest scan record read (bytes): at most 500 files with their paths and sha256. */
export const MAX_SCAN_RECORD_BYTES = 1024 * 1024;
/** Most scan records and prepared transcripts one check reads. */
export const MAX_SCAN_RECORDS = 10_000;
export const MAX_SOURCES = 1000;

/** A citation `src:<sourceId>#T<n>`. */
export interface Citation {
  sourceId: string;
  segment: string;
}

const CITATION = /^src:([^#\s]{1,64})#([^#\s]{1,8})$/u;

/**
 * The citation `text` names, or `null`: `src:` and a source id `prep` writes (`src-` and hex
 * digits, at most 40 characters, `transcript/format.ts`), `#` and a segment id `T<n>`.
 */
export function parseCitation(text: unknown): Citation | null {
  if (typeof text !== 'string') return null;
  const m = CITATION.exec(text);
  const [sourceId = '', segment = ''] = m === null ? [] : [m[1], m[2]];
  if (!isOwnSourceId(sourceId) || !SEGMENT_ID.test(segment)) return null;
  return { sourceId, segment };
}

/** `src:<sourceId>#T<n>`. */
export const citationText = (c: Citation): string => `src:${c.sourceId}#${c.segment}`;

/** A segment of a prepared transcript as the checks need it. */
export interface PreparedSegment {
  id: string;
  /** Left out by the role file's `omit:` (its text is `[ausgelassen]`). */
  omitted: boolean;
  /** The masked text (never printed). */
  text: string;
}

/** A prepared transcript `interviews/<sourceId>/`. */
export interface PreparedSource {
  sourceId: string;
  /** Its segments by id, in order `T1…Tn`. */
  segments: ReadonlyMap<string, PreparedSegment>;
  /** The mask tokens it holds (`[Person]`, `[Lagerleitung]`, …). */
  tokens: readonly string[];
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** JSON of `bytes`, or `undefined` (never the parser's message, which quotes the input). */
function jsonOf(bytes: Uint8Array): unknown {
  const text = decodeUtf8(bytes);
  if (text === null) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

const folderOf = (sourceId: string): string => `${INTERVIEWS}/${sourceId}/`;

/** The refusal of a source id that names no prepared transcript. */
export const unknownSource = (sourceId: string): Refusal =>
  new Refusal(
    'unknown-source',
    `${folderOf(sourceId)} holds no prepared transcript: prepare the transcript with transcript-prep.mjs prep first`,
    { sourceId },
  );

const invalidSource = (sourceId: string): Refusal =>
  new Refusal(
    'source-invalid',
    `${folderOf(sourceId)} holds no prepared transcript transcript-prep.mjs wrote (prep.json and transcript.json): prepare it again`,
    { sourceId },
  );

/** The two files of a prepared transcript, read in its pinned folder; `null` for none of them. */
async function readFiles(
  sourceId: string,
): Promise<{ prep: ReadFile | null; transcript: ReadFile | null }> {
  const one = async (name: string, max: number): Promise<ReadFile | null> => {
    try {
      return await readPinned(name, max, `${folderOf(sourceId)}${name}`);
    } catch (err) {
      if (err instanceof Refusal && err.code === 'not-found') return null;
      throw err;
    }
  };
  return {
    prep: await one('prep.json', MAX_PREP_BYTES),
    transcript: await one('transcript.json', MAX_TRANSCRIPT_BYTES),
  };
}

/** The prepared transcript of `files`, checked; refused `source-invalid` when it is none. */
function preparedOf(sourceId: string, prep: ReadFile, transcript: ReadFile): PreparedSource {
  const counts = jsonOf(prep.bytes);
  const value = jsonOf(transcript.bytes);
  if (
    !isRecord(counts) ||
    !isRecord(value) ||
    counts['format'] !== PREP_FORMAT ||
    counts['sourceId'] !== sourceId ||
    value['format'] !== TRANSCRIPT_FORMAT ||
    value['sourceId'] !== sourceId ||
    !Array.isArray(value['segments']) ||
    !Array.isArray(value['tokens']) ||
    counts['segments'] !== value['segments'].length
  ) {
    throw invalidSource(sourceId);
  }
  const segments = new Map<string, PreparedSegment>();
  for (const [i, s] of (value['segments'] as unknown[]).entries()) {
    // ids T1…Tn in order, as prep writes them
    if (
      !isRecord(s) ||
      s['id'] !== `T${i + 1}` ||
      typeof s['text'] !== 'string' ||
      (s['omitted'] !== undefined && s['omitted'] !== true)
    ) {
      throw invalidSource(sourceId);
    }
    segments.set(s['id'], { id: s['id'], omitted: s['omitted'] === true, text: s['text'] });
  }
  const tokens = value['tokens'] as unknown[];
  if (!tokens.every((t): t is string => typeof t === 'string')) throw invalidSource(sourceId);
  return { sourceId, segments, tokens };
}

/**
 * The prepared transcript `interviews/<sourceId>/` (pinned): refused `unknown-source` without
 * one, `source-invalid` when its files are not what `prep` writes, `link` when a folder on the
 * way is a link or no folder.
 */
export async function readPrepared(workspace: string, sourceId: string): Promise<PreparedSource> {
  if (!isOwnSourceId(sourceId)) throw unknownSource(sourceId);
  const files = await inPinnedFolder(workspace, [INTERVIEWS, sourceId], false, () =>
    readFiles(sourceId),
  );
  if (files === null || (files.prep === null && files.transcript === null)) {
    throw unknownSource(sourceId);
  }
  if (files.prep === null || files.transcript === null) throw invalidSource(sourceId);
  return preparedOf(sourceId, files.prep, files.transcript);
}

/** The names of a folder's entries, sorted (code points), or `null` without the folder. */
async function entriesOf(workspace: string, folder: readonly string[]): Promise<Dirent[] | null> {
  const entries = await inPinnedFolder(workspace, folder, false, () =>
    readdir('.', { withFileTypes: true }),
  );
  return entries === null
    ? null
    : entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/**
 * The names below `interviews/` that may be prepared transcripts: source ids `prep` writes, of
 * any kind of entry, in the order of their ids; `[]` without `interviews/`, refused `link` when
 * it is a link or no folder, `too-large` over {@link MAX_SOURCES}.
 */
export async function preparedSourceIds(workspace: string): Promise<string[]> {
  const entries = (await entriesOf(workspace, [INTERVIEWS])) ?? [];
  const ids = entries.map((e) => e.name).filter(isOwnSourceId);
  if (ids.length > MAX_SOURCES) {
    throw new Refusal(
      'too-large',
      `more than ${MAX_SOURCES} prepared transcripts below interviews/`,
    );
  }
  return ids;
}

/**
 * Calls `visit` with every prepared transcript below `interviews/` (a folder named by a source
 * id `prep` writes that holds `prep.json` or `transcript.json`), one at a time: those `first`
 * names (the sources a file cites, so the excerpt check finds a run in them first), then the
 * others, each in the order of their ids; refused as {@link readPrepared} refuses one (a link
 * named like a source is a refusal too, never skipped), `too-large` over {@link MAX_SOURCES}.
 */
export async function eachPreparedSource(
  workspace: string,
  visit: (source: PreparedSource) => void,
  first: ReadonlySet<string> = new Set(),
): Promise<number> {
  const all = await preparedSourceIds(workspace);
  const ids = [...all.filter((id) => first.has(id)), ...all.filter((id) => !first.has(id))];
  let n = 0;
  for (const id of ids) {
    let source: PreparedSource;
    try {
      source = await readPrepared(workspace, id);
    } catch (err) {
      // an empty folder named like a source holds no transcript yet
      if (err instanceof Refusal && err.code === 'unknown-source') continue;
      throw err;
    }
    visit(source);
    n++;
  }
  return n;
}

/** The key of a file a record lists, in {@link scannedFiles}' set. */
export const scannedKey = (file: string, sha256: string): string => `${file}\u0000${sha256}`;

/**
 * Every file the records of clean scans in `interviews/scans/` list, with its sha256, as
 * {@link scannedKey}s: the records are read once, in one pinned walk (`../scan-record.ts`).
 * Records that are links, unreadable, misnamed or not exactly what `scan` writes count as none;
 * refused `link` when `interviews/scans/` is a link or no folder, `too-large` over
 * {@link MAX_SCAN_RECORDS} records.
 */
export async function scannedFiles(workspace: string): Promise<Set<string>> {
  const out = new Set<string>();
  await eachScanRecord(workspace, (files) => {
    for (const f of files) out.add(scannedKey(f.path, f.sha256));
  });
  return out;
}

/**
 * Whether one record of a clean scan in `interviews/scans/` names every file of `files` with its
 * sha256 (round 9 of the review of step 4: a facts file and the guide's record whose answered
 * questions that scan read with it).
 */
export async function scannedTogether(
  workspace: string,
  files: readonly { path: string; sha256: string }[],
): Promise<boolean> {
  let found = false;
  await eachScanRecord(workspace, (listed) => {
    if (found) return;
    const keys = new Set(listed.map((f) => scannedKey(f.path, f.sha256)));
    found = files.every((f) => keys.has(scannedKey(f.path, f.sha256)));
  });
  return found;
}

/** Calls `each` with the files of every readable record in `interviews/scans/`. */
async function eachScanRecord(
  workspace: string,
  each: (files: readonly { path: string; sha256: string }[]) => void,
): Promise<void> {
  await inPinnedFolder(workspace, [INTERVIEWS, SCANS], false, async () => {
    const names = (await readdir('.', { withFileTypes: true }))
      .filter((e) => e.isFile() && SCAN_RECORD_NAME.test(e.name))
      .map((e) => e.name)
      .sort();
    if (names.length > MAX_SCAN_RECORDS) {
      throw new Refusal('too-large', `more than ${MAX_SCAN_RECORDS} records in interviews/scans/`);
    }
    for (const name of names) {
      let read: ReadFile;
      try {
        read = await readPinned(name, MAX_SCAN_RECORD_BYTES, `${INTERVIEWS}/${SCANS}/${name}`);
      } catch (err) {
        if (err instanceof Refusal) continue;
        throw err;
      }
      each(readScanRecord(name, read.bytes)?.files ?? []);
    }
  });
}

/**
 * Whether a record of a clean scan in `interviews/scans/` names `file` (relative to the
 * workspace, `/`-separated, as `scan` names it) with `sha256`, the sha256 of its current bytes
 * ({@link scannedFiles}).
 */
export async function scannedFor(
  workspace: string,
  file: string,
  sha256: string,
): Promise<boolean> {
  return (await scannedFiles(workspace)).has(scannedKey(file, sha256));
}

/** The sha256 (hex) of `text` as UTF-8, as a script writes it. */
export const sha256Of = (text: string): string =>
  createHash('sha256').update(text, 'utf8').digest('hex');
