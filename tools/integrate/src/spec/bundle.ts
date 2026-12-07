/**
 * Spec folders and the bundles made from them (M6 S3c §3.5, §3.6): every
 * `*.spec.yaml`, `*.spec.yml` or `*.spec.json` below a folder is read and
 * validated; its tool path and tool id plan its key as a BPMN export's file
 * would (`planKeys`), and each model is rendered at its pinned key's path
 * with the manifest `analyzr-import.json` next to it, so `analyzr import`
 * and „Hochladen“ take the keys the consultant confirmed.
 *
 * The derivation follows how a spec was produced (S3c §3.6, R5). A spec a
 * converter run wrote is listed, with its sha256, in the folder's run record
 * `analyzr-specs.json` (`record.ts`): it is read as converter output and
 * takes the run's derivation, `{kind: converted | reconstructed, converter:
 * adhoc:<12 hex>, llmModel}`, but only while the record checks out (the
 * write-once copy of the converter in the workspace's `converters/` holds
 * the recorded bytes) and the spec is unchanged since the run. Any other
 * spec is one the agent wrote: it declares `reconstructed` (with the model
 * it runs as) and becomes `{kind: reconstructed, converter: null,
 * llmModel}`. A folder of `as-told` drafts (from interviews, M6 S6 step 4)
 * becomes `{kind: as-told, converter: null, llmModel, from}` only as a whole,
 * planned in the system `interview` at keys `interview/<process>`, from
 * prepared and scanned sources and without contact data, mask tokens or
 * excerpts (`as-told.ts`); `plan` refuses what `--write` would fix for good.
 * The system `interview` and its keys take nothing else, and every other spec
 * the agent wrote is checked for the prepared transcripts' mask tokens and
 * excerpts when the workspace holds any.
 */
