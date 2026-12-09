/**
 * Withdrawals of many live placement proposals at once in multi-row writes
 * (targeted check of 2026-12-09, owner decision 2): a chain save's or a
 * chain deletion's withdrawal of every live proposal on the removed steps
 * (`withdrawProposalsOnRemovedSteps`) and a token revocation's withdrawal of
 * the revoked principal's live proposals (`withdrawPlacementProposalsOf`)
 * write exactly what they wrote one statement per row: each against the
 * loop it replaced, each on a memory of its own, through the same scenario
 * (rule proposals, an ad-hoc agent and a pipeline agent proposing on the
 * same placements, a human's acceptance and hold under live proposals).
 * Compared: the result, the events in seq order with their payloads, every
 * placement with its state and version, every assertion with its seq; ids
 * replaced by natural keys and seqs. The store reads a chain's placements
 * in reverse here, so the natural key order is the writers' own.
 */
import type { PrincipalId, ProjectId, Ref, SubmissionId, ValueChainId } from '@analyzr/contracts';
import { describe, expect, it, vi } from 'vitest';

import type { Actor } from '../../src/domain/actor.ts';
import type {
  PlacementAssertionRecord,
  StepKey,
  Tx,
  ValueChainRecord,
} from '../../src/domain/ports.ts';
import { currentStances } from '../../src/domain/status.ts';
import { loadChainState } from '../../src/domain/value-chain/chain-state.ts';
import {
  byPlacement,
  endpointsOf,
  placementKey,
  preparePlacementAssertion,
  refreshPlacement,
  type PlacementEndpoints,
} from '../../src/domain/value-chain/placement-state.ts';
import {
  applyPlacementProposal,
  recordPlacementDecision,
  withdrawPlacementStance,
  withdrawProposalsOnRemovedSteps,
  type PlacementContext,
} from '../../src/domain/value-chain/placements.ts';
import { withdrawPlacementProposalsOf } from '../../src/domain/value-chain/revocation.ts';
import { recomputeRulePlacements } from '../../src/domain/value-chain/rules.ts';
import { PROJECT, RULES } from '../support/open-questions.ts';
import {
  CHAIN,
  HUMAN,
  normalized,
  placementMemory,
  type MemoryHead,
  type PlacementMemory,
} from '../support/placement-memory.ts';

// The revocation reads the chain's endpoints through loadChainState: here the memory's head.
vi.mock(import('../../src/domain/value-chain/chain-state.ts'), async (importOriginal) => ({
  ...(await importOriginal()),
  loadChainState: vi.fn(),
}));

const human: Actor = {
  principalId: HUMAN,
  kind: 'user',
  handle: 'mensch',
  clientId: 'analyzr-web',
  interactive: true,
  scopes: [],
  binding: null,
};
const agent = (name: string): Actor => ({
  principalId: `prn_${'0'.repeat(26 - name.length)}${name}` as PrincipalId,
  kind: 'service',
  handle: name.toLowerCase(),
  clientId: `agt_${name.toLowerCase()}`,
  interactive: false,
  scopes: [],
  binding: null,
});
const ADHOC = agent('ADHOC');
const PIPELINE = agent('PIPELINE');
const SUBMISSION = `sub_${'0'.repeat(26)}` as SubmissionId;

const head: MemoryHead = {
  steps: [
    ['s1', 'Auftrag'],
    ['s2', 'Rechnung'],
    ['s3', 'Versand'],
    ['s4', 'Lager'],
  ],
  processes: [
    ['a/auftrag#P1', 'Auftrag'],
    ['a/auftrag#P2', 'Auftrag'],
    ['b/rechnung#P', 'Rechnung'],
    ['c/versand#P', 'Versand'],
    ['d/lager#P', 'Lager'],
  ],
};

/** An agent's proposals on the head, ad hoc or from a submission. */
async function propose(
  m: PlacementMemory,
  actor: Actor,
  submissionId: SubmissionId | null,
  items: [elementId: string, processRef: string][],
) {
  const placements = [...m.placements.values()];
  const ctx: PlacementContext = {
    tx: m.tx,
    projectId: PROJECT,
    actor,
    valueChainId: CHAIN,
    endpoints: m.state(head).endpoints,
    placements: new Map(
      placements.map((p) => [placementKey(CHAIN, p.elementId, p.generation, p.processRef), p]),
    ),
    histories: byPlacement<PlacementAssertionRecord>(
      [...m.assertions].sort((a, b) => a.seq - b.seq),
    ),
    declared: null,
    submissionId,
  };
  for (const [elementId, processRef] of items) {
    await applyPlacementProposal(ctx, {
      elementId,
      generation: 1,
      processRef: processRef as Ref,
      tier: 'semantic',
      confidence: 0.8,
      rationale: `${actor.handle}: ${elementId}`,
      evidence: [processRef],
      question: null,
    });
  }
}

