// What eval:descriptive's transforms (lib/descriptive.mjs) need from the
// whole landscape, computed from the original models' facts: the name of each
// call activity's callee and, for each message endpoint that talks to another
// model, its partners. Partners come from the model files alone (the rule
// tier's key-tier pairs: equal message names), never from expected.yaml, so a
// transformed model carries no ground truth.
//
// Both names are the kind case: a collapsed subprocess carries the callee's
// exact process name and a black-box pool the partner's exact pool name, both
// known here only through the call targets and message names the descriptive
// variants strip. Facts v1 reads neither, so no coverage, candidate or finding
// of this report depends on them (the claim sizes do by a few bytes: a new
// pool's id is made from its name), but the server's questions about processes
// of the same name do (M6 §3.12). own-words is the other case: no name is
// copied from what was stripped. A call keeps its label, and a pool says no
// more than the partner's department, the first folder of its model, and only
// where that is not the model's own. Which department that is, only the
// message name tells, so it is always the right one.
import type { ProcessInfo, ProjectFacts, Ref } from '@analyzr/contracts';
import { indexLandscape, runRules, type ProcessEntry } from '@analyzr/relations';

import type { MessagePartners, TransformContext } from '../lib/descriptive.mjs';

const compareStrings = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** A process as a callee or a black-box pool calls it: its name, else its pool's, else its id. */
export function calleeName(p: Pick<ProcessInfo, 'name' | 'participantName' | 'processId'>): string {
  return p.name ?? p.participantName ?? p.processId;
}

/** A partner process as a black-box pool shows it: its pool's name, else its own, else its id. */
export function poolName(p: Pick<ProcessInfo, 'name' | 'participantName' | 'processId'>): string {
  return p.participantName ?? p.name ?? p.processId;
}

/**
 * Own-words' pool where nothing but the message name tells who the partner is.
 * It claims nothing: some of these partners are in the landscape, under a
 * message name of their own, so „Externer Partner“ would be wrong of them.
 */
export const SOME_PARTNER = 'Andere Stelle';

/**
 * A partner's model as whoever draws `own` names it: „Finanzen“ for one below
 * `finanzen/`, {@link SOME_PARTNER} for one in no folder or in the folder of
 * `own` (nobody draws their own department as a pool outside).
 */
export function departmentName(partner: string, own: string): string {
  const folderOf = (key: string): string => (key.includes('/') ? key.slice(0, key.indexOf('/')) : '');
  const folder = folderOf(partner);
  return folder === '' || folder === folderOf(own) ? SOME_PARTNER : folder.charAt(0).toUpperCase() + folder.slice(1);
}

/** The context of a model that needs nothing from the others. */
export const emptyContext = (): TransformContext => ({
  callees: {},
  messages: {},
  ownWords: { callees: {}, untargeted: [], messages: {} },
});

const elementIdOf = (ref: Ref): string => ref.slice(ref.indexOf('#') + 1);
const modelKeyOf = (ref: Ref): string => ref.slice(0, ref.indexOf('#'));

/**
 * The pool of an endpoint the rule tier pairs with no other model: one
 * neutral name, so the pool carries neither the message name the descriptive
 * variant strips nor anything else from the endpoint.
 */
export const UNKNOWN_PARTNER = 'Externer Partner';

/**
 * The transform context of every model of a landscape (by model key):
 * - `callees`: every call activity; a static target that a process of the
 *   landscape has as id gives that process's name (the first by ref when the
 *   id is not unique), otherwise `null` (the activity keeps its name);
 * - `messages`: every message endpoint without a message flow inside its
 *   file; its partners are the processes the rule tier pairs it with by
 *   message name (pool names, deduplicated and sorted); without such a
 *   pair, the one pool {@link UNKNOWN_PARTNER};
 * - `ownWords`: the same endpoints with the partners' departments, else the
 *   one pool {@link SOME_PARTNER}, and every second call activity of the
 *   landscape (by ref) without a target; no callee's name.
 */
export function transformContexts(projectFacts: ProjectFacts): Map<string, TransformContext> {
  const index = indexLandscape(projectFacts);
  const rules = runRules(projectFacts);
  const processByRef = new Map(index.processes.map((p) => [p.ref, p]));
  const contexts = new Map<string, TransformContext>();
  const ctxOf = (modelKey: string): TransformContext => {
    let ctx = contexts.get(modelKey);
    if (!ctx) {
      ctx = emptyContext();
      contexts.set(modelKey, ctx);
    }
    return ctx;
  };
  for (const m of projectFacts.models) ctxOf(m.modelKey);

  for (const call of index.endpoints.call.from) {
    const target = call.name === null ? undefined : index.processesById.get(call.name)?.[0];
    ctxOf(call.modelKey).callees[call.fact.elementId] = target ? calleeName(target) : null;
  }
  const calls = index.endpoints.call.from.map((c) => c.ref).sort(compareStrings);
  const untargeted = new Set(calls.filter((_, i) => i % 2 === 1));
  for (const m of projectFacts.models) {
    ctxOf(m.modelKey).ownWords.untargeted = m.facts.filter((f) => untargeted.has(f.ref)).map((f) => f.elementId);
  }

  const partnersOf = new Map<Ref, Set<ProcessEntry>>();
  const note = (ref: Ref, processRef: Ref): void => {
    const p = processByRef.get(processRef);
    if (!p) return;
    const set = partnersOf.get(ref) ?? new Set<ProcessEntry>();
    set.add(p);
    partnersOf.set(ref, set);
  };
  const endpoints = new Map([...index.endpoints.message.from, ...index.endpoints.message.to].map((e) => [e.ref, e]));
  for (const r of rules.relations) {
    if (r.type !== 'message') continue;
    const from = endpoints.get(r.from);
    const to = endpoints.get(r.to);
    if (from && to) {
      note(from.ref, to.process);
      note(to.ref, from.process);
    }
  }
  for (const side of ['from', 'to'] as const) {
    for (const e of index.endpoints.message[side]) {
      if (index.messageFlowRefs.has(e.ref)) continue;
      const found = [...(partnersOf.get(e.ref) ?? [])];
      const entry = (nameOf: (p: ProcessEntry) => string, unknown: string): MessagePartners => {
        const names = [...new Set(found.map(nameOf))].sort(compareStrings);
        return { direction: side === 'from' ? 'out' : 'in', partners: names.length > 0 ? names : [unknown] };
      };
      const ctx = ctxOf(e.modelKey);
      ctx.messages[elementIdOf(e.ref)] = entry(poolName, UNKNOWN_PARTNER);
      ctx.ownWords.messages[elementIdOf(e.ref)] = entry((p) => departmentName(modelKeyOf(p.ref), e.modelKey), SOME_PARTNER);
    }
  }
  return contexts;
}