import { createHash } from 'node:crypto';
import { constants, statSync } from 'node:fs';
import { mkdir, open, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import {
  coverageOf,
  formatJson,
  INVENTORY_FILE,
  MANIFEST_FILE,
  MANIFEST_FORMAT,
  normalizeExportedAt,
  type Coverage,
  type ImportManifest,
  type Inventory,
  type ManifestFile,
} from '../bundle.ts';
import { listExport } from '../files.ts';
import { WORKSPACE_FILE, WORKSPACE_FORMAT, workspaceProject, workspacesAbove } from '../guards.ts';
import {
  planKeys,
  type ExportModel,
  type Keymap,
  type KeyPlan,
  type PlanOptions,
} from '../keymap.ts';

import { keymapSystemValueDigest } from '../scan-record.ts';

import {
  converterCopyProblem,
  MAX_CONVERTER_BYTES,
  MAX_RECORD_BYTES,
  readRunRecord,
  RUN_RECORD_FILE,
  sumLosses,
  type RecordedSpec,
  type RunRecord,
} from './record.ts';
import {
  asToldBundleProblems,
  asToldMessage,
  closedSpec,
  asToldPlanProblems,
  isInterviewFolder,
  transcriptLeakProblems,
  type AsToldProblem,
} from './as-told.ts';
import { renderSpec, RenderError, type RenderSummary, type SpecLoss } from './render.ts';
import { cleanLine } from './text.ts';
import type { BundledKind, Spec, SpecOrigin } from './types.ts';
import { MAX_NOTE_LENGTH, validateSpec } from './validate.ts';
import { ANALYZR_SPEC_VERSION, SPEC_IMPORTER } from '../version.ts';
import { MAX_SPEC_BYTES, parseSpecBytes, tooLargeProblem, type SpecProblem } from './yaml.ts';

/** The names of spec files in a folder. */
export const SPEC_FILE = /\.spec\.(?:ya?ml|json)$/i;

export { RUN_RECORD_FILE };

/** One spec file as read. */
export interface SpecFile {
  /** Path below the spec folder (the file name for a single file). */
  file: string;
  absolute: string;
  /** The valid spec, or `null`. */
  spec: Spec | null;
  errors: SpecProblem[];
  warnings: SpecProblem[];
  /** sha256 of the file's bytes (`null` when it could not be read). */
  sha256: string | null;
  /** The run record's entry of a spec a converter wrote, else `null` (a spec the agent wrote). */
  recorded: RecordedSpec | null;
}

export interface ScannedSpecs {
  specs: SpecFile[];
  /** Files below the folder that are no spec files. */
  skipped: string[];
  hidden: number;
  symlinks: number;
  /** The folder holds a converter's run record (`analyzr-specs.json`). */
  runRecord: boolean;
  /** The record, when it could be read. */
  record: RunRecord | null;
  /** Why the record could not be read, or `null`. */
  recordProblem: string | null;
}

/**
 * A spec file's bytes, never more than {@link MAX_SPEC_BYTES} + 1 of them: a
 * regular file only (a symbolic link, a pipe or a device is refused before
 * anything is read, and opening a pipe does not wait for a writer).
 */
async function readBounded(
  absolute: string,
  file: string,
  max = MAX_SPEC_BYTES,
): Promise<Uint8Array | SpecProblem> {
  let handle;
  try {
    handle = await open(absolute, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ELOOP' || code === 'EMLINK') {
      return {
        path: '',
        code: 'not-a-file',
        message: 'a symbolic link: name the spec file itself',
      };
    }
    if (code === 'ENOENT') throw new Error(`${file} does not exist`, { cause: err });
    throw err;
  }
  try {
    const info = await handle.stat();
    if (!info.isFile()) {
      return { path: '', code: 'not-a-file', message: 'not a regular file: a spec is a file' };
    }
    if (info.size > max) return tooLargeProblem(info.size);
    // to its end, even if it grew since: at most one byte more than the file may have
    const chunks: Uint8Array[] = [];
    let length = 0;
    for (;;) {
      const chunk = new Uint8Array(Math.min(64 * 1024, max + 1 - length));
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, null);
      if (bytesRead === 0) break;
      chunks.push(chunk.subarray(0, bytesRead));
      length += bytesRead;
      if (length > max) break;
    }
    return Buffer.concat(chunks, length);
  } finally {
    await handle.close();
  }
}

/**
 * Reads one spec file and validates it, as converter output when `recorded`
 * (its run record's entry) is given: then a file whose bytes differ from the
 * recorded ones is refused, since its derivation is the run's only while it
 * is what the converter wrote.
 */
export async function readSpecFile(
  absolute: string,
  file: string,
  origin: SpecOrigin,
  recorded: { entry: RecordedSpec; converter: string } | null = null,
): Promise<SpecFile> {
  const bytes = await readBounded(absolute, file);
  const base = { file, absolute, spec: null, warnings: [], recorded: recorded?.entry ?? null };
  if (!(bytes instanceof Uint8Array)) return { ...base, errors: [bytes], sha256: null };
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (recorded !== null && recorded.entry.sha256 !== sha256) {
    return {
      ...base,
      sha256,
      errors: [
        {
          path: '',
          code: 'changed-after-run',
          message: `changed after converter ${recorded.converter} wrote it: never edit a converter's spec; fix the converter and run it again into a new folder`,
        },
      ],
    };
  }
  const parsed = parseSpecBytes(bytes);
  if (parsed.errors.length > 0) return { ...base, sha256, errors: parsed.errors };
  const result = validateSpec(parsed.value, { origin });
  return { ...base, sha256, spec: result.spec, errors: result.errors, warnings: result.warnings };
}

/** The run record of a spec folder, or why it cannot be read. */
async function readRecord(absolute: string): Promise<RunRecord | string> {
  const bytes = await readBounded(absolute, RUN_RECORD_FILE, MAX_RECORD_BYTES);
  if (!(bytes instanceof Uint8Array)) {
    return bytes.code === 'too-large'
      ? `${RUN_RECORD_FILE}: larger than ${MAX_RECORD_BYTES} bytes, which analyzr-convert never writes`
      : `${RUN_RECORD_FILE}: ${bytes.message}`;
  }
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return `${RUN_RECORD_FILE}: not valid JSON in UTF-8`;
  }
  const record = readRunRecord(value);
  return typeof record === 'string' ? `${RUN_RECORD_FILE}: ${record}` : record;
}

