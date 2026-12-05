/**
 * `transcript-prep.mjs scan` (M6 S6 §3.7): the names of `transcripts/roles.yaml` in files the
 * agent wrote, with the masker's own matcher (`names.ts`), so the one script that reads the role
 * file is the one that checks for its names. It reads `*.facts.yaml` below `interviews/facts/`
 * and `*.spec.yaml`, `*.spec.yml`, `*.spec.json` below `specs/` (files or folders; anything
 * else is refused), and every string value and key in them. Clean: a record
 * `interviews/scans/<12 hex>.scan.json` (`analyzr-scan/1`: the files with their sha256, no name)
 * that `facts` and `bundle` require for a file's current bytes (plugin 0.1.7). Findings: the
 * file and the field path only, never the word (so the scan is no oracle for which word is a
 * name), and nothing is written.
 */
import { createHash } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import path from 'node:path';

import { isInside, resolvedPath } from '../guards.ts';
import { TRANSCRIPT_PREP_VERSION } from '../version.ts';
import { decodeUtf8, parseStrictYaml } from '../yaml.ts';

import type { TermIndex } from './names.ts';
import { Refusal } from './refusal.ts';
import { INTERVIEWS, ownFolder, posix, readOwnFile, writeOwnFile } from './workspace.ts';

export const SCAN_FORMAT = 'analyzr-scan/1';

/** Largest file scanned (bytes), as a spec file. */
export const MAX_SCAN_BYTES = 2 * 1024 * 1024;
/** Most files one scan reads. */
export const MAX_SCAN_FILES = 500;

/** The folders scanned and the files read there. */
const ROOTS: readonly { folder: readonly string[]; file: RegExp }[] = [
  { folder: [INTERVIEWS, 'facts'], file: /\.facts\.yaml$/u },
  { folder: ['specs'], file: /\.spec\.(?:ya?ml|json)$/u },
];

/** A name of the role file in a file: where, never which. */
export interface Finding {
  /** The file, relative to the workspace. */
  file: string;
  /** The field (`processes[0].steps[2].text`, a key as `<key 3>`), `''` for the whole file. */
  path: string;
  /** `name` (a name or literal of the role file) or `unreadable` (no strict YAML or JSON). */
  code: 'name' | 'unreadable';
}

export interface ScanResult {
  files: { path: string; sha256: string }[];
  findings: Finding[];
}

/** A key shown in a path as written: a plain field name that holds no name of the role file. */
const PLAIN_KEY = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/u;

/** Every string value and key of `value` with a term of `index`, by field path. */
export function namesIn(value: unknown, index: TermIndex): string[] {
  const out: string[] = [];
  // (without invisible characters, as `prep` reads a transcript: „Kowal\u00adski“ is „Kowalski“)
  const has = (s: string) => index.find(s.normalize('NFC').replace(/\p{Cf}/gu, '')).length > 0;
  const walk = (v: unknown, at: string) => {
    if (typeof v === 'string') {
      if (has(v)) out.push(at);
    } else if (Array.isArray(v)) {
      v.forEach((x, i) => walk(x, `${at}[${i}]`));
    } else if (typeof v === 'object' && v !== null) {
      Object.entries(v).forEach(([k, x], i) => {
        const named = has(k);
        const key = !named && PLAIN_KEY.test(k) ? k : `<key ${i}>`;
        const child = at === '' ? key : `${at}.${key}`;
        if (named) out.push(child);
        walk(x, child);
      });
    }
  };
  walk(value, '');
  return out;
}

