/**
 * `transcript-prep.mjs guard` (M6 S6 §3.1): the read lock's check. It creates `transcripts/`
 * and the canary `transcripts/.analyzr-guard` (fixed bytes, no personal data) and reports
 * whether the workspace's `.claude/settings.json` or `.claude/settings.local.json` holds a deny
 * rule for reading `transcripts/`. The rule's spelling is only reported: what counts is whether
 * the agent's one Read of the canary is refused (`interview-facts` step 0, plugin 0.1.7). The
 * canary's text tells an agent that could read it to stop.
 */
import { lstatSync } from 'node:fs';
import path from 'node:path';

import { decodeUtf8 } from '../yaml.ts';

import {
  inSyncedFolder,
  ownFolder,
  posix,
  readOwnFile,
  TRANSCRIPTS,
  writeOwnFile,
} from './workspace.ts';

export const CANARY = '.analyzr-guard';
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
 * Whether a permission rule denies reading `transcripts/`: `Read(./transcripts/**)` and its
 * spellings (`transcripts/**`, `/transcripts/**`, `//<workspace>/transcripts/**`, with `/` or
 * `/*` for `/**`). To verify in the owner's live session (plan O-A); the canary decides.
 */
export function deniesTranscripts(rule: string, workspace: string): boolean {
  const m = /^Read\((.+)\)$/u.exec(rule.trim());
  if (m === null) return false;
  let p = m[1] ?? '';
  const absolute = `/${posix(workspace)}/`;
  if (p.startsWith(absolute)) p = p.slice(absolute.length);
  p = p.replace(/^\.\//u, '').replace(/^\//u, '');
  return /^transcripts(?:\/|\/\*|\/\*\*)?$/u.test(p);
}

export interface GuardResult {
  guard: string;
  /** Whether the canary was written now (it was missing or held other bytes). */
  written: boolean;
  denyRule: { present: boolean; files: string[]; unreadable: string[] };
  warnings: { code: string }[];
}

/** Runs `guard` in the (opened) workspace. */
export async function runGuard(workspace: string): Promise<GuardResult> {
  await ownFolder(workspace, [TRANSCRIPTS], true);
  const canary = path.join(workspace, TRANSCRIPTS, CANARY);
  const existing = lstatSync(canary, { throwIfNoEntry: false });
  let written = true;
  if (existing !== undefined) {
    const known = await readOwnFile(canary, 64 * 1024, CANARY_PATH, true);
    written = decodeUtf8(known.bytes) !== CANARY_TEXT;
  }
  if (written) {
    await writeOwnFile(
      canary,
      CANARY_TEXT,
      existing === undefined ? 'new' : 'replace',
      CANARY_PATH,
    );
  }
  const files: string[] = [];
  const unreadable: string[] = [];
  for (const rel of SETTINGS_FILES) {
    const file = path.join(workspace, ...rel.split('/'));
    if (lstatSync(file, { throwIfNoEntry: false }) === undefined) continue;
    let rules: unknown;
    try {
      const read = await readOwnFile(file, 1024 * 1024, rel, false);
      const value = JSON.parse(decodeUtf8(read.bytes) ?? '') as {
        permissions?: { deny?: unknown };
      } | null;
      rules = value?.permissions?.deny;
    } catch {
      // (a link, no JSON, too large: reported, never followed)
      unreadable.push(rel);
      continue;
    }
    if (
      Array.isArray(rules) &&
      rules.some((r) => typeof r === 'string' && deniesTranscripts(r, workspace))
    ) {
      files.push(rel);
    }
  }
  return {
    guard: CANARY_PATH,
    written,
    denyRule: { present: files.length > 0, files, unreadable },
    warnings: inSyncedFolder(workspace) ? [{ code: 'synced-folder' }] : [],
  };
}
