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
 * proposed again with its `endpoint_changed`), links, a chain save that
 * names the saving human in the `endpoint_changed` of a proposal and of a
 * withdrawal, and a withdrawal that changes no derived state but moves the
 * placement's version. Compared after every run: the events in seq order
 * with their payloads, every placement with its state and version, every
 * assertion with its seq, ids replaced by their natural keys and seqs.
 *
 * S1's refresh of a chain's placements (`refreshPlacements`, third review of
 * 2026-12-08) likewise writes what `refreshPlacement` wrote for each
 * placement one statement each, in natural key order whatever order the
 * store reads them in: a process gone, a step's fingerprint changed, a step
 * removed, obsolete placements whose ends change without an event, a
 * refresh that changes nothing, and (targeted check of 2026-12-09) a step
 * whose id comes before another's while its process comes after, and a step
 * in a new generation whose old generation keeps a human's placement, both
 * generations changing in one refresh.
 */
import type { PrincipalId, ProjectId, ValueChainId } from '@analyzr/contracts';
import { describe, expect, it } from 'vitest';

import type { Actor } from '../../src/domain/actor.ts';
import type { Tx } from '../../src/domain/ports.ts';
import {
  byPlacement,
  endpointsOf,
  placementKey,
  refreshPlacement,
  refreshPlacements,
  type PlacementEndpoints,
} from '../../src/domain/value-chain/placement-state.ts';
import {
  acceptManualPlacement,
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
import { PROJECT, RULES } from '../support/open-questions.ts';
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

    // A human accepts the placements of s3 (by name) and s4 (by link); then a chain save
    // renames s3 (its fingerprint too) and drops s4's link (its fingerprint kept): the rule
    // tier withdraws both proposals. s3's end turns `changed`, and its endpoint_changed
    // names the saving human, as for a proposal; s4 keeps its derived state, and its
    // version moves.
    await decideBoth(changed, 's3', 'c/versand#P', 'accept');
    await decideBoth(changed, 's4', 'd/lager#P', 'accept');
    const linked = batched.placement('s4', 'd/lager#P');
    const saved: MemoryHead = {
      steps: [steps[0]!, steps[1]!, ['s3', 'Auslieferung'], ['s4', 'Verpacken']],
      processes,
      fingerprints: new Map([...(changed.fingerprints ?? []), ['s3', 'fp-s3-neu']]),
    };
    const beforeSave = batched.events.length;
    expect(
      await both(saved, { endpointCause: { principalId: HUMAN, clientId: 'analyzr-web' } }),
    ).toEqual({ proposed: 0, withdrawn: 2 });
    expect(
      batched.events
        .slice(beforeSave)
        .filter((e) => e.type === 'placement.endpoint_changed')
        .map((e) => [e.payload['elementId'], e.principalId, e.clientId]),
    ).toEqual([['s3', HUMAN, 'analyzr-web']]);
    const { version, ...state } = batched.placement('s4', 'd/lager#P');
    const { version: versionBefore, ...stateBefore } = linked;
    expect(state).toEqual(stateBefore);
    expect(state.status).toBe('accepted');
    expect(version).toBe(versionBefore + 1);
    expect([...batched.placements.values()].every((p) => p.valueChainId === CHAIN)).toBe(true);
  });
});

/** S1's refresh as it was written before, one statement per placement, in natural key order. */
async function refreshRowByRow(
  tx: Tx,
  projectId: ProjectId,
  valueChainId: ValueChainId,
  endpoints: PlacementEndpoints,
  by: { principalId: PrincipalId; clientId: string | null },
): Promise<{ written: number; endpointChanges: number }> {
  const placements = (await tx.placements.forChain(projectId, valueChainId)).sort(
    (a, b) =>
      (a.elementId < b.elementId ? -1 : a.elementId > b.elementId ? 1 : 0) ||
      a.generation - b.generation ||
      (a.processRef < b.processRef ? -1 : a.processRef > b.processRef ? 1 : 0),
  );
  const histories = byPlacement(await tx.placementAssertions.listForChain(projectId, valueChainId));
  let written = 0;
  let endpointChanges = 0;
  for (const p of placements) {
    const { placement, endpointChanged } = await refreshPlacement(
      tx,
      projectId,
      p,
      histories.get(p.id) ?? [],
      endpointsOf(endpoints, p),
      { touched: false, ...by },
    );
    if (placement !== p) written++;
    if (endpointChanged) endpointChanges++;
  }
  return { written, endpointChanges };
}

