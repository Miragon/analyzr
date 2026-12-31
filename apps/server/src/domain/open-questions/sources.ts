/**
 * The sources that exist today (M6 §4.1), mapped to open questions: relation
 * findings, value chain findings, holds, agents' questions, unsure placement
 * verdicts, coded no-links, submission summaries and uncovered pairs. Texts
 * from code are German questions; human and agent texts stay verbatim. What
 * agents found missing is in `gap-questions.ts`.
 * Pure.
 */
import {
  OUTSIDE_STEP,
  SUGGESTED_STEP_WORDS,
  parseRef,
  type FindingKind,
  type OpenQuestionKind,
  type SourceKind,
  type TypedPair,
  type UnsureKind,
  type ValueChainFinding,
} from '@analyzr/contracts';
import { quoteDe } from '@analyzr/relations';

import { noLinkCode, pairKey } from '../judgements.ts';
import type {
  PlacementRecord,
  RelationRecord,
  StoredAssertion,
  StoredPlacementAssertion,
} from '../ports.ts';
import { currentStances, decisionsInForce } from '../status.ts';
import { placementBasisOf } from '../value-chain/placement-state.ts';
import { descendantsOf, linkTarget } from '../value-chain/structure.ts';
import { basisOf } from '../views.ts';
import type { Draft, OpenQuestionIndex } from './model.ts';
import { processesNamedLike, sameNameText } from './same-name.ts';

export { noLinkCode };

const byCodePoint = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const sorted = (values: Iterable<string>): string[] => [...new Set(values)].sort(byCodePoint);
const nonEmpty = (text: string | null | undefined): text is string =>
  text !== null && text !== undefined && text.trim() !== '';

/**
 * The finding kinds that raise a question. `name-fan-out` (owner decision
 * 35) raises none: it names a message, signal or call target so many ends
 * share that the rule tier proposes none of its pairs, a question about the
 * models rather than one for the customer; „Befunde“ lists it. Nor does
 * `claim-bound` (owner decision 36, „Kappen, Rest als Befund“): it names
 * pairs a claim leaves out, likewise a question about the models; „Befunde“
 * lists it (the read model's input never carries it: it is computed where
 * findings are listed).
 */
type QuestionFindingKind = Exclude<FindingKind, 'name-fan-out' | 'claim-bound'>;

const FINDING_KINDS: Readonly<Record<QuestionFindingKind, OpenQuestionKind>> = {
  'unresolved-call': 'call-target-unknown',
  'dynamic-call': 'call-target-dynamic',
  'duplicate-process-id': 'duplicate-process-id',
  'dangling-throw': 'message-partner-missing',
  'unmatched-catch': 'message-partner-missing',
};

/**
 * The rule tier's findings (`visibleFindings`): one question each, versioned
 * by what it asks about (M6 §4.2, S5c-1): the facts at its refs (the call,
 * the endpoint, the copies of a duplicated process id with their process
 * facts), so a change elsewhere in the model keeps the id. The question is
 * short and names the element; the reason is the read model's own plain
 * German (UX2a), never the finding's `detail`, which is part of the claim
 * input and speaks of `calledElement` and refs. A `name-fan-out` or
 * `claim-bound` finding asks nothing here ({@link QuestionFindingKind}).
 */
