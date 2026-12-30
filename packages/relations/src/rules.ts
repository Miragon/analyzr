// The rule tier (CONCEPT §2 "Unambiguous call", relation types table):
// deterministic relations and findings over a project's head facts.
import { normalizeKey } from '@analyzr/bpmn-facts';
import type { DerivedRelation, Fact, Finding, ProjectFacts, Ref } from '@analyzr/contracts';

import {
  canLink,
  fileStem,
  indexLandscape,
  type Endpoint,
  type LandscapeIndex,
  type ProcessEntry,
} from './endpoints.ts';
import {
  PAIR_BOUNDS,
  capNames,
  counted,
  fanOutReason,
  type CapReason,
  type PairBounds,
} from './fan-out.ts';
import { compareStrings, compareTriples, round4 } from './order.ts';
import { quoteDe } from './text.ts';

/** Output of {@link runRules}. */
export interface RuleResult {
  /** Accepted unambiguous calls (tier `rule`) and proposals, sorted by `(type, from, to)`. */
  relations: DerivedRelation[];
  /** Findings, sorted by `(kind, refs)`. */
  findings: Finding[];
}

/** Confidence of a call proposal whose `calledElement` matches only a model's file stem. */
export const FILE_STEM_CONFIDENCE = 0.8;
/** Confidence of a call proposal whose `calledElement` matches only a process name. */
export const PROCESS_NAME_CONFIDENCE = 0.6;

/** Call attributes that never change the target but travel with the relation (CONCEPT §2). */
const CALL_ATTRS = ['binding', 'version', 'versionTag', 'tenantId'] as const;

function callAttrs(fact: Fact): Record<string, unknown> {
  const attrs: Record<string, unknown> = {};
  for (const key of CALL_ATTRS) {
    const value = fact.attrs[key];
    if (value !== undefined) attrs[key] = value;
  }
  return attrs;
}

function compact(value: string): string {
  return normalizeKey(value).replaceAll(' ', '');
}

/**
 * The matching form of a message or signal name: `normalizeKey` (case,
 * umlaut/ß transliteration, diacritics, punctuation) without word
 * separators, so `ZahlungEingegangen`, `Zahlung_Eingegangen` and
 * `zahlung-eingegangen` are one name.
 */
export function nameKey(name: string): string {
  return compact(name);
}

// ---------------------------------------------------------------- name groups

/**
 * The pairs one name would give the rule tier, counted before any pair is
 * made (owner decision 35): `capNames` decides by `KEY_PAIRS_PER_NAME` and
 * `KEY_PAIRS_TOTAL` whether the group gives its pairs
 * ({@link NameGroup.emit}) or one `name-fan-out` finding
 * ({@link NameGroup.finding}). Counting is linear in the group's ends and
 * the message flows; making the pairs is linear in the pairs made.
 */
interface NameGroup {
  /**
   * The name, unique in the landscape: its kind (`message`, `signal`,
   * `call-id` for a duplicated process id, `call-target` for a match by
   * file stem or process name), `:`, its matching form. `capNames` breaks
   * ties of equal counts by it.
   */
  readonly key: string;
  /** The pairs the name would give. */
  readonly pairs: number;
  /** Makes the name's pairs (within the bounds). */
  emit(relations: DerivedRelation[]): void;
  /** The finding that replaces the pairs (above the bounds), saying why. */
  finding(reason: CapReason, bounds: PairBounds): Finding;
}

/** Counts of the values, by key. */
function countBy<T>(items: readonly T[], key: (item: T) => string): Map<string, number> {
  const out = new Map<string, number>();
  for (const item of items) out.set(key(item), (out.get(key(item)) ?? 0) + 1);
  return out;
}

/** Items grouped by key, in input order. */
function groupBy<T>(items: Iterable<T>, key: (item: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const list = out.get(k);
    if (list === undefined) out.set(k, [item]);
    else list.push(item);
  }
  return out;
}

const sortedRefs = (refs: Iterable<Ref>): Ref[] => [...new Set(refs)].sort(compareStrings);

