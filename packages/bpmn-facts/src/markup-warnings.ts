// The warnings bpmn-moddle's XML reader would give for the markup itself,
// counted before it runs.
//
// saxen (the reader inside moddle-xml) warns once per offending character
// of an attribute name, once per malformed or duplicate attribute, once per
// attribute whose prefix is not bound and once per piece of text outside the
// root element. For every warning moddle-xml asks saxen for the line and
// column, and saxen finds them by rescanning the document from its start: a
// few MiB of crafted attributes keep the event loop busy for hours. This pass
// follows saxen's tokenizer (saxen 11.2.0, dist/index.js: `parse` and
// `getAttrs`) once, in linear time, and counts those warnings without
// locating them, so that extractFacts can refuse such a document first.
//
// It does not count what moddle-xml reports itself (unknown elements, text
// in an element that takes none): that needs the schema.

import { BpmnInputError } from './errors.ts';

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

export interface MarkupWarnings {
  /** Warnings counted, at most one more than the limit. */
  count: number;
  /** Offset in the text and saxen's reason of the first warning. */
  first: { offset: number; reason: string } | undefined;
}

class Count implements MarkupWarnings {
  count = 0;
  first: { offset: number; reason: string } | undefined = undefined;
  readonly limit: number;

  constructor(limit: number) {
    this.limit = limit;
  }

  get exceeded(): boolean {
    return this.count > this.limit;
  }

  warn(offset: number, reason: string): void {
    if (this.count === 0) this.first = { offset, reason };
    this.count++;
  }
}

/**
 * The names saxen's `getAttrs` keeps from the attributes of one start tag
 * (`tag` without `<` and `>`, the attributes from `from`), counting its
 * warnings; `at` is the offset of `tag` in the text. Stops once the limit is
 * exceeded: a quote mismatch costs a scan to the end of the tag.
 */
function readAttributes(tag: string, from: number, at: number, count: Count): string[] {
  const kept: string[] = [];
  const seen = new Set<string>();
  const l = tag.length;
  for (let i = from; i < l && !count.exceeded; i++) {
    let w = tag.charCodeAt(i);
    if (isSpace(w)) continue;
    let skip = false;
    if (!isNameStart(w)) {
      count.warn(at + i, 'illegal first character of an attribute name');
      skip = true;
    }
    let j = i + 1;
    let valueless = false;
    for (; j < l; j++) {
      w = tag.charCodeAt(j);
      if (isNameChar(w)) continue;
      if (isSpace(w)) {
        count.warn(at + i, 'attribute without a value');
        valueless = true;
        break;
      }
      if (w === EQUALS) break;
      count.warn(at + j, 'illegal character in an attribute name');
      skip = true;
    }
    if (valueless) {
      i = j;
      continue;
    }
    const name = tag.slice(i, j);
    if (name === 'xmlns:xmlns') {
      count.warn(at + i, 'declaration of the prefix xmlns');
      skip = true;
    }
    w = tag.charCodeAt(j + 1);
    if (w === QUOTE || w === APOS) {
      i = j + 2;
      j = tag.indexOf(w === QUOTE ? '"' : "'", i);
      if (j < 0) {
        j = tag.indexOf(w === QUOTE ? "'" : '"', i);
        if (j >= 0) {
          count.warn(at + i - 1, 'attribute value with mismatched quotes');
          skip = true;
        }
      }
    } else {
      count.warn(at + j, 'attribute value without quotes');
      skip = true;
      for (j = j + 1; j < l; j++) {
        if (isSpace(tag.charCodeAt(j + 1))) break;
      }
    }
    if (j < 0) {
      count.warn(at + i - 1, 'attribute value without a closing quote');
      j = l;
      skip = true;
    }
    i = j;
    for (; j + 1 < l; j++) {
      if (isSpace(tag.charCodeAt(j + 1))) break;
      if (i === j) {
        count.warn(at + j + 1, 'character after an attribute value');
        skip = true;
      }
    }
    i = j + 1;
    if (skip) continue;
    if (seen.has(name)) {
      count.warn(at + i, `attribute ${name} defined twice`);
      continue;
    }
    seen.add(name);
    kept.push(name);
  }
  return kept;
}