export function findingQuestions(ix: OpenQuestionIndex): Draft[] {
  const asking = ix.input.findings.filter(
    (f): f is typeof f & { kind: QuestionFindingKind } =>
      f.kind !== 'name-fan-out' && f.kind !== 'claim-bound',
  );
  return asking.map((f): Draft => {
    const models = sorted(f.refs.map((r) => ix.modelOf(r)));
    const [first] = f.refs;
    if (first === undefined) throw new Error(`finding ${f.kind} without refs`);
    const raisedBy = { sourceKind: 'rule' as const, handle: null, seq: ix.headSeq(models) };
    const base = {
      kind: FINDING_KINDS[f.kind],
      source: 'finding' as const,
      version: ix.factVersion(f.refs),
      modelKeys: models,
      refs: f.refs,
      raisedBy,
    };
    switch (f.kind) {
      case 'duplicate-process-id': {
        const id = parseRef(first).elementId;
        const name = quoteDe(ix.processName(first));
        const keys = sorted(f.refs.map((r) => ix.modelOf(r)));
        return {
          ...base,
          subject: { type: 'process', id: first },
          subjectLabel: name,
          text: `Welche Kopie von ${name} gilt?`,
          detail:
            `Die Prozess-ID ${quoteDe(id)} steht in ${keys.length} Modellen (${keys.join(', ')}); ` +
            'Aufrufe darauf sind mehrdeutig.',
          anchors: { processes: f.refs },
        };
      }
      case 'unresolved-call':
      case 'dynamic-call': {
        const name = quoteDe(ix.elementName(first));
        const target = ix.factsAt(first).find((x) => x.kind === 'call')?.keyRaw ?? '';
        return {
          ...base,
          subject: { type: 'ref', id: first },
          subjectLabel: name,
          text:
            f.kind === 'dynamic-call'
              ? `Welche Prozesse kann ${name} aufrufen?`
              : `Welchen Prozess ruft ${name} auf?`,
          detail:
            f.kind === 'dynamic-call'
              ? `Das Ziel ist der Ausdruck ${quoteDe(target)}; welcher Prozess gemeint ist, ` +
                'wird erst beim Ausführen bestimmt.'
              : [
                  target.trim() === ''
                    ? 'Im Modell ist kein Ziel eingetragen.'
                    : `Das eingetragene Ziel ${quoteDe(target)} gibt es in keinem Modell.`,
                  sameNameText(
                    ix,
                    processesNamedLike(ix, 'call-target-unknown', first),
                    'die Aufrufaktivität',
                  ),
                ]
                  .filter((part) => part !== '')
                  .join(' '),
          anchors: { refs: [first] },
        };
      }
      case 'dangling-throw':
      case 'unmatched-catch': {
        const name = quoteDe(ix.elementName(first));
        const throws = f.kind === 'dangling-throw';
        const signal = isSignalFinding(ix, first, f.detail);
        const question = signal
          ? throws
            ? `Wer fängt das Signal, das ${name} wirft?`
            : `Wer wirft das Signal, das ${name} fängt?`
          : throws
            ? `Wer empfängt, was ${name} sendet?`
            : `Wer sendet, was ${name} empfängt?`;
        return {
          ...base,
          subject: { type: 'ref', id: first },
          subjectLabel: name,
          text: question,
          detail: partnerDetail(ix, first, signal, throws),
          anchors: { refs: [first] },
        };
      }
    }
  });
}

/**
 * Why a message or signal endpoint asks for its partner, in plain German:
 * the name nothing else in the landscape sends or catches, or the missing
 * name; and that no message flow in its file reaches a partner.
 */
function partnerDetail(
  ix: OpenQuestionIndex,
  ref: string,
  signal: boolean,
  throws: boolean,
): string {
  const ep = ix
    .factsAt(ref)
    .find((x) =>
      signal ? x.kind === 'sig_throw' || x.kind === 'sig_catch' : /^msg_/.test(x.kind),
    );
  const name = signal ? ep?.attrs.signalName : ep?.attrs.messageName;
  if (signal) {
    return name === undefined
      ? 'Das Signal hat keinen Namen, über den ein anderer Prozess es finden könnte.'
      : `Kein anderer Prozess der Landschaft ${throws ? 'fängt' : 'wirft'} das Signal ${quoteDe(name)}.`;
  }
  const flow = throws
    ? 'kein Nachrichtenfluss führt zu einem Partner'
    : 'kein Nachrichtenfluss kommt von einem Partner';
  return name === undefined
    ? `Die Nachricht hat keinen Namen, und ${flow}.`
    : `Kein anderer Prozess der Landschaft ${throws ? 'empfängt' : 'sendet'} die Nachricht ` +
        `${quoteDe(name)}, und ${flow}.`;
}

/**
 * Whether a `dangling-throw` or `unmatched-catch` finding is about a signal
 * (the rule tier raises both for messages and signals): the element has only
 * signal facts, or, with both kinds (several event definitions), the detail
 * names a signal.
 */
