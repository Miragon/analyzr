/**
 * What agents found missing in the models, as questions of kind
 * `missing-info` (M6 §4.6, S7): the gaps of the submissions that count
 * (`reportedGaps`) and the no-links coded `missing-info`. The question comes
 * from code per gap kind, the agent's words are its detail. Both are versioned
 * by what they ask about, a gap also by its kind, so a re-judgement keeps the
 * item with its notes and marks, and a gap of another kind on the subject is
 * another question. Pure.
 */
import type { GapKind, OpenQuestionSubject, TypedPair } from '@analyzr/contracts';
import { quoteDe } from '@analyzr/relations';

import { pairKey } from '../judgements.ts';
import type { StoredNoLink } from '../ports.ts';
import { stillHolds } from '../subject-answers.ts';
import type { AskedQuestion } from './answers.ts';
import { openQuestionId, type Draft, type OpenQuestionIndex } from './model.ts';
import { linkedPair, noLinkCode } from './sources.ts';

const byCodePoint = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const sorted = (values: Iterable<string>): string[] => [...new Set(values)].sort(byCodePoint);

// ------------------------------------------------------------------- gaps

/**
 * The question about a pool without a process. It says where the pool is and
 * leaves its name, and that it may be an empty subprocess, to the card
 * ({@link subjectLabel}): an answer keeps the question's text and a claim
 * shows it, and claims stay as they are until agents are told of such names
 * (M6 §3.12).
 */
function boxQuestion(kind: GapKind, model: string): string {
  switch (kind) {
    case 'missing-partner':
    case 'external-party-unclear':
      return 'Externer Partner oder fehlendes Modell?';
    case 'ambiguous-name':
      return `Was ist mit dem Pool in ${model} gemeint?`;
    default:
      return `Was fehlt beim Pool in ${model}?`;
  }
}

/** The question of a gap kind at its subject (German, from code). */
function gapQuestion(ix: OpenQuestionIndex, subject: string, kind: GapKind): string {
  const subprocess = ix.subprocessAt(subject) !== undefined;
  if (!subprocess && ix.isBlackBox(subject)) {
    return boxQuestion(kind, quoteDe(ix.modelTitle(ix.modelOf(subject))));
  }
  const name = quoteDe(ix.nameInText(subject));
  const process = ix.processes.get(subject);
  switch (kind) {
    case 'missing-partner': {
      const kinds = ix.factsAt(subject).map((f) => f.kind);
      if (kinds.includes('msg_throw')) return `Wer empfängt, was ${name} sendet?`;
      if (kinds.includes('msg_catch')) return `Wer sendet, was ${name} empfängt?`;
      if (kinds.includes('sig_throw')) return `Wer fängt das Signal, das ${name} wirft?`;
      if (kinds.includes('sig_catch')) return `Wer wirft das Signal, das ${name} fängt?`;
      return `Mit welchem Prozess arbeitet ${name} zusammen?`;
    }
    case 'unknown-trigger':
      return process ? `Was startet ${name}?` : `Was löst ${name} aus?`;
    case 'unknown-call-target':
      return subprocess
        ? `Für welchen Prozess steht der Teilprozess ${name}?`
        : `Welchen Prozess ruft ${name} auf?`;
    case 'external-party-unclear':
      return `Ist der Partner von ${name} extern, oder fehlt sein Modell?`;
    case 'missing-documentation':
      return process ? `Was leistet ${name}?` : `Was geschieht in ${name}?`;
    case 'ambiguous-name':
      return `Was ist mit ${name} gemeint?`;
    case 'possible-duplicate':
      return `Ist ${name} doppelt modelliert?`;
    case 'other':
      return `Was fehlt bei ${name}?`;
  }
}

/** What an item about an element, process or pool names on its card. */
export const subjectLabel = (ix: OpenQuestionIndex, ref: string): string =>
  ix.isBlackBox(ref)
    ? `${ix.boxName(ref)} in ${quoteDe(ix.boxPlace(ref) ?? ix.modelTitle(ix.modelOf(ref)))}`
    : quoteDe(ix.elementName(ref));

/**
 * A gap at an empty subprocess had another id before that was a fact
 * (M6 §3.12). The question is the same, so it keeps that id while an answer
 * given under it holds, and otherwise takes what is sent to it as a merged
 * question. That shows a note nothing dates (a subprocess listed in a lane had
 * no version to keep), but not one on what was drawn differently then.
 */
function formerQuestion(
  ix: OpenQuestionIndex,
  gap: GapKind,
  asked: Omit<AskedQuestion, 'id'>,
): Pick<Draft, 'id' | 'merged'> {
  const { subject } = asked;
  if (ix.subprocessAt(subject.id) === undefined) return {};
  const id = openQuestionId('missing-info', subject, `gap:${gap}|${ix.factVersion([subject.id])}`);
  const dated = ix.input.answers.filter((a) => a.questionId === id && a.subjectVersion !== null);
  if (dated.some((a) => stillHolds(ix, asked, a.subjectVersion))) return { id };
  return dated.length > 0 ? {} : { merged: [{ ...asked, id }] };
}

