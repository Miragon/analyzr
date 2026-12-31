/**
 * The open-questions read model (M6 §4.2): its input, the index over the
 * head facts it reads, and the step from a draft (one source's item) to an
 * {@link OpenQuestion}: the id, `askWho` and `unlocks`. Pure: the use case
 * loads the input in one read snapshot (`use-cases/open-questions.ts`).
 */
import { createHash } from 'node:crypto';

import { normalizeKey } from '@analyzr/bpmn-facts';
import {
  OpenQuestionKind,
  formatRef,
  isInformationalKind,
  parseRef,
  type AmendmentOp,
  type AmendmentPlanEntry,
  type Candidate,
  type CandidatesUnavailable,
  type Engine,
  type ExtractWarning,
  type Finding,
  type GapKind,
  type ModelAmendmentId,
  type ModelId,
  type OpenQuestion,
  type OpenQuestionAnswer,
  type OpenQuestionGroup,
  type OpenQuestionRaisedBy,
  type OpenQuestionSource,
  type OpenQuestionSubject,
  type ProjectFacts,
  type Ref,
  type TypedPair,
  type ValueChainFinding,
} from '@analyzr/contracts';
import { quoteDe } from '@analyzr/relations';

import { FactsIndex } from '../facts-index.ts';
import type { ReportedGap } from '../gaps.ts';
import { isAssigned, pairKey, settledPairs } from '../judgements.ts';
import { relationsByEnd } from '../partner-links.ts';
import type {
  PlacementRecord,
  RelationRecord,
  StoredAssertion,
  StoredNoLink,
  StoredOpenQuestionAnswer,
  StoredPlacementAssertion,
} from '../ports.ts';
import { SubjectAnswers, subjectVersion } from '../subject-answers.ts';
import { processHomes } from '../value-chain/findings.ts';
import { OUTSIDE } from '../value-chain/steps.ts';
import type { ChainStructure } from '../value-chain/structure.ts';
import type { UnsureWhy } from '../value-chain/unsure.ts';
import {
  isLiveMark,
  markable,
  toOpenQuestionAnswer,
  type AnswerPlace,
  type AskedQuestion,
} from './answers.ts';

// ------------------------------------------------------------------ input

/** A live model's head as the read model needs it. */
export interface ModelHead {
  /** The model's id (the amendment actions name it, M6 S5c-2). */
  modelId: ModelId;
  /** `bpmn:definitions` name or the first process name. */
  name: string | null;
  engine: Engine | null;
  /** `facts_hash` of the head revision: the source version of findings and signals. */
  factsHash: string;
  /** Seq of the head revision's ingest. */
  seq: number;
  /**
   * The head revision's stored extractor warnings (M6 S2a), when it has
   * any; absent for none and for revisions stored before S2a.
   */
  extractWarnings?: readonly ExtractWarning[];
}

/**
 * An agent's current `unsure` verdict on an open process (its input
 * unchanged since), with its kind and suggested step where it has them (M6 S7).
 */
export interface UnsureVerdict extends UnsureWhy {
  process: string;
  reason: string;
  /** The process's placement input hash the verdict was given on (the source version). */
  inputHash: string;
  handle: string;
  seq: number;
}

/** The live value chain, as far as open questions read it. */
export interface ChainInput {
  key: string;
  /** Seq of the head revision. */
  headSeq: number;
  structure: ChainStructure;
  /** The live generation of each element id, `@outside` included. */
  live: ReadonlyMap<string, number>;
  /** Every placement of the chain, obsolete ones included. */
  placements: readonly PlacementRecord[];
  histories: ReadonlyMap<string, readonly StoredPlacementAssertion[]>;
  /** The chain's findings (`valueChainFindings`). */
  findings: readonly ValueChainFinding[];
  /** Processes without an accepted placement on a live step. */
  open: readonly string[];
  /** Current unsure verdicts of open processes. */
  unsure: readonly UnsureVerdict[];
}

/**
 * The summary and uncovered pairs of a current submission: the latest done
 * task of a live model on its head facts (relations), or of the chain
 * (placement), under the procedure claims name now.
 */
export interface SubmissionNote {
  kind: 'relations' | 'placement';
  /** The analysed model's key (relations) or the value chain's key (placement). */
  subject: string;
  submissionId: string;
  handle: string;
  seq: number;
  summary: string | null;
  /** `uncovered` of a relations result: the count and the first pairs listed. */
  uncovered: { count: number; pairs: readonly TypedPair[] } | null;
}

