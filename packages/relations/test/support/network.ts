// A small builder of process networks for the network tests: processes in
// models (several share a model as pools), relations whose ends get head
// facts of their own, and in-model message flows. Builds the NetworkInput the
// use case would read, through networkTopology as headTopology reads it.
import type {
  EndpointState,
  EventDef,
  Fact,
  FactKind,
  FactScope,
  MessageFlowInfo,
  ModelFacts,
  ProjectFacts,
  Ref,
  RelationType,
  Tier,
} from '@analyzr/contracts';

import { networkTopology } from '../../src/network/project.ts';
import type {
  NetworkFinding,
  NetworkInput,
  NetworkModel,
  NetworkRelation,
  NetworkStatus,
} from '../../src/network/types.ts';

/** Where a relation or flow ends in its process. */
export type EndAt =
  | 'start' // a message start event (or none start, signal start) directly in the process
  | 'intermediate' // an intermediate catch event
  | 'boundary' // a boundary event
  | 'receive' // a receive task
  | 'subprocess-start' // a start event inside an embedded subprocess (never an endpoint)
  | 'event-subprocess-start' // the typed start of an event subprocess
  | 'task' // a task (manual relations)
  | 'lane' // a lane (manual relations)
  | 'process' // the process ref itself
  | 'flow-fact' // a message_flow fact, outside every process (manual relations)
  | 'pool' // the participant (message flows only)
  | 'gone'; // a ref without a head fact

export interface RelationInit {
  id?: string;
  status?: NetworkStatus | 'obsolete';
  endpointState?: EndpointState;
  tier?: Tier;
  confidence?: number | null;
  /** Where the `to` end lies; default a start event for messages, signals and triggers. */
  toAt?: EndAt;
  /** Where the `from` end lies; default the matching throw. */
  fromAt?: EndAt;
  /** Message, signal name or call target; default derived from the ends. */
  name?: string;
}

interface ProcessSpec {
  name: string | null;
  model: string;
  processId: string;
  participantName: string | null;
  participantId: string;
}

interface ModelSpec {
  key: string;
  name: string | null;
  processes: ProcessSpec[];
  facts: Fact[];
  flows: MessageFlowInfo[];
}

function fact(
  model: string,
  elementId: string,
  kind: FactKind,
  processId: string | null,
  init: {
    elementType: string;
    eventDef?: EventDef | null;
    scope?: FactScope;
    label?: string;
    keyRaw?: string;
    attrs?: Fact['attrs'];
  },
): Fact {
  const label = init.label ?? elementId;
  return {
    modelKey: model,
    ref: `${model}#${elementId}`,
    kind,
    elementId,
    processId,
    scope: init.scope ?? 'process',
    eventDef: init.eventDef ?? null,
    label,
    keyRaw: init.keyRaw ?? label,
    keyNorm: (init.keyRaw ?? label).toLowerCase(),
    fingerprint: '000000000000',
    attrs: { elementType: init.elementType, ...init.attrs },
  };
}

export class NetworkBuilder {
  private readonly models = new Map<string, ModelSpec>();
  private readonly byName = new Map<string, ProcessSpec>();
  readonly relations: NetworkRelation[] = [];
  readonly findings: NetworkFinding[] = [];
  private next = 0;

  /**
   * A process `name` (its id `P_<name>`) in model `model` (default `m/<name>` lowercased); a
   * second process in one model is a second pool. `display` is its name, `null` for none.
   */
  process(
    name: string,
    init: {
      model?: string;
      display?: string | null;
      pool?: string | null;
      modelName?: string | null;
    } = {},
  ): Ref {
    const key = init.model ?? `m/${name.toLowerCase()}`;
    let model = this.models.get(key);
    if (model === undefined) {
      model = { key, name: init.modelName ?? null, processes: [], facts: [], flows: [] };
      this.models.set(key, model);
    }
    const spec: ProcessSpec = {
      name: init.display === undefined ? name : init.display,
      model: key,
      processId: `P_${name}`,
      participantName: init.pool ?? null,
      participantId: `Pool_${name}`,
    };
    model.processes.push(spec);
    this.byName.set(name, spec);
    return `${key}#${spec.processId}`;
  }

  /** A model without a process. */
  emptyModel(key: string): void {
    this.models.set(key, { key, name: null, processes: [], facts: [], flows: [] });
  }