describe('S1’s refresh of a chain’s placements in multi-row writes', () => {
  it('writes what one statement per placement wrote, in natural key order', async () => {
    const batched = placementMemory();
    const reference = placementMemory();
    // The store reads a chain's placements in no particular order (PostgreSQL: as stored,
    // which every update changes): here in reverse.
    const reversed: Tx = {
      ...batched.tx,
      placements: {
        ...batched.tx.placements,
        forChain: async (projectId: ProjectId, valueChainId: ValueChainId) =>
          (await batched.tx.placements.forChain(projectId, valueChainId)).reverse(),
      },
    };
    const processes: [string, string][] = [
      ['a/auftrag#P1', 'Auftrag'],
      ['a/auftrag#P2', 'Auftrag'],
      ['a/auftrag#P3', 'Auftrag'],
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
    const by = { principalId: HUMAN, clientId: 'analyzr-web' };
    const head: MemoryHead = { steps, processes };
    for (const m of [batched, reference]) {
      await recomputeRulePlacements(m.tx, m.state(head), RULES);
      await decide(m, head, 's1', 'a/auftrag#P1', 'accept');
      await decide(m, head, 's2', 'b/rechnung#P', 'hold');
    }
    // Withdrawn by the rule tier (process renamed, its fingerprint kept): obsolete.
    const withdrawn: MemoryHead = {
      steps,
      processes: processes.map(([ref, label]) => [ref, ref === 'a/auftrag#P3' ? 'Anders' : label]),
    };
    for (const m of [batched, reference])
      await recomputeRulePlacements(m.tx, m.state(withdrawn), RULES);
    expect(batched.placement('s1', 'a/auftrag#P3').status).toBe('obsolete');

    const both = async (changed: MemoryHead) => {
      const statements = batched.statements.length;
      const result = await refreshPlacements(
        reversed,
        PROJECT,
        CHAIN,
        batched.state(changed).endpoints,
        by,
      );
      expect(result).toEqual(
        await refreshRowByRow(reference.tx, PROJECT, CHAIN, reference.state(changed).endpoints, by),
      );
      expect(normalized(batched)).toEqual(normalized(reference));
      // At most one call of each multi-row write, none of the one-row writes.
      const calls = batched.statements.slice(statements);
      expect(calls.every((c) => c === 'events.appendMany' || c === 'placements.updateMany')).toBe(
        true,
      );
      expect(new Set(calls).size).toBe(calls.length);
      return result;
    };
    const changes = (from: number) =>
      batched.events
        .slice(from)
        .filter((e) => e.type === 'placement.endpoint_changed')
        .map((e) => `${String(e.payload['elementId'])} ${String(e.payload['process'])}`);

    // Nothing changed: nothing written.
    expect(await both(withdrawn)).toEqual({ written: 0, endpointChanges: 0 });
    // Every process of a/auftrag gone and the step s1 changed: the accepted and the proposed
    // placements turn missing (in natural key order), the obsolete one without an event.
    let from = batched.events.length;
    const gone: MemoryHead = {
      steps,
      processes: withdrawn.processes.filter(([ref]) => !ref.startsWith('a/auftrag#')),
      fingerprints: new Map([['s1', 'fp-s1-neu']]),
    };
    expect(await both(gone)).toEqual({ written: 3, endpointChanges: 2 });
    expect(changes(from)).toEqual(['s1 a/auftrag#P1', 's1 a/auftrag#P2']);
    // They come back, s3 is removed from the chain and s2 and s4 change: every open
    // placement's end moves, the events again in natural key order.
    from = batched.events.length;
    const moved: MemoryHead = {
      steps: steps.filter(([id]) => id !== 's3'),
      processes: withdrawn.processes,
      fingerprints: new Map([
        ['s2', 'fp-s2-neu'],
        ['s4', 'fp-s4-neu'],
      ]),
    };
    expect(await both(moved)).toEqual({ written: 6, endpointChanges: 5 });
    expect(changes(from)).toEqual([
      's1 a/auftrag#P1',
      's1 a/auftrag#P2',
      's2 b/rechnung#P',
      's3 c/versand#P',
      's4 d/lager#P',
    ]);

    // A human places e/einkauf#P on s1 by hand (no rule stance on it). A chain save adds s0
    // (its process z/zoll#P comes after every other in order, the step first) and moves s1 to
    // generation 2, where the rule tier proposes its processes again. The refresh then
    // finds s1's step changed again and z/zoll#P changed: the manual placement on s1's first
    // generation turns missing (an obsolete one there too, without an event), those on its
    // second and s0's turn changed, in natural key order (element id, then generation, then
    // process).
    const extra: [string, string][] = [
      ['e/einkauf#P', 'Einkauf'],
      ['z/zoll#P', 'Zoll'],
    ];
    const base: MemoryHead = { ...moved, processes: [...moved.processes, ...extra] };
    const regenerated: MemoryHead = {
      ...base,
      steps: [['s0', 'Zoll'], ...base.steps],
      generations: new Map([['s1', 2]]),
    };
    for (const m of [batched, reference]) {
      await acceptManualPlacement(
        m.tx,
        PROJECT,
        human,
        CHAIN,
        m.state(base).endpoints,
        {
          elementId: 's1',
          generation: 1,
          processRef: 'e/einkauf#P',
          rationale: 'Gehört dazu',
          confidence: null,
        },
        null,
      );
      await recomputeRulePlacements(m.tx, m.state(regenerated), RULES);
    }
    expect(batched.placement('s1', 'e/einkauf#P').endpointState).toBe('ok');
    expect(batched.placement('s1', 'a/auftrag#P1', 2).status).toBe('proposed');
    from = batched.events.length;
    const after: MemoryHead = {
      ...regenerated,
      fingerprints: new Map([
        ...(moved.fingerprints ?? []),
        ['s1', 'fp-s1-gen2'],
        ['z/zoll#P', 'fp-zoll-neu'],
      ]),
    };
    expect(await both(after)).toEqual({ written: 5, endpointChanges: 4 });
    expect(
      batched.events
        .slice(from)
        .filter((e) => e.type === 'placement.endpoint_changed')
        .map(
          (e) =>
            `${String(e.payload['elementId'])}/${String(e.payload['generation'])} ` +
            `${String(e.payload['process'])} ${String(e.payload['endpointState'])}`,
        ),
    ).toEqual([
      's0/1 z/zoll#P changed',
      's1/1 e/einkauf#P missing',
      's1/2 a/auftrag#P1 changed',
      's1/2 a/auftrag#P2 changed',
    ]);
  });
});
