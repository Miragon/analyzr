/**
 * Answering by action (M6 §4.8 a, S5c-1), the pure part: the actions each
 * open question offers ({@link actionsFor}), the read model's rule R1b (a
 * duplicated process id leaves the list while no call towards its copies
 * waits for a decision; R1, what an accepted link resolves, is in
 * `partner-links.ts`), what a decision answers of a reported duplicate
 * ({@link decidedCopies}, S7), what a `link` writes or accepts
 * ({@link linkPlan}, {@link linkSteps}, the same rule as the pickers'
 * suggestions), and the German rationales from code. The use case
 * (`use-cases/open-questions.ts`) runs the actions through the use cases that
 * exist.
 *
 * Model amendments (S5c-2, §4.8 a): `amend` is the primary action of a call
 * without a target, a nameless message or signal endpoint, unnamed start or
 * end events and an undocumented process, and a secondary one on a call
 * whose target names no process, on a named endpoint (never over an
 * expression in either dialect) and, since M6 S7, on an undocumented process
 * an agent found unclear; an `amendment-conflict` offers
 * `withdraw-amendment` first and, where the incoming value does not resolve
 * (a call target naming no process, a name pairing with nothing), „Meine
 * Ergänzung behalten“.
 */
import {
  AMENDABLE_ELEMENT_LABELS,
  AMENDED_HINT,
  MAX_AMENDMENT_ITEMS,
  OPEN_QUESTION_ACTION_LABELS as LABEL,
  OPEN_QUESTION_KIND_LABELS,
  OUTSIDE_STEP,
  amendmentFieldLabel,
  endpointTypeLabel,
  formatRef,
  isInformationalKind,
  parseRef,
  type AmendableElementKind,
  type Fact,
  type ModelAmendmentId,
  type OpenQuestion,
  type OpenQuestionAction,
  type OpenQuestionAmendTarget,
  type OpenQuestionDecisionItem,
  type OpenQuestionKind,
  type OpenQuestionLinkProposal,
  type OpenQuestionPick,
  type OpenQuestionSubject,
  type OpenQuestionWithdrawCompare,
  type Ref,
  type TypedPair,
} from '@analyzr/contracts';
import { quoteDe } from '@analyzr/relations';

import { settles } from '../judgements.ts';
import {
  answersAt,
  directedAnchors,
  otherEnd,
  processKey,
  type DirectedAnchor,
  type LinkKind,
} from '../partner-links.ts';
import type { RelationRecord } from '../ports.ts';
import { basisOf } from '../views.ts';
import { incomingValue } from './amendment-questions.ts';
import { missingInfoPairs } from './gap-questions.ts';
import { openQuestionId, type AmendmentInfo, type OpenQuestionIndex } from './model.ts';
import { processesNamedLike } from './same-name.ts';
import { openUncoveredPairs, proposedPlacementsOf } from './sources.ts';

const byCodePoint = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const sorted = (values: Iterable<string>): string[] => [...new Set(values)].sort(byCodePoint);

/**
 * A call target or message name written as an expression in either dialect
 * (FEEL `=…`, JUEL `${…}` or `#{…}`), whatever the engine: facts v1 treat
 * only JUEL as dynamic without an engine, so an engine-null
 * `calledElement="=x"` arrives as an unresolved static call. S5c-2 never
 * offers an amendment over such a value (§4.8 a).
 */
export function isExpression(value: string): boolean {
  return /^\s*=/.test(value) || value.includes('${') || value.includes('#{');
}

/** A proposed or held relation of a rule tier or an agent (not `manual`) that a decision can reach. */
const liveTyped = (r: RelationRecord): boolean =>
  r.type !== 'manual' &&
  (r.status === 'proposed' || r.status === 'held') &&
  r.endpointState !== 'missing';

function linkKind(
  ix: OpenQuestionIndex,
  item: Pick<OpenQuestion, 'kind' | 'source' | 'subject'>,
): LinkKind {
  return (item.source === 'gap' ? ix.gapAt.get(item.subject.id)?.kind : undefined) ?? item.kind;
}

/**
 * Whether a relation's other end matches a link target: the target itself,
 * or for a process picker any ref inside the target process (the picker is
 * coarse; the preview names each proposal it accepts).
 */
function matchesTarget(
  ix: OpenQuestionIndex,
  pick: OpenQuestionPick | undefined,
  target: string,
  other: string,
): boolean {
  return other === target || (pick === 'process' && processKey(ix, other) === target);
}

/**
 * The live typed relations a `link` accepts at an anchor for a target
 * (proposed or held, a rule tier's or an agent's, answering the item at the
 * anchor, §4.8 a), in natural key order.
 */
function liveAnswering(
  ix: OpenQuestionIndex,
  kind: LinkKind,
  pick: OpenQuestionPick | undefined,
  anchor: DirectedAnchor,
  target: string,
): RelationRecord[] {
  return (ix.relationsAt.get(anchor.ref) ?? [])
    .filter(
      (r) =>
        liveTyped(r) &&
        answersAt(kind, anchor, r) &&
        matchesTarget(ix, pick, target, otherEnd(anchor, r)),
    )
    .sort(
      (a, b) =>
        byCodePoint(a.type, b.type) ||
        byCodePoint(a.fromRef, b.fromRef) ||
        byCodePoint(a.toRef, b.toRef),
    );
}