/** A live amendment as the read model reads it (M6 S5c-2). */
export interface AmendmentInfo {
  id: ModelAmendmentId;
  elementId: string;
  viaElementId: string | null;
  op: AmendmentOp;
  before: string | null;
  after: string;
}

/**
 * A live model's amendments (M6 S5c-2): the uploaded revision its head is
 * computed from (the head itself when it is the uploaded revision), the
 * head's plan and the live amendments in seq order.
 */
export interface ModelAmendments {
  uploadedRevisionId: string;
  plan: readonly AmendmentPlanEntry[];
  live: readonly AmendmentInfo[];
}

/** Everything the read model reads, from one snapshot. */
export interface OpenQuestionInput {
  /** Head facts of every live model (`headProjectFacts`). */
  projectFacts: ProjectFacts;
  /** Every live model's head, by model key. */
  models: ReadonlyMap<string, ModelHead>;
  /** The rule tier's findings as clients see them (`visibleFindings`). */
  findings: readonly Finding[];
  /** Every relation that is not obsolete. */
  relations: readonly RelationRecord[];
  /** Their histories, by relation id. */
  histories: ReadonlyMap<string, readonly StoredAssertion[]>;
  /** Pair keys (`pairKey`) with a current agent judgement, a link or a no-link. */
  judged: ReadonlySet<string>;
  /** Live, current no-links. */
  noLinks: readonly StoredNoLink[];
  /** Every model's candidates (`generateCandidates` without a focus model). */
  candidates: readonly Candidate[];
  /**
   * Why the head's candidate pass is missing (owner decision 36; `candidates`
   * is then empty): no `isolated-process` item is raised, since every process
   * would look isolated (the owner's „Zurückhalten“ of blind review 14).
   */
  candidatesUnavailable?: CandidatesUnavailable;
  /** The live value chain with a head, if any. */
  chain: ChainInput | null;
  submissions: readonly SubmissionNote[];
  /** What agents reported missing in the models as they are, one per subject (M6 S7, `reportedGaps`). */
  gaps?: readonly ReportedGap[];
  /**
   * Every recorded answer of the project, oldest first, with withdrawals (M6
   * S5a, S5c-1); an item is `answered` while a live outside mark names its id.
   */
  answers: readonly StoredOpenQuestionAnswer[];
  /**
   * The live models with live amendments, by model key (M6 S5c-2): their
   * conflicts are questions, and an `amend` replaces a live amendment.
   * Absent: no model has any.
   */
  amendments?: ReadonlyMap<string, ModelAmendments>;
}

// ------------------------------------------------------------------ index

const byCodePoint = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const sorted = (values: Iterable<string>): string[] => [...new Set(values)].sort(byCodePoint);

/**
 * What a draft is anchored to: its `askWho` and `unlocks` come from these.
 * Informational drafts (summary notes, descriptive models) anchor to their
 * model or the chain, which only count (the list ranks them last anyway).
 */
export interface Anchors {
  refs?: readonly string[];
  processes?: readonly string[];
  /** Steps the question is about: their owners are hints, their open placements count. */
  steps?: readonly string[];
  /** The step a placement is on: its owners are hints, nothing more. */
  placedOn?: readonly string[];
  /** Models the item is about as a whole: the open decisions at every element and process count. */
  models?: readonly string[];
  /** The value chain as a whole: its open processes and every live step's open placements count. */
  chain?: boolean;
}

/** One source's item before the id, `askWho` and `unlocks` are computed. */
export interface Draft {
  kind: OpenQuestionKind;
  source: OpenQuestionSource;
  subject: OpenQuestionSubject;
  subjectLabel: string;
  /** The source version: the id changes with it. */
  version: string;
  /** The id itself, where the card stands for a question that is not raised any more (`keptMarks`). */
  id?: string;
  modelKeys: readonly string[];
  /** The question, short (UX2a). */
  text: string;
  /** Why it is asked (UX2a): from code, or an agent's verbatim reason; absent for none. */
  detail?: string | null;
  context?: string | null;
  label?: string | null;
  refs: readonly string[];
  raisedBy: OpenQuestionRaisedBy;
  anchors: Anchors;
  /**
   * A value chain finding while a placement waits for review on the chain
   * (`process-without-step`: of the process; `step-without-process`: on the
   * step or below it): the item's group is `proposal` (UX2a).
   */
  proposed?: boolean;
  /** Source `gap`: what the agent reported missing (S7). */
  gap?: GapKind;
  /**
   * The questions merged into this one (coded no-links and gaps by
   * `mergeCodedNoLinks`, the process's own question by
   * `oneQuestionPerProcess`): their notes and withdrawn marks show among its
   * answers, and an answer sent to one of them is recorded on it.
   */
  merged?: readonly AskedQuestion[];
  /**
   * Notes that answer this very question, recorded on the item it had joined
   * then: it shows them when it stands on its own again.
   */
  given?: readonly OpenQuestionAnswer[];
  /**
   * The process's own questions an unsure item stands in for while the
   * verdict is current (`oneQuestionPerProcess`), the documentation's first.
   * They show and take answers as {@link merged} ones, but return when the
   * verdict lapses, so a note sent to one is recorded under it, and a note on
   * the unsure item under the first.
   */
  standsFor?: readonly AskedQuestion[];
}

