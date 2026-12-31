/**
 * The open-questions read model (M6 §4.2): every source of §4.1 and the gap
 * signals of §4.3 as one deterministic list, then filtered and paged. Never
 * stored and never a stage: open questions change no model's or chain's
 * stage (decision 8). Pure.
 */
import {
  AGENT_WORDS,
  isVerbatimSource,
  type GapKind,
  type OpenQuestion,
  type OpenQuestionAnswer,
  type OpenQuestionFilter,
  type OpenQuestionKind,
  type OpenQuestionPage,
  type OpenQuestionSource,
  type OpenQuestionTotals,
} from '@analyzr/contracts';

import { encodeCursor } from '../cursor.ts';
import { answeredGap, resolvedByLink } from '../partner-links.ts';
import type { StoredOpenQuestionAnswer } from '../ports.ts';
import { PLACEMENT_ONLY, askedText, stillHolds } from '../subject-answers.ts';
import { actionsFor, decidedCopies, offersName, resolvedCopies } from './actions.ts';
import { amendmentQuestions } from './amendment-questions.ts';
import {
  answerRole,
  isLiveMark,
  toOpenQuestionAnswer,
  type AnswerPlace,
  type AskedQuestion,
} from './answers.ts';
import { gapQuestions, missingInfoQuestions, subjectLabel } from './gap-questions.ts';
import {
  OpenQuestionIndex,
  answerPlaces,
  comparePositions,
  draftId,
  finish,
  positionOf,
  type Draft,
  type OpenQuestionInput,
  type OpenQuestionPosition,
} from './model.ts';
import { GAP_SIGNALS, SHIPPED_SIGNALS, signalQuestions, type GapSignal } from './signals.ts';
import {
  agentQuestions,
  chainFindingQuestions,
  findingQuestions,
  holdQuestions,
  noLinkQuestions,
  submissionQuestions,
  unsureQuestions,
} from './sources.ts';

export interface OpenQuestionOptions {
  /** The gap signals to compute (default: the shipped ones). */
  signals?: readonly GapSignal[];
}

/**
 * Every open question of the input, in list order: questions, then the
 * value chain's findings, then informational items, each group by
 * `unlocks` descending, then subject id, kind (enum order) and id. An id
 * occurs once (the first draft wins, which only matters for drafts
 * identical in kind, subject and source version). Items an accepted link
 * resolved (R1), duplicated process ids without a call waiting for a
 * decision (R1b) and a second question about one process
 * ({@link oneQuestionPerProcess}) are left out (M6 §4.8 a); an agent's
 * coded no-link or reported gap that another item asks already joins that item
 * ({@link mergeCodedNoLinks}); a partner or call gap a relation answers is left
 * out ({@link answeredGap}, S7), and so is a question for a partner that an
 * outside mark names ({@link partnerNamed}). A mark whose question went keeps
 * its card ({@link keptMarks}).
 */
export function openQuestions(
  input: OpenQuestionInput,
  options: OpenQuestionOptions = {},
): OpenQuestion[] {
  return buildOpenQuestions(input, options).items;
}

/** {@link openQuestions} with what else the use cases read. */
export interface BuiltOpenQuestions {
  /** The index the items were computed over. */
  index: OpenQuestionIndex;
  items: OpenQuestion[];
  /** Where an answer goes, by the id it names: every item's and every merged item's (M6 S7). */
  places: ReadonlyMap<string, AnswerPlace>;
}

