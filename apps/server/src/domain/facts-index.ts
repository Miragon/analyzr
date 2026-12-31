/**
 * The head facts of a project, looked up by ref: the part of the open-questions
 * index (`open-questions/model.ts`) that needs no relations, answers or chain,
 * on its own because the basis of a judgement reads it, too
 * (`subject-answers.ts`), and the open questions import that. Pure.
 */
import {
  parseRef,
  type EmptyBox,
  type Fact,
  type MessageFlowInfo,
  type ProcessInfo,
  type ProjectFacts,
} from '@analyzr/contracts';

const byCodePoint = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const sorted = (values: Iterable<string>): string[] => [...new Set(values)].sort(byCodePoint);

/** A message flow end outside every process (a black box) seen from inside its file. */
export interface BoxFlow {
  /** The flow's other end. */
  inside: string;
  /** The flow goes from the inside end to the box. */
  outgoing: boolean;
  /** The flow's name, else its message's name. */
  name: string | null;
  /** The relation anchor of the inside end ({@link FactsIndex.anchorOf}), if any. */
  anchor: string | undefined;
}

export interface ProcessEntry {
  ref: string;
  modelKey: string;
  info: ProcessInfo;
  /** The process fact (documentation, participant), if extracted. */
  fact: Fact | undefined;
  /** The process ref and the ref of every fact of the process. */
  refs: Set<string>;
}

/**
 * A none start or none end event directly in a process (a trigger endpoint, if labelled) that
 * has no label: what an `unlabelled-boundary` question asks about.
 */
export const isUnnamedBoundary = (f: Fact): boolean =>
  (f.kind === 'evt_start' || f.kind === 'evt_end') &&
  f.eventDef === 'none' &&
  f.scope === 'process' &&
  f.label === '';

/** Lookups over the head facts, built once per read. */
export class FactsIndex {
  readonly projectFacts: ProjectFacts;
  readonly factsByRef = new Map<string, Fact[]>();
  readonly processes = new Map<string, ProcessEntry>();
  /**
   * The process (ref) of each flow node the facts know: every fact's ref,
   * and the ids facts v1 only name (lane members, enclosing subprocesses,
   * boundary hosts, data store readers and writers), so that a message flow
   * to a collapsed subprocess or an intermediate none event is placed in its
   * process.
   */
  readonly processOfRef = new Map<string, string>();
  /** The enclosing (event) subprocess of an element, by ref. */
  protected readonly parentOf = new Map<string, string>();
  /** Every fact ref and process ref of a model, by model key. */
  protected readonly refsOfModel = new Map<string, Set<string>>();
  protected readonly lanesOfRef = new Map<string, Set<string>>();
  protected readonly lanesOfProcess = new Map<string, Set<string>>();
  /** The process (ref) of each pool a process fact names (`attrs.participantId`), by the pool's ref. */
  readonly poolProcess = new Map<string, string>();
  /** The pools without a process and subprocesses without content whose names are known, by ref. */
  private readonly emptyBoxes = new Map<string, EmptyBox>();
  /** The fact of each subprocess without content ({@link subprocessAt}), by ref. */
  private readonly subprocesses = new Map<string, Fact>();
  /** The message flows at each of their ends, in the order of their file. */
  private readonly flowsByEnd = new Map<string, MessageFlowInfo[]>();

