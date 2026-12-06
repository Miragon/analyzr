/**
 * The checks a folder of as-told specs passes before `analyzr-spec bundle` writes it (M6 S6
 * step 4, D7/D8; decision 31 (1)): drafts of processes as told in interviews, which analyzr
 * imports as `derived {kind: as-told, llmModel, from}` at keys of their own. A folder bundles
 * only when
 *
 * - every spec in it is as-told (`mixed`), planned in the system `interview` (`system`), each
 *   at the key `interview/<process>` (`key`): one draft per process, which a later interview
 *   of the same process updates (the agent merges it into the draft it read over analyzr-lesen,
 *   and `from` lists every source);
 * - no draft has a tool id or link (`external-id`), each names the model the agent runs as
 *   (`llm-model`) and the prepared transcripts it comes from (`from-empty`; `from-id`: an id
 *   transcript-prep writes; `unknown-source`: `interviews/<id>/` holds no prepared transcript of
 *   it, as the facts check names a citation's source it cannot resolve);
 * - the workspace is named (`workspace`), and a record of a clean scan lists each draft's
 *   current bytes (`not-scanned`: no name of the role file in it);
 * - no string of a draft holds contact data (`contact-data`), a mask token of any prepared
 *   transcript (`mask-token`) or 8 or more words in a row of a segment of any prepared
 *   transcript, cited or not (`excerpt`); a prepared transcript that cannot be read refuses the
 *   folder (`source-unreadable`), since nothing could be compared with it.
 *
 * A problem names the spec, the YAML path, the code and, for a source or an excerpt, the source
 * id or the segment (`src-…#T12`): never a value of the draft or a word of a transcript. What is
 * read lies below the workspace's `interviews/` only, through {@link InterviewSources}: by default
 * the readers `analyzr-interview.mjs facts` uses (`../interview/sources.ts`, the pinned walk),
 * and the leak checks are the facts check's too (`../interview/leaks.ts`).
 */
import path from 'node:path';

import { resolvedPath } from '../guards.ts';
import { contactDataIn, ExcerptCheck, holdsMaskToken, maskTokens } from '../interview/leaks.ts';
import {
  INTERVIEWS,
  preparedSourceIds,
  readPrepared,
  scannedFor,
  type PreparedSource,
} from '../interview/sources.ts';
import { isOwnSourceId } from '../transcript/format.ts';
import { Refusal } from '../transcript/refusal.ts';

import type { Spec } from './types.ts';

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
 * uses). What they refuse counts as no source or no record: anything else refuses the folder.
 */
export const LOCAL_SOURCES: InterviewSources = {
  prepared: (workspace, sourceId) => readPrepared(workspace, sourceId).catch(notPrepared),
  preparedIds: (workspace) => preparedSourceIds(workspace).catch(() => 'unreadable' as const),
  scanned: async (workspace, files) => {
    const out: boolean[] = [];
    for (const f of files) {
      out.push(await scannedFor(workspace, f.file, f.sha256).catch(() => false));
    }
    return out;
  },
};

export type AsToldCode =
  | 'mixed'
  | 'system'
  | 'workspace'
  | 'key'
  | 'external-id'
  | 'llm-model'
  | 'from-empty'
  | 'from-id'
  | 'unknown-source'
  | 'not-scanned'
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

/** Whether a spec file is an as-told draft. */
export const isAsTold = (f: AsToldFile): boolean => f.spec?.derived?.kind === 'as-told';

/** Whether `key` is `interview/<process>`: one segment below the prefix. */
export function isInterviewKey(key: string): boolean {
  if (!key.startsWith(`${AS_TOLD_PREFIX}/`)) return false;
  const rest = key.slice(AS_TOLD_PREFIX.length + 1);
  return rest !== '' && !rest.includes('/');
}