function isSignalFinding(ix: OpenQuestionIndex, ref: string, detail: string): boolean {
  const kinds = new Set(ix.factsAt(ref).map((f) => f.kind));
  const signal = kinds.has('sig_throw') || kinds.has('sig_catch');
  const message = kinds.has('msg_throw') || kinds.has('msg_catch');
  if (signal !== message) return signal;
  return /^(?:Ein )?Signal\b/.test(detail);
}

/**
 * The value chain's findings (M4 §3.4): one question each, versioned by what
 * it asks about (`process-without-step`: the process fact, since S5c-1; a
 * step finding: the step's fingerprint, with the link). A process something
 * else asks about already gives its item up in the read model
 * (`oneQuestionPerProcess`). `proposed` marks the items the chain decides (UX2a:
 * group `proposal`): a process with a proposed placement, a step with one on
 * it or below it. The reasons are plain German with step names (the chain
 * finding's `detail` names step ids and refs).
 */
export function chainFindingQuestions(ix: OpenQuestionIndex): Draft[] {
  const chain = ix.input.chain;
  if (!chain) return [];
  return chain.findings.flatMap((f: ValueChainFinding): Draft[] => {
    if (f.kind === 'process-without-step') {
      if (f.process === null) return [];
      const model = ix.modelOf(f.process);
      const name = quoteDe(ix.processName(f.process));
      const proposed = proposedPlacementsOf(ix, { process: f.process });
      const callers = [
        ...new Set(f.calledFrom.map((c) => c.elementId).filter((id) => id !== OUTSIDE_STEP)),
      ]
        .sort(byCodePoint)
        .map((id) => ix.stepName(id));
      return [
        {
          kind: 'process-without-step',
          source: 'value-chain-finding',
          subject: { type: 'process', id: f.process },
          subjectLabel: name,
          version: ix.factVersion([f.process]),
          modelKeys: [model],
          text: `Auf welchen Schritt der Wertschöpfungskette gehört ${name}?`,
          detail:
            (proposed.length > 0
              ? proposed.length === 1
                ? 'Ein Vorschlag wartet auf der Wertschöpfungskette auf Prüfung.'
                : `${proposed.length} Vorschläge warten auf der Wertschöpfungskette auf Prüfung.`
              : 'Der Prozess ist noch auf keinem Schritt platziert.') +
            (callers.length > 0
              ? ` Prozesse, die ihn aufrufen, stehen auf ${callers.join(', ')}.`
              : ''),
          refs: [f.process],
          raisedBy: {
            sourceKind: 'rule',
            handle: null,
            seq: Math.max(chain.headSeq, ix.headSeq([model])),
          },
          anchors: { processes: [f.process] },
          proposed: proposed.length > 0,
        },
      ];
    }
    if (f.elementId === null) return [];
    const step = chain.structure.byId.get(f.elementId);
    const fingerprint = step?.fingerprint ?? '-';
    const stepName = ix.stepName(f.elementId);
    const common = {
      source: 'value-chain-finding' as const,
      subject: { type: 'step' as const, id: f.elementId },
      subjectLabel: stepName,
      modelKeys: [],
      refs: [],
      raisedBy: { sourceKind: 'rule' as const, handle: null, seq: chain.headSeq },
      anchors: { steps: [f.elementId] },
    };
    if (f.kind === 'step-without-process') {
      const below = (step?.childIds.length ?? 0) > 0;
      const proposed = proposedPlacementsOf(ix, { step: f.elementId, below: true });
      return [
        {
          ...common,
          kind: 'step-without-process',
          version: fingerprint,
          text: `Welche Prozesse gehören zu ${stepName}?`,
          detail:
            (below
              ? 'Auf dem Schritt und seinen Unterschritten ist noch kein Prozess platziert.'
              : 'Auf dem Schritt ist noch kein Prozess platziert.') +
            (proposed.length === 0
              ? ''
              : proposed.length === 1
                ? ' Ein Vorschlag wartet auf Prüfung.'
                : ` ${proposed.length} Vorschläge warten auf Prüfung.`),
          proposed: proposed.length > 0,
        },
      ];
    }
    return [
      {
        ...common,
        kind: 'unresolved-link',
        version: `${fingerprint}|${f.link ?? ''}`,
        text: `Auf welchen Prozess soll der Link von ${stepName} zeigen?`,
        detail: unresolvedLinkDetail(ix, f.link),
      },
    ];
  });
}