/** One question per reported gap; which of them an existing item asks already, the read model decides. */
export function gapQuestions(ix: OpenQuestionIndex): Draft[] {
  return [...ix.gapAt.values()].map((gap): Draft => {
    const ref = gap.subject;
    const process = ix.processes.has(ref);
    const subject: OpenQuestionSubject = { type: process ? 'process' : 'ref', id: ref };
    const text = gapQuestion(ix, ref, gap.kind);
    return {
      kind: 'missing-info',
      source: 'gap',
      gap: gap.kind,
      subject,
      ...formerQuestion(ix, gap.kind, { kind: 'missing-info', text, subject }),
      subjectLabel: subjectLabel(ix, ref),
      version: `gap:${gap.kind}|${ix.elementVersion(ref)}`,
      modelKeys: [gap.modelKey],
      text,
      detail: gap.text,
      refs: [ref],
      raisedBy: { sourceKind: 'agent', handle: gap.handle, seq: gap.seq },
      anchors: process ? { processes: [ref] } : { refs: [ref] },
    };
  });
}

// ----------------------------------------------------- missing-info no-links

/** The no-link code of a pair that one fact missing in both models would decide. */
const MISSING_INFO = 'missing-info';

/** Partners a question names; the refs and the action's `pairs` carry them all. */
const LISTED_PARTNERS = 5;

const pairOf = (n: StoredNoLink): TypedPair => ({ type: n.type, from: n.fromRef, to: n.toRef });

/**
 * Whether a pair an agent could not decide for a missing fact is still asked:
 * both ends in the head facts, no accepted relation of any type between them
 * (as for `unjudged` pairs), no decision that settles it, and no hold, which
 * has a question of its own. A proposal leaves it asked: the reviewer who
 * decides it needs the same fact.
 */
function stillAsked(ix: OpenQuestionIndex, pair: TypedPair): boolean {
  return (
    !ix.settled.has(pairKey(pair)) &&
    !linkedPair(ix, pair) &&
    ix.isElement(pair.from) &&
    ix.isElement(pair.to) &&
    !(ix.relationsAt.get(pair.from) ?? []).some(
      (r) =>
        r.status === 'held' &&
        r.type === pair.type &&
        r.fromRef === pair.from &&
        r.toRef === pair.to,
    )
  );
}

/** A current no-link coded `missing-info` whose pair is still asked. */
const asks = (ix: OpenQuestionIndex, n: StoredNoLink): boolean =>
  noLinkCode(n.reason) === MISSING_INFO && stillAsked(ix, pairOf(n));

/**
 * The questions of the no-links coded `missing-info`, one per `from` end like
 * the other coded no-links (`noLinkQuestions`): do these belong together?
 */
export function missingInfoQuestions(ix: OpenQuestionIndex): Draft[] {
  const bySubject = new Map<string, StoredNoLink[]>();
  for (const n of ix.input.noLinks) {
    if (asks(ix, n)) bySubject.set(n.fromRef, [...(bySubject.get(n.fromRef) ?? []), n]);
  }
  return [...bySubject].map(([subject, items]): Draft => {
    const partners = sorted(items.map((n) => n.toRef));
    const name = ix.elementInProcess(subject);
    const listed = partners.slice(0, LISTED_PARTNERS).map((ref) => ix.elementInProcess(ref));
    const more = partners.length - listed.length;
    if (more > 0) listed.push(more === 1 ? 'einem weiteren' : `einem von ${more} weiteren`);
    const refs = sorted([subject, ...partners]);
    return {
      kind: 'missing-info',
      source: 'no-link',
      subject: { type: 'ref', id: subject },
      subjectLabel: quoteDe(ix.elementName(subject)),
      version: `no-link|${ix.elementVersion(subject)}`,
      modelKeys: refs.map((r) => ix.modelOf(r)),
      text:
        listed.length === 1
          ? `Gehören ${name} und ${listed[0]} zusammen?`
          : `Gehört ${name} mit ${listed.slice(0, -1).join(', ')} oder ${listed.at(-1)} zusammen?`,
      detail: sorted(items.map((n) => n.reason.trim())).join('\n'),
      refs,
      raisedBy: {
        sourceKind: 'agent',
        handle: sorted(items.map((n) => n.handle)).join(', '),
        seq: Math.max(...items.map((n) => n.seq)),
      },
      anchors: { refs: [subject] },
    };
  });
}

/** The pairs a `missing-info` item of no-links asks about, for „Paar verknüpfen …“. */
export function missingInfoPairs(ix: OpenQuestionIndex, subject: string): TypedPair[] {
  const pairs = new Map(
    ix.input.noLinks
      .filter((n) => n.fromRef === subject && asks(ix, n))
      .map((n) => [pairKey(pairOf(n)), pairOf(n)]),
  );
  return [...pairs.values()].sort((a, b) => byCodePoint(a.to, b.to) || byCodePoint(a.type, b.type));
}
