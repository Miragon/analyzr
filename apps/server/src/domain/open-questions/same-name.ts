/**
 * Processes named exactly like a pool, an empty subprocess or a call (M6
 * §3.12): what a question at one of them tells and offers first. A name
 * alone never links; a person does.
 */
import { normalizeKey } from '@analyzr/bpmn-facts';
import { quoteDe } from '@analyzr/relations';

import { pairKey } from '../judgements.ts';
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
 * Of the processes named like an empty subprocess or a call, those nobody
 * decided it does not stand for: a rejected call between the two is the no to
 * them.
 */
export const stillNamedLike = (
  ix: OpenQuestionIndex,
  box: string,
  named: readonly NamedProcess[],
): NamedProcess[] =>
  named.filter((p) => !ix.settled.has(pairKey({ type: 'call', from: box, to: p.ref })));

/**
 * „Der Prozess „Kunde“ im Modell „Einkauf“ heißt genauso wie der Pool.“, the
 * model only where it is named otherwise; „Der Pool des Prozesses …“ and
 * „Das Modell des Prozesses …“ where that is what has the name. Several by
 * number, with their models where those have names of their own. Empty
 * without one.
 *
 * @param what the pool, subprocess or call, in the nominative
 */
export function sameNameText(
  ix: OpenQuestionIndex,
  named: readonly NamedProcess[],
  what: string,
): string {
  const [first] = named;
  if (first === undefined) return '';
  const titles = [...new Set(named.map((p) => ix.modelTitle(ix.modelOf(p.ref))))];
  if (named.length === 1) {
    const [title = ''] = titles;
    const told = first.by === 'model' || normalizeKey(title) === normalizeKey(first.name);
    const place = told ? '' : ` im Modell ${quoteDe(title)}`;
    const whose = {
      process: 'Der Prozess',
      pool: 'Der Pool des Prozesses',
      model: 'Das Modell des Prozesses',
    };
    return `${whose[first.by]} ${quoteDe(first.name)}${place} heißt genauso wie ${what}.`;
  }
  const models =
    titles.length === named.length
      ? ` in den Modellen ${titles.slice(0, -1).map(quoteDe).join(', ')} und ${quoteDe(titles.at(-1) ?? '')}`
      : '';
  return `${named.length} Prozesse${models} heißen genauso wie ${what}.`;
}
