// What bpmn-moddle's XML reader would do with the markup itself, measured
// before it runs.
//
// saxen (the reader inside moddle-xml) warns once per offending character
// of an attribute name, once per malformed or duplicate attribute, once per
// attribute whose prefix is not bound and once per piece of text outside the
// root element. Every warning about an attribute quotes its start tag: saxen
// hands moddle-xml the whole tag, which moddle-xml cuts only at its first
// space (U+0020), and reading such a message copies it whole. And saxen
// copies its namespace matrix, every prefix in scope, for the first element
// after each change to it, so for every element that declares a namespace
// anew. A few MiB of crafted markup keep a parse busy for minutes each way.
//
// This pass follows saxen's tokenizer (saxen 11.2.0, dist/index.js: `parse`
// and `getAttrs`) once, in linear time, and measures both without doing
// them, so that extractFacts can refuse such a document first. It refuses
// only what no export writes; what it lets through, the server bounds by
// parsing in a worker thread with a time and a memory limit (apps/server
// src/parse/). moddle-xml locates every warning by rescanning the document
// from its start; the warnings of saxen's that this pass counts are left to
// that bound, those of moddle-xml's element handlers are recorded without a
// position (moddle.ts).

import { BpmnInputError } from './errors.ts';

/**
 * The releases of saxen and moddle-xml this pass and moddle.ts follow. Only
 * bpmn-moddle is pinned in package.json; a test compares these with the
 * installed ones, so an update is checked against both files first.
 */
export const FOLLOWED_READER = { saxen: '11.2.0', 'moddle-xml': '12.3.1' } as const;

/**
 * Characters of start tags that the warnings about attributes of one
 * document may quote in all: 2^20. A tag is quoted up to its first space, or
 * whole without one; the messages extractFacts reads are sanitized whole.
 */
export const QUOTE_BUDGET = 2 ** 20;

/**
 * Namespace declarations that may be in scope at once: 1,000. saxen's matrix
 * holds two or three entries for each, and a copy costs more per entry the
 * larger the matrix gets: about 0.45 µs per entry at 1,000 declarations,
 * 1.2 µs at 100,000 (Node 24). Real exports have at most a few dozen (83 in
 * the 1,008 BPMN files of 37 tool versions in the BPMN MIWG test suite).
 */
export const MAX_NAMESPACES_IN_SCOPE = 1000;

/**
 * Entries of its namespace matrix saxen may copy for one document: 2^21,
 * about 0.9 s with {@link MAX_NAMESPACES_IN_SCOPE} in scope (see
 * {@link countMarkupWarnings} for how they are counted). Bizagi Modeler
 * declares its own prefix on most extension elements, so saxen copies about
 * 19 entries per element of its exports: about 0.9 million at 50,000
 * elements, the most of the BPMN MIWG test suite.
 */
export const NAMESPACE_COPY_BUDGET = 2 ** 21;

const GT = 0x3e;
const SLASH = 0x2f;
const BANG = 0x21;
const QUESTION = 0x3f;
const DASH = 0x2d;
const LEFT_BRACKET = 0x5b;
const QUOTE = 0x22;
const APOS = 0x27;
const EQUALS = 0x3d;

/** saxen's white space: space, tab, line feed, vertical tab, form feed, carriage return. */
function isSpace(c: number): boolean {
  return c === 0x20 || (c > 8 && c < 14);
}

/** saxen's first character of a tag or attribute name: A-Z, a-z, `_`, `:`. */
function isNameStart(c: number): boolean {
  return (c > 0x60 && c < 0x7b) || (c > 0x40 && c < 0x5b) || c === 0x5f || c === 0x3a;
}

/** saxen's further characters of a name: A-Z, a-z, 0-9, `:`, `.`, `-`, `_`. */
function isNameChar(c: number): boolean {
  return (
    (c > 0x60 && c < 0x7b) ||
    (c > 0x40 && c < 0x5b) ||
    (c > 0x2f && c < 0x3b) ||
    c === 0x2e ||
    c === 0x2d ||
    c === 0x5f
  );
}

