import { rm } from 'node:fs/promises';

import type { AgentToken } from '@analyzr/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  criteriaText,
  draftOf,
  formatPercent,
  formatPreTrustList,
  formatPreTrustReview,
  formatPreview,
  mergeFlags,
  parseConfidence,
  parseDerived,
  resolveAgent,
  systemLine,
} from '../../src/commands/rules.ts';
import { runCli } from '../../src/program.ts';
import {
  AGENT_TOKEN,
  OWNER_KEY,
  fakeApi,
  json,
  ownerKeyFile,
  problem,
  tempDir,
  testIo,
} from '../support/io.ts';

let dir: string;
let keyFile: string;

beforeAll(async () => {
  dir = await tempDir();
  keyFile = await ownerKeyFile(dir);
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const RULE_ID = 'aar_01J9Z3N4X5Q6R7S8T9V0W1X2Y3';
const BASE = '/api/v1/projects/p';
const AT = '2026-10-10T08:00:00.000Z';
const OWNER = { principalId: 'prn_01J9Z3N4X5Q6R7S8T9V0W1X2Y0', handle: 'owner' };
const AGENT_PRN = 'prn_01J9Z3N4X5Q6R7S8T9V0W1X2YA';
const AGENT_PRN_2 = 'prn_01J9Z3N4X5Q6R7S8T9V0W1X2YB';

function token(
  id: string,
  name: string,
  principalId: string,
  revokedAt: string | null = null,
): AgentToken {
  return {
    id,
    principalId,
    name,
    prefix: 'abcdefgh',
    scopes: ['analyzr:read', 'analyzr:propose'],
    expiresAt: '2027-01-05T00:00:00.000Z',
    revokedAt,
    lastUsedAt: null,
    createdAt: AT,
  };
}

const TOKENS = [
  token('agt_01J9Z3N4X5Q6R7S8T9V0W1X2YA', 'claude', AGENT_PRN),
  token('agt_01J9Z3N4X5Q6R7S8T9V0W1X2YB', 'sim', AGENT_PRN_2, AT),
  token('agt_01J9Z3N4X5Q6R7S8T9V0W1X2YC', 'sim', 'prn_01J9Z3N4X5Q6R7S8T9V0W1X2YC'),
  token('agt_01J9Z3N4X5Q6R7S8T9V0W1X2YD', 'twin', 'prn_01J9Z3N4X5Q6R7S8T9V0W1X2YD'),
  token('agt_01J9Z3N4X5Q6R7S8T9V0W1X2YE', 'twin', 'prn_01J9Z3N4X5Q6R7S8T9V0W1X2YE'),
];

function rule(overrides: Record<string, unknown> = {}) {
  const head = {
    id: RULE_ID,
    kind: 'relation',
    revision: 2,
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
    createdAt: AT,
    updatedAt: AT,
    stats: { inForce: 3, revoked: 1, confirmed: 0, overruled: 0, lastAcceptedAt: AT },
    ...overrides,
  };
  const revision = (n: number) => ({
    revision: n,
    name: head.name,
    enabled: n === head.revision ? head.enabled : false,
    note: head.note,
    kind: head.kind,
    tier: head.tier,
    minConfidence: head.minConfidence,
    relationType: head.relationType,
    agentPrincipalId: head.agentPrincipalId,
    llmModel: head.llmModel,
    includeAdHoc: head.includeAdHoc,
    proposedBy: head.proposedBy,
    derivedKind: head.derivedKind,
    converter: head.converter,
    author: OWNER,
    clientId: 'analyzr-cli',
    at: AT,
  });
  return {
    ...head,
    revisions: Array.from({ length: head.revision }, (_, i) => revision(i + 1)),
  };
}

const SYSTEM = {
  id: 'analyzr-rules/1.0.0',
  name: 'Eindeutige Aufrufe',
  description: 'x',
  kind: 'relation',
  relationType: 'call',
  readOnly: true,
  accepted: 31,
  proposed: 4,
  preTrust: 0,
};

function preview(open = 2) {
  const point = (minConfidence: number) => ({
    minConfidence,
    wouldAccept: 10,
    accepted: 9,
    rejected: 1,
    corrected: 0,
    held: 0,
    precision: 0.9,
    open,
  });
  return {
    kind: 'relation',
    history: {
      decided: 20,
      wouldAccept: 10,
      accepted: 9,
      rejected: 1,
      corrected: 0,
      held: 0,
      autoUnreviewed: 2,
      undecided: 1,
      precision: 0.9,
    },
    open: {
      count: open,
      items: [],
      blocked: [{ reason: 'agent-question', count: 1 }],
    },
    curve: [0.5, 0.6, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 1].map(point),
    agents: [],
    llmModels: [],
    derivedGroups: [],
  };
}

const ITEM = {
  kind: 'relation',
  id: 'rel_01J9Z3N4X5Q6R7S8T9V0W1X2Y3',
  status: 'proposed',
  endpointState: 'ok',
  type: 'message',
  from: 'a/b#Send',
  to: 'c/d#Receive',
  valueChainKey: null,
  step: null,
  process: null,
  triggerId: 'ast_01J9Z3N4X5Q6R7S8T9V0W1X2Y3',
  proposedBy: 'agent',
  agent: { principalId: AGENT_PRN, handle: 'agent:claude' },
  llmModel: 'claude-opus-5-5',
  tier: 'key',
  confidence: 0.97,
};

function applyResult(
  dryRun: boolean,
  count: number,
  head: { enabled?: boolean; authorIsOwner?: boolean } = {},
) {
  return {
    dryRun,
    ruleId: RULE_ID,
    revision: 2,
    enabled: head.enabled ?? true,
    authorIsOwner: head.authorIsOwner ?? true,
    count,
    items: Array.from({ length: count }, () => ITEM),
    truncated: false,
    blocked: [],
  };
}

const LEDGER_ENTRY = {
  ...ITEM,
  status: 'accepted',
  decisionId: 'ast_01J9Z3N4X5Q6R7S8T9V0W1X2Y4',
  ruleId: RULE_ID,
  revision: 2,
  ruleName: 'Schlüssel ab 95 %',
  decidedBy: OWNER,
  at: AT,
  state: 'in-force',
  laterVerdict: null,
  laterAt: null,
  revocationId: null,
  revokedAt: null,
};

function revocation(dryRun: boolean, count: number) {
  return {
    dryRun,
    count,
    toProposed: count,
    toObsolete: 0,
    humanDecidedSince: 1,
    alreadyRevoked: 0,
    items: Array.from({ length: count }, () => ({ ...LEDGER_ENTRY, outcome: 'proposed' })),
    truncated: false,
  };
}

const env = () => ({ ANALYZR_OWNER_KEY_FILE: keyFile });

describe('formatPercent', () => {
  it('shows every decimal a threshold has (never rounder, and looser, than it is)', () => {
    expect(formatPercent(0.9)).toBe('90%');
    expect(formatPercent(0.925)).toBe('92.5%');
    expect(formatPercent(0.9004)).toBe('90.04%');
    expect(formatPercent(0.92345)).toBe('92.345%');
  });
});

describe('parseConfidence', () => {
  it('reads fractions and percentages between 50% and 100%, inclusive', () => {
    expect(parseConfidence('0.9')).toBe(0.9);
    expect(parseConfidence('90%')).toBe(0.9);
    expect(parseConfidence(' 92.5 % ')).toBe(0.925);
    expect(parseConfidence('0,95')).toBe(0.95);
    expect(parseConfidence('1')).toBe(1);
    expect(parseConfidence('50%')).toBe(0.5);
    expect(parseConfidence('100%')).toBe(1);
    for (const bad of ['95', 'high', '', '0.9.1', '-0.9']) {
      expect(() => parseConfidence(bad), bad).toThrow(/invalid minimum confidence/);
    }
    for (const low of ['0.49', '40%', '101%']) {
      expect(() => parseConfidence(low), low).toThrow(/between 50% and 100%/);
    }
  });

  it('allows whitespace around the number and the sign, and names the value as given', () => {
    expect(parseConfidence('\t90\t%\n')).toBe(0.9);
    expect(parseConfidence(' .95\u3000')).toBe(0.95);
    expect(parseConfidence('\u00a0,95')).toBe(0.95);
    for (const bad of [' ', '9 0%', '0. 9', '%', ' 90 % % ']) {
      expect(() => parseConfidence(bad), JSON.stringify(bad)).toThrow(/invalid minimum confidence/);
    }
    expect(() => parseConfidence(' hoch\t')).toThrow('invalid minimum confidence " hoch\\t":');
  });

  // `/^\s*(\d+(?:[.,]\d+)?|[.,]\d+)\s*(%?)\s*$/` took about 8 s on a digit and 100,000 tabs
  // followed by another character (CodeQL js/polynomial-redos)
  it('refuses a long run of whitespace in linear time', () => {
    const started = performance.now();
    expect(() => parseConfidence(`0${'\t'.repeat(100_000)}x`)).toThrow(
      /invalid minimum confidence/,
    );
    expect(() => parseConfidence(`${'9'.repeat(100_000)}x`)).toThrow(/invalid minimum confidence/);
    expect(parseConfidence(`0.9${' '.repeat(100_000)}`)).toBe(0.9);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe('resolveAgent', () => {
  it('finds a token by id, principal or name (the live one of a name)', () => {
    expect(resolveAgent(TOKENS, 'agt_01J9Z3N4X5Q6R7S8T9V0W1X2YA')).toBe(AGENT_PRN);
    expect(resolveAgent(TOKENS, AGENT_PRN)).toBe(AGENT_PRN);
    expect(resolveAgent(TOKENS, 'claude')).toBe(AGENT_PRN);
    // Two tokens named sim, one revoked: the live one.
    expect(resolveAgent(TOKENS, 'sim')).toBe('prn_01J9Z3N4X5Q6R7S8T9V0W1X2YC');
    expect(() => resolveAgent(TOKENS, 'twin')).toThrow(/several agent tokens are named "twin"/);
    expect(() => resolveAgent(TOKENS, 'nobody')).toThrow(/no agent token "nobody"/);
  });
});

describe('mergeFlags', () => {
  it('changes only the given fields; any drops a narrowing; the kind never changes', async () => {
    const base = draftOf({
      ...rule({ relationType: 'message', llmModel: 'm1', agentPrincipalId: AGENT_PRN }),
    } as never);
    const tokens = () => Promise.resolve(TOKENS);
    expect(await mergeFlags(base, { min: '97%', type: 'any', model: 'any' }, tokens)).toEqual({
      ...base,
      minConfidence: 0.97,
      relationType: null,
      llmModel: null,
    });
    expect(await mergeFlags(base, { agent: 'any', adHoc: true, note: 'x' }, tokens)).toMatchObject({
      agentPrincipalId: null,
      includeAdHoc: true,
      note: 'x',
    });
    expect((await mergeFlags({ ...base, note: 'old' }, { note: '' }, tokens)).note).toBeNull();
    await expect(mergeFlags(base, { kind: 'placement' }, tokens)).rejects.toThrow(
      /kind of a rule never changes/,
    );
    await expect(mergeFlags(base, { tier: 'rule' }, tokens)).rejects.toThrow(
      /one of the tiers key, lexical, semantic/,
    );
    const placement = { ...base, kind: 'placement' as const, tier: 'lexical' as const };
    await expect(mergeFlags(placement, { tier: 'key' }, tokens)).rejects.toThrow(
      /a placement rule names one of the tiers lexical, semantic/,
    );
    await expect(mergeFlags(placement, { type: 'call' }, tokens)).rejects.toThrow(
      /only a relation rule has a relation type/,
    );
  });
});

describe('analyzr rules list and show', () => {
  it('lists the system rule and the rules', async () => {
    const api = fakeApi({
      [`GET ${BASE}/auto-accept-rules`]: () =>
        json({
          items: [rule({ enabled: true, relationType: 'call', authorIsOwner: false })],
          system: SYSTEM,
        }),
    });
    const t = testIo(env(), api.fetch);
    expect(await runCli(['rules', 'list', '-p', 'p'], t.io)).toBe(0);
    expect(api.seen[0]?.authorization).toBe(`Bearer ${OWNER_KEY}`);
    expect(t.out()).toContain(
      'system rule analyzr-rules/1.0.0 "Eindeutige Aufrufe": call relations of modelled callers, always on, read-only; 31 accepted, 4 only proposed (derived callers, trust rule; analyzr rules add --derived accepts the next ones)',
    );
    expect(t.out()).toContain(
      `${RULE_ID}  "Schlüssel ab 95 %"  on  relation key ≥ 95%, type call  r2 by owner  in force 3, revoked 1, confirmed 0, overruled 0 (author is no longer an owner: matches nothing until an owner saves it again, e.g. analyzr rules edit ${RULE_ID})`,
    );
  });

  it('says so without rules, and prints JSON with --json', async () => {
    const api = fakeApi({
      [`GET ${BASE}/auto-accept-rules`]: () => json({ items: [], system: SYSTEM }),
    });
    const t = testIo(env(), api.fetch);
    expect(await runCli(['rules', 'list', '-p', 'p'], t.io)).toBe(0);
    expect(t.out()).toContain(
      'no auto-accept rules in p: you decide every agent proposal yourself',
    );
    const j = testIo(env(), api.fetch);
    expect(await runCli(['rules', 'list', '-p', 'p', '--json'], j.io)).toBe(0);
    expect(JSON.parse(j.out())).toEqual({ items: [], system: SYSTEM });
  });

  it('shows the revisions', async () => {
    const api = fakeApi({ [`GET ${BASE}/auto-accept-rules/${RULE_ID}`]: () => json(rule()) });
    const t = testIo(env(), api.fetch);
    expect(await runCli(['rules', 'show', RULE_ID, '-p', 'p'], t.io)).toBe(0);
    expect(t.out()).toMatch(
      /revisions:\n {2}r1 {2}2026-10-10T08:00:00.000Z {2}owner \(analyzr-cli\) {2}off/,
    );
    expect(t.out()).toMatch(/\n {2}r2 /);
  });
});

describe('analyzr rules add', () => {
  it('validates the flags before any request', async () => {
    const api = fakeApi({});
    for (const [argv, message] of [
      [['--name', 'x', '--kind', 'relation', '--tier', 'key'], /needs --min/],
      [
        ['--name', 'x', '--kind', 'placement', '--tier', 'key', '--min', '0.9'],
        /lexical, semantic/,
      ],
      [['--name', 'x', '--kind', 'relation', '--tier', 'key', '--min', '30%'], /between 50%/],
      [['--name', 'x', '--kind', 'edge', '--tier', 'key', '--min', '0.9'], /unknown kind "edge"/],
    ] as const) {
      const t = testIo(env(), api.fetch);
      expect(await runCli(['rules', 'add', '-p', 'p', ...argv], t.io)).toBe(1);
      expect(t.err()).toMatch(message);
    }
    expect(api.seen).toHaveLength(0);
  });

  it('creates a rule off by default, resolves the agent and prints the preview', async () => {
    let created: unknown;
    const api = fakeApi({
      [`GET ${BASE}/agent-tokens`]: () => json({ items: TOKENS }),
      [`POST ${BASE}/auto-accept-rules`]: async (req) => {
        created = await req.json();
        return json({ outcome: 'created', rule: rule({ revision: 1 }) }, 201);
      },
      [`POST ${BASE}/auto-accept-rules/preview`]: () => json(preview()),
    });
    const t = testIo(env(), api.fetch);
    const code = await runCli(
      [
        'rules',
        'add',
        '-p',
        'p',
        '--name',
        'Schlüssel ab 95 %',
        '--kind',
        'relation',
        '--tier',
        'key',
        '--min',
        '95%',
        '--type',
        'message',
        '--agent',
        'claude',
        '--model',
        'claude-opus-5-5',
      ],
      t.io,
    );
    expect(t.err()).toBe('');
    expect(code).toBe(0);
    expect(created).toEqual({
      name: 'Schlüssel ab 95 %',
      enabled: false,
      note: null,
      kind: 'relation',
      tier: 'key',
      minConfidence: 0.95,
      relationType: 'message',
      agentPrincipalId: AGENT_PRN,
      llmModel: 'claude-opus-5-5',
      includeAdHoc: false,
      proposedBy: 'agent',
      derivedKind: null,
      converter: null,
    });
    expect(t.out()).toContain(`off: enable it with analyzr rules enable ${RULE_ID} -p p`);
    expect(t.out()).toContain(
      'history: of 20 agent-proposed items a human decided, the rule would have accepted 10: 9 accepted, 1 rejected, 0 corrected, 0 held (precision 90%)',
    );
    expect(t.out()).toContain('blocked by a safeguard: agent-question 1');
    expect(t.out()).toMatch(/\n {2}95% +10 +9 +1 +0 +0 +90% +2\n/);
  });

  it('--enable creates it on and points to apply for open matches', async () => {
    const api = fakeApi({
      [`POST ${BASE}/auto-accept-rules`]: async (req) =>
        json(
          {
            outcome: 'created',
            rule: rule({
              revision: 1,
              enabled: ((await req.json()) as { enabled: boolean }).enabled,
            }),
          },
          201,
        ),
      [`POST ${BASE}/auto-accept-rules/preview`]: () => json(preview(4)),
    });
    const t = testIo(env(), api.fetch);
    const args = [
      '--name',
      'n',
      '--kind',
      'relation',
      '--tier',
      'key',
      '--min',
      '0.95',
      '--enable',
    ];
    expect(await runCli(['rules', 'add', '-p', 'p', ...args], t.io)).toBe(0);
    expect(t.out()).toContain(
      `accept the 4 open proposals with analyzr rules apply ${RULE_ID} -p p`,
    );
  });

  it('explains a refused rule', async () => {
    const api = fakeApi({
      [`POST ${BASE}/auto-accept-rules`]: () =>
        json(
          {
            type: 'urn:analyzr:problem:validation-failed',
            title: 'validation-failed',
            status: 422,
            code: 'validation-failed',
            detail: 'another auto-accept rule of the project has this name',
            reason: 'name-taken',
          },
          422,
        ),
    });
    const t = testIo(env(), api.fetch);
    const args = ['--name', 'n', '--kind', 'relation', '--tier', 'key', '--min', '0.95'];
    expect(await runCli(['rules', 'add', '-p', 'p', ...args], t.io)).toBe(1);
    expect(t.err()).toContain('the server refused the rule (name-taken)');
  });
});

describe('analyzr rules edit, enable, disable', () => {
  it('merges the flags into the head and saves with If-Match', async () => {
    let put: { ifMatch: string | null; body: unknown } | undefined;
    const api = fakeApi({
      [`GET ${BASE}/auto-accept-rules/${RULE_ID}`]: () => json(rule({ relationType: 'call' })),
      [`PUT ${BASE}/auto-accept-rules/${RULE_ID}`]: async (req) => {
        put = { ifMatch: req.headers.get('if-match'), body: await req.json() };
        return json({ outcome: 'revised', rule: rule({ revision: 3, minConfidence: 0.97 }) });
      },
    });
    const t = testIo(env(), api.fetch);
    expect(
      await runCli(['rules', 'edit', RULE_ID, '-p', 'p', '--min', '0.97', '--type', 'any'], t.io),
    ).toBe(0);
    expect(put?.ifMatch).toBe('"r2"');
    expect(put?.body).toMatchObject({ minConfidence: 0.97, relationType: null, enabled: false });
    expect(t.out()).toContain('revised');
    expect(t.out()).toContain('earlier acceptances keep the revision that accepted them');
  });

  it('takes over a rule whose author is no longer an owner, also without a change', async () => {
    let body: unknown;
    const api = fakeApi({
      [`GET ${BASE}/auto-accept-rules/${RULE_ID}`]: () =>
        json(rule({ enabled: true, authorIsOwner: false })),
      [`PUT ${BASE}/auto-accept-rules/${RULE_ID}`]: async (req) => {
        body = await req.json();
        return json({ outcome: 'revised', rule: rule({ revision: 3, enabled: true }) });
      },
    });
    const t = testIo(env(), api.fetch);
    expect(await runCli(['rules', 'edit', RULE_ID, '-p', 'p'], t.io)).toBe(0);
    expect(body).toMatchObject({ enabled: true, minConfidence: 0.95 });
    expect(t.out()).toContain(`taken over ${RULE_ID}`);
  });

  it('names the fields the schema refused (422 without a reason)', async () => {
    const api = fakeApi({
      [`GET ${BASE}/auto-accept-rules/${RULE_ID}`]: () => json(rule()),
      [`PUT ${BASE}/auto-accept-rules/${RULE_ID}`]: () =>
        json(
          {
            type: 'urn:analyzr:problem:validation-failed',
            title: 'validation-failed',
            status: 422,
            code: 'validation-failed',
            detail: 'request validation failed',
            errors: [{ path: 'json.note', message: 'must not contain control characters' }],
          },
          422,
        ),
    });
    const t = testIo(env(), api.fetch);
    expect(await runCli(['rules', 'edit', RULE_ID, '-p', 'p', '--note', 'x'], t.io)).toBe(1);
    expect(t.err()).toContain(
      'the server refused the rule: note: must not contain control characters',
    );
  });

  it('reports a newer revision (412)', async () => {
    const api = fakeApi({
      [`GET ${BASE}/auto-accept-rules/${RULE_ID}`]: () => json(rule()),
      [`PUT ${BASE}/auto-accept-rules/${RULE_ID}`]: () =>
        json(
          {
            type: 'urn:analyzr:problem:revision-conflict',
            title: 'revision-conflict',
            status: 412,
            code: 'revision-conflict',
            headRev: 3,
          },
          412,
        ),
    });
    const t = testIo(env(), api.fetch);
    expect(await runCli(['rules', 'edit', RULE_ID, '-p', 'p', '--min', '0.97'], t.io)).toBe(1);
    expect(t.err()).toContain(`auto-accept rule ${RULE_ID} was changed meanwhile (now r3)`);
  });

  it('enable reports the open matches; disable does not look', async () => {
    const bodies: unknown[] = [];
    const api = fakeApi({
      [`GET ${BASE}/auto-accept-rules/${RULE_ID}`]: () => json(rule()),
      [`PUT ${BASE}/auto-accept-rules/${RULE_ID}`]: async (req) => {
        const body = (await req.json()) as { enabled: boolean };
        bodies.push(body);
        return json({ outcome: 'revised', rule: rule({ revision: 3, enabled: body.enabled }) });
      },
      [`POST ${BASE}/auto-accept-rules/${RULE_ID}/apply`]: (_req, url) => {
        expect(url.searchParams.get('dryRun')).toBe('true');
        return json(applyResult(true, 5));
      },
    });
    const on = testIo(env(), api.fetch);
    expect(await runCli(['rules', 'enable', RULE_ID, '-p', 'p'], on.io)).toBe(0);
    expect(on.out()).toContain('enabled: ');
    expect(on.out()).toContain(
      `5 open proposals match the rule already; rules are never retroactive: run analyzr rules apply ${RULE_ID} -p p`,
    );
    const off = testIo(env(), api.fetch);
    expect(await runCli(['rules', 'disable', RULE_ID, '-p', 'p'], off.io)).toBe(0);
    expect(off.out()).toContain('disabled: ');
    expect(bodies).toEqual([
      expect.objectContaining({ enabled: true }),
      expect.objectContaining({ enabled: false }),
    ]);
    expect(api.seen.filter((s) => s.path.endsWith('/apply'))).toHaveLength(1);
  });
});

describe('analyzr rules preview', () => {
  it('previews an unsaved rule from flags', async () => {
    let body: unknown;
    const api = fakeApi({
      [`POST ${BASE}/auto-accept-rules/preview`]: async (req) => {
        body = await req.json();
        return json(preview());
      },
    });
    const t = testIo(env(), api.fetch);
    expect(
      await runCli(
        [
          'rules',
          'preview',
          '-p',
          'p',
          '--kind',
          'placement',
          '--tier',
          'semantic',
          '--min',
          '80%',
        ],
        t.io,
      ),
    ).toBe(0);
    expect(body).toEqual({
      kind: 'placement',
      tier: 'semantic',
      minConfidence: 0.8,
      relationType: null,
      agentPrincipalId: null,
      llmModel: null,
      includeAdHoc: false,
      proposedBy: 'agent',
      derivedKind: null,
      converter: null,
    });
    expect(t.out()).toContain('preview: placement semantic ≥ 80%');
  });

  it('previews a saved rule changed by flags', async () => {
    let body: unknown;
    const api = fakeApi({
      [`GET ${BASE}/auto-accept-rules/${RULE_ID}`]: () => json(rule()),
      [`POST ${BASE}/auto-accept-rules/preview`]: async (req) => {
        body = await req.json();
        return json(preview());
      },
    });
    const t = testIo(env(), api.fetch);
    expect(
      await runCli(['rules', 'preview', RULE_ID, '-p', 'p', '--min', '0.9', '--json'], t.io),
    ).toBe(0);
    expect(body).toMatchObject({ kind: 'relation', tier: 'key', minConfidence: 0.9 });
    expect(JSON.parse(t.out())).toMatchObject({ history: { precision: 0.9 } });
  });
});

describe('analyzr rules apply and revoke', () => {
  function applyApi(
    count: number,
    real?: (body: unknown) => Response,
    head: { enabled?: boolean; authorIsOwner?: boolean } = {},
  ) {
    return fakeApi({
      [`POST ${BASE}/auto-accept-rules/${RULE_ID}/apply`]: async (req, url) => {
        if (url.searchParams.get('dryRun') === 'true') return json(applyResult(true, count, head));
        const body: unknown = await req.json();
        return real ? real(body) : json(applyResult(false, count));
      },
    });
  }

  it('prints the dry run and accepts nothing without --yes', async () => {
    const api = applyApi(2);
    const t = testIo(env(), api.fetch);
    expect(await runCli(['rules', 'apply', RULE_ID, '-p', 'p'], t.io)).toBe(1);
    expect(t.out()).toContain(`dry run: rule ${RULE_ID} r2 would accept 2 open proposals in p`);
    expect(t.out()).toContain(
      '  relation message a/b#Send → c/d#Receive  (agent:claude, claude-opus-5-5, key, 0.97)',
    );
    expect(t.err()).toContain(
      `run analyzr rules apply ${RULE_ID} -p p --yes to accept the 2 proposals`,
    );
    expect(api.seen).toHaveLength(1);
    const dry = testIo(env(), api.fetch);
    expect(await runCli(['rules', 'apply', RULE_ID, '-p', 'p', '--dry-run', '--yes'], dry.io)).toBe(
      0,
    );
    expect(api.seen).toHaveLength(2);
  });

  it('names the safeguard that keeps reconstructed models from rules (owner decision 30 (2))', async () => {
    const api = fakeApi({
      [`POST ${BASE}/auto-accept-rules/${RULE_ID}/apply`]: () =>
        json({
          ...applyResult(true, 1),
          blocked: [
            { reason: 'agent-upload', count: 2 },
            { reason: 'reconstructed-endpoint', count: 3 },
          ],
        }),
    });
    const t = testIo(env(), api.fetch);
    expect(await runCli(['rules', 'apply', RULE_ID, '-p', 'p', '--dry-run'], t.io)).toBe(0);
    expect(t.out()).toContain('  blocked by a safeguard: agent-upload 2, reconstructed-endpoint 3');
  });

  it('--yes applies with the revision and the dry run count', async () => {
    let real: unknown;
    const api = applyApi(2, (body) => {
      real = body;
      return json(applyResult(false, 2));
    });
    const t = testIo(env(), api.fetch);
    expect(await runCli(['rules', 'apply', RULE_ID, '-p', 'p', '--yes'], t.io)).toBe(0);
    expect(real).toEqual({ revision: 2, expectedCount: 2 });
    expect(t.out()).toContain(`rule ${RULE_ID} r2 accepted 2 proposals in p`);
  });

  it('a rule that is off: the dry run says to enable it first, never to run --yes', async () => {
    const api = applyApi(3, undefined, { enabled: false });
    const t = testIo(env(), api.fetch);
    expect(await runCli(['rules', 'apply', RULE_ID, '-p', 'p'], t.io)).toBe(1);
    expect(t.out()).toContain(`dry run: rule ${RULE_ID} r2 (off) would accept 3 open proposals`);
    expect(t.err()).toContain(
      `nothing accepted: the rule is off: enable it first with analyzr rules enable ${RULE_ID} -p p`,
    );
    expect(t.err()).not.toContain('--yes');
    // --yes changes nothing: only the two dry runs went out.
    const yes = testIo(env(), api.fetch);
    expect(await runCli(['rules', 'apply', RULE_ID, '-p', 'p', '--yes'], yes.io)).toBe(1);
    expect(api.seen).toHaveLength(2);
  });

  it('a rule whose author is no longer an owner: says how to take it over', async () => {
    const t = testIo(env(), applyApi(2, undefined, { authorIsOwner: false }).fetch);
    expect(await runCli(['rules', 'apply', RULE_ID, '-p', 'p', '--yes'], t.io)).toBe(1);
    expect(t.err()).toContain(
      `nothing accepted: the rule’s author is no longer an owner, so it accepts nothing: take it over with analyzr rules edit ${RULE_ID} -p p`,
    );
    expect(t.err()).not.toContain('Run analyzr rules apply');
  });

  it('a rule switched off meanwhile (409 rule-disabled) is not worth running again', async () => {
    const api = applyApi(2, () =>
      json(
        {
          type: 'urn:analyzr:problem:conflict',
          title: 'conflict',
          status: 409,
          code: 'conflict',
          detail: 'the rule is disabled; enable it first',
          count: 2,
          revision: 2,
          reason: 'rule-disabled',
        },
        409,
      ),
    );
    const t = testIo(env(), api.fetch);
    expect(await runCli(['rules', 'apply', RULE_ID, '-p', 'p', '--yes'], t.io)).toBe(1);
    expect(t.err()).toContain(
      `nothing changed: the rule is off: enable it first with analyzr rules enable ${RULE_ID} -p p`,
    );
    expect(t.err()).not.toContain('Run analyzr rules apply');
  });

  it('nothing to apply is no error', async () => {
    const t = testIo(env(), applyApi(0).fetch);
    expect(await runCli(['rules', 'apply', RULE_ID, '-p', 'p'], t.io)).toBe(0);
    expect(t.out()).toContain('would accept 0 open proposals');
  });

  it('reports a changed selection (409)', async () => {
    const api = applyApi(2, () =>
      json(
        {
          type: 'urn:analyzr:problem:conflict',
          title: 'conflict',
          status: 409,
          code: 'conflict',
          detail: 'the rule would accept 3 proposals now; preview it again',
          count: 3,
          revision: 2,
        },
        409,
      ),
    );
    const t = testIo(env(), api.fetch);
    expect(await runCli(['rules', 'apply', RULE_ID, '-p', 'p', '--yes'], t.io)).toBe(1);
    expect(t.err()).toContain(
      `the rule would accept 3 proposals now; preview it again; nothing changed. Run analyzr rules apply ${RULE_ID} again`,
    );
  });

  it('revokes by agent name: the dry run, then --yes with expectedCount', async () => {
    const bodies: unknown[] = [];
    const api = fakeApi({
      [`GET ${BASE}/agent-tokens`]: () => json({ items: TOKENS }),
      [`POST ${BASE}/auto-accept-revocations`]: async (req, url) => {
        bodies.push(await req.json());
        return json(revocation(url.searchParams.get('dryRun') === 'true', 1));
      },
    });
    const t = testIo(env(), api.fetch);
    expect(
      await runCli(
        ['rules', 'revoke', '-p', 'p', '--agent', 'claude', '--reason', 'Token geleakt', '--yes'],
        t.io,
      ),
    ).toBe(0);
    expect(bodies).toEqual([
      { agentPrincipalId: AGENT_PRN, reason: 'Token geleakt' },
      { agentPrincipalId: AGENT_PRN, reason: 'Token geleakt', expectedCount: 1 },
    ]);
    expect(t.out()).toContain('1 auto-acceptance revoked: 1 back to review, 0 obsolete');
    expect(t.out()).toContain('1 decided by a human since stay unchanged');
  });

  it('revoke needs a selection; --revision needs a rule; ids are split', async () => {
    const t = testIo(env(), fakeApi({}).fetch);
    expect(await runCli(['rules', 'revoke', '-p', 'p'], t.io)).toBe(1);
    expect(t.err()).toContain('name a rule id, --agent or --ids');
    const r = testIo(env(), fakeApi({}).fetch);
    expect(
      await runCli(['rules', 'revoke', '-p', 'p', '--ids', 'rel_x', '--revision', '2'], r.io),
    ).toBe(1);
    expect(r.err()).toContain('--revision needs a rule id');
    let body: unknown;
    const api = fakeApi({
      [`POST ${BASE}/auto-accept-revocations`]: async (req) => {
        body = await req.json();
        return json(revocation(true, 0));
      },
    });
    const ids = testIo(env(), api.fetch);
    expect(
      await runCli(
        [
          'rules',
          'revoke',
          RULE_ID,
          '-p',
          'p',
          '--revision',
          'r1',
          '--kind',
          'relation',
          '--ids',
          'rel_a,rel_b',
          'plc_c',
        ],
        ids.io,
      ),
    ).toBe(0);
    expect(body).toEqual({
      ruleId: RULE_ID,
      revision: 1,
      kind: 'relation',
      ids: ['rel_a', 'rel_b', 'plc_c'],
    });
    expect(ids.out()).toContain('dry run: 0 auto-acceptances would be revoked');
  });
});

describe('credentials', () => {
  it('refuses an agent token before any request', async () => {
    const api = fakeApi({});
    for (const argv of [
      ['rules', 'list', '-p', 'p'],
      ['rules', 'apply', RULE_ID, '-p', 'p', '--yes'],
      [
        'rules',
        'add',
        '-p',
        'p',
        '--name',
        'n',
        '--kind',
        'relation',
        '--tier',
        'key',
        '--min',
        '0.9',
      ],
    ]) {
      const t = testIo({ ...env(), ANALYZR_TOKEN: AGENT_TOKEN }, api.fetch);
      expect(await runCli(argv, t.io)).toBe(1);
      expect(t.err()).toContain('auto-accept rules are owner-only and agents never see them');
    }
    expect(api.seen).toHaveLength(0);
  });

  it('reports a 403 of the server', async () => {
    const api = fakeApi({
      [`GET ${BASE}/auto-accept-rules`]: () => problem(403, 'forbidden', 'owners only'),
    });
    const t = testIo(env(), api.fetch);
    expect(await runCli(['rules', 'list', '-p', 'p'], t.io)).toBe(1);
    expect(t.err()).toContain('list auto-accept rules of p failed (403 forbidden): owners only');
  });
});

describe('rules for derived calls (M6 S2c-3)', () => {
  const derivedRule = (extra: Record<string, unknown> = {}) =>
    rule({
      name: 'Aufrufe: Export ohne Engine',
      relationType: 'call',
      minConfidence: 0.9,
      proposedBy: 'rule',
      derivedKind: 'export',
      ...extra,
    });

  it('add --derived fixes kind, tier, type and minimum and prints the sources, no curve', async () => {
    let created: unknown;
    let previewed: unknown;
    const api = fakeApi({
      [`POST ${BASE}/auto-accept-rules`]: async (req) => {
        created = await req.json();
        return json({ outcome: 'created', rule: derivedRule({ revision: 1, enabled: true }) }, 201);
      },
      [`POST ${BASE}/auto-accept-rules/preview`]: async (req) => {
        previewed = await req.json();
        return json({
          ...preview(1),
          open: {
            count: 1,
            items: [
              {
                ...ITEM,
                type: 'call',
                proposedBy: 'rule',
                agent: { principalId: 'prn_r', handle: 'analyzr-rules' },
                llmModel: null,
                confidence: 0.9,
              },
            ],
            blocked: [{ reason: 'agent-upload', count: 2 }],
          },
          derivedGroups: [
            {
              derivedKind: 'export',
              converter: null,
              open: 1,
              blocked: 2,
              accepted: 5,
              rejected: 0,
            },
            {
              derivedKind: 'converted',
              converter: 'normalize-bpmn@0.1.0',
              open: 3,
              blocked: 0,
              accepted: 0,
              rejected: 1,
            },
            { derivedKind: 'none', converter: null, open: 0, blocked: 0, accepted: 2, rejected: 0 },
          ],
        });
      },
    });
    const t = testIo(env(), api.fetch);
    const code = await runCli(
      [
        'rules',
        'add',
        '-p',
        'p',
        '--name',
        'Aufrufe: Export ohne Engine',
        '--derived',
        'export',
        '--enable',
      ],
      t.io,
    );
    expect(t.err()).toBe('');
    expect(code).toBe(0);
    const fixed = {
      kind: 'relation',
      tier: 'key',
      minConfidence: 0.9,
      relationType: 'call',
      agentPrincipalId: null,
      llmModel: null,
      includeAdHoc: false,
      proposedBy: 'rule',
      derivedKind: 'export',
      converter: null,
    };
    expect(created).toEqual({
      name: 'Aufrufe: Export ohne Engine',
      enabled: true,
      note: null,
      ...fixed,
    });
    expect(previewed).toEqual(fixed);
    const out = t.out();
    expect(out).toContain('rule tier (derived call): export');
    expect(out).toContain('open now: 1 call would be accepted');
    expect(out).toContain('(rule tier (derived call), key, 0.90)');
    expect(out).toContain('blocked by a safeguard: agent-upload 2');
    expect(out).toContain('  export: 1 open, 2 blocked; humans accepted 5, rejected 0');
    expect(out).toContain(
      '  converted normalize-bpmn@0.1.0: 3 open, 0 blocked; humans accepted 0, rejected 1',
    );
    expect(out).toContain(
      '  none (no kind declared): 0 open, 0 blocked; humans accepted 2, rejected 0',
    );
    expect(out).not.toContain('curve');
    expect(out).toContain('rules are never retroactive: accept the 1 open proposal');
  });

  it('add --derived converted needs exactly one --converter; refuses the flags it fixes', async () => {
    let created: unknown;
    const api = fakeApi({
      [`POST ${BASE}/auto-accept-rules`]: async (req) => {
        created = await req.json();
        return json({ outcome: 'created', rule: derivedRule({ revision: 1 }) }, 201);
      },
      [`POST ${BASE}/auto-accept-rules/preview`]: () => json(preview()),
    });
    const run = async (...args: string[]) => {
      const t = testIo(env(), api.fetch);
      const code = await runCli(['rules', 'add', '-p', 'p', '--name', 'n', ...args], t.io);
      return { code, err: t.err() };
    };
    expect(
      await run('--derived', 'converted', '--converter', ' normalize-bpmn@0.1.0 '),
    ).toMatchObject({
      code: 0,
    });
    expect(created).toMatchObject({ derivedKind: 'converted', converter: 'normalize-bpmn@0.1.0' });
    created = undefined;
    for (const [args, message] of [
      [['--derived', 'converted'], '--derived converted needs --converter'],
      [['--derived', 'export', '--converter', 'x@1'], '--converter only with --derived converted'],
      [['--converter', 'x@1'], 'a rule for derived calls needs --derived'],
      [
        ['--derived', 'reconstructed'],
        'use export, converted or none (no rule accepts calls of reconstructed or as-told models)',
      ],
      [['--derived', 'export', '--min', '95%', '--kind', 'relation'], 'drop --kind, --min'],
      [
        ['--derived', 'export', '--type', 'call', '--agent', 'claude', '--model', 'm', '--ad-hoc'],
        'drop --type, --agent, --model, --ad-hoc',
      ],
      [['--derived', 'export', '--tier', 'key'], 'drop --tier'],
    ] as const) {
      const r = await run(...args);
      expect(r.code, args.join(' ')).toBe(1);
      expect(r.err, args.join(' ')).toContain(message);
    }
    expect(created).toBeUndefined();
  });

  it('edits only --derived, --converter, the name and the note; an agent rule never becomes one', async () => {
    const tokens = () => Promise.resolve([] as AgentToken[]);
    const base = draftOf(derivedRule() as never);
    expect(
      await mergeFlags(base, { derived: 'converted', converter: 'x@2', name: 'neu' }, tokens),
    ).toMatchObject({
      derivedKind: 'converted',
      converter: 'x@2',
      name: 'neu',
      minConfidence: 0.9,
    });
    const converted = { ...base, derivedKind: 'converted' as const, converter: 'x@1' };
    // a new converter only; switching to export drops it
    expect(await mergeFlags(converted, { converter: 'x@3' }, tokens)).toMatchObject({
      converter: 'x@3',
    });
    expect(await mergeFlags(converted, { derived: 'export' }, tokens)).toMatchObject({
      derivedKind: 'export',
      converter: null,
    });
    await expect(mergeFlags(base, { min: '0.95' }, tokens)).rejects.toThrow('drop --min');
    await expect(
      mergeFlags(draftOf(rule() as never), { derived: 'export' }, tokens),
    ).rejects.toThrow('an agent rule never becomes a rule for derived calls');
    expect(parseDerived('none')).toBe('none');
  });

  it('names a rule for derived calls in criteria, list lines and the system line', () => {
    expect(
      criteriaText({
        kind: 'relation',
        tier: 'key',
        minConfidence: 0.9,
        proposedBy: 'rule',
        derivedKind: 'none',
      }),
    ).toBe('rule tier (derived call): none (no kind declared)');
    expect(
      criteriaText({
        kind: 'relation',
        tier: 'key',
        minConfidence: 0.9,
        proposedBy: 'rule',
        derivedKind: 'converted',
        converter: 'x@1',
      }),
    ).toBe('rule tier (derived call): converted x@1');
    expect(systemLine({ ...SYSTEM, proposed: 0 } as never)).toBe(
      'system rule analyzr-rules/1.0.0 "Eindeutige Aufrufe": call relations of modelled callers, always on, read-only; 31 accepted',
    );
    expect(formatPreview({ ...preview(0), derivedGroups: [] } as never, true)).toContain(
      'sources: no unique calls from derived models a rule can name',
    );
  });
});

describe('analyzr rules pre-trust (M6 S2c-4)', () => {
  const REV_A = 'rev_01J9Z3N4X5Q6R7S8T9V0W1X2A1';
  const REV_B = 'rev_01J9Z3N4X5Q6R7S8T9V0W1X2B1';
  const LIST = {
    count: 3,
    models: [
      {
        modelId: 'mdl_01J9Z3N4X5Q6R7S8T9V0W1X2A1',
        modelKey: 'vertrieb/auftrag',
        modelName: 'Auftragsabwicklung',
        revisionId: REV_A,
        rev: 1,
        reasons: ['no-engine'],
        derivedKind: null,
        converter: null,
        count: 2,
        calls: [
          { relationId: 'rel_1', from: 'vertrieb/auftrag#Call_A', to: 'finanzen/rechnung#P' },
          { relationId: 'rel_2', from: 'vertrieb/auftrag#Call_B', to: 'versand/alt#P' },
        ],
      },
      {
        modelId: 'mdl_01J9Z3N4X5Q6R7S8T9V0W1X2B1',
        modelKey: 'lager/einlagerung',
        modelName: null,
        revisionId: REV_B,
        rev: 3,
        reasons: ['agent-upload', 'converted'],
        derivedKind: 'converted',
        converter: 'normalize-bpmn@0.1.0',
        count: 1,
        calls: [
          { relationId: 'rel_3', from: 'lager/einlagerung#Call_C', to: 'finanzen/rechnung#P' },
        ],
      },
    ],
  } as const;
  const NONE = { count: 0, items: [], ofProposed: 0, byRule: [] };

  /** The list, and the review answering as the server would for the named revisions. */
  function preTrustApi(auto = NONE, real?: (body: { expectedCount?: number }) => Response) {
    const bodies: unknown[] = [];
    const api = fakeApi({
      [`GET ${BASE}/pre-trust-calls`]: () => json(LIST),
      [`POST ${BASE}/pre-trust-calls/review`]: async (req, url) => {
        const body = (await req.json()) as {
          verdict: 'derived' | 'modelled';
          revisionIds: string[];
          expectedCount?: number;
        };
        bodies.push(body);
        const count = LIST.models
          .filter((m) => body.revisionIds.includes(m.revisionId))
          .reduce((n, m) => n + m.count, 0);
        const dryRun = url.searchParams.get('dryRun') === 'true';
        if (!dryRun && real) return real(body);
        return json({
          dryRun,
          verdict: body.verdict,
          revisions: body.revisionIds.length,
          count,
          toProposed: body.verdict === 'derived' ? count : 0,
          autoAcceptedCalls: body.verdict === 'derived' ? auto : NONE,
        });
      },
    });
    return { api, bodies };
  }

  it('lists the models with their reasons and calls, and says what to do', async () => {
    const { api } = preTrustApi();
    const t = testIo(env(), api.fetch);
    expect(await runCli(['rules', 'pre-trust', '-p', 'p'], t.io)).toBe(0);
    expect(api.seen[0]?.authorization).toBe(`Bearer ${OWNER_KEY}`);
    expect(t.out()).toBe(
      [
        '3 calls in p accepted before the trust rule; their callers would be derived today:',
        '  vertrieb/auftrag "Auftragsabwicklung" (r1): 2 calls (no engine)',
        '    vertrieb/auftrag#Call_A → finanzen/rechnung#P',
        '    vertrieb/auftrag#Call_B → versand/alt#P',
        '  lager/einlagerung (r3): 1 call (agent token, converted)',
        '    lager/einlagerung#Call_C → finanzen/rechnung#P',
        'next: send them back to review with analyzr rules pre-trust --revoke -p p, or keep them accepted with --keep (each model is decided once; --model narrows)',
        '',
      ].join('\n'),
    );
    const j = testIo(env(), api.fetch);
    expect(
      await runCli(
        ['rules', 'pre-trust', '-p', 'p', '--json', '--model', 'lager/einlagerung'],
        j.io,
      ),
    ).toBe(0);
    expect(JSON.parse(j.out())).toEqual({ count: 1, models: [LIST.models[1]] });
  });

  it('--revoke prints the dry run and changes nothing without --yes', async () => {
    const { api, bodies } = preTrustApi();
    const t = testIo(env(), api.fetch);
    expect(await runCli(['rules', 'pre-trust', '-p', 'p', '--revoke'], t.io)).toBe(1);
    expect(t.out()).toContain(
      'dry run: 3 calls of 2 models in p would go back to review: 3 would become proposals of the rule tier',
    );
    expect(t.err()).toContain(
      'nothing changed yet: run the command again with --yes to send the 3 calls back to review',
    );
    expect(bodies).toEqual([{ verdict: 'derived', revisionIds: [REV_A, REV_B] }]);
  });

  it('--revoke --yes sends the dry run’s count; names the rules that accept again and the review link', async () => {
    const { api, bodies } = preTrustApi({
      count: 1,
      items: [],
      ofProposed: 1,
      byRule: [{ ruleId: RULE_ID, ruleName: 'Aufrufe: ohne Angabe', count: 1 }],
    } as never);
    const t = testIo(env(), api.fetch);
    expect(
      await runCli(
        ['rules', 'pre-trust', '-p', 'p', '--revoke', '--yes', '--model', 'vertrieb/auftrag'],
        t.io,
      ),
    ).toBe(0);
    expect(bodies).toEqual([
      { verdict: 'derived', revisionIds: [REV_A] },
      { verdict: 'derived', revisionIds: [REV_A], expectedCount: 2 },
    ]);
    expect(t.out()).toContain(
      '2 calls of 1 model in p went back to review: 2 became proposals of the rule tier',
    );
    expect(t.out()).toContain(
      'your rules for derived calls accepted 1 of them again: "Aufrufe: ohne Angabe" 1',
    );
    expect(t.out()).toContain(
      'next: accept them in the web review („Gesammelt annehmen“):\n  http://127.0.0.1:7400/projects/p/review?bulk=calls',
    );
  });

  it('--keep --yes keeps them; a changed list (409) changes nothing', async () => {
    const { api, bodies } = preTrustApi();
    const t = testIo(env(), api.fetch);
    expect(await runCli(['rules', 'pre-trust', '-p', 'p', '--keep', '--yes'], t.io)).toBe(0);
    expect(bodies.at(-1)).toEqual({
      verdict: 'modelled',
      revisionIds: [REV_A, REV_B],
      expectedCount: 3,
    });
    expect(t.out()).toContain(
      '3 calls of 2 models in p stay accepted; the models are never listed again',
    );
    const conflict = preTrustApi(NONE, () =>
      problem(409, 'conflict', '2 calls are listed for these revisions now; run the dry run again'),
    );
    const c = testIo(env(), conflict.api.fetch);
    expect(await runCli(['rules', 'pre-trust', '-p', 'p', '--keep', '--yes'], c.io)).toBe(1);
    expect(c.err()).toContain('nothing changed. Run analyzr rules pre-trust again');
    // The dry run refuses a model no longer listed the same way.
    const gone = fakeApi({
      [`GET ${BASE}/pre-trust-calls`]: () => json(LIST),
      [`POST ${BASE}/pre-trust-calls/review`]: () =>
        problem(
          409,
          'conflict',
          '1 of the revisions are not listed now (already reviewed, uploaded again, or nothing of theirs to review); list them again',
        ),
    });
    const g = testIo(env(), gone.fetch);
    expect(await runCli(['rules', 'pre-trust', '-p', 'p', '--revoke'], g.io)).toBe(1);
    expect(g.err()).toContain(
      'list them again; nothing changed. Run analyzr rules pre-trust again',
    );
    expect(gone.seen.filter((s) => s.method === 'POST')).toHaveLength(1);
  });

  it('refuses conflicting flags, an unknown model and an agent token before reviewing', async () => {
    const { api } = preTrustApi();
    const both = testIo(env(), api.fetch);
    expect(await runCli(['rules', 'pre-trust', '-p', 'p', '--revoke', '--keep'], both.io)).toBe(1);
    expect(both.err()).toContain('--revoke and --keep exclude each other');
    const yes = testIo(env(), api.fetch);
    expect(await runCli(['rules', 'pre-trust', '-p', 'p', '--yes'], yes.io)).toBe(1);
    expect(yes.err()).toContain('--yes needs --revoke');
    expect(api.seen).toHaveLength(0);
    const unknown = testIo(env(), api.fetch);
    expect(
      await runCli(['rules', 'pre-trust', '-p', 'p', '--revoke', '--model', 'x/y'], unknown.io),
    ).toBe(1);
    expect(unknown.err()).toContain(
      'not listed: x/y; listed models: vertrieb/auftrag, lager/einlagerung',
    );
    const agent = testIo({ ...env(), ANALYZR_TOKEN: AGENT_TOKEN }, api.fetch);
    expect(await runCli(['rules', 'pre-trust', '-p', 'p'], agent.io)).toBe(1);
    expect(agent.err()).toContain('auto-accept rules are owner-only');
    expect(api.seen.filter((s) => s.method === 'POST')).toHaveLength(0);
  });

  it('formats the system line, an empty list and a dry run of „Behalten“', () => {
    expect(systemLine({ ...SYSTEM, proposed: 0, preTrust: 3 } as never)).toBe(
      'system rule analyzr-rules/1.0.0 "Eindeutige Aufrufe": call relations of modelled callers, always on, read-only; 31 accepted, 3 accepted before the trust rule from callers that would be derived today (review them: analyzr rules pre-trust)',
    );
    expect(formatPreTrustList({ models: [] }, 'p')).toEqual([
      'nothing in p was accepted before the trust rule from a caller that would be derived today',
    ]);
    expect(
      formatPreTrustReview(
        {
          dryRun: true,
          verdict: 'modelled',
          revisions: 1,
          count: 1,
          toProposed: 0,
          autoAcceptedCalls: NONE,
        },
        'p',
        'http://127.0.0.1:7400',
      ),
    ).toEqual([
      'dry run: 1 call of 1 model in p would stay accepted; the model would never be listed again',
    ]);
    // The rules' acceptances among these calls (`ofProposed`), the others apart.
    expect(
      formatPreTrustReview(
        {
          dryRun: true,
          verdict: 'derived',
          revisions: 1,
          count: 2,
          toProposed: 2,
          autoAcceptedCalls: {
            count: 3,
            items: [],
            ofProposed: 1,
            byRule: [{ ruleId: RULE_ID, ruleName: 'Export', count: 3 }],
          },
        },
        'p',
        'http://127.0.0.1:7400',
      ),
    ).toEqual([
      'dry run: 2 calls of 1 model in p would go back to review: 2 would become proposals of the rule tier',
      '  your rules for derived calls would accept 1 of them again (and 2 other proposals): "Export" 3',
    ]);
  });

  it('links the review without the URL’s trailing slashes', () => {
    const result = {
      dryRun: false,
      verdict: 'derived',
      revisions: 1,
      count: 2,
      toProposed: 2,
      autoAcceptedCalls: NONE,
    } as const;
    const lines = [
      '2 calls of 1 model in p went back to review: 2 became proposals of the rule tier',
      'next: accept them in the web review („Gesammelt annehmen“):',
      '  http://127.0.0.1:7400/projects/p/review?bulk=calls',
    ];
    expect(formatPreTrustReview(result, 'p', 'http://127.0.0.1:7400')).toEqual(lines);
    expect(formatPreTrustReview(result, 'p', 'http://127.0.0.1:7400//')).toEqual(lines);
    // `/\/+$/` took about 6.5 s on 100,000 slashes followed by another character
    const run = '/'.repeat(100_000);
    const started = performance.now();
    const kept = formatPreTrustReview(result, 'p', `http://127.0.0.1:7400${run}x`);
    const stripped = formatPreTrustReview(result, 'p', `http://127.0.0.1:7400${run}`);
    expect(performance.now() - started).toBeLessThan(500);
    expect(kept[2]).toBe(`  http://127.0.0.1:7400${run}x/projects/p/review?bulk=calls`);
    expect(stripped).toEqual(lines);
  });

  it('--json with nothing listed answers in the review’s shape', async () => {
    const api = fakeApi({
      [`GET ${BASE}/pre-trust-calls`]: () => json({ count: 0, models: [] }),
    });
    const t = testIo(env(), api.fetch);
    expect(
      await runCli(['rules', 'pre-trust', '-p', 'p', '--revoke', '--yes', '--json'], t.io),
    ).toBe(0);
    expect(JSON.parse(t.out())).toEqual({
      dryRun: false,
      verdict: 'derived',
      revisions: 0,
      count: 0,
      toProposed: 0,
      autoAcceptedCalls: { count: 0, items: [], ofProposed: 0, byRule: [] },
    });
    const keep = testIo(env(), api.fetch);
    expect(await runCli(['rules', 'pre-trust', '-p', 'p', '--keep', '--json'], keep.io)).toBe(0);
    expect(JSON.parse(keep.out())).toMatchObject({ dryRun: true, verdict: 'modelled', count: 0 });
    expect(api.seen.filter((c) => c.method === 'POST')).toHaveLength(0);
  });
});
