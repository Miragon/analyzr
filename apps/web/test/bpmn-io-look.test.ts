// @vitest-environment node
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * bpmn-js keeps bpmn-io's look after the chain page (M4 §5, owner decision 2026-12-07). The value
 * chain renderer's stylesheet maps bpmn-io's tokens and bpmn-js' variables onto the Miragon CD
 * roles outside its own container, and stays loaded once the chain page has been opened.
 * `src/components/bpmn-canvas.css` sets them back under `.analyzr-canvas`, with the values copied
 * from bpmn-js' own stylesheets. This test reads the three installed stylesheets and fails when
 * the renderer maps a variable the reset leaves out (or no longer maps one it sets) and when
 * bpmn-js declares another value than the copy. The e2e CSS check (`value-chain.spec.ts`) proves
 * the computed colours in the browser.
 */

const require = createRequire(import.meta.url);
const read = (path: string) => readFileSync(path, 'utf8');
const rendererCss = read(require.resolve('@miragon/value-chain-renderer/assets/value-chain.css'));
const diagramJsCss = read(require.resolve('bpmn-js/dist/assets/diagram-js.css'));
const bpmnJsCss = read(require.resolve('bpmn-js/dist/assets/bpmn-js.css'));
const resetCss = read(join(import.meta.dirname, '../src/components/bpmn-canvas.css'));
const canvasSource = read(join(import.meta.dirname, '../src/components/bpmn-canvas.tsx'));

/** The elements bpmn-js declares its variables on, by class. */
const GROUPS = ['bio-theme-parent', 'djs-parent', 'bjs-container'] as const;
type Group = (typeof GROUPS)[number];

interface Rule {
  selectors: string[];
  declarations: Map<string, string>;
}

/** Splits at `separator` outside parentheses and quotes. */
function splitTop(text: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i]!;
    if (quote) {
      if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '(') depth += 1;
    else if (c === ')') depth -= 1;
    else if (c === separator && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((p) => p.trim()).filter(Boolean);
}

/** Whitespace, quotes and spaces inside parentheses do not change a value. */
const normalize = (value: string) =>
  value
    .replace(/\s+/g, ' ')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/'/g, '"')
    .trim();