/** A process something else is named like. */
export interface NamedProcess {
  ref: string;
  /** Its name as people read it ({@link OpenQuestionIndex.processName}). */
  name: string;
  /** Whose name it is: the process's own, its pool's, or that of its model alone in its file. */
  by: 'process' | 'pool' | 'model';
}

/** Most processes of one name {@link OpenQuestionIndex.processesNamed} tells of. */
export const SAME_NAME_LIMIT = 3;

/** Lookups over the input, built once per read: the head facts', and what stands at them. */
export class OpenQuestionIndex extends FactsIndex {
  readonly input: OpenQuestionInput;
  /** The processes by each of their normalized names, on first use. */
  private named: ReadonlyMap<string, NamedProcess[]> | undefined;
  /** Open decisions (pair keys) at each ref. */
  private readonly openPairs = new Map<string, Set<string>>();
  readonly openProcesses: ReadonlySet<string>;
  /** The current unsure verdict on each process that has one, by process ref. */
  readonly unsure: ReadonlyMap<string, UnsureVerdict>;
  /** The keys of the pairs decisions settle ({@link settledPairs}). */
  readonly settled: ReadonlySet<string>;
  /** Every relation that is not obsolete, at each of its two refs. */
  readonly relationsAt: ReadonlyMap<string, readonly RelationRecord[]>;
  /** The reported gap at each subject, one at most (`reportedGaps`). */
  readonly gapAt: ReadonlyMap<string, ReportedGap>;
  /** Live step generations each process is accepted on. */
  private readonly homes: ReadonlyMap<string, readonly string[]>;
  private readonly orgUnitNames = new Map<string, string>();
  /** The recorded answers by item id, oldest first. */
  private readonly answersById = new Map<string, OpenQuestionAnswer[]>();
  /** The answers agents judge on (M6 S7). */
  readonly heard: SubjectAnswers;

  constructor(input: OpenQuestionInput) {
    super(input.projectFacts);
    this.input = input;
    for (const a of input.answers) {
      const list = this.answersById.get(a.questionId) ?? [];
      list.push(toOpenQuestionAnswer(a));
      this.answersById.set(a.questionId, list);
    }
    this.heard = new SubjectAnswers(this, input.answers, input.relations);
    this.relationsAt = relationsByEnd(input.relations);
    this.gapAt = new Map((input.gaps ?? []).map((gap) => [gap.subject, gap]));
    this.settled = settledPairs(input.relations);
    const open = (ref: string, key: string) => {
      const keys = this.openPairs.get(ref) ?? new Set<string>();
      keys.add(key);
      this.openPairs.set(ref, keys);
    };
    for (const c of input.candidates) {
      const key = pairKey(c);
      if (!isAssigned(c) || input.judged.has(key) || this.settled.has(key)) continue;
      open(c.from, key);
      open(c.to, key);
    }
    for (const r of input.relations) {
      if (r.status !== 'proposed' && r.status !== 'held') continue;
      // An end in a deleted model: no decision reaches it until the model is back.
      if (r.endpointState === 'missing') continue;
      const key = pairKey(relationPair(r));
      open(r.fromRef, key);
      open(r.toRef, key);
    }

    const chain = input.chain;
    this.openProcesses = new Set(chain?.open ?? []);
    this.unsure = new Map((chain?.unsure ?? []).map((u) => [u.process, u]));
    this.homes = chain ? processHomes(chain.placements, chain.live).accepted : new Map();
    for (const unit of chain?.structure.orgUnits ?? []) {
      this.orgUnitNames.set(unit.elementId, unit.name);
    }
  }

