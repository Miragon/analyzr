// bpmn-moddle access: one cached moddle per Camunda extension and narrow,
// runtime-checked readers for element properties.

// Workspace packages typecheck this source from their own tsconfig, which does
// not include our ambient declaration; the reference pulls it into every
// program that imports this module.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- see above
/// <reference path="./bpmn-moddle.d.ts" />
import { BpmnModdle } from 'bpmn-moddle';
import type { ModdleElement, ParseResult } from 'bpmn-moddle';
import camunda from 'camunda-bpmn-moddle/resources/camunda.json' with { type: 'json' };
import zeebe from 'zeebe-bpmn-moddle/resources/zeebe.json' with { type: 'json' };

export type { ModdleElement, ParseResult, ParseWarning } from 'bpmn-moddle';

/**
 * The extension a moddle knows. camunda (C7) and zeebe (C8) cannot be
 * registered together: both define `modelerTemplate` on the same types.
 */
export type ModdleExtension = 'camunda' | 'zeebe';

const moddles = new Map<ModdleExtension, BpmnModdle>();

function moddleFor(extension: ModdleExtension): BpmnModdle {
  let moddle = moddles.get(extension);
  if (!moddle) {
    moddle = new BpmnModdle(extension === 'camunda' ? { camunda } : { zeebe });
    moddles.set(extension, moddle);
  }
  return moddle;
}

/**
 * The part of a moddle-xml element handler its reader calls while parsing:
 * the root handler (`Reader.handler`) and every handler a `handleNode`
 * returns.
 */
interface ElementHandler {
  handleNode: (node: unknown) => ElementHandler | undefined;
  handleText: (text: string) => void;
  handleEnd: () => void;
}

/**
 * The element warnings of one parse: what moddle-xml's element handlers
 * refuse (an element the schema does not know where it stands, text in an
 * element that takes none, an illegal or a duplicate id), which its reader
 * turns into warnings and locates by rescanning the document
 * (locate-budget.ts). Past `allowance` the handlers stop reading, so that
 * nothing more is located; the caller refuses the document then.
 */
export class ElementWarnings {
  count = 0;
  /** The first one's error message. */
  first: string | undefined = undefined;
  readonly allowance: number;

  constructor(allowance: number) {
    this.allowance = allowance;
  }

  get exceeded(): boolean {
    return this.count > this.allowance;
  }

  add(err: unknown): void {
    if (this.count === 0) this.first = err instanceof Error ? err.message : String(err);
    this.count++;
  }
}

/** Reads nothing: what the handlers return once the allowance is exceeded. */
const IGNORE: ElementHandler = {
  handleNode: () => IGNORE,
  handleText: () => undefined,
  handleEnd: () => undefined,
};

/**
 * What moddle-xml pushes for an element inside a value element, whose
 * `handleNode` returns nothing: every call fails as a call on `undefined`
 * does, so text and elements inside it are element warnings and its end tag
 * ends the parse with an error, as without the guard.
 */
function nothing(): ElementHandler {
  const absent = undefined as unknown as ElementHandler;
  return {
    handleNode: (node) => absent.handleNode(node),
    handleText: (text) => absent.handleText(text),
    handleEnd: () => absent.handleEnd(),
  };
}

const guarded = new WeakSet<ElementHandler>();

/**
 * Counts what `handler` and every handler it returns refuse into
 * `warnings`; past the allowance they read nothing instead.
 */
function guard(handler: ElementHandler | undefined, warnings: ElementWarnings): ElementHandler {
  const h = handler ?? nothing();
  if (guarded.has(h)) return h;
  guarded.add(h);
  const { handleNode, handleText } = h;
  h.handleNode = (node) => {
    if (warnings.exceeded) return IGNORE;
    try {
      return guard(handleNode.call(h, node), warnings);
    } catch (err) {
      warnings.add(err);
      if (warnings.exceeded) return IGNORE;
      throw err;
    }
  };
  h.handleText = (text) => {
    if (warnings.exceeded) return;
    try {
      handleText.call(h, text);
    } catch (err) {
      warnings.add(err);
      if (!warnings.exceeded) throw err;
    }
  };
  return h;
}

/**
 * Parses BPMN 2.0 XML (lax: unknown content becomes warnings, never an
 * exception), counting its element warnings into `warnings`: past their
 * allowance, the rest of the document is read without them.
 */
export function parseBpmn(
  xml: string,
  extension: ModdleExtension,
  warnings = new ElementWarnings(Number.POSITIVE_INFINITY),
): Promise<ParseResult> {
  // bpmn-moddle passes the options on to moddle-xml's Reader, which takes
  // them as its own properties: this `handler` makes its root handler.
  return moddleFor(extension).fromXML(xml, 'bpmn:Definitions', {
    handler(this: object, name: string): ElementHandler {
      const reader = Object.getPrototypeOf(this) as {
        handler: (this: object, name: string) => ElementHandler;
      };
      return guard(reader.handler.call(this, name), warnings);
    },
  });
}

const bound = new Map<ModdleExtension, ReadonlyMap<string, string>>();

/**
 * The prefixes the reader of {@link parseBpmn} binds without a declaration in
 * the document, each to its namespace URI. moddle-xml maps each URI to one
 * prefix: `xsi` and `xml`, then each package's, the last one per URI; saxen
 * starts its namespace matrix from that map.
 */
export function readerNamespaces(extension: ModdleExtension): ReadonlyMap<string, string> {
  let namespaces = bound.get(extension);
  if (!namespaces) {
    const byUri = new Map([
      ['http://www.w3.org/2001/XMLSchema-instance', 'xsi'],
      ['http://www.w3.org/XML/1998/namespace', 'xml'],
    ]);
    for (const p of moddleFor(extension).getPackages()) byUri.set(p.uri, p.prefix);
    namespaces = new Map([...byUri].map(([uri, prefix]) => [prefix, uri]));
    bound.set(extension, namespaces);
  }
  return namespaces;
}

export function isElement(value: unknown): value is ModdleElement {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { $type?: unknown }).$type === 'string'
  );
}

/** `el` is a `type` or a subtype of it (generic elements: exact type only). */
export function isA(el: ModdleElement, type: string): boolean {
  return el.$instanceOf ? el.$instanceOf(type) : el.$type === type;
}

/** Property value incl. descriptor defaults (`isInterrupting` → `true` when unset). */
export function prop(el: ModdleElement, name: string): unknown {
  return el.get ? el.get(name) : undefined;
}

/** Property value only if set in the document (no defaults). */
export function own(el: ModdleElement, name: string): unknown {
  return Object.hasOwn(el, name) ? (el as unknown as Record<string, unknown>)[name] : undefined;
}

export function str(el: ModdleElement, name: string): string | undefined {
  const value = prop(el, name);
  return typeof value === 'string' ? value : undefined;
}

export function ownStr(el: ModdleElement, name: string): string | undefined {
  const value = own(el, name);
  return typeof value === 'string' ? value : undefined;
}

export function child(el: ModdleElement, name: string): ModdleElement | undefined {
  const value = prop(el, name);
  return isElement(value) ? value : undefined;
}

export function children(el: ModdleElement | undefined, name: string): ModdleElement[] {
  if (!el) return [];
  const value = prop(el, name);
  return Array.isArray(value) ? value.filter(isElement) : [];
}

/** `extensionElements/values`. */
export function extensionValues(el: ModdleElement): ModdleElement[] {
  return children(child(el, 'extensionElements'), 'values');
}
