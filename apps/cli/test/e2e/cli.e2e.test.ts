/**
 * End to end: a real analyzr server (child process, real libraries, PostgreSQL
 * 17) driven by the CLI — `analyzr seed`, `import`, `token`, `status` — and
 * `analyzr mcp` spawned as a child process the way Claude Desktop starts it,
 * spoken to over stdio with the official SDK client (initialize, tools/list,
 * tools/call list_processes) in the 2025-11-25 and the 2026-07-28 revision,
 * `analyzr value-chain push|pull` with the golden dev chain, `analyzr seed
 * --value-chains` (M4 S4), `analyzr questions` on the seeded chain project
 * (M6 S4), `analyzr questions answer` (one note, a held relation's note,
 * the CSV round trip; M6 S5a, notes since S5c-1), `analyzr questions
 * outside|link|place` (M6 S5c-1: targets by ref, model key and process name,
 * an accepted proposal, placements on a step and on `@outside`, the outside
 * mark and its withdrawal, an S5a sheet), `analyzr models amend|pull`,
 * `analyzr questions amend` and `analyzr amendments list|export|withdraw` (M6
 * S5c-2: amended and uploaded revisions, re-imports with a conflict and
 * „Meine Ergänzung behalten“, the change list, withdrawals), and the import hygiene of M6 S1 (`.xml`,
 * skipped plain XML and sidecars, extractor warnings, the waiting tasks) with
 * `analyzr models list|requeue|delete`, and the manifest of M6 S2a (the
 * integrate plugin's golden bundle under its pinned keys, `analyzr models
 * external-ids`, unchanged bytes, the import warnings), with the identities
 * unchanged bytes record since M6 S2b follow-up step 5 (moved folders), and the integrate
 * plugin's bundled scripts of M6 S3c: a converter run, the spec bundles and their import with
 * the plugin's `analyzr.mjs` against the checkout's `analyzr` (done-when D3 (d) and D4), its
 * interview guide of M6 S6 (`analyzr-interview.mjs` on the seeded project's open questions as the
 * CLI lists them and as the web exports them, done-when D1), and its interview-facts path of S6
 * step 4 (plugin 0.1.7): `transcript-prep.mjs` guard, prep and scan on the synthetic interview,
 * the facts check with the interviewee's summary and the answers CSV, whose dry run with the
 * plugin's `analyzr.mjs` records every row (S6 done-when D3), and the drafts as told planned to
 * `interview/…`, bundled derived as-told, previewed with `analyzr-read.mjs` and imported, a second
 * interview updating its draft (S6 done-when D4), with no name of the fixtures in any output.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { promisify } from 'node:util';

import { extractFacts } from '@analyzr/bpmn-facts';
import { ImportManifest, readAnswerSheet } from '@analyzr/contracts';
import { runRules } from '@analyzr/relations';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { pairsToJudgeText } from '../../src/commands/import.ts';
import type { Status } from '../../src/commands/status.ts';
import type { CliIo } from '../../src/io.ts';
import { CLI_MAIN } from '../../src/cli-main.ts';
import { nodeCommand } from '../../src/core-program.ts';
import { runCli } from '../../src/program.ts';
import { tempDir } from '../support/io.ts';
import { REPO_ROOT, cleanEnv, createDatabase, startServer, type RunningServer } from './server.ts';

/**
 * A landscape of `eval/reports/candidates.json`: counts and computed findings
 * for a dev landscape; a holdout landscape shows only its gate status and
 * headline ranges there (eval/README.md, holdout hygiene).
 */
type ReportCounts = { name: string } & (
  | {
      split: 'dev';
      counts: { models: number; rules: { accepted: number; proposed: number } };
      findings: { kind: string; computed: string[] }[];
    }
  | { split: 'holdout' }
);

/** What `analyzr seed` must store for a landscape: models, rule relations and findings per kind. */
interface SeedCounts {
  models: number;
  rules: { accepted: number; proposed: number };
  findings: Record<string, number>;
}

const FINDING_KINDS = [
  'unresolved-call',
  'dynamic-call',
  'duplicate-process-id',
  'dangling-throw',
  'unmatched-catch',
];

let db: { url: string; drop: () => Promise<void> };
let dir: string;
let keyFile: string;
let server: RunningServer;
let report: ReportCounts[];
let agentSecret: string;
const clients: Client[] = [];

beforeAll(async () => {
  dir = await tempDir('analyzr-e2e-');
  keyFile = path.join(dir, 'state', 'analyzr', 'owner-key');
  db = await createDatabase();
  server = await startServer({ databaseUrl: db.url, ownerKeyFile: keyFile });
  const json = await readFile(path.join(REPO_ROOT, 'eval/reports/candidates.json'), 'utf8');
  report = (JSON.parse(json) as { landscapes: ReportCounts[] }).landscapes;
});

afterAll(async () => {
  for (const c of clients) await c.close().catch(() => {});
  await server?.stop();
  await db?.drop();
  await rm(dir, { recursive: true, force: true });
});

/** Runs the CLI in-process against the server with real fetch. */
async function analyzr(argv: string[], env: Record<string, string> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const io: CliIo = {
    stdout: (t) => out.push(t),
    stderr: (t) => err.push(t),
    env: { ANALYZR_URL: server.url, ANALYZR_OWNER_KEY_FILE: keyFile, ...env },
    fetch: globalThis.fetch,
    cwd: dir,
    home: dir,
    stdin: new PassThrough(),
    stdoutStream: new PassThrough(),
  };
  const code = await runCli(argv, io);
  return { code, out: out.join(''), err: err.join('') };
}

/**
 * What `analyzr seed` must store for `landscape`: eval:candidates' counts (one
 * finding per computed entry: per ref, duplicate ids per group) for a dev
 * landscape; for the holdout, which candidates.json shows without them, the
 * same numbers from the libraries over its corpus models, as eval:candidates
 * and the server compute them.
 */
async function expectedSeed(landscape: string): Promise<SeedCounts> {
  const entry = report.find((l) => l.name === landscape);
  if (!entry) throw new Error(`${landscape} missing in eval/reports/candidates.json`);
  if (entry.split === 'dev') {
    return {
      models: entry.counts.models,
      rules: entry.counts.rules,
      findings: Object.fromEntries(entry.findings.map((f) => [f.kind, f.computed.length])),
    };
  }
  const dir = path.join(REPO_ROOT, 'eval/corpus', landscape, 'models');
  const files = (await readdir(dir, { recursive: true }))
    .map((e) => e.split(path.sep).join('/'))
    .filter((e) => e.endsWith('.bpmn'))
    .sort();
  const models = [];
  for (const f of files) {
    const modelKey = f.slice(0, -'.bpmn'.length);
    const r = await extractFacts(new Uint8Array(await readFile(path.join(dir, f))), { modelKey });
    models.push({
      modelKey,
      factsVersion: r.factsVersion,
      processes: r.processes,
      facts: r.facts,
      messageFlows: r.messageFlows,
    });
  }
  const rules = runRules({ models });
  const accepted = rules.relations.filter((r) => r.status === 'accepted').length;
  return {
    models: models.length,
    rules: { accepted, proposed: rules.relations.length - accepted },
    findings: Object.fromEntries(
      FINDING_KINDS.map((kind) => [kind, rules.findings.filter((f) => f.kind === kind).length]),
    ),
  };
}

async function status(env: Record<string, string> = {}): Promise<Status> {
  const r = await analyzr(['status', '--json'], env);
  expect(r.err).toBe('');
  expect(r.code).toBe(0);
  return JSON.parse(r.out) as Status;
}

describe('the server', () => {
  it('created the owner key file on first start, readable only by its user', async () => {
    expect(server.output()).toContain(`owner key: ${keyFile} (created`);
    expect(server.output()).not.toMatch(/analyzr_ok_/);
    const key = (await readFile(keyFile, 'utf8')).trim();
    expect(key).toMatch(/^analyzr_ok_/);
  });

  it('answers analyzr health', async () => {
    const r = await analyzr(['health']);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out)).toMatchObject({ status: 'ok', db: 'ok' });
  });
});

describe('analyzr seed', () => {
  it('creates both scored landscapes with the counts of eval:candidates', async () => {
    const r = await analyzr(['seed']);
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    expect(r.out).toContain('nordwind-handel (Nordwind Handel GmbH): project created');
    expect(r.out).toContain('stadtwerke-auental (Stadtwerke Auental): project created');

    const s = await status();
    expect(s.me).toMatchObject({ handle: 'owner', clientId: 'analyzr-cli' });
    expect(s.projects.map((p) => p.key)).toEqual(['nordwind-handel', 'stadtwerke-auental']);
    for (const p of s.projects) {
      const expected = await expectedSeed(p.key);
      expect(p.models).toBe(expected.models);
      expect(p.stages).toEqual({ waiting_for_agent: expected.models });
      // S2b follow-up step 3b: every model waits, so the agents' first run has pairs to judge
      if (p.key === 'nordwind-handel') expect(p.pairsToJudge).toBeGreaterThan(0);
      expect(p.relations).toEqual(expected.rules);
      expect(p.endpointIssues).toBe(0);
      for (const [kind, n] of Object.entries(expected.findings)) {
        expect(p.findings[kind] ?? 0, `${p.key} ${kind}`).toBe(n);
      }
    }
  });

  it('is idempotent: a second run changes nothing', async () => {
    const before = await status();
    const r = await analyzr(['seed', '--json']);
    expect(r.code).toBe(0);
    const results = JSON.parse(r.out) as {
      created: boolean;
      import: { counts: { created: number; revised: number; unchanged: number; failed: number } };
    }[];
    for (const x of results) {
      expect(x.created).toBe(false);
      expect(x.import.counts.created + x.import.counts.revised + x.import.counts.failed).toBe(0);
    }
    expect((await status()).projects.map((p) => p.seq)).toEqual(before.projects.map((p) => p.seq));
  });

  it('--project seeds a fresh project per live run; its token carries --token-name', async () => {
    const r = await analyzr([
      'seed',
      '_sample',
      '--project',
      'sample-run-1',
      '--issue-tokens',
      '--token-name',
      'claude-code-1',
      '--json',
    ]);
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    const [result] = JSON.parse(r.out) as [
      {
        token: { secret: string };
        import: { files: Record<string, unknown>[]; counts: Record<string, number> };
      },
    ];
    // M6 S1 keeps the seed JSON of the corpus byte-identical: no `skipped`, no `warnings`.
    expect(Object.keys(result.import)).toEqual(['project', 'files', 'counts']);
    expect(Object.keys(result.import.counts)).toEqual([
      'created',
      'revised',
      'unchanged',
      'failed',
    ]);
    expect(result.import.files).toHaveLength(3);
    for (const f of result.import.files) {
      expect(Object.keys(f)).toEqual(['path', 'modelKey', 'outcome', 'problem']);
    }
    expect(r.out).not.toContain('"skipped"');
    expect(r.out).not.toContain('"warning');
    expect(result).toMatchObject({
      project: 'sample-run-1',
      landscape: 'sample',
      name: 'sample (sample-run-1)',
      created: true,
      models: 3,
      token: { name: 'claude-code-1' },
    });
    // The token's handle is what eval:live records as the agent.
    const asAgent = await status({ ANALYZR_TOKEN: result.token.secret });
    expect(asAgent.me).toMatchObject({ kind: 'service', handle: 'agent:claude-code-1' });
    expect(asAgent.projects.map((p) => p.key)).toEqual(['sample-run-1']);

    // A second run under the same key is refused before anything changes.
    const before = (await status()).projects.find((p) => p.key === 'sample-run-1');
    const again = await analyzr([
      'seed',
      'nordwind-handel',
      '--project',
      'sample-run-1',
      '--issue-tokens',
    ]);
    expect(again.code).toBe(1);
    expect(again.err).toContain('project sample-run-1 already exists');
    const after = (await status()).projects.find((p) => p.key === 'sample-run-1');
    expect(after).toMatchObject({ models: 3, seq: before?.seq });
    const tokens = await analyzr(['token', 'list', '-p', 'sample-run-1', '--json']);
    expect((JSON.parse(tokens.out) as unknown[]).length).toBe(1);
  });
});

describe('analyzr seed --value-chains', () => {
  it('seeds the golden dev chain without placements; the rule tier proposes its four key placements', async () => {
    const r = await analyzr([
      'seed',
      'nordwind-handel',
      '--project',
      'vc-seed',
      '--value-chains',
      '--json',
    ]);
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    const [result] = JSON.parse(r.out) as [Record<string, unknown>];
    expect(result).toMatchObject({
      project: 'vc-seed',
      landscape: 'nordwind-handel',
      models: 31,
      valueChain: { outcome: 'created', rev: 1 },
      token: null,
    });
    const ownerKey = (await readFile(keyFile, 'utf8')).trim();
    const res = await fetch(
      `${server.url}/api/v1/projects/vc-seed/value-chains/main/placements?limit=200`,
      { headers: { authorization: `Bearer ${ownerKey}` } },
    );
    expect(res.status).toBe(200);
    const page = (await res.json()) as {
      items: { elementId: string; process: string; status: string; source: string; tier: string }[];
    };
    expect(page.items.map((p) => [p.elementId, p.process])).toEqual([
      ['step-mahnwesen', 'finanzen/mahnwesen#Process_Mahnwesen'],
      ['step-rechnungsstellung', 'finanzen/rechnungsstellung#Process_Rechnungsstellung'],
      ['step-wareneingang', 'lager/wareneingang#Process_Wareneingang'],
      ['step-zahlungseingang', 'finanzen/zahlungseingang#Process_Zahlungseingang'],
    ]);
    for (const p of page.items) {
      expect(p).toMatchObject({ status: 'proposed', source: 'rule', tier: 'key' });
    }
    // Creating the chain queued its placement task: a requeue finds it open.
    const requeued = await analyzr(['value-chain', 'requeue', '-p', 'vc-seed', '--json']);
    expect(requeued.err).toBe('');
    expect(requeued.code).toBe(0);
    expect(JSON.parse(requeued.out)).toMatchObject({
      outcome: 'open',
      taskId: expect.stringMatching(/^ana_/) as unknown,
    });
  });
});