const NON_SPACE = /\S/g;

/** `text` holds something other than JavaScript white space between `from` and `to` (`text[to]` is not white space). */
function hasText(text: string, from: number, to: number): boolean {
  NON_SPACE.lastIndex = from;
  const m = NON_SPACE.exec(text);
  return m !== null && m.index < to;
}

/** Limits of {@link countMarkupWarnings}; the pass stops once one is exceeded. */
export interface MarkupLimits {
  /** Characters the warnings about attributes may quote ({@link QUOTE_BUDGET}). */
  quoted: number;
  /** Namespace declarations in scope at once ({@link MAX_NAMESPACES_IN_SCOPE}). */
  namespaces: number;
  /** Entries of the namespace matrix saxen may copy ({@link NAMESPACE_COPY_BUDGET}). */
  namespaceCopies: number;
}

export interface MarkupWarnings {
  /** Warnings counted. */
  count: number;
  /** Characters of their start tags the warnings about attributes quote. */
  quoted: number;
  /** The most namespace declarations in scope at once that change saxen's matrix. */
  namespaces: number;
  /** Entries of the namespace matrix saxen copies, at most. */
  namespaceCopies: number;
  /** Offset in the text and saxen's reason of the first warning. */
  first: { offset: number; reason: string } | undefined;
  /**
   * The limit the pass stopped at, if any, and the offset of the start tag
   * where; `emptyPrefix` for a namespace declaration `xmlns:` without a
   * local part, which no namespace-well-formed document has.
   */
  exceeded: { limit: keyof MarkupLimits | 'emptyPrefix'; offset: number } | undefined;
}

class Count implements MarkupWarnings {
  count = 0;
  quoted = 0;
  namespaces = 0;
  namespaceCopies = 0;
  first: { offset: number; reason: string } | undefined = undefined;
  exceeded: { limit: keyof MarkupLimits | 'emptyPrefix'; offset: number } | undefined = undefined;
  readonly limits: MarkupLimits;
  /** The start tag being read (without `<`, `/` and `>`), its offset and what a warning about it quotes. */
  private tag = '';
  private at = 0;
  private selfClosing = false;
  private quote = -1;

  constructor(limits: MarkupLimits) {
    this.limits = limits;
  }

  private check(): void {
    const limit =
      this.quoted > this.limits.quoted
        ? 'quoted'
        : this.namespaces > this.limits.namespaces
          ? 'namespaces'
          : this.namespaceCopies > this.limits.namespaceCopies
            ? 'namespaceCopies'
            : undefined;
    if (limit !== undefined) this.exceeded = { limit, offset: this.at };
  }

  /** A declaration `xmlns:` without a local part in the current start tag. */
  emptyPrefix(): void {
    this.exceeded = { limit: 'emptyPrefix', offset: this.at };
  }

  warn(offset: number, reason: string): void {
    if (this.count === 0) this.first = { offset, reason };
    this.count++;
    this.check();
  }

  /** The start tag `<…>` at `at`. */
  startTag(at: number, tag: string, selfClosing: boolean): void {
    this.at = at;
    this.tag = tag;
    this.selfClosing = selfClosing;
    this.quote = -1;
  }

  /**
   * A warning about an attribute of the current start tag. saxen's
   * `getParseContext` hands moddle-xml the tag from `<` to `>`, and
   * moddle-xml quotes it up to its first space plus `>`, else whole.
   */
  warnAttribute(offset: number, reason: string): void {
    if (this.quote < 0) {
      const space = this.tag.indexOf(' ');
      this.quote = space >= 0 ? space + 2 : this.tag.length + (this.selfClosing ? 3 : 2);
    }
    this.quoted += this.quote;
    this.warn(offset, reason);
  }

