/**
 * Golden claims (M6 S5a, §4.5 "Live runs"): the claim inputs of a freshly
 * seeded project without human notes stay byte-identical. `nordwind-handel`
 * is imported with the real libraries and its golden value chain created, as
 * `analyzr seed --value-chains` does; then every relations task is claimed,
 * one model at a time in key order (so each claim's `skip` sees the same
 * earlier claims), and the placement task. Each input is normalized (typed
 * ids numbered in order of appearance, timestamps blanked; both differ per
 * run) and pinned by its SHA-256 in `__snapshots__/claims-nordwind-handel.json`.
 *
 * A second project, seeded the same way, first gets a note and an outside
 * mark on every open question whose subject is neither a relation nor a
 * placement, the mark through the actions route where the item offers it and
 * through the sheet's „Liegt außerhalb der Landschaft“ elsewhere. Since the
 * release (S7) agents get those answers: its relations claims list them, its
 * placement claim on each process they are about, and without `answers` they
 * must equal the first project's
 * (`__snapshots__/claims-nordwind-handel-answered.json` pins them with it).
 * The same answers from before migration 0026, which keep no question, reach
 * no agent: there the claims equal the first project's as they are.
 *
 * A third project pins the claims of a project agents have judged (M6 S5b
 * widens a judgement's basis by the pair's last human note): an agent
 * judges every assigned pair, links and no-links in turn, then every model
 * is queued and claimed again. Without a human note those second claims,
 * which list every pair as `judged`, stay byte-identical too
 * (`__snapshots__/claims-nordwind-handel-judged.json`); S5b's own tests are
 * in `answers-rejudged.test.ts`.
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import type {
  ClaimedAnalysis,
  ClaimedRelationsAnalysis,
  OpenQuestionPage,
} from '@analyzr/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { libraryAnalysis } from '../../src/analysis.ts';
import { startTestApp, type TestApp } from '../support/app.ts';
import { corpusFiles, importAll } from '../support/corpus.ts';
import { createTestDatabase, type TestDatabase } from '../support/db.ts';
import {
  asAgent,
  claimKinds,
  item,
  post,
  submission,
  submit,
  type Caller,
} from '../support/pipeline.ts';
import { NORDWIND_CHAIN, chainPath } from '../support/value-chain.ts';

const LANDSCAPE = 'nordwind-handel';

let database: TestDatabase;
let t: TestApp;

const owner = (path: string, init?: RequestInit) => t.asOwner(path, init);

/** Imports the landscape and saves its golden chain, as `analyzr seed --value-chains`. */
async function seed(project: string): Promise<string[]> {
  await t.createProject(project);
  const files = await corpusFiles(LANDSCAPE);
  const outcomes = await importAll(owner, project, files);
  expect(outcomes.every((o) => o.outcome === 'created')).toBe(true);
  const saved = await t.asOwner(chainPath(project, '/content'), {
    method: 'PUT',
    headers: { 'content-type': 'application/json', 'if-none-match': '*' },
    body: await readFile(NORDWIND_CHAIN),
  });
  expect(saved.status).toBe(201);
  return files.map((f) => f.key).sort();
}

const TYPED_ID = /\b([a-z]{3})_[0-7][0-9A-HJKMNP-TV-Z]{25}\b/g;
const TIMESTAMP = /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z\b/g;

type Input = ClaimedAnalysis['input'];

/** Claims every task: relations tasks by model key, then the placement task(s). */
async function claimInputs(project: string, keys: readonly string[]): Promise<[string, Input][]> {
  const inputs: [string, Input][] = [];
  for (const modelKey of keys) {
    const items = await claimKinds(owner, { projectId: project, modelKey, kinds: ['relations'] });
    expect(items, modelKey).toHaveLength(1);
    inputs.push([`relations ${modelKey}`, (items[0] as ClaimedAnalysis).input]);
  }
  for (let i = 0; ; i++) {
    const items = await claimKinds(owner, { projectId: project, kinds: ['placement'] });
    if (items.length === 0) break;
    for (const item of items) inputs.push([`placement ${i}`, item.input]);
  }
  return inputs;
}

