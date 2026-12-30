/**
 * Gaps (M6 §4.6, S7): the per-item checks of a submission's `gaps`, and the
 * gaps „Offene Fragen“ asks, read back from the stored submissions. A gap is
 * a fact the analysed model lacks, never a judgement: it decides nothing and
 * has no table of its own, the submission's payload and result hold it.
 */
import {
  GAP_KINDS,
  MAX_GAP_TEXT_CHARS,
  formatRef,
  hasControlCharacters,
  isRef,
  parseRef,
  type GapInvalidReason,
  type GapKind,
  type ModelFacts,
  type Ref,
  type SubmissionGaps,
} from '@analyzr/contracts';

import type { ClaimView, CurrentAnalysis } from './ports.ts';
import type { SubjectAnswers } from './subject-answers.ts';

/** A gap of a stored submission that „Offene Fragen“ asks. */
export interface ReportedGap {
  /** The analysed model. */
  modelKey: string;
  /** An element or process of it, or a pool without a process. */
  subject: Ref;
  kind: GapKind;
  /** The agent's sentence, verbatim. */
  text: string;
  /** Pseudonymous handle of the agent. */
  handle: string;
  /** Seq of the submission's `analysis.done` event. */
  seq: number;
  /** What people had said that the claim behind it showed. */
  view: ClaimView;
}

/**
 * What a gap may be about, each ref with the subject it stands for: the
 * elements and processes of the model's head facts and the ends of its
 * message flows (a pool without a process is no fact, but the claim names
 * it), themselves; a pool that has a process, that process.
 */
export function gapSubjects(model: ModelFacts | undefined): ReadonlyMap<string, Ref> {
  const out = new Map<string, Ref>();
  if (!model) return out;
  for (const flow of model.messageFlows) out.set(flow.from, flow.from).set(flow.to, flow.to);
  for (const p of model.processes) out.set(p.ref, p.ref);
  for (const f of model.facts) {
    out.set(f.ref, f.ref);
    if (f.kind === 'process' && f.attrs.participantId !== undefined) {
      out.set(formatRef(model.modelKey, f.attrs.participantId), f.ref);
    }
  }
  return out;
}

function invalidGap(
  item: { subject: string; kind: string; text: string },
  taskModelKey: string,
  subjects: ReadonlyMap<string, Ref>,
): GapInvalidReason | null {
  if (!(GAP_KINDS as readonly string[]).includes(item.kind)) return 'kind-not-allowed';
  if (!isRef(item.subject)) return 'malformed-ref';
  if (parseRef(item.subject).modelKey !== taskModelKey) return 'outside-task-model';
  if (!subjects.has(item.subject)) return 'unknown-ref';
  if (item.text.trim() === '') return 'text-required';
  if (item.text.length > MAX_GAP_TEXT_CHARS) return 'text-too-long';
  if (hasControlCharacters(item.text)) return 'control-characters';
  return null;
}

/**
 * The outcome of every gap of a `relations` submission, checked in the order
 * of `GAP_INVALID_REASONS`: one stored gap per subject ({@link gapSubjects}),
 * whatever its kind, so a second one is a `duplicate`. Gaps of earlier
 * submissions do not count: the newest per subject is asked
 * ({@link reportedGaps}).
 */
export function checkGaps(
  items: readonly { subject: string; kind: string; text: string }[],
  taskModelKey: string,
  subjects: ReadonlyMap<string, Ref>,
): SubmissionGaps {
  const asked = new Set<string>();
  return outcomesOf(
    items.map((item) => {
      const reason = invalidGap(item, taskModelKey, subjects);
      if (reason !== null) return `invalid:${reason}` as const;
      const subject = subjects.get(item.subject) ?? item.subject;
      if (asked.has(subject)) return 'duplicate';
      asked.add(subject);
      return 'stored';
    }),
  );
}

/** The gaps of a placement submission: each refused, while its placements apply. */
export function refuseGaps(count: number): SubmissionGaps {
  return outcomesOf(Array.from({ length: count }, () => 'invalid:wrong-task-kind' as const));
}

function outcomesOf(results: readonly SubmissionGaps['items'][number]['result'][]): SubmissionGaps {
  const count = (r: string) => results.filter((x) => x === r).length;
  return {
    items: results.map((result, index) => ({ index, result })),
    counts: {
      stored: count('stored'),
      duplicate: count('duplicate'),
      invalid: results.filter((r) => r.startsWith('invalid:')).length,
    },
  };
}

/**
 * The gaps to ask of the submissions that count (on the models' head facts,
 * under the procedure claims name now): the stored items at their subjects
 * ({@link gapSubjects} of `models`, the head facts), the newest per subject,
 * none of a principal whose token was revoked. A later submission
 * that names a subject again replaces its gap. One that does not leaves it,
 * since an analysis under unchanged facts and procedure is offered only what
 * is not judged yet and says nothing about the rest, unless its claim showed
 * an answer there that counts and that the gap's own claim did not show: that
 * agent read it and misses nothing any more ({@link SubjectAnswers.shownAtGap}).
 * By what the claims showed, not by time: an answer given while the agent
 * wrote the gap down is older than the gap, and nobody had seen it. A mark
 * taken back counts no more, so the gap it ended is asked again.
 */
export function reportedGaps(
  submissions: readonly CurrentAnalysis[],
  models: readonly ModelFacts[],
  answers: SubjectAnswers,
): ReportedGap[] {
  const bySubject = new Map<string, ReportedGap>();
  // Their subjects by model: an analysis ends gaps of its own model only.
  const subjectsOf = new Map<string, Set<string>>();
  const facts = new Map(models.map((m) => [m.modelKey, m]));
  for (const s of [...submissions].sort((a, b) => a.seq - b.seq)) {
    if (s.revoked) continue;
    for (const subject of (answers.none ? undefined : subjectsOf.get(s.modelKey)) ?? []) {
      const gap = bySubject.get(subject);
      if (gap && answers.shownAtGap(s, gap.view, subject)) bySubject.delete(subject);
    }
    if (s.outcomes === null || !Array.isArray(s.items)) continue;
    const items: readonly unknown[] = s.items;
    const subjects = gapSubjects(facts.get(s.modelKey));
    for (const { index, result } of s.outcomes.items) {
      if (result !== 'stored') continue;
      // A stored item passed the checks; the payload keeps it as it was sent.
      const item = items[index] as { subject: Ref; kind: GapKind; text: string };
      const subject = subjects.get(item.subject) ?? item.subject;
      bySubject.set(subject, {
        modelKey: s.modelKey,
        subject,
        kind: item.kind,
        text: item.text.trim(),
        handle: s.handle,
        seq: s.seq,
        view: { claimedSeq: s.claimedSeq, shownAnswers: s.shownAnswers },
      });
      const asked = subjectsOf.get(s.modelKey);
      if (asked) asked.add(subject);
      else subjectsOf.set(s.modelKey, new Set([subject]));
    }
  }
  return [...bySubject.values()];
}

/** Those of `after` that `before` lacks: asked again, as what ended or replaced them is gone. */
export function gapsBack(
  before: readonly ReportedGap[],
  after: readonly ReportedGap[],
): ReportedGap[] {
  const key = (g: ReportedGap) => `${g.seq} ${g.subject}`;
  const had = new Set(before.map(key));
  return after.filter((g) => !had.has(key(g)));
}