/** Why a step's link resolves to nothing, in plain German (no refs). */
function unresolvedLinkDetail(ix: OpenQuestionIndex, link: string | null): string {
  const target = linkTarget(link, new Set(ix.processes.keys()));
  if (target.kind === 'process' && target.process !== null) {
    return 'Der verlinkte Prozess ist in keinem aktuellen Modell enthalten.';
  }
  if (target.kind === 'process') return 'Der Link nennt keinen Prozess.';
  return 'Der Link ist weder ein Prozess in analyzr noch eine Webadresse.';
}

/**
 * The proposed placements of the live chain that can still progress (on the
 * live generation of their step, with a live process): of a process, or on
 * a step (with `below`, also on its sub-steps at every level), sorted by
 * step and process. The `proposal` items and their „Auf der Kette prüfen“
 * read them (UX2a).
 */
export function proposedPlacementsOf(
  ix: OpenQuestionIndex,
  match: { process?: string; step?: string; below?: boolean },
): PlacementRecord[] {
  const chain = ix.input.chain;
  if (!chain) return [];
  const steps =
    match.step === undefined
      ? undefined
      : new Set([
          match.step,
          ...(match.below === true ? descendantsOf(chain.structure, match.step) : []),
        ]);
  return livePlacements(ix)
    .filter(
      (p) =>
        p.status === 'proposed' &&
        (match.process === undefined || p.processRef === match.process) &&
        (steps === undefined || steps.has(p.elementId)),
    )
    .sort(
      (a, b) => byCodePoint(a.elementId, b.elementId) || byCodePoint(a.processRef, b.processRef),
    );
}

/** The raiser of a human or agent assertion. */
function raiser(a: { sourceKind: SourceKind; handle: string; seq: number }) {
  return { sourceKind: a.sourceKind, handle: a.handle, seq: a.seq };
}

/**
 * A relation a decision can still settle: both ends in the head facts (a
 * relation with a deleted model waits for that model, CONCEPT §2).
 */
const decidable = (r: RelationRecord): boolean => r.endpointState !== 'missing';

/**
 * Placements of the live chain that can still progress: on the live
 * generation of their step (a step a later revision removed or replaced
 * keeps its placements, which no decision reaches any more).
 */
function livePlacements(ix: OpenQuestionIndex): readonly PlacementRecord[] {
  const chain = ix.input.chain;
  if (!chain) return [];
  return chain.placements.filter(
    (p) => chain.live.get(p.elementId) === p.generation && p.endpointState !== 'missing',
  );
}

/**
 * Holds (decision 10): a held relation or placement, with the hold's
 * question as the text (else its note), the note as context when there is a
 * question, and the label.
 */
export function holdQuestions(ix: OpenQuestionIndex): Draft[] {
  const out: Draft[] = [];
  const hold = (
    basis: StoredAssertion | StoredPlacementAssertion | null,
  ): { text: string; context: string | null; label: string | null } | null => {
    if (basis?.verdict !== 'hold') return null;
    const note = basis.rationale ?? '';
    return nonEmpty(basis.question)
      ? { text: basis.question, context: nonEmpty(note) ? note : null, label: basis.label }
      : { text: note, context: null, label: basis.label };
  };
  for (const r of ix.input.relations) {
    if (r.status !== 'held' || !decidable(r)) continue;
    const basis = basisOf(ix.input.histories.get(r.id) ?? []);
    const texts = hold(basis);
    if (!basis || !texts) continue;
    out.push({
      kind: 'held',
      source: 'hold',
      subject: { type: 'relation', id: r.id },
      subjectLabel: `${quoteDe(ix.elementName(r.fromRef))} → ${quoteDe(ix.elementName(r.toRef))}`,
      version: basis.id,
      modelKeys: [ix.modelOf(r.fromRef), ix.modelOf(r.toRef)],
      ...texts,
      refs: [r.fromRef, r.toRef],
      raisedBy: raiser(basis),
      anchors: { refs: [r.fromRef, r.toRef] },
    });
  }
  const chain = ix.input.chain;
  for (const p of livePlacements(ix)) {
    if (p.status !== 'held') continue;
    const basis = placementBasisOf(chain?.histories.get(p.id) ?? []);
    const texts = hold(basis);
    if (!basis || !texts) continue;
    out.push({
      kind: 'held',
      source: 'hold',
      subject: { type: 'placement', id: p.id },
      subjectLabel: placementLabel(ix, p.processRef, p.elementId),
      version: basis.id,
      modelKeys: [ix.modelOf(p.processRef)],
      ...texts,
      refs: [p.processRef],
      raisedBy: raiser(basis),
      anchors: { processes: [p.processRef], placedOn: [p.elementId] },
    });
  }
  return out;
}

