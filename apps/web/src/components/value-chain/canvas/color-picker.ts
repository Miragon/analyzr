import { COLORS, COLOR_PICKER_PROVIDER_ID, isVcShape } from '@miragon/value-chain-renderer';

import { STEP_KIND_COLORS } from '@/lib/limits';

import type { VcElement, VcModelingService } from './services';

/**
 * The colour picker of analyzr's Modeler (the context pad's "Set color", M4 §2). A top-level
 * step off the core chain takes its kind from its colour, purple management and green support,
 * as the legend says. Renderer 0.11's own picker offers neither colour: no purple, and its
 * "Green" is `#00E676`, which analyzr reads as „Andere Farbe (Sonstige)“. This provider replaces
 * the renderer's (same service name, same popup menu id) and offers what the step panel's „Art“
 * offers: no colour, management and support, in German.
 */

interface PopupMenuService {
  registerProvider(id: string, provider: AnalyzrColorPickerProvider): void;
}

export interface ColorPickerEntry {
  label: string;
  imageHtml: string;
  action: () => void;
}

/** The picker's choices in order; `undefined` stores no colour (a core step, `other` off the chain). */
export const COLOR_PICKER_CHOICES: readonly { id: string; label: string; color?: string }[] = [
  { id: 'color-none', label: 'Ohne Farbe' },
  { id: 'color-management', label: 'Management (lila)', color: STEP_KIND_COLORS.management },
  { id: 'color-support', label: 'Unterstützung (grün)', color: STEP_KIND_COLORS.support },
];

/** A swatch like the renderer's: the fill in a rounded square with the ink contour. */
function swatch(color: string | undefined): string {
  return `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><rect x="1" y="1" width="14" height="14" rx="2" fill="${color ?? COLORS.fill}" stroke="${COLORS.ink}" stroke-width="2"/></svg>`;
}

export class AnalyzrColorPickerProvider {
  static $inject = ['popupMenu', 'vcModeling'];
  private readonly vcModeling: VcModelingService;

  constructor(popupMenu: PopupMenuService, vcModeling: VcModelingService) {
    this.vcModeling = vcModeling;
    popupMenu.registerProvider(COLOR_PICKER_PROVIDER_ID, this);
  }

  getPopupMenuEntries(target: VcElement | VcElement[]): Record<string, ColorPickerEntry> {
    const element = Array.isArray(target) ? target[0] : target;
    if (!element || !isVcShape(element)) return {};
    const entries: Record<string, ColorPickerEntry> = {};
    for (const choice of COLOR_PICKER_CHOICES) {
      entries[choice.id] = {
        label: choice.label,
        imageHtml: swatch(choice.color),
        action: () => this.vcModeling.setColor(element, choice.color),
      };
    }
    return entries;
  }
}

/**
 * Overrides the renderer's `vcColorPickerProvider`, which its colour picker module creates
 * (`__init__`); without an `__init__` of its own, the NavigatedViewer (no popup menu, no
 * modeling) never creates it.
 */
export const analyzrColorPickerModule = {
  vcColorPickerProvider: ['type', AnalyzrColorPickerProvider],
};
