import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { cssVariableOf, palette, type PaletteKey } from '../src/theme/tokens';

const tokensCss = readFileSync(
  join(import.meta.dirname, '../src/theme/cd-tokens.generated.css'),
  'utf8',
);
const brandAssetChecksums = readFileSync(
  join(import.meta.dirname, '../../../.miragon/brand-assets.sha256'),
  'utf8',
);
const indexCss = readFileSync(join(import.meta.dirname, '../src/index.css'), 'utf8');

function cssVariables(css: string): Map<string, string> {
  const vars = new Map<string, string>();
  for (const match of css.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g))
    vars.set(match[1]!, match[2]!.trim());
  return vars;
}

describe('Miragon tokens (modeler-tool-design §13 drift test)', () => {
  const vars = cssVariables(tokensCss);

  it('the TS palette equals the vendored --cd-* tokens', () => {
    for (const key of Object.keys(palette) as PaletteKey[]) {
      expect(vars.get(cssVariableOf(key))?.toUpperCase(), key).toBe(palette[key].toUpperCase());
    }
  });

  it('the vendored file matches .miragon/brand-assets.sha256 and is imported by the app CSS', () => {
    const checksum = createHash('sha256').update(tokensCss).digest('hex');
    expect(brandAssetChecksums).toContain(
      `${checksum}  apps/web/src/theme/cd-tokens.generated.css`,
    );
    expect(indexCss).toContain("@import './theme/cd-tokens.generated.css';");
  });

  it('the app CSS defines no colours of its own (one mode, no dark theme)', () => {
    const own = indexCss.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(own).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(own).not.toMatch(/\brgba?\(/);
    expect(own).not.toMatch(/\boklch\(/);
    expect(own).not.toMatch(/^\.dark\b/m);
  });
});

describe('status colours as text (modeler-tool-design §3.3)', () => {
  const sourceDir = join(import.meta.dirname, '../src');
  const components = readdirSync(sourceDir, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.tsx'))
    .map((file) => ({ file, source: readFileSync(join(sourceDir, file), 'utf8') }));

  it('the app CSS never sets success or warning as the text colour', () => {
    expect(indexCss).not.toMatch(/(^|[^-])color:\s*var\(--cd-(success|warning)\)/m);
  });

  it('components colour only icons in success or warning, never text', () => {
    const textElements = components.flatMap(({ file, source }) =>
      [...source.matchAll(/<(\w+)[^<>]*?className="[^"]*\btext-(success|warning)\b/g)]
        .filter((match) => !match[1]!.endsWith('Icon'))
        .map((match) => `${file}: <${match[1]}> text-${match[2]}`),
    );
    expect(textElements).toEqual([]);
  });

  it('badges and token states put success and warning text in the text colour', () => {
    const toneClasses = components
      .flatMap(({ source }) => [...source.matchAll(/'bg-(success|warning)-soft text-[^']*'/g)])
      .map((match) => match[0]);
    expect(toneClasses.length).toBeGreaterThan(0);
    for (const classes of toneClasses) expect(classes).toContain('text-foreground');
  });
});

describe('the process network canvas (M5 §4.4, §5)', () => {
  const canvasDir = join(import.meta.dirname, '../src/components/network');
  const css = readFileSync(join(canvasDir, 'canvas/network-canvas.css'), 'utf8');
  const own = css.replace(/\/\*[\s\S]*?\*\//g, '');
  /** The canvas folder and the line styles it shares with the legend. */
  const sources = [
    ...readdirSync(join(canvasDir, 'canvas'), { encoding: 'utf8' })
      .filter((file) => /\.tsx?$/.test(file))
      .map((file) => `canvas/${file}`),
    'edge-style.ts',
  ].map((file) => ({ file, source: readFileSync(join(canvasDir, file), 'utf8') }));

  it("the map's stylesheet takes every colour from the Miragon tokens", () => {
    expect(own).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(own).not.toMatch(/\b(rgba?|hsla?|oklch|color-mix)\(/);
    const used = new Set([...own.matchAll(/var\((--cd-[\w-]+)\)/g)].map((m) => m[1]!));
    expect(used.size).toBeGreaterThan(0);
    const tokens = cssVariables(tokensCss);
    for (const name of used) expect(tokens.has(name), name).toBe(true);
    // selection and hits are blau
    expect(own).toMatch(/\.selected \.analyzr-net-box \{[^}]*stroke: var\(--cd-blau\)/);
    expect(own).toMatch(/\.analyzr-net-ring \{[^}]*stroke: var\(--cd-blau\)/);
  });

  it("the map's stylesheet is scoped under .analyzr-net and never paints success or warning", () => {
    const selectors = [...own.matchAll(/([^{}]+)\{/g)].flatMap((m) =>
      m[1]!.split(',').map((s) => s.trim()),
    );
    expect(selectors.length).toBeGreaterThan(0);
    for (const s of selectors) expect(s, s).toMatch(/^\.analyzr-net[\s.[]/);
    expect(own).not.toMatch(/--cd-(success|warning)/);
  });

  it("the canvas folder's sources hold no colour and no token name of their own", () => {
    expect(sources.length).toBeGreaterThan(5);
    for (const { file, source } of sources) {
      const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      expect(code, file).not.toMatch(/['"`]#[0-9a-f]{3,8}\b/i);
      expect(code, file).not.toMatch(/\b(rgba?|hsla?|oklch)\(/);
      expect(code, file).not.toMatch(/--cd-/);
      expect(code, file).not.toMatch(/\b(success|warning)\b/);
    }
  });

  it('the neighbours of a „Bereich“ stay readable: their names at 4.5:1 or more (M5 §4.5)', () => {
    const opacityOf = (selector: string) =>
      Number(own.slice(own.indexOf(`${selector} {`)).match(/^[^{]*\{[^}]*opacity: ([\d.]+);/)?.[1]);
    const pale = opacityOf('.analyzr-net[data-area] .djs-element.analyzr-net-dim');
    expect(opacityOf('.analyzr-net .djs-element.analyzr-net-dim')).toBe(0.25);
    // their open ends in the app's muted text colour, not see-through: the box's border runs there
    expect(own).toMatch(/\.analyzr-net-pale \{\s*color: var\(--cd-text-leise\);\s*\}/);
    // after the badge and the tag, whose colour it takes over
    for (const tag of ['badge', 'tag'])
      expect(own.indexOf('.analyzr-net-pale {')).toBeGreaterThan(
        own.lastIndexOf(`.analyzr-net-${tag} {`),
      );
    expect(own).toMatch(/\.analyzr-net-name,[^{]*\{\s*fill: var\(--cd-schwarz\)/);
    /** WCAG's relative luminance of `colour` at the opacity `pale` over `behind`. */
    const luminance = (colour: string, behind: string) => {
      const channel = (hex: string, i: number) => parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16);
      return [0.2126, 0.7152, 0.0722].reduce((sum, weight, i) => {
        const c = (pale * channel(colour, i) + (1 - pale) * channel(behind, i)) / 255;
        return sum + weight * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
      }, 0);
    };
    for (const behind of [palette.weiss, palette.grau]) {
      const contrast =
        (luminance(palette.weiss, behind) + 0.05) / (luminance(palette.schwarz, behind) + 0.05);
      expect(contrast, behind).toBeGreaterThanOrEqual(4.5);
      expect(contrast, behind).toBeLessThan(7);
    }
  });

  it('the app CSS has no rule of the map', () => {
    expect(indexCss).not.toContain('.analyzr-net');
  });
});
