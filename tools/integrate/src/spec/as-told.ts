/**
 * The checks a folder of as-told specs passes before `analyzr-spec bundle` writes it (M6 S6
 * step 4, D7/D8; decision 31 (1)): drafts of processes as told in interviews, which analyzr
 * imports as `derived {kind: as-told, llmModel, from}` at keys of their own. A folder bundles
 * only when
 *
 * - every spec in it is as-told (`mixed`), planned in the system `interview` (`system`), each
 *   at the key `interview/<process>` (`key`): one draft per process, which a later interview
 *   of the same process updates (the agent merges it into the draft it read over analyzr-lesen,
 *   and `from` lists every source). The system `interview` and the keys `interview/…` take
 *   as-told drafts only (`not-as-told`), so no spec reaches them past these checks by declaring
 *   another kind;
 * - no draft has a tool id or link (`external-id`), each names the model the agent runs as
 *   (`llm-model`) and the prepared transcripts it comes from (`from-empty`; `from-id`: an id
 *   transcript-prep writes; `unknown-source`: `interviews/<id>/` holds no prepared transcript of
 *   it, as the facts check names a citation's source it cannot resolve);
 * - the plan holds no `--scope`, `--strip` or `--exclude` (given or stored for the system) and the
 *   bundle no `--inventory` (`option`, round 8): none of them is a text the checks read;
 * - the workspace is named (`workspace`), and a record of a clean scan lists each draft's
 *   current bytes (`not-scanned`: no name of the role file in it) and the key map's system as it
 *   stands (`keys-not-scanned`, round 9: the slug, the keys and the scope the manifest writes,
 *   `keymap.json#<system>` at `../scan-record.ts` `keymapSystemValueDigest`);
 * - every string of a draft is written in the closed alphabet (`character`, with the position
 *   and the code point; `../alphabet.ts`, round 7) and none is longer than the renderer writes
 *   (`text-truncated`: a label over 200, a documentation over 2,000 characters, which the BPMN
 *   would hold cut);
 * - no string of a draft as the bundle writes it (the renderer's label or documentation, the
 *   string itself elsewhere) and no id its BPMN holds ({@link renderedIds}) holds contact data
 *   (`contact-data`), a mask token of any prepared transcript (`mask-token`) or 8 or more words in
 *   a row of a segment of any prepared transcript, cited or not (`excerpt`; also across the strings
 *   a reader reads next to each other as the renderer draws them, {@link draftStreams}, round 8;
 *   contact data and mask tokens across them too, round 9), nor does a key the manifest writes
 *   (round 9); a prepared transcript
 *   that cannot be read refuses the folder (`source-unreadable`), since nothing could be compared
 *   with it.
 *
 * Every other spec the agent wrote (reconstructed from pictures, in any system) passes the
 * transcript checks alone when the workspace holds prepared transcripts
 * ({@link transcriptLeakProblems}: the closed alphabet, no cut, no mask token, no excerpt; and for
 * the system's words, the scope and the keys the manifest names, no contact data either; since
 * round 9 also a clean scan of each such spec and of the key map's system, and a converter's code
 * read for excerpts and mask tokens written exactly, its output unchecked), so a draft from an
 * interview declared `reconstructed` takes no way round them. The bundle writes such
 * a spec, and every draft, as checked: each string `map(NFC(string))` ({@link closedSpec}), so the
 * renderer's own cleaning changes no character the checks read.
 *
 * A problem names the spec, the YAML path, the code and, for a source or an excerpt of a source
 * the draft names in `from`, the source id or the segment (`src-…#T12`; an excerpt of another
 * transcript names none): never a value of the draft or a word of a transcript. What is
 * read lies below the workspace's `interviews/` only, through {@link InterviewSources}: by default
 * the readers `analyzr-interview.mjs facts` uses (`../interview/sources.ts`, the pinned walk),
 * and the leak checks are the facts check's too (`../interview/leaks.ts`).
 */
import path from 'node:path';

import { characterMessage, closedText, type Outside } from '../alphabet.ts';
import { resolvedPath } from '../guards.ts';
import {
  type CheckedStream,
  contactDataIn,
  EXCERPT_WORDS,
  ExcerptCheck,
  holdsExactMaskToken,
  holdsMaskToken,
  maskTokens,
  sourceOf,
  wordsOf,
} from '../interview/leaks.ts';
import { keymapEntryPath } from '../scan-record.ts';
import {
  INTERVIEWS,
  preparedSourceIds,
  readPrepared,
  scannedFiles,
  scannedKey,
  type PreparedSource,
} from '../interview/sources.ts';
import { isOwnSourceId } from '../transcript/format.ts';
import { Refusal } from '../transcript/refusal.ts';

import { renderedIds } from './ids.ts';
import { cleanBlock, cleanLine, MAX_NOTE_LENGTH } from './text.ts';
import type { Spec, SpecFlow } from './types.ts';

/** The system as-told drafts are planned and bundled in, and the prefix of their keys. */
export const AS_TOLD_SYSTEM = 'interview';
export const AS_TOLD_PREFIX = 'interview';

/** A prepared transcript as the checks read it (`interviews/<id>/transcript.json`). */
export type { PreparedSource };

/** Why a source id names no prepared transcript: none there, a link (or no folder or file), or unreadable. */
export type NotPrepared = 'missing' | 'link' | 'unreadable';

/** What the checks read in a workspace (below its `interviews/` only). */
export interface InterviewSources {
  /** The prepared transcript of `sourceId` (a source id transcript-prep writes), or why there is none. */
  prepared(workspace: string, sourceId: string): Promise<PreparedSource | NotPrepared>;
  /** Every name below `interviews/` that may be a prepared transcript, or why they cannot be listed. */
  preparedIds(workspace: string): Promise<string[] | 'unreadable'>;
  /**
   * For each file (its path below the workspace, `/`-separated), whether a record of a clean scan
   * lists it with that sha256.
   */
  scanned(
    workspace: string,
    files: readonly { file: string; sha256: string }[],
  ): Promise<boolean[]>;
}

