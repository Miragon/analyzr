import type {
  AgentToken,
  AutoAcceptLedgerEntry,
  AutoAcceptPreview,
  AutoAcceptRule,
  Fact,
  Model,
  NetworkEdge,
  NetworkMember,
  NetworkNode,
  OpenQuestion,
  OpenQuestionPage,
  OpenQuestionAnswer,
  Placement,
  PlacementAssertion,
  PlacementSummary,
  ProcessNetwork,
  Relation,
  RelationAssertion,
  RelationNoLink,
  RelationProvenance,
  ValueChainDetail,
  ValueChainImpact,
  ValueChainStep,
} from '@analyzr/client';

import { buildRefIndex, resolverOf } from '../../src/lib/refs';

const NOW = '2026-10-07T09:00:00.000Z';

export function relation(
  overrides: Partial<Relation> & Pick<Relation, 'id' | 'from' | 'to'>,
): Relation {
  return {
    type: 'message',
    status: 'proposed',
    endpointState: 'ok',
    tier: 'key',
    confidence: 1,
    version: 1,
    attrs: {},
    // Without provenance the UI falls back to tier and attributes (relations from before M2).
    source: null,
    provenance: null,
    noLinks: [],
    updatedAt: NOW,
    ...overrides,
  };
}

/** The relations of eval/corpus/_sample, as the rule tier produces them. */
export const sampleRelations: Relation[] = [
  relation({
    id: 'rel_01SIGNAL0000000000000000001',
    type: 'signal',
    from: 'finanzen/rechnungsstellung#End_RechnungsstellungAbgeschlossen',
    to: 'vertrieb/auftragsabwicklung#Start_RechnungsstellungAbgeschlossen',
    attrs: { signalName: 'RechnungsstellungAbgeschlossen' },
  }),
  relation({
    id: 'rel_01MESSAGE000000000000000001',
    type: 'message',
    from: 'vertrieb/auftragsabwicklung#Event_WareVersandbereit',
    to: 'finanzen/rechnungsstellung#Start_WareVersandbereit',
    attrs: { messageName: 'WareVersandbereit' },
  }),
  relation({
    id: 'rel_01CALL000000000000000000001',
    type: 'call',
    from: 'vertrieb/auftragsabwicklung#Call_ZahlungAbwickeln',
    to: 'finance/payment-collection#Process_PaymentCollection',
    status: 'accepted',
    tier: 'rule',
    confidence: 1,
    attrs: { binding: 'latest' },
  }),
  relation({
    id: 'rel_01STEM000000000000000000001',
    type: 'call',
    from: 'finanzen/rechnungsstellung#Call_Mahnwesen',
    to: 'finance/payment-collection#Process_PaymentCollection',
    tier: 'key',
    confidence: 0.8,
    endpointState: 'changed',
    attrs: { calledElement: 'Process_Mahnwesen', match: 'file-stem' },
  }),
];

export const sampleResolver = resolverOf(
  buildRefIndex(
    [
      {
        modelKey: 'vertrieb/auftragsabwicklung',
        ref: 'vertrieb/auftragsabwicklung#Call_ZahlungAbwickeln',
        kind: 'call',
        label: 'Zahlung abwickeln',
        processId: 'Process_Auftragsabwicklung',
      },
      {
        modelKey: 'vertrieb/auftragsabwicklung',
        ref: 'vertrieb/auftragsabwicklung#Event_WareVersandbereit',
        kind: 'msg_throw',
        label: 'Ware versandbereit',
        processId: 'Process_Auftragsabwicklung',
      },
      {
        modelKey: 'finanzen/rechnungsstellung',
        ref: 'finanzen/rechnungsstellung#Start_WareVersandbereit',
        kind: 'msg_catch',
        label: 'Ware versandbereit',
        processId: 'Process_Rechnungsstellung',
      },
    ],
    [
      {
        ref: 'vertrieb/auftragsabwicklung#Process_Auftragsabwicklung',
        processId: 'Process_Auftragsabwicklung',
        name: 'Auftragsabwicklung',
        participantName: 'Vertrieb',
        isExecutable: true,
      },
      {
        ref: 'finanzen/rechnungsstellung#Process_Rechnungsstellung',
        processId: 'Process_Rechnungsstellung',
        name: 'Rechnungsstellung',
        participantName: null,
        isExecutable: true,
      },
      {
        ref: 'finance/payment-collection#Process_PaymentCollection',
        processId: 'Process_PaymentCollection',
        name: 'Payment collection',
        participantName: null,
        isExecutable: true,
      },
    ],
  ),
);

