import { describe, expect, it } from 'vitest';

import {
  AMENDABLE_ELEMENT_LABELS,
  type AmendmentNameFamily,
  articleOf,
  endpointTypeLabel,
} from '../src/amendment-labels.ts';

/** articleOf as it was, with the regex that backtracks quadratically: the oracle. */
function regexArticleOf(type: string): { acc: string; dat: string } {
  const last =
    type
      .replace(/\s*\(.*\)$/, '')
      .split(/[-\s]/)
      .at(-1) ?? type;
  if (/(aktivität|aufgabe|nachricht)$/i.test(last)) return { acc: 'die', dat: 'der' };
  if (/^prozess$/i.test(last)) return { acc: 'den', dat: 'dem' };
  return { acc: 'das', dat: 'dem' };
}

const ELEMENT_TYPES = [
  'bpmn:SendTask',
  'bpmn:ReceiveTask',
  'bpmn:StartEvent',
  'bpmn:EndEvent',
  'bpmn:IntermediateThrowEvent',
  'bpmn:IntermediateCatchEvent',
  'bpmn:BoundaryEvent',
  'bpmn:Task',
  undefined,
];
const FAMILIES: AmendmentNameFamily[] = ['message', 'signal', null];

/** Every type label articleOf is called with. */
const LABELS = [
  ...new Set([
    ...Object.values(AMENDABLE_ELEMENT_LABELS),
    ...ELEMENT_TYPES.flatMap((t) => FAMILIES.map((f) => endpointTypeLabel(t, f))),
  ]),
];

describe('articleOf', () => {
  it.each([
    ['Aufrufaktivität', 'die', 'der'],
    ['Sendeaufgabe', 'die', 'der'],
    ['Empfangsaufgabe', 'die', 'der'],
    ['Nachricht', 'die', 'der'],
    ['Prozess', 'den', 'dem'],
    ['Startereignis', 'das', 'dem'],
    ['Endereignis', 'das', 'dem'],
    ['Nachrichten-Endereignis', 'das', 'dem'],
    ['Signal-Zwischenereignis', 'das', 'dem'],
    ['Nachrichten-Ereignis (angeheftet)', 'das', 'dem'],
    ['Ereignis (angeheftet)', 'das', 'dem'],
    ['Nachrichten- oder Signalelement', 'das', 'dem'],
    ['Signal', 'das', 'dem'],
  ])('gives „%s“ the articles %s/%s', (type, acc, dat) => {
    expect(articleOf(type)).toEqual({ acc, dat });
  });

  it('gives every label it is called with the articles of the regex it replaces', () => {
    expect(LABELS.length).toBeGreaterThan(15);
    for (const label of LABELS) expect(articleOf(label), label).toEqual(regexArticleOf(label));
  });

  it.each([
    ['Aufgabe\t(x)', 'die'],
    ['Prozess (a\nb)', 'das'],
    ['Prozess\n(a)', 'den'],
    ['Prozess (a)\u2028', 'das'],
    ['()', 'das'],
    [')', 'das'],
    ['x (a) (b)', 'das'],
    ['Aufgabe (a) (b)', 'die'],
  ])('reads %j as the regex did', (type, acc) => {
    expect(articleOf(type).acc).toBe(acc);
    expect(articleOf(type)).toEqual(regexArticleOf(type));
  });

  it('agrees with the regex on every string of up to five tokens', () => {
    const tokens = ['(', ')', ' ', '\t', '\n', '\u2028', '-', 'Aufgabe', 'Prozess'];
    let strings = [''];
    let compared = 0;
    for (let length = 0; length <= 5; length++) {
      for (const s of strings) {
        expect(articleOf(s), JSON.stringify(s)).toEqual(regexArticleOf(s));
        compared++;
      }
      strings = strings.flatMap((s) => tokens.map((t) => s + t));
    }
    expect(compared).toBe(66_430);
  }, 30_000);

  // The regex took 7 to 9 s on each of these; linear, each takes a few ms, and
  // the bound leaves room for a busy machine.
  it.each([
    ['tabs', '\t'.repeat(100_000)],
    ['opening parentheses', '('.repeat(100_000)],
    ['tabs and parentheses', '\t('.repeat(50_000)],
    ['spaces before a word', `${' '.repeat(100_000)}x`],
    ['parentheses before a closing line', `${'('.repeat(100_000)}\n)`],
  ])('reads 100,000 characters of %s in linear time', (_name, type) => {
    const started = performance.now();
    articleOf(type);
    expect(performance.now() - started).toBeLessThan(500);
  });
});