  /** saxen copies its matrix of `entries` for the current start tag, with `inScope` declarations. */
  copy(inScope: number, entries: number): void {
    this.namespaces = Math.max(this.namespaces, inScope);
    this.namespaceCopies += entries;
    this.check();
  }
}

/**
 * The names saxen's `getAttrs` keeps from the attributes of one start tag
 * (`tag` without `<` and `>`, the attributes from `from`), counting its
 * warnings; `at` is the offset of `tag` in the text. Each namespace
 * declaration kept (`xmlns`, `xmlns:…`) goes into `declarations` with its
 * value as written. Stops once a limit is exceeded: a quote mismatch costs
 * a scan to the end of the tag.
 */
function readAttributes(
  tag: string,
  from: number,
  at: number,
  count: Count,
  declarations: Array<[name: string, value: string]>,
): string[] {
  const kept: string[] = [];
  const seen = new Set<string>();
  const l = tag.length;
  for (let i = from; i < l && count.exceeded === undefined; i++) {
    let w = tag.charCodeAt(i);
    if (isSpace(w)) continue;
    let skip = false;
    if (!isNameStart(w)) {
      count.warnAttribute(at + i, 'illegal first character of an attribute name');
      skip = true;
    }
    let j = i + 1;
    let valueless = false;
    for (; j < l; j++) {
      w = tag.charCodeAt(j);
      if (isNameChar(w)) continue;
      if (isSpace(w)) {
        count.warnAttribute(at + i, 'attribute without a value');
        valueless = true;
        break;
      }
      if (w === EQUALS) break;
      count.warnAttribute(at + j, 'illegal character in an attribute name');
      skip = true;
    }
    if (valueless) {
      i = j;
      continue;
    }
    const name = tag.slice(i, j);
    if (name === 'xmlns:xmlns') {
      count.warnAttribute(at + i, 'declaration of the prefix xmlns');
      skip = true;
    }
    let valueFrom = -1;
    w = tag.charCodeAt(j + 1);
    if (w === QUOTE || w === APOS) {
      i = j + 2;
      valueFrom = i;
      j = tag.indexOf(w === QUOTE ? '"' : "'", i);
      if (j < 0) {
        j = tag.indexOf(w === QUOTE ? "'" : '"', i);
        if (j >= 0) {
          count.warnAttribute(at + i - 1, 'attribute value with mismatched quotes');
          skip = true;
        }
      }
    } else {
      count.warnAttribute(at + j, 'attribute value without quotes');
      skip = true;
      for (j = j + 1; j < l; j++) {
        if (isSpace(tag.charCodeAt(j + 1))) break;
      }
    }
    if (j < 0) {
      count.warnAttribute(at + i - 1, 'attribute value without a closing quote');
      j = l;
      skip = true;
    }
    const valueTo = j;
    i = j;
    for (; j + 1 < l; j++) {
      if (isSpace(tag.charCodeAt(j + 1))) break;
      if (i === j) {
        count.warnAttribute(at + j + 1, 'character after an attribute value');
        skip = true;
      }
    }
    i = j + 1;
    if (skip) continue;
    if (seen.has(name)) {
      count.warnAttribute(at + i, `attribute ${name} defined twice`);
      continue;
    }
    seen.add(name);
    kept.push(name);
    if (name === 'xmlns' || name.startsWith(XMLNS)) {
      declarations.push([name, tag.slice(valueFrom, valueTo)]);
    }
  }
  return kept;
}

const XMLNS = 'xmlns:';
const NONE: readonly string[] = [];

/** The declarations of one open element that changed the namespaces in scope. */
interface Scope {
  /** Each prefix with its value before, to restore at the end tag. */
  readonly restore: Array<[prefix: string, uri: string | undefined]>;
  /** Entries they add to saxen's namespace matrix, at most. */
  entries: number;
}