export function buildOpenQuestions(
  input: OpenQuestionInput,
  options: OpenQuestionOptions = {},
): BuiltOpenQuestions {
  const ix = new OpenQuestionIndex(input);
  const drafts = mergeCodedNoLinks(
    ix,
    oneQuestionPerProcess(ix, [
      ...findingQuestions(ix),
      ...chainFindingQuestions(ix),
      ...holdQuestions(ix),
      ...agentQuestions(ix),
      ...unsureQuestions(ix),
      ...noLinkQuestions(ix),
      ...missingInfoQuestions(ix),
      ...gapQuestions(ix).filter((d) => !answeredGap(ix, d)),
      ...submissionQuestions(ix),
      ...signalQuestions(ix, options.signals ?? SHIPPED_SIGNALS),
      ...amendmentQuestions(ix),
    ]),
  ).filter((d) => !partnerNamed(ix, d));
  const byId = new Map<string, OpenQuestion>();
  const places = new Map<string, AnswerPlace>();
  const givenTo = notesByQuestion(ix);
  const add = (d: Draft) => {
    const joins = d.source === 'gap' || d.source === 'no-link';
    const q = finish(ix, joins ? { ...d, given: givenTo(askedBy(d)) } : d, actionsFor);
    if (byId.has(q.id)) return;
    byId.set(q.id, q);
    for (const place of answerPlaces(d, q, givenTo)) places.set(place.sentTo, place);
  };
  for (const d of drafts) if (!resolved(ix, d)) add(d);
  for (const d of keptMarks(ix, byId)) add(d);
  return {
    index: ix,
    items: [...byId.values()].sort((a, b) => comparePositions(positionOf(a), positionOf(b))),
    places,
  };
}

/**
 * One question per process (M6 §4.8 a, extended by UX2a): a process's
 * `process-without-step` item gives way to an unsure verdict about it, else to
 * a hold or an agent's question on one of its placements. Since M6 S7 an
 * undocumented process an agent found unclear (`process-unclear`) has no
 * `undocumented-process` item either: the unsure item asks what the process
 * does and offers the documentation amendment (one that carries a live outside
 * mark stays, as in {@link mergeCodedNoLinks}). The item that asks shows the
 * notes of those that gave way and takes the answers sent to them: on a
 * placement as its own notes, on an unsure item under their ids
 * ({@link Draft.standsFor}).
 * Read model only: the chain's findings, „Befunde“ and the claim inputs stay
 * as they are.
 */
export function oneQuestionPerProcess(ix: OpenQuestionIndex, drafts: readonly Draft[]): Draft[] {
  const unsure = new Map<string, Draft>();
  const placed = new Map<string, Draft>();
  for (const d of drafts) {
    if (d.kind === 'placement-unsure') unsure.set(d.subject.id, d);
    if (d.subject.type === 'placement') {
      for (const process of d.anchors.processes ?? []) {
        if (!placed.has(process)) placed.set(process, d);
      }
    }
  }
  const survivorOf = (d: Draft): Draft | undefined => {
    const doubt = unsure.get(d.subject.id);
    if (d.kind === 'process-without-step') return doubt ?? placed.get(d.subject.id);
    return d.kind === 'undocumented-process' &&
      ix.unsure.get(d.subject.id)?.unsureKind === 'process-unclear' &&
      !marked(ix, d)
      ? doubt
      : undefined;
  };
  const gone = new Map<Draft, Draft[]>();
  const kept = drafts.filter((d) => {
    const survivor = survivorOf(d);
    if (survivor === undefined) return true;
    gone.set(survivor, [...(gone.get(survivor) ?? []), d]);
    return false;
  });
  return kept.map((d) => {
    const replaced = gone.get(d);
    if (replaced === undefined) return d;
    const documentation = (x: Draft) => x.kind === 'undocumented-process';
    const asked = [
      ...replaced.filter(documentation),
      ...replaced.filter((x) => !documentation(x)),
    ].map(askedBy);
    return d.kind === 'placement-unsure' ? { ...d, standsFor: asked } : { ...d, merged: asked };
  });
}

/** Whether an item leaves the list: resolved by an accepted link (R1), or no call to its copies is open (R1b). */
const resolved = (ix: OpenQuestionIndex, d: Draft): boolean =>
  resolvedByLink(ix, d) || (d.kind === 'duplicate-process-id' && resolvedCopies(ix, d.refs));

/** Whether the item carries an outside mark that counts, under its own id. */
const marked = (ix: OpenQuestionIndex, d: Draft): boolean =>
  ix.answersOf(draftId(d)).some(isLiveMark);

/** The gaps that ask for a partner. */
const PARTNER_GAPS: ReadonlySet<GapKind | undefined> = new Set<GapKind>([
  'missing-partner',
  'external-party-unclear',
]);

