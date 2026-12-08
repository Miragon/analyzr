// bpmn-moddle access: one cached moddle per Camunda extension and narrow,
// runtime-checked readers for element properties.

// Workspace packages typecheck this source from their own tsconfig, which does
// not include our ambient declaration; the reference pulls it into every
// program that imports this module.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- see above
/// <reference path="./bpmn-moddle.d.ts" />
import { BpmnModdle } from 'bpmn-moddle';
import type { ModdleElement, ParseResult, ParseWarning } from 'bpmn-moddle';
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
  handleNode: (node: ReaderNode) => ElementHandler | undefined;
  handleText: (text: string) => void;
  handleEnd: () => void;
}

/** What moddle-xml's reader hands a handler for a start tag (attribute values decoded). */
interface ReaderNode {
  /** The name as written. */
  originalName?: string;
  attributes?: Readonly<Record<string, string>>;
}

/** The part of moddle-xml's parse context the guard uses (`Context` in moddle-xml). */
interface ReaderContext {
  references: unknown[];
  addWarning(warning: ParseWarning): void;
}

/**
 * The guard of one parse ({@link parseBpmn}).
 *
 * - **Element warnings.** What moddle-xml's element handlers refuse (an
 *   element the schema does not know where it stands, text in an element
 *   that takes none, an illegal or a duplicate id) its reader turns into a
 *   warning with a line and a column, which saxen finds by matching every
 *   line break from the start of the document (280 ms per warning at the
 *   end of 5 MiB of line feeds; OMNITRACKER and other tools put an unknown
 *   element into every element's documentation). The guard records the same
 *   warning without the position, and the reader reads on as it would: past
 *   an element it cannot read, nothing below it.
 * - **References in attributes.** moddle-xml splits the value of an
 *   attribute that names a many-valued reference property (`flowNodeRef`,
 *   `incoming`, …) at every space into one reference each, and resolves the
 *   references of an element in a time that grows with the square of their
 *   number. Every space in such an attribute (by its local name, on any
 *   element) adds a reference, which counts as an element: past `allowance`
 *   the rest of the document is not read and {@link exceeded} is set.
 *   Exports write these references as elements, each counted by the element
 *   limit.
 */
export class ParseGuard {
  /** Element warnings recorded without a position. */
  elementWarnings = 0;
  /** The references beyond the first that moddle-xml splits off attribute values. */
  references = 0;
  readonly allowance: number;
  context: ReaderContext | undefined = undefined;

  constructor(allowance = Number.POSITIVE_INFINITY) {
    this.allowance = allowance;
  }

  get exceeded(): boolean {
    return this.references > this.allowance;
  }

  warn(message: string, error: unknown): void {
    this.elementWarnings++;
    this.context?.addWarning({ message, error });
  }
}

/** Reads nothing: what the handlers return past the allowance. */
const IGNORE: ElementHandler = {
  handleNode: () => IGNORE,
  handleText: () => undefined,
  handleEnd: () => undefined,
};

/** What moddle-xml's reader pushes for an element it cannot read: nothing below it is read. */
function skipped(): ElementHandler {
  const handler: ElementHandler = {
    handleNode: () => handler,
    handleText: () => undefined,
    handleEnd: () => undefined,
  };
  return handler;
}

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

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** The references beyond the first that moddle-xml makes of `value` (`value.split(' ')`). */
function spaces(value: string): number {
  let n = 0;
  for (let i = value.indexOf(' '); i >= 0; i = value.indexOf(' ', i + 1)) n++;
  return n;
}

function local(name: string): string {
  return name.slice(name.indexOf(':') + 1);
}

const guarded = new WeakSet<ElementHandler>();

/**
 * Guards `handler` and every handler it returns ({@link ParseGuard}). Every
 * start tag passes the `handleNode` of a guarded handler before moddle-xml
 * creates its element, so its references are counted before they are split.
 */
function guard(
  handler: ElementHandler | undefined,
  state: ParseGuard,
  manyReferences: ReadonlySet<string>,
): ElementHandler {
  const h = handler ?? nothing();
  if (guarded.has(h)) return h;
  guarded.add(h);
  const { handleNode, handleText } = h;
  h.handleNode = (node) => {
    if (state.exceeded) return IGNORE;
    state.context ??= (h as { context?: ReaderContext }).context;
    for (const [name, value] of Object.entries(node.attributes ?? {})) {
      if (manyReferences.has(local(name))) state.references += spaces(value);
    }
    if (state.exceeded) {
      // nothing more is read, and the references collected so far are not resolved
      if (state.context) state.context.references.length = 0;
      return IGNORE;
    }
    try {
      return guard(handleNode.call(h, node), state, manyReferences);
    } catch (err) {
      state.warn(
        `unparsable content <${node.originalName ?? ''}> detected\n\tnested error: ${messageOf(err)}`,
        err,
      );
      return skipped();
    }
  };
  h.handleText = (text) => {
    if (state.exceeded) return;
    state.context ??= (h as { context?: ReaderContext }).context;
    try {
      handleText.call(h, text);
    } catch (err) {
      state.warn(`unparsable content detected\n\tnested error: ${messageOf(err)}`, err);
    }
  };
  return h;
}

const references = new Map<ModdleExtension, ReadonlySet<string>>();

/** The local names of the many-valued reference properties of a moddle's packages (`flowNodeRef`, …). */
function manyReferencesOf(extension: ModdleExtension): ReadonlySet<string> {
  let names = references.get(extension);
  if (!names) {
    const found = new Set<string>();
    for (const p of moddleFor(extension).getPackages()) {
      for (const type of p.types ?? []) {
        for (const property of type.properties ?? []) {
          if (property.isMany && property.isReference) found.add(local(property.name));
        }
      }
    }
    names = found;
    references.set(extension, names);
  }
  return names;
}

/**
 * Parses BPMN 2.0 XML (lax: unknown content becomes warnings, never an
 * exception) under `state` ({@link ParseGuard}): element warnings without a
 * position, and past its allowance of references written in attributes the
 * rest of the document is read without them.
 */
export function parseBpmn(
  xml: string,
  extension: ModdleExtension,
  state = new ParseGuard(),
): Promise<ParseResult> {
  const manyReferences = manyReferencesOf(extension);
  // bpmn-moddle passes the options on to moddle-xml's Reader, which takes
  // them as its own properties: this `handler` makes its root handler.
  return moddleFor(extension).fromXML(xml, 'bpmn:Definitions', {
    handler(this: object, name: string): ElementHandler {
      const reader = Object.getPrototypeOf(this) as {
        handler: (this: object, name: string) => ElementHandler;
      };
      return guard(reader.handler.call(this, name), state, manyReferences);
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