/**
 * The targets live typed relations at the anchors already name (the
 * pickers' „Vorgeschlagen“), each with the proposals a `link` to it
 * accepts: the other end of each relation that answers the item (for a
 * process picker, its process), outside the anchor's own process.
 */
function suggestions(
  ix: OpenQuestionIndex,
  kind: LinkKind,
  anchors: readonly DirectedAnchor[],
  pick: OpenQuestionPick,
): { suggested: Ref[]; proposals: OpenQuestionLinkProposal[] } {
  const byTarget = new Map<string, Map<string, RelationRecord>>();
  for (const anchor of anchors) {
    for (const r of ix.relationsAt.get(anchor.ref) ?? []) {
      if (!liveTyped(r) || !answersAt(kind, anchor, r)) continue;
      const other = otherEnd(anchor, r);
      const target = pick === 'process' ? processKey(ix, other) : other;
      if (processKey(ix, target) === processKey(ix, anchor.ref)) continue;
      const of = byTarget.get(target) ?? new Map<string, RelationRecord>();
      of.set(r.id, r);
      byTarget.set(target, of);
    }
  }
  const suggested = sorted(byTarget.keys()) as Ref[];
  const proposals = suggested.flatMap((target) =>
    [...(byTarget.get(target)?.values() ?? [])]
      .sort((a, b) => byCodePoint(a.fromRef, b.fromRef) || byCodePoint(a.toRef, b.toRef))
      .map((r): OpenQuestionLinkProposal => ({
        target,
        relation: r.id,
        type: r.type,
        from: r.fromRef,
        to: r.toRef,
      })),
  );
  return { suggested, proposals };
}

/** The kinds whose subject may be named like the process it stands for (M6 §3.12). */
const NAMED_KINDS: ReadonlySet<OpenQuestionKind> = new Set([
  'black-box-partner',
  'same-name-process',
  'call-target-unknown',
]);

/**
 * The links of a pool: where one process alone has its name, first the
 * `link` to it that needs no picker (`target`), then the picker. The picker
 * alone where several have the name (primary), and where the one click would
 * hide something: a live proposal the link accepts or passes over, or a flow
 * whose partner is another process already.
 */
function poolLinks(ix: OpenQuestionIndex, item: OpenQuestion): OpenQuestionAction[] {
  const picker = linkAction(ix, item, { primary: false, label: LABEL.link, pick: 'process' });
  const [target, ...more] = picker.sameName ?? [];
  if (target === undefined) return [picker];
  const elsewhere = directedAnchors(ix, item.kind, item.subject).some((anchor) =>
    linkedElsewhere(ix, item.kind, anchor, target),
  );
  if (more.length > 0 || (picker.suggested ?? []).length > 0 || elsewhere)
    return [{ ...picker, primary: true }];
  return [
    { ...picker, primary: true, label: LABEL.linkSameName, target },
    { ...picker, label: LABEL.linkOther },
  ];
}

/** Whether an accepted relation answers the item at the anchor with a process other than `target`. */
const linkedElsewhere = (
  ix: OpenQuestionIndex,
  kind: LinkKind,
  anchor: DirectedAnchor,
  target: string,
): boolean =>
  (ix.relationsAt.get(anchor.ref) ?? []).some((r) => {
    if (r.status !== 'accepted' || r.endpointState === 'missing' || !answersAt(kind, anchor, r))
      return false;
    const other = processKey(ix, otherEnd(anchor, r));
    return other !== target && other !== processKey(ix, anchor.ref);
  });

/**
 * The yes of a subprocess named like a process: a `link` to nothing but the
 * processes of its name, without a picker where there is one and no live
 * proposal it accepts.
 */
function sameNameLink(ix: OpenQuestionIndex, item: OpenQuestion): OpenQuestionAction {
  const link = linkAction(ix, item, { primary: true, label: LABEL.linkYesPick, pick: 'process' });
  const names = new Set(link.sameName);
  const suggested = (link.suggested ?? []).filter((ref) => names.has(ref));
  const { proposals = [], ...rest } = link;
  const own = proposals.filter((p) => names.has(p.target));
  const [target, ...more] = link.sameName ?? [];
  return {
    ...rest,
    suggested,
    ...(own.length > 0 ? { proposals: own } : {}),
    ...(target !== undefined && more.length === 0 && suggested.length === 0
      ? { label: LABEL.linkYes, target }
      : {}),
  };
}

/**
 * A `link` action with its picker's suggestions, the processes of the
 * subject's name and those it leaves out (the processes of the item's
 * anchors).
 */
