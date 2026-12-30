// What a reported gap is about, and whether code asks the same already: the
// server's rules (apps/server/src/domain/gaps.ts `gapSubjects`,
// open-questions/read-model.ts `askedAlready`) over facts and rule findings
// alone. eval/tools must not depend on the server; the server's unit test
// eval-gaps.test.ts pins both to it on nordwind-handel and nordwind-gaps.
// Pure.
import { formatRef, type Candidate, type Fact, type GapKind, type ProjectFacts, type Ref } from '@analyzr/contracts';
import type { RuleResult } from '@analyzr/relations';

/**
 * Every ref a gap may name, with the subject it stands for: elements,
 * processes and message flow ends themselves, a pool that has a process that
 * process (a pool and its process are one subject).
 */
export function gapSubjectsOf(facts: ProjectFacts): Map<string, Ref> {
  const out = new Map<string, Ref>();
  for (const model of facts.models) {
    for (const flow of model.messageFlows) out.set(flow.from, flow.from).set(flow.to, flow.to);
    for (const p of model.processes) out.set(p.ref, p.ref);
    for (const f of model.facts) {
      out.set(f.ref, f.ref);
      if (f.kind === 'process' && f.attrs.participantId !== undefined) {
        out.set(formatRef(model.modelKey, f.attrs.participantId), f.ref);
      }
    }
  }
  return out;
}

const isUnnamedBoundary = (f: Fact): boolean =>
  (f.kind === 'evt_start' || f.kind === 'evt_end') &&
  f.eventDef === 'none' &&
  f.scope === 'process' &&
  f.label === '';

/** The candidates a claim assigns; `compatible` ones are only the search space. */
const ASSIGNED_BASES: ReadonlySet<string> = new Set(['rule', 'key', 'lexical']);

/**
 * Whether a gap of `kind` on `subject` repeats a question analyzr asks by
 * itself about a freshly imported landscape: an unresolved or runtime call
 * target, an endpoint without a partner, a pool without a process, an unnamed
 * start or end, a process without documentation or without any candidate, or
 * a process id defined twice.
 */
export function askedByCode({
  facts,
  findings,
  candidates,
}: {
  facts: ProjectFacts;
  findings: readonly Pick<RuleResult['findings'][number], 'kind' | 'refs'>[];
  candidates: readonly Pick<Candidate, 'from' | 'to' | 'basis'>[];
}): (kind: GapKind, subject: string) => boolean {
  const first = (kinds: readonly string[]) =>
    new Set<string>(findings.filter((f) => kinds.includes(f.kind)).flatMap((f) => f.refs.slice(0, 1)));
  const calls = first(['unresolved-call', 'dynamic-call']);
  const partners = first(['dangling-throw', 'unmatched-catch']);
  const copies = new Set<string>(findings.filter((f) => f.kind === 'duplicate-process-id').flatMap((f) => f.refs));

  const byRef = new Map<string, Fact[]>();
  const processOf = new Map<string, string>();
  const processes = new Set<string>();
  /** Processes some candidate or a message flow of their file connects to another. */
  const connected = new Set<string>();
  const undocumented = new Set<string>();
  const unnamedStarts = new Set<string>();
  const unnamedEvents = new Set<string>();
  /** Pools without a process, and the elements that exchange messages with one. */
  const boxes = new Set<string>();
  for (const model of facts.models) {
    const at = (id: string) => formatRef(model.modelKey, id);
    /** What a message flow may end at besides a pool without a process, with the ref a relation there would name. */
    const inside = new Map<string, string>();
    /** Flow nodes the facts only name (a lane's member, a boundary event's host), with their process. */
    const named: Array<[string, string]> = [];
    for (const f of model.facts) {
      byRef.set(f.ref, [...(byRef.get(f.ref) ?? []), f]);
      if (f.kind === 'process') {
        if (f.attrs.participantId !== undefined) inside.set(at(f.attrs.participantId), f.ref);
        if ((f.attrs.documentation ?? '').trim() === '') undocumented.add(f.ref);
        processes.add(f.ref);
      }
      inside.set(f.ref, f.ref);
      if (f.processId === null) continue;
      const process = at(f.processId);
      processOf.set(f.ref, process);
      const { subprocessId, attachedTo, flowNodeRefs = [], readBy = [], writtenBy = [] } = f.attrs;
      for (const id of [subprocessId, attachedTo, ...flowNodeRefs, ...readBy, ...writtenBy]) {
        if (id !== undefined) named.push([at(id), process]);
      }
      if (isUnnamedBoundary(f)) {
        unnamedEvents.add(f.ref);
        // One question per process asks for its starts and ends together.
        if (f.kind === 'evt_start') unnamedStarts.add(f.ref).add(process);
      }
    }
    for (const [ref, process] of named) if (!inside.has(ref)) inside.set(ref, process);
    for (const { from, to } of model.messageFlows) {
      const [a, b] = [from, to].map((end) => processOf.get(end) ?? inside.get(end));
      if (a !== undefined && b !== undefined && a !== b) connected.add(a).add(b);
      for (const [end, other] of [[from, to], [to, from]] as const) {
        if (inside.has(end)) continue;
        boxes.add(end).add(other).add(inside.get(other) ?? other);
      }
    }
  }
  for (const c of candidates) {
    if (!ASSIGNED_BASES.has(c.basis)) continue;
    for (const ref of [c.from, c.to]) connected.add(processOf.get(ref) ?? ref);
  }
  const is = (ref: string, kinds: readonly string[]) => (byRef.get(ref) ?? []).some((f) => kinds.includes(f.kind));
  const nameable = (ref: string) =>
    (byRef.get(ref) ?? []).some((f) => /^(msg|sig)_/.test(f.kind) && f.attrs.dynamic !== true);

  return (kind, subject) => {
    switch (kind) {
      case 'unknown-call-target':
        return calls.has(subject);
      case 'missing-partner':
        return partners.has(subject) || boxes.has(subject) || (processes.has(subject) && !connected.has(subject));
      case 'external-party-unclear':
        return partners.has(subject) || boxes.has(subject);
      case 'unknown-trigger':
        return unnamedStarts.has(subject) || (partners.has(subject) && !is(subject, ['msg_throw', 'sig_throw']));
      case 'ambiguous-name':
        return unnamedEvents.has(subject) || (partners.has(subject) && nameable(subject));
      case 'missing-documentation':
        return undocumented.has(subject);
      case 'possible-duplicate':
        return copies.has(subject);
      case 'other':
        return false;
    }
  };
}