/**
 * The spec files of a folder (or one spec file), sorted by path: those the
 * folder's run record lists are validated as converter output, the others
 * as written by the agent; two specs naming one tool path or one tool id
 * are errors of the later one (one spec per model). A folder whose record
 * cannot be read has one problem, `recordProblem`: its specs are listed
 * unchecked (no spec, no error), since which of them a converter wrote is
 * unknown.
 */
export async function scanSpecs(target: string): Promise<ScannedSpecs> {
  const listing = await listExport(target);
  const single = listing.files.length === 1 && listing.files[0]?.absolute === path.resolve(target);
  const recordFile = single ? undefined : listing.files.find((f) => f.path === RUN_RECORD_FILE);
  const read = recordFile === undefined ? null : await readRecord(recordFile.absolute);
  const record = typeof read === 'string' ? null : read;
  const byFile = new Map((record?.specs ?? []).map((s) => [s.file, s]));
  const specs: SpecFile[] = [];
  const skipped: string[] = [];
  for (const f of listing.files) {
    // the run record is the folder's, no file left out (`runRecord`)
    if (f === recordFile) continue;
    if (!single && !SPEC_FILE.test(f.path)) {
      skipped.push(f.path);
      continue;
    }
    if (typeof read === 'string') {
      specs.push({
        file: f.path,
        absolute: f.absolute,
        spec: null,
        errors: [],
        warnings: [],
        sha256: null,
        recorded: null,
      });
      continue;
    }
    const entry = byFile.get(f.path);
    specs.push(
      entry === undefined || record === null
        ? await readSpecFile(f.absolute, f.path, 'hand')
        : await readSpecFile(f.absolute, f.path, 'converter', {
            entry,
            converter: record.converter.id,
          }),
    );
  }
  const paths = new Map<string, string>();
  const ids = new Map<string, string>();
  for (const s of specs) {
    if (s.spec === null) continue;
    const { externalPath, externalId } = s.spec.source;
    const other = paths.get(externalPath);
    if (other !== undefined) {
      s.errors.push({
        path: 'source.externalPath',
        code: 'duplicate-model',
        message: `${JSON.stringify(externalPath)} is also the tool path of ${other}: write one spec per model`,
      });
      s.spec = null;
      continue;
    }
    paths.set(externalPath, s.file);
    if (externalId !== null) {
      const holder = ids.get(externalId);
      if (holder !== undefined) {
        s.errors.push({
          path: 'source.externalId',
          code: 'duplicate-model',
          message: `also ${holder}'s; an externalId identifies one model`,
        });
        s.spec = null;
        continue;
      }
      ids.set(externalId, s.file);
    }
  }
  return {
    specs,
    skipped,
    hidden: listing.hidden,
    symlinks: listing.symlinks,
    runRecord: recordFile !== undefined,
    record,
    recordProblem: typeof read === 'string' ? read : null,
  };
}

/** The models of valid specs as planning sees them: the tool path with `.bpmn` as their path. */
export function specModels(specs: readonly SpecFile[]): (ExportModel & { spec: SpecFile })[] {
  return specs.flatMap((s) =>
    s.spec === null
      ? []
      : [
          {
            path: `${s.spec.source.externalPath}.bpmn`,
            externalId: s.spec.source.externalId,
            externalPath: s.spec.source.externalPath,
            spec: s,
          },
        ],
  );
}

export type SpecBundleErrorCode =
  | 'workspace'
  | 'no-specs'
  | 'invalid-specs'
  | 'run-record'
  | 'as-told'
  | 'transcript-leak'
  | 'keys-unconfirmed'
  | 'bundle-not-empty';