describe('analyzr questions (M6 S4)', () => {
  // vc-seed as `seed --value-chains` left it: nordwind-handel, the golden chain, no agent yet.
  const SEEDED = {
    'process-without-step': 32,
    'step-without-process': 12,
    'message-partner-missing': 9,
    'black-box-partner': 6,
    'call-target-dynamic': 2,
    'call-target-unknown': 2,
    'duplicate-process-id': 1,
  };

  it('lists, filters and exports the open questions with a read-only token', async () => {
    const token = await analyzr([
      'token',
      'create',
      '-p',
      'vc-seed',
      '--name',
      'questions-e2e',
      '--scopes',
      'analyzr:read',
      '--json',
    ]);
    const reader = { ANALYZR_TOKEN: (JSON.parse(token.out) as { secret: string }).secret };

    const listed = await analyzr(['questions', '-p', 'vc-seed', '--format', 'json'], reader);
    expect(listed.err).toBe('');
    expect(listed.code).toBe(0);
    const items = JSON.parse(listed.out) as {
      id: string;
      kind: string;
      source: string;
      group: string;
      unlocks: number;
      modelKeys: string[];
      actions: {
        type: string;
        primary: boolean;
        label: string;
        suggested?: string[];
        proposals?: unknown[];
      }[];
    }[];
    const byKind: Record<string, number> = {};
    for (const q of items) byKind[q.kind] = (byKind[q.kind] ?? 0) + 1;
    expect(byKind).toEqual(SEEDED);
    expect(new Set(items.map((q) => q.id)).size).toBe(64);
    // The other questions first, then the value chain findings (owner answer 2026-10-16),
    // each by unlocks.
    const chain = items.map((q) => q.source === 'value-chain-finding');
    expect(chain).toEqual([...chain].sort((a, b) => Number(a) - Number(b)));
    for (const group of [false, true]) {
      const unlocks = items.filter((_, i) => chain[i] === group).map((q) => q.unlocks);
      expect(unlocks).toEqual([...unlocks].sort((a, b) => b - a));
    }

    const table = await analyzr(['questions', '-p', 'vc-seed'], reader);
    expect(table.code).toBe(0);
    // UX2a: the groups; the rule tier's placement proposals wait on the chain.
    expect(table.out).toContain(
      'vc-seed: 64 open questions (process-without-step 32, step-without-process 12, message-partner-missing 9, black-box-partner 6, call-target-dynamic 2, call-target-unknown 2, duplicate-process-id 1); groups: ask 58, proposal 6\n',
    );
    const ask = items.filter((q) => q.group === 'ask');
    expect(ask).toHaveLength(58);
    const onlyAsk = await analyzr(
      ['questions', '-p', 'vc-seed', '--group', 'ask', '--format', 'json'],
      reader,
    );
    expect((JSON.parse(onlyAsk.out) as { id: string }[]).map((q) => q.id)).toEqual(
      ask.map((q) => q.id),
    );
    // One line per question, under it one per action with suggested targets and one per
    // proposal a link to them accepts (M6 S5c-1).
    const suggested = items.flatMap((q) => q.actions.filter((a) => (a.suggested ?? []).length > 0));
    const proposals = suggested.flatMap((a) => a.proposals ?? []);
    expect(table.out.split('\n')).toHaveLength(64 + 3 + suggested.length + proposals.length);
    expect(table.out.split('\n')[0]).toMatch(/ {2}action +subject: question$/);
    for (const q of items) {
      const primary = q.actions.find((a) => a.primary);
      if (!primary) throw new Error(`${q.id} (${q.kind}) has no primary action`);
      expect(table.out).toMatch(
        new RegExp(`\\n {2}${q.id} .* ${primary.label} \\(${primary.type}\\) `),
      );
    }

    const finanzen = await analyzr(
      ['questions', '-p', 'vc-seed', '--model', 'finanzen', '--format', 'json'],
      reader,
    );
    const inFinanzen = JSON.parse(finanzen.out) as { modelKeys: string[] }[];
    expect(inFinanzen.length).toBeGreaterThan(0);
    expect(inFinanzen.length).toBeLessThan(64);
    for (const q of inFinanzen) {
      expect(q.modelKeys.some((k) => k.startsWith('finanzen/'))).toBe(true);
    }

    // The CSV export, verbatim: byte order mark, the header, one row per question to
    // clarify (UX2a: the export's default group `ask`), under the old file name.
    const csvFile = path.join(dir, 'offene-fragen.csv');
    const csv = await analyzr(
      ['questions', '-p', 'vc-seed', '--format', 'csv', '-o', csvFile],
      reader,
    );
    expect(csv.err).toBe('');
    expect(csv.code).toBe(0);
    expect(csv.out).toBe(`wrote the open questions of vc-seed to ${csvFile}\n`);
    const bytes = await readFile(csvFile);
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = bytes.toString('utf8');
    expect(text).toMatch(/^\uFEFF"id";"Art";"Frage";"Ansprechpartner";"Antwort"\r\n/);
    expect([...text.matchAll(/\r\n"(q-[0-9a-f]{16})";/g)].map((m) => m[1])).toEqual(
      ask.map((q) => q.id),
    );

    // One sheet per contact hint: the folder `finanzen`, exactly.
    const forFinanzen = await analyzr(
      ['questions', '-p', 'vc-seed', '--ask-who', 'finanzen', '--format', 'csv'],
      reader,
    );
    expect(forFinanzen.err).toBe('');
    expect(forFinanzen.code).toBe(0);
    const askedIds = [...forFinanzen.out.matchAll(/\r\n"(q-[0-9a-f]{16})";/g)].map((m) => m[1]);
    const expectedIds = (
      JSON.parse(
        (
          await analyzr(
            ['questions', '-p', 'vc-seed', '--ask-who', 'finanzen', '--format', 'json'],
            reader,
          )
        ).out,
      ) as { id: string; group: string; askWho: { folder: string | null } }[]
    ).flatMap((q) => {
      expect(q.askWho.folder).toBe('finanzen');
      return q.group === 'ask' ? [q.id] : [];
    });
    expect(expectedIds.length).toBeGreaterThan(0);
    expect(askedIds).toEqual(expectedIds);

    // The Markdown export of one kind: its filter line and one heading per question.
    const md = await analyzr(
      ['questions', '-p', 'vc-seed', '--kind', 'black-box-partner', '--format', 'md'],
      reader,
    );
    expect(md.code).toBe(0);
    expect(md.out).toMatch(/^# Offene Fragen: /);
    expect(md.out).toContain('Filter: Art „Pool ohne Prozess“.');
    expect(md.out.match(/^### \d+\. Pool ohne Prozess: Pool in „/gm)).toHaveLength(6);
    // For the customer: a date, the id only as an HTML comment.
    expect(md.out).toMatch(/\nStand \d{2}\.\d{2}\.\d{4}: 6 offene Fragen/);
    expect(md.out.match(/^<!-- q-[0-9a-f]{16} -->$/gm)).toHaveLength(6);
    expect(md.out).not.toMatch(/Kennung|Ereignis \d|Participant_/);
  });
});

describe('analyzr questions answer (M6 S5a)', () => {
  const P = 'answers-e2e';

  interface Item {
    id: string;
    kind: string;
    subject: { type: string; id: string };
    state: string;
  }
  interface SheetOutcome {
    dryRun: boolean;
    counts: Record<string, number>;
    rows: { row: number; id: string; outcome: string; reason?: string }[];
  }

  async function owner(pathname: string, init: RequestInit = {}): Promise<Response> {
    const ownerKey = (await readFile(keyFile, 'utf8')).trim();
    return fetch(`${server.url}/api/v1/projects/${P}${pathname}`, {
      ...init,
      headers: {
        authorization: `Bearer ${ownerKey}`,
        'content-type': 'application/json',
        ...init.headers,
      },
    });
  }

  async function list(...flags: string[]): Promise<Item[]> {
    const r = await analyzr(['questions', '-p', P, '--format', 'json', ...flags]);
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    return JSON.parse(r.out) as Item[];
  }

  /** The sheet with `answer` in the row of `id` (the five-column export leaves it empty). */
  function fill(sheet: string, id: string, answer: string): string {
    const start = sheet.indexOf(`\r\n"${id}";`);
    expect(start).toBeGreaterThan(0);
    const end = sheet.indexOf(';""\r\n', start);
    return `${sheet.slice(0, end)};"${answer}"${sheet.slice(end + ';""'.length)}`;
  }

  it('answers one question, a held relation as a note on it, and a filled-in sheet', async () => {
    const seeded = await analyzr(['seed', 'nordwind-handel', '--project', P, '--json']);
    expect(seeded.err).toBe('');
    expect(seeded.code).toBe(0);

    // A held relation is a question whose answer lands as a human note on the relation.
    const proposed = (await (await owner('/relations?status=proposed&limit=200')).json()) as {
      items: { id: string }[];
    };
    const relation = proposed.items[0];
    if (!relation) throw new Error('the rule tier proposed no relation');
    const hold = await owner(`/relations/${relation.id}/decision`, {
      method: 'POST',
      body: JSON.stringify({
        verdict: 'hold',
        note: 'Mit dem Fachbereich klären.',
        question: 'Gilt diese Verbindung immer?',
      }),
    });
    expect(hold.status).toBe(200);
    const before = await list();
    const held = before.find((q) => q.kind === 'held' && q.subject.id === relation.id);
    const partner = before.find((q) => q.kind === 'black-box-partner');
    if (!held || !partner) throw new Error('no held relation or black-box partner to answer');
    expect(before.every((q) => q.state === 'open')).toBe(true);

    // Agents never answer: the CLI refuses the token before any request.
    const token = await analyzr(['token', 'create', '-p', P, '--name', 'answers', '--json']);
    const agent = { ANALYZR_TOKEN: (JSON.parse(token.out) as { secret: string }).secret };
    const refused = await analyzr(
      ['questions', 'answer', held.id, '-p', P, '--text', 'Ja.'],
      agent,
    );
    expect(refused.code).toBe(1);
    expect(refused.err).toContain('only humans answer open questions');
    expect(await list('--state', 'answered')).toEqual([]);

    // One answer on the held relation: a human note on it; the item stays open (M6 S5c-1:
    // a note informs, only an outside mark makes an item answered).
    const one = await analyzr([
      'questions',
      'answer',
      held.id,
      '-p',
      P,
      '--text',
      ' Ja, immer. ',
      '--json',
    ]);
    expect(one.err).toBe('');
    expect(one.code).toBe(0);
    const recorded = JSON.parse(one.out) as {
      result: string;
      answer: { kind: string; target: string; text: string; note: { assertionId: string } };
      question: { id: string; state: string };
    };
    expect(recorded).toMatchObject({
      result: 'recorded',
      answer: {
        kind: 'answer',
        target: 'relation-note',
        text: 'Ja, immer.',
        note: { type: 'relation', subjectId: relation.id },
      },
      question: { id: held.id, state: 'open' },
      warnings: [],
    });
    const timeline = (await (await owner(`/relations/${relation.id}/assertions`)).json()) as {
      items: { id: string; kind: string; sourceKind: string; rationale: string }[];
    };
    expect(timeline.items.at(-1)).toMatchObject({
      id: recorded.answer.note.assertionId,
      kind: 'note',
      sourceKind: 'human',
      rationale: 'Ja, immer.',
    });
    const again = await analyzr(['questions', 'answer', held.id, '-p', P, '--text', 'Ja, immer.']);
    expect(again.code).toBe(0);
    expect(again.out).toContain(
      `${P}: note on ${held.id} unchanged: the latest note says the same`,
    );

    // A subject answer stays with the question; the personal-data check warns, never blocks.
    const text = 'Die Hausbank, Kontakt max.muster@example.org';
    const kept = await analyzr(['questions', 'answer', partner.id, '-p', P, '--text', text]);
    expect(kept.err).toBe('');
    expect(kept.code).toBe(0);
    expect(kept.out).toMatch(
      new RegExp(`^${P}: note on ${partner.id} recorded, kept with the question\\n`),
    );
    expect(kept.out).toContain(
      `  warning: the note probably contains an e-mail address (characters ${text.indexOf('max') + 1}–${text.length})\n`,
    );
    // The answer kinds are gone (M6 S5c-1): the outside mark is an action of its own.
    const kinded = await analyzr([
      'questions',
      'answer',
      partner.id,
      '-p',
      P,
      '--text',
      'x',
      '--kind',
      'ausserhalb',
    ]);
    expect(kinded.code).toBe(1);
    expect(kinded.err).toContain(
      `--kind is gone since M6 S5c-1: every answer is a note, so drop it; to mark a question outside the landscape run analyzr questions outside ${partner.id} -p ${P}`,
    );
    const marked = await analyzr(['questions', 'outside', partner.id, '-p', P]);
    expect(marked.err).toBe('');
    expect(marked.code).toBe(0);
    expect(marked.out).toMatch(
      new RegExp(`^${P}: ${partner.id} marked outside the landscape \\(oqa_[0-9A-Z]{26}\\)\\n`),
    );
    expect((await list('--state', 'answered')).map((q) => q.id)).toEqual([partner.id]);

    // The sheet of the open questions, filled in: two answers, an unknown id, a long one.
    const exported = path.join(dir, 'antworten-export.csv');
    expect(
      (await analyzr(['questions', '-p', P, '--state', 'open', '--format', 'csv', '-o', exported]))
        .code,
    ).toBe(0);
    const open = await list('--state', 'open');
    const callTarget = open.find((q) => q.kind === 'call-target-unknown');
    const missing = open.find((q) => q.kind === 'message-partner-missing');
    const duplicate = open.find((q) => q.kind === 'duplicate-process-id');
    if (!callTarget || !missing || !duplicate) throw new Error('the seeded findings changed');
    let sheet = await readFile(exported, 'utf8');
    sheet = fill(sheet, callTarget.id, 'Der Versand ruft den Prozess auf.');
    sheet = fill(sheet, missing.id, 'Kommt im nächsten Release.');
    sheet = fill(sheet, duplicate.id, 'x'.repeat(2001));
    sheet += '"q-0000000000000000";"";"";"";"Gibt es nicht."\r\n';
    const sheetFile = path.join(dir, 'antworten.csv');
    await writeFile(sheetFile, sheet);
    const ids = [...sheet.matchAll(/\r\n"(q-[0-9a-f]{16})";/g)].map((m) => m[1]);
    const rowOf = (id: string) => ids.indexOf(id) + 2;

    // The dry run lists every filled row under its spreadsheet row and stores nothing.
    const dry = await analyzr(['questions', 'answer', '-p', P, '--from', sheetFile, '--dry-run']);
    expect(dry.code).toBe(1);
    expect(dry.out).toMatch(
      new RegExp(
        `\\n? {2}row +${rowOf(callTarget.id)} {2}${callTarget.id} {2}would record {2}note, kept with the question\\n`,
      ),
    );
    expect(dry.out).toMatch(
      new RegExp(
        `row +${rowOf(missing.id)} {2}${missing.id} {2}would record {2}note, kept with the question\\n`,
      ),
    );
    expect(dry.out).toMatch(
      new RegExp(`row +${rowOf(duplicate.id)} {2}${duplicate.id} {2}invalid +`),
    );
    expect(dry.out).toMatch(
      new RegExp(
        `row +${ids.length + 1} {2}q-0000000000000000 {2}unknown +no current open question`,
      ),
    );
    expect(dry.out).toContain(
      `${P}: ${sheetFile} (dry run, nothing recorded): 2 to record, 1 unchanged, 1 unknown, 1 invalid, ${ids.length - 5} rows without an answer\n`,
    );
    expect(dry.err).toContain('2 rows would not be recorded (1 unknown, 1 invalid)');
    expect(await list('--state', 'answered')).toHaveLength(1);

    // Recorded: the rest in one call, the unknown and invalid rows never; again: unchanged.
    const real = await analyzr(['questions', 'answer', '-p', P, '--from', sheetFile, '--json']);
    expect(real.code).toBe(1);
    expect(real.err).toContain('2 rows not recorded (1 unknown, 1 invalid)');
    const result = JSON.parse(real.out) as SheetOutcome;
    expect(result).toMatchObject({
      dryRun: false,
      counts: { recorded: 2, unchanged: 1, unknown: 1, invalid: 1, ignored: ids.length - 5 },
    });
    expect(result.rows.map((r) => [r.row, r.id, r.outcome])).toEqual(
      [
        [rowOf(callTarget.id), callTarget.id, 'recorded'],
        [rowOf(missing.id), missing.id, 'recorded'],
        // The held relation is still open: the export carries its note, read back unchanged.
        [rowOf(held.id), held.id, 'unchanged'],
        [rowOf(duplicate.id), duplicate.id, 'invalid'],
        [ids.length + 1, 'q-0000000000000000', 'unknown'],
      ].sort((a, b) => Number(a[0]) - Number(b[0])),
    );
    // Notes leave the items open; only the outside mark answers one.
    const answered = await list('--state', 'answered');
    expect(answered.map((q) => q.id)).toEqual([partner.id]);
    const repeated = await analyzr(['questions', 'answer', '-p', P, '--from', sheetFile, '--json']);
    expect((JSON.parse(repeated.out) as SheetOutcome).counts).toMatchObject({
      recorded: 0,
      unchanged: 3,
    });

    // The export carries the latest notes; read back, the whole sheet is unchanged.
    const all = path.join(dir, 'antworten-alle.csv');
    expect((await analyzr(['questions', '-p', P, '--format', 'csv', '-o', all])).code).toBe(0);
    const roundTrip = await analyzr(['questions', 'answer', '-p', P, '--from', all, '--dry-run']);
    expect(roundTrip.err).toBe('');
    expect(roundTrip.code).toBe(0);
    expect(roundTrip.out).toContain(': 0 to record, 4 unchanged, 0 unknown, 0 invalid, ');
    const table = await analyzr(['questions', '-p', P, '--state', 'answered']);
    expect(table.out.match(/ {2}\[answered: outside the landscape\]\n/g)).toHaveLength(1);
    expect(table.out).toMatch(
      /: 1 open question \(.*\), 1 answered \(outside the landscape\); groups: ask 1\n$/,
    );
  });
});

describe('analyzr questions outside|link|place (M6 S5c-1)', () => {
  const P = 'actions-e2e';
  const FRAUD_CHECK = 'vertrieb/order-handling#Call_FraudCheck';
  const KREDIT = 'finanzen/kreditpruefung#Process_Kreditpruefung';

  interface Item {
    id: string;
    kind: string;
    source: string;
    subject: { type: string; id: string };
    state: string;
    answers: { id: string; role: string; text: string | null; withdrawal: unknown }[];
    actions: { type: string; primary: boolean; label: string; suggested?: string[] }[];
  }

  async function rest(pathname: string, init: RequestInit = {}, secret?: string) {
    const bearer = secret ?? (await readFile(keyFile, 'utf8')).trim();
    return fetch(`${server.url}/api/v1/projects/${P}${pathname}`, {
      ...init,
      headers: {
        authorization: `Bearer ${bearer}`,
        'content-type': 'application/json',
        ...init.headers,
      },
    });
  }

  async function list(...flags: string[]): Promise<Item[]> {
    const r = await analyzr(['questions', '-p', P, '--format', 'json', ...flags]);
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    return JSON.parse(r.out) as Item[];
  }

  const primary = (q: Item) => q.actions.find((a) => a.primary)?.type;

  it('links, places and marks open questions as a human; agents are refused', async () => {
    const seeded = await analyzr(['seed', 'nordwind-handel', '--project', P, '--value-chains']);
    expect(seeded.err).toBe('');
    expect(seeded.code).toBe(0);
    const before = await list();
    expect(before).toHaveLength(64);
    const fraud = before.find((q) => q.source === 'finding' && q.subject.id === FRAUD_CHECK);
    const otherCall = before.find(
      (q) => q.kind === 'call-target-unknown' && q.subject.id !== FRAUD_CHECK,
    );
    const unplaced = before.filter(
      (q) =>
        q.kind === 'process-without-step' &&
        primary(q) === 'place' &&
        !q.subject.id.startsWith('finanzen/kreditpruefung#'),
    );
    const step = before.find((q) => q.kind === 'step-without-process' && primary(q) === 'place');
    const [pool, otherPool] = before.filter((q) => q.kind === 'black-box-partner');
    const [first, second, third, fourth] = unplaced;
    if (
      !fraud ||
      !otherCall ||
      !first ||
      !second ||
      !third ||
      !fourth ||
      !step ||
      !pool ||
      !otherPool
    ) {
      throw new Error('the seeded open questions changed');
    }
    const findings = async () =>
      (await status()).projects.find((p) => p.key === P)?.findings['unresolved-call'];
    const unresolved = await findings();

    // Agents never act: refused before any request.
    const token = await analyzr(['token', 'create', '-p', P, '--name', 'actions', '--json']);
    const agentSecret = (JSON.parse(token.out) as { secret: string }).secret;
    const agentEnv = { ANALYZR_TOKEN: agentSecret };
    for (const argv of [
      ['link', fraud.id, '--to', KREDIT],
      ['place', first.id, '--step', '@outside'],
      ['outside', pool.id],
    ]) {
      const refused = await analyzr(['questions', ...argv, '-p', P], agentEnv);
      expect(refused.code, argv.join(' ')).toBe(1);
      expect(refused.err).toContain('only humans act on open questions');
    }

    // An ambiguous target lists the candidates and sends nothing.
    const twice = await analyzr([
      'questions',
      'link',
      fraud.id,
      '-p',
      P,
      '--to',
      'Bestellfreigabe',
    ]);
    expect(twice.code).toBe(1);
    expect(twice.err).toBe(
      'analyzr: "Bestellfreigabe" matches 2 processes; name one by its ref:\n' +
        '  „Bestellfreigabe“ (einkauf/archiv/bestellfreigabe-2019#Process_Bestellfreigabe)\n' +
        '  „Bestellfreigabe“ (einkauf/bestellfreigabe#Process_Bestellfreigabe)\n' +
        'nothing was sent\n',
    );
    const model = await analyzr([
      'questions',
      'link',
      fraud.id,
      '-p',
      P,
      '--to',
      'finanzen/kreditpruefung',
    ]);
    expect(model.code).toBe(1);
    expect(model.err).toContain(
      'model finanzen/kreditpruefung has 2 processes; name one by its ref:',
    );
    expect((await list()).map((q) => q.id)).toEqual(before.map((q) => q.id));

    // A process name: an accepted manual relation; the item goes, „Befunde“ keeps the finding (R1).
    const linked = await analyzr([
      'questions',
      'link',
      fraud.id,
      '-p',
      P,
      '--to',
      'kreditprüfung',
      '--note',
      'Laut Fachbereich Vertrieb.',
    ]);
    expect(linked.err).toBe('');
    expect(linked.code).toBe(0);
    const origin = server.url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    expect(linked.out).toMatch(
      new RegExp(
        `^${P}: ${fraud.id} linked\n  .*\n  wrote the accepted manual relation ${FRAUD_CHECK} → ${KREDIT} \\(rel_[0-9A-Z]{26}\\)\n  the question is resolved and leaves the list\n  to undo, reject the manual relation in the review screen of the web UI:\n    ${origin}/projects/${P}/review/rel_[0-9A-Z]{26}\n$`,
      ),
    );
    expect((await list()).some((q) => q.id === fraud.id)).toBe(false);
    expect(await findings()).toBe(unresolved);

    // An agent's proposal from the other call is suggested in the table, and the link accepts it.
    const target = 'finanzen/mahnwesen#Process_Mahnwesen';
    const proposed = await rest(
      '/relations',
      {
        method: 'POST',
        body: JSON.stringify({
          type: 'call',
          from: otherCall.subject.id,
          to: target,
          confidence: 0.8,
          rationale: 'Der Aufruf passt zum Zweck des Prozesses.',
        }),
      },
      agentSecret,
    );
    expect(proposed.status, await proposed.clone().text()).toBe(200);
    const proposal = ((await proposed.json()) as { relation: { id: string } }).relation;
    const table = await analyzr(['questions', '-p', P, '--kind', 'call-target-unknown']);
    expect(table.out).toContain(`  ${otherCall.id}  `);
    expect(table.out).toContain(`      suggested for link: „Mahnwesen“ (${target})\n`);
    const accepted = await analyzr([
      'questions',
      'link',
      otherCall.id,
      '-p',
      P,
      '--to',
      'finanzen/mahnwesen',
      '--json',
    ]);
    expect(accepted.err).toBe('');
    expect(accepted.code).toBe(0);
    expect(JSON.parse(accepted.out)).toMatchObject({
      result: 'applied',
      question: null,
      relations: [
        { effect: 'decision', relation: { id: proposal.id, type: 'call', status: 'accepted' } },
      ],
    });

    // Placements: on a step of the chain, on @outside, and a process on a step without one.
    const chain = (await (await rest('/value-chains/main')).json()) as {
      steps: { elementId: string; depth: number }[];
    };
    const nested = chain.steps.find((s) => s.depth > 0)?.elementId;
    if (!nested) throw new Error('the golden chain has no nested step');
    const onStep = await analyzr(['questions', 'place', first.id, '-p', P, '--step', nested]);
    expect(onStep.err).toBe('');
    expect(onStep.code).toBe(0);
    expect(onStep.out).toMatch(
      new RegExp(
        `^${P}: ${first.id}: placed „.+“ on step „.+“ \\(${nested}\\) \\(plc_[0-9A-Z]{26}\\)\n`,
      ),
    );
    const outside = await analyzr(['questions', 'place', second.id, '-p', P, '--step', '@outside']);
    expect(outside.code).toBe(0);
    expect(outside.out).toMatch(
      new RegExp(`^${P}: ${second.id}: placed „.+“ on no step \\(@outside\\)`),
    );
    const modelKey = third.subject.id.split('#')[0] ?? '';
    const filled = await analyzr(['questions', 'place', step.id, '-p', P, '--process', modelKey]);
    expect(filled.err).toBe('');
    expect(filled.code).toBe(0);
    expect(filled.out).toContain(`(${step.subject.id})`);
    const placedIds = new Set((await list()).map((q) => q.id));
    // The step's item goes, and so does the item of the process placed on it.
    for (const q of [first, second, step, third]) expect(placedIds.has(q.id), q.kind).toBe(false);

    // An action the item does not offer names the ones it does.
    const wrong = await analyzr(['questions', 'outside', fourth.id, '-p', P]);
    expect(wrong.code).toBe(1);
    expect(wrong.err).toContain(
      `${fourth.id} (process-without-step) offers no outside; its actions: Schritt wählen … (place), Gehört zu keinem Schritt (place), Notiz hinzufügen (note, analyzr questions answer)`,
    );

    // The outside mark: answered, a second click unchanged, undone, marked again.
    const marked = await analyzr([
      'questions',
      'outside',
      pool.id,
      '-p',
      P,
      '--note',
      'Die Hausbank.',
    ]);
    expect(marked.err).toBe('');
    expect(marked.code).toBe(0);
    const markId = /\((oqa_[0-9A-Z]{26})\)/.exec(marked.out)?.[1];
    if (!markId) throw new Error(`no mark id in ${marked.out}`);
    expect(marked.out).toContain(
      `  undo with: analyzr questions outside ${pool.id} -p ${P} --undo ${markId}\n`,
    );
    expect((await list('--state', 'answered')).map((q) => q.id)).toEqual([pool.id]);
    const again = await analyzr(['questions', 'outside', pool.id, '-p', P]);
    expect(again.out).toContain(
      `${P}: ${pool.id} unchanged: marked outside the landscape already (${markId})\n`,
    );
    const undone = await analyzr(['questions', 'outside', pool.id, '-p', P, '--undo', markId]);
    expect(undone.err).toBe('');
    expect(undone.code).toBe(0);
    expect(undone.out).toContain(
      `${P}: outside mark ${markId} on ${pool.id} withdrawn; the question is open again\n`,
    );
    expect(await list('--state', 'answered')).toEqual([]);
    const undoneAgain = await analyzr(['questions', 'outside', pool.id, '-p', P, '--undo', markId]);
    expect(undoneAgain.out).toContain('unchanged: withdrawn before');
    expect((await analyzr(['questions', 'outside', pool.id, '-p', P])).code).toBe(0);
    const remarked = (await list('--state', 'answered')).find((q) => q.id === pool.id);
    expect(remarked?.answers.map((a) => [a.role, a.text, a.withdrawal === null])).toEqual([
      ['outside-mark', 'Die Hausbank.', false],
      ['outside-mark', null, true],
    ]);
    // A note leaves the state as it is.
    const note = await analyzr([
      'questions',
      'answer',
      otherPool.id,
      '-p',
      P,
      '--text',
      'Ein Dienstleister.',
    ]);
    expect(note.code).toBe(0);
    expect(note.out).toContain(
      `  a note leaves the question open; its action „Liegt außerhalb der Landschaft“: analyzr questions outside ${otherPool.id} -p ${P}\n`,
    );
    expect((await list('--state', 'answered')).map((q) => q.id)).toEqual([pool.id]);
  });

  it('reads a sheet of S5a with Antwortart: the outside mark on a pool, a note on a held relation', async () => {
    const proposed = (await (await rest('/relations?status=proposed&limit=200')).json()) as {
      items: { id: string }[];
    };
    const [relation] = proposed.items;
    if (!relation) throw new Error('the rule tier proposed no relation');
    const hold = await rest(`/relations/${relation.id}/decision`, {
      method: 'POST',
      body: JSON.stringify({ verdict: 'hold', note: 'Klären.', question: 'Gilt das immer?' }),
    });
    expect(hold.status).toBe(200);
    const items = await list('--state', 'open');
    const held = items.find((q) => q.kind === 'held' && q.subject.id === relation.id);
    const pool = items.find((q) => q.kind === 'black-box-partner' && q.answers.length === 0);
    if (!held || !pool) throw new Error('no held relation or unanswered pool');
    const outside = 'Liegt außerhalb der Landschaft';
    const sheet =
      '﻿"id";"Art";"Frage";"Ansprechpartner-Hinweis";"Antwort";"Antwortart"\r\n' +
      `"${pool.id}";"";"";"";"Extern.";"${outside}"\r\n` +
      `"${held.id}";"";"";"";"Ja, immer.";"${outside}"\r\n`;
    const file = path.join(dir, 'antworten-s5a.csv');
    await writeFile(file, sheet);
    const r = await analyzr(['questions', 'answer', '-p', P, '--from', file]);
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    expect(r.out).toContain(
      `  row 2  ${pool.id}  recorded  outside mark (the Antwortart of an earlier sheet), kept with the question\n`,
    );
    expect(r.out).toContain(
      `  row 3  ${held.id}  recorded  note, as a note on relation ${relation.id}\n`,
    );
    const after = await list();
    expect(after.find((q) => q.id === pool.id)?.state).toBe('answered');
    expect(after.find((q) => q.id === held.id)?.state).toBe('open');
  });
});

describe('analyzr models amend|pull, questions amend and amendments (M6 S5c-2)', () => {
  const P = 'amend-e2e';
  const CALL = 'vertrieb/auftrag#Call_Rechnung';
  const RECHNUNG = 'finanzen/rechnung#Process_Rechnung';
  const root = () => path.join(dir, P);
  const DEFS =
    'xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:camunda="http://camunda.org/schema/1.0/bpmn" targetNamespace="http://example.org/bpmn"';

  /** The caller, written for this test: a call without a target, a resolved call, unnamed start and end. */
  const auftrag = (v: { task?: string; called?: string } = {}) =>
    [
      '<?xml version="1.0" encoding="UTF-8"?>',
      `<bpmn:definitions ${DEFS} id="Defs_Auftrag">`,
      '  <bpmn:process id="Process_Auftrag" name="Auftragsabwicklung" isExecutable="true">',
      '    <bpmn:documentation>Wickelt Aufträge ab.</bpmn:documentation>',
      '    <bpmn:startEvent id="Start_Auftrag" />',
      `    <bpmn:task id="Task_Pruefen" name="${v.task ?? 'Auftrag prüfen'}" />`,
      `    <bpmn:callActivity id="Call_Rechnung" name="Rechnung stellen"${v.called === undefined ? '' : ` calledElement="${v.called}"`} />`,
      '    <bpmn:callActivity id="Call_Lager" name="Einlagern" calledElement="Process_Lager" />',
      '    <bpmn:endEvent id="End_Auftrag" />',
      '  </bpmn:process>',
      '</bpmn:definitions>',
      '',
    ].join('\n');
  const rechnung = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<bpmn:definitions ${DEFS} id="Defs_Rechnung">`,
    '  <bpmn:process id="Process_Rechnung" name="Rechnungsstellung" isExecutable="true">',
    '    <bpmn:documentation>Stellt Rechnungen.</bpmn:documentation>',
    '    <bpmn:startEvent id="Start_Rechnung" name="Rechnung angefordert" />',
    '    <bpmn:endEvent id="End_Rechnung" name="Rechnung gestellt" />',
    '  </bpmn:process>',
    '</bpmn:definitions>',
    '',
  ].join('\n');
  const lager = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<bpmn:definitions ${DEFS} id="Defs_Lager">`,
    '  <bpmn:process id="Process_Lager" name="Einlagerung" isExecutable="true">',
    '    <bpmn:startEvent id="Start_Lager" name="Ware angekommen" />',
    '    <bpmn:endEvent id="End_Lager" name="Ware eingelagert" />',
    '  </bpmn:process>',
    '</bpmn:definitions>',
    '',
  ].join('\n');

  interface Item {
    id: string;
    kind: string;
    subject: { type: string; id: string };
    actions: {
      type: string;
      primary: boolean;
      label: string;
      amend?: { targets: { elementId: string; op: string; prefill?: string }[]; replaces?: string };
      withdraw?: { amendment?: string };
    }[];
  }
  interface Amendment {
    id: string;
    modelKey: string;
    elementId: string;
    op: string;
    before: string | null;
    after: string;
    state: string;
    conflict: string | null;
    seq: number;
  }

  async function list(...flags: string[]): Promise<Item[]> {
    const r = await analyzr(['questions', '-p', P, '--format', 'json', ...flags]);
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    return JSON.parse(r.out) as Item[];
  }

  async function amendments(): Promise<Amendment[]> {
    const r = await analyzr(['amendments', 'list', '-p', P, '--json']);
    expect(r.code).toBe(0);
    return (JSON.parse(r.out) as { items: Amendment[] }).items;
  }

  /** Imports `vertrieb/auftrag.bpmn` with these bytes alone. */
  async function reimport(text: string, name: string) {
    await mkdir(path.join(root(), name, 'vertrieb'), { recursive: true });
    await writeFile(path.join(root(), name, 'vertrieb', 'auftrag.bpmn'), text);
    return analyzr(['import', path.join(P, name), '-p', P]);
  }

  const pull = async (...flags: string[]) => {
    const r = await analyzr(['models', 'pull', 'vertrieb/auftrag', '-p', P, ...flags]);
    expect(r.code).toBe(0);
    return r;
  };

  beforeAll(async () => {
    for (const [rel, text] of [
      ['vertrieb/auftrag.bpmn', auftrag()],
      ['finanzen/rechnung.bpmn', rechnung],
      ['lager/einlagerung.bpmn', lager],
    ] as const) {
      await mkdir(path.dirname(path.join(root(), 'src', rel)), { recursive: true });
      await writeFile(path.join(root(), 'src', rel), text);
    }
  });

  it('amends through the questions and the models, pulls both revisions and re-imports', async () => {
    const imported = await analyzr(['import', path.join(P, 'src'), '-p', P, '--create']);
    expect(imported.err).toBe('');
    expect(imported.code).toBe(0);

    const items = await list();
    const call = items.find((q) => q.kind === 'call-target-unknown' && q.subject.id === CALL);
    const boundary = items.find((q) => q.kind === 'unlabelled-boundary');
    if (!call || !boundary) throw new Error('no call or boundary question');
    expect(call.actions.find((a) => a.primary)?.type).toBe('amend');
    const table = await analyzr(['questions', '-p', P]);
    expect(table.out).toMatch(
      /\n {6}amend targets: Startereignis „Start_Auftrag“ \(--element Start_Auftrag\), Endereignis „End_Auftrag“ \(--element End_Auftrag\)\n/,
    );

    // A dry run writes nothing and names the call the rule tier accepts.
    const dry = await analyzr([
      'models',
      'amend',
      'vertrieb/auftrag',
      '-p',
      P,
      '--element',
      'Call_Rechnung',
      '--call-target',
      'Rechnungsstellung',
      '--dry-run',
    ]);
    expect(dry.err).toBe('');
    expect(dry.code).toBe(0);
    expect(dry.out).toContain(`${P}: vertrieb/auftrag (r1): dry run, nothing recorded yet\n`);
    expect(dry.out).toContain(
      '  would record  call target of Call_Rechnung: (none) → „Process_Rechnung“\n',
    );
    expect(dry.out).toContain(`    accepted by the rule tier: call ${CALL} → ${RECHNUNG}\n`);
    expect(dry.out).toContain(`    finding resolved: unresolved-call ${CALL}\n`);
    expect((await amendments()).length).toBe(0);

    // The question's action: the call target by process name.
    const byQuestion = await analyzr([
      'questions',
      'amend',
      call.id,
      '-p',
      P,
      '--call-target',
      'Rechnungsstellung',
    ]);
    expect(byQuestion.err).toBe('');
    expect(byQuestion.code).toBe(0);
    expect(byQuestion.out).toContain(
      `${P}: amended vertrieb/auftrag: new head r2, computed from the uploaded r1\n  ${call.id}: `,
    );
    expect(byQuestion.out).toMatch(
      /\n {2}recorded {2}call target of Call_Rechnung: \(none\) → „Process_Rechnung“ \(mam_\w{26}\)\n/,
    );
    expect(byQuestion.out).toMatch(
      /\n {2}withdraw it with: analyzr amendments withdraw mam_\w{26} -p amend-e2e\n/,
    );
    const after = await list();
    expect(after.some((q) => q.subject.id === CALL)).toBe(false);

    // Several targets: --element picks one.
    const fresh = after.find((q) => q.kind === 'unlabelled-boundary');
    if (!fresh) throw new Error('the boundary question is gone');
    const several = await analyzr([
      'questions',
      'amend',
      fresh.id,
      '-p',
      P,
      '--name',
      'Auftrag eingegangen',
    ]);
    expect(several.code).toBe(1);
    expect(several.err).toContain(`${fresh.id} amends 2 elements: pick one with --element <id>:`);
    const start = await analyzr([
      'questions',
      'amend',
      fresh.id,
      '-p',
      P,
      '--element',
      'Start_Auftrag',
      '--name',
      'Auftrag eingegangen',
    ]);
    expect(start.err).toBe('');
    expect(start.code).toBe(0);
    expect(start.out).toContain(
      `${P}: amended vertrieb/auftrag: new head r3, computed from the uploaded r1\n`,
    );

    // Both downloads: the amended head, and the original byte for byte.
    const head = await pull('-o', path.join(P, 'amended.bpmn'));
    expect(head.err).toMatch(/^r3 [0-9a-f]{64} \(the head, amended from the uploaded r1\)\n$/);
    const amended = await readFile(path.join(root(), 'amended.bpmn'), 'utf8');
    expect(amended).toBe(
      auftrag()
        .replace(
          '<bpmn:startEvent id="Start_Auftrag" />',
          '<bpmn:startEvent id="Start_Auftrag" name="Auftrag eingegangen" />',
        )
        .replace(
          'name="Rechnung stellen" />',
          'name="Rechnung stellen" calledElement="Process_Rechnung" />',
        ),
    );
    const original = await pull('--original');
    expect(original.out).toBe(auftrag());
    expect(original.err).toMatch(
      /^r1 [0-9a-f]{64} \(uploaded; the head r3 is amended from it\)\n$/,
    );

    // The same bytes, and analyzr's own amended bytes, stay unchanged.
    const same = await reimport(auftrag(), 'same');
    expect(same.code).toBe(0);
    expect(same.out).toContain('  unchanged vertrieb/auftrag  amendments: 2 applied\n');
    const own = await reimport(amended, 'own');
    expect(own.out).toContain('  unchanged vertrieb/auftrag  amendments: 2 applied\n');

    // A change elsewhere: the uploaded revision and an amended head with both amendments.
    const elsewhere = await reimport(auftrag({ task: 'Auftrag sorgfältig prüfen' }), 'elsewhere');
    expect(elsewhere.err).toBe('');
    // The extractor still warns about the call without a target in the uploaded bytes.
    expect(elsewhere.out).toContain(
      '  revised   vertrieb/auftrag  warnings: 1 (call-without-target 1)  amendments: 2 applied\n',
    );
    const rederived = await pull();
    expect(rederived.err).toMatch(/^r5 [0-9a-f]{64} \(the head, amended from the uploaded r4\)\n$/);
    expect(rederived.out).toContain('name="Auftrag sorgfältig prüfen"');
    expect(rederived.out).toContain('calledElement="Process_Rechnung"');

    // The tool sets another target: a conflict, the other amendment still applies.
    const changed = auftrag({ task: 'Auftrag sorgfältig prüfen', called: 'Process_Versand' });
    const conflict = await reimport(changed, 'conflict');
    expect(conflict.out).toContain(
      '  revised   vertrieb/auftrag  amendments: 1 applied, 1 conflict\n',
    );
    expect(conflict.out).toContain(
      `${P}: 1 amendment no longer applies; see analyzr questions -p ${P} --kind amendment-conflict\n`,
    );
    const [question, ...more] = await list('--kind', 'amendment-conflict');
    if (!question) throw new Error('no amendment-conflict question');
    expect(more).toHaveLength(0);
    expect(question.actions.map((a) => [a.type, a.primary, a.label])).toEqual([
      ['withdraw-amendment', true, 'Wert aus dem Quellsystem übernehmen'],
      ['amend', false, 'Meine Ergänzung behalten'],
      ['note', false, 'Notiz hinzufügen'],
    ]);
    const conflicted = (await amendments()).find((a) => a.op === 'call-target');
    expect(conflicted).toMatchObject({ state: 'conflict', conflict: 'value-changed' });

    // „Meine Ergänzung behalten“: the prefilled value again, over the tool's value.
    const keep = await analyzr(['questions', 'amend', question.id, '-p', P]);
    expect(keep.err).toBe('');
    expect(keep.code).toBe(0);
    expect(keep.out).toContain(
      `  recorded  call target of Call_Rechnung: „Process_Versand“ → „Process_Rechnung“ (`,
    );
    expect(keep.out).toContain(`, replacing ${conflicted?.id ?? '?'}\n`);
    expect(await list('--kind', 'amendment-conflict')).toHaveLength(0);
  });

  it('refuses a field no question names and agents; documents a process; exports and withdraws', async () => {
    const refused = await analyzr([
      'models',
      'amend',
      'vertrieb/auftrag',
      '-p',
      P,
      '--element',
      'Call_Lager',
      '--call-target',
      'Rechnungsstellung',
    ]);
    expect(refused.code).toBe(1);
    expect(refused.out).toContain(
      '  not applicable  call target of Call_Lager: only-open-questions',
    );
    expect(refused.err).toBe('analyzr: the amendment is not applicable; nothing recorded\n');

    const token = await analyzr([
      'token',
      'create',
      '-p',
      P,
      '--scopes',
      'read,propose,write',
      '--json',
    ]);
    const agent = { ANALYZR_TOKEN: (JSON.parse(token.out) as { secret: string }).secret };
    const byAgent = await analyzr(
      [
        'models',
        'amend',
        'lager/einlagerung',
        '-p',
        P,
        '--element',
        'Process_Lager',
        '--documentation',
        'X',
      ],
      agent,
    );
    expect(byAgent.code).toBe(1);
    expect(byAgent.err).toContain('only humans amend models');
    const listed = await analyzr(['amendments', 'list', '-p', P], agent);
    expect(listed.code).toBe(0);
    expect(listed.out).toMatch(/: 3 amendments \(applied 2, superseded 1\), as of event \d+\n$/);
    const { seq } = JSON.parse((await analyzr(['amendments', 'list', '-p', P, '--json'])).out) as {
      seq: number;
    };

    const documented = await analyzr([
      'models',
      'amend',
      'lager/einlagerung',
      '-p',
      P,
      '--element',
      'Process_Lager',
      '--documentation',
      'Lagert eingehende Ware ein.',
    ]);
    expect(documented.err).toBe('');
    expect(documented.code).toBe(0);
    expect(documented.out).toContain(
      `${P}: amended lager/einlagerung: new head r2, computed from the uploaded r1\n`,
    );
    expect(documented.out).toContain(
      '  recorded  documentation of Process_Lager: (none) → „Lagert eingehende Ware ein.“ (',
    );

    // The change list: every amendment as CSV; with --since only the new one.
    const csv = await analyzr([
      'amendments',
      'export',
      '-p',
      P,
      '--format',
      'csv',
      '-o',
      path.join(P, 'liste.csv'),
    ]);
    expect(csv.err).toBe('');
    expect(csv.code).toBe(0);
    const bytes = await readFile(path.join(root(), 'liste.csv'));
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(
      bytes
        .toString('utf8')
        .split('\r\n')
        .filter((l) => l !== ''),
    ).toHaveLength(5);
    const since = await analyzr(['amendments', 'export', '-p', P, '--since', String(seq)]);
    expect(since.code).toBe(0);
    expect(since.out).toMatch(/^# Änderungsliste: /);
    expect(since.out).toContain(`neu seit Ereignis ${seq}`);
    expect(since.out.match(/^#### \d+\. /gm)).toHaveLength(1);
    expect(since.out).toContain('### Zu übertragen (1)');
    expect(since.out).toContain('Lagert eingehende Ware ein.');
    expect(since.err).toMatch(
      /^as of event \d+: export with --since \d+ next time for what is new\n$/,
    );

    // Withdrawals: one, then every live amendment of a model.
    const byAgentWithdraw = await analyzr(
      ['amendments', 'withdraw', '--model', 'lager/einlagerung', '-p', P],
      agent,
    );
    expect(byAgentWithdraw.code).toBe(1);
    expect(byAgentWithdraw.err).toContain('only humans withdraw amendments');
    const doc = (await amendments()).find((a) => a.op === 'process-documentation');
    if (!doc) throw new Error('no documentation amendment');
    const one = await analyzr(['amendments', 'withdraw', doc.id, '-p', P]);
    expect(one.err).toBe('');
    expect(one.code).toBe(0);
    expect(one.out).toContain(
      `${P}: withdrew 1 amendment of lager/einlagerung; new head r3, re-derived from the uploaded r1 (no amendment applies: the uploaded bytes)\n`,
    );
    const again = await analyzr(['amendments', 'withdraw', doc.id, '-p', P]);
    expect(again.out).toBe(`${P}: nothing withdrawn: ${doc.id} ended before (withdrawn)\n`);

    const all = await analyzr(['amendments', 'withdraw', '--model', 'vertrieb/auftrag', '-p', P]);
    expect(all.err).toBe('');
    expect(all.code).toBe(0);
    expect(all.out).toContain(
      `${P}: withdrew 2 amendments of vertrieb/auftrag; new head r9, re-derived from the uploaded r6 (no amendment applies: the uploaded bytes)\n`,
    );
    const head = await pull();
    expect(head.out).toBe(
      auftrag({ task: 'Auftrag sorgfältig prüfen', called: 'Process_Versand' }),
    );
    expect(head.err).toMatch(/^r9 [0-9a-f]{64} \(the head, amended from the uploaded r6\)\n$/);
    expect((await amendments()).map((a) => a.state).sort()).toEqual([
      'superseded',
      'withdrawn',
      'withdrawn',
      'withdrawn',
    ]);
  });
});

describe('analyzr import', () => {
  it('revises a changed model and the rule tier follows', async () => {
    const original = await readFile(
      path.join(REPO_ROOT, 'eval/corpus/nordwind-handel/models/finanzen/gutschrift.bpmn'),
      'utf8',
    );
    const changed = path.join(dir, 'changed');
    await mkdir(path.join(changed, 'finanzen'), { recursive: true });
    await writeFile(
      path.join(changed, 'finanzen', 'gutschrift.bpmn'),
      original.replace(
        'calledElement="Process_Briefversand"',
        'calledElement="Process_Briefdienst"',
      ),
    );
    // S2b follow-up: the dry run names the agent work, in text and in `--json`
    const dry = await analyzr(['import', 'changed', '-p', 'nordwind-handel', '--dry-run']);
    expect(dry.code).toBe(0);
    const dryJson = await analyzr([
      'import',
      'changed',
      '-p',
      'nordwind-handel',
      '--dry-run',
      '--json',
    ]);
    const preview = JSON.parse(dryJson.out) as {
      impact: { relationsTasks: { queued: { items: string[] }; pairs: number; claimed: number } };
    };
    expect(preview.impact.relationsTasks.queued.items).toEqual(['finanzen/gutschrift']);
    expect(preview.impact.relationsTasks.claimed).toBe(0);
    expect(dry.out).toContain(
      `queue 1 relations task, ${preview.impact.relationsTasks.pairs} pair`,
    );

    const r = await analyzr(['import', 'changed', '--project', 'nordwind-handel']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('  revised   finanzen/gutschrift\n');
    const nordwind = (await status()).projects.find((p) => p.key === 'nordwind-handel');
    expect(nordwind?.relations['accepted']).toBe(8);
    expect(nordwind?.findings['unresolved-call']).toBe(3);

    await writeFile(path.join(changed, 'finanzen', 'gutschrift.bpmn'), original);
    expect((await analyzr(['import', 'changed', '-p', 'nordwind-handel'])).code).toBe(0);
    const restored = (await status()).projects.find((p) => p.key === 'nordwind-handel');
    expect(restored?.relations['accepted']).toBe(9);
  });
});

describe('analyzr import and models (M6 S1)', () => {
  const root = () => path.join(dir, 'm6-s1');
  const sample = path.join(REPO_ROOT, 'eval/corpus/_sample/models');
  // bpmn-moddle drops the second Task_A and warns; the file is still created.
  const duplicate = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="Definitions_1" targetNamespace="http://bpmn.io/schema/bpmn">',
    '  <bpmn:process id="Process_Dup" isExecutable="false">',
    '    <bpmn:task id="Task_A" name="Eins" />',
    '    <bpmn:task id="Task_A" name="Zwei" />',
    '  </bpmn:process>',
    '</bpmn:definitions>',
    '',
  ].join('\n');

  beforeAll(async () => {
    await mkdir(path.join(root(), 'export'), { recursive: true });
    await mkdir(path.join(root(), 'w'), { recursive: true });
    await writeFile(
      path.join(root(), 'auftrag.xml'),
      await readFile(path.join(sample, 'vertrieb/auftragsabwicklung.bpmn')),
    );
    await writeFile(path.join(root(), 'export', 'meta.xml'), '<meta/>');
    await writeFile(path.join(root(), 'w', 'dup.bpmn'), duplicate);
    // A tool's sidecar next to the model: skipped for its key, never sent.
    await writeFile(path.join(root(), 'w', 'dup.xml'), '<meta/>');
    await writeFile(path.join(root(), '._dup.bpmn'), duplicate);
  });

  it('imports .xml, skips plain XML, a sidecar and hidden files, reports warnings and what waits', async () => {
    const r = await analyzr(['import', 'm6-s1', '-p', 'm6-s1', '--create', '--verbose']);
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    expect(r.out).toContain('  created   auftrag\n');
    expect(r.out).toMatch(
      / {2}created {3}w\/dup {2}warnings: 1 \(parse-warning 1\)\n {6}parse-warning: .*duplicate ID <Task_A>/,
    );
    expect(r.out).toContain('  skipped   w/dup.xml  (same model key as w/dup.bpmn)\n');
    expect(r.out).toContain('  skipped   export/meta.xml  (not BPMN)\n');
    expect(r.out).not.toContain('._dup');
    expect(r.out).toContain(
      'm6-s1: 2 files, 2 created, 0 revised, 0 unchanged, 0 failed, 2 skipped (1 not BPMN, 1 same model key)\n',
    );
    // S2b follow-up step 3b: the pairs the waiting tasks will judge, as `status` counts them
    const project = (await status()).projects.find((p) => p.key === 'm6-s1');
    expect(project?.stages).toEqual({ waiting_for_agent: 2 });
    const pairs = pairsToJudgeText(project?.pairsToJudge ?? null);
    expect(r.out).toContain(
      `m6-s1: 2 relations tasks waiting${pairs ? `, ${pairs}` : ''}, placement task waiting: no\n`,
    );
    expect(r.out).toContain('  /analyzr:relations m6-s1\n');

    const again = await analyzr(['import', 'm6-s1', '-p', 'm6-s1', '--json']);
    expect(again.code).toBe(0);
    const summary = JSON.parse(again.out) as { files: { outcome: string }[]; skipped: unknown };
    expect(summary.files.map((f) => f.outcome)).toEqual(['unchanged', 'unchanged']);
    expect(summary.skipped).toEqual([
      { path: 'w/dup.xml', reason: 'key-taken', takenBy: 'w/dup.bpmn' },
      { path: 'export/meta.xml', reason: 'not-bpmn' },
    ]);
  });

  it('lists, requeues and deletes models; an agent token cannot delete', async () => {
    const listed = await analyzr(['models', 'list', '-p', 'm6-s1', '--json']);
    expect(listed.code).toBe(0);
    const models = JSON.parse(listed.out) as { key: string; stage: string }[];
    expect(models.map((m) => [m.key, m.stage])).toEqual([
      ['auftrag', 'waiting_for_agent'],
      ['w/dup', 'waiting_for_agent'],
    ]);

    const requeued = await analyzr(['models', 'requeue', 'w/dup', '-p', 'm6-s1']);
    expect(requeued.code).toBe(0);
    expect(requeued.out).toContain('m6-s1: 0 queued, 1 open, 0 not found');

    const token = await analyzr([
      'token',
      'create',
      '-p',
      'm6-s1',
      '--scopes',
      'read,propose,write',
      '--json',
    ]);
    const { secret } = JSON.parse(token.out) as { secret: string };
    const refused = await analyzr(['models', 'delete', 'w/dup', '-p', 'm6-s1', '--yes'], {
      ANALYZR_TOKEN: secret,
    });
    expect(refused.code).toBe(1);
    expect(refused.err).toContain('deleting models needs the owner key');

    const dry = await analyzr(['models', 'delete', 'w/dup', '-p', 'm6-s1']);
    expect(dry.code).toBe(1);
    expect(dry.out).toContain('would delete 1 model from m6-s1:');
    // S2b follow-up: the deletion cancels the model's queued relations task
    expect(dry.out).toMatch(/\n {2}w\/dup: .*, relations task cancelled\n/);
    expect(dry.err).toContain('nothing deleted');

    const deleted = await analyzr(['models', 'delete', 'w/dup', '-p', 'm6-s1', '--yes']);
    expect(deleted.err).toBe('');
    expect(deleted.code).toBe(0);
    expect(deleted.out).toContain('deleted w/dup\n');
    const after = await analyzr(['models', 'list', '-p', 'm6-s1']);
    expect(after.out).toContain('m6-s1: 1 model\n');
  });
});

describe('analyzr import with the manifest and models external-ids (M6 S2a)', () => {
  const bundle = path.join(REPO_ROOT, 'tools/integrate/test/fixtures/signavio/bundle');
  interface ManifestFile {
    path: string;
    key: string;
    externalId?: string;
    externalPath: string;
  }
  let manifest: { files: ManifestFile[] };

  beforeAll(async () => {
    manifest = JSON.parse(await readFile(path.join(bundle, 'analyzr-import.json'), 'utf8')) as {
      files: ManifestFile[];
    };
  });

  it("imports the integrate plugin's golden bundle under its pinned keys, with its provenance", async () => {
    const r = await analyzr(['import', bundle, '-p', 'm6-s2a', '--create']);
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    expect(r.out).toContain(
      'manifest: analyzr-import.json (signavio), 6 of 6 files listed: keys pinned, provenance stored for 6\n',
    );
    expect(r.out).toContain('m6-s2a: 6 files, 6 created, 0 revised, 0 unchanged, 0 failed\n');
    expect(r.out).not.toContain('import warning');
  });

  it('rebuilds the key map the bundle was written with from analyzr models external-ids', async () => {
    const r = await analyzr([
      'models',
      'external-ids',
      '-p',
      'm6-s2a',
      '--system',
      'signavio',
      '--json',
    ]);
    expect(r.code).toBe(0);
    const { items } = JSON.parse(r.out) as {
      items: { key: string; externalId: string | null; externalPath: string | null }[];
    };
    expect(
      items.map(({ key, externalId, externalPath }) => ({ key, externalId, externalPath })),
    ).toEqual(
      manifest.files.map((f) => ({
        key: f.key,
        externalId: f.externalId ?? null,
        externalPath: f.externalPath,
      })),
    );
    const text = await analyzr(['models', 'external-ids', '-p', 'm6-s2a']);
    expect(text.out).toContain('m6-s2a: 6 models from signavio\n');
  });

  it('keeps the bytes unchanged, and warns when a tool id moves to another key', async () => {
    const again = await analyzr(['import', bundle, '-p', 'm6-s2a', '--json']);
    expect(again.code).toBe(0);
    const summary = JSON.parse(again.out) as {
      files: { outcome: string; importWarnings?: unknown }[];
      manifest: { stored: number; kept: number };
    };
    expect(summary.files.every((f) => f.outcome === 'unchanged' && !f.importWarnings)).toBe(true);
    expect(summary.manifest).toMatchObject({ stored: 0, kept: 6 });

    // A re-export where the tool moved "Versand" to another folder, and a converter that
    // forgot the pinned key: the file lands on a new key, whose tool id another key holds.
    const moved = path.join(dir, 'm6-s2a-moved');
    await mkdir(path.join(moved, 'versand'), { recursive: true });
    const versand = manifest.files.find((f) => f.key === 'logistik/versand');
    if (!versand) throw new Error('no logistik/versand in the golden bundle');
    await writeFile(
      path.join(moved, 'versand/versand.bpmn'),
      (await readFile(path.join(bundle, versand.path), 'utf8')).replace(
        '</bpmn:definitions>',
        '<!-- 2 --></bpmn:definitions>',
      ),
    );
    await writeFile(
      path.join(moved, 'analyzr-import.json'),
      JSON.stringify({
        format: 'analyzr-import/1',
        source: { system: 'signavio' },
        files: [
          { path: 'versand/versand.bpmn', externalId: versand.externalId, sha256: '0'.repeat(64) },
        ],
      }),
    );
    const r = await analyzr(['import', moved, '-p', 'm6-s2a']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('  created   versand/versand\n');
    expect(r.out).toContain(
      `      external-id-moved: signavio id ${versand.externalId ?? ''} already belongs to logistik/versand: two models now carry it (moved or renamed in the tool?)\n`,
    );
    expect(r.out).toContain(
      'next: same model twice? delete the extra key (analyzr models delete -p m6-s2a versand/versand) and re-import with the key pinned',
    );
    expect(r.out).toMatch(/ {6}manifest-sha-mismatch: the file's sha256 [0-9a-f]{12}… differs/);
    expect(r.out).toContain(
      'm6-s2a: 2 import warnings (external-id-moved 1, manifest-sha-mismatch 1); the files were imported\n',
    );
  });
});

describe("the integrate plugin's analyzr-read.mjs against the server (M6 S2b follow-up step 4)", () => {
  const bundle = path.join(REPO_ROOT, 'tools/integrate/test/fixtures/signavio/bundle');
  const scripts = path.join(REPO_ROOT, 'plugins/analyzr-integrate/scripts');
  const ws = () => path.join(dir, 'integrate-ws');

  // analyzr-read writes only into an existing workspace's reports/ (skill step 0 makes it).
  beforeAll(async () => {
    await mkdir(path.join(ws(), 'reports'), { recursive: true });
    await writeFile(path.join(ws(), 'analyzr-workspace.json'), '{}\n');
  });

  /** Runs one of the plugin's bundled scripts as the skill does, with the owner key file. */
  async function plugin(script: string, args: string[]) {
    try {
      const { stdout, stderr } = await promisify(execFile)(
        process.execPath,
        [path.join(scripts, script), ...args],
        { cwd: dir, env: cleanEnv({ ANALYZR_OWNER_KEY_FILE: keyFile }) },
      );
      return { code: 0, stdout, stderr };
    } catch (err) {
      const e = err as { code?: number; stdout?: string; stderr?: string };
      return { code: e.code ?? -1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
    }
  }

  async function seqOf(project: string): Promise<number | undefined> {
    return (await status()).projects.find((p) => p.key === project)?.seq;
  }

  it.each(['m6-s2a', 'nordwind-handel'])(
    'previews the golden bundle into %s exactly as analyzr import --dry-run --json, writing nothing',
    async (project) => {
      const details = path.join(ws(), 'reports', `${project}.preview.json`);
      const seq = await seqOf(project);
      const models = (await analyzr(['models', 'list', '-p', project, '--json'])).out;
      const r = await plugin('analyzr-read.mjs', [
        'preview',
        bundle,
        '-p',
        project,
        '--url',
        server.url,
        '--json-out',
        details,
      ]);
      expect(r).toMatchObject({ code: 0, stderr: '' });
      const dry = await analyzr(['import', bundle, '-p', project, '--dry-run', '--json']);
      expect(dry.code).toBe(0);
      expect(JSON.parse(await readFile(details, 'utf8'))).toEqual(JSON.parse(dry.out));
      const summary = JSON.parse(dry.out) as {
        counts: Record<string, number>;
        impact: { relationsTasks: { queued: { count: number }; pairs: number } };
      };
      expect(JSON.parse(r.stdout)).toMatchObject({
        project,
        credential: 'owner-key',
        batches: 1,
        counts: { ...summary.counts, skipped: 0 },
        agentWork: {
          relations: {
            queued: summary.impact.relationsTasks.queued.count,
            pairs: summary.impact.relationsTasks.pairs,
          },
        },
        details,
      });
      expect(await seqOf(project)).toBe(seq);
      expect((await analyzr(['models', 'list', '-p', project, '--json'])).out).toBe(models);
    },
  );

  it('feeds external-ids into normalize-bpmn plan --from-analyzr: the key map and rule of the manifest', async () => {
    const reports = path.join(ws(), 'reports');
    const ids = path.join(reports, 'm6-s2a.external-ids.json');
    const models = path.join(reports, 'm6-s2a.models.json');
    const common = ['-p', 'm6-s2a', '--url', server.url];
    expect(
      (await plugin('analyzr-read.mjs', ['external-ids', ...common, '--json-out', ids])).code,
    ).toBe(0);
    expect(
      (await plugin('analyzr-read.mjs', ['models', ...common, '--json-out', models])).code,
    ).toBe(0);
    expect(JSON.parse(await readFile(ids, 'utf8'))).toEqual(
      JSON.parse((await analyzr(['models', 'external-ids', '-p', 'm6-s2a', '--json'])).out),
    );
    const plan = await plugin('normalize-bpmn.mjs', [
      'plan',
      path.join(REPO_ROOT, 'tools/integrate/test/fixtures/signavio/2026-10-14-signavio'),
      '--workspace',
      ws(),
      '--system',
      'signavio',
      '--whole-system',
      '--existing',
      models,
      '--from-analyzr',
      ids,
    ]);
    expect(plan.code).toBe(0);
    // The test above moved "Versand" to versand/versand without a tool folder: one tool id on
    // two keys, the older keeps it; the newer has no folder to be identified by.
    const versand = (
      JSON.parse(await readFile(ids, 'utf8')) as {
        items: { key: string; externalId: string | null }[];
      }
    ).items.find((i) => i.key === 'logistik/versand');
    expect(JSON.parse(plan.stdout)).toMatchObject({
      firstImport: false,
      rebuilt: {
        restored: true,
        entries: 6,
        rule: { strip: 'Gemeinsame Dokumente', prefix: null },
        ruleFits: { matching: 6, of: 6 },
        duplicates: {
          count: 1,
          items: [
            {
              externalId: versand?.externalId,
              keys: ['logistik/versand', 'versand/versand'],
              kept: 'logistik/versand',
              keptBy: 'oldest',
            },
          ],
        },
        skipped: { count: 1, items: [{ key: 'versand/versand', externalId: null }] },
        conflicts: { count: 0 },
      },
      counts: { models: 6, known: 6, new: 0, moved: 0 },
      written: null,
    });
  });

  // M6 S2b follow-up step 5 (owner decision 29 (1)), on a project of its own (the tests above
  // read m6-s2a's folders): the same bytes re-exported from moved folders record the new ones.
  it('records the moved folders of a re-export with unchanged bytes, which external-ids then gives', async () => {
    const manifest = JSON.parse(
      await readFile(path.join(bundle, 'analyzr-import.json'), 'utf8'),
    ) as { source: Record<string, unknown>; files: { path: string; externalPath: string }[] };
    const created = await analyzr(['import', bundle, '-p', 'm6-s2b5', '--create']);
    expect(created.code).toBe(0);
    expect(created.out).toContain('keys pinned, provenance stored for 6\n');
    // the customer moved every model below „Verschoben“ and exported again: the same bytes
    const moved = path.join(dir, 'm6-s2b5-moved');
    for (const f of manifest.files) {
      await mkdir(path.dirname(path.join(moved, f.path)), { recursive: true });
      await writeFile(path.join(moved, f.path), await readFile(path.join(bundle, f.path)));
    }
    await writeFile(
      path.join(moved, 'analyzr-import.json'),
      JSON.stringify({
        ...manifest,
        source: { ...manifest.source, systemVersion: '19.7.0', exportedAt: '2026-11-02T00:00:00Z' },
        files: manifest.files.map((f) => ({ ...f, externalPath: `Verschoben/${f.externalPath}` })),
      }),
    );
    const line =
      "manifest: analyzr-import.json (signavio), 6 of 6 files listed: keys pinned, provenance stored for 0; 6 unchanged keep their first revision's, 6 of them record a new tool id, folder or link\n";
    const seq = await seqOf('m6-s2b5');
    const dry = await analyzr(['import', moved, '-p', 'm6-s2b5', '--dry-run']);
    expect(dry.code).toBe(0);
    expect(dry.out).toContain(line);
    expect(dry.out).toContain('m6-s2b5: dry run, nothing imported; the import would\n');
    expect(await seqOf('m6-s2b5')).toBe(seq);

    const r = await analyzr(['import', moved, '-p', 'm6-s2b5']);
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    expect(r.out).toContain(line);
    expect(r.out).toContain('m6-s2b5: 6 files, 0 created, 0 revised, 6 unchanged, 0 failed\n');
    expect(r.out).not.toContain('import warning');
    // one event per recorded identity, nothing else
    expect(await seqOf('m6-s2b5')).toBe((seq ?? 0) + 6);
    const folders = manifest.files.map((f) => `Verschoben/${f.externalPath}`);
    const ids = await analyzr(['models', 'external-ids', '-p', 'm6-s2b5', '--json']);
    expect(
      (JSON.parse(ids.out) as { items: { externalPath: string | null }[] }).items.map(
        (i) => i.externalPath,
      ),
    ).toEqual(folders);
    // … and so does the integrate skill's read, which rebuilds the key map from it
    const out = path.join(ws(), 'reports', 'm6-s2b5.external-ids.json');
    expect(
      (
        await plugin('analyzr-read.mjs', [
          'external-ids',
          '-p',
          'm6-s2b5',
          '--url',
          server.url,
          '--json-out',
          out,
        ])
      ).code,
    ).toBe(0);
    expect(JSON.parse(await readFile(out, 'utf8'))).toEqual(JSON.parse(ids.out));
    // the same declaration again records nothing
    const again = await analyzr(['import', moved, '-p', 'm6-s2b5']);
    expect(again.out).toContain(
      'keys pinned, provenance stored for 0; 6 unchanged keep what analyzr had\n',
    );
    expect(await seqOf('m6-s2b5')).toBe((seq ?? 0) + 6);
  });
});

describe("the integrate plugin's analyzr-convert.mjs, analyzr-spec.mjs and analyzr.mjs against the server (M6 S3c)", () => {
  const scripts = path.join(REPO_ROOT, 'plugins/analyzr-integrate/scripts');
  const fixtures = path.join(REPO_ROOT, 'tools/integrate/test/fixtures');
  const ws = () => path.join(dir, 's3c-ws');
  const arisBundle = () => path.join(ws(), 'bundles', '2026-10-14-aris');
  const imagesBundle = () => path.join(ws(), 'bundles', '2026-10-14-images');
  const CLI = path.join(scripts, 'analyzr.mjs');

  /** Runs one of the plugin's bundled scripts, with the owner key file and nothing of ANALYZR_*. */
  async function plugin(script: string, args: string[]) {
    try {
      const { stdout, stderr } = await promisify(execFile)(
        process.execPath,
        [path.join(scripts, script), ...args],
        { cwd: dir, env: cleanEnv({ ANALYZR_OWNER_KEY_FILE: keyFile }) },
      );
      return { code: 0, stdout, stderr };
    } catch (err) {
      const e = err as { code?: number; stdout?: string; stderr?: string };
      return { code: e.code ?? -1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
    }
  }

  /** What differs between two projects of the same bundle: their keys, names, ids and times. */
  const same = (text: string, project: string, name: string): string =>
    text
      .replaceAll(project, '<project>')
      .replaceAll(name, '<name>')
      .replace(/\b[a-z]{2,4}_[0-9A-HJKMNP-TV-Z]{26}\b/g, '<id>')
      .replace(/"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z"/g, '"<time>"');

  // The skill's steps 2a, 2b, 3 and 4 with the bundled scripts: the synthetic AML export through
  // its example converter (reconstructed: EPCs read as BPMN), and the picture spec of the
  // golden fixtures (a spec the agent wrote) in a spec folder of its own.
  beforeAll(async () => {
    const exported = path.join(ws(), 'exports', '2026-10-14-aris');
    for (const d of [exported, path.join(ws(), 'converters'), path.join(ws(), 'reports')]) {
      await mkdir(d, { recursive: true });
    }
    // (as the skill writes it: analyzr-spec plan and bundle take no other, since plugin 0.1.7)
    await writeFile(
      path.join(ws(), 'analyzr-workspace.json'),
      `${JSON.stringify({ format: 'analyzr-workspace/1', project: { key: 'm6-s3c', name: 'M6 S3c' } })}\n`,
    );
    await copyFile(
      path.join(fixtures, 'converters/aris/Export_Vertrieb.xml'),
      path.join(exported, 'Export_Vertrieb.xml'),
    );
    const converter = path.join(ws(), 'converters', 'aris-epk.js');
    await copyFile(path.join(fixtures, 'converters/aris-epk.js'), converter);
    const sha256 = createHash('sha256')
      .update(await readFile(converter))
      .digest('hex');
    const specs = path.join(ws(), 'specs', '2026-10-14-aris');
    const convert = await plugin('analyzr-convert.mjs', [
      'convert',
      exported,
      '--converter',
      converter,
      '--sha256',
      sha256,
      '--derived',
      'reconstructed',
      '--llm-model',
      'claude-opus-5-5',
      '--workspace',
      ws(),
      '--out',
      specs,
    ]);
    expect(convert, convert.stderr).toMatchObject({ code: 0, stderr: '' });
    const pictures = path.join(ws(), 'specs', '2026-10-14-images');
    await mkdir(path.join(pictures, 'service'), { recursive: true });
    await copyFile(
      path.join(fixtures, 'spec/reconstructed.spec.yaml'),
      path.join(pictures, 'service', 'reklamation.spec.yaml'),
    );
    for (const [folder, system, out] of [
      [specs, 'aris', arisBundle()],
      [pictures, 'images', imagesBundle()],
    ] as const) {
      const common = ['--workspace', ws(), '--system', system];
      const plan = await plugin('analyzr-spec.mjs', [
        'plan',
        folder,
        ...common,
        '--whole-system',
        '--write',
      ]);
      expect(plan, plan.stderr).toMatchObject({ code: 0, stderr: '' });
      const bundled = await plugin('analyzr-spec.mjs', [
        'bundle',
        folder,
        ...common,
        '--out',
        out,
        '--exported-at',
        '2026-10-14',
      ]);
      expect(bundled, bundled.stderr).toMatchObject({ code: 0, stderr: '' });
    }
  }, 120_000);

  type Summary = {
    counts: Record<string, number>;
    files: { modelKey: string; trust?: { class: string; reasons: string[] } }[];
    impact?: { acceptedCalls: { count: number }; callsProposed: { count: number } };
  };

  /** The same import with both CLIs, into s3c-a (the plugin's) and s3c-b (the checkout's). */
  async function both(bundle: string, args: string[], create = false) {
    const p = await plugin('analyzr.mjs', [
      '--url',
      server.url,
      'import',
      bundle,
      '-p',
      's3c-a',
      ...(create ? ['--create', '--name', 'S3c A'] : []),
      ...args,
    ]);
    expect(p, p.stderr).toMatchObject({ code: 0, stderr: '' });
    const c = await analyzr([
      'import',
      bundle,
      '-p',
      's3c-b',
      ...(create ? ['--create', '--name', 'S3c B'] : []),
      ...args,
    ]);
    expect(c).toMatchObject({ code: 0, err: '' });
    // the plugin's next steps name the command that runs it (with --url, not the default),
    // and the start prompts as a part of analyzr's repository
    const text = p.stdout
      .replaceAll(`${nodeCommand(CLI)} --url ${server.url}`, 'analyzr')
      .replaceAll(" (in analyzr's repository)", '');
    expect(same(text, 's3c-a', 'S3c A'), args.join(' ')).toBe(same(c.out, 's3c-b', 'S3c B'));
    return p.stdout;
  }

  const reconstructed = { class: 'derived', reasons: ['no-engine', 'reconstructed'] };

  it('creates the projects with a picture’s bundle, previews and imports a converter bundle with analyzr.mjs exactly as the checkout’s analyzr does, then all unchanged (D3 (d), D4)', async () => {
    // the picture's spec (the agent's reading) creates both projects
    const pictures = JSON.parse(await both(imagesBundle(), ['--json'], true)) as Summary;
    expect(pictures.counts).toEqual({ created: 1, revised: 0, unchanged: 0, failed: 0 });
    expect(pictures.files).toEqual([
      expect.objectContaining({ modelKey: 'service/reklamation', trust: reconstructed }),
    ]);

    // the converter bundle's preview: two new models, no call accepted or proposed (D3 (d))
    const preview = JSON.parse(await both(arisBundle(), ['--dry-run', '--json'])) as Summary;
    expect(preview.counts).toEqual({ created: 2, revised: 0, unchanged: 0, failed: 0 });
    expect(preview.impact?.acceptedCalls.count).toBe(0);
    expect(preview.impact?.callsProposed.count).toBe(0);
    for (const f of preview.files) expect(f.trust, f.modelKey).toEqual(reconstructed);

    const created = JSON.parse(await both(arisBundle(), ['--json'])) as Summary;
    expect(created.counts).toEqual({ created: 2, revised: 0, unchanged: 0, failed: 0 });
    for (const f of created.files) expect(f.trust, f.modelKey).toEqual(reconstructed);

    // the dry run, the JSON and the text of a re-import: equal, every model unchanged
    for (const args of [['--dry-run', '--json'], ['--json']]) {
      const again = JSON.parse(await both(arisBundle(), args)) as Summary;
      expect(again.counts, args.join(' ')).toEqual({
        created: 0,
        revised: 0,
        unchanged: 2,
        failed: 0,
      });
    }
    expect(await both(arisBundle(), [])).toContain(
      's3c-a: 2 files, 0 created, 0 revised, 2 unchanged, 0 failed\n',
    );

    for (const args of [
      ['models', 'list'],
      ['models', 'external-ids'],
    ]) {
      const p = await plugin('analyzr.mjs', [
        '--url',
        server.url,
        ...args,
        '-p',
        's3c-a',
        '--json',
      ]);
      expect(p, p.stderr).toMatchObject({ code: 0, stderr: '' });
      const c = await analyzr([...args, '-p', 's3c-b', '--json']);
      expect(same(p.stdout, 's3c-a', 'S3c A'), args.join(' ')).toBe(same(c.out, 's3c-b', 'S3c B'));
    }
    const models = JSON.parse(
      (
        await plugin('analyzr.mjs', [
          '--url',
          server.url,
          'models',
          'list',
          '-p',
          's3c-a',
          '--json',
        ])
      ).stdout,
    ) as { key: string; trust: { derivedKind: string; converter: string | null } | null }[];
    const adhoc = expect.stringMatching(/^adhoc:[0-9a-f]{12}$/) as unknown;
    expect(models.map((m) => [m.key, m.trust?.derivedKind, m.trust?.converter]).sort()).toEqual([
      ['service/reklamation', 'reconstructed', null],
      ['vertrieb/auftragsabwicklung', 'reconstructed', adhoc],
      ['vertrieb/finanzen/bonitaetspruefung', 'reconstructed', adhoc],
    ]);
  });
});

describe("the integrate plugin's analyzr-interview.mjs on a seeded project's open questions (M6 S6)", () => {
  const scripts = path.join(REPO_ROOT, 'plugins/analyzr-integrate/scripts');
  const ws = () => path.join(dir, 's6-ws');
  const questions = (ext: string) =>
    path.join(ws(), 'interviews', 'questions', `2026-10-28.questions.${ext}`);
  const guides = () => path.join(ws(), 'interviews', 'guides');

  /** Runs the plugin's bundled analyzr-interview.mjs, without ANALYZR_* and a credential. */
  async function guideScript(args: string[]) {
    try {
      const { stdout, stderr } = await promisify(execFile)(
        process.execPath,
        [path.join(scripts, 'analyzr-interview.mjs'), ...args],
        { cwd: dir, env: cleanEnv({}) },
      );
      return { code: 0, stdout, stderr };
    } catch (err) {
      const e = err as { code?: number; stdout?: string; stderr?: string };
      return { code: e.code ?? -1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
    }
  }

  interface Groups {
    input: string;
    questions: number;
    groups: { slug: string; label: string; count: number }[];
  }
  interface Written {
    written: boolean;
    guide: string;
    record: string;
    ids: string[];
  }

  // skill steps 0 and 1: the workspace, the CLI's read command exactly as the skill runs it, and
  // the web's two exports for the customer (the same filters)
  beforeAll(async () => {
    const seeded = await analyzr([
      'seed',
      'nordwind-handel',
      '--project',
      's6-guide',
      '--value-chains',
    ]);
    expect(seeded.code).toBe(0);
    await mkdir(path.join(ws(), 'interviews', 'questions'), { recursive: true });
    await writeFile(
      path.join(ws(), 'analyzr-workspace.json'),
      JSON.stringify({
        format: 'analyzr-workspace/1',
        project: { key: 's6-guide', name: 'Nordwind Handel GmbH' },
        analyzrUrl: server.url,
        cli: 'plugin',
        systems: [],
      }),
    );
    const filters = ['-p', 's6-guide', '--state', 'open', '--group', 'ask', '--group', 'agent'];
    for (const format of ['json', 'md', 'csv']) {
      const r = await analyzr([
        'questions',
        'list',
        ...filters,
        '--format',
        format,
        '-o',
        questions(format),
      ]);
      expect(r, format).toMatchObject({ code: 0, err: '' });
    }
  });

  it('groups the CLI’s JSON as the Markdown export does and asks every question once (done-when D1)', async () => {
    const items = JSON.parse(await readFile(questions('json'), 'utf8')) as {
      id: string;
      group: string;
      kind: string;
    }[];
    // the questions to clarify but the work for the consultant in analyzr (the plugin's
    // TECHNICAL_KINDS: a model to export again, unjudged pairs, an overtaken amendment)
    const technical = ['extractor-loss', 'unjudged', 'amendment-conflict'];
    const asked = items.filter((q) => q.group === 'ask' && !technical.includes(q.kind));
    expect(asked.length).toBeGreaterThan(20);
    const fromJson = await guideScript(['groups', questions('json'), '--workspace', ws()]);
    expect(fromJson, fromJson.stderr).toMatchObject({ code: 0, stderr: '' });
    const g = JSON.parse(fromJson.stdout) as Groups;
    expect(g.questions).toBe(asked.length);
    expect(g.groups.reduce((n, x) => n + x.count, 0)).toBe(asked.length);
    expect(g.groups.at(-1)?.label).toBe('Ohne Ansprechpartner');
    expect(g.groups.some((x) => x.label.startsWith('Organisationseinheit'))).toBe(true);
    expect(g.groups.some((x) => x.label.startsWith('Lanes '))).toBe(true);
    // the Markdown's groups are the server's: the same slugs, labels and counts
    const fromMd = JSON.parse(
      (await guideScript(['groups', questions('md'), '--workspace', ws()])).stdout,
    ) as Groups;
    expect(fromMd.groups).toEqual(g.groups);
    // the CSV: every question too, in groups of its contact cell
    const fromCsv = JSON.parse(
      (await guideScript(['groups', questions('csv'), '--workspace', ws()])).stdout,
    ) as Groups;
    expect(fromCsv.questions).toBe(asked.length);
    // the slugs are the labels' (a lane and an org unit of one name never share one)
    for (const x of g.groups) {
      expect(x.slug, x.label).toMatch(/^(organisationseinheit(en)?|lanes|ohne-ansprechpartner)\b/);
    }
  });

  it('writes the guide of a group from each input, every question with its id in analyzr’s order', async () => {
    const items = JSON.parse(await readFile(questions('json'), 'utf8')) as { id: string }[];
    const order = new Map(items.map((q, i) => [q.id, i]));
    const g = JSON.parse(
      (await guideScript(['groups', questions('json'), '--workspace', ws()])).stdout,
    ) as Groups;
    // the contact group with the most questions, and „Ohne Ansprechpartner“
    const top = g.groups
      .filter((x) => x.slug !== 'ohne-ansprechpartner')
      .sort((a, b) => b.count - a.count)[0]!;
    const guideOf = async (ext: string, slugs: string[], name: string) => {
      const r = await guideScript([
        'guide',
        questions(ext),
        '--workspace',
        ws(),
        ...slugs.flatMap((s) => ['--group', s]),
        '--out',
        path.join(guides(), `${name}.md`),
      ]);
      expect(r, r.stderr).toMatchObject({ code: 0, stderr: '' });
      const out = JSON.parse(r.stdout) as Written;
      const guide = await readFile(out.guide, 'utf8');
      const record = JSON.parse(await readFile(out.record, 'utf8')) as {
        questions: { id: string }[];
      };
      expect(record.questions.map((q) => q.id)).toEqual(out.ids);
      for (const id of out.ids) expect(guide.split(`\`${id}\``).length - 1, id).toBe(1);
      expect(guide).toMatch(/^# Interviewleitfaden: /);
      expect(guide).toContain('- [ ] Einverständnis eingeholt: ');
      return out.ids;
    };
    const json = await guideOf('json', [top.slug], 'top-json');
    expect(json).toHaveLength(top.count);
    const inOrder = (ids: string[]) =>
      expect(ids.map((id) => order.get(id))).toEqual(
        [...ids.map((id) => order.get(id))].sort((a, b) => a! - b!),
      );
    // analyzr's order inside the group
    inOrder(json);
    expect(await guideOf('md', [top.slug], 'top-md')).toEqual(json);
    const csv = JSON.parse(
      (await guideScript(['groups', questions('csv'), '--workspace', ws()])).stdout,
    ) as Groups;
    const csvIds = await guideOf('csv', [csv.groups[0]!.slug], 'first-csv');
    for (const id of csvIds) expect(order.has(id), id).toBe(true);
    // two groups: the slugs' order does not matter, the file's does, across the groups too
    const none = g.groups.find((x) => x.slug === 'ohne-ansprechpartner')!;
    const both = await guideOf('json', ['ohne-ansprechpartner', top.slug], 'two');
    expect(both).toHaveLength(json.length + none.count);
    inOrder(both);
    expect(both.filter((id) => json.includes(id))).toEqual(json);
    // a label is never a group
    const label = await guideScript([
      'guide',
      questions('json'),
      '--workspace',
      ws(),
      '--group',
      top.label,
    ]);
    expect(label.code).toBe(2);
  });
});

describe("the integrate plugin's interview-facts path against the server: transcript-prep.mjs, the facts check and the as-told drafts (M6 S6 step 4, done-when D3 and D4)", () => {
  const scripts = path.join(REPO_ROOT, 'plugins/analyzr-integrate/scripts');
  const P = 's6-facts';
  const ws = () => path.join(dir, 's6-facts-ws');
  const inWs = (...parts: string[]) => path.join(ws(), ...parts);
  const LLM = 'claude-opus-5-5';
  const FACTS = 'interviews/facts/2026-10-27-lagerleitung.facts.yaml';
  const derivedAsTold = { class: 'derived', reasons: ['no-engine', 'as-told'] };
  /** Every output of the plugin's scripts, for the privacy sweep at the end. */
  const said: { what: string; text: string }[] = [];
  /** The prepared sources: the warehouse conversation and the controlling minutes. */
  const src = { lager: '', controlling: '' };
  let guide = { name: '', ids: [] as string[] };

  /**
   * Runs one of the plugin's bundled scripts in the workspace as the skill does (nothing before
   * `node`): analyzr.mjs and analyzr-read.mjs with the owner key file, the others without any
   * ANALYZR_* setting.
   */
  async function plugin(script: string, args: string[]) {
    const env = cleanEnv(
      ['analyzr.mjs', 'analyzr-read.mjs'].includes(script)
        ? { ANALYZR_OWNER_KEY_FILE: keyFile }
        : {},
    );
    let r: { code: number; stdout: string; stderr: string };
    try {
      const { stdout, stderr } = await promisify(execFile)(
        process.execPath,
        [path.join(scripts, script), ...args],
        { cwd: ws(), env },
      );
      r = { code: 0, stdout, stderr };
    } catch (err) {
      const e = err as { code?: number; stdout?: string; stderr?: string };
      r = { code: e.code ?? -1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
    }
    said.push({ what: `${script} ${args.join(' ')}`, text: r.stdout + r.stderr });
    return r;
  }
  const json = <T>(r: { stdout: string }): T => JSON.parse(r.stdout) as T;
  const sha256 = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');

  /**
   * A draft as told, in the agent's own words with roles only (the skill's step 6): Wareneingang
   * and Inventur after the warehouse conversation, Inventur merged with the controlling minutes.
   */
  function draft(process: 'Inventur' | 'Wareneingang', from: string[], merged = false): string {
    const head = [
      '# Written for the CLI e2e (M6 S6 step 4): invented, roles only.',
      'format: analyzr-spec/1',
      'source:',
      `  externalPath: ${process}`,
      'derived:',
      '  kind: as-told',
      `  llmModel: ${LLM}`,
      `  from: [${from.join(', ')}]`,
      'processes:',
    ];
    const lines =
      process === 'Wareneingang'
        ? [
            '  - source: wareneingang',
            '    name: Wareneingang',
            '    documentation: Vom angekündigten Lkw bis zur eingelagerten oder zurückgeschickten Palette.',
            '    lanes:',
            '      - { source: a, name: Disposition }',
            '      - { source: b, name: Lagerleitung }',
            '    nodes:',
            '      - { source: s, type: start, trigger: message, name: Lieferavis eingegangen, lane: a }',
            '      - { source: rampe, type: task, kind: user, name: Rampe einplanen, lane: a }',
            '      - { source: pruefen, type: task, kind: manual, name: Ware an der Rampe prüfen, lane: b }',
            '      - { source: ok, type: gateway, kind: exclusive, name: Ware beschädigt?, lane: b }',
            '      - { source: zurueck, type: task, kind: manual, name: Palette zurückschicken, lane: b }',
            '      - { source: einlagern, type: task, kind: manual, name: Ware einlagern, lane: b }',
            '      - { source: e1, type: end, name: Ware eingelagert, lane: b }',
            '      - { source: e2, type: end, name: Ware zurückgeschickt, lane: b }',
            '    flows:',
            '      - { from: s, to: rampe }',
            '      - { from: rampe, to: pruefen }',
            '      - { from: pruefen, to: ok }',
            '      - { from: ok, to: zurueck, name: ja }',
            '      - { from: ok, to: einlagern, name: nein }',
            '      - { from: zurueck, to: e2 }',
            '      - { from: einlagern, to: e1 }',
          ]
        : [
            '  - source: inventur',
            '    name: Inventur',
            '    documentation: Stichtagsinventur zum Jahresende und permanente Inventur über Zykluszählungen.',
            '    lanes:',
            '      - { source: a, name: Lagerleitung }',
            '      - { source: b, name: Inventurleitung }',
            '    nodes:',
            '      - { source: s, type: start, name: Stichtag naht, lane: a }',
            '      - { source: listen, type: task, kind: user, name: Zähllisten je Lagerbereich erstellen, lane: a }',
            '      - { source: zaehlen, type: task, kind: manual, name: Bestand zu zweit zählen, lane: a }',
            '      - { source: klaeren, type: task, kind: user, name: Abweichungen nachzählen und klären, lane: a }',
            '      - { source: freigeben, type: task, kind: user, name: Große Abweichungen freigeben, lane: b }',
            ...(merged
              ? [
                  '      - { source: melden, type: task, kind: user, name: Summe dem Controlling melden, lane: b }',
                ]
              : []),
            '      - { source: e, type: end, name: Inventur abgeschlossen, lane: b }',
            '    flows:',
            '      - { from: s, to: listen }',
            '      - { from: listen, to: zaehlen }',
            '      - { from: zaehlen, to: klaeren }',
            '      - { from: klaeren, to: freigeben }',
            ...(merged
              ? ['      - { from: freigeben, to: melden }', '      - { from: melden, to: e }']
              : ['      - { from: freigeben, to: e }']),
          ];
    return `${[...head, ...lines].join('\n')}\n`;
  }

  /** The answers of the facts file, in the agent's own words (no 8 words of the transcript). */
  const ANSWERS = [
    'Laut Lagerleitung startet alles mit der Ankündigung der Spedition, meist einen Tag vorher.',
    'Die Kontrolle geschieht gleich beim Abladen; Beschädigtes geht an die Spedition zurück.',
    'Wer hohe Abschreibungen genehmigt, ist bislang nicht geregelt.',
  ];

  /** The facts file the agent writes (step 4), citing the conversation's segments, answering `ids`. */
  function facts(ids: readonly string[]): string {
    const c = (...t: number[]) => `[${t.map((n) => `src:${src.lager}#T${n}`).join(', ')}]`;
    const cites = [c(4, 5), c(6), c(12)];
    return [
      '# Written for the CLI e2e (M6 S6 step 4): invented, in the agent’s own words, roles only.',
      'format: analyzr-interview-facts/1',
      'date: 2026-10-27',
      'interviewee: Lagerleitung',
      `guide: ${guide.name}`,
      `sources: [${src.lager}]`,
      'processes:',
      '  - name: Wareneingang',
      '    trigger:',
      '      - text: Die Spedition kündigt jede Lieferung vorab an.',
      `        cites: ${c(4)}`,
      '    steps:',
      '      - role: Disposition',
      '        text: Teilt mit der Ankündigung die Rampe ein.',
      `        cites: ${c(5)}`,
      '      - role: Lagerleitung',
      '        text: Prüft die Lieferung beim Abladen auf Schäden.',
      `        cites: ${c(6)}`,
      '    outcomes:',
      '      - text: Die Ware liegt im Lager oder ist auf dem Rückweg.',
      `        cites: ${c(6)}`,
      '    handovers:',
      '      - from: Lagerleitung',
      '        to: Spedition',
      '        text: Beschädigte Paletten gehen zurück.',
      `        cites: ${c(6)}`,
      '    systems:',
      '      - name: ERP',
      `        cites: ${c(12)}`,
      '    open:',
      '      - text: Keine festgelegte Freigabe für hohe Abschreibungen.',
      `        cites: ${c(12)}`,
      'answers:',
      ...ids.flatMap((id, i) => [
        `  - id: ${id}`,
        `    text: ${ANSWERS[i]}`,
        `    cites: ${cites[i]}`,
      ]),
      '',
    ].join('\n');
  }

  interface FactsOut {
    written: boolean;
    sheet: { path: string; sha256: string };
    answersCsv: { path: string; sha256: string; rows: number } | null;
    errors: { path: string; code: string; message: string }[];
  }
  const errorCodes = (r: { stdout: string }) => json<FactsOut>(r).errors.map((e) => e.code);

  // skill steps 0 and 1 of interview-guide: a fresh project, the workspace, the CLI's open
  // questions and a guide of its largest contact group; then the interview's files below
  // transcripts/ as the consultant puts them there (the synthetic transcript fixtures with
  // their role file and key)
  beforeAll(async () => {
    const seeded = await analyzr(['seed', 'nordwind-handel', '--project', P, '--value-chains']);
    expect(seeded.code).toBe(0);
    for (const d of ['interviews/questions', 'reports']) await mkdir(inWs(d), { recursive: true });
    await writeFile(
      inWs('analyzr-workspace.json'),
      JSON.stringify({
        format: 'analyzr-workspace/1',
        project: { key: P, name: 'Nordwind Handel GmbH' },
        analyzrUrl: server.url,
        cli: 'plugin',
        systems: [],
      }),
    );
    const questions = inWs('interviews/questions/2026-10-27.questions.json');
    const listed = await analyzr([
      'questions',
      'list',
      '-p',
      P,
      '--state',
      'open',
      '--group',
      'ask',
      '--group',
      'agent',
      '--format',
      'json',
      '-o',
      questions,
    ]);
    expect(listed).toMatchObject({ code: 0, err: '' });
    const groups = await plugin('analyzr-interview.mjs', [
      'groups',
      questions,
      '--workspace',
      ws(),
    ]);
    expect(groups, groups.stderr).toMatchObject({ code: 0, stderr: '' });
    // the largest contact groups, as many as give a question per answer
    const chosen: string[] = [];
    let count = 0;
    for (const g of json<{ groups: { slug: string; count: number }[] }>(groups)
      .groups.filter((x) => x.slug !== 'ohne-ansprechpartner')
      .sort((a, b) => b.count - a.count)) {
      if (count >= ANSWERS.length) break;
      chosen.push(g.slug);
      count += g.count;
    }
    guide.name = `2026-10-27-${chosen[0] ?? 'keine'}`;
    const written = await plugin('analyzr-interview.mjs', [
      'guide',
      questions,
      '--workspace',
      ws(),
      ...chosen.flatMap((slug) => ['--group', slug]),
      '--out',
      inWs('interviews/guides', `${guide.name}.md`),
    ]);
    expect(written, written.stderr).toMatchObject({ code: 0, stderr: '' });
    guide = { ...guide, ids: json<{ ids: string[] }>(written).ids.slice(0, ANSWERS.length) };
    expect(guide.ids).toHaveLength(ANSWERS.length);
    await cp(
      path.join(REPO_ROOT, 'tools/integrate/test/fixtures/transcript/transcripts'),
      inWs('transcripts'),
      {
        recursive: true,
      },
    );
  }, 120_000);

  it('sets up the read lock the skill writes and prepares the conversation and the minutes (steps 0 and 1)', async () => {
    type Guard = {
      guard: string;
      written: boolean;
      keyWritten: boolean;
      denyRule: { present: boolean; files: string[] };
      editDenyRule: { present: boolean; files: string[] };
    };
    const first = await plugin('transcript-prep.mjs', ['guard', '--workspace', ws()]);
    expect(first, first.stderr).toMatchObject({ code: 0, stderr: '' });
    expect(json<Guard>(first)).toMatchObject({
      guard: 'transcripts/.analyzr-guard',
      written: true,
      // the fixtures' fixed key stays
      keyWritten: false,
      denyRule: { present: false },
      editDenyRule: { present: false },
    });
    expect(await readFile(inWs('transcripts/.analyzr-guard'), 'utf8')).toMatch(
      /^analyzr-guard\/1\n/,
    );
    // the deny rules exactly as the skill's step 0 writes them after the consultant's „ja“
    const skill = await readFile(
      path.join(REPO_ROOT, 'plugins/analyzr-integrate/skills/interview-facts/SKILL.md'),
      'utf8',
    );
    const block = /^( *)```json\n([\s\S]*?)\n\1```$/m.exec(skill);
    const indent = block?.[1] ?? '';
    const rules = JSON.parse(
      (block?.[2] ?? '')
        .split('\n')
        .map((l) => (l.startsWith(indent) ? l.slice(indent.length) : l))
        .join('\n'),
    ) as { permissions: { deny: string[] } };
    expect(rules.permissions.deny).toContain('Read(./transcripts/**)');
    await mkdir(inWs('.claude'));
    await writeFile(inWs('.claude/settings.json'), `${JSON.stringify(rules, null, 2)}\n`);
    const again = await plugin('transcript-prep.mjs', ['guard', '--workspace', ws()]);
    expect(json<Guard>(again)).toMatchObject({
      written: false,
      denyRule: { present: true, files: ['.claude/settings.json'] },
      editDenyRule: { present: true, files: ['.claude/settings.json'] },
    });

    // the files the consultant names, each prepared below interviews/<sourceId>/
    for (const [key, file] of [
      ['lager', '2026-10-27-lager.vtt'],
      ['controlling', 'notes/2026-10-28-controlling.txt'],
    ] as const) {
      const r = await plugin('transcript-prep.mjs', [
        'prep',
        inWs('transcripts', file),
        '--workspace',
        ws(),
      ]);
      expect(r, r.stderr).toMatchObject({ code: 0, stderr: '' });
      const out = json<{ sourceId: string; segments: number; omitted: number }>(r);
      expect(out.sourceId, file).toMatch(/^src-[0-9a-f]{12}$/);
      src[key] = out.sourceId;
      const md = await readFile(inWs('interviews', out.sourceId, 'transcript.md'), 'utf8');
      expect(md.split('\n')[0]).toBe(
        `<!-- analyzr-transcript/1 · ${out.sourceId} · ${out.segments} Abschnitte -->`,
      );
    }
    expect(src.lager).not.toBe(src.controlling);
  });

  it('checks the facts and writes the summary and the answers CSV, whose dry run with the bundled CLI records every row and stores nothing (D3)', async () => {
    await mkdir(inWs('interviews/facts'), { recursive: true });
    await writeFile(inWs(FACTS), facts(guide.ids));
    const scan = await plugin('transcript-prep.mjs', ['scan', '--workspace', ws(), inWs(FACTS)]);
    expect(scan, scan.stdout).toMatchObject({ code: 0, stderr: '' });
    // (the facts file, the workspace file, whose project's name the sheet writes: round 8, and
    // the guide's record, whose questions it writes: round 9)
    expect(json<{ clean: boolean; files: number }>(scan)).toMatchObject({ clean: true, files: 3 });
    const r = await plugin('analyzr-interview.mjs', ['facts', inWs(FACTS), '--workspace', ws()]);
    expect(r, r.stdout + r.stderr).toMatchObject({ code: 0, stderr: '' });
    const out = json<FactsOut>(r);
    expect(out).toMatchObject({
      written: true,
      errors: [],
      sheet: { path: 'interviews/sheets/2026-10-27-lagerleitung.md' },
      answersCsv: {
        path: 'interviews/answers/2026-10-27-lagerleitung.csv',
        rows: guide.ids.length,
      },
    });
    // the files the hand-over names, by the sha256 the script printed
    const sheet = await readFile(inWs(out.sheet.path), 'utf8');
    expect(sha256(sheet)).toBe(out.sheet.sha256);
    expect(sheet.startsWith('# Zusammenfassung zum Gegenlesen\n')).toBe(true);
    expect(sheet).not.toMatch(/src[:-]|#T\d|q-[0-9a-f]{16}/);
    const csvFile = inWs(out.answersCsv?.path ?? '');
    const csv = await readFile(csvFile, 'utf8');
    expect(sha256(csv)).toBe(out.answersCsv?.sha256);
    // it reads back as the CLI and the web read an answer sheet
    expect(readAnswerSheet(csv).map((row) => [row.id, row.text])).toEqual(
      guide.ids.map((id, i) => [id, ANSWERS[i]]),
    );

    // the consultant's dry run, with the plugin's CLI, as the hand-over prints it
    const dry = await plugin('analyzr.mjs', [
      '--url',
      server.url,
      'questions',
      'answer',
      '-p',
      P,
      '--from',
      csvFile,
      '--dry-run',
      '--json',
    ]);
    expect(dry, dry.stderr).toMatchObject({ code: 0, stderr: '' });
    const outcome = json<{
      dryRun: boolean;
      counts: Record<string, number>;
      rows: { id: string; outcome: string }[];
    }>(dry);
    expect(outcome.dryRun).toBe(true);
    expect(outcome.counts).toMatchObject({
      recorded: guide.ids.length,
      unchanged: 0,
      unknown: 0,
      invalid: 0,
    });
    expect(outcome.rows.map((row) => [row.id, row.outcome])).toEqual(
      guide.ids.map((id) => [id, 'recorded']),
    );
    // nothing stored
    const listed = await analyzr(['questions', 'list', '-p', P, '--format', 'json']);
    const items = JSON.parse(listed.out) as { id: string; answers: unknown[] }[];
    for (const id of guide.ids) expect(items.find((q) => q.id === id)?.answers, id).toEqual([]);
  });

  it('refuses a facts file changed after its scan and a segment the transcript lacks, never writing (D3)', async () => {
    const sheet = await readFile(inWs('interviews/sheets/2026-10-27-lagerleitung.md'), 'utf8');
    const text = facts(guide.ids);
    await writeFile(inWs(FACTS), `${text}# geändert\n`);
    const unscanned = await plugin('analyzr-interview.mjs', [
      'facts',
      inWs(FACTS),
      '--workspace',
      ws(),
      '--replace',
    ]);
    expect(unscanned.code).toBe(1);
    expect(errorCodes(unscanned)).toEqual(['not-scanned']);
    await writeFile(inWs(FACTS), text.replace(`${src.lager}#T5]`, `${src.lager}#T999]`));
    expect(
      (await plugin('transcript-prep.mjs', ['scan', '--workspace', ws(), inWs(FACTS)])).code,
    ).toBe(0);
    const unknown = await plugin('analyzr-interview.mjs', [
      'facts',
      inWs(FACTS),
      '--workspace',
      ws(),
      '--replace',
    ]);
    expect(unknown.code).toBe(1);
    expect(json<FactsOut>(unknown).errors.map((e) => [e.path, e.code])).toEqual([
      ['processes[0].steps[0].cites[0]', 'unknown-segment'],
    ]);
    expect(await readFile(inWs('interviews/sheets/2026-10-27-lagerleitung.md'), 'utf8')).toBe(
      sheet,
    );
    // back to the checked facts
    await writeFile(inWs(FACTS), text);
  });

  it('plans the drafts as told to interview/<process>, bundles them derived as-told, previews read-only and imports them as derived as-told; a second interview updates its draft (D4)', async () => {
    const folder = (day: string) => inWs('specs', `${day}-interview`);
    const reports = (day: string, kind: string) => inWs('reports', `${day}-interview.${kind}.json`);
    const bundleOf = (day: string) => inWs('bundles', `${day}-interview`);
    await mkdir(folder('2026-10-27'), { recursive: true });
    await writeFile(
      path.join(folder('2026-10-27'), 'wareneingang.spec.yaml'),
      draft('Wareneingang', [src.lager]),
    );
    await writeFile(
      path.join(folder('2026-10-27'), 'inventur.spec.yaml'),
      draft('Inventur', [src.lager]),
    );
    await mkdir(folder('2026-10-28'), { recursive: true });
    await writeFile(
      path.join(folder('2026-10-28'), 'inventur.spec.yaml'),
      draft('Inventur', [src.lager, src.controlling], true),
    );

    type Plan = {
      firstImport: boolean;
      examples: { key: string }[];
      attention: { items: { key: string; status: string; flags: string[] }[] };
      absent: { items: { key: string }[] };
    };
    type Imported = {
      counts: Record<string, number>;
      files: { modelKey: string; trust?: { class: string; reasons: string[] } }[];
    };
    /**
     * Steps 6.3 and 6.4 for one interview's folder: validate, plan, plan --write, scan (the drafts
     * and the keys plan --write wrote, round 9), bundle, preview.
     */
    const draftsOf = async (day: string, first: boolean) => {
      const specs = folder(day);
      const valid = await plugin('analyzr-spec.mjs', ['validate', specs]);
      expect(valid, valid.stdout).toMatchObject({ code: 0, stderr: '' });
      const plan = [
        'plan',
        specs,
        '--workspace',
        ws(),
        '--system',
        'interview',
        ...(first ? ['--prefix', 'interview'] : []),
      ];
      const shown = await plugin('analyzr-spec.mjs', [...plan, '--json-out', reports(day, 'plan')]);
      expect(shown, shown.stderr).toMatchObject({ code: 0, stderr: '' });
      // after the consultant's yes to the keys
      const confirmed = await plugin('analyzr-spec.mjs', [...plan, '--write']);
      expect(confirmed, confirmed.stderr).toMatchObject({ code: 0, stderr: '' });
      const scan = await plugin('transcript-prep.mjs', ['scan', '--workspace', ws(), specs]);
      expect(json<{ clean: boolean }>(scan).clean, scan.stdout).toBe(true);
      const bundled = await plugin('analyzr-spec.mjs', [
        'bundle',
        specs,
        '--workspace',
        ws(),
        '--system',
        'interview',
        '--out',
        bundleOf(day),
        '--exported-at',
        day,
        '--json-out',
        reports(day, 'bundle'),
      ]);
      expect(bundled, bundled.stdout + bundled.stderr).toMatchObject({ code: 0, stderr: '' });
      const manifest = await readFile(path.join(bundleOf(day), 'analyzr-import.json'), 'utf8');
      expect(json<{ manifestSha256: string }>(bundled).manifestSha256).toBe(sha256(manifest));
      const parsed = ImportManifest.safeParse(JSON.parse(manifest));
      expect(parsed.success, JSON.stringify(parsed.error)).toBe(true);
      const preview = await plugin('analyzr-read.mjs', [
        'preview',
        bundleOf(day),
        '-p',
        P,
        '--url',
        server.url,
        '--json-out',
        reports(day, 'preview'),
      ]);
      expect(preview, preview.stdout + preview.stderr).toMatchObject({ code: 0, stderr: '' });
      return {
        plan: json<Plan>(shown),
        bundle: json<{ counts: Record<string, number> }>(bundled),
        manifest: JSON.parse(manifest) as {
          source: { system: string };
          files: { key: string; externalPath: string; derived: unknown; externalId?: string }[];
        },
        preview: json<{ counts: Record<string, number> }>(preview),
      };
    };
    /** The consultant's import with the plugin's CLI (the agent never runs it). */
    const imported = async (day: string): Promise<Imported> => {
      const r = await plugin('analyzr.mjs', [
        '--url',
        server.url,
        'import',
        bundleOf(day),
        '-p',
        P,
        '--json',
      ]);
      expect(r, r.stderr).toMatchObject({ code: 0, stderr: '' });
      return json<Imported>(r);
    };

    // the first interview: both processes, keys of their own below interview/
    const one = await draftsOf('2026-10-27', true);
    expect(one.plan.firstImport).toBe(true);
    expect(one.plan.examples.map((e) => e.key)).toEqual([
      'interview/inventur',
      'interview/wareneingang',
    ]);
    expect(one.plan.attention.items).toEqual([]);
    expect(one.bundle.counts).toMatchObject({
      models: 2,
      asTold: 2,
      reconstructed: 0,
      converted: 0,
      failed: 0,
    });
    expect(one.manifest.source.system).toBe('interview');
    const asTold = (from: string[]) => ({ kind: 'as-told', converter: null, llmModel: LLM, from });
    expect(one.manifest.files.map((f) => [f.key, f.externalPath, f.derived])).toEqual([
      ['interview/inventur', 'Inventur', asTold([src.lager])],
      ['interview/wareneingang', 'Wareneingang', asTold([src.lager])],
    ]);
    for (const f of one.manifest.files) expect(f, f.key).not.toHaveProperty('externalId');
    expect(one.preview.counts).toMatchObject({ created: 2, revised: 0, failed: 0 });
    const first = await imported('2026-10-27');
    expect(first.counts).toEqual({ created: 2, revised: 0, unchanged: 0, failed: 0 });
    expect(first.files.map((f) => [f.modelKey, f.trust])).toEqual([
      ['interview/inventur', derivedAsTold],
      ['interview/wareneingang', derivedAsTold],
    ]);

    // the second interview about Inventur: the same key, the merged draft replaces the first,
    // Wareneingang is absent here but not missing
    const two = await draftsOf('2026-10-28', false);
    expect(two.plan.firstImport).toBe(false);
    expect(two.plan.attention.items).toEqual([
      expect.objectContaining({
        key: 'interview/inventur',
        status: 'known',
        flags: ['replaces-known-model'],
      }),
    ]);
    expect(two.plan.absent.items.map((e) => e.key)).toEqual(['interview/wareneingang']);
    expect(two.manifest.files.map((f) => [f.key, f.derived])).toEqual([
      ['interview/inventur', asTold([src.lager, src.controlling])],
    ]);
    expect(two.preview.counts).toMatchObject({ created: 0, revised: 1, failed: 0 });
    const second = await imported('2026-10-28');
    expect(second.counts).toEqual({ created: 0, revised: 1, unchanged: 0, failed: 0 });
    expect(second.files.map((f) => [f.modelKey, f.trust])).toEqual([
      ['interview/inventur', derivedAsTold],
    ]);

    const models = await plugin('analyzr.mjs', [
      '--url',
      server.url,
      'models',
      'list',
      '-p',
      P,
      '--json',
    ]);
    const listed = JSON.parse(models.stdout) as {
      key: string;
      trust: { derivedKind: string } | null;
    }[];
    expect(
      listed
        .filter((m) => m.key.startsWith('interview/'))
        .map((m) => [m.key, m.trust?.derivedKind]),
    ).toEqual([
      ['interview/inventur', 'as-told'],
      ['interview/wareneingang', 'as-told'],
    ]);
  });

  it('names nobody: no name, contact data or line of the fixtures in any script output or in what leaves the workspace', async () => {
    // the fixtures' people and their contact data (tools/integrate/test/transcript-support.ts
    // SECRETS; numbers as whole words, so an id or a hash never counts)
    const people = [
      /\bErika\b/iu,
      /\bMustermann/iu,
      /\bMax\b/u,
      /\bMAX\b/u,
      /\bJana\b/iu,
      /\bBeispiel\b(?<!zum Beispiel)/u,
      /\bEri\b/u,
      /\bKowalski\b/iu,
      /lager@nordwind-handel\.example/iu,
      /erika punkt mustermann/iu,
      /030 23125 00\d/u,
      /Durchwahl 215/u,
      /DE89 3704/u,
      /DE12 3704/u,
      /Speicherstraße/u,
      /\b26721\b/u,
      /\b8000123456\b/u,
      /\b4711\b/u,
      /Projekt Falke/iu,
    ];
    const words = (text: string) => text.replace(/\s+/gu, ' ').trim();
    /** Each run of `n` words of every kept segment of both prepared transcripts. */
    const runs = async (n: number): Promise<string[]> => {
      const out: string[] = [];
      for (const id of [src.lager, src.controlling]) {
        const t = JSON.parse(await readFile(inWs('interviews', id, 'transcript.json'), 'utf8')) as {
          segments: { text: string; omitted?: boolean }[];
        };
        for (const s of t.segments.filter((x) => x.omitted !== true)) {
          const w = words(s.text).split(' ');
          for (let i = 0; i + n <= w.length; i++) out.push(w.slice(i, i + n).join(' '));
        }
      }
      return out;
    };
    expect(said.length).toBeGreaterThan(20);
    const six = await runs(6);
    expect(six.length).toBeGreaterThan(100);
    for (const { what, text } of said) {
      expect(people.filter((re) => re.test(text)).map(String), what).toEqual([]);
      const flat = words(text);
      expect(
        six.filter((run) => flat.includes(run)),
        what,
      ).toEqual([]);
    }
    // what goes to the interviewee and to analyzr
    const eight = await runs(8);
    const leaving = [
      'interviews/sheets/2026-10-27-lagerleitung.md',
      'interviews/answers/2026-10-27-lagerleitung.csv',
      'bundles/2026-10-27-interview/analyzr-import.json',
      'bundles/2026-10-27-interview/interview/inventur.bpmn',
      'bundles/2026-10-27-interview/interview/wareneingang.bpmn',
      'bundles/2026-10-28-interview/interview/inventur.bpmn',
    ];
    for (const file of leaving) {
      const text = await readFile(inWs(file), 'utf8');
      expect(people.filter((re) => re.test(text)).map(String), file).toEqual([]);
      const flat = words(text);
      expect(
        eight.filter((run) => flat.includes(run)),
        file,
      ).toEqual([]);
    }
  });
});

describe('agent tokens and the MCP bridge', () => {
  it('analyzr token create issues a token that sees exactly its project', async () => {
    const r = await analyzr([
      'token',
      'create',
      '--project',
      'nordwind-handel',
      '--name',
      'e2e',
      '--scopes',
      'analyzr:read',
      '--expires',
      '7d',
      '--json',
    ]);
    expect(r.code).toBe(0);
    const token = JSON.parse(r.out) as { secret: string; scopes: string[] };
    expect(token.scopes).toEqual(['analyzr:read']);
    agentSecret = token.secret;

    const asAgent = await status({ ANALYZR_TOKEN: agentSecret });
    expect(asAgent.me).toMatchObject({ kind: 'service' });
    expect(asAgent.projects.map((p) => p.key)).toEqual(['nordwind-handel']);
  });

  function bridge(token: string): StdioClientTransport {
    return new StdioClientTransport({
      command: process.execPath,
      args: [CLI_MAIN, 'mcp'],
      env: cleanEnv({ ANALYZR_URL: server.url, ANALYZR_TOKEN: token }),
      stderr: 'pipe',
    });
  }

  it('speaks 2025-11-25 over stdio (Claude Desktop): initialize, tools/list, list_processes', async () => {
    const client = new Client({ name: 'claude-desktop-e2e', version: '0' });
    clients.push(client);
    await client.connect(bridge(agentSecret));
    expect(client.getNegotiatedProtocolVersion()).toBe('2025-11-25');
    expect(client.getServerVersion()).toMatchObject({ name: 'analyzr' });
    expect(client.getInstructions()).toMatch(/only propose/);

    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(
      expect.arrayContaining(['list_projects', 'list_processes', 'get_process', 'get_model_xml']),
    );
    const result = await client.callTool({
      name: 'list_processes',
      arguments: { projectId: 'nordwind-handel', limit: 200 },
    });
    expect(result.isError).not.toBe(true);
    const { items } = result.structuredContent as { items: { modelKey: string }[] };
    expect(items).toHaveLength(31);
    expect(items.map((i) => i.modelKey)).toContain('finanzen/gutschrift');

    const other = await client.callTool({
      name: 'list_processes',
      arguments: { projectId: 'stadtwerke-auental' },
    });
    expect(other.isError).toBe(true);
    await client.close();
  });

  it('speaks 2026-07-28 through the same bridge (version negotiation)', async () => {
    const client = new Client(
      { name: 'modern-e2e', version: '0' },
      { versionNegotiation: { mode: 'auto' } },
    );
    clients.push(client);
    await client.connect(bridge(agentSecret));
    expect(client.getNegotiatedProtocolVersion()).toBe('2026-07-28');
    expect(client.getProtocolEra()).not.toBe('legacy');
    const { tools } = await client.listTools();
    expect(tools.length).toBeGreaterThanOrEqual(8);
    const result = await client.callTool({ name: 'list_projects', arguments: {} });
    expect(JSON.stringify(result.structuredContent)).toContain('nordwind-handel');
    await client.close();
  });

  it('reports a revoked token to the MCP client instead of hanging', async () => {
    const list = await analyzr(['token', 'list', '-p', 'nordwind-handel', '--json']);
    const [token] = JSON.parse(list.out) as { id: string }[];
    expect(
      (await analyzr(['token', 'revoke', token?.id ?? '', '-p', 'nordwind-handel'])).code,
    ).toBe(0);

    const client = new Client({ name: 'revoked-e2e', version: '0' });
    clients.push(client);
    await expect(client.connect(bridge(agentSecret))).rejects.toThrow(/rejected the agent token/);
  });
});

describe('analyzr value-chain', () => {
  const golden = path.join(REPO_ROOT, 'eval/value-chains/nordwind-handel/value-chain.vc.json');

  it('pushes the golden dev chain (r1), finds it unchanged and pulls it back byte for byte', async () => {
    const created = await analyzr([
      'value-chain',
      'push',
      golden,
      '-p',
      'nordwind-handel',
      '--json',
    ]);
    expect(created.err).toBe('');
    expect(created.code).toBe(0);
    expect(JSON.parse(created.out)).toMatchObject({
      dryRun: false,
      outcome: 'created',
      valueChain: { key: 'main', headRev: 1 },
    });

    const again = await analyzr(['value-chain', 'push', golden, '-p', 'nordwind-handel']);
    expect(again.code).toBe(0);
    expect(again.out).toBe('nordwind-handel: value chain unchanged r1\n');

    const token = await analyzr([
      'token',
      'create',
      '-p',
      'nordwind-handel',
      '--name',
      'e2e-chain',
      '--scopes',
      'analyzr:read',
      '--json',
    ]);
    const { secret } = JSON.parse(token.out) as { secret: string };
    const out = path.join(dir, 'pulled.vc.json');
    const pulled = await analyzr(['value-chain', 'pull', '-p', 'nordwind-handel', '-o', out], {
      ANALYZR_TOKEN: secret,
    });
    expect(pulled.code).toBe(0);
    expect(pulled.err).toMatch(/^r1 [0-9a-f]{64}\n$/);
    expect(await readFile(out)).toEqual(await readFile(golden));

    // Agents never edit the chain: the CLI refuses an agent token before any request.
    const refused = await analyzr(['value-chain', 'push', golden, '-p', 'nordwind-handel'], {
      ANALYZR_TOKEN: secret,
    });
    expect(refused.code).toBe(1);
    expect(refused.err).toContain('agents never edit the value chain');

    // An edit of the pulled file saves only on the revision it came from (--base r1).
    const edited = path.join(dir, 'edited.vc.json');
    const doc = JSON.parse(await readFile(out, 'utf8')) as { meta: { name: string } };
    await writeFile(edited, JSON.stringify({ ...doc, meta: { name: `${doc.meta.name} (2)` } }));
    const unbased = await analyzr(['value-chain', 'push', edited, '-p', 'nordwind-handel']);
    expect(unbased.code).toBe(1);
    expect(unbased.err).toContain('pass --base with the revision your file comes from');
    const based = await analyzr([
      'value-chain',
      'push',
      edited,
      '-p',
      'nordwind-handel',
      '--base',
      'r1',
    ]);
    expect(based.err).toBe('');
    expect(based.code).toBe(0);
    expect(based.out).toContain('nordwind-handel: value chain revised r2 (from r1)');
    const stale = await analyzr([
      'value-chain',
      'push',
      golden,
      '-p',
      'nordwind-handel',
      '--base',
      'r1',
    ]);
    expect(stale.code).toBe(1);
    expect(stale.err).toContain('the value chain is at r2; pull first');
  });

  it('seed --value-chains leaves the edited chain unchanged', async () => {
    const r = await analyzr(['seed', 'nordwind-handel', '--value-chains']);
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    expect(r.out).toContain(
      '  value chain: exists r2, differs from the golden chain: left unchanged\n',
    );
    const pulled = await analyzr(['value-chain', 'pull', '-p', 'nordwind-handel']);
    expect(pulled.err).toMatch(/^r2 /);
  });
});

describe('analyzr rules (owner decision 19)', () => {
  interface LandscapeRelation {
    id: string;
    type: string;
    from: string;
    to: string;
    status: string;
    tier: string;
  }

  async function owner(pathname: string, init: RequestInit = {}): Promise<Response> {
    const ownerKey = (await readFile(keyFile, 'utf8')).trim();
    return fetch(`${server.url}/api/v1/projects/vc-seed${pathname}`, {
      ...init,
      headers: {
        authorization: `Bearer ${ownerKey}`,
        'content-type': 'application/json',
        ...init.headers,
      },
    });
  }

  it('add → preview → enable → apply → revoke against a real server', async () => {
    // The seeded vc-seed project has no rules.
    const listed = await analyzr(['rules', 'list', '-p', 'vc-seed', '--json']);
    expect(listed.err).toBe('');
    expect(JSON.parse(listed.out)).toMatchObject({
      items: [],
      system: { id: 'analyzr-rules/1.0.0', readOnly: true, accepted: 9 },
    });

    // An agent proposes a pair the rule tier already proposed (key tier) ad hoc.
    const token = await analyzr([
      'token',
      'create',
      '-p',
      'vc-seed',
      '--name',
      'rules-e2e',
      '--scopes',
      'read,propose',
      '--json',
    ]);
    const { secret } = JSON.parse(token.out) as { secret: string };
    const landscape = (await (await owner('/landscape')).json()) as {
      relations: LandscapeRelation[];
    };
    const target = landscape.relations.find(
      (r) => r.status === 'proposed' && r.tier === 'key' && r.type === 'message',
    );
    expect(target).toBeDefined();
    const proposed = await fetch(`${server.url}/api/v1/projects/vc-seed/relations`, {
      method: 'POST',
      headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        type: target?.type,
        from: target?.from,
        to: target?.to,
        confidence: 0.97,
        rationale: 'Gleicher Nachrichtenname auf beiden Seiten.',
        llmModel: 'e2e-model',
      }),
    });
    expect(proposed.status).toBe(200);

    // Agents never see rules: the token gets 403 from the server, and the CLI refuses it.
    const asAgent = await fetch(`${server.url}/api/v1/projects/vc-seed/auto-accept-rules`, {
      headers: { authorization: `Bearer ${secret}` },
    });
    expect(asAgent.status).toBe(403);
    const refused = await analyzr(['rules', 'list', '-p', 'vc-seed'], { ANALYZR_TOKEN: secret });
    expect(refused.code).toBe(1);
    expect(refused.err).toContain('owner-only');

    // add: off by default, with its preview (one open proposal would be accepted).
    const added = await analyzr([
      'rules',
      'add',
      '-p',
      'vc-seed',
      '--name',
      'Schlüssel-Nachrichten',
      '--kind',
      'relation',
      '--tier',
      'key',
      '--min',
      '95%',
      '--type',
      'message',
      '--agent',
      'rules-e2e',
      '--ad-hoc',
      '--json',
    ]);
    expect(added.err).toBe('');
    expect(added.code).toBe(0);
    const created = JSON.parse(added.out) as {
      outcome: string;
      rule: { id: string; revision: number; enabled: boolean };
      preview: { open: { count: number } };
    };
    expect(created).toMatchObject({ outcome: 'created', rule: { revision: 1, enabled: false } });
    expect(created.preview.open.count).toBe(1);
    const id = created.rule.id;

    const preview = await analyzr(['rules', 'preview', id, '-p', 'vc-seed', '--min', '0.98']);
    expect(preview.code).toBe(0);
    expect(preview.out).toContain('open now: 0 proposals would be accepted');

    // enable: a new revision; never retroactive, so it points to apply.
    const enabled = await analyzr(['rules', 'enable', id, '-p', 'vc-seed']);
    expect(enabled.err).toBe('');
    expect(enabled.out).toContain('1 open proposal matches the rule already');
    expect(
      (await (await owner(`/relations/${target?.id}`)).json()) as { status: string },
    ).toMatchObject({ status: 'proposed' });

    // apply: the dry run alone changes nothing; --yes accepts with expectedCount.
    const dry = await analyzr(['rules', 'apply', id, '-p', 'vc-seed']);
    expect(dry.code).toBe(1);
    expect(dry.out).toContain(`dry run: rule ${id} r2 would accept 1 open proposal in vc-seed`);
    const applied = await analyzr(['rules', 'apply', id, '-p', 'vc-seed', '--yes']);
    expect(applied.err).toBe('');
    expect(applied.code).toBe(0);
    expect(applied.out).toContain(`rule ${id} r2 accepted 1 proposal in vc-seed`);
    expect(
      (await (await owner(`/relations/${target?.id}`)).json()) as { status: string },
    ).toMatchObject({ status: 'accepted' });
    const shown = await analyzr(['rules', 'show', id, '-p', 'vc-seed']);
    expect(shown.out).toContain('in force 1, revoked 0');
    expect(shown.out).toMatch(/\n {2}r1 .* off .*\n {2}r2 .* on /);

    // revoke by agent: back to review; a second revocation finds nothing in force.
    const revoked = await analyzr([
      'rules',
      'revoke',
      '-p',
      'vc-seed',
      '--agent',
      'rules-e2e',
      '--reason',
      'Stichprobe',
      '--yes',
    ]);
    expect(revoked.err).toBe('');
    expect(revoked.code).toBe(0);
    expect(revoked.out).toContain('1 auto-acceptance revoked: 1 back to review, 0 obsolete');
    expect(
      (await (await owner(`/relations/${target?.id}`)).json()) as { status: string },
    ).toMatchObject({ status: 'proposed' });
    const again = await analyzr(['rules', 'revoke', id, '-p', 'vc-seed', '--dry-run']);
    expect(again.code).toBe(0);
    expect(again.out).toContain('0 auto-acceptances would be revoked');
    expect(again.out).toContain('1 revoked before');

    // disable: its acceptances stay revocable; the list shows the stats.
    expect((await analyzr(['rules', 'disable', id, '-p', 'vc-seed'])).code).toBe(0);
    const final = await analyzr(['rules', 'list', '-p', 'vc-seed']);
    expect(final.out).toContain(`${id}  "Schlüssel-Nachrichten"  off`);
    expect(final.out).toContain('in force 0, revoked 1');
  });
});
