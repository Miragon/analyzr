/**
 * A generated fan-out for the claim's pair bound (owner decision 36,
 * „Kappen, Rest als Befund“): `n` message throws in `a/sender` and `n`
 * catches in `b/receiver`, in a band: throw `i` is named by the words
 * `i … i+4` (modulo `n`), catch `j` by word `j`, so each throw shares a
 * concept with five catches and each catch with five throws, and every one
 * of those pairs is `lexical` (a shared concept), the only partners ranked
 * past the partner bound. No two names are equal, so the rule tier pairs
 * none. `long`: labels padded to 200 characters with punctuation (scoring
 * reads none of it), 300 characters of documentation on every endpoint, and
 * each endpoint in a process of its own with a 200-character name and 300
 * characters of documentation, so a partner takes about 1.4 KB of a claim
 * and each side's claim names fewer than 500 pairs (one submission's
 * no-links).
 */
import type { FakeModelSpec } from './fake-analysis.ts';

export const SENDER = 'a/sender';
export const RECEIVER = 'b/receiver';

const CONSONANTS = 'bcdfghjklmnpqrstvwxz';

/** A word of its own: four consonants by `k` (a concept bucket of its own), then `qx`. */
export function word(k: number): string {
  let out = '';
  let rest = k;
  for (let i = 0; i < 4; i++) {
    out = (CONSONANTS[rest % CONSONANTS.length] ?? '') + out;
    rest = Math.floor(rest / CONSONANTS.length);
  }
  return `${out}qx`;
}

const pad = (text: string, length: number) => `${text} ${'-'.repeat(length)}`.slice(0, length);
const doc = (k: number) => `Beschreibung ${k} `.repeat(30).slice(0, 300);

/** The two models of the band of `n` (at least 5). */
export function bandFanOut(n: number, long = false): Record<string, FakeModelSpec> {
  const band = (i: number) => Array.from({ length: 5 }, (_, d) => word((i + d) % n)).join(' ');
  const throwOf = (i: number) => ({
    kind: 'msg_throw' as const,
    id: `Event_${i}`,
    name: long ? pad(band(i), 200) : band(i),
    ...(long ? { doc: doc(i) } : {}),
  });
  const catchOf = (j: number) => ({
    kind: 'msg_catch' as const,
    id: `Start_${j}`,
    name: long ? pad(word(j), 200) : word(j),
    ...(long ? { doc: doc(j) } : {}),
  });
  const side = (
    id: string,
    name: string,
    element: (k: number) => ReturnType<typeof throwOf> | ReturnType<typeof catchOf>,
  ): FakeModelSpec =>
    long
      ? {
          processes: Array.from({ length: n }, (_, k) => ({
            id: `${id}_${k}`,
            name: pad(`${name} ${k}`, 200),
            doc: doc(k),
            elements: [element(k)],
          })),
        }
      : { processes: [{ id, name, elements: Array.from({ length: n }, (_, k) => element(k)) }] };
  return {
    [SENDER]: side('Process_Sender', 'Versand', throwOf),
    [RECEIVER]: side('Process_Receiver', 'Empfang', catchOf),
  };
}
