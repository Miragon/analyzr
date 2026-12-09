/**
 * What a parse worker (`worker.ts`) runs: one call of `@analyzr/bpmn-facts`
 * on untrusted bytes, or one candidate pass of `@analyzr/relations` over a
 * landscape (owner decision 36, „Budget + Worker“), and its answer with the
 * CPU time it took. A refusal of the input (`BpmnInputError`) is an answer;
 * any other error is a bug and rejects.
 */
import type { MessagePort } from 'node:worker_threads';

import type { ProjectFacts } from '@analyzr/contracts';
import { candidatePass } from '@analyzr/relations';

import { encodePass, transferables, type EncodedPass } from './candidate-codec.ts';
import {
  BpmnInputError,
  DEFAULT_PARSE_LIMITS,
  applyAmendments,
  extractFacts,
  readAmendable,
  type AmendResult,
  type AmendableDocument,
  type Amendment,
  type ExtractResult,
} from '@analyzr/bpmn-facts';

export type ParseTask =
  | { op: 'extract'; xml: Uint8Array; modelKey: string }
  | { op: 'amend'; xml: Uint8Array; amendments: readonly Amendment[]; modelKey: string }
  | { op: 'readAmendable'; xml: Uint8Array; modelKey: string }
  | { op: 'candidates'; projectFacts: ProjectFacts };

export interface ParseRequest {
  id: number;
  task: ParseTask;
}

/** A refusal of the input, as `BpmnInputError` carries it. */
export interface ParseRefusal {
  code: string;
  message: string;
  encoding?: string;
}

export type ParseReply =
  | { id: number; ok: true; op: 'extract'; value: ExtractResult }
  | { id: number; ok: true; op: 'amend'; value: AmendResult }
  | { id: number; ok: true; op: 'readAmendable'; value: AmendableDocument }
  | { id: number; ok: true; op: 'candidates'; value: EncodedPass }
  | { id: number; ok: false; refusal: ParseRefusal };

/** What the pool hands a worker (`workerData`): the port it answers on. */
export interface ParseWorkerData {
  port: MessagePort;
}

/** A worker's answer to a request: the reply and the CPU time its thread spent on it, in ms. */
export interface ParseAnswer {
  reply: ParseReply;
  cpuMs: number;
}

/** The CPU time the calling thread has used, in ms. */
function threadCpuMs(): number {
  const { user, system } = process.threadCpuUsage();
  return (user + system) / 1000;
}

/**
 * Serves the pool's requests on `port` with `run`, one at a time (the
 * parser is synchronous), each answered with the CPU time its thread spent
 * on it, which the pool charges to the request's budget. An error `run`
 * rejects with ends the worker (the pool fails the task with it: a bug).
 * Tells the pool once it is ready.
 */
export function serveParseRequests(
  port: MessagePort,
  run: (request: ParseRequest) => Promise<ParseReply>,
): void {
  port.on('message', (request: ParseRequest) => {
    const started = threadCpuMs();
    run(request).then(
      (reply) => {
        const answer: ParseAnswer = { reply, cpuMs: threadCpuMs() - started };
        // an encoded candidate pass moves its buffers instead of copying them
        port.postMessage(
          answer,
          reply.ok && reply.op === 'candidates' ? transferables(reply.value) : [],
        );
      },
      (err: unknown) => {
        // not the input's fault: end the worker with it, the pool fails the task
        setImmediate(() => {
          throw err;
        });
      },
    );
  });
  port.postMessage('ready');
}

/** Runs `task` within `DEFAULT_PARSE_LIMITS`; rejects only on a bug. */
export async function runParseTask(id: number, task: ParseTask): Promise<ParseReply> {
  if (task.op === 'candidates') {
    return { id, ok: true, op: task.op, value: encodePass(candidatePass(task.projectFacts)) };
  }
  const opts = { modelKey: task.modelKey, limits: DEFAULT_PARSE_LIMITS };
  try {
    switch (task.op) {
      case 'extract':
        return { id, ok: true, op: task.op, value: await extractFacts(task.xml, opts) };
      case 'amend':
        return {
          id,
          ok: true,
          op: task.op,
          value: await applyAmendments(task.xml, task.amendments, opts),
        };
      case 'readAmendable':
        return { id, ok: true, op: task.op, value: await readAmendable(task.xml, opts) };
    }
  } catch (err) {
    if (err instanceof BpmnInputError) {
      const refusal: ParseRefusal = { code: err.code, message: err.message };
      if (err.encoding !== undefined) refusal.encoding = err.encoding;
      return { id, ok: false, refusal };
    }
    throw err;
  }
}
