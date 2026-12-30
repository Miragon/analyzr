/**
 * Processes named exactly like a pool, an empty subprocess or a call (M6
 * §3.12): what a question at one of them tells and offers first. A name
 * alone never links; a person does.
 */
import { normalizeKey } from '@analyzr/bpmn-facts';
import { quoteDe } from '@analyzr/relations';

import { directedAnchors, processKey, type LinkKind } from '../partner-links.ts';
import type { NamedProcess, OpenQuestionIndex } from './model.ts';

/**
 * The processes named like the pool, subprocess or call at `ref`
 * ({@link OpenQuestionIndex.processesNamed}), other than those a link at it
 * starts from; none where a question of this kind takes no link.
 */
export function processesNamedLike(
  ix: OpenQuestionIndex,
  kind: LinkKind,
  ref: string,
): NamedProcess[] {
  const call = ix.factsAt(ref).find((f) => f.kind === 'call');
  const name = call === undefined ? ix.emptyBoxAt(ref)?.name : call.label;
  if (!name) return [];
  const anchors = directedAnchors(ix, kind, { type: 'ref', id: ref });
  return anchors.length === 0
    ? []
    : ix.processesNamed(
        name,
        anchors.map((a) => processKey(ix, a.ref)),
      );
}

/**
 * „Genauso heißt der Prozess „Kunde“ im Modell „Einkauf“.“, the model only
 * where it is named otherwise; several by number, with their models where
 * those have names of their own. Empty without one.
 */
export function sameNameText(ix: OpenQuestionIndex, named: readonly NamedProcess[]): string {
  const [first] = named;
  if (first === undefined) return '';
  const titles = [...new Set(named.map((p) => ix.modelTitle(ix.modelOf(p.ref))))];
  if (named.length === 1) {
    const [title = ''] = titles;
    const place =
      normalizeKey(title) === normalizeKey(first.name) ? '' : ` im Modell ${quoteDe(title)}`;
    return `Genauso heißt der Prozess ${quoteDe(first.name)}${place}.`;
  }
  const models =
    titles.length === named.length
      ? ` in den Modellen ${titles.slice(0, -1).map(quoteDe).join(', ')} und ${quoteDe(titles.at(-1) ?? '')}`
      : '';
  return `Genauso heißen ${named.length} Prozesse${models}.`;
}
