// Checks of a rendered holdout entry that report shapes, never values (the
// real holdout's numbers must not reach a test's output either): the key
// paths of a JSON entry (a headline ratio as one path, whether it shows its
// bucket or `null` over too few items), how many of its numbers are neither a
// bucket bound nor a public count, and how many Markdown or console lines hold
// a digit outside a range („80–85 %“) and the labels a test allows.

/** Every leaf of `x` as [path, value]; array items as `[]`. */
function leaves(x: unknown, at = '', out: Array<[string, unknown]> = []): Array<[string, unknown]> {
  if (Array.isArray(x)) for (const v of x) leaves(v, `${at}[]`, out);
  else if (x !== null && typeof x === 'object') {
    for (const [k, v] of Object.entries(x)) leaves(v, at === '' ? k : `${at}.${k}`, out);
  } else out.push([at, x]);
  return out;
}

/** A headline ratio's bucket: exactly `{from, to}`, both numbers. */
const isBucket = (v: unknown): boolean =>
  v !== null &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  Object.keys(v).sort().join() === 'from,to' &&
  Object.values(v).every((n) => typeof n === 'number');

function paths(x: unknown, at: string, out: Set<string>): Set<string> {
  if (Array.isArray(x)) for (const v of x) paths(v, `${at}[]`, out);
  else if (x !== null && typeof x === 'object') {
    for (const [k, v] of Object.entries(x)) {
      const p = at === '' ? k : `${at}.${k}`;
      // A headline ratio is one path: its bucket, or `null` (hidden: no or too few items).
      if (/(^|\.)headline$/.test(at) && (v === null || isBucket(v))) out.add(p);
      else paths(v, p, out);
    }
  } else out.add(at);
  return out;
}

/**
 * The sorted key paths of the leaves of `x` (names only); a headline ratio,
 * a bucket `{from, to}` or `null`, is one path `headline.<key>`, so a key
 * list does not tell a shown ratio from a hidden one.
 */
export function keyPaths(x: unknown): string[] {
  return [...paths(x, '', new Set())].sort();
}

const isBound = (n: number): boolean => n >= 0 && n <= 1 && Math.abs(n * 20 - Math.round(n * 20)) < 1e-9;

/**
 * How many numbers of `x` are neither a bucket bound (`headline.<key>.from`
 * or `.to`, a multiple of 0.05 in 0–1) nor at a public count path (`runs`).
 */
export function strayNumbers(x: unknown, counts: readonly string[] = ['runs']): number {
  return leaves(x).filter(([p, v]) => {
    if (typeof v !== 'number') return false;
    if (counts.includes(p.split('.').at(-1) ?? '')) return false;
    return !(/(^|\.)headline\.[A-Za-z0-9]+\.(from|to)$/.test(p) && isBound(v));
  }).length;
}

/** How many of `lines` hold a digit outside the ranges and the `allowed` labels. */
export function strayDigitLines(lines: readonly string[], allowed: ReadonlyArray<string | RegExp>): number {
  return lines.filter((line) => {
    let rest = line.replace(/\d+–\d+ %/g, '');
    for (const a of allowed) rest = typeof a === 'string' ? rest.replaceAll(a, '') : rest.replace(a, '');
    return /\d/.test(rest);
  }).length;
}

/**
 * The lines of a Markdown report that belong to `name`: the section under a
 * heading that names it (to the next heading of its level or above) and every
 * other line that names it (a table row).
 */
export function sectionLines(md: string, name: string): string[] {
  const out: string[] = [];
  const stack: Array<{ level: number; ours: boolean }> = [];
  for (const line of md.split('\n')) {
    const m = /^(#+) /.exec(line);
    if (m?.[1] !== undefined) {
      const level = m[1].length;
      while (stack.length > 0 && (stack.at(-1)?.level ?? 0) >= level) stack.pop();
      stack.push({ level, ours: line.includes(name) });
    }
    if (stack.some((s) => s.ours) || line.includes(name)) out.push(line);
  }
  return out;
}

const ratios = (keys: readonly string[]): string[] => keys.map((k) => `headline.${k}`);
const gated = (headlines: readonly string[]): string[] =>
  ['gates[].id', 'gates[].status', 'gates[].title', ...ratios(headlines), 'name', 'split', 'status'].sort();
const LABEL_KEYS = ['agent', 'file', 'landscape', 'llmModel', 'procedure', 'split'];

/** The key paths of a holdout entry per report and list: the allow-lists of holdout.ts, written out. */
export const HOLDOUT_KEYS = {
  candidates: gated(['rulePrecision', 'mustLinkInCandidates', 'mustLinkInKeyLexical', 'baselineRecall', 'baselinePrecision']),
  placements: gated(['baselineRecallAt1', 'baselineRecallAt3', 'baselinePrecisionAt1', 'baselineAreaRecallAt1', 'noVotesRecallAt1']),
  network: gated(['edgesClear', 'focusReadableDesktop', 'focusReadablePhone']),
  descriptive: [
    'name',
    'split',
    ...ratios(['mustLinkInCandidates', 'mustLinkInRuleTier']).map((k) => `variants[].${k}`),
    'variants[].variant',
  ].sort(),
  replay: [...LABEL_KEYS, ...ratios(['precision', 'recall', 'f1', 'recallWithRules'])].sort(),
  placementReplay: [
    ...LABEL_KEYS,
    ...ratios(['precision', 'recall', 'recallAt1', 'recallAt3', 'areaRecallAt1', 'f1', 'trapRate']),
  ].sort(),
  liveGate: ['landscape', 'llmModel', 'procedure', 'runs', 'split', 'status'],
  whatIf: LABEL_KEYS,
} as const;