/**
 * Whether a question for a partner is answered by a mark on another question
 * about the same element, or about the pool its message flow ends at (S7): an
 * agent that judged with the mark says „extern“ of its pairs again
 * (`collaboration`), and nobody should have to mark that, too. An item with a
 * mark of its own stays, `answered`.
 */
const partnerNamed = (ix: OpenQuestionIndex, d: Draft): boolean =>
  (d.kind === 'external-partner' ||
    d.kind === 'message-partner-missing' ||
    PARTNER_GAPS.has(d.gap)) &&
  !marked(ix, d) &&
  ix.heard.markedOutside(d.subject.id);

/** The source a kind's items have, for a card built from its mark's row; a signal without one here. */
const KEPT_SOURCE: Partial<Record<OpenQuestionKind, OpenQuestionSource>> = {
  'call-target-unknown': 'finding',
  'call-target-dynamic': 'finding',
  'duplicate-process-id': 'finding',
  'message-partner-missing': 'finding',
  'process-without-step': 'value-chain-finding',
  'placement-unsure': 'unsure',
  'external-partner': 'no-link',
  'missing-info': 'gap',
  'amendment-conflict': 'amendment',
};

/**
 * The cards of outside marks agents judge on whose question is not raised any
 * more: the agent that saw the mark denied its pairs, or did not repeat its
 * gap; or, of the no to a subprocess's namesakes, another process has the name
 * now. Without its card nobody could take the mark back („Rückgängig“ needs
 * a listed item), so it stays as the question it answered, `answered` and
 * thus not in „Zu klären“, until it is withdrawn or stops counting.
 *
 * None for a mark that does nothing now: one on where a process belongs once
 * it has its place. Nor for „Prozess ohne Dokumentation“ once it has one,
 * which settles the question; that mark ends with the next change of the
 * process.
 */
function keptMarks(ix: OpenQuestionIndex, listed: ReadonlyMap<string, unknown>): Draft[] {
  const rows = new Map<string, StoredOpenQuestionAnswer>(ix.input.answers.map((a) => [a.id, a]));
  return ix.heard.counting.flatMap((mark): Draft[] => {
    const row = rows.get(mark.id);
    if (row?.kind !== 'outside-landscape' || listed.has(row.questionId)) return [];
    const kind = mark.questionKind;
    const ref = mark.subject;
    if (PLACEMENT_ONLY.has(kind) && !ix.openProcesses.has(ref)) return [];
    if (kind === 'undocumented-process' && !ix.isUndocumented(ref)) return [];
    const process = ix.processes.has(ref);
    return [
      {
        kind,
        source: KEPT_SOURCE[kind] ?? 'signal',
        subject: { type: row.subjectType, id: ref },
        subjectLabel: subjectLabel(ix, ref),
        id: row.questionId,
        version: '',
        modelKeys: [ix.modelOf(ref)],
        text: mark.question,
        refs: [ref],
        // The card stands for the mark now: who set it, and when.
        raisedBy: { sourceKind: 'human', handle: row.handle, seq: row.seq },
        anchors: process ? { processes: [ref] } : { refs: [ref] },
      },
    ];
  });
}

/**
 * Whether a reported gap stays when the item it would join is
 * {@link resolved}: a possible duplicate while no person decided about the
 * copies (R1b also hides copies nobody calls), a call target always, since
 * R1 takes any relation for an answer and {@link answeredGap} did not.
 */
function outlives(ix: OpenQuestionIndex, gap: Draft, item: Draft): boolean {
  if (!resolved(ix, item)) return false;
  if (gap.gap === 'possible-duplicate') return !decidedCopies(ix, item.refs);
  return gap.gap === 'unknown-call-target';
}

/** What the draft asks, as an answer's row keeps it. */
const askedBy = (d: Draft): AskedQuestion => ({
  id: draftId(d),
  kind: d.kind,
  text: d.text,
  subject: d.subject,
});

/**
 * The notes that answer a question, oldest first: recorded under its id, or
 * on an item it had joined, where the row keeps the question itself (kind,
 * text, subject and its version). So a gap or no-link shows them again once
 * that item is gone.
 */
