/**
 * Migration 0028 (M6 S7 step 7, the release) on a database from before it, as
 * the owner's stack is: no claim so far showed an answer, so every task keeps
 * `null` there, whatever its state; the next server start's list names every
 * project with a live model once (`offer-release`), and migrating again adds
 * nothing.
 */
import { randomBytes } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { ProjectId } from '@analyzr/contracts';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { createDatabase, type Database } from '../../src/db/client.ts';
import { MIGRATIONS_DIR, runMigrations } from '../../src/db/migrate.ts';
import { createStore } from '../../src/db/store.ts';

const project = (n: number) => `prj_01J9Z3N4X5Q6R7S8T9V0W1X2R${n}` as ProjectId;
const OWNER = 'prn_01J9Z3N4X5Q6R7S8T9V0W1X2R1';

let name: string;
let database: Database;
let before: string;

async function admin(statement: string): Promise<void> {
  const client = new pg.Client({ connectionString: inject('adminDatabaseUrl') });
  await client.connect();
  try {
    await client.query(statement);
  } finally {
    await client.end();
  }
}

const run = (statement: string) => database.db.execute(sql.raw(statement));

/** The message of the database error a statement raises. */
async function failure(statement: string): Promise<string> {
  try {
    await run(statement);
  } catch (err) {
    return (err as { cause?: { message?: string } }).cause?.message ?? String(err);
  }
  throw new Error('statement succeeded');
}

/** A project whose models (`live` or deleted) each have a claimed task from before. */
const withModels = (n: number, models: readonly ('live' | 'deleted')[]) => `
  INSERT INTO project (id, key, name) VALUES ('${project(n)}', 'mig28-${n}', 'Migration 0028');
  ${models
    .map((state, i) => {
      const id = `m${n}${i}`;
      return `
  INSERT INTO model (id, project_id, key, deleted_seq)
    VALUES ('${id}', '${project(n)}', 'a/${id}', ${state === 'live' ? 'NULL' : '9'});
  INSERT INTO model_revision (id, project_id, model_id, rev, xml, content_hash, facts_hash, facts_version,
                              processes, message_flows, source, principal_id, seq)
    VALUES ('r${id}', '${project(n)}', '${id}', 1, '', 'content', '${'f'.repeat(64)}', 'bpmn-facts/1',
            '[]', '[]', '{}', '${OWNER}', ${i + 1});
  INSERT INTO analysis_task (id, project_id, model_id, revision_id, kind, facts_hash, state, claimed_seq, seq)
    VALUES ('t${id}', '${project(n)}', '${id}', 'r${id}', 'relations', '${'f'.repeat(64)}',
            'claimed', 8, ${i + 1});`;
    })
    .join('')}`;

beforeAll(async () => {
  name = `analyzr_mig28_${randomBytes(6).toString('hex')}`;
  await admin(`CREATE DATABASE "${name}"`);
  const url = new URL(inject('adminDatabaseUrl'));
  url.pathname = `/${name}`;
  database = createDatabase(url.toString(), { max: 2 });

  // The migrations up to 0027, as a database from before the release has them.
  before = await mkdtemp(join(tmpdir(), 'analyzr-mig28-'));
  await cp(MIGRATIONS_DIR, before, { recursive: true });
  const journalPath = join(before, 'meta', '_journal.json');
  const journal = JSON.parse(await readFile(journalPath, 'utf8')) as {
    entries: { tag: string }[];
  };
  journal.entries = journal.entries.filter((e) => e.tag < '0028');
  await writeFile(journalPath, JSON.stringify(journal));
  await migrate(database.db, { migrationsFolder: before });
  await run(`
    INSERT INTO principal (id, kind, iss, subject, handle)
      VALUES ('${OWNER}', 'user', 'urn:analyzr:local', 'owner28', 'owner');
    ${withModels(1, ['live', 'live', 'deleted'])}
    ${withModels(2, ['deleted'])}
    ${withModels(3, [])}
    ${withModels(4, ['live'])}`);
});

afterAll(async () => {
  await database.close();
  await admin(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await rm(before, { recursive: true, force: true });
});

describe('migration 0028 on a database from before the release', () => {
  it('lists each project with a live model once, and has no claim shown an answer', async () => {
    const pending = () =>
      createStore(database.db).read((tx) => tx.startSteps.pending('offer-release'));
    await runMigrations(database.db);
    expect([...(await pending())].sort()).toEqual([project(1), project(4)]);
    const { rows } = await run('SELECT DISTINCT shown_answers FROM analysis_task');
    expect(rows).toEqual([{ shown_answers: null }]);
    await runMigrations(database.db);
    expect(await pending()).toHaveLength(2);
  });

  it('takes a list of ids as what a claim showed, and only the steps it knows', async () => {
    const store = createStore(database.db);
    const shown = async (ids: readonly string[], whole: readonly string[]) => {
      await store.write((tx) => tx.tasks.setShownAnswers(project(4), 'tm40' as never, ids, whole));
      const { rows } = await run(
        `SELECT shown_answers, whole_answers FROM analysis_task WHERE id = 'tm40'`,
      );
      return [rows[0]?.['shown_answers'], rows[0]?.['whole_answers']];
    };
    expect(await shown(['oqa_1', 'oqa_2'], ['oqa_2'])).toEqual([['oqa_1', 'oqa_2'], ['oqa_2']]);
    // That it cut every one is not the same as not to know (0031).
    expect(await shown(['oqa_1'], [])).toEqual([['oqa_1'], []]);
    // None is null, as for a claim from before.
    expect(await shown([], [])).toEqual([null, null]);
    expect(await failure(`UPDATE analysis_task SET shown_answers = '{"oqa_1": true}'`)).toMatch(
      /analysis_task_shown_answers_check/,
    );
    expect(await failure(`UPDATE analysis_task SET whole_answers = '"oqa_1"'`)).toMatch(
      /analysis_task_whole_answers_check/,
    );
    expect(
      await failure(
        `INSERT INTO pending_start_step (project_id, step) VALUES ('${project(3)}', 'something')`,
      ),
    ).toMatch(/pending_start_step_step_check/);
  });
});