  /** The answers recorded for an item id, oldest first. */
  answersOf(id: string): readonly OpenQuestionAnswer[] {
    return this.answersById.get(id) ?? [];
  }

  /**
   * The live amendment of an op at an element of a model (M6 S5c-2): keyed by
   * the element, or opened from it (`viaElementId`, a message endpoint).
   */
  liveAmendmentAt(ref: string, op: AmendmentOp): AmendmentInfo | undefined {
    const { modelKey, elementId } = parseRef(ref);
    return this.input.amendments
      ?.get(modelKey)
      ?.live.find(
        (a) => a.op === op && (a.elementId === elementId || a.viaElementId === elementId),
      );
  }

  /** Whether a process has no documentation (nor one of white space only). */
  isUndocumented(processRef: string): boolean {
    return (this.processes.get(processRef)?.fact?.attrs.documentation ?? '').trim() === '';
  }

  /** Display name of a process: its name, else its pool's, else its id. */
  processName(processRef: string): string {
    const entry = this.processes.get(processRef);
    if (!entry) return parseRef(processRef).elementId;
    return entry.info.name ?? entry.info.participantName ?? entry.info.processId;
  }

  /** The name an element has in the facts: a process's name, else the first non-empty label. */
  private factName(ref: string): string | undefined {
    if (this.processes.has(ref)) return this.processName(ref);
    return this.factsAt(ref).find((f) => f.label !== '')?.label ?? this.subprocessAt(ref)?.label;
  }

  /** Display name of an element: its name in the facts, else that of the box it is ({@link emptyBoxAt}), else its id. */
  elementName(ref: string): string {
    return this.factName(ref) ?? this.emptyBoxAt(ref)?.name ?? parseRef(ref).elementId;
  }

  /**
   * The name of an element for a question's `text`, which an answer keeps and
   * a claim shows with it: its name in the facts, else its id, never that of
   * a box they lack.
   */
  nameInText(ref: string): string {
    return this.factName(ref) ?? parseRef(ref).elementId;
  }

  /** A black box by its kind and name: „Pool „Kunde““, or „Pool“ alone where its name is not known. */
  boxName(ref: string): string {
    const box = this.emptyBoxAt(ref);
    if (box === undefined) return 'Pool';
    return `${box.kind === 'pool' ? 'Pool' : 'Teilprozess'} ${quoteDe(box.name)}`;
  }

  /**
   * The processes named exactly like `name`, but for case, punctuation and
   * umlauts (`normalizeKey`), without those of `besides`: by their own name,
   * their pool's or, where it is the only one of its file, the model's. By
   * ref; none where there are more than {@link SAME_NAME_LIMIT}, since a name
   * many share says nothing.
   */
  processesNamed(name: string, besides: Iterable<string>): NamedProcess[] {
    const skip = new Set(besides);
    const all = this.byName().get(normalizeKey(name)) ?? [];
    // Told apart before anything is filtered: thousands may share a name.
    if (all.length > SAME_NAME_LIMIT + skip.size) return [];
    const found = all.filter((p) => !skip.has(p.ref));
    return found.length > SAME_NAME_LIMIT ? [] : found;
  }

  /** Whether an accepted relation leads from a process to one of these, from and to whichever elements. */
  linkedTo(process: string, targets: ReadonlySet<string>): boolean {
    return [...(this.processes.get(process)?.refs ?? [])].some((ref) =>
      (this.relationsAt.get(ref) ?? []).some(
        (r) =>
          r.fromRef === ref &&
          r.status === 'accepted' &&
          r.endpointState !== 'missing' &&
          targets.has(this.processOf(r.toRef) ?? r.toRef),
      ),
    );
  }

  private byName(): ReadonlyMap<string, NamedProcess[]> {
    if (this.named !== undefined) return this.named;
    const perModel = new Map<string, number>();
    for (const p of this.processes.values()) {
      perModel.set(p.modelKey, (perModel.get(p.modelKey) ?? 0) + 1);
    }
    const named = new Map<string, NamedProcess[]>();
    for (const p of [...this.processes.values()].sort((a, b) => byCodePoint(a.ref, b.ref))) {
      const model = this.input.models.get(p.modelKey)?.name;
      const names: Record<NamedProcess['by'], string | null | undefined> = {
        process: p.info.name,
        pool: p.info.participantName,
        model: perModel.get(p.modelKey) === 1 ? model : null,
      };
      const seen = new Set<string>();
      for (const by of ['process', 'pool', 'model'] as const) {
        const key = normalizeKey(names[by] ?? '');
        if (key === '' || seen.has(key)) continue;
        seen.add(key);
        const list = named.get(key) ?? [];
        list.push({ ref: p.ref, name: this.processName(p.ref), by });
        named.set(key, list);
      }
    }
    this.named = named;
    return named;
  }