/**
 * Claim inputs as `label → sha256` of their normalized JSON. Since owner
 * decision 27 a claim sorts its relations by type and ends, so the digest no
 * longer follows the database's physical row order (two projects seeded
 * alike got different orders on CI).
 */
function digests(inputs: readonly (readonly [string, Input])[]) {
  const ids = new Map<string, string>();
  const out: Record<string, string> = {};
  for (const [label, input] of inputs) {
    const normalized = JSON.stringify(input)
      .replace(TYPED_ID, (id, prefix: string) => {
        let n = ids.get(id);
        if (n === undefined) {
          n = `${prefix}_#${ids.size + 1}`;
          ids.set(id, n);
        }
        return n;
      })
      .replace(TIMESTAMP, '<at>');
    out[label] = createHash('sha256').update(normalized).digest('hex');
  }
  return out;
}

const claimDigests = async (project: string, keys: readonly string[]) =>
  digests(await claimInputs(project, keys));

/**
 * A note and an outside mark on every open question about neither a relation
 * nor a placement (findings, chain findings and signals on a seeded project).
 */
async function answerAll(project: string): Promise<void> {
  const base = `/api/v1/projects/${project}/open-questions`;
  const page = (await (await owner(`${base}?limit=200`)).json()) as OpenQuestionPage;
  const subjects = page.items.filter(
    (q) => q.subject.type !== 'relation' && q.subject.type !== 'placement',
  );
  expect(subjects.length).toBeGreaterThan(50);
  const notes = await post(owner, `${base}/answers`, {
    rows: subjects.map((q) => ({ id: q.id, text: `Antwort zu ${q.subjectLabel}`, kind: '' })),
  });
  expect(notes.status).toBe(200);
  // The one-click mark where the item offers it, S5a's sheet column elsewhere.
  const clickable = subjects.filter((q) => q.actions.some((a) => a.type === 'outside'));
  expect(clickable.length).toBeGreaterThan(0);
  for (const q of clickable) {
    expect((await post(owner, `${base}/${q.id}/actions`, { type: 'outside' })).status).toBe(201);
  }
  const marks = await post(owner, `${base}/answers`, {
    rows: subjects
      .filter((q) => !clickable.includes(q))
      .map((q) => ({
        id: q.id,
        text: `Außerhalb: ${q.subjectLabel}`,
        kind: 'Liegt außerhalb der Landschaft',
      })),
  });
  expect(marks.status).toBe(200);
  const after = (await (
    await owner(`${base}?state=answered&limit=200`)
  ).json()) as OpenQuestionPage;
  expect(after.total).toBe(subjects.length);
}

/** The assigned pairs of a claim, as the server stored them, in its order. */
async function assignmentOf(taskId: string) {
  const { rows } = await database.db.execute(
    sql`SELECT assignment FROM analysis_task WHERE id = ${taskId}`,
  );
  return (rows[0] as { assignment: { type: string; from: string; to: string }[] }).assignment;
}

/** An agent claims every model in key order and judges its pairs, links and no-links in turn. */
async function judgeAll(agent: Caller, project: string, keys: readonly string[]) {
  let judged = 0;
  for (const modelKey of keys) {
    const [claimed] = (await claimKinds(agent, {
      projectId: project,
      modelKey,
      kinds: ['relations'],
    })) as ClaimedRelationsAnalysis[];
    if (!claimed) throw new Error(`no task for ${modelKey}`);
    const pairs = await assignmentOf(claimed.taskId);
    const links = pairs.filter((_, i) => i % 2 === 0);
    const noLinks = pairs.filter((_, i) => i % 2 === 1);
    const result = await submit(
      agent,
      claimed.taskId,
      submission(
        claimed,
        links.map((p) => item(p.type, p.from, p.to)),
        { noLinks: noLinks.map((p) => ({ ...p, reason: 'no-evidence: nein' })) },
      ),
    );
    expect(result.counts.applied, modelKey).toBe(links.length);
    expect(result.noLinks?.counts.stored, modelKey).toBe(noLinks.length);
    expect(result.uncovered?.count, modelKey).toBe(0);
    judged += pairs.length;
  }
  return judged;
}

