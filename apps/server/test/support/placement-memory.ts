/**
 * A chain's placements, their assertions and the project's events in
 * memory, behind the repositories the rule tier's placements use
 * (`recomputeRulePlacements`), S1's refresh (`refreshPlacements`), the
 * withdrawals of many live proposals (`withdrawProposalsOnRemovedSteps`,
 * `withdrawPlacementProposalsOf`) and the row-by-row placement writes
 * (`applyPlacementProposal`, `acceptManualPlacement`,
 * `withdrawPlacementStance`, `recordPlacementDecision`): one-row and
 * multi-row writes alike, so each run reads what the previous one wrote.
 * Counts every write call that writes something, as a statement each
 * (PostgreSQL makes one per chunk of 1,000 rows of a multi-row write).
 */
import type { PlacementId, PrincipalId, Ref, ValueChainId } from '@analyzr/contracts';
import { normalizeLabel } from '@analyzr/relations';

import type {
  EventInput,
  PlacementAssertionRecord,
  PlacementPatch,
  PlacementRecord,
  StoredPlacementAssertion,
  Tx,
} from '../../src/domain/ports.ts';
import type { ChainState } from '../../src/domain/value-chain/chain-state.ts';
import { AT, PROJECT } from './open-questions.ts';

export const CHAIN: ValueChainId = `vch_${'0'.repeat(26)}`;

/** An appended event with its seq. */
export interface MemoryEvent extends EventInput {
  seq: number;
}

/** A step of the chain's head: id, name, optional `link`. */
export type MemoryStep = readonly [id: string, name: string, link?: string];

/** The chain's head for {@link PlacementMemory.state}. */
export interface MemoryHead {
  steps: readonly MemoryStep[];
  /** Head processes: ref and label. */
  processes: readonly (readonly [string, string])[];
  /** Fingerprints other than `fp-<id>` for steps and `fp-<ref>` for processes. */
  fingerprints?: ReadonlyMap<string, string>;
  /** Live step generations other than 1, by element id (a step removed and added again). */
  generations?: ReadonlyMap<string, number>;
}

export interface PlacementMemory {
  tx: Tx;
  events: MemoryEvent[];
  placements: Map<PlacementId, PlacementRecord>;
  assertions: PlacementAssertionRecord[];
  /** Each write call that wrote something, by repository method. */
  statements: string[];
  /** The assertions of one placement, in seq order. */
  history(id: PlacementId): StoredPlacementAssertion[];
  /** The placement of a step (generation 1 unless given) and a process. */
  placement(elementId: string, processRef: string, generation?: number): PlacementRecord;
  /** The chain state of a head over these placements (every step in generation 1 unless given). */
  state(head: MemoryHead): ChainState;
}

