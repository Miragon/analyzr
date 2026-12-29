/**
 * Why an agent was unsure about a process (M6 S7): what a verdict keeps of
 * an unsure item's optional `kind` and `suggestedStep`, and how the claim, the
 * chain detail and the unplaced list show it. Pure.
 */
import { MAX_SUGGESTED_STEP_CHARS, UnsureKind, type UnsureWarning } from '@analyzr/contracts';

import type { PlacementInputRecord } from '../ports.ts';

/** The kind and the suggested step of a stored verdict, `null` for none. */
export type UnsureWhy = Pick<PlacementInputRecord, 'unsureKind' | 'suggestedStep'>;

/** A verdict without a doubt (`proposed`, `skipped`): no reason, no kind, no step. */
export const NO_DOUBT: Pick<PlacementInputRecord, 'reason'> & UnsureWhy = {
  reason: null,
  unsureKind: null,
  suggestedStep: null,
};

/**
 * What the verdict of an unsure item keeps of its kind and suggested step,
 * and a warning for each value it leaves out (`UNSURE_WARNINGS`, in that
 * order). A typing error in either costs the value, never the verdict. White
 * space around both is ignored; a blank value counts as none given.
 */
export function unsureWhyOf(item: {
  kind?: string | null | undefined;
  suggestedStep?: string | null | undefined;
}): { why: UnsureWhy; warnings: UnsureWarning[] } {
  const warnings: UnsureWarning[] = [];
  const kind = item.kind?.trim() ?? '';
  const known = UnsureKind.safeParse(kind);
  const unsureKind = known.success ? known.data : null;
  if (kind !== '' && unsureKind === null) warnings.push('kind-not-allowed');
  let suggestedStep: string | null = null;
  const step = item.suggestedStep?.trim() ?? '';
  if (step !== '') {
    if (unsureKind !== 'no-fitting-step') warnings.push('suggested-step-not-allowed');
    else if (step.length > MAX_SUGGESTED_STEP_CHARS) warnings.push('suggested-step-too-long');
    // A step's name is one line (`plainName`), so line breaks count here.
    else if (/\p{Cc}/u.test(step)) warnings.push('suggested-step-control-characters');
    else suggestedStep = step;
  }
  return { why: { unsureKind, suggestedStep }, warnings };
}

/** The kind and the suggested step as the API shows them beside the reason: left out where null. */
export function unsureWhyFields(why: UnsureWhy): { kind?: UnsureKind; suggestedStep?: string } {
  return {
    ...(why.unsureKind === null ? {} : { kind: why.unsureKind }),
    ...(why.suggestedStep === null ? {} : { suggestedStep: why.suggestedStep }),
  };
}
