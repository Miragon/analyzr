/**
 * Migration 0030 (M6 §3.12, step 4) on a database from before it, whose server
 * stored the names of empty pools and subprocesses already (migration 0029):
 * the next server start still adds them to the facts of every revision that
 * has such a box, and to none without; nothing stored changes, and every
 * project with a live model is offered once more.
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
const HASH = 'f'.repeat(64);
const BOX = JSON.stringify([
  {
    kind: 'pool',
    ref: 'a/m#Pool',
    elementId: 'Pool',
    name: 'Kunde',
    processId: null,
    scope: null,
    documentation: null,
  },
]);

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

/** A model with its revisions, the last one the head, by what is stored of their boxes. */
const model = (
  n: number,
  id: string,
  revisions: readonly { boxes: string | null; upstream?: string }[],
  deleted = false,
) => `
  INSERT INTO model (id, project_id, key, deleted_seq)
    VALUES ('${id}', '${project(n)}', 'a/${id}', ${deleted ? '9' : 'NULL'});
  ${revisions
    .map(
      ({ boxes, upstream }, i) => `
  INSERT INTO model_revision (id, project_id, model_id, rev, xml, content_hash, facts_hash, facts_version,
                              processes, message_flows, empty_boxes, source, principal_id, seq)
    VALUES ('${id}-${i + 1}', '${project(n)}', '${id}', ${i + 1}, '', 'content-${i}', '${HASH}', 'bpmn-facts/1',
            '[]', '[]', ${boxes === null ? 'NULL' : `'${boxes}'`},
            '${JSON.stringify(upstream === undefined ? {} : { upstream: { revisionId: upstream } })}',
            '${OWNER}', ${i + 1});`,
    )
    .join('')}
  UPDATE model SET head_revision_id = '${id}-${revisions.length}' WHERE id = '${id}';`;

beforeAll(async () => {
  name = `analyzr_mig30_${randomBytes(6).toString('hex')}`;
  await admin(`CREATE DATABASE "${name}"`);
  const url = new URL(inject('adminDatabaseUrl'));
  url.pathname = `/${name}`;
  database = createDatabase(url.toString(), { max: 2 });

  // The migrations up to 0029, as a database from before the release has them.
  before = await mkdtemp(join(tmpdir(), 'analyzr-mig30-'));
  await cp(MIGRATIONS_DIR, before, { recursive: true });
  const journalPath = join(before, 'meta', '_journal.json');
  const journal = JSON.parse(await readFile(journalPath, 'utf8')) as {
    entries: { tag: string }[];
  };
  journal.entries = journal.entries.filter((e) => e.tag < '0030');
  await writeFile(journalPath, JSON.stringify(journal));
  await migrate(database.db, { migrationsFolder: before });
  await run(`
    INSERT INTO principal (id, kind, iss, subject, handle)
      VALUES ('${OWNER}', 'user', 'urn:analyzr:local', 'owner30', 'owner');
    ${[1, 2, 3].map((n) => `INSERT INTO project (id, key, name) VALUES ('${project(n)}', 'mig30-${n}', 'Migration 0030');`).join('\n')}
    ${model(1, 'boxed', [{ boxes: BOX }])}
    ${model(1, 'plain', [{ boxes: '[]' }])}
    ${model(1, 'unread', [{ boxes: null }])}
    ${model(1, 'amended', [{ boxes: BOX }, { boxes: BOX, upstream: 'amended-1' }])}
    ${model(1, 'replaced', [{ boxes: BOX }, { boxes: '[]' }])}
    ${model(2, 'gone', [{ boxes: BOX }], true)}`);
});

afterAll(async () => {
  await database.close();
  await admin(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await rm(before, { recursive: true, force: true });
});

describe('migration 0030 on a database whose server knew the empty boxes', () => {
  it('leaves the revisions with a box, or never read for one, to the next start', async () => {
    await runMigrations(database.db);
    const store = createStore(database.db);
    const unread = await store.read((tx) => tx.revisions.unreadBoxes());
    expect(unread.map((u) => [u.revisionId, u.boxes?.length ?? null]).sort()).toEqual([
      ['amended-1', 1],
      ['amended-2', 1],
      ['boxed-1', 1],
      ['unread-1', null],
    ]);
    // What is stored stays: the hash judgements and answers rest on, and the boxes.
    const { rows } = await run(`SELECT id, facts_hash, boxed_facts_hash, empty_boxes
      FROM model_revision WHERE id IN ('plain-1', 'boxed-1') ORDER BY id`);
    expect(rows).toEqual([
      {
        id: 'boxed-1',
        facts_hash: HASH,
        boxed_facts_hash: null,
        empty_boxes: JSON.parse(BOX) as unknown,
      },
      { id: 'plain-1', facts_hash: HASH, boxed_facts_hash: HASH, empty_boxes: [] },
    ]);
  });

  it('has every project with a live model offered once more', async () => {
    const pending = () =>
      createStore(database.db).read((tx) => tx.startSteps.pending('offer-release'));
    expect(await pending()).toEqual([project(1)]);
    await runMigrations(database.db);
    expect(await pending()).toEqual([project(1)]);
  });
});