function linkAction(
  ix: OpenQuestionIndex,
  item: OpenQuestion,
  action: Omit<OpenQuestionAction, 'type' | 'suggested' | 'proposals' | 'exclude'> & {
    pick: 'process' | 'endpoint';
  },
): OpenQuestionAction {
  const kind = linkKind(ix, item);
  const anchors = directedAnchors(ix, kind, item.subject);
  const { suggested, proposals } = suggestions(ix, kind, anchors, action.pick);
  const sameName =
    action.pick === 'process' && NAMED_KINDS.has(item.kind)
      ? processesNamedLike(ix, kind, item.subject.id).map((p) => p.ref as Ref)
      : [];
  return {
    type: 'link',
    ...action,
    suggested,
    ...(sameName.length > 0 ? { sameName } : {}),
    ...(proposals.length > 0 ? { proposals } : {}),
    ...(action.pick === 'process'
      ? { exclude: sorted(anchors.map((a) => processKey(ix, a.ref))) as Ref[] }
      : {}),
  };
}

/**
 * The calls towards the copies of a duplicated process id that wait for a
 * decision (proposed or held, both ends live), in natural key order: what
 * `choose-copy` decides, and what keeps the item listed (R1b).
 */
export function openCopyCalls(ix: OpenQuestionIndex, copies: readonly string[]): RelationRecord[] {
  const set = new Set(copies);
  return ix.input.relations
    .filter((r) => r.type === 'call' && set.has(r.toRef) && liveTyped(r))
    .sort((a, b) => byCodePoint(a.fromRef, b.fromRef) || byCodePoint(a.toRef, b.toRef));
}

/**
 * R1b (§4.8 a): a `duplicate-process-id` item is resolved while no call
 * towards any of its copies is proposed or held; a new caller's proposal
 * brings it back. Read model only, like R1.
 */
export function resolvedCopies(ix: OpenQuestionIndex, copies: readonly string[]): boolean {
  return openCopyCalls(ix, copies).length === 0;
}

/**
 * Whether a person settled which copy of a duplicated process id is valid
 * (S7): a decision of theirs settles a call towards one of the copies
 * (`choose-copy`, the review); an owner's rule or the rule tier decides none.
 */
export function decidedCopies(ix: OpenQuestionIndex, copies: readonly string[]): boolean {
  return ix.input.relations.some((r) => {
    if (r.type !== 'call' || !copies.includes(r.toRef) || !settles(r)) return false;
    const basis = basisOf(ix.input.histories.get(r.id) ?? []);
    return basis?.sourceKind === 'human' && (basis.autoAcceptRuleId ?? null) === null;
  });
}

/** The decision item of a relation or placement of the input, if it is there. */
function decisionItem(
  ix: OpenQuestionIndex,
  subject: OpenQuestionSubject,
): OpenQuestionDecisionItem | undefined {
  if (subject.type === 'relation') {
    const r = ix.input.relations.find((x) => x.id === subject.id);
    return r && { type: 'relation', id: r.id, version: r.version };
  }
  if (subject.type === 'placement') {
    const p = ix.input.chain?.placements.find((x) => x.id === subject.id);
    return p && { type: 'placement', id: p.id, version: p.version };
  }
  return undefined;
}

/**
 * „Auf der Kette prüfen“ (UX2a): the `decide` of a `proposal` item, which
 * decides the chain's proposed placements (of the process, or on the step
 * and below it) and opens the chain at `step` (the first proposal's step,
 * or the step itself).
 */
function reviewOnChain(
  ix: OpenQuestionIndex,
  match: { process: string } | { step: string },
): OpenQuestionAction | undefined {
  const proposed =
    'process' in match
      ? proposedPlacementsOf(ix, { process: match.process })
      : proposedPlacementsOf(ix, { step: match.step, below: true });
  const [first] = proposed;
  if (first === undefined) return undefined;
  return {
    type: 'decide',
    primary: true,
    label: LABEL.reviewOnChain,
    decides: proposed.map((p) => ({ type: 'placement' as const, id: p.id, version: p.version })),
    step: 'step' in match ? match.step : first.elementId,
  };
}

const outside = (primary: boolean): OpenQuestionAction => ({
  type: 'outside',
  primary,
  label: LABEL.outside,
});

const placeOnOutside = (): OpenQuestionAction => ({
  type: 'place',
  primary: false,
  label: LABEL.placeOutside,
  step: OUTSIDE_STEP,
});

// ------------------------------------------------------------ amendments

/** One form field of an `amend` action, labelled „Aufrufaktivität „Rechnung stellen““. */
/** The German type of an amend target; a message or signal endpoint by its BPMN type and family. */
export function targetTypeLabel(
  ix: OpenQuestionIndex,
  ref: string,
  element: AmendableElementKind,
): string {
  if (element !== 'endpoint') return AMENDABLE_ELEMENT_LABELS[element];
  const ep = ix.factsAt(ref).find((x) => /^(msg|sig)_/.test(x.kind));
  return endpointTypeLabel(
    ep?.attrs.elementType,
    ep === undefined ? null : ep.kind.startsWith('sig_') ? 'signal' : 'message',
  );
}