function notesByQuestion(ix: OpenQuestionIndex): (asked: AskedQuestion) => OpenQuestionAnswer[] {
  const key = (kind: string, type: string, id: string, text: string) =>
    JSON.stringify([kind, type, id, text]);
  const rows = new Map<string, StoredOpenQuestionAnswer[]>();
  for (const a of ix.input.answers) {
    if (a.questionKind === null || a.questionText === null || answerRole(a) !== 'note') continue;
    const k = key(a.questionKind, a.subjectType, a.subjectId, a.questionText);
    rows.set(k, [...(rows.get(k) ?? []), a]);
  }
  return (asked) => {
    const { type, id } = asked.subject;
    const found = rows.get(key(asked.kind, type, id, askedText(asked))) ?? [];
    const own = ix.answersOf(asked.id).filter((a) => a.role === 'note');
    const elsewhere = found
      .filter((a) => a.questionId !== asked.id && stillHolds(ix, asked, a.subjectVersion))
      .map(toOpenQuestionAnswer);
    return [...own, ...elsewhere].sort((a, b) => a.seq - b.seq);
  };
}

/**
 * The item that asks already what an agent's coded no-link or reported gap
 * asks, if any: looked up over the drafts once. By the gap's kind (S7):
 * - `unknown-call-target`, like a no-link coded `call-target`: the finding on
 *   the same call, else that no-link; on a subprocess the `same-name-process`
 *   item, unless a person said no to it, which leaves the gap open;
 * - `missing-partner` and `external-party-unclear`: the partner finding on the
 *   endpoint, else the pool its message flow ends at (also when the gap names
 *   the pool), as for a no-link coded `collaboration`, else that no-link; a
 *   process without a partner also the `isolated-process` item;
 * - `unknown-trigger`: the unnamed start of the process, or the partner
 *   finding on a start that catches; `ambiguous-name`: the unnamed start or
 *   end event, or the partner finding on an endpoint whose name it offers to
 *   enter;
 * - `missing-documentation` of a process: its `undocumented-process` item, or
 *   the unsure item that stands in for it ({@link oneQuestionPerProcess});
 * - `possible-duplicate`: the `duplicate-process-id` item naming it.
 */
function askedAlready(
  ix: OpenQuestionIndex,
  drafts: readonly Draft[],
): (d: Draft) => Draft | undefined {
  const calls = new Map<string, Draft>();
  const partners = new Map<string, Draft>();
  const boxes = new Map<string, Draft>();
  /** By the process's and each unnamed event's ref. */
  const unnamed = new Map<string, Draft>();
  const undocumented = new Map<string, Draft>();
  const isolated = new Map<string, Draft>();
  const copies = new Map<string, Draft>();
  const sameName = new Map<string, Draft>();
  /** The no-link items by kind and subject. */
  const coded = new Map<string, Draft>();
  const put = (map: Map<string, Draft>, ref: string, d: Draft) => {
    if (!map.has(ref)) map.set(ref, d);
  };
  for (const d of drafts) {
    if (d.source === 'no-link') put(coded, `${d.kind} ${d.subject.id}`, d);
    if (
      d.source === 'finding' &&
      (d.kind === 'call-target-unknown' || d.kind === 'call-target-dynamic')
    )
      put(calls, d.subject.id, d);
    if (d.kind === 'message-partner-missing') put(partners, d.subject.id, d);
    if (d.kind === 'black-box-partner') put(boxes, d.subject.id, d);
    if (d.kind === 'unlabelled-boundary') for (const ref of d.refs) put(unnamed, ref, d);
    if (
      d.kind === 'undocumented-process' ||
      d.standsFor?.some((q) => q.kind === 'undocumented-process')
    )
      put(undocumented, d.subject.id, d);
    if (d.kind === 'isolated-process') put(isolated, d.subject.id, d);
    if (d.kind === 'same-name-process' && !marked(ix, d)) put(sameName, d.subject.id, d);
    if (d.kind === 'duplicate-process-id') for (const ref of d.refs) put(copies, ref, d);
  }
  // At a box its own item asks, at the other ends of its flows the one that is still open: what is
  // said there must not go with a box that has its answer.
  const drawn = drafts.filter((d) => d.kind === 'black-box-partner');
  for (const gone of [false, true]) {
    for (const d of drawn) {
      if (resolved(ix, d) !== gone) continue;
      for (const ref of d.anchors.refs ?? []) {
        for (const at of [ref, ix.anchorOf(ref)]) if (at !== undefined) put(boxes, at, d);
      }
    }
  }
  const has = (ref: string, kinds: readonly string[]): boolean =>
    ix.factsAt(ref).some((f) => kinds.includes(f.kind));
  return (d) => {
    const at = d.subject.id;
    const kind = d.source === 'no-link' ? d.kind : d.gap;
    switch (kind) {
      case 'call-target-unknown':
        return calls.get(at) ?? sameName.get(at);
      case 'external-partner':
        return boxes.get(at);
      case 'unknown-call-target':
        return calls.get(at) ?? sameName.get(at) ?? coded.get(`call-target-unknown ${at}`);
      case 'missing-partner':
      case 'external-party-unclear':
        return (
          partners.get(at) ??
          boxes.get(at) ??
          coded.get(`external-partner ${at}`) ??
          (kind === 'missing-partner' ? isolated.get(at) : undefined)
        );
      case 'unknown-trigger':
        // A process's item may name its ends only; a throw's partner is no trigger.
        return (
          [unnamed.get(at)].find((item) => item?.refs.some((ref) => has(ref, ['evt_start']))) ??
          (has(at, ['msg_throw', 'sig_throw']) ? undefined : partners.get(at))
        );
      case 'ambiguous-name':
        if (d.subject.type === 'process') return undefined;
        return unnamed.get(at) ?? (offersName(ix, at) ? partners.get(at) : undefined);
      case 'missing-documentation':
        return undocumented.get(at);
      case 'possible-duplicate':
        return copies.get(at);
      default:
        return undefined;
    }
  };
}

