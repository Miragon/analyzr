/**
 * The record of a clean scan, `interviews/scans/<12 hex>.scan.json` (`analyzr-scan/1`; M6 S6
 * §3.7, plugin 0.1.7): what `transcript-prep.mjs scan` writes and what `analyzr-interview.mjs
 * facts` and `analyzr-spec.mjs bundle` require for a file's current bytes. It lists the files
 * with their sha256 and names the role file it was scanned against by `roles`, the HMAC-SHA256
 * of the role file's text under the workspace's key (`transcripts/.analyzr-key`): keyed, so it
 * tells nothing about the names, and only transcript-prep, which reads the role file, can compute
 * it. When the role file changes, every record of another `roles` is stale: `prep` and `scan`
 * delete it (and `scan` every record that lists a file it finds unclean), so a name listed after
 * a scan never passes on that scan's record. A record is named by the first 12 hex digits of its
 * content's sha256 and holds exactly the bytes {@link scanRecordOf} writes: that stops a record
 * written or edited by hand, not a deliberate forgery by whoever may write `interviews/scans/`
 * (the skill offers deny rules for it).
 *
 * Shared by transcript-prep (writing, pruning) and the checks (reading); no I/O, and nothing that
 * opens `transcripts/` (D7).
 */
import { createHash } from 'node:crypto';

import { SCAN_FORMAT } from './transcript/format.ts';
import { TRANSCRIPT_PREP_VERSION } from './version.ts';
import { decodeUtf8 } from './yaml.ts';

/** A file a record lists: its path below the workspace (`/`-separated) and its sha256. */
export interface ScannedFile {
  path: string;
  sha256: string;
}

/** A record as read back: the role file's HMAC and the files. */
export interface ScanRecord {
  roles: string;
  files: ScannedFile[];
}

/** A record's file name: the first 12 hex digits of its content's sha256. */
export const SCAN_RECORD_NAME = /^[0-9a-f]{12}\.scan\.json$/u;

/** The role file's HMAC in a record: 64 hex digits. */
const ROLES_HMAC = /^[0-9a-f]{64}$/u;

const SHA256 = /^[0-9a-f]{64}$/u;

/** The record's bytes and its file name (`<12 hex of its sha256>.scan.json`). */
export function scanRecordOf(
  files: readonly ScannedFile[],
  roles: string,
): { name: string; content: string } {
  const content = `${JSON.stringify(
    {
      format: SCAN_FORMAT,
      prepVersion: TRANSCRIPT_PREP_VERSION,
      roles,
      files: files.map((f) => ({ path: f.path, sha256: f.sha256 })),
    },
    null,
    2,
  )}\n`;
  const hex = createHash('sha256').update(content).digest('hex').slice(0, 12);
  return { name: `${hex}.scan.json`, content };
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * The record a file `name` with `bytes` holds, or `null` when it is none `scan` wrote of the
 * current `TRANSCRIPT_PREP_VERSION`: misnamed, not its exact bytes (spacing, key order, a byte
 * order mark, a field more or less), another format or version, or no role file's HMAC.
 */
export function readScanRecord(name: string, bytes: Uint8Array): ScanRecord | null {
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (`${sha256.slice(0, 12)}.scan.json` !== name) return null;
  const text = decodeUtf8(bytes);
  if (text === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(text) as unknown;
  } catch {
    // (never the parser's message: it quotes the input)
    return null;
  }
  if (
    !isRecord(value) ||
    value['format'] !== SCAN_FORMAT ||
    value['prepVersion'] !== TRANSCRIPT_PREP_VERSION ||
    typeof value['roles'] !== 'string' ||
    !ROLES_HMAC.test(value['roles']) ||
    !Array.isArray(value['files'])
  ) {
    return null;
  }
  const files: ScannedFile[] = [];
  for (const f of value['files'] as unknown[]) {
    if (
      !isRecord(f) ||
      typeof f['path'] !== 'string' ||
      typeof f['sha256'] !== 'string' ||
      !SHA256.test(f['sha256'])
    ) {
      return null;
    }
    files.push({ path: f['path'], sha256: f['sha256'] });
  }
  // (byte for byte what scan writes: no byte order mark, spacing or key order of its own)
  const canonical = scanRecordOf(files, value['roles']).content;
  return createHash('sha256').update(canonical, 'utf8').digest('hex') === sha256
    ? { roles: value['roles'], files }
    : null;
}

/** The key map below the workspace, which `analyzr-spec plan --write` writes. */
const KEYMAP = 'keymap.json';

/**
 * A record's entry for one system of the key map (round 9 of the review of M6 S6 step 4,
 * KEY-UNSCANNED and R8-LIMIT-SYSTEM-NAME): `keymap.json#<system>`, with {@link keymapSystemDigest}
 * as its sha256. The bundle writes the system's slug, its keys and its scope into the manifest,
 * so `scan` reads them with the specs of a folder the system last planned and lists the entry
 * when they are clean; the bundle requires it at the system's current digest.
 */
export const keymapEntryPath = (system: string): string => `${KEYMAP}#${system}`;

/**
 * The system `system` of a key map's bytes as JSON (`null` when there is none or the bytes are no
 * key map), the value `scan` reads and the digest binds.
 */
export function keymapSystemOf(bytes: Uint8Array, system: string): unknown {
  const text = decodeUtf8(bytes);
  if (text === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  const systems = (value as { systems?: unknown } | null)?.systems;
  if (typeof systems !== 'object' || systems === null || Array.isArray(systems)) return null;
  if (!Object.hasOwn(systems, system)) return null;
  return (systems as Record<string, unknown>)[system] ?? null;
}

/** The sha256 of the system's slug and its value in the key map ({@link keymapSystemOf}), or `null`. */
export function keymapSystemDigest(bytes: Uint8Array, system: string): string | null {
  const value = keymapSystemOf(bytes, system);
  return value === null ? null : keymapSystemValueDigest(system, value);
}

/**
 * The sha256 of a system's slug and its value (as read from the key map's JSON, or the parsed key
 * map's system the bundle plans with), over JSON with every object's keys sorted, so the order
 * of the fields never counts.
 */
export function keymapSystemValueDigest(system: string, value: unknown): string {
  return createHash('sha256')
    .update(canonical([system, value]), 'utf8')
    .digest('hex');
}

/** `value` as JSON with every object's keys sorted (no field `undefined`). */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((v) => canonical(v ?? null)).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/**
 * The systems of a key map's bytes whose `lastExport` is one of `marks` (`spec/bundle.ts`
 * `specFolderMark`), sorted by slug, each with its value: the bytes are parsed once, however many
 * folders a scan names.
 */
export function keymapSystemsOf(
  bytes: Uint8Array,
  marks: ReadonlySet<string>,
): { system: string; value: unknown }[] {
  const text = decodeUtf8(bytes);
  if (text === null) return [];
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return [];
  }
  const systems = (value as { systems?: unknown } | null)?.systems;
  if (typeof systems !== 'object' || systems === null || Array.isArray(systems)) return [];
  return Object.entries(systems as Record<string, unknown>)
    .filter(([, v]) => {
      const mark = (v as { lastExport?: unknown } | null)?.lastExport;
      return typeof mark === 'string' && marks.has(mark);
    })
    .map(([system, v]) => ({ system, value: v }))
    .sort((a, b) => (a.system < b.system ? -1 : a.system > b.system ? 1 : 0));
}