function amendTarget(
  ix: OpenQuestionIndex,
  f: Pick<Fact, 'ref' | 'elementId'>,
  op: OpenQuestionAmendTarget['op'],
  element: AmendableElementKind,
  prefill?: string,
): OpenQuestionAmendTarget {
  return {
    elementId: f.elementId,
    op,
    label: `${targetTypeLabel(ix, f.ref, element)} ${quoteDe(ix.elementName(f.ref))}`,
    ...(prefill === undefined ? {} : { prefill }),
  };
}

/**
 * An `amend` action on the model of `ref` (M6 §4.8 a), its targets capped at
 * {@link MAX_AMENDMENT_ITEMS}; `undefined` without a target or a model head.
 */
function amendAction(
  ix: OpenQuestionIndex,
  ref: string,
  action: { primary: boolean; label: string; replaces?: ModelAmendmentId; hint?: string },
  targets: readonly OpenQuestionAmendTarget[],
): OpenQuestionAction[] {
  const modelKey = ix.modelOf(ref);
  const head = ix.input.models.get(modelKey);
  if (!head || targets.length === 0) return [];
  return [
    {
      type: 'amend',
      primary: action.primary,
      label: action.label,
      amend: {
        modelId: head.modelId,
        modelKey,
        targets: targets.slice(0, MAX_AMENDMENT_ITEMS),
        ...(action.replaces === undefined ? {} : { replaces: action.replaces }),
      },
      ...(action.hint === undefined ? {} : { hint: action.hint }),
    },
  ];
}

/** „Dokumentation ergänzen …“ on a process without one. */
function amendDocumentation(
  ix: OpenQuestionIndex,
  process: string,
  primary: boolean,
): OpenQuestionAction[] {
  const { elementId } = parseRef(process);
  return amendAction(ix, process, { primary, label: LABEL.amendDocumentation }, [
    amendTarget(ix, { ref: process as Ref, elementId }, 'process-documentation', 'process'),
  ]);
}

/** A `withdraw-amendment` action: one amendment, or every live one of the model. */
function withdrawAction(
  ix: OpenQuestionIndex,
  modelKey: string,
  primary: boolean,
  label: string,
  amendment?: ModelAmendmentId,
  compare?: OpenQuestionWithdrawCompare,
): OpenQuestionAction[] {
  const head = ix.input.models.get(modelKey);
  if (!head) return [];
  return [
    {
      type: 'withdraw-amendment',
      primary,
      label,
      withdraw: {
        modelId: head.modelId,
        modelKey,
        ...(amendment === undefined ? {} : { amendment }),
        ...(compare === undefined ? {} : { compare }),
      },
    },
  ];
}

/** The live amendment an `amend` at the element replaces, and whether the value comes from it. */
function replacing(
  live: AmendmentInfo | undefined,
  value: string | null | undefined,
): { replaces?: ModelAmendmentId; hint?: string } {
  if (live === undefined) return {};
  return { replaces: live.id, ...(live.after === value ? { hint: AMENDED_HINT } : {}) };
}

/**
 * The actions of a `call-target-unknown` item (§4.8 a): without a
 * `calledElement`, `amend` „Ziel im Modell eintragen …“ first and `link`
 * „Nur verknüpfen …“ second; with a target naming no process (or a no-link
 * coded `call-target`), `link` „Verknüpfen mit …“ first and `amend` second;
 * never `amend` over an expression in either dialect. „Nur …“ only where
 * the link is the second action beside a primary amendment (the primary
 * verb never reads as the lesser option).
 */
function callTargetActions(ix: OpenQuestionIndex, item: OpenQuestion): OpenQuestionAction[] {
  const call = ix.factsAt(item.subject.id).find((f) => f.kind === 'call');
  const amendable = call !== undefined && !isExpression(call.keyRaw);
  const target = call && amendTarget(ix, call, 'call-target', 'call');
  const live = ix.liveAmendmentAt(item.subject.id, 'call-target');
  if (item.source === 'finding' && amendable && call.keyRaw === '' && target) {
    return [
      ...amendAction(
        ix,
        call.ref,
        { primary: true, label: LABEL.amendCallTarget, ...replacing(live, call.keyRaw) },
        [target],
      ),
      linkAction(ix, item, { primary: false, label: LABEL.linkOnly, pick: 'process' }),
      outside(false),
    ];
  }
  const amend =
    amendable && target
      ? amendAction(
          ix,
          call.ref,
          { primary: false, label: LABEL.amendCallTarget, ...replacing(live, call.keyRaw) },
          [target],
        )
      : [];
  return [
    linkAction(ix, item, { primary: true, label: LABEL.link, pick: 'process' }),
    ...amend,
    outside(false),
  ];
}

/**
 * The message or signal endpoint a partner question asks about, its name, and
 * whether that can be amended (never over an expression); `undefined` without one.
 */