/** Process entries that may identify a call target other than by its id. */
interface IndirectTarget {
  readonly process: ProcessEntry;
  readonly match: 'file-stem' | 'process-name';
}

/**
 * Processes a `calledElement` names only indirectly, by its compact form
 * ({@link compact}): by the last segment of their model key (bpm-iq file
 * stems) or else by their name; each list in process ref order, processes
 * without a process fact left out. Built once per landscape, so a call's
 * lookup no longer normalizes every process again.
 */
function indirectTargets(index: LandscapeIndex): Map<string, IndirectTarget[]> {
  const out = new Map<string, IndirectTarget[]>();
  const add = (key: string, target: IndirectTarget) => {
    const list = out.get(key);
    if (list === undefined) out.set(key, [target]);
    else list.push(target);
  };
  const stems = new Map<string, string>();
  for (const process of index.processes) {
    if (process.endpoint === null) continue;
    let stem = stems.get(process.modelKey);
    if (stem === undefined) {
      stem = compact(fileStem(process.modelKey));
      stems.set(process.modelKey, stem);
    }
    if (stem !== '') add(stem, { process, match: 'file-stem' });
    const name = process.name === null ? '' : compact(process.name);
    if (name !== '' && name !== stem) add(name, { process, match: 'process-name' });
  }
  return out;
}

/**
 * The tier the rule tier gives the pair of a call and a process, judged on
 * this pair alone and so whatever the bounds of owner decision 35 (the
 * agents' tier, `createPairAssessor`, must not change when a name crosses
 * them): `rule` for the only process with the constant `calledElement` as
 * id, `key` for one of two or more, or, when no process has it as id, for
 * a process whose file stem matches it (by {@link compact}), `lexical` for
 * one whose name matches it, `null` for every other pair, a dynamic or
 * empty target, the caller's own process and a subprocess, which names no
 * target. The same matches as {@link callRules}.
 */
export function callPairTier(
  index: LandscapeIndex,
  call: Endpoint,
  process: ProcessEntry,
): 'rule' | 'key' | 'lexical' | null {
  const target = call.fact.keyRaw;
  if (call.inferred || call.fact.attrs.dynamic === true || target.trim() === '') return null;
  if (process.ref === call.process || process.endpoint === null) return null;
  const matches = index.processesById.get(target) ?? [];
  if (matches.length === 1) return matches[0]?.ref === process.ref ? 'rule' : null;
  if (matches.length > 1) return matches.some((p) => p.ref === process.ref) ? 'key' : null;
  const key = compact(target);
  if (key === '') return null;
  if (compact(fileStem(process.modelKey)) === key) return 'key';
  return process.name !== null && compact(process.name) === key ? 'lexical' : null;
}

/**
 * Calls whose target several processes may be, grouped by name: a constant
 * `calledElement` that two or more processes have as id (one group per id,
 * proposals at 1/n), or that no process has as id but processes match by
 * file stem or name (one group per compact target). A call never targets
 * its own process.
 */
function callGroup(
  key: string,
  calls: readonly Endpoint[],
  processes: readonly ProcessEntry[],
  proposal: (call: Endpoint, process: ProcessEntry) => DerivedRelation,
  detail: (callers: number, targets: number, pairs: number) => string,
): NameGroup {
  const callsIn = countBy(calls, (c) => c.process);
  const own = new Set(processes.map((p) => p.ref));
  let pairs = 0;
  for (const call of calls) pairs += processes.length - (own.has(call.process) ? 1 : 0);
  return {
    key,
    pairs,
    emit(relations) {
      for (const call of calls) {
        for (const process of processes) {
          if (process.ref !== call.process) relations.push(proposal(call, process));
        }
      }
    },
    finding(reason, bounds) {
      const callers = calls.filter((c) => processes.length - (own.has(c.process) ? 1 : 0) > 0);
      const targets = processes.filter((p) => calls.length - (callsIn.get(p.ref) ?? 0) > 0);
      return {
        kind: 'name-fan-out',
        refs: sortedRefs([...callers, ...targets].map((e) => e.ref)),
        detail: `${detail(callers.length, targets.length, pairs)} ${fanOutReason(reason, bounds)}`,
      };
    },
  };
}