/** Why `readPrepared` refused a source, as the checks count it. */
function notPrepared(err: unknown): NotPrepared {
  if (err instanceof Refusal && err.code === 'unknown-source') return 'missing';
  return err instanceof Refusal && err.code === 'link' ? 'link' : 'unreadable';
}

/**
 * The readers of `../interview/sources.ts` (the pinned walk below `interviews/` that `facts`
 * uses; the scan records read once for all drafts). What they refuse counts as no source or no
 * record: anything else refuses the folder.
 */
export const LOCAL_SOURCES: InterviewSources = {
  prepared: (workspace, sourceId) => readPrepared(workspace, sourceId).catch(notPrepared),
  preparedIds: (workspace) => preparedSourceIds(workspace).catch(() => 'unreadable' as const),
  scanned: async (workspace, files) => {
    const listed = await scannedFiles(workspace).catch(() => new Set<string>());
    return files.map((f) => listed.has(scannedKey(f.file, f.sha256)));
  },
};

export type AsToldCode =
  | 'mixed'
  | 'system'
  | 'not-as-told'
  | 'workspace'
  | 'key'
  | 'external-id'
  | 'llm-model'
  | 'from-empty'
  | 'from-id'
  | 'unknown-source'
  | 'not-scanned'
  | 'keys-not-scanned'
  | 'option'
  | 'character'
  | 'text-truncated'
  | 'contact-data'
  | 'mask-token'
  | 'excerpt'
  | 'source-unreadable';

export interface AsToldProblem {
  /** The spec file below the folder, `null` for the folder or a prepared transcript. */
  spec: string | null;
  /** The YAML path of the spec (`''`: the file or the folder). */
  path: string;
  code: AsToldCode;
  /** A source id, or the segment an excerpt stands in (`src-…#T12`). */
  at?: string;
  /** `character`: where the string leaves the closed alphabet (`../alphabet.ts`). */
  outside?: Outside;
}

/** A spec file as the checks read it (the `SpecFile` of `bundle.ts`). */
export interface AsToldFile {
  /** Path below the spec folder. */
  file: string;
  absolute: string;
  sha256: string | null;
  spec: Spec | null;
}

/** A key planned for a spec file. */
export interface PlannedKey {
  spec: string;
  key: string;
}

/**
 * What a plan of the folder's system holds beyond its keys (the `KeyPlan` of `../keymap.ts`, as
 * given or stored): the key rule's strip, the scope (which the manifest names) and the folders
 * left out; and whether the bundle is given an inventory.
 */
export interface PlannedOptions {
  rule?: { strip: string | null };
  scope?: readonly string[] | null;
  exclude?: readonly string[];
  inventory?: boolean;
}

/**
 * The options a folder of drafts takes none of (round 8, R7-UNCHECKED-ARGS): `--scope`, `--strip`
 * and `--exclude`, given or stored for the system (the scope reaches the manifest, the others name
 * tool folders a draft has none of), and an inventory (a tool's list of its models).
 */
function optionProblems(options: PlannedOptions): AsToldProblem[] {
  return [
    ...(options.scope != null ? ['--scope'] : []),
    ...(options.rule !== undefined && options.rule.strip !== null ? ['--strip'] : []),
    ...(options.exclude !== undefined && options.exclude.length > 0 ? ['--exclude'] : []),
    ...(options.inventory === true ? ['--inventory'] : []),
  ].map((at) => ({ spec: null, path: at, code: 'option' as const }));
}

/** Whether a spec file is an as-told draft. */
export const isAsTold = (f: AsToldFile): boolean => f.spec?.derived?.kind === 'as-told';

/** Whether `key` is `interview/<process>`: one segment below the prefix. */
export function isInterviewKey(key: string): boolean {
  if (!key.startsWith(`${AS_TOLD_PREFIX}/`)) return false;
  const rest = key.slice(AS_TOLD_PREFIX.length + 1);
  return rest !== '' && !rest.includes('/');
}

/** Whether `key` lies below the drafts' prefix (`interview/…`, at any depth). */
const belowInterview = (key: string): boolean => key.startsWith(`${AS_TOLD_PREFIX}/`);

/**
 * Whether a folder takes the as-told checks: it holds as-told drafts, or it is planned in the
 * system `interview` or at a key `interview/…`, which take as-told drafts only.
 */
export function isInterviewFolder(
  files: readonly AsToldFile[],
  system: string,
  planned: readonly PlannedKey[],
): boolean {
  return (
    files.some(isAsTold) || system === AS_TOLD_SYSTEM || planned.some((p) => belowInterview(p.key))
  );
}

/**
 * The problems of the folder as a whole: other specs beside the drafts, another system; and
 * each spec that is no as-told draft where only drafts go (the system `interview`, a key
 * `interview/…`).
 */
function folderProblems(
  files: readonly AsToldFile[],
  system: string,
  keys: ReadonlyMap<string, string>,
): AsToldProblem[] {
  const drafts = files.some(isAsTold);
  const others = files.filter((f) => !isAsTold(f));
  return [
    ...(drafts && others.length > 0 ? [{ spec: null, path: '', code: 'mixed' as const }] : []),
    ...(drafts && system !== AS_TOLD_SYSTEM
      ? [{ spec: null, path: '', code: 'system' as const }]
      : []),
    ...others
      .filter((f) => system === AS_TOLD_SYSTEM || belowInterview(keys.get(f.file) ?? ''))
      .map((f) => ({ spec: f.file, path: 'derived.kind', code: 'not-as-told' as const })),
  ];
}