function endpointAt(ix: OpenQuestionIndex, ref: string) {
  const facts = ix.factsAt(ref);
  const ep =
    facts.find((f) => f.kind === 'msg_throw' || f.kind === 'msg_catch') ??
    facts.find((f) => f.kind === 'sig_throw' || f.kind === 'sig_catch');
  if (ep === undefined) return undefined;
  const signal = ep.kind.startsWith('sig_');
  const name = signal ? ep.attrs.signalName : ep.attrs.messageName;
  return { ep, signal, name, amendable: ep.attrs.dynamic !== true && !isExpression(name ?? '') };
}

/** Whether a partner question at this endpoint offers to amend its name ({@link endpointActions}). */
export const offersName = (ix: OpenQuestionIndex, ref: string): boolean =>
  endpointAt(ix, ref)?.amendable === true;

/**
 * The actions of a partner question at a message or signal endpoint
 * (§4.8 a): nameless, `amend` „Nachrichtennamen im Modell eintragen …“
 * first and `link` „Nur verknüpfen …“ second; named, `link` „Verknüpfen
 * mit …“ first and `amend` second („Signalnamen …“ for a signal); never
 * `amend` over an expression.
 */
function endpointActions(ix: OpenQuestionIndex, item: OpenQuestion): OpenQuestionAction[] {
  const at = endpointAt(ix, item.subject.id);
  const { ep, name } = at ?? {};
  const amendable = at?.amendable === true;
  const live = ix.liveAmendmentAt(item.subject.id, 'message-name');
  const amend = (primary: boolean, label: string) =>
    amendable && ep
      ? amendAction(ix, ep.ref, { primary, label, ...replacing(live, name ?? null) }, [
          amendTarget(ix, ep, 'message-name', 'endpoint'),
        ])
      : [];
  const label = at?.signal === true ? LABEL.amendSignalName : LABEL.amendMessageName;
  // „Nur verknüpfen …“ only as the second action beside a primary amendment.
  const link = (primary: boolean, beside: boolean) =>
    linkAction(ix, item, {
      primary,
      label: beside ? LABEL.linkOnly : LABEL.link,
      pick: 'endpoint',
    });
  if (amendable && name === undefined) {
    const first = amend(true, label);
    return [...first, link(false, first.length > 0), outside(false)];
  }
  return [link(true, false), ...amend(false, label), outside(false)];
}

/**
 * Whether a `value-changed` conflict may keep analyzr's value over the
 * incoming one (§4.8 a „only where the op may write over the incoming value
 * (c)“): only where the incoming value does not resolve, since replacing a
 * value that resolves is not in v1 (§4.8 c, decision 25.3 „Nicht
 * überschreiben“). A call target that names no head process and is no
 * expression; a message or signal name the endpoint asked about pairs with
 * nothing (its rule-tier finding `dangling-throw` or `unmatched-catch`
 * stands, or it has no name); never a start or end name (a changed one is
 * always a label) and never documentation (the tool's text always wins).
 */
function keepAllowed(ix: OpenQuestionIndex, modelKey: string, a: AmendmentInfo): boolean {
  const incoming = incomingValue(ix, modelKey, a);
  switch (a.op) {
    case 'call-target': {
      const value = incoming ?? '';
      if (value === '') return true;
      if (isExpression(value)) return false;
      return !ix.input.projectFacts.models.some((m) =>
        m.processes.some((p) => p.processId === value),
      );
    }
    case 'message-name': {
      if (incoming === undefined) return false;
      if (incoming === null || incoming === '') return true;
      const anchor = formatRef(modelKey, a.viaElementId ?? a.elementId);
      return ix.input.findings.some(
        (f) =>
          (f.kind === 'dangling-throw' || f.kind === 'unmatched-catch') && f.refs.includes(anchor),
      );
    }
    case 'event-name':
    case 'process-documentation':
      return false;
  }
}

/**
 * The actions of an `amendment-conflict` item (§4.8 a): `value-changed`
 * takes the tool's value (a withdrawal) or, where the incoming value does
 * not resolve ({@link keepAllowed}), keeps the amendment over it (a new
 * amendment that replaces it, its `before` the incoming value);
 * `element-missing` withdraws it, or every live amendment of the model;
 * `expression` only withdraws it.
 */
