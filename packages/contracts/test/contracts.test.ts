import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  ApiProblem,
  BPMN_REFUSAL_STEPS,
  CALLER_LIMIT_REASON,
  MAX_CALLER_REQUESTS,
  MODEL_CHANGING_REASON,
  PARSE_QUEUE_FULL_REASON,
  RETRY_AFTER_CODES,
  retryAfterNotice,
  retryAfterReason,
  retryAfterSeconds,
  BulkDecisionBody,
  BulkPlacementDecisionBody,
  CreateValueChainBody,
  PLACEMENT_INVALID_REASONS,
  PlacementDecisionBody,
  PlacementItem,
  PlacementOutcome,
  PlacementTier,
  PostPlacementsBody,
  VALUE_CHAIN_FINDING_KINDS,
  VALUE_CHAIN_VIOLATIONS,
  ValueChainFinding,
  ValueChainFindingKind,
  ValueChainViolation,
  hasBidiCharacters,
  valueChainPath,
  Candidate,
  ClaimInput,
  DecisionBody,
  GAP_INVALID_REASONS,
  GAP_KINDS,
  GapItem,
  GapOutcome,
  INVALID_REASONS,
  MAX_GAP_TEXT_CHARS,
  MAX_SUBMISSION_GAPS,
  MAX_SUBMISSION_RELATIONS,
  MAX_UNCOVERED_PAIRS,
  NO_LINK_INVALID_REASONS,
  NoLinkId,
  NoLinkItem,
  PlacementAssertionId,
  PlacementId,
  ValueChainId,
  ValueChainRevisionId,
  NoLinkOutcome,
  NoteBody,
  PlacementSubmissionResult,
  Relation,
  SubmissionResult,
  ReleaseAnalysisBody,
  hasControlCharacters,
  ProposalOutcome,
  RequeueBody,
  SubmitAnalysisBody,
  reviewPath,
  CreateAgentTokenBody,
  CreateProjectBody,
  Fact,
  FactKind,
  Finding,
  FindingKind,
  MAX_FINDING_REFS,
  capFindingRefs,
  capFindingRefsForModel,
  ModelKey,
  OWNER_KEY_PATTERN,
  PROBLEMS,
  Project,
  ProjectId,
  ProjectRef,
  ProjectSummary,
  Ref,
  RelationStatus,
  RelationType,
  Tier,
  apiRoutes,
  buildOpenApiDocument,
  createProblem,
  defaultOwnerKeyFile,
  formatRef,
  isElementId,
  isTypedId,
  newId,
  parseRef,
  problemType,
  RECORDING_FORMAT,
  RecordingLine,
  isPlacementLine,
  AnalysisKind,
  AnalysisSubmissionResult,
  ClaimAnalysisBody,
  ClaimedAnalysis,
  LEASE_TOKEN_PREFIX,
  MAX_CLAIM_PLACEMENT_PROCESSES,
  MAX_SUGGESTED_STEP_CHARS,
  MAX_UNSURE_ITEMS,
  PIPELINE_PLACEMENT_INVALID_REASONS,
  PendingQuery,
  PlacementRecordingLine,
  UNSURE_INVALID_REASONS,
  UNSURE_WARNINGS,
  UnsureItem,
  UnsureKind,
  UnsureOutcome,
  recordingPath,
  recordingSegment,
  DEMO_SAFE_METHODS,
  DEMO_WRITE_EXEMPT_OPERATIONS,
  Health,
  MAX_DEMO_LINK_LENGTH,
  ExtractWarning,
  ImportFileOutcome,
  MAX_RESULT_WARNINGS,
  MAX_RESULT_WARNING_COUNT,
  DERIVED_CALLER_MATCH,
  isBulkDerivedCall,
  AUTO_ACCEPT_BLOCK_REASONS,
  AutoAcceptBlockedCount,
  AutoAcceptDerivedKind,
  DerivedKind,
  TrustReason,
  UNSEEN_DERIVATIONS,
  isUnseenDerivation,
  DEFAULT_IMPACT_DEPTH,
  DEFAULT_MAX_HOPS,
  MAX_IMPACT_DEPTH,
  NetworkImpactQuery,
  NetworkPathsQuery,
  NetworkQuery,
} from '../src/index.ts';
import * as networkContract from '../src/api/network.ts';

import { within } from './linear-time.ts';

describe('refs', () => {
  it('formats and parses refs', () => {
    const ref = formatRef('finanzen/rechnungsstellung', 'Event_RechnungVersendet');
    expect(ref).toBe('finanzen/rechnungsstellung#Event_RechnungVersendet');
    expect(parseRef(ref)).toEqual({
      modelKey: 'finanzen/rechnungsstellung',
      elementId: 'Event_RechnungVersendet',
    });
  });

  it('accepts NCName element ids with dots and non-ASCII letters', () => {
    expect(Ref.safeParse('a/b#Activity_1.x').success).toBe(true);
    expect(Ref.safeParse('a#Prüfung_1').success).toBe(true);
  });

  it('rejects malformed refs and keys', () => {
    for (const bad of ['', 'a', 'A/b#x', 'a/b#', '#x', 'a/b#1x', 'a//b#x', 'a/b#x#y', 'a b#x']) {
      expect(Ref.safeParse(bad).success, bad).toBe(false);
    }
    expect(() => parseRef('nope')).toThrow(TypeError);
    expect(() => formatRef('Bad/Key', 'x')).toThrow(TypeError);
    expect(ModelKey.safeParse('vertrieb/auftragsabwicklung').success).toBe(true);
    expect(ModelKey.safeParse('vertrieb/').success).toBe(false);
  });
});