/** A draft's key problem, if its planned key is not `interview/<process>`. */
function keyProblems(f: AsToldFile, keys: ReadonlyMap<string, string>): AsToldProblem[] {
  const key = keys.get(f.file);
  return key === undefined || isInterviewKey(key)
    ? []
    : [{ spec: f.file, path: 'source.externalPath', code: 'key' }];
}

/**
 * What `plan` refuses in a folder with as-told drafts, before `--write` fixes the system's key
 * rule: other specs beside them, a system other than `interview`, a key other than
 * `interview/<process>`, an option of {@link optionProblems} (`option`); and in the system
 * `interview` or at a key `interview/…`, any spec that is no as-told draft. `[]` for any other
 * folder.
 */
export function asToldPlanProblems(
  files: readonly AsToldFile[],
  system: string,
  planned: readonly PlannedKey[],
  options: PlannedOptions = {},
): AsToldProblem[] {
  if (!isInterviewFolder(files, system, planned)) return [];
  const keys = new Map(planned.map((p) => [p.spec, p.key]));
  return [
    ...folderProblems(files, system, keys),
    ...optionProblems(options),
    ...files.filter(isAsTold).flatMap((f) => keyProblems(f, keys)),
  ];
}

/** Every string of a spec with its path (`processes[0].nodes[1].name`). */
function stringsOf(value: unknown, at = ''): [string, string][] {
  if (typeof value === 'string') return [[at, value]];
  if (Array.isArray(value)) return value.flatMap((v, i) => stringsOf(v, `${at}[${i}]`));
  if (typeof value === 'object' && value !== null) {
    return Object.entries(value).flatMap(([k, v]) => stringsOf(v, at === '' ? k : `${at}.${k}`));
  }
  return [];
}

/** The field of a YAML path (`processes[0].nodes[1].name` → `name`, `notes[2]` → `notes`). */
const fieldOf = (at: string): string => at.slice(at.lastIndexOf('.') + 1).replace(/\[\d+\]$/u, '');

/**
 * How the bundle writes a spec's string (`render.ts` `Texts`, `bundle.ts` `notesOf`): the labels
 * as a line (`cleanLine`, cut at 200), the documentation as a block (`cleanBlock`, cut at 2,000),
 * the notes as a line of the report (`cleanLine`, cut at 500), every other string as it stands
 * (a source in an id, `externalPath` in the manifest). Line breaks only where the YAML may hold
 * them: the documentation and the notes (a note's are written as spaces).
 */
const LINES: ReadonlySet<string> = new Set(['name', 'pool', 'target', 'message', 'signal']);
const BLOCKS: ReadonlySet<string> = new Set(['documentation']);
const NOTES: ReadonlySet<string> = new Set(['note', 'notes']);
const FREE: ReadonlySet<string> = new Set([...BLOCKS, ...NOTES]);

/** A closed string as the bundle writes it in `field` (see {@link LINES}): the text, and whether it is cut. */
function rendered(field: string, text: string): { text: string; truncated: boolean } {
  if (BLOCKS.has(field)) return cleanBlock(text);
  if (NOTES.has(field)) return cleanLine(text, MAX_NOTE_LENGTH);
  if (LINES.has(field)) return cleanLine(text);
  return { text, truncated: false };
}

/** A string of a spec as the bundle writes it, or why it is refused. */
interface WrittenString {
  path: string;
  /** As written: the renderer's label or documentation, the report's note, else `map(NFC(string))`. */
  text: string | null;
  outside?: Outside;
  truncated?: boolean;
}

/** Every string of `spec` as the bundle writes it (see {@link LINES}), in the order of `stringsOf`. */
function writtenStrings(spec: Spec): WrittenString[] {
  return stringsOf(spec).map(([at, raw]) => {
    const field = fieldOf(at);
    const closed = closedText(raw, FREE.has(field));
    if (closed.text === null) return { path: at, text: null, outside: closed.outside };
    const written = rendered(field, closed.text);
    return { path: at, text: written.text, truncated: written.truncated };
  });
}

/** `value` with every string as the bundle writes it into the model: `map(NFC(string))`. */
function closedValue(value: unknown, at: string): unknown {
  if (typeof value === 'string') return closedText(value, FREE.has(fieldOf(at))).text ?? value;
  if (Array.isArray(value)) return value.map((v, i) => closedValue(v, `${at}[${i}]`));
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, closedValue(v, at === '' ? k : `${at}.${k}`)]),
    );
  }
  return value;
}

/**
 * The spec the bundle renders and lists for a draft, or a spec of the agent's beside prepared
 * transcripts, after the checks passed (`../alphabet.ts`): every string `map(NFC(string))`, the
 * text the checks read before the renderer's cleaning, which changes no character of it.
 */
export function closedSpec(spec: Spec): Spec {
  return closedValue(spec, '') as Spec;
}

/**
 * The ids the BPMN of `spec` at `key` holds (`ids.ts` `renderedIds`), each with the path of the
 * element it belongs to and read with `_` and `.` as spaces (the joints of a sanitized id; a
 * number written in ids stays a number): a flow's id joins the bodies of its ends
 * (`Flow_<from>_<to>`), a data association's those of its node and store, and an id longer than
 * 255 characters is cut, so neither stands in any string of the spec.
 */
