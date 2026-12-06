/**
 * `transcript-prep.mjs scan` (M6 S6 §3.7): the names of `transcripts/roles.yaml` in files the
 * agent wrote, with the masker's own matcher (`names.ts`), so the one script that reads the role
 * file is the one that checks for its names. It reads `*.facts.yaml` below `interviews/facts/`
 * and `*.spec.yaml`, `*.spec.yml`, `*.spec.json` below `specs/` (files or folders; anything
 * else is refused): every string value and key, every YAML comment, and the file's own path
 * below `interviews/facts/` or `specs/`. Prose is matched as the masker matches it; identifiers
 * (a string or word without spaces that joins words with `_`, `.`, `/`, `@`, `:` or a change of
 * case, as `task_erika_prueft`, `ErikaMustermann`, `interview/jana-beispiel`) are split into
 * their letter runs and compared case-insensitively, as `prep` checks file names
 * (`namedCheck`); a derived source id `src-<12 hex>` and a segment `#T<n>` are no words. Clean: a
 * record `interviews/scans/<12 hex>.scan.json` (`analyzr-scan/1`: the files with their sha256,
 * no name) that `facts` and `bundle` require for a file's current bytes (plugin 0.1.7).
 *
 * The scan is a gate, no oracle: per file it reports only **whether** it is clean, by one code
 * (its path, its content, or unreadable), never how many strings hold a name, which field or
 * which word. A count would tell which of the words an agent wrote is on the name list (a guess
 * written once, the next twice, … in one file, one run). One guess per file still learns which
 * file holds a listed name, so what guards the role file is the read lock and the consultant
 * approving every run. Nothing is written on a finding.
 */
import { createHash } from 'node:crypto';
import { lstatSync, type Dirent } from 'node:fs';
import { readdir } from 'node:fs/promises';
import path from 'node:path';

import { Lexer } from 'yaml';

import { isInside, resolvedPath } from '../guards.ts';
import { TRANSCRIPT_PREP_VERSION } from '../version.ts';
import { decodeUtf8, parseStrictYaml } from '../yaml.ts';

import { SCAN_FORMAT } from './format.ts';
import { namedCheck, type TermIndex } from './names.ts';
import { Refusal } from './refusal.ts';
import type { Roles } from './roles.ts';
import { inFolder, INTERVIEWS, lexicalBelow, readOwnFile, writeOwnFile } from './workspace.ts';

export { SCAN_FORMAT };

/** Largest file scanned (bytes), as a spec file. */
export const MAX_SCAN_BYTES = 2 * 1024 * 1024;
/** Most files one scan reads. */
export const MAX_SCAN_FILES = 500;

/** The folders scanned and the files read there. */
const ROOTS: readonly { folder: readonly string[]; file: RegExp }[] = [
  { folder: [INTERVIEWS, 'facts'], file: /\.facts\.yaml$/u },
  { folder: ['specs'], file: /\.spec\.(?:ya?ml|json)$/u },
];

/** A file that is not clean: which file and why, never how many, where or which. */
export interface Finding {
  /** The file, relative to the workspace. */
  file: string;
  /**
   * One code per file: `name-in-file-name`: its path below `interviews/facts/` or `specs/` holds
   * a name or literal of the role file; else `unreadable`: no strict YAML or JSON; else `name`:
   * a string of the file (a value, a key, a comment) holds one.
   */
  code: 'name' | 'name-in-file-name' | 'unreadable';
}

export interface ScanResult {
  files: { path: string; sha256: string }[];
  findings: Finding[];
}

/** Whether a string holds a name of the role file (see the module comment). */
export type NameCheck = (text: string) => boolean;

/** Joiners of an identifier's words (between letters or digits). */
const JOINED = /[\p{L}\p{N}][_./@:][\p{L}\p{N}]|_/u;
/** A change from a lower-case to an upper-case letter (`ErikaMustermann`). */
const CAMEL = /\p{Ll}\p{Lu}/u;

/** The identifiers of `text`: itself when it holds no whitespace, and its joined words. */
function identifiers(text: string): string[] {
  const tokens = text.split(/\s+/u).filter((t) => t !== '');
  if (tokens.length <= 1) return tokens;
  return tokens.filter((t) => JOINED.test(t) || CAMEL.test(t));
}

/**
 * The script's own ids in a text, no words of the agent's: a derived source id `src-<12 hex>`
 * (its hex may spell a short name part, „src-1bea23c4d5e6“) and a segment `#T<n>`.
 */
const OWN_IDS =
  /(?<![\p{L}\p{N}])src-[0-9a-f]{12}(?![\p{L}\p{N}])|#T[1-9]\d{0,4}(?![\p{L}\p{N}])/gu;

/** The check of a role file's `index` (prose) and `roles` (identifiers, `namedCheck`). */
export function nameCheck(index: TermIndex, roles: Roles): NameCheck {
  const named = namedCheck(roles);
  return (text) => {
    // (without invisible characters, as `prep` reads a transcript: „Kowal\u00adski“ is „Kowalski“)
    const s = text
      .normalize('NFC')
      .replace(/\p{Cf}/gu, '')
      .replace(OWN_IDS, ' ');
    if (index.find(s).length > 0) return true;
    return identifiers(s).some(named);
  };
}

