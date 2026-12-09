/**
 * The candidate pass between its worker and the server's thread (owner
 * decision 36, „Budget + Worker“): a pass of a landscape at the import limits
 * holds hundreds of thousands of candidates, and structured cloning that many
 * objects would hold the event loop as long as parsing them did. Encoded,
 * they are a few typed arrays (moved, not copied) and one string of refs;
 * the server keeps the encoding (its size in bytes is exact, which bounds
 * the cache, `candidate-passes.ts`) and builds the candidates of a focus
 * model only where they are read.
 */
import type { Candidate, CandidateBasis, CandidateSignals, Ref } from '@analyzr/contracts';
import type { CandidatePass } from '@analyzr/relations';

const TYPES = ['call', 'message', 'signal', 'trigger'] as const;
const BASES: readonly CandidateBasis[] = ['rule', 'key', 'lexical', 'compatible'];
const SEPARATOR = '\u0000';

/** `signals` flags: which booleans are present and their values. */
const KEY_EQUAL = 1;
const KEY_EQUAL_TRUE = 2;
const EVENT_DEF = 4;
const EVENT_DEF_TRUE = 8;

/** One pass, encoded: column arrays over its distinct candidates and per-model lists of them. */
export interface EncodedPass {
  /** Every ref a candidate names, joined by NUL (refs never contain it). */
  refs: string;
  /** Model keys of {@link around} and {@link own}, joined by NUL, in their order. */
  models: string;
  /** Per candidate: type, basis (indexes), signal flags. */
  kinds: Uint8Array;
  /** Per candidate: index of `from` and of `to` in {@link refs}. */
  ends: Uint32Array;
  /** Per candidate: score, Jaccard, Levenshtein (NaN: absent). */
  numbers: Float64Array;
  /** The candidates without a focus model: indexes 0 … `all - 1`. */
  all: number;
  /** Per model `i`, its candidates of every basis: `aroundList[aroundAt[i] … aroundAt[i + 1]]`. */
  aroundAt: Uint32Array;
  aroundList: Uint32Array;
  /** Per model `i`, its candidates of a basis other than `compatible`. */
  ownAt: Uint32Array;
  ownList: Uint32Array;
  bounds: {
    partnersPerEndpoint: number;
    perspectives: number;
    byModel: Array<[string, { endpoints: number; partners: number }]>;
  };
}

/** The buffers an encoded pass moves to the receiving thread. */
export function transferables(pass: EncodedPass): ArrayBuffer[] {
  return [
    pass.kinds,
    pass.ends,
    pass.numbers,
    pass.aroundAt,
    pass.aroundList,
    pass.ownAt,
    pass.ownList,
  ].map((a) => a.buffer as ArrayBuffer);
}

/** The bytes an encoded pass holds (UTF-16 strings at two bytes a code unit). */
export function encodedBytes(pass: EncodedPass): number {
  const arrays = [
    pass.kinds,
    pass.ends,
    pass.numbers,
    pass.aroundAt,
    pass.aroundList,
    pass.ownAt,
    pass.ownList,
  ];
  return (
    arrays.reduce((n, a) => n + a.byteLength, 0) +
    2 * (pass.refs.length + pass.models.length) +
    pass.bounds.byModel.reduce((n, [key]) => n + 2 * key.length + 32, 0)
  );
}