/** The files to scan: `targets` (files or folders) below the scanned roots, sorted. */
async function filesOf(workspace: string, targets: readonly string[]): Promise<string[]> {
  const roots: { dir: string; file: RegExp }[] = [];
  for (const r of ROOTS) {
    const dir = await ownFolder(workspace, r.folder, false);
    if (dir !== null) roots.push({ dir: resolvedPath(dir), file: r.file });
  }
  const out = new Set<string>();
  const outside = () =>
    new Refusal(
      'scan-outside',
      'scan reads *.facts.yaml below interviews/facts/ and *.spec.yaml, *.spec.yml or *.spec.json below specs/, nothing else',
    );
  for (const target of targets) {
    const absolute = path.resolve(target);
    const real = resolvedPath(absolute);
    const root = roots.find((r) => isInside(real, r.dir));
    if (root === undefined) throw outside();
    const stat = lstatSync(absolute, { throwIfNoEntry: false });
    if (stat === undefined)
      throw new Refusal('not-found', 'a file or folder to scan does not exist');
    if (stat.isSymbolicLink())
      throw new Refusal('link', 'a file or folder to scan is a symbolic link');
    if (stat.isFile()) {
      if (!root.file.test(absolute)) throw outside();
      out.add(real);
      continue;
    }
    if (!stat.isDirectory()) throw outside();
    const walk = async (dir: string): Promise<void> => {
      for (const e of await readdir(dir, { withFileTypes: true })) {
        if (e.name.startsWith('.')) continue;
        const child = path.join(dir, e.name);
        if (e.isDirectory()) await walk(child);
        else if (e.isFile() && root.file.test(e.name)) out.add(child);
        if (out.size > MAX_SCAN_FILES) {
          throw new Refusal('too-large', `more than ${MAX_SCAN_FILES} files to scan at once`);
        }
      }
    };
    await walk(real);
  }
  const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return [...out].sort(compare);
}

/** Scans `targets` in the (opened) workspace with the role file's `index`. */
export async function runScan(
  workspace: string,
  targets: readonly string[],
  index: TermIndex,
): Promise<ScanResult> {
  const files: ScanResult['files'] = [];
  const findings: Finding[] = [];
  const root = resolvedPath(workspace);
  for (const file of await filesOf(workspace, targets)) {
    const rel = posix(path.relative(root, file));
    const read = await readOwnFile(file, MAX_SCAN_BYTES, rel, false);
    files.push({ path: rel, sha256: read.sha256 });
    const text = decodeUtf8(read.bytes);
    let value: unknown;
    if (text !== null && file.endsWith('.json')) {
      try {
        value = JSON.parse(text);
      } catch {
        value = undefined;
      }
    } else if (text !== null) {
      const parsed = parseStrictYaml(text, {
        maxBytes: MAX_SCAN_BYTES,
        tooLarge: () => ({ path: '', code: 'too-large', message: '' }),
        multipleDocs: '',
        parserMessages: false,
      });
      value = parsed.errors.length === 0 ? parsed.value : undefined;
    }
    if (value === undefined) {
      findings.push({ file: rel, path: '', code: 'unreadable' });
      continue;
    }
    for (const at of namesIn(value, index)) findings.push({ file: rel, path: at, code: 'name' });
  }
  return { files, findings };
}

/** The scan record's bytes and its file name (`<12 hex of its sha256>.scan.json`). */
export function scanRecord(files: ScanResult['files']): { name: string; content: string } {
  const content = `${JSON.stringify({ format: SCAN_FORMAT, prepVersion: TRANSCRIPT_PREP_VERSION, files }, null, 2)}\n`;
  const hex = createHash('sha256').update(content).digest('hex').slice(0, 12);
  return { name: `${hex}.scan.json`, content };
}

/** Writes the record of a clean scan into `interviews/scans/`; its path. */
export async function writeScanRecord(
  workspace: string,
  files: ScanResult['files'],
): Promise<string> {
  const dir = (await ownFolder(workspace, [INTERVIEWS, 'scans'], true)) as string;
  const { name, content } = scanRecord(files);
  const file = path.join(dir, name);
  const exists = lstatSync(file, { throwIfNoEntry: false }) !== undefined;
  // (named by its content: an existing record of that name holds the same bytes)
  await writeOwnFile(file, content, exists ? 'replace' : 'new', `${INTERVIEWS}/scans/${name}`);
  return file;
}
