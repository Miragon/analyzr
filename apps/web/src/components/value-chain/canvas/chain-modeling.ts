import { PropertyCommands } from '@miragon/modeler-diagram-js';
import type CommandStack from 'diagram-js/lib/command/CommandStack';

import type { VcElement } from './services';

/**
 * analyzr's own changes to the chain (M4 §4), each one undoable command: a step's link and the
 * chain's name. Since renderer 0.13 its `vcModeling` keeps the property command private and
 * offers only the renderer's intents (`updateLabel`, `setColor`, `setConnectionType`), so these
 * two run through a property command of their own from `@miragon/modeler-diagram-js`, under
 * their own command name next to the renderer's.
 */
export class AnalyzrChainModeling {
  static $inject = ['commandStack'];
  readonly #properties: PropertyCommands;

  constructor(commandStack: CommandStack) {
    this.#properties = new PropertyCommands(commandStack, 'analyzr.updateProperties');
  }

  /** One command for both: the exporter falls back to `businessObject.link` (M4 §4). */
  setLink(step: VcElement, link: string | undefined): void {
    this.#properties.set(step, {
      link,
      businessObject: step.businessObject ? { ...step.businessObject, link } : undefined,
    });
  }

  setChainName(root: VcElement, name: string): void {
    this.#properties.set(root, { businessObject: { ...root.businessObject, name } });
  }
}

/** Modeler only: the NavigatedViewer has no command stack and never asks for it. */
export const analyzrChainModelingModule = {
  analyzrChainModeling: ['type', AnalyzrChainModeling],
};