function idTexts(spec: Spec, key: string): { path: string; text: string }[] {
  const ids = renderedIds(spec, key);
  const out: { path: string; text: string }[] = [];
  const pathOfId = new Map<string, string>();
  const add = (at: string, id: string | undefined) => {
    if (id === undefined || id === '') return;
    out.push({ path: at, text: id.replace(/[_.]/gu, ' ') });
    if (!pathOfId.has(id)) pathOfId.set(id, at);
  };
  add('source.externalPath', ids.definitions);
  add('source.externalPath', ids.collaboration);
  const nodePaths = new Map<string, string>();
  const messagePaths = new Map<string, string>();
  spec.processes.forEach((p, i) => {
    const at = `processes[${i}]`;
    const own = ids.processes.get(p);
    add(at, own?.process);
    add(at, own?.participant);
    add(at, own?.laneSet);
    p.lanes.forEach((l, j) => add(`${at}.lanes[${j}]`, ids.lanes.get(l)));
    p.dataStores.forEach((d, j) => add(`${at}.dataStores[${j}]`, ids.dataStores.get(d)));
    p.nodes.forEach((n, j) => {
      const nodeAt = `${at}.nodes[${j}]`;
      const id = ids.nodes.get(n);
      add(nodeAt, id);
      add(nodeAt, ids.properties.get(n));
      if (id !== undefined) nodePaths.set(id, nodeAt);
      for (const name of [n.message, n.signal]) {
        const line = name === null ? '' : cleanLine(name).text;
        if (line !== '' && !messagePaths.has(line)) messagePaths.set(line, nodeAt);
      }
    });
    p.flows.forEach((f, j) => add(`${at}.flows[${j}]`, ids.flows.get(f)));
  });
  spec.participants.forEach((pt, i) => add(`participants[${i}]`, ids.participants.get(pt)));
  spec.messageFlows.forEach((f, i) => add(`messageFlows[${i}]`, ids.messageFlows.get(f)));
  for (const pairs of [ids.inputs, ids.outputs]) {
    for (const [pair, id] of pairs) add(nodePaths.get(pair.slice(0, pair.indexOf(' '))) ?? '', id);
  }
  for (const names of [ids.messages, ids.signals]) {
    for (const [name, id] of names) add(messagePaths.get(name) ?? '', id);
  }
  for (const [semantic, di] of ids.di) add(pathOfId.get(semantic) ?? '', di);
  return out;
}

/** The flows a chain of {@link draftStreams} follows at most beyond its first (label-less gateways). */
const MAX_CHAIN_FLOWS = 16;

/**
 * The strings of a spec as a reader of its BPMN reads them next to each other, for the excerpt
 * check and for contact data and mask tokens across strings (round 8, as `sheetStreams` does for
 * the sheet; round 9, R7-DRAFT-JOIN: as `render.ts` draws them). Each element's label is what the
 * renderer writes as its name: a call activity's `target` (its `name` is not drawn), a process'
 * participant `pool` when it has one, else its `name`, every other node's and a participant's
 * `name`. Streams: each process' drawn label, its name and its documentation; each node's label
 * and documentation; each data association's node label and data store name; each message or
 * signal event's label and the message's or signal's name; each lane's name and the label of its
 * first node; each flow as a chain of labels in flow order: the label of its source, its name,
 * the label of its target (through calls, by their target), then on along the first flow (in the
 * YAML's order) out of the target the chain has not taken, until the chain holds
 * {@link EXCERPT_WORDS} - 1 words beyond the flow's own name (so every run that starts in the
 * source's label or the flow's name stands in it) or {@link MAX_CHAIN_FLOWS} more flows; a message
 * flow as its source's label, its name and its target's label (a node, a process' pool or name, or
 * a participant). `piece(path)`: a string as the check holds it (its key and its text as written),
 * or `null` for one the check does not hold (empty, refused or cut), which adds nothing. Linear:
 * each flow starts one chain of at most {@link MAX_CHAIN_FLOWS} + 1 flows.
 */
export function draftStreams(
  spec: Spec,
  piece: (path: string) => { path: string; text: string } | null,
): CheckedStream[] {
  const streams: CheckedStream[] = [];
  const stream = (paths: readonly string[]): void => {
    const pieces = paths.flatMap((at) => {
      const p = piece(at);
      return p === null ? [] : [p];
    });
    if (pieces.length > 1) streams.push(pieces);
  };
  const words = (at: string): number => {
    const p = piece(at);
    return p === null ? 0 : wordsOf(p.text).length;
  };
  /** The path of the label each node, process (its pool or name) and participant source is drawn with. */
  const labels = new Map<string, string>();
  spec.processes.forEach((proc, i) => {
    labels.set(proc.source, `processes[${i}].${proc.pool === null ? 'name' : 'pool'}`);
    proc.nodes.forEach((n, j) => {
      labels.set(n.source, `processes[${i}].nodes[${j}].${n.type === 'call' ? 'target' : 'name'}`);
    });
  });
  spec.participants.forEach((pt, i) => labels.set(pt.source, `participants[${i}].name`));
  const label = (source: string): string[] => {
    const at = labels.get(source);
    return at === undefined ? [] : [at];
  };
  spec.processes.forEach((proc, i) => {
    const at = `processes[${i}]`;
    stream([...(proc.pool === null ? [] : [`${at}.pool`]), `${at}.name`, `${at}.documentation`]);
    const stores = new Map(
      proc.dataStores.map((d, k) => [d.source, `${at}.dataStores[${k}].name`]),
    );
    const firstInLane = new Map<string, string>();
    proc.nodes.forEach((n, j) => {
      const own = label(n.source);
      stream([...own, `${at}.nodes[${j}].documentation`]);
      for (const store of [...n.reads, ...n.writes]) {
        const name = stores.get(store);
        if (name !== undefined) stream([...own, name]);
      }
      if (n.message !== null) stream([...own, `${at}.nodes[${j}].message`]);
      if (n.signal !== null) stream([...own, `${at}.nodes[${j}].signal`]);
      if (n.lane !== null && !firstInLane.has(n.lane)) firstInLane.set(n.lane, own[0] ?? '');
    });
    proc.lanes.forEach((l, k) => {
      const first = firstInLane.get(l.source);
      stream([`${at}.lanes[${k}].name`, ...(first === undefined || first === '' ? [] : [first])]);
    });
    const out = new Map<string, number[]>();
    proc.flows.forEach((f, j) => {
      const list = out.get(f.from);
      if (list === undefined) out.set(f.from, [j]);
      else list.push(j);
    });
    const flowAt = (j: number): string => `${at}.flows[${j}].name`;
    proc.flows.forEach((first: SpecFlow, start) => {
      const paths = [...label(first.from), flowAt(start), ...label(first.to)];
      const budget = words(flowAt(start)) + EXCERPT_WORDS - 1;
      let read = words(flowAt(start)) + label(first.to).reduce((n, l) => n + words(l), 0);
      const taken = new Set([start]);
      let node = first.to;
      while (read < budget && taken.size <= MAX_CHAIN_FLOWS) {
        const next = (out.get(node) ?? []).find((j) => !taken.has(j));
        if (next === undefined) break;
        const f = proc.flows[next];
        if (f === undefined) break;
        taken.add(next);
        paths.push(flowAt(next), ...label(f.to));
        read += words(flowAt(next)) + label(f.to).reduce((n, l) => n + words(l), 0);
        node = f.to;
      }
      stream(paths);
    });
  });
  spec.messageFlows.forEach((f, k) => {
    stream([...label(f.from), `messageFlows[${k}].name`, ...label(f.to)]);
  });
  return streams;
}