function callRules(
  index: LandscapeIndex,
  relations: DerivedRelation[],
  findings: Finding[],
  groups: NameGroup[],
): void {
  const indirect = indirectTargets(index);
  const byDuplicateId = new Map<string, Endpoint[]>();
  const byIndirectKey = new Map<string, Endpoint[]>();
  for (const call of index.endpoints.call.from) {
    const fact = call.fact;
    const target = fact.keyRaw;
    if (fact.attrs.dynamic === true) {
      findings.push({
        kind: 'dynamic-call',
        refs: [call.ref],
        detail: `calledElement ${quoteDe(target)} ist ein Ausdruck; das Ziel steht erst zur Laufzeit fest.`,
      });
      continue;
    }
    if (target.trim() === '') {
      findings.push({
        kind: 'unresolved-call',
        refs: [call.ref],
        detail: 'Die Aufrufaktivität hat kein calledElement.',
      });
      continue;
    }
    const matches = index.processesById.get(target) ?? [];
    if (matches.length === 0) {
      findings.push({
        kind: 'unresolved-call',
        refs: [call.ref],
        detail: `calledElement ${quoteDe(target)} passt zu keiner Prozess-ID im Projekt.`,
      });
      const key = compact(target);
      if (key !== '' && indirect.has(key)) {
        const list = byIndirectKey.get(key);
        if (list === undefined) byIndirectKey.set(key, [call]);
        else list.push(call);
      }
      continue;
    }
    if (matches.length === 1) {
      // Exactly one process has the id; unless it is the caller itself (recursion), accept.
      const [only] = matches;
      if (only !== undefined && only.ref !== call.process && only.endpoint !== null) {
        relations.push({
          type: 'call',
          from: call.ref,
          to: only.ref,
          status: 'accepted',
          tier: 'rule',
          confidence: 1,
          attrs: callAttrs(fact),
        });
      }
      continue;
    }
    // Two or more processes share the id: a proposal to every one of them
    // (the duplicate-process-id finding is emitted per id below).
    const list = byDuplicateId.get(target);
    if (list === undefined) byDuplicateId.set(target, [call]);
    else list.push(call);
  }

  for (const [target, calls] of byDuplicateId) {
    const matches = index.processesById.get(target) ?? [];
    const confidence = round4(1 / matches.length);
    groups.push(
      callGroup(
        `call-id:${target}`,
        calls,
        matches.filter((p) => p.endpoint !== null),
        (call, process) => ({
          type: 'call',
          from: call.ref,
          to: process.ref,
          status: 'proposed',
          tier: 'key',
          confidence,
          attrs: { ...callAttrs(call.fact), calledElement: target, match: 'duplicate-process-id' },
        }),
        (callers, targets, pairs) =>
          `Aufrufziel ${quoteDe(target)}: ${counted(callers, 'Aufrufaktivität ruft', 'Aufrufaktivitäten rufen')} es auf, ` +
          `${counted(targets, 'Prozess hat', 'Prozesse haben')} diese ID; das sind ${counted(pairs, 'mögliches Paar', 'mögliche Paare')}.`,
      ),
    );
  }
  for (const [key, calls] of byIndirectKey) {
    const targets = indirect.get(key) ?? [];
    const matchOf = new Map(targets.map((t) => [t.process.ref, t.match]));
    const shown = calls[0]?.fact.keyRaw ?? key;
    groups.push(
      callGroup(
        `call-target:${key}`,
        calls,
        targets.map((t) => t.process),
        (call, process) => {
          const match = matchOf.get(process.ref) ?? 'process-name';
          return {
            type: 'call',
            from: call.ref,
            to: process.ref,
            status: 'proposed',
            tier: match === 'file-stem' ? 'key' : 'lexical',
            confidence: match === 'file-stem' ? FILE_STEM_CONFIDENCE : PROCESS_NAME_CONFIDENCE,
            attrs: { ...callAttrs(call.fact), calledElement: call.fact.keyRaw, match },
          };
        },
        (callers, targets, pairs) =>
          `Aufrufziel ${quoteDe(shown)} passt zu keiner Prozess-ID, nach Dateinamen oder Prozessnamen aber zu ` +
          `${counted(targets, 'Prozess', 'Prozessen')}; mit ${counted(callers, 'Aufrufaktivität', 'Aufrufaktivitäten')} ` +
          `sind das ${counted(pairs, 'mögliches Paar', 'mögliche Paare')}.`,
      ),
    );
  }

  for (const [processId, entries] of index.processesById) {
    const models = new Set(entries.map((e) => e.modelKey));
    if (models.size < 2) continue;
    findings.push({
      kind: 'duplicate-process-id',
      refs: entries.map((e) => e.ref).sort(compareStrings),
      detail: `Die Prozess-ID ${quoteDe(processId)} ist in ${models.size} Modellen definiert; Aufrufe darauf sind mehrdeutig.`,
    });
  }
}