export function agentToken(
  overrides: Partial<AgentToken> & Pick<AgentToken, 'id' | 'name'>,
): AgentToken {
  return {
    principalId: 'prn_01J9Z3N4X5Q6R7S8T9V0W1X2T0',
    prefix: 'Ab3dE5gH',
    scopes: ['analyzr:read', 'analyzr:propose'],
    expiresAt: '2027-01-05T09:00:00.000Z',
    revokedAt: null,
    lastUsedAt: null,
    createdAt: NOW,
    ...overrides,
  };
}

/** Provenance of an agent proposal (override for rule or human decisions). */
export function provenance(overrides: Partial<RelationProvenance> = {}): RelationProvenance {
  return {
    assertionId: 'ast_01PROPOSAL',
    kind: 'proposal',
    verdict: null,
    sourceKind: 'agent',
    principalId: 'prn_01AGENT',
    handle: 'agent:claude code',
    clientId: 'agt_01CLAUDE',
    procedure: { id: 'analyzr-relations', version: '0.1.0' },
    llmModel: 'claude-sonnet-5-5',
    tier: 'semantic',
    confidence: 0.82,
    rationale: 'Beide Ereignisse beschreiben die versandbereite Ware.',
    question: null,
    label: null,
    at: NOW,
    ...overrides,
  };
}

/** A current agent no-link on a relation's pair (judge each pair once). */
export function noLink(overrides: Partial<RelationNoLink> = {}): RelationNoLink {
  return {
    id: 'nlk_01NOLINK',
    handle: 'agent:claude code',
    origin: 'finanzen/debitoren',
    reason: 'no-evidence: Die Ereignisse betreffen verschiedene Vorgänge.',
    at: NOW,
    ...overrides,
  };
}

export function assertion(
  overrides: Partial<RelationAssertion> & Pick<RelationAssertion, 'id'>,
): RelationAssertion {
  return {
    seq: 1,
    kind: 'proposal',
    verdict: null,
    sourceKind: 'agent',
    principalId: 'prn_01AGENT',
    handle: 'agent:claude code',
    clientId: 'agt_01CLAUDE',
    procedure: { id: 'analyzr-relations', version: '0.1.0' },
    llmModel: 'claude-sonnet-5-5',
    submissionId: null,
    tier: 'semantic',
    confidence: 0.82,
    rationale: null,
    evidence: [],
    question: null,
    label: null,
    linkedRelationId: null,
    fromFp: 'aaaaaaaaaaaa',
    toFp: 'bbbbbbbbbbbb',
    at: NOW,
    ...overrides,
  };
}

/** A head fact; `ref` defaults to `<modelKey>#<elementId>`. */
export function fact(
  overrides: Partial<Fact> & Pick<Fact, 'modelKey' | 'elementId' | 'kind'>,
): Fact {
  return {
    ref: `${overrides.modelKey}#${overrides.elementId}`,
    processId: 'Process_1',
    scope: 'process',
    eventDef: null,
    label: '',
    keyRaw: '',
    keyNorm: '',
    fingerprint: 'abcdefabcdef',
    attrs: {},
    ...overrides,
  };
}

export function model(overrides: Partial<Model> & Pick<Model, 'key'>): Model {
  return {
    id: `mdl_${overrides.key.replace(/[^A-Za-z0-9]/g, '').toUpperCase()}`,
    projectId: 'prj_01DEMO',
    name: null,
    headRevisionId: `rev_${overrides.key.replace(/[^A-Za-z0-9]/g, '').toUpperCase()}`,
    headRev: 1,
    engine: 'c8',
    stage: 'waiting_for_review',
    openItems: 1,
    source: null,
    identity: null,
    trust: null,
    updatedAt: NOW,
    ...overrides,
  };
}

// ------------------------------------------------------------ value chain (M4)

/** A step of the head revision; `path` defaults to its name. */
export function step(
  overrides: Partial<ValueChainStep> & Pick<ValueChainStep, 'elementId' | 'name'>,
): ValueChainStep {
  return {
    generation: 1,
    kind: 'core',
    depth: overrides.parentId ? 1 : 0,
    rank: 0,
    parentId: null,
    path: [overrides.name],
    childIds: [],
    link: null,
    linkKind: 'none',
    linkProcess: null,
    linkResolved: false,
    owners: [],
    fingerprint: 'aaaaaaaaaaaa',
    counts: { accepted: 0, proposed: 0, held: 0 },
    ...overrides,
  };
}