const XMLNS = 'xmlns:';
const NONE: readonly string[] = [];

/**
 * Counts the warnings bpmn-moddle's reader would give for the markup of
 * `text`, up to one more than `limit`: malformed, duplicate and unbound
 * attributes and text outside the root element. `boundPrefixes` are the
 * prefixes the reader binds without a declaration. Where the reader stops
 * with an error, the count goes on: such a document is refused either way.
 */
export function countMarkupWarnings(
  text: string,
  boundPrefixes: ReadonlySet<string>,
  limit: number,
): MarkupWarnings {
  const count = new Count(limit);
  /** Prefixes declared by each open element. */
  const scopes: Array<Set<string> | undefined> = [];
  /** How many open elements declare each prefix. */
  const declared = new Map<string, number>();
  let j = 0;
  while (!count.exceeded) {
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
      for (const prefix of scopes.pop() ?? NONE) {
        const n = (declared.get(prefix) ?? 1) - 1;
        if (n === 0) declared.delete(prefix);
        else declared.set(prefix, n);
      }
      continue;
    }
    const selfClosing = text.charCodeAt(gt - 1) === SLASH;
    const tag = text.slice(i + 1, selfClosing ? gt - 1 : gt);
    let attributesFrom = -1;
    if (isNameStart(w)) {
      for (let q = 1; q < tag.length; q++) {
        const c = tag.charCodeAt(q);
        if (isNameChar(c)) continue;
        if (isSpace(c)) attributesFrom = q;
        break;
      }
    }
    const names = attributesFrom < 0 ? NONE : readAttributes(tag, attributesFrom, i + 1, count);
    // saxen binds the tag's own declarations first, then resolves the other
    // prefixes. `xmlns:` declares the empty prefix, but saxen binds it to
    // the empty string, which counts as unbound, unless the URI is one it
    // knows: count it as unbound always (more, never fewer warnings).
    let own: Set<string> | undefined;
    for (const name of names) {
      if (name.length > XMLNS.length && name.startsWith(XMLNS)) {
        (own ??= new Set()).add(name.slice(XMLNS.length));
      }
    }
    for (const name of names) {
      const colon = name.indexOf(':');
      if (colon < 0 || name.startsWith(XMLNS)) continue;
      const prefix = name.slice(0, colon);
      if (!boundPrefixes.has(prefix) && !declared.has(prefix) && !own?.has(prefix)) {
        count.warn(i, `attribute ${name} with an undeclared prefix`);
        if (count.exceeded) break;
      }
    }
    if (!selfClosing) {
      scopes.push(own);
      for (const prefix of own ?? NONE) declared.set(prefix, (declared.get(prefix) ?? 0) + 1);
    }
  }
  return { count: count.count, first: count.first };
}

/**
 * Markup warnings a document may give at most. Each one costs bpmn-moddle a
 * rescan of the document up to the warning: about 0.5 ms in a 5 MiB file,
 * up to 0.35 s where the file is mostly line breaks.
 */
export const MAX_MARKUP_WARNINGS = 10;

/**
 * Refuses markup on which bpmn-moddle's reader would warn more than
 * {@link MAX_MARKUP_WARNINGS} times ({@link countMarkupWarnings}). A
 * document with fewer such warnings parses as before, the warnings included.
 *
 * @throws {BpmnInputError} `not-xml`
 */
export function assertFewMarkupWarnings(text: string, boundPrefixes: ReadonlySet<string>): void {
  const { count, first } = countMarkupWarnings(text, boundPrefixes, MAX_MARKUP_WARNINGS);
  if (count > MAX_MARKUP_WARNINGS && first !== undefined) {
    throw new BpmnInputError(
      'not-xml',
      `BPMN markup has more than ${MAX_MARKUP_WARNINGS} malformed attributes or texts outside the root element; the first at offset ${first.offset}: ${first.reason}`,
    );
  }
}
