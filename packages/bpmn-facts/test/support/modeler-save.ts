// What the Camunda Modeler would save after the changes model amendments make:
// it holds a diagram as bpmn-moddle elements and writes them with the same
// library, so making the changes on these elements and writing them gives its
// order of elements. It cannot show what the Modeler writes besides (its
// `exporter` and version, a moved diagram).
import { BpmnModdle } from 'bpmn-moddle';
import camunda from 'camunda-bpmn-moddle/resources/camunda.json' with { type: 'json' };
import zeebe from 'zeebe-bpmn-moddle/resources/zeebe.json' with { type: 'json' };

import type { Amendment } from '../../src/index.ts';

/** A moddle element as the Modeler's commands change it. */
type Element = Record<string, unknown>;

/** The writing half of bpmn-moddle, which `src/bpmn-moddle.d.ts` leaves out: the product never uses it. */
interface Writer {
  create(type: string, attributes: Element): Element;
  toXML(root: unknown, options: { format: boolean }): Promise<{ xml: string }>;
}

const list = (owner: Element, property: string): Element[] => {
  const values = (owner[property] ??= []);
  if (!Array.isArray(values)) throw new Error(`${property} is no list`);
  return values as Element[];
};

/**
 * @param messageId the id a created message gets, per amendment id
 * @returns the file with the amendments made and written the Modeler's way
 */
export async function modelerSave(
  xml: string,
  extension: 'camunda' | 'zeebe',
  amendments: readonly Amendment[],
  messageId: (amendmentId: string) => string,
): Promise<string> {
  const moddle = new BpmnModdle(extension === 'camunda' ? { camunda } : { zeebe });
  const writer = moddle as unknown as Writer;
  const { rootElement, elementsById } = await moddle.fromXML(xml);
  const definitions = rootElement as unknown as Element;
  for (const { id, elementId, op, after } of amendments) {
    const element = elementsById[elementId] as unknown as Element | undefined;
    if (element === undefined) throw new Error(`no element ${elementId}`);
    if (op === 'event-name') {
      element.name = after;
    } else if (op === 'process-documentation') {
      element.documentation = [writer.create('bpmn:Documentation', { text: after })];
    } else if (op === 'message-name') {
      const definition = list(element, 'eventDefinitions')[0];
      if (definition === undefined) throw new Error(`${elementId} has no event definition`);
      const message = definition.messageRef as Element | undefined;
      if (message) {
        message.name = after;
      } else {
        const created = writer.create('bpmn:Message', { id: messageId(id), name: after });
        list(definitions, 'rootElements').push(created);
        definition.messageRef = created;
      }
    } else if (extension === 'camunda') {
      element.calledElement = after;
    } else {
      element.extensionElements ??= writer.create('bpmn:ExtensionElements', { values: [] });
      const values = list(element.extensionElements as Element, 'values');
      const called = values.find((v) => v.$type === 'zeebe:CalledElement');
      if (called) called.processId = after;
      else values.push(writer.create('zeebe:CalledElement', { processId: after }));
    }
  }
  return (await writer.toXML(rootElement, { format: true })).xml;
}
