import { MAX_KEY_LENGTH, normalizeKey, sanitizeLine } from '@analyzr/bpmn-facts';
import {
  capFindingRefs,
  capFindingRefsForModel,
  parseRef,
  type EventDef,
  type Fact,
  type FactKind,
  type ClaimBoundUnavailable,
  type Finding,
  type FindingList,
  type FindingQuery,
  type Landscape,
  type ModelId,
  type ModelStage,
  type NoLinkList,
  type NoLinkQuery,
  type PageQuery,
  type ProcessInfo,
  type ProjectId,
  type Ref,
  type Relation,
  type RelationId,
  type RelationPage,
  type RelationQuery,
} from '@analyzr/contracts';
import { nameKey, poolTalks } from '@analyzr/relations';

import type { Actor } from '../actor.ts';
import { claimPairs } from '../claim-pairs.ts';
import { decodeCursor, toPage } from '../cursor.ts';
import { DomainError } from '../errors.ts';
import { visibleFindings } from '../findings.ts';
import { policy } from '../policy.ts';
import type { HeadFact, RelationRecord, Tx } from '../ports.ts';
import { relationViews } from '../relation-state.ts';
import { toNoLink } from '../views.ts';
import { ALL, type UseCaseDeps } from './deps.ts';
import { headPass, withPasses, type PassLookup } from './head-passes.ts';

/** What `whichProcessesUse` looks up (CONCEPT §4: "which processes throw message X"). */
export const USAGE_KINDS = ['message', 'signal', 'call', 'data_store'] as const;
export type UsageKind = (typeof USAGE_KINDS)[number];

const USAGE_FACT_KINDS: Readonly<Record<UsageKind, readonly FactKind[]>> = {
  message: ['msg_throw', 'msg_catch'],
  signal: ['sig_throw', 'sig_catch'],
  call: ['call', 'process'],
  data_store: ['data_store'],
};

const ROLE_OF: Partial<Record<FactKind, string>> = {
  msg_throw: 'throws',
  msg_catch: 'catches',
  sig_throw: 'throws',
  sig_catch: 'catches',
  call: 'calls',
  process: 'defines',
  data_store: 'uses',
};

/** Event kinds `findUnlinkedEvents` looks at by default. */
export const EVENT_KINDS = [
  'msg_throw',
  'msg_catch',
  'sig_throw',
  'sig_catch',
  'evt_end',
  'evt_start',
] as const satisfies readonly FactKind[];
export type EventKind = (typeof EVENT_KINDS)[number];

export interface Usage {
  role: string;
  ref: Ref;
  modelKey: string;
  processId: string | null;
  processName: string | null;
  elementId: string;
  factKind: FactKind;
  label: string;
  keyRaw: string;
}

export interface UnlinkedEvent {
  ref: Ref;
  modelKey: string;
  processId: string | null;
  processName: string | null;
  kind: FactKind;
  eventDef: EventDef | null;
  label: string;
  keyRaw: string;
  /** For a task: the pools without a process it sends to, and those it receives from. */
  sendsTo?: string[];
  receivesFrom?: string[];
}

export interface ProcessSummary {
  modelId: ModelId;
  modelKey: string;
  modelName: string | null;
  stage: ModelStage;
  openItems: number;
  processes: ProcessInfo[];
}

export interface ProcessDetail extends ProcessSummary {
  process: ProcessInfo;
  facts: Fact[];
  relations: Relation[];
}

function usage(f: HeadFact): Usage {
  return {
    role: ROLE_OF[f.kind] ?? f.kind,
    ref: f.ref,
    modelKey: f.modelKey,
    processId: f.processId,
    processName: f.processName,
    elementId: f.elementId,
    factKind: f.kind,
    label: f.label,
    keyRaw: f.keyRaw,
  };
}

/**
 * Can this fact be a relation endpoint (CONCEPT §2)? Start and end events in
 * embedded subprocesses and end events in event subprocesses never are;
 * trigger endpoints (`evt_start`, `evt_end`) are labelled none events at
 * process level.
 */
function isEndpoint(f: Fact): boolean {
  const type = f.attrs.elementType;
  if (f.scope === 'subprocess' && (type === 'bpmn:StartEvent' || type === 'bpmn:EndEvent')) {
    return false;
  }
  if (f.scope === 'event_subprocess' && type === 'bpmn:EndEvent') return false;
  if (f.kind === 'evt_start' || f.kind === 'evt_end') {
    return f.scope === 'process' && f.eventDef === 'none' && f.label.trim() !== '';
  }
  return true;
}

