/**
 * When a relation answers a question about a partner or a call target
 * (M6 §4.8 a, S7), over the head facts and the relations at each ref: R1 of
 * the open questions ({@link resolvedByLink}), the end of a reported gap
 * ({@link answeredGap}), the end of an outside mark ({@link partnerThere})
 * and the anchors a `link` writes from. Its own module because the basis of
 * judgements reads the marks (`subject-answers.ts`), and the open questions
 * read that. Pure.
 */
import type {
  GapKind,
  OpenQuestionKind,
  OpenQuestionSubject,
  RelationStatus,
} from '@analyzr/contracts';

import type { FactsIndex } from './facts-index.ts';
import type { RelationRecord } from './ports.ts';

const byCodePoint = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** What the rules read of a relation, a stored one or one as a write would leave it. */
export type LinkRelation = Pick<
  RelationRecord,
  'type' | 'fromRef' | 'toRef' | 'status' | 'endpointState'
>;

/** What the rules read; the open-questions index is one. */
export interface LinkFacts extends Pick<
  FactsIndex,
  'factsAt' | 'processOf' | 'boxFlows' | 'processes' | 'subprocessAt'
> {
  /** Every relation that is not obsolete, at each of its two refs. */
  readonly relationsAt: ReadonlyMap<string, readonly LinkRelation[]>;
}

/** {@link LinkFacts} of a landscape: its head facts and relations. */
export const linkFacts = (ix: FactsIndex, relations: Iterable<LinkRelation>): LinkFacts => ({
  factsAt: (ref) => ix.factsAt(ref),
  processOf: (ref) => ix.processOf(ref),
  boxFlows: (box) => ix.boxFlows(box),
  processes: ix.processes,
  subprocessAt: (ref) => ix.subprocessAt(ref),
  relationsAt: relationsByEnd(relations),
});

/** The relations at each of their two refs. */
export function relationsByEnd<T extends LinkRelation>(relations: Iterable<T>): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const r of relations) {
    for (const ref of new Set([r.fromRef, r.toRef])) {
      const list = out.get(ref);
      if (list) list.push(r);
      else out.set(ref, [r]);
    }
  }
  return out;
}

/** The process of a ref, or the ref itself when it lies in none. */
export function processKey(ix: LinkFacts, ref: string): string {
  return ix.processOf(ref) ?? ref;
}

/**
 * An anchor of an item (§4.8 a "Anchors of a pool's flows") with the
 * direction a link at it takes: from the anchor (`outgoing`), or towards it
 * (an endpoint that only catches; the inside end of a flow from a pool).
 */
export interface DirectedAnchor {
  ref: string;
  outgoing: boolean;
}

/** What an item's link rules go by: its kind, for a reported gap what it lacks (S7). */
export type LinkKind = OpenQuestionKind | GapKind;

/**
 * Kinds that ask about a message or signal partner: a `call` relation never
 * answers them (a call into a pool's process, or from a call activity with a
 * message flow, says nothing about the flow's partner).
 */
const PARTNER_KINDS: ReadonlySet<LinkKind> = new Set([
  'black-box-partner',
  'external-partner',
  'message-partner-missing',
  'message-without-name',
  'missing-partner',
  'external-party-unclear',
]);

/**
 * Whether a relation answers the item at this anchor: it leaves an
 * outgoing anchor or arrives at an incoming one (the direction `link`
 * writes in), and it is no `call` for a partner question, nothing but a
 * `call` or a `manual` link for a gap's call target. R1, the end of a gap,
 * the suggestions and `link` all go by it.
 */
export function answersAt(kind: LinkKind, anchor: DirectedAnchor, r: LinkRelation): boolean {
  if (PARTNER_KINDS.has(kind) && r.type === 'call') return false;
  if (kind === 'unknown-call-target' && r.type !== 'call' && r.type !== 'manual') return false;
  if (r.fromRef === r.toRef) return false;
  return anchor.outgoing ? r.fromRef === anchor.ref : r.toRef === anchor.ref;
}

/** The end of a relation away from the anchor. */
export const otherEnd = (anchor: DirectedAnchor, r: LinkRelation): string =>
  anchor.outgoing ? r.toRef : r.fromRef;

const THROWS = new Set(['msg_throw', 'sig_throw']);
const CATCHES = new Set(['msg_catch', 'sig_catch']);

/** Whether a link at this endpoint points towards it (it only catches). */
function incoming(ix: LinkFacts, ref: string): boolean {
  const kinds = ix.factsAt(ref).map((f) => f.kind);
  return !kinds.some((k) => THROWS.has(k)) && kinds.some((k) => CATCHES.has(k));
}