  ref(name: string): Ref {
    const p = this.spec(name);
    return `${p.model}#${p.processId}`;
  }

  private spec(name: string): ProcessSpec {
    const p = this.byName.get(name);
    if (p === undefined) throw new Error(`no process ${name}`);
    return p;
  }

  /** A fact of the end of a relation or flow; returns its ref. */
  private end(
    name: string,
    at: EndAt,
    kind: 'throw' | 'catch',
    type: RelationType | 'flow',
    label: string,
    key: string | null,
  ): Ref {
    const p = this.spec(name);
    const model = this.models.get(p.model)!;
    if (at === 'process') return `${p.model}#${p.processId}`;
    if (at === 'pool') return `${p.model}#${p.participantId}`;
    const id = `E${String(++this.next).padStart(4, '0')}_${name}`;
    if (at === 'gone') return `${p.model}#${id}`;
    const message = type === 'message' || type === 'flow' || type === 'manual';
    const attrs: Fact['attrs'] =
      key === null
        ? {}
        : type === 'signal'
          ? { signalName: key, dynamic: false }
          : type === 'call'
            ? { dynamic: false }
            : message
              ? { messageName: key, dynamic: false }
              : {};
    let f: Fact;
    switch (at) {
      case 'flow-fact':
        f = fact(p.model, id, 'message_flow', null, { elementType: 'bpmn:MessageFlow', label });
        break;
      case 'task':
        f = fact(p.model, id, 'task', p.processId, { elementType: 'bpmn:Task', label });
        break;
      case 'lane':
        f = fact(p.model, id, 'lane', p.processId, { elementType: 'bpmn:Lane', label });
        break;
      default: {
        const kinds: Record<string, [FactKind, FactKind]> = {
          message: ['msg_throw', 'msg_catch'],
          flow: ['msg_throw', 'msg_catch'],
          manual: ['msg_throw', 'msg_catch'],
          signal: ['sig_throw', 'sig_catch'],
          trigger: ['evt_end', 'evt_start'],
          call: ['call', 'process'],
        };
        const [throwKind, catchKind] = kinds[type]!;
        const factKind = kind === 'throw' ? throwKind : catchKind;
        const eventDef: EventDef | null =
          type === 'trigger'
            ? 'none'
            : type === 'signal'
              ? 'signal'
              : type === 'call'
                ? null
                : 'message';
        const elementType =
          kind === 'throw'
            ? type === 'call'
              ? 'bpmn:CallActivity'
              : type === 'trigger'
                ? 'bpmn:EndEvent'
                : 'bpmn:IntermediateThrowEvent'
            : ({
                start: 'bpmn:StartEvent',
                'subprocess-start': 'bpmn:StartEvent',
                'event-subprocess-start': 'bpmn:StartEvent',
                intermediate: 'bpmn:IntermediateCatchEvent',
                boundary: 'bpmn:BoundaryEvent',
                receive: 'bpmn:ReceiveTask',
              }[at] ?? 'bpmn:IntermediateCatchEvent');
        const scope: FactScope =
          at === 'subprocess-start'
            ? 'subprocess'
            : at === 'event-subprocess-start'
              ? 'event_subprocess'
              : 'process';
        f = fact(p.model, id, factKind, p.processId, {
          elementType,
          eventDef: at === 'receive' ? null : eventDef,
          scope,
          label,
          ...(key === null ? {} : { keyRaw: key }),
          attrs,
        });
      }
    }
    model.facts.push(f);
    return f.ref;
  }

  /** A relation of `type` from process `from` to process `to`. */
  relation(type: RelationType, from: string, to: string, init: RelationInit = {}): NetworkRelation {
    const name = init.name ?? `${from}_${to}`;
    const fromAt = init.fromAt ?? (type === 'manual' ? 'task' : 'intermediate');
    const toAt = init.toAt ?? (type === 'call' ? 'process' : type === 'manual' ? 'task' : 'start');
    const fromRef = this.end(from, fromAt, 'throw', type, `${from} sends ${name}`, name);
    const toRef = this.end(
      to,
      toAt,
      'catch',
      type,
      `${to} gets ${name}`,
      type === 'call' ? null : name,
    );
    const relation: NetworkRelation = {
      id: init.id ?? `rel_${type}_${from}_${to}_${this.relations.length}`,
      type,
      fromRef,
      toRef,
      status: init.status ?? 'proposed',
      endpointState: init.endpointState ?? 'ok',
      tier: init.tier ?? 'key',
      confidence: init.confidence === undefined ? 1 : init.confidence,
    };
    this.relations.push(relation);
    return relation;
  }