function placementLabel(ix: OpenQuestionIndex, processRef: string, elementId: string): string {
  const step = ix.stepName(elementId);
  return `${quoteDe(ix.processName(processRef))} ${step.startsWith('außerhalb') ? step : `auf ${step}`}`;
}

/**
 * Agents' questions (procedures §9): the question of each live agent
 * proposal on a relation or placement waiting for review, made after the
 * latest decision in force (a proposal from before a rejection that another
 * proposal reopened is answered by that rejection).
 */
export function agentQuestions(ix: OpenQuestionIndex): Draft[] {
  const out: Draft[] = [];
  const asked = <T extends StoredAssertion | StoredPlacementAssertion>(history: readonly T[]) => {
    const decided = decisionsInForce(history).at(-1)?.seq ?? -1;
    return currentStances(history).filter(
      (a): a is T & { question: string } =>
        a.kind === 'proposal' &&
        a.sourceKind === 'agent' &&
        a.seq > decided &&
        nonEmpty(a.question),
    );
  };
  for (const r of ix.input.relations) {
    if (r.status !== 'proposed' || !decidable(r)) continue;
    for (const a of asked(ix.input.histories.get(r.id) ?? [])) {
      out.push({
        kind: 'agent-question',
        source: 'agent-question',
        subject: { type: 'relation', id: r.id },
        subjectLabel: `${quoteDe(ix.elementName(r.fromRef))} → ${quoteDe(ix.elementName(r.toRef))}`,
        version: a.id,
        modelKeys: [ix.modelOf(r.fromRef), ix.modelOf(r.toRef)],
        text: a.question,
        refs: [r.fromRef, r.toRef],
        raisedBy: raiser(a),
        anchors: { refs: [r.fromRef, r.toRef] },
      });
    }
  }
  const chain = ix.input.chain;
  for (const p of livePlacements(ix)) {
    if (p.status !== 'proposed') continue;
    for (const a of asked(chain?.histories.get(p.id) ?? [])) {
      out.push({
        kind: 'agent-question',
        source: 'agent-question',
        subject: { type: 'placement', id: p.id },
        subjectLabel: placementLabel(ix, p.processRef, p.elementId),
        version: a.id,
        modelKeys: [ix.modelOf(p.processRef)],
        text: a.question,
        refs: [p.processRef],
        raisedBy: raiser(a),
        anchors: { processes: [p.processRef], placedOn: [p.elementId] },
      });
    }
  }
  return out;
}

/**
 * What an unsure verdict asks, by why the agent was unsure (M6 S7): whether
 * the chain lacks a step, what the process does, or which of several steps;
 * without a kind just the step.
 */
function unsureText(name: string, kind: UnsureKind | null): string {
  switch (kind) {
    case 'no-fitting-step':
      return `Fehlt in der Wertschöpfungskette ein Schritt für ${name}, oder gehört der Prozess auf einen vorhandenen?`;
    case 'process-unclear':
      return `Was leistet ${name}, und auf welchen Schritt der Wertschöpfungskette gehört der Prozess?`;
    case 'several-steps':
      return `Auf welchen der infrage kommenden Schritte der Wertschöpfungskette gehört ${name}?`;
    case null:
      return `Auf welchen Schritt der Wertschöpfungskette gehört ${name}?`;
  }
}

/**
 * The agent's current unsure verdicts on open processes (M4 §3.2): the
 * question from code ({@link unsureText}), the agent's reason verbatim as the
 * detail (UX2a), and below it the step it suggests, named as its suggestion:
 * the chain has no such step (M6 S7).
 */
