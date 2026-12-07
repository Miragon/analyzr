/**
 * `transcript-prep.mjs scan` (M6 S6 §3.7): the names of `transcripts/roles.yaml` in files the
 * agent wrote, with the masker's own matcher (`names.ts`), so the one script that reads the role
 * file is the one that checks for its names. It reads `*.facts.yaml` below `interviews/facts/`,
 * a guide's `*.notes.yaml` below `interviews/guides/` (round 10 of the review of step 4:
 * `guide` writes them into a guide beside prepared transcripts) and `*.spec.yaml`, `*.spec.yml`,
 * `*.spec.json` below `specs/` (files or folders; anything else is refused; a spec a converter
 * run's record lists as written is the customer's export and left out, round 10, the record read
 * as `analyzr-spec` reads it in any spec folder above the spec and not counted toward
 * {@link MAX_SCAN_FILES}, round 11): every string
 * value and key, every YAML comment, and the file's own path below its folder. Prose is matched
 * as the masker matches it; identifiers (a string or word without spaces that joins words with
 * `_`, `.`, `/`, `@`, `:` or a change of
 * case, as `task_erika_prueft`, `ErikaMustermann`, `interview/jana-beispiel`) are split into
 * their letter runs and compared case-insensitively, as `prep` checks file names
 * (`namedCheck`); a derived source id `src-<12 hex>` and a segment `#T<n>` are no words. Clean: a
 * record `interviews/scans/<12 hex>.scan.json` (`analyzr-scan/1`: the files with their sha256
 * and the role file's HMAC under the workspace's key, no name; `../scan-record.ts`) that `facts`
 * and `bundle` require for a file's current bytes (plugin 0.1.7). A record is tied to the role
 * file it was scanned against: `prep` and `scan` delete every record of another role file
 * ({@link pruneScanRecords}), and `scan` every record that lists a file it finds unclean, so a
 * name listed after a scan never passes on the earlier record.
 *
 * The scan is a gate, no oracle: per file it reports only **whether** it is clean, by one code
 * (its path, its content, or unreadable), never how many strings hold a name, which field or
 * which word. A count would tell which of the words an agent wrote is on the name list (a guess
 * written once, the next twice, … in one file, one run). One guess per file still learns which
 * file holds a listed name, so what guards the role file is the read lock and the consultant
 * approving every run. Nothing is written on a finding.
 */
import { lstatSync, unlinkSync, type Dirent, type Stats } from 'node:fs';
import { readdir } from 'node:fs/promises';
import path from 'node:path';

import { Lexer } from 'yaml';

import { visibles } from '../fold.ts';
import {
  isInsideResolved,
  MAX_WORKSPACE_FILE_BYTES,
  projectNameOf,
  resolvedBelow,
  resolvedPath,
  WORKSPACE_FILE,
} from '../guards.ts';
import { QUESTION_FIELDS, readGuideRecord } from '../interview/guide-record.ts';
import {
  keymapEntryPath,
  keymapSystemsOf,
  keymapSystemValueDigest,
  readScanRecord,
  SCAN_RECORD_NAME,
  scanRecordOf,
  type ScanRecord,
} from '../scan-record.ts';
import { MAX_RECORD_BYTES, RUN_RECORD_FILE, runRecordOf } from '../spec/record.ts';
import { decodeUtf8, parseStrictYaml } from '../yaml.ts';

import { SCAN_FORMAT } from './format.ts';
import { keyed } from './key.ts';
import { namedCheck, SpelledNames, TermIndex } from './names.ts';
import { Refusal } from './refusal.ts';
import type { Roles } from './roles.ts';
import {
  inFolder,
  INTERVIEWS,
  lexicalBelow,
  readHere,
  readOwnFile,
  writeOwnFile,
} from './workspace.ts';

export { SCAN_FORMAT };

/** Largest file scanned (bytes), as a spec file. */
export const MAX_SCAN_BYTES = 2 * 1024 * 1024;
/**
 * Most files one scan reads: the specs a converter run's record lists as written are left out of
 * the count (round 11 of the review of step 4, R10-SCAN-500-CONVERTER), so a run of more specs
 * scans as its spec folder (each is still read once for its sha256).
 */
export const MAX_SCAN_FILES = 500;