  /** A message flow between two processes of one model (ends: a throw and a catch, or the pools). */
  flow(
    from: string,
    to: string,
    init: { fromAt?: EndAt; toAt?: EndAt; messageName?: string | null } = {},
  ): MessageFlowInfo {
    const a = this.spec(from);
    const b = this.spec(to);
    if (a.model !== b.model) throw new Error('a message flow lies inside one model');
    const name = init.messageName === undefined ? `${from}_${to}` : init.messageName;
    const fromRef = this.end(
      from,
      init.fromAt ?? 'intermediate',
      'throw',
      'flow',
      `${from} flows`,
      name,
    );
    const toRef = this.end(to, init.toAt ?? 'start', 'catch', 'flow', `${to} gets flow`, name);
    const id = `Flow${String(++this.next).padStart(4, '0')}`;
    const flow: MessageFlowInfo = {
      ref: `${a.model}#${id}`,
      elementId: id,
      name: null,
      from: fromRef,
      to: toRef,
      messageName: name,
    };
    this.models.get(a.model)!.flows.push(flow);
    return flow;
  }

  /** A message flow between pools, either of which may be a black box (no process). */
  rawFlow(model: string, from: Ref, to: Ref): void {
    const id = `Flow${String(++this.next).padStart(4, '0')}`;
    this.models.get(model)!.flows.push({
      ref: `${model}#${id}`,
      elementId: id,
      name: null,
      from,
      to,
      messageName: null,
    });
  }

  /** A fact in process `name` (a finding's ref). */
  element(name: string): Ref {
    return this.end(name, 'task', 'throw', 'manual', `${name} element`, null);
  }

  finding(kind: NetworkFinding['kind'], ...refs: Ref[]): void {
    this.findings.push({ kind, refs });
  }

  projectFacts(): ProjectFacts {
    const models: ModelFacts[] = [...this.models.values()].map((m) => ({
      modelKey: m.key,
      factsVersion: '1',
      processes: m.processes.map((p) => ({
        ref: `${m.key}#${p.processId}`,
        processId: p.processId,
        name: p.name,
        participantName: p.participantName,
        isExecutable: true,
      })),
      facts: [
        ...m.processes.map((p) =>
          fact(m.key, p.processId, 'process', p.processId, {
            elementType: 'bpmn:Process',
            label: p.name ?? p.participantName ?? '',
            keyRaw: p.processId,
            attrs: { participantId: p.participantId },
          }),
        ),
        ...m.facts,
      ],
      messageFlows: m.flows,
    }));
    return { models };
  }

  networkModels(): NetworkModel[] {
    return [...this.models.values()].map((m) => ({
      id: `mdl_${m.key}`,
      key: m.key,
      name: m.name,
      stage: 'incorporated',
      processes: m.processes.map((p) => ({
        ref: `${m.key}#${p.processId}`,
        processId: p.processId,
        name: p.name,
        participantName: p.participantName,
        isExecutable: true,
      })),
    }));
  }

  input(): NetworkInput {
    return {
      models: this.networkModels(),
      relations: [...this.relations],
      topology: networkTopology(this.projectFacts(), this.relations, this.findings),
      findings: [...this.findings],
    };
  }
}

/** Reverses every list of an input (and each finding's refs): answers must not change. */
export function shuffledInput(input: NetworkInput): NetworkInput {
  const turn = <T>(list: readonly T[]): T[] => [...list].reverse();
  const rotate = <T>(list: readonly T[]): T[] =>
    list.length < 2 ? [...list] : [...list.slice(1), list[0]!];
  return {
    models: rotate(turn(input.models)).map((m) => ({ ...m, processes: turn(m.processes) })),
    relations: rotate(turn(input.relations)),
    topology: {
      facts: rotate(turn(input.topology.facts)),
      pools: turn(input.topology.pools),
      elements: turn(input.topology.elements),
      messageFlows: rotate(turn(input.topology.messageFlows)),
    },
    findings: turn(input.findings).map((f) => ({ ...f, refs: turn(f.refs) })),
  };
}