/** Whether a string value or key of `value` holds a name. */
export function namesIn(value: unknown, holds: NameCheck): boolean {
  const walk = (v: unknown): boolean => {
    if (typeof v === 'string') return holds(v);
    if (Array.isArray(v)) return v.some(walk);
    if (typeof v === 'object' && v !== null) {
      return Object.entries(v).some(([k, x]) => holds(k) || walk(x));
    }
    return false;
  };
  return walk(value);
}

/** Whether a comment of a YAML text holds a name (the yaml lexer's comment tokens). */
export function commentNamesIn(text: string, holds: NameCheck): boolean {
  for (const token of new Lexer().lex(text)) {
    if (token.startsWith('#') && holds(token.slice(1))) return true;
  }
  return false;
}

/** A file to scan: its folder below the workspace, its name, its path, and its path below the root. */
interface ScanFile {
  folder: string[];
  name: string;
  rel: string;
  /** Below `interviews/facts/` or `specs/`: what the agent named. */
  below: string;
}

/** The files to scan: `targets` (absolute; files or folders) below the scanned roots, sorted. */
async function filesOf(workspace: string, targets: readonly string[]): Promise<ScanFile[]> {
  const out = new Map<string, ScanFile>();
  const add = (segments: readonly string[], root: readonly string[]) => {
    const rel = segments.join('/');
    out.set(rel, {
      folder: segments.slice(0, -1),
      name: segments.at(-1) as string,
      rel,
      below: segments.slice(root.length).join('/'),
    });
    if (out.size > MAX_SCAN_FILES) {
      throw new Refusal('too-large', `more than ${MAX_SCAN_FILES} files to scan at once`);
    }
  };
  const outside = () =>
    new Refusal(
      'scan-outside',
      'scan reads *.facts.yaml below interviews/facts/ and *.spec.yaml, *.spec.yml or *.spec.json below specs/, nothing else',
    );
  const linked = () => new Refusal('link', 'a file or folder to scan is a symbolic link');
  for (const target of targets) {
    const real = resolvedPath(target);
    const root = ROOTS.find((r) => isInside(real, path.join(workspace, ...r.folder)));
    if (root === undefined) throw outside();
    const segments = lexicalBelow(workspace, target);
    if (segments === null || !root.folder.every((s, i) => segments[i] === s)) throw linked();
    const name = segments.at(-1) as string;
    const stat = await inFolder(workspace, segments.slice(0, -1), false, () =>
      lstatSync(name, { throwIfNoEntry: false }),
    );
    if (stat === null || stat === undefined) {
      throw new Refusal('not-found', 'a file or folder to scan does not exist');
    }
    if (stat.isSymbolicLink()) throw linked();
    if (stat.isFile()) {
      if (!root.file.test(name)) throw outside();
      add(segments, root.folder);
      continue;
    }
    if (!stat.isDirectory()) throw outside();
    // (links and hidden entries inside a scanned folder are left out)
    const walk = async (folder: string[]): Promise<void> => {
      const entries: Dirent[] =
        (await inFolder(workspace, folder, false, () => readdir('.', { withFileTypes: true }))) ??
        [];
      for (const e of entries) {
        if (e.name.startsWith('.')) continue;
        if (e.isDirectory()) await walk([...folder, e.name]);
        else if (e.isFile() && root.file.test(e.name)) add([...folder, e.name], root.folder);
      }
    };
    await walk(segments);
  }
  const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return [...out.values()].sort((a, b) => compare(a.rel, b.rel));
}

/**
 * Scans `targets` (absolute paths) in the (opened) workspace with the role file's check (see
 * the module comment).
 */
export async function runScan(
  workspace: string,
  targets: readonly string[],
  holds: NameCheck,
): Promise<ScanResult> {
  const files: ScanResult['files'] = [];
  const findings: Finding[] = [];
  for (const file of await filesOf(workspace, targets)) {
    const read = await readOwnFile(
      workspace,
      file.folder,
      file.name,
      MAX_SCAN_BYTES,
      file.rel,
      false,
    );
    files.push({ path: file.rel, sha256: read.sha256 });
    // one code per file (the path first): whether it is clean, never how many or where
    if (holds(file.below)) {
      findings.push({ file: file.rel, code: 'name-in-file-name' });
      continue;
    }
    const text = decodeUtf8(read.bytes);
    let value: unknown;
    let comments = false;
    if (text !== null && file.name.endsWith('.json')) {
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
      if (value !== undefined) comments = commentNamesIn(text, holds);
    }
    if (value === undefined) {
      findings.push({ file: file.rel, code: 'unreadable' });
      continue;
    }
    if (comments || namesIn(value, holds)) findings.push({ file: file.rel, code: 'name' });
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
  const { name, content } = scanRecord(files);
  // (named by its content: an existing record of that name holds the same bytes)
  await writeOwnFile(
    workspace,
    [INTERVIEWS, 'scans'],
    name,
    content,
    'replace',
    `${INTERVIEWS}/scans/${name}`,
  );
  return path.join(workspace, INTERVIEWS, 'scans', name);
}