  constructor(projectFacts: ProjectFacts) {
    this.projectFacts = projectFacts;
    for (const model of projectFacts.models) {
      const modelRefs = new Set<string>();
      this.refsOfModel.set(model.modelKey, modelRefs);
      for (const info of model.processes) {
        modelRefs.add(info.ref);
        this.processes.set(info.ref, {
          ref: info.ref,
          modelKey: model.modelKey,
          info,
          fact: undefined,
          refs: new Set([info.ref]),
        });
      }
      for (const flow of model.messageFlows) {
        for (const end of new Set([flow.from, flow.to])) {
          const flows = this.flowsByEnd.get(end);
          if (flows) flows.push(flow);
          else this.flowsByEnd.set(end, [flow]);
        }
      }
      for (const box of model.emptyBoxes ?? []) this.emptyBoxes.set(box.ref, box);
      const at = (id: string) => `${model.modelKey}#${id}`;
      // Flow nodes facts v1 only name: placed after the facts, which win.
      const named: [string, string][] = [];
      for (const f of model.facts) {
        if (f.kind === 'subprocess') {
          this.subprocesses.set(f.ref, f);
          const process = f.processId === null ? undefined : at(f.processId);
          const entry = process === undefined ? undefined : this.processes.get(process);
          if (entry !== undefined) entry.refs.add(f.ref);
          modelRefs.add(f.ref);
          continue;
        }
        this.factsByRef.set(f.ref, [...(this.factsByRef.get(f.ref) ?? []), f]);
        if (f.kind === 'process') {
          const entry = this.processes.get(f.ref);
          if (entry) entry.fact = f;
          if (f.attrs.participantId !== undefined) {
            this.poolProcess.set(at(f.attrs.participantId), f.ref);
          }
          continue;
        }
        if (f.processId === null) continue;
        const process = at(f.processId);
        const entry = this.processes.get(process);
        if (!entry) continue;
        const subprocess = f.attrs.subprocessId;
        if (subprocess !== undefined) named.push([at(subprocess), process]);
        if (f.kind === 'lane') {
          const lanes = this.lanesOfProcess.get(process) ?? new Set<string>();
          if (f.label !== '') lanes.add(f.label);
          this.lanesOfProcess.set(process, lanes);
          for (const id of f.attrs.flowNodeRefs ?? []) {
            const ref = at(id);
            const of = this.lanesOfRef.get(ref) ?? new Set<string>();
            if (f.label !== '') of.add(f.label);
            this.lanesOfRef.set(ref, of);
            named.push([ref, process]);
            // A lane of a subprocess lists that subprocess's elements.
            if (subprocess !== undefined && ref !== at(subprocess)) {
              this.parentOf.set(ref, at(subprocess));
            }
          }
          continue;
        }
        modelRefs.add(f.ref);
        entry.refs.add(f.ref);
        this.processOfRef.set(f.ref, process);
        if (subprocess !== undefined && f.ref !== at(subprocess)) {
          this.parentOf.set(f.ref, at(subprocess));
        }
        if (f.attrs.attachedTo !== undefined) named.push([at(f.attrs.attachedTo), process]);
        for (const id of [...(f.attrs.readBy ?? []), ...(f.attrs.writtenBy ?? [])]) {
          named.push([at(id), process]);
        }
      }
      for (const [ref, process] of named) {
        if (!this.processOfRef.has(ref)) this.processOfRef.set(ref, process);
      }
    }
  }

  /** The process (ref) a ref lies in: its own for a process ref; `undefined` when unknown. */
  processOf(ref: string): string | undefined {
    return (
      this.processOfRef.get(ref) ??
      (this.processes.has(ref) ? ref : undefined) ??
      this.processOfSubprocess(ref)
    );
  }

  private processOfSubprocess(ref: string): string | undefined {
    const { modelKey, processId } = this.subprocesses.get(ref) ?? {};
    const process = `${modelKey}#${processId}`;
    return this.processes.has(process) ? process : undefined;
  }

  /**
   * The fact of a subprocess without content. It is kept apart from the facts
   * at a ref ({@link factsAt}): a message flow's end at one is asked about as
   * a black box since before there was such a fact, and what a question asks
   * about, its id and its version stay as they are (M6 §3.12). A relation may
   * end at it like at any element ({@link isElement}).
   */
  subprocessAt(ref: string): Fact | undefined {
    return this.subprocesses.get(ref);
  }

  /** Whether a ref is in the head facts, so that a relation can end at it. */
  isElement(ref: string): boolean {
    return this.factsAt(ref).length > 0 || this.subprocesses.has(ref);
  }

