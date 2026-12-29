/**
 * Migration 0026 (M6 S7 step 1) on a database that already holds answers, as
 * the owner's stack does: every row survives as it was, without a question,
 * and is still read; nothing can fill one in afterwards, since the
 * append-only triggers refuse updates as before; a new answer keeps its
 * question, and the checks refuse half a question.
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

const P: ProjectId = 'prj_01J9Z3N4X5Q6R7S8T9V0W1X2Q1';
const OWNER = 'prn_01J9Z3N4X5Q6R7S8T9V0W1X2Q1';
const VERSION = 'a'.repeat(64);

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

beforeAll(async () => {
  name = `analyzr_mig26_${randomBytes(6).toString('hex')}`;
  await admin(`CREATE DATABASE "${name}"`);
  const url = new URL(inject('adminDatabaseUrl'));
  url.pathname = `/${name}`;
  database = createDatabase(url.toString(), { max: 2 });

  // The migrations up to 0025, as a database from before S7 has them.
  before = await mkdtemp(join(tmpdir(), 'analyzr-mig26-'));
  await cp(MIGRATIONS_DIR, before, { recursive: true });
  const journalPath = join(before, 'meta', '_journal.json');
  const journal = JSON.parse(await readFile(journalPath, 'utf8')) as {
    entries: { tag: string }[];
  };
  journal.entries = journal.entries.filter((e) => e.tag < '0026');
  await writeFile(journalPath, JSON.stringify(journal));
  await migrate(database.db, { migrationsFolder: before });
  // A note on a relation, a note and a withdrawn mark on an element, a mark on a step.
  await run(`
    INSERT INTO principal (id, kind, iss, subject, handle)
      VALUES ('${OWNER}', 'user', 'urn:analyzr:local', 'owner26', 'owner');
    INSERT INTO project (id, key, name) VALUES ('${P}', 'mig26', 'Migration 0026');
    INSERT INTO relation (id, project_id, type, from_ref, to_ref, status, endpoint_state, tier, attrs)
      VALUES ('rel_q1', '${P}', 'message', 'a/x#E', 'b/y#S', 'held', 'ok', 'key', '{}');
    INSERT INTO relation_assertion (id, project_id, relation_id, seq, kind, source_kind, principal_id, rationale)
      VALUES ('asr_q1', '${P}', 'rel_q1', 1, 'note', 'human', '${OWNER}', 'Ja, immer.');
    INSERT INTO open_question_answer (id, project_id, question_id, subject_type, subject_id, kind,
                                      text, note_assertion_id, principal_id, source_kind, seq)
      VALUES ('oqa_q1', '${P}', 'q-00000000000000a1', 'relation', 'rel_q1', 'answer', NULL, 'asr_q1', '${OWNER}', 'human', 2),
             ('oqa_q2', '${P}', 'q-00000000000000a2', 'ref', 'a/x#E', 'answer', 'Ja, macht DHL.', NULL, '${OWNER}', 'human', 3),
             ('oqa_q3', '${P}', 'q-00000000000000a2', 'ref', 'a/x#E', 'outside-landscape', NULL, NULL, '${OWNER}', 'human', 4),
             ('oqa_q4', '${P}', 'q-00000000000000a3', 'step', 'step-a', 'outside-landscape', 'Extern.', NULL, '${OWNER}', 'human', 5);
    INSERT INTO open_question_answer_withdrawal (answer_id, project_id, principal_id, source_kind, seq)
      VALUES ('oqa_q3', '${P}', '${OWNER}', 'human', 6);`);
});

afterAll(async () => {
  await database.close();
  await admin(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await rm(before, { recursive: true, force: true });
});

describe('migration 0026 on existing answers', () => {
  it('leaves every row as it was, without a question, and reads it', async () => {
    const rows = async () => (await run('SELECT * FROM open_question_answer ORDER BY seq')).rows;
    const old = await rows();
    expect(old).toHaveLength(4);
    await runMigrations(database.db);
    const none = { question_kind: null, question_text: null, subject_version: null };
    expect(await rows()).toEqual(old.map((r) => ({ ...r, ...none })));
    const read = await createStore(database.db).read((tx) => tx.openQuestionAnswers.list(P));
    expect(
      read.map((a) => [
        a.id,
        a.answerText,
        a.withdrawal !== null,
        a.questionKind,
        a.questionText,
        a.subjectVersion,
      ]),
    ).toEqual([
      ['oqa_q1', 'Ja, immer.', false, null, null, null],
      ['oqa_q2', 'Ja, macht DHL.', false, null, null, null],
      ['oqa_q3', null, true, null, null, null],
      ['oqa_q4', 'Extern.', false, null, null, null],
    ]);
  });

  it('still refuses to change, delete or empty them', async () => {
    for (const statement of [
      `UPDATE open_question_answer SET kind = kind`,
      `UPDATE open_question_answer SET question_kind = 'held', question_text = 'Gilt das?'`,
      `UPDATE open_question_answer SET subject_version = NULL`,
      `DELETE FROM open_question_answer`,
      `TRUNCATE open_question_answer CASCADE`,
    ]) {
      expect(await failure(statement), statement).toMatch(/is append-only/);
    }
  });

  it('takes a whole question with an answer, never half of one', async () => {
    const insert = (id: string, subject: string, kind: string, text: string, version: string) =>
      `INSERT INTO open_question_answer (id, project_id, question_id, subject_type, subject_id, kind, text,
         principal_id, source_kind, seq, question_kind, question_text, subject_version)
       VALUES ('${id}', '${P}', 'q-00000000000000a4', '${subject}', 'a/x#E', 'answer', 'Ja.', '${OWNER}',
         'human', 7, ${kind}, ${text}, ${version})`;
    const kind = `'call-target-unknown'`;
    const text = `'Welchen Prozess ruft „E“ auf?'`;
    const question = /open_question_answer_question_check/;
    const version = /open_question_answer_subject_version_check/;
    for (const [statement, check] of [
      [insert('oqa_q9', 'ref', kind, 'NULL', 'NULL'), question],
      [insert('oqa_q9', 'ref', 'NULL', text, 'NULL'), question],
      [insert('oqa_q9', 'ref', `'Call Target'`, text, 'NULL'), question],
      [insert('oqa_q9', 'ref', kind, `''`, 'NULL'), question],
      [insert('oqa_q9', 'ref', kind, `repeat('x', 2001)`, 'NULL'), question],
      [insert('oqa_q9', 'ref', 'NULL', 'NULL', `'${VERSION}'`), version],
      [insert('oqa_q9', 'ref', kind, text, `'a/x#E=call:0'`), version],
      [insert('oqa_q9', 'step', kind, text, `'${VERSION}'`), version],
    ] as const) {
      expect(await failure(statement), statement).toMatch(check);
    }
    await run(insert('oqa_q5', 'ref', kind, text, `'${VERSION}'`));
    await run(insert('oqa_q6', 'step', `'step-without-process'`, `repeat('ä', 2000)`, 'NULL'));
    const read = await createStore(database.db).read((tx) => tx.openQuestionAnswers.list(P));
    expect(read.find((a) => a.id === 'oqa_q5')).toMatchObject({
      questionKind: 'call-target-unknown',
      questionText: 'Welchen Prozess ruft „E“ auf?',
      subjectVersion: VERSION,
    });
  });
});