  /** The process an empty subprocess lies in; none for a pool and what is no known box. */
  private boxProcess(ref: string): string | undefined {
    const process = this.emptyBoxAt(ref)?.processId;
    return process ? formatRef(parseRef(ref).modelKey, process) : undefined;
  }

  /** The title of the process an empty subprocess lies in; `null` for a pool and what is no known box. */
  boxPlace(ref: string): string | null {
    const process = this.boxProcess(ref);
    return process === undefined ? null : this.poolTitle(process);
  }

  /** `„Element“ in „Prozess“`, or just the element when it is a process or has none. */
  elementInProcess(ref: string): string {
    const process = this.processOf(ref);
    return process === undefined || process === ref
      ? quoteDe(this.elementName(ref))
      : `${quoteDe(this.elementName(ref))} in ${quoteDe(this.processName(process))}`;
  }

  /**
   * The title of a process as its diagram shows it (UX2a): its pool's name,
   * else its own name, else its id; „Nordwind Handel – Einkauf“ rather than
   * „Bestellanforderung“.
   */
  poolTitle(processRef: string): string {
    const entry = this.processes.get(processRef);
    if (!entry) return parseRef(processRef).elementId;
    return entry.info.participantName ?? entry.info.name ?? entry.info.processId;
  }

  /** The name of a model (`bpmn:definitions` or its first process), else its key. */
  modelTitle(modelKey: string): string {
    const name = this.input.models.get(modelKey)?.name ?? null;
    return name === null || name === '' ? modelKey : name;
  }

  /**
   * What an item is about, in names (UX2a, the export's „Betrifft“): an
   * element in its pool or process („„Bestellung freigeben lassen“ in
   * „Nordwind Handel – Einkauf““), a process with its pool when that is named
   * otherwise, a relation's two ends each in theirs, a step on the value
   * chain; the subject label for the rest (a pool without a process, a
   * model, a placement, the chain).
   */
  concerns(q: Pick<OpenQuestion, 'subject' | 'subjectLabel'>): string {
    const at = (ref: string): string => {
      const process = this.processOf(ref);
      if (process === undefined) return quoteDe(this.elementName(ref));
      const title = this.poolTitle(process);
      const name = this.elementName(ref);
      if (this.subprocessAt(ref) !== undefined) return `${this.boxName(ref)} in ${quoteDe(title)}`;
      return name === title ? quoteDe(name) : `${quoteDe(name)} in ${quoteDe(title)}`;
    };
    // The label of a black box says what it is, and with whom it talks where two have its name.
    const { id } = q.subject;
    if (this.isBlackBox(id) && q.subjectLabel.startsWith(this.boxName(id))) return q.subjectLabel;
    switch (q.subject.type) {
      case 'ref':
        return this.isElement(q.subject.id) ? at(q.subject.id) : q.subjectLabel;
      case 'process':
        return this.processes.has(q.subject.id) ? at(q.subject.id) : q.subjectLabel;
      case 'relation': {
        const r = this.input.relations.find((x) => x.id === q.subject.id);
        return r ? `${at(r.fromRef)} → ${at(r.toRef)}` : q.subjectLabel;
      }
      case 'step':
        return `${q.subjectLabel} auf der Wertschöpfungskette`;
      default:
        return q.subjectLabel;
    }
  }

  /** Display name of a model: `„Name“ (key)`, or the key. */
  modelName(modelKey: string): string {
    const name = this.input.models.get(modelKey)?.name ?? null;
    return name === null || name === '' ? modelKey : `${quoteDe(name)} (${modelKey})`;
  }

  /** The name of a chain step, `außerhalb der Kette` for `@outside`. */
  stepName(elementId: string): string {
    if (elementId === OUTSIDE) return 'außerhalb der Kette';
    return quoteDe(this.input.chain?.structure.byId.get(elementId)?.name ?? elementId);
  }

  /** Head `facts_hash` of these models, sorted by key: the source version of rule items. */
  factsVersion(modelKeys: Iterable<string>): string {
    return sorted(modelKeys)
      .map((k) => `${k}=${this.input.models.get(k)?.factsHash ?? '-'}`)
      .join(',');
  }