export class SpecBundleError extends Error {
  readonly code: SpecBundleErrorCode;
  /** What the as-told or the transcript checks refused (code `as-told`, `transcript-leak`), else empty. */
  readonly problems: readonly AsToldProblem[];

  constructor(code: SpecBundleErrorCode, message: string, problems: readonly AsToldProblem[] = []) {
    super(message);
    this.name = 'SpecBundleError';
    this.code = code;
    this.problems = problems;
  }
}

/** Refuses with the as-told problems, if any. */
function assertAsTold(problems: readonly AsToldProblem[]): void {
  if (problems.length > 0) {
    throw new SpecBundleError('as-told', asToldMessage(problems), problems);
  }
}

/**
 * Refuses a spec folder that does not lie in the workspace named (`workspace`, SEC-6b): the
 * workspace it lies in (the nearest folder at or above it holding `analyzr-workspace.json`,
 * links followed) must be that folder itself, compared by identity. The checks against the
 * prepared transcripts, the scan records and a converter's copy read the named workspace, so a
 * folder of another workspace, or of none, would pass them unchecked. That workspace lies in no
 * other (a workspace file written into a folder of a workspace, `specs/` say, would make it a
 * workspace without `interviews/`), and its file is one the skills write: `analyzr-workspace/1`
 * with the project's key and name (round 3, SEC-6b-nested).
 *
 * @throws {SpecBundleError} code `workspace`
 */
export function assertInWorkspace(specDir: string, workspace: string): void {
  const refused = (why: string): SpecBundleError =>
    new SpecBundleError(
      'workspace',
      `${why}: plan and bundle a spec folder below <workspace>/specs/ with that workspace as --workspace (the folder with ${WORKSPACE_FILE}), whose interviews/ and converters/ the checks read`,
    );
  const all = workspacesAbove(specDir);
  const own = all[0] ?? null;
  const named = statSync(workspace, { bigint: true, throwIfNoEntry: false });
  const found = own === null ? undefined : statSync(own, { bigint: true, throwIfNoEntry: false });
  if (
    named === undefined ||
    found === undefined ||
    named.dev !== found.dev ||
    named.ino !== found.ino
  ) {
    throw refused(
      `the spec folder lies ${own === null ? 'in no workspace' : 'in another workspace than --workspace'}`,
    );
  }
  if (all.length > 1) {
    throw refused(
      `the workspace lies inside another workspace (a folder above it holds ${WORKSPACE_FILE}; remove the inner one)`,
    );
  }
  if (own === null || workspaceProject(own) === null) {
    throw refused(
      `the workspace's ${WORKSPACE_FILE} is none the skills write (${WORKSPACE_FORMAT} with the project's key and name)`,
    );
  }
}

/**
 * Refuses a folder whose specs cannot be planned or bundled; a run record
 * must check out against the converter's copy in `workspace`.
 */
async function assertPlannable(
  scanned: ScannedSpecs,
  target: string,
  workspace: string | undefined,
): Promise<void> {
  if (scanned.recordProblem !== null) {
    throw new SpecBundleError(
      'run-record',
      `${scanned.recordProblem}: the specs a converter wrote are read with their run's record only; run analyzr-convert again`,
    );
  }
  if (scanned.record !== null) {
    if (workspace === undefined) {
      throw new SpecBundleError(
        'run-record',
        `${RUN_RECORD_FILE}: the converter of these specs is checked in the workspace's ${'converters/'}: name the workspace`,
      );
    }
    const problem = await converterCopyProblem(workspace, scanned.record);
    if (problem !== null) throw new SpecBundleError('run-record', problem);
  }
  if (scanned.specs.length === 0) {
    throw new SpecBundleError('no-specs', `no spec file (*.spec.yaml) below ${target}`);
  }
  const invalid = scanned.specs.filter((s) => s.spec === null);
  if (invalid.length > 0) {
    throw new SpecBundleError(
      'invalid-specs',
      `${invalid.length} of ${scanned.specs.length} specs have errors (${invalid
        .slice(0, 3)
        .map((s) =>
          [s.file, s.errors[0]?.path ?? '', s.errors[0]?.message ?? '']
            .filter((part) => part !== '')
            .join(': '),
        )
        .join('; ')}${invalid.length > 3 ? '; …' : ''}): run validate and fix every error`,
    );
  }
}