/** A placement with an agent proposal's provenance (override for rule or human). */
export function placement(
  overrides: Partial<Placement> & Pick<Placement, 'id' | 'elementId' | 'process'>,
): Placement {
  return {
    valueChainId: 'vch_01DEMO',
    generation: 1,
    stepName: overrides.elementId === '@outside' ? null : overrides.elementId,
    stepLive: true,
    processName: overrides.process.split('#')[1] ?? null,
    status: 'proposed',
    endpointState: 'ok',
    endpoints: { step: 'ok', process: 'ok' },
    tier: 'semantic',
    confidence: 0.8,
    version: 1,
    source: 'agent',
    provenance: {
      assertionId: 'pas_01PROPOSAL',
      kind: 'proposal',
      verdict: null,
      sourceKind: 'agent',
      principalId: 'prn_01AGENT',
      handle: 'agent:claude code',
      clientId: 'agt_01CLAUDE',
      procedure: { id: 'analyzr-placements', version: '0.1.0' },
      llmModel: 'claude-sonnet-5-5',
      tier: 'semantic',
      confidence: 0.8,
      rationale: 'Passt fachlich.',
      question: null,
      label: null,
      at: NOW,
    },
    updatedAt: NOW,
    ...overrides,
  };
}

/** The compact form of a placement in `ValueChainDetail`. */
export function summary(p: Placement): PlacementSummary {
  return {
    id: p.id,
    elementId: p.elementId,
    generation: p.generation,
    stepLive: p.stepLive,
    process: p.process,
    status: p.status,
    endpointState: p.endpointState,
    tier: p.tier,
    confidence: p.confidence,
    version: p.version,
    source: p.source,
  };
}

export function placementAssertion(
  overrides: Partial<PlacementAssertion> & Pick<PlacementAssertion, 'id'>,
): PlacementAssertion {
  return {
    seq: 1,
    kind: 'proposal',
    verdict: null,
    sourceKind: 'agent',
    principalId: 'prn_01AGENT',
    handle: 'agent:claude code',
    clientId: 'agt_01CLAUDE',
    procedure: { id: 'analyzr-placements', version: '0.1.0' },
    llmModel: 'claude-sonnet-5-5',
    submissionId: null,
    tier: 'semantic',
    confidence: 0.8,
    rationale: null,
    evidence: [],
    question: null,
    label: null,
    linkedPlacementId: null,
    stepFp: 'aaaaaaaaaaaa',
    processFp: 'bbbbbbbbbbbb',
    at: NOW,
    ...overrides,
  };
}

export function chainDetail(
  overrides: Partial<Omit<ValueChainDetail, 'placements'>> & { placements?: Placement[] } = {},
): ValueChainDetail {
  const { placements = [], ...rest } = overrides;
  return {
    valueChain: {
      id: 'vch_01DEMO',
      key: 'main',
      name: 'Demo – Wertschöpfungskette',
      headRevisionId: 'vcr_01HEAD',
      headRev: 3,
      contentHash: 'a'.repeat(64),
      structureHash: 'b'.repeat(64),
      schemaVersion: 1,
      updatedAt: NOW,
    },
    steps: [],
    orgUnits: [],
    findings: [],
    pipeline: {
      stage: 'incorporated',
      task: null,
      reviewItems: 0,
      heldItems: 0,
      due: 0,
      unsure: 0,
    },
    unsure: [],
    ...rest,
    placements: placements.map(summary),
  };
}

export function impact(overrides: Partial<ValueChainImpact> = {}): ValueChainImpact {
  return {
    structureChanged: true,
    steps: { added: [], removed: [], changed: [] },
    placements: { stranded: 0, toReconfirm: 0, proposalsWithdrawn: 0 },
    ...overrides,
  };
}

// ------------------------------------------------------ auto-accept (decision 19)

export const OWNER = { principalId: 'prn_01J9Z3N4X5Q6R7S8T9V0W1X2O0', handle: 'owner' };

/** An auto-accept rule at its head revision (relation, key tier, 95 %, off). */
export function autoAcceptRule(
  overrides: Partial<AutoAcceptRule> & Pick<AutoAcceptRule, 'id'>,
): AutoAcceptRule {
  return {
    kind: 'relation',
    revision: 1,
    name: 'Schlüssel ab 95 %',
    enabled: false,
    note: null,
    tier: 'key',
    minConfidence: 0.95,
    relationType: null,
    agentPrincipalId: null,
    agent: null,
    llmModel: null,
    includeAdHoc: false,
    proposedBy: 'agent',
    derivedKind: null,
    converter: null,
    author: OWNER,
    authorIsOwner: true,
    createdBy: OWNER,
    createdAt: NOW,
    updatedAt: NOW,
    stats: { inForce: 0, revoked: 0, confirmed: 0, overruled: 0, lastAcceptedAt: null },
    ...overrides,
  };
}

