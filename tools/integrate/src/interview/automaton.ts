/**
 * A suffix automaton over the agent's letter-and-digit streams (round 9 of the review of M6 S6
 * step 4, the excerpt check of `leaks.ts`): every substring of the streams is a path from the
 * root, so a transcript's stream is walked once against all of them (matching statistics). The
 * streams are appended with one separator between them that no transcript stream holds, so no
 * match reaches from one into the next. Typed arrays that grow by doubling: memory linear in the
 * streams' length (at most twice as many states and three times as many transitions as
 * characters), and the construction linear for the bounded alphabet of a stream (letters and
 * digits after the fold; a state's transitions are a list).
 *
 * Pure, no imports.
 */

/** The separator between two streams: no code point. */
export const SEPARATOR = 0x110000;

/** The code points the root's table holds (the Basic Multilingual Plane). */
const ROOT_SIZE = 0x10000;

/** A growable `Int32Array`. */
export class Ints {
  data: Int32Array;
  size = 0;
  constructor(capacity: number) {
    this.data = new Int32Array(Math.max(16, capacity));
  }
  push(value: number): number {
    if (this.size === this.data.length) {
      const next = new Int32Array(this.data.length * 2);
      next.set(this.data);
      this.data = next;
    }
    this.data[this.size] = value;
    return this.size++;
  }
}

export class SuffixAutomaton {
  /** Per state: the longest string's length, the suffix link, the first transition, the end position (−1 for a clone). */
  private readonly lens: Ints;
  private readonly links: Ints;
  private readonly heads: Ints;
  private readonly ends: Ints;
  /** Per transition: the next of its state, the code point, the target. */
  private readonly nexts: Ints;
  private readonly chars: Ints;
  private readonly targets: Ints;
  private last = 0;
  /** The root's transitions by code point below {@link ROOT_SIZE}, also in a table (a walk returns there often). */
  private readonly root = new Int32Array(ROOT_SIZE).fill(-1);
  /** The characters appended (with the separators): the next end position. */
  length = 0;
  /** The suffix-link tree (children of each state), built by {@link seal}. */
  private childStart: Int32Array | null = null;
  private children: Int32Array | null = null;

  constructor(expected = 0) {
    this.lens = new Ints(expected + 1);
    this.links = new Ints(expected + 1);
    this.heads = new Ints(expected + 1);
    this.ends = new Ints(expected + 1);
    this.nexts = new Ints(expected + 1);
    this.chars = new Ints(expected + 1);
    this.targets = new Ints(expected + 1);
    this.state(0, -1, -1);
  }

  /** The number of states. */
  get states(): number {
    return this.lens.size;
  }

  private state(len: number, link: number, end: number): number {
    this.links.push(link);
    this.heads.push(-1);
    this.ends.push(end);
    return this.lens.push(len);
  }

  /** The target of `state` by `c`, or −1. */
  next(state: number, c: number): number {
    if (state === 0 && c < ROOT_SIZE) return this.root[c] as number;
    const chars = this.chars.data;
    const nexts = this.nexts.data;
    for (let e = this.heads.data[state] as number; e !== -1; e = nexts[e] as number) {
      if (chars[e] === c) return this.targets.data[e] as number;
    }
    return -1;
  }

  private edge(state: number, c: number, target: number): void {
    if (state === 0 && c < ROOT_SIZE) this.root[c] = target;
    this.chars.push(c);
    this.targets.push(target);
    const e = this.nexts.push(this.heads.data[state] as number);
    this.heads.data[state] = e;
  }

  private redirect(state: number, c: number, target: number): void {
    if (state === 0 && c < ROOT_SIZE) this.root[c] = target;
    const chars = this.chars.data;
    const nexts = this.nexts.data;
    for (let e = this.heads.data[state] as number; e !== -1; e = nexts[e] as number) {
      if (chars[e] === c) {
        this.targets.data[e] = target;
        return;
      }
    }
  }

  /** Appends one code point (or {@link SEPARATOR}). */
  append(c: number): void {
    const end = this.length++;
    const cur = this.state((this.lens.data[this.last] as number) + 1, -1, end);
    let p = this.last;
    while (p !== -1 && this.next(p, c) === -1) {
      this.edge(p, c, cur);
      p = this.links.data[p] as number;
    }
    if (p === -1) {
      this.links.data[cur] = 0;
    } else {
      const q = this.next(p, c);
      if ((this.lens.data[p] as number) + 1 === this.lens.data[q]) {
        this.links.data[cur] = q;
      } else {
        const clone = this.state(
          (this.lens.data[p] as number) + 1,
          this.links.data[q] as number,
          -1,
        );
        // (the clone's transitions are q's; a clone keeps no end position of its own)
        const nexts = this.nexts.data;
        for (let e = this.heads.data[q] as number; e !== -1; e = nexts[e] as number) {
          this.edge(clone, this.chars.data[e] as number, this.targets.data[e] as number);
        }
        while (p !== -1 && this.next(p, c) === q) {
          this.redirect(p, c, clone);
          p = this.links.data[p] as number;
        }
        this.links.data[q] = clone;
        this.links.data[cur] = clone;
      }
    }
    this.last = cur;
  }

  /** Ends the construction: builds the suffix-link tree (linear). */
  seal(): void {
    const n = this.states;
    const start = new Int32Array(n + 1);
    const links = this.links.data;
    for (let s = 1; s < n; s++) {
      const parent = links[s] as number;
      start[parent + 1] = (start[parent + 1] as number) + 1;
    }
    for (let s = 0; s < n; s++) start[s + 1] = (start[s + 1] as number) + (start[s] as number);
    const fill = start.slice(0, n);
    const children = new Int32Array(Math.max(0, n - 1));
    for (let s = 1; s < n; s++) {
      const parent = links[s] as number;
      children[fill[parent] as number] = s;
      fill[parent] = (fill[parent] as number) + 1;
    }
    this.childStart = start;
    this.children = children;
  }

  len(state: number): number {
    return this.lens.data[state] as number;
  }

  link(state: number): number {
    return this.links.data[state] as number;
  }

  /**
   * Calls `visit(end)` for every end position of `state`'s strings: the end positions of the
   * states in its suffix-link subtree. A state whose `covered` mark is `epoch` is skipped with its
   * subtree (its end positions were visited for this epoch), and every state entered is marked, so
   * one epoch enters each state at most once. `stack`: scratch of {@link states} entries.
   */
  endsOf(
    state: number,
    covered: Int32Array,
    epoch: number,
    stack: Int32Array,
    visit: (end: number) => void,
  ): void {
    const start = this.childStart as Int32Array;
    const children = this.children as Int32Array;
    const ends = this.ends.data;
    let top = 0;
    if (covered[state] === epoch) return;
    covered[state] = epoch;
    stack[top++] = state;
    while (top > 0) {
      const s = stack[--top] as number;
      const end = ends[s] as number;
      if (end >= 0) visit(end);
      for (let k = start[s] as number; k < (start[s + 1] as number); k++) {
        const child = children[k] as number;
        if (covered[child] === epoch) continue;
        covered[child] = epoch;
        stack[top++] = child;
      }
    }
  }
}