/**
 * Message flows inside each file, by source ref: the targets they reach
 * (what `canLink` refuses as a pair).
 */
function flowTargets(index: LandscapeIndex): Map<Ref, Set<Ref>> {
  const out = new Map<Ref, Set<Ref>>();
  for (const model of index.models) {
    for (const flow of model.messageFlows) {
      const set = out.get(flow.from);
      if (set === undefined) out.set(flow.from, new Set([flow.to]));
      else set.add(flow.to);
    }
  }
  return out;
}

/**
 * Throws and catches of one type grouped by {@link nameKey} of their names;
 * names from expressions or label fallbacks (`name` null) and empty keys
 * never match. Each list in ref order.
 */
function nameGroups(
  index: LandscapeIndex,
  type: 'message' | 'signal',
): Map<string, { throws: Endpoint[]; catches: Endpoint[] }> {
  const out = new Map<string, { throws: Endpoint[]; catches: Endpoint[] }>();
  const add = (e: Endpoint, side: 'throws' | 'catches') => {
    if (e.name === null) return;
    const key = nameKey(e.name);
    if (key === '') return;
    let group = out.get(key);
    if (group === undefined) {
      group = { throws: [], catches: [] };
      out.set(key, group);
    }
    group[side].push(e);
  };
  for (const t of index.endpoints[type].from) add(t, 'throws');
  for (const c of index.endpoints[type].to) add(c, 'catches');
  return out;
}

/**
 * Key-tier pairs of one type: a throw and a catch whose message or signal
 * names are equal by {@link nameKey}, in different processes, not already
 * joined by a message flow inside their file. Names from expressions or
 * label fallbacks never match. Every pair, whatever the bound (owner
 * decision 35): {@link runRules} counts before it pairs; this is for
 * callers that want the pairs themselves, on landscapes they trust.
 */
export function keyPairs(
  index: LandscapeIndex,
  type: 'message' | 'signal',
): Array<{ from: Endpoint; to: Endpoint }> {
  const pairs: Array<{ from: Endpoint; to: Endpoint }> = [];
  for (const { throws, catches } of nameGroups(index, type).values()) {
    for (const t of throws) {
      for (const c of catches) if (canLink(index, t, c)) pairs.push({ from: t, to: c });
    }
  }
  return pairs;
}

/**
 * The message or signal of a finding, in German, as the subject of its
 * sentence: `Nachricht „X“`, `Signal mit dem Namensausdruck „E“`, `Eine
 * Nachricht ohne Nachrichtennamen`. Names stay verbatim ({@link quoteDe}).
 */
function describeKey(e: Endpoint, type: 'message' | 'signal'): string {
  const noun = type === 'message' ? 'Nachricht' : 'Signal';
  if (e.name !== null) return `${noun} ${quoteDe(e.name)}`;
  if (e.fact.attrs.dynamic === true)
    return `${noun} mit dem Namensausdruck ${quoteDe(e.fact.keyRaw)}`;
  return type === 'message'
    ? 'Eine Nachricht ohne Nachrichtennamen'
    : 'Ein Signal ohne Signalnamen';
}

/**
 * One message or signal name as a {@link NameGroup}. The count is exact
 * without pairing: every throw with every catch, less the pairs inside one
 * process and those a message flow in the file already joins; the throws
 * and catches with at least one partner are the ends the pairs would have,
 * so `linked` (no `dangling-throw` or `unmatched-catch`) is the same whether
 * the name gives its pairs or its finding.
 */