function conflictActions(ix: OpenQuestionIndex, item: OpenQuestion): OpenQuestionAction[] {
  const { modelKey } = parseRef(item.subject.id);
  const m = ix.input.amendments?.get(modelKey);
  if (!m) return [];
  for (const entry of m.plan) {
    if (entry.outcome !== 'conflict') continue;
    const id = openQuestionId(
      'amendment-conflict',
      item.subject,
      `${entry.id}|${m.uploadedRevisionId}`,
    );
    if (id !== item.id) continue;
    const a = m.live.find((x) => x.id === entry.id);
    if (!a) return [];
    if (entry.reason === 'value-changed') {
      const at = formatRef(modelKey, a.viaElementId ?? a.elementId);
      // Only a call target or a message or signal name is ever kept (keepAllowed).
      const kind: AmendableElementKind = a.op === 'call-target' ? 'call' : 'endpoint';
      const family = ix.factsAt(at).some((f) => f.kind.startsWith('sig_'))
        ? 'signal'
        : ix.factsAt(at).some((f) => f.kind.startsWith('msg_'))
          ? 'message'
          : null;
      const compare: OpenQuestionWithdrawCompare = {
        field: amendmentFieldLabel(a.op, a.op === 'message-name' ? family : null),
        incoming: incomingValue(ix, modelKey, a) ?? null,
        after: a.after,
        before: a.before,
      };
      return [
        ...withdrawAction(ix, modelKey, true, LABEL.takeSourceValue, a.id, compare),
        ...(!keepAllowed(ix, modelKey, a)
          ? []
          : amendAction(ix, at, { primary: false, label: LABEL.keepAmendment, replaces: a.id }, [
              amendTarget(
                ix,
                { ref: at, elementId: a.viaElementId ?? a.elementId },
                a.op,
                kind,
                a.after,
              ),
            ])),
      ];
    }
    if (entry.reason === 'element-missing') {
      return [
        ...withdrawAction(ix, modelKey, true, LABEL.withdrawAmendment, a.id),
        ...withdrawAction(ix, modelKey, false, LABEL.withdrawAllAmendments),
      ];
    }
    return withdrawAction(ix, modelKey, true, LABEL.withdrawAmendment, a.id);
  }
  return [];
}

/** „Paar verknüpfen …“ over the pairs an item asks about; none without one. */
function pairAction(primary: boolean, pairs: readonly TypedPair[]): OpenQuestionAction[] {
  return pairs.length === 0
    ? []
    : [{ type: 'link', primary, label: LABEL.linkPair, pick: 'pair', pairs: [...pairs] }];
}

/**
 * The actions of a `missing-info` item (S7): a no-link's pairs; a reported
 * gap's by its kind („Liegt außerhalb der Landschaft“ only for a partner). A
 * missing name or documentation has none of its own: while an item offers to
 * enter it, the gap stands in that item (`mergeCodedNoLinks`).
 */
function missingInfoActions(ix: OpenQuestionIndex, item: OpenQuestion): OpenQuestionAction[] {
  const { id } = item.subject;
  if (item.source === 'no-link') return pairAction(true, missingInfoPairs(ix, id));
  // Only an element of a process, or a process, can carry a relation.
  const link = (primary: boolean): OpenQuestionAction[] =>
    ix.factsAt(id).length > 0 && ix.processOf(id) !== undefined
      ? [linkAction(ix, item, { primary, label: LABEL.link, pick: 'process' })]
      : [];
  switch (ix.gapAt.get(id)?.kind) {
    case 'missing-partner': {
      const linked = link(true);
      return [...linked, outside(linked.length === 0)];
    }
    case 'external-party-unclear':
      return [outside(true), ...link(false)];
    case 'unknown-call-target':
      return link(true);
    default:
      return [];
  }
}

/** The actions of a non-informational kind, without the note. */
function kindActions(item: OpenQuestion, ix: OpenQuestionIndex): OpenQuestionAction[] {
  const { subject } = item;
  switch (item.kind) {
    case 'call-target-unknown':
      return callTargetActions(ix, item);
    case 'call-target-dynamic':
      return [
        linkAction(ix, item, {
          primary: true,
          label: LABEL.linkTargets,
          pick: 'process',
          multiple: true,
        }),
        outside(false),
      ];
    case 'duplicate-process-id':
      return [
        {
          type: 'choose-copy',
          primary: true,
          label: LABEL.chooseCopy,
          pick: 'process',
          choices: [...item.refs],
          decides: openCopyCalls(ix, item.refs).map((r) => ({
            type: 'relation' as const,
            id: r.id,
            version: r.version,
          })),
        },
      ];
    case 'message-partner-missing':
    case 'message-without-name':
      return endpointActions(ix, item);
    case 'held':
    case 'agent-question': {
      const decides = decisionItem(ix, subject);
      return decides
        ? [{ type: 'decide', primary: true, label: LABEL.decide, decides: [decides] }]
        : [];
    }
    case 'placement-unsure':
      return [
        { type: 'place', primary: true, label: LABEL.place, pick: 'step' },
        // The documentation the agent missed: this card asks for it instead of the separate
        // one (`oneQuestionPerProcess`, M6 S7).
        ...(ix.unsure.get(subject.id)?.unsureKind === 'process-unclear' &&
        ix.isUndocumented(subject.id)
          ? amendDocumentation(ix, subject.id, false)
          : []),
        placeOnOutside(),
      ];
    // The `proposal` items (UX2a): „Auf der Kette prüfen“ while the chain has a proposal.
    case 'process-without-step': {
      const review = reviewOnChain(ix, { process: subject.id });
      return review
        ? [
            review,
            { type: 'place', primary: false, label: LABEL.placeOther, pick: 'step' },
            placeOnOutside(),
          ]
        : [{ type: 'place', primary: true, label: LABEL.place, pick: 'step' }, placeOnOutside()];
    }
    case 'step-without-process': {
      const review = reviewOnChain(ix, { step: subject.id });
      const place = (primary: boolean): OpenQuestionAction => ({
        type: 'place',
        primary,
        label: LABEL.placeProcess,
        pick: 'process',
      });
      return review ? [review, place(false), outside(false)] : [place(true), outside(false)];
    }
    case 'unresolved-link':
      return [{ type: 'fix-link', primary: true, label: LABEL.fixLink }];
    case 'external-partner':
      return [
        outside(true),
        linkAction(ix, item, { primary: false, label: LABEL.link, pick: 'process' }),
      ];
    case 'missing-info':
      return missingInfoActions(ix, item);
    case 'unjudged':
      return [
        { type: 'requeue', primary: true, label: LABEL.requeue },
        ...pairAction(false, openUncoveredPairs(ix, subject.id)),
      ];
    case 'black-box-partner': {
      const links = directedAnchors(ix, item.kind, subject).length > 0 ? poolLinks(ix, item) : [];
      const named = links.some((a) => a.primary);
      return named ? [...links, outside(false)] : [outside(true), ...links];
    }
    case 'same-name-process':
      return [sameNameLink(ix, item), { ...outside(false), label: LABEL.noProcess }];
    case 'isolated-process':
      return [
        linkAction(ix, item, { primary: true, label: LABEL.link, pick: 'process' }),
        outside(false),
      ];
    case 'unlabelled-boundary': {
      // One form field per unnamed none start or end event of the process: the starts first,
      // then the ends, each by id, as the question asks („Was startet …, und womit endet er?“).
      const events = item.refs.flatMap((ref) => {
        const f = ix
          .factsAt(ref)
          .find((x) => (x.kind === 'evt_start' || x.kind === 'evt_end') && x.label === '');
        return f ? [f] : [];
      });
      const targets = [
        ...events.filter((f) => f.kind === 'evt_start'),
        ...events.filter((f) => f.kind === 'evt_end'),
      ].map((f) =>
        amendTarget(ix, f, 'event-name', f.kind === 'evt_start' ? 'start-event' : 'end-event'),
      );
      return amendAction(ix, subject.id, { primary: true, label: LABEL.amendEventName }, targets);
    }
    case 'undocumented-process':
      return amendDocumentation(ix, subject.id, true);
    case 'amendment-conflict':
      return conflictActions(ix, item);
    case 'summary-note':
    case 'descriptive-model':
      return [];
    // The fix is a new export: the note (primary) keeps what the customer says.
    case 'extractor-loss':
      return [];
  }
}