/**
 * The key map's system a bundle writes from (round 9 of the review of step 4, KEY-UNSCANNED and
 * R8-LIMIT-SYSTEM-NAME): its slug and its digest (`../scan-record.ts` `keymapSystemValueDigest`,
 * `null` without the system), which a record of a clean scan must list.
 */
export interface KeymapScan {
  system: string;
  sha256: string | null;
}

/** `keys-not-scanned` when no record of a clean scan lists the key map's system at its digest. */
async function keymapProblems(
  workspace: string,
  keymap: KeymapScan | undefined,
  sources: InterviewSources,
): Promise<AsToldProblem[]> {
  if (keymap === undefined) return [];
  const listed =
    keymap.sha256 !== null &&
    (
      await sources.scanned(workspace, [
        { file: keymapEntryPath(keymap.system), sha256: keymap.sha256 },
      ])
    )[0] === true;
  return listed ? [] : [{ spec: null, path: 'keymap.json', code: 'keys-not-scanned' }];
}

/** A file's path below the workspace, `/`-separated (`..` when it lies outside). */
const below = (workspace: string, absolute: string): string =>
  path.relative(workspace, resolvedPath(absolute)).split(path.sep).join('/');

/**
 * Every problem of a folder with as-told drafts (see the module comment), in order: the folder's,
 * then each draft's (its key, its fields, its sources, its scan, then its strings by path), then
 * the prepared transcripts that cannot be read. `[]` when it bundles. Without a workspace only
 * what needs none is checked.
 */
export async function asToldBundleProblems(
  files: readonly AsToldFile[],
  options: {
    workspace?: string | undefined;
    system: string;
    planned: readonly PlannedKey[];
    plan?: PlannedOptions;
    /** The system's digest in the key map (round 9, KEY-UNSCANNED); absent: not required. */
    keymap?: KeymapScan;
  },
  sources: InterviewSources = LOCAL_SOURCES,
): Promise<AsToldProblem[]> {
  const keys = new Map(options.planned.map((p) => [p.spec, p.key]));
  const folder = [
    ...folderProblems(files, options.system, keys),
    ...optionProblems(options.plan ?? {}),
  ];
  if (options.workspace === undefined) folder.push({ spec: null, path: '', code: 'workspace' });
  const drafts = files.flatMap((f) =>
    f.spec !== null && f.spec.derived !== null && isAsTold(f)
      ? [{ ...f, spec: f.spec, derived: f.spec.derived }]
      : [],
  );
  const own = new Map(drafts.map((d) => [d.file, [] as AsToldProblem[]]));
  const add = (p: AsToldProblem & { spec: string }) => own.get(p.spec)?.push(p);
  const result = (rest: AsToldProblem[] = []) => [
    ...folder,
    ...drafts.flatMap((d) => own.get(d.file) ?? []),
    ...rest,
  ];

  for (const d of drafts) {
    for (const p of keyProblems(d, keys)) add({ ...p, spec: d.file });
    if (d.spec.source.externalId !== null) {
      add({ spec: d.file, path: 'source.externalId', code: 'external-id' });
    }
    if (d.spec.source.url !== null) add({ spec: d.file, path: 'source.url', code: 'external-id' });
    if (d.derived.llmModel === null)
      add({ spec: d.file, path: 'derived.llmModel', code: 'llm-model' });
    if (d.derived.from.length === 0)
      add({ spec: d.file, path: 'derived.from', code: 'from-empty' });
    d.derived.from.forEach((id, i) => {
      if (!isOwnSourceId(id)) add({ spec: d.file, path: `derived.from[${i}]`, code: 'from-id' });
    });
  }
  if (options.workspace === undefined) return result();
  const workspace = resolvedPath(options.workspace);

  // the prepared transcripts the drafts come from
  const named = new Map<string, PreparedSource | NotPrepared>();
  for (const id of drafts.flatMap((d) => d.derived.from)) {
    if (isOwnSourceId(id) && !named.has(id)) named.set(id, await sources.prepared(workspace, id));
  }
  for (const d of drafts) {
    d.derived.from.forEach((id, i) => {
      if (typeof named.get(id) === 'string') {
        add({ spec: d.file, path: `derived.from[${i}]`, code: 'unknown-source', at: id });
      }
    });
  }

  // a clean scan of each draft's current bytes
  const listed = await sources.scanned(
    workspace,
    drafts.map((d) => ({ file: below(workspace, d.absolute), sha256: d.sha256 ?? '' })),
  );
  drafts.forEach((d, i) => {
    if (d.sha256 === null || listed[i] !== true)
      add({ spec: d.file, path: '', code: 'not-scanned' });
  });
  // and of the key map's system: the manifest writes its slug, keys and scope (round 9)
  folder.push(...(await keymapProblems(workspace, options.keymap, sources)));

  // the drafts' strings against every prepared transcript, read one at a time
  const compared = await compareWithTranscripts(
    drafts.map((d) => ({ file: d.file, spec: d.spec, from: d.derived.from })),
    workspace,
    sources,
    {
      named,
      contactData: true,
      keys,
      // the keys the manifest writes (round 9, KEY-UNSCANNED)
      args: options.planned.map((p) => ({ path: `key[${p.spec}]`, text: p.key })),
    },
  );
  for (const p of compared.problems) {
    if (p.spec !== null) add({ ...p, spec: p.spec });
    else folder.push(p);
  }
  return result(compared.unreadable);
}