export interface SpecPlan {
  plan: KeyPlan;
  /** Spec file → planned tool path and key. */
  specs: { spec: string; path: string; key: string; status: string }[];
}

/**
 * What `plan --write` records as a spec folder's `lastExport` in the key map:
 * its path below the workspace (`specs/2026-10-14-images`), never equal to an
 * export folder's name, which has no `/` (`2026-10-14-signavio`).
 */
export function specFolderMark(workspace: string, specDir: string): string {
  const rel = path
    .relative(path.resolve(workspace), path.resolve(specDir))
    .split(path.sep)
    .join('/');
  return rel.includes('/') ? rel : `./${rel}`;
}

/**
 * Plans the keys of a spec folder's models against the key map, as
 * `normalize-bpmn plan` does for a BPMN export. A spec the agent wrote is
 * flagged `replaces-known-model` (a stop in the consultant's key
 * confirmation) when its bundle could replace a model that did not come from
 * a picture:
 *
 * - it takes a key the key map holds for a model with a tool id (a spec the
 *   agent writes never has one, so this is a tool's model);
 * - it takes a key the key map holds without a tool id, which a picture's
 *   key and an export's alike can be, unless the system's last written plan
 *   came from this same spec folder (`folder`, {@link specFolderMark}): then
 *   the consultant confirmed these keys with that plan;
 * - it takes a new key analyzr already has (`exists-in-analyzr`).
 */
export function planSpecs(
  keymap: Keymap,
  scanned: ScannedSpecs,
  options: PlanOptions,
  folder?: string,
): SpecPlan {
  const models = specModels(scanned.specs);
  const plan = planKeys(keymap, models, options);
  const stored = options.reset === true ? undefined : keymap.systems[options.system];
  const confirmedHere = folder !== undefined && stored?.lastExport === folder;
  const byPath = new Map(models.map((m) => [m.path, m.spec]));
  const specs: SpecPlan['specs'] = [];
  for (const f of plan.files) {
    const spec = byPath.get(f.path);
    if (spec === undefined) continue;
    if (spec.spec?.derived != null) {
      const known = f.status !== 'new' && (f.externalId !== null || !confirmedHere);
      if (known || f.flags.includes('exists-in-analyzr')) f.flags.push('replaces-known-model');
    }
    specs.push({ spec: spec.file, path: f.path, key: f.key, status: f.status });
  }
  plan.counts.flagged = plan.files.filter((f) => f.flags.length > 0).length;
  return { plan, specs };
}

/**
 * Plans a spec folder (see {@link planSpecs}); refuses a folder outside `workspace`
 * ({@link assertInWorkspace}), one with invalid specs, one whose run record does not check out
 * in `workspace`, and one with as-told drafts beside other specs, outside the system
 * `interview` or at keys other than `interview/<process>` (before `--write` fixes the system's
 * key rule).
 */
export async function planSpecFolder(
  keymap: Keymap,
  target: string,
  options: PlanOptions,
  folder?: string,
  workspace?: string,
): Promise<SpecPlan & { scanned: ScannedSpecs }> {
  if (workspace !== undefined) assertInWorkspace(target, workspace);
  const scanned = await scanSpecs(target);
  await assertPlannable(scanned, target, workspace);
  const planned = planSpecs(keymap, scanned, options, folder);
  assertAsTold(asToldPlanProblems(scanned.specs, options.system, planned.specs, planned.plan));
  return { ...planned, scanned };
}

