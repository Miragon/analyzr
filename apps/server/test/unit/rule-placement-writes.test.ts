/**
 * The rule tier's placements in multi-row writes (review of 2026-12-08,
 * „Batchen, Grenze bleibt“) write exactly what one statement per row wrote:
 * `recomputeRulePlacements` against the loop it replaced (every planned
 * proposal through `applyPlacementProposal`, then every withdrawal through
 * `withdrawPlacementStance`, as on `45d810a`), each on a memory of its own,
 * through the same runs and human decisions: new placements, duplicates,
 * proposals a human decision suppresses, a rejection reopened, withdrawals
 * of a renamed step's placements (an accepted one turns `changed`, with its
 * `placement.endpoint_changed`), a process gone and back (obsolete, then
 * proposed again with its `endpoint_changed`), links, and a chain save that
 * names the saving human. Compared after every run: the events in seq order
 * with their payloads, every placement with its state and version, every
 * assertion with its seq, ids replaced by their natural keys and seqs.
 */
import type { PrincipalId } from '@analyzr/contracts';
import { describe, expect, it } from 'vitest';

import type { Actor } from '../../src/domain/actor.ts';
import { byPlacement, placementKey } from '../../src/domain/value-chain/placement-state.ts';
import {
  applyPlacementProposal,
  recordPlacementDecision,
  withdrawPlacementStance,
  type PlacementContext,
} from '../../src/domain/value-chain/placements.ts';
import {
  RULE_CONFIDENCE,
  RULE_WITHDRAWAL,
  planRulePlacements,
  recomputeRulePlacements,
  rulesActor,
  type RuleRecompute,
} from '../../src/domain/value-chain/rules.ts';
import { RULES } from '../support/open-questions.ts';
import {
  CHAIN,
  HUMAN,
  placementMemory,
  type MemoryHead,
  type PlacementMemory,
} from '../support/placement-memory.ts';

/** The rule tier's run as it was written before, one statement per row (`45d810a`). */
async function rowByRow(
  m: PlacementMemory,
  head: MemoryHead,
  options: { endpointCause?: { principalId: PrincipalId; clientId: string | null } },
): Promise<RuleRecompute> {
  const state = m.state(head);
  const { chain } = state;
  const placements = await m.tx.placements.forChain(chain.projectId, chain.id);
  const histories = byPlacement(
    await m.tx.placementAssertions.listForChain(chain.projectId, chain.id),
  );
  const plan = planRulePlacements({
    valueChainId: chain.id,
    steps: state.structure.steps,
    processFacts: state.processFacts,
    live: state.live,
    endpoints: state.endpoints,
    placements,
    histories,
    rulesPrincipalId: RULES,
  });
  const ctx: PlacementContext = {
    tx: m.tx,
    projectId: chain.projectId,
    actor: rulesActor(RULES),
    valueChainId: chain.id,
    endpoints: state.endpoints,
    placements: new Map(
      placements.map((p) => [placementKey(chain.id, p.elementId, p.generation, p.processRef), p]),
    ),
    histories,
    declared: null,
    submissionId: null,
    proposer: { sourceKind: 'rule', principalId: RULES },
    ...(options.endpointCause ? { endpointCause: options.endpointCause } : {}),
  };
  const result: RuleRecompute = { proposed: 0, withdrawn: 0 };
  for (const { derived: d, generation } of plan.proposals) {
    const { effect } = await applyPlacementProposal(ctx, {
      elementId: d.elementId,
      generation,
      processRef: d.processRef,
      tier: 'key',
      confidence: RULE_CONFIDENCE,
      rationale: d.rationale,
      evidence: d.evidence,
      question: null,
    });
    if (effect === 'applied' || effect === 'reopened') result.proposed++;
  }
  for (const { placement, stance } of plan.withdrawals) {
    await withdrawPlacementStance(ctx, placement, stance, RULE_WITHDRAWAL);
    result.withdrawn++;
  }
  return result;
}

const human: Actor = {
  principalId: HUMAN,
  kind: 'user',
  handle: 'mensch',
  clientId: 'analyzr-web',
  interactive: true,
  scopes: [],
  binding: null,
};

/** A human decision on the placement of a step and a process, on the head's fingerprints. */
async function decide(
  m: PlacementMemory,
  head: MemoryHead,
  elementId: string,
  processRef: string,
  verdict: 'accept' | 'reject' | 'hold',
) {
  const placement = m.placement(elementId, processRef);
  await recordPlacementDecision(
    m.tx,
    placement.projectId,
    human,
    placement,
    m.history(placement.id),
    m.state(head).endpoints,
    {
      verdict,
      rationale: verdict === 'accept' ? null : `Begründung ${verdict}`,
      question: null,
      label: null,
      linkedPlacementId: null,
      tier: null,
      confidence: null,
    },
  );
}

/** The memory with ids replaced by natural keys and seqs, so two runs compare as written. */
function normalized(m: PlacementMemory) {
  const keyOf = new Map<string, string>();
  for (const p of m.placements.values()) {
    keyOf.set(p.id, `placement ${p.elementId}/${p.generation} ${p.processRef}`);
  }
  for (const a of m.assertions) keyOf.set(a.id, `assertion ${a.seq}`);
  const ids = (value: unknown): unknown =>
    typeof value === 'string'
      ? (keyOf.get(value) ?? value)
      : Array.isArray(value)
        ? value.map(ids)
        : value !== null && typeof value === 'object'
          ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, ids(v)]))
          : value;
  return ids({
    events: m.events,
    placements: [...m.placements.values()]
      .map(({ createdAt: _c, updatedAt: _u, ...p }) => p)
      .sort((a, b) => (keyOf.get(a.id) ?? '').localeCompare(keyOf.get(b.id) ?? '')),
    assertions: [...m.assertions].sort((a, b) => a.seq - b.seq),
  });
}