/** The style rules of a stylesheet, those inside at-rule blocks (`@layer`, `@media`, …) included. */
function rules(css: string): Rule[] {
  const out: Rule[] = [];
  const walk = (text: string) => {
    let depth = 0;
    let quote = '';
    let start = 0;
    let head = '';
    for (let i = 0; i < text.length; i += 1) {
      const c = text[i]!;
      if (quote) {
        if (c === quote) quote = '';
      } else if (c === '"' || c === "'") quote = c;
      else if (c === ';' && depth === 0) start = i + 1;
      else if (c === '{') {
        if (depth === 0) {
          head = text.slice(start, i).trim();
          start = i + 1;
        }
        depth += 1;
      } else if (c === '}') {
        depth -= 1;
        if (depth === 0) {
          const body = text.slice(start, i);
          if (head.startsWith('@')) walk(body);
          else {
            const declarations = new Map<string, string>();
            for (const declaration of splitTop(body, ';')) {
              const colon = declaration.indexOf(':');
              if (colon > 0)
                declarations.set(
                  declaration.slice(0, colon).trim(),
                  normalize(declaration.slice(colon + 1)),
                );
            }
            out.push({ selectors: splitTop(head, ','), declarations });
          }
          start = i + 1;
        }
      }
    }
  };
  walk(css.replace(/\/\*[\s\S]*?\*\//g, ''));
  return out;
}

/** The group whose class is on the selector's subject (its last compound), if any. */
function subjectGroup(selector: string): Group | undefined {
  const subject = selector.split(/\s*[\s>+~]\s*/).pop() ?? '';
  return GROUPS.find((group) => new RegExp(`\\.${group}(?![\\w-])`).test(subject));
}

const byGroup = <T>(make: () => T) =>
  Object.fromEntries(GROUPS.map((group) => [group, make()])) as Record<Group, T>;

/** What bpmn-js declares itself: `diagram-js.css`, then `bpmn-js.css` (imported in that order). */
const bpmnIo = byGroup(() => new Map<string, string>());
for (const css of [diagramJsCss, bpmnJsCss])
  for (const rule of rules(css))
    for (const group of GROUPS)
      if (rule.selectors.includes(`.${group}`))
        for (const [name, value] of rule.declarations)
          if (name.startsWith('--')) bpmnIo[group].set(name, value);

/**
 * The variables the renderer sets to another value on bpmn-js' elements, outside its own
 * `.vc-container`: its CD mapping, and the few values its inlined `diagram-js.css` minified.
 */
const mapped = byGroup(() => new Set<string>());
for (const rule of rules(rendererCss))
  for (const selector of rule.selectors) {
    const group = subjectGroup(selector);
    if (!group || selector.includes('.vc-container')) continue;
    for (const [name, value] of rule.declarations)
      if (bpmnIo[group].has(name) && bpmnIo[group].get(name) !== value) mapped[group].add(name);
  }

/** analyzr's reset, by the group its selector repeats. */
const reset = byGroup(() => new Map<string, string>());
const resetRules = rules(resetCss);
for (const rule of resetRules)
  for (const group of GROUPS)
    if (rule.selectors.includes(`.analyzr-canvas .${group}.${group}`))
      for (const [name, value] of rule.declarations) reset[group].set(name, value);

describe('bpmn-js keeps bpmn-io’s look after the chain page (M4 §5)', () => {
  it('the renderer still maps bpmn-io’s variables outside its container', () => {
    // when this fails, the renderer stopped theming bpmn-js: drop the reset (and this test)
    for (const group of GROUPS) expect(mapped[group].size, group).toBeGreaterThan(0);
    expect(mapped['bio-theme-parent']).toContain('--bio-primary');
    expect(mapped['bjs-container']).toContain('--accent-color');
  });

  it('the reset sets exactly the variables the renderer maps, one class deeper than it', () => {
    expect(resetRules.flatMap((rule) => rule.selectors).sort()).toEqual(
      GROUPS.map((group) => `.analyzr-canvas .${group}.${group}`).sort(),
    );
    for (const group of GROUPS)
      expect([...reset[group].keys()].sort(), group).toEqual([...mapped[group]].sort());
  });

  it('every value is the one bpmn-js declares itself', () => {
    for (const group of GROUPS)
      for (const [name, value] of reset[group])
        expect(value, `${group} ${name}`).toBe(bpmnIo[group].get(name));
  });

  it('the canvas imports the reset after bpmn-js’ stylesheets', () => {
    expect(canvasSource).toMatch(
      /import 'bpmn-js\/dist\/assets\/diagram-js\.css';\nimport 'bpmn-js\/dist\/assets\/bpmn-js\.css';\n(\/\/[^\n]*\n)*import '\.\/bpmn-canvas\.css';/,
    );
  });
});

/**
 * The process network (M5 §5) keeps diagram-js' own look the same way: its canvas imports
 * diagram-js' stylesheet (no bpmn-js.css), and `network-reset.css` repeats the renderer's
 * selectors one class deeper under `.analyzr-net` with diagram-js' own values.
 */
describe('the process network keeps diagram-js’ look after the chain page (M5 §5)', () => {
  const netDir = join(import.meta.dirname, '../src/components/network/canvas');
  const netReset = rules(read(join(netDir, 'network-reset.css')));
  const netSource = read(join(netDir, 'network-canvas.tsx'));
  const ownCss = read(require.resolve('diagram-js/assets/diagram-js.css'));
  const NET_GROUPS = ['bio-theme-parent', 'djs-parent'] as const;

  /** What diagram-js declares itself, by group. */
  const own = new Map<string, Map<string, string>>(NET_GROUPS.map((g) => [g, new Map()]));
  for (const rule of rules(ownCss))
    for (const group of NET_GROUPS)
      if (rule.selectors.includes(`.${group}`))
        for (const [name, value] of rule.declarations)
          if (name.startsWith('--')) own.get(group)!.set(name, value);

  /** What the renderer sets to another value on diagram-js' elements, outside its container. */
  const netMapped = new Map<string, Set<string>>(NET_GROUPS.map((g) => [g, new Set()]));
  for (const rule of rules(rendererCss))
    for (const selector of rule.selectors) {
      const group = subjectGroup(selector);
      if (group === undefined || group === 'bjs-container' || selector.includes('.vc-container'))
        continue;
      for (const [name, value] of rule.declarations)
        if (own.get(group)!.has(name) && own.get(group)!.get(name) !== value)
          netMapped.get(group)!.add(name);
    }

  const netSet = new Map<string, Map<string, string>>(NET_GROUPS.map((g) => [g, new Map()]));
  for (const rule of netReset)
    for (const group of NET_GROUPS)
      if (rule.selectors.includes(`.analyzr-net .${group}.${group}`))
        for (const [name, value] of rule.declarations) netSet.get(group)!.set(name, value);

  it('the reset sets exactly the variables the renderer maps, one class deeper than it', () => {
    expect(netReset.flatMap((rule) => rule.selectors).sort()).toEqual(
      NET_GROUPS.map((group) => `.analyzr-net .${group}.${group}`).sort(),
    );
    for (const group of NET_GROUPS) {
      expect(netMapped.get(group)!.size, group).toBeGreaterThan(0);
      expect([...netSet.get(group)!.keys()].sort(), group).toEqual(
        [...netMapped.get(group)!].sort(),
      );
    }
  });

  it('every value is the one diagram-js declares itself', () => {
    for (const group of NET_GROUPS)
      for (const [name, value] of netSet.get(group)!)
        expect(value, `${group} ${name}`).toBe(own.get(group)!.get(name));
  });

  it('the canvas imports diagram-js’ stylesheet, then the reset, then its own look', () => {
    expect(netSource).toMatch(
      /^import 'diagram-js\/assets\/diagram-js\.css';\n(\/\/[^\n]*\n)*import '\.\/network-reset\.css';\nimport '\.\/network-canvas\.css';/,
    );
  });
});
