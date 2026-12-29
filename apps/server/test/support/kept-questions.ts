/**
 * What an answer row keeps of its question (M6 S7), as stored and as it is
 * computed from the head facts, for the integration tests of every way to
 * answer.
 */
import type { OpenQuestion, OpenQuestionSubject } from '@analyzr/contracts';
import { sql } from 'drizzle-orm';

import type { Db } from '../../src/db/client.ts';
import { createStore } from '../../src/db/store.ts';
import { OpenQuestionIndex } from '../../src/domain/open-questions/model.ts';
import { subjectVersion } from '../../src/domain/subject-answers.ts';
import { libraryInput } from './open-questions.ts';

/** What an `open_question_answer` row keeps of the question it answers (M6 S7). */
export interface KeptQuestion extends Record<string, unknown> {
  question_id: string;
  question_kind: string | null;
  question_text: string | null;
  subject_version: string | null;
}

/** What the project's answer rows keep of their questions, oldest first. */
export async function keptQuestions(db: Db, projectKey: string): Promise<KeptQuestion[]> {
  const { rows } = await db.execute<KeptQuestion>(
    sql`SELECT a.question_id, a.question_kind, a.question_text, a.subject_version
        FROM open_question_answer a JOIN project p ON p.id = a.project_id
        WHERE p.key = ${projectKey} ORDER BY a.seq`,
  );
  return rows;
}

/** A subject's version from the project's head facts and nothing else, as a later read computes it. */
export async function headSubjectVersion(
  db: Db,
  projectKey: string,
  subject: OpenQuestionSubject,
): Promise<string | null> {
  const empty = await libraryInput([]);
  return createStore(db).read(async (tx) => {
    const project = await tx.projects.findByRef(projectKey);
    if (!project) throw new Error(`no project ${projectKey}`);
    const projectFacts = await tx.facts.headProjectFacts(project.id);
    return subjectVersion(new OpenQuestionIndex({ ...empty, projectFacts }), subject);
  });
}

/** What an answer to this item keeps, given now. */
export async function keptOf(
  db: Db,
  projectKey: string,
  item: OpenQuestion,
): Promise<KeptQuestion> {
  return {
    question_id: item.id,
    question_kind: item.kind,
    question_text: item.text,
    subject_version: await headSubjectVersion(db, projectKey, item.subject),
  };
}
