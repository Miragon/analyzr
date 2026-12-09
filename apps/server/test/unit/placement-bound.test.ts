/**
 * The rule tier's placements across the overall bound of owner decision 35
 * („Größte Namen zuerst“, 2026-12-08), through the real
 * `recomputeRulePlacements` writing into memory, so each run reads what the
 * previous one wrote and every placement event is counted: 100 step names
 * of 100 processes each give 10,000 rule proposals; one more step name with
 * one process costs the 100 placements of one name (withdrawn, so obsolete),
 * not all of them (before, 10,000 matches fell to 1); removing it again
 * proposes those 100 again. A crossing writes 101 or 102 events. The most a
 * run can move, 10,000 placements withdrawn and 10,000 proposed (a model of
 * 100 processes flips which step names the bound keeps), is written in four
 * multi-row writes (review of 2026-12-08, „Batchen, Grenze bleibt“; one
 * write call per row before: an event, an assertion and the placement's row
 * for each of the 20,000, 60,000 calls). The flip leaves 10,000 obsolete
 * placements, whose ends S1's refresh (`refreshPlacements`) moves when their
 * processes go: in one multi-row write (third review of 2026-12-08; one
 * UPDATE per placement before, 10,000 more with every flip).
 */
import { KEY_PAIRS_PER_NAME } from '@analyzr/relations';
import { describe, expect, it } from 'vitest';

import { refreshPlacements } from '../../src/domain/value-chain/placement-state.ts';
import { recomputeRulePlacements } from '../../src/domain/value-chain/rules.ts';
import { PROJECT, RULES } from '../support/open-questions.ts';
import { CHAIN, HUMAN, placementMemory, type MemoryStep } from '../support/placement-memory.ts';

/** The chain's placements in memory, and the rule tier's run over a head of steps and processes. */
function memory() {
  const m = placementMemory();
  return {
    ...m,
    statuses() {
      const out: Record<string, number> = {};
      for (const p of m.placements.values()) out[p.status] = (out[p.status] ?? 0) + 1;
      return out;
    },
    /** The rule tier's run over these steps (`[id, name]`) and processes (`[ref, label]`). */
    async run(steps: readonly MemoryStep[], processes: readonly (readonly [string, string])[]) {
      const before = m.events.length;
      const statements = m.statements.length;
      const result = await recomputeRulePlacements(m.tx, m.state({ steps, processes }), RULES);
      return {
        ...result,
        events: m.events.slice(before).map((e) => e.type),
        statements: m.statements.slice(statements),
      };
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
    expect(await m.run(steps, processes)).toEqual({
      proposed: 0,
      withdrawn: 0,
      events: [],
      statements: [],
    });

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
      statements: [],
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

  it('writes the largest flip, 10,000 placements each way, in four multi-row writes', async () => {
    // 200 step names of 100 processes each: 20,000 matches, the 100 names with the first
    // keys give way. 100 processes more, one for each of the other names, cap those by
    // name, so the first 100 fit again: 10,000 withdrawn and 10,000 proposed per toggle.
    const names = Array.from({ length: 200 }, (_, i) => `S${String(i).padStart(3, '0')}`);
    const chain = names.map((name, i): [string, string] => [`step-${i}`, name]);
    const base = names.flatMap((name, i) =>
      Array.from({ length: 100 }, (_, j): [string, string] => [`p/${i}-${j}#P`, name]),
    );
    const toggled = [
      ...base,
      ...names.slice(100).map((name, i): [string, string] => [`x/${i}#P`, name]),
    ];
    const m = memory();
    const first = await m.run(chain, base);
    expect(first).toMatchObject({ proposed: 10_000, withdrawn: 0 });
    for (let round = 0; round < 2; round++) {
      const on = await m.run(chain, toggled);
      expect(on).toMatchObject({ proposed: 10_000, withdrawn: 10_000 });
      expect(on.events).toHaveLength(20_000);
      // New placements on the first toggle only; afterwards both halves exist.
      expect(on.statements).toEqual([
        'events.appendMany',
        ...(round === 0 ? ['placements.insertMany'] : []),
        'placementAssertions.insertMany',
        'placements.updateMany',
      ]);
      expect(m.statuses()).toEqual({ proposed: 10_000, obsolete: 10_000 });
      const off = await m.run(chain, base);
      expect(off).toMatchObject({ proposed: 10_000, withdrawn: 10_000 });
      expect(off.statements).toEqual([
        'events.appendMany',
        'placementAssertions.insertMany',
        'placements.updateMany',
      ]);
    }

    // Toggled on, the 10,000 placements of S100..S199 are obsolete. Their processes gone
    // (p/100-* … p/199-*, and x/*): S1's refresh turns every one of them missing, in one
    // multi-row write and without an event (an obsolete placement's end raises none).
    await m.run(chain, toggled);
    const kept = base.filter(([ref]) => Number(/^p\/(\d+)-/.exec(ref)?.[1]) < 100);
    const statements = m.statements.length;
    const events = m.events.length;
    const refreshed = await refreshPlacements(
      m.tx,
      PROJECT,
      CHAIN,
      m.state({ steps: chain, processes: kept }).endpoints,
      { principalId: HUMAN, clientId: 'analyzr-web' },
    );
    expect(refreshed).toEqual({ written: 10_000, endpointChanges: 0 });
    expect(m.statements.slice(statements)).toEqual(['placements.updateMany']);
    expect(m.events).toHaveLength(events);
    const missing = [...m.placements.values()].filter((p) => p.endpointState === 'missing');
    expect(missing).toHaveLength(10_000);
    expect(missing.every((p) => p.status === 'obsolete')).toBe(true);
  }, 120_000);
});