function eventGroup(
  index: LandscapeIndex,
  type: 'message' | 'signal',
  name: string,
  throws: readonly Endpoint[],
  catches: readonly Endpoint[],
  flows: ReadonlyMap<Ref, ReadonlySet<Ref>>,
  linked: { from: Set<Ref>; to: Set<Ref> },
): NameGroup {
  const catchesIn = countBy(catches, (c) => c.process);
  const throwsIn = countBy(throws, (t) => t.process);
  const catchByRef = new Map(catches.map((c) => [c.ref, c]));
  const flowsIn = new Map<Ref, number>();
  const senders: Endpoint[] = [];
  let pairs = 0;
  for (const t of throws) {
    let partners = catches.length - (catchesIn.get(t.process) ?? 0);
    for (const to of flows.get(t.ref) ?? []) {
      const c = catchByRef.get(to);
      if (c === undefined || c.process === t.process) continue;
      partners--;
      flowsIn.set(c.ref, (flowsIn.get(c.ref) ?? 0) + 1);
    }
    pairs += partners;
    if (partners > 0) senders.push(t);
  }
  const receivers = catches.filter(
    (c) => throws.length - (throwsIn.get(c.process) ?? 0) - (flowsIn.get(c.ref) ?? 0) > 0,
  );
  for (const t of senders) linked.from.add(t.ref);
  for (const c of receivers) linked.to.add(c.ref);
  const nameAttr = type === 'message' ? 'messageName' : 'signalName';
  return {
    key: `${type}:${name}`,
    pairs,
    emit(relations) {
      const byProcess = groupBy(catches, (c) => c.process);
      for (const t of senders) {
        for (const [process, list] of byProcess) {
          if (process === t.process) continue;
          for (const c of list) {
            if (!canLink(index, t, c)) continue;
            relations.push({
              type,
              from: t.ref,
              to: c.ref,
              status: 'proposed',
              tier: 'key',
              confidence: 1,
              attrs: {
                [nameAttr]: t.name,
                ...(c.name === t.name ? {} : { [`${nameAttr}To`]: c.name }),
              },
            });
          }
        }
      }
    },
    finding(reason, bounds) {
      const first = senders[0] ?? throws[0];
      const subject = first === undefined ? '' : describeKey(first, type);
      return {
        kind: 'name-fan-out',
        refs: sortedRefs([...senders, ...receivers].map((e) => e.ref)),
        detail:
          `${subject} wird von ${counted(senders.length, 'Element', 'Elementen')} geworfen und ` +
          `von ${counted(receivers.length, 'Element', 'Elementen')} in anderen Prozessen gefangen; ` +
          `das sind ${counted(pairs, 'mögliches Paar', 'mögliche Paare')}. ${fanOutReason(reason, bounds)}`,
      };
    },
  };
}

function eventRules(index: LandscapeIndex, findings: Finding[], groups: NameGroup[]): void {
  const flows = flowTargets(index);
  for (const type of ['message', 'signal'] as const) {
    const linked = { from: new Set<Ref>(), to: new Set<Ref>() };
    for (const [name, { throws, catches }] of nameGroups(index, type)) {
      if (throws.length === 0 || catches.length === 0) continue;
      const group = eventGroup(index, type, name, throws, catches, flows, linked);
      if (group.pairs > 0) groups.push(group);
    }
    // A throw or catch nothing can reach by name and that no message flow in
    // its file connects. Expressions may resolve to anything at runtime and
    // are left alone. An end of a name above the bound has partners by name
    // (the `name-fan-out` finding names it), so it is not reported here.
    for (const t of index.endpoints[type].from) {
      if (linked.from.has(t.ref) || index.messageFlowRefs.has(t.ref)) continue;
      if (t.fact.attrs.dynamic === true) continue;
      findings.push({
        kind: 'dangling-throw',
        refs: [t.ref],
        detail: `${describeKey(t, type)} wird geworfen, aber von keinem anderen Prozess gefangen und erreicht per Nachrichtenfluss keinen Teilnehmer.`,
      });
    }
    for (const c of index.endpoints[type].to) {
      if (linked.to.has(c.ref) || index.messageFlowRefs.has(c.ref)) continue;
      if (c.fact.attrs.dynamic === true) continue;
      findings.push({
        kind: 'unmatched-catch',
        refs: [c.ref],
        detail: `${describeKey(c, type)} wird gefangen, aber von keinem anderen Prozess geworfen und kommt per Nachrichtenfluss von keinem Teilnehmer.`,
      });
    }
  }
}

