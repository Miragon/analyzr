/**
 * A guide's record `interviews/guides/<name>.guide.json` read back (`guide.ts` `guideRecord`
 * writes it): by the facts check and, since round 9 of the review of M6 S6 step 4
 * (GUIDE-RECORD-UNCHECKED), by `transcript-prep.mjs scan`, which reads the strings of the
 * questions a facts file answers, so the record is a module of its own (no guide rendering in the
 * scan's graph). Pure, no I/O.
 */
import type { SheetQuestion } from './answers-csv.ts';

export const GUIDE_FORMAT = 'analyzr-guide/1';

/** The strings of a question that `facts` writes on the sheets (`answers-csv.ts`, `sheet.ts`). */
export const QUESTION_FIELDS = ['kindLabel', 'text', 'detail', 'subjectLabel', 'contact'] as const;

export interface GuideRecordRead {
  project: { key: string; name: string };
  questions: SheetQuestion[];
}

const isRecordValue = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * What the facts check reads of a guide's record at most: the questions a guide asks (`--max`
 * takes 1 to 9999) and the characters of each text it prints. A record beyond them is no record
 * the guide wrote for an interview (refused `guide-invalid`).
 */
export const GUIDE_RECORD_LIMITS = { questions: 9999, textChars: 20_000 } as const;

/**
 * A record `<name>.guide.json` ({@link guideRecord}) read back for the facts check: its project
 * and per question the fields the answer sheet and the interviewee's sheet print; `null` when
 * the text is no record this script wrote (no JSON, another format, a field missing or of
 * another type, an id twice, more questions or longer texts than {@link GUIDE_RECORD_LIMITS}).
 * Linear in the record (an id is looked up in a set). Never a parser's message: it quotes the
 * input.
 */
export function readGuideRecord(text: string): GuideRecordRead | null {
  let value: unknown;
  try {
    value = JSON.parse(text) as unknown;
  } catch {
    return null;
  }
  if (!isRecordValue(value) || value['format'] !== GUIDE_FORMAT) return null;
  const project = value['project'];
  if (
    !isRecordValue(project) ||
    typeof project['key'] !== 'string' ||
    typeof project['name'] !== 'string' ||
    !Array.isArray(value['questions'])
  ) {
    return null;
  }
  const listed = value['questions'] as unknown[];
  if (listed.length > GUIDE_RECORD_LIMITS.questions) return null;
  const questions: SheetQuestion[] = [];
  const ids = new Set<string>();
  const short = (v: unknown): v is string =>
    typeof v === 'string' && v.length <= GUIDE_RECORD_LIMITS.textChars;
  for (const q of listed) {
    if (
      !isRecordValue(q) ||
      typeof q['id'] !== 'string' ||
      !/^q-[0-9a-f]{16}$/u.test(q['id']) ||
      ids.has(q['id']) ||
      !short(q['kindLabel']) ||
      !short(q['text']) ||
      (q['detail'] !== null && !short(q['detail'])) ||
      !short(q['subjectLabel']) ||
      !short(q['contact'])
    ) {
      return null;
    }
    ids.add(q['id']);
    questions.push({
      id: q['id'],
      kindLabel: q['kindLabel'],
      text: q['text'],
      detail: q['detail'],
      subjectLabel: q['subjectLabel'],
      contact: q['contact'],
    });
  }
  return { project: { key: project['key'], name: project['name'] }, questions };
}