export function unsureQuestions(ix: OpenQuestionIndex): Draft[] {
  return (ix.input.chain?.unsure ?? []).map((u) => ({
    kind: 'placement-unsure',
    source: 'unsure',
    subject: { type: 'process', id: u.process },
    subjectLabel: quoteDe(ix.processName(u.process)),
    version: u.inputHash,
    modelKeys: [ix.modelOf(u.process)],
    text: unsureText(quoteDe(ix.processName(u.process)), u.unsureKind),
    detail:
      u.suggestedStep === null
        ? u.reason
        : `${u.reason}\n${SUGGESTED_STEP_WORDS}: ${quoteDe(u.suggestedStep)}`,
    refs: [u.process],
    raisedBy: { sourceKind: 'agent', handle: u.handle, seq: u.seq },
    anchors: { processes: [u.process] },
  }));
}

/**
 * The no-link codes that carry gap information (relations procedure §11),
 * and their kinds; `missing-info` has questions of its own
 * (`missingInfoQuestions`), since it asks about pairs. A `Map`: the code is
 * agent text, so a lookup must never reach an inherited property
 * (`constructor:`).
 */
export const GAP_NO_LINK_CODES: ReadonlyMap<string, OpenQuestionKind> = new Map([
  ['call-target', 'call-target-unknown'],
  ['collaboration', 'external-partner'],
]);

/**
 * No-links coded `call-target` or `collaboration` (`no-evidence` mixes
 * "nothing connects" and "information missing", so it stays out), one
 * question per kind and subject: the call of a `call-target` no-link, and
 * for `collaboration` the end with a message flow in its own file (else the
 * `from` end). The question is from code, the distinct reasons verbatim are
 * the detail (UX2a). Versioned by
 * the subject's facts, not the no-link ids (M6 §4.2, S5c-1), so a
 * re-judgement that stores new no-links with the same code keeps the item
 * (and its outside mark); the prefix keeps a no-link `call-target-unknown`
 * apart from the finding on the same call, which it joins in the read model
 * (`mergeCodedNoLinks`, as an `external-partner` joins its pool's item).
 */
