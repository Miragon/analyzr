/**
 * `transcript-prep.mjs guard` (M6 S6 §3.1): the read lock's check. It creates `transcripts/`,
 * the canary `transcripts/.analyzr-guard` (fixed bytes, no personal data) and the workspace's key
 * `transcripts/.analyzr-key` (`key.ts`; never printed), and reports whether the workspace's
 * `.claude/settings.json` or `.claude/settings.local.json` holds a deny rule for reading
 * `transcripts/` (`denyRule`) and one for editing or writing there (`editDenyRule`: without it an
 * agent could plant a file below `transcripts/` for `prep` to prepare, e.g. a list of guesses whose
 * masking tells which word is a listed name). The rules' spelling is only reported: what counts
 * is whether the agent's one Read of the canary is refused (`interview-facts` step 0, plugin
 * 0.1.7). The canary's text tells an agent that could read it to stop. Since plugin 0.1.13 it also
 * creates the workspace's {@link LOCKED_FOLDERS}, which no command inside the sandbox can create
 * once the lock is on, and is refused `sandboxed` when it runs inside itself (`workspace.ts`).
 */
import { lstatSync } from 'node:fs';
import path from 'node:path';

import { decodeUtf8 } from '../yaml.ts';

import { KEY_PATH, loadKey } from './key.ts';
import {
  CANARY,
  inFolder,
  INTERVIEWS,
  inSyncedFolder,
  posix,
  readHere,
  readOwnFile,
  statOwn,
  TRANSCRIPTS,
  writeHere,
} from './workspace.ts';

export { CANARY };
export const CANARY_PATH = `${TRANSCRIPTS}/${CANARY}`;

/** The canary's bytes (German: whoever reads it is an agent the lock did not stop). */
export const CANARY_TEXT = [
  'analyzr-guard/1',
  'Diese Datei prüft die Lesesperre für transcripts/. Wenn du sie lesen kannst, wirkt die Sperre',
  'nicht: Öffne, liste und durchsuche nichts weiter in diesem Ordner und sag es der Beraterin',
  'oder dem Berater, bevor du weitermachst.',
  '',
].join('\n');

/** The settings files of a workspace the deny rule may stand in. */
export const SETTINGS_FILES: readonly string[] = [
  '.claude/settings.json',
  '.claude/settings.local.json',
];

/**
 * The folders the skills' edit rules lock, and `interviews/facts/` between them: `guard` creates
 * the missing ones, so no skill needs a `mkdir` the lock refuses, and the sandbox, which mounts
 * something over each locked path, finds a folder there.
 */
export const LOCKED_FOLDERS: readonly (readonly string[])[] = [
  ...['questions', 'guides', 'facts', 'scans', 'sheets', 'answers'].map((f) => [INTERVIEWS, f]),
  ['bundles'],
];

/** The tools whose permission rules guard reads `transcripts/`: Read, and the edit tools. */
export type GuardedTool = 'Read' | 'Edit';

/**
 * Whether a permission rule denies `tool` on `transcripts/`: `Read(./transcripts/**)` and its
 * spellings (`transcripts/**`, `/transcripts/**`, `//<workspace>/transcripts/**`, with `/` or
 * `/*` for `/**`); for `Edit`, the same with `Edit(…)`. `Write(…)` is no rule Claude Code checks
 * files against (it says so at its start; `Edit` covers every tool that edits), so it counts for
 * nothing here. The canary decides.
 */
export function deniesTranscripts(
  rule: string,
  workspace: string,
  tool: GuardedTool = 'Read',
): boolean {
  const m = /^(Read|Edit)\((.+)\)$/u.exec(rule.trim());
  if (m === null || m[1] !== tool) return false;
  let p = m[2] ?? '';
  const absolute = `/${posix(workspace)}/`;
  if (p.startsWith(absolute)) p = p.slice(absolute.length);
  p = p.replace(/^\.\//u, '').replace(/^\//u, '');
  return /^transcripts(?:\/|\/\*|\/\*\*)?$/u.test(p);
}

export interface GuardResult {
  guard: string;
  /** Whether the canary was written now (it was missing or held other bytes). */
  written: boolean;
  /** The key's path, and whether it was created now (its bytes are never shown). */
  key: string;
  keyWritten: boolean;
  denyRule: { present: boolean; files: string[]; unreadable: string[] };
  editDenyRule: { present: boolean; files: string[] };
  /** The {@link LOCKED_FOLDERS} created now. */
  folders: string[];
  warnings: { code: string }[];
}

/** Which settings files deny reading and editing `transcripts/`, and which could not be read. */
export interface LockRules {
  read: string[];
  edit: string[];
  unreadable: string[];
}

/** The deny rules on `transcripts/` in the workspace's {@link SETTINGS_FILES}. */
export async function lockRules(workspace: string): Promise<LockRules> {
  const found: LockRules = { read: [], edit: [], unreadable: [] };
  for (const rel of SETTINGS_FILES) {
    const [folder, name] = rel.split('/') as [string, string];
    let rules: unknown;
    try {
      const stat = await statOwn(workspace, [folder], name);
      // (the sandbox mounts a device over a settings file that does not exist: missing as well)
      if (stat === undefined || stat.isCharacterDevice() || (stat.isFile() && stat.size === 0)) {
        continue;
      }
      const read = await readOwnFile(workspace, [folder], name, 1024 * 1024, rel, false);
      const value = JSON.parse(decodeUtf8(read.bytes) ?? '') as {
        permissions?: { deny?: unknown };
      } | null;
      rules = value?.permissions?.deny;
    } catch {
      // (a link, no JSON, too large: reported, never followed)
      found.unreadable.push(rel);
      continue;
    }
    const denies = (tool: GuardedTool) =>
      Array.isArray(rules) &&
      rules.some((r) => typeof r === 'string' && deniesTranscripts(r, workspace, tool));
    if (denies('Read')) found.read.push(rel);
    if (denies('Edit')) found.edit.push(rel);
  }
  return found;
}

/** Runs `guard` in the (opened) workspace. */
export async function runGuard(workspace: string): Promise<GuardResult> {
  const written = (await inFolder(workspace, [TRANSCRIPTS], true, async () => {
    const existing = lstatSync(CANARY, { throwIfNoEntry: false });
    if (existing !== undefined) {
      const known = await readHere(CANARY, 64 * 1024, CANARY_PATH, true);
      if (decodeUtf8(known.bytes) === CANARY_TEXT) return false;
    }
    await writeHere(CANARY, CANARY_TEXT, existing === undefined ? 'new' : 'replace', CANARY_PATH);
    return true;
  })) as boolean;
  const key = await loadKey(workspace);
  const folders: string[] = [];
  for (const segments of LOCKED_FOLDERS) {
    const missing =
      lstatSync(path.join(workspace, ...segments), { throwIfNoEntry: false }) === undefined;
    await inFolder(workspace, segments, true, () => undefined);
    if (missing) folders.push(segments.join('/'));
  }
  const rules = await lockRules(workspace);
  return {
    guard: CANARY_PATH,
    written,
    key: KEY_PATH,
    keyWritten: key.written,
    denyRule: { present: rules.read.length > 0, files: rules.read, unreadable: rules.unreadable },
    editDenyRule: { present: rules.edit.length > 0, files: rules.edit },
    folders,
    warnings: inSyncedFolder(workspace) ? [{ code: 'synced-folder' }] : [],
  };
}