  /** The seq of the newest head revision among these models (0 without one). */
  headSeq(modelKeys: Iterable<string>): number {
    let seq = 0;
    for (const k of modelKeys) seq = Math.max(seq, this.input.models.get(k)?.seq ?? 0);
    return seq;
  }

  /** The processes a draft's anchors stand for (its processes and the processes of its refs). */
  private anchorProcesses(anchors: Anchors): Set<string> {
    const out = new Set<string>(anchors.processes ?? []);
    for (const ref of anchors.refs ?? []) {
      const process = this.processOf(ref) ?? this.boxProcess(ref);
      if (process !== undefined) out.add(process);
    }
    return out;
  }

  /** The org units owning a step's top-level step (decision 18). */
  private stepOwners(elementId: string): string[] {
    const step = this.input.chain?.structure.byId.get(elementId);
    const top = step
      ? this.input.chain?.structure.byId.get(step.pathIds[0] ?? step.elementId)
      : undefined;
    return (top?.ownerIds ?? []).map((id) => this.orgUnitNames.get(id) ?? id);
  }

  /**
   * The lanes containing an element: its own, else those of the nearest
   * enclosing subprocess in a named lane (a lane lists a subprocess, not the
   * elements inside it).
   */
  private lanesAt(ref: string): ReadonlySet<string> {
    const seen = new Set<string>();
    for (let at: string | undefined = ref; at !== undefined && !seen.has(at);) {
      seen.add(at);
      const lanes = this.lanesOfRef.get(at);
      if (lanes !== undefined && lanes.size > 0) return lanes;
      at = this.parentOf.get(at);
    }
    return new Set();
  }

  /** The contact hints of a draft (M6 §4.2 `askWho`). */
  askWho(draft: Draft): OpenQuestion['askWho'] {
    const { anchors } = draft;
    const lanes = new Set<string>();
    for (const ref of anchors.refs ?? []) {
      for (const lane of this.lanesAt(ref)) lanes.add(lane);
    }
    for (const process of anchors.processes ?? []) {
      for (const lane of this.lanesOfProcess.get(process) ?? []) lanes.add(lane);
    }
    const owners = new Set<string>();
    for (const process of this.anchorProcesses(anchors)) {
      for (const elementId of this.homes.get(process) ?? []) {
        for (const owner of this.stepOwners(elementId)) owners.add(owner);
      }
    }
    for (const elementId of [...(anchors.steps ?? []), ...(anchors.placedOn ?? [])]) {
      for (const owner of this.stepOwners(elementId)) owners.add(owner);
    }
    const home =
      anchors.refs?.[0] !== undefined
        ? this.modelOf(anchors.refs[0])
        : anchors.processes?.[0] !== undefined
          ? this.modelOf(anchors.processes[0])
          : draft.modelKeys[0];
    const slash = home?.indexOf('/') ?? -1;
    return {
      lanes: sorted(lanes),
      stepOwners: sorted(owners),
      folder: home !== undefined && slash > 0 ? home.slice(0, slash) : null,
    };
  }

  /** Open decisions touching a draft's anchors, 0 when none (M6 §4.2 `unlocks`). */
  unlocks(anchors: Anchors): number {
    const refs = new Set<string>(anchors.refs ?? []);
    const processes = new Set<string>(anchors.processes ?? []);
    for (const model of anchors.models ?? []) {
      for (const ref of this.refsOfModel.get(model) ?? []) {
        if (this.processes.has(ref)) processes.add(ref);
        else refs.add(ref);
      }
    }
    for (const process of processes) {
      for (const ref of this.processes.get(process)?.refs ?? [process]) refs.add(ref);
    }
    const pairs = new Set<string>();
    for (const ref of refs) for (const key of this.openPairs.get(ref) ?? []) pairs.add(key);
    let count = pairs.size;
    if (anchors.chain === true) for (const process of this.openProcesses) processes.add(process);
    for (const process of processes) if (this.openProcesses.has(process)) count++;
    const chain = this.input.chain;
    if (chain) {
      const steps = new Set(anchors.steps ?? []);
      for (const p of chain.placements) {
        if (anchors.chain !== true && !steps.has(p.elementId)) continue;
        if (chain.live.get(p.elementId) !== p.generation || p.endpointState === 'missing') continue;
        if (p.status === 'proposed' || p.status === 'held') count++;
      }
    }
    return count;
  }
}