export function encodePass(pass: CandidatePass): EncodedPass {
  const index = new Map<Candidate, number>();
  const list: Candidate[] = [];
  const add = (c: Candidate): number => {
    let i = index.get(c);
    if (i === undefined) {
      i = list.length;
      index.set(c, i);
      list.push(c);
    }
    return i;
  };
  for (const c of pass.candidates) add(c);
  const all = list.length;
  const models = [...new Set([...pass.around.keys(), ...pass.byFocus.keys()])].sort();
  const lists = (focus: ReadonlyMap<string, readonly Candidate[]>) => {
    const at = new Uint32Array(models.length + 1);
    const out: number[] = [];
    for (const [i, key] of models.entries()) {
      at[i] = out.length;
      for (const c of focus.get(key) ?? []) out.push(add(c));
    }
    at[models.length] = out.length;
    return { at, list: Uint32Array.from(out) };
  };
  const around = lists(pass.around);
  const own = lists(pass.byFocus);
  const refIndex = new Map<string, number>();
  const refs: string[] = [];
  const refOf = (ref: string): number => {
    let i = refIndex.get(ref);
    if (i === undefined) {
      i = refs.length;
      refIndex.set(ref, i);
      refs.push(ref);
    }
    return i;
  };
  const kinds = new Uint8Array(list.length * 3);
  const ends = new Uint32Array(list.length * 2);
  const numbers = new Float64Array(list.length * 3);
  for (const [i, c] of list.entries()) {
    const s = c.signals;
    kinds[3 * i] = TYPES.indexOf(c.type);
    kinds[3 * i + 1] = BASES.indexOf(c.basis);
    kinds[3 * i + 2] =
      (s.keyEqual === undefined ? 0 : KEY_EQUAL | (s.keyEqual ? KEY_EQUAL_TRUE : 0)) |
      (s.eventDefCompatible === undefined
        ? 0
        : EVENT_DEF | (s.eventDefCompatible ? EVENT_DEF_TRUE : 0));
    ends[2 * i] = refOf(c.from);
    ends[2 * i + 1] = refOf(c.to);
    numbers[3 * i] = c.score;
    numbers[3 * i + 1] = s.jaccard ?? Number.NaN;
    numbers[3 * i + 2] = s.levenshtein ?? Number.NaN;
  }
  return {
    refs: refs.join(SEPARATOR),
    models: models.join(SEPARATOR),
    kinds,
    ends,
    numbers,
    all,
    aroundAt: around.at,
    aroundList: around.list,
    ownAt: own.at,
    ownList: own.list,
    bounds: {
      partnersPerEndpoint: pass.bounds.partnersPerEndpoint,
      perspectives: pass.bounds.perspectives,
      byModel: [...pass.bounds.byModel],
    },
  };
}

/**
 * Reads an encoded pass: the candidates are built where they are read, each
 * time (the server keeps only the encoding, whose bytes it counts).
 */
export class DecodedPass {
  readonly bytes: number;
  private readonly refs: readonly Ref[];
  private readonly models: ReadonlyMap<string, number>;
  readonly bounds: {
    partnersPerEndpoint: number;
    perspectives: number;
    byModel: ReadonlyMap<string, { endpoints: number; partners: number }>;
  };

  private readonly pass: EncodedPass;

  constructor(pass: EncodedPass) {
    this.pass = pass;
    this.bytes = encodedBytes(pass);
    this.refs = pass.refs === '' ? [] : (pass.refs.split(SEPARATOR) as Ref[]);
    const keys = pass.models === '' ? [] : pass.models.split(SEPARATOR);
    this.models = new Map(keys.map((key, i) => [key, i]));
    this.bounds = {
      partnersPerEndpoint: pass.bounds.partnersPerEndpoint,
      perspectives: pass.bounds.perspectives,
      byModel: new Map(pass.bounds.byModel),
    };
  }

  /** The candidates without a focus model, in their order. */
  all(): Candidate[] {
    return Array.from({ length: this.pass.all }, (_, i) => this.candidate(i));
  }

  /** A focus model's candidates of every basis, in their order. */
  around(modelKey: string): Candidate[] {
    return this.slice(modelKey, this.pass.aroundAt, this.pass.aroundList);
  }

  /** A focus model's candidates of a basis other than `compatible`, in their order. */
  own(modelKey: string): Candidate[] {
    return this.slice(modelKey, this.pass.ownAt, this.pass.ownList);
  }

  private slice(modelKey: string, at: Uint32Array, list: Uint32Array): Candidate[] {
    const m = this.models.get(modelKey);
    if (m === undefined) return [];
    const out: Candidate[] = [];
    for (let k = at[m] ?? 0; k < (at[m + 1] ?? 0); k++) out.push(this.candidate(list[k] ?? 0));
    return out;
  }

  private candidate(i: number): Candidate {
    const { kinds, ends, numbers } = this.pass;
    const flags = kinds[3 * i + 2] ?? 0;
    const signals: CandidateSignals = {};
    if ((flags & KEY_EQUAL) !== 0) signals.keyEqual = (flags & KEY_EQUAL_TRUE) !== 0;
    const jaccard = numbers[3 * i + 1] ?? Number.NaN;
    const levenshtein = numbers[3 * i + 2] ?? Number.NaN;
    if (!Number.isNaN(jaccard)) signals.jaccard = jaccard;
    if (!Number.isNaN(levenshtein)) signals.levenshtein = levenshtein;
    if ((flags & EVENT_DEF) !== 0) signals.eventDefCompatible = (flags & EVENT_DEF_TRUE) !== 0;
    return {
      type: TYPES[kinds[3 * i] ?? 0] ?? 'call',
      from: this.refs[ends[2 * i] ?? 0] ?? '#',
      to: this.refs[ends[2 * i + 1] ?? 0] ?? '#',
      basis: BASES[kinds[3 * i + 1] ?? 0] ?? 'compatible',
      score: numbers[3 * i] ?? 0,
      signals,
    };
  }
}
