/**
 * Answers to open questions (M6 S7) on bare elements, for the pure tests of
 * what agents judge on: no BPMN, one message fact per answered ref.
 */
import {
  parseRef,
  type Fact,
  type OpenQuestionAnswerId,
  type ProjectFacts,
  type Ref,
} from '@analyzr/contracts';

import { FactsIndex } from '../../src/domain/facts-index.ts';
import {
  subjectAnswers,
  subjectVersion,
  type AnswerRow,
  type SubjectAnswers,
} from '../../src/domain/subject-answers.ts';

const AT = new Date('2026-11-01T10:00:00.000Z');

/** An answer to test with; ids need no format here. */
export interface TestAnswer {
  id: string;
  ref: string;
  /** Default 10. */
  seq?: number;
  text?: string;
  question?: string;
  /** An outside mark, `withdrawn` when it was taken back at that seq. */
  outside?: { withdrawn?: number };
  /** The ref is a process, and the question what it does („Was leistet …?“). */
  process?: true;
}

const fact = (ref: string, process = false): Fact => {
  const { modelKey, elementId } = parseRef(ref);
  return {
    modelKey,
    ref: ref as Ref,
    kind: process ? 'process' : 'msg_throw',
    elementId,
    processId: process ? elementId : null,
    scope: 'process',
    eventDef: process ? null : 'message',
    label: elementId,
    keyRaw: '',
    keyNorm: '',
    fingerprint: '0'.repeat(12),
    attrs: {},
  };
};

/** The rows of these answers, each on the element as it is. */
export function answerRows(answers: readonly TestAnswer[]): AnswerRow[] {
  return answers.map((a) => {
    const ix = new FactsIndex(factsOf([a.ref], a.process ? [a.ref] : []));
    const seq = a.seq ?? 10;
    const withdrawn = a.outside?.withdrawn;
    const subjectType = a.process ? ('process' as const) : ('ref' as const);
    const questionKind = a.process ? 'undocumented-process' : 'message-partner-missing';
    return {
      id: a.id as OpenQuestionAnswerId,
      subjectType,
      subjectId: a.ref,
      questionKind,
      questionText: a.question ?? 'Wer nimmt die Nachricht an?',
      subjectVersion: subjectVersion(ix, {
        kind: questionKind,
        subject: { type: subjectType, id: a.ref },
      }),
      kind: a.outside === undefined ? 'answer' : 'outside-landscape',
      answerText: a.text ?? (a.outside === undefined ? 'Das macht DHL.' : null),
      seq,
      createdAt: AT,
      withdrawal:
        withdrawn === undefined
          ? null
          : { seq: withdrawn, principalId: 'prn_du', handle: 'du', createdAt: AT },
    };
  });
}

/** Head facts with one message fact at each ref, or the process that is one of `processes`. */
export function factsOf(refs: readonly string[], processes: readonly string[] = []): ProjectFacts {
  const byModel = new Map<string, Fact[]>();
  for (const ref of new Set(refs)) {
    const f = fact(ref, processes.includes(ref));
    byModel.set(f.modelKey, [...(byModel.get(f.modelKey) ?? []), f]);
  }
  return {
    models: [...byModel].map(([modelKey, facts]) => ({
      modelKey,
      factsVersion: 1,
      processes: facts
        .filter((f) => f.kind === 'process')
        .map((f) => ({ processId: f.elementId, ref: f.ref })),
      facts,
      messageFlows: [],
    })),
  } as unknown as ProjectFacts;
}

/** What agents get to see of these answers, on a landscape that holds their elements. */
export function answersAt(...answers: TestAnswer[]): SubjectAnswers {
  const refs = answers.map((a) => a.ref);
  const processes = answers.filter((a) => a.process).map((a) => a.ref);
  return subjectAnswers(factsOf(refs, processes), answerRows(answers), []);
}
