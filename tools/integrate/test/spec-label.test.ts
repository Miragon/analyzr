// How bpmn-js wraps a label and how much room the layout gives it (src/spec/label.ts): held
// against bpmn-js's own TextRenderer, which measures on a canvas; here a stand-in for the canvas
// hands it Arial's widths. That Chromium measures the same with Arial or Liberation Sans is
// looked at in a browser, not here.
import textRendererModule from 'bpmn-js/lib/draw/TextRenderer.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  activityWidth,
  headHeight,
  textBox,
  textWidth,
  WORD_MAX_W,
  wrapLabel,
} from '../src/spec/label.ts';

import { mulberry32 } from './spec-fuzz.ts';

type RendererClass = typeof textRendererModule.default;
// an ES module without "type": "module", as BpmnTreeWalker in spec-checks.ts
const TextRenderer: RendererClass =
  (textRendererModule as unknown as { default?: RendererClass }).default ??
  (textRendererModule as unknown as RendererClass);

/** An SVG element as far as tiny-svg and diagram-js's text layout use one. */
class FakeElement {
  textContent = '';
  readonly children: FakeElement[] = [];
  readonly style = {};
  appendChild(child: FakeElement): FakeElement {
    this.children.push(child);
    return child;
  }
  setAttribute(): void {
    // sizes and styles are not looked at
  }
  setAttributeNS(): void {
    // nor these
  }
}

beforeAll(() => {
  const context = {
    font: '',
    measureText(text: string) {
      const px = Number.parseFloat(/([\d.]+)px/.exec(this.font)?.[1] ?? '0');
      return { width: textWidth(text, px), fontBoundingBoxAscent: 10, fontBoundingBoxDescent: 2 };
    },
  };
  vi.stubGlobal('document', {
    createElement: () => ({ getContext: () => context }),
    createElementNS: () => new FakeElement(),
    importNode: (node: unknown) => node,
  });
});
afterAll(() => {
  vi.unstubAllGlobals();
});

const WORDS = [
  'Auftrag',
  'Auftragsbestätigung',
  'CRM',
  'WMS',
  'ein-',
  '-',
  '- neu',
  'und',
  'E-Mail',
  'Kreditwürdigkeitsprüfung',
  'IT',
  'ist',
  'über',
  '10.000 €',
  'illi',
  'MMMMM',
];

describe('labels', () => {
  it('wrap as bpmn-js wraps them, at every width', () => {
    const renderer = new TextRenderer({});
    const rnd = mulberry32(7);
    const linesOf = (text: string, width: number): string[] => {
      const style = renderer.getExternalStyle();
      // no DOM types here: SVGElement is unknown to the type checker
      const create = renderer.createText as (...args: unknown[]) => unknown;
      const el = create(text, { box: { width, height: 30 }, style }) as FakeElement;
      return el.children.map((line) => line.textContent);
    };
    for (let i = 0; i < 400; i++) {
      const text = Array.from(
        { length: 1 + Math.floor(rnd() * 5) },
        () => WORDS[Math.floor(rnd() * WORDS.length)],
      ).join(' ');
      const width = 20 + Math.floor(rnd() * 120);
      expect(wrapLabel(text, width, 11).lines, `${text} at ${width}`).toEqual(linesOf(text, width));
    }
  });

  it('get a box as wide as their lines, at most 90 unless a word needs more', () => {
    expect(textBox('ja')).toEqual({ width: 11, height: 14 });
    expect(textBox('CRM')).toEqual({ width: 29, height: 14 }); // 18 before: „C / RM“
    expect(textBox('Auftrag ist vollständig')).toEqual({ width: 57, height: 28 });
    const long = textBox('Auftragsbestätigung');
    expect(long.width).toBeGreaterThan(90);
    expect(long.height).toBe(14);
    expect(textBox('Rücksendung erfasst').height).toBe(28);
    // a line may end after a hyphen
    expect(textBox('Auftragseingangs-Bestätigungsschreiben').height).toBe(28);
  });

  it('get room for their longest word: a wider activity, a higher pool or lane', () => {
    expect(activityWidth('Auftrag prüfen', 100)).toBe(100);
    const width = activityWidth('Wareneingangskontrolle durchführen', 100);
    expect(width).toBeGreaterThan(100);
    expect(wrapLabel('Wareneingangskontrolle durchführen', width - 14, 12)).toEqual({
      lines: ['Wareneingangskontrolle ', 'durchführen'],
      cut: false,
    });
    expect(headHeight('Einkauf', 120)).toBe(120);
    expect(headHeight('Debitorenbuchhaltungsabteilung', 120)).toBeGreaterThan(120);
  });

  it('cut a word only when it is wider than the widest box', () => {
    const word = 'Rechtsschutzversicherungsgesellschaften'; // 39 letters
    expect(textBox(word).height).toBe(14);
    expect(textBox(word).width).toBeLessThanOrEqual(WORD_MAX_W);
    const longer = `${word}${word}`;
    expect(textBox(longer).width).toBeLessThanOrEqual(WORD_MAX_W);
    expect(wrapLabel(longer, textBox(longer).width, 11).cut).toBe(true);
    expect(activityWidth(longer, 100)).toBe(WORD_MAX_W);
    expect(headHeight(longer, 120)).toBe(WORD_MAX_W);
  });
});