/**
 * Measures what bpmn-moddle's reader would do with the markup of `text`,
 * up to where one of `limits` is exceeded:
 *
 * - the warnings it gives: malformed, duplicate and unbound attributes and
 *   text outside the root element;
 * - the characters of their start tags the warnings about attributes quote;
 * - the namespace declarations in scope at once, and the entries of its
 *   namespace matrix saxen copies, at most. saxen copies the matrix for the
 *   first start tag and then for every start tag after a change: one that
 *   declares a namespace anew, or the end of an element that did. The
 *   matrix starts with two entries per prefix of `namespaces` (the prefixes
 *   the reader binds without a declaration, with their URIs) and gains two
 *   per declaration in scope, three for the default namespace. A
 *   declaration of a prefix to the URI it has in scope, as written, changes
 *   nothing in saxen and is not counted;
 * - a declaration `xmlns:` without a local part, where the pass stops.
 *
 * Where the reader stops with an error, the pass goes on: such a document
 * is refused either way.
 */
export function countMarkupWarnings(
  text: string,
  namespaces: ReadonlyMap<string, string>,
  limits: MarkupLimits,
): MarkupWarnings {
  const count = new Count(limits);
  /** The URI as written each prefix is bound to; `xmlns` for the default namespace, as in saxen. */
  const bindings = new Map(namespaces);
  /** The changes of each open element. */
  const scopes: Array<Scope | undefined> = [];
  let matrix = 2 * namespaces.size;
  let inScope = 0;
  /** saxen's copy of the matrix is out of date (there is none before the first start tag). */
  let stale = true;
  const unwind = (scope: Scope | undefined): void => {
    if (scope === undefined) return;
    for (const [prefix, uri] of scope.restore) {
      if (uri === undefined) bindings.delete(prefix);
      else bindings.set(prefix, uri);
    }
    matrix -= scope.entries;
    inScope -= scope.restore.length;
    stale = true;
  };
  const declarations: Array<[name: string, value: string]> = [];
  let j = 0;
  while (count.exceeded === undefined) {
    const i = text.indexOf('<', j);
    if (i < 0) {
      if (scopes.length === 0 && hasText(text, j, text.length)) {
        count.warn(j, 'text outside the root element');
      }
      break;
    }
    if (i !== j && scopes.length === 0 && hasText(text, j, i)) {
      count.warn(j, 'text outside the root element');
    }
    const w = text.charCodeAt(i + 1);
    if (w === BANG) {
      if (text.charCodeAt(i + 2) === LEFT_BRACKET && text.startsWith('CDATA[', i + 3)) {
        const end = text.indexOf(']]>', i);
        if (end < 0) break;
        j = end + 3;
        continue;
      }
      if (text.charCodeAt(i + 2) === DASH && text.charCodeAt(i + 3) === DASH) {
        const end = text.indexOf('-->', i);
        if (end < 0) break;
        j = end + 3;
        continue;
      }
    }
    if (w === QUESTION) {
      const end = text.indexOf('?>', i);
      if (end < 0) break;
      j = end + 2;
      continue;
    }
    // the `>` that ends the tag, skipping quoted strings as saxen does
    let gt = i + 1;
    for (; gt < text.length; gt++) {
      const c = text.charCodeAt(gt);
      if (c === QUOTE || c === APOS) {
        const close = text.indexOf(c === QUOTE ? '"' : "'", gt + 1);
        if (close >= 0) gt = close;
      } else if (c === GT) {
        break;
      }
    }
    if (gt >= text.length) break;
    j = gt + 1;
    if (w === BANG) continue;
    if (w === SLASH) {
      unwind(scopes.pop());
      continue;
    }
    const selfClosing = text.charCodeAt(gt - 1) === SLASH;
    const tag = text.slice(i + 1, selfClosing ? gt - 1 : gt);
    count.startTag(i, tag, selfClosing);
    let attributesFrom = -1;
    if (isNameStart(w)) {
      for (let q = 1; q < tag.length; q++) {
        const c = tag.charCodeAt(q);
        if (isNameChar(c)) continue;
        if (isSpace(c)) attributesFrom = q;
        break;
      }
    }
    declarations.length = 0;
    const names =
      attributesFrom < 0 ? NONE : readAttributes(tag, attributesFrom, i + 1, count, declarations);
    // saxen binds the tag's own declarations first, then resolves the other
    // prefixes; it changes its matrix only where a prefix gets another alias
    let scope: Scope | undefined;
    for (const [name, uri] of declarations) {
      const prefix = name === 'xmlns' ? name : name.slice(XMLNS.length);
      if (prefix === '') {
        // saxen takes the alias '' for unset and changes its matrix on each
        // such declaration, also to a URI in scope: never counted right
        count.emptyPrefix();
        break;
      }
      const before = bindings.get(prefix);
      if (before === uri) continue;
      scope ??= { restore: [], entries: 0 };
      scope.restore.push([prefix, before]);
      scope.entries += prefix === 'xmlns' ? 3 : 2;
      bindings.set(prefix, uri);
    }
    if (count.exceeded !== undefined) break;
    if (scope !== undefined) {
      matrix += scope.entries;
      inScope += scope.restore.length;
      stale = true;
    }
    if (stale) {
      count.copy(inScope, matrix);
      stale = false;
    }
    // the empty prefix is never bound (a declaration of it is refused above)
    for (const name of names) {
      if (count.exceeded !== undefined) break;
      const colon = name.indexOf(':');
      if (colon < 0 || name.startsWith(XMLNS)) continue;
      const prefix = name.slice(0, colon);
      if (prefix === '' || !bindings.has(prefix)) {
        count.warnAttribute(i, `attribute ${name} with an undeclared prefix`);
      }
    }
    if (selfClosing) unwind(scope);
    else scopes.push(scope);
  }
  return {
    count: count.count,
    quoted: count.quoted,
    namespaces: count.namespaces,
    namespaceCopies: count.namespaceCopies,
    first: count.first,
    exceeded: count.exceeded,
  };
}