/** A spec with the source ids it names (`derived.from`; none for a spec that is no draft). */
interface ComparedSpec {
  file: string;
  spec: Spec;
  from: readonly string[];
}

/**
 * The strings of `specs` against every prepared transcript below the workspace's `interviews/`,
 * read one at a time (`named`: those already read): per string in order, as the bundle writes it
 * ({@link writtenStrings}), a character outside the closed alphabet (`character`) or a cut
 * (`text-truncated`), else its contact data (with `contactData`), a mask token of any source and
 * an excerpt (also across the strings of {@link draftStreams}, each run owned by the first string
 * of it); then the same for the ids of each spec without a refused character
 * ({@link idTexts}, at `keys`' key); each problem with the spec and its YAML path (one per path and
 * code), an excerpt's segment only when the spec names its source in `from`; and the sources that
 * cannot be read (`source-unreadable`).
 */
async function compareWithTranscripts(
  specs: readonly ComparedSpec[],
  workspace: string,
  sources: InterviewSources,
  options: {
    named?: ReadonlyMap<string, PreparedSource | NotPrepared>;
    contactData: boolean;
    keys: ReadonlyMap<string, string>;
    /** Texts the bundle writes from its arguments (`spec` `null`; contact data always checked). */
    args?: readonly { path: string; text: string }[];
    /**
     * Source code the agent wrote whose output the bundle writes unchecked (round 9,
     * CONVERTER-SKIP: a converter's copy): read for excerpts and for mask tokens written exactly,
     * in any alphabet (`spec` `null`).
     */
    code?: readonly { path: string; text: string }[];
  },
): Promise<{ problems: AsToldProblem[]; unreadable: AsToldProblem[] }> {
  const named = options.named ?? new Map<string, PreparedSource | NotPrepared>();
  // (the excerpt check keys a text by its index: the same YAML path stands in every spec)
  const texts: {
    spec: string;
    path: string;
    text: string | null;
    outside?: Outside;
    truncated?: boolean;
    code?: boolean;
  }[] = [];
  for (const d of specs) {
    const written = writtenStrings(d.spec).map((w) => ({ ...w, spec: d.file }));
    texts.push(...written);
    if (written.every((w) => w.text !== null)) {
      const key = options.keys.get(d.file) ?? 'spec';
      for (const t of idTexts(closedSpec(d.spec), key)) texts.push({ ...t, spec: d.file });
    }
  }
  // (an argument's text under the spec '': its problems name no spec)
  for (const a of options.args ?? []) {
    const closed = closedText(a.text);
    texts.push(
      closed.text === null
        ? { spec: '', path: a.path, text: null, outside: closed.outside }
        : { spec: '', path: a.path, text: closed.text },
    );
  }
  for (const c of options.code ?? [])
    texts.push({ spec: '', path: c.path, text: c.text, code: true });
  const fromOf = new Map(specs.map((d) => [d.file, new Set(d.from)]));
  const none: ReadonlySet<string> = new Set();
  // (an excerpt that stands in a source its spec names names its segment there: P3b; a refused or
  // cut string is no text of the check)
  const checked = (t: (typeof texts)[number]): t is (typeof texts)[number] & { text: string } =>
    t.text !== null && t.truncated !== true;
  // (the strings a reader reads next to each other, as one stream each: round 8)
  const keyOf = new Map<string, number>();
  texts.forEach((t, i) => {
    const key = `${t.spec}\u0000${t.path}`;
    if (!keyOf.has(key)) keyOf.set(key, i);
  });
  const streams = specs.flatMap((d) =>
    draftStreams(d.spec, (at) => {
      const i = keyOf.get(`${d.file}\u0000${at}`);
      const t = i === undefined ? undefined : texts[i];
      return i === undefined || t === undefined || !checked(t)
        ? null
        : { path: String(i), text: t.text };
    }),
  );
  const excerpts = new ExcerptCheck(
    texts.flatMap((t, i) => (checked(t) ? [{ path: String(i), text: t.text }] : [])),
    (p) => fromOf.get(texts[Number(p)]?.spec ?? '') ?? none,
    streams,
  );
  const tokenLists: { tokens: readonly string[] }[] = [];
  const compare = (source: PreparedSource) => {
    tokenLists.push({ tokens: source.tokens });
    excerpts.visit(source);
  };
  // the sources the specs name first, in the order of their ids, then every other one
  const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  for (const id of [...named.keys()].sort(byId)) {
    const source = named.get(id);
    if (source !== undefined && typeof source !== 'string') compare(source);
  }
  const unreadable: AsToldProblem[] = [];
  const ids = await sources.preparedIds(workspace);
  if (ids === 'unreadable') {
    unreadable.push({ spec: null, path: '', code: 'source-unreadable' });
  } else {
    for (const id of ids) {
      if (named.has(id)) continue;
      const source = await sources.prepared(workspace, id);
      if (typeof source !== 'string') compare(source);
      else if (source !== 'missing') {
        unreadable.push({ spec: null, path: '', code: 'source-unreadable', at: id });
      }
    }
  }
  const tokens = maskTokens(tokenLists);
  const problems: AsToldProblem[] = [];
  const seen = new Set<string>();
  const add = (p: AsToldProblem & { spec: string }) => {
    const key = `${p.spec}\u0000${p.path}\u0000${p.code}`;
    if (seen.has(key)) return;
    seen.add(key);
    problems.push(p.spec === '' ? { ...p, spec: null } : p);
  };
  // contact data and mask tokens across the strings a reader reads in a row (round 9, C): under
  // the stream's first string, when no string of it holds them alone (that one is named)
  const joinedProblems: (AsToldProblem & { spec: string })[] = [];
  for (const pieces of streams) {
    const t = texts[Number(pieces[0]?.path)];
    if (t === undefined) continue;
    const joined = pieces.map((p) => p.text).join(' ');
    if (
      options.contactData &&
      contactDataIn(joined).length > 0 &&
      !pieces.some((p) => contactDataIn(p.text).length > 0)
    ) {
      joinedProblems.push({ spec: t.spec, path: t.path, code: 'contact-data' });
    }
    if (holdsMaskToken(joined, tokens) && !pieces.some((p) => holdsMaskToken(p.text, tokens))) {
      joinedProblems.push({ spec: t.spec, path: t.path, code: 'mask-token' });
    }
  }
  texts.forEach((t, i) => {
    if (t.outside !== undefined) {
      add({ spec: t.spec, path: t.path, code: 'character', outside: t.outside });
      return;
    }
    if (t.truncated === true) {
      add({ spec: t.spec, path: t.path, code: 'text-truncated' });
      return;
    }
    if (t.text === null) return;
    if (t.code === true) {
      if (holdsExactMaskToken(t.text, tokens)) add({ spec: '', path: t.path, code: 'mask-token' });
    } else {
      if ((options.contactData || t.spec === '') && contactDataIn(t.text).length > 0) {
        add({ spec: t.spec, path: t.path, code: 'contact-data' });
      }
      if (holdsMaskToken(t.text, tokens)) {
        add({ spec: t.spec, path: t.path, code: 'mask-token' });
      }
    }
    const at = excerpts.found.get(String(i));
    if (at !== undefined) {
      // the segment only of a source the spec names: never a pointer to another transcript
      const cited = fromOf.get(t.spec)?.has(sourceOf(at)) === true;
      add({ spec: t.spec, path: t.path, code: 'excerpt', ...(cited ? { at } : {}) });
    }
  });
  for (const p of joinedProblems) add(p);
  return { problems, unreadable };
}