/**
 * The actions an item offers (§4.8 a), in display order, at most one of
 * them primary: none for informational items; every other item also gets
 * `note` („Notiz hinzufügen“), primary when no other action is.
 */
export function actionsFor(item: OpenQuestion, ix: OpenQuestionIndex): OpenQuestionAction[] {
  if (isInformationalKind(item.kind)) return [];
  const actions = kindActions(item, ix);
  return [
    ...actions,
    { type: 'note', primary: !actions.some((a) => a.primary), label: LABEL.note },
  ];
}

// --------------------------------------------------------------------- link

/** Why a `link` cannot run (422 `validation-failed` with this `reason`). */
export type LinkRefusal =
  | 'unknown-ref'
  | 'not-a-process'
  | 'same-process'
  | 'too-many-targets'
  | 'action-not-offered'
  | 'not-a-pair'
  | 'no-anchor';

/** One relation a `link` writes or accepts: from → to, at one of the item's anchors, for a target. */
export interface LinkPair {
  from: Ref;
  to: Ref;
  /** The anchor it is written at, with its direction. */
  anchor: DirectedAnchor;
  /** The picked target (a process for a process picker; the pair's `to` for a pair). */
  target: Ref;
}

/**
 * The relations a `link` on the item writes (§4.8 a), checked against the
 * offered action: per target and anchor ({@link directedAnchors}: from the
 * call or the process; towards an endpoint that only catches, else from
 * it; one per anchor of a pool's flows, directed like its flow), or the
 * picked pair (`unjudged`, `missing-info` no-links). Every target must be a ref of the head facts (a
 * process where the action picks processes) in another process than the
 * anchor.
 */