export interface SpecBundleOptions {
  specDir: string;
  outDir: string;
  /** The workspace whose `converters/` holds the copy a run record names (needed with a record). */
  workspace?: string;
  system: string;
  keymap: Keymap;
  /** When the customer exported or drew it (ISO 8601 date or date-time), or `null`. */
  exportedAt?: string | null;
  inventory?: Inventory | null;
}

export interface SpecBundledFile {
  /** The spec file below the spec folder. */
  spec: string;
  /** Path below the bundle. */
  path: string;
  key: string;
  externalId: string | null;
  externalPath: string;
  kind: BundledKind;
  converter: string | null;
  llmModel: string | null;
  /** `as-told`: the prepared transcripts it comes from (source ids), else empty. */
  from: string[];
  losses: SpecLoss[];
  /** Calls drawn as collapsed subprocesses, for the report's „Verknüpfen mit …“. */
  calls: RenderSummary['calls'];
  /** The notes of the spec and its nodes, for the report. */
  notes: { node: string | null; text: string }[];
  textTruncated: RenderSummary['textTruncated'];
  processes: RenderSummary['processes'];
  messages: string[];
  signals: string[];
  blackBoxParticipants: RenderSummary['blackBoxParticipants'];
  nodes: RenderSummary['nodes'];
  modelName: string | null;
  layout: RenderSummary['layout'];
  sha256: string;
}

export interface SpecBundleResult {
  bundle: string;
  manifest: ImportManifest;
  /**
   * sha256 of the manifest as written (it pins every model's sha256): the hand-over names it,
   * so a bundle changed after the checks shows.
   */
  manifestSha256: string;
  files: SpecBundledFile[];
  /** Specs the renderer refused (not in the bundle). */
  failed: { spec: string; key: string; code: string; message: string; problems: string[] }[];
  /** Files below the spec folder that are no spec files. */
  skipped: string[];
  excluded: string[];
  absent: KeyPlan['absent'];
  coverage: Coverage | null;
}

async function assertEmpty(dir: string): Promise<void> {
  const entries = await readdir(dir).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return [];
    throw err;
  });
  if (entries.length > 0) {
    throw new SpecBundleError(
      'bundle-not-empty',
      `${dir} is not empty: write every bundle into a new folder (bundles/<YYYY-MM-DD>-<system>/)`,
    );
  }
}

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The notes of a spec for the report, each cut to {@link MAX_NOTE_LENGTH}. */
function notesOf(spec: Spec): SpecBundledFile['notes'] {
  const cut = (text: string): string => cleanLine(text, MAX_NOTE_LENGTH).text;
  return [
    ...spec.processes.flatMap((p) =>
      p.nodes.flatMap((n) => (n.note === null ? [] : [{ node: n.source, text: cut(n.note) }])),
    ),
    ...spec.notes.map((text) => ({ node: null, text: cut(text) })),
  ].filter((n) => n.text !== '');
}

/** Whether the spec file `file` of `scanned` comes from a converter run (its record entry), or `null`. */
const byFileRecorded = (scanned: ScannedSpecs, file: string): unknown =>
  scanned.specs.find((s) => s.file === file)?.recorded ?? null;

/** A converter's copy below the workspace as text (checked by `converterCopyProblem` before). */
async function converterSourceOf(
  workspace: string,
  file: string,
): Promise<{ path: string; text: string }> {
  const bytes = await readFile(path.resolve(workspace, ...file.split('/')));
  return { path: file, text: new TextDecoder().decode(bytes.subarray(0, MAX_CONVERTER_BYTES)) };
}

/**
 * Writes the bundle of a spec folder whose keys the consultant confirmed
 * (every model `known` in the key map, after `analyzr-spec plan --write`).
 * A model the renderer refuses is listed in `failed`; the others are
 * written.
 *
 * @throws {SpecBundleError} for a spec folder outside the workspace, invalid specs, a run record, unconfirmed keys, as-told drafts the checks refuse (`as-told.ts`), a spec of the agent's with a prepared transcript's mask token or excerpt, or a non-empty folder
 * @throws {BundleError} for a bad date
 */