/**
 * The transcript checks of the specs the agent wrote that are no as-told drafts (reconstructed
 * from pictures, in any system other than `interview`): when the workspace's `interviews/` holds
 * prepared transcripts, every string of them is written in the closed alphabet (`character`) and
 * none is cut (`text-truncated`), and no string as the bundle writes it, nor an id of its BPMN
 * (at its `planned` key), holds a mask token of one (`mask-token`) or 8 or more words in a row of
 * a segment (`excerpt`, naming no segment); a prepared transcript that cannot be read refuses
 * (`source-unreadable`). Contact data stays theirs to judge (a picture may show a team's mailbox).
 * `args`: the system and the scope the manifest names (`--system`, `--scope[i]`), checked the same
 * way and for contact data (round 8); their names are no check of the bundle's (it never reads
 * the role file). `planned`: every key the manifest writes, a converter's specs' too (round 10,
 * R9-CONVERTER-KEYS-SYSTEM: the key map is the agent's), each read as `key[<spec>]`; the key
 * map's system needs a clean scan whenever the checks apply (`keys-not-scanned`), also for a
 * folder that holds a converter's specs only.
 * `checked`: whether the checks applied (the workspace holds prepared transcripts, or cannot list
 * them), so the bundle writes the specs as checked (`closedSpec`); without, nothing changes.
 */