/** The typed pair of a relation (`manual` relations keep their own type). */
function relationPair(r: Pick<RelationRecord, 'type' | 'fromRef' | 'toRef'>) {
  return { type: r.type, from: r.fromRef, to: r.toRef };
}

// ------------------------------------------------------------------ groups

/** What a kind's group may depend on: the item's source and whether the chain has a proposal for it. */
export interface GroupFacts {
  source: OpenQuestionSource;
  /** {@link Draft.proposed}. */
  proposed: boolean;
}

/** A kind's group, or how to tell it from the item. */
export type GroupRule = OpenQuestionGroup | ((item: GroupFacts) => OpenQuestionGroup);

/** `proposal` while the chain has a proposal for the item, else `ask`. */
const byProposal = ({ proposed }: GroupFacts): OpenQuestionGroup => (proposed ? 'proposal' : 'ask');

/**
 * The group of each kind (UX2a, UX-SIMPLIFICATION §2.4): where the item is
 * worked. A `Record` over every kind, so a new kind does not compile without
 * a group (and the unit test fails on an unmapped one). The agents' questions
 * on their proposals and what they found missing (`missing-info`, S7) form the
 * group `agent`, so they fill neither the badge nor the customer's sheet;
 * summaries and descriptive models inform (`info`); the value chain's `process-without-step` and
 * `step-without-process` are decided on the chain while it has a proposal for
 * them (`proposal`), and asked otherwise; everything else needs a human or
 * the customer to say what the landscape lacks (`ask`), whatever its source.
 */
export const OPEN_QUESTION_GROUP_RULES: Readonly<Record<OpenQuestionKind, GroupRule>> = {
  'call-target-unknown': 'ask',
  'call-target-dynamic': 'ask',
  'duplicate-process-id': 'ask',
  'message-partner-missing': 'ask',
  held: 'ask',
  'agent-question': 'agent',
  'placement-unsure': 'ask',
  'process-without-step': byProposal,
  'step-without-process': byProposal,
  'unresolved-link': 'ask',
  'external-partner': 'ask',
  'missing-info': 'agent',
  'summary-note': 'info',
  unjudged: 'ask',
  'black-box-partner': 'ask',
  'same-name-process': 'ask',
  'unlabelled-boundary': 'ask',
  'message-without-name': 'ask',
  'undocumented-process': 'ask',
  'isolated-process': 'ask',
  'descriptive-model': 'info',
  'amendment-conflict': 'ask',
  'extractor-loss': 'ask',
};

/** The group of an item of this kind ({@link OPEN_QUESTION_GROUP_RULES}). */
export function groupOf(kind: OpenQuestionKind, facts: GroupFacts): OpenQuestionGroup {
  const rule = OPEN_QUESTION_GROUP_RULES[kind];
  return typeof rule === 'function' ? rule(facts) : rule;
}

// -------------------------------------------------------------- ids, order

/** `q-` + the first 16 hex characters of `sha256(kind|subject|source version)` (M6 §4.2). */
export function openQuestionId(
  kind: OpenQuestionKind,
  subject: OpenQuestionSubject,
  version: string,
): string {
  const digest = createHash('sha256')
    .update(`${kind}|${subject.type}:${subject.id}|${version}`)
    .digest('hex');
  return `q-${digest.slice(0, 16)}`;
}

/** The draft's id, to look up what was recorded under it. */
export const draftId = (d: Draft): string => d.id ?? openQuestionId(d.kind, d.subject, d.version);

/**
 * Whether answers to an item about an element or process never reach an
 * agent, which a client cannot tell: without a version nothing says that
 * they still hold.
 */
const reachesNoAgent = (
  index: OpenQuestionIndex,
  item: Pick<OpenQuestion, 'kind' | 'subject'>,
): boolean =>
  (item.subject.type === 'ref' || item.subject.type === 'process') &&
  subjectVersion(index, item) === null;

/**
 * A draft as an open question: `answered` while a live outside mark names
 * its id (M6 S5c-1), with its answers (and the notes and withdrawn marks of
 * the items merged into it or it stands in for, oldest first) and its actions (`actionsOf`, the
 * read model passes `actionsFor` of `actions.ts`).
 */
