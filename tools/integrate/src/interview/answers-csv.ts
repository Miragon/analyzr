/**
 * The answers of an interview as an answer sheet (M6 S6 step 4, D5; plugin 0.1.7): the CSV
 * analyzr's export „Zum Ausfüllen (CSV)“ writes, with the answers filled in, for „Antworten aus
 * CSV übernehmen …“ in the web and `analyzr questions answer -p <project> --from <csv>` (the
 * consultant's, never the agent's). One row per answered question, in the guide's order, with
 * the server's five columns and cells (`apps/server/src/domain/open-questions/export.ts`
 * `renderOpenQuestionsCsv`, which test/interview-facts.test.ts compares byte for byte): UTF-8 with
 * a byte order mark, `;`, CRLF, every cell quoted and a cell a spreadsheet would run as a formula
 * protected with a leading `'` (the contracts' `protectCell`). The answer is a note (the sheet has
 * no `Antwortart`), normalised as analyzr stores it and at most {@link MAX_ANSWER_CHARS}
 * characters. Pure.
 */
import { CSV_BOM, CSV_SEPARATOR, protectCell } from '@analyzr/contracts/open-question-csv';

/**
 * The sheet's columns, `OPEN_QUESTION_CSV_COLUMNS` of `@analyzr/contracts` (its zod module is
 * not bundled; test/interview-facts.test.ts compares them).
 */
export const ANSWER_SHEET_COLUMNS = ['id', 'Art', 'Frage', 'Ansprechpartner', 'Antwort'] as const;

/** Longest answer analyzr takes (`MAX_ANSWER_CHARS` of `@analyzr/contracts`, UTF-16 units). */
export const MAX_ANSWER_CHARS = 2000;

/** An answer as analyzr compares and stores it (`normalizeAnswerText`): LF, NFC, trimmed. */
export function normalizeAnswer(text: string): string {
  return text.replace(/\r\n?/g, '\n').normalize('NFC').trim();
}

/** What a row needs of a guide's question (its record `<name>.guide.json`). */
export interface SheetQuestion {
  id: string;
  kindLabel: string;
  text: string;
  /** The reason (an agent's attributed), `null` without one. */
  detail: string | null;
  subjectLabel: string;
  contact: string;
}

const quoteCell = (value: string): string => `"${protectCell(value).replaceAll('"', '""')}"`;

/** The `Frage` cell as the server writes it: the question, its reason, then „Betrifft“. */
function questionCell(q: SheetQuestion): string {
  const asked = q.detail === null ? q.text : `${q.text} ${q.detail}`;
  return `${asked}\n\nBetrifft: ${q.subjectLabel}`;
}

/** The answer sheet of `rows` (in the guide's order). */
export function renderAnswersCsv(
  rows: readonly { question: SheetQuestion; answer: string }[],
): string {
  const lines: string[][] = [
    [...ANSWER_SHEET_COLUMNS],
    ...rows.map(({ question: q, answer }) => [
      q.id,
      q.kindLabel,
      questionCell(q),
      q.contact,
      normalizeAnswer(answer),
    ]),
  ];
  return `${CSV_BOM}${lines.map((r) => r.map(quoteCell).join(CSV_SEPARATOR)).join('\r\n')}\r\n`;
}