export function linkPlan(
  ix: OpenQuestionIndex,
  item: OpenQuestion,
  action: OpenQuestionAction,
  body: { targets: readonly string[]; pair?: { from: string; to: string } | undefined },
): { ok: true; pairs: LinkPair[] } | { ok: false; reason: LinkRefusal; message: string } {
  const refuse = (reason: LinkRefusal, message: string) => ({
    ok: false as const,
    reason,
    message,
  });
  if (action.pick === 'pair') {
    const pair = body.pair;
    const listed = action.pairs ?? [];
    if (!pair || !listed.some((p) => p.from === pair.from && p.to === pair.to)) {
      return refuse('not-a-pair', 'pick one of the pairs the item lists');
    }
    const from = pair.from as Ref;
    const to = pair.to as Ref;
    return { ok: true, pairs: [{ from, to, anchor: { ref: from, outgoing: true }, target: to }] };
  }
  if (body.pair !== undefined) return refuse('not-a-pair', 'this item links targets, not a pair');
  if (action.multiple !== true && body.targets.length > 1) {
    return refuse('too-many-targets', 'this item links one target');
  }
  const anchors = directedAnchors(ix, linkKind(ix, item), item.subject);
  if (anchors.length === 0) return refuse('no-anchor', 'no flow of the pool can carry a relation');
  const out = new Map<string, LinkPair>();
  for (const target of body.targets as Ref[]) {
    if (ix.factsAt(target).length === 0) {
      return refuse('unknown-ref', `${target} is not an element of the head revisions`);
    }
    if (action.pick === 'process' && !ix.processes.has(target)) {
      return refuse('not-a-process', `${target} is not a process`);
    }
    if (item.kind === 'same-name-process' && action.sameName?.includes(target) !== true) {
      return refuse('action-not-offered', `${target} is not named like the subprocess`);
    }
    for (const anchor of anchors) {
      if (processKey(ix, target) === processKey(ix, anchor.ref)) {
        return refuse('same-process', `${target} lies in the process of ${anchor.ref}`);
      }
      const ref = anchor.ref as Ref;
      const pair = anchor.outgoing
        ? { from: ref, to: target, anchor, target }
        : { from: target, to: ref, anchor, target };
      out.set(`${pair.from}\u0000${pair.to}`, pair);
    }
  }
  return { ok: true, pairs: [...out.values()] };
}

/** What a `link` does for one pair of its plan. */
export type LinkStep =
  /** Accept these live typed relations as the human's decision (§4.8 a). */
  | { kind: 'accept'; relations: RelationRecord[] }
  /** An accepted relation already answers the item there: nothing to write. */
  | { kind: 'linked' }
  /** Write an accepted `manual` relation. */
  | { kind: 'manual'; pair: LinkPair };

/**
 * What a `link` does for each pair of its plan (§4.8 a), the same rule the
 * picker's suggestions follow: the live typed relations (proposed or held, a
 * rule tier's or an agent's) at the anchor that answer the item and end at
 * the target (for a process picker: anywhere in the target process) are
 * accepted as the human's decision, so the typed pairs are settled and
 * judge-once stops assigning them; else, when an accepted relation already
 * answers the item there, nothing; else a `manual` relation. A relation two
 * pairs share is accepted once.
 */
export function linkSteps(
  ix: OpenQuestionIndex,
  item: Pick<OpenQuestion, 'kind' | 'source' | 'subject'>,
  action: Pick<OpenQuestionAction, 'pick'>,
  pairs: readonly LinkPair[],
): LinkStep[] {
  const kind = linkKind(ix, item);
  const taken = new Set<string>();
  return pairs.map((pair): LinkStep => {
    const live = liveAnswering(ix, kind, action.pick, pair.anchor, pair.target).filter(
      (r) => !taken.has(r.id),
    );
    if (live.length > 0) {
      for (const r of live) taken.add(r.id);
      return { kind: 'accept', relations: live };
    }
    const linked = (ix.relationsAt.get(pair.anchor.ref) ?? []).some(
      (r) =>
        (r.status === 'accepted' || taken.has(r.id)) &&
        answersAt(kind, pair.anchor, r) &&
        matchesTarget(ix, action.pick, pair.target, otherEnd(pair.anchor, r)),
    );
    return linked ? { kind: 'linked' } : { kind: 'manual', pair };
  });
}

// --------------------------------------------------------------- rationales

/** Longest question excerpt in a rationale. */
const RATIONALE_QUESTION_CHARS = 200;

/** `text`, its white space collapsed, cut to `max` characters with „…“. */
function excerpt(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

/**
 * The rationale of a relation or placement an action writes or accepts
 * (German, from code): „Aus „Offene Fragen“: <Art> – <Frage und Grund,
 * gekürzt>“, then the note. Agents read it with the relation, so it tells
 * nothing of a pool or subprocess without content they do not know of (M6
 * §3.12): of a pool only the question, whose reason names boxes, of a
 * subprocess only that the model refers to the process.
 */
export function actionRationale(item: OpenQuestion, note: string | null): string {
  const base = `Aus „Offene Fragen“: ${rationaleOf(item)}`;
  return note === null ? base : `${base}\n\n${note}`;
}

function rationaleOf({ kind, text, detail }: OpenQuestion): string {
  if (kind === 'same-name-process') return 'Das Modell verweist auf diesen Prozess.';
  const asked = detail === null || kind === 'black-box-partner' ? text : `${text} ${detail}`;
  return `${OPEN_QUESTION_KIND_LABELS[kind]} – ${excerpt(asked, RATIONALE_QUESTION_CHARS)}`;
}

/** The texts `choose-copy` decides with (German, from code), naming the valid copy. */
export function copyTexts(valid: string): { accept: string; reject: string; outside: string } {
  return {
    accept: `Aus „Offene Fragen“: Gültige Kopie gewählt, ${valid}.`,
    reject: `Aus „Offene Fragen“: Gültig ist ${valid}; diese Kopie ist veraltet oder eine Variante.`,
    outside: `Aus „Offene Fragen“: Veraltete Kopie; gültig ist ${valid}.`,
  };
}