async function decide(
  m: PlacementMemory,
  elementId: string,
  processRef: string,
  verdict: 'accept' | 'hold',
) {
  const placement = m.placement(elementId, processRef);
  await recordPlacementDecision(
    m.tx,
    PROJECT,
    human,
    placement,
    m.history(placement.id),
    m.state(head).endpoints,
    {
      verdict,
      rationale: verdict === 'hold' ? 'Erst klären' : null,
      question: null,
      label: null,
      linkedPlacementId: null,
      tier: null,
      confidence: null,
    },
  );
}

/**
 * Rule proposals on every step's process, the ad-hoc agent's on s1, s2 and s3, the pipeline
 * agent's on s2 and s3, then a human accepts s3's placement (three live proposals under it)
 * and holds s2's (the rule's proposal live under it).
 */
async function scenario(): Promise<PlacementMemory> {
  const m = placementMemory();
  await recomputeRulePlacements(m.tx, m.state(head), RULES);
  await propose(m, ADHOC, null, [
    ['s1', 'b/rechnung#P'],
    ['s2', 'a/auftrag#P1'],
    ['s3', 'c/versand#P'],
  ]);
  await propose(m, PIPELINE, SUBMISSION, [
    ['s2', 'd/lager#P'],
    ['s3', 'c/versand#P'],
  ]);
  await decide(m, 's3', 'c/versand#P', 'accept');
  await decide(m, 's2', 'b/rechnung#P', 'hold');
  return m;
}

/** The memory's tx reading a chain's placements in reverse, with the one live chain. */
function readingInReverse(m: PlacementMemory): Tx {
  const chain = {
    id: CHAIN,
    projectId: PROJECT,
    key: 'main',
    headRevisionId: 'vcr_1',
    deletedSeq: null,
  } as unknown as ValueChainRecord;
  return {
    ...m.tx,
    placements: {
      ...m.tx.placements,
      forChain: async (projectId: ProjectId, valueChainId: ValueChainId) =>
        (await m.tx.placements.forChain(projectId, valueChainId)).reverse(),
    },
    valueChains: { ...m.tx.valueChains, list: () => Promise.resolve([chain]) },
  };
}

const naturalOrder = <T extends { elementId: string; generation: number; processRef: string }>(
  a: T,
  b: T,
) =>
  (a.elementId < b.elementId ? -1 : a.elementId > b.elementId ? 1 : 0) ||
  a.generation - b.generation ||
  (a.processRef < b.processRef ? -1 : a.processRef > b.processRef ? 1 : 0);

/** `withdrawProposalsOnRemovedSteps` as it was written before, one statement per row. */
async function removedRowByRow(
  tx: Tx,
  actor: Actor,
  endpoints: PlacementEndpoints,
  removed: readonly StepKey[],
  reason: string,
): Promise<number> {
  const gone = new Set(removed.map((k) => `${k.elementId}\u0000${k.generation}`));
  const affected = (await tx.placements.forChain(PROJECT, CHAIN))
    .filter((p) => gone.has(`${p.elementId}\u0000${p.generation}`))
    .sort(naturalOrder);
  const histories = byPlacement(
    await tx.placementAssertions.listForPlacements(
      PROJECT,
      affected.map((p) => p.id),
    ),
  );
  const by = { principalId: actor.principalId, clientId: actor.clientId };
  let withdrawn = 0;
  for (const placement of affected) {
    let history: PlacementAssertionRecord[] = histories.get(placement.id) ?? [];
    const live = currentStances(history).filter((a) => a.kind === 'proposal');
    if (live.length === 0) continue;
    const current = endpointsOf(endpoints, placement);
    for (const stance of live) {
      const withdrawal = await preparePlacementAssertion(
        tx,
        PROJECT,
        placement,
        {
          kind: 'withdrawal',
          verdict: null,
          sourceKind: stance.sourceKind,
          principalId: stance.principalId,
          clientId: by.clientId,
          declared: null,
          submissionId: null,
          tier: null,
          confidence: null,
          rationale: reason,
          evidence: null,
          question: null,
          label: null,
          linkedPlacementId: null,
          stepFp: current.step ?? null,
          processFp: current.process ?? null,
          stepHash: null,
          processHash: null,
        },
        by,
      );
      await tx.placementAssertions.insert(withdrawal);
      history = [...history, withdrawal];
    }
    await refreshPlacement(tx, PROJECT, placement, history, current, { touched: true, ...by });
    withdrawn += live.length;
  }
  return withdrawn;
}

