// Entry of transcript-prep (M6 S6 §3): the transcript pre-processor, the only code that opens
// anything below the workspace's transcripts/. `guard` sets up the read lock's canary; `prep`
// turns one transcript below transcripts/ into a prepared transcript below interviews/<sourceId>/
// (segments T1…Tn, roles instead of speakers, names and personal data masked); `scan` checks
// files the agent wrote for the names of transcripts/roles.yaml. It needs no network,
// environment or clock (it empties its environment first: transcript/seal.ts), prints no label,
// name or line of a transcript (refusals name codes, counts and entries), and is never
// pre-approved: each run is the consultant's to approve. The other scripts skip transcripts/
// and refuse a path below it (src/guards.ts, src/files.ts; D7, R57). Runs from source (node
// tools/integrate/src/cli/transcript-prep.ts); bundled into the plugin as
// scripts/transcript-prep.mjs with plugin 0.1.7 (S6 step 4).
import { lstatSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import path from 'node:path';

import { capped, formatCompactJson } from '../compact.ts';
import { foldedName } from '../guards.ts';
import { TRANSCRIPT_PREP_VERSION } from '../version.ts';
import { decodeUtf8 } from '../yaml.ts';

import { decodeTranscript, refusalByName, type DecodeRefusal } from '../transcript/decode.ts';
import { lockRules, runGuard } from '../transcript/guard.ts';
import { keyed, loadKey } from '../transcript/key.ts';
import { cleanLabel, labelKey } from '../transcript/labels.ts';
import { roleNameProblems } from '../transcript/mask.ts';
import { buildTerms, namedIn, TermIndex } from '../transcript/names.ts';
import {
  FORMAT_OPTIONS,
  prepare,
  PREP_LIMITS,
  renderPrepJson,
  renderTranscriptJson,
  renderTranscriptMd,
  TRANSCRIPT_FORMAT,
  type FormatOption,
} from '../transcript/prep.ts';
import { Refusal, unexpected } from '../transcript/refusal.ts';
import {
  appendSpeakers,
  MAX_ROLES_BYTES,
  readRoles,
  ROLE_LIMITS,
  rolesTemplate,
  OWN_SOURCE_ID,
  OWN_SOURCE_ID_CHARS,
  type Roles,
} from '../transcript/roles.ts';
import {
  nameCheck,
  pruneScanRecords,
  rolesHmac,
  runScan,
  writeScanRecord,
} from '../transcript/scan.ts';
import { seal } from '../transcript/seal.ts';
import {
  assertNotMasked,
  assertWritableHere,
  inFolder,
  INTERVIEWS,
  inSyncedFolder,
  openWorkspace,
  protectedFiles,
  readHere,
  readOwnFile,
  ROLES_FILE,
  ROLES_PATH,
  SANDBOX_CAUSE,
  transcriptPath,
  TRANSCRIPTS,
  writeHere,
  writeOwnFile,
} from '../transcript/workspace.ts';

import { parse, UsageError } from './common.ts';

const USAGE = `Usage:
  node transcript-prep.mjs guard --workspace <dir>
  node transcript-prep.mjs prep <file below transcripts/> --workspace <dir>
      [--format auto|vtt|text|notes] [--source-id src-<hex>] [--date <YYYY-MM-DD>]
  node transcript-prep.mjs scan --workspace <dir> <file or folder>...

<dir> is the workspace (the folder with analyzr-workspace.json, outside any analyzr
checkout). Only this script opens anything below <dir>/transcripts/; never pre-approve it.

guard  creates transcripts/, the canary transcripts/.analyzr-guard and the key
       transcripts/.analyzr-key, and the folders the edit rules lock (interviews/questions/,
       guides/, facts/, scans/, sheets/, answers/ and bundles/; "folders": the ones created
       now), and reports whether .claude/settings.json or .claude/settings.local.json denies
       reading transcripts/ and editing there. Every command is refused "sandboxed" inside
       Claude Code's sandbox with the read lock on: it sees an empty transcripts/ there.
prep   prepares one transcript below transcripts/ (WebVTT of Teams, Zoom or Webex; a text
       export; own minutes with --format notes, the default below transcripts/notes/) into
       interviews/<sourceId>/: transcript.md, transcript.json and prep.json. Speakers become
       the roles of transcripts/roles.yaml; the names listed there, address titles, e-mail
       addresses, phone numbers, IBANs, street addresses and long numbers are replaced. A
       speaker without a role stops it: the labels are added to transcripts/roles.yaml
       (created when missing), nothing else is written. <sourceId> is src-<12 hex of the
       file's HMAC under the workspace's key transcripts/.analyzr-key> unless --source-id
       names one (src- and lower-case hex digits in groups joined by hyphens, at most 40
       characters: src-1a2b, src-2026-11-03-02); --date is the conversation's day (default:
       the YYYY-MM-DD the file name starts with).
scan   looks for the names of transcripts/roles.yaml in *.facts.yaml below interviews/facts/,
       a guide's *.notes.yaml below interviews/guides/ and *.spec.yaml/.yml/.json below
       specs/ (files or folders; values, keys, comments, identifiers and the file's path;
       the specs a converter run's record lists are its export's and left out, the key
       map's systems that planned a scanned spec folder are read with it): clean, it
       writes interviews/scans/<12 hex>.scan.json
       (the files' sha256 and the role file's HMAC under the key); findings name each file
       that is not clean and why (name-in-file-name, unreadable or name), never how many
       strings, which field or which word. prep and scan delete the records of another role
       file (all of them while the role file is missing or does not pass its check), and
       scan every record listing a file it finds unclean.

Prints JSON. Exit 0 done, 1 refused (with "refused": <code>), unmapped speakers or scan
findings, 2 on a usage error.
analyzr-integrate transcript-prep ${TRANSCRIPT_PREP_VERSION}
`;

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/u;

/** Whether `date` is a real `YYYY-MM-DD`. */
function isDate(date: string): boolean {
  const m = DATE.exec(date);
  if (m === null) return false;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0;
  return day >= 1 && day <= days;
}

const print = (value: unknown): void => {
  process.stdout.write(formatCompactJson(value));
};

/**
 * `p` (a path as given) made absolute: a relative path needs the working directory, which may
 * have been deleted meanwhile (an absolute path never asks for it).
 */
function absolute(p: string): string {
  if (path.isAbsolute(p)) return path.resolve(p);
  let cwd: string;
  try {
    cwd = process.cwd();
  } catch {
    throw new Refusal(
      'no-working-folder',
      'a path is relative, and the folder the command runs in no longer exists: name the workspace and the files by their absolute paths',
    );
  }
  return path.resolve(cwd, p);
}

const workspaceOf = (dir: string | undefined): string => {
  if (dir === undefined || dir === '') throw new UsageError('--workspace is required');
  const ws = openWorkspace(absolute(dir));
  // (before any command: guard would report files that vanish with it, scan delete its records)
  assertNotMasked(ws);
  return ws;
};

/**
 * The refusal of a transcript that could not be read: with the read lock on, "does not exist"
 * names its likely cause too, a sandbox that hides the file in a way {@link assertNotMasked} does
 * not know.
 */
async function withLockNamed(ws: string, err: unknown): Promise<unknown> {
  if (!(err instanceof Refusal) || err.code !== 'not-found') return err;
  if ((await lockRules(ws)).read.length === 0) return err;
  return new Refusal(
    err.code,
    `${err.message}. If the consultant sees it there: ${SANDBOX_CAUSE}`,
    err.details,
  );
}

/** The decode refusals' messages (the skill words them in German). */
const DECODE_MESSAGES: Readonly<Record<DecodeRefusal, string>> = {
  audio:
    'an audio or video file: the script reads transcripts only; have Teams or Zoom write the transcript and download it as .vtt (the recording stays there)',
  docx: 'a Word, RTF or other office file: download the transcript as .vtt, or save it as plain text',
  srt: 'a SubRip (.srt) file, or WebVTT cues without the WEBVTT first line: download the transcript as .vtt',
  binary: 'no text file (a PDF, an archive, a NUL byte): download the transcript as .vtt or text',
  encoding: 'neither UTF-8 nor UTF-16 with a byte order mark: save the transcript as UTF-8',
};

/**
 * The role file: its text and mapping, `null` for both without one; refused when invalid. A role
 * file that cannot be read or does not pass its check is no name list a scan ran against, so
 * every record of a scan goes first (round 3, SEC-1-invalid: a name listed in the same change as
 * a slip never passes on an earlier record).
 */
async function loadRoles(ws: string): Promise<{ text: string | null; roles: Roles | null }> {
  try {
    return await readRoleFile(ws);
  } catch (err) {
    if (err instanceof Refusal) await pruneScanRecords(ws, () => false);
    throw err;
  }
}

/** The role file as {@link loadRoles} takes it. */
async function readRoleFile(ws: string): Promise<{ text: string | null; roles: Roles | null }> {
  let bytes: Uint8Array | null;
  try {
    // (pinned: transcripts/ a link or no folder is refused, as prep and guard refuse it)
    bytes = await inFolder(ws, [TRANSCRIPTS], false, async () =>
      lstatSync(ROLES_FILE, { throwIfNoEntry: false }) === undefined
        ? null
        : (await readHere(ROLES_FILE, MAX_ROLES_BYTES, ROLES_PATH, true)).bytes,
    );
  } catch (err) {
    if (err instanceof Refusal && err.code === 'too-large') {
      throw new Refusal('roles-invalid', `${ROLES_PATH} is too large`, {
        errors: [{ path: '', code: 'roles-too-large' }],
      });
    }
    throw err;
  }
  if (bytes === null) return { text: null, roles: null };
  const text = decodeUtf8(bytes);
  if (text === null) {
    throw new Refusal('roles-invalid', `${ROLES_PATH} is not UTF-8: save it as UTF-8`, {
      errors: [{ path: '', code: 'roles-encoding' }],
    });
  }
  const read = readRoles(text);
  const problems =
    read.roles === null ? read.errors : roleNameProblems(read.roles, buildTerms(read.roles).terms);
  if (problems.length > 0) {
    throw new Refusal(
      'roles-invalid',
      `${ROLES_PATH} does not pass the check: see the entries (index, line and column)`,
      { errors: problems.map((p) => ({ path: p.path, code: p.code, message: p.message })) },
    );
  }
  return { text, roles: read.roles };
}

/** The facts files below interviews/facts/ that name `sourceId` (they cite its segments). */
async function factsCiting(ws: string, sourceId: string): Promise<string[]> {
  const id = sourceId.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const cites = new RegExp(`(?<![A-Za-z0-9._:-])${id}(?![A-Za-z0-9._:-])`, 'u');
  const found = await inFolder(ws, [INTERVIEWS, 'facts'], false, async () => {
    const out: string[] = [];
    for (const e of (await readdir('.', { withFileTypes: true })).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    )) {
      if (!e.isFile() || !e.name.endsWith('.facts.yaml')) continue;
      const rel = `${INTERVIEWS}/facts/${e.name}`;
      const text = decodeUtf8((await readHere(e.name, 2 * 1024 * 1024, rel, false)).bytes);
      if (text !== null && cites.test(text)) out.push(rel);
    }
    return out;
  });
  return found ?? [];
}