export function noLinkQuestions(ix: OpenQuestionIndex): Draft[] {
  const flowEnds = new Set<string>();
  for (const m of ix.input.projectFacts.models) {
    for (const f of m.messageFlows) {
      flowEnds.add(f.from);
      flowEnds.add(f.to);
    }
  }
  const groups = new Map<
    string,
    { kind: OpenQuestionKind; subject: string; items: (typeof ix.input.noLinks)[number][] }
  >();
  for (const n of ix.input.noLinks) {
    const code = noLinkCode(n.reason);
    const kind = code === null ? undefined : GAP_NO_LINK_CODES.get(code);
    if (kind === undefined) continue;
    const subject =
      kind === 'external-partner' && !flowEnds.has(n.fromRef) && flowEnds.has(n.toRef)
        ? n.toRef
        : n.fromRef;
    const key = `${kind}\u0000${subject}`;
    const group = groups.get(key) ?? { kind, subject, items: [] };
    group.items.push(n);
    groups.set(key, group);
  }
  return [...groups.values()].map(({ kind, subject, items }): Draft => {
    const refs = sorted(items.flatMap((n) => [n.fromRef, n.toRef]));
    const name = quoteDe(ix.elementName(subject));
    return {
      kind,
      source: 'no-link',
      subject: { type: 'ref', id: subject },
      subjectLabel: name,
      version: `no-link|${ix.elementVersion(subject)}`,
      modelKeys: refs.map((r) => ix.modelOf(r)),
      text:
        kind === 'call-target-unknown'
          ? ix.subprocessAt(subject) === undefined
            ? `Welchen Prozess ruft ${name} auf?`
            : `Für welchen Prozess steht der Teilprozess ${name}?`
          : `Ist der Partner von ${name} extern, oder fehlt sein Modell?`,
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

/** Pairs listed in a question's text; the refs carry them all. */
const LISTED_PAIRS = 5;

/**
 * Whether an accepted relation of any type joins the pair's two refs, in
 * either direction: a human's link (a `manual` relation from „Paar
 * verknüpfen …“, M6 S5c-1) answers the pair, although it settles only its
 * own pair key and judge-once still assigns the typed pair. Read model only.
 */
export function linkedPair(ix: OpenQuestionIndex, p: TypedPair): boolean {
  return (ix.relationsAt.get(p.from) ?? []).some(
    (r) =>
      r.status === 'accepted' &&
      ((r.fromRef === p.from && r.toRef === p.to) || (r.fromRef === p.to && r.toRef === p.from)),
  );
}

/**
 * The pairs a current relations submission left unjudged that still have no
 * current judgement, settling decision or accepted relation between their
 * refs, with both ends in the head facts.
 */
function stillUncovered(ix: OpenQuestionIndex, pairs: readonly TypedPair[]): TypedPair[] {
  return pairs.filter((p) => {
    const key = pairKey(p);
    return (
      !ix.input.judged.has(key) &&
      !ix.settled.has(key) &&
      !linkedPair(ix, p) &&
      ix.isElement(p.from) &&
      ix.isElement(p.to)
    );
  });
}

/** The still uncovered pairs of the current relations submission of a model (the `unjudged` item's pairs). */
export function openUncoveredPairs(ix: OpenQuestionIndex, modelKey: string): TypedPair[] {
  const s = ix.input.submissions.find((x) => x.kind === 'relations' && x.subject === modelKey);
  return s?.uncovered ? stillUncovered(ix, s.uncovered.pairs) : [];
}

/**
 * The summaries of current submissions (decision 24.8: shown read-only) and
 * the assigned pairs a current relations submission left unjudged that still
 * have no current judgement or settling decision.
 */
export function submissionQuestions(ix: OpenQuestionIndex): Draft[] {
  const out: Draft[] = [];
  for (const s of ix.input.submissions) {
    const raisedBy = { sourceKind: 'agent' as const, handle: s.handle, seq: s.seq };
    const relations = s.kind === 'relations';
    if (nonEmpty(s.summary)) {
      out.push({
        kind: 'summary-note',
        source: 'summary',
        subject: relations
          ? { type: 'model', id: s.subject }
          : { type: 'value-chain', id: s.subject },
        subjectLabel: relations
          ? ix.modelName(s.subject)
          : `Wertschöpfungskette ${quoteDe(ix.input.chain?.structure.name ?? s.subject)}`,
        version: s.submissionId,
        modelKeys: relations ? [s.subject] : [],
        text: s.summary.trim(),
        refs: [],
        raisedBy,
        // Informational: read-only (decision 24.8), it asks nothing itself and ranks last;
        // it counts the open decisions of the model or the chain it sums up.
        anchors: relations ? { models: [s.subject] } : { chain: true },
      });
    }
    if (!relations || !s.uncovered) continue;
    // Still unjudged, unsettled and with both ends in the head facts.
    const open = stillUncovered(ix, s.uncovered.pairs);
    if (open.length === 0) continue;
    const listed = open
      .slice(0, LISTED_PAIRS)
      .map((p) => `${ix.elementInProcess(p.from)} → ${ix.elementInProcess(p.to)}`);
    const more = open.length > LISTED_PAIRS ? `, und ${open.length - LISTED_PAIRS} weitere` : '';
    const unlisted = s.uncovered.count - s.uncovered.pairs.length;
    const refs = sorted(open.flatMap((p) => [p.from, p.to]));
    out.push({
      kind: 'unjudged',
      source: 'unjudged',
      subject: { type: 'model', id: s.subject },
      subjectLabel: ix.modelName(s.subject),
      version: s.submissionId,
      modelKeys: refs.map((r) => ix.modelOf(r)).concat(s.subject),
      text: open.length === 1 ? 'Gehört dieses Paar zusammen?' : 'Gehören diese Paare zusammen?',
      detail:
        `Die Analyse von ${ix.modelName(s.subject)} hat ` +
        `${open.length === 1 ? 'ein zugewiesenes Paar' : `${open.length} zugewiesene Paare`} ` +
        `ohne Urteil gelassen, und noch kein Agent hat ${open.length === 1 ? 'es' : 'sie'} bewertet: ` +
        `${listed.join('; ')}${more}.` +
        (unlisted > 0 ? ` ${unlisted} weitere hat die Analyse nicht aufgeführt.` : ''),
      refs,
      raisedBy,
      // The analysed model's ends: its lanes and folder are whom to ask.
      anchors: { refs: refs.filter((r) => ix.modelOf(r) === s.subject) },
    });
  }
  return out;
}