/** `withdrawPlacementProposalsOf` as it was written before, one statement per row. */
async function revokedRowByRow(
  tx: Tx,
  actor: Actor,
  principalId: PrincipalId,
  endpoints: PlacementEndpoints,
  reason: string,
) {
  const placements = await tx.placements.forChain(PROJECT, CHAIN);
  const histories = byPlacement<PlacementAssertionRecord>(
    await tx.placementAssertions.listForChain(PROJECT, CHAIN),
  );
  const own = (id: PlacementAssertionRecord['placementId']) =>
    currentStances(histories.get(id) ?? []).find(
      (a) => a.principalId === principalId && a.kind === 'proposal',
    );
  const ctx: PlacementContext = {
    tx,
    projectId: PROJECT,
    actor,
    valueChainId: CHAIN,
    endpoints,
    placements: new Map(
      placements.map((p) => [placementKey(CHAIN, p.elementId, p.generation, p.processRef), p]),
    ),
    histories,
    declared: null,
    submissionId: null,
  };
  let withdrawn = 0;
  const lost = new Set<string>();
  for (const placement of placements.filter((p) => own(p.id)).sort(naturalOrder)) {
    const stance = own(placement.id);
    if (!stance) continue;
    await withdrawPlacementStance(ctx, placement, stance, reason, {
      principalId: actor.principalId,
      clientId: actor.clientId,
    });
    withdrawn++;
    if (stance.submissionId !== null) lost.add(placement.processRef);
  }
  return { withdrawn, pipelineLost: lost.size > 0 ? new Map([[CHAIN, lost]]) : new Map() };
}

/** Each multi-row write at most once, none of the one-row writes. */
function multiRowOnly(m: PlacementMemory, from: number) {
  const calls = m.statements.slice(from);
  expect(calls.length).toBeGreaterThan(0);
  expect(new Set(calls).size).toBe(calls.length);
  expect(calls.every((c) => c.endsWith('Many'))).toBe(true);
}

const changes = (m: PlacementMemory, from: number) =>
  m.events
    .slice(from)
    .map(
      (e) =>
        `${e.type} ${String(e.payload['elementId'])} ${String(e.payload['process'])} ` +
        `${e.principalId}`,
    );