/**
 * The refusal when the role file cannot list `labels` (its limits: speakers, a label's length,
 * bytes), or `null`: nothing is written then, since a role file over its limits is refused on
 * every later run until the consultant deletes it.
 */
function overLimits(
  before: number,
  labels: readonly string[],
  text: string,
  unmapped: number,
): Refusal | null {
  const tooMany = before + labels.length > ROLE_LIMITS.speakers;
  const tooLong = labels.some((l) => [...l].length > ROLE_LIMITS.labelChars);
  const tooLarge = Buffer.byteLength(text, 'utf8') > MAX_ROLES_BYTES;
  if (!tooMany && !tooLong && !tooLarge) return null;
  return new Refusal(
    'too-large',
    `${unmapped} speaker(s) without a role, more than ${ROLES_PATH} can list (at most ${ROLE_LIMITS.speakers} speakers, labels of ${ROLE_LIMITS.labelChars} characters, ${MAX_ROLES_BYTES} bytes); nothing was written: check that the file is the transcript of one conversation`,
    { unmapped, added: 0, roles: ROLES_PATH },
  );
}

/**
 * The labels of a template or of new entries, and the role file written with them; refused
 * (nothing written) when the role file could not list them all.
 */
async function addSpeakers(
  ws: string,
  text: string | null,
  labels: readonly string[],
  unmapped: number,
): Promise<number> {
  if (text === null) {
    const template = rolesTemplate(labels);
    const refusal = overLimits(0, labels, template, unmapped);
    if (refusal !== null) throw refusal;
    await writeOwnFile(ws, [TRANSCRIPTS], ROLES_FILE, template, 'new', ROLES_PATH);
    return labels.length;
  }
  if (labels.length === 0) return 0;
  const before = readRoles(text).roles;
  const next = appendSpeakers(text, labels);
  if (next === null || before === null) return 0;
  const refusal = overLimits(before.speakers.length, labels, next, unmapped);
  if (refusal !== null) throw refusal;
  // read back: every label a speaker now, and nothing else changed its meaning
  const back = readRoles(next).roles;
  if (
    back === null ||
    !labels.every((l) => back.speakers.some((s) => s.key === labelKey(l))) ||
    back.speakers.length !== before.speakers.length + labels.length ||
    back.names.length !== before.names.length ||
    back.notSpeakers.length !== before.notSpeakers.length
  ) {
    return 0;
  }
  await writeOwnFile(ws, [TRANSCRIPTS], ROLES_FILE, next, 'replace', ROLES_PATH);
  return labels.length;
}

