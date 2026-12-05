// Entry of transcript-prep (M6 S6 §3): the transcript pre-processor, the only code that opens
// anything below the workspace's transcripts/. `guard` sets up the read lock's canary; `prep`
// turns one transcript below transcripts/ into a prepared transcript below interviews/<sourceId>/
// (segments T1…Tn, roles instead of speakers, names and personal data masked); `scan` checks
// files the agent wrote for the names of transcripts/roles.yaml. It needs no network,
// environment or clock, prints no label, name or line of a transcript (refusals name codes,
// counts and entries), and is never pre-approved: each run is the consultant's to approve. Runs
// from source (node tools/integrate/src/cli/transcript-prep.ts); bundled into the plugin as
// scripts/transcript-prep.mjs with plugin 0.1.7 (S6 step 4).
import { lstatSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import path from 'node:path';

import { capped, formatCompactJson } from '../compact.ts';
import { TRANSCRIPT_PREP_VERSION } from '../version.ts';
import { decodeUtf8 } from '../yaml.ts';

import { decodeTranscript, refusalByName, type DecodeRefusal } from '../transcript/decode.ts';
import { runGuard } from '../transcript/guard.ts';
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
import { Refusal } from '../transcript/refusal.ts';
import {
  appendSpeakers,
  MAX_ROLES_BYTES,
  readRoles,
  rolesTemplate,
  SOURCE_ID,
  type Roles,
} from '../transcript/roles.ts';
import { runScan, writeScanRecord } from '../transcript/scan.ts';
import {
  INTERVIEWS,
  inSyncedFolder,
  openWorkspace,
  ownFolder,
  readOwnFile,
  ROLES_PATH,
  transcriptPath,
  TRANSCRIPTS,
  writeOwnFile,
} from '../transcript/workspace.ts';

import { parse, UsageError } from './common.ts';

const USAGE = `Usage:
  node transcript-prep.mjs guard --workspace <dir>
  node transcript-prep.mjs prep <file below transcripts/> --workspace <dir>
      [--format auto|vtt|text|notes] [--source-id <id>] [--date <YYYY-MM-DD>]
  node transcript-prep.mjs scan --workspace <dir> <file or folder>...

<dir> is the workspace (the folder with analyzr-workspace.json, outside any analyzr
checkout). Only this script opens anything below <dir>/transcripts/; never pre-approve it.

guard  creates transcripts/ and the canary transcripts/.analyzr-guard, and reports whether
       .claude/settings.json or .claude/settings.local.json denies reading transcripts/.
prep   prepares one transcript below transcripts/ (WebVTT of Teams, Zoom or Webex; a text
       export; own minutes with --format notes, the default below transcripts/notes/) into
       interviews/<sourceId>/: transcript.md, transcript.json and prep.json. Speakers become
       the roles of transcripts/roles.yaml; the names listed there, address titles, e-mail
       addresses, phone numbers, IBANs, street addresses and long numbers are replaced. A
       speaker without a role stops it: the labels are added to transcripts/roles.yaml
       (created when missing), nothing else is written. <sourceId> is src-<12 hex of the
       file's sha256> unless --source-id names one; --date is the conversation's day
       (default: the YYYY-MM-DD the file name starts with).
scan   looks for the names of transcripts/roles.yaml in *.facts.yaml below interviews/facts/
       and *.spec.yaml/.yml/.json below specs/ (files or folders): clean, it writes
       interviews/scans/<12 hex>.scan.json; findings name the file and the field only.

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

const workspaceOf = (dir: string | undefined): string => {
  if (dir === undefined || dir === '') throw new UsageError('--workspace is required');
  return openWorkspace(dir);
};

/** The decode refusals' messages (the skill words them in German). */
const DECODE_MESSAGES: Readonly<Record<DecodeRefusal, string>> = {
  audio:
    'an audio or video file: the script reads transcripts only; have Teams or Zoom write the transcript and download it as .vtt (the recording stays there)',
  docx: 'a Word, RTF or other office file: download the transcript as .vtt, or save it as plain text',
  srt: 'a SubRip (.srt) file, or WebVTT cues without the WEBVTT first line: download the transcript as .vtt',
  binary: 'no text file (a PDF, an archive, a NUL byte): download the transcript as .vtt or text',
  encoding: 'neither UTF-8 nor UTF-16 with a byte order mark: save the transcript as UTF-8',
};

/** The role file: its text and mapping, `null` for both without one; refused when invalid. */
async function loadRoles(ws: string): Promise<{ text: string | null; roles: Roles | null }> {
  const file = path.join(ws, TRANSCRIPTS, 'roles.yaml');
  if (lstatSync(file, { throwIfNoEntry: false }) === undefined) return { text: null, roles: null };
  let bytes: Uint8Array;
  try {
    bytes = (await readOwnFile(file, MAX_ROLES_BYTES, ROLES_PATH, true)).bytes;
  } catch (err) {
    if (err instanceof Refusal && err.code === 'too-large') {
      throw new Refusal('roles-invalid', `${ROLES_PATH} is too large`, {
        errors: [{ path: '', code: 'roles-too-large' }],
      });
    }
    throw err;
  }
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
  const dir = await ownFolder(ws, [INTERVIEWS, 'facts'], false);
  if (dir === null) return [];
  const id = sourceId.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const cites = new RegExp(`(?<![A-Za-z0-9._:-])${id}(?![A-Za-z0-9._:-])`, 'u');
  const out: string[] = [];
  for (const e of (await readdir(dir, { withFileTypes: true })).sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  )) {
    if (!e.isFile() || !e.name.endsWith('.facts.yaml')) continue;
    const rel = `${INTERVIEWS}/facts/${e.name}`;
    const text = decodeUtf8(
      (await readOwnFile(path.join(dir, e.name), 2 * 1024 * 1024, rel, false)).bytes,
    );
    if (text !== null && cites.test(text)) out.push(rel);
  }
  return out;
}

/** The labels of a template or of new entries, and the role file written with them. */
async function addSpeakers(
  ws: string,
  text: string | null,
  labels: readonly string[],
): Promise<number> {
  const file = path.join(ws, TRANSCRIPTS, 'roles.yaml');
  if (text === null) {
    await writeOwnFile(file, rolesTemplate(labels), 'new', ROLES_PATH);
    return labels.length;
  }
  if (labels.length === 0) return 0;
  const next = appendSpeakers(text, labels);
  if (next === null) return 0;
  // read back: every label a speaker now, and nothing else changed its meaning
  const back = readRoles(next).roles;
  const before = readRoles(text).roles;
  if (
    back === null ||
    before === null ||
    !labels.every((l) => back.speakers.some((s) => s.key === labelKey(l))) ||
    back.speakers.length !== before.speakers.length + labels.length ||
    back.names.length !== before.names.length ||
    back.notSpeakers.length !== before.notSpeakers.length
  ) {
    return 0;
  }
  await writeOwnFile(file, next, 'replace', ROLES_PATH);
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
  if (ownId !== undefined && !SOURCE_ID.test(ownId)) {
    throw new Refusal(
      'source-id-invalid',
      '--source-id is 1–64 letters, digits and . _ : -, starting with a letter or digit (as derived.from takes it)',
    );
  }
  const ws = workspaceOf(values.workspace);
  const input = transcriptPath(ws, positionals[0] ?? '');
  if (input.below === 'roles.yaml' || input.below.split('/').some((x) => x.startsWith('.'))) {
    throw new Refusal(
      'not-a-transcript',
      'transcripts/roles.yaml, the canary and hidden files are no transcripts: name the transcript file',
    );
  }
  const byName = refusalByName(input.below);
  if (byName !== null) throw new Refusal(byName, DECODE_MESSAGES[byName]);
  const roles = await loadRoles(ws);
  if (roles.roles !== null && namedIn(input.below, roles.roles)) {
    throw new Refusal(
      'name-in-file-name',
      "the transcript's file name (or a folder below transcripts/) holds a name of transcripts/roles.yaml: rename it (e.g. 2026-10-27-lager.vtt)",
    );
  }
  if (ownId !== undefined && roles.roles !== null && namedIn(ownId, roles.roles)) {
    throw new Refusal('source-id-invalid', '--source-id holds a name of transcripts/roles.yaml');
  }
  const read = await readOwnFile(input.absolute, PREP_LIMITS.inputBytes, 'the transcript', true);
  const decoded = decodeTranscript(read.bytes);
  if (decoded.refusal !== undefined) {
    throw new Refusal(decoded.refusal, DECODE_MESSAGES[decoded.refusal]);
  }
  const sourceId = ownId ?? `src-${read.sha256.slice(0, 12)}`;
  const named = /^(\d{4}-\d{2}-\d{2})/u.exec(path.basename(input.below))?.[1];
  const date = values.date ?? (named !== undefined && isDate(named) ? named : null);

  const outcome = prepare({
    text: decoded.text,
    inputSha256: read.sha256,
    format: given,
    // own minutes live in transcripts/notes/: there `auto` means notes, unless the file is WebVTT
    notesFolder: input.below.startsWith('notes/'),
    roles: roles.roles,
    sourceId,
    date,
  });
  if (outcome.kind === 'unmapped') {
    const added = await addSpeakers(ws, roles.text, outcome.labels.map(cleanLabel));
    const n = outcome.labels.length + outcome.roleless.length;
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

  // (folders checked first, created only when the files are written)
  const dir = path.join(ws, INTERVIEWS, sourceId);
  const existing = await ownFolder(ws, [INTERVIEWS, sourceId], false);
  let rewritten = false;
  if (existing !== null) {
    const recordFile = path.join(dir, 'transcript.json');
    const taken = () =>
      new Refusal(
        'source-id-taken',
        `interviews/${sourceId}/ holds another transcript: name another --source-id`,
        { sourceId },
      );
    if (lstatSync(recordFile, { throwIfNoEntry: false }) === undefined) {
      if ((await readdir(dir)).length > 0) throw taken();
    } else {
      const known = decodeUtf8(
        (
          await readOwnFile(
            recordFile,
            64 * 1024 * 1024,
            `interviews/${sourceId}/transcript.json`,
            false,
          )
        ).bytes,
      );
      type Known = { format?: unknown; inputSha256?: unknown; segmentation?: unknown } | null;
      let record: Known;
      try {
        record = JSON.parse(known ?? '') as Known;
      } catch {
        record = null;
      }
      if (record?.format !== TRANSCRIPT_FORMAT || record.inputSha256 !== read.sha256) throw taken();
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
  }
  await ownFolder(ws, [INTERVIEWS, sourceId], true);
  const written: string[] = [];
  for (const [name, content] of [
    ['transcript.md', renderTranscriptMd(prepared)],
    ['transcript.json', renderTranscriptJson(prepared)],
    ['prep.json', renderPrepJson(prepared)],
  ] as const) {
    const file = path.join(dir, name);
    const there = lstatSync(file, { throwIfNoEntry: false }) !== undefined;
    await writeOwnFile(file, content, there ? 'replace' : 'new', `interviews/${sourceId}/${name}`);
    written.push(file);
  }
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
  const ws = workspaceOf(values.workspace);
  const roles = await loadRoles(ws);
  if (roles.roles === null) {
    throw new Refusal(
      'roles-missing',
      `${ROLES_PATH} does not exist: there is no name list to scan against`,
    );
  }
  const { terms, warnings: termWarnings } = buildTerms(roles.roles);
  const index = new TermIndex(terms);
  // the role file's names the scan cannot see alone (a part of two letters, an unclear label)
  const blind = termWarnings.filter(
    (w) => w.code === 'part-short' || w.code === 'label-name-unclear',
  );
  const warnings = blind.length === 0 ? {} : { warnings: capped(blind, 30) };
  const result = await runScan(ws, positionals, index);
  if (result.findings.length > 0) {
    print({ clean: false, files: result.files.length, findings: result.findings, ...warnings });
    process.exitCode = 1;
    return;
  }
  const record = await writeScanRecord(ws, result.files);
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
    const code = (err as NodeJS.ErrnoException | null)?.code;
    print({
      refused: 'failed',
      message: `unexpected ${err instanceof Error ? err.name : 'error'}${typeof code === 'string' ? ` (${code})` : ''}`,
    });
    process.exitCode = 1;
  },
);