function compareFindings(a: Finding, b: Finding): number {
  return compareStrings(a.kind, b.kind) || compareStrings(a.refs.join(' '), b.refs.join(' '));
}

/**
 * The rule tier over a project's head facts (CONCEPT §2):
 * - `call`: a constant `calledElement` that exactly one process in the
 *   project has as id, and that process is not the caller → `accepted`,
 *   tier `rule`, confidence 1.0; binding/version/tenant attributes go to
 *   `attrs`. Two or more processes with the id → a `key`-tier proposal to
 *   each (confidence 1/n) plus `duplicate-process-id`; no match →
 *   `unresolved-call`, plus proposals to processes whose model key ends in
 *   that name (file stem, tier `key`) or whose name it is (tier `lexical`);
 *   an expression → `dynamic-call`. A call to its own process (recursion)
 *   gives nothing.
 * - `message` / `signal`: identical names ({@link nameKey}: `normalizeKey`
 *   without word separators) of real message/signal refs between endpoints
 *   in different processes →
 *   `proposed`, tier `key`, confidence 1.0, unless a message flow inside the
 *   file connects them. Never accepted: names get reused.
 * - `dangling-throw` / `unmatched-catch`: a message or signal endpoint
 *   without such a counterpart and without a message flow. Rules see names
 *   only, so an endpoint that a semantic link (other words, other language)
 *   would connect is still reported here.
 * - `name-fan-out` (owner decision 35, „Grenze je Name, dann Befund“): the
 *   proposals by a shared name (message and signal names, call targets by
 *   duplicated id, file stem or process name) are counted per name before
 *   any is made; a name with more than `KEY_PAIRS_PER_NAME` gives none
 *   and one finding instead, naming it with its senders and receivers
 *   (callers and processes); its ends count as reached by name, so none of
 *   them is `dangling-throw` or `unmatched-catch`. When the names within
 *   that bound would together give more than `KEY_PAIRS_TOTAL`, the names
 *   with the most pairs give none, one at a time (ties by kind, then name
 *   key) until the rest fit ({@link capNames}, „Größte Namen zuerst“,
 *   2026-12-08), and their findings say so. An accepted unique call is one
 *   per call and never counted.
 *
 * Never matches on labels; endpoints follow {@link endpointRole}. Output is
 * sorted and independent of the order of the input. Time and memory are
 * linear in the facts and the pairs made, at most `KEY_PAIRS_TOTAL`
 * proposals by name plus one accepted call per call activity.
 *
 * @param bounds the bounds of owner decision 35; tests pass smaller ones
 *   (or `Infinity` for every pair), the server and the eval the defaults
 */
export function runRules(projectFacts: ProjectFacts, bounds: PairBounds = PAIR_BOUNDS): RuleResult {
  return rulesFromIndex(indexLandscape(projectFacts), bounds);
}

/** {@link runRules} over an existing index. */
export function rulesFromIndex(
  index: LandscapeIndex,
  bounds: PairBounds = PAIR_BOUNDS,
): RuleResult {
  const relations: DerivedRelation[] = [];
  const findings: Finding[] = [];
  const groups: NameGroup[] = [];
  callRules(index, relations, findings, groups);
  eventRules(index, findings, groups);
  const capped = capNames(groups, bounds);
  for (const group of groups) {
    const reason = capped.get(group.key);
    if (reason === undefined) group.emit(relations);
    else findings.push(group.finding(reason, bounds));
  }
  relations.sort(compareTriples);
  findings.sort(compareFindings);
  return { relations, findings };
}