async function prepCommand(argv: readonly string[]): Promise<void> {
  const { values, positionals } = parse(argv, {
    workspace: { type: 'string' },
    format: { type: 'string' },
    'source-id': { type: 'string' },
    date: { type: 'string' },
  });
  if (positionals.length !== 1) throw new UsageError('prep expects one <file below transcripts/>');
  const given = (values.format ?? 'auto') as FormatOption;
  if (!FORMAT_OPTIONS.includes(given)) {
    throw new UsageError(`--format is one of ${FORMAT_OPTIONS.join(', ')}`);
  }
  if (values.date !== undefined && !isDate(values.date)) {
    throw new UsageError('--date is a day YYYY-MM-DD');
  }
  const ownId = values['source-id'];
  // (by its shape only: no name test, so a refusal tells nothing about the role file)
  if (ownId !== undefined && (!OWN_SOURCE_ID.test(ownId) || ownId.length > OWN_SOURCE_ID_CHARS)) {
    throw new Refusal(
      'source-id-invalid',
      `--source-id is src- and lower-case hex digits (0-9, a-f), in groups joined by hyphens, at most ${OWN_SOURCE_ID_CHARS} characters (src-1a2b, src-2026-11-03-02); without it the id is derived from the file`,
    );
  }
  const ws = workspaceOf(values.workspace);
  const input = transcriptPath(ws, absolute(positionals[0] ?? ''));
  // (by name, also as a case-insensitive file system reads it; the identity check below decides)
  const parts = input.below.split('/');
  if (
    (parts.length === 1 && foldedName(parts[0] ?? '') === ROLES_FILE) ||
    parts.some((x) => x.startsWith('.') || foldedName(x).startsWith('.'))
  ) {
    throw new Refusal(
      'not-a-transcript',
      'transcripts/roles.yaml, the canary, the key and hidden files are no transcripts: name the transcript file',
    );
  }
  const byName = refusalByName(input.below);
  if (byName !== null) throw new Refusal(byName, DECODE_MESSAGES[byName]);
  const roles = await loadRoles(ws);
  // the file first: a path that names no transcript file is refused before any name test, so a
  // made-up path tells nothing about the role file's names
  const read = await readOwnFile(
    ws,
    input.folder,
    input.name,
    PREP_LIMITS.inputBytes,
    'the transcript',
    true,
    // (the role file, the canary or the key under another name: refused before a byte is read)
    { check: await protectedFiles(ws) },
  ).catch(async (err: unknown) => {
    throw await withLockNamed(ws, err);
  });
  const decoded = decodeTranscript(read.bytes);
  if (decoded.refusal !== undefined) {
    throw new Refusal(decoded.refusal, DECODE_MESSAGES[decoded.refusal]);
  }
  if (roles.roles !== null && namedIn(input.below, roles.roles)) {
    throw new Refusal(
      'name-in-file-name',
      "the transcript's file name (or a folder below transcripts/) holds a name of transcripts/roles.yaml: rename it (e.g. 2026-10-27-lager.vtt)",
    );
  }
  const { key } = await loadKey(ws);
  // the records of scans against another role file no longer hold (a name listed since)
  const roleFile = roles.text === null ? null : rolesHmac(key, roles.text);
  await pruneScanRecords(ws, (record) => record.roles === roleFile);
  const inputHmac = keyed(key, read.bytes);
  const sourceId = ownId ?? `src-${inputHmac.slice(0, 12)}`;
  const named = /^(\d{4}-\d{2}-\d{2})/u.exec(path.basename(input.below))?.[1];
  const date = values.date ?? (named !== undefined && isDate(named) ? named : null);

  const outcome = prepare({
    text: decoded.text,
    inputHmac,
    key,
    format: given,
    // own minutes live in transcripts/notes/: there `auto` means notes, unless the file is WebVTT
    notesFolder: input.below.startsWith('notes/'),
    roles: roles.roles,
    sourceId,
    date,
  });
  if (outcome.kind === 'unmapped') {
    const n = outcome.labels.length + outcome.roleless.length;
    const added = await addSpeakers(ws, roles.text, outcome.labels.map(cleanLabel), n);
    // the role file changed: no record of a scan against it can exist yet
    if (added > 0) await pruneScanRecords(ws, () => false);
    throw new Refusal(
      'unmapped-speakers',
      added === outcome.labels.length
        ? `${n} speaker(s) without a role: ${ROLES_PATH} lists them now; fill in their roles there (no names), then run prep again`
        : `${n} speaker(s) without a role; ${ROLES_PATH} could not take the new labels (write speakers: as a block mapping); nothing was written`,
      {
        unmapped: n,
        added,
        roles: ROLES_PATH,
        ...(outcome.roleless.length === 0 ? {} : { roleless: outcome.roleless }),
      },
    );
  }
  const prepared = outcome.prepared;

  // (folders checked first, created only when the files are written; every step pinned)
  const folder = [INTERVIEWS, sourceId];
  const taken = () =>
    new Refusal(
      'source-id-taken',
      `interviews/${sourceId}/ holds another transcript: name another --source-id`,
      { sourceId },
    );
  const known = await inFolder(ws, folder, false, async () => {
    if (lstatSync('transcript.json', { throwIfNoEntry: false }) === undefined) {
      if ((await readdir('.')).length > 0) throw taken();
      return null;
    }
    const bytes = (
      await readHere(
        'transcript.json',
        64 * 1024 * 1024,
        `interviews/${sourceId}/transcript.json`,
        false,
      )
    ).bytes;
    return { text: decodeUtf8(bytes) };
  });
  let rewritten = false;
  if (known !== null) {
    type Known = { format?: unknown; inputHmac?: unknown; segmentation?: unknown } | null;
    let record: Known;
    try {
      record = JSON.parse(known.text ?? '') as Known;
    } catch {
      record = null;
    }
    if (record?.format !== TRANSCRIPT_FORMAT || record.inputHmac !== inputHmac) throw taken();
    if (record.segmentation !== prepared.segmentation) {
      const facts = await factsCiting(ws, sourceId);
      if (facts.length > 0) {
        throw new Refusal(
          'segments-changed',
          `the segments would move, and ${facts.join(', ')} cites this conversation: delete the facts file (or keep the speakers as they were), then prepare again`,
          { sourceId, facts },
        );
      }
    }
    rewritten = true;
  }
  const files = [
    ['transcript.md', renderTranscriptMd(prepared)],
    ['transcript.json', renderTranscriptJson(prepared)],
    ['prep.json', renderPrepJson(prepared)],
  ] as const;
  const written: string[] = [];
  await inFolder(ws, folder, true, async () => {
    // (all three checked first: a refusal leaves no folder half rewritten)
    for (const [name] of files) assertWritableHere(name, `interviews/${sourceId}/${name}`);
    for (const [name, content] of files) {
      await writeHere(name, content, 'replace', `interviews/${sourceId}/${name}`);
      written.push(path.join(ws, ...folder, name));
    }
  });
  print({
    sourceId,
    inputFormat: prepared.inputFormat,
    segments: prepared.segments.length,
    roles: prepared.roles.length,
    omitted: prepared.counts.omitted,
    masked: prepared.counts.masked,
    warnings: capped(
      [...prepared.warnings, ...(inSyncedFolder(ws) ? [{ code: 'synced-folder' }] : [])],
      30,
    ),
    rewritten,
    written,
  });
}

