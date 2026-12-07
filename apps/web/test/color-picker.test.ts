import { describe, expect, it, vi } from 'vitest';

import {
  AnalyzrColorPickerProvider,
  analyzrColorPickerModule,
} from '../src/components/value-chain/canvas/color-picker';
import type { VcElement } from '../src/components/value-chain/canvas/services';
import { STEP_KIND_COLORS } from '../src/lib/limits';
import { kindChoiceOf } from '../src/lib/value-chain';

/**
 * analyzr's colour picker (M4 §2) with a stand-in renderer: the real one replaces the renderer's
 * provider in the Modeler, which `e2e/value-chain-import.spec.ts` checks in a browser.
 */

vi.mock('@miragon/value-chain-renderer', () => ({
  COLOR_PICKER_PROVIDER_ID: 'vc-color-picker',
  COLORS: { ink: '#1D1D1D', fill: '#FFFFFF', surround: '#F9F7F7' },
  isVcShape: (e: { vcType?: string }) => e.vcType === 'step' || e.vcType === 'orgUnit',
}));

function picker() {
  const registered: [string, unknown][] = [];
  const colored: [string, string | undefined][] = [];
  const provider = new AnalyzrColorPickerProvider(
    { registerProvider: (id, p) => registered.push([id, p]) },
    {
      setColor: (e, color) => colored.push([e.id, color]),
      updateProperties: () => undefined,
      updateLabel: () => undefined,
    },
  );
  return { provider, registered, colored };
}

const step: VcElement = { id: 'shape_1', vcType: 'step' };

describe('the colour picker of the Modeler', () => {
  it('replaces the renderer provider under its service name and popup menu id', () => {
    expect(analyzrColorPickerModule.vcColorPickerProvider).toEqual([
      'type',
      AnalyzrColorPickerProvider,
    ]);
    expect(Object.keys(analyzrColorPickerModule)).not.toContain('__init__');
    const { provider, registered } = picker();
    expect(registered).toEqual([['vc-color-picker', provider]]);
  });

  it('offers no colour, management and support, which give the kinds the legend names', () => {
    const { provider, colored } = picker();
    const entries = provider.getPopupMenuEntries(step);
    expect(Object.entries(entries).map(([id, e]) => [id, e.label])).toEqual([
      ['color-none', 'Ohne Farbe'],
      ['color-management', 'Management (lila)'],
      ['color-support', 'Unterstützung (grün)'],
    ]);
    for (const entry of Object.values(entries)) entry.action();
    expect(colored).toEqual([
      ['shape_1', undefined],
      ['shape_1', STEP_KIND_COLORS.management],
      ['shape_1', STEP_KIND_COLORS.support],
    ]);
    expect(colored.map(([, color]) => kindChoiceOf(color))).toEqual([
      'none',
      'management',
      'support',
    ]);
    expect(entries['color-management']?.imageHtml).toContain(
      `fill="${STEP_KIND_COLORS.management}"`,
    );
    expect(entries['color-none']?.imageHtml).toContain('fill="#FFFFFF"');
  });

  it('offers nothing for a connection or no element, like the renderer', () => {
    const { provider } = picker();
    expect(provider.getPopupMenuEntries({ id: 'c', vcType: 'sequence' })).toEqual({});
    expect(provider.getPopupMenuEntries([])).toEqual({});
    expect(Object.keys(provider.getPopupMenuEntries([step, step]))).toHaveLength(3);
  });
});
