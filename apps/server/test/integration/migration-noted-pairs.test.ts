/**
 * Migration 0025 (M6 S5b) on a database that already holds notes, as the
 * owner's stack does: the list of the one-time step `requeue-noted-pairs`
 * names every project with a human note on a relation once, and no other;
 * migrating again adds nothing. What the server then queues is in
 * `answers-rejudged.test.ts`.
 */
import { randomBytes } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { createDatabase, type Database } from '../../src/db/client.ts';
import { MIGRATIONS_DIR, runMigrations } from '../../src/db/migrate.ts';

const project = (n: number) => `prj_01J9Z3N4X5Q6R7S8T9V0W1X2N${n}`;
const OWNER = 'prn_01J9Z3N4X5Q6R7S8T9V0W1X2N1';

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

/** A project with one held relation and `notes` human notes on it. */
const held = (n: number, notes: number) => `
  INSERT INTO project (id, key, name) VALUES ('${project(n)}', 'mig25-${n}', 'Migration 0025');
  INSERT INTO relation (id, project_id, type, from_ref, to_ref, status, endpoint_state, tier, attrs)
    VALUES ('rel_n${n}', '${project(n)}', 'message', 'a/x#E', 'b/y#S', 'held', 'ok', 'key', '{}');
  INSERT INTO relation_assertion (id, project_id, relation_id, seq, kind, verdict, source_kind, principal_id, rationale)
    VALUES ('asr_n${n}d', '${project(n)}', 'rel_n${n}', 1, 'decision', 'hold', 'human', '${OWNER}', 'Offen.');
  ${Array.from(
    { length: notes },
    (_, i) => `
  INSERT INTO relation_assertion (id, project_id, relation_id, seq, kind, source_kind, principal_id, rationale)
    VALUES ('asr_n${n}${i}', '${project(n)}', 'rel_n${n}', ${i + 2}, 'note', 'human', '${OWNER}', 'Ja.');`,
  ).join('')}`;

beforeAll(async () => {
  name = `analyzr_mig25_${randomBytes(6).toString('hex')}`;
  await admin(`CREATE DATABASE "${name}"`);
  const url = new URL(inject('adminDatabaseUrl'));
  url.pathname = `/${name}`;
  database = createDatabase(url.toString(), { max: 2 });

  // The migrations up to 0024, as a database from before S5b has them.
  before = await mkdtemp(join(tmpdir(), 'analyzr-mig25-'));
  await cp(MIGRATIONS_DIR, before, { recursive: true });
  const journalPath = join(before, 'meta', '_journal.json');
  const journal = JSON.parse(await readFile(journalPath, 'utf8')) as {
    entries: { tag: string }[];
  };
  journal.entries = journal.entries.filter((e) => e.tag < '0025');
  await writeFile(journalPath, JSON.stringify(journal));
  await migrate(database.db, { migrationsFolder: before });
  await database.db.execute(
    sql.raw(`
      INSERT INTO principal (id, kind, iss, subject, handle)
        VALUES ('${OWNER}', 'user', 'urn:analyzr:local', 'owner25', 'owner');
      ${held(1, 2)}
      ${held(2, 0)}
      ${held(3, 1)}`),
  );
});

afterAll(async () => {
  await database.close();
  await admin(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await rm(before, { recursive: true, force: true });
});

describe('migration 0025 on existing notes', () => {
  it('lists each project with a note on a relation once', async () => {
    const pending = async () =>
      (
        await database.db.execute(
          sql`SELECT project_id, step FROM pending_start_step ORDER BY project_id`,
        )
      ).rows;
    await runMigrations(database.db);
    const listed = [1, 3].map((n) => ({ project_id: project(n), step: 'requeue-noted-pairs' }));
    expect(await pending()).toEqual(listed);
    await runMigrations(database.db);
    expect(await pending()).toEqual(listed);
  });
});