async function guardCommand(argv: readonly string[]): Promise<void> {
  const { values, positionals } = parse(argv, { workspace: { type: 'string' } });
  if (positionals.length > 0) throw new UsageError('guard takes no file');
  const ws = workspaceOf(values.workspace);
  print(await runGuard(ws));
}

async function scanCommand(argv: readonly string[]): Promise<void> {
  const { values, positionals } = parse(argv, { workspace: { type: 'string' } });
  if (positionals.length === 0) throw new UsageError('scan expects at least one file or folder');
  // (made absolute before any folder is entered)
  const targets = positionals.map(absolute);
  const ws = workspaceOf(values.workspace);
  const roles = await loadRoles(ws);
  if (roles.roles === null) {
    // no name list: no record of a scan holds
    await pruneScanRecords(ws, () => false);
    throw new Refusal(
      'roles-missing',
      `${ROLES_PATH} does not exist: there is no name list to scan against`,
    );
  }
  const { terms, warnings: termWarnings } = buildTerms(roles.roles);
  const index = new TermIndex(terms);
  const roleFile = rolesHmac((await loadKey(ws)).key, roles.text ?? '');
  // the role file's names the scan cannot see alone (a part of two letters, an unclear label)
  const blind = termWarnings.filter(
    (w) => w.code === 'part-short' || w.code === 'label-name-unclear',
  );
  const warnings = blind.length === 0 ? {} : { warnings: capped(blind, 30) };
  const result = await runScan(ws, targets, nameCheck(index, roles.roles));
  // the records of another role file, and every record listing a file found unclean now
  const unclean = new Set(result.findings.map((f) => f.file));
  await pruneScanRecords(
    ws,
    (record) => record.roles === roleFile && !record.files.some((f) => unclean.has(f.path)),
  );
  if (result.findings.length > 0) {
    print({ clean: false, files: result.files.length, findings: result.findings, ...warnings });
    process.exitCode = 1;
    return;
  }
  const record = await writeScanRecord(ws, result.files, roleFile);
  print({ clean: true, files: result.files.length, record, ...warnings });
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  if (
    command === undefined ||
    command === '--help' ||
    command === '-h' ||
    rest.includes('--help')
  ) {
    if (command === undefined) throw new UsageError('a command is required');
    process.stdout.write(USAGE);
    return;
  }
  switch (command) {
    case 'guard':
      return guardCommand(rest);
    case 'prep':
      return prepCommand(rest);
    case 'scan':
      return scanCommand(rest);
    default:
      throw new UsageError(`unknown command ${command}`);
  }
}

// Exit codes as the other scripts (cli/common.ts), but a refusal prints JSON on stdout, and an
// unexpected error prints its kind only: its message may quote a path or a line of a transcript.
seal();
main().then(
  () => {
    process.exitCode ??= 0;
  },
  (err: unknown) => {
    if (err instanceof UsageError) {
      process.stderr.write(`transcript-prep: ${err.message}\n\n${USAGE}`);
      process.exitCode = 2;
      return;
    }
    if (err instanceof Refusal) {
      print({ refused: err.code, message: err.message, ...err.details });
      process.exitCode = 1;
      return;
    }
    print(unexpected(err));
    process.exitCode = 1;
  },
);