export function placementMemory(): PlacementMemory {
  let seq = 0;
  const events: MemoryEvent[] = [];
  const placements = new Map<PlacementId, PlacementRecord>();
  const assertions: PlacementAssertionRecord[] = [];
  const statements: string[] = [];
  const append = (event: EventInput) => {
    events.push({ ...event, seq: ++seq });
    return seq;
  };
  const insert = (p: Omit<PlacementRecord, 'createdAt' | 'updatedAt'>) => {
    if (placements.has(p.id)) throw new Error(`placement ${p.id} twice`);
    const stored = { ...p, createdAt: AT, updatedAt: AT };
    placements.set(p.id, stored);
    return stored;
  };
  const update = (id: PlacementId, patch: PlacementPatch) => {
    const before = placements.get(id);
    if (!before) throw new Error(`no placement ${id}`);
    const stored = { ...before, ...patch, version: before.version + 1 };
    placements.set(id, stored);
    return stored;
  };
  const stored = (a: PlacementAssertionRecord): StoredPlacementAssertion => ({
    ...a,
    handle: 'handle',
    createdAt: AT,
  });
  const bySeq = () => [...assertions].sort((a, b) => a.seq - b.seq);
  const tx = {
    events: {
      append: (_p: unknown, event: EventInput) => {
        statements.push('events.append');
        return Promise.resolve(append(event));
      },
      appendMany: (_p: unknown, list: readonly EventInput[]) => {
        if (list.length > 0) statements.push('events.appendMany');
        return Promise.resolve(list.map(append));
      },
    },
    placements: {
      forChain: () => Promise.resolve([...placements.values()]),
      findByNaturalKey: (
        _p: unknown,
        _chain: unknown,
        elementId: string,
        generation: number,
        processRef: string,
      ) =>
        Promise.resolve(
          [...placements.values()].find(
            (p) =>
              p.elementId === elementId &&
              p.generation === generation &&
              p.processRef === processRef,
          ) ?? null,
        ),
      insert: (p: Omit<PlacementRecord, 'createdAt' | 'updatedAt'>) => {
        statements.push('placements.insert');
        return Promise.resolve(insert(p));
      },
      insertMany: (rows: readonly Omit<PlacementRecord, 'createdAt' | 'updatedAt'>[]) => {
        if (rows.length > 0) statements.push('placements.insertMany');
        for (const p of rows) insert(p);
        return Promise.resolve();
      },
      update: (_p: unknown, id: PlacementId, patch: PlacementPatch) => {
        statements.push('placements.update');
        return Promise.resolve(update(id, patch));
      },
      updateMany: (_p: unknown, patches: readonly { id: PlacementId; patch: PlacementPatch }[]) => {
        if (patches.length > 0) statements.push('placements.updateMany');
        if (new Set(patches.map((p) => p.id)).size !== patches.length) {
          throw new Error('placements.updateMany: an id more than once');
        }
        for (const { id, patch } of patches) update(id, patch);
        return Promise.resolve();
      },
    },
    placementAssertions: {
      insert: (a: PlacementAssertionRecord) => {
        statements.push('placementAssertions.insert');
        assertions.push(a);
        return Promise.resolve();
      },
      insertMany: (rows: readonly PlacementAssertionRecord[]) => {
        if (rows.length > 0) statements.push('placementAssertions.insertMany');
        assertions.push(...rows);
        return Promise.resolve();
      },
      listForChain: () => Promise.resolve(bySeq().map(stored)),
      listForPlacements: (_p: unknown, ids: readonly PlacementId[]) =>
        Promise.resolve(
          bySeq()
            .filter((a) => ids.includes(a.placementId))
            .map(stored),
        ),
    },
  } as unknown as Tx;

  return {
    tx,
    events,
    placements,
    assertions,
    statements,
    history: (id) =>
      bySeq()
        .filter((a) => a.placementId === id)
        .map(stored),
    placement(elementId, processRef, generation = 1) {
      const found = [...placements.values()].find(
        (p) =>
          p.elementId === elementId && p.generation === generation && p.processRef === processRef,
      );
      if (!found) throw new Error(`no placement ${elementId}/${generation} ${processRef}`);
      return found;
    },
    state({
      steps,
      processes,
      fingerprints = new Map<string, string>(),
      generations = new Map<string, number>(),
    }) {
      const known = new Set(processes.map(([ref]) => ref));
      const live = new Map(steps.map(([id]) => [id, generations.get(id) ?? 1]));
      return {
        chain: { id: CHAIN, projectId: PROJECT },
        structure: {
          steps: steps.map(([elementId, name, link]) => ({
            elementId,
            nameNorm: normalizeLabel(name),
            link: link ?? null,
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
            live.get(id) === generation ? (fingerprints.get(id) ?? `fp-${id}`) : undefined,
          process: (ref: string) =>
            known.has(ref) ? (fingerprints.get(ref) ?? `fp-${ref}`) : undefined,
        },
      } as unknown as ChainState;
    },
  };
}

/** A human on the web UI, who decides placements. */
export const HUMAN = `prn_${'0'.repeat(21)}HUMAN` as PrincipalId;

/** The memory with ids replaced by natural keys and seqs, so two runs compare as written. */
export function normalized(m: PlacementMemory) {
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
