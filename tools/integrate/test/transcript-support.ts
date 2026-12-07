// Shared fixtures and helpers of the transcript pre-processor's tests (M6 S6 step 3).
import { execFile } from 'node:child_process';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

import { buildTerms } from '../src/transcript/names.ts';
import { Masker } from '../src/transcript/mask.ts';
import { readRoles, type Roles } from '../src/transcript/roles.ts';
import { rolesHmac } from '../src/transcript/scan.ts';

import { PACKAGE_ROOT, tempDir } from './support.ts';

/** The synthetic transcripts (test/fixtures/transcript/README.md). */
export const TRANSCRIPT_FIXTURES = path.join(PACKAGE_ROOT, 'test/fixtures/transcript');
/** The fixtures' `transcripts/` folder, as a workspace holds it. */
export const FIXTURE_TRANSCRIPTS = path.join(TRANSCRIPT_FIXTURES, 'transcripts');
/** The golden prepared transcripts. */
export const PREPARED_GOLDENS = path.join(TRANSCRIPT_FIXTURES, 'prepared');

export const PREP_ENTRY = path.join(PACKAGE_ROOT, 'src/cli/transcript-prep.ts');

/**
 * One conversation in five shapes (Teams VTT, Zoom VTT, `[hh:mm:ss] Name: text`, speaker lines,
 * Teams' older text export with `h:m:s.t --> …` lines).
 */
export const CONVERSATION = [
  '2026-10-27-lager.vtt',
  '2026-10-27-lager-zoom.vtt',
  '2026-10-27-lager.txt',
  '2026-10-27-lager-speakerlines.txt',
  '2026-10-27-lager-teams-old.txt',
] as const;
export const NOTES_FILE = 'notes/2026-10-28-controlling.txt';

/** The fixtures' fixed key (`transcripts/.analyzr-key`: the bytes 0…31), so the goldens hold. */
export const FIXTURE_KEY = new Uint8Array(32).map((_, i) => i);

/** The HMAC of the fixtures' role file under their key, as a scan record names it (`roles`). */
export const FIXTURE_ROLES_HMAC = rolesHmac(
  FIXTURE_KEY,
  await readFile(path.join(FIXTURE_TRANSCRIPTS, 'roles.yaml'), 'utf8'),
);

/** The golden runs: the prepared folder's name, the input below transcripts/, the options. */
export const GOLDEN_PREPS: readonly { name: string; input: string; args: readonly string[] }[] = [
  {
    name: 'src-2026-10-27-01',
    input: '2026-10-27-lager.vtt',
    args: ['--source-id', 'src-2026-10-27-01'],
  },
  {
    name: 'src-2026-10-28-01',
    input: NOTES_FILE,
    args: ['--format', 'notes', '--source-id', 'src-2026-10-28-01'],
  },
];

/**
 * Everything of the fixtures that must never leave the script: the people's names (whole words,
 * capitalised or in capitals: „max. 3 Tage“ and „zum Beispiel“ stay) and their contact data.
 * Not in the list: the known limits the fixtures pin as unmasked (the first name „Klaus“, the
 * sick-leave remark).
 */
export const SECRETS: readonly RegExp[] = [
  /\bErika\b/u,
  /\bMustermann/u,
  /\bMax\b/u,
  /\bJana\b/u,
  /\bBeispiel\b(?<!zum Beispiel)/u,
  /\bEri\b/u,
  /\bKowalski\b/u,
  /\bERIKA/u,
  /\bMUSTERMANN/u,
  /\bMAX\b/u,
  /\bJANA\b/u,
  /\bBEISPIEL\b/u,
  /lager@nordwind-handel\.example/u,
  /erika punkt mustermann/iu,
  /030 23125 00\d/u,
  /Durchwahl 215/u,
  /DE89 3704/u,
  /DE12 3704/u,
  /Speicherstraße/u,
  /26721/u,
  /8000123456/u,
  /4711/u,
  /Projekt Falke/u,
];

