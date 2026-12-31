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
 * {@link libraryAnalysis} parses and computes candidate passes on the
 * calling thread: for tests and tools that read their own files.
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
  withEmptyBoxes,
  type ExtractResult,
} from '@analyzr/bpmn-facts';
import type { ProjectFacts } from '@analyzr/contracts';
import { candidatePass, createPairAssessor, runRules } from '@analyzr/relations';

import {
  CandidatePasses,
  type CandidatePassOptions,
  type ComputedPass,
} from './candidate-passes.ts';
import type { AnalysisPort, Extracted, ExtractFailure } from './domain/ports.ts';
import { currentParseBudget } from './parse/budget.ts';
import { DecodedPass, encodePass } from './parse/candidate-codec.ts';
import { ParseLimitExceeded, sharedCandidatePool, type ParsePool } from './parse/pool.ts';
import type { ParseReply, ParseTask } from './parse/tasks.ts';

function toExtracted(result: ExtractResult): Extracted {
  return {
    factsVersion: result.factsVersion,
    engine: result.engine,
    processes: result.processes,
    facts: result.facts,
    messageFlows: result.messageFlows,
    emptyBoxes: result.emptyBoxes,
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

/**
 * The candidate passes {@link libraryAnalysis} computes on the calling
 * thread, encoded and decoded as a worker's are (the same cache and codec);
 * a pass blocks the thread, so nothing waits long for one and the queue has
 * no bound.
 */
const libraryPasses = () =>
  new CandidatePasses(
    (projectFacts) =>
      Promise.resolve<ComputedPass>({
        ok: true,
        pass: new DecodedPass(encodePass(candidatePass(projectFacts))),
      }),
    { maxQueued: Number.POSITIVE_INFINITY, waitMs: Number.POSITIVE_INFINITY },
  );

/** The two reads of the passes of a server that keeps its own from now on. */
export function candidateReads(): Pick<AnalysisPort, 'candidatePass' | 'cachedCandidatePass'> {
  const passes = libraryPasses();
  return {
    candidatePass: (request) => passes.get(request),
    cachedCandidatePass: (version) => passes.peek(version),
  };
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
  withEmptyBoxes: (modelKey, facts, boxes) => withEmptyBoxes(modelKey, facts, boxes),
  runRules: (projectFacts) => runRules(projectFacts),
  ...candidateReads(),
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
 * The candidate passes of `pool`'s workers, within their limits (owner
 * decision 36, „Budget + Worker“): past its CPU time or memory a pass is
 * `too-complex`, past its wall-clock backstop `server-busy`. As many compute
 * at once as the pool has workers; the others wait in the passes' bounded
 * queue, not in the pool's (`CandidatePasses`).
 */
export function workerPasses(
  pool: ParsePool,
  options: Omit<CandidatePassOptions, 'concurrency'> = {},
): CandidatePasses {
  const compute = async (projectFacts: ProjectFacts): Promise<ComputedPass> => {
    let reply: ParseReply;
    try {
      reply = await pool.run({ op: 'candidates', projectFacts });
    } catch (err) {
      if (err instanceof ParseLimitExceeded) {
        return { ok: false, reason: err.limit === 'wall' ? 'server-busy' : 'too-complex' };
      }
      throw err;
    }
    if (!reply.ok || reply.op !== 'candidates')
      throw new Error('a candidate pass without its pass');
    return { ok: true, pass: new DecodedPass(reply.value) };
  };
  return new CandidatePasses(compute, { ...options, concurrency: pool.options.size });
}

let sharedPasses: CandidatePasses | undefined;

/** The process's candidate passes, in the workers of `sharedCandidatePool()`, started on first use. */
export function sharedWorkerPasses(): CandidatePasses {
  sharedPasses ??= workerPasses(sharedCandidatePool());
  return sharedPasses;
}

/**
 * {@link libraryAnalysis} with every parse of BPMN (`extract`, `amend`,
 * `readAmendable`) in a worker of `pool`, under the request's budget
 * (`parse/budget.ts`), and every candidate pass in a worker of
 * `candidates` (`workerPasses`).
 */
export function poolAnalysis(pool: ParsePool, candidates?: CandidatePasses): AnalysisPort {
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
    ...(candidates === undefined
      ? {}
      : {
          candidatePass: (request) => candidates.get(request),
          cachedCandidatePass: (version) => candidates.peek(version),
        }),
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