/**
 * One item per gap (UX2b review; reported gaps since S7): what an agent says
 * with a coded no-link or a reported gap joins the item that asks it already
 * ({@link askedAlready}). The survivor's reason gains the agents' words
 * verbatim („Laut Agent: …“; without it where the whole reason is an agent's
 * and shown so), and its answers show the notes and withdrawn marks recorded
 * under the merged item, which also goes with it (an accepted link, a settled
 * copy), but for a gap that is not answered by that ({@link outlives}). A
 * merged item that carries a live outside mark stays an item of its own
 * (answered, so not in „Zu klären“), so the mark keeps its place. Read
 * model only: the no-links, the gaps, the findings and the claim inputs stay
 * as they are.
 */
export function mergeCodedNoLinks(ix: OpenQuestionIndex, drafts: readonly Draft[]): Draft[] {
  // A partner question that leaves the list takes nobody else's question with it.
  const survivorOf = askedAlready(
    ix,
    drafts.filter((d) => !partnerNamed(ix, d)),
  );
  const into = new Map<Draft, Draft[]>();
  const kept: Draft[] = [];
  for (const d of drafts) {
    const survivor = survivorOf(d);
    if (survivor === undefined || outlives(ix, d, survivor) || marked(ix, d)) {
      kept.push(d);
      continue;
    }
    into.set(survivor, [...(into.get(survivor) ?? []), d]);
  }
  return kept.map((d) => {
    const merged = into.get(d);
    if (merged === undefined) return d;
    const reasons = [
      ...new Set(merged.flatMap((m) => (m.detail ?? '').split('\n')).filter((r) => r !== '')),
    ];
    const by = isVerbatimSource(d.source) ? '' : `${AGENT_WORDS}: `;
    return {
      ...d,
      detail: [d.detail ?? null, ...reasons.map((r) => `${by}${r}`)]
        .filter((p) => p !== null)
        .join('\n'),
      merged: [...(d.merged ?? []), ...merged.map(askedBy)],
    };
  });
}

/** How many items each gap signal yields on the input (every signal, shipped or not). */
export function signalCounts(input: OpenQuestionInput): Record<GapSignal, number> {
  const items = openQuestions(input, { signals: GAP_SIGNALS });
  const out = Object.fromEntries(GAP_SIGNALS.map((s) => [s, 0])) as Record<GapSignal, number>;
  for (const q of items) if (q.source === 'signal') out[q.kind as GapSignal]++;
  return out;
}

