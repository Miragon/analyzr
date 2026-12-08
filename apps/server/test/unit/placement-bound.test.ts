/**
 * The rule tier's placements across the overall bound of owner decision 35
 * („Größte Namen zuerst“, 2026-12-08), through the real
 * `recomputeRulePlacements` writing into memory, so each run reads what the
 * previous one wrote and every placement event is counted: 100 step names
 * of 100 processes each give 10,000 rule proposals; one more step name with
 * one process costs the 100 placements of one name (withdrawn, so obsolete),
 * not all of them (before, 10,000 matches fell to 1); removing it again
 * proposes those 100 again. A crossing writes 101 or 102 events.
 */
import { KEY_PAIRS_PER_NAME, normalizeLabel } from '@analyzr/relations';
import type { PlacementId, Ref, ValueChainId } from '@analyzr/contracts';
import { describe, expect, it } from 'vitest';

import type {
  PlacementAssertionRecord,
  PlacementRecord,
  StoredPlacementAssertion,
  Tx,
} from '../../src/domain/ports.ts';
import type { ChainState } from '../../src/domain/value-chain/chain-state.ts';
import { recomputeRulePlacements } from '../../src/domain/value-chain/rules.ts';
import { AT, PROJECT, RULES } from '../support/open-questions.ts';

const CHAIN: ValueChainId = `vch_${'0'.repeat(26)}`;

/** A chain's placements in memory: the writes of a recompute land here, the next reads them. */
function memory() {
  let seq = 0;
  const events: string[] = [];
  const placements = new Map<PlacementId, PlacementRecord>();
  const assertions: PlacementAssertionRecord[] = [];
  const tx = {
    events: {
      append: (_p: unknown, event: { type: string }) => {
        events.push(event.type);
        return Promise.resolve(++seq);
      },
    },
    placements: {
      forChain: () => Promise.resolve([...placements.values()]),
      insert: (p: Omit<PlacementRecord, 'createdAt' | 'updatedAt'>) => {
        const stored = { ...p, createdAt: AT, updatedAt: AT };
        placements.set(p.id, stored);
        return Promise.resolve(stored);
      },
      update: (_p: unknown, id: PlacementId, patch: Partial<PlacementRecord>) => {
        const before = placements.get(id);
        if (!before) throw new Error(`no placement ${id}`);
        const stored = { ...before, ...patch, version: before.version + 1 };
        placements.set(id, stored);
        return Promise.resolve(stored);
      },
    },
    placementAssertions: {
      insert: (a: PlacementAssertionRecord) => {
        assertions.push(a);
        return Promise.resolve();
      },
      listForChain: () =>
        Promise.resolve(
          [...assertions]
            .sort((a, b) => a.seq - b.seq)
            .map((a): StoredPlacementAssertion => ({
              ...a,
              handle: 'analyzr-rules',
              createdAt: AT,
            })),
        ),
    },
  } as unknown as Tx;

  return {
    events,
    statuses() {
      const out: Record<string, number> = {};
      for (const p of placements.values()) out[p.status] = (out[p.status] ?? 0) + 1;
      return out;
    },
    /** The rule tier's run over these steps (`[id, name]`) and processes (`[ref, label]`). */
    async run(steps: readonly [string, string][], processes: readonly [string, string][]) {
      const known = new Set(processes.map(([ref]) => ref));
      const live = new Map(steps.map(([id]) => [id, 1]));
      const state = {
        chain: { id: CHAIN, projectId: PROJECT },
        structure: {
          steps: steps.map(([elementId, name]) => ({
            elementId,
            nameNorm: normalizeLabel(name),
            link: null,
          })),
        },
        processFacts: processes.map(([ref, label]) => ({
          kind: 'process',
          ref: ref as Ref,
          label,
        })),
        live,
        endpoints: {
          step: (id: string, generation: number) =>
            live.get(id) === generation ? `fp-${id}` : undefined,
          process: (ref: string) => (known.has(ref) ? `fp-${ref}` : undefined),
        },
      } as unknown as ChainState;
      const before = events.length;
      const result = await recomputeRulePlacements(tx, state, RULES);
      return { ...result, events: events.slice(before) };
    },
  };
}

describe('the rule tier’s placements across KEY_PAIRS_TOTAL', () => {
  const steps = Array.from({ length: 100 }, (_, i): [string, string] => [`s${i}`, `Schritt ${i}`]);
  const processes = Array.from({ length: 100 }, (_, i) =>
    Array.from({ length: 100 }, (_, j): [string, string] => [`m${i}/p${j}#P`, `Schritt ${i}`]),
  ).flat();
  const plusSteps: [string, string][] = [...steps, ['extra', 'Extra']];
  const plusProcesses: [string, string][] = [...processes, ['x/extra#P', 'Extra']];

  it('costs one name’s placements per crossing, not the chain’s, about 100 events each', async () => {
    const m = memory();
    const full = await m.run(steps, processes);
    expect(full).toMatchObject({ proposed: 10_000, withdrawn: 0 });
    expect(full.events).toHaveLength(10_000);
    expect(m.statuses()).toEqual({ proposed: 10_000 });
    expect(await m.run(steps, processes)).toEqual({ proposed: 0, withdrawn: 0, events: [] });

    // One more step name with one process: the first of the largest names in
    // code point order („schritt 0“) gives way, its 100 placements turn obsolete.
    const up = await m.run(plusSteps, plusProcesses);
    expect(up).toMatchObject({ proposed: 1, withdrawn: KEY_PAIRS_PER_NAME });
    expect(up.events).toHaveLength(101);
    expect(new Set(up.events)).toEqual(new Set(['placement.proposed', 'placement.withdrawn']));
    expect(m.statuses()).toEqual({ proposed: 9_901, obsolete: 100 });
    expect(await m.run(plusSteps, plusProcesses)).toEqual({
      proposed: 0,
      withdrawn: 0,
      events: [],
    });

    // Removed again: those 100 are proposed again, the extra one is withdrawn.
    const down = await m.run(steps, processes);
    expect(down).toMatchObject({ proposed: KEY_PAIRS_PER_NAME, withdrawn: 1 });
    expect(down.events).toHaveLength(101);
    expect(m.statuses()).toEqual({ proposed: 10_000, obsolete: 1 });

    // Up again: the extra placement, obsolete with its process gone, is proposed
    // again, and its end is back (one `placement.endpoint_changed`).
    const tally = (events: readonly string[]) => {
      const out: Record<string, number> = {};
      for (const e of events) out[e] = (out[e] ?? 0) + 1;
      return out;
    };
    expect(tally((await m.run(plusSteps, plusProcesses)).events)).toEqual({
      'placement.proposed': 1,
      'placement.endpoint_changed': 1,
      'placement.withdrawn': 100,
    });
    expect(tally((await m.run(steps, processes)).events)).toEqual({
      'placement.proposed': 100,
      'placement.withdrawn': 1,
    });
    // Four crossings: 405 events after the first 10,000, where the cliff wrote 40,000.
    expect(m.events).toHaveLength(10_405);
  }, 120_000);
});