  /**
   * The ref that can carry a relation for a message flow end (M6 §4.8 a
   * "Anchors of a pool's flows"): the end itself when it has a head fact,
   * else its process (a flow node the facts name, through
   * {@link processOfRef}; a pool, through the process fact naming it as its
   * participant); `undefined` for an end without either (a flow between
   * two boxes).
   */
  anchorOf(end: string): string | undefined {
    if (this.factsAt(end).length > 0) return end;
    return this.processOfRef.get(end) ?? this.poolProcess.get(end);
  }

  /**
   * Whether a message flow end is a black box (a pool without a process), as
   * far as facts v1 tell: neither an element with a fact, nor a flow node the
   * facts name ({@link processOfRef}), nor a participant some process fact
   * names ({@link poolProcess}).
   */
  isBlackBox(end: string): boolean {
    return (
      this.factsAt(end).length === 0 && !this.processOfRef.has(end) && !this.poolProcess.has(end)
    );
  }

  /**
   * What the file calls a black box ({@link isBlackBox}): the pool, or the
   * subprocess without content, with its name; `undefined` where it has none
   * or its revision was not read for it. For a card's label and detail only:
   * what a question asks about, its text, id and version stay as they are
   * without it.
   */
  emptyBoxAt(ref: string): EmptyBox | undefined {
    return this.emptyBoxes.get(ref);
  }

  /** The message flows of a ref's file with an end at it. */
  messageFlowsAt(ref: string): readonly MessageFlowInfo[] {
    return this.flowsByEnd.get(ref) ?? [];
  }

  /** The message flows of a black box's file that end at it, as seen from their other end. */
  boxFlows(box: string): BoxFlow[] {
    const out: BoxFlow[] = [];
    for (const flow of this.messageFlowsAt(box)) {
      for (const [end, other, outgoing] of [
        [flow.to, flow.from, true],
        [flow.from, flow.to, false],
      ] as const) {
        if (end !== box) continue;
        const anchor = other === box ? undefined : this.anchorOf(other);
        out.push({ inside: other, outgoing, name: flow.name ?? flow.messageName, anchor });
      }
    }
    return out;
  }

  /**
   * The source version of an item by what it asks about (M6 §4.2, S5c-1):
   * each ref with the kinds and fingerprints of its head facts (`-` without
   * one), sorted, then the extras (what the question reads beyond the
   * facts). A change elsewhere in the model keeps it; a change at these refs
   * changes it.
   */
  factVersion(refs: Iterable<string>, extras: readonly string[] = []): string {
    const facts = sorted(refs).map((ref) => {
      const fps = this.factsAt(ref)
        .map((f) => `${f.kind}:${f.fingerprint}`)
        .sort(byCodePoint);
      return `${ref}=${fps.length === 0 ? '-' : fps.join('+')}`;
    });
    return [facts.join(','), ...extras].join('|');
  }

  /**
   * {@link factVersion} of the one element a gap or no-link names, which may
   * be an empty subprocess ({@link subprocessAt}): with its name, so a
   * question about another name is another question.
   */
  elementVersion(ref: string): string {
    const subprocess = this.factsAt(ref).length > 0 ? undefined : this.subprocessAt(ref);
    return subprocess === undefined
      ? this.factVersion([ref])
      : `${ref}=${subprocess.kind}:${subprocess.fingerprint}`;
  }

  /**
   * {@link factVersion} of a black box, which has no fact of its own (S5c-1):
   * the facts at its message flows' other ends, the box and its flows' ends
   * and names, in any order.
   */
  boxVersion(box: string, flows: readonly MessageFlowInfo[]): string {
    const inside = flows.map((f) => (f.to === box ? f.from : f.to)).filter((r) => r !== box);
    const keys = flows.map((f) => `${f.from}>${f.to}:${f.name ?? ''}:${f.messageName ?? ''}`);
    return this.factVersion(inside, [`box=${box}`, ...keys.sort(byCodePoint)]);
  }

  /** The model key of a ref. */
  modelOf(ref: string): string {
    return parseRef(ref).modelKey;
  }

  /** The facts at a ref (several kinds may share one element), but for {@link subprocessAt}. */
  factsAt(ref: string): readonly Fact[] {
    return this.factsByRef.get(ref) ?? [];
  }
}