/** How many items there are per kind. */
export function kindCounts(
  items: readonly OpenQuestion[],
): Partial<Record<OpenQuestionKind, number>> {
  const out: Partial<Record<OpenQuestionKind, number>> = {};
  for (const q of items) out[q.kind] = (out[q.kind] ?? 0) + 1;
  return out;
}

/** Does a model key match the `modelKey` filter: the model itself, or a model below that folder? */
function inModel(modelKeys: readonly string[], filter: string): boolean {
  return modelKeys.some((k) => k === filter || k.startsWith(`${filter}/`));
}

/** The items matching every given filter (M6 §4.4; `group` since UX2a), in their order. */
export function filterOpenQuestions(
  items: readonly OpenQuestion[],
  filter: OpenQuestionFilter,
): OpenQuestion[] {
  const groups = filter.group === undefined ? undefined : new Set(filter.group);
  return items.filter(
    (q) =>
      (filter.modelKey === undefined || inModel(q.modelKeys, filter.modelKey)) &&
      (filter.kind === undefined || q.kind === filter.kind) &&
      (filter.source === undefined || q.source === filter.source) &&
      (filter.state === undefined || q.state === filter.state) &&
      (groups === undefined || groups.has(q.group)) &&
      (filter.askWho === undefined ||
        q.askWho.lanes.includes(filter.askWho) ||
        q.askWho.stepOwners.includes(filter.askWho) ||
        q.askWho.folder === filter.askWho),
  );
}

/** The items per group (UX2a), every group present. */
export function groupTotals(items: readonly OpenQuestion[]): OpenQuestionTotals {
  const out: OpenQuestionTotals = { ask: 0, agent: 0, proposal: 0, info: 0 };
  for (const q of items) out[q.group]++;
  return out;
}

/**
 * Per model, the distinct subjects of the `ask` items that are neither a
 * relation nor a placement (UX2a: the models table's „Offene Punkte“ counts
 * relations and placements where they are decided), an item under each
 * model it touches; only models with one or more, by key.
 */
export function askByModel(items: readonly OpenQuestion[]): Record<string, number> {
  const subjects = new Map<string, Set<string>>();
  for (const q of items) {
    if (q.group !== 'ask' || q.subject.type === 'relation' || q.subject.type === 'placement') {
      continue;
    }
    for (const key of q.modelKeys) {
      const of = subjects.get(key) ?? new Set<string>();
      of.add(`${q.subject.type}:${q.subject.id}`);
      subjects.set(key, of);
    }
  }
  return Object.fromEntries(
    [...subjects]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, of]) => [key, of.size]),
  );
}

/**
 * A page of `items` (in list order) after the cursor position: the cursor
 * holds the position of the last item of the previous page, so a page
 * starts after it even when items came or went since.
 */
export function pageOpenQuestions(
  items: readonly OpenQuestion[],
  limit: number,
  after?: OpenQuestionPosition,
): Pick<OpenQuestionPage, 'items' | 'nextCursor' | 'total'> {
  const start =
    after === undefined
      ? 0
      : ((i) => (i < 0 ? items.length : i))(
          items.findIndex((q) => comparePositions(positionOf(q), after) > 0),
        );
  const page = items.slice(start, start + limit);
  const last = page.at(-1);
  return {
    items: page,
    nextCursor:
      start + limit < items.length && last !== undefined ? encodeCursor(positionOf(last)) : null,
    total: items.length,
  };
}

/**
 * The list route's page (UX2a): the items matching every filter, paged;
 * `totals` and `askByModel` over the items matching every filter but
 * `group`, so the tab's badge and count lines come from one computation.
 */
export function openQuestionPage(
  items: readonly OpenQuestion[],
  filter: OpenQuestionFilter,
  limit: number,
  after?: OpenQuestionPosition,
): OpenQuestionPage {
  const { group, ...rest } = filter;
  const base = filterOpenQuestions(items, rest);
  const matching = group === undefined ? base : filterOpenQuestions(base, { group });
  return {
    ...pageOpenQuestions(matching, limit, after),
    totals: groupTotals(base),
    askByModel: askByModel(base),
  };
}
