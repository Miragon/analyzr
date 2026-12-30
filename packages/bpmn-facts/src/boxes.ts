import type { EmptyBox, Fact, FactAttrs, Ref } from '@analyzr/contracts';

import { factFingerprint } from './fingerprint.ts';
import { normalizeKey } from './normalize.ts';
import { compareFacts } from './order.ts';

/** A subprocess without content as a fact; like a task's, its key is its name. */
function subprocessFact(modelKey: string, box: EmptyBox): Fact {
  const shape = {
    kind: 'subprocess',
    eventDef: null,
    label: box.name,
    keyRaw: box.name,
    scope: box.scope ?? 'process',
  } as const;
  return {
    modelKey,
    ref: box.ref,
    elementId: box.elementId,
    processId: box.processId,
    ...shape,
    keyNorm: normalizeKey(box.name),
    fingerprint: factFingerprint(shape),
    attrs: {
      elementType: 'bpmn:SubProcess',
      ...(box.documentation === null ? {} : { documentation: box.documentation }),
    },
  };
}

/**
 * A model's facts with what its empty boxes say (M6 §3.12): one fact per
 * subprocess without content, and the name of a pool without a process on the
 * message flows that end at it. It only adds, never changes what is there,
 * and does nothing to facts that have it: so the extractor and a server that
 * reads the boxes of a stored model later arrive at the same facts and the
 * same `facts_hash`, and facts without boxes keep theirs.
 */
export function withEmptyBoxes(
  modelKey: string,
  facts: readonly Fact[],
  boxes: readonly EmptyBox[],
): Fact[] {
  if (boxes.length === 0) return [...facts];
  const pools = new Map<Ref, string>();
  const known = new Set(facts.filter((f) => f.kind === 'subprocess').map((f) => f.ref));
  const added: Fact[] = [];
  for (const box of boxes) {
    if (box.kind === 'pool') pools.set(box.ref, box.name);
    else if (!known.has(box.ref)) added.push(subprocessFact(modelKey, box));
  }
  const poolAt = (ref: Ref | undefined): string | undefined =>
    ref === undefined ? undefined : pools.get(ref);
  const named = facts.map((fact): Fact => {
    if (fact.kind !== 'message_flow') return fact;
    const sourcePool = poolAt(fact.attrs.sourceRef);
    const targetPool = poolAt(fact.attrs.targetRef);
    if (sourcePool === undefined && targetPool === undefined) return fact;
    const attrs: FactAttrs = {
      ...fact.attrs,
      ...(sourcePool === undefined ? {} : { sourcePool }),
      ...(targetPool === undefined ? {} : { targetPool }),
    };
    return { ...fact, attrs };
  });
  return [...named, ...added].sort(compareFacts);
}