/** Deterministic, never `localeCompare`. */
const compareStrings = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The findings as clients see them: the rule tier's stored ones
 * (`visibleFindings`, in their order) and, from the head's candidate pass
 * and the relations, the finding `claim-bound` of every model whose claim
 * leaves pairs out (owner decision 36, „Kappen, Rest als Befund“; by model
 * key; with a pass too complex a claim's relations alone). While the server
 * is too busy for the pass there is none, and `claimBoundUnavailable` says
 * so (blind review 14). A claim input lists the same of its model.
 */
async function listedFindings(
  tx: Tx,
  deps: UseCaseDeps,
  passes: PassLookup,
  projectId: ProjectId,
  relations: readonly RelationRecord[],
): Promise<{ findings: Finding[]; claimBoundUnavailable?: ClaimBoundUnavailable }> {
  const pass = await headPass(tx, deps, passes, projectId);
  const projectFacts = await tx.facts.headProjectFacts(projectId);
  const stored = visibleFindings(await tx.findings.list(projectId), relations);
  const models = projectFacts.models.map((m) => m.modelKey).sort(compareStrings);
  if (!pass.ok && pass.reason === 'server-busy') {
    return { findings: stored, claimBoundUnavailable: 'server-busy' };
  }
  return { findings: [...stored, ...claimPairs(projectFacts, pass, relations).findings(models)] };
}

export function landscapeUseCases(deps: UseCaseDeps) {
  return {
    /**
     * The project head: models with stage and processes, live relations,
     * findings ({@link listedFindings}, `claim-bound` included), each with at
     * most `MAX_FINDING_REFS` refs (`capFindingRefs`).
     */
    async getLandscape(actor: Actor, projectRef: string): Promise<Landscape> {
      const read = (fn: (tx: Tx) => Promise<Landscape>) => deps.store.read(fn);
      return withPasses(deps, read, async (tx, passes) => {
        const { project } = await policy.require(tx, actor, 'read', projectRef);
        const models = await tx.models.list(project.id, { limit: ALL });
        const relations = await tx.relations.list(project.id, {}, { limit: ALL });
        const { findings, claimBoundUnavailable } = await listedFindings(
          tx,
          deps,
          passes,
          project.id,
          relations,
        );
        return {
          projectId: project.id,
          seq: project.lastSeq,
          models: models.map((m) => ({
            id: m.id,
            key: m.key,
            name: m.name,
            stage: m.stage,
            processes: m.processes,
          })),
          relations: await relationViews(tx, project.id, relations, deps.expectedProcedure()),
          findings: findings.map((f) => capFindingRefs(f)),
          ...(claimBoundUnavailable === undefined ? {} : { claimBoundUnavailable }),
        };
      });
    },

    /** Relations ordered by `(type, from, to)`; obsolete ones only when asked for by status. */
    async listRelations(
      actor: Actor,
      projectRef: string,
      query: RelationQuery,
    ): Promise<RelationPage> {
      const after = query.cursor
        ? decodeCursor(query.cursor, ['string', 'string', 'string'])
        : undefined;
      return deps.store.read(async (tx) => {
        const { project } = await policy.require(tx, actor, 'read', projectRef);
        const rows = await tx.relations.list(
          project.id,
          { type: query.type, status: query.status, tier: query.tier, modelKey: query.modelKey },
          { after, limit: query.limit + 1 },
        );
        const page = toPage(rows, query.limit, (r) => [r.type, r.fromRef, r.toRef]);
        return {
          items: await relationViews(tx, project.id, page.items, deps.expectedProcedure()),
          nextCursor: page.nextCursor,
        };
      });
    },

    async getRelation(actor: Actor, projectRef: string, id: RelationId): Promise<Relation> {
      return deps.store.read(async (tx) => {
        const { project } = await policy.require(tx, actor, 'read', projectRef);
        const relation = await tx.relations.findInProject(project.id, id);
        if (!relation) throw new DomainError('not-found', 'relation not found');
        const [view] = await relationViews(tx, project.id, [relation], deps.expectedProcedure());
        if (!view) throw new Error('relation view missing');
        return view;
      });
    },

    /**
     * Agents' live, current no-links (CONCEPT §3 "judge each pair once"),
     * also on pairs without a relation, oldest first; `modelKey` keeps those
     * with an endpoint in that model. Current: both models unchanged since the
     * judgement, the procedure claims name now (`Relation.noLinks` also keeps
     * those of an earlier procedure, until their pair is judged again).
     */
    async listNoLinks(actor: Actor, projectRef: string, query: NoLinkQuery): Promise<NoLinkList> {
      return deps.store.read(async (tx) => {
        const { project } = await policy.require(tx, actor, 'read', projectRef);
        const live = await tx.noLinks.listLive(
          project.id,
          query.modelKey === undefined ? {} : { touchingModelKey: query.modelKey },
          deps.expectedProcedure(),
        );
        return { items: live.filter((n) => n.current).map(toNoLink) };
      });
    },

    /**
     * The rule tier's findings, without `dangling-throw`/`unmatched-catch`
     * whose endpoint a live relation already connects, and every model's
     * `claim-bound` ({@link listedFindings}); each with at most
     * `MAX_FINDING_REFS` refs and their number (`capFindingRefs`). With
     * `modelKey` only those with a ref in that model, each listing every ref
     * of that model, then the others' up to the bound
     * (`capFindingRefsForModel`; the model view marks its elements so).
     */
    async listFindings(
      actor: Actor,
      projectRef: string,
      query: FindingQuery = {},
    ): Promise<FindingList> {
      const read = (fn: (tx: Tx) => Promise<FindingList>) => deps.store.read(fn);
      return withPasses(deps, read, async (tx, passes) => {
        const { project } = await policy.require(tx, actor, 'read', projectRef);
        const relations = await tx.relations.list(project.id, {}, { limit: ALL });
        const listed = await listedFindings(tx, deps, passes, project.id, relations);
        const { findings: visible, claimBoundUnavailable } = listed;
        const flag = claimBoundUnavailable === undefined ? {} : { claimBoundUnavailable };
        const { modelKey } = query;
        if (modelKey === undefined) {
          return { items: visible.map((f) => capFindingRefs(f)), ...flag };
        }
        const prefix = `${modelKey}#`;
        return {
          items: visible
            .filter((f) => f.refs.some((ref) => ref.startsWith(prefix)))
            .map((f) => capFindingRefsForModel(f, modelKey)),
          ...flag,
        };
      });
    },

    /**
     * Which processes throw or catch a message or signal, call or define a
     * process id, or use a data store. Head revisions only. Messages and
     * signals match like the rule tier (`nameKey`: case, umlauts,
     * punctuation and word separators ignored, so `ZahlungEingegangen` =
     * `Zahlung_Eingegangen`); data stores by normalized name; calls by the
     * exact process id (sanitized like the extracted `keyRaw`). A name that
     * normalizes to nothing matches nothing.
     */
    async whichProcessesUse(
      actor: Actor,
      projectRef: string,
      input: { kind: UsageKind; name: string },
    ): Promise<{ kind: UsageKind; name: string; keyNorm: string; uses: Usage[] }> {
      const keyNorm = normalizeKey(input.name);
      const filter =
        input.kind === 'call'
          ? { keyRaw: sanitizeLine(input.name, MAX_KEY_LENGTH).text }
          : input.kind === 'data_store'
            ? { keyNorm }
            : { nameKey: nameKey(input.name) };
      return deps.store.read(async (tx) => {
        const { project } = await policy.require(tx, actor, 'read', projectRef);
        const kinds = USAGE_FACT_KINDS[input.kind];
        const facts = Object.values(filter).every((v) => v === '')
          ? []
          : await tx.facts.head(project.id, { kinds, ...filter });
        return { kind: input.kind, name: input.name, keyNorm, uses: facts.map(usage) };
      });
    },

    /**
     * Message and signal throws and catches, and labelled none start and end
     * events, that no live relation (proposed, accepted or held) touches. A
     * task with a message flow to a pool without a process counts as a throw,
     * one with a flow from such a pool as a catch, each on its own (M6 §3.12);
     * it names the pools, since its kind does not tell the side.
     */
    async findUnlinkedEvents(
      actor: Actor,
      projectRef: string,
      input: { modelKey?: string | undefined; kinds?: readonly EventKind[] | undefined },
    ): Promise<{ items: UnlinkedEvent[] }> {
      return deps.store.read(async (tx) => {
        const { project } = await policy.require(tx, actor, 'read', projectRef);
        const kinds: ReadonlySet<EventKind> = new Set(
          input.kinds && input.kinds.length > 0 ? input.kinds : EVENT_KINDS,
        );
        const messages = kinds.has('msg_throw') || kinds.has('msg_catch');
        const facts = await tx.facts.head(project.id, {
          kinds: [...kinds, ...(messages ? (['task', 'message_flow'] as const) : [])],
          ...(input.modelKey ? { modelKey: input.modelKey } : {}),
        });
        const talks = poolTalks(facts);
        const relations = await tx.relations.list(project.id, {}, { limit: ALL });
        /** The ends live relations have, as sender (`from`) and as receiver (`to`). */
        const linked = { from: new Set<string>(), to: new Set<string>() };
        for (const r of relations) {
          if (r.status === 'rejected') continue;
          // A manual one says nothing of who sends: it links both ends on either side.
          const manual = r.type === 'manual' ? [r.fromRef, r.toRef] : [];
          for (const ref of [r.fromRef, ...manual]) linked.from.add(ref);
          for (const ref of [r.toRef, ...manual]) linked.to.add(ref);
        }
        /** The pools a task talks to on a side that was asked for and has no link yet. */
        const open = (f: Fact, side: 'from' | 'to'): readonly string[] | undefined =>
          kinds.has(side === 'from' ? 'msg_throw' : 'msg_catch') && !linked[side].has(f.ref)
            ? talks.get(f.ref)?.get(side)
            : undefined;
        const items = facts.flatMap((f): UnlinkedEvent[] => {
          if (f.kind === 'message_flow') return [];
          const item = {
            ref: f.ref,
            modelKey: f.modelKey,
            processId: f.processId,
            processName: f.processName,
            kind: f.kind,
            eventDef: f.eventDef,
            label: f.label,
            keyRaw: f.keyRaw,
          };
          if (f.kind !== 'task') {
            const listed = isEndpoint(f) && !linked.from.has(f.ref) && !linked.to.has(f.ref);
            return listed ? [item] : [];
          }
          const to = open(f, 'from');
          const from = open(f, 'to');
          if (to === undefined && from === undefined) return [];
          return [
            {
              ...item,
              ...(to ? { sendsTo: [...to] } : {}),
              ...(from ? { receivesFrom: [...from] } : {}),
            },
          ];
        });
        return { items };
      });
    },

    /** MCP `list_processes`: models with stage, open items and their processes. */
    async listProcesses(
      actor: Actor,
      projectRef: string,
      query: PageQuery & { stage?: ModelStage | undefined },
    ): Promise<{ items: ProcessSummary[]; nextCursor: string | null }> {
      const afterKey = query.cursor ? decodeCursor(query.cursor, ['string'])[0] : undefined;
      return deps.store.read(async (tx) => {
        const { project } = await policy.require(tx, actor, 'read', projectRef);
        const rows = await tx.models.list(project.id, {
          stage: query.stage,
          afterKey,
          limit: query.limit + 1,
        });
        const page = toPage(rows, query.limit, (m) => [m.key]);
        return {
          items: page.items.map((m) => ({
            modelId: m.id,
            modelKey: m.key,
            modelName: m.name,
            stage: m.stage,
            openItems: m.openItems,
            processes: m.processes,
          })),
          nextCursor: page.nextCursor,
        };
      });
    },

    /** MCP `get_process`: one process, its facts and the live relations touching them. */
    async getProcess(actor: Actor, projectRef: string, processRef: string): Promise<ProcessDetail> {
      let modelKey: string;
      let processId: string;
      try {
        ({ modelKey, elementId: processId } = parseRef(processRef));
      } catch {
        throw new DomainError(
          'validation-failed',
          `invalid process ref: ${JSON.stringify(processRef)}`,
        );
      }
      return deps.store.read(async (tx) => {
        const { project } = await policy.require(tx, actor, 'read', projectRef);
        const model = await tx.models.viewByKey(project.id, modelKey);
        const process = model?.processes.find((p) => p.processId === processId);
        if (!model || !process)
          throw new DomainError('not-found', `process ${processRef} not found`);
        const facts = await tx.facts.head(project.id, { modelKey, processId });
        const refs = new Set<string>([process.ref, ...facts.map((f) => f.ref)]);
        const relations = (
          await tx.relations.list(project.id, { modelKey }, { limit: ALL })
        ).filter((r) => refs.has(r.fromRef) || refs.has(r.toRef));
        return {
          modelId: model.id,
          modelKey: model.key,
          modelName: model.name,
          stage: model.stage,
          openItems: model.openItems,
          processes: model.processes,
          process,
          facts: facts.map(({ processName: _processName, ...fact }) => fact),
          relations: await relationViews(tx, project.id, relations, deps.expectedProcedure()),
        };
      });
    },
  };
}