beforeAll(async () => {
  database = await createTestDatabase();
  t = startTestApp(database, { analysis: libraryAnalysis });
}, 60_000);

afterAll(async () => {
  await database?.drop();
});

let keys: string[] = [];
let golden: Record<string, string> = {};

describe('claims of a seeded project without notes', () => {
  it('stay byte-identical', async () => {
    keys = await seed('golden');
    golden = await claimDigests('golden', keys);
    expect(Object.keys(golden).filter((k) => k.startsWith('placement'))).toHaveLength(1);
    await expect(`${JSON.stringify(golden, null, 2)}\n`).toMatchFileSnapshot(
      '__snapshots__/claims-nordwind-handel.json',
    );
  }, 180_000);

  it('list the answers to open questions and are else byte-identical', async () => {
    expect(Object.keys(golden).length).toBeGreaterThan(0);
    await seed('answered');
    await answerAll('answered');
    const inputs = await claimInputs('answered', keys);
    const listed = {
      relations: inputs.flatMap(([, input]) => ('processes' in input ? [] : (input.answers ?? []))),
      placement: inputs.flatMap(([, input]) =>
        'processes' in input ? input.processes.flatMap((p) => p.answers ?? []) : [],
      ),
    };
    for (const [kind, answers] of Object.entries(listed)) {
      expect(answers.filter((a) => a.outside).length, kind).toBeGreaterThan(20);
      expect(answers.filter((a) => !a.outside).length, kind).toBeGreaterThan(20);
    }
    const bare = <T extends { answers?: unknown }>({ answers: _, ...rest }: T) => rest;
    const without = inputs.map(
      ([label, input]) =>
        [
          label,
          'processes' in input ? { ...input, processes: input.processes.map(bare) } : bare(input),
        ] as const,
    );
    expect(digests(without)).toEqual(golden);
    await expect(`${JSON.stringify(digests(inputs), null, 2)}\n`).toMatchFileSnapshot(
      '__snapshots__/claims-nordwind-handel-answered.json',
    );
  }, 180_000);

  it('stay byte-identical with answers from before migration 0026', async () => {
    await seed('earlier');
    await answerAll('earlier');
    // As the migration left them, without the question they answer; the rows are append-only.
    await database.db.transaction(async (tx) => {
      await tx.execute(sql`ALTER TABLE open_question_answer DISABLE TRIGGER USER`);
      await tx.execute(
        sql`UPDATE open_question_answer
            SET question_kind = NULL, question_text = NULL, subject_version = NULL
            WHERE project_id = (SELECT id FROM project WHERE key = 'earlier')`,
      );
      await tx.execute(sql`ALTER TABLE open_question_answer ENABLE TRIGGER USER`);
    });
    expect(await claimDigests('earlier', keys)).toEqual(golden);
  }, 180_000);

  it('stay byte-identical where agents judged every pair', async () => {
    const all = await seed('judged');
    const { secret } = await t.createToken('judged', ['analyzr:read', 'analyzr:propose']);
    const agent = asAgent(t, secret);
    expect(await judgeAll(agent, 'judged', all)).toBeGreaterThan(20);
    const requeued = await post(owner, '/api/v1/projects/judged/analyses/requeue', {
      modelKeys: all,
    });
    expect(requeued.status).toBe(200);
    const again = await claimDigests('judged', all);
    // Nothing is left to judge: every pair is in `judged`.
    const { rows } = await database.db.execute(
      sql`SELECT coalesce(sum(jsonb_array_length(t.assignment)), 0)::int AS n
          FROM analysis_task t JOIN project p ON p.id = t.project_id
          WHERE p.key = 'judged' AND t.kind = 'relations' AND t.state = 'claimed'`,
    );
    expect(rows[0]).toEqual({ n: 0 });
    await expect(`${JSON.stringify(again, null, 2)}\n`).toMatchFileSnapshot(
      '__snapshots__/claims-nordwind-handel-judged.json',
    );
  }, 180_000);
});