/** One auto-acceptance of the ledger (a relation, in force). */
export function ledgerEntry(
  overrides: Partial<AutoAcceptLedgerEntry> & Pick<AutoAcceptLedgerEntry, 'id'>,
): AutoAcceptLedgerEntry {
  return {
    kind: 'relation',
    status: 'accepted',
    endpointState: 'ok',
    type: 'message',
    from: 'vertrieb/auftragsabwicklung#Event_WareVersandbereit',
    to: 'finanzen/rechnungsstellung#Start_WareVersandbereit',
    valueChainKey: null,
    step: null,
    process: null,
    decisionId: 'ast_01AUTODECISION',
    triggerId: 'ast_01TRIGGER',
    proposedBy: 'agent',
    ruleId: 'aar_01J9Z3N4X5Q6R7S8T9V0W1X2Y3',
    revision: 2,
    ruleName: 'Schlüssel ab 95 %',
    decidedBy: OWNER,
    agent: { principalId: 'prn_01AGENT', handle: 'agent:claude code' },
    llmModel: 'claude-sonnet-5-5',
    tier: 'key',
    confidence: 0.97,
    at: NOW,
    state: 'in-force',
    laterVerdict: null,
    laterAt: null,
    revocationId: null,
    revokedAt: null,
    ...overrides,
  };
}

/** A rule preview: 15 of 40 decided proposals, 14 accepted, 1 rejected; 3 open. */
export function autoAcceptPreview(overrides: Partial<AutoAcceptPreview> = {}): AutoAcceptPreview {
  const curve = [0.5, 0.6, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 1].map((minConfidence) => ({
    minConfidence,
    wouldAccept: minConfidence >= 0.95 ? 15 : 20,
    accepted: 14,
    rejected: minConfidence >= 0.95 ? 1 : 5,
    corrected: 0,
    held: 0,
    precision: minConfidence >= 0.95 ? 14 / 15 : 14 / 19,
    open: minConfidence >= 0.95 ? 3 : 6,
  }));
  return {
    kind: 'relation',
    history: {
      decided: 40,
      wouldAccept: 15,
      accepted: 14,
      rejected: 1,
      corrected: 0,
      held: 0,
      autoUnreviewed: 2,
      undecided: 1,
      precision: 14 / 15,
    },
    open: {
      count: 3,
      items: [],
      blocked: [
        { reason: 'agent-question', count: 2 },
        { reason: 'no-link', count: 1 },
      ],
    },
    curve,
    agents: [
      { principalId: 'prn_01AGENT', handle: 'agent:claude code', tokenId: null, revoked: false },
    ],
    llmModels: ['claude-sonnet-5-5'],
    derivedGroups: [],
    ...overrides,
  };
}

// ------------------------------------------------------------ open questions (M6 S4)

/** A recorded answer (M6 S5a): the owner's text on the question itself unless overridden. */
export function openQuestionAnswer(
  overrides: Partial<OpenQuestionAnswer> & Pick<OpenQuestionAnswer, 'questionId'>,
): OpenQuestionAnswer {
  return {
    id: 'oqa_01ANSWER',
    kind: 'answer',
    role: 'note',
    target: 'answer',
    text: 'Das Ziel ist der Zahlungsdienst des Partners.',
    note: null,
    by: 'owner',
    sourceKind: 'human',
    seq: 20,
    at: '2026-10-16T10:00:00.000Z',
    withdrawal: null,
    ...overrides,
  };
}

/** An open question; a rule finding on `a/order#Call_1` unless overridden. */
export function openQuestion(
  overrides: Partial<OpenQuestion> & Pick<OpenQuestion, 'id'>,
): OpenQuestion {
  return {
    kind: 'call-target-unknown',
    source: 'finding',
    group: 'ask',
    subject: { type: 'ref', id: 'a/order#Call_1' },
    subjectLabel: '„Zahlung abwickeln“',
    modelKeys: ['a/order'],
    text: 'Welchen Prozess ruft „Zahlung abwickeln“ auf? Kein Prozess hat die ID „Pay“.',
    detail: null,
    context: null,
    label: null,
    askWho: { lanes: [], stepOwners: [], folder: 'a' },
    unlocks: 1,
    refs: ['a/order#Call_1'],
    raisedBy: { sourceKind: 'rule', handle: null, seq: 3 },
    state: 'open',
    answers: [],
    actions: [],
    ...overrides,
  };
}