export async function writeSpecBundle(options: SpecBundleOptions): Promise<SpecBundleResult> {
  if (options.workspace !== undefined) assertInWorkspace(options.specDir, options.workspace);
  const exportedAt =
    options.exportedAt === undefined || options.exportedAt === null
      ? null
      : normalizeExportedAt(options.exportedAt);
  const scanned = await scanSpecs(options.specDir);
  await assertPlannable(scanned, options.specDir, options.workspace);
  const { plan, specs } = planSpecs(options.keymap, scanned, { system: options.system });
  const unconfirmed = plan.files.filter((f) => f.status !== 'known');
  if (unconfirmed.length > 0) {
    throw new SpecBundleError(
      'keys-unconfirmed',
      `${unconfirmed.length} models without a confirmed key (${unconfirmed
        .slice(0, 5)
        .map((f) => `${f.path}: ${f.status}`)
        .join(
          ', ',
        )}${unconfirmed.length > 5 ? ', …' : ''}): run plan, confirm it with the consultant, then plan --write`,
    );
  }
  // (whether the specs the agent wrote are written as checked: in the closed alphabet, round 7)
  let closed = false;
  // the key map's system the manifest writes from, as the scan binds it (round 9)
  const keymap =
    options.workspace === undefined
      ? undefined
      : {
          system: options.system,
          sha256:
            options.keymap.systems[options.system] === undefined
              ? null
              : keymapSystemValueDigest(options.system, options.keymap.systems[options.system]),
        };
  if (isInterviewFolder(scanned.specs, options.system, specs)) {
    assertAsTold(
      await asToldBundleProblems(scanned.specs, {
        workspace: options.workspace,
        system: options.system,
        planned: specs,
        plan: { ...plan, inventory: options.inventory != null },
        ...(keymap === undefined ? {} : { keymap }),
      }),
    );
    closed = true;
  } else if (options.workspace !== undefined) {
    // the specs the agent wrote, against the workspace's prepared transcripts (a converter's
    // specs come from the customer's export; its code, which the agent may have written, is read
    // for excerpts and mask tokens: round 9, CONVERTER-SKIP)
    const leaks = await transcriptLeakProblems(
      scanned.specs.filter((s) => s.recorded === null),
      options.workspace,
      undefined,
      specs.filter((p) => byFileRecorded(scanned, p.spec) === null),
      {
        system: options.system,
        scope: plan.scope,
        ...(keymap === undefined ? {} : { keymap }),
        converter:
          scanned.record === null
            ? null
            : await converterSourceOf(options.workspace, scanned.record.converter.file),
      },
    );
    if (leaks.problems.length > 0) {
      throw new SpecBundleError(
        'transcript-leak',
        asToldMessage(leaks.problems, 8, 'the transcript checks of the specs you wrote'),
        leaks.problems,
      );
    }
    closed = leaks.checked;
  }
  await assertEmpty(options.outDir);
  // (made absolute once: a relative --out is never joined again per file, SEC-3b)
  const outDir = path.resolve(options.outDir);

  const byFile = new Map(scanned.specs.map((s) => [s.file, s]));
  const files: SpecBundledFile[] = [];
  const manifestFiles: ManifestFile[] = [];
  const failed: SpecBundleResult['failed'] = [];
  const names: { key: string; externalId: string | null; names: string[] }[] = [];
  const record = scanned.record;
  for (const planned of specs) {
    const file = byFile.get(planned.spec);
    const read = file?.spec;
    if (read === null || read === undefined) continue;
    // a spec of the agent's that the checks read is written as they read it (`closedSpec`)
    const spec = closed && file?.recorded === null ? closedSpec(read) : read;
    // a converter's spec takes its run's derivation, a spec the agent wrote its own (validated;
    // an as-told draft only after the checks above)
    const recorded = file?.recorded ?? null;
    const derived: {
      kind: BundledKind;
      converter: string | null;
      llmModel: string | null;
      from: string[];
    } | null =
      recorded !== null && record !== null
        ? {
            kind: record.derived.kind,
            converter: record.converter.id,
            llmModel: record.derived.llmModel,
            from: [],
          }
        : spec.derived === null
          ? null
          : spec.derived.kind === 'as-told'
            ? {
                kind: 'as-told',
                converter: null,
                llmModel: spec.derived.llmModel,
                from: [...spec.derived.from],
              }
            : {
                kind: 'reconstructed',
                converter: null,
                llmModel: spec.derived.llmModel,
                from: [],
              };
    if (derived === null) continue;
    let rendered;
    try {
      rendered = await renderSpec(spec, { key: planned.key });
    } catch (err) {
      if (!(err instanceof RenderError)) throw err;
      failed.push({
        spec: planned.spec,
        key: planned.key,
        code: err.code,
        message: err.message,
        problems: err.problems,
      });
      continue;
    }
    const target = `${planned.key}.bpmn`;
    const absolute = path.join(outDir, ...target.split('/'));
    await mkdir(path.dirname(absolute), { recursive: true });
    await writeFile(absolute, rendered.bytes);
    const { source } = spec;
    const losses = sumLosses(recorded?.losses ?? [], rendered.losses);
    files.push({
      spec: planned.spec,
      path: target,
      key: planned.key,
      externalId: source.externalId,
      externalPath: source.externalPath,
      kind: derived.kind,
      converter: derived.converter,
      llmModel: derived.llmModel,
      from: derived.from,
      losses,
      calls: rendered.summary.calls,
      notes: notesOf(spec),
      textTruncated: rendered.summary.textTruncated,
      processes: rendered.summary.processes,
      messages: rendered.summary.messages,
      signals: rendered.summary.signals,
      blackBoxParticipants: rendered.summary.blackBoxParticipants,
      nodes: rendered.summary.nodes,
      modelName: rendered.summary.modelName,
      layout: rendered.summary.layout,
      sha256: rendered.sha256,
    });
    manifestFiles.push({
      path: target,
      key: planned.key,
      ...(source.externalId === null ? {} : { externalId: source.externalId }),
      externalPath: source.externalPath,
      ...(source.url === null ? {} : { url: source.url }),
      derived: {
        kind: derived.kind,
        converter: derived.converter,
        llmModel: derived.llmModel,
        from: [...derived.from],
      },
      ...(losses.length === 0 ? {} : { losses }),
      sha256: rendered.sha256,
    });
    names.push({
      key: planned.key,
      externalId: source.externalId,
      names: [
        ...rendered.summary.processes.flatMap((p) => (p.name === null ? [] : [p.name])),
        source.externalPath.slice(source.externalPath.lastIndexOf('/') + 1),
      ],
    });
  }
  files.sort((a, b) => compare(a.path, b.path));
  manifestFiles.sort((a, b) => compare(a.path, b.path));

  const manifest: ImportManifest = {
    format: MANIFEST_FORMAT,
    source: {
      system: options.system,
      systemVersion: record?.systemVersion ?? null,
      exportedAt,
      importer: { name: SPEC_IMPORTER, version: ANALYZR_SPEC_VERSION },
      ...(plan.scope === null ? {} : { scope: plan.scope }),
    },
    files: manifestFiles,
  };
  await mkdir(options.outDir, { recursive: true });
  let coverage: Coverage | null = null;
  if (options.inventory) {
    manifest.inventory = { path: INVENTORY_FILE };
    await writeFile(path.join(outDir, INVENTORY_FILE), formatJson(options.inventory));
    coverage = coverageOf(options.inventory, names);
  }
  const written = formatJson(manifest);
  await writeFile(path.join(outDir, MANIFEST_FILE), written);
  return {
    bundle: options.outDir,
    manifest,
    manifestSha256: createHash('sha256').update(written).digest('hex'),
    files,
    failed,
    skipped: scanned.skipped,
    excluded: plan.excluded,
    absent: plan.absent,
    coverage,
  };
}