/**
 * Refuses markup whose warnings about attributes would quote more than
 * {@link QUOTE_BUDGET} characters of their tags, which declares more than
 * {@link MAX_NAMESPACES_IN_SCOPE} namespaces in scope at once or would make
 * saxen copy more than {@link NAMESPACE_COPY_BUDGET} entries of its
 * namespace matrix, or which declares `xmlns:` without a local part
 * ({@link countMarkupWarnings}). A document within them parses as before,
 * its warnings included.
 *
 * @throws {BpmnInputError} `not-xml`
 */
export function assertReadableMarkup(text: string, namespaces: ReadonlyMap<string, string>): void {
  const { exceeded, first } = countMarkupWarnings(text, namespaces, {
    quoted: QUOTE_BUDGET,
    namespaces: MAX_NAMESPACES_IN_SCOPE,
    namespaceCopies: NAMESPACE_COPY_BUDGET,
  });
  if (exceeded === undefined) return;
  let what: string;
  switch (exceeded.limit) {
    case 'emptyPrefix':
      what = 'a namespace declaration xmlns: without a prefix';
      break;
    case 'namespaces':
      what = `more than ${MAX_NAMESPACES_IN_SCOPE} namespace declarations in scope at once`;
      break;
    case 'namespaceCopies':
      what = `namespace declarations in too many elements (bpmn-moddle would copy more than ${NAMESPACE_COPY_BUDGET} entries of the namespaces in scope)`;
      break;
    case 'quoted':
      what = `malformed attributes (bpmn-moddle's warnings would quote more than ${QUOTE_BUDGET} characters of their start tags)`;
      break;
  }
  const where =
    exceeded.limit !== 'quoted' || first === undefined
      ? `at offset ${exceeded.offset}`
      : `the first at offset ${first.offset}: ${first.reason}`;
  throw new BpmnInputError('not-xml', `BPMN markup has ${what}; ${where}`);
}
