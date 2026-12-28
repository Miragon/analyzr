import type { PlacementSummary, ValueChainDetail, ValueChainStep } from '@analyzr/client';

import { RELATION_STATUSES } from './labels';
import { stepsInOrder } from './value-chain';

/**
 * „Schritt“ on the process network map (M5 §4.5, S6), pure: which processes each live step of the
 * chain `main` selects, joined in the browser from `GET …/value-chains/main` (§2.1: placements
 * are not part of the network's nodes; `PlacementSummary.process` is already a process ref), and
 * the steps as the picker lists them. Loaded with the step filter's chunk, not with the page.
 */

/** How a process lies on a step, its sub-steps included: its strongest live placement there. */
export type StepPlacing = 'accepted' | 'held' | 'proposed';

/**
 * Accepted homes a process, held keeps it there until a question is answered, a proposal waits
 * for a decision (M4 §2): the stronger one says how the process lies on the step.
 */
const STRENGTH: Partial<Record<PlacementSummary['status'], number>> = {
  proposed: 1,
  held: 2,
  accepted: 3,
};

/**
 * The processes each live step selects, by the step's element id: those with an accepted,
 * proposed or held placement on the step's live generation, on the step or on one of its
 * sub-steps, each with its strongest placement there. A process on several steps is under each;
 * rejected and obsolete placements, those on a removed step's generation and `@outside` never
 * count. Every live step has an entry, an empty one without a process.
 */
export function stepMembers(
  detail: Pick<ValueChainDetail, 'steps' | 'placements'>,
): Map<string, Map<string, StepPlacing>> {
  const parentOf = new Map(detail.steps.map((s) => [s.elementId, s.parentId]));
  const out = new Map(detail.steps.map((s) => [s.elementId, new Map<string, StepPlacing>()]));
  for (const p of detail.placements) {
    const strength = STRENGTH[p.status];
    if (!p.stepLive || strength === undefined) continue;
    // the step and each step above it, once (a head has no cycle; a bad one never loops)
    const seen = new Set<string>();
    for (let id = p.elementId as string | null | undefined; id != null; id = parentOf.get(id)) {
      const members = out.get(id);
      if (members === undefined || seen.has(id)) break;
      seen.add(id);
      const before = members.get(p.process);
      if (before === undefined || (STRENGTH[before] ?? 0) < strength)
        members.set(p.process, p.status as StepPlacing);
    }
  }
  return out;
}

/** „vorgeschlagen“ or „vorgemerkt“ (`RELATION_STATUSES`); an accepted placement reads nothing. */
export function placingMark(placing: StepPlacing | undefined | null): string | null {
  return placing === 'proposed' || placing === 'held'
    ? RELATION_STATUSES[placing].label.toLowerCase()
    : null;
}

/**
 * A row of „Liste“ under a step: „Auf dem Schritt: Kreditprüfung vorgeschlagen“ for its ends whose
 * placement there is a proposal or held; `null` when there is none (accepted or not on the step).
 */
export function stepRowNote(
  edge: { from: string; to: string },
  placed: ReadonlyMap<string, StepPlacing>,
  nameOf: (ref: string) => string,
): string | null {
  const marked = [...new Set([edge.from, edge.to])].flatMap((ref) => {
    const mark = placingMark(placed.get(ref));
    return mark ? [`${nameOf(ref)} ${mark}`] : [];
  });
  return marked.length > 0 ? `Auf dem Schritt: ${marked.join(', ')}` : null;
}

/** A step as the picker lists it. */
export interface StepChoice {
  elementId: string;
  /** The step's name, „Ohne Namen“ for an empty one. */
  name: string;
  /** „Vertrieb › Auftragsabwicklung“ (`ValueChainStep.path`). */
  path: string;
  /** 0 at the top level: a sub-step is indented under its parent. */
  depth: number;
  parentId: string | null;
}

/** A step's name as it reads, „Ohne Namen“ for an empty one. */
export const named = (name: string) => name.trim() || 'Ohne Namen';

/** The live steps in tree order (top level by kind band and rank, sub-steps under their parent). */
export function stepChoices(steps: readonly ValueChainStep[]): StepChoice[] {
  return stepsInOrder(steps).map((s) => ({
    elementId: s.elementId,
    name: named(s.name),
    path: s.path.map(named).join(' › '),
    depth: s.depth,
    parentId: s.parentId,
  }));
}

/**
 * The steps the picker lists without a search: every top-level step, and below the chosen one its
 * sub-steps; for a chosen sub-step those of every step above it too, so its own place shows. The
 * search finds the others.
 */
export function openChoices(choices: readonly StepChoice[], chosen: string | null): StepChoice[] {
  const parentOf = new Map(choices.map((c) => [c.elementId, c.parentId]));
  const open = new Set<string>();
  for (let id = chosen; id !== null && !open.has(id); id = parentOf.get(id) ?? null) open.add(id);
  return choices.filter((c) => c.depth === 0 || (c.parentId !== null && open.has(c.parentId)));
}