/** Whether a partner gap's link points towards its subject: {@link incoming}, or a start event. */
const receives = (ix: LinkFacts, ref: string): boolean =>
  incoming(ix, ref) || ix.factsAt(ref).some((f) => f.kind === 'evt_start');

/**
 * The anchors a `link` on the item writes from, with their direction
 * (§4.8 a): one per anchor and direction of a pool's flows
 * (`black-box-partner`, directed like the flow; ends without an anchor left
 * out); the endpoint for `message-partner-missing`, `message-without-name`
 * and `external-partner` (towards it when it only catches, else from it),
 * likewise for a partner gap (S7), also towards a start event; the subject
 * otherwise (the call, the process, the subprocess of `same-name-process`),
 * outgoing.
 */
export function directedAnchors(
  ix: LinkFacts,
  kind: LinkKind,
  subject: OpenQuestionSubject,
): DirectedAnchor[] {
  switch (kind) {
    case 'black-box-partner': {
      const out = new Map<string, DirectedAnchor>();
      for (const f of ix.boxFlows(subject.id)) {
        if (f.anchor !== undefined) {
          out.set(`${f.anchor}\u0000${f.outgoing}`, { ref: f.anchor, outgoing: f.outgoing });
        }
      }
      return [...out.values()].sort(
        (a, b) => byCodePoint(a.ref, b.ref) || Number(b.outgoing) - Number(a.outgoing),
      );
    }
    case 'message-partner-missing':
    case 'message-without-name':
    case 'external-partner':
      return [{ ref: subject.id, outgoing: !incoming(ix, subject.id) }];
    case 'missing-partner':
    case 'external-party-unclear':
      return [{ ref: subject.id, outgoing: !receives(ix, subject.id) }];
    default:
      return [{ ref: subject.id, outgoing: true }];
  }
}

/**
 * The directed anchors R1 checks (§4.8 a): the call (`call-target-*`), the
 * coded end (`external-partner`), the anchors of a pool's flows
 * (`black-box-partner`); `null` for kinds R1 does not apply to.
 */
export function linkAnchors(
  ix: LinkFacts,
  kind: OpenQuestionKind,
  subject: OpenQuestionSubject,
): DirectedAnchor[] | null {
  switch (kind) {
    case 'call-target-unknown':
    case 'call-target-dynamic':
    case 'external-partner':
    case 'black-box-partner':
      return directedAnchors(ix, kind, subject);
    default:
      return null;
  }
}

/** The gap kinds a relation answers (S7). */
const LINKED_GAPS: ReadonlySet<GapKind> = new Set([
  'missing-partner',
  'external-party-unclear',
  'unknown-call-target',
]);

/**
 * Whether a partner or call gap is answered (S7): a relation joins its
 * subject, or for a process any of its elements, to another process: for a
 * partner any but a `call`, in either direction, for a call target a `call`
 * or a `manual` link that leaves it ({@link answersAt}); for an empty
 * subprocess also what it stands for ({@link identified}). An accepted one ends
 * the gap; one proposed or held hides it, since the reviewer answers the same
 * there and a rejection brings it back. The other gaps end only with the
 * facts they were reported on.
 */
export function answeredGap(
  ix: LinkFacts,
  item: { gap?: GapKind; subject: OpenQuestionSubject },
): boolean {
  return item.gap !== undefined && gapLinked(ix, item.gap, item.subject, LIVE);
}

const LIVE: ReadonlySet<RelationStatus> = new Set(['accepted', 'proposed', 'held']);
const ACCEPTED: ReadonlySet<RelationStatus> = new Set(['accepted']);

/** {@link answeredGap} by relations of these states. */
function gapLinked(
  ix: LinkFacts,
  gap: GapKind,
  subject: OpenQuestionSubject,
  states: ReadonlySet<RelationStatus>,
): boolean {
  if (!LINKED_GAPS.has(gap)) return false;
  if (identified(ix, subject.id, states)) return true;
  const directions = gap === 'unknown-call-target' ? [true] : [true, false];
  return refsOf(ix, subject).some((ref) =>
    (ix.relationsAt.get(ref) ?? []).some(
      (r) =>
        states.has(r.status) &&
        directions.some((outgoing) => answersElsewhere(ix, gap, { ref, outgoing }, r)),
    ),
  );
}

/** The refs of a process, or the subject itself. */
const refsOf = (ix: LinkFacts, subject: OpenQuestionSubject): readonly string[] => [
  ...(ix.processes.get(subject.id)?.refs ?? [subject.id]),
];

/** Whether a relation with both ends live answers the item at this anchor with another process. */
function answersElsewhere(
  ix: LinkFacts,
  kind: LinkKind,
  anchor: DirectedAnchor,
  r: LinkRelation,
): boolean {
  return (
    r.endpointState !== 'missing' &&
    answersAt(kind, anchor, r) &&
    processKey(ix, otherEnd(anchor, r)) !== processKey(ix, anchor.ref)
  );
}