describe('withdrawals of many live placement proposals in multi-row writes', () => {
  it('withdraws the live proposals on removed steps as one statement per row did', async () => {
    const batched = await scenario();
    const reference = await scenario();
    expect(normalized(batched)).toEqual(normalized(reference));
    // A chain save removes s2 and s3.
    const saved: MemoryHead = { ...head, steps: [head.steps[0]!, head.steps[3]!] };
    const removed: StepKey[] = [
      { elementId: 's2', generation: 1 },
      { elementId: 's3', generation: 1 },
    ];
    const reason = 'Schritt in Revision 2 entfernt';
    const from = { events: batched.events.length, statements: batched.statements.length };
    const n = await withdrawProposalsOnRemovedSteps(
      readingInReverse(batched),
      PROJECT,
      human,
      CHAIN,
      batched.state(saved).endpoints,
      removed,
      reason,
    );
    expect(n).toBe(
      await removedRowByRow(reference.tx, human, reference.state(saved).endpoints, removed, reason),
    );
    expect(n).toBe(6);
    expect(normalized(batched)).toEqual(normalized(reference));
    multiRowOnly(batched, from.statements);
    // Per placement in natural key order: each withdrawal (under its proposer, caused by
    // the human), then the endpoint change of a placement that stays open.
    const R = RULES;
    const A = ADHOC.principalId;
    const P = PIPELINE.principalId;
    expect(changes(batched, from.events)).toEqual([
      `placement.withdrawn s2 a/auftrag#P1 ${HUMAN}`,
      `placement.withdrawn s2 b/rechnung#P ${HUMAN}`,
      `placement.endpoint_changed s2 b/rechnung#P ${HUMAN}`,
      `placement.withdrawn s2 d/lager#P ${HUMAN}`,
      `placement.withdrawn s3 c/versand#P ${HUMAN}`,
      `placement.withdrawn s3 c/versand#P ${HUMAN}`,
      `placement.withdrawn s3 c/versand#P ${HUMAN}`,
      `placement.endpoint_changed s3 c/versand#P ${HUMAN}`,
    ]);
    expect(
      batched.events
        .slice(from.events)
        .filter((e) => e.type === 'placement.withdrawn')
        .map((e) => e.payload['principalId']),
    ).toEqual([A, R, P, R, A, P]);
    const status = (elementId: string, processRef: string) => {
      const p = batched.placement(elementId, processRef);
      return `${p.status}/${p.endpointState}`;
    };
    expect(status('s2', 'a/auftrag#P1')).toBe('obsolete/missing');
    expect(status('s2', 'b/rechnung#P')).toBe('held/missing');
    expect(status('s3', 'c/versand#P')).toBe('accepted/missing');
    // Nothing removed, or no live proposal on what was: nothing written.
    const quiet = batched.statements.length;
    expect(
      await withdrawProposalsOnRemovedSteps(
        readingInReverse(batched),
        PROJECT,
        human,
        CHAIN,
        batched.state(saved).endpoints,
        removed,
        reason,
      ),
    ).toBe(0);
    expect(batched.statements.length).toBe(quiet);
  });

  it('withdraws a revoked principal’s live proposals as one statement per row did', async () => {
    const batched = await scenario();
    const reference = await scenario();
    // c/versand#P is gone, then the ad-hoc agent's token is revoked, then the pipeline
    // agent's: the accepted placement on s3 stays open, so the first withdrawal there moves
    // its end, an event caused by the revoking human.
    const changed: MemoryHead = {
      ...head,
      processes: head.processes.filter(([ref]) => ref !== 'c/versand#P'),
    };
    vi.mocked(loadChainState).mockResolvedValue(batched.state(changed));
    const reason = 'Token widerrufen';
    const expected = new Map([
      [
        ADHOC,
        [
          `placement.withdrawn s1 b/rechnung#P ${HUMAN}`,
          `placement.withdrawn s2 a/auftrag#P1 ${HUMAN}`,
          `placement.withdrawn s3 c/versand#P ${HUMAN}`,
          `placement.endpoint_changed s3 c/versand#P ${HUMAN}`,
        ],
      ],
      [
        PIPELINE,
        [
          `placement.withdrawn s2 d/lager#P ${HUMAN}`,
          `placement.withdrawn s3 c/versand#P ${HUMAN}`,
        ],
      ],
    ]);
    for (const [revoked, events] of expected) {
      const from = { events: batched.events.length, statements: batched.statements.length };
      const result = await withdrawPlacementProposalsOf(
        readingInReverse(batched),
        human,
        PROJECT,
        revoked.principalId,
        reason,
      );
      expect(result).toEqual(
        await revokedRowByRow(
          reference.tx,
          human,
          revoked.principalId,
          reference.state(changed).endpoints,
          reason,
        ),
      );
      expect(normalized(batched)).toEqual(normalized(reference));
      multiRowOnly(batched, from.statements);
      expect(changes(batched, from.events)).toEqual(events);
      // Each withdrawal recorded under the revoked principal, caused by the human on the web.
      expect(
        batched.events
          .slice(from.events)
          .filter((e) => e.type === 'placement.withdrawn')
          .map((e) => [e.payload['principalId'], e.clientId]),
      ).toEqual(events.slice(0, result.withdrawn).map(() => [revoked.principalId, 'analyzr-web']));
    }
    expect(batched.placement('s3', 'c/versand#P').status).toBe('accepted');
    expect(batched.placement('s2', 'd/lager#P').status).toBe('obsolete');
    // Nothing live left: nothing written, nothing lost.
    const quiet = batched.statements.length;
    expect(
      await withdrawPlacementProposalsOf(
        readingInReverse(batched),
        human,
        PROJECT,
        PIPELINE.principalId,
        reason,
      ),
    ).toEqual({ withdrawn: 0, pipelineLost: new Map() });
    expect(batched.statements.length).toBe(quiet);
  });
});