/** The problems of the folder as a whole: other specs beside the drafts, another system. */
function folderProblems(files: readonly AsToldFile[], system: string): AsToldProblem[] {
  return [
    ...(files.some((f) => !isAsTold(f)) ? [{ spec: null, path: '', code: 'mixed' as const }] : []),
    ...(system === AS_TOLD_SYSTEM ? [] : [{ spec: null, path: '', code: 'system' as const }]),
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
 * `interview/<process>`. `[]` for a folder without drafts.
 */
export function asToldPlanProblems(
  files: readonly AsToldFile[],
  system: string,
  planned: readonly PlannedKey[],
): AsToldProblem[] {
  if (!files.some(isAsTold)) return [];
  const keys = new Map(planned.map((p) => [p.spec, p.key]));
  return [
    ...folderProblems(files, system),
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
  options: { workspace?: string | undefined; system: string; planned: readonly PlannedKey[] },
  sources: InterviewSources = LOCAL_SOURCES,
): Promise<AsToldProblem[]> {
  const folder = folderProblems(files, options.system);
  if (options.workspace === undefined) folder.push({ spec: null, path: '', code: 'workspace' });
  const keys = new Map(options.planned.map((p) => [p.spec, p.key]));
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

  // the drafts' strings against every prepared transcript, read one at a time (the excerpt
  // check keys a text by its index: the same YAML path stands in every draft)
  const texts = drafts.flatMap((d) =>
    stringsOf(d.spec).map(([at, text]) => ({ spec: d.file, path: at, text })),
  );
  const excerpts = new ExcerptCheck(texts.map((t, i) => ({ path: String(i), text: t.text })));
  const tokenLists: { tokens: readonly string[] }[] = [];
  const compare = (source: PreparedSource) => {
    tokenLists.push({ tokens: source.tokens });
    excerpts.visit(source);
  };
  const unreadable: AsToldProblem[] = [];
  const ids = await sources.preparedIds(workspace);
  if (ids === 'unreadable') {
    unreadable.push({ spec: null, path: '', code: 'source-unreadable' });
  } else {
    for (const id of ids) {
      const known = named.get(id);
      const source = known ?? (await sources.prepared(workspace, id));
      if (typeof source !== 'string') compare(source);
      else if (known === undefined && source !== 'missing') {
        unreadable.push({ spec: null, path: '', code: 'source-unreadable', at: id });
      }
    }
  }
  for (const [id, source] of named) {
    if (typeof source !== 'string' && (ids === 'unreadable' || !ids.includes(id))) compare(source);
  }
  const tokens = maskTokens(tokenLists);
  texts.forEach((t, i) => {
    if (contactDataIn(t.text).length > 0) {
      add({ spec: t.spec, path: t.path, code: 'contact-data' });
    }
    if (holdsMaskToken(t.text, tokens)) add({ spec: t.spec, path: t.path, code: 'mask-token' });
    const at = excerpts.found.get(String(i));
    if (at !== undefined) add({ spec: t.spec, path: t.path, code: 'excerpt', at });
  });
  return result(unreadable);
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
  'not-scanned': () =>
    'no record of a clean scan lists its current bytes: run transcript-prep.mjs scan on it, then bundle again',
  'contact-data': () => 'holds contact data (an e-mail address, a phone number or an IBAN)',
  'mask-token': () =>
    'holds a mask token of a prepared transcript ([Person], [Telefon], a role in brackets): write roles, in your own words',
  excerpt: (p) =>
    `8 or more words in a row as in ${p.at ?? 'a prepared transcript'}: summarise in your own words, never quote a transcript`,
  'source-unreadable': (p) =>
    `${INTERVIEWS}/${p.at === undefined ? '' : `${p.at}/`} cannot be read as transcript-prep wrote it (a link, too large, or no analyzr-transcript/1 of its id), so nothing can be compared with it: prepare that transcript again or remove the folder`,
};

/** A problem as a line: `<spec>: <path>: <code> (<hint>)`. */
export function problemLine(p: AsToldProblem): string {
  const where = [p.spec ?? '', p.path].filter((part) => part !== '').join(': ');
  return `${where === '' ? '' : `${where}: `}${p.code} (${HINTS[p.code](p)})`;
}

/** The message of a refusal: how many problems and the first of them. */
export function asToldMessage(problems: readonly AsToldProblem[], max = 8): string {
  const n = problems.length;
  return `the as-told checks refused ${n === 1 ? '1 problem' : `${n} problems`}: ${problems
    .slice(0, max)
    .map(problemLine)
    .join('; ')}${n > max ? '; …' : ''}`;
}