/** Ids handed out by the batch: new placements and assertions in the order written. */
function idsAscend(m: PlacementMemory, from: { events: number; placements: number }) {
  const placements = [...m.placements.values()].slice(from.placements).map((p) => p.id);
  const assertions = [...m.assertions]
    .filter((a) => a.seq > from.events)
    .sort((a, b) => a.seq - b.seq)
    .map((a) => a.id);
  for (const list of [placements, assertions] as string[][]) {
    expect(list).toEqual([...list].sort());
  }
}

describe('the rule tier’s placements in multi-row writes', () => {
  it('write exactly what one statement per row wrote, run by run', async () => {
    const batched = placementMemory();
    const reference = placementMemory();
    const processes: [string, string][] = [
      ['a/auftrag#P1', 'Auftrag'],
      ['a/auftrag#P2', 'Auftrag'],
      ['b/rechnung#P', 'Rechnung'],
      ['c/versand#P', 'Versand'],
      ['d/lager#P', 'Lager'],
    ];
    const steps: [string, string, string?][] = [
      ['s1', 'Auftrag'],
      ['s2', 'Rechnung'],
      ['s3', 'Versand'],
      ['s4', 'Verpacken', 'analyzr:process/d/lager#P'],
    ];
    const both = async (
      head: MemoryHead,
      options: { endpointCause?: { principalId: PrincipalId; clientId: string | null } } = {},
    ) => {
      const from = { events: batched.events.length, placements: batched.placements.size };
      const statements = batched.statements.length;
      const result = await recomputeRulePlacements(batched.tx, batched.state(head), RULES, options);
      expect(result).toEqual(await rowByRow(reference, head, options));
      expect(normalized(batched)).toEqual(normalized(reference));
      idsAscend(batched, from);
      // At most one call of each multi-row write, none of the one-row writes.
      const calls = batched.statements.slice(statements);
      expect(new Set(calls).size).toBe(calls.length);
      expect(calls.every((c) => c.endsWith('Many'))).toBe(true);
      return result;
    };
    const decideBoth = async (
      head: MemoryHead,
      elementId: string,
      processRef: string,
      verdict: 'accept' | 'reject' | 'hold',
    ) => {
      await decide(batched, head, elementId, processRef, verdict);
      await decide(reference, head, elementId, processRef, verdict);
      expect(normalized(batched)).toEqual(normalized(reference));
    };

    // New placements by name and by link; then nothing to do.
    const head: MemoryHead = { steps, processes };
    expect(await both(head)).toEqual({ proposed: 5, withdrawn: 0 });
    expect(await both(head)).toEqual({ proposed: 0, withdrawn: 0 });

    // A human accepts one, rejects one and holds one: the rule tier's proposals are
    // suppressed on the same fingerprints.
    await decideBoth(head, 's1', 'a/auftrag#P1', 'accept');
    await decideBoth(head, 's1', 'a/auftrag#P2', 'reject');
    await decideBoth(head, 's2', 'b/rechnung#P', 'hold');
    expect(await both(head)).toEqual({ proposed: 0, withdrawn: 0 });

    // The rejected process and the held one change: the rule tier proposes them again
    // (the rejection reopened, the hold re-proposed on the new anchor).
    const changed: MemoryHead = {
      steps,
      processes,
      fingerprints: new Map([
        ['a/auftrag#P2', 'fp-2'],
        ['b/rechnung#P', 'fp-2'],
      ]),
    };
    expect(await both(changed)).toEqual({ proposed: 2, withdrawn: 0 });

    // Step s1 renamed (its fingerprint too): both its rule proposals are withdrawn, the
    // accepted placement stays accepted with its end changed, the other turns obsolete.
    const renamed: MemoryHead = {
      steps: [['s1', 'Bestellung'], ...steps.slice(1)],
      processes,
      fingerprints: new Map([...(changed.fingerprints ?? []), ['s1', 'fp-renamed']]),
    };
    expect(await both(renamed)).toEqual({ proposed: 0, withdrawn: 2 });
    expect(
      batched.events.filter((e) => e.type === 'placement.endpoint_changed').length,
    ).toBeGreaterThan(0);

    // A process gone (its placement obsolete), back in a chain save, whose
    // endpoint_changed names the saving human.
    const gone: MemoryHead = { ...renamed, processes: processes.slice(0, 3) };
    expect(await both(gone)).toEqual({ proposed: 0, withdrawn: 2 });
    const before = batched.events.length;
    expect(
      await both(renamed, { endpointCause: { principalId: HUMAN, clientId: 'analyzr-web' } }),
    ).toEqual({ proposed: 2, withdrawn: 0 });
    expect(
      batched.events
        .slice(before)
        .filter((e) => e.type === 'placement.endpoint_changed')
        .map((e) => [e.principalId, e.clientId]),
    ).toEqual([
      [HUMAN, 'analyzr-web'],
      [HUMAN, 'analyzr-web'],
    ]);

    // The step's old name back: the acceptance suppresses its proposal on the same
    // fingerprints, the rejection made on the process's old fingerprint is reopened.
    expect(await both(changed)).toEqual({ proposed: 1, withdrawn: 0 });
    expect(batched.placements.size).toBe(5);
    expect([...batched.placements.values()].every((p) => p.valueChainId === CHAIN)).toBe(true);
  });
});