describe('ids', () => {
  it('creates sortable typed ULIDs', () => {
    const a = newId('project', 1_000);
    const b = newId('project', 2_000);
    expect(a).toMatch(/^prj_[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(a < b).toBe(true);
    expect(isTypedId('prj', a)).toBe(true);
    expect(isTypedId('mdl', a)).toBe(false);
    expect(ProjectId.safeParse(a).success).toBe(true);
    expect(newId('model').startsWith('mdl_')).toBe(true);
    expect(NoLinkId.safeParse(newId('noLink')).success).toBe(true);
  });

  it('types the value chain ids (M4)', () => {
    expect(ValueChainId.safeParse(newId('valueChain')).success).toBe(true);
    expect(ValueChainRevisionId.safeParse(newId('valueChainRevision')).success).toBe(true);
    expect(PlacementId.safeParse(newId('placement')).success).toBe(true);
    expect(PlacementAssertionId.safeParse(newId('placementAssertion')).success).toBe(true);
    // Placement assertions are not relation assertions (`asr_`).
    expect(PlacementAssertionId.safeParse(newId('assertion')).success).toBe(false);
    expect(PlacementId.safeParse(newId('valueChain')).success).toBe(false);
  });

  it('rejects timestamps outside the ULID range', () => {
    expect(() => newId('model', -1)).toThrow(RangeError);
    expect(() => newId('model', 2 ** 48)).toThrow(RangeError);
  });
});

describe('enums', () => {
  it('match CONCEPT §2', () => {
    expect(FactKind.options).toEqual([
      'process',
      'call',
      'msg_throw',
      'msg_catch',
      'sig_throw',
      'sig_catch',
      'evt_start',
      'evt_end',
      'data_store',
      'message_flow',
      'lane',
      'task',
      'subprocess',
    ]);
    expect(RelationType.options).toEqual(['call', 'message', 'signal', 'trigger', 'manual']);
    expect(Tier.options).toEqual(['key', 'lexical', 'semantic', 'manual', 'rule']);
    expect(RelationStatus.options).toEqual([
      'proposed',
      'accepted',
      'rejected',
      'held',
      'obsolete',
    ]);
    expect(FindingKind.options).toEqual([
      'unresolved-call',
      'dynamic-call',
      'duplicate-process-id',
      'dangling-throw',
      'unmatched-catch',
      'name-fan-out',
      'claim-bound',
    ]);
  });
});

describe('schemas', () => {
  it('parses a fact', () => {
    const fact = Fact.parse({
      modelKey: 'vertrieb/auftragsabwicklung',
      ref: 'vertrieb/auftragsabwicklung#Event_WareVersandbereit',
      kind: 'msg_throw',
      elementId: 'Event_WareVersandbereit',
      processId: 'Process_Auftragsabwicklung',
      scope: 'process',
      eventDef: 'message',
      label: 'Ware versandbereit',
      keyRaw: 'WareVersandbereit',
      keyNorm: 'wareversandbereit',
      fingerprint: '0123456789ab',
      attrs: { elementType: 'bpmn:IntermediateThrowEvent', custom: 1 },
    });
    expect(fact.attrs).toMatchObject({ custom: 1 });
  });

  it('rejects manual candidates and scores outside [0, 1]', () => {
    const base = { from: 'a#x', to: 'b#y', basis: 'lexical', signals: {} };
    expect(Candidate.safeParse({ ...base, type: 'message', score: 0.5 }).success).toBe(true);
    expect(Candidate.safeParse({ ...base, type: 'manual', score: 0.5 }).success).toBe(false);
    expect(Candidate.safeParse({ ...base, type: 'message', score: 1.5 }).success).toBe(false);
  });

  it('applies agent token defaults and never allows analyzr:review', () => {
    expect(CreateAgentTokenBody.parse({ name: 'claude' })).toEqual({
      name: 'claude',
      scopes: ['analyzr:read', 'analyzr:propose'],
      expiresInDays: 90,
    });
    expect(CreateAgentTokenBody.safeParse({ name: 'x', scopes: ['analyzr:review'] }).success).toBe(
      false,
    );
    expect(CreateAgentTokenBody.safeParse({ name: 'x', expiresInDays: 366 }).success).toBe(false);
  });
});

describe('finding refs in an answer (review of 2026-12-08, „Kappen mit Anzahl“)', () => {
  const finding = (n: number): Finding => ({
    kind: 'name-fan-out',
    refs: Array.from({ length: n }, (_, i) => `m/k#E${String(i).padStart(5, '0')}` as const),
    detail: 'zu viele Paare',
  });

  it('lists the first 100 refs in their order and counts them all', () => {
    const all = finding(24_001);
    const listed = capFindingRefs(all);
    expect(listed).toEqual({
      kind: 'name-fan-out',
      refs: all.refs.slice(0, MAX_FINDING_REFS),
      refCount: 24_001,
      detail: 'zu viele Paare',
    });
    expect(Finding.parse(listed)).toEqual(listed);
    expect(all.refs).toHaveLength(24_001);
    // Listing a listed finding again keeps its count.
    expect(capFindingRefs(listed)).toEqual(listed);
  });

  it('keeps a finding within the bound as it is, without a count', () => {
    const within = finding(MAX_FINDING_REFS);
    expect(capFindingRefs(within)).toBe(within);
    expect(capFindingRefs(within)).not.toHaveProperty('refCount');
  });

  it('lists the refs of the models an answer is about first, then the others in order', () => {
    // 600 ends of m/k and, last in order, one of z/v and two of z/w.
    const all: Finding = {
      ...finding(600),
      refs: [...finding(600).refs, 'z/v#V', 'z/w#W1', 'z/w#W2'],
    };
    const others = finding(600).refs;
    expect(capFindingRefs(all, new Set(['z/v']))).toEqual({
      kind: 'name-fan-out',
      refs: ['z/v#V', ...others.slice(0, MAX_FINDING_REFS - 1)],
      refCount: 603,
      detail: 'zu viele Paare',
    });
    expect(capFindingRefs(all, new Set(['z/w', 'z/v'])).refs).toEqual([
      'z/v#V',
      'z/w#W1',
      'z/w#W2',
      ...others.slice(0, MAX_FINDING_REFS - 3),
    ]);
    // A model with more ends than the bound: its first 100.
    expect(capFindingRefs(all, new Set(['m/k'])).refs).toEqual(others.slice(0, MAX_FINDING_REFS));
    // No model, or none of the finding's: the first 100 in order.
    expect(capFindingRefs(all, new Set()).refs).toEqual(others.slice(0, MAX_FINDING_REFS));
    expect(capFindingRefs(all, new Set(['a/b'])).refs).toEqual(others.slice(0, MAX_FINDING_REFS));
    // Within the bound the finding stays as it is, in its order.
    const within: Finding = { ...finding(3), refs: ['m/k#A', 'z/v#V', 'z/w#W'] };
    expect(capFindingRefs(within, new Set(['z/v']))).toBe(within);
  });

  it('lists every ref of the model of an answer about its findings, then the others', () => {
    // Owner decision of 2026-12-09: 600 ends of m/k and one of z/v (last in order).
    const all: Finding = { ...finding(600), refs: [...finding(600).refs, 'z/v#V'] };
    const own = finding(600).refs;
    // The model of 600 ends: all of them (capFindingRefs listed its first 100), no other.
    expect(capFindingRefsForModel(all, 'm/k')).toEqual({
      kind: 'name-fan-out',
      refs: own,
      refCount: 601,
      detail: 'zu viele Paare',
    });
    expect(Finding.parse(capFindingRefsForModel(all, 'm/k'))).toEqual(
      capFindingRefsForModel(all, 'm/k'),
    );
    // The model of one end: it, then the others' first refs up to the bound, as capFindingRefs.
    expect(capFindingRefsForModel(all, 'z/v')).toEqual(capFindingRefs(all, new Set(['z/v'])));
    expect(capFindingRefsForModel(all, 'z/v').refs).toEqual([
      'z/v#V',
      ...own.slice(0, MAX_FINDING_REFS - 1),
    ]);
    // A key that is a prefix of another (m/k of m/kk) takes only its own refs.
    const prefixed: Finding = {
      ...finding(150),
      refs: [...finding(150).refs.map((r) => r.replace('m/k#', 'm/kk#') as typeof r), 'm/k#A'],
    };
    expect(capFindingRefsForModel(prefixed, 'm/k').refs).toEqual([
      'm/k#A',
      ...prefixed.refs.slice(0, MAX_FINDING_REFS - 1),
    ]);
    // Every ref the model's: all of them, without a count; none: the first 100.
    const mine = finding(150);
    expect(capFindingRefsForModel(mine, 'm/k')).toEqual(mine);
    expect(capFindingRefsForModel(mine, 'm/k')).not.toHaveProperty('refCount');
    expect(capFindingRefsForModel(all, 'a/b')).toEqual(capFindingRefs(all));
    // Within the bound the finding stays as it is.
    const within = finding(MAX_FINDING_REFS);
    expect(capFindingRefsForModel(within, 'z/v')).toBe(within);
  });

  it('accepts a count only above the bound', () => {
    expect(Finding.safeParse({ ...finding(1), refCount: MAX_FINDING_REFS }).success).toBe(false);
    expect(Finding.safeParse({ ...finding(1), refCount: MAX_FINDING_REFS + 1 }).success).toBe(true);
  });
});

describe('problems', () => {
  it('builds RFC 9457 problems', () => {
    const p = createProblem('not-found', 'no such model', { status: 200, reviewUrl: 'x' });
    expect(p).toEqual({
      type: 'urn:analyzr:problem:not-found',
      title: 'Not found',
      status: 404,
      code: 'not-found',
      detail: 'no such model',
      reviewUrl: 'x',
    });
    expect(ApiProblem.safeParse(p).success).toBe(true);
    expect(problemType('lease-lost')).toBe('urn:analyzr:problem:lease-lost');
    expect(PROBLEMS['human-decision-required'].status).toBe(403);
  });
});

describe('openapi', () => {
  const doc = buildOpenApiDocument({ version: '1.2.3', serverUrl: 'http://127.0.0.1:7400' });

  it('is an OpenAPI 3.1 document with every route', () => {
    expect(doc.openapi).toBe('3.1.0');
    expect(doc.info.version).toBe('1.2.3');
    expect(doc.servers).toEqual([{ url: 'http://127.0.0.1:7400' }]);
    const operationIds = Object.values(doc.paths ?? {}).flatMap((item) =>
      ['get', 'put', 'post', 'delete', 'patch']
        .map((m) => (item as Record<string, { operationId?: string } | undefined>)[m]?.operationId)
        .filter((id): id is string => id !== undefined),
    );
    expect(operationIds.sort()).toEqual(Object.keys(apiRoutes).sort());
    expect(doc.paths?.['/api/v1/projects/{project}/models/by-key/{key}']?.put).toBeDefined();
  });

  it('names the shared schemas as components', () => {
    const schemas = Object.keys(doc.components?.schemas ?? {});
    for (const name of [
      'Project',
      'ProjectSummary',
      'Model',
      'ModelStage',
      'Relation',
      'Fact',
      'Candidate',
      'ApiProblem',
      'Ref',
    ]) {
      expect(schemas, name).toContain(name);
    }
  });

  it('is deterministic', () => {
    expect(
      JSON.stringify(
        buildOpenApiDocument({ version: '1.2.3', serverUrl: 'http://127.0.0.1:7400' }),
      ),
    ).toBe(JSON.stringify(doc));
  });
});

describe('openapi problem responses', () => {
  const doc = buildOpenApiDocument();
  type Operation = {
    parameters?: unknown[];
    requestBody?: unknown;
    responses?: Record<string, unknown>;
  };
  const operations: Array<[string, Operation]> = [];
  for (const [path, item] of Object.entries(doc.paths ?? {})) {
    for (const method of ['get', 'put', 'post', 'delete', 'patch'] as const) {
      const op = (item as Partial<Record<string, Operation>>)[method];
      if (op) operations.push([`${method.toUpperCase()} ${path}`, op]);
    }
  }

  it('declares 422 on every route with params, query or a body (the server validates them)', () => {
    const missing = operations
      .filter(([, op]) => (op.parameters?.length ?? 0) > 0 || op.requestBody !== undefined)
      .filter(([, op]) => op.responses?.['422'] === undefined)
      .map(([name]) => name);
    expect(missing).toEqual([]);
  });

  it('declares 415 where the server checks the media type of the body', () => {
    for (const name of ['putModelByKey', 'importModels', 'createSession'] as const) {
      expect(Object.keys(apiRoutes[name].responses), name).toContain('415');
    }
  });

  it('declares 403 insufficient-scope on listProjects (a token without analyzr:read)', () => {
    expect(Object.keys(apiRoutes.listProjects.responses)).toEqual(['200', '401', '403', '422']);
  });

  it('declares the project summary as a read route (UX9: REST only, every member)', () => {
    expect(apiRoutes.getProjectSummary).toMatchObject({
      method: 'get',
      path: '/api/v1/projects/{project}/summary',
    });
    expect(Object.keys(apiRoutes.getProjectSummary.responses)).toEqual([
      '200',
      '401',
      '403',
      '404',
      '422',
    ]);
  });
});

describe('process network routes (M5 §3.5)', () => {
  const doc = buildOpenApiDocument();
  const network = [
    ['getProcessNetwork', '/api/v1/projects/{project}/network'],
    ['getNetworkImpact', '/api/v1/projects/{project}/network/impact'],
    ['traceNetworkPaths', '/api/v1/projects/{project}/network/paths'],
  ] as const;

  it('declares three reads with READ_PROBLEMS, a 304 and the ETag', () => {
    for (const [id, path] of network) {
      expect(apiRoutes[id], id).toMatchObject({ method: 'get', path, operationId: id });
      expect(Object.keys(apiRoutes[id].responses), id).toEqual([
        '200',
        '304',
        '401',
        '403',
        '404',
        '422',
      ]);
      const ok = doc.paths?.[path]?.get?.responses?.['200'] as
        { headers?: Record<string, unknown> } | undefined;
      expect(Object.keys(ok?.headers ?? {}), id).toEqual(['ETag', 'Cache-Control']);
      const names = (doc.paths?.[path]?.get?.parameters ?? []).map((p) =>
        'name' in p ? p.name : '',
      );
      expect(names, id).toContain('if-none-match');
    }
  });

  it('reads the queries with their defaults and bounds', () => {
    expect(NetworkImpactQuery.parse({ process: 'a#P' })).toEqual({
      process: 'a#P',
      direction: 'dependents',
      depth: DEFAULT_IMPACT_DEPTH,
      include: 'open',
    });
    expect(NetworkImpactQuery.parse({ process: 'a#P', depth: '10' }).depth).toBe(MAX_IMPACT_DEPTH);
    for (const depth of ['0', '11', '2.5', 'x']) {
      expect(NetworkImpactQuery.safeParse({ process: 'a#P', depth }).success, depth).toBe(false);
    }
    expect(NetworkImpactQuery.safeParse({ process: 'a' }).success).toBe(false);
    expect(NetworkImpactQuery.safeParse({ process: 'a#P', direction: 'up' }).success).toBe(false);
    expect(NetworkPathsQuery.parse({ from: 'a#P', to: 'b#Q' })).toEqual({
      from: 'a#P',
      to: 'b#Q',
      maxHops: DEFAULT_MAX_HOPS,
      include: 'open',
    });
    for (const maxHops of ['0', '11']) {
      expect(NetworkPathsQuery.safeParse({ from: 'a#P', to: 'b#Q', maxHops }).success).toBe(false);
    }
    expect(NetworkPathsQuery.safeParse({ from: 'a#P', to: 'b#Q', include: 'all' }).success).toBe(
      false,
    );
    expect(NetworkQuery.parse({})).toEqual({});
    expect(NetworkQuery.safeParse({ focus: '#P' }).success).toBe(false);
  });

  it('bounds every array and string of the answers', () => {
    const schemas = doc.components?.schemas ?? {};
    const unbounded: string[] = [];
    const walk = (schema: unknown, at: string): void => {
      if (schema === null || typeof schema !== 'object') return;
      const s = schema as Record<string, unknown>;
      if (s.type === 'array' && s.maxItems === undefined) unbounded.push(at);
      if (
        s.type === 'string' &&
        s.maxLength === undefined &&
        s.enum === undefined &&
        s.pattern === undefined
      )
        unbounded.push(at);
      for (const [key, value] of Object.entries(s)) {
        if (key === '$ref' && typeof value === 'string') continue;
        walk(value, `${at}.${key}`);
      }
    };
    // Every component the network contract adds (each schema of it with an id), each walked on
    // its own, so a `$ref` between them needs no following.
    const ids = Object.values(networkContract).flatMap((value) => {
      const id = value instanceof z.ZodType ? value.meta()?.id : undefined;
      return typeof id === 'string' ? [id] : [];
    });
    // `NetworkOpenEndKind` only names the keys of `byKind`, so the document inlines it.
    expect(ids.filter((id) => schemas[id] === undefined)).toEqual(['NetworkOpenEndKind']);
    expect(ids.length).toBe(21);
    for (const name of ids) walk(schemas[name], name);
    expect(unbounded).toEqual([]);
  });
});

describe('read-only demo (owner decision 20)', () => {
  const routes = Object.values(apiRoutes);
  const descriptionOf403 = (route: (typeof routes)[number]): string | undefined =>
    (route.responses as Record<string, { description: string } | undefined>)['403']?.description;

  it('has the problem code demo-readonly (403)', () => {
    expect(PROBLEMS['demo-readonly']).toEqual({ status: 403, title: 'Read-only demo' });
    expect(createProblem('demo-readonly').type).toBe('urn:analyzr:problem:demo-readonly');
  });

  it('documents demo-readonly on every write route except the session routes', () => {
    const exempt: readonly string[] = DEMO_WRITE_EXEMPT_OPERATIONS;
    const safe: readonly string[] = DEMO_SAFE_METHODS;
    const writes = routes.filter((r) => !safe.includes(r.method));
    expect(writes.length).toBeGreaterThan(20);
    for (const route of writes) {
      const documented = descriptionOf403(route)?.includes('`demo-readonly`') === true;
      expect(documented, route.operationId).toBe(!exempt.includes(route.operationId));
    }
    expect(exempt.every((id) => routes.some((r) => r.operationId === id))).toBe(true);
  });

  it('documents it on no read route and keeps the other problems of a merged 403', () => {
    for (const route of routes.filter((r) => r.method === 'get')) {
      expect(descriptionOf403(route) ?? '', route.operationId).not.toContain('demo-readonly');
    }
    expect(descriptionOf403(apiRoutes.decideRelation)).toBe(
      'Problem: `insufficient-scope`, `human-decision-required`, `forbidden`, `demo-readonly`',
    );
    // The responses keep their status order.
    expect(Object.keys(apiRoutes.createProject.responses)).toEqual([
      '201',
      '401',
      '403',
      '409',
      '422',
    ]);
  });

  it('reports the demo in Health only when it is one', () => {
    const local = { status: 'ok', version: '1', db: 'ok' };
    expect(Health.parse(local)).toEqual(local);
    expect(Health.parse({ ...local, demo: 'readonly' }).demo).toBe('readonly');
    expect(Health.safeParse({ ...local, demo: 'writable' }).success).toBe(false);
  });

  it('carries the demo operator’s legal links as absolute https URLs only', () => {
    const demo = { status: 'ok', version: '1', db: 'ok', demo: 'readonly' } as const;
    const links = {
      imprintUrl: 'https://example.org/impressum',
      privacyUrl: 'https://example.org/datenschutz/',
    };
    expect(Health.parse({ ...demo, ...links })).toEqual({ ...demo, ...links });
    expect(Health.parse({ ...demo, imprintUrl: links.imprintUrl })).toEqual({
      ...demo,
      imprintUrl: links.imprintUrl,
    });
    for (const bad of [
      'http://example.org/impressum',
      'javascript:alert(1)',
      '/impressum',
      '',
      `https://example.org/${'x'.repeat(MAX_DEMO_LINK_LENGTH)}`,
    ]) {
      expect(Health.safeParse({ ...demo, imprintUrl: bad }).success, bad).toBe(false);
      expect(Health.safeParse({ ...demo, privacyUrl: bad }).success, bad).toBe(false);
    }
  });
});

describe('project summary (UX9)', () => {
  it('carries the latest change and three counts, never negative', () => {
    const summary = {
      lastEventAt: '2026-10-19T08:00:00.000Z',
      reviewItems: 48,
      openPlacements: 29,
      ask: 21,
      pairsToJudge: 7300,
    };
    expect(ProjectSummary.parse(summary)).toEqual(summary);
    expect(ProjectSummary.safeParse({ ...summary, ask: -1 }).success).toBe(false);
    expect(ProjectSummary.safeParse({ ...summary, reviewItems: 1.5 }).success).toBe(false);
    expect(ProjectSummary.safeParse({ ...summary, lastEventAt: 'gestern' }).success).toBe(false);
  });

  it('carries the pairs the waiting relations tasks will judge, required and never negative (S2b follow-up step 3b)', () => {
    const summary = {
      lastEventAt: '2026-10-19T08:00:00.000Z',
      reviewItems: 0,
      openPlacements: 0,
      ask: 0,
      pairsToJudge: 0,
    };
    expect(ProjectSummary.parse(summary)).toEqual(summary);
    const { pairsToJudge: _pairs, ...without } = summary;
    expect(ProjectSummary.safeParse(without).success).toBe(false);
    expect(ProjectSummary.safeParse({ ...summary, pairsToJudge: -1 }).success).toBe(false);
    expect(ProjectSummary.safeParse({ ...summary, pairsToJudge: 2.5 }).success).toBe(false);
  });

  it('leaves Project (MCP list_projects) as it was', () => {
    expect(Object.keys(Project.shape).sort()).toEqual([
      'createdAt',
      'id',
      'key',
      'lastSeq',
      'name',
      'role',
    ]);
  });
});

describe('input validation', () => {
  it('takes a project id or key as project ref, nothing else', () => {
    for (const ok of ['nordwind-handel', 'a', 'prj_01J9Z3N4X5Q6R7S8T9V0W1X2Y3']) {
      expect(ProjectRef.safeParse(ok).success, ok).toBe(true);
    }
    for (const bad of ['', '\u0000', 'Nordwind', 'a b', 'a/b', '../x', 'prj_x', 'x'.repeat(65)]) {
      expect(ProjectRef.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('rejects control characters in names people type', () => {
    expect(CreateProjectBody.safeParse({ key: 'a', name: 'Nord\u0000wind' }).success).toBe(false);
    expect(CreateProjectBody.safeParse({ key: 'a', name: 'Nordwind Handel' }).success).toBe(true);
    expect(CreateAgentTokenBody.safeParse({ name: 'claude\n' }).success).toBe(false);
  });

  it('checks element ids like formatRef', () => {
    expect(isElementId('Event_1')).toBe(true);
    expect(isElementId('Ereignis_Zahlung_ü')).toBe(true);
    expect(isElementId('1abc')).toBe(false);
    expect(isElementId('a\u0000b')).toBe(false);
    expect(isElementId('a'.repeat(256))).toBe(false);
  });
});

describe('openapi nullability', () => {
  const doc = buildOpenApiDocument();
  const schemas = (doc.components?.schemas ?? {}) as Record<
    string,
    { properties?: Record<string, unknown> }
  >;

  it('keeps null on nullable references (anyOf with type null)', () => {
    const nullRef = (schema: string, prop: string) => schemas[schema]?.properties?.[prop];
    for (const [schema, prop] of [
      ['Fact', 'processId'],
      ['Fact', 'eventDef'],
      ['AgentToken', 'revokedAt'],
      ['ModelPage', 'nextCursor'],
      ['ImportFileOutcome', 'problem'],
    ] as const) {
      expect(nullRef(schema, prop), `${schema}.${prop}`).toMatchObject({
        anyOf: expect.arrayContaining([{ type: 'null' }]) as unknown,
      });
    }
  });

  it('never emits allOf (the lossy form of .nullable() on named schemas)', () => {
    expect(JSON.stringify(doc)).not.toContain('"allOf"');
  });
});

describe('local owner key', () => {
  it('has a recognizable shape', () => {
    expect(OWNER_KEY_PATTERN.test(`analyzr_ok_${'A'.repeat(42)}-`)).toBe(true);
    expect(OWNER_KEY_PATTERN.test(`analyzr_ok_${'A'.repeat(42)}`)).toBe(false);
    expect(OWNER_KEY_PATTERN.test(`analyzr_at_${'A'.repeat(43)}`)).toBe(false);
  });

  it('defaults to the XDG state directory', () => {
    expect(defaultOwnerKeyFile({}, '/home/ada')).toBe('/home/ada/.local/state/analyzr/owner-key');
    expect(defaultOwnerKeyFile({ XDG_STATE_HOME: '/var/state/' }, '/home/ada')).toBe(
      '/var/state/analyzr/owner-key',
    );
    // Relative or empty XDG paths are invalid and ignored (XDG base directory spec).
    expect(defaultOwnerKeyFile({ XDG_STATE_HOME: 'state' }, '/home/ada/')).toBe(
      '/home/ada/.local/state/analyzr/owner-key',
    );
    expect(defaultOwnerKeyFile({ XDG_STATE_HOME: '' }, '/home/ada')).toBe(
      '/home/ada/.local/state/analyzr/owner-key',
    );
    // Trailing `/` and `\` go, in any mix.
    expect(defaultOwnerKeyFile({}, 'C:\\Users\\ada\\/')).toBe(
      'C:\\Users\\ada/.local/state/analyzr/owner-key',
    );
    expect(defaultOwnerKeyFile({ XDG_STATE_HOME: '/var/state\\//' }, '/home/ada')).toBe(
      '/var/state/analyzr/owner-key',
    );
  });

  // `/[\\/]+$/` took about 6.5 s per pass on a run of 100,000 slashes that does not end the
  // value (CodeQL js/polynomial-redos); HOME and XDG_STATE_HOME are the caller's to set. (CPU
  // time, the fastest of up to three tries: test/linear-time.ts; a few milliseconds alone)
  it('reads a long run of slashes in linear time', () => {
    const run = '/'.repeat(100_000);
    const [home, xdg, both] = within(500, () => [
      defaultOwnerKeyFile({}, `${run}x`),
      defaultOwnerKeyFile({ XDG_STATE_HOME: `/${run}x` }, '/home/ada'),
      defaultOwnerKeyFile({}, `${run}\\x${run}`),
    ]);
    expect(home).toBe(`${run}x/.local/state/analyzr/owner-key`);
    expect(xdg).toBe(`/${run}x/analyzr/owner-key`);
    expect(both).toBe(`${run}\\x/.local/state/analyzr/owner-key`);
  });
});

describe('pipeline and review contracts (M2)', () => {
  it('lists every invalid reason as a per-item outcome', () => {
    expect(ProposalOutcome.options).toEqual([
      'applied',
      'duplicate',
      'suppressed',
      'reopened',
      ...INVALID_REASONS.map((r) => `invalid:${r}`),
    ]);
  });

  it('checks a submission’s shape only; the limits are per item', () => {
    const base = {
      leaseToken: 'analyzr_lt_x',
      submissionId: '6f1e1a4e-4b7a-4c8e-9f5a-1d2c3b4a5f60',
      procedure: { id: 'analyzr-relations', version: '0.0.1' },
      relations: [
        { type: 'manual', from: 'x', to: 'y', confidence: 7, rationale: 'r'.repeat(5000) },
      ],
    };
    const parsed = SubmitAnalysisBody.parse(base);
    expect(parsed).toMatchObject({ llmModel: null, noLinks: [], summary: null, costUsd: null });
    expect(parsed.relations[0]).toMatchObject({ evidence: [], question: null });
    expect(SubmitAnalysisBody.safeParse({ ...base, submissionId: 'nope' }).success).toBe(false);
    const many = Array.from({ length: MAX_SUBMISSION_RELATIONS + 1 }, () => base.relations[0]);
    expect(SubmitAnalysisBody.safeParse({ ...base, relations: many }).success).toBe(false);
    expect(SubmitAnalysisBody.safeParse({ ...base, summary: 'x'.repeat(501) }).success).toBe(false);
  });

  it('validates decisions by verdict', () => {
    const ok = [
      { verdict: 'accept' },
      { verdict: 'reject', reason: 'falsch' },
      { verdict: 'hold', note: 'klären', question: 'wer?', label: 'Finanzen' },
      { verdict: 'correct', from: 'a/b#X', to: 'c/d#Y', note: 'anders' },
    ];
    for (const body of ok)
      expect(DecisionBody.safeParse(body).success, JSON.stringify(body)).toBe(true);
    const bad = [
      { verdict: 'reject' },
      { verdict: 'reject', reason: '  ' },
      { verdict: 'hold' },
      { verdict: 'correct', from: 'a/b#X', note: 'x' },
      { verdict: 'accept', version: 0 },
      { verdict: 'undecided' },
    ];
    for (const body of bad)
      expect(DecisionBody.safeParse(body).success, JSON.stringify(body)).toBe(false);
  });

  it('needs reasons and notes in bulk decisions, and ids with versions', () => {
    const items = [{ id: 'rel_01J9Z3N4X5Q6R7S8T9V0W1X2Y3', version: 2 }];
    expect(BulkDecisionBody.safeParse({ verdict: 'accept', items, expectedCount: 1 }).success).toBe(
      true,
    );
    expect(BulkDecisionBody.safeParse({ verdict: 'reject', items, expectedCount: 1 }).success).toBe(
      false,
    );
    expect(BulkDecisionBody.safeParse({ verdict: 'hold', items, expectedCount: 1 }).success).toBe(
      false,
    );
    expect(
      BulkDecisionBody.safeParse({ verdict: 'accept', question: 'q', items, expectedCount: 1 })
        .success,
    ).toBe(false);
    expect(
      BulkDecisionBody.safeParse({ verdict: 'accept', items: [], expectedCount: 1 }).success,
    ).toBe(false);
  });

  it('refuses control characters other than tab and line breaks in free text', () => {
    expect(hasControlCharacters('Zeile 1\nZeile 2\tTab\r\n')).toBe(false);
    for (const c of ['\u0000', '\u0007', '\u001b', '\u007f', '\u0085']) {
      expect(hasControlCharacters(`a${c}b`), JSON.stringify(c)).toBe(true);
    }
    const nul = 'a\u0000b';
    for (const body of [
      { verdict: 'reject', reason: nul },
      { verdict: 'hold', note: nul },
      { verdict: 'hold', note: 'ok', label: nul },
      { verdict: 'accept', note: nul },
    ]) {
      expect(DecisionBody.safeParse(body).success, JSON.stringify(body)).toBe(false);
    }
    expect(DecisionBody.safeParse({ verdict: 'reject', reason: 'a\nb' }).success).toBe(true);
    const submission = {
      leaseToken: 'analyzr_lt_x',
      submissionId: '6f1e1a4e-4b7a-4c8e-9f5a-1d2c3b4a5f60',
      procedure: { id: 'analyzr-relations', version: '0.0.1' },
      relations: [],
    };
    // Items are checked one by one on the server (invalid:control-characters) …
    expect(
      SubmitAnalysisBody.safeParse({
        ...submission,
        relations: [{ type: 'message', from: 'a', to: 'b', confidence: 1, rationale: nul }],
      }).success,
    ).toBe(true);
    // … the declared procedure and model are names.
    expect(SubmitAnalysisBody.safeParse({ ...submission, llmModel: nul }).success).toBe(false);
    expect(
      SubmitAnalysisBody.safeParse({ ...submission, procedure: { id: 'p\n', version: '1' } })
        .success,
    ).toBe(false);
    expect(ReleaseAnalysisBody.safeParse({ leaseToken: 'x', reason: nul }).success).toBe(false);
    expect(NoteBody.safeParse({ text: nul }).success).toBe(false);
  });

  it('requeues either named models or all', () => {
    expect(RequeueBody.safeParse({ all: true }).success).toBe(true);
    expect(RequeueBody.safeParse({ modelKeys: ['a/b'] }).success).toBe(true);
    expect(RequeueBody.safeParse({}).success).toBe(false);
    expect(RequeueBody.safeParse({ all: true, modelKeys: ['a/b'] }).success).toBe(false);
  });

  it('builds review paths', () => {
    expect(reviewPath('nordwind-handel')).toBe('/projects/nordwind-handel/review');
    expect(reviewPath('p', 'rel_1')).toBe('/projects/p/review/rel_1');
  });

  it('documents the request limits of owner decision 39: 429 per caller, 503 for a full parse queue, both with Retry-After', () => {
    const paths = buildOpenApiDocument().paths ?? {};
    const limited = {
      putModelByKey: paths['/api/v1/projects/{project}/models/by-key/{key}']?.put,
      importModels: paths['/api/v1/projects/{project}/imports']?.post,
      deleteModel: paths['/api/v1/projects/{project}/models/{model}']?.delete,
      getAmendable:
        paths['/api/v1/projects/{project}/models/{model}/elements/{elementId}/amendable']?.get,
      amendModel: paths['/api/v1/projects/{project}/models/{model}/amendments']?.post,
      withdrawModelAmendments:
        paths['/api/v1/projects/{project}/models/{model}/amendments/withdrawal']?.post,
      withdrawAmendment:
        paths['/api/v1/projects/{project}/amendments/{amendment}/withdrawal']?.post,
      exportAmendments: paths['/api/v1/projects/{project}/amendments/export']?.get,
      createValueChain: paths['/api/v1/projects/{project}/value-chains']?.post,
      putValueChainContent: paths['/api/v1/projects/{project}/value-chains/{key}/content']?.put,
      deleteValueChain: paths['/api/v1/projects/{project}/value-chains/{key}']?.delete,
    };
    const parsing = new Set([
      'putModelByKey',
      'importModels',
      'getAmendable',
      'amendModel',
      'withdrawModelAmendments',
      'withdrawAmendment',
      'exportAmendments',
    ]);
    for (const [name, op] of Object.entries(limited)) {
      const r429 = op?.responses?.['429'] as { description?: string; headers?: object } | undefined;
      expect(r429?.description, name).toMatch(/`too-many-requests`/);
      expect(Object.keys(r429?.headers ?? {}), name).toEqual(['Retry-After']);
      expect(op?.description, name).toContain(
        `at most ${MAX_CALLER_REQUESTS} parse-heavy requests`,
      );
      expect(op?.description, name).toContain(`reason: ${CALLER_LIMIT_REASON}`);
      if (!parsing.has(name)) {
        expect(op?.responses?.['503'], name).toBeUndefined();
        continue;
      }
      const r503 = op?.responses?.['503'] as { description?: string; headers?: object } | undefined;
      expect(r503?.description, name).toMatch(/`server-busy`/);
      expect(Object.keys(r503?.headers ?? {}), name).toEqual(['Retry-After']);
      expect(op?.description, name).toContain(`reason: ${PARSE_QUEUE_FULL_REASON}`);
    }
    // every 503 the contracts declare says when to try again, the candidate pass's too
    const answer = paths['/api/v1/projects/{project}/open-questions/{question}/answers']?.post;
    expect(Object.keys((answer?.responses?.['503'] as { headers?: object }).headers ?? {})).toEqual(
      ['Retry-After'],
    );
    // a write read twice with changed amendments answers 409
    for (const name of [
      'putModelByKey',
      'importModels',
      'withdrawModelAmendments',
      'withdrawAmendment',
    ] as const) {
      expect(JSON.stringify(limited[name]?.responses?.['409']), name).toMatch(/`conflict`/);
      expect(limited[name]?.description, name).toMatch(/read once more.*409 `conflict`/);
      // a dry run reads again instead (blind review 17)
      expect(limited[name]?.description, name).toContain(
        'A dry run writes nothing and reads again instead of answering 409',
      );
    }
    // the reads read again, never 409, and past their readings 503 (blind review 17)
    for (const name of ['getAmendable', 'exportAmendments'] as const) {
      expect(limited[name]?.responses?.['409'], name).toBeUndefined();
      expect(limited[name]?.description, name).toContain('it is read again');
      expect(limited[name]?.description, name).toContain(`reason: ${MODEL_CHANGING_REASON}`);
      expect(limited[name]?.description, name).toContain(
        'only once they start reading BPMN themselves',
      );
    }
    // the limit after the capacity (the owner's „Limit nach Kapazität“)
    expect(limited.putModelByKey?.description).toContain('2 with one worker');
    // a part whose header block is past 16 KiB: 422 (blind review 17)
    expect(limited.importModels?.description).toContain(
      'a part whose header block has more than 16 KiB',
    );
    expect(JSON.stringify(limited.importModels?.responses?.['422'])).toMatch(/`validation-failed`/);
    expect(PROBLEMS['too-many-requests']).toEqual({ status: 429, title: 'Too many requests' });
    expect(RETRY_AFTER_CODES).toEqual(['too-many-requests', 'server-busy']);
  });

  it('says a 429 or 503 in German with its Retry-After, and nothing for another status', () => {
    expect(retryAfterNotice(429, '2')).toBe(
      'Du hast schon so viele Anfragen gleichzeitig an analyzr laufen, wie analyzr einem Aufrufer erlaubt; geändert wurde nichts. Versuch es in 2 s noch einmal (Retry-After).',
    );
    expect(retryAfterNotice(503, ' 5 ')).toBe(
      'analyzr ist gerade ausgelastet; geändert wurde nichts. Versuch es in 5 s noch einmal (Retry-After).',
    );
    // no or an unreadable header (an HTTP date): no seconds
    for (const header of [null, '', '0', 'Wed, 21 Oct 2026 07:28:00 GMT', '-1', '1.5']) {
      expect(retryAfterNotice(503, header), String(header)).toBe(
        'analyzr ist gerade ausgelastet; geändert wurde nichts. Versuch es gleich noch einmal.',
      );
    }
    for (const status of [400, 409, 422, 500, 502])
      expect(retryAfterNotice(status, '2')).toBeNull();
    // its parts, for a message of its own (the CLI's partial import, blind review 17)
    expect(retryAfterReason(503)).toBe('analyzr ist gerade ausgelastet');
    expect(retryAfterReason(500)).toBeNull();
    expect(retryAfterSeconds(' 7 ')).toBe(7);
    expect(retryAfterSeconds('0')).toBeNull();
    expect(retryAfterSeconds(null)).toBeNull();
  });

  it("documents 422 bpmn-invalid on the amendment routes, which read the model's stored bytes again", () => {
    const paths = buildOpenApiDocument().paths ?? {};
    for (const op of [
      paths['/api/v1/projects/{project}/models/{model}/elements/{elementId}/amendable']?.get,
      paths['/api/v1/projects/{project}/models/{model}/amendments']?.post,
      paths['/api/v1/projects/{project}/models/{model}/amendments/withdrawal']?.post,
      paths['/api/v1/projects/{project}/amendments/{amendment}/withdrawal']?.post,
    ]) {
      expect(JSON.stringify(op?.responses?.['422']), op?.operationId).toMatch(/`bpmn-invalid`/);
      expect(op?.description, op?.operationId).toMatch(/422 `bpmn-invalid`.*`reason`/);
      // the busy server's backstop and the refused step, by which a client names the remedy
      expect(op?.description, op?.operationId).toMatch(/`server-busy`/);
      for (const step of ['read-stored', 'apply-amendments'])
        expect(op?.description, op?.operationId).toContain(`\`${step}\``);
      // the CLI's withdrawal of all, as it runs (its project is required)
      expect(op?.description, op?.operationId).toContain(
        '`analyzr amendments withdraw --model <key> -p <project>`',
      );
    }
    expect(BPMN_REFUSAL_STEPS).toEqual(['read-upload', 'read-stored', 'apply-amendments']);
  });

  it('documents the pipeline and review routes with their problems', () => {
    const doc = buildOpenApiDocument();
    const submit = doc.paths?.['/api/v1/analyses/{analysis}/submission']?.post;
    expect(Object.keys(submit?.responses ?? {})).toEqual([
      '200',
      '401',
      '403',
      '404',
      '409',
      '413',
      '422',
    ]);
    expect(JSON.stringify(submit?.responses?.['409'])).toMatch(
      /lease-lost.*task-cancelled.*already-submitted/,
    );
    const decision = doc.paths?.['/api/v1/projects/{project}/relations/{relation}/decision']?.post;
    expect(JSON.stringify(decision?.responses?.['403'])).toMatch(/human-decision-required/);
    expect(Object.keys(decision?.responses ?? {})).toContain('412');
    const schemas = doc.components?.schemas ?? {};
    for (const name of [
      'ClaimInput',
      'ClaimCandidate',
      'ClaimJudged',
      'ClaimSkip',
      'ClaimAgain',
      'NoLinkOutcome',
      'RelationNoLink',
      'SubmissionNoLinks',
      'GapItem',
      'SubmissionGaps',
      'UncoveredPairs',
      'ClaimPartnerProcess',
      'Finding',
      'Engine',
      'RelationProvenance',
      'RelationAssertion',
    ]) {
      expect(Object.keys(schemas), name).toContain(name);
    }
    expect(
      (schemas as Record<string, { properties?: Record<string, unknown> }>)['Model']?.properties?.[
        'engine'
      ],
    ).toMatchObject({
      anyOf: expect.arrayContaining([{ type: 'null' }]) as unknown,
    });
  });
});

describe('claim input (analyzr-claim/1)', () => {
  const base = {
    format: 'analyzr-claim/1',
    model: {
      key: 'a/m',
      name: null,
      revisionId: 'rev_01J9Z3N4X5Q6R7S8T9V0W1X2Y3',
      rev: 1,
      engine: null,
      processes: [{ processId: 'P', name: null, participantName: null }],
    },
    facts: [{ ref: 'a/m#E', kind: 'msg_throw', eventDef: 'message', label: 'E', process: 'P' }],
    candidates: [['message', 'a/m#E', 'b/n#C', 'compatible', 0.5]],
    partners: { 'b/n#C': { kind: 'msg_catch', label: 'C', process: 'b/n#Q' } },
    relations: [],
  };

  it('still parses an input without the later additions', () => {
    expect(ClaimInput.parse(base)).toEqual(base);
  });

  it('takes message-flow ends, partner and process documentation, and findings', () => {
    const input = {
      ...base,
      facts: [
        ...base.facts,
        { ref: 'a/m#F', kind: 'message_flow', label: '', from: 'a/m#E', to: 'a/m#Pool' },
      ],
      partners: { 'b/n#C': { ...base.partners['b/n#C'], doc: 'Wartet.' } },
      partnerProcesses: { 'b/n#Q': { name: 'Q', doc: 'Prozess Q.' }, 'c/o#R': {} },
      findings: [{ kind: 'dangling-throw', refs: ['a/m#E'], detail: 'nobody catches E' }],
    };
    expect(ClaimInput.parse(input)).toEqual(input);
    const bad = (extra: object) => ClaimInput.safeParse({ ...base, ...extra }).success;
    expect(bad({ facts: [{ ...base.facts[0], from: 'not a ref' }] })).toBe(false);
    expect(bad({ partnerProcesses: { 'b/n#Q': { name: 1 } } })).toBe(false);
    expect(bad({ findings: [{ kind: 'dangling-throw', refs: [], detail: '' }] })).toBe(false);
  });

  it('takes the current judgements and the skipped pairs (judge each pair once)', () => {
    const input = {
      ...base,
      judged: [
        { relation: 'rel_01J9Z3N4X5Q6R7S8T9V0W1X2Y3', origin: 'b/n', by: 'agent:x', mine: true },
        {
          type: 'message',
          from: 'a/m#E',
          to: 'b/n#C',
          origin: 'a/m',
          by: 'agent:y',
          reason: 'no-evidence: nein',
        },
      ],
      skip: [{ type: 'message', from: 'a/m#E', to: 'c/o#T', model: 'c/o', reason: 'claimed' }],
    };
    expect(ClaimInput.parse(input)).toEqual(input);
    const bad = (extra: object) => ClaimInput.safeParse({ ...base, ...extra }).success;
    expect(bad({ judged: [{ relation: 'rel_x', origin: 'b/n', by: 'agent:x' }] })).toBe(false);
    expect(bad({ judged: [{ ...input.judged[0], mine: false }] })).toBe(false);
    expect(bad({ skip: [{ ...input.skip[0], reason: 'later' }] })).toBe(false);
    expect(bad({ skip: [{ ...input.skip[0], type: 'manual' }] })).toBe(false);
  });
});

describe('no-links and submission results (judge each pair once)', () => {
  it('takes an optional type, checked per item', () => {
    expect(NoLinkItem.parse({ from: 'x', to: 'y' })).toEqual({ from: 'x', to: 'y', reason: '' });
    expect(NoLinkItem.parse({ type: 'manual', from: 'x', to: 'y', reason: 'r' })).toMatchObject({
      type: 'manual',
    });
    expect(NoLinkItem.safeParse({ type: 'x'.repeat(31), from: 'x', to: 'y' }).success).toBe(false);
  });

  it('lists every no-link outcome', () => {
    expect(NoLinkOutcome.options).toEqual([
      'stored',
      'duplicate',
      ...NO_LINK_INVALID_REASONS.map((r) => `invalid:${r}`),
    ]);
  });

  it('parses results stored before no-links were validated, and the new fields', () => {
    const old = {
      taskId: 'ana_01J9Z3N4X5Q6R7S8T9V0W1X2Y3',
      submissionId: '6f1e1a4e-4b7a-4c8e-9f5a-1d2c3b4a5f60',
      replayed: true,
      items: [],
      counts: { applied: 0, duplicate: 0, suppressed: 0, reopened: 0, invalid: 0 },
      withdrawn: 0,
    };
    expect(SubmissionResult.parse(old)).toEqual(old);
    const now = {
      ...old,
      noLinks: {
        items: [{ index: 0, result: 'invalid:type-required' }],
        counts: { stored: 0, duplicate: 0, invalid: 1 },
      },
      withdrawnNoLinks: 2,
      uncovered: { count: 1, pairs: [{ type: 'trigger', from: 'a/m#E', to: 'b/n#S' }] },
    };
    expect(SubmissionResult.parse(now)).toEqual(now);
    const pairs = Array.from({ length: MAX_UNCOVERED_PAIRS + 1 }, () => now.uncovered.pairs[0]);
    expect(SubmissionResult.safeParse({ ...now, uncovered: { count: 51, pairs } }).success).toBe(
      false,
    );
  });

  it('gives every relation its live, current no-links', () => {
    const relation = {
      id: 'rel_01J9Z3N4X5Q6R7S8T9V0W1X2Y3',
      type: 'message',
      from: 'a/m#E',
      to: 'b/n#C',
      status: 'proposed',
      endpointState: 'ok',
      tier: 'key',
      confidence: 1,
      version: 2,
      attrs: {},
      source: 'rule',
      provenance: null,
      noLinks: [
        {
          id: 'nlk_01J9Z3N4X5Q6R7S8T9V0W1X2Y3',
          handle: 'agent:x',
          origin: 'b/n',
          reason: 'near-miss: anderes Ereignis',
          at: '2026-10-08T08:00:00.000Z',
        },
      ],
      updatedAt: '2026-10-08T08:00:00.000Z',
    };
    expect(Relation.parse(relation)).toEqual(relation);
    const { noLinks: _noLinks, ...without } = relation;
    expect(Relation.safeParse(without).success).toBe(false);
  });
});

describe('gaps of a submission (M6 §4.6, S7)', () => {
  const base = {
    leaseToken: 't',
    submissionId: '6f1e1a4e-4b7a-4c8e-9f5a-1d2c3b4a5f60',
    procedure: { id: 'analyzr-relations', version: '0.1.13' },
    relations: [],
  };
  const gap = { subject: 'a/m#E', kind: 'missing-partner', text: 'Wer nimmt den Bescheid an?' };

  it('names the eight kinds', () => {
    expect(GAP_KINDS).toEqual([
      'missing-partner',
      'unknown-trigger',
      'unknown-call-target',
      'external-party-unclear',
      'missing-documentation',
      'ambiguous-name',
      'possible-duplicate',
      'other',
    ]);
  });

  it('checks the shape only, so one bad item costs no other', () => {
    const loose = [
      gap,
      { subject: 'kein Ref', kind: 'x'.repeat(200), text: 'x'.repeat(MAX_GAP_TEXT_CHARS + 1) },
      { subject: 'a/m#E', kind: 'other' },
    ];
    const parsed = SubmitAnalysisBody.parse({ ...base, gaps: loose });
    expect(parsed.gaps).toEqual([loose[0], loose[1], { ...loose[2], text: '' }]);
    expect(GapItem.safeParse({ kind: 'other', text: 'x' }).success).toBe(false);
    expect(GapItem.safeParse({ ...gap, text: 'x'.repeat(20_001) }).success).toBe(false);
  });

  it('is optional, takes at most 20, and leaves a body without gaps as it was', () => {
    expect(SubmitAnalysisBody.parse(base)).not.toHaveProperty('gaps');
    expect(SubmitAnalysisBody.parse({ ...base, gaps: [] }).gaps).toEqual([]);
    const many = (n: number) => Array.from({ length: n }, () => gap);
    expect(MAX_SUBMISSION_GAPS).toBe(20);
    expect(SubmitAnalysisBody.safeParse({ ...base, gaps: many(20) }).success).toBe(true);
    expect(SubmitAnalysisBody.safeParse({ ...base, gaps: many(21) }).success).toBe(false);
  });

  it('lists every outcome, and both results take them', () => {
    expect(GapOutcome.options).toEqual([
      'stored',
      'duplicate',
      ...GAP_INVALID_REASONS.map((r) => `invalid:${r}`),
    ]);
    const counts = { applied: 0, duplicate: 0, suppressed: 0, reopened: 0, invalid: 0 };
    const ids = {
      taskId: 'ana_01J9Z3N4X5Q6R7S8T9V0W1X2Y3',
      submissionId: base.submissionId,
      replayed: false,
      withdrawn: 0,
    };
    const relations = { ...ids, items: [], counts };
    const placement = {
      ...ids,
      kind: 'placement',
      placements: { items: [], counts },
      unsure: { items: [], counts: { stored: 0, duplicate: 0, invalid: 0 } },
      skipped: { count: 0, processes: [] },
      followUp: false,
    };
    const gaps = {
      items: [{ index: 0, result: 'invalid:wrong-task-kind' }],
      counts: { stored: 0, duplicate: 0, invalid: 1 },
    };
    expect(SubmissionResult.parse(relations)).toEqual(relations);
    expect(SubmissionResult.parse({ ...relations, gaps })).toEqual({ ...relations, gaps });
    expect(PlacementSubmissionResult.parse(placement)).toEqual(placement);
    expect(PlacementSubmissionResult.parse({ ...placement, gaps })).toEqual({ ...placement, gaps });
  });
});

describe('agent recordings (eval/recordings, CONCEPT §7)', () => {
  const line = {
    format: RECORDING_FORMAT,
    landscape: 'nordwind-handel',
    modelKey: 'finanzen/mahnwesen',
    rev: 1,
    agent: 'agent-sim',
    procedure: { id: 'analyzr-relations', version: '0.0.1' },
    llmModel: 'sim-policy-1',
    input: {
      format: 'analyzr-claim/1',
      summary: true,
      facts: 3,
      candidates: 2,
      partners: 2,
      relations: 0,
      bytes: 900,
    },
    submission: {
      relations: [
        {
          type: 'message',
          from: 'finanzen/mahnwesen#Event_A',
          to: 'vertrieb/order#Start_A',
          confidence: 1,
        },
      ],
      noLinks: [],
      summary: null,
      costUsd: 0,
    },
    outcome: 'submitted',
    result: {
      replayed: false,
      counts: { applied: 1, duplicate: 0, suppressed: 0, reopened: 0, invalid: 0 },
      withdrawn: 0,
      items: [{ index: 0, result: 'applied', status: 'proposed' }],
    },
  };

  /** A relations line through the union schema (relations lines have no `kind`). */
  const relationLine = (value: unknown) => {
    const parsed = RecordingLine.parse(value);
    if (isPlacementLine(parsed)) throw new Error('parsed as a placement line');
    return parsed;
  };

  it('parses a recording line, without server ids and with a summarized input', () => {
    const parsed = relationLine(line);
    expect(parsed.task).toBeUndefined();
    expect(parsed.submission.relations[0]).toMatchObject({
      rationale: '',
      evidence: [],
      question: null,
    });
    expect(() => relationLine({ ...line, outcome: 'maybe' })).toThrow();
    expect(() => relationLine({ ...line, landscape: '_sample' })).toThrow();
    expect(() => relationLine({ ...line, input: { ...line.input, summary: false } })).toThrow();
  });

  it('keeps the no-link type and takes the server’s no-link answers', () => {
    const parsed = relationLine({
      ...line,
      submission: {
        ...line.submission,
        noLinks: [{ type: 'message', from: 'a/m#E', to: 'b/n#C', reason: 'x: y' }],
      },
      result: {
        ...line.result,
        noLinks: {
          items: [{ index: 0, result: 'stored' }],
          counts: { stored: 1, duplicate: 0, invalid: 0 },
        },
        withdrawnNoLinks: 0,
        uncovered: { count: 2 },
      },
    });
    expect(parsed.submission.noLinks[0]?.type).toBe('message');
    expect(parsed.result?.noLinks?.counts.stored).toBe(1);
    // A recording keeps the uncovered count, not the pairs.
    expect(parsed.result?.uncovered).toEqual({ count: 2 });
    // Older lines have none of them.
    expect(relationLine(line).result).not.toHaveProperty('noLinks');
  });

  it('carries gaps and their outcomes only where the submission sent them', () => {
    const plain = relationLine(line);
    expect(plain.submission).not.toHaveProperty('gaps');
    expect(plain.result).not.toHaveProperty('gaps');
    const gaps = [{ subject: 'a/m#E', kind: 'other', text: 'Was fehlt?' }];
    const outcomes = {
      items: [{ index: 0, result: 'stored' }],
      counts: { stored: 1, duplicate: 0, invalid: 0 },
    };
    const parsed = relationLine({
      ...line,
      submission: { ...line.submission, gaps },
      result: { ...line.result, gaps: outcomes },
    });
    expect(parsed.submission.gaps).toEqual(gaps);
    expect(parsed.result?.gaps).toEqual(outcomes);
  });

  it('parses a line built from a stored submission: no claim input', () => {
    const { input: _input, ...stored } = line;
    const parsed = relationLine(stored);
    expect(parsed.input).toBeUndefined();
    expect(parsed.submission.relations).toHaveLength(1);
    expect(recordingPath(parsed)).toBe(recordingPath(relationLine(line)));
    // Still the same format: an input, if present, must be one.
    expect(() => relationLine({ ...stored, input: null })).toThrow();
  });

  it('lays recordings out as <procedure>@<version>/<agent>/<llmModel>/<landscape>.jsonl', () => {
    expect(recordingPath(RecordingLine.parse(line))).toBe(
      'analyzr-relations@0.0.1/agent-sim/sim-policy-1/nordwind-handel.jsonl',
    );
    expect(recordingSegment('claude code / sonnet')).toBe('claude-code-sonnet');
    expect(recordingSegment('..')).toBe('none');
  });
});

describe('value chain and placement contracts (M4)', () => {
  it('maps the new problem codes to their statuses', () => {
    expect(PROBLEMS['value-chain-invalid'].status).toBe(422);
    expect(PROBLEMS['value-chain-unsupported-version'].status).toBe(422);
    expect(PROBLEMS['revision-conflict'].status).toBe(412);
    expect(PROBLEMS['precondition-required'].status).toBe(428);
    expect(createProblem('revision-conflict', 'stale', { headRev: 3 })).toMatchObject({
      type: 'urn:analyzr:problem:revision-conflict',
      status: 412,
      headRev: 3,
    });
  });

  it('finds bidirectional formatting characters', () => {
    for (const c of ['\u061C', '\u200E', '\u200F', '\u202A', '\u202E', '\u2066', '\u2069']) {
      expect(hasBidiCharacters(`a${c}b`), c.codePointAt(0)?.toString(16)).toBe(true);
    }
    expect(hasBidiCharacters('Qualitätsprüfung')).toBe(false);
  });

  it('lists every invalid placement reason as an outcome, in check order', () => {
    expect(PlacementOutcome.options).toEqual([
      'applied',
      'duplicate',
      'suppressed',
      'reopened',
      ...PLACEMENT_INVALID_REASONS.map((r) => `invalid:${r}`),
    ]);
    expect(PLACEMENT_INVALID_REASONS[0]).toBe('malformed-step');
    expect(PLACEMENT_INVALID_REASONS.at(-1)).toBe('too-many-steps');
    expect(VALUE_CHAIN_VIOLATIONS.slice(0, 3)).toEqual(['not-json', 'not-an-object', 'schema']);
    expect(
      ValueChainViolation.safeParse({
        reason: 'reserved-id',
        elementId: '@x',
        connectionId: null,
        path: 'elements.0.id',
        detail: 'reserved',
      }).success,
    ).toBe(true);
  });

  it('never gives a placement the rule tier', () => {
    expect(PlacementTier.options).toEqual(['key', 'lexical', 'semantic', 'manual']);
  });

  it('creates a chain from exactly one of name and content', () => {
    const doc = { schemaVersion: 1, meta: { name: 'K' }, elements: [], connections: [] };
    expect(CreateValueChainBody.safeParse({ key: 'main', name: 'Kette' }).success).toBe(true);
    expect(CreateValueChainBody.safeParse({ key: 'main', content: doc }).success).toBe(true);
    expect(CreateValueChainBody.safeParse({ key: 'main', name: 'K', content: doc }).success).toBe(
      false,
    );
    expect(CreateValueChainBody.safeParse({ key: 'main' }).success).toBe(false);
    expect(CreateValueChainBody.safeParse({ key: 'Main', name: 'K' }).success).toBe(false);
    expect(CreateValueChainBody.safeParse({ key: 'main', name: 'a\u0000' }).success).toBe(false);
  });

  it('checks a placement item’s shape only; the limits are per item', () => {
    const parsed = PlacementItem.parse({ step: 'x'.repeat(500), process: 'nope', confidence: 7 });
    expect(parsed).toEqual({
      step: 'x'.repeat(500),
      process: 'nope',
      confidence: 7,
      rationale: '',
      evidence: [],
      question: null,
    });
    expect(
      PlacementItem.safeParse({ step: 'x'.repeat(1001), process: 'a#b', confidence: 1 }).success,
    ).toBe(false);
    expect(PostPlacementsBody.safeParse({ kind: 'propose', placements: [] }).success).toBe(false);
    expect(
      PostPlacementsBody.safeParse({
        kind: 'propose',
        placements: Array.from({ length: 201 }, () => ({
          step: 's',
          process: 'a#b',
          confidence: 1,
        })),
      }).success,
    ).toBe(false);
    expect(
      PostPlacementsBody.safeParse({ kind: 'manual', step: 's', process: 'a/b#P', rationale: ' ' })
        .success,
    ).toBe(false);
    expect(
      PostPlacementsBody.parse({
        kind: 'propose',
        placements: [{ step: 's', process: 'a#b', confidence: 1 }],
      }),
    ).toMatchObject({ procedure: null, llmModel: null });
  });

  it('validates placement decisions by verdict, correct with a step', () => {
    expect(PlacementDecisionBody.safeParse({ verdict: 'accept' }).success).toBe(true);
    expect(PlacementDecisionBody.safeParse({ verdict: 'reject' }).success).toBe(false);
    expect(
      PlacementDecisionBody.safeParse({ verdict: 'hold', note: 'n', question: 'q?' }).success,
    ).toBe(true);
    expect(PlacementDecisionBody.safeParse({ verdict: 'correct', note: 'n' }).success).toBe(false);
    expect(
      PlacementDecisionBody.safeParse({ verdict: 'correct', step: 'step-a', note: 'n' }).success,
    ).toBe(true);
  });

  it('needs reasons and notes in bulk placement decisions, and ids with versions', () => {
    const item = { id: 'plc_01J9Z3N4X5Q6R7S8T9V0W1X2Y3', version: 1 };
    expect(
      BulkPlacementDecisionBody.safeParse({ verdict: 'accept', items: [item], expectedCount: 1 })
        .success,
    ).toBe(true);
    expect(
      BulkPlacementDecisionBody.safeParse({ verdict: 'reject', items: [item], expectedCount: 1 })
        .success,
    ).toBe(false);
    expect(
      BulkPlacementDecisionBody.safeParse({ verdict: 'hold', items: [item], expectedCount: 1 })
        .success,
    ).toBe(false);
    expect(
      BulkPlacementDecisionBody.safeParse({
        verdict: 'accept',
        question: 'q',
        items: [item],
        expectedCount: 1,
      }).success,
    ).toBe(false);
    expect(
      BulkPlacementDecisionBody.safeParse({
        verdict: 'accept',
        items: [{ id: 'rel_01J9Z3N4X5Q6R7S8T9V0W1X2Y3', version: 1 }],
        expectedCount: 1,
      }).success,
    ).toBe(false);
    expect(
      BulkPlacementDecisionBody.safeParse({
        verdict: 'accept',
        tier: 'rule',
        items: [item],
        expectedCount: 1,
      }).success,
    ).toBe(false);
  });

  it('builds value chain paths for reviewUrl', () => {
    expect(valueChainPath('nordwind-handel')).toBe('/projects/nordwind-handel/value-chain');
    expect(valueChainPath('p', { placementId: 'plc_1' })).toBe(
      '/projects/p/value-chain?placement=plc_1',
    );
    expect(valueChainPath('p', { elementId: 'step a' })).toBe(
      '/projects/p/value-chain/steps/step%20a',
    );
  });

  it('documents the value chain routes with their problems and names their components', () => {
    const doc = buildOpenApiDocument();
    const content = doc.paths?.['/api/v1/projects/{project}/value-chains/{key}/content'];
    expect(Object.keys(content?.put?.responses ?? {})).toEqual([
      '200',
      '201',
      '401',
      '403',
      '404',
      '412',
      '413',
      '415',
      '422',
      '428',
      '429',
    ]);
    expect(JSON.stringify(content?.put?.responses?.['412'])).toMatch(/revision-conflict/);
    expect(JSON.stringify(content?.put?.responses?.['422'])).toMatch(
      /value-chain-invalid.*value-chain-unsupported-version/,
    );
    expect(Object.keys(content?.get?.responses ?? {})).toContain('304');
    const decision =
      doc.paths?.['/api/v1/projects/{project}/value-chains/{key}/placements/{placement}/decision']
        ?.post;
    expect(Object.keys(decision?.responses ?? {})).toEqual(
      expect.arrayContaining(['409', '412', '422']),
    );
    const operations = Object.values(apiRoutes).filter((r) =>
      (r.tags as readonly string[]).includes('value-chains'),
    );
    // 18 of S2's core plus `getValueChainFindings`.
    expect(operations).toHaveLength(19);
    const schemas = Object.keys(doc.components?.schemas ?? {});
    for (const name of [
      'ValueChain',
      'ValueChainDetail',
      'ValueChainStep',
      'ValueChainImpact',
      'SaveValueChainResult',
      'ValueChainViolation',
      'Placement',
      'PlacementItem',
      'PlacementOutcome',
      'PostPlacementsBody',
      'PostPlacementsResult',
      'BulkPlacementDecisionBody',
      'UnplacedProcess',
      'ValueChainStepDetail',
      'ValueChainFinding',
      'ValueChainFindingList',
    ]) {
      expect(schemas, name).toContain(name);
    }
  });

  it('keeps value chain findings apart from the relation findings', () => {
    expect(ValueChainFindingKind.options).toEqual([...VALUE_CHAIN_FINDING_KINDS]);
    for (const kind of VALUE_CHAIN_FINDING_KINDS) {
      expect(FindingKind.safeParse(kind).success, kind).toBe(false);
    }
    const finding = {
      kind: 'process-without-step',
      elementId: null,
      process: 'finanzen/mahnwesen#P_Mahn',
      link: null,
      state: 'proposed',
      calledFrom: [{ elementId: 'step-fakt', process: 'vertrieb/auftrag#P_Auftrag' }],
      detail: 'No accepted placement.',
    };
    expect(ValueChainFinding.parse(finding)).toEqual(finding);
    expect(ValueChainFinding.safeParse({ ...finding, state: 'accepted' }).success).toBe(false);
    expect(ValueChainFinding.safeParse({ ...finding, process: 'kein-ref' }).success).toBe(false);
  });
});

describe('the placement pipeline kind (M4b)', () => {
  const lease = `${LEASE_TOKEN_PREFIX}${'A'.repeat(43)}`;
  const hash = 'a'.repeat(64);

  it('claims relations tasks unless kinds says otherwise; kinds are distinct', () => {
    expect(ClaimAnalysisBody.parse({})).toEqual({ max: 1, kinds: ['relations'] });
    expect(ClaimAnalysisBody.parse({ kinds: ['placement', 'relations'] }).kinds).toEqual([
      'placement',
      'relations',
    ]);
    for (const kinds of [[], ['placement', 'placement'], ['relations', 'placement', 'x'], ['x']]) {
      expect(ClaimAnalysisBody.safeParse({ kinds }).success, JSON.stringify(kinds)).toBe(false);
    }
    // The pending query takes one kind or a list (repeated query parameter).
    expect(PendingQuery.parse({}).kinds).toBe('relations');
    expect(PendingQuery.parse({ kinds: 'placement' }).kinds).toBe('placement');
    expect(PendingQuery.parse({ kinds: ['relations', 'placement'] }).kinds).toEqual([
      'relations',
      'placement',
    ]);
    expect(PendingQuery.safeParse({ kinds: ['placement', 'placement'] }).success).toBe(false);
    expect(AnalysisKind.options).toEqual(['relations', 'placement']);
  });

  it('keeps placement fields off a relations submission (no defaults) and defaults relations', () => {
    const base = {
      leaseToken: lease,
      submissionId: '6f1e1a4e-4b7a-4c8e-9f5a-1d2c3b4a5f60',
      procedure: { id: 'analyzr-placements', version: '0.1.0' },
    };
    const parsed = SubmitAnalysisBody.parse(base);
    expect(parsed.relations).toEqual([]);
    expect(parsed).not.toHaveProperty('placements');
    expect(parsed).not.toHaveProperty('unsure');
    const placed = SubmitAnalysisBody.parse({
      ...base,
      placements: [{ step: 'step-a', process: 'a/b#P', confidence: 2 }],
      unsure: [{ process: 'a/b#Q' }],
    });
    expect(placed.placements?.[0]).toMatchObject({ rationale: '', evidence: [], question: null });
    expect(placed.unsure).toEqual([{ process: 'a/b#Q', reason: '' }]);
    const many = Array.from({ length: MAX_UNSURE_ITEMS + 1 }, () => ({ process: 'a/b#P' }));
    expect(SubmitAnalysisBody.safeParse({ ...base, unsure: many }).success).toBe(false);
  });

  it('takes the kind and the suggested step of an unsure item loosely (M6 S7)', () => {
    // Without them, exactly what it was before M6 S7: no default, no key.
    const old = { process: 'a/b#Q', reason: 'Unklar.' };
    expect(JSON.stringify(UnsureItem.parse(old))).toBe(JSON.stringify(old));
    // A wrong kind or an overlong step is no reason to refuse the submission.
    for (const extra of [
      { kind: 'no-fitting-step', suggestedStep: 'Fördermittel' },
      { kind: 'No fitting step', suggestedStep: 'x'.repeat(MAX_SUGGESTED_STEP_CHARS + 1) },
      { kind: null, suggestedStep: null },
    ]) {
      expect(UnsureItem.parse({ ...old, ...extra })).toEqual({ ...old, ...extra });
    }
    expect(UnsureKind.options).toEqual(['no-fitting-step', 'process-unclear', 'several-steps']);
    expect(MAX_SUGGESTED_STEP_CHARS).toBe(200);
  });

  it('lists the pipeline reasons: the ad-hoc ones plus outside-task-input after malformed-ref', () => {
    expect(PIPELINE_PLACEMENT_INVALID_REASONS.filter((r) => r !== 'outside-task-input')).toEqual(
      PLACEMENT_INVALID_REASONS,
    );
    expect(PIPELINE_PLACEMENT_INVALID_REASONS.indexOf('outside-task-input')).toBe(
      PIPELINE_PLACEMENT_INVALID_REASONS.indexOf('malformed-ref') + 1,
    );
    expect(UNSURE_INVALID_REASONS).toEqual([
      'malformed-ref',
      'outside-task-input',
      'unknown-process',
      'reason-required',
      'reason-too-long',
      'control-characters',
      'also-placed',
    ]);
    expect(UnsureOutcome.options).toContain('invalid:also-placed');
    // A kind or step the server does not take is a warning beside `stored`, no reason (M6 S7).
    expect(UNSURE_WARNINGS.filter((w) => UnsureOutcome.options.some((o) => o.endsWith(w)))).toEqual(
      [],
    );
    expect(PROBLEMS['wrong-task-kind']).toEqual({ status: 422, title: 'Wrong task kind' });
  });

  it('requeues exactly one of models, all models or the value chain', () => {
    expect(RequeueBody.safeParse({ valueChain: true }).success).toBe(true);
    expect(RequeueBody.safeParse({ valueChain: true, all: true }).success).toBe(false);
    expect(RequeueBody.safeParse({ valueChain: false }).success).toBe(false);
  });

  const placementResult = {
    kind: 'placement' as const,
    taskId: newId('analysisTask'),
    submissionId: '6f1e1a4e-4b7a-4c8e-9f5a-1d2c3b4a5f60',
    replayed: false,
    placements: {
      items: [{ index: 0, result: 'invalid:outside-task-input', placementId: null, status: null }],
      counts: { applied: 0, duplicate: 0, suppressed: 0, reopened: 0, invalid: 1 },
    },
    unsure: {
      items: [{ index: 0, result: 'stored' }],
      counts: { stored: 1, duplicate: 0, invalid: 0 },
    },
    withdrawn: 0,
    skipped: { count: 1, processes: ['a/b#P'] },
    followUp: true,
  };

  it('tells the submission results apart by kind', () => {
    expect(AnalysisSubmissionResult.parse(placementResult)).toEqual(placementResult);
    const warned = {
      ...placementResult,
      unsure: {
        ...placementResult.unsure,
        items: [{ index: 0, result: 'stored', warnings: ['kind-not-allowed'] }],
      },
    };
    expect(AnalysisSubmissionResult.parse(warned)).toEqual(warned);
    const relations = {
      taskId: newId('analysisTask'),
      submissionId: 'x',
      replayed: false,
      items: [],
      counts: { applied: 0, duplicate: 0, suppressed: 0, reopened: 0, invalid: 0 },
      withdrawn: 0,
    };
    const parsed = AnalysisSubmissionResult.parse(relations);
    expect(parsed).toEqual(relations);
    expect(parsed).not.toHaveProperty('kind');
  });

  it('discriminates claimed tasks by kind', () => {
    const claimed = {
      kind: 'placement',
      taskId: newId('analysisTask'),
      projectId: newId('project'),
      projectKey: 'demo',
      valueChainId: newId('valueChain'),
      valueChainKey: 'main',
      revisionId: newId('valueChainRevision'),
      rev: 2,
      attempt: 1,
      leaseToken: lease,
      leaseUntil: '2026-10-09T10:15:00.000Z',
      procedure: { id: 'analyzr-placements', version: '0.1.0' },
      input: {
        format: 'analyzr-claim-placement/1',
        valueChain: {
          id: newId('valueChain'),
          key: 'main',
          name: 'Kette',
          revisionId: newId('valueChainRevision'),
          rev: 2,
          contentHash: hash,
          structureHash: hash,
        },
        steps: [
          {
            id: 'step-a',
            name: 'A',
            path: ['A'],
            kind: 'core',
            rank: 0,
            depth: 0,
            parentId: null,
            children: [],
          },
        ],
        processes: [],
        examples: [],
        truncated: false,
        remaining: 0,
      },
    };
    const parsed = ClaimedAnalysis.parse(claimed);
    expect(parsed.kind).toBe('placement');
    expect(ClaimedAnalysis.safeParse({ ...claimed, kind: 'relations' }).success).toBe(false);
    const tooMany = {
      ...claimed,
      input: {
        ...claimed.input,
        processes: Array.from({ length: MAX_CLAIM_PLACEMENT_PROCESSES + 1 }, () => ({})),
      },
    };
    expect(ClaimedAnalysis.safeParse(tooMany).success).toBe(false);
  });

  it('parses placement recording lines next to relations lines', () => {
    const line = {
      format: RECORDING_FORMAT,
      kind: 'placement',
      landscape: 'nordwind-handel',
      valueChain: { key: 'main', rev: 1, contentHash: hash },
      agent: 'agent-sim',
      procedure: { id: 'analyzr-placements', version: '0.1.0' },
      llmModel: 'sim-policy-1',
      input: {
        format: 'analyzr-claim-placement/1',
        summary: true,
        steps: 3,
        processes: 2,
        truncated: false,
        bytes: 1000,
      },
      submission: {
        placements: [{ step: 'step-a', process: 'a/b#P', confidence: 0.9 }],
        unsure: [{ process: 'a/b#Q', reason: 'unklar' }],
        summary: null,
        costUsd: null,
      },
      outcome: 'submitted',
      result: {
        replayed: false,
        counts: placementResult.placements.counts,
        withdrawn: 0,
        items: [{ index: 0, result: 'applied', status: 'proposed' }],
        unsure: placementResult.unsure,
        skipped: { count: 0 },
        followUp: false,
      },
    };
    const parsed = RecordingLine.parse(line);
    expect(isPlacementLine(parsed)).toBe(true);
    expect(PlacementRecordingLine.parse(line).submission.placements[0]).toMatchObject({
      rationale: '',
    });
    expect(recordingPath(parsed)).toBe(
      'analyzr-placements@0.1.0/agent-sim/sim-policy-1/nordwind-handel.jsonl',
    );
    expect(() => RecordingLine.parse({ ...line, valueChain: undefined })).toThrow();
    // A line without kinds stays as it was; one with them keeps them (M6 S7).
    const unsure = [{ process: 'a/b#Q', reason: 'unklar' }];
    expect(PlacementRecordingLine.parse(line).submission.unsure).toStrictEqual(unsure);
    const why = { kind: 'no-fitting-step', suggestedStep: 'Fördermittel' };
    const told = {
      ...line,
      submission: { ...line.submission, unsure: unsure.map((u) => ({ ...u, ...why })) },
    };
    expect(PlacementRecordingLine.parse(told).submission.unsure).toEqual([
      { ...unsure[0], ...why },
    ]);
  });

  it('describes the chain pipeline and the judged marker in the OpenAPI document', () => {
    const doc = buildOpenApiDocument();
    const schemas = doc.components?.schemas ?? {};
    for (const name of [
      'ClaimedPlacementAnalysis',
      'PlacementClaimInput',
      'PlacementSubmissionResult',
      'AnalysisSubmissionResult',
      'ValueChainPipeline',
      'ValueChainUnsure',
      'PlacementInputOutcome',
      'UnsureKind',
      'UnsureWarning',
    ]) {
      expect(schemas, name).toHaveProperty(name);
    }
    expect(JSON.stringify(schemas['UnplacedProcess'])).toContain('judged');
  });
});

describe('extractor warnings in import and PUT results (M6 S1)', () => {
  const file = { path: 'a.bpmn', modelKey: 'a', outcome: 'revised', problem: null };
  const warning = { code: 'parse-warning', message: 'duplicate ID <Task_A>', elementId: 'Task_A' };

  it('are optional, so warning-free results keep their shape', () => {
    expect(ImportFileOutcome.parse(file)).toEqual(file);
    expect(Object.keys(ImportFileOutcome.parse(file))).toEqual([
      'path',
      'modelKey',
      'outcome',
      'problem',
    ]);
  });

  it(`carry at most ${MAX_RESULT_WARNINGS} entries of ≤ 300 characters and a count`, () => {
    const many = Array.from({ length: MAX_RESULT_WARNINGS }, () => warning);
    expect(
      ImportFileOutcome.safeParse({ ...file, warnings: many, warningCount: 101 }).success,
    ).toBe(true);
    expect(
      ImportFileOutcome.safeParse({ ...file, warnings: [...many, warning], warningCount: 101 })
        .success,
    ).toBe(false);
    expect(ExtractWarning.safeParse({ code: 'x', message: 'm'.repeat(300) }).success).toBe(true);
    expect(ExtractWarning.safeParse({ code: 'x', message: 'm'.repeat(301) }).success).toBe(false);
    expect(ExtractWarning.safeParse({ code: 'c'.repeat(51), message: 'm' }).success).toBe(false);
    expect(
      ExtractWarning.safeParse({ code: 'x', message: 'm', elementId: 'e'.repeat(256) }).success,
    ).toBe(false);
    expect(ImportFileOutcome.safeParse({ ...file, warningCount: 0 }).success).toBe(false);
    // The extractor returns at most 100 warnings and its own too-many-warnings entry.
    expect(MAX_RESULT_WARNING_COUNT).toBe(101);
    expect(ImportFileOutcome.safeParse({ ...file, warningCount: 102 }).success).toBe(false);
  });

  it('are described in the OpenAPI document', () => {
    const schemas = buildOpenApiDocument().components?.schemas ?? {};
    expect(schemas).toHaveProperty('ExtractWarning');
    expect(JSON.stringify(schemas['ImportFileOutcome'])).toContain('warningCount');
    expect(JSON.stringify(schemas['PutModelResult'])).toContain('warningCount');
    expect(JSON.stringify(schemas['ImportFileOutcome'])).toContain(
      '"warningCount":{"type":"integer","minimum":1,"maximum":101}',
    );
  });
});

describe('isBulkDerivedCall (M6 S2c-2: the numbers behind „Gesammelt annehmen“)', () => {
  const open = {
    type: 'call',
    status: 'proposed',
    tier: 'key',
    attrs: { calledElement: 'Process_1', match: DERIVED_CALLER_MATCH },
    provenance: null,
    noLinks: [],
  } satisfies Parameters<typeof isBulkDerivedCall>[0];
  const noLink = {
    id: 'nlk_01ARZ3NDEKTSV4RRFFQ69G5FAV',
    handle: 'agent:sim',
    origin: 'a/b',
    reason: 'unrelated: x',
    at: '2026-10-07T09:00:00.000Z',
  } as Relation['noLinks'][number];

  it('takes an open unique call from a derived model with nothing to read first', () => {
    expect(isBulkDerivedCall(open)).toBe(true);
    // an empty question (whitespace) asks nothing
    const provenance = { question: '  ' } as NonNullable<Relation['provenance']>;
    expect(isBulkDerivedCall({ ...open, provenance })).toBe(true);
  });

  it('leaves out a call an agent asks about or objects to, and every other relation', () => {
    const provenance = { question: 'Wirklich?' } as NonNullable<Relation['provenance']>;
    expect(isBulkDerivedCall({ ...open, provenance })).toBe(false);
    expect(isBulkDerivedCall({ ...open, noLinks: [noLink] })).toBe(false);
    expect(isBulkDerivedCall({ ...open, status: 'accepted' })).toBe(false);
    expect(isBulkDerivedCall({ ...open, tier: 'semantic' })).toBe(false);
    expect(isBulkDerivedCall({ ...open, type: 'message' })).toBe(false);
    expect(isBulkDerivedCall({ ...open, attrs: { match: 'duplicate-process-id' } })).toBe(false);
  });
});

describe('auto-accept block reasons (owner decision 30 (2))', () => {
  it('checks reconstructed-endpoint right after agent-upload', () => {
    expect(AUTO_ACCEPT_BLOCK_REASONS.slice(1, 5)).toEqual([
      'no-matching-rule',
      'agent-upload',
      'reconstructed-endpoint',
      'amendment-conflict',
    ]);
    expect(
      AutoAcceptBlockedCount.safeParse({ reason: 'reconstructed-endpoint', count: 2 }).success,
    ).toBe(true);
  });

  it('keeps every declared kind either nameable by a rule for derived calls or unseen', () => {
    expect(UNSEEN_DERIVATIONS).toEqual(['reconstructed', 'as-told']);
    // a new kind (S6 and later) has to be placed on one side on purpose
    expect(
      [...AutoAcceptDerivedKind.options.filter((k) => k !== 'none'), ...UNSEEN_DERIVATIONS].sort(),
    ).toEqual([...DerivedKind.options].sort());
    // the trust rule names these kinds alike as reasons
    for (const kind of UNSEEN_DERIVATIONS) expect(TrustReason.options).toContain(kind);
    expect(isUnseenDerivation('reconstructed')).toBe(true);
    expect(isUnseenDerivation('as-told')).toBe(true);
    for (const kind of ['export', 'converted', 'none', 'no-engine', 'agent-upload', '', null]) {
      expect(isUnseenDerivation(kind), String(kind)).toBe(false);
    }
    expect(isUnseenDerivation(undefined)).toBe(false);
  });
});
