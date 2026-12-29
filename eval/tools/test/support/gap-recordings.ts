// Synthetic recordings about gaps: what a test's agent proposed, no-linked
// and reported per model, as a parsed file or as JSONL in a temporary
// recordings directory. None is ever committed.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { recordingPath, type GapKind, type RelationRecordingLine } from '@analyzr/contracts';

import { parseRecording, type RecordingFile } from '../../src/recordings.ts';

export const PROCEDURE = { id: 'analyzr-relations', version: '9.0.0' };

export interface Said {
  /** `[kind, subject]` or `[kind, subject, outcome]`, outcome `stored` by default. */
  gaps?: Array<readonly [GapKind, string, string?]>;
  /** `[from, to, reason]` or `[from, to, reason, outcome]`, outcome `stored` by default. */
  noLinks?: Array<readonly [string, string, string, string?]>;
  /** `[type, from, to]` or `[type, from, to, outcome]`, outcome `applied` by default. */
  relations?: Array<readonly ['call' | 'message' | 'signal' | 'trigger', string, string, string?]>;
  /** The line was not submitted, so it has no answer. */
  dryRun?: boolean;
}

export interface Run {
  landscape: string;
  agent?: string;
  llmModel?: string;
  version?: string;
  /** By model key; a line in this order each. */
  tasks: Array<readonly [string, Said]>;
}

/** How many outcomes begin with a word (`invalid:` for every reason). */
const countOf = (outcomes: readonly string[], word: string): number => outcomes.filter((o) => o.startsWith(word)).length;

/** The server's answer to the no-links or gaps; {@link parseRecording} checks the outcomes against the contract. */
const answerTo = (outcomes: readonly string[]) => ({
  items: outcomes.map((result, index) => ({ index, result: result as 'stored' })),
  counts: {
    stored: countOf(outcomes, 'stored'),
    duplicate: countOf(outcomes, 'duplicate'),
    invalid: countOf(outcomes, 'invalid:'),
  },
});

function lineOf(run: Run, modelKey: string, said: Said): RelationRecordingLine {
  const { gaps, noLinks = [], relations = [] } = said;
  const proposed = relations.map(([, , , outcome = 'applied']) => outcome);
  return {
    format: 'analyzr-recording/1',
    landscape: run.landscape,
    modelKey,
    rev: 1,
    agent: run.agent ?? 'claude-code-1',
    procedure: { ...PROCEDURE, version: run.version ?? PROCEDURE.version },
    llmModel: run.llmModel ?? 'claude-model-a',
    submission: {
      relations: relations.map(([type, from, to]) => ({ type, from, to, confidence: 0.7, rationale: '', evidence: [], question: null })),
      noLinks: noLinks.map(([from, to, reason]) => ({ from, to, reason })),
      ...(gaps === undefined ? {} : { gaps: gaps.map(([kind, subject]) => ({ subject, kind, text: 'Angabe fehlt.' })) }),
      summary: null,
      costUsd: null,
    },
    ...(said.dryRun === true
      ? { outcome: 'dry-run', result: null }
      : {
          outcome: 'submitted',
          result: {
            replayed: false,
            counts: {
              applied: countOf(proposed, 'applied'),
              duplicate: countOf(proposed, 'duplicate'),
              suppressed: 0,
              reopened: 0,
              invalid: countOf(proposed, 'invalid:'),
            },
            withdrawn: 0,
            items: proposed.map((result, index) => ({
              index,
              result: result as 'applied',
              status: result.startsWith('invalid:') ? null : 'proposed',
            })),
            noLinks: answerTo(noLinks.map(([, , , outcome = 'stored']) => outcome)),
            ...(gaps === undefined ? {} : { gaps: answerTo(gaps.map(([, , outcome = 'stored']) => outcome)) }),
          },
        }),
  };
}

/** The recording's path and JSONL. */
export function jsonl(run: Run): { path: string; text: string } {
  const lines = run.tasks.map(([modelKey, said]) => lineOf(run, modelKey, said));
  const [first] = lines;
  if (!first) throw new Error('a recording needs a task');
  return { path: recordingPath(first), text: lines.map((l) => `${JSON.stringify(l)}\n`).join('') };
}

/** The recording as eval:replay reads it. */
export function recording(run: Run): RecordingFile {
  const { path: file, text } = jsonl(run);
  return parseRecording(file, text);
}

/** Writes the recordings below `dir`, as eval/recordings has them. */
export async function writeRecordings(dir: string, runs: readonly Run[]): Promise<void> {
  for (const run of runs) {
    const { path: rel, text } = jsonl(run);
    await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await writeFile(path.join(dir, rel), text);
  }
}