/**
 * The open questions' list route as the server answers it (UX2a): `modelKey`
 * (the model or a folder above it), `state` and the repeatable `group` filter
 * the items; `totals` and `askByModel` count under every filter but `group`
 * (`askByModel` only items whose subject is neither a relation nor a
 * placement, under each model they touch); `limit` cuts the page.
 */
export function openQuestionPage(
  list: readonly OpenQuestion[],
  search: string,
  { folders = true }: { folders?: boolean } = {},
): OpenQuestionPage {
  const query = new URLSearchParams(search);
  const modelKey = query.get('modelKey');
  const state = query.get('state');
  const groups = query.getAll('group');
  const base = list.filter(
    (q) =>
      (modelKey === null ||
        q.modelKeys.some((k) => k === modelKey || (folders && k.startsWith(`${modelKey}/`)))) &&
      (state === null || q.state === state),
  );
  const totals: OpenQuestionPage['totals'] = { ask: 0, agent: 0, proposal: 0, info: 0 };
  const askByModel: Record<string, number> = {};
  for (const q of base) {
    totals[q.group] += 1;
    if (q.group !== 'ask' || q.subject.type === 'relation' || q.subject.type === 'placement')
      continue;
    for (const k of q.modelKeys) askByModel[k] = (askByModel[k] ?? 0) + 1;
  }
  const matching = groups.length === 0 ? base : base.filter((q) => groups.includes(q.group));
  const limit = Number(query.get('limit') ?? '50');
  return {
    items: matching.slice(0, limit),
    nextCursor: null,
    total: matching.length,
    totals,
    askByModel,
  };
}

/** A process of the network answer (M5 §2.1): `ref` is `<modelKey>#<processId>`. */
export function networkNode(
  overrides: Partial<NetworkNode> & Pick<NetworkNode, 'ref' | 'name'>,
): NetworkNode {
  const [key = 'm', processId = 'P'] = overrides.ref.split('#');
  return {
    processId,
    poolName: null,
    model: {
      id: `mdl_01${key.replace(/\W/g, '').toUpperCase()}`,
      key,
      name: null,
      stage: 'incorporated',
    },
    openEnds: { total: 0, byKind: {} },
    degree: { in: 0, out: 0 },
    connected: true,
    ...overrides,
  };
}

/** A relation of an edge (M5 §2.2). */
export function networkMember(
  overrides: Partial<NetworkMember> & Pick<NetworkMember, 'id'>,
): NetworkMember {
  return {
    status: 'proposed',
    endpointState: 'ok',
    tier: 'key',
    confidence: 0.8,
    fromLabel: null,
    toLabel: null,
    ...overrides,
  };
}

/**
 * An edge of the network answer (M5 §2.2), its key `type|from|to`; counts, `live` and
 * `relations` follow the members given.
 */
export function networkEdge(
  overrides: Partial<NetworkEdge> & Pick<NetworkEdge, 'type' | 'from' | 'to'>,
): NetworkEdge {
  const relations = overrides.relations ?? [];
  const count = (status: NetworkMember['status']) =>
    relations.filter((m) => m.status === status).length;
  const counts = {
    accepted: count('accepted'),
    proposed: count('proposed'),
    held: count('held'),
    rejected: count('rejected'),
    modelled: overrides.type === 'flow' ? 1 : 0,
  };
  return {
    key: `${overrides.type}|${overrides.from}|${overrides.to}`,
    live: overrides.type === 'flow' || counts.accepted + counts.proposed + counts.held > 0,
    counts,
    endpointIssues: { changed: 0, missing: 0 },
    keys: [],
    keyCount: overrides.keys?.length ?? 0,
    relations,
    ...overrides,
  };
}

/** A network answer (M5 §2.6) over `nodes` and `edges`, sized as the server sizes it. */
export function processNetwork(
  nodes: NetworkNode[],
  edges: NetworkEdge[],
  overrides: Partial<ProcessNetwork> = {},
): ProcessNetwork {
  return {
    projectId: 'prj_01DEMO',
    seq: 7,
    graphKey: 'a'.repeat(64),
    nodes: [...nodes].sort((a, b) => (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0)),
    edges: [...edges].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)),
    size: {
      processes: nodes.length,
      edges: edges.length,
      relations: edges.reduce((n, e) => n + e.relations.length, 0),
      flows: edges.filter((e) => e.type === 'flow').length,
      modelsWithoutProcess: 0,
      unresolvedRelations: 0,
      endsOutsideProcess: 0,
      selfLoops: 0,
    },
    ...overrides,
  };
}