export async function transcriptLeakProblems(
  files: readonly AsToldFile[],
  workspace: string,
  sources: InterviewSources = LOCAL_SOURCES,
  planned: readonly PlannedKey[] = [],
  args: {
    system?: string;
    scope?: readonly string[] | null;
    keymap?: KeymapScan;
    converter?: { path: string; text: string } | null;
  } = {},
): Promise<{ problems: AsToldProblem[]; checked: boolean }> {
  const specs = files.flatMap((f) =>
    f.spec === null ? [] : [{ file: f.file, spec: f.spec, from: [] }],
  );
  const converter = args.converter ?? null;
  if (specs.length === 0 && converter === null) return { problems: [], checked: false };
  const resolved = resolvedPath(workspace);
  const ids = await sources.preparedIds(resolved);
  if (ids !== 'unreadable' && ids.length === 0) return { problems: [], checked: false };
  // a clean scan of each spec's current bytes and of the key map's system (round 9: the specs
  // are scanned beside prepared transcripts as drafts are, R8-LIMIT-SYSTEM-NAME, KEY-UNSCANNED)
  const scans: AsToldProblem[] = [];
  const withBytes = files.filter((f) => f.spec !== null);
  const listed = await sources.scanned(
    resolved,
    withBytes.map((f) => ({ file: below(resolved, f.absolute), sha256: f.sha256 ?? '' })),
  );
  withBytes.forEach((f, i) => {
    if (f.sha256 === null || listed[i] !== true) {
      scans.push({ spec: f.file, path: '', code: 'not-scanned' });
    }
  });
  // (also for a folder of a converter's specs alone: the key map is the agent's, never the
  // converter's output, and the manifest writes it; round 10, R9-CONVERTER-KEYS-SYSTEM)
  scans.push(...(await keymapProblems(resolved, args.keymap, sources)));
  const compared = await compareWithTranscripts(specs, resolved, sources, {
    contactData: false,
    keys: new Map(planned.map((p) => [p.spec, p.key])),
    // the system (its words), the scope (round 8, R7-UNCHECKED-ARGS) and the keys (round 9) the
    // manifest names
    args: [
      ...(args.system === undefined
        ? []
        : [{ path: '--system', text: args.system.replace(/-/gu, ' ') }]),
      ...(args.scope ?? []).map((text, i) => ({ path: `--scope[${i}]`, text })),
      ...planned.map((p) => ({ path: `key[${p.spec}]`, text: p.key })),
    ],
    code: converter === null ? [] : [converter],
  });
  return { problems: [...scans, ...compared.problems, ...compared.unreadable], checked: true };
}

/** What each code asks for (English, for the agent; no value of the draft). */
const HINTS: Readonly<Record<AsToldCode, (p: AsToldProblem) => string>> = {
  mixed: () =>
    'the folder holds as-told drafts and other specs: write the drafts of an interview into a spec folder of their own',
  system: () =>
    `as-told drafts are planned and bundled in the system ${AS_TOLD_SYSTEM} (plan --system ${AS_TOLD_SYSTEM} --prefix ${AS_TOLD_PREFIX})`,
  workspace: () =>
    'as-told drafts are checked against the workspace’s interviews/: name the workspace',
  key: () =>
    `not at a key ${AS_TOLD_PREFIX}/<process>: one draft per process, source.externalPath names the process alone (no folder, no date), planned with --system ${AS_TOLD_SYSTEM} --prefix ${AS_TOLD_PREFIX}`,
  'external-id': () => 'an as-told draft has no tool id or link (decision 31 (1))',
  'llm-model': () => 'required to bundle as-told: the model you run as',
  'from-empty': () => 'name the prepared transcripts the draft comes from (their source ids)',
  'from-id': () => 'not a source id transcript-prep writes (src-<hex>)',
  'unknown-source': (p) =>
    `${INTERVIEWS}/${p.at ?? ''}/ holds no prepared transcript of that id (transcript.json and prep.json of transcript-prep, no link)`,
  'not-as-told': () =>
    `the system ${AS_TOLD_SYSTEM} and the keys ${AS_TOLD_PREFIX}/… take as-told drafts only (derived.kind as-told with from, checked against the prepared transcripts): plan any other spec in another system`,
  option: (p) =>
    `as-told drafts are planned and bundled without ${p.path} (no scope, strip or folders left out, given or stored for the system ${AS_TOLD_SYSTEM}, and no inventory): plan again with --whole-system and --no-exclude (--reset for a stored --strip, while nothing of ${AS_TOLD_SYSTEM} is imported) and bundle without it`,
  'not-scanned': () =>
    'no record of a clean scan lists its current bytes: run transcript-prep.mjs scan on it (again after every change of the spec or the role file), then bundle again',
  'keys-not-scanned': () =>
    'the manifest writes the system, its keys and its scope from keymap.json, and no record of a clean scan lists them as they stand: run transcript-prep.mjs scan on the spec folder after plan --write (again after every change of the key map or the role file), then bundle again',
  character: (p) =>
    p.outside === undefined
      ? 'a character outside the closed alphabet'
      : characterMessage(p.outside, FREE.has(fieldOf(p.path))),
  'text-truncated': () =>
    'longer than the bundle writes it (a name or label 200 characters, a documentation 2,000, a note 500): shorten it, never let the renderer cut it',
  'contact-data': () => 'holds contact data (an e-mail address, a phone number or an IBAN)',
  'mask-token': () =>
    'holds a mask token of a prepared transcript ([Person], [Telefon], a role in brackets): write roles, in your own words',
  excerpt: (p) =>
    `8 or more words in a row as in ${p.at ?? 'a prepared transcript it does not name in derived.from'}: summarise in your own words, never quote a transcript`,
  'source-unreadable': (p) =>
    `${INTERVIEWS}/${p.at === undefined ? '' : `${p.at}/`} cannot be read as transcript-prep wrote it (a link, too large, or no analyzr-transcript/1 of its id), so nothing can be compared with it: prepare that transcript again or remove the folder`,
};

/** A problem as a line: `<spec>: <path>: <code> (<hint>)`. */
export function problemLine(p: AsToldProblem): string {
  const where = [p.spec ?? '', p.path].filter((part) => part !== '').join(': ');
  return `${where === '' ? '' : `${where}: `}${p.code} (${HINTS[p.code](p)})`;
}

/** The message of a refusal: how many problems and the first of them (`checks` names whose). */
export function asToldMessage(
  problems: readonly AsToldProblem[],
  max = 8,
  checks = 'the as-told checks',
): string {
  const n = problems.length;
  return `${checks} refused ${n === 1 ? '1 problem' : `${n} problems`}: ${problems
    .slice(0, max)
    .map(problemLine)
    .join('; ')}${n > max ? '; …' : ''}`;
}