/**
 * The secrets `text` holds (none, for any output of the script); invisible format characters are
 * removed first, so „Ja\u200bna“ counts as „Jana“.
 */
export const secretsIn = (text: string): string[] => {
  const visible = text.replace(/\p{Cf}/gu, '');
  return SECRETS.filter((re) => re.test(visible)).map((re) => re.source);
};

export interface TranscriptWorkspace {
  ws: string;
  transcripts: string;
  interviews: string;
  /** A file below the workspace's transcripts/. */
  input: (name: string) => string;
}

/**
 * A workspace (analyzr-workspace.json) with a copy of the fixtures' transcripts/ (the
 * conversation, the notes, roles.yaml and the fixed key; `roles: false` leaves the role file out).
 */
export async function transcriptWorkspace(
  options: { roles?: boolean } = {},
): Promise<TranscriptWorkspace> {
  const ws = path.join(await tempDir(), 'kunde');
  await mkdir(ws, { recursive: true });
  await writeFile(
    path.join(ws, 'analyzr-workspace.json'),
    `${JSON.stringify({ format: 'analyzr-workspace/1', project: { key: 'nordwind-handel', name: 'Nordwind Handel GmbH' } }, null, 2)}\n`,
  );
  const transcripts = path.join(ws, 'transcripts');
  await cp(FIXTURE_TRANSCRIPTS, transcripts, {
    recursive: true,
    filter: (src) => options.roles !== false || path.basename(src) !== 'roles.yaml',
  });
  return {
    ws,
    transcripts,
    interviews: path.join(ws, 'interviews'),
    input: (name) => path.join(transcripts, name),
  };
}

const run = promisify(execFile);

export interface Ran {
  code: number;
  stdout: string;
  stderr: string;
  json: Record<string, unknown>;
}

/**
 * Runs transcript-prep (default: from source) with Node; the exit code instead of a throw. The
 * environment holds only PATH (and `env`); a run that hangs (a pipe opened blocking) is killed
 * after 15 s, so a regression fails the test instead of leaving a process behind.
 */
export async function transcriptPrep(
  args: readonly string[],
  options: { cwd?: string; script?: string; env?: Record<string, string> } = {},
): Promise<Ran> {
  let out: Omit<Ran, 'json'>;
  try {
    const { stdout, stderr } = await run(
      process.execPath,
      [options.script ?? PREP_ENTRY, ...args],
      {
        cwd: options.cwd ?? PACKAGE_ROOT,
        env: { PATH: process.env['PATH'] ?? '', ...options.env },
        timeout: 15_000,
        killSignal: 'SIGKILL',
      },
    );
    out = { code: 0, stdout, stderr };
  } catch (err) {
    const e = err as { code?: number; stdout?: string; stderr?: string };
    out = { code: e.code ?? -1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(out.stdout) as Record<string, unknown>;
  } catch {
    json = {};
  }
  return { ...out, json };
}

/** A role file's text read and checked (throws on problems). */
export function roles(text: string): Roles {
  const read = readRoles(text);
  if (read.roles === null) throw new Error(JSON.stringify(read.errors));
  return read.roles;
}

/** The roles of the fixtures' conversation as a YAML text. */
export const FIXTURE_ROLES = `format: analyzr-roles/1
speakers:
  "Interview (Miragon)":
    role: Moderation
    parts: false
  "Erika Mustermann (Nordwind Handel GmbH)":
    role: Lagerleitung
    names: [Eri]
  "Max Mustermann":
    role: Disposition
names:
  - { name: Jana Beispiel, role: Inventurleitung }
notSpeakers: [Wichtig]
mask: [Projekt Falke]
`;

/** `text` masked with the role file `yaml` (default: the fixtures'). */
export function masked(text: string, yaml = FIXTURE_ROLES): string {
  const r = roles(yaml);
  const spans = new Masker(buildTerms(r, text).terms, { plainStrong: true }).mask(text);
  let out = '';
  let at = 0;
  for (const s of spans) {
    out += text.slice(at, s.start) + s.token;
    at = s.end;
  }
  return out + text.slice(at);
}
