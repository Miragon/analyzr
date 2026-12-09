/**
 * Binds the domain's {@link AnalysisPort} to the deterministic libraries
 * (`@analyzr/bpmn-facts`, `@analyzr/relations`). Hostile, oversized or malformed
 * input comes back as a value (→ 413/422 per file); any other error is a
 * bug and propagates (→ 500 `internal`, logged).
 *
 * {@link poolAnalysis}, the server's binding, parses BPMN in a worker of a
 * {@link ParsePool} under its time and memory limits and the request's
 * budget; a document past one is refused as `too-complex`,
 * `budget-exhausted` or `server-busy`, 422 `bpmn-invalid`.
 * {@link libraryAnalysis} parses on the calling thread: for tests and tools
 * that read their own files.
 */
import {
  BpmnInputError,
  DEFAULT_PARSE_LIMITS,
  FACTS_VERSION,
  applyAmendments,
  extractFacts,
  factsHash,
  normalizeAmendmentValue,
  readAmendable,
  type ExtractResult,
} from '@analyzr/bpmn-facts';
import {
  createPairAssessor,
  generateCandidates,
  indexCandidates,
  projectCandidates,
  runRules,
} from '@analyzr/relations';

import type { AnalysisPort, Extracted, ExtractFailure } from './domain/ports.ts';
import { currentParseBudget } from './parse/budget.ts';
import { ParseLimitExceeded, type ParsePool } from './parse/pool.ts';
import type { ParseReply, ParseTask } from './parse/tasks.ts';

function toExtracted(result: ExtractResult): Extracted {
  return {
    factsVersion: result.factsVersion,
    engine: result.engine,
    processes: result.processes,
    facts: result.facts,
    messageFlows: result.messageFlows,
    warnings: result.warnings,
  };
}

/** A `BpmnInputError` as a value; anything else is a bug and propagates. */
function rejected(err: unknown): { ok: false; error: ExtractFailure } {
  if (err instanceof BpmnInputError) {
    return {
      ok: false,
      error: {
        code: err.code,
        message: err.message,
        ...(err.encoding === undefined ? {} : { encoding: err.encoding }),
      },
    };
  }
  throw err;
}

export const libraryAnalysis: AnalysisPort = {
  async extract(xml, modelKey) {
    try {
      const result = await extractFacts(xml, { modelKey, limits: DEFAULT_PARSE_LIMITS });
      return { ok: true, value: toExtracted(result) };
    } catch (err) {
      return rejected(err);
    }
  },
  factsVersion: FACTS_VERSION,
  factsHash: (facts) => factsHash(facts),
  runRules: (projectFacts) => runRules(projectFacts),
  candidates: (projectFacts, focusModelKey) => generateCandidates(projectFacts, focusModelKey),
  candidateSource: (projectFacts) => {
    const prepared = indexCandidates(projectFacts);
    return (focusModelKey) => generateCandidates(projectFacts, focusModelKey, undefined, prepared);
  },
  projectCandidates: (projectFacts) => projectCandidates(projectFacts),
  pairAssessor: (projectFacts) => createPairAssessor(projectFacts),
  async amend(xml, amendments, modelKey) {
    try {
      const result = await applyAmendments(xml, amendments, {
        modelKey,
        limits: DEFAULT_PARSE_LIMITS,
      });
      return {
        ok: true,
        value: {
          xml: result.xml,
          outcomes: result.outcomes,
          extracted: toExtracted(result.extraction),
        },
      };
    } catch (err) {
      return rejected(err);
    }
  },
  async readAmendable(xml, modelKey) {
    try {
      return {
        ok: true,
        value: await readAmendable(xml, { modelKey, limits: DEFAULT_PARSE_LIMITS }),
      };
    } catch (err) {
      return rejected(err);
    }
  },
  normalizeAmendmentValue: (op, raw) => normalizeAmendmentValue(op, raw),
};

/** The refusal code of each limit of the parse pool. */
const LIMIT_CODES = {
  time: 'too-complex',
  memory: 'too-complex',
  budget: 'budget-exhausted',
  wall: 'server-busy',
} as const satisfies Record<ParseLimitExceeded['limit'], string>;

/**
 * Why a parse past a limit refuses the document (422 `bpmn-invalid`, the
 * code as `reason`): `too-complex` where the file itself took more CPU time
 * or memory than one file may, `budget-exhausted` where the request had
 * spent what it may on parsing (an import of many files, a PUT that parses
 * several times), `server-busy` where the parse ran past the wall-clock
 * backstop because its thread hardly got the CPU (try again later; the file
 * is not to blame).
 */
function limitFailure(err: ParseLimitExceeded): { ok: false; error: ExtractFailure } {
  return { ok: false, error: { code: LIMIT_CODES[err.limit], message: err.message } };
}

/**
 * {@link libraryAnalysis} with every parse of BPMN (`extract`, `amend`,
 * `readAmendable`) in a worker of `pool`, under the request's budget
 * (`parse/budget.ts`).
 */
export function poolAnalysis(pool: ParsePool): AnalysisPort {
  async function run<T>(
    task: ParseTask,
    value: (reply: Extract<ParseReply, { ok: true }>) => T,
  ): Promise<{ ok: true; value: T } | { ok: false; error: ExtractFailure }> {
    let reply: ParseReply;
    try {
      reply = await pool.run(task, currentParseBudget());
    } catch (err) {
      if (err instanceof ParseLimitExceeded) return limitFailure(err);
      throw err;
    }
    return reply.ok ? { ok: true, value: value(reply) } : { ok: false, error: reply.refusal };
  }
  return {
    ...libraryAnalysis,
    extract: (xml, modelKey) =>
      run({ op: 'extract', xml, modelKey }, (reply) =>
        toExtracted((reply as Extract<ParseReply, { op: 'extract' }>).value),
      ),
    amend: (xml, amendments, modelKey) =>
      run({ op: 'amend', xml, amendments, modelKey }, (reply) => {
        const result = (reply as Extract<ParseReply, { op: 'amend' }>).value;
        return {
          xml: result.xml,
          outcomes: result.outcomes,
          extracted: toExtracted(result.extraction),
        };
      }),
    readAmendable: (xml, modelKey) =>
      run(
        { op: 'readAmendable', xml, modelKey },
        (reply) => (reply as Extract<ParseReply, { op: 'readAmendable' }>).value,
      ),
  };
}
