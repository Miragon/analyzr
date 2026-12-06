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
