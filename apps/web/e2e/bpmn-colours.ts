import type { Locator } from '@playwright/test';

/**
 * The bpmn-js colour probe of the CSS checks (M4 §5, M5 §5): bpmn-js keeps bpmn-io's own look
 * (owner decision 2026-12-07) whatever page loaded its stylesheet before, the value chain's
 * (`value-chain.spec.ts`) or the process network's (`network.spec.ts`).
 */

/** Computed values by „selector property“ (and `missing` for a selector not found). */
export interface Probe {
  [key: string]: string;
}

/**
 * bpmn-io's tokens and the bpmn-js variables built on them that renderer 0.11.1's global CD theme
 * would change (M4 §5, owner decision 2026-12-07: kept to the chain page), read where bpmn-js
 * reads them: on its container (`.bjs-container`) and on the canvas (`.djs-container`).
 */
export const BPMN_TOKENS = [
  '--bio-primary',
  '--bio-focus',
  '--bio-canvas-accent',
  '--bio-border',
  '--bio-surface',
  '--bio-surface-subtle',
  '--bio-text-on-primary',
  '--bio-radius-md',
  '--bio-radius-lg',
  '--accent-color',
  '--breadcrumbs-item-color',
  '--breadcrumbs-background-color',
  '--breadcrumbs-border-color',
  '--breadcrumbs-focus-outline-color',
  '--drilldown-background-color',
  '--drilldown-fill-color',
  '--drilldown-focus-outline-color',
  '--canvas-fill-color',
  '--element-selected-outline-stroke-color',
  '--popup-font-family',
];

/**
 * The computed colours of a bpmn-js canvas under `scope`: the selection outline, the drill-down
 * button, the breadcrumbs (background, border, link) and the tokens behind them, focus included.
 */
export async function probeBpmnColours(scope: Locator): Promise<Probe> {
  return scope.evaluate((root, tokens) => {
    const out: Record<string, string> = {};
    const style = (selector: string, props: string[]) => {
      const el = root.querySelector(selector);
      if (!el) {
        out['missing'] = selector;
        return;
      }
      const css = getComputedStyle(el);
      for (const p of props) out[`${selector} ${p}`] = css.getPropertyValue(p).trim();
    };
    // The NavigatedViewer draws no outline (bpmn-js' outline module comes with the Modeler): a
    // probe rect in the selected element reads what `.djs-element.selected .djs-outline` paints.
    const selected = root.querySelector('.djs-element.selected');
    if (selected) {
      const probe = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      probe.setAttribute('class', 'djs-outline');
      selected.append(probe);
      out['selection outline stroke'] = getComputedStyle(probe).stroke;
      probe.remove();
    } else out['missing'] = '.djs-element.selected';
    style('.bjs-breadcrumbs', [
      'background-color',
      'border-top-color',
      'border-top-left-radius',
      'font-family',
    ]);
    style('.bjs-container', tokens);
    style('.djs-container', tokens);
    if (root.querySelector('.bjs-drilldown'))
      style('.bjs-drilldown', ['background-color', 'fill', 'border-top-left-radius']);
    if (root.querySelector('.bjs-breadcrumbs-shown')) style('.bjs-crumb', ['color']);
    return out;
  }, BPMN_TOKENS);
}
