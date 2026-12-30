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
  /** By name, the prefix mapped to the package's own (`bpmn:flowNodeRef` for `b:flowNodeRef`). */
  attributes?: Readonly<Record<string, string>>;
}

/** The part of a property descriptor moddle-xml's `createElement` reads for an attribute. */
interface ReaderProperty {
  isMany?: boolean;
  isReference?: boolean;
}

/**
 * The parts of moddle-xml's `ElementHandler` (and `RootElementHandler`) the
 * guard counts with: the type whose element it creates from its start tag,
 * that element once created (`element`), and the factory of the handlers of
 * its children. Other handlers (generic elements of foreign namespaces, values,
 * references written as elements) create no references from attributes.
 */
interface CreatingHandler extends ElementHandler {
  type?: { $descriptor?: { propertiesByName?: Readonly<Record<string, ReaderProperty>> } };
  createElement?: (node: ReaderNode) => unknown;
  element?: unknown;
  handler?: (type: string) => ElementHandler;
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
 *   attribute that is a many-valued reference property of the element it
 *   creates (`flowNodeRef` of a lane, `incoming` of a flow node, …) at every
 *   space into one reference each, and resolves the references of an element
 *   in a time that grows with the square of their number. Every space in
 *   such an attribute adds a reference, which counts as an element. The
 *   guard counts them where moddle-xml splits them, in the handler's
 *   `createElement`, by the same property descriptor and before the split:
 *   past `allowance` the rest of the document is not read and
 *   {@link exceeded} is set. Any other attribute, such as the FEEL in
 *   `<zeebe:input source="= a + b"/>` (`source` names a reference of
 *   `bpmn:Relationship`, not of `zeebe:Input`), is a string moddle-xml
 *   splits nothing of. Exports write these references as elements, each
 *   counted by the element limit.
 */
export class ParseGuard {
  /** Element warnings recorded without a position. */
  elementWarnings = 0;
  /** The references beyond the first that moddle-xml splits off attribute values. */
  references = 0;
  /** The elements that lost a child the reader could not read (element warnings). */
  readonly incomplete = new WeakSet<object>();
  /** The ids of the elements the reader could not read, as written. */
  readonly skippedIds = new Set<string>();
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

/** Thrown out of a `createElement` past the allowance; the guarded `handleNode` above it reads no more. */
const EXCEEDED = new Error('references listed in attributes exceed the allowance');

/**
 * Counts, before `handler` creates its element, the references moddle-xml's
 * `ElementHandler.prototype.createElement` will split off its attributes:
 * those whose property of the handler's type (by the attribute's name as
 * the reader hands it) is many-valued and a reference.
 */
function counted<H extends ElementHandler | undefined>(handler: H, state: ParseGuard): H {
  const h: CreatingHandler | undefined = handler;
  const byName = h?.type?.$descriptor?.propertiesByName;
  const create = h?.createElement;
  if (h === undefined || byName === undefined || typeof create !== 'function') return handler;
  h.createElement = (node) => {
    for (const [name, value] of Object.entries(node.attributes ?? {})) {
      const property = byName[name];
      if (property?.isMany && property.isReference) state.references += spaces(value);
    }
    if (state.exceeded) throw EXCEEDED;
    return create.call(h, node);
  };
  return handler;
}

const guarded = new WeakSet<ElementHandler>();

/**
 * Guards `handler` and every handler it returns or creates
 * ({@link ParseGuard}). The handlers of a guarded handler's children count
 * their references ({@link counted}) as moddle-xml creates them, before
 * their `createElement`.
 */
function guard(handler: ElementHandler | undefined, state: ParseGuard): ElementHandler {
  const h: CreatingHandler = handler ?? nothing();
  if (guarded.has(h)) return h;
  guarded.add(h);
  const { handleNode, handleText, handler: make } = h;
  if (typeof make === 'function') {
    h.handler = (type) => counted(make.call(h, type), state);
  }
  h.handleNode = (node) => {
    if (state.exceeded) return IGNORE;
    state.context ??= (h as { context?: ReaderContext }).context;
    try {
      return guard(handleNode.call(h, node), state);
    } catch (err) {
      if (err === EXCEEDED) {
        // nothing more is read, and the references collected so far are not resolved
        if (state.context) state.context.references.length = 0;
        return IGNORE;
      }
      if (typeof h.element === 'object' && h.element !== null) state.incomplete.add(h.element);
      const id = node.attributes?.id;
      if (id !== undefined) state.skippedIds.add(id);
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
  // bpmn-moddle passes the options on to moddle-xml's Reader, which takes
  // them as its own properties: this `handler` makes its root handler.
  return moddleFor(extension).fromXML(xml, 'bpmn:Definitions', {
    handler(this: object, name: string): ElementHandler {
      const reader = Object.getPrototypeOf(this) as {
        handler: (this: object, name: string) => ElementHandler;
      };
      return guard(counted(reader.handler.call(this, name), state), state);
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