export function finish(
  index: OpenQuestionIndex,
  draft: Draft,
  actionsOf: (item: OpenQuestion, index: OpenQuestionIndex) => OpenQuestion['actions'] = () => [],
): OpenQuestion {
  const id = draftId(draft);
  const merged = [...(draft.merged ?? []), ...(draft.standsFor ?? [])].flatMap((q) =>
    index.answersOf(q.id).filter((a) => !isLiveMark(a)),
  );
  const answers = [
    ...new Map(
      [...index.answersOf(id), ...merged, ...(draft.given ?? [])].map((a) => [a.id, a]),
    ).values(),
  ].sort((a, b) => a.seq - b.seq);
  const item: OpenQuestion = {
    id,
    kind: draft.kind,
    source: draft.source,
    group: groupOf(draft.kind, { source: draft.source, proposed: draft.proposed === true }),
    subject: draft.subject,
    ...(reachesNoAgent(index, draft) ? { agentsNever: true as const } : {}),
    subjectLabel: draft.subjectLabel,
    modelKeys: sorted(draft.modelKeys),
    text: draft.text,
    detail: draft.detail ?? null,
    context: draft.context ?? null,
    label: draft.label ?? null,
    askWho: index.askWho(draft),
    unlocks: index.unlocks(draft.anchors),
    refs: sorted(draft.refs) as Ref[],
    raisedBy: draft.raisedBy,
    state: answers.some(isLiveMark) ? 'answered' : 'open',
    answers,
    actions: [],
  };
  item.actions = actionsOf(item, index);
  return item;
}

/**
 * Where an answer goes for every id that reaches the item: its own and those
 * of {@link Draft.merged} and {@link Draft.standsFor}. A note for a merged
 * question keeps that question, under the id the item's own note would have,
 * so it stays on the item when the agent's part goes; on a relation or
 * placement it becomes the note there and answers the item's question. A note
 * on an unsure item keeps the item's own question under the id of the one it
 * stands in for: agents read it as a word on the placement, which it answers,
 * and not as one on the whole process.
 *
 * @param givenTo the notes that answer a question, on whichever item they were recorded
 */
export function answerPlaces(
  draft: Draft,
  question: OpenQuestion,
  givenTo: (asked: AskedQuestion) => readonly OpenQuestionAnswer[],
): AnswerPlace[] {
  const { merged = [], standsFor = [] } = draft;
  const { kind, text, subject } = question;
  const own: AskedQuestion = { id: standsFor[0]?.id ?? question.id, kind, text, subject };
  const notes = question.answers.filter((a) => a.role === 'note');
  return [
    { sentTo: question.id, question, noteUnder: own, given: notes },
    ...merged.map((asked): AnswerPlace => {
      const at = { sentTo: asked.id, question };
      return markable(question.subject)
        ? { ...at, noteUnder: { ...asked, id: own.id }, given: givenTo(asked) }
        : {
            ...at,
            noteUnder: own,
            given: notes.filter((a) => a.questionId === asked.id || a.questionId === own.id),
          };
    }),
    ...standsFor.map((asked) => ({
      sentTo: asked.id,
      question,
      noteUnder: asked,
      given: notes.filter((a) => a.questionId === asked.id),
    })),
  ];
}

const KIND_RANK = new Map(OpenQuestionKind.options.map((k, i) => [k, i]));

/**
 * The group an item ranks in: questions (0), then the value chain's
 * findings (1: `process-without-step`, `step-without-process`,
 * `unresolved-link`, which shrink as placements are accepted; owner answer
 * 2026-10-16), then informational items (2: `summary-note`,
 * `descriptive-model`).
 */
export function rankGroup(q: Pick<OpenQuestion, 'kind' | 'source'>): number {
  if (isInformationalKind(q.kind)) return 2;
  return q.source === 'value-chain-finding' ? 1 : 0;
}

/**
 * The sort position of an item: its group ({@link rankGroup}), `unlocks`
 * (descending), subject id, kind, id.
 */
export type OpenQuestionPosition = readonly [number, number, string, number, string];

/** The cursor shape of a position (`decodeCursor`). */
export const POSITION_SHAPE = ['int', 'int', 'string', 'int', 'string'] as const;

export function positionOf(q: OpenQuestion): OpenQuestionPosition {
  return [rankGroup(q), q.unlocks, q.subject.id, KIND_RANK.get(q.kind) ?? 0, q.id];
}

/**
 * Orders positions: questions, then the value chain's findings, then
 * informational items; each group by `unlocks` descending, then subject id,
 * kind and id ascending.
 */
export function comparePositions(a: OpenQuestionPosition, b: OpenQuestionPosition): number {
  return (
    a[0] - b[0] || b[1] - a[1] || byCodePoint(a[2], b[2]) || a[3] - b[3] || byCodePoint(a[4], b[4])
  );
}