/**
 * R1 (§4.8 a): an item of kind `call-target-unknown`, `call-target-dynamic`,
 * `external-partner` or `black-box-partner` is resolved once each of its
 * anchors has an accepted relation to a ref in another process: leaving
 * the anchor in the direction a link takes (from the call, from the coded
 * end unless it only catches, along each of the pool's flows), of any type
 * but `call` for a partner question; decided by a human, an owner's rule or
 * the rule tier (an agent's proposal never is accepted without one), with
 * both ends live. A partner question on an empty subprocess also once a
 * relation tells what it stands for ({@link identified}). An item
 * without an anchor is never resolved this way otherwise.
 * Read model only: `visibleFindings` and „Befunde“ stay as they are.
 */
export function resolvedByLink(
  ix: LinkFacts,
  item: { kind: OpenQuestionKind; subject: OpenQuestionSubject },
): boolean {
  const anchors = linkAnchors(ix, item.kind, item.subject);
  return (
    anchors !== null &&
    (allLinked(ix, item.kind, anchors) ||
      (PARTNER_KINDS.has(item.kind) && identified(ix, item.subject.id, ACCEPTED)))
  );
}

/**
 * Whether a relation of these states tells which process an empty subprocess
 * stands for (M6 §3.12), and with it who its partner is: it leaves the
 * subprocess itself, for another process. A `call` that leaves a call
 * activity tells nothing of its partners.
 */
const identified = (ix: LinkFacts, ref: string, states: ReadonlySet<RelationStatus>): boolean =>
  ix.subprocessAt(ref) !== undefined &&
  (ix.relationsAt.get(ref) ?? []).some(
    (r) =>
      r.fromRef === ref &&
      states.has(r.status) &&
      r.endpointState !== 'missing' &&
      processKey(ix, r.toRef) !== processKey(ix, r.fromRef),
  );

/** Whether each anchor, one at least, has an accepted relation that answers the item. */
const allLinked = (
  ix: LinkFacts,
  kind: OpenQuestionKind,
  anchors: readonly DirectedAnchor[],
): boolean =>
  anchors.length > 0 &&
  anchors.every((anchor) =>
    (ix.relationsAt.get(anchor.ref) ?? []).some(
      (r) => r.status === 'accepted' && answersElsewhere(ix, kind, anchor, r),
    ),
  );

/**
 * Whether the partner or call target a question asks about is in the
 * landscape by now, so that an outside mark on it („Liegt außerhalb der
 * Landschaft“, S7) speaks no more: by the rule that takes the question off
 * the list, but only by accepted relations, since a proposal decides
 * nothing. {@link resolvedByLink} for the kinds R1 covers and, over the same
 * anchors, for a message without a partner; any accepted relation for an
 * isolated process; what an empty subprocess stands for, for the no to its
 * namesakes; the rule of {@link answeredGap} for what an agent found
 * missing (the row does not keep whether that was a partner or, at a call, its
 * target, so there either answers); for a call also a target a head process
 * has. Never for a kind that asks about neither.
 */
export function partnerThere(
  ix: LinkFacts,
  { kind, subject }: { kind: OpenQuestionKind; subject: OpenQuestionSubject },
): boolean {
  const target = ix.factsAt(subject.id).find((f) => f.kind === 'call')?.keyRaw;
  switch (kind) {
    case 'call-target-unknown':
    case 'call-target-dynamic':
      return (
        resolvedByLink(ix, { kind, subject }) ||
        (target !== undefined &&
          target !== '' &&
          [...ix.processes.values()].some((p) => p.info.processId === target))
      );
    case 'external-partner':
    case 'black-box-partner':
      return resolvedByLink(ix, { kind, subject });
    case 'same-name-process':
      return identified(ix, subject.id, ACCEPTED);
    case 'message-partner-missing':
    case 'message-without-name':
      return allLinked(ix, kind, directedAnchors(ix, kind, subject));
    case 'isolated-process':
      return refsOf(ix, subject).some((ref) =>
        (ix.relationsAt.get(ref) ?? []).some(
          (r) =>
            r.status === 'accepted' &&
            r.endpointState !== 'missing' &&
            processKey(ix, r.fromRef) !== processKey(ix, r.toRef),
        ),
      );
    case 'missing-info':
      return (
        gapLinked(ix, 'missing-partner', subject, ACCEPTED) ||
        (target !== undefined && gapLinked(ix, 'unknown-call-target', subject, ACCEPTED))
      );
    default:
      return false;
  }
}