/** The folders scanned and the files read there. */
const ROOTS: readonly { folder: readonly string[]; file: RegExp }[] = [
  { folder: [INTERVIEWS, 'facts'], file: /\.facts\.yaml$/u },
  // a guide's notes, which `guide` writes into a guide beside prepared transcripts (round 10)
  { folder: [INTERVIEWS, 'guides'], file: /\.notes\.yaml$/u },
  { folder: ['specs'], file: /\.spec\.(?:ya?ml|json)$/u },
];

/** A file that is not clean: which file and why, never how many, where or which. */
export interface Finding {
  /** The file, relative to the workspace. */
  file: string;
  /**
   * One code per file: `name-in-file-name`: its path below `interviews/facts/`,
   * `interviews/guides/` or `specs/` holds a name or literal of the role file; else
   * `unreadable`: no strict YAML or JSON; else `name`:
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

/**
 * The check of a role file's `index` (prose; its terms matched with `lowerParts`, round 9) and
 * `roles` (identifiers, `namedCheck`). A string of the agent's is read as a reader sees it
 * (`../fold.ts` `visibles`): the invisible characters and what the renderer drops (controls,
 * U+FFFE, U+FFFF, lone surrogates; round 6, CTRL-RENDER) both as nothing, so they split no name
 * unseen (round 4, the sweep of EXC-VS: „Mus\u3164termann“), and as a space, as a browser draws a
 * Hangul filler („ERIKA\u3164MUSTERMANN“, round 6, HF-SPACE); in NFKC with the Latin lookalikes,
 * so fullwidth letters, the long s and small capitals are the letters they show
 * („Ｍｕｓｔｅｒｍａｎｎ“, „Muſtermann“; round 5; „ᴍᴜꜱᴛᴇʀᴍᴀɴɴ“ as its capitals, round 6), and in
 * NFC, as the masker reads the transcripts (a name the role file writes with a compatibility
 * character, „ǅ“, is found as written). The case stays: the matcher folds it itself (`labels.ts`
 * `nameKey`, `ẞ` as `ss`, and its second key `plainKey`, so „Muller“ is „Müller“ and, round 9,
 * „Aangstrom“ is „Ångström“) and matches a name part that is an ordinary German word with a
 * capital only (round 9: every other part also in lower case, „mustermann“). Round 9
 * (NAME-SCAN-MISSES): a name is also read across the separators a writer puts into a word
 * (`names.ts` {@link SpelledNames}: „Muster-\nmann“, „Muster*mann“, „M u s t e r m a n n“), which
 * replaces round 8's list of marks; identifiers are matched by the names' letters in a row across
 * their runs (`namedCheck` `joined`: „jana-bei-spiel“, „2026-10-27-Muster-mann.facts.yaml“).
 */
export function nameCheck(index: TermIndex, roles: Roles): NameCheck {
  const named = namedCheck(roles, { joined: true });
  const prose = new TermIndex(index.terms, { lowerParts: true });
  const spelled = new SpelledNames(index.terms);
  const holds = (reading: string): boolean => {
    const s = reading.replace(OWN_IDS, ' ');
    return prose.find(s).length > 0 || identifiers(s).some(named) || spelled.holds(s);
  };
  return (text) => {
    // („Kowal\u00adski“, „Kowal\u3164ski“ and „Ｋｏｗａｌｓｋｉ“ are „Kowalski“)
    for (const reading of new Set([...visibles(text), ...visibles(text, 'NFC')])) {
      if (holds(reading)) return true;
    }
    return false;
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

/**
 * The files to scan: `targets` (absolute; files or folders) below the scanned roots, sorted.
 * Each distinct folder of the targets is resolved, located below the workspace and entered once,
 * whatever the number of targets in it (round 6, SCAN-TARGETS: each target paid walks of the
 * whole depth, so many targets in a deep folder cost targets × depth²); a target is looked up on
 * its own only to see whether it is a symbolic link, one call. A folder is resolved from the
 * deepest folder above it already resolved, a root or another target's ({@link resolvedBelow}:
 * round 7, R6-SCAN-DISTINCT-FOLDERS, where targets in the distinct folders of one deep chain each
 * paid a resolution of the whole depth, 500 of them at levels 1,401 to 1,900 some 80 s). Left: the
 * walks into each distinct folder (the pinned walk from the workspace, depth lookups each) and
 * targets in folders of distinct deep chains, each resolved on its own; {@link MAX_SCAN_FILES}
 * bounds their number.
 *
 * Round 11 (R10-SCAN-500-CONVERTER, R10-SCAN-NESTED-RECORD): the run records of the spec folders
 * on the way are read first, as `analyzr-spec` reads them (`../spec/record.ts` `runRecordOf`: a
 * record at a spec folder's root lists specs by their path below it), each folder's once: those
 * of the folders above a target (from `specs/` itself down) before the target, the one of a
 * folder the walk enters from its listing before its files; so `recorded` (a spec's path below
 * the workspace → the sha256s recorded for it) holds every record that may list a file when the
 * file is listed, and only the other files count toward {@link MAX_SCAN_FILES} (`counted`).
 */
async function filesOf(
  workspace: string,
  targets: readonly string[],
): Promise<{
  files: ScanFile[];
  recorded: ReadonlyMap<string, ReadonlySet<string>>;
  counted: number;
}> {
  const out = new Map<string, ScanFile>();
  const recorded = new Map<string, Set<string>>();
  /** The spec folders (`/`-joined) whose record was looked for. */
  const looked = new Set<string>();
  let counted = 0;
  const add = (segments: readonly string[], root: readonly string[]) => {
    const rel = segments.join('/');
    if (out.has(rel)) return;
    out.set(rel, {
      folder: segments.slice(0, -1),
      name: segments.at(-1) as string,
      rel,
      below: segments.slice(root.length).join('/'),
    });
    if (!recorded.has(rel) && ++counted > MAX_SCAN_FILES) throw tooManyFiles();
  };
  /** The specs the record `bytes` of the spec folder `folder` lists, into `recorded`. */
  const takeRecord = (folder: readonly string[], bytes: Uint8Array) => {
    // (one the checks cannot read lists nothing: its specs are scanned as the agent's, and the
    // bundle refuses the folder)
    const record = runRecordOf(bytes);
    if (typeof record === 'string') return;
    const prefix = folder.join('/');
    for (const spec of record.specs) {
      const rel = `${prefix}/${spec.file}`;
      const shas = recorded.get(rel) ?? new Set<string>();
      shas.add(spec.sha256);
      recorded.set(rel, shas);
    }
  };
  /** The record of a spec folder above a target, once (a cheap look first; the read pinned). */
  const recordAbove = async (folder: readonly string[]) => {
    const key = folder.join('/');
    if (looked.has(key)) return;
    looked.add(key);
    if (lstatOrUndefined(path.join(workspace, ...folder, RUN_RECORD_FILE))?.isFile() !== true) {
      return;
    }
    try {
      takeRecord(
        folder,
        (
          await readOwnFile(
            workspace,
            folder,
            RUN_RECORD_FILE,
            MAX_RECORD_BYTES,
            `${key}/${RUN_RECORD_FILE}`,
            false,
          )
        ).bytes,
      );
    } catch (err) {
      if (!(err instanceof Refusal)) throw err;
    }
  };
  const outside = () =>
    new Refusal(
      'scan-outside',
      'scan reads *.facts.yaml below interviews/facts/, *.notes.yaml below interviews/guides/ and *.spec.yaml, *.spec.yml or *.spec.json below specs/, nothing else',
    );
  const linked = () => new Refusal('link', 'a file or folder to scan is a symbolic link');
  // (the roots resolved once, not per target: each walk is a lookup per folder of a deep path)
  const roots = ROOTS.map((r) => ({ ...r, real: resolvedPath(path.join(workspace, ...r.folder)) }));
  /** Per folder of the targets: their names, its resolved path and segments below the workspace, the lstats. */
  const folders = new Map<
    string,
    {
      names: string[];
      real?: string;
      below?: string[] | null;
      stats?: Map<string, Stats | undefined>;
    }
  >();
  const absolutes = targets.map((t) => {
    const absolute = path.resolve(t);
    const dir = path.dirname(absolute);
    const base = path.basename(absolute);
    const names = folders.get(dir)?.names;
    if (names === undefined) folders.set(dir, { names: [base] });
    else names.push(base);
    return { absolute, dir, base };
  });
  // (every folder resolved before the first is checked, in path order, each from the deepest
  // folder above it already resolved: a stack of the folders above the current one)
  const above: { dir: string; real: string }[] = roots.map((r) => ({
    dir: path.join(workspace, ...r.folder),
    real: r.real,
  }));
  const under = (dir: string, top: string) =>
    dir === top || dir.startsWith(top.endsWith(path.sep) ? top : `${top}${path.sep}`);
  const stack: { dir: string; real: string }[] = [];
  for (const dir of [...folders.keys()].sort()) {
    while (stack.length > 0 && !under(dir, (stack.at(-1) as { dir: string }).dir)) stack.pop();
    const from = stack.at(-1) ?? above.find((r) => under(dir, r.dir));
    const real = from === undefined ? resolvedPath(dir) : resolvedBelow(from.dir, from.real, dir);
    (folders.get(dir) as { real?: string }).real = real;
    stack.push({ dir, real });
  }
  for (const { absolute, dir, base } of absolutes) {
    const folder = folders.get(dir) as NonNullable<ReturnType<typeof folders.get>>;
    folder.real ??= resolvedPath(dir);
    if (folder.below === undefined) folder.below = lexicalBelow(workspace, dir);
    // resolvedPath(absolute), from its folder's: the same unless the target is a link itself
    const own = base === '' ? undefined : lstatOrUndefined(absolute);
    const real =
      base === '' || own === undefined || own.isSymbolicLink()
        ? resolvedPath(absolute)
        : path.join(folder.real, base);
    const root = roots.find((r) => isInsideResolved(real, r.real));
    if (root === undefined) throw outside();
    // lexicalBelow(workspace, absolute), from its folder's: a target in a root is no workspace
    const below = folder.below;
    const segments = below === null || base === '' ? null : [...below, base];
    if (segments === null || !root.folder.every((s, i) => segments[i] === s)) throw linked();
    // the run records of the spec folders above it, from `specs/` itself (round 11)
    if (root.folder[0] === 'specs') {
      for (let k = root.folder.length; k < segments.length; k++) {
        await recordAbove(segments.slice(0, k));
      }
    }
    const name = segments.at(-1) as string;
    if (folder.stats === undefined) {
      // (every target in this folder, looked up in one walk)
      const { names } = folder;
      const stats = await inFolder(workspace, segments.slice(0, -1), false, () => {
        const m = new Map<string, Stats | undefined>();
        for (const n of names) m.set(n, lstatSync(n, { throwIfNoEntry: false }));
        return m;
      });
      folder.stats = stats ?? new Map();
    }
    const stat = folder.stats.get(name);
    if (stat === undefined) {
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
    const records = root.folder[0] === 'specs';
    const walk = async (folder: string[]): Promise<void> => {
      const key = folder.join('/');
      const listed = await inFolder(workspace, folder, false, async () => {
        const entries: Dirent[] = await readdir('.', { withFileTypes: true });
        // a spec folder's run record, read before its specs are listed (round 11)
        if (!records || looked.has(key)) return { entries, record: null };
        looked.add(key);
        if (!entries.some((e) => e.isFile() && e.name === RUN_RECORD_FILE)) {
          return { entries, record: null };
        }
        try {
          const read = await readHere(
            RUN_RECORD_FILE,
            MAX_RECORD_BYTES,
            `${key}/${RUN_RECORD_FILE}`,
            false,
          );
          return { entries, record: read.bytes };
        } catch (err) {
          if (err instanceof Refusal) return { entries, record: null };
          throw err;
        }
      });
      if (listed?.record != null) takeRecord(folder, listed.record);
      for (const e of listed?.entries ?? []) {
        if (e.name.startsWith('.')) continue;
        if (e.isDirectory()) await walk([...folder, e.name]);
        else if (e.isFile() && root.file.test(e.name)) add([...folder, e.name], root.folder);
      }
    };
    await walk(segments);
  }
  const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return { files: [...out.values()].sort((a, b) => compare(a.rel, b.rel)), recorded, counted };
}

/** The refusal of a scan of more than {@link MAX_SCAN_FILES} files. */
const tooManyFiles = (): Refusal =>
  new Refusal('too-large', `more than ${MAX_SCAN_FILES} files to scan at once`);

/** The lstat of an absolute path, `undefined` when it cannot be looked up. */
function lstatOrUndefined(absolute: string): Stats | undefined {
  try {
    return lstatSync(absolute, { throwIfNoEntry: false });
  } catch {
    return undefined;
  }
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
  // the specs a converter run wrote, as the run records of their spec folders list them (round 10;
  // round 11: every spec folder above them, the files counted without them)
  const { files: list, recorded, counted } = await filesOf(workspace, targets);
  let scanned = counted;
  /** Per guide's record a facts file names: the ids of the questions the facts answer (round 9). */
  const guides = new Map<string, Set<string>>();
  /** The folders below `specs/` of the spec files, and each folder above them (round 9). */
  const marks = new Set<string>();
  // (the files of a folder, in a row in the sorted list, read in one walk: round 6, SCAN-TARGETS)
  for (let start = 0; start < list.length;) {
    const folder = (list[start] as ScanFile).folder;
    const key = folder.join('/');
    let end = start + 1;
    while (end < list.length && (list[end] as ScanFile).folder.join('/') === key) end++;
    const run = list.slice(start, end);
    start = end;
    const done = await inFolder(workspace, folder, false, async () => {
      for (const file of run) {
        const read = await readHere(file.name, MAX_SCAN_BYTES, file.rel, false);
        if (file.folder[0] !== INTERVIEWS) {
          for (let k = 2; k <= file.folder.length; k++)
            marks.add(specFolderMark(file.folder.slice(0, k)));
          // a converter's spec as its run wrote it: the customer's export, which the bundle
          // writes as the run record says (never listed: no check may take it as scanned); one
          // changed since is the agent's and counts (round 11)
          const shas = recorded.get(file.rel);
          if (shas !== undefined) {
            if (shas.has(read.sha256)) continue;
            if (++scanned > MAX_SCAN_FILES) throw tooManyFiles();
          }
        }
        const value = scanFile(file, read, holds, files, findings);
        if (file.folder[0] === INTERVIEWS && file.folder[1] === 'facts')
          answeredGuide(value, guides);
      }
      return true;
    });
    if (done === null) throw new Refusal('not-found', `${run[0]?.rel ?? ''} does not exist`);
  }
  // the project's name, which `facts` writes on the interviewee's sheet (round 8, R7-PROJECT-NAME)
  // and `guide` into a guide with notes (round 10, R9-GUIDE-NOTES-UNCHECKED)
  if (list.some((f) => f.folder[0] === INTERVIEWS)) {
    scanWorkspaceFile(
      await readOwnFile(
        workspace,
        [],
        WORKSPACE_FILE,
        MAX_WORKSPACE_FILE_BYTES,
        WORKSPACE_FILE,
        false,
      ),
      holds,
      files,
      findings,
    );
  }
  // the guide's records whose questions the facts answer: `facts` writes their strings on the
  // sheets (round 9, GUIDE-RECORD-UNCHECKED); and the key map's systems that last planned a
  // scanned spec folder: the bundle writes their slug, keys and scope (round 9, KEY-UNSCANNED)
  for (const [guide, answered] of [...guides].sort(([a], [b]) => (a < b ? -1 : 1))) {
    await scanGuideRecord(workspace, guide, answered, holds, files, findings);
  }
  if (marks.size > 0) await scanKeymap(workspace, marks, holds, files, findings);
  return { files, findings };
}

/** The mark `analyzr-spec plan --write` writes as a system's `lastExport` for a spec folder. */
const specFolderMark = (segments: readonly string[]): string =>
  segments.length > 1 ? segments.join('/') : `./${segments[0] ?? ''}`;

/** A guide's name as a facts file names it (`../interview/facts.ts`). */
const GUIDE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/u;

/** The guide a facts file's value names and the ids it answers, added to `guides`. */
function answeredGuide(value: unknown, guides: Map<string, Set<string>>): void {
  if (typeof value !== 'object' || value === null) return;
  const v = value as { guide?: unknown; answers?: unknown };
  if (typeof v.guide !== 'string' || !GUIDE_NAME.test(v.guide)) return;
  const ids = guides.get(v.guide) ?? new Set<string>();
  guides.set(v.guide, ids);
  if (!Array.isArray(v.answers)) return;
  for (const a of v.answers as unknown[]) {
    const id = (a as { id?: unknown } | null)?.id;
    if (typeof id === 'string') ids.add(id);
  }
}

/** Largest guide's record read (bytes), as `facts` reads it. */
const MAX_GUIDE_RECORD_BYTES = 4 * 1024 * 1024;

/**
 * The scan of a guide's record a facts file names (round 9, GUIDE-RECORD-UNCHECKED): the strings
 * `facts` writes of each question the facts answer (`QUESTION_FIELDS`) and the project's name;
 * the record lists the file with its sha256, and `facts` requires one record listing the facts
 * file and it. No record: nothing (`facts` refuses `guide-not-found`); no record the guide wrote:
 * `unreadable`.
 */
async function scanGuideRecord(
  workspace: string,
  guide: string,
  answered: ReadonlySet<string>,
  holds: NameCheck,
  files: ScanResult['files'],
  findings: Finding[],
): Promise<void> {
  const name = `${guide}.guide.json`;
  const rel = `${INTERVIEWS}/guides/${name}`;
  let read: { bytes: Uint8Array; sha256: string };
  try {
    read = await readOwnFile(
      workspace,
      [INTERVIEWS, 'guides'],
      name,
      MAX_GUIDE_RECORD_BYTES,
      rel,
      false,
    );
  } catch (err) {
    if (err instanceof Refusal && err.code === 'not-found') return;
    throw err;
  }
  files.push({ path: rel, sha256: read.sha256 });
  const text = decodeUtf8(read.bytes);
  const record = text === null ? null : readGuideRecord(text);
  if (record === null) {
    findings.push({ file: rel, code: 'unreadable' });
    return;
  }
  const named =
    holds(record.project.name) ||
    record.questions.some(
      (q) => answered.has(q.id) && QUESTION_FIELDS.some((f) => q[f] !== null && holds(q[f] ?? '')),
    );
  if (named) findings.push({ file: rel, code: 'name' });
}

/**
 * The scan of the key map's systems whose `lastExport` is one of `marks` (round 9, KEY-UNSCANNED,
 * R8-LIMIT-SYSTEM-NAME): each system's slug and every string of its entry (keys, tool paths, the
 * scope); clean, the record lists `keymap.json#<system>` with the system's digest
 * (`../scan-record.ts` `keymapSystemValueDigest`), which the bundle requires. The key map is
 * parsed once. No key map: nothing.
 */
async function scanKeymap(
  workspace: string,
  marks: ReadonlySet<string>,
  holds: NameCheck,
  files: ScanResult['files'],
  findings: Finding[],
): Promise<void> {
  let read: { bytes: Uint8Array; sha256: string };
  try {
    read = await readOwnFile(workspace, [], KEYMAP_NAME, MAX_KEYMAP_BYTES, KEYMAP_NAME, false);
  } catch (err) {
    if (err instanceof Refusal && err.code === 'not-found') return;
    throw err;
  }
  let named = false;
  for (const { system, value } of keymapSystemsOf(read.bytes, marks)) {
    // (a system that is no object is none the bundle plans with: never listed)
    if (typeof value !== 'object' || value === null) continue;
    if (holds(system) || namesIn(value, holds)) named = true;
    else
      files.push({ path: keymapEntryPath(system), sha256: keymapSystemValueDigest(system, value) });
  }
  if (named) findings.push({ file: KEYMAP_NAME, code: 'name' });
}

/** The key map below the workspace, and the most of it read. */
const KEYMAP_NAME = 'keymap.json';
const MAX_KEYMAP_BYTES = 64 * 1024 * 1024;

/**
 * The scan of the workspace file with a facts file (round 8, R7-PROJECT-NAME): `facts` writes the
 * project's name on the interviewee's sheet, and the agent writes that file, so its name is
 * scanned like a text of the facts and the record lists the file with its sha256, which `facts`
 * requires. A finding is `name`, or `unreadable` without a project's name.
 */
function scanWorkspaceFile(
  read: { bytes: Uint8Array; sha256: string },
  holds: NameCheck,
  files: ScanResult['files'],
  findings: Finding[],
): void {
  files.push({ path: WORKSPACE_FILE, sha256: read.sha256 });
  const name = projectNameOf(read.bytes);
  if (name === null) findings.push({ file: WORKSPACE_FILE, code: 'unreadable' });
  else if (holds(name)) findings.push({ file: WORKSPACE_FILE, code: 'name' });
}

/**
 * The scan of one file read (see {@link runScan}): its entry in `files`, a finding in `findings`;
 * its value when it was read.
 */
function scanFile(
  file: ScanFile,
  read: { bytes: Uint8Array; sha256: string },
  holds: NameCheck,
  files: ScanResult['files'],
  findings: Finding[],
): unknown {
  files.push({ path: file.rel, sha256: read.sha256 });
  // one code per file (the path first): whether it is clean, never how many or where
  if (holds(file.below)) {
    findings.push({ file: file.rel, code: 'name-in-file-name' });
    return undefined;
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
    return undefined;
  }
  if (comments || namesIn(value, holds)) findings.push({ file: file.rel, code: 'name' });
  return value;
}

/** The scan records' folder below `interviews/`. */
const SCANS = 'scans';
/** Largest scan record read (bytes), as the checks read it. */
const MAX_SCAN_RECORD_BYTES = 1024 * 1024;

/**
 * The role file's HMAC a scan record names (`roles`): HMAC-SHA256 of its text under the
 * workspace's key, domain-separated from the transcripts' HMACs. Keyed, so the record tells
 * nothing about the names; deterministic, so a record of the same role file keeps.
 */
export const rolesHmac = (key: Uint8Array, rolesText: string): string =>
  keyed(key, `analyzr-roles/1\u0000${rolesText}`);

/** The scan record's bytes and its file name (`<12 hex of its sha256>.scan.json`). */
export function scanRecord(
  files: ScanResult['files'],
  roles: string,
): { name: string; content: string } {
  return scanRecordOf(files, roles);
}

/** Writes the record of a clean scan against the role file of HMAC `roles` into `interviews/scans/`; its path. */
export async function writeScanRecord(
  workspace: string,
  files: ScanResult['files'],
  roles: string,
): Promise<string> {
  const { name, content } = scanRecord(files, roles);
  // (named by its content: an existing record of that name holds the same bytes)
  await writeOwnFile(
    workspace,
    [INTERVIEWS, SCANS],
    name,
    content,
    'replace',
    `${INTERVIEWS}/${SCANS}/${name}`,
  );
  return path.join(workspace, INTERVIEWS, SCANS, name);
}

/**
 * Deletes every record in `interviews/scans/` that `keep` does not keep, and every file of its
 * own named like a record that is none (`../scan-record.ts`: misnamed, edited, of another
 * version): pinned, never through a link. An entry the checks cannot read either (a link, a hard
 * link, a folder, too large, not readable) counts as no record there and stays. Refused
 * `scan-record` when one cannot be deleted. Returns how many were deleted; `0` without the
 * folder.
 */
export async function pruneScanRecords(
  workspace: string,
  keep: (record: ScanRecord) => boolean,
): Promise<number> {
  const removed = await inFolder(workspace, [INTERVIEWS, SCANS], false, async () => {
    let n = 0;
    for (const e of await readdir('.', { withFileTypes: true })) {
      if (!e.isFile() || !SCAN_RECORD_NAME.test(e.name)) continue;
      const what = `${INTERVIEWS}/${SCANS}/${e.name}`;
      let bytes: Uint8Array;
      try {
        bytes = (await readHere(e.name, MAX_SCAN_RECORD_BYTES, what, false)).bytes;
      } catch (err) {
        if (err instanceof Refusal) continue;
        throw err;
      }
      const record = readScanRecord(e.name, bytes);
      if (record !== null && keep(record)) continue;
      try {
        unlinkSync(e.name);
      } catch (err) {
        throw new Refusal(
          'scan-record',
          `${what} could not be removed (${(err as NodeJS.ErrnoException).code ?? 'error'}): it lists a scan that no longer holds; remove it`,
        );
      }
      n++;
    }
    return n;
  });
  return removed ?? 0;
}
